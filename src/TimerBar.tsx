import { useEffect, useState } from 'react'
import { showHours } from '../shared/logic.ts'
import type { TimeEntry } from '../shared/types.ts'
import { api } from './api.ts'
import { elapsed, isLong, StartTimer, StopLongTimer, stopBody } from './entries.tsx'
import { useApp } from './state.tsx'
import { Confirm } from './ui.tsx'

export function TimerBar() {
  const { data, books, refresh, toast } = useApp()
  const [open, setOpen] = useState<'start' | 'long' | 'discard' | null>(null)
  const [busy, setBusy] = useState(false)
  const [, tick] = useState(0)
  const t = data.timer
  useEffect(() => {
    if (!t) return
    const i = setInterval(() => tick(n => n + 1), 1000)
    return () => clearInterval(i)
  }, [t])
  const close = () => setOpen(null)
  const stop = async () => {
    if (!t || busy) return
    if (isLong(t)) return setOpen('long')
    setBusy(true)
    try {
      const e = await api<TimeEntry>('POST', '/timer/stop', stopBody(t))
      toast(`Saved ${showHours(e.minutes)} to ${books.shootName(e.shootId, 'general overhead')}.`)
    } catch (e) {
      toast((e as Error).message)
    }
    await refresh()
    setBusy(false)
  }
  const s = t ? Math.floor(elapsed(t) / 1000) : 0
  return (
    <div className="bar">
      {t ? (
        <>
          <span className="dot" />
          <span className="clock">{[s / 3600, (s / 60) % 60, s % 60].map(x => String(Math.floor(x)).padStart(2, '0')).join(':')}</span>
          <div className="who"><b>{books.shootName(t.shootId, 'General overhead')}</b><br /><span>{t.type}</span></div>
          <button className="btn sm" onClick={() => setOpen('discard')}>Discard</button>
          <button className="btn sm" onClick={() => setOpen('start')}>Switch</button>
          <button className="btn sm go" disabled={busy} onClick={() => void stop()}>Stop and save</button>
        </>
      ) : (
        <><div className="who"><b>No timer running</b></div><button className="btn sm go" onClick={() => setOpen('start')}>Start timer</button></>
      )}
      {open === 'start' && <StartTimer onClose={close} />}
      {open === 'long' && t && <StopLongTimer timer={t} onClose={close} />}
      {open === 'discard' && t && (
        <Confirm title="Discard this timer?" label="Discard" onClose={close} act={async () => {
          await api('POST', '/timer/discard', { running: t.startedAt })
          await refresh()
          close()
          toast('Timer discarded.')
        }}><p>The {showHours(s / 60)} on this timer won't be saved.</p></Confirm>
      )}
    </div>
  )
}
