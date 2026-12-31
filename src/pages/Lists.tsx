// The Time, Payments, Mileage and Expenses pages: one list each, for a year or for all of them.
import { type ReactNode, useState } from 'react'
import { deduction, mileageRateOn } from '../../shared/books.ts'
import { showHours, showMiles, usd } from '../../shared/logic.ts'
import type { Expense, Payment, TimeEntry, Trip } from '../../shared/types.ts'
import { ExpenseForm, PaymentForm, TimeForm, TripForm } from '../entries.tsx'
import { useApp } from '../state.tsx'
import { Head, saveCsv, showDate, Table, Tile } from '../ui.tsx'

/** The year picked on any of these pages carries over to the others. */
export function useYear() {
  const { books, filters, setFilters } = useApp()
  const thisYear = String(new Date().getFullYear())
  const years = [...new Set([thisYear, ...books.years])].sort().reverse()
  const picked = filters.bookYear || thisYear
  const year = picked === 'all' ? '' : years.includes(picked) ? picked : thisYear
  const select = (all = true) => (
    <select aria-label="Year" style={{ width: 'auto' }} value={year || (all ? 'all' : thisYear)} onChange={e => setFilters({ bookYear: e.target.value })}>
      {years.map(y => <option key={y}>{y}</option>)}{all && <option value="all">All years</option>}
    </select>
  )
  return { year, years, select, thisYear }
}

const newest = <T extends { date: string; id: string }>(l: T[]) => [...l].sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : a.id < b.id ? 1 : -1))

function ForShoot({ id, none }: { id: string | null; none: string }) {
  const s = useApp().books.shoot(id)
  return s ? <a className="link" href={'#/shoots/' + s.id}>{s.name}</a> : <span className="mute">{none}</span>
}
const Edit = ({ what, onClick }: { what: string; onClick: () => void }) => <td className="n"><button className="link" aria-label={'Edit ' + what} onClick={onClick}>Edit</button></td>
const day = (s: string) => <td style={{ whiteSpace: 'nowrap' }}>{showDate(s)}</td>

function Page({ title, add, onAdd, onExport, select, children }: { title: string; add: string; onAdd: () => void; onExport: () => void; select: ReactNode; children: ReactNode }) {
  return <><Head title={title}>{select}<button className="btn" onClick={onExport}>Export</button><button className="btn go" onClick={onAdd}>{add}</button></Head>{children}</>
}
const nothing = (year: string, what: string) => (year ? `No ${what} in ${year}.` : `No ${what} yet.`)

export function TimePage() {
  const { data, books, exports } = useApp()
  const { year, select } = useYear()
  const [open, setOpen] = useState<TimeEntry | true>()
  const list = newest(data.time.filter(books.inYear(year)))
  return (
    <Page title="Time" add="Add time" select={select()} onAdd={() => setOpen(true)} onExport={() => saveCsv(exports.time(year))}>
      <div className="figs"><Tile value={showHours(list.reduce((a, t) => a + t.minutes, 0))}>logged</Tile></div>
      <Table head={['Date', 'Shoot', 'Type', 'Person', 'Entered by', '#Time', '']} empty={nothing(year, 'time')}>
        {list.map(t => <tr key={t.id}>{day(t.date)}<td><ForShoot id={t.shootId} none="General overhead" /></td><td>{t.type}</td><td>{t.person}</td><td>{t.source}</td><td className="n">{showHours(t.minutes)}</td><Edit what={`${t.type} on ${showDate(t.date)}`} onClick={() => setOpen(t)} /></tr>)}
      </Table>
      {open && <TimeForm entry={open === true ? undefined : open} onClose={() => setOpen(undefined)} />}
    </Page>
  )
}

