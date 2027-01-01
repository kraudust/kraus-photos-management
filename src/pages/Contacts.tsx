import { useState } from 'react'
import { byLastName, emailList, fullName, listName, matches, usd } from '../../shared/logic.ts'
import type { Contact } from '../../shared/types.ts'
import { api } from '../api.ts'
import { ContactForm, ShootForm } from '../forms.tsx'
import { shootsOf, useApp } from '../state.tsx'
import { Confirm, Dialog, go, Head, saveCsv, showDate, Table, today } from '../ui.tsx'

const None = ({ children = 'None' }) => <span className="mute">{children}</span>

export function Contacts() {
  const { data, exports, filters, setFilters } = useApp()
  const [open, setOpen] = useState<'add' | 'emails' | null>(null)
  const rows = data.contacts.map(c => ({ c, shoots: shootsOf(data, c) }))
    .filter(({ c, shoots }) => matches(filters.contacts, [fullName(c), listName(c), c.email, c.notes, ...shoots.flatMap(s => [s.name, s.place])], [c.phone]))
    .sort((a, b) => byLastName(a.c, b.c))
  return (
    <>
      <Head title="Contacts">
        <button className="btn" onClick={() => setOpen('emails')}>Email list</button>
        <button className="btn" onClick={() => saveCsv(exports.contacts(rows.map(r => r.c)))}>Export</button>
        <button className="btn go" onClick={() => setOpen('add')}>Add contact</button>
      </Head>
      <div className="filt"><input type="search" placeholder="Search name, email, phone, note or shoot" aria-label="Search contacts" value={filters.contacts} onChange={e => setFilters({ contacts: e.target.value })} /></div>
      <Table head={['Name', 'Email', 'Phone', '#Shoots', 'Last shoot']} empty={filters.contacts ? 'No contacts match.' : 'No contacts yet. Add your first one with Add contact.'}>
        {rows.map(({ c, shoots }) => {
          const last = shoots.find(s => s.status !== 'Booked') ?? shoots[0]
          return (
            <tr key={c.id}>
              <td><a className="link" href={'#/contacts/' + c.id}>{listName(c)}</a></td>
              <td style={{ overflowWrap: 'anywhere' }}>{c.email || <None />}</td>
              <td style={{ whiteSpace: 'nowrap' }}>{c.phone || <None />}</td>
              <td className="n">{shoots.length}</td>
              <td style={{ whiteSpace: 'nowrap' }}>{last ? showDate(last.date) : <None>None yet</None>}</td>
            </tr>
          )
        })}
      </Table>
      <p className="mute" style={{ marginTop: 12 }}>{rows.length} of {data.contacts.length} contacts</p>
      {open === 'add' && <ContactForm onClose={() => setOpen(null)} />}
      {open === 'emails' && <EmailList contacts={rows.map(r => r.c)} searched={!!filters.contacts.trim()} onClose={() => setOpen(null)} />}
    </>
  )
}

const NOT_YET = 'Not shot yet'

