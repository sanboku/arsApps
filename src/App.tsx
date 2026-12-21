import { useEffect, useState } from 'react'
import { CrumbContext } from './crumb'
import { Ic, Icon } from './icons'
import { addDays, fmtMD, fmtStamp, today, useDB, weekStart } from './store'
import Login from './pages/Login'
import Home from './pages/Home'
import Schedule from './pages/Schedule'
import Drivers, { CompaniesPage } from './pages/Drivers'
import Clients from './pages/Clients'
import Ledger, { MonthlyPage, RatesPage, SettingsPage } from './pages/Billing'
import Docs from './pages/Docs'
import EmployeeSalesPage from './pages/EmployeeSales'
import Charts from './pages/Charts'
import Vehicles from './pages/Vehicles'
import Users from './pages/Users'
import { RetailClientsPage, RetailDocsPage, RetailRatesPage } from './pages/Retail'

const PAGES = {
  home: { label: 'トップ', C: Home },
  schedule: { label: '案件予定表', C: Schedule },
  ledger: { label: '受注案件一覧', C: Ledger },
  monthly: { label: '月末集計案件管理', C: MonthlyPage },
  rates: { label: '定番案件・単価管理', C: RatesPage },
  docs: { label: '帳票作成', C: Docs },
  employee: { label: '社員売上', C: EmployeeSalesPage },
  charts: { label: 'グラフ', C: Charts },
  drivers: { label: 'ドライバー情報', C: Drivers },
  companies: { label: '委託業者登録', C: CompaniesPage },
  clients: { label: '請求先', C: Clients },
  vehicles: { label: '車両管理', C: Vehicles },
  settings: { label: '自社情報', C: SettingsPage },
  users: { label: 'アカウント', C: Users },
  retailRates: { label: '単価管理', C: RetailRatesPage },
  retailDocs: { label: '帳票作成', C: RetailDocsPage },
  retailClients: { label: '請求先管理', C: RetailClientsPage },
} as const
export type PageKey = keyof typeof PAGES

/** 左メニューのまとまり。パンくずリストの2段目にも使う */
const GROUPS: { label: string; pages: PageKey[] }[] = [
  { label: '日々の業務', pages: ['schedule'] },
  { label: '経理', pages: ['ledger', 'monthly', 'rates', 'docs', 'employee', 'charts'] },
  { label: '登録・管理', pages: ['drivers', 'companies', 'clients', 'vehicles', 'settings', 'users'] },
  { label: '雑貨', pages: ['retailRates', 'retailDocs', 'retailClients'] },
]
const groupOf = (p: PageKey) => GROUPS.find((g) => g.pages.includes(p))
/** 左メニューの中の小さなまとまり（親の名前の下に、子の画面を少し下げて並べる）。パンくずリストにも出す */
const SUBS: { label: string; icon: string; pages: PageKey[] }[] = [
  { label: 'ドライバー管理', icon: 'drivers', pages: ['drivers', 'companies'] },
]
const subOf = (p: PageKey) => SUBS.find((s) => s.pages.includes(p))

const currentPage = (): PageKey => {
  const h = location.hash.slice(1)
  if (h === 'billing') return 'ledger' // 以前の「請求・支払」のURL
  return h in PAGES ? (h as PageKey) : 'home'
}

