// Saved locations: the box that picks one on the shoot and mileage forms, and the form that edits one.
import { useMemo, useState } from 'react'
import { readAddress } from '../shared/address.ts'
import { matches, parseMiles, showMiles } from '../shared/logic.ts'
import type { Location, Shoot } from '../shared/types.ts'
import { AddressField } from './AddressField.tsx'
import { api } from './api.ts'
import { useApp } from './state.tsx'
import { useSaver } from './entries.tsx'
import { Dialog, Form } from './ui.tsx'

export const milesOf = (l: Location | undefined) => (l?.milesX100 ? `${showMiles(l.milesX100)} miles round trip` : 'Miles not set')

/** Pick a saved location, or type somewhere new. What's typed counts even if nothing in the list is picked. */
export function LocationPicker({ label, value, onChange, required, optional }: { label: string; value: string; onChange: (name: string) => void; required?: boolean; optional?: boolean }) {
  const { data, books } = useApp()
  const [picking, setPicking] = useState(!value)
  const [again, setAgain] = useState(false)
  const [open, setOpen] = useState(false)
  // the places used most come first
  const all = useMemo(() => {
    const uses = new Map(data.locations.map(l => [l.id, books.shootsAt(l.name).length]))
    return [...data.locations].sort((a, b) => uses.get(b.id)! - uses.get(a.id)! || a.name.localeCompare(b.name))
  }, [data.locations, books])
  const found = value.trim() ? all.filter(l => matches(value, [l.name, l.address])) : all
  const saved = books.locationAt(value)
  const pick = (name: string) => { onChange(name); setPicking(false); setOpen(false) }
  if (!picking && value.trim())
    return (
      <div className="chosen">
        <div><b>{value}</b><span className="cell2">{saved ? milesOf(saved) : 'Not a saved location'}</span></div>
        <button type="button" className="btn sm" aria-label="Change location" onClick={() => { setAgain(true); setPicking(true); setOpen(true); onChange('') }}>Change</button>
      </div>
    )
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <label><span>{label}{optional && <span className="opt"> (optional)</span>}</span>
        <input type="search" required={required} maxLength={200} autoComplete="off" placeholder="Pick a location or type a new one" value={value} autoFocus={again}
          onFocus={() => setOpen(true)} onChange={e => { onChange(e.target.value); setOpen(true) }}
          onKeyDown={e => { if (e.key === 'Enter' && value.trim()) { e.preventDefault(); pick(saved?.name ?? value.trim()) } }} /></label>
      {open && found.length > 0 && (
        <div className="picks">
          {found.map(l => <button type="button" key={l.id} onClick={() => pick(l.name)}><b>{l.name}</b><span className="cell2">{milesOf(l)}{l.address && `, ${l.address}`}</span></button>)}
        </div>
      )}
    </div>
  )
}

export const KeepLocation = ({ keep, set }: { keep: boolean; set: (k: boolean) => void }) =>
  <label className="chk"><input type="checkbox" checked={keep} onChange={e => set(e.target.checked)} />Save as a location for next time</label>

export const readMiles = (text: string) => {
  const n = parseMiles(text)
  if (!n) throw new Error('Enter the miles as a number, such as 32.8.')
  return n
}

export const readPlace = (text: string) => {
  const a = readAddress(text)
  if ('problem' in a) throw new Error(a.problem)
  return a.ok
}

/** A shoot's location. Anywhere without a saved address or miles asks for them, and is saved for next time. */
export function useShootPlace(before = '') {
  const { books } = useApp()
  const [place, setPlace] = useState(before)
  const [miles, setMiles] = useState('')
  const saved = books.locationAt(place)
  const [address, setAddress] = useState('')
  const changed = !!place.trim() && place.trim() !== before
  const needsMiles = changed && !saved?.milesX100, needsAddress = changed && !saved?.address
  return {
    place,
    /** What to send with the shoot. */
    body: () => ({ place: saved?.name ?? place.trim(), ...((needsMiles || needsAddress) && { newLocation: { milesX100: saved?.milesX100 ?? readMiles(miles), address: saved?.address || readPlace(address) } }) }),
    fields: (required = false) => (
      <>
        <LocationPicker label="Location" optional={!required} required={required} value={place} onChange={setPlace} />
        {needsAddress && <AddressField value={address} onChange={setAddress} />}
        {needsMiles && <label>Miles, round trip<input required inputMode="decimal" autoComplete="off" value={miles} onChange={e => setMiles(e.target.value)} /></label>}
      </>
    ),
  }
}

/** Adds the location to a shoot that was booked without one. */
export function ShootPlaceForm({ shoot, onClose }: { shoot: Shoot; onClose: () => void }) {
  const { refresh, toast } = useApp()
  const { body, fields } = useShootPlace()
  return (
    <Dialog title={`Where is the ${shoot.name} shoot?`} onClose={onClose}>
      <Form onClose={onClose} save={async () => {
        const place = body()
        if (!place.place) throw new Error('Pick a location or type a new one.')
        await api('PUT', '/shoots/' + shoot.id, { ...shoot, ...place })
        await refresh()
        onClose()
        toast('Location added.')
      }}>{fields(true)}</Form>
    </Dialog>
  )
}

export function LocationForm({ location, onClose }: { location?: Location; onClose: () => void }) {
  const [v, set] = useState({ name: location?.name ?? '', miles: location?.milesX100 ? String(location.milesX100 / 100) : '', address: location?.address ?? '' })
  const { save, extra, problem } = useSaver('locations', location, onClose, { saved: 'Location saved.', deleted: 'Location deleted.' })
  return (
    <Dialog title={location ? 'Edit location' : 'Add location'} onClose={onClose}>
      <Form onClose={onClose} extra={extra} save={async () => {
        await save({ name: v.name, milesX100: readMiles(v.miles), address: readPlace(v.address) })
      }}>
        <label>Name<input required autoFocus maxLength={200} autoComplete="off" value={v.name} onChange={e => set({ ...v, name: e.target.value })} /></label>
        <AddressField value={v.address} onChange={address => set(old => ({ ...old, address }))} />
        <label>Miles, round trip<input required inputMode="decimal" autoComplete="off" value={v.miles} onChange={e => set({ ...v, miles: e.target.value })} /></label>
        {location && <p className="note">New miles are used from now on. Mileage you already logged stays the same.</p>}
        {problem}
      </Form>
    </Dialog>
  )
}
