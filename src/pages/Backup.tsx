import { useRef, useState } from 'react'
import { backupFiles, readBackup } from '../../shared/exports.ts'
import type { Data } from '../../shared/types.ts'
import { unzip, zip } from '../../shared/zip.ts'
import { api } from '../api.ts'
import { useApp } from '../state.tsx'
import { Confirm, download, Head, showDate, today } from '../ui.tsx'

async function getPdf(id: string) {
  const r = await fetch('/api/contracts/' + id, { redirect: 'manual' })
  if (!r.ok) throw new Error("One of the contracts couldn't be read, so no backup was made. Try again.")
  return new Uint8Array(await r.arrayBuffer())
}

export function Backup() {
  const { data, books, refresh, toast } = useApp()
  const [busy, setBusy] = useState('')
  const [problem, setProblem] = useState('')
  const [picked, setPicked] = useState<ReturnType<typeof readBackup>>()
  const input = useRef<HTMLInputElement>(null)
  const empty = [data.contacts, data.shoots, data.payments, data.expenses, data.trips, data.locations, data.time].every(l => !l.length)
  const counts = [
    ['Contacts', data.contacts.length], ['Shoots', data.shoots.length], ['Payments', data.payments.length], ['Time entries', data.time.length], ['Mileage trips', data.trips.length], ['Locations', data.locations.length],
    ['Expenses', data.expenses.length], ['Yearly tax summaries', books.taxYears.length], ['Contract PDFs', data.contracts.length],
  ] as const
  const run = async (label: string, f: () => Promise<void>) => {
    setBusy(label)
    setProblem('')
    try {
      await f()
    } catch (e) {
      setProblem((e as Error).message)
    }
    setBusy('')
  }
  const save = () => run('Making backup…', async () => {
    const fresh = await api<Data>('GET', '/data')
    const parts = zip(await backupFiles(fresh, k => getPdf(k.id), today()))
    download(`photography-backup-${today()}.zip`, parts, 'application/zip')
    await api('POST', '/backups', { kind: 'Downloaded' })
    await refresh()
    toast('Backup saved to your Downloads folder.')
  })
  const choose = (file?: File) => file && run('Checking backup…', async () => setPicked(readBackup(await unzip(new Uint8Array(await file.arrayBuffer())))))
  const restore = async () => {
    for (const p of picked!.pdfs) await api('PUT', '/restore/contracts/' + p.id, new File([p.data], 'contract.pdf'))
    await api('POST', '/restore', picked!.records)
    await refresh()
    setPicked(undefined)
    toast('Everything was restored.')
  }
  const r = picked?.records
  return (
    <>
      <Head title="Backup"><button className="btn go" disabled={!!busy || empty} onClick={() => void save()}>{busy || 'Export everything'}</button></Head>
      <p style={{ maxWidth: '60ch', marginBottom: 14 }}>Saves one zip file to your computer with all your data from every year. Double-click it to open a folder of spreadsheets, your contracts, and a file the app can restore from.</p>
      <p style={{ marginBottom: 24 }}><b>{data.lastBackup ? `Last backup: ${showDate(data.lastBackup.at)}, ${data.lastBackup.kind === 'Daily' ? 'saved by the daily backup' : 'downloaded'}.` : 'No backup has been made yet.'}</b></p>
      {problem && <p className="err" role="alert" style={{ marginBottom: 24 }}>{problem}</p>}
      <section><h2>What's in it</h2><table style={{ maxWidth: 480 }}><tbody>{counts.map(([k, n]) => <tr key={k}><td>{k}</td><td className="n">{n}</td></tr>)}</tbody></table>
        <p className="mute" style={{ marginTop: 10, maxWidth: '60ch' }}>Recently deleted items and the list of changes aren't included. Backups hold client details and contracts, so keep them somewhere private.</p></section>
      <section>
        <h2>Restore from a backup</h2>
        {empty ? (
          <>
            <p style={{ maxWidth: '60ch', marginBottom: 12 }}>This app is empty, so you can fill it from a backup zip.</p>
            <button className="btn" disabled={!!busy} onClick={() => input.current!.click()}>Choose backup</button>
            <input ref={input} hidden type="file" accept=".zip,application/zip" aria-label="Backup zip" onChange={e => { void choose(e.target.files?.[0]); e.target.value = '' }} />
          </>
        ) : <p className="mute" style={{ maxWidth: '60ch' }}>A backup can only be restored into an empty app, so it can never overwrite your records.</p>}
      </section>
      {r && (
        <Confirm title="Restore this backup?" label="Restore" onClose={() => setPicked(undefined)} act={restore}>
          <p>Made {showDate(picked!.madeAt)}. It has {r.contacts.length} contacts, {r.shoots.length} shoots, {r.payments.length} payments, {r.time.length} time entries, {r.trips.length} trips, {r.locations.length} locations, {r.expenses.length} expenses and {r.contracts.length} contracts.</p>
        </Confirm>
      )}
    </>
  )
}
