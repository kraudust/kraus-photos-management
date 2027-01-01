import { readAddress } from '../shared/address.ts'
import { emailsOf, formatPhone, isDate } from '../shared/logic.ts'
import {
  CATEGORIES, type ContactInput, type ExpenseInput, type LocationInput, type PaymentInput, type ShootInput, STATUSES, type Status, TIME_TYPES, type TimeInput, type TimeType, type TripInput,
} from '../shared/types.ts'

/** A problem the person can fix. Its message is shown to them as is. */
export class Invalid extends Error {}

type Body = Record<string, unknown>
export function asObject(v: unknown): Body {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Invalid('Nothing was sent to save.')
  return v as Body
}

export function text(b: Body, key: string, label: string, max: number, required = false) {
  const v = b[key] ?? ''
  if (typeof v !== 'string') throw new Invalid(`${label} must be text.`)
  const t = v.trim()
  if (required && !t) throw new Invalid(`${label} is required.`)
  if (t.length > max) throw new Invalid(`${label} is too long. The limit is ${max} characters.`)
  return t
}

export function price(v: unknown) {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0 || v > 10_000_000)
    throw new Invalid('Enter a price between $0 and $100,000.')
  return v
}

export function dateOf(b: Body, key = 'date') {
  const d = text(b, key, 'Date', 10, true)
  if (!isDate(d)) throw new Invalid('Enter a real date.')
  return d
}

export function whole(v: unknown, min: number, max: number, problem: string) {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max) throw new Invalid(problem)
  return v
}
const amount = (v: unknown) => whole(v, 1, 10_000_000, 'Enter an amount between $0.01 and $100,000.')

function shootId(b: Body) {
  if (b.shootId === null) return null
  if (typeof b.shootId !== 'string' || !b.shootId) throw new Invalid('Pick a shoot.')
  return b.shootId
}

/** A refund is a negative payment. */
function received(v: unknown) {
  const n = whole(v, -10_000_000, 10_000_000, 'Enter an amount between $0.01 and $100,000.')
  if (!n) throw new Invalid('Enter an amount between $0.01 and $100,000.')
  return n
}

export function paymentInput(v: unknown): PaymentInput {
  const b = asObject(v)
  const id = shootId(b)
  if (!id) throw new Invalid('Pick a shoot.')
  return { shootId: id, date: dateOf(b), amountCents: received(b.amountCents), note: text(b, 'note', 'Note', 500) }
}

export function expenseInput(v: unknown): ExpenseInput {
  const b = asObject(v)
  const category = text(b, 'category', 'Tax category', 50, true)
  if (!(CATEGORIES as readonly string[]).includes(category)) throw new Invalid('Pick a tax category.')
  return { shootId: shootId(b), date: dateOf(b), what: text(b, 'what', 'What it was', 200, true), category, amountCents: amount(b.amountCents) }
}

export const milesX100 = (v: unknown) => whole(v, 1, 1_000_000, 'Enter miles between 0.01 and 10,000.')

export function addressOf(b: Body) {
  const a = readAddress(text(b, 'address', 'Address', 300, true))
  if ('problem' in a) throw new Invalid(a.problem)
  return a.ok
}

export function locationInput(v: unknown): LocationInput {
  const b = asObject(v)
  return {
    name: text(b, 'name', 'Location name', 200, true), address: addressOf(b),
    milesX100: milesX100(b.milesX100),
  }
}

export function tripInput(v: unknown): TripInput {
  const b = asObject(v)
  return {
    shootId: shootId(b), date: dateOf(b), place: text(b, 'place', 'Place or reason', 200, true),
    milesX100: milesX100(b.milesX100),
  }
}

export function timeType(v: unknown): TimeType {
  if (!TIME_TYPES.includes(v as TimeType)) throw new Invalid('Pick a type of time.')
  return v as TimeType
}

export function timeInput(v: unknown): TimeInput {
  const b = asObject(v)
  return { shootId: shootId(b), date: dateOf(b), type: timeType(b.type), minutes: whole(b.minutes, 1, 1440, 'Enter a time between 1 minute and 24 hours.') }
}

export function contactInput(v: unknown): ContactInput {
  const b = asObject(v)
  const emails = emailsOf(text(b, 'email', 'Email', 300))
  const bad = emails.find(e => !/^[^@\s]+@[^@\s]+\.[^@\s.]+$/.test(e))
  if (bad) throw new Invalid(`"${bad}" doesn't look like an email address.`)
  return {
    first: text(b, 'first', 'First name', 100, true),
    last: text(b, 'last', 'Last name', 100),
    email: emails.join(', '),
    phone: formatPhone(text(b, 'phone', 'Phone', 100)),
    notes: text(b, 'notes', 'Notes', 5000),
    onEmailList: b.onEmailList !== false,
  }
}

export function status(v: unknown): Status {
  if (!STATUSES.includes(v as Status)) throw new Invalid('Pick a status.')
  return v as Status
}

export function shootInput(v: unknown): Omit<ShootInput, 'contactId'> {
  const b = asObject(v)
  const date = dateOf(b)
  const dueDate = b.dueDate ? dateOf(b, 'dueDate') : ''
  if (dueDate && dueDate < date) throw new Invalid("The delivery due date can't be before the shoot.")
  return {
    name: text(b, 'name', 'Shoot name', 200, true),
    type: text(b, 'type', 'Type', 50, true),
    date,
    dueDate,
    place: text(b, 'place', 'Place', 200),
    priceCents: price(b.priceCents),
    status: status(b.status ?? 'Booked'),
  }
}

export function version(v: unknown) {
  if (typeof v !== 'number' || !Number.isInteger(v)) throw new Invalid('Reload the page and try again.')
  return v
}
