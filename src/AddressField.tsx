import { useEffect, useRef, useState } from 'react'
import { readAddress, type Suggestion } from '../shared/address.ts'
import { api } from './api.ts'

/** Suggests addresses while you type. Picking one, or leaving the box, puts it in the standard format. */
export function AddressField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [found, setFound] = useState<Suggestion[]>([])
  const [state, setState] = useState<'' | 'looking' | 'none' | 'down'>('')
  const [typed, setTyped] = useState('')
  const latest = useRef(0)
  useEffect(() => {
    const mine = ++latest.current
    const q = typed.trim()
    if (q.length < 4 || /^[-(\d.,\s°]+$/.test(q)) { setFound([]); setState(''); return }
    const t = setTimeout(async () => {
      setState('looking')
      try {
        const r = await api<{ found: Suggestion[]; down: boolean }>('POST', '/address-search', { q })
        if (mine !== latest.current) return
        setFound(r.found)
        setState(r.down ? 'down' : r.found.length ? '' : 'none')
      } catch {
        if (mine === latest.current) { setFound([]); setState('down') }
      }
    }, 500)
    return () => clearTimeout(t)
  }, [typed])
  const done = (v: string) => { latest.current++; onChange(v); setTyped(''); setFound([]); setState('') }
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <label>Address or GPS point
        <input required maxLength={300} autoComplete="off" placeholder="Start typing an address or park" value={value}
          onChange={e => { onChange(e.target.value); setTyped(e.target.value) }}
          onBlur={() => { const a = readAddress(value); if ('ok' in a) done(a.ok) }} />
      </label>
      {found.length > 0 && (
        <div className="picks" onMouseDown={e => e.preventDefault()}>
          {found.map(s => <button type="button" key={s.value} onClick={() => done(s.value)}><b>{s.name || s.value}</b>{s.name && <span className="cell2">{s.where ? `${s.where}. GPS ${s.value}` : s.value}</span>}</button>)}
          <p className="credit">Suggestions from the US Census Bureau and © OpenStreetMap contributors</p>
        </div>
      )}
      {state && <p className="mute" role="status">{state === 'looking' ? 'Looking…' : state === 'none' ? 'No suggestions yet. Adding the city usually helps.' : "Suggestions aren't available right now. You can type the full address."}</p>}
    </div>
  )
}
