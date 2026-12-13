import { useEffect, useState } from 'react'
import { CrumbContext } from './crumb'
import { Icon } from './icons'
import { fmtMD, today, useDB } from './store'
import Login from './pages/Login'
import Home from './pages/Home'
import Schedule from './pages/Schedule'
import Drivers from './pages/Drivers'
import Clients from './pages/Clients'
import Billing from './pages/Billing'
import Docs from './pages/Docs'
import Vehicles from './pages/Vehicles'

const PAGES = {
  home: { label: 'トップ', C: Home },
  schedule: { label: '案件予定表', C: Schedule },
  billing: { label: '請求・支払', C: Billing },
  docs: { label: '帳票', C: Docs },
  drivers: { label: 'ドライバー', C: Drivers },
  clients: { label: '請求先', C: Clients },
  vehicles: { label: '車両管理', C: Vehicles },
} as const
export type PageKey = keyof typeof PAGES

/** 左メニューのまとまり。パンくずリストの2段目にも使う */
const GROUPS: { label: string; pages: PageKey[] }[] = [
  { label: '日々の業務', pages: ['schedule'] },
  { label: '経理', pages: ['billing', 'docs'] },
  { label: '登録・管理', pages: ['drivers', 'clients', 'vehicles'] },
]
const groupOf = (p: PageKey) => GROUPS.find((g) => g.pages.includes(p))?.label

const currentPage = (): PageKey => {
  const h = location.hash.slice(1)
  return h in PAGES ? (h as PageKey) : 'home'
}

export default function App() {
  const store = useDB()
  const [user, setUser] = useState(() => sessionStorage.getItem('arsapps-user'))
  const [page, setPage] = useState<PageKey>(currentPage)
  const [sub, setSub] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('arsapps-nav') === 'rail'
    } catch {
      return false
    }
  })
  const [mobileOpen, setMobileOpen] = useState(false)

  useEffect(() => {
    const onHash = () => {
      setPage(currentPage())
      setSub(null)
      setMobileOpen(false)
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  if (!user)
    return (
      <Login
        onLogin={(name) => {
          sessionStorage.setItem('arsapps-user', name)
          setUser(name)
        }}
      />
    )

  const toggleRail = () => {
    setCollapsed(!collapsed)
    try {
      localStorage.setItem('arsapps-nav', collapsed ? 'full' : 'rail')
    } catch {
      /* noop */
    }
  }
  const link = (k: PageKey) => (
    <a key={k} href={`#${k}`} className={`nav-link ${k === page ? 'active' : ''}`} title={PAGES[k].label} aria-current={k === page ? 'page' : undefined}>
      <Icon name={k} />
      <span className="nav-text">{PAGES[k].label}</span>
    </a>
  )
  const { C } = PAGES[page]
  const crumbs = [groupOf(page), PAGES[page].label, sub].filter((x): x is string => !!x)

  return (
    <div className={`shell ${collapsed ? 'rail' : ''} ${mobileOpen ? 'nav-open' : ''}`}>
      <aside className="sidebar">
        <div className="side-head">
          <a href="#home" className="brand" title="トップへ">
            <span className="brand-mark" aria-hidden>ars</span>
            <span className="nav-text">arsApps</span>
          </a>
          <button className="rail-btn" onClick={toggleRail} title={collapsed ? 'メニューを広げる' : 'メニューをたたむ'} aria-label={collapsed ? 'メニューを広げる' : 'メニューをたたむ'}>
            {collapsed ? '»' : '«'}
          </button>
        </div>
        <nav className="side-nav" aria-label="メニュー">
          {link('home')}
          {GROUPS.map((g) => (
            <div className="nav-group" key={g.label}>
              <div className="nav-group-label">{g.label}</div>
              {g.pages.map(link)}
            </div>
          ))}
        </nav>
      </aside>
      <div className="scrim" onClick={() => setMobileOpen(false)} />

      <div className="main-col">
        <header className="topbar">
          <button className="menu-btn" onClick={() => setMobileOpen(true)} aria-label="メニューを開く">☰</button>
          <span className="top-date">今日 {fmtMD(today())}</span>
          <span className="spacer" />
          <span className="top-user">{user}</span>
          <button
            className="top-logout"
            onClick={() => {
              sessionStorage.removeItem('arsapps-user')
              setUser(null)
            }}
          >
            ログアウト
          </button>
        </header>
        <nav className="crumbs" aria-label="パンくずリスト">
          <a href="#home">トップ</a>
          {page !== 'home' &&
            crumbs.map((c, i) => (
              <span key={c} className={i === crumbs.length - 1 ? 'here' : ''}>
                <span className="sep" aria-hidden>›</span>
                {c}
              </span>
            ))}
        </nav>
        <main>
          <CrumbContext.Provider value={setSub}>
            <C store={store} />
          </CrumbContext.Provider>
        </main>
      </div>
    </div>
  )
}
