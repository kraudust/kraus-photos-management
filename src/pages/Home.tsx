import { useState } from 'react'
import { quarterDue, quarterName, quarterOf } from '../../shared/books.ts'
import { daysBetween, showDays, showHours, showMiles, usd } from '../../shared/logic.ts'
import { type Shoot, TIME_TRACKED_SINCE } from '../../shared/types.ts'
import { api } from '../api.ts'
import { PaymentForm, StartTimer, TimeForm, TripForm } from '../entries.tsx'
import { ShootForm } from '../forms.tsx'
import { ShootPlaceForm } from '../locations.tsx'
import { useApp } from '../state.tsx'
import { Head, showDate, today } from '../ui.tsx'

const Name = ({ s }: { s: Shoot }) => <a className="link" href={'#/shoots/' + s.id}>{s.name}</a>
const oldestFirst = (a: Shoot, b: Shoot) => (a.date < b.date ? -1 : 1)
const SHOWN = 3
/** When the photos are due, standing out more as it gets close. */
function Due({ s }: { s: Shoot }) {
  if (!s.dueDate) return <span className="due">No due date</span>
  const left = daysBetween(today(), s.dueDate)
  return <span className={'due' + (left < 0 ? ' late' : left <= 7 ? ' soon' : '')}><b>Due {showDate(s.dueDate)}</b>{left < 0 ? `, ${showDays(-left)} overdue` : left === 0 ? ', today' : left === 1 ? ', tomorrow' : `, in ${showDays(left)}`}</span>
}

