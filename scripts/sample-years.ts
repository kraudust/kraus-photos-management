// Five more years of made-up clients and shoots. make-sample.mjs adds them to the first set.
import { addDays, charge } from '../shared/logic.ts'
import type { Contact, Expense, Location, Payment, Shoot, TaxRate, TimeEntry, Trip } from '../shared/types.ts'

/** The usual weeks to delivery for each type, as the migrations set them. */
const WEEKS: Record<string, number> = { Mini: 2, Wedding: 8 }
const taxRates: TaxRate[] = [{ startsOn: '2000-01-01', stateBp: 610, cityBp: 250 }]

// the same "random" choices every time
let seed = 20261231
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
const pick = <T>(l: readonly T[]) => l[Math.floor(rnd() * l.length)]!
const between = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1))
let n = 0
const id = () => `years-${++n}`

const contacts: Contact[] = `Hannah Aldridge,Marcus Bellamy,Priya Chandran,Olivia Dempsey,Theo Eastman,Camila Fuentes,Grant Hollis,Naomi Ibarra,Julian Jarvis,Keiko Kimura,Lena Lockhart,Mateo Montoya,Nora Nyland,Omar Osman,Paige Prescott,Rafael Quintero,Sadie Rowland,Tessa Sandoval,Uma Thackeray,Victor Underhill,Willa Vance,Xavier Westbrook,Yasmin Yardley,Zachary Zeller,Audrey Ashcroft,Bruno Barrera,Celeste Crowley,Dominic Draper,Elise Emerson,Felix Farrow,Gemma Goodwin,Hugo Haddad,Iris Ingram,Jasper Jennings,Kira Kowalski,Leo Langford,Maeve McAllister,Nico Navarro,Opal Overton,Preston Pruitt,Quincy Radcliffe,Rosa Salazar,Simon Tolliver,Talia Vasquez,Wesley Whitaker`
  .split(',').map((name, i) => {
    const [first = '', last = ''] = name.split(' ')
    return {
      id: id(), first, last, email: i % 15 === 14 ? '' : `${first}.${last}@example.com`.toLowerCase(), phone: i % 11 === 10 ? '' : `(520) 555-0${130 + i}`,
      notes: i % 9 === 4 ? 'Prefers mornings.' : i % 13 === 6 ? 'Found us through a friend.' : '', onEmailList: i % 12 !== 7, version: 1,
    }
  })
const PLACES = ([['Sabino Canyon', 2510, '32.32777, -110.79836'], ['Reid Park', 1730, '32.21019, -110.92228'], ['Botanical Gardens', 1340, '32.24839, -110.90861'], ['Saguaro National Park', 4120, '32.18006, -110.73580']] as const)
const locations: Location[] = PLACES.map(([name, milesX100, address]) => ({ id: id(), name, milesX100, address, version: 1 }))

const PRICES: Record<string, number[]> = { Mini: [95, 105, 115, 125, 135], Family: [300, 325, 375, 400, 450], Portrait: [225, 240, 260, 275, 300], Couple: [250, 275, 300, 325, 350], Wedding: [1600, 1800, 2000, 2200, 2600] }
const shoots: Shoot[] = [], payments: Payment[] = [], trips: Trip[] = [], time: TimeEntry[] = [], expenses: Expense[] = []
const at = '2026-12-31T00:00:00.000Z'

function add(c: Contact, type: string, date: string, place: readonly [string, number, string] | null, o: { drive?: boolean; booked?: boolean } = {}) {
  const priceCents = PRICES[type]![Math.min(4, Number(date.slice(0, 4)) - 2022)]! * 100
  const weeks = WEEKS[type] ?? 3
  const s: Shoot = { id: id(), contactId: c.id, name: `${c.last} ${type}`, type, date, dueDate: addDays(date, weeks * 7), place: place?.[0] ?? '', priceCents, status: o.booked ? 'Booked' : 'Delivered', timeUnknown: false, noMileage: false, cancelled: false, version: 1 }
  shoots.push(s)
  const pay = (day: string, amountCents: number, note = '') => payments.push({ id: id(), shootId: s.id, date: day, amountCents, note, createdAt: at, version: 1 })
  const total = charge(priceCents, date, taxRates).total, deposit = type === 'Wedding' ? 50000 : 5000
  const paidOn = addDays(date, -between(10, 35))
  pay(o.booked ? '2026-12-15' : paidOn, deposit, 'Deposit')
  if (o.booked) return
  const tip = rnd() < 0.18 ? pick([1000, 1339, 2000, 2500, 5000]) : 0
  pay(addDays(date, pick([0, 0, 0, 1, 3])), total - deposit + tip)
  if (place && o.drive !== false) trips.push({ id: id(), shootId: s.id, date, place: place[0], milesX100: place[1], version: 1 })
  if (date >= '2026-01-01') {
    const log = (t: TimeEntry['type'], day: string, minutes: number) => time.push({ id: id(), shootId: s.id, date: day, type: t, minutes, person: 'This Mac', source: t === 'Photoshoot' ? 'Typed in' : 'Timer', version: 1 })
    const [shot, edit] = ({ Mini: [30, 95], Wedding: [480, 1100], Portrait: [90, 200] } as Record<string, [number, number]>)[type] ?? [90, 240]
    log('Photoshoot', date, shot + between(-5, 20))
    log('Editing', addDays(date, between(2, 5)), Math.round(edit * 0.6) + between(-10, 30))
    log(rnd() < 0.3 ? 'TV Editing' : 'Editing', addDays(date, between(6, 11)), Math.round(edit * 0.4) + between(-10, 20))
  }
}

