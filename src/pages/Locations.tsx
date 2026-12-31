import { useState } from 'react'
import { matches, showMiles } from '../../shared/logic.ts'
import type { Location } from '../../shared/types.ts'
import { LocationForm } from '../locations.tsx'
import { useApp } from '../state.tsx'
import { Head, saveCsv, Table } from '../ui.tsx'

export function Locations() {
  const { data, books, exports } = useApp()
  const [open, setOpen] = useState<Location | true>()
  const [q, setQ] = useState('')
  const list = data.locations.filter(l => matches(q, [l.name, l.address])).sort((a, b) => a.name.localeCompare(b.name))
  const unset = data.locations.filter(l => l.milesX100 === null || !l.address).length
  return (
    <>
      <Head title="Locations" sub="Picking one of these fills in the mileage for you."><button className="btn" onClick={() => saveCsv(exports.locations())}>Export</button><button className="btn go" onClick={() => setOpen(true)}>Add location</button></Head>
      {unset > 0 && <div className="ask"><div><b>{unset === 1 ? '1 location needs' : `${unset} locations need`} an address or miles.</b><br />Fill each one in once and it's saved for good.</div></div>}
      <div className="filt"><input type="search" placeholder="Search name or address" aria-label="Search locations" value={q} onChange={e => setQ(e.target.value)} /></div>
      <Table head={['Location', '#Miles, round trip', '#Shoots', '']} empty={q ? 'No locations match.' : 'No locations yet. New places you type on a shoot are saved here too.'}>
        {list.map(l => (
          <tr key={l.id}>
            <td><b>{l.name}</b><span className="cell2">{l.address ? <a className="link" target="_blank" rel="noreferrer" href={'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(l.address)}>{l.address}</a> : <button className="link" aria-label={'Add address for ' + l.name} onClick={() => setOpen(l)}>Add address</button>}</span></td>
            <td className="n">{l.milesX100 === null ? <button className="link" aria-label={'Add miles for ' + l.name} onClick={() => setOpen(l)}>Add miles</button> : showMiles(l.milesX100)}</td>
            <td className="n">{books.shootsAt(l.name).length}</td>
            <td className="n"><button className="link" aria-label={'Edit ' + l.name} onClick={() => setOpen(l)}>Edit</button></td>
          </tr>
        ))}
      </Table>
      {open && <LocationForm location={open === true ? undefined : open} onClose={() => setOpen(undefined)} />}
    </>
  )
}