export default function App() {
  const store = useDB()
  const [user, setUser] = useState(() => sessionStorage.getItem('arsapps-user'))
  const [page, setPage] = useState<PageKey>(currentPage)
  const [sub, setSub] = useState<string | null>(null)
  const [resetKey, setResetKey] = useState(0) // パンくずリストで今の画面を押したとき、画面を最初の状態に戻す
  const [collapsed, setCollapsed] = useState(() => {
    try {
      // 左メニューは最初はアイコンだけ（参考の動画と同じ細いメニュー）。「»」で広げたときだけ文字も出す
      return localStorage.getItem('arsapps-nav2') !== 'full'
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

  store.setCurrentUser(user)
  if (!user)
    return (
      <Login
        users={store.db.users}
        onLogin={(name) => {
          sessionStorage.setItem('arsapps-user', name)
          setUser(name)
        }}
      />
    )

  const toggleRail = () => {
    setCollapsed(!collapsed)
    try {
      localStorage.setItem('arsapps-nav2', collapsed ? 'full' : 'rail')
    } catch {
      /* noop */
    }
  }
  // メニューのアイコンに付ける件数の印（参考の動画の赤い数字）：今週の担当未定の案件
  const t0 = today()
  const ws = weekStart(t0)
  const unassignedWeek = store.db.jobs.filter((j) => !j.driverId && j.date >= t0 && j.date <= addDays(ws, 6)).length
  const badges: Partial<Record<PageKey, number>> = { schedule: unassignedWeek }
  const badgeTitle: Partial<Record<PageKey, string>> = { schedule: `今週の担当未定 ${unassignedWeek}件` }
  const link = (k: PageKey, child = false) => (
    <a key={k} href={`#${k}`} className={`nav-link ${child ? 'nav-child' : ''} ${k === page ? 'active' : ''}`} title={PAGES[k].label} aria-current={k === page ? 'page' : undefined}>
      <Icon name={k} />
      <span className="nav-text">{PAGES[k].label}</span>
      {badges[k] ? <span className="nav-badge" title={badgeTitle[k]}>{badges[k]}</span> : null}
    </a>
  )
  /** まとまりの中の項目。小さなまとまり（ドライバー管理など）は、親の名前の下に子の画面を並べる */
  const groupLinks = (pages: PageKey[]) =>
    pages.map((k) => {
      const sg = subOf(k)
      if (!sg) return link(k)
      if (sg.pages[0] !== k) return null
      return (
        <div key={sg.label} className={`nav-sub ${sg.pages.includes(page) ? 'open' : ''}`}>
          <a href={`#${sg.pages[0]}`} className="nav-link nav-parent" title={sg.label}>
            <Icon name={sg.icon} />
            <span className="nav-text">{sg.label}</span>
          </a>
          {sg.pages.map((c) => link(c, true))}
        </div>
      )
    })
  const { C } = PAGES[page]
  const group = groupOf(page)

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
              {groupLinks(g.pages)}
            </div>
          ))}
        </nav>
      </aside>
      <div className="scrim" onClick={() => setMobileOpen(false)} />

      <div className="main-col">
        <header className="topbar">
          <button className="menu-btn" onClick={() => setMobileOpen(true)} aria-label="メニューを開く"><Ic name="menu" size={20} /></button>
          <span className="top-date">今日 {fmtMD(today())}</span>
          <span className="spacer" />
          {store.db.lastEdit && (
            <span className="top-edit" title="このアプリのデータを最後に変更した人">最終更新：{store.db.lastEdit.by}（{fmtStamp(store.db.lastEdit.at)}）</span>
          )}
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
          {/* どの段も押せる：トップ／まとまりの最初の画面／今の画面（表示を最初の状態に戻す） */}
          <a href="#home">トップ</a>
          {page !== 'home' && group && (
            <>
              <span className="sep" aria-hidden>›</span>
              {group.pages[0] === page && !sub ? (
                <span>{group.label}</span>
              ) : (
                <a
                  href={`#${group.pages[0]}`}
                  title={`${group.label}の最初の画面（${PAGES[group.pages[0]].label}）へ`}
                  onClick={(e) => {
                    if (group.pages[0] !== page) return
                    e.preventDefault()
                    setSub(null)
                    setResetKey((k) => k + 1)
                  }}
                >
                  {group.label}
                </a>
              )}
            </>
          )}
          {page !== 'home' && subOf(page) && (
            <>
              <span className="sep" aria-hidden>›</span>
              <a href={`#${subOf(page)!.pages[0]}`} title={`${subOf(page)!.label}の最初の画面へ`}>{subOf(page)!.label}</a>
            </>
          )}
          {page !== 'home' && (
            <>
              <span className="sep" aria-hidden>›</span>
              {sub ? (
                <a href={`#${page}`} onClick={(e) => { e.preventDefault(); setSub(null); setResetKey((k) => k + 1) }} title="この画面を最初の表示に戻す">{PAGES[page].label}</a>
              ) : (
                <span className="here">{PAGES[page].label}</span>
              )}
            </>
          )}
          {sub && (
            <>
              <span className="sep" aria-hidden>›</span>
              <span className="here">{sub}</span>
            </>
          )}
          {group && (
            <span className="crumb-siblings">
              {group.pages.filter((k) => k !== page).map((k) => (
                <a key={k} href={`#${k}`}>{PAGES[k].label}</a>
              ))}
            </span>
          )}
        </nav>
        <main>
          <CrumbContext.Provider value={setSub}>
            <C key={`${page}-${resetKey}`} store={store} />
          </CrumbContext.Provider>
        </main>
      </div>
    </div>
  )
}
