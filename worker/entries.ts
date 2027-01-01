// Payments, expenses, mileage and time, which all save the same way, plus the timer.
import { Hono } from 'hono'
import { showHours, showMiles, usd } from '../shared/logic.ts'
import type { Expense, ExpenseInput, Payment, PaymentInput, TimeEntry, TimeInput, Timer, Trip, TripInput } from '../shared/types.ts'
import { type App, Conflict, type Ctx, getShoot, guardPayments, log, NotFound, now, PAYMENT, rememberPlace, save } from './core.ts'
import { asObject, dateOf, expenseInput, Invalid, paymentInput, timeInput, timeType, tripInput, version, whole } from './validate.ts'

type Input = PaymentInput | ExpenseInput | TripInput | TimeInput
type Row = Payment | Expense | Trip | TimeEntry
interface Entry {
  kind: string
  table: string
  parse: (v: unknown) => Input
  /** Field names and the columns they are saved in. */
  columns: Record<string, string>
  select: string
  label: (x: never, shoot: string) => string
}
const common = { shootId: 'shoot_id', date: 'date' }
const TIME = 'id, shoot_id AS shootId, date, type, minutes, person, source, version'
const ENTRIES: Record<string, Entry> = {
  payments: {
    kind: 'payment', table: 'payments', parse: paymentInput, select: PAYMENT,
    columns: { ...common, amountCents: 'amount_cents', note: 'note' },
    label: (x: Payment, shoot) => `${usd(x.amountCents)} for ${shoot}`,
  },
  expenses: {
    kind: 'expense', table: 'expenses', parse: expenseInput,
    select: 'id, shoot_id AS shootId, date, what, category, amount_cents AS amountCents, version',
    columns: { ...common, what: 'what', category: 'category', amountCents: 'amount_cents' },
    label: (x: Expense) => `${x.what}, ${usd(x.amountCents)}`,
  },
  trips: {
    kind: 'trip', table: 'trips', parse: tripInput, select: 'id, shoot_id AS shootId, date, place, miles_x100 AS milesX100, version',
    columns: { ...common, place: 'place', milesX100: 'miles_x100' },
    label: (x: Trip) => `${x.place}, ${showMiles(x.milesX100)} miles`,
  },
  time: {
    kind: 'time', table: 'time_entries', parse: timeInput, select: TIME,
    columns: { ...common, type: 'type', minutes: 'minutes' },
    label: (x: TimeEntry, shoot) => `${showHours(x.minutes)} of ${x.type.toLowerCase()}${shoot && ` for ${shoot}`}`,
  },
}

export const entries = new Hono<App>()
const PATH = '/:entry{payments|expenses|trips|time}'
const SHOOT_OK = '(? IS NULL OR EXISTS (SELECT 1 FROM shoots WHERE id = ? AND deleted_at IS NULL))'

async function read(c: Ctx, e: Entry) {
  const r = await c.env.DB.prepare(`SELECT ${e.select} FROM ${e.table} WHERE id = ? AND deleted_at IS NULL`).bind(c.req.param('id')!).first<Row>()
  if (!r) throw new NotFound('That was not found. It may have been deleted.')
  return r
}
const shootFor = async (c: Ctx, x: Input) => (x.shootId ? await getShoot(c.env.DB, x.shootId) : null)
const labelOf = (e: Entry, x: Row, shoot: { name: string } | null) => e.label(x as never, shoot?.name ?? '')

const places = async (c: Ctx, e: Entry, x: Input, body: Record<string, unknown>) =>
  e.kind === 'trip' && typeof body.newLocation === 'object' && body.newLocation ? rememberPlace(c, (x as TripInput).place, { ...body.newLocation, milesX100: (x as TripInput).milesX100 }) : []

