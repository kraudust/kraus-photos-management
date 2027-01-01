import type { D1Database, D1PreparedStatement, ExportedHandler, ExportedHandlerFetchHandler } from '@cloudflare/workers-types'
import { Hono } from 'hono'
import { emailsOf, fullName } from '../shared/logic.ts'
import {
  type Change, type Contact, type ContactInput, type Contract, type Deleted, type Kind, MAX_PDF_BYTES, type Payment, type Shoot, type ShootType,
} from '../shared/types.ts'
import { type App, Conflict, CONTACT, type Ctx, cutoff, type Env, getContact, getShoot, guardPayments, log, NotFound, now, PAYMENT, rememberPlace, save, toContact } from './core.ts'
import { addresses } from './addresses.ts'
import { entries } from './entries.ts'
import { login } from './login.ts'
import { locations, nameIsFree } from './locations.ts'
import { records } from './records.ts'
import { asObject, contactInput, Invalid, price, shootInput, status, text, version, whole } from './validate.ts'

async function findDuplicates(db: D1Database, input: ContactInput, exceptId = '') {
  const { results } = await db.prepare(`SELECT ${CONTACT} FROM contacts WHERE deleted_at IS NULL AND id <> ?`).bind(exceptId).all()
  const name = fullName(input).toLowerCase()
  const emails = new Set(emailsOf(input.email.toLowerCase()))
  return results.map(toContact).filter(o =>
    fullName(o).toLowerCase() === name || emailsOf(o.email.toLowerCase()).some(e => emails.has(e)))
}
const duplicateReply = (c: Ctx, duplicates: Contact[]) =>
  c.json({ error: `${duplicates.map(fullName).join(' and ')} already has that name or email.`, duplicates }, 409)

