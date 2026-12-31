import { describe, expect, it } from 'vitest'
import { addDays, daysBetween, formatPhone, charge, emailList, isDate, matches, parseMoney, rateOn, showDays } from '../shared/logic.ts'
import type { Contact } from '../shared/types.ts'

const rates = [{ startsOn: '2000-01-01', stateBp: 610, cityBp: 250 }]
const person = (p: Partial<Contact>): Contact =>
  ({ id: '1', version: 1, first: 'A', last: 'B', email: '', phone: '', notes: '', onEmailList: true, ...p })

describe('price plus sales tax', () => {
  it.each([[13500, 14661], [45000, 48870], [30000, 32580], [35000, 38010], [90000, 97740], [0, 0], [1, 1], [6, 7]])(
    '%i cents is charged as %i', (price, total) => {
      expect(charge(price, '2026-05-01', rates)).toEqual({ price, tax: total - price, total, percent: 8.6 })
    })
  it('rounds half a cent up', () => expect(charge(12500 + 250, '2026-05-01', rates).total).toBe(13847)) // 13846.5
  it('uses the rate in force on the date, so a new rate leaves old shoots alone', () => {
    const later = [...rates, { startsOn: '2027-07-01', stateBp: 610, cityBp: 350 }]
    expect(charge(10000, '2027-06-30', later).total).toBe(10860)
    expect(charge(10000, '2027-07-01', later).total).toBe(10960)
    expect(() => rateOn('1999-01-01', later)).toThrow()
  })
})

describe('typed values', () => {
  it.each([['450', 45000], ['$1,250.50', 125050], ['.5', 50], ['19.99', 1999], ['0', 0], ['1.', 100]])('%s is an amount', (t, c) =>
    expect(parseMoney(t)).toBe(c))
  it.each(['', '.', 'abc', '-5', '1.234', '1,25', '1e3', '$'])('"%s" is not an amount', t => expect(parseMoney(t)).toBeNull())
  it('only accepts real dates', () => {
    expect(isDate('2028-02-29')).toBe(true)
    for (const d of ['2027-02-29', '2027-13-01', '27-01-01', '2027-1-1', '0202-01-01']) expect(isDate(d)).toBe(false)
  })
})

describe('search', () => {
  const m = (q: string) => matches(q, ['Zoë Marchetti', 'zoe@example.com', 'Honey canyon'], ['(520) 555-0114'])
  it('finds words in any order, ignoring accents and capitals', () => {
    expect(m('marchetti ZOE')).toBe(true)
    expect(m('')).toBe(true)
    expect(m('zoe smith')).toBe(false)
  })
  it('finds phone numbers however they are typed', () => {
    expect(m('5205550114')).toBe(true)
    expect(m('555-0114')).toBe(true)
    expect(m('520.555.0199')).toBe(false)
  })
})

it('builds an email list without repeats or people left off', () => {
  expect(emailList([
    person({ email: 'a@x.com, b@x.com' }), person({ email: 'A@x.com' }),
    person({ email: 'no@x.com', onEmailList: false }), person({ email: '' }),
  ])).toEqual(['a@x.com', 'b@x.com'])
})

describe('phone numbers', () => {
  it.each(['3272732834', '327-273-2834', '327.273.2834', '(327)273-2834', ' 1 327 273 2834', '+1 (327) 273-2834', '327 273 2834'])('writes %s one way', t => expect(formatPhone(t)).toBe('(327) 273-2834'))
  it('keeps extensions', () => expect(formatPhone('3272732834x12')).toBe('(327) 273-2834 ext. 12'))
  it.each(['', '273-2834', '+44 20 7946 0958', '+65 9123 4567', '327-273-2834 or 327-273-2835', 'ask Sam'])('leaves "%s" alone', t => expect(formatPhone(t)).toBe(t))
  it('gives the same answer twice', () => expect(formatPhone(formatPhone('3272732834x12'))).toBe('(327) 273-2834 ext. 12'))
})

it('counts days across months, years and clock changes', () => {
  expect([addDays('2026-12-19', 14), addDays('2028-02-15', 21), daysBetween('2026-03-01', '2026-03-22'), daysBetween('2027-01-02', '2026-12-31')]).toEqual(['2027-01-02', '2028-03-07', 21, -2])
  expect([1, 7, 10, 21, 0].map(showDays)).toEqual(['1 day', '1 week', '10 days', '3 weeks', '0 days'])
})
