import { type KeyboardEvent, useMemo, useState } from 'react'
import { addDays, byLastName, charge, daysBetween, formatPhone, fullName, isDate, listName, matches, parseMoney, showDays, usd } from '../shared/logic.ts'
import type { Contact, ContactInput, Shoot, ShootInput } from '../shared/types.ts'
import { api, ApiError } from './api.ts'
import { useShootPlace } from './locations.tsx'
import { useApp } from './state.tsx'
import { DateInput, Dialog, Form, go, today } from './ui.tsx'

const emptyContact: ContactInput = { first: '', last: '', email: '', phone: '', notes: '', onEmailList: true }

function ContactFields({ v, set, focus }: { v: ContactInput; set: (c: ContactInput) => void; focus?: boolean }) {
  const on = (k: 'first' | 'last' | 'email' | 'phone') => ({
    value: v[k], autoComplete: 'off', onChange: (e: { target: { value: string } }) => set({ ...v, [k]: e.target.value }),
  })
  return (
    <>
      <div className="pair">
        <label>First name<input {...on('first')} required maxLength={100} autoFocus={focus} /></label>
        <label>Last name<input {...on('last')} maxLength={100} /></label>
      </div>
      <label>Email<input {...on('email')} inputMode="email" maxLength={300} /></label>
      <label>Phone<input {...on('phone')} type="tel" maxLength={100} onBlur={() => set({ ...v, phone: formatPhone(v.phone) })} /></label>
    </>
  )
}

export function ContactForm({ contact, onClose }: { contact?: Contact; onClose: () => void }) {
  const { refresh, toast } = useApp()
  const [v, set] = useState<ContactInput>(contact ?? emptyContact)
  const [warned, setWarned] = useState('')
  const key = `${fullName(v)}|${v.email}`.toLowerCase()
  const save = async () => {
    const body = { ...v, version: contact?.version, allowDuplicate: warned === key }
    try {
      const saved = await api<Contact>(contact ? 'PUT' : 'POST', '/contacts' + (contact ? '/' + contact.id : ''), body)
      await refresh()
      onClose()
      go('contacts/' + saved.id)
      toast(contact ? 'Contact saved.' : 'Contact added.')
    } catch (e) {
      if (e instanceof ApiError && e.duplicates.length) setWarned(key)
      throw e
    }
  }
  return (
    <Dialog title={contact ? 'Edit contact' : 'Add contact'} onClose={onClose}>
      <Form save={save} onClose={onClose} label={warned === key ? 'Save anyway' : 'Save'}
        problem={e => e instanceof ApiError && e.duplicates.length ? `${e.message} If this is someone else, choose Save anyway.` : null}>
        <ContactFields v={v} set={set} focus />
        <label>Notes<textarea rows={3} maxLength={5000} value={v.notes} onChange={e => set({ ...v, notes: e.target.value })} /></label>
        <label className="chk"><input type="checkbox" checked={v.onEmailList} onChange={e => set({ ...v, onEmailList: e.target.checked })} />Include on the email list</label>
      </Form>
    </Dialog>
  )
}

type Client = { kind: 'saved'; id: string } | { kind: 'new'; person: ContactInput } | null