const insertContact = (db: D1Database, x: Contact) =>
  db.prepare('INSERT INTO contacts (id, first, last, email, phone, notes, on_email_list, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(x.id, x.first, x.last, x.email, x.phone, x.notes, x.onEmailList ? 1 : 0, now())

async function checkType(db: D1Database, type: string) {
  if (!(await db.prepare('SELECT 1 FROM shoot_types WHERE name = ?').bind(type).first())) throw new Invalid('Pick a type of shoot.')
}

const app = new Hono<App>().basePath('/api')

/** All the daily backup is allowed to do. */
const backupMay = (method: string, path: string) =>
  method === 'GET' ? path === '/api/data' || /^\/api\/contracts\/[\w-]+$/.test(path) : method === 'POST' && path === '/api/backups'

app.use(async (c, next) => {
  c.header('Cache-Control', 'no-store')
  c.header('X-Content-Type-Options', 'nosniff')
  const who = await login({ url: c.req.url, pass: c.req.header('cf-access-jwt-assertion') }, c.env)
  if ('error' in who) return c.json({ error: who.error }, 403)
  if (who.backup && !backupMay(c.req.method, c.req.path)) return c.json({ error: 'Not allowed.' }, 403)
  if (c.req.method !== 'GET') {
    const origin = c.req.header('origin')
    if (origin && origin !== new URL(c.req.url).origin) return c.json({ error: 'Not allowed.' }, 403)
  }
  c.set('user', who.user)
  await next()
})

app.onError((e, c) => {
  if (e instanceof Invalid) return c.json({ error: e.message }, 400)
  if (e instanceof NotFound) return c.json({ error: e.message }, 404)
  if (e instanceof Conflict) return c.json({ error: e.message }, 409)
  if (e instanceof SyntaxError) return c.json({ error: 'Nothing was sent to save.' }, 400)
  console.error(e)
  return c.json({ error: 'Something went wrong and nothing was saved. Try again.' }, 500)
})
app.notFound(c => c.json({ error: 'Not found.' }, 404))

app.route('/', entries)
app.route('/', records)
app.route('/', locations)
app.route('/', addresses)

// Contacts

app.post('/contacts', async c => {
  const body = asObject(await c.req.json())
  const input = contactInput(body)
  if (body.allowDuplicate !== true) {
    const d = await findDuplicates(c.env.DB, input)
    if (d.length) return duplicateReply(c, d)
  }
  const contact: Contact = { id: crypto.randomUUID(), ...input, version: 1 }
  await save(c, insertContact(c.env.DB, contact), { action: 'added', kind: 'contact', id: contact.id, label: fullName(contact), after: contact })
  return c.json(contact, 201)
})

app.put('/contacts/:id', async c => {
  const body = asObject(await c.req.json())
  const input = contactInput(body)
  const v = version(body.version)
  const before = await getContact(c.env.DB, c.req.param('id'))
  if (body.allowDuplicate !== true) {
    const d = await findDuplicates(c.env.DB, input, before.id)
    if (d.length) return duplicateReply(c, d)
  }
  const after: Contact = { id: before.id, ...input, version: v + 1 }
  await save(c, c.env.DB.prepare(
    `UPDATE contacts SET first = ?, last = ?, email = ?, phone = ?, notes = ?, on_email_list = ?, version = version + 1
     WHERE id = ? AND version = ? AND deleted_at IS NULL`,
  ).bind(after.first, after.last, after.email, after.phone, after.notes, after.onEmailList ? 1 : 0, after.id, v),
  { action: 'edited', kind: 'contact', id: after.id, label: fullName(after), before, after })
  return c.json(after)
})

app.delete('/contacts/:id', async c => {
  const before = await getContact(c.env.DB, c.req.param('id'))
  const [r] = await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE contacts SET deleted_at = ?, version = version + 1 WHERE id = ? AND deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM shoots WHERE contact_id = contacts.id AND deleted_at IS NULL)`,
    ).bind(now(), before.id),
    log(c, { action: 'deleted', kind: 'contact', id: before.id, label: fullName(before), before }),
  ])
  if (!r!.meta.changes) throw new Conflict('This contact still has shoots, so it can\'t be deleted.')
  return c.body(null, 204)
})

// Shoots

const insertShoot = (db: D1Database, s: Shoot) =>
  // the contact is checked again here in case it was deleted a moment ago
  db.prepare(
    `INSERT INTO shoots (id, contact_id, name, type, date, due_date, place, price_cents, status, created_at)
     SELECT ?, id, ?, ?, ?, ?, ?, ?, ?, ? FROM contacts WHERE id = ? AND deleted_at IS NULL`,
  ).bind(s.id, s.name, s.type, s.date, s.dueDate, s.place, s.priceCents, s.status, now(), s.contactId)

/** Takes either contactId, or newContact to add the client at the same time. */
app.post('/shoots', async c => {
  const body = asObject(await c.req.json())
  const input = shootInput(body)
  await checkType(c.env.DB, input.type)
  const batch: D1PreparedStatement[] = []
  let contactId: string
  if (body.newContact) {
    const person = contactInput(body.newContact)
    if (body.allowDuplicate !== true) {
      const d = await findDuplicates(c.env.DB, person)
      if (d.length) return duplicateReply(c, d)
    }
    const contact: Contact = { id: crypto.randomUUID(), ...person, version: 1 }
    contactId = contact.id
    batch.push(insertContact(c.env.DB, contact), log(c, { action: 'added', kind: 'contact', id: contact.id, label: fullName(contact), after: contact }))
  } else {
    if (typeof body.contactId !== 'string' || !body.contactId) throw new Invalid('Pick a client for this shoot.')
    contactId = (await getContact(c.env.DB, body.contactId)).id
  }
  const shoot: Shoot = { id: crypto.randomUUID(), contactId, ...input, timeUnknown: false, noMileage: false, cancelled: false, version: 1 }
  batch.push(insertShoot(c.env.DB, shoot), log(c, { action: 'added', kind: 'shoot', id: shoot.id, label: shoot.name, after: shoot }))
  const at = batch.length - 2
  const r = await c.env.DB.batch([...batch, ...await rememberPlace(c, shoot.place, body.newLocation)])
  if (!r[at]!.meta.changes) throw new Conflict('That client was just deleted. Pick another.')
  return c.json(shoot, 201)
})

app.put('/shoots/:id', async c => {
  const body = asObject(await c.req.json())
  const input = shootInput(body)
  const v = version(body.version)
  const before = await getShoot(c.env.DB, c.req.param('id'))
  if (typeof body.contactId !== 'string' || !body.contactId) throw new Invalid('Pick a client for this shoot.')
  await checkType(c.env.DB, input.type)
  const contact = await getContact(c.env.DB, body.contactId)
  const after: Shoot = { id: before.id, contactId: contact.id, ...input, timeUnknown: before.timeUnknown, noMileage: before.noMileage, cancelled: before.cancelled, version: v + 1 }
  if (before.priceCents !== after.priceCents || before.date !== after.date) await guardPayments(c, [{ shoot: before, next: after }])
  await save(c, c.env.DB.prepare(
    `UPDATE shoots SET contact_id = ?, name = ?, type = ?, date = ?, due_date = ?, place = ?, price_cents = ?, status = ?, version = version + 1
     WHERE id = ? AND version = ? AND deleted_at IS NULL
     AND EXISTS (SELECT 1 FROM contacts WHERE id = ? AND deleted_at IS NULL)`,
  ).bind(after.contactId, after.name, after.type, after.date, after.dueDate, after.place, after.priceCents, after.status, after.id, v, after.contactId),
  { action: 'edited', kind: 'shoot', id: after.id, label: after.name, before, after }, await rememberPlace(c, after.place, body.newLocation))
  return c.json(after)
})

app.put('/shoots/:id/status', async c => {
  const to = status(asObject(await c.req.json()).status)
  const before = await getShoot(c.env.DB, c.req.param('id'))
  if (before.status === to) return c.json(before)
  const after: Shoot = { ...before, status: to, version: before.version + 1 }
  await save(c, c.env.DB.prepare('UPDATE shoots SET status = ?, version = version + 1 WHERE id = ? AND version = ? AND deleted_at IS NULL')
    .bind(to, before.id, before.version), { action: 'edited', kind: 'shoot', id: before.id, label: before.name, before, after })
  return c.json(after)
})

/** A cancelled shoot keeps what was paid, but owes nothing more. */
app.put('/shoots/:id/cancelled', async c => {
  const { cancelled } = asObject(await c.req.json())
  if (typeof cancelled !== 'boolean') throw new Invalid('Say whether the shoot is cancelled.')
  const before = await getShoot(c.env.DB, c.req.param('id'))
  if (before.cancelled === cancelled) return c.json(before)
  const after: Shoot = { ...before, cancelled, version: before.version + 1 }
  await save(c, c.env.DB.prepare('UPDATE shoots SET cancelled = ?, version = version + 1 WHERE id = ? AND version = ? AND deleted_at IS NULL')
    .bind(cancelled ? 1 : 0, before.id, before.version), { action: 'edited', kind: 'shoot', id: before.id, label: before.name, before, after })
  return c.json(after)
})

app.put('/shoots/:id/time-unknown', async c => {
  const before = await getShoot(c.env.DB, c.req.param('id'))
  const after: Shoot = { ...before, timeUnknown: true, version: before.version + 1 }
  await save(c, c.env.DB.prepare('UPDATE shoots SET time_unknown = 1, version = version + 1 WHERE id = ? AND version = ? AND deleted_at IS NULL')
    .bind(before.id, before.version), { action: 'edited', kind: 'shoot', id: before.id, label: before.name, before, after })
  return c.json(after)
})

/** Marks shoots as needing no mileage of their own, or asks about them again. Takes several, for minis on the same day. */
app.post('/shoots/no-mileage', async c => {
  const body = asObject(await c.req.json())
  if (typeof body.noMileage !== 'boolean' || !Array.isArray(body.ids) || !body.ids.length || body.ids.length > 50) throw new Invalid('Pick a shoot.')
  const shoots = await Promise.all(body.ids.map(id => getShoot(c.env.DB, String(id))))
  await c.env.DB.batch(shoots.flatMap(before => {
    const after: Shoot = { ...before, noMileage: body.noMileage as boolean, version: before.version + 1 }
    return [
      c.env.DB.prepare('UPDATE shoots SET no_mileage = ?1, version = version + 1 WHERE id = ?2 AND no_mileage <> ?1 AND deleted_at IS NULL').bind(after.noMileage ? 1 : 0, before.id),
      log(c, { action: 'edited', kind: 'shoot', id: before.id, label: before.name, before, after }),
    ]
  }))
  return c.body(null, 204)
})

app.delete('/shoots/:id', async c => {
  const before = await getShoot(c.env.DB, c.req.param('id'))
  const linked = ['payments', 'expenses', 'trips', 'time_entries'].map(t => `NOT EXISTS (SELECT 1 FROM ${t} WHERE shoot_id = shoots.id AND deleted_at IS NULL)`)
  const [r] = await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE shoots SET deleted_at = ?, version = version + 1 WHERE id = ? AND deleted_at IS NULL
       AND ${linked.join(' AND ')} AND NOT EXISTS (SELECT 1 FROM timers WHERE shoot_id = shoots.id)`,
    ).bind(now(), before.id),
    log(c, { action: 'deleted', kind: 'shoot', id: before.id, label: before.name, before }),
  ])
  if (!r!.meta.changes) throw new Conflict('This shoot still has payments, time, mileage or expenses. Delete those first, so nothing drops out of your taxes by accident.')
  return c.body(null, 204)
})

