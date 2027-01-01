// The forms for payments, time, mileage, expenses and the timer.
import { type ReactNode, useMemo, useState } from 'react'
import { quarterName, quarterOf } from '../shared/books.ts'
import { fullName, isDate, matches, newestFirst, parseMiles, parseMoney, showHours, usd } from '../shared/logic.ts'
import { CATEGORIES, type Expense, type Payment, TIME_TYPES, type TimeEntry, type Timer, type TimeType, type Trip } from '../shared/types.ts'
import { api } from './api.ts'
import { AddressField } from './AddressField.tsx'
import { KeepLocation, LocationPicker, readPlace } from './locations.tsx'
import { useApp } from './state.tsx'
import { DateInput, Dialog, Form, showDate, today } from './ui.tsx'

/** A shoot's id, null for "not one shoot", or undefined while nothing is picked. */
type Picked = string | null | undefined

/** Search box that picks a shoot. With nothing typed it suggests the most likely ones. */
function ShootPicker({ value, onChange, none, suggest }: { value: Picked; onChange: (v: Picked) => void; none?: string; suggest: string[] }) {
  const { data, books } = useApp()
  const [q, setQ] = useState('')
  const found = useMemo(() => {
    const line = (id: string) => books.shoot(id)
    if (!q.trim()) return suggest.map(line).filter(s => !!s).slice(0, 8)
    return data.shoots.filter(s => matches(q, [s.name, s.place, s.date, books.contact(s.contactId) ? fullName(books.contact(s.contactId)!) : ''])).sort(newestFirst).slice(0, 30)
  }, [q, data, books, suggest])
  if (value !== undefined) {
    const s = books.shoot(value)
    return (
      <div className="chosen">
        <div><b>{s ? s.name : none}</b>{s && <span className="cell2">{[showDate(s.date), s.place].filter(Boolean).join(', ')}</span>}</div>
        <button type="button" className="btn sm" onClick={() => { setQ(''); onChange(undefined) }}>Change</button>
      </div>
    )
  }
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <label>Shoot<input type="search" autoFocus autoComplete="off" placeholder="Search by name, place or date" value={q} onChange={e => setQ(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (q.trim() && found[0]) onChange(found[0].id) } }} /></label>
      <div className="picks">
        {none && !q.trim() && <button type="button" onClick={() => onChange(null)}><b>{none}</b></button>}
        {found.map(s => <button type="button" key={s.id} onClick={() => onChange(s.id)}><b>{s.name}</b><span className="cell2">{[showDate(s.date), s.place].filter(Boolean).join(', ')}</span></button>)}
        {!found.length && <p className="mute" style={{ padding: 12 }}>No shoots match.</p>}
      </div>
    </div>
  )
}

/** Shoots near today first, since those are the ones being worked on. */
function useNearby() {
  const { data } = useApp()
  return useMemo(() => {
    const now = Date.parse(today())
    const far = (d: string) => { const n = (now - Date.parse(d)) / 864e5; return n >= 0 ? n : -n * 1.5 }
    return [...data.shoots].sort((a, b) => far(a.date) - far(b.date)).map(s => s.id)
  }, [data.shoots])
}

/** Saves, or deletes, one record and closes. */
export function useSaver(path: string, row: { id: string; version: number } | undefined, onClose: () => void, words: { saved: string; deleted: string }) {
  const { refresh, toast } = useApp()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const save = async (body: object, message = words.saved) => {
    setProblem('')
    await api(row ? 'PUT' : 'POST', `/${path}${row ? '/' + row.id : ''}`, { ...body, version: row?.version })
    await refresh()
    onClose()
    toast(message)
  }
  const remove = async () => {
    setBusy(true)
    try {
      await api('DELETE', `/${path}/${row!.id}`)
      await refresh()
      onClose()
      toast(`${words.deleted} You can restore it in Settings for 30 days.`)
    } catch (e) {
      setProblem((e as Error).message)
      setBusy(false)
    }
  }
  const extra: ReactNode = row && <button type="button" className="btn" disabled={busy} onClick={() => void remove()}>Delete</button>
  return { save, extra, problem: problem && <div className="err" role="alert">{problem}</div> }
}