export function Home() {
  const { data, books, refresh, toast } = useApp()
  const [open, setOpen] = useState<{ form: 'shoot' | 'pay' | 'time' | 'timer' | 'trip' | 'place'; id?: string } | null>(null)
  const now = today()
  const close = () => setOpen(null)

  const live = data.shoots.filter(s => !s.cancelled)
  const missing = live.filter(s => s.date <= now && s.date >= TIME_TRACKED_SINCE && !s.timeUnknown && !books.minutes(s, 'Photoshoot')).sort((a, b) => -oldestFirst(a, b))
  const unplaced = live.filter(s => s.date >= TIME_TRACKED_SINCE && !s.place.trim()).sort(oldestFirst)
  // the location comes first, since it usually brings the miles with it
  const undriven = books.missingMileage(now).filter(([s]) => s!.place.trim())
  /** Average photoshoot time for shoots of the same type, to the nearest 5 minutes. */
  const usual = (s: Shoot) => {
    const times = data.shoots.filter(x => x.type === s.type).map(x => books.minutes(x, 'Photoshoot')).filter(Boolean)
    return times.length ? Math.max(5, Math.round(times.reduce((a, b) => a + b, 0) / times.length / 5) * 5) : 0
  }
  const act = async (f: () => Promise<unknown>, message: string) => {
    try {
      await f()
      toast(message)
    } catch (e) {
      toast((e as Error).message)
    }
    await refresh()
  }
  const toEdit = live.filter(s => (s.status === 'Editing' || s.status === 'Shot') && s.date <= now).sort((a, b) => ((a.dueDate || '9') < (b.dueDate || '9') ? -1 : a.dueDate === b.dueDate ? oldestFirst(a, b) : 1))
  const passed = live.filter(s => s.status === 'Booked' && s.date < now).sort(oldestFirst)
  const coming = live.filter(s => s.date >= now && s.status === 'Booked').sort(oldestFirst)
  const owing = data.shoots.filter(s => s.date <= now).map(s => ({ s, owes: books.money(s).owes })).filter(x => x.owes > 0).sort((a, b) => oldestFirst(a.s, b.s))

  const current = quarterOf(now), q = books.quarter(current)
  const before = (k: string) => { const [y, n] = [Number(k.slice(0, 4)), Number(k[6])]; return n === 1 ? `${y - 1}-Q4` : `${y}-Q${n - 1}` }
  const unfiled = [before(current), before(before(current))].map(books.quarter).filter(x => !x.filed && x.received > 0)
  const backupAge = data.lastBackup ? (Date.now() - Date.parse(data.lastBackup.at)) / 864e5 : null
  const records = data.contacts.length + data.payments.length > 0

  return (
    <>
      <Head title={new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}><button className="btn go" onClick={() => setOpen({ form: 'shoot' })}>New shoot</button></Head>
      {unfiled.map(x => (
        <div className="ask" key={x.quarter}><div><b>{quarterName(x.quarter)} sales tax isn't marked as filed.</b><br />{now <= quarterDue(x.quarter) ? 'It is' : 'It was'} due {showDate(quarterDue(x.quarter))}.</div><a className="btn" href={`#/taxes/${x.quarter}`}>Open worksheet</a></div>
      ))}
      {records && (backupAge === null || backupAge > 3) && (
        <div className="ask"><div><b>{backupAge === null ? "There hasn't been a backup yet." : `The last backup was ${Math.floor(backupAge)} days ago.`}</b><br />A backup keeps a copy of everything on your computer.</div><a className="btn" href="#/backup">Go to backups</a></div>
      )}
      {missing.slice(0, SHOWN).map(s => {
        const n = usual(s)
        return (
          <div className="ask" key={s.id}>
            <div><b>How long was the {s.name} shoot?</b><br />No photoshoot time is logged for {showDate(s.date)}.{n > 0 && ` Similar shoots took about ${showHours(n)}.`}</div>
            {n > 0 && <button className="btn" onClick={() => void act(() => api('POST', '/time', { shootId: s.id, date: s.date, type: 'Photoshoot', minutes: n }), `Added ${showHours(n)} of photoshoot time.`)}>Add {showHours(n)}</button>}
            <button className="btn" onClick={() => setOpen({ form: 'time', id: s.id })}>Enter time</button>
            <button className="link" onClick={() => void act(() => api('PUT', `/shoots/${s.id}/time-unknown`), "OK, it won't ask about that shoot again.")}>Not tracked</button>
          </div>
        )
      })}
      {missing.length > SHOWN && <p className="mute" style={{ marginBottom: 24 }}>{missing.length - SHOWN} more {missing.length - SHOWN === 1 ? 'shoot is' : 'shoots are'} missing photoshoot time.</p>}
      {undriven.slice(0, SHOWN).map(group => {
        const s = group[0]!, miles = books.locationAt(s.place)?.milesX100
        const several = group.length > 1
        return (
          <div className="ask" key={s.id + 'miles'}>
            <div><b>{several ? `How far was the drive for the ${group.length} minis on ${showDate(s.date)}?` : `How far was the drive for the ${s.name} shoot?`}</b><br />
              {several ? `${group.map(x => x.name).join(', ')}. One entry covers them all.` : `No mileage is logged for ${showDate(s.date)}.`}{miles ? ` ${s.place} is ${showMiles(miles)} miles round trip.` : ''}</div>
            {miles && <button className="btn" onClick={() => void act(() => api('POST', '/trips', { shootId: s.id, date: s.date, place: s.place, milesX100: miles }), `Added ${showMiles(miles)} miles to ${s.name}.`)}>Add {showMiles(miles)} miles</button>}
            <button className="btn" onClick={() => setOpen({ form: 'trip', id: s.id })}>Enter mileage</button>
            <button className="link" onClick={() => void act(() => api('POST', '/shoots/no-mileage', { ids: group.map(x => x.id), noMileage: true }), several ? 'Marked those minis as no mileage.' : `Marked ${s.name} as no mileage.`)}>No mileage</button>
          </div>
        )
      })}
      {undriven.length > SHOWN && <p className="mute" style={{ marginBottom: 24 }}>{undriven.length - SHOWN} more {undriven.length - SHOWN === 1 ? 'drive is' : 'drives are'} missing mileage.</p>}
      <div className="two">
        <div>
          {passed.length > 0 && <section><h2>Still marked as booked</h2>{passed.map(s => (
            <div className="row" key={s.id}><div><Name s={s} /><Due s={s} /><span className="cell2">Was {showDate(s.date)}</span></div><button className="btn sm" onClick={() => void act(() => api('PUT', `/shoots/${s.id}/status`, { status: 'Shot' }), 'Marked shot.')}>Mark shot</button></div>
          ))}</section>}
          {unplaced.length > 0 && <section><h2>Needs a location</h2>{unplaced.map(s => (
            <div className="row" key={s.id}><div><Name s={s} /><span className="cell2">{s.date < now ? 'Was ' : ''}{showDate(s.date)}</span></div><button className="btn sm" aria-label={'Add location for ' + s.name} onClick={() => setOpen({ form: 'place', id: s.id })}>Add location</button></div>
          ))}</section>}
          <section><h2>To edit and deliver</h2>
            {toEdit.map(s => (
              <div className="row" key={s.id}>
                <div><Name s={s} /><Due s={s} /><span className="cell2">Shot {showDate(s.date)}, {books.minutes(s, 'Editing') + books.minutes(s, 'TV Editing') ? showHours(books.minutes(s, 'Editing') + books.minutes(s, 'TV Editing')) + ' of editing so far' : 'no editing yet'}</span></div>
                {data.timer?.shootId === s.id ? <span className="tag">Timer running</span> : <button className="btn sm" aria-label={'Start timer for ' + s.name} onClick={() => setOpen({ form: 'timer', id: s.id })}>Start timer</button>}
              </div>
            ))}
            {!toEdit.length && <p className="mute">Nothing waiting.</p>}
          </section>
          <section><h2>Coming up</h2>
            {coming.map(s => <div className="row" key={s.id}><div><Name s={s} />{s.place && <span className="cell2">{s.place}</span>}</div><b>{showDate(s.date)}</b></div>)}
            {!coming.length && <p className="mute">Nothing booked.</p>}
          </section>
        </div>
        <div>
          <section><h2>Still owed</h2>
            {owing.map(({ s, owes }) => <div className="row" key={s.id}><div><Name s={s} /></div><b className="n">{usd(owes)}</b><button className="btn sm" aria-label={'Add payment for ' + s.name} onClick={() => setOpen({ form: 'pay', id: s.id })}>Add payment</button></div>)}
            {!owing.length && <p className="mute">Everyone is paid up.</p>}
          </section>
          <section className="sheet"><h2>Sales tax this quarter</h2><div className="big">{usd(q.filed?.taxCents ?? q.tax)}</div><p className="mute" style={{ margin: '6px 0 12px' }}>Collected so far. The return is due {showDate(quarterDue(current))}.</p><a className="btn" href={`#/taxes/${current}`}>Open worksheet</a></section>
        </div>
      </div>
      {open?.form === 'shoot' && <ShootForm onClose={close} />}
      {open?.form === 'pay' && <PaymentForm shootId={open.id} onClose={close} />}
      {open?.form === 'time' && <TimeForm shootId={open.id} type="Photoshoot" onClose={close} />}
      {open?.form === 'place' && books.shoot(open.id ?? null) && <ShootPlaceForm shoot={books.shoot(open.id!)!} onClose={close} />}
      {open?.form === 'trip' && <TripForm shootId={open.id} onClose={close} />}
      {open?.form === 'timer' && <StartTimer shootId={open.id} onClose={close} />}
    </>
  )
}
