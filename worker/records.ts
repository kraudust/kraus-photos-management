// Reading everything at once, sales tax filings, rates, backups and restore.
import type { D1PreparedStatement } from '@cloudflare/workers-types'
import { Hono } from 'hono'
import { makeBooks, quarterEffect, quarterEnd, quarterName } from '../shared/books.ts'
import { isDate } from '../shared/logic.ts'
import { type FiledQuarter, MAX_PDF_BYTES, type MileageRate, type Payment, type Records, type Shoot, type TaxRate } from '../shared/types.ts'
import { type App, Conflict, type Ctx, log, NotFound, now, PAYMENT, save, SHOOT, taxRates } from './core.ts'
import { asObject, dateOf, Invalid, whole } from './validate.ts'

/** Each kind of record: its table, and the column behind each field. Drives both reading and restoring. */
const TABLES: Record<keyof Records, { table: string; fields: Record<string, string>; booleans?: string[]; keepsDeleted?: boolean }> = {
  contacts: {
    table: 'contacts', keepsDeleted: true, booleans: ['onEmailList'],
    fields: { id: 'id', first: 'first', last: 'last', email: 'email', phone: 'phone', notes: 'notes', onEmailList: 'on_email_list', version: 'version' },
  },
  shoots: {
    table: 'shoots', keepsDeleted: true, booleans: ['timeUnknown', 'noMileage', 'cancelled'],
    fields: { id: 'id', contactId: 'contact_id', name: 'name', type: 'type', date: 'date', dueDate: 'due_date', place: 'place', priceCents: 'price_cents', status: 'status', timeUnknown: 'time_unknown', noMileage: 'no_mileage', cancelled: 'cancelled', version: 'version' },
  },
  contracts: { table: 'contracts', keepsDeleted: true, fields: { id: 'id', shootId: 'shoot_id', name: 'name', size: 'size', createdAt: 'created_at' } },
  payments: {
    table: 'payments', keepsDeleted: true,
    fields: { id: 'id', shootId: 'shoot_id', date: 'date', amountCents: 'amount_cents', note: 'note', createdAt: 'created_at', version: 'version' },
  },
  expenses: {
    table: 'expenses', keepsDeleted: true,
    fields: { id: 'id', shootId: 'shoot_id', date: 'date', what: 'what', category: 'category', amountCents: 'amount_cents', version: 'version' },
  },
  trips: { table: 'trips', keepsDeleted: true, fields: { id: 'id', shootId: 'shoot_id', date: 'date', place: 'place', milesX100: 'miles_x100', version: 'version' } },
  locations: { table: 'locations', keepsDeleted: true, fields: { id: 'id', name: 'name', milesX100: 'miles_x100', address: 'address', version: 'version' } },
  time: {
    table: 'time_entries', keepsDeleted: true,
    fields: { id: 'id', shootId: 'shoot_id', date: 'date', type: 'type', minutes: 'minutes', person: 'person', source: 'source', version: 'version' },
  },
  types: { table: 'shoot_types', fields: { name: 'name', priceCents: 'price_cents', deliveryWeeks: 'delivery_weeks' } },
  taxRates: { table: 'tax_rates', fields: { startsOn: 'starts_on', stateBp: 'state_bp', cityBp: 'city_bp' } },
  mileageRates: { table: 'mileage_rates', fields: { startsOn: 'starts_on', tenthCents: 'tenth_cents' } },
  filed: {
    table: 'filed_quarters',
    fields: { quarter: 'quarter', filedOn: 'filed_on', collectedCents: 'collected_cents', tipsCents: 'tips_cents', grossCents: 'gross_cents', taxCents: 'tax_cents' },
  },
}
const KEYS = Object.keys(TABLES) as (keyof Records)[]

export const records = new Hono<App>()

/**
 * The database writes the JSON itself, a thousand rows at a time, and this only joins the pieces.
 * That keeps the server's own work tiny however many years of records there are.
 */
