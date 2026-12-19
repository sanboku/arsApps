import type { ReactNode } from 'react'

/** 左メニューの線アイコン（24pxグリッド） */
export const ICONS: Record<string, ReactNode> = {
  home: <path d="M4 11.5 12 5l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5h-5v5H5a1 1 0 0 1-1-1z" />,
  schedule: (
    <>
      <rect x="4" y="5.5" width="16" height="14.5" rx="2" />
      <path d="M4 10h16M8.5 3.5v4M15.5 3.5v4M8 14h3M8 17h6" />
    </>
  ),
  billing: (
    <>
      <rect x="3.5" y="6" width="17" height="12" rx="2" />
      <path d="M9.5 9.5 12 12.5l2.5-3M9.5 13h5M9.5 15.5h5M12 12.5V17" />
    </>
  ),
  docs: (
    <>
      <path d="M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10A.5.5 0 0 1 7 20z" transform="translate(-1 0)" />
      <path d="M13 3.5V8h4M9 12h6M9 15h6M9 18h3" transform="translate(-1 0)" />
    </>
  ),
  ledger: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M4 9h16M4 14.5h16M10 9v11" />
    </>
  ),
  monthly: (
    <>
      <rect x="4" y="5.5" width="16" height="14.5" rx="2" />
      <path d="M4 10h16M8.5 3.5v4M15.5 3.5v4M9 15l2 2 4-4" />
    </>
  ),
  rates: (
    <>
      <path d="M3.5 12.5V5a1.5 1.5 0 0 1 1.5-1.5h7.5l8 8-9 9z" />
      <circle cx="8" cy="8" r="1.5" />
    </>
  ),
  settings: (
    <>
      <path d="M4 20V9l8-5 8 5v11z" />
      <path d="M9.5 20v-5.5h5V20M8 11h.01M16 11h.01" />
    </>
  ),
  users: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20c.6-3.6 3.4-6 7-6s6.4 2.4 7 6" />
      <path d="M17.5 4.5l1 1 2-2" />
    </>
  ),
  employee: (
    <>
      <circle cx="9" cy="7.5" r="3" />
      <path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5M15.5 19v-4M18.5 19v-7M21 19H13" />
    </>
  ),
  charts: (
    <>
      <path d="M4 20h16" />
      <rect x="6" y="11" width="3" height="9" rx="1" />
      <rect x="11" y="6" width="3" height="14" rx="1" />
      <rect x="16" y="13.5" width="3" height="6.5" rx="1" />
    </>
  ),
  drivers: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5" />
    </>
  ),
  companies: (
    <>
      <path d="M3.5 19.5h17M5.5 19.5V8l6-3.5v15M11.5 9.5h7v10" />
      <path d="M8 10v.01M8 13v.01M8 16v.01M14.5 13h1.5M14.5 16h1.5" />
    </>
  ),
  clients: (
    <>
      <path d="M4.5 20V6.5L12 4v16M12 9h7.5v11M3 20h18" />
      <path d="M7.5 9v.01M7.5 12.5v.01M7.5 16v.01M15.5 12.5h1M15.5 16h1" />
    </>
  ),
  vehicles: (
    <>
      <path d="M3 7h11v9H3zM14 10h4l3 3v3h-7z" />
      <circle cx="7" cy="17.5" r="1.8" />
      <circle cx="17" cy="17.5" r="1.8" />
    </>
  ),
}
// 雑貨の画面は運送の同じ役割のアイコンを使う
ICONS.retailRates = ICONS.rates
ICONS.retailDocs = ICONS.docs
ICONS.retailClients = ICONS.clients

export const Icon = ({ name }: { name: string }) => (
  <svg className="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {ICONS[name]}
  </svg>
)