async function checkInput(c: Ctx, e: Entry, x: Input) {
  if (e.kind !== 'trip') return
  const first = await c.env.DB.prepare('SELECT min(starts_on) AS d FROM mileage_rates').first<{ d: string }>()
  if (x.date < first!.d) throw new Invalid('There is no mileage rate for that date. Add one in Settings first.')
}

entries.post(PATH, async c => {
  const e = ENTRIES[c.req.param('entry')]!
  const body = asObject(await c.req.json())
  const input = e.parse(body)
  await checkInput(c, e, input)
  const shoot = await shootFor(c, input)
  const id = crypto.randomUUID(), createdAt = now()
  const extra: Record<string, string> = e.kind === 'time' ? { person: c.get('user'), source: 'Typed in' } : {}
  const row = { id, ...input, ...extra, version: 1, ...(e.kind === 'payment' && { createdAt }) } as Row
  if (e.kind === 'payment') await guardPayments(c, [{ shoot: shoot!, change: l => [...l, row as Payment] }])
  const keys = Object.keys(e.columns)
  await save(c, c.env.DB.prepare(
    `INSERT INTO ${e.table} (id, created_at, ${[...keys.map(k => e.columns[k]), ...Object.keys(extra)].join(', ')})
     SELECT ?, ?, ${[...keys, ...Object.keys(extra)].map(() => '?').join(', ')} WHERE ${SHOOT_OK}`,
  ).bind(id, createdAt, ...keys.map(k => (input as unknown as Record<string, string | number | null>)[k]!), ...Object.values(extra), input.shootId, input.shootId),
  { action: 'added', kind: e.kind, id, label: labelOf(e, row, shoot), after: row }, await places(c, e, input, body))
  return c.json(row, 201)
})

entries.put(`${PATH}/:id`, async c => {
  const e = ENTRIES[c.req.param('entry')]!
  const body = asObject(await c.req.json())
  const input = e.parse(body)
  const v = version(body.version)
  await checkInput(c, e, input)
  const before = await read(c, e)
  const shoot = await shootFor(c, input)
  const after = { ...before, ...input, version: v + 1 } as Row
  if (e.kind === 'payment') {
    const p = after as Payment
    await guardPayments(c, before.shootId === p.shootId
      ? [{ shoot: shoot!, change: l => l.map(x => (x.id === p.id ? p : x)) }]
      : [{ shoot: await getShoot(c.env.DB, before.shootId!), change: l => l.filter(x => x.id !== p.id) }, { shoot: shoot!, change: l => [...l, p] }])
  }
  const keys = Object.keys(e.columns)
  await save(c, c.env.DB.prepare(
    `UPDATE ${e.table} SET ${keys.map(k => `${e.columns[k]} = ?`).join(', ')}, version = version + 1
     WHERE id = ? AND version = ? AND deleted_at IS NULL AND ${SHOOT_OK}`,
  ).bind(...keys.map(k => (input as unknown as Record<string, string | number | null>)[k]!), before.id, v, input.shootId, input.shootId),
  { action: 'edited', kind: e.kind, id: before.id, label: labelOf(e, after, shoot), before, after }, await places(c, e, input, body))
  return c.json(after)
})

entries.delete(`${PATH}/:id`, async c => {
  const e = ENTRIES[c.req.param('entry')]!
  const before = await read(c, e)
  const shoot = await shootFor(c, before)
  if (e.kind === 'payment') await guardPayments(c, [{ shoot: shoot!, change: l => l.filter(x => x.id !== before.id) }])
  await save(c, c.env.DB.prepare(`UPDATE ${e.table} SET deleted_at = ?, version = version + 1 WHERE id = ? AND deleted_at IS NULL`).bind(now(), before.id),
    { action: 'deleted', kind: e.kind, id: before.id, label: labelOf(e, before, shoot), before })
  return c.body(null, 204)
})

// Timer. startedAt says which timer the person was looking at, so a second window can't stop or save it twice.

const running = (c: Ctx) =>
  c.env.DB.prepare('SELECT shoot_id AS shootId, type, started_at AS startedAt FROM timers WHERE person = ?').bind(c.get('user')).first<Timer>()
