import { showHours, usd } from '../../shared/logic.ts'
import { useApp } from '../state.tsx'
import { Bars, Head, saveCsv, Tile } from '../ui.tsx'
import { useYear } from './Lists.tsx'

export function Reports() {
  const { books, exports } = useApp()
  const { year, select } = useYear()
  const rate = books.hourly(year), time = books.hours(year)
  return (
    <>
      <Head title="Reports">{select()}{time.total > 0 && <button className="btn" onClick={() => saveCsv(exports.hourly(year))}>Export</button>}</Head>
      {time.total === 0 ? <p className="note">There are no hours {year ? `for ${year}` : 'yet'}, so hourly rates can't be worked out.</p> : (
        <>
          <div className="figs">
            {rate.all.shoots > 0 && <Tile value={usd(rate.all.perHour)}>per hour, delivered shoots</Tile>}
            <Tile value={showHours(time.total)}>logged</Tile>
            <Tile value={showHours(Math.round(time.perWeek))}>a week, in the {time.weeks} {time.weeks === 1 ? 'week' : 'weeks'} with work</Tile>
          </div>
          <section>
            <h2>Hourly rate by type</h2>
            <Bars accent rows={rate.types.map(t => ({ name: t.name, note: `(${t.shoots})`, value: t.perHour, text: usd(t.perHour) }))} />
            <p className="mute" style={{ marginTop: 8 }}>{rate.types.length ? 'After sales tax, tips included. Counts delivered shoots that have hours logged. General overhead, expenses and mileage are not taken out.' : 'No delivered shoots have hours yet.'}</p>
          </section>
          <section><h2>Where the time goes</h2><Bars rows={time.types.map(t => ({ name: t.name, value: t.minutes, text: showHours(t.minutes) }))} /></section>
        </>
      )}
    </>
  )
}
