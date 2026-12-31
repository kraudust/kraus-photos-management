import { Fragment, useState } from 'react'
import { type Quarter, quarterDue, quarterEnd, quarterName, quarterOf } from '../../shared/books.ts'
import { parseMoney, showMiles, usd } from '../../shared/logic.ts'
import { api } from '../api.ts'
import { useApp } from '../state.tsx'
import { DateInput, Confirm, Dialog, Form, go, Head, saveCsv, showDate, today } from '../ui.tsx'
import { useYear } from './Lists.tsx'

export function Taxes({ id }: { id?: string }) {
  const { books, exports, refresh, toast } = useApp()
  const { years } = useYear()
  const [open, setOpen] = useState<'file' | 'unlock' | null>(null)
  const current = quarterOf(today())
  const key = id && /^20\d\d-Q[1-4]$/.test(id) ? id : current
  const year = key.slice(0, 4)
  const q = books.quarter(key), y = books.year(year)
  const over = quarterEnd(key) < today()
  const off = q.filed && (q.filed.taxCents !== q.tax || q.filed.grossCents !== q.taxable)
  return (
    <>
      <Head title="Taxes">
        <select aria-label="Year" style={{ width: 'auto' }} value={year} onChange={e => go(`taxes/${e.target.value}-Q${key[6]}`)}>{[...new Set([year, ...years])].sort().reverse().map(x => <option key={x}>{x}</option>)}</select>
      </Head>
      <div className="steps quarters" role="group" aria-label="Quarter">
        {[1, 2, 3, 4].map(n => { const k = `${year}-Q${n}`; return <button key={k} className={k === key ? 'on' : ''} aria-pressed={k === key} onClick={() => go('taxes/' + k)}>Q{n}{books.filed.has(k) ? ' filed' : ''}</button> })}
      </div>
      <div className="two">
        <section className="sheet">
          <div className="head sub"><h2>Sales tax worksheet, {quarterName(key)}</h2><button className="btn sm" onClick={() => saveCsv(exports.quarter(key))}>Export</button></div>
          <table><tbody>
            <tr><td>Received from clients</td><td className="n">{usd(q.received)}</td></tr>
            <tr className="tip"><td>Less tips, not taxed</td><td className="n">{usd(-q.tips)}</td></tr>
            <tr><td><b>Collected for shoots</b></td><td className="n"><b>{usd(q.collected)}</b></td></tr>
          </tbody></table>
          <h3 style={{ margin: '22px 0 4px' }}>Enter on AZTaxes</h3>
          <table><tbody>
            {q.lines.map(l => (
              <Fragment key={l.rate.startsOn}>
                <tr><td>Gross receipts, on both lines{q.lines.length > 1 && ` at ${(l.rate.stateBp + l.rate.cityBp) / 100}%`}</td><td className="n"><b>{usd(l.taxable)}</b></td></tr>
                <tr><td>State and county tax, {l.rate.stateBp / 100}%</td><td className="n">{usd(l.state)}</td></tr>
                <tr><td>City tax, {l.rate.cityBp / 100}%</td><td className="n">{usd(l.city)}</td></tr>
              </Fragment>
            ))}
            <tr className="sum"><td>Tax you owe</td><td className="n">{usd(q.tax)}</td></tr>
          </tbody></table>
        </section>
        <div>
          <section>
            <h2>Does it all match?</h2>
            <div className="big">{usd(q.income)}</div><p>your income, sales tax not included</p>
            <div className="big" style={{ marginTop: 12 }}>{usd(q.filed?.taxCents ?? q.tax)}</div><p>sales tax, {q.filed ? 'as you filed it' : 'collected and owed'}</p>
            <p className="note" style={{ marginTop: 16 }}><b>Together: {usd(q.collected)}, exactly what you collected.</b>{!q.filed && q.leftover !== 0 && ` The rounding can't come out even this time, so ${q.leftover > 0 ? 'a leftover cent is in your income' : 'one cent of the tax comes out of your income'}.`}</p>
          </section>
          <section>
            {q.filed ? (
              <>
                <p className="note t">Filed {showDate(q.filed.filedOn)} and locked. Its payments can't change without unlocking it.</p>
                {off && <p className="note" style={{ marginTop: 10 }}>You filed {usd(q.filed.grossCents)} of receipts and {usd(q.filed.taxCents)} of tax, which isn't what the worksheet shows.</p>}
                <button className="btn" style={{ marginTop: 12 }} onClick={() => setOpen('unlock')}>Unlock</button>
              </>
            ) : (
              <>
                <button className="btn go" disabled={!over} onClick={() => setOpen('file')}>Mark as filed and lock</button>
                <p className="mute" style={{ marginTop: 8 }}>{over ? '' : `You can do this once ${quarterName(key)} is over. `}Due {showDate(quarterDue(key))}.</p>
              </>
            )}
          </section>
        </div>
      </div>
      <section>
        <div className="head sub"><h2>{year} income tax summary{year === today().slice(0, 4) ? ' so far' : ''}</h2><button className="btn sm" onClick={() => saveCsv(exports.year(year))}>Export for tax preparer</button></div>
        <table><tbody>
          <tr><td>Income from shoots, sales tax not included</td><td className="n">{usd(y.income)}</td></tr>
          <tr><td>Tips</td><td className="n">{usd(y.tips)}</td></tr>
          {y.categories.map(c => <tr key={c.name}><td>Expense: {c.name.toLowerCase()}</td><td className="n">{usd(-c.cents)}</td></tr>)}
          <tr><td>Mileage deduction, {showMiles(y.milesX100)} miles</td><td className="n">{usd(-y.mileage)}</td></tr>
          <tr className="sum"><td>Profit</td><td className="n">{usd(y.profit)}</td></tr>
        </tbody></table>
        <p className="mute" style={{ marginTop: 10 }}>You also collected {usd(y.tax)} of sales tax this year. It goes to the state, so it isn't counted here.</p>
      </section>
      {open === 'file' && <FileForm q={q} onClose={() => setOpen(null)} />}
      {open === 'unlock' && (
        <Confirm title={`Unlock ${quarterName(key)}?`} label="Unlock" onClose={() => setOpen(null)} act={async () => {
          await api('DELETE', '/filed/' + key)
          await refresh()
          setOpen(null)
          toast(`${quarterName(key)} is unlocked.`)
        }}><p>Its payments can be changed again, and the filed date and amounts are cleared. If the tax changes, you may need to amend the return on AZTaxes.</p></Confirm>
      )}
    </>
  )
}

function FileForm({ q, onClose }: { q: Quarter; onClose: () => void }) {
  const { refresh, toast } = useApp()
  const [v, set] = useState({ filedOn: today(), gross: (q.taxable / 100).toFixed(2), tax: (q.tax / 100).toFixed(2) })
  return (
    <Dialog title={`Mark ${quarterName(q.quarter)} as filed`} onClose={onClose}>
      <Form onClose={onClose} label="Mark as filed" save={async () => {
        const grossCents = parseMoney(v.gross), taxCents = parseMoney(v.tax)
        if (grossCents === null || taxCents === null) throw new Error('Enter both amounts as numbers, such as 1864.77.')
        await api('POST', '/filed', { quarter: q.quarter, filedOn: v.filedOn, grossCents, taxCents, collectedCents: q.collected, tipsCents: q.tips })
        await refresh()
        onClose()
        toast(`${quarterName(q.quarter)} is filed and locked.`)
      }}>
        <p>This doesn't file anything for you. Do it after you submit the return on AZTaxes, and change the amounts below if you filed something different.</p>
        <label>Date you filed<DateInput value={v.filedOn} min={quarterEnd(q.quarter)} max={today()} onChange={filedOn => set({ ...v, filedOn })} /></label>
        <div className="pair">
          <label>Gross receipts filed<input required inputMode="decimal" value={v.gross} onChange={e => set({ ...v, gross: e.target.value })} /></label>
          <label>Tax filed<input required inputMode="decimal" value={v.tax} onChange={e => set({ ...v, tax: e.target.value })} /></label>
        </div>
      </Form>
    </Dialog>
  )
}