const needShoot = (p: Picked) => { if (p === undefined) throw new Error('Pick a shoot from the list.'); return p }
const DateField = ({ value, set }: { value: string; set: (v: string) => void }) =>
  <label>Date<DateInput value={value} onChange={set} /></label>

export function PaymentForm({ payment, shootId, onClose }: { payment?: Payment; shootId?: string; onClose: () => void }) {
  const { data, books } = useApp()
  const first = payment?.shootId ?? shootId
  const owes = (id: Picked) => { const s = books.shoot(id ?? null); return s ? books.money(s).owes : 0 }
  const show = (c: number) => (c > 0 ? (c / 100).toFixed(2) : '')
  const [shoot, setShoot] = useState<Picked>(first)
  const [amount, setAmount] = useState(payment ? show(Math.abs(payment.amountCents)) : show(owes(first)))
  const [refund, setRefund] = useState((payment?.amountCents ?? 0) < 0)
  const [typed, setTyped] = useState(!!payment)
  const [date, setDate] = useState(payment?.date ?? today())
  const [note, setNote] = useState(payment?.note ?? '')
  const { save, extra, problem } = useSaver('payments', payment, onClose, { saved: 'Payment saved.', deleted: 'Payment deleted.' })
  // whoever owes money comes first
  const suggest = useMemo(() => data.shoots.filter(s => books.money(s).owes > 0).sort((a, b) => Math.abs(Date.parse(a.date) - Date.now()) - Math.abs(Date.parse(b.date) - Date.now())).map(s => s.id), [data.shoots, books])

  const cents = parseMoney(amount)
  const s = books.shoot(shoot ?? null)
  const others = s ? books.money(s).payments.filter(p => p.id !== payment?.id).reduce((a, p) => a + p.amountCents, 0) : 0
  const left = s ? Math.max(0, books.money(s).total - others) : 0
  const locked = [date, payment?.date].find(d => d && isDate(d) && books.filed.has(quarterOf(d)))
  const tip = cents === null || refund ? 0 : Math.max(0, cents - left)
  return (
    <Dialog title={payment ? 'Edit payment' : 'Add payment'} onClose={onClose}>
      <Form onClose={onClose} extra={extra} save={async () => {
        const id = needShoot(shoot)
        if (!cents) throw new Error('Enter the amount as a number, such as 146.61.')
        await save({ shootId: id, date, amountCents: refund ? -cents : cents, note }, refund ? 'Refund saved.' : tip ? `Payment saved with a ${usd(tip)} tip.` : 'Payment saved.')
      }}>
        <ShootPicker value={shoot} suggest={suggest} onChange={id => { setShoot(id); if (!typed) setAmount(show(owes(id))) }} />
        <div className="pair">
          <label>{refund ? 'Amount refunded' : 'Amount received'}<input required inputMode="decimal" autoComplete="off" value={amount} onChange={e => { setTyped(true); setAmount(e.target.value) }} /></label>
          <DateField value={date} set={setDate} />
        </div>
        <label><span>Note <span className="opt">(optional)</span></span><input maxLength={500} autoComplete="off" value={note} onChange={e => setNote(e.target.value)} /></label>
        <label className="chk"><input type="checkbox" checked={refund} onChange={e => { setRefund(e.target.checked); if (!typed) setAmount(e.target.checked ? '' : show(owes(shoot))) }} />This is a refund to the client</label>
        {locked ? <p className="err">Sales tax for {quarterName(quarterOf(locked))} is already filed. Changes to its payments need that quarter unlocked on the Taxes page.</p>
          : s && refund ? <p className="note">This is taken off what they paid, and off the sales tax for {quarterName(quarterOf(isDate(date) ? date : today()))}. If they won't be paying the rest, mark the shoot cancelled or lower its price.</p>
          : s && cents !== null && cents > 0 && (
            <p className={'note' + (tip ? ' t' : '')}>
              {tip ? <><b>{left > 0 ? `${usd(cents - tip)} payment and ` : ''}{usd(tip)} tip.</b> The tip is recorded on its own line with no sales tax.</>
                : cents < left ? `${usd(left - cents)} of ${usd(books.money(s).total)} will still be owed.` : 'This pays the shoot in full.'}
            </p>)}
        {problem}
      </Form>
    </Dialog>
  )
}