/** Search box that picks a saved contact or starts a new one. */
function ClientPicker({ value, onChange, allowNew }: { value: Client; onChange: (c: Client) => void; allowNew: boolean }) {
  const { data } = useApp()
  const [q, setQ] = useState('')
  const [at, setAt] = useState(0)
  const found = useMemo(
    () => q.trim() ? data.contacts.filter(c => matches(q, [fullName(c), listName(c), c.email], [c.phone])).sort(byLastName).slice(0, 30) : [],
    [q, data.contacts])

  if (value?.kind === 'saved') {
    const c = data.contacts.find(x => x.id === value.id)
    return (
      <div className="chosen">
        <div><b>{c ? fullName(c) : 'Deleted contact'}</b><span className="cell2">{c && ([c.email, c.phone].filter(Boolean).join(', ') || 'No email or phone')}</span></div>
        <button type="button" className="btn sm" onClick={() => onChange(null)}>Change</button>
      </div>
    )
  }
  if (value?.kind === 'new')
    return (
      <>
        <div className="chosen"><b>New contact</b><button type="button" className="btn sm" onClick={() => onChange(null)}>Pick someone else</button></div>
        <ContactFields v={value.person} set={person => onChange({ kind: 'new', person })} />
      </>
    )

  const startNew = () => {
    const words = q.trim().split(/\s+/)
    const last = words.length > 1 ? words.pop()! : ''
    onChange({ kind: 'new', person: { ...emptyContact, first: words.join(' '), last } })
  }
  const choose = (i: number) => (found[i] ? onChange({ kind: 'saved', id: found[i].id }) : allowNew && startNew())
  const keys = (e: KeyboardEvent) => {
    if (!q.trim()) { if (e.key === 'Enter') e.preventDefault(); return }
    if (e.key === 'ArrowDown') setAt(Math.min(at + 1, found.length - (allowNew ? 0 : 1)))
    else if (e.key === 'ArrowUp') setAt(Math.max(at - 1, 0))
    else if (e.key === 'Enter') choose(at)
    else return
    e.preventDefault()
  }
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <label>Client
        <input type="search" value={q} autoFocus autoComplete="off" placeholder="Type a name" role="combobox" aria-expanded={!!q.trim()} aria-controls="clients"
          aria-activedescendant={q.trim() ? 'client-' + at : undefined} onKeyDown={keys} onChange={e => { setQ(e.target.value); setAt(0) }} />
      </label>
      {q.trim() && (
        <div className="picks" id="clients" role="listbox" aria-label="Matching contacts">
          {found.map((c, i) => (
            <button type="button" tabIndex={-1} role="option" id={'client-' + i} aria-selected={i === at} key={c.id} className={i === at ? 'on' : ''} onClick={() => choose(i)}>
              <b>{fullName(c)}</b><span className="cell2">{[c.email, c.phone].filter(Boolean).join(', ') || 'No email or phone'}</span>
            </button>
          ))}
          {allowNew && <button type="button" tabIndex={-1} role="option" id={'client-' + found.length} aria-selected={at === found.length} className={at === found.length ? 'on' : ''} onClick={startNew}>
            Add <b>{q.trim()}</b> as a new contact
          </button>}
          {!allowNew && !found.length && <p className="mute" style={{ padding: 12 }}>No contacts match. Add new people on the Contacts page.</p>}
        </div>
      )}
    </div>
  )
}

