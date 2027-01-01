// Every money, tax, mileage and hourly rate rule lives here. The screens, exports, backups and server all use it.
import { charge, divRound, rateOn } from './logic.ts'
import {
  CATEGORIES, type Expense, type FiledQuarter, type MileageRate, type Payment, type Records, type Shoot, type TaxRate,
  TIME_TRACKED_SINCE, TIME_TYPES, type TimeEntry, type TimeType, type Trip,
} from './types.ts'

export const sum = <T>(list: T[], f: (x: T) => number) => list.reduce((a, x) => a + f(x), 0)

// Quarters

export const quarterOf = (date: string) => `${date.slice(0, 4)}-Q${Math.ceil(Number(date.slice(5, 7)) / 3)}`
export const quarterName = (q: string) => `${q.slice(5)} ${q.slice(0, 4)}`
export const quarterEnd = (q: string) => q.slice(0, 4) + ['-03-31', '-06-30', '-09-30', '-12-31'][Number(q[6]) - 1]
/** Returns are due on the 20th of the month after the quarter. */
export const quarterDue = (q: string) => {
  const [y, n] = [Number(q.slice(0, 4)), Number(q[6])]
  return n === 4 ? `${y + 1}-01-20` : `${y}-${String(n * 3 + 1).padStart(2, '0')}-20`
}

// Payments and tips

export interface SplitPayment extends Payment {
  /** The part that pays for the shoot, sales tax included. */
  part: number
  /** Anything beyond what was owed. Not taxed. */
  tip: number
}
const byDate = (a: Payment, b: Payment) =>
  a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.createdAt !== b.createdAt ? (a.createdAt < b.createdAt ? -1 : 1) : a.id < b.id ? -1 : 1

/** Payments pay down what is owed, oldest first. Whatever is left over is a tip. Refunds come out of any tip first. */
export function splitPayments(shoot: Pick<Shoot, 'priceCents' | 'date'>, payments: Payment[], rates: TaxRate[]): SplitPayment[] {
  let owed = charge(shoot.priceCents, shoot.date, rates).total
  let tips = 0
  return [...payments].sort(byDate).map(p => {
    const part = p.amountCents < 0 ? Math.min(0, p.amountCents + tips) : Math.min(owed, p.amountCents)
    const tip = p.amountCents - part
    owed -= part
    tips += tip
    return { ...p, part, tip }
  })
}

// Quarterly sales tax

export interface TaxLines { rate: TaxRate; collected: number; taxable: number; state: number; city: number; tax: number; leftover: number }

/**
 * AZTaxes takes one taxable amount and rounds the state and city lines separately. This finds the taxable amount
 * that adds back up to exactly what was collected. Some totals have none; the odd cent is then left over, as income.
 */
export function solveTax(collected: number, rate: TaxRate): TaxLines {
  const near = divRound(collected * 10000, 10000 + rate.stateBp + rate.cityBp)
  const at = (taxable: number): TaxLines => {
    const state = divRound(taxable * rate.stateBp, 10000)
    const city = divRound(taxable * rate.cityBp, 10000)
    return { rate, collected, taxable, state, city, tax: state + city, leftover: collected - taxable - state - city }
  }
  for (const d of [0, -1, 1]) {
    if (near + d < 0) continue
    const l = at(near + d)
    if (l.leftover === 0) return l
  }
  return at(near)
}

const rateKey = (r: TaxRate) => `${r.stateBp}/${r.cityBp}`

/** What a shoot's payments add to each quarter. Used to make sure nothing changes a quarter that was already filed. */
export function quarterEffect(shoot: Shoot | null, payments: Payment[], rates: TaxRate[]) {
  const out = new Map<string, string>()
  if (!shoot || !payments.length) return out
  const totals = new Map<string, [number, number]>()
  for (const p of splitPayments(shoot, payments, rates)) {
    const t = totals.get(quarterOf(p.date)) ?? [0, 0]
    totals.set(quarterOf(p.date), [t[0] + p.part, t[1] + p.tip])
  }
  const key = rateKey(rateOn(shoot.date, rates))
  for (const [q, t] of totals) out.set(q, `${t[0]}|${t[1]}|${key}`)
  return out
}

