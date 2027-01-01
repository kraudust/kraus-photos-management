import { useCallback, useEffect, useState } from 'react'
import { parseMoney, showDays, usd } from '../../shared/logic.ts'
import type { Change, Deleted, ShootType } from '../../shared/types.ts'
import { api } from '../api.ts'
import { useApp } from '../state.tsx'
import { Confirm, DateInput, Dialog, Form, Head, showDate, Table } from '../ui.tsx'

const FIELDS: Record<string, string> = {
  first: 'first name', last: 'last name', onEmailList: 'email list', contactId: 'client', priceCents: 'price',
  amountCents: 'amount', milesX100: 'miles', shootId: 'shoot', minutes: 'time', what: 'description', dueDate: 'delivery due date', deliveryWeeks: 'delivery time', timeUnknown: 'time not tracked', noMileage: 'mileage reminder', cancelled: 'cancelled',
}

const newestRate = <T extends { startsOn: string }>(l: T[]) => [...l].sort((a, b) => (a.startsOn < b.startsOn ? 1 : -1))

export function Settings() {
  const { data, refresh, toast } = useApp()
  const [deleted, setDeleted] = useState<Deleted[]>()
  const [changes, setChanges] = useState<Change[]>()
  const [problem, setProblem] = useState('')
  const [editing, setEditing] = useState<ShootType | 'new'>()
  const [adding, setAdding] = useState<'tax' | 'mileage'>()
  const [removing, setRemoving] = useState<{ path: string; label: string }>()
  const load = useCallback(async () => {
    try {
      const [d, c] = await Promise.all([api<Deleted[]>('GET', '/deleted'), api<Change[]>('GET', '/changes')])
      setDeleted(d)
      setChanges(c)
      setProblem('')
    } catch (e) {
      setProblem((e as Error).message)
    }
  }, [])
  useEffect(() => void load(), [load, data])

  const restore = async (d: Deleted) => {
    try {
      await api('POST', `/deleted/${d.kind}/${d.id}/restore`)
      toast(`Restored ${d.label}.`)
    } catch (e) {
      toast((e as Error).message)
    }
    await refresh()
  }
  return (
    <>
      <Head title="Settings" />
      <Appearance />
      <section>
        <div className="head sub"><h2>Shoot types</h2><button className="btn sm" onClick={() => setEditing('new')}>Add new type</button></div>
        <p className="mute" style={{ marginBottom: 8 }}>The usual price and delivery fill in on a new shoot. Changing one doesn't affect shoots you already have.</p>
        <Table head={['Type', '#Price before sales tax', '#Delivery after shoot', '']} empty="">
          {data.types.map(t => <tr key={t.name}><td>{t.name}</td><td className="n">{usd(t.priceCents)}</td><td className="n">{showDays(t.deliveryWeeks * 7)}</td><td className="n"><button className="link" aria-label={'Edit price and delivery for ' + t.name} onClick={() => setEditing(t)}>Edit</button></td></tr>)}
        </Table>
      </section>
      <section>
        <div className="head sub"><h2>Sales tax rate</h2><button className="btn sm" onClick={() => setAdding('tax')}>Add new rate</button></div>
        <p className="mute" style={{ marginBottom: 8 }}>Each shoot uses the rate in force on its date, so a new rate leaves earlier shoots alone.</p>
        <Table head={['Starts', '#State and county', '#City', '#Total', '']} empty="">
          {newestRate(data.taxRates).map((r, i, l) => <tr key={r.startsOn}><td>{i === l.length - 1 ? 'From the beginning' : showDate(r.startsOn)}</td><td className="n">{r.stateBp / 100}%</td><td className="n">{r.cityBp / 100}%</td><td className="n">{(r.stateBp + r.cityBp) / 100}%</td>
            <td className="n">{i < l.length - 1 && <button className="link" onClick={() => setRemoving({ path: 'tax-rates/' + r.startsOn, label: `the ${(r.stateBp + r.cityBp) / 100}% sales tax rate from ${showDate(r.startsOn)}` })}>Remove</button>}</td></tr>)}
        </Table>
      </section>
      <section>
        <div className="head sub"><h2>IRS mileage rate</h2><button className="btn sm" onClick={() => setAdding('mileage')}>Add new rate</button></div>
        <p className="mute" style={{ marginBottom: 8 }}>The IRS announces the next year's business rate each December.</p>
        <Table head={['Starts', '#Per mile', '']} empty="">
          {newestRate(data.mileageRates).map((r, i, l) => <tr key={r.startsOn}><td>{showDate(r.startsOn)}</td><td className="n">{r.tenthCents / 10}¢</td>
            <td className="n">{i < l.length - 1 && <button className="link" aria-label={'Remove mileage rate from ' + showDate(r.startsOn)} onClick={() => setRemoving({ path: 'mileage-rates/' + r.startsOn, label: `the ${r.tenthCents / 10}¢ mileage rate from ${showDate(r.startsOn)}` })}>Remove</button>}</td></tr>)}
        </Table>
      </section>
      {problem && <p className="err" role="alert">{problem}</p>}
      <section>
        <h2>Recently deleted</h2>
        <p className="mute">Deleted items stay here for 30 days.</p>
        {deleted?.map(d => (
          <div className="row" key={d.id}>
            <div className="pre"><b>{d.label}</b><span className="cell2">{d.kind[0]!.toUpperCase() + d.kind.slice(1)}, deleted {showDate(d.deletedAt)}</span></div>
            <button className="btn sm" aria-label={'Restore ' + d.label} onClick={() => void restore(d)}>Restore</button>
          </div>
        ))}
        {deleted && !deleted.length && <p style={{ marginTop: 10 }}>Nothing has been deleted.</p>}
      </section>
      <section>
        <h2>Recent changes</h2>
        <Table head={['When', 'Who', 'Change']} empty="No changes yet.">
          {(changes ?? []).map(c => (
            <tr key={c.id}>
              <td style={{ whiteSpace: 'nowrap' }}>{new Date(c.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td>
              <td>{c.who}</td>
              <td className="pre">{c.action[0]!.toUpperCase() + c.action.slice(1)} {c.kind} <b>{c.label}</b>{c.fields.length > 0 && <span className="cell2">Changed {c.fields.map(f => FIELDS[f] ?? f).join(', ')}</span>}</td>
            </tr>
          ))}
        </Table>
      </section>
      {adding && <RateForm kind={adding} onClose={() => setAdding(undefined)} />}
      {removing && <Confirm title="Remove this rate?" label="Remove" onClose={() => setRemoving(undefined)} act={async () => {
        await api('DELETE', '/' + removing.path)
        await refresh()
        setRemoving(undefined)
        toast('Rate removed.')
      }}><p>This removes {removing.label}. Anything dated after that goes back to the rate before it.</p></Confirm>}
      {editing && <TypeForm type={editing === 'new' ? undefined : editing} onClose={() => setEditing(undefined)} />}
    </>
  )
}

/** Saved in this browser, so each person can have their own. */
function Appearance() {
  const [theme, setTheme] = useState(document.documentElement.dataset.theme)
  const pick = (t: string) => {
    document.documentElement.dataset.theme = t
    setTheme(t)
    try { localStorage.setItem('theme', t) } catch { /* it still applies until the page closes */ }
  }
  return (
    <section>
      <h2>Appearance</h2>
      <p className="mute" style={{ marginBottom: 8 }}>This only changes the browser you're using now.</p>
      <div className="toggles" role="group" aria-label="Appearance">
        {[['light', 'Light'], ['dark', 'Dark'], ['auto', 'Match this computer']].map(([t, label]) => <button key={t} className="btn" aria-pressed={theme === t} onClick={() => pick(t!)}>{label}</button>)}
      </div>
    </section>
  )
}

function TypeForm({ type, onClose }: { type?: ShootType; onClose: () => void }) {
  const { refresh, toast } = useApp()
  const [v, set] = useState(type ? (type.priceCents / 100).toFixed(2) : '')
  const [name, setName] = useState('')
  const [weeks, setWeeks] = useState(type ? String(type.deliveryWeeks) : '')
  const save = async () => {
    const priceCents = parseMoney(v)
    if (priceCents === null) throw new Error('Enter the price as a number, such as 450 or 450.00.')
    const usual = { priceCents, deliveryWeeks: Number(weeks) }
    await (type ? api('PUT', '/types/' + encodeURIComponent(type.name), usual) : api('POST', '/types', { name, ...usual }))
    await refresh()
    onClose()
    toast(type ? 'Saved.' : 'Type added.')
  }
  return (
    <Dialog title={type ? `Usual ${type.name.toLowerCase()} price and delivery` : 'New shoot type'} onClose={onClose}>
      <Form save={save} onClose={onClose}>
        {!type && <label>Type<input autoFocus required maxLength={50} autoComplete="off" value={name} placeholder="Newborn" onChange={e => setName(e.target.value)} /></label>}
        <label>Price before sales tax<input autoFocus={!!type} required inputMode="decimal" value={v} onChange={e => set(e.target.value)} /></label>
        <label>Weeks from shoot to delivery<input type="number" required min="1" max="104" step="1" value={weeks} onChange={e => setWeeks(e.target.value)} /></label></Form>
    </Dialog>
  )
}

/** Turns a typed number like 6.1 into whole units, such as 610 hundredths of a percent. */
const units = (text: string, per: number) => {
  const n = Number(text.trim().replace(/[%¢]$/, '')) * per
  return text.trim() && Number.isFinite(n) && Math.abs(n - Math.round(n)) < 1e-6 ? Math.round(n) : null
}

function RateForm({ kind, onClose }: { kind: 'tax' | 'mileage'; onClose: () => void }) {
  const { refresh, toast } = useApp()
  const [v, set] = useState({ startsOn: '', a: '', b: '' })
  const tax = kind === 'tax'
  const save = async () => {
    const a = units(v.a, tax ? 100 : 10), b = tax ? units(v.b, 100) : 0
    if (a === null || b === null) throw new Error(tax ? 'Enter each rate as a percent, such as 6.1.' : 'Enter the rate in cents, such as 76.5.')
    await api('POST', tax ? '/tax-rates' : '/mileage-rates', tax ? { startsOn: v.startsOn, stateBp: a, cityBp: b } : { startsOn: v.startsOn, tenthCents: a })
    await refresh()
    onClose()
    toast('Rate added.')
  }
  return (
    <Dialog title={tax ? 'New sales tax rate' : 'New mileage rate'} onClose={onClose}>
      <Form save={save} onClose={onClose}>
        <label>First day it applies<DateInput autoFocus value={v.startsOn} onChange={startsOn => set({ ...v, startsOn })} /></label>
        {tax ? (
          <div className="pair">
            <label>State and county %<input required inputMode="decimal" value={v.a} onChange={e => set({ ...v, a: e.target.value })} /></label>
            <label>City %<input required inputMode="decimal" value={v.b} onChange={e => set({ ...v, b: e.target.value })} /></label>
          </div>
        ) : <label>Cents per mile<input required inputMode="decimal" value={v.a} onChange={e => set({ ...v, a: e.target.value })} /></label>}
      </Form>
    </Dialog>
  )
}
