// Spreadsheet exports and the full backup. Runs in the browser and in the backup job.
import { type Books, deduction, makeBooks, mileageRateOn, quarterName } from './books.ts'
import { byLastName, formatPhone, fullName } from './logic.ts'
import { type Contact, type Contract, type Records, type Shoot, TIME_TRACKED_SINCE } from './types.ts'
import type { ZipFile } from './zip.ts'

type Row = (string | number)[]
/** Money and hours are written as plain numbers so a spreadsheet can add them up. */
const m = (cents: number) => (cents / 100).toFixed(2)
const h = (minutes: number) => (minutes / 60).toFixed(2)
const oldest = <T extends { date: string }>(l: T[]) => [...l].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
const named = (year: string) => year || 'all-years'

export function csv(rows: Row[]) {
  const cell = (v: string | number) => {
    let x = String(v)
    // keeps a spreadsheet from running typed text as a formula
    if (/^[=+@\t\r]|^-(?!\d+(\.\d+)?$)/.test(x)) x = "'" + x
    return /[",\r\n]/.test(x) ? `"${x.replaceAll('"', '""')}"` : x
  }
  return '\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n'
}

export function makeExports(d: Records, b: Books) {
  const inYear = <T extends { date: string }>(l: T[], y: string) => oldest(l.filter(b.inYear(y)))
  const file = (name: string, rows: Row[]) => ({ name: name + '.csv', rows })
  const e = {
    contacts: (list: Contact[] = d.contacts) => file('contacts', [
      ['Last name', 'First name', 'Email', 'Phone', 'Notes', 'Shoots', 'Last shoot', 'On email list'],
      ...[...list].sort(byLastName).map((c): Row => {
        const s = oldest(d.shoots.filter(x => x.contactId === c.id))
        return [c.last, c.first, c.email, c.phone, c.notes, s.length, s.at(-1)?.date ?? '', c.onEmailList && c.email ? 'Yes' : 'No']
      })]),
    shoots: (list: Shoot[] = d.shoots, name = 'shoots') => file(name, [
      ['Date', 'Shoot', 'Contact', 'Email', 'Phone', 'Type', 'Place', 'Status', 'Delivery due', 'Session price', 'Sales tax', 'Client pays', 'Paid', 'Owes', 'Tips', 'Hours', 'Miles', 'Expenses', 'Contract'],
      ...oldest(list).map((s): Row => {
        const c = b.contact(s.contactId), $ = b.money(s), mins = b.minutes(s)
        return [s.date, s.name, c ? fullName(c) : '', c?.email ?? '', c?.phone ?? '', s.type, s.place, s.cancelled ? 'Cancelled' : s.status, s.dueDate, m($.price), m($.tax), m($.total), m($.paid), m($.owes), m($.tips),
          mins || s.date >= TIME_TRACKED_SINCE ? h(mins) : '', m(b.tripsOf(s).reduce((a, t) => a + t.milesX100, 0)), m(b.expensesOf(s).reduce((a, x) => a + x.amountCents, 0)),
          d.contracts.some(k => k.shootId === s.id) ? 'Yes' : 'No']
      })]),
    payments: (y = '') => file('payments-' + named(y), [
      ['Date', 'Shoot', 'Contact', 'Received', 'Payment', 'Tip', 'Note'],
      ...[...b.allPayments].reverse().filter(b.inYear(y)).map((p): Row => {
        const c = b.contact(p.shoot.contactId)
        return [p.date, p.shoot.name, c ? fullName(c) : '', m(p.amountCents), m(p.part), m(p.tip), p.note]
      })]),
    time: (y = '') => file('time-' + named(y), [
      ['Date', 'Shoot', 'Type', 'Hours', 'Person', 'Entered by'],
      ...inYear(d.time, y).map((t): Row => [t.date, b.shootName(t.shootId, 'General overhead'), t.type, h(t.minutes), t.person, t.source])]),
    mileage: (y = '') => file('mileage-' + named(y), [
      ['Date', 'Place or reason', 'Shoot', 'Miles', 'Rate per mile', 'Deduction'],
      ...inYear(d.trips, y).map((t): Row => [t.date, t.place, b.shootName(t.shootId, ''), m(t.milesX100), (mileageRateOn(t.date, d.mileageRates).tenthCents / 1000).toFixed(3), m(deduction(t, d.mileageRates))])]),
    locations: () => file('locations', [
      ['Location', 'Miles, round trip', 'Address', 'Shoots'],
      ...[...d.locations].sort((x, y) => x.name.localeCompare(y.name)).map((l): Row => [l.name, l.milesX100 === null ? '' : m(l.milesX100), l.address, b.shootsAt(l.name).length])]),
    expenses: (y = '') => file('expenses-' + named(y), [
      ['Date', 'Expense', 'Tax category', 'Shoot', 'Amount'],
      ...inYear(d.expenses, y).map((x): Row => [x.date, x.what, x.category, b.shootName(x.shootId, ''), m(x.amountCents)])]),
    hourly: (y = '') => {
      const r = b.hourly(y)
      return file('hourly-rates-' + named(y), [['Type', 'Delivered shoots with hours', 'Income and tips', 'Hours', 'Hourly rate'],
        ...[...r.types, r.all].map((x): Row => [x.name, x.shoots, m(x.earned), h(x.minutes), m(x.perHour)])])
    },
    quarter: (key: string) => {
      const q = b.quarter(key)
      return file('sales-tax-' + key.toLowerCase(), [
        ['Sales tax worksheet', quarterName(key)], ['Received from clients', m(q.received)], ['Tips, not taxed', m(q.tips)], ['Collected for shoots', m(q.collected)],
        ...q.lines.flatMap((l): Row[] => [['Gross receipts to enter', m(l.taxable)], [`State and county tax, ${l.rate.stateBp / 100}%`, m(l.state)], [`City tax, ${l.rate.cityBp / 100}%`, m(l.city)]]),
        ['Tax owed', m(q.tax)], ['Income, sales tax not included', m(q.income)],
        ...(q.filed ? [['Filed on', q.filed.filedOn], ['Gross receipts filed', m(q.filed.grossCents)], ['Tax filed', m(q.filed.taxCents)]] as Row[] : []),
      ])
    },
    year: (y: string) => {
      const r = b.year(y)
      return file('tax-summary-' + y, [
        [y + ' income tax summary'], ['Income from shoots, sales tax not included', m(r.income)], ['Tips', m(r.tips)],
        ...r.categories.map((c): Row => ['Expense: ' + c.name, m(-c.cents)]), [`Mileage deduction, ${m(r.milesX100)} miles`, m(-r.mileage)], ['Profit', m(r.profit)],
        [], ['Sales tax by quarter', 'Taxable', 'Tax', 'Filed on'],
        ...r.quarters.map((q): Row => [quarterName(q.quarter), m(q.filed?.grossCents ?? q.taxable), m(q.filed?.taxCents ?? q.tax), q.filed?.filedOn ?? 'Not filed']),
        [], ['Expenses'], ...e.expenses(y).rows, [], ['Mileage log'], ...e.mileage(y).rows,
      ])
    },
  }
  return e
}

export const RESTORE_FILE = 'restore-data.json'
export interface RestoreFile { app: 'photography-app'; format: 1; madeAt: string; records: Records; files: Record<string, string> }

/** Every spreadsheet, every contract and the file a restore reads, all in one folder. */
export async function backupFiles(d: Records, getPdf: (k: Contract) => Promise<Uint8Array<ArrayBuffer>>, day: string): Promise<ZipFile[]> {
  const b = makeBooks(d), e = makeExports(d, b), root = `photography-backup-${day}/`
  const text = (name: string, s: string): ZipFile => ({ name: root + name, data: new TextEncoder().encode(s) })
  const out = [e.contacts(), e.shoots(), e.payments(), e.time(), e.mileage(), e.locations(), e.expenses(), e.hourly()].map(f => text(f.name.replace('-all-years', ''), csv(f.rows)))
  for (const y of b.taxYears) out.push(text('taxes/' + e.year(y).name, csv(e.year(y).rows)))
  const files: Record<string, string> = {}, used = new Set<string>()
  for (const k of d.contracts) {
    const base = `${b.shootName(k.shootId, 'Shoot')} - ${k.name.replace(/\.pdf$/i, '')}`.replace(/[/\\:*?"<>|\u0000-\u001f]/g, '-').slice(0, 150)
    let name = base
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base} ${i}`
    used.add(name.toLowerCase())
    files[k.id] = `contracts/${name}.pdf`
    const data = await getPdf(k)
    if (data.length !== k.size) throw new Error(`${k.name} didn't download completely, so the backup was stopped.`)
    out.push({ name: root + files[k.id]!, data })
  }
  const { contacts, shoots, contracts, payments, expenses, trips, locations, time, types, taxRates, mileageRates, filed } = d
  const restore: RestoreFile = {
    app: 'photography-app', format: 1, madeAt: new Date().toISOString(), files,
    records: { contacts, shoots, contracts, payments, expenses, trips, locations, time, types, taxRates, mileageRates, filed },
  }
  out.push(text(RESTORE_FILE, JSON.stringify(restore, null, 1)))
  return out
}

/** Finds the restore file and matching contracts in an opened backup. */
export function readBackup(files: Map<string, Uint8Array<ArrayBuffer>>) {
  const path = [...files.keys()].find(n => n.split('/').at(-1) === RESTORE_FILE && !n.startsWith('__MACOSX'))
  if (!path) throw new Error("That zip isn't a backup from this app. It has no restore file in it.")
  const root = path.slice(0, -RESTORE_FILE.length)
  let r: RestoreFile
  try {
    r = JSON.parse(new TextDecoder().decode(files.get(path)))
  } catch {
    throw new Error("The backup's restore file is damaged.")
  }
  if (r.app !== 'photography-app' || r.format !== 1) throw new Error('That backup was made by a different version of the app.')
  // backups made before these existed
  r.records.locations ??= []
  for (const s of r.records.shoots) s.noMileage ??= false
  for (const s of r.records.shoots) s.cancelled ??= false
  for (const s of r.records.shoots) s.dueDate ??= ''
  for (const t of r.records.types) t.deliveryWeeks ??= 3
  for (const c of r.records.contacts) c.phone = formatPhone(c.phone)
  // Finder can save accented letters differently, so compare names in one form
  const byName = new Map([...files].map(([n, data]) => [n.normalize('NFC'), data]))
  const pdfs = r.records.contracts.map(k => {
    const data = byName.get((root + r.files[k.id]).normalize('NFC'))
    if (!data || data.length !== k.size) throw new Error(`The backup is missing the contract ${k.name}.`)
    return { id: k.id, data }
  })
  return { ...r, pdfs }
}