records.get('/data', async c => {
  const db = c.env.DB
  const r = await db.batch<{ j: string }>([
    ...KEYS.map(k => {
      const t = TABLES[k]
      const pairs = Object.entries(t.fields).map(([f, col]) => `'${f}', ${t.booleans?.includes(f) ? `json(iif(${col}, 'true', 'false'))` : col}`)
      const where = !t.keepsDeleted ? '' : k === 'contracts' ? 'WHERE deleted_at IS NULL AND shoot_id IN (SELECT id FROM shoots WHERE deleted_at IS NULL)' : 'WHERE deleted_at IS NULL'
      const order = k === 'types' ? 'ORDER BY name COLLATE NOCASE' : ''
      return db.prepare(`SELECT json_group_array(json_object(${pairs.join(', ')})) AS j FROM (SELECT rowid AS r, * FROM ${t.table} ${where} ${order}) GROUP BY r / 1000`)
    }),
    db.prepare("SELECT json_object('shootId', shoot_id, 'type', type, 'startedAt', started_at) AS j FROM timers WHERE person = ?").bind(c.get('user')),
    db.prepare("SELECT json_object('at', at, 'kind', kind, 'who', who) AS j FROM backups ORDER BY at DESC LIMIT 1"),
  ])
  const list = (i: number) => `[${r[i]!.results.map(x => x.j.slice(1, -1)).filter(Boolean).join(',')}]`
  const one = (i: number) => r[i]!.results[0]?.j ?? 'null'
  const body = `{"user":${JSON.stringify(c.get('user'))},${KEYS.map((k, i) => `"${k}":${list(i)}`).join(',')},"timer":${one(KEYS.length)},"lastBackup":${one(KEYS.length + 1)}}`
  return c.body(body, 200, { 'Content-Type': 'application/json' })
})

// Sales tax filings

const FILED = 'quarter, filed_on AS filedOn, collected_cents AS collectedCents, tips_cents AS tipsCents, gross_cents AS grossCents, tax_cents AS taxCents'

/** The shoots paid in some quarters, with all their payments, since earlier payments decide what counts as a tip. */
async function paidIn(c: Ctx, from: string, to: string) {
  const [s, p] = await c.env.DB.batch<unknown>([
    c.env.DB.prepare(`SELECT ${SHOOT} FROM shoots WHERE deleted_at IS NULL AND id IN (SELECT shoot_id FROM payments WHERE deleted_at IS NULL AND date BETWEEN ? AND ?)`).bind(from, to),
    c.env.DB.prepare(`SELECT ${PAYMENT} FROM payments WHERE deleted_at IS NULL AND shoot_id IN (SELECT shoot_id FROM payments WHERE deleted_at IS NULL AND date BETWEEN ? AND ?)`).bind(from, to),
  ])
  return { shoots: s!.results as Shoot[], payments: p!.results as Payment[] }
}
const none = { contacts: [], contracts: [], expenses: [], trips: [], locations: [], time: [], types: [], mileageRates: [], filed: [] }