// Contracts

const isPdf = (b: ArrayBuffer) => new TextDecoder('latin1').decode(b.slice(0, 1024)).includes('%PDF-')

/** The body is the PDF. Its file name comes in a header, so client names stay out of web addresses and logs. */
app.post('/shoots/:id/contracts', async c => {
  const shoot = await getShoot(c.env.DB, c.req.param('id'))
  if (Number(c.req.header('content-length') ?? 0) > MAX_PDF_BYTES) throw new Invalid('That PDF is over the 20 MB limit.')
  let name: string
  try {
    name = decodeURIComponent(c.req.header('x-file-name') ?? '')
  } catch {
    name = ''
  }
  name = name.replace(/[\u0000-\u001f\u007f/\\]/g, '').trim().slice(0, 200) || 'Contract.pdf'
  const file = await c.req.arrayBuffer()
  if (file.byteLength > MAX_PDF_BYTES) throw new Invalid('That PDF is over the 20 MB limit.')
  if (!isPdf(file)) throw new Invalid('That file isn\'t a PDF.')
  const contract: Contract = { id: crypto.randomUUID(), shootId: shoot.id, name, size: file.byteLength, createdAt: now() }
  const key = `contracts/${contract.id}.pdf`
  await c.env.FILES.put(key, file, { httpMetadata: { contentType: 'application/pdf' } })
  try {
    await save(c, c.env.DB.prepare(
      `INSERT INTO contracts (id, shoot_id, file_key, name, size, created_at)
       SELECT ?, id, ?, ?, ?, ? FROM shoots WHERE id = ? AND deleted_at IS NULL`,
    ).bind(contract.id, key, name, contract.size, contract.createdAt, shoot.id),
    { action: 'added', kind: 'contract', id: contract.id, label: `${name} (${shoot.name})`, after: contract })
  } catch (e) {
    await c.env.FILES.delete(key)
    throw e
  }
  return c.json(contract, 201)
})

