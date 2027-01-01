import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { type Books, makeBooks } from '../shared/books.ts'
import { makeExports } from '../shared/exports.ts'
import type { Contact, Data } from '../shared/types.ts'
import { newestFirst } from '../shared/logic.ts'
import { api } from './api.ts'

interface State {
  data: Data
  books: Books
  exports: ReturnType<typeof makeExports>
  refresh: () => Promise<void>
  toast: (message: string) => void
  /** What was typed and picked on the list pages, kept while you look at a record and come back. */
  filters: Filters
  setFilters: (f: Partial<Filters>) => void
}
const blank = { shoots: '', status: '', type: '', year: '', locationId: '', contacts: '', bookYear: '', calendarYear: '' }
type Filters = typeof blank

const Ctx = createContext<State | null>(null)
export function useApp() {
  const s = useContext(Ctx)
  if (!s) throw new Error('useApp needs AppState around it')
  return s
}

export function AppState({ children }: { children: ReactNode }) {
  const [data, setData] = useState<Data>()
  const [problem, setProblem] = useState('')
  const [message, setMessage] = useState('')
  const [filters, set] = useState(blank)
  const latest = useRef(0)
  const timer = useRef(0)

  const refresh = useCallback(async () => {
    const mine = ++latest.current
    try {
      const d = await api<Data>('GET', '/data')
      if (mine === latest.current) {
        setData(d)
        setProblem('')
      }
    } catch (e) {
      if (mine === latest.current) setProblem((e as Error).message)
    }
  }, [])
  useEffect(() => {
    void refresh()
    // pick up the other person's changes when you come back to this window
    const f = () => void refresh()
    window.addEventListener('focus', f)
    return () => window.removeEventListener('focus', f)
  }, [refresh])

  const toast = useCallback((m: string) => {
    setMessage(m)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setMessage(''), 4500)
  }, [])
  const setFilters = useCallback((f: Partial<Filters>) => set(old => ({ ...old, ...f })), [])
  const derived = useMemo(() => {
    if (!data) return
    const books = makeBooks(data)
    return { data, books, exports: makeExports(data, books) }
  }, [data])
  const value = useMemo(() => derived && { ...derived, refresh, toast, filters, setFilters }, [derived, refresh, toast, filters, setFilters])

  if (!value)
    return (
      <main>
        {problem ? <><p className="err">{problem.replace(', so nothing was saved', '')}</p><p style={{ marginTop: 14 }}><button className="btn" onClick={() => void refresh()}>Try again</button></p></> : <p className="mute">Loading…</p>}
      </main>
    )
  return <Ctx value={value}><div>{children}</div><div id="toast" role="status">{message}</div></Ctx>
}

export const shootsOf = (d: Data, c: Contact) => d.shoots.filter(s => s.contactId === c.id).sort(newestFirst)