records.post('/filed', async c => {
  const body = asObject(await c.req.json())
  const key = String(body.quarter)
  if (!/^20\d\d-Q[1-4]$/.test(key)) throw new Invalid('Pick a quarter.')
  const filedOn = dateOf(body, 'filedOn')
  const end = quarterEnd(key)
  if (filedOn <= end || end >= now().slice(0, 10)) throw new Invalid(`${quarterName(key)} isn't over yet, so it can't be filed.`)
  if (Date.parse(filedOn) > Date.now() + 864e5) throw new Invalid('Enter the date you filed. It can\'t be in the future.')
  const q = makeBooks({ ...none, ...(await paidIn(c, `${key.slice(0, 4)}-01-01`, end)), taxRates: await taxRates(c.env.DB) }).quarter(key)
  // the person must have seen the same numbers that are about to be locked
  if (q.collected !== body.collectedCents || q.tips !== body.tipsCents) throw new Conflict('The payments in this quarter just changed. Check the worksheet again.')
  const f: FiledQuarter = {
    quarter: key, filedOn, collectedCents: q.collected, tipsCents: q.tips,
    grossCents: whole(body.grossCents, 0, 1_000_000_000, 'Enter the gross receipts you filed.'),
    taxCents: whole(body.taxCents, 0, 1_000_000_000, 'Enter the tax you filed.'),
  }
  const [r] = await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO filed_quarters (quarter, filed_on, collected_cents, tips_cents, gross_cents, tax_cents) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')
      .bind(key, filedOn, f.collectedCents, f.tipsCents, f.grossCents, f.taxCents),
    log(c, { action: 'filed', kind: 'sales tax', id: key, label: quarterName(key), after: f }),
  ])
  if (!r!.meta.changes) throw new Conflict(`${quarterName(key)} is already marked as filed.`)
  return c.json(f, 201)
})

records.delete('/filed/:quarter', async c => {
  const key = c.req.param('quarter')
  const before = await c.env.DB.prepare(`SELECT ${FILED} FROM filed_quarters WHERE quarter = ?`).bind(key).first<FiledQuarter>()
  if (!before) throw new NotFound("That quarter isn't marked as filed.")
  await save(c, c.env.DB.prepare('DELETE FROM filed_quarters WHERE quarter = ?').bind(key), { action: 'unlocked', kind: 'sales tax', id: key, label: quarterName(key), before })
  return c.body(null, 204)
})

// Rates

/** A new tax rate must not change what was collected in a quarter already filed. */
async function guardRates(c: Ctx, after: TaxRate[]) {
  const { results: filed } = await c.env.DB.prepare('SELECT quarter FROM filed_quarters').all<{ quarter: string }>()
  if (!filed.length) return
  const before = await taxRates(c.env.DB)
  const { shoots, payments } = await paidIn(c, '2000-01-01', '2099-12-31')
  for (const s of shoots) {
    const p = payments.filter(x => x.shootId === s.id)
    const a = quarterEffect(s, p, before), b = quarterEffect(s, p, after)
    const hit = filed.find(f => a.get(f.quarter) !== b.get(f.quarter))
    if (hit) throw new Conflict(`Sales tax for ${quarterName(hit.quarter)} is already filed, and this rate would change it. Pick a later start date.`)
  }
}

records.post('/tax-rates', async c => {
  const body = asObject(await c.req.json())
  const problem = 'Enter each tax rate as a percent between 0 and 20.'
  const rate: TaxRate = { startsOn: dateOf(body, 'startsOn'), stateBp: whole(body.stateBp, 0, 2000, problem), cityBp: whole(body.cityBp, 0, 2000, problem) }
  const current = await taxRates(c.env.DB)
  if (current.some(r => r.startsOn === rate.startsOn)) throw new Conflict('There is already a rate that starts on that date. Remove it first.')
  await guardRates(c, [...current, rate])
  await save(c, c.env.DB.prepare('INSERT INTO tax_rates (starts_on, state_bp, city_bp) VALUES (?, ?, ?)').bind(rate.startsOn, rate.stateBp, rate.cityBp),
    { action: 'added', kind: 'tax rate', id: rate.startsOn, label: `${(rate.stateBp + rate.cityBp) / 100}% from ${rate.startsOn}`, after: rate })
  return c.json(rate, 201)
})

records.delete('/tax-rates/:startsOn', async c => {
  const all = (await taxRates(c.env.DB)).sort((a, b) => (a.startsOn < b.startsOn ? -1 : 1))
  const before = all.find(r => r.startsOn === c.req.param('startsOn'))
  if (!before) throw new NotFound('That rate was not found.')
  if (before === all[0]) throw new Conflict("The first rate can't be removed.")
  await guardRates(c, all.filter(r => r !== before))
  await save(c, c.env.DB.prepare('DELETE FROM tax_rates WHERE starts_on = ?').bind(before.startsOn),
    { action: 'deleted', kind: 'tax rate', id: before.startsOn, label: `${(before.stateBp + before.cityBp) / 100}% from ${before.startsOn}`, before })
  return c.body(null, 204)
})