async function getContract(db: D1Database, id: string) {
  const r = await db.prepare(
    `SELECT k.id, k.name, k.file_key AS fileKey, s.name AS shoot FROM contracts k JOIN shoots s ON s.id = k.shoot_id
     WHERE k.id = ? AND k.deleted_at IS NULL AND s.deleted_at IS NULL`,
  ).bind(id).first<{ id: string; name: string; fileKey: string; shoot: string }>()
  if (!r) throw new NotFound('That contract was not found. It may have been removed.')
  return r
}

app.get('/contracts/:id', async c => {
  const k = await getContract(c.env.DB, c.req.param('id'))
  const file = await c.env.FILES.get(k.fileKey)
  if (!file) throw new NotFound('The PDF file is missing from storage.')
  const how = c.req.query('download') ? 'attachment' : 'inline'
  return c.body(file.body as unknown as ReadableStream, 200, {
    'Content-Type': 'application/pdf',
    'Content-Length': String(file.size),
    'Content-Disposition': `${how}; filename*=UTF-8''${encodeURIComponent(k.name).replace(/['()*]/g, x => '%' + x.charCodeAt(0).toString(16).toUpperCase())}`,
  })
})

app.delete('/contracts/:id', async c => {
  const k = await getContract(c.env.DB, c.req.param('id'))
  await save(c, c.env.DB.prepare('UPDATE contracts SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL').bind(now(), k.id),
    { action: 'deleted', kind: 'contract', id: k.id, label: `${k.name} (${k.shoot})` })
  return c.body(null, 204)
})