export interface Quarter {
  quarter: string
  received: number
  collected: number
  tips: number
  /** One set of AZTaxes lines for each tax rate. There is nearly always just one. */
  lines: TaxLines[]
  taxable: number
  tax: number
  leftover: number
  /** Earned from shoots, without sales tax or tips. */
  income: number
  filed: FiledQuarter | null
}

// Mileage

export function mileageRateOn(date: string, rates: MileageRate[]) {
  const r = rates.filter(x => x.startsOn <= date).sort((a, b) => (a.startsOn < b.startsOn ? 1 : -1))[0]
  if (!r) throw new Error(`No mileage rate covers ${date}`)
  return r
}
export const deduction = (t: Pick<Trip, 'date' | 'milesX100'>, rates: MileageRate[]) =>
  divRound(t.milesX100 * mileageRateOn(t.date, rates).tenthCents, 1000)

// Everything together

const inYear = (year: string) => (x: { date: string }) => !year || x.date.startsWith(year)

export function makeBooks(d: Records) {
  const group = <T extends { shootId: string | null }>(list: T[]) => {
    const m = new Map<string, T[]>()
    for (const x of list) if (x.shootId) (m.get(x.shootId) ?? m.set(x.shootId, []).get(x.shootId)!).push(x)
    return m
  }
  const shoots = new Map(d.shoots.map(s => [s.id, s]))
  const contacts = new Map(d.contacts.map(c => [c.id, c]))
  const pays = group(d.payments), time = group(d.time), trips = group(d.trips), expenses = group(d.expenses)
  const filed = new Map(d.filed.map(f => [f.quarter, f]))

  const splits = new Map(d.shoots.map(s => [s.id, splitPayments(s, pays.get(s.id) ?? [], d.taxRates)]))
  const money = (s: Shoot) => {
    const bill = charge(s.priceCents, s.date, d.taxRates)
    const list = splits.get(s.id) ?? []
    const paid = sum(list, p => p.part)
    const tips = sum(list, p => p.tip)
    const rate = rateOn(s.date, d.taxRates)
    const kept = paid === bill.total ? s.priceCents : divRound(paid * 10000, 10000 + rate.stateBp + rate.cityBp)
    return { ...bill, payments: list, paid, tips, owes: s.cancelled ? 0 : bill.total - paid, earned: kept + tips }
  }
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
  const locationAt = (place: string) => d.locations.find(l => same(l.name, place))
  const shootsAt = (place: string) => d.shoots.filter(s => same(s.place, place))

  /** Minis on the same day at the same place share one drive, so only one of them needs mileage. */
  const sharesDrive = (s: Shoot) => (s.type === 'Mini' ? d.shoots.filter(x => x.type === 'Mini' && !x.cancelled && x.date === s.date && same(x.place, s.place)) : [s])
  const drove = (s: Shoot) => (trips.get(s.id)?.length ?? 0) > 0
  const mileageOf = (s: Shoot): { state: 'logged' | 'not needed' | 'missing' } | { state: 'shared'; with: Shoot } => {
    if (drove(s)) return { state: 'logged' }
    if (s.noMileage) return { state: 'not needed' }
    const other = sharesDrive(s).find(drove)
    return other ? { state: 'shared', with: other } : { state: 'missing' }
  }
  /** Drives with no mileage yet, newest first. Each is one shoot, or all the minis from one outing. */
  const missingMileage = (today: string) => {
    const seen = new Set<string>()
    return d.shoots.filter(s => !s.cancelled && s.date <= today && s.date >= TIME_TRACKED_SINCE).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.name < b.name ? -1 : 1)).flatMap(s => {
      if (seen.has(s.id) || mileageOf(s).state !== 'missing') return []
      const group = sharesDrive(s).filter(x => mileageOf(x).state === 'missing').sort((a, b) => (a.name < b.name ? -1 : 1))
      for (const x of group) seen.add(x.id)
      return [group]
    })
  }
  const minutes = (s: Shoot, type?: TimeType) => sum((time.get(s.id) ?? []).filter(t => !type || t.type === type), t => t.minutes)

  /** Every payment split into what it paid and any tip, newest first. */
  const allPayments = [...splits].flatMap(([id, list]) => list.map(p => ({ ...p, shoot: shoots.get(id)! }))).sort((a, b) => -byDate(a, b))

  const quarter = (q: string): Quarter => {
    const list = allPayments.filter(p => quarterOf(p.date) === q)
    const rates = new Map<string, { rate: TaxRate; collected: number }>()
    for (const p of list) {
      const rate = rateOn(p.shoot.date, d.taxRates)
      const g = rates.get(rateKey(rate)) ?? { rate, collected: 0 }
      g.collected += p.part
      rates.set(rateKey(rate), g)
    }
    if (!rates.size) rates.set('', { rate: rateOn(quarterEnd(q), d.taxRates), collected: 0 })
    const lines = [...rates.values()].sort((a, b) => (a.rate.startsOn < b.rate.startsOn ? -1 : 1)).map(g => solveTax(g.collected, g.rate))
    const collected = sum(lines, l => l.collected)
    const tips = sum(list, p => p.tip)
    const tax = sum(lines, l => l.tax)
    const f = filed.get(q) ?? null
    return {
      quarter: q, received: collected + tips, collected, tips, lines, taxable: sum(lines, l => l.taxable), tax,
      leftover: sum(lines, l => l.leftover),
      // once filed, what was really sent to the state decides what is left as income
      income: collected - (f ? f.taxCents : tax), filed: f,
    }
  }

  const year = (y: string) => {
    const quarters = [1, 2, 3, 4].map(n => quarter(`${y}-Q${n}`))
    const spent = d.expenses.filter(inYear(y))
    const driven = d.trips.filter(inYear(y))
    const names = [...CATEGORIES, ...new Set(spent.map(e => e.category))]
    const categories = [...new Set(names)].map(name => ({ name, cents: sum(spent.filter(e => e.category === name), e => e.amountCents) })).filter(c => c.cents)
    const income = sum(quarters, q => q.income), tips = sum(quarters, q => q.tips)
    const expense = sum(spent, e => e.amountCents), mileage = sum(driven, t => deduction(t, d.mileageRates))
    return {
      year: y, quarters, income, tips, categories, expense, mileage, milesX100: sum(driven, t => t.milesX100),
      tax: sum(quarters, q => q.filed?.taxCents ?? q.tax), profit: income + tips - expense - mileage,
    }
  }

  /** Years with anything in them, newest first. */
  const years = [...new Set([...d.shoots, ...d.payments, ...d.expenses, ...d.trips, ...d.time].map(x => x.date.slice(0, 4)))].sort().reverse()

  /** Years with money or miles in them, for the yearly tax summaries. */
  const taxYears = [...new Set([...d.payments, ...d.expenses, ...d.trips].map(x => x.date.slice(0, 4)))].sort().reverse()

  /** Income divided by hours, for delivered shoots that have hours. */
  const hourly = (y: string) => {
    const done = d.shoots.filter(s => s.status === 'Delivered' && !s.cancelled && inYear(y)(s) && minutes(s) > 0)
    const total = (name: string, list: Shoot[]) => {
      const mins = sum(list, s => minutes(s)), earned = sum(list, s => money(s).earned)
      return { name, shoots: list.length, minutes: mins, earned, perHour: mins ? Math.round((earned * 60) / mins) : 0 }
    }
    const types = [...new Set(done.map(s => s.type))].map(t => total(t, done.filter(s => s.type === t))).sort((a, b) => b.perHour - a.perHour)
    return { types, all: total('All', done) }
  }
  const hours = (y: string) => {
    const list = d.time.filter(inYear(y))
    // weeks run Monday to Sunday
    const weeks = new Set(list.map(t => Math.floor((Date.parse(t.date + 'T00:00:00Z') / 864e5 + 3) / 7))).size
    const total = sum(list, t => t.minutes)
    return { total, weeks, perWeek: weeks ? total / weeks : 0, types: TIME_TYPES.map(name => ({ name, minutes: sum(list.filter(t => t.type === name), t => t.minutes) })) }
  }

  return {
    shoot: (id: string | null) => (id ? shoots.get(id) : undefined), contact: (id: string) => contacts.get(id),
    shootName: (id: string | null, none: string) => (id && shoots.get(id)?.name) || none,
    timeOf: (s: Shoot): TimeEntry[] => time.get(s.id) ?? [], tripsOf: (s: Shoot): Trip[] => trips.get(s.id) ?? [],
    expensesOf: (s: Shoot): Expense[] => expenses.get(s.id) ?? [],
    money, minutes, locationAt, shootsAt, mileageOf, missingMileage, allPayments, quarter, year, years, taxYears, hourly, hours, filed, inYear,
  }
}
export type Books = ReturnType<typeof makeBooks>