records.post('/mileage-rates', async c => {
  const body = asObject(await c.req.json())
  const rate: MileageRate = { startsOn: dateOf(body, 'startsOn'), tenthCents: whole(body.tenthCents, 1, 5000, 'Enter the rate in cents, such as 76.5.') }
  const [r] = await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO mileage_rates (starts_on, tenth_cents) VALUES (?, ?) ON CONFLICT DO NOTHING').bind(rate.startsOn, rate.tenthCents),
    log(c, { action: 'added', kind: 'mileage rate', id: rate.startsOn, label: `${rate.tenthCents / 10} cents from ${rate.startsOn}`, after: rate }),
  ])
  if (!r!.meta.changes) throw new Conflict('There is already a rate that starts on that date. Remove it first.')
  return c.json(rate, 201)
})

records.delete('/mileage-rates/:startsOn', async c => {
  const { results } = await c.env.DB.prepare('SELECT starts_on AS startsOn, tenth_cents AS tenthCents FROM mileage_rates ORDER BY starts_on').all<MileageRate>()
  const before = results.find(r => r.startsOn === c.req.param('startsOn'))
  if (!before) throw new NotFound('That rate was not found.')
  if (before === results[0]) throw new Conflict("The first rate can't be removed.")
  await save(c, c.env.DB.prepare('DELETE FROM mileage_rates WHERE starts_on = ?').bind(before.startsOn),
    { action: 'deleted', kind: 'mileage rate', id: before.startsOn, label: `${before.tenthCents / 10} cents from ${before.startsOn}`, before })
  return c.body(null, 204)
})

// Backups. A finished backup is noted here so the Home page can warn when there hasn't been one.

records.post('/backups', async c => {
  const kind = c.get('user') === 'Daily backup' ? 'Daily' : asObject(await c.req.json()).kind === 'Daily' ? 'Daily' : 'Downloaded'
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT OR REPLACE INTO backups (at, kind, who) VALUES (?, ?, ?)').bind(now(), kind, c.get('user')),
    c.env.DB.prepare('DELETE FROM backups WHERE at NOT IN (SELECT at FROM backups ORDER BY at DESC LIMIT 100)'),
  ])
  return c.body(null, 201)
})

// Restore. It only ever fills an empty app, so it can't overwrite anything.

const DATED = ['contacts', 'shoots', 'payments', 'expenses', 'trips', 'locations', 'time_entries']
async function mustBeEmpty(c: Ctx) {
  const r = await c.env.DB.prepare(`SELECT ${DATED.map(t => `EXISTS (SELECT 1 FROM ${t} WHERE deleted_at IS NULL)`).join(' OR ')} AS used`).first<{ used: number }>()
  if (r!.used) throw new Conflict('This app already has records in it. A backup can only be restored into an empty app, so nothing gets overwritten.')
}
const okId = (id: unknown): id is string => typeof id === 'string' && /^[\w-]{1,64}$/.test(id)

/** Contracts go in first. If anything fails before the records follow, the app is still empty and can try again. */
records.put('/restore/contracts/:id', async c => {
  await mustBeEmpty(c)
  const id = c.req.param('id')
  const file = await c.req.arrayBuffer()
  if (!okId(id) || file.byteLength > MAX_PDF_BYTES) throw new Invalid("One of the contracts in this backup isn't valid.")
  await c.env.FILES.put(`contracts/${id}.pdf`, file, { httpMetadata: { contentType: 'application/pdf' } })
  return c.body(null, 204)
})