// Settings, deleted items and history

const usual = (body: Record<string, unknown>) => ({
  priceCents: price(body.priceCents),
  deliveryWeeks: whole(body.deliveryWeeks, 1, 104, 'Enter delivery as whole weeks, from 1 to 104.'),
})

app.post('/types', async c => {
  const body = asObject(await c.req.json())
  const type: ShootType = { name: text(body, 'name', 'Type', 50, true), ...usual(body) }
  const { results } = await c.env.DB.prepare('SELECT name FROM shoot_types').all<{ name: string }>()
  const same = results.find(t => t.name.toLowerCase() === type.name.toLowerCase())
  if (same) throw new Conflict(`There is already a type called ${same.name}.`)
  await save(c, c.env.DB.prepare('INSERT INTO shoot_types (name, price_cents, delivery_weeks, sort) SELECT ?, ?, ?, coalesce(max(sort), 0) + 1 FROM shoot_types')
    .bind(type.name, type.priceCents, type.deliveryWeeks),
  { action: 'added', kind: 'shoot type', id: type.name, label: type.name, after: type })
  return c.json(type, 201)
})

app.put('/types/:name', async c => {
  const { priceCents, deliveryWeeks } = usual(asObject(await c.req.json()))
  const name = c.req.param('name')
  const before = await c.env.DB.prepare('SELECT name, price_cents AS priceCents, delivery_weeks AS deliveryWeeks FROM shoot_types WHERE name = ?').bind(name).first<ShootType>()
  if (!before) throw new NotFound('That type was not found.')
  const after: ShootType = { name, priceCents, deliveryWeeks }
  if (before.priceCents !== priceCents || before.deliveryWeeks !== deliveryWeeks)
    await save(c, c.env.DB.prepare('UPDATE shoot_types SET price_cents = ?, delivery_weeks = ? WHERE name = ?').bind(priceCents, deliveryWeeks, name),
      { action: 'edited', kind: 'usual price and delivery for', id: name, label: name, before, after })
  return c.json(after)
})

const HOURS = "iif(minutes >= 60, (minutes / 60) || ' h ', '') || iif(minutes % 60 OR minutes < 60, (minutes % 60) || ' min ', '') || 'of '"
const TABLES: Record<Kind, { table: string; label: string; needsShoot: boolean }> = {
  contact: { table: 'contacts', label: "trim(x.first || ' ' || x.last)", needsShoot: false },
  shoot: { table: 'shoots', label: 'x.name', needsShoot: false },
  contract: { table: 'contracts', label: "x.name || ' (' || s.name || ')'", needsShoot: true },
  payment: { table: 'payments', label: "printf('$%.2f', x.amount_cents / 100.0) || ' for ' || s.name", needsShoot: true },
  expense: { table: 'expenses', label: "x.what || printf(', $%.2f', x.amount_cents / 100.0)", needsShoot: true },
  trip: { table: 'trips', label: "x.place || printf(', %.1f miles', x.miles_x100 / 100.0)", needsShoot: true },
  location: { table: 'locations', label: 'x.name', needsShoot: false },
  time: { table: 'time_entries', label: `${HOURS.replaceAll('minutes', 'x.minutes')} || lower(x.type) || coalesce(' for ' || s.name, '')`, needsShoot: true },
}
/** Deleted records that can still come back. One that belongs to a deleted shoot has to wait for the shoot. */
const deletedSql = (kind: Kind, where = '') => {
  const t = TABLES[kind]
  return `SELECT '${kind}' AS kind, x.id AS id, ${t.label} AS label, x.deleted_at AS deletedAt FROM ${t.table} x
    ${t.needsShoot ? 'LEFT JOIN shoots s ON s.id = x.shoot_id' : ''} WHERE x.deleted_at > ? ${t.needsShoot ? 'AND s.deleted_at IS NULL' : ''} ${where}`
}