const MOVED_ON = 'That timer was already stopped or switched somewhere else.'

/** Statements that turn the running timer into a time entry. date is the day it started, where the person is. */
async function stopping(c: Ctx, t: Timer, body: Record<string, unknown>) {
  const date = dateOf(body)
  if (Math.abs(Date.parse(date + 'T12:00:00Z') - Date.parse(t.startedAt)) > 2 * 864e5) throw new Invalid("That isn't the day the timer started.")
  const elapsed = Math.max(1, Math.round((Date.now() - Date.parse(t.startedAt)) / 6e4))
  if (body.minutes === undefined && elapsed > 1440) throw new Invalid('This timer ran for more than a day. Enter how long you really worked.')
  const minutes = body.minutes === undefined ? elapsed : whole(body.minutes, 1, Math.min(1440, elapsed), 'Enter a time no longer than the timer ran, up to 24 hours.')
  const entry: TimeEntry = { id: crypto.randomUUID(), shootId: t.shootId, date, type: t.type, minutes, person: c.get('user'), source: 'Timer', version: 1 }
  const shoot = await shootFor(c, entry)
  return {
    entry,
    batch: [
      c.env.DB.prepare(
        `INSERT INTO time_entries (id, shoot_id, date, type, minutes, person, source, created_at)
         SELECT ?, shoot_id, ?, type, ?, person, 'Timer', ? FROM timers WHERE person = ? AND started_at = ?`,
      ).bind(entry.id, date, minutes, now(), entry.person, t.startedAt),
      log(c, { action: 'added', kind: 'time', id: entry.id, label: labelOf(ENTRIES.time!, entry, shoot), after: entry }),
      c.env.DB.prepare('DELETE FROM timers WHERE person = ? AND started_at = ?').bind(entry.person, t.startedAt),
    ],
  }
}

/** Starts a timer. If one is running, its time is saved first. */
entries.post('/timer/start', async c => {
  const body = asObject(await c.req.json())
  const type = timeType(body.type)
  const shootId = body.shootId === null ? null : typeof body.shootId === 'string' ? (await getShoot(c.env.DB, body.shootId)).id : null
  if (body.shootId !== null && !shootId) throw new Invalid('Pick a shoot.')
  const old = await running(c)
  if ((old?.startedAt ?? null) !== (body.running ?? null)) throw new Conflict(old ? 'A timer is already running in another window.' : MOVED_ON)
  const stop = old && (await stopping(c, old, body))
  const startedAt = now()
  const r = await c.env.DB.batch([
    ...(stop?.batch ?? []),
    c.env.DB.prepare('INSERT INTO timers (person, shoot_id, type, started_at) VALUES (?, ?, ?, ?) ON CONFLICT (person) DO NOTHING').bind(c.get('user'), shootId, type, startedAt),
  ])
  if (!r.at(-1)!.meta.changes) throw new Conflict('A timer is already running in another window.')
  return c.json({ timer: { shootId, type, startedAt } satisfies Timer, saved: stop?.entry ?? null }, 201)
})

entries.post('/timer/stop', async c => {
  const body = asObject(await c.req.json())
  const t = await running(c)
  if (!t || t.startedAt !== body.running) throw new Conflict(MOVED_ON)
  const { entry, batch } = await stopping(c, t, body)
  const [r] = await c.env.DB.batch(batch)
  if (!r!.meta.changes) throw new Conflict(MOVED_ON)
  return c.json(entry, 201)
})

entries.post('/timer/discard', async c => {
  const body = asObject(await c.req.json())
  const r = await c.env.DB.prepare('DELETE FROM timers WHERE person = ? AND started_at = ?').bind(c.get('user'), String(body.running)).run()
  if (!r.meta.changes) throw new Conflict(MOVED_ON)
  return c.body(null, 204)
})
