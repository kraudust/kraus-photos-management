import type { D1Database, D1PreparedStatement, R2Bucket } from '@cloudflare/workers-types'
import type { Context } from 'hono'
import { quarterEffect, quarterName } from '../shared/books.ts'
import type { Contact, Location, Payment, Shoot, TaxRate } from '../shared/types.ts'
import { addressOf, Invalid, milesX100 } from './validate.ts'

export interface Env {
  DB: D1Database
  FILES: R2Bucket
  /** Set only on a Mac running the app locally, and ignored anywhere but localhost. */
  LOCAL_USER?: string
  /** The Cloudflare team that signs people in, such as my-team.cloudflareaccess.com. */
  ACCESS_TEAM?: string
  /** The audience tag of the Access application in front of this app. */
  ACCESS_AUD?: string
  /** Who may use the app, and the name to show for each: "a@example.com=Ada, b@example.com=Ben". */
  PEOPLE?: string
}
export type App = { Bindings: Env; Variables: { user: string } }
export type Ctx = Context<App>

export const KEEP_DAYS = 30
export const now = () => new Date().toISOString()
export const cutoff = () => new Date(Date.now() - KEEP_DAYS * 864e5).toISOString()

export class Conflict extends Error {}
export class NotFound extends Error {}
const STALE = 'This was changed somewhere else since you opened it. Close this, check the latest version, then try again.'

export const CONTACT = 'id, first, last, email, phone, notes, on_email_list AS onEmailList, version'
export const SHOOT = 'id, contact_id AS contactId, name, type, date, due_date AS dueDate, place, price_cents AS priceCents, status, time_unknown AS timeUnknown, no_mileage AS noMileage, cancelled, version'
export const toContact = (r: Record<string, unknown>) => ({ ...r, onEmailList: r.onEmailList === 1 }) as unknown as Contact

export async function getContact(db: D1Database, id: string) {
  const r = await db.prepare(`SELECT ${CONTACT} FROM contacts WHERE id = ? AND deleted_at IS NULL`).bind(id).first()
  if (!r) throw new NotFound('That contact was not found. It may have been deleted.')
  return toContact(r)
}
export async function getShoot(db: D1Database, id: string) {
  const r = await db.prepare(`SELECT ${SHOOT} FROM shoots WHERE id = ? AND deleted_at IS NULL`).bind(id).first()
  if (!r) throw new NotFound('That shoot was not found. It may have been deleted.')
  return { ...r, timeUnknown: r.timeUnknown === 1, noMileage: r.noMileage === 1, cancelled: r.cancelled === 1 } as unknown as Shoot
}

export interface Entry { action: string; kind: string; id: string; label: string; before?: unknown; after?: unknown }
/** Adds to the change history, but only if the statement just before it in the batch changed something. */
export const log = (c: Ctx, e: Entry) =>
  c.env.DB.prepare(
    `INSERT INTO changes (at, who, action, kind, record_id, label, before, after)
     SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() > 0`,
  ).bind(now(), c.get('user'), e.action, e.kind, e.id, e.label,
    e.before ? JSON.stringify(e.before) : null, e.after ? JSON.stringify(e.after) : null)

/** Runs a change with its history entry, and anything else that goes with it. All of it happens or none of it does. */
export async function save(c: Ctx, change: D1PreparedStatement, entry: Entry, extra: D1PreparedStatement[] = []) {
  const [r] = await c.env.DB.batch([change, log(c, entry), ...extra])
  if (!r?.meta.changes) throw new Conflict(STALE)
}

/**
 * Saves a place typed on a shoot or trip as a location. If it's already saved, this only fills in what it's missing.
 * details is absent when there is nothing to save. Otherwise it has the miles, and the address for a new place.
 * These run right after a history entry, so changes() says whether the change they go with really happened.
 */
export async function rememberPlace(c: Ctx, place: string, details: unknown): Promise<D1PreparedStatement[]> {
  if (!place || typeof details !== 'object' || details === null) return []
  const b = details as Record<string, unknown>
  const miles = milesX100(b.milesX100)
  const old = await c.env.DB.prepare('SELECT id, name, miles_x100 AS milesX100, address, version FROM locations WHERE name = ? COLLATE NOCASE AND deleted_at IS NULL').bind(place).first<Location>()
  if (!old) {
    const x: Location = { id: crypto.randomUUID(), name: place, milesX100: miles, address: addressOf(b), version: 1 }
    return [
      c.env.DB.prepare('INSERT INTO locations (id, name, miles_x100, address, created_at) SELECT ?, ?, ?, ?, ? WHERE changes() > 0 ON CONFLICT DO NOTHING').bind(x.id, x.name, x.milesX100, x.address, now()),
      log(c, { action: 'added', kind: 'location', id: x.id, label: x.name, after: x }),
    ]
  }
  const after: Location = { ...old, milesX100: old.milesX100 ?? miles, address: old.address || (b.address ? addressOf(b) : ''), version: old.version + 1 }
  if (after.milesX100 === old.milesX100 && after.address === old.address) return []
  return [
    c.env.DB.prepare('UPDATE locations SET miles_x100 = ?, address = ?, version = version + 1 WHERE id = ? AND version = ? AND deleted_at IS NULL AND changes() > 0').bind(after.milesX100, after.address, old.id, old.version),
    log(c, { action: 'edited', kind: 'location', id: old.id, label: old.name, before: old, after }),
  ]
}

export const PAYMENT = 'id, shoot_id AS shootId, date, amount_cents AS amountCents, note, created_at AS createdAt, version'
export const TAX_RATE = 'starts_on AS startsOn, state_bp AS stateBp, city_bp AS cityBp'
export const taxRates = async (db: D1Database) => (await db.prepare(`SELECT ${TAX_RATE} FROM tax_rates`).all<TaxRate>()).results

/**
 * Refuses a change that would refund more than a shoot was paid, or alter a quarter already filed. Changing a price, or adding an earlier payment,
 * can turn a later payment into a tip, so this compares the shoot's whole effect before and after.
 */
export async function guardPayments(c: Ctx, checks: { shoot: Shoot; next?: Shoot; change?: (p: Payment[]) => Payment[] }[]) {
  const { results: filed } = await c.env.DB.prepare('SELECT quarter FROM filed_quarters').all<{ quarter: string }>()
  const rates = await taxRates(c.env.DB)
  for (const { shoot, next, change } of checks) {
    const { results } = await c.env.DB.prepare(`SELECT ${PAYMENT} FROM payments WHERE shoot_id = ? AND deleted_at IS NULL`).bind(shoot.id).all<Payment>()
    const changed = change ? change(results) : results
    if (change && changed.reduce((a, p) => a + p.amountCents, 0) < 0) throw new Invalid('Refunds on this shoot would come to more than was paid for it.')
    const before = quarterEffect(shoot, results, rates)
    const after = quarterEffect(next ?? shoot, changed, rates)
    for (const { quarter } of filed)
      if (before.get(quarter) !== after.get(quarter))
        throw new Conflict(`Sales tax for ${quarterName(quarter)} is already filed, and this would change it. Unlock that quarter on the Taxes page first.`)
  }
}
