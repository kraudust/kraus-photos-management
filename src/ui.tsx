import { csv } from '../shared/exports.ts'
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react'

/** Today where you are, as YYYY-MM-DD. */
export const today = () => {
  const d = new Date()
  return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10)
}
export const showDate = (s: string) =>
  new Date(s.length === 10 ? s + 'T12:00' : s).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

/** A date box that looks empty until a date is entered. Safari otherwise shows today's date in an empty one. */
export const DateInput = ({ value, onChange, min = '2000-01-01', max = '2099-12-31', autoFocus, required = true }: { value: string; onChange: (v: string) => void; min?: string; max?: string; autoFocus?: boolean; required?: boolean }) =>
  <span className={'date' + (value ? '' : ' empty')}><input type="date" required={required} autoFocus={autoFocus} min={min} max={max} value={value} onChange={e => onChange(e.target.value)} /></span>

export const go = (to: string) => { location.hash = '#/' + to }

export function Head({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="head">
      <div><h1>{title}</h1>{sub && <p className="mute" style={{ marginTop: 6 }}>{sub}</p>}</div>
      <div className="acts">{children}</div>
    </div>
  )
}

export function Table({ head, children, empty }: { head: string[]; children: ReactNode[]; empty: ReactNode }) {
  return (
    <div className="scroll">
      <table>
        <thead><tr>{head.map(h => <th key={h} className={h.startsWith('#') ? 'n' : ''}>{h.replace('#', '')}</th>)}</tr></thead>
        <tbody>{children.length ? children : <tr><td colSpan={head.length}>{empty}</td></tr>}</tbody>
      </table>
    </div>
  )
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    if (!d.open) d.showModal()
  }, [])
  return (
    <dialog ref={ref} aria-label={title} onCancel={e => { if (e.target === ref.current) { e.preventDefault(); onClose() } }}>
      <h2 style={{ marginBottom: 14 }}>{title}</h2>
      {children}
    </dialog>
  )
}

/** A form that saves once at a time and shows any problem next to its buttons. */
export function Form({ save, onClose, label = 'Save', extra, children, problem }: {
  save: () => Promise<void>; onClose: () => void; label?: string; extra?: ReactNode; children?: ReactNode
  /** Shows something special for a problem, or null to show its message. */
  problem?: (e: Error) => ReactNode
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<Error>()
  const running = useRef(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (running.current) return
    running.current = true
    setBusy(true)
    setError(undefined)
    try {
      await save()
    } catch (x) {
      setError(x as Error)
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit}>
      {children}
      {error && <div className="err" role="alert">{problem?.(error) ?? error.message}</div>}
      <div className="foot">{extra}<span /><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn go" disabled={busy}>{busy ? 'Saving…' : label}</button></div>
    </form>
  )
}

export function Confirm({ title, children, label, act, onClose }: { title: string; children: ReactNode; label: string; act: () => Promise<void>; onClose: () => void }) {
  return <Dialog title={title} onClose={onClose}><Form save={act} onClose={onClose} label={label}><div>{children}</div></Form></Dialog>
}

/** Saves a file to the Downloads folder. */
export function download(name: string, parts: BlobPart[], type: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob(parts, { type }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
}
export const saveCsv = (f: { name: string; rows: (string | number)[][] }) => download(f.name, [csv(f.rows)], 'text/csv;charset=utf-8')

export const Tile = ({ value, children }: { value: string; children: ReactNode }) => <div><b>{value}</b>{children}</div>

export function Bars({ rows, accent }: { rows: { name: string; note?: string; value: number; text: string }[]; accent?: boolean }) {
  const max = Math.max(1, ...rows.map(r => r.value))
  return rows.map(r => (
    <div className="hbar" key={r.name}><span>{r.name}{r.note && <span className="mute"> {r.note}</span>}</span><i className={accent ? 'a' : ''} style={{ width: `${(r.value / max) * 100}%` }} /><b className="n">{r.text}</b></div>
  ))
}
