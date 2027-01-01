import { useState } from 'react'
import { fullName } from '../../shared/logic.ts'
import type { Shoot } from '../../shared/types.ts'
import { useApp } from '../state.tsx'
import { Dialog, Head, showDate, today } from '../ui.tsx'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const two = (n: number) => String(n).padStart(2, '0')

/** A whole year at a glance. Cancelled shoots are left out. */
export function Calendar() {
  const { data, filters, setFilters } = useApp()
  const [open, setOpen] = useState('')
  const now = today(), thisYear = Number(now.slice(0, 4))
  const byDate = new Map<string, Shoot[]>()
  for (const s of data.shoots) if (!s.cancelled) byDate.set(s.date, [...(byDate.get(s.date) ?? []), s])
  const used = [thisYear, ...[...byDate.keys()].map(d => Number(d.slice(0, 4)))]
  const first = Math.min(...used), last = Math.max(...used)
  const year = Math.min(last, Math.max(first, Number(filters.calendarYear) || thisYear))
  const show = (y: number) => setFilters({ calendarYear: String(y) })
  const count = data.shoots.filter(s => !s.cancelled && s.date.startsWith(String(year))).length
  return (
    <>
      <Head title="Calendar" sub={`${count === 1 ? '1 shoot' : `${count} shoots`} in ${year}. Pick a highlighted date to see what's on it.`}>
        <button className="btn" disabled={year <= first} aria-label="Previous year" onClick={() => show(year - 1)}>‹</button>
        <select aria-label="Year" style={{ width: 'auto' }} value={year} onChange={e => show(Number(e.target.value))}>
          {Array.from({ length: last - first + 1 }, (_, i) => last - i).map(y => <option key={y}>{y}</option>)}
        </select>
        <button className="btn" disabled={year >= last} aria-label="Next year" onClick={() => show(year + 1)}>›</button>
      </Head>
      <div className="calkey"><span><i className="day past" />Past shoot</span><span><i className="day next" />Upcoming shoot</span><span><i className="day now" />Today</span></div>
      <div className="cal">
        {MONTHS.map((name, m) => (
          <section key={name} aria-label={`${name} ${year}`}>
            <h2>{name}</h2>
            <div className="days">
              {WEEKDAYS.map(d => <span key={d} className="wd">{d}</span>)}
              {Array.from({ length: new Date(Date.UTC(year, m, 1)).getUTCDay() }, (_, i) => <span key={'blank' + i} />)}
              {Array.from({ length: new Date(Date.UTC(year, m + 1, 0)).getUTCDate() }, (_, i) => {
                const date = `${year}-${two(m + 1)}-${two(i + 1)}`, shoots = byDate.get(date)
                const at = date === now ? ' now' : ''
                if (!shoots) return <span key={date} className={'day' + at}>{i + 1}</span>
                const names = shoots.map(s => s.name).join(', ')
                return <button key={date} className={`day ${date < now ? 'past' : 'next'}${at}`} title={names} aria-label={`${showDate(date)}: ${names}`} onClick={() => setOpen(date)}>{i + 1}</button>
              })}
            </div>
          </section>
        ))}
      </div>
      {open && (
        <Dialog title={showDate(open)} onClose={() => setOpen('')}>
          {byDate.get(open)?.map(s => {
            const c = data.contacts.find(x => x.id === s.contactId)
            return (
              <div className="row" key={s.id}>
                <div><a className="link" href={'#/shoots/' + s.id}>{s.name}</a><span className="cell2">{[c && fullName(c), s.type, s.place].filter(Boolean).join(', ')}</span></div>
                <span className={'tag ' + s.status}>{s.status}</span>
              </div>
            )
          }) ?? <p>There are no shoots on this date anymore.</p>}
          <div className="foot" style={{ marginTop: 14 }}><span /><button className="btn" onClick={() => setOpen('')}>Close</button></div>
        </Dialog>
      )}
    </>
  )
}