function HoursFields({ hours, minutes, set }: { hours: string; minutes: string; set: (h: string, m: string) => void }) {
  return (
    <div className="pair">
      <label>Hours<input type="number" min="0" max="24" step="1" value={hours} onChange={e => set(e.target.value, minutes)} /></label>
      <label>Minutes<input type="number" min="0" max="59" step="1" value={minutes} onChange={e => set(hours, e.target.value)} /></label>
    </div>
  )
}
const readTime = (h: string, m: string) => {
  const n = Number(h || 0) * 60 + Number(m || 0)
  if (!n) throw new Error('Enter how long it took.')
  return n
}
const TypeOfTime = ({ value, set }: { value: TimeType; set: (t: TimeType) => void }) =>
  <label>Type of time<select value={value} onChange={e => set(e.target.value as TimeType)}>{TIME_TYPES.map(t => <option key={t}>{t}</option>)}</select></label>

export function TimeForm({ entry, shootId, type: wanted, onClose }: { entry?: TimeEntry; shootId?: string; type?: TimeType; onClose: () => void }) {
  const { books } = useApp()
  const nearby = useNearby()
  const start = books.shoot(shootId ?? null)
  const past = start && start.date <= today()
  const [shoot, setShoot] = useState<Picked>(entry ? entry.shootId : shootId)
  const [type, setType] = useState<TimeType>(entry?.type ?? wanted ?? (past && !books.minutes(start, 'Photoshoot') ? 'Photoshoot' : 'Editing'))
  const [h, setH] = useState(entry ? String(Math.floor(entry.minutes / 60)) : '')
  const [m, setM] = useState(entry ? String(entry.minutes % 60) : '')
  const [date, setDate] = useState(entry?.date ?? (past ? start.date : today()))
  const { save, extra, problem } = useSaver('time', entry, onClose, { saved: 'Time saved.', deleted: 'Time deleted.' })
  return (
    <Dialog title={entry ? 'Edit time' : 'Add time'} onClose={onClose}>
      <Form onClose={onClose} extra={extra} save={async () => save({ shootId: needShoot(shoot), type, date, minutes: readTime(h, m) })}>
        <ShootPicker value={shoot} onChange={setShoot} none="General overhead" suggest={nearby} />
        <TypeOfTime value={type} set={setType} />
        <HoursFields hours={h} minutes={m} set={(a, b) => { setH(a); setM(b) }} />
        <DateField value={date} set={setDate} />
        {problem}
      </Form>
    </Dialog>
  )
}