export function PaymentsPage() {
  const { books, exports } = useApp()
  const { year, select } = useYear()
  const [open, setOpen] = useState<Payment | true>()
  const list = books.allPayments.filter(books.inYear(year))
  const total = (f: 'part' | 'tip') => usd(list.reduce((a, p) => a + p[f], 0))
  return (
    <Page title="Payments" add="Add payment" select={select()} onAdd={() => setOpen(true)} onExport={() => saveCsv(exports.payments(year))}>
      <div className="figs"><Tile value={total('part')}>paid for shoots, sales tax included</Tile><Tile value={total('tip')}>in tips</Tile></div>
      <Table head={['Date', 'Shoot', 'Kind', '#Amount', '']} empty={nothing(year, 'payments')}>
        {list.flatMap(p => {
          const edit = <Edit what={`payment for ${p.shoot.name} on ${showDate(p.date)}`} onClick={() => setOpen(p)} />
          return [
            p.part > 0 && <tr key={p.id}>{day(p.date)}<td><ForShoot id={p.shootId} none="" /></td><td>Payment{p.tip > 0 && <span className="mute"> ({usd(p.amountCents)} received)</span>}{p.note && <span className="cell2">{p.note}</span>}</td><td className="n">{usd(p.part)}</td>{edit}</tr>,
            p.tip > 0 && <tr key={p.id + 'tip'} className="tip">{day(p.date)}<td><ForShoot id={p.shootId} none="" /></td><td><b>Tip</b>, no sales tax{!p.part && p.note && <span className="cell2">{p.note}</span>}</td><td className="n"><b>{usd(p.tip)}</b></td>{p.part ? <td /> : edit}</tr>,
          ].filter(x => !!x)
        })}
      </Table>
      {open && <PaymentForm payment={open === true ? undefined : open} onClose={() => setOpen(undefined)} />}
    </Page>
  )
}

export function MileagePage() {
  const { data, books, exports } = useApp()
  const { year, select } = useYear()
  const [open, setOpen] = useState<Trip | true>()
  const list = newest(data.trips.filter(books.inYear(year)))
  const newestRate = data.mileageRates.map(r => r.startsOn).sort().at(-1)!.slice(0, 4)
  const late = [...new Set(list.map(t => t.date.slice(0, 4)))].filter(y => y > newestRate)
  return (
    <Page title="Mileage" add="Add mileage" select={select()} onAdd={() => setOpen(true)} onExport={() => saveCsv(exports.mileage(year))}>
      {late.length > 0 && <div className="ask"><div><b>The IRS rate for {late.join(' and ')} hasn't been added.</b><br />These trips use the last rate for now.</div><a className="btn" href="#/settings">Add it in Settings</a></div>}
      <div className="figs"><Tile value={showMiles(list.reduce((a, t) => a + t.milesX100, 0))}>miles</Tile><Tile value={usd(list.reduce((a, t) => a + deduction(t, data.mileageRates), 0))}>tax deduction</Tile></div>
      <Table head={['Date', 'Place or reason', 'Shoot', '#Miles', '#Rate', '#Deduction', '']} empty={nothing(year, 'mileage')}>
        {list.map(t => <tr key={t.id}>{day(t.date)}<td>{t.place}</td><td><ForShoot id={t.shootId} none="Not for one shoot" /></td><td className="n">{showMiles(t.milesX100)}</td><td className="n">{mileageRateOn(t.date, data.mileageRates).tenthCents / 10}¢</td><td className="n">{usd(deduction(t, data.mileageRates))}</td><Edit what={`${t.place} on ${showDate(t.date)}`} onClick={() => setOpen(t)} /></tr>)}
      </Table>
      {open && <TripForm trip={open === true ? undefined : open} onClose={() => setOpen(undefined)} />}
    </Page>
  )
}

export function ExpensesPage() {
  const { data, books, exports } = useApp()
  const { year, select } = useYear()
  const [open, setOpen] = useState<Expense | true>()
  const list = newest(data.expenses.filter(books.inYear(year)))
  const groups = [...new Set(list.map(e => e.category))].map(c => ({ c, cents: list.filter(e => e.category === c).reduce((a, e) => a + e.amountCents, 0) })).sort((a, b) => b.cents - a.cents)
  return (
    <Page title="Expenses" add="Add expense" select={select()} onAdd={() => setOpen(true)} onExport={() => saveCsv(exports.expenses(year))}>
      <div className="figs"><Tile value={usd(list.reduce((a, e) => a + e.amountCents, 0))}>spent</Tile>{groups.slice(0, 3).map(g => <Tile key={g.c} value={usd(g.cents)}>{g.c.toLowerCase()}</Tile>)}</div>
      <Table head={['Date', 'Expense', 'Tax category', 'Shoot', '#Amount', '']} empty={nothing(year, 'expenses')}>
        {list.map(e => <tr key={e.id}>{day(e.date)}<td>{e.what}</td><td>{e.category}</td><td><ForShoot id={e.shootId} none="Not for one shoot" /></td><td className="n">{usd(e.amountCents)}</td><Edit what={`${e.what} on ${showDate(e.date)}`} onClick={() => setOpen(e)} /></tr>)}
      </Table>
      {open && <ExpenseForm expense={open === true ? undefined : open} onClose={() => setOpen(undefined)} />}
    </Page>
  )
}