function EmailList({ contacts, searched, onClose }: { contacts: Contact[]; searched: boolean; onClose: () => void }) {
  const { data, toast } = useApp()
  const [blocked, setBlocked] = useState(false)
  // nothing picked means everyone
  const [picked, setPicked] = useState<string[]>([])
  const year = (c: Contact) => shootsOf(data, c).find(s => s.date <= today())?.date.slice(0, 4) ?? NOT_YET
  const groups = [...new Set(contacts.map(year))].sort((a, b) => (a === NOT_YET ? 1 : b === NOT_YET ? -1 : a < b ? 1 : -1))
  const emails = emailList(picked.length ? contacts.filter(c => picked.includes(year(c))) : contacts)
  const toggle = (g: string) => { setBlocked(false); setPicked(picked.includes(g) ? picked.filter(x => x !== g) : [...picked, g]) }
  const text = emails.join(', ')
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      toast(`Copied ${emails.length} email ${emails.length === 1 ? 'address' : 'addresses'}.`)
      onClose()
    } catch {
      setBlocked(true)
    }
  }
  return (
    <Dialog title="Email list" onClose={onClose}>
      <div style={{ display: 'grid', gap: 14 }}>
        <div>
          <p style={{ fontWeight: 600, fontSize: 14, marginBottom: 6 }}>Year you last shot for them</p>
          <div className="toggles" role="group" aria-label="Year you last shot for them">
            <button className="btn sm" aria-pressed={!picked.length} onClick={() => setPicked([])}>All</button>
            {groups.map(g => <button key={g} className="btn sm" aria-pressed={picked.includes(g)} onClick={() => toggle(g)}>{g}</button>)}
          </div>
        </div>
        <p>{emails.length} {emails.length === 1 ? 'address' : 'addresses'}{searched ? ' from the contacts matching your search' : ''}. Paste them into the Bcc line so clients don't see each other's addresses.</p>
        <textarea readOnly rows={7} value={text} aria-label="Email addresses" onFocus={e => e.target.select()} />
        <p className="mute">Contacts with no email, or taken off the list, are left out.</p>
        {blocked && <p className="err" role="alert">Your browser blocked copying. Click the list, then press Command-C.</p>}
        <div className="foot"><span /><button className="btn" onClick={onClose}>Close</button><button className="btn go" disabled={!emails.length} onClick={() => void copy()}>Copy all</button></div>
      </div>
    </Dialog>
  )
}

export function ContactPage({ id }: { id: string }) {
  const { data, books, refresh, toast } = useApp()
  const [open, setOpen] = useState<'edit' | 'shoot' | 'delete' | null>(null)
  const c = data.contacts.find(x => x.id === id)
  if (!c) return <><Head title="Contact not found" /><p>It may have been deleted. You can restore deleted items in <a className="link" href="#/settings">Settings</a>.</p></>
  const shoots = shootsOf(data, c)
  const close = () => setOpen(null)
  return (
    <>
      <p style={{ marginBottom: 10 }}><a className="link" href="#/contacts">All contacts</a></p>
      <Head title={fullName(c)}>
        {!shoots.length && <button className="btn" onClick={() => setOpen('delete')}>Delete</button>}
        <button className="btn" onClick={() => setOpen('edit')}>Edit</button>
        <button className="btn go" onClick={() => setOpen('shoot')}>New shoot</button>
      </Head>
      <div className="two">
        <section>
          <h2>Shoots</h2>
          <Table head={['Shoot', 'Date', 'Status', '#Price']} empty="No shoots yet.">
            {shoots.map(s => (
              <tr key={s.id}>
                <td><a className="link" href={'#/shoots/' + s.id}>{s.name}</a><span className="cell2">{[s.type, s.place].filter(Boolean).join(', ')}</span></td>
                <td>{showDate(s.date)}</td>
                <td><span className={'tag ' + (s.cancelled ? 'Cancelled' : s.status)}>{s.cancelled ? 'Cancelled' : s.status}</span></td>
                <td className="n">{usd(s.priceCents)}</td>
              </tr>
            ))}
          </Table>
        </section>
        <div>
          <section className="sheet">
            <h2>Contact info</h2>
            <table><tbody>
              <tr><td>Email</td><td>{c.email || <None />}</td></tr>
              <tr><td>Phone</td><td>{c.phone || <None />}</td></tr>
              <tr><td>Email list</td><td>{!c.onEmailList ? 'Left off' : c.email ? 'Included' : 'No email'}</td></tr>
              <tr><td>Still owes</td><td>{usd(shoots.reduce((a, s) => a + books.money(s).owes, 0))}</td></tr>
            </tbody></table>
          </section>
          {c.notes && <section><h2>Notes</h2><p className="pre">{c.notes}</p></section>}
        </div>
      </div>
      {open === 'edit' && <ContactForm contact={c} onClose={close} />}
      {open === 'shoot' && <ShootForm contactId={c.id} onClose={close} />}
      {open === 'delete' && (
        <Confirm title="Delete this contact?" label="Delete" onClose={close} act={async () => {
          await api('DELETE', '/contacts/' + c.id)
          go('contacts')
          await refresh()
          toast('Contact deleted. You can restore it in Settings for 30 days.')
        }}>
          <p>{fullName(c)} will be removed from your contacts. You can restore them in Settings for 30 days.</p>
        </Confirm>
      )}
    </>
  )
}