export function TripForm({ trip, shootId, onClose }: { trip?: Trip; shootId?: string; onClose: () => void }) {
  const { data, books } = useApp()
  const nearby = useNearby()
  const start = books.shoot(shootId ?? null)
  /** The location's saved miles, or the miles driven last time to the same place. */
  const usual = (place: string) => {
    const saved = books.locationAt(place)?.milesX100
    if (saved) return String(saved / 100)
    const last = place.trim() && [...data.trips].sort((a, b) => (a.date < b.date ? 1 : -1)).find(t => t.place.toLowerCase() === place.trim().toLowerCase())
    return last ? String(last.milesX100 / 100) : ''
  }
  const [shoot, setShoot] = useState<Picked>(trip ? trip.shootId : shootId)
  const [v, set] = useState({
    place: trip?.place ?? start?.place ?? '', miles: trip ? String(trip.milesX100 / 100) : usual(start?.place ?? ''),
    date: trip?.date ?? (start && start.date <= today() ? start.date : today()),
  })
  const [typed, setTyped] = useState(!!trip)
  const [keep, setKeep] = useState(!trip)
  const [address, setAddress] = useState('')
  const saved = books.locationAt(v.place)
  const place = (p: string) => ({ place: p, miles: typed ? v.miles : usual(p) })
  const { save, extra, problem } = useSaver('trips', trip, onClose, { saved: 'Mileage saved.', deleted: 'Mileage deleted.' })
  return (
    <Dialog title={trip ? 'Edit mileage' : 'Add mileage'} onClose={onClose}>
      <Form onClose={onClose} extra={extra} save={async () => {
        const milesX100 = parseMiles(v.miles)
        if (!milesX100) throw new Error('Enter the miles as a number, such as 32.8.')
        await save({ shootId: needShoot(shoot), place: saved?.name ?? v.place, date: v.date, milesX100, ...(saved ? !saved.milesX100 && { newLocation: {} } : keep && { newLocation: { address: readPlace(address) } }) })
      }}>
        <ShootPicker value={shoot} none="Not for one shoot" suggest={nearby} onChange={id => {
          setShoot(id)
          const s = books.shoot(id ?? null)
          if (s && !trip) set({ ...v, ...(v.place ? {} : place(s.place)), date: s.date <= today() ? s.date : v.date })
        }} />
        <LocationPicker key={String(shoot)} label="Location or reason" required value={v.place} onChange={p => { if (!v.place.trim()) setKeep(true); set({ ...v, ...place(p) }) }} />
        <div className="pair">
          <label>Miles, round trip<input required inputMode="decimal" autoComplete="off" value={v.miles} onChange={e => { setTyped(e.target.value !== ''); set({ ...v, miles: e.target.value }) }} /></label>
          <DateField value={v.date} set={date => set({ ...v, date })} />
        </div>
        {v.place.trim() && !saved && <><KeepLocation keep={keep} set={setKeep} />{keep && <AddressField value={address} onChange={setAddress} />}</>}
        {problem}
      </Form>
    </Dialog>
  )
}

export function ExpenseForm({ expense, shootId, onClose }: { expense?: Expense; shootId?: string; onClose: () => void }) {
  const nearby = useNearby()
  const [shoot, setShoot] = useState<Picked>(expense ? expense.shootId : (shootId ?? null))
  const [v, set] = useState({
    what: expense?.what ?? '', amount: expense ? (expense.amountCents / 100).toFixed(2) : '', date: expense?.date ?? today(),
    category: expense?.category ?? (shootId ? 'Shoot costs' : 'Software'),
  })
  const { save, extra, problem } = useSaver('expenses', expense, onClose, { saved: 'Expense saved.', deleted: 'Expense deleted.' })
  return (
    <Dialog title={expense ? 'Edit expense' : 'Add expense'} onClose={onClose}>
      <Form onClose={onClose} extra={extra} save={async () => {
        const amountCents = parseMoney(v.amount)
        if (!amountCents) throw new Error('Enter the amount as a number, such as 16.28.')
        await save({ shootId: needShoot(shoot), what: v.what, category: v.category, date: v.date, amountCents })
      }}>
        <label>What was it?<input required autoFocus maxLength={200} autoComplete="off" value={v.what} onChange={e => set({ ...v, what: e.target.value })} /></label>
        <div className="pair">
          <label>Amount<input required inputMode="decimal" autoComplete="off" value={v.amount} onChange={e => set({ ...v, amount: e.target.value })} /></label>
          <DateField value={v.date} set={date => set({ ...v, date })} />
        </div>
        <label>Tax category<select value={v.category} onChange={e => set({ ...v, category: e.target.value })}>{CATEGORIES.map(c => <option key={c}>{c}</option>)}</select></label>
        <ShootPicker value={shoot} onChange={setShoot} none="Not for one shoot" suggest={nearby} />
        {problem}
      </Form>
    </Dialog>
  )
}