export function ShootForm({ shoot, contactId, onClose }: { shoot?: Shoot; contactId?: string; onClose: () => void }) {
  const { data, refresh, toast } = useApp()
  const firstType = shoot?.type ?? 'Family'
  const cid = shoot?.contactId ?? contactId
  const [client, setClientOnly] = useState<Client>(cid ? { kind: 'saved', id: cid } : null)
  const [v, set] = useState({
    name: shoot?.name ?? '', type: firstType, date: shoot?.date ?? '',
    price: ((shoot?.priceCents ?? data.types.find(t => t.name === firstType)?.priceCents ?? 0) / 100).toFixed(2),
  })
  const [ownName, setOwnName] = useState(!!shoot)
  const [ownPrice, setOwnPrice] = useState(!!shoot)
  // the due date follows the shoot's date until someone types their own
  const weeks = (type: string) => (data.types.find(t => t.name === type)?.deliveryWeeks ?? 3) * 7
  const [gap, setGap] = useState(shoot?.dueDate ? daysBetween(shoot.date, shoot.dueDate) : shoot?.status === 'Delivered' ? null : weeks(firstType))
  const [ownDue, setOwnDue] = useState<string | null>(null)
  const due = ownDue ?? (gap !== null && isDate(v.date) ? addDays(v.date, gap) : '')
  const wait = isDate(v.date) && isDate(due) ? daysBetween(v.date, due) : null
  const [warned, setWarned] = useState('')
  const where = useShootPlace(shoot?.place)

  const suggest = (c: Client, type: string) => {
    const p = c?.kind === 'saved' ? data.contacts.find(x => x.id === c.id) : c?.person
    return p && (p.last || p.first) ? `${p.last || p.first} ${type}` : ''
  }
  const name = ownName ? v.name : suggest(client, v.type)
  const setClient = (c: Client) => { setClientOnly(c); setWarned('') }
  const setType = (type: string) => {
    const usual = data.types.find(t => t.name === type)
    if (gap === weeks(v.type)) setGap(weeks(type))
    set({ ...v, type, price: ownPrice || !usual ? v.price : (usual.priceCents / 100).toFixed(2) })
  }
  const cents = parseMoney(v.price)
  const bill = cents === null ? null : charge(cents, isDate(v.date) ? v.date : today(), data.taxRates)
  const key = client?.kind === 'new' ? `${fullName(client.person)}|${client.person.email}`.toLowerCase() : ''

  const save = async () => {
    if (!client) throw new Error('Pick a client, or add a new one.')
    if (cents === null) throw new Error('Enter the price as a number, such as 450 or 450.00.')
    const body: Omit<ShootInput, 'contactId'> = { name, type: v.type, date: v.date, dueDate: due, ...where.body(), priceCents: cents, status: shoot?.status ?? 'Booked' }
    const who = client.kind === 'saved' ? { contactId: client.id } : { newContact: client.person, allowDuplicate: warned === key }
    try {
      const saved = await api<Shoot>(shoot ? 'PUT' : 'POST', '/shoots' + (shoot ? '/' + shoot.id : ''), { ...body, ...who, version: shoot?.version })
      await refresh()
      onClose()
      go('shoots/' + saved.id)
      toast(shoot ? 'Shoot saved.' : client.kind === 'new' ? 'Shoot and contact added.' : 'Shoot added.')
    } catch (e) {
      if (e instanceof ApiError && e.duplicates.length) setWarned(key)
      throw e
    }
  }
  return (
    <Dialog title={shoot ? 'Edit shoot' : 'New shoot'} onClose={onClose}>
      <Form save={save} onClose={onClose} label={key && warned === key ? 'Add anyway' : 'Save'}
        problem={e => e instanceof ApiError && e.duplicates.length ? (
          <>
            {e.message} Use the saved contact, or choose Add anyway if this is someone else.
            <div className="acts" style={{ marginTop: 10 }}>
              {e.duplicates.map(d => <button type="button" className="btn sm" key={d.id} onClick={() => setClient({ kind: 'saved', id: d.id })}>Use {fullName(d)}</button>)}
            </div>
          </>
        ) : null}>
        {/* a saved shoot can move to another saved contact; new people are added from Contacts */}
        <ClientPicker value={client} onChange={setClient} allowNew={!shoot} />
        <label>Shoot name<input required maxLength={200} autoComplete="off" value={name} placeholder="Ellison Family" onChange={e => { setOwnName(true); set({ ...v, name: e.target.value }) }} onBlur={() => { if (!v.name.trim()) setOwnName(false) }} /></label>
        <div className="pair">
          <label>Type<select value={v.type} onChange={e => setType(e.target.value)}>{data.types.map(t => <option key={t.name}>{t.name}</option>)}</select></label>
          <label>Date<DateInput value={v.date} onChange={date => set({ ...v, date })} /></label>
        </div>
        {where.fields()}
        <div className="pair">
          <label>Session price<input required inputMode="decimal" value={v.price} onChange={e => { setOwnPrice(true); set({ ...v, price: e.target.value }) }} /></label>
          <label>Delivery due<DateInput required={shoot?.status !== 'Delivered'} value={due} min={isDate(v.date) ? v.date : undefined} onChange={setOwnDue} /></label>
        </div>
        {wait !== null && wait >= 0 && <p className="mute">Due {showDays(wait)} after the shoot{wait === weeks(v.type) ? `, the usual for ${v.type.toLowerCase()} shoots` : ''}.</p>}
        {bill && <p className="note">Client pays <b>{usd(bill.total)}</b>, which includes {usd(bill.tax)} sales tax.</p>}
      </Form>
    </Dialog>
  )
}
