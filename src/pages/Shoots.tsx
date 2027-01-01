import { useRef, useState } from 'react'
import { fullName, matches, newestFirst, showHours, showMiles, usd } from '../../shared/logic.ts'
import { MAX_PDF_BYTES, STATUSES, TIME_TRACKED_SINCE, TIME_TYPES, type Contract, type Expense, type Payment, type Shoot, type Status, type TimeEntry, type Trip } from '../../shared/types.ts'
import { api } from '../api.ts'
import { ExpenseForm, PaymentForm, StartTimer, TimeForm, TripForm } from '../entries.tsx'
import { ShootForm } from '../forms.tsx'
import { ShootPlaceForm } from '../locations.tsx'
import { useApp } from '../state.tsx'
import { Bars, Confirm, go, Head, saveCsv, showDate, Table, Tile, today } from '../ui.tsx'

export function Shoots() {
  const { data, books, exports, filters: f, setFilters } = useApp()
  const [adding, setAdding] = useState(false)
  const who = new Map(data.contacts.map(c => [c.id, c]))
  const years = [...new Set(data.shoots.map(s => s.date.slice(0, 4)))].sort().reverse()
  const places = [...data.locations].sort((a, b) => a.name.localeCompare(b.name))
  const at = places.find(l => l.id === f.locationId)
  const list = (at ? books.shootsAt(at.name) : data.shoots).filter(s => {
    const c = who.get(s.contactId)
    return (!f.status || (s.cancelled ? 'Cancelled' : s.status) === f.status) && (!f.type || s.type === f.type) && (!f.year || s.date.startsWith(f.year)) &&
      matches(f.shoots, [s.name, s.place, c ? fullName(c) : '', c?.email ?? ''], [c?.phone ?? ''])
  }).sort(newestFirst)
  const filtered = f.shoots || f.status || f.type || f.year || at
  return (
    <>
      <Head title="Shoots"><a className="btn" href="#/calendar">Calendar</a><button className="btn" onClick={() => saveCsv(exports.shoots(list, filtered ? 'shoots-filtered' : 'shoots'))}>Export</button><button className="btn go" onClick={() => setAdding(true)}>New shoot</button></Head>
      <div className="filt">
        <input type="search" placeholder="Search shoot, contact or place" aria-label="Search shoots" value={f.shoots} onChange={e => setFilters({ shoots: e.target.value })} />
        <select aria-label="Status" value={f.status} onChange={e => setFilters({ status: e.target.value })}><option value="">Any status</option>{[...STATUSES, 'Cancelled'].map(s => <option key={s}>{s}</option>)}</select>
        <select aria-label="Type" value={f.type} onChange={e => setFilters({ type: e.target.value })}><option value="">Any type</option>{data.types.map(t => <option key={t.name}>{t.name}</option>)}</select>
        <select aria-label="Year" value={f.year} onChange={e => setFilters({ year: e.target.value })}><option value="">All years</option>{years.map(y => <option key={y}>{y}</option>)}</select>
        <select aria-label="Location" value={at?.id ?? ''} onChange={e => setFilters({ locationId: e.target.value })}><option value="">Any location</option>{places.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
      </div>
      <Table head={['Shoot', 'Contact', 'Date', 'Status', '#Price', '#Owes', '#Time']} empty={filtered ? 'No shoots match.' : 'No shoots yet. Add your first one with New shoot.'}>
        {list.map(s => {
          const c = who.get(s.contactId), owes = books.money(s).owes, mins = books.minutes(s)
          return (
            <tr key={s.id}>
              <td><a className="link" href={'#/shoots/' + s.id}>{s.name}</a><span className="cell2">{[s.type, s.place].filter(Boolean).join(', ')}</span></td>
              <td>{c && <a className="link" href={'#/contacts/' + c.id}>{fullName(c)}</a>}</td>
              <td style={{ whiteSpace: 'nowrap' }}>{showDate(s.date)}</td>
              <td><span className={'tag ' + (s.cancelled ? 'Cancelled' : s.status)}>{s.cancelled ? 'Cancelled' : s.status}</span>{!s.cancelled && s.status !== 'Delivered' && s.dueDate && <span className="cell2" style={{ whiteSpace: 'nowrap' }}>Due {showDate(s.dueDate)}</span>}</td>
              <td className="n">{usd(s.priceCents)}</td>
              <td className="n">{owes ? <b>{usd(owes)}</b> : s.cancelled ? '' : 'Paid'}</td>
              <td className="n">{mins ? showHours(mins) : <span className="mute">{s.date < TIME_TRACKED_SINCE ? 'Not tracked' : 'None'}</span>}</td>
            </tr>
          )
        })}
      </Table>
      <p className="mute" style={{ marginTop: 12 }}>{list.length} of {data.shoots.length} shoots</p>
      {adding && <ShootForm onClose={() => setAdding(false)} />}
    </>
  )
}

export function ShootPage({ id }: { id: string }) {
  const { data, books, refresh, toast } = useApp()
  const [open, setOpen] = useState<'edit' | 'delete' | 'pay' | 'time' | 'trip' | 'expense' | 'timer' | 'place' | { pay: Payment } | { time: TimeEntry } | { trip: Trip } | { expense: Expense } | null>(null)
  const [busy, setBusy] = useState(false)
  const s = data.shoots.find(x => x.id === id)
  if (!s) return <><Head title="Shoot not found" /><p>It may have been deleted. You can restore deleted items in <a className="link" href="#/settings">Settings</a>.</p></>
  const c = data.contacts.find(x => x.id === s.contactId)
  const bill = books.money(s), mins = books.minutes(s)
  const oldest = <T extends { date: string }>(l: T[]) => [...l].sort((a, b) => (a.date < b.date ? -1 : 1))
  const time = oldest(books.timeOf(s)), trips = oldest(books.tripsOf(s)), expenses = oldest(books.expensesOf(s))
  const drive = books.mileageOf(s), asks = !s.cancelled && s.date <= today() && s.date >= TIME_TRACKED_SINCE
  const inUse = bill.payments.length + time.length + trips.length + expenses.length > 0 || data.timer?.shootId === s.id
  const close = () => setOpen(null)
  const edit = (what: string, to: typeof open) => <td className="n"><button className="link" aria-label={'Edit ' + what} onClick={() => setOpen(to)}>Edit</button></td>

  const setNoMileage = async (noMileage: boolean) => {
    try {
      await api('POST', '/shoots/no-mileage', { ids: [s.id], noMileage })
      toast(noMileage ? 'Marked as no mileage.' : "Mileage reminder is back on for this shoot.")
    } catch (e) {
      toast((e as Error).message)
    }
    await refresh()
  }
  const setCancelled = async (cancelled: boolean) => {
    try {
      await api('PUT', `/shoots/${s.id}/cancelled`, { cancelled })
      toast(cancelled ? 'Marked cancelled. Any payments are kept.' : 'The shoot is back on.')
    } catch (e) {
      toast((e as Error).message)
    }
    await refresh()
  }
  const setStatus = async (status: Status) => {
    if (busy || status === s.status) return
    setBusy(true)
    try {
      await api('PUT', `/shoots/${s.id}/status`, { status })
      toast(status === 'Delivered' && bill.owes > 0 ? `Marked delivered. ${usd(bill.owes)} is still owed.` : `Marked ${status.toLowerCase()}.`)
    } catch (e) {
      toast((e as Error).message)
    }
    await refresh()
    setBusy(false)
  }
  return (
    <>
      <p style={{ marginBottom: 10 }}><a className="link" href="#/shoots">All shoots</a></p>
      <Head title={s.name} sub={[s.type, showDate(s.date), s.place].filter(Boolean).join(', ')}>
        {!inUse && <button className="btn" onClick={() => setOpen('delete')}>Delete</button>}
        <button className="btn" onClick={() => setOpen('edit')}>Edit</button>
        {!s.cancelled && s.status !== 'Delivered' && <button className="btn" onClick={() => void setCancelled(true)}>Mark cancelled</button>}
        {data.timer?.shootId !== s.id && <button className="btn" onClick={() => setOpen('timer')}>Start timer</button>}
        <button className="btn go" onClick={() => setOpen('pay')}>Add payment</button>
      </Head>
      {s.cancelled && <div className="ask"><div><b>This shoot was cancelled.</b> Nothing more is owed.</div><button className="btn" onClick={() => void setCancelled(false)}>Undo</button></div>}
      {!s.cancelled && s.date >= TIME_TRACKED_SINCE && !s.place.trim() && <div className="ask"><div><b>This shoot needs a location.</b></div><button className="btn" onClick={() => setOpen('place')}>Add location</button></div>}
      {!s.cancelled && <section className="steps" role="group" aria-label="Status">
        {STATUSES.map(x => <button key={x} className={x === s.status ? 'on' : ''} aria-pressed={x === s.status} disabled={busy} onClick={() => void setStatus(x)}>{x}</button>)}
      </section>}
      <div className="figs">
        <Tile value={usd(bill.owes)}>still owed</Tile>
        {!s.cancelled && s.status !== 'Delivered' && <Tile value={s.dueDate ? showDate(s.dueDate) : 'Not set'}>delivery due</Tile>}
        <Tile value={mins ? showHours(mins) : 'None'}>total time</Tile>
        <Tile value={mins ? usd(Math.round((bill.earned * 60) / mins)) : 'Not yet'}>per hour{bill.owes > 0 || s.status !== 'Delivered' ? ' so far' : ''}</Tile>
      </div>
      <div className="two">
        <div>
          <section>
            <h2>Payments</h2>
            <table><tbody>
              {bill.payments.flatMap(p => {
                const e = edit(`payment on ${showDate(p.date)}`, { pay: p })
                return [
                  p.part !== 0 && <tr key={p.id}><td>{showDate(p.date)}</td><td>{p.part < 0 ? 'Refund' : 'Payment'}{p.tip > 0 && <span className="mute"> ({usd(p.amountCents)} received)</span>}{p.note && <span className="cell2">{p.note}</span>}</td><td className="n">{usd(p.part)}</td>{e}</tr>,
                  p.tip !== 0 && <tr key={p.id + 'tip'} className="tip"><td>{showDate(p.date)}</td><td><b>{p.tip < 0 ? 'Tip refunded' : 'Tip'}</b>, no sales tax{!p.part && p.note && <span className="cell2">{p.note}</span>}</td><td className="n"><b>{usd(p.tip)}</b></td>{p.part ? <td /> : e}</tr>,
                ]
              })}
              {!bill.payments.length && <tr><td>No payments yet.</td></tr>}
            </tbody></table>
          </section>
          <section>
            <div className="head sub"><h2>Time</h2><button className="btn sm" onClick={() => setOpen('time')}>Add time</button></div>
            {asks && !s.timeUnknown && !books.minutes(s, 'Photoshoot') && <p className="err" style={{ marginBottom: 10 }}>Photoshoot time is missing.</p>}
            <Bars rows={TIME_TYPES.map(t => ({ name: t, value: books.minutes(s, t), text: showHours(books.minutes(s, t)) })).filter(t => t.value)} />
            <table style={{ marginTop: 10 }}><tbody>
              {time.map(t => <tr key={t.id}><td>{showDate(t.date)}</td><td>{t.type}</td><td className="n">{showHours(t.minutes)}</td>{edit(`${t.type} on ${showDate(t.date)}`, { time: t })}</tr>)}
              {!time.length && <tr><td>No time logged yet.</td></tr>}
            </tbody></table>
          </section>
        </div>
        <div>
          <section>
            <h2>Contact</h2>
            {c && <><p><a className="link" href={'#/contacts/' + c.id}>{fullName(c)}</a></p><p className="mute">{c.email || 'No email'}<br />{c.phone || 'No phone'}</p></>}
          </section>
          <Contracts shoot={s} />
          <section className="sheet">
            <h2>Price</h2>
            <table><tbody>
              <tr><td>Session price</td><td className="n">{usd(bill.price)}</td></tr>
              <tr><td>Sales tax, {bill.percent}%</td><td className="n">{usd(bill.tax)}</td></tr>
              <tr className="sum"><td>Client pays</td><td className="n">{usd(bill.total)}</td></tr>
              <tr><td>Paid</td><td className="n">{usd(bill.paid)}</td></tr>
              {bill.tips > 0 && <tr className="tip"><td>Tip</td><td className="n">{usd(bill.tips)}</td></tr>}
            </tbody></table>
          </section>
          <section>
            <div className="head sub"><h2>Mileage</h2><button className="btn sm" onClick={() => setOpen('trip')}>Add mileage</button></div>
            {asks && drive.state === 'missing' && <div className="err" style={{ marginBottom: 10 }}>Mileage is missing. <button className="link" onClick={() => void setNoMileage(true)}>Mark as no mileage</button></div>}
            <table><tbody>
              {trips.map(t => <tr key={t.id}><td>{showDate(t.date)}</td><td>{t.place}</td><td className="n">{showMiles(t.milesX100)} mi</td>{edit('mileage on ' + showDate(t.date), { trip: t })}</tr>)}
              {!trips.length && <tr><td>{drive.state === 'shared' ? <>Shares the drive logged for <a className="link" href={'#/shoots/' + drive.with.id}>{drive.with.name}</a>.</> : drive.state === 'not needed' ? 'Marked as no mileage.' : 'No miles yet.'}</td>
                {drive.state === 'not needed' && <td className="n"><button className="link" onClick={() => void setNoMileage(false)}>Undo</button></td>}</tr>}
            </tbody></table>
          </section>
          <section>
            <div className="head sub"><h2>Expenses</h2><button className="btn sm" onClick={() => setOpen('expense')}>Add expense</button></div>
            <table><tbody>
              {expenses.map(x => <tr key={x.id}><td>{showDate(x.date)}</td><td>{x.what}</td><td className="n">{usd(x.amountCents)}</td>{edit(x.what, { expense: x })}</tr>)}
              {!expenses.length && <tr><td>No expenses yet.</td></tr>}
            </tbody></table>
          </section>
        </div>
      </div>
      {open === 'place' && <ShootPlaceForm shoot={s} onClose={close} />}
      {open === 'timer' && <StartTimer shootId={s.id} onClose={close} />}
      {open === 'pay' && <PaymentForm shootId={s.id} onClose={close} />}
      {open === 'time' && <TimeForm shootId={s.id} onClose={close} />}
      {open === 'trip' && <TripForm shootId={s.id} onClose={close} />}
      {open === 'expense' && <ExpenseForm shootId={s.id} onClose={close} />}
      {open && typeof open === 'object' && ('pay' in open ? <PaymentForm payment={open.pay} onClose={close} /> : 'time' in open ? <TimeForm entry={open.time} onClose={close} />
        : 'trip' in open ? <TripForm trip={open.trip} onClose={close} /> : <ExpenseForm expense={open.expense} onClose={close} />)}
      {open === 'edit' && <ShootForm shoot={s} onClose={() => setOpen(null)} />}
      {open === 'delete' && (
        <Confirm title="Delete this shoot?" label="Delete" onClose={() => setOpen(null)} act={async () => {
          await api('DELETE', '/shoots/' + s.id)
          go('shoots')
          await refresh()
          toast('Shoot deleted. You can restore it in Settings for 30 days.')
        }}>
          <p>This deletes {s.name} and its contracts. You can restore it in Settings for 30 days.</p>
        </Confirm>
      )}
    </>
  )
}

function Contracts({ shoot }: { shoot: Shoot }) {
  const { data, refresh, toast } = useApp()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [removing, setRemoving] = useState<Contract>()
  const list = data.contracts.filter(k => k.shootId === shoot.id)

  const attach = async (file?: File) => {
    if (!file) return
    setProblem('')
    if (file.size > MAX_PDF_BYTES) return setProblem('That PDF is over the 20 MB limit.')
    setBusy(true)
    try {
      await api('POST', `/shoots/${shoot.id}/contracts`, file)
      await refresh()
      toast('Contract attached.')
    } catch (e) {
      setProblem((e as Error).message)
    }
    setBusy(false)
  }
  return (
    <section>
      <div className="head sub">
        <h2>Contract</h2>
        <button className="btn sm" disabled={busy} onClick={() => input.current!.click()}>{busy ? 'Attaching…' : 'Attach PDF'}</button>
        <input ref={input} type="file" accept="application/pdf,.pdf" hidden aria-label="Contract PDF" onChange={e => { void attach(e.target.files?.[0]); e.target.value = '' }} />
      </div>
      {problem && <p className="err" role="alert">{problem}</p>}
      {list.map(k => (
        <div className="row" key={k.id}>
          <div className="pre"><a className="link" href={'/api/contracts/' + k.id} target="_blank" rel="noreferrer">{k.name}</a><span className="cell2">Added {showDate(k.createdAt)}, {k.size < 1e6 ? Math.max(1, Math.round(k.size / 1e3)) + ' KB' : (k.size / 1e6).toFixed(1) + ' MB'}</span></div>
          <a className="btn sm" href={`/api/contracts/${k.id}?download=1`} aria-label={'Download ' + k.name}>Download</a>
          <button className="link" aria-label={'Remove ' + k.name} onClick={() => setRemoving(k)}>Remove</button>
        </div>
      ))}
      {!list.length && <p className="mute">No contract attached. This is optional.</p>}
      {removing && (
        <Confirm title="Remove this contract?" label="Remove" onClose={() => setRemoving(undefined)} act={async () => {
          await api('DELETE', '/contracts/' + removing.id)
          await refresh()
          setRemoving(undefined)
          toast('Contract removed. You can restore it in Settings for 30 days.')
        }}>
          <p className="pre">{removing.name} will be removed from this shoot. You can restore it in Settings for 30 days.</p>
        </Confirm>
      )}
    </section>
  )
}