function checkRecords(v: unknown): Records {
  const r = asObject(v) as unknown as Records
  const bad = new Invalid("The backup's records are damaged, so nothing was restored.")
  for (const k of KEYS) {
    if (!Array.isArray(r[k])) throw bad
    for (const row of r[k] as unknown as Record<string, unknown>[]) {
      if (typeof row !== 'object' || row === null) throw bad
      for (const f of Object.keys(TABLES[k].fields)) {
        const x = row[f]
        const number = /Cents|X100|Bp$|Weeks$|^minutes$|^size$|^version$/.test(f)
        const ok = k === 'locations' && x === null ? f === 'milesX100'
          : number ? Number.isSafeInteger(x) && (k === 'payments' && f === 'amountCents' ? x !== 0 : (x as number) >= 0)
          : TABLES[k].booleans?.includes(f) ? typeof x === 'boolean'
          : /^(date|startsOn|filedOn)$/.test(f) ? typeof x === 'string' && isDate(x)
          : f === 'dueDate' ? x === '' || (typeof x === 'string' && isDate(x))
          : f === 'id' ? okId(x)
          : f === 'shootId' ? typeof x === 'string' || (x === null && k !== 'payments' && k !== 'contracts')
          : typeof x === 'string'
        if (!ok) throw bad
      }
    }
  }
  if (!r.types.length || !r.taxRates.length || !r.mileageRates.length) throw bad
  return r
}

records.post('/restore', async c => {
  await mustBeEmpty(c)
  const r = checkRecords(await c.req.json())
  const db = c.env.DB
  const sizes = new Map<string, number>()
  let cursor: string | undefined
  do {
    const page = await c.env.FILES.list({ prefix: 'contracts/', cursor })
    for (const o of page.objects) sizes.set(o.key, o.size)
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
  if (r.contracts.some(k => sizes.get(`contracts/${k.id}.pdf`) !== k.size)) throw new Invalid('Some contracts didn\'t upload completely, so nothing was restored. Try again.')

  const at = now()
  const batch: D1PreparedStatement[] = ['timers', 'contracts', 'payments', 'expenses', 'trips', 'locations', 'time_entries', 'shoots', 'contacts', 'filed_quarters', 'shoot_types', 'tax_rates', 'mileage_rates']
    .map(t => db.prepare(`DELETE FROM ${t}`))
  // types and contacts first, then shoots, then everything that belongs to a shoot
  for (const k of ['types', 'taxRates', 'mileageRates', 'filed', 'contacts', 'shoots', 'contracts', 'payments', 'expenses', 'trips', 'locations', 'time'] as const) {
    const { table, fields, keepsDeleted } = TABLES[k]
    const cols = Object.entries(fields).map(([f, col]) => [col, `json_extract(value, '$.${f}')`])
    if (keepsDeleted && !('createdAt' in fields)) cols.push(['created_at', `'${at}'`])
    if (k === 'contracts') cols.push(['file_key', "'contracts/' || json_extract(value, '$.id') || '.pdf'"])
    if (k === 'types') cols.push(['sort', 'CAST(key AS INTEGER) + 1'])
    for (let i = 0; i < r[k].length; i += 500)
      batch.push(db.prepare(`INSERT INTO ${table} (${cols.map(x => x[0]).join(', ')}) SELECT ${cols.map(x => x[1]).join(', ')} FROM json_each(?)`).bind(JSON.stringify(r[k].slice(i, i + 500))))
  }
  const total = r.contacts.length + r.shoots.length
  batch.push(db.prepare("INSERT INTO changes (at, who, action, kind, record_id, label) VALUES (?, ?, 'restored', 'backup', 'backup', ?)")
    .bind(at, c.get('user'), `${total} contacts and shoots`))
  try {
    await db.batch(batch)
  } catch (e) {
    if (/constraint/i.test(String(e))) throw new Invalid("The backup's records are damaged, so nothing was restored.")
    throw e
  }
  return c.body(null, 201)
})
