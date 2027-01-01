import '@fontsource-variable/figtree'
import './style.css'
import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Backup } from './pages/Backup.tsx'
import { Calendar } from './pages/Calendar.tsx'
import { ContactPage, Contacts } from './pages/Contacts.tsx'
import { Home } from './pages/Home.tsx'
import { ExpensesPage, MileagePage, PaymentsPage, TimePage } from './pages/Lists.tsx'
import { Locations } from './pages/Locations.tsx'
import { Reports } from './pages/Reports.tsx'
import { Settings } from './pages/Settings.tsx'
import { ShootPage, Shoots } from './pages/Shoots.tsx'
import { Taxes } from './pages/Taxes.tsx'
import { AppState } from './state.tsx'
import blackLogo from './logo-black.png'
import whiteLogo from './logo-white.png'
import { TimerBar } from './TimerBar.tsx'

const PAGES = [
  ['home', 'Home'], ['shoots', 'Shoots'], ['calendar', 'Calendar'], ['contacts', 'Contacts'], ['time', 'Time'], ['payments', 'Payments'], ['mileage', 'Mileage'], ['locations', 'Locations'],
  ['expenses', 'Expenses'], ['taxes', 'Taxes'], ['reports', 'Reports'], ['backup', 'Backup'], ['settings', 'Settings'],
] as const
const read = () => location.hash.replace(/^#\/?/, '').split('/')

function App() {
  const [[page = '', id], setRoute] = useState(read)
  useEffect(() => {
    const f = () => { setRoute(read()); window.scrollTo(0, 0) }
    window.addEventListener('hashchange', f)
    return () => window.removeEventListener('hashchange', f)
  }, [])
  const here = PAGES.some(([k]) => k === page) ? page : 'home'
  return (
    <div className="app">
      <aside>
        <img className="logo onlight" src={blackLogo} alt="Kraus Photos" width={200} height={70} />
        <img className="logo ondark" src={whiteLogo} alt="Kraus Photos" width={200} height={70} />
        <nav style={{ display: 'contents' }}>
          {PAGES.map(([k, label]) => <a key={k} href={'#/' + k} className={k === here ? 'on' : ''} aria-current={k === here ? 'page' : undefined}>{label}</a>)}
        </nav>
        {location.hostname === 'localhost' && <small>{location.port === '5182' ? 'Your real records, in a trial copy on this Mac.' : "Test version with made-up clients. Don't enter real client details here."}</small>}
      </aside>
      <AppState>
        <TimerBar />
        <main>
          {here === 'home' && <Home />}
          {here === 'shoots' && (id ? <ShootPage key={id} id={id} /> : <Shoots />)}
          {here === 'calendar' && <Calendar />}
          {here === 'contacts' && (id ? <ContactPage key={id} id={id} /> : <Contacts />)}
          {here === 'time' && <TimePage />}
          {here === 'payments' && <PaymentsPage />}
          {here === 'mileage' && <MileagePage />}
          {here === 'locations' && <Locations />}
          {here === 'expenses' && <ExpensesPage />}
          {here === 'taxes' && <Taxes id={id} />}
          {here === 'reports' && <Reports />}
          {here === 'backup' && <Backup />}
          {here === 'settings' && <Settings />}
        </main>
      </AppState>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
