import { describe, expect, it } from 'vitest'
import { deduction, makeBooks, quarterDue, quarterEnd, quarterOf, solveTax, splitPayments } from '../shared/books.ts'
import { csv, makeExports } from '../shared/exports.ts'
import { parseMiles, showHours } from '../shared/logic.ts'
import type { Payment, Records, Shoot } from '../shared/types.ts'
import { unzip, zip } from '../shared/zip.ts'

const rate = { startsOn: '2000-01-01', stateBp: 610, cityBp: 250 }
const mileageRates = ([['2021-01-01', 560], ['2022-01-01', 585], ['2022-07-01', 625], ['2023-01-01', 655], ['2024-01-01', 670], ['2025-01-01', 700], ['2026-01-01', 725], ['2026-07-01', 760], ['2027-01-01', 765]] as const)
  .map(([startsOn, tenthCents]) => ({ startsOn, tenthCents }))
const shoot = (o: Partial<Shoot> = {}): Shoot => ({ id: 's', contactId: 'c', name: 'Okafor family', type: 'Family', date: '2026-08-15', dueDate: '', place: '', priceCents: 45000, status: 'Delivered', timeUnknown: false, noMileage: false, cancelled: false, version: 1, ...o })
let n = 0
const pay = (date: string, amountCents: number, o: Partial<Payment> = {}): Payment => ({ id: 'p' + ++n, shootId: 's', date, amountCents, note: '', createdAt: `2026-01-01T00:00:${String(n).padStart(2, '0')}Z`, version: 1, ...o })
const records = (o: Partial<Records> = {}): Records => ({
  contacts: [{ id: 'c', first: 'Ada', last: 'Okafor', email: 'a@example.com', phone: '', notes: '', onEmailList: true, version: 1 }],
  shoots: [shoot()], contracts: [], payments: [], expenses: [], trips: [], locations: [], time: [], types: [], taxRates: [rate], mileageRates, filed: [], ...o,
})

describe('tips', () => {
  const parts = (...p: Payment[]) => splitPayments(shoot(), p, [rate]).map(x => [x.part, x.tip])
  it('counts only what goes beyond the bill', () => {
    expect(parts(pay('2026-07-20', 5000), pay('2026-08-15', 43870))).toEqual([[5000, 0], [43870, 0]])
    expect(parts(pay('2026-07-20', 5000), pay('2026-08-15', 45000))).toEqual([[5000, 0], [43870, 1130]])
    expect(parts(pay('2026-08-15', 48870), pay('2026-08-20', 2000))).toEqual([[48870, 0], [0, 2000]])
  })
  it('goes by date, however the payments were entered', () => {
    expect(parts(pay('2026-08-15', 45000), pay('2026-07-20', 5000))).toEqual([[5000, 0], [43870, 1130]])
  })
  it('takes refunds out of any tip, then off what was paid', () => {
    expect(parts(pay('2026-08-15', 49870), pay('2026-08-20', -3000))).toEqual([[48870, 1000], [-2000, -1000]])
    const s = shoot(), paid = [pay('2026-07-20', 5000), pay('2026-08-15', 43870), pay('2026-10-02', -43870)]
    const b = makeBooks(records({ shoots: [s], payments: paid }))
    expect([b.money(s).paid, b.money(s).owes, b.money({ ...s, cancelled: true }).owes]).toEqual([5000, 43870, 0])
    expect(b.quarter('2026-Q3').collected + b.quarter('2026-Q4').collected).toBe(5000)
  })
})

describe('sales tax', () => {
  it('splits what was collected into the taxable amount and each tax line', () => {
    expect(solveTax(250000, rate)).toMatchObject({ taxable: 230203, state: 14042, city: 5755, tax: 19797, leftover: 0 })
  })
  it('always adds back to what was collected, with at most a cent left over', () => {
    let odd = 0
    for (let g = 0; g <= 400_000; g++) {
      const l = solveTax(g, rate)
      if (l.taxable + l.tax + l.leftover !== g || Math.abs(l.leftover) > 1) throw new Error(`${g} doesn't add up`)
      if (l.leftover) odd++
    }
    expect(odd / 400_000).toBeLessThan(0.09)
  })
  it('puts payments in the quarter they were received', () => {
    const b = makeBooks(records({ payments: [pay('2026-06-30', 5000), pay('2026-07-01', 45000)] }))
    expect(b.quarter('2026-Q2')).toMatchObject({ collected: 5000, tips: 0 })
    expect(b.quarter('2026-Q3')).toMatchObject({ received: 45000, collected: 43870, tips: 1130 })
    expect(b.quarter('2026-Q4')).toMatchObject({ collected: 0, tax: 0, taxable: 0 })
  })
  it('gives each tax rate its own lines when a quarter has two', () => {
    const newer = { startsOn: '2026-08-01', stateBp: 610, cityBp: 350 }
    const b = makeBooks(records({
      taxRates: [rate, newer], shoots: [shoot({ id: 's', date: '2026-07-10', priceCents: 10000 }), shoot({ id: 't', date: '2026-08-10', priceCents: 10000 })],
      payments: [pay('2026-08-01', 10860), pay('2026-08-10', 10960, { shootId: 't' })],
    }))
    const q = b.quarter('2026-Q3')
    expect(q.lines.map(l => [l.taxable, l.tax])).toEqual([[10000, 860], [10000, 960]])
    expect(q.income).toBe(20000)
  })
  it('knows quarter dates', () => {
    expect([quarterOf('2026-03-31'), quarterOf('2026-04-01'), quarterEnd('2026-Q2'), quarterDue('2026-Q1'), quarterDue('2026-Q3'), quarterDue('2026-Q4')])
      .toEqual(['2026-Q1', '2026-Q2', '2026-06-30', '2026-04-20', '2026-10-20', '2027-01-20'])
  })
})