// each year has its own clients, and about a third of them come back
for (let y = 2022; y <= 2026; y++) {
  const fresh = contacts.slice((y - 2022) * 9, (y - 2021) * 9), back = contacts.slice(0, (y - 2022) * 9)
  const day = (month: number) => `${y}-${String(month).padStart(2, '0')}-${String(between(1, 28)).padStart(2, '0')}`
  fresh.slice(0, 6).forEach((c, i) => add(c, ['Family', 'Portrait', 'Couple', 'Family', 'Wedding', 'Family'][i]!, day([2, 4, 5, 6, 9, 10][i]!), pick(PLACES)))
  for (const month of [3, 5, 8, 10, 11]) if (back.length) add(pick(back), pick(['Family', 'Family', 'Portrait', 'Couple']), day(month), pick(PLACES))
  // one day of fall minis, which share one drive
  const mini = day(11), spot = pick(PLACES)
  const guests = [...new Set([...fresh.slice(6), ...(back.length ? [pick(back), pick(back)] : [])])]
  guests.forEach((c, i) => add(c, 'Mini', mini, spot, { drive: i === 0 }))
  const spend = (month: number, what: string, category: string, dollars: number) => expenses.push({ id: id(), shootId: null, date: day(month), what, category, amountCents: Math.round(dollars * 100), version: 1 })
  spend(1, 'Photo editing software, yearly', 'Software', 119.88 + (y - 2022) * 12)
  spend(1, 'Business license', 'Licenses', 40)
  spend(2, 'Liability insurance', 'Insurance', 264 + (y - 2022) * 9)
  spend(3, 'Website, yearly', 'Advertising and web', 178)
  spend(7, pick(['Camera battery', 'Memory cards', 'Light stand', 'Lens filter']), 'Equipment', between(35, 140) + 0.99)
  spend(9, 'Props and backdrops', 'Supplies', between(20, 90) + 0.49)
  if (y === 2023) spend(5, 'Portrait lens', 'Equipment', 1299)
}
// a few bookings ahead, one with no location yet
add(contacts[3]!, 'Family', '2027-02-13', PLACES[0], { booked: true })
add(contacts[20]!, 'Portrait', '2027-03-20', PLACES[1], { booked: true })
add(contacts[41]!, 'Couple', '2027-04-10', null, { booked: true })

export const paymentsAdded = payments, shootsAdded = shoots

const cell = (v: string | number | boolean | null) => (v === null ? 'NULL' : typeof v === 'string' ? `'${v.replaceAll("'", "''")}'` : String(Number(v)))
const insert = (table: string, cols: string, rows: (string | number | boolean | null)[][]) => rows.length ? `INSERT OR IGNORE INTO ${table} (${cols}) VALUES\n${rows.map(r => `(${r.map(cell).join(', ')})`).join(',\n')};\n` : ''
export const yearsSql =
  insert('contacts', 'id, first, last, email, phone, notes, on_email_list, created_at', contacts.map(c => [c.id, c.first, c.last, c.email, c.phone, c.notes, c.onEmailList, at])) +
  insert('locations', 'id, name, miles_x100, address, created_at', locations.map(l => [l.id, l.name, l.milesX100, l.address, at])) +
  insert('shoots', 'id, contact_id, name, type, date, due_date, place, price_cents, status, created_at', shoots.map(s => [s.id, s.contactId, s.name, s.type, s.date, s.dueDate, s.place, s.priceCents, s.status, at])) +
  insert('payments', 'id, shoot_id, date, amount_cents, note, created_at', payments.map(p => [p.id, p.shootId, p.date, p.amountCents, p.note, at])) +
  insert('trips', 'id, shoot_id, date, place, miles_x100, created_at', trips.map(t => [t.id, t.shootId, t.date, t.place, t.milesX100, at])) +
  insert('time_entries', 'id, shoot_id, date, type, minutes, person, source, created_at', time.map(t => [t.id, t.shootId, t.date, t.type, t.minutes, t.person, t.source, at])) +
  insert('expenses', 'id, date, what, category, amount_cents, created_at', expenses.map(x => [x.id, x.date, x.what, x.category, x.amountCents, at]))
