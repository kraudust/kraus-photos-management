import type { Contact, Shoot, TaxRate } from './types.ts'

/** Whole-number division, rounding halves up. Both numbers must be 0 or more. */
export const divRound = (n: number, d: number) => Math.floor((2 * n + d) / (2 * d))

export function rateOn(date: string, rates: TaxRate[]): TaxRate {
  const inForce = rates.filter(r => r.startsOn <= date).sort((a, b) => (a.startsOn < b.startsOn ? 1 : -1))[0]
  if (!inForce) throw new Error(`No sales tax rate covers ${date}`)
  return inForce
}

/** What the client is charged: session price plus sales tax, in cents. */
export function charge(priceCents: number, date: string, rates: TaxRate[]) {
  const r = rateOn(date, rates)
  const bp = r.stateBp + r.cityBp
  const total = divRound(priceCents * (10000 + bp), 10000)
  return { price: priceCents, tax: total - priceCents, total, percent: bp / 100 }
}

/** Reads typed money such as "$1,250.50" as cents. Null when it isn't a valid amount. */
export function parseMoney(text: string): number | null {
  const m = text.trim().match(/^\$?\s*((?:\d+|\d{1,3}(?:,\d{3})+)?)(?:\.(\d{0,2}))?$/)
  if (!m || (!m[1] && !m[2])) return null
  return Number((m[1] || '0').replaceAll(',', '')) * 100 + Number((m[2] ?? '').padEnd(2, '0'))
}

export const usd = (cents: number) =>
  (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' })

/** True only for real calendar dates from 2000 on, written YYYY-MM-DD. */
export function isDate(s: string) {
  if (!/^20\d\d-\d\d-\d\d$/.test(s)) return false
  const d = new Date(s + 'T00:00:00Z')
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

export const addDays = (day: string, n: number) => new Date(Date.parse(day + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10)
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 864e5)
/** Such as "3 weeks" or "10 days". */
export const showDays = (n: number) => (n && n % 7 === 0 ? `${n / 7} week${n === 7 ? '' : 's'}` : `${n} day${n === 1 ? '' : 's'}`)

export const fullName = (c: { first: string; last: string }) => [c.first, c.last].filter(Boolean).join(' ')
export const listName = (c: { first: string; last: string }) => (c.last ? `${c.last}, ${c.first}` : c.first)

const cmp = (a: string, b: string) => a.localeCompare(b, 'en', { sensitivity: 'base' })
export const byLastName = (a: Contact, b: Contact) => cmp(a.last || a.first, b.last || b.first) || cmp(a.first, b.first)
export const newestFirst = (a: Shoot, b: Shoot) => (a.date < b.date ? 1 : a.date > b.date ? -1 : cmp(a.name, b.name))

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
/** Every word typed must appear somewhere. Phone numbers match with or without punctuation. */
/** Writes US numbers as (520) 555-0112, with any extension after. Other numbers stay as typed. */
export function formatPhone(text: string) {
  const [, number = '', ext] = /^(.*?)(?:\s*(?:x|ext\.?|extension)\s*(\d{1,6}))?$/i.exec(text.trim()) ?? []
  const m = /^(?:\+?1)?([2-9]\d{2})(\d{3})(\d{4})$/.exec(number.replace(/[\s().\-\u2010-\u2015]/g, ''))
  return m ? `(${m[1]}) ${m[2]}-${m[3]}${ext ? ` ext. ${ext}` : ''}` : text.trim()
}

export function matches(query: string, fields: string[], phones: string[] = []) {
  const text = fold([...fields, ...phones].join(' \n '))
  if (fold(query).trim().split(/\s+/).every(w => text.includes(w))) return true
  const digits = query.replace(/\D/g, '')
  return digits.length >= 3 && !/\p{L}/u.test(query) && phones.some(p => p.replace(/\D/g, '').includes(digits))
}

/** A contact can have several emails separated by commas, semicolons or spaces. */
export const emailsOf = (email: string) => email.split(/[,;\s]+/).filter(Boolean)

export function emailList(contacts: Contact[]) {
  const seen = new Map<string, string>()
  for (const c of contacts)
    if (c.onEmailList) for (const e of emailsOf(c.email)) if (!seen.has(e.toLowerCase())) seen.set(e.toLowerCase(), e)
  return [...seen.values()]
}

/** Reads typed miles such as "32.8" as hundredths of a mile. Null when it isn't a valid distance. */
export const parseMiles = (text: string) => (/\$/.test(text) ? null : parseMoney(text))
export const showMiles = (x100: number) => (x100 / 100).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 2 })
export const showHours = (minutes: number) => {
  const h = Math.floor(minutes / 60), m = Math.round(minutes % 60)
  return [h && `${h} h`, (m || !h) && `${m} min`].filter(Boolean).join(' ')
}