describe('mileage', () => {
  it.each([['2022-06-30', 5850], ['2022-07-01', 6250], ['2026-06-30', 7250], ['2026-07-01', 7600], ['2027-01-01', 7650]])('100 miles on %s', (date, cents) =>
    expect(deduction({ date, milesX100: 10000 }, mileageRates)).toBe(cents))
  it('reads miles', () => expect(['32.8', '0.25', '1,204', '$5', 'x'].map(parseMiles)).toEqual([3280, 25, 120400, null, null]))
})

describe('the year', () => {
  const d = records({
    payments: [pay('2026-07-20', 5000), pay('2026-08-15', 45000)],
    expenses: [{ id: 'e', shootId: null, date: '2026-03-01', what: '=Software', category: 'Software', amountCents: 2000, version: 1 }],
    trips: [{ id: 't', shootId: 's', date: '2026-08-15', place: 'Canyon, north', milesX100: 3360, version: 1 }],
    time: [['Photoshoot', 100], ['Editing', 200]].map(([type, minutes], i) => ({ id: 'h' + i, shootId: 's', date: '2026-08-15', type: type as 'Editing', minutes: minutes as number, person: 'A', source: 'Timer', version: 1 })),
  })
  it('adds up to profit without sales tax', () => {
    expect(makeBooks(d).year('2026')).toMatchObject({ income: 45000, tips: 1130, expense: 2000, mileage: 2554, tax: 3870, profit: 41576 })
    expect(makeBooks(d).year('2025')).toMatchObject({ income: 0, profit: 0 })
  })
  it('uses the tax really filed, once a quarter is filed', () => {
    const filed = [{ quarter: '2026-Q3', filedOn: '2026-10-13', collectedCents: 48870, tipsCents: 1130, grossCents: 46040, taxCents: 3960 }]
    expect(makeBooks({ ...d, filed }).year('2026')).toMatchObject({ income: 44910, tax: 3960 })
  })
  it('divides income and tips by hours', () => {
    const h = makeBooks(d).hourly('2026')
    expect(h.all).toMatchObject({ shoots: 1, minutes: 300, earned: 46130, perHour: 9226 })
    expect(makeBooks({ ...d, shoots: [shoot({ status: 'Editing' })] }).hourly('2026').all.shoots).toBe(0)
  })
  it('counts only what has been paid, without its sales tax', () => {
    const b = makeBooks(records({ payments: [pay('2026-08-15', 10860)] }))
    expect(b.money(b.shoot('s')!)).toMatchObject({ owes: 38010, paid: 10860, earned: 10000 })
  })
  it('exports numbers a spreadsheet can add up, and text it will not run', () => {
    const e = makeExports(d, makeBooks(d))
    expect(e.shoots().rows[1]!.slice(9, 17)).toEqual(['450.00', '38.70', '488.70', '488.70', '0.00', '11.30', '5.00', '33.60'])
    const text = csv(e.year('2026').rows)
    expect(text).toContain("'=Software")
    expect(text).toContain('Mileage deduction')
    expect(text).toContain('-25.54')
    expect(text).toContain('"Canyon, north"')
    expect(csv([['-5.00', '-x', 'a"b']])).toBe('\ufeff-5.00,\'-x,"a""b"\r\n')
  })
})

it('shows time plainly', () => expect([1, 59, 60, 100].map(showHours)).toEqual(['1 min', '59 min', '1 h', '1 h 40 min']))

it('reads back the zips it writes, and notices damage', async () => {
  const files = [{ name: 'a/é.txt', data: new TextEncoder().encode('hello') }, { name: 'b.bin', data: new Uint8Array(100_000).map((_, i) => i % 256) }]
  const bytes = new Uint8Array(await new Blob(zip(files)).arrayBuffer())
  expect(await unzip(bytes)).toEqual(new Map(files.map(f => [f.name, f.data])))
  bytes[40]! ^= 1
  await expect(unzip(bytes)).rejects.toThrow('damaged')
  await expect(unzip(new Uint8Array(50))).rejects.toThrow("isn't a zip")
})

describe('mileage reminders', () => {
  const mini = (id: string, o: Partial<Shoot> = {}) => shoot({ id, name: id, type: 'Mini', date: '2026-12-19', place: 'Old town', ...o })
  const trip = (shootId: string) => ({ id: 't' + shootId, shootId, date: '2026-12-19', place: 'Old town', milesX100: 3360, version: 1 })
  const ask = (o: Partial<Records>, now = '2026-12-31') => makeBooks(records(o)).missingMileage(now).map(g => g.map(s => s.id))
  it('asks once for all the minis on one outing', () => {
    const shoots = [mini('b'), mini('a', { place: 'old TOWN ' }), mini('c', { place: 'Canyon' }), mini('d', { date: '2026-12-20' }), shoot({ id: 'f', date: '2026-12-19', place: 'Old town' })]
    expect(ask({ shoots })).toEqual([['d'], ['f'], ['a', 'b'], ['c']])
    const b = makeBooks(records({ shoots, trips: [trip('b')] }))
    expect(b.missingMileage('2026-12-31').map(g => g.map(s => s.id))).toEqual([['d'], ['f'], ['c']])
    expect(b.mileageOf(shoots[1]!)).toMatchObject({ state: 'shared', with: { id: 'b' } })
  })
  it('leaves out future shoots, years before 2026 and shoots marked as no mileage', () =>
    expect(ask({ shoots: [shoot({ id: 'x', date: '2027-01-05' }), shoot({ id: 'y', date: '2025-12-31' }), shoot({ id: 'z', noMileage: true })] })).toEqual([]))
})