// Timer

const localDay = (iso: string) => {
  const d = new Date(iso)
  return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10)
}
export const elapsed = (t: Timer) => Math.max(0, Date.now() - Date.parse(t.startedAt))
/** Past this, someone probably forgot to stop it, so the app asks. */
const LONG = 5 * 60
export const isLong = (t: Timer) => elapsed(t) / 6e4 > LONG
/** What the server needs to know about the timer being stopped. */
export const stopBody = (t: Timer) => ({ running: t.startedAt, date: localDay(t.startedAt) })

export function StartTimer({ shootId, onClose }: { shootId?: string; onClose: () => void }) {
  const { data, books, refresh, toast } = useApp()
  const nearby = useNearby()
  const t = data.timer
  const long = !!t && isLong(t)
  // shoots waiting to be edited come first
  const suggest = useMemo(() => [...new Set([...data.shoots.filter(s => s.status === 'Editing' || s.status === 'Shot').sort(newestFirst).map(s => s.id), ...nearby])], [data.shoots, nearby])
  const [shoot, setShoot] = useState<Picked>(shootId)
  const [type, setType] = useState<TimeType>('Editing')
  const [h, setH] = useState(''), [m, setM] = useState('')
  const save = async () => {
    const id = needShoot(shoot)
    try {
      const r = await api<{ saved: TimeEntry | null }>('POST', '/timer/start', { shootId: id, type, running: null, date: today(), ...(t && stopBody(t)), ...(long && { minutes: readTime(h, m) }) })
      onClose()
      toast(`${r.saved ? `Saved ${showHours(r.saved.minutes)} to ${books.shootName(r.saved.shootId, 'general overhead')}. ` : ''}Now timing ${books.shootName(id, 'general overhead')}.`)
    } finally {
      await refresh()
    }
  }
  return (
    <Dialog title={t ? 'Switch timer' : 'Start timer'} onClose={onClose}>
      <Form save={save} onClose={onClose} label="Start">
        {t && <p className="note">This saves your {t.type.toLowerCase()} time on {books.shootName(t.shootId, 'general overhead')} first.</p>}
        {long && <><p className="err">That timer has run for {showHours(elapsed(t) / 6e4)}. How long did you really work?</p><HoursFields hours={h} minutes={m} set={(a, b) => { setH(a); setM(b) }} /></>}
        <ShootPicker value={shoot} none="General overhead" suggest={suggest} onChange={id => { setShoot(id); if (id === null) setType('Overhead') }} />
        <TypeOfTime value={type} set={setType} />
      </Form>
    </Dialog>
  )
}

/** Shown when a timer ran so long it was probably forgotten. */
export function StopLongTimer({ timer, onClose }: { timer: Timer; onClose: () => void }) {
  const { books, refresh, toast } = useApp()
  const [h, setH] = useState(''), [m, setM] = useState('')
  return (
    <Dialog title="How long did you work?" onClose={onClose}>
      <Form onClose={onClose} label="Save time" save={async () => {
        const minutes = readTime(h, m)
        try {
          await api('POST', '/timer/stop', { ...stopBody(timer), minutes })
          onClose()
          toast(`Saved ${showHours(minutes)} to ${books.shootName(timer.shootId, 'general overhead')}.`)
        } finally {
          await refresh()
        }
      }}>
        <p>This timer has run for {showHours(elapsed(timer) / 6e4)}, since {new Date(timer.startedAt).toLocaleString('en-US', { weekday: 'long', hour: 'numeric', minute: '2-digit' })}. Enter the time you really spent on {books.shootName(timer.shootId, 'general overhead')}.</p>
        <HoursFields hours={h} minutes={m} set={(a, b) => { setH(a); setM(b) }} />
      </Form>
    </Dialog>
  )
}