app.get('/deleted', async c => {
  const r = await c.env.DB.batch<Deleted>((Object.keys(TABLES) as Kind[]).map(k => c.env.DB.prepare(deletedSql(k)).bind(cutoff())))
  return c.json(r.flatMap(x => x.results).sort((a, b) => (a.deletedAt < b.deletedAt ? 1 : -1)))
})

app.post('/deleted/:kind/:id/restore', async c => {
  const kind = c.req.param('kind') as Kind
  const id = c.req.param('id')
  if (!Object.hasOwn(TABLES, kind)) throw new NotFound('Not found.')
  const row = await c.env.DB.prepare(deletedSql(kind, 'AND x.id = ?')).bind(cutoff(), id).first<Deleted>()
  if (!row) throw new NotFound('That can no longer be restored.')
  if (kind === 'payment') {
    const p = (await c.env.DB.prepare(`SELECT ${PAYMENT} FROM payments WHERE id = ?`).bind(id).first<Payment>())!
    await guardPayments(c, [{ shoot: await getShoot(c.env.DB, p.shootId), change: l => [...l, p] }])
  }
  if (kind === 'location') await nameIsFree(c, row.label, id)
  const batch = [
    c.env.DB.prepare(`UPDATE ${TABLES[kind].table} SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL`).bind(id),
    log(c, { action: 'restored', kind, id, label: row.label }),
  ]
  // a shoot always needs its client, so bring the client back too
  if (kind === 'shoot') {
    const client = await c.env.DB.prepare(
      'SELECT id, first, last FROM contacts WHERE id = (SELECT contact_id FROM shoots WHERE id = ?) AND deleted_at IS NOT NULL',
    ).bind(id).first<{ id: string; first: string; last: string }>()
    if (client) batch.push(
      c.env.DB.prepare('UPDATE contacts SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL').bind(client.id),
      log(c, { action: 'restored', kind: 'contact', id: client.id, label: fullName(client) }))
  }
  await c.env.DB.batch(batch)
  return c.body(null, 204)
})

app.get('/changes', async c => {
  const { results } = await c.env.DB.prepare(
    'SELECT id, at, who, action, kind, record_id AS recordId, label, before, after FROM changes ORDER BY id DESC LIMIT 200',
  ).all<Omit<Change, 'fields'> & { before: string | null; after: string | null }>()
  return c.json(results.map(({ before, after, ...r }): Change => {
    const a = before && after ? JSON.parse(before) : {}
    const b = before && after ? JSON.parse(after) : {}
    return { ...r, fields: Object.keys(b).filter(k => k !== 'version' && a[k] !== b[k]) }
  }))
})

/** Permanently removes things deleted more than 30 days ago, along with their PDFs. */
export async function purge(env: Env) {
  const old = cutoff()
  const gone = `SELECT id FROM shoots WHERE deleted_at <= ?1`
  const { results } = await env.DB.prepare(`SELECT file_key AS key FROM contracts WHERE deleted_at <= ?1 OR shoot_id IN (${gone})`).bind(old).all<{ key: string }>()
  for (let i = 0; i < results.length; i += 1000) await env.FILES.delete(results.slice(i, i + 1000).map(r => r.key))
  await env.DB.batch([
    ...['payments', 'expenses', 'trips', 'time_entries'].map(t => env.DB.prepare(`DELETE FROM ${t} WHERE deleted_at <= ?1 OR shoot_id IN (${gone})`).bind(old)),
    env.DB.prepare(`DELETE FROM contracts WHERE deleted_at <= ?1 OR shoot_id IN (${gone})`).bind(old),
    env.DB.prepare('DELETE FROM shoots WHERE deleted_at <= ?1').bind(old),
    env.DB.prepare('DELETE FROM locations WHERE deleted_at <= ?1').bind(old),
    env.DB.prepare('DELETE FROM contacts WHERE deleted_at <= ?1 AND NOT EXISTS (SELECT 1 FROM shoots WHERE contact_id = contacts.id)').bind(old),
  ])
}

export default {
  fetch: app.fetch as unknown as ExportedHandlerFetchHandler<Env>,
  scheduled: (_e, env) => purge(env),
} satisfies ExportedHandler<Env>
