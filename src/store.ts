import { useCallback, useEffect, useRef, useState } from 'react'
import JapaneseHolidays from 'japanese-holidays'
import type { DB, Driver, Job, JobStatus, Product, LeaveKind, MonthlyCase, MonthlyEntry, MonthlyItem, PartyInfo, Piece, Rate, RecurRule, SeriesType, Settings, HelperKind } from './types'

// ---- 日付ユーティリティ（ローカル日付を YYYY-MM-DD で扱う） ----
export const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export const parseYmd = (s: string) => {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}
export const addDays = (s: string, n: number) => {
  const d = parseYmd(s)
  d.setDate(d.getDate() + n)
  return ymd(d)
}
export const today = () => ymd(new Date())
/** その日を含む週の月曜日 */
export const weekStart = (s: string) => {
  const d = parseYmd(s)
  const diff = (d.getDay() + 6) % 7
  return addDays(s, -diff)
}
export const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土']
export const fmtMD = (s: string) => {
  const d = parseYmd(s)
  return `${d.getMonth() + 1}/${d.getDate()}(${WEEKDAYS[d.getDay()]})`
}
export const daysUntil = (s: string) =>
  Math.round((parseYmd(s).getTime() - parseYmd(today()).getTime()) / 86400000)

export const uid = () => Math.random().toString(36).slice(2, 10)
export const yen = (n: number) => `¥${(n || 0).toLocaleString()}`

/** 祝日名（祝日でなければ undefined） */
export const holidayName = (s: string): string | undefined => JapaneseHolidays.isHoliday(parseYmd(s)) || undefined

export const monthStart = (s: string) => `${s.slice(0, 7)}-01`
export const monthDays = (s: string) => {
  const first = monthStart(s)
  const d = parseYmd(first)
  const n = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
  return Array.from({ length: n }, (_, i) => addDays(first, i))
}

/** 案件の最終日（複数日の案件は初日から days 日目） */
export const jobEnd = (j: Pick<Job, 'date' | 'days'>) => ((j.days ?? 1) > 1 ? addDays(j.date, (j.days ?? 1) - 1) : j.date)
/** 案件がその日にかかっているか（複数日の案件は期間中ずっと） */
export const covers = (j: Pick<Job, 'date' | 'days'>, d: string) => j.date <= d && d <= jobEnd(j)
/** 日付の表示（複数日の案件は「12/15(火)〜12/17(木)」） */
export const jobDateText = (j: Pick<Job, 'date' | 'days'>) => ((j.days ?? 1) > 1 ? `${fmtMD(j.date)}〜${fmtMD(jobEnd(j))}` : fmtMD(j.date))

/** 午前/午後の判定（時間未設定は午前扱い） */
export const isPM = (j: Job) => (j.pickupTime || j.dropoffTime || '00:00') >= '12:00'
/** 時間の早い順（時間未設定は先頭） */
export const byTime = (a: Job, b: Job) =>
  (a.pickupTime || a.dropoffTime).localeCompare(b.pickupTime || b.dropoffTime) || (a.groupIndex ?? 0) - (b.groupIndex ?? 0)

/** カード等に出す行先表示。降ろし地が空なら業務名（積み地欄）のみ */
export const routeText = (j: Job) => {
  const p = j.pickups.filter(Boolean).join('・')
  const d = j.dropoffs.filter(Boolean).join('・')
  return d ? `${p || '—'} 〜 ${d}` : p || '—'
}

/** 背景色に対して読みやすい文字色 */
export const textColorFor = (hex: string) => {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
  if (!m) return '#fff'
  const [r, g, b] = m.slice(1).map((x) => parseInt(x, 16))
  return r * 0.299 + g * 0.587 + b * 0.114 > 160 ? '#1f2937' : '#fff'
}

export const CARD_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6', '#64748b', '#fde68a', '#bbf7d0', '#bfdbfe', '#fecaca']

/**
 * 予定表の行の並び順（"d:ID" = 自社・個人ドライバー, "c:ID" = 委託会社）。
 * rowOrder に無い行は 正社員 → 個人 → 独立行の所属ドライバー → 会社 の順で末尾に追加する。
 */
export function orderedRowKeys(db: DB): string[] {
  const all = [
    ...db.drivers.filter((d) => d.kind === 'employee').map((d) => `d:${d.id}`),
    ...db.drivers.filter((d) => d.kind === 'individual').map((d) => `d:${d.id}`),
    ...db.drivers.filter(hasOwnRow).map((d) => `d:${d.id}`),
    ...db.companies.map((c) => `c:${c.id}`),
  ]
  const valid = new Set(all)
  const saved = (db.rowOrder ?? []).filter((k) => valid.has(k))
  return [...saved, ...all.filter((k) => !saved.includes(k))]
}

/** 所属会社のドライバーで、独立した行で表示するもの */
export const hasOwnRow = (d: Driver) => d.kind === 'company' && !!d.ownRow

/** 指定ドライバーの、ある月（YYYY-MM）の休暇日数（通常休暇・希望休の合計） */
export const leaveCount = (db: DB, driverId: string, ym: string) =>
  db.leaves.filter((l) => l.driverId === driverId && l.date.startsWith(ym)).length

export const LEAVE_LABEL: Record<LeaveKind, { short: string; long: string }> = {
  normal: { short: '休', long: '通常休暇' },
  request: { short: '希', long: '希望休' },
}

// ---- 請求・支払 ----

/** 支払先。所属会社のドライバーは会社、個人委託はその人、自社正社員は支払対象外 */
export type Payee = { key: string; short: string; kind: 'company' | 'driver' | 'self' } & PartyInfo
export function payeeOf(db: DB, driverId: string | null): Payee | null {
  const d = db.drivers.find((x) => x.id === driverId)
  if (!d) return null
  if (d.kind === 'employee') return { key: 'self', short: '自社', kind: 'self' }
  if (d.kind === 'company') {
    const c = db.companies.find((x) => x.id === d.companyId)
    if (c) return { key: `company:${c.id}`, short: c.name, kind: 'company', officialName: c.officialName || c.name, honorific: c.honorific || '御中', zip: c.zip, address: c.address }
  }
  return { key: `driver:${d.id}`, short: d.displayName, kind: 'driver', officialName: d.fullName, honorific: '様', zip: d.zip, address: d.address }
}

/** 締め済みの月か */
export const isClosed = (db: DB, date: string) => db.closedMonths.includes(date.slice(0, 7))

/** 利益率（%）。請求額が0なら null */
export const profitRate = (bill: number, pay: number) => (bill ? Math.round(((bill - pay) / bill) * 1000) / 10 : null)

/** 定番案件のうち、その日・その請求先で使えるもの */
export const ratesFor = (db: DB, date: string, clientId: string | null) =>
  db.rates.filter((r) => (!r.clientId || !clientId || r.clientId === clientId) && (!r.from || date >= r.from) && (!r.to || date <= r.to))

/** 定番案件から、支払先に応じた支払額 */
export const payFromRate = (r: Rate, payeeKey: string | undefined) => (payeeKey && payeeKey in r.payByPayee ? r.payByPayee[payeeKey] : r.payDefault)
/** 個配なら数量×単価で請求額・支払額を計算し直す */
export const withPiece = (j: Job): Job => (j.piece ? { ...j, billAmount: j.piece.qty * j.piece.billUnit, payAmount: j.piece.qty * j.piece.payUnit } : j)

/** 個配の表示（例：120個 × @100） */
export const pieceText = (p: Piece, unitPrice: number) => `${p.qty.toLocaleString()}${p.unit} × @${unitPrice.toLocaleString()}`

/**
 * 請求が定額の複数台案件：グループの請求額を1台目（いちばん番号の小さい車両）にだけ持たせ、他は0円にする。
 * 台数が増減しても、案件全体の請求額 amount は変わらない。
 */
export function setCaseBill(jobs: Job[], groupId: string, amount: number): Job[] {
  const members = jobs.filter((j) => j.groupId === groupId)
  if (!members.length) return jobs
  const rep = members.reduce((a, b) => ((a.groupIndex ?? 0) <= (b.groupIndex ?? 0) ? a : b))
  return jobs.map((j) => (j.groupId === groupId ? { ...j, billPerCase: true, billAmount: j.id === rep.id ? amount : 0 } : j))
}
/** 定額の複数台案件の、案件全体の請求額 */
export const caseBill = (jobs: Job[], groupId: string) => jobs.filter((j) => j.groupId === groupId).reduce((s, j) => s + j.billAmount, 0)

/** 担当者が変わったときの支払額（定番案件適用中なら支払先に応じた額・単価に） */
export function repriceForDriver(db: DB, j: Job, driverId: string | null): Job {
  const r = db.rates.find((x) => x.id === j.rateId)
  if (!r) return { ...j, driverId }
  if (j.piece) return withPiece({ ...j, driverId, piece: { ...j.piece, payUnit: ratePay(db, r, driverId) } })
  return { ...j, driverId, payAmount: ratePay(db, r, driverId) }
}

/** 定番案件から、担当者に応じた支払額（自社正社員は0） */
export const ratePay = (db: DB, r: Rate, driverId: string | null) => {
  const p = payeeOf(db, driverId)
  return p?.kind === 'self' ? 0 : payFromRate(r, p?.key)
}

// ---- 月末集計案件 ----

/** 品目の支払単価（支払先ごとの単価があればそれ。自社正社員は0） */
export function itemPayUnit(db: DB, item: MonthlyItem, driverId: string | null) {
  const p = payeeOf(db, driverId)
  if (p?.kind === 'self') return 0
  return p && p.key in item.payByPayee ? item.payByPayee[p.key] : item.payUnit
}
/** 実績からの支払額（数量 × 支払単価 ＋ 調整額） */
export const entryPay = (db: DB, c: MonthlyCase, e: MonthlyEntry | undefined, driverId: string) =>
  e ? c.items.reduce((s, it) => s + (e.qty[it.id] || 0) * itemPayUnit(db, it, driverId), 0) + (e.adjust || 0) : 0
/** 実績からの請求額（先方データの数量 × 請求単価 ＋ 調整額） */
export const entryBill = (c: MonthlyCase, e: MonthlyEntry | undefined) =>
  e ? c.items.reduce((s, it) => s + (e.qty[it.id] || 0) * it.billUnit, 0) + (e.adjust || 0) : 0

export type MonthlyDriverRow = { driverId: string; days: number; entry?: MonthlyEntry; pay: number; payee: Payee | null }
export type MonthlyRow = { c: MonthlyCase; days: number; unassigned: number; drivers: MonthlyDriverRow[]; billEntry?: MonthlyEntry; bill: number }

/** その月の月末集計案件ごとの集計（稼働日数は予定表のカードの数） */
export function monthlyRows(db: DB, month: string): MonthlyRow[] {
  return db.monthlyCases
    .map((c) => {
      const jobs = db.jobs.filter((j) => j.monthlyId === c.id && j.date.startsWith(month))
      const ents = db.monthlyEntries.filter((e) => e.caseId === c.id && e.month === month)
      const ids = [...new Set([...jobs.map((j) => j.driverId), ...ents.map((e) => e.driverId)].filter((x): x is string => !!x))]
      const drivers = ids.map((id) => {
        const entry = ents.find((e) => e.driverId === id)
        return { driverId: id, days: jobs.filter((j) => j.driverId === id).length, entry, pay: entryPay(db, c, entry, id), payee: payeeOf(db, id) }
      })
      const billEntry = ents.find((e) => !e.driverId)
      return { c, days: jobs.length, unassigned: jobs.filter((j) => !j.driverId).length, drivers, billEntry, bill: entryBill(c, billEntry) }
    })
    .filter((r) => r.days > 0 || r.billEntry || r.drivers.length > 0)
}

export const DEFAULT_SETTINGS: Settings = {
  companyName: '株式会社サンプル運送',
  zip: '000-0000',
  address: '東京都〇〇区〇〇 1-2-3',
  tel: '03-0000-0000',
  invoiceNo: 'T0000000000000',
  bank: '〇〇銀行 〇〇支店 普通 1234567 カ）サンプルウンソウ',
  taxRate: 10,
  reducedTaxRate: 8,
  helperClientId: 'k-helper',
}

export const WEEKDAYS_MON_FIRST = [1, 2, 3, 4, 5, 6, 0]

/** 定期案件の発生日を列挙 */
export function recurDates(start: string, end: string, rule: RecurRule): string[] {
  const out: string[] = []
  const ws = weekStart(start)
  // 終了日未定の場合は1年先まで作成
  const last = rule.freq === 'dow' && rule.interval === 0 ? addDays(ws, 6) : end || addDays(start, 365)
  for (let d = start; d <= last && out.length < 400; d = addDays(d, 1)) {
    if (!rule.holidays && holidayName(d)) continue
    if (rule.freq === 'dow') {
      if (!rule.dows.includes(parseYmd(d).getDay())) continue
      const week = Math.floor((parseYmd(d).getTime() - parseYmd(ws).getTime()) / (7 * 86400000))
      if (rule.interval === 2 && week % 2 === 1) continue
    }
    out.push(d)
  }
  return out
}

export const emptyJob = (p: Partial<Job> = {}): Job => ({
  id: uid(),
  date: today(),
  driverId: null,
  clientId: null,
  pickups: [''],
  dropoffs: [''],
  pickupTime: '',
  dropoffTime: '',
  note: '',
  billAmount: 0,
  payAmount: 0,
  ...p,
})

// ---- 受注案件の状態 ----
export const JOB_STATUS: Record<JobStatus, string> = {
  open: '未完了',
  done: '完了',
  cancel: 'キャンセル',
  cancelPickup: '積地キャンセル',
  cancelDepart: '出発後キャンセル',
}
export const JOB_STATUS_KEYS = Object.keys(JOB_STATUS) as JobStatus[]
export const jobStatus = (j: Job): JobStatus => j.status ?? (j.done ? 'done' : 'open')
export const isCancelled = (j: Job) => jobStatus(j).startsWith('cancel')

// ---- 最終更新者 ----
/** 「12/17 10:32」の形 */
export const fmtStamp = (iso?: string) => {
  if (!iso) return ''
  const d = new Date(iso)
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
export const stampText = (r?: { updatedBy?: string; updatedAt?: string }) => (r?.updatedBy ? `${r.updatedBy}（${fmtStamp(r.updatedAt)}）` : '')

/**
 * 変更前と変更後を比べて、追加・変更された記録に「最終更新者・日時」を付ける。
 * 画面側は今まで通り新しいオブジェクトを作って保存するだけでよい（中身が同じオブジェクトはそのまま）。
 */
function stampChanges(prev: DB, next: DB, by: string | null): DB {
  if (!by || prev === next) return next
  const at = new Date().toISOString()
  const out = { ...next } as unknown as Record<string, unknown>
  const before = prev as unknown as Record<string, unknown>
  let changed = false
  for (const k of Object.keys(out)) {
    if (k === 'lastEdit' || out[k] === before[k]) continue
    changed = true
    const cur = out[k]
    if (Array.isArray(cur) && Array.isArray(before[k])) {
      const old = new Map((before[k] as { id?: string }[]).filter((x) => x && typeof x === 'object' && 'id' in x).map((x) => [x.id, x]))
      out[k] = cur.map((x) => (x && typeof x === 'object' && 'id' in x && old.get(x.id) !== x ? { ...x, updatedBy: by, updatedAt: at } : x))
    } else if (k === 'settings') {
      out[k] = { ...(cur as object), updatedBy: by, updatedAt: at }
    }
  }
  if (changed) out.lastEdit = { by, at }
  return out as unknown as DB
}

// ---- 雑貨（小売）のサンプル ----
function seedRetail(): Pick<DB, 'retailClients' | 'products' | 'retailDocs'> {
  return {
    retailClients: [
      { id: 'g1', name: 'みどり商店', officialName: '有限会社みどり商店', honorific: '御中', zip: '150-0001', address: '東京都渋谷区サンプル 1-2-3' },
      { id: 'g2', name: 'さくら雑貨', officialName: '株式会社さくら雑貨', honorific: '御中', zip: '220-0001', address: '神奈川県横浜市サンプル町 4-5-6' },
    ],
    products: [
      { id: 'p1', name: 'マグカップ', unit: '個', reduced: false, priceByClient: { g1: 605, g2: 660 }, variants: ['白', '黒', 'ネイビー'], taxIn: true },
      { id: 'p2', name: 'トートバッグ', unit: '個', reduced: false, priceByClient: { g1: 1210, g2: 1265 }, noteByClient: { g2: '春から新色あり' }, variants: ['生成り', 'ブラック'], taxIn: true },
      { id: 'p3', name: 'ハンドタオル', unit: '枚', reduced: false, priceByClient: { g1: 440 }, taxIn: true },
      { id: 'p4', name: 'クッキー詰め合わせ', unit: '箱', reduced: true, priceByClient: { g1: 972, g2: 918 }, noteByClient: { g1: '賞味期限 製造から60日' }, taxIn: true },
      { id: 'p5', name: 'ドリップコーヒー（5袋入）', unit: '袋', reduced: true, priceByClient: { g2: 540 }, taxIn: true },
    ],
    retailDocs: [],
  }
}

/** 雑貨の商品の、その請求先への価格（税込。未設定なら undefined） */
export const productPrice = (p: Product, clientId: string | null): number | undefined => (clientId ? p.priceByClient[clientId] : undefined)
/** 帳票の品名に書く名前（バリエーションがあれば「商品名（バリエーション）」） */
export const itemName = (p: Product, variant?: string) => (variant ? `${p.name}（${variant}）` : p.name)
/** 帳票の品名から商品を探す（「商品名」または「商品名（バリエーション）」） */
export function findProduct(products: Product[], text: string): { p: Product; variant?: string } | undefined {
  const t = text.trim()
  for (const p of products) {
    if (p.name === t) return { p }
    const v = p.variants?.find((x) => itemName(p, x) === t)
    if (v) return { p, variant: v }
  }
  return undefined
}

// ---- 初期サンプルデータ ----
const SEED_USERS: DB['users'] = [
  { id: 'u1', loginId: 'admin', password: 'password', name: '事務所 管理者' },
  { id: 'u2', loginId: 'staff', password: 'password', name: '事務 田村' },
]
// 先月の1日〜来月末までの予定を用意する。画面に出てくるパターン（案件種別・複数台・キャンセル・帳票の状態など）をひととおり含める（社名・人名はすべて架空）
function seed(): DB {
  const m0 = monthStart(today())
  const p0 = monthStart(addDays(m0, -1)) // 先月の1日
  const next = monthDays(addDays(monthDays(m0).at(-1)!, 1))
  const until = next.at(-1)! // 来月末
  const day = (n: number) => addDays(m0, n - 1) // 今月のn日
  const weekdays: RecurRule = { freq: 'dow', dows: [1, 2, 3, 4, 5], holidays: false, interval: 1 }

  const db: DB = {
    users: SEED_USERS,
    companies: [
      { id: 'c1', name: 'E運送', officialName: '株式会社E運送', honorific: '御中', zip: '272-0001', address: '千葉県市川市サンプル町 4-5-6' },
      { id: 'c2', name: 'F急便', officialName: 'F急便株式会社', honorific: '御中', zip: '340-0001', address: '埼玉県草加市サンプル町 7-8-9' },
    ],
    drivers: [
      { id: 'd1', fullName: '山田 太郎', kana: 'やまだ たろう', phone: '090-0000-0001', displayName: '山田', kind: 'employee', showOnCalendar: true },
      { id: 'd2', fullName: '中村 健', kana: 'なかむら けん', phone: '090-0000-0002', displayName: '中村', kind: 'employee', showOnCalendar: true },
      { id: 'd3', fullName: '佐藤 次郎', kana: 'さとう じろう', phone: '090-0000-0003', displayName: '佐藤', kind: 'individual', showOnCalendar: true, zip: '135-0001', address: '東京都江東区サンプル 1-2-3' },
      { id: 'd4', fullName: '鈴木 三郎', kana: 'すずき さぶろう', phone: '090-0000-0004', displayName: '鈴木', kind: 'individual', showOnCalendar: true, zip: '120-0001', address: '東京都足立区サンプル 4-5-6' },
      { id: 'd5', fullName: '伊藤 六郎', kana: 'いとう ろくろう', phone: '090-0000-0005', displayName: '伊藤', kind: 'individual', showOnCalendar: false },
      { id: 'd6', fullName: '高橋 四郎', kana: 'たかはし しろう', phone: '090-0000-0006', displayName: '高橋(E)', kind: 'company', companyId: 'c1', showOnCalendar: true },
      { id: 'd7', fullName: '田中 五郎', kana: 'たなか ごろう', phone: '090-0000-0007', displayName: '田中(E)', kind: 'company', companyId: 'c1', showOnCalendar: true, ownRow: true },
      { id: 'd8', fullName: '小林 七海', kana: 'こばやし ななみ', phone: '090-0000-0008', displayName: '小林(F)', kind: 'company', companyId: 'c2', showOnCalendar: true },
      { id: 'd9', fullName: '加藤 八郎', kana: 'かとう はちろう', phone: '090-0000-0009', displayName: '加藤(F)', kind: 'company', companyId: 'c2', showOnCalendar: true },
    ],
    clients: [
      { id: 'k1', name: 'A物流', color: '#3b82f6', officialName: '株式会社A物流', honorific: '御中', zip: '135-0000', address: '東京都江東区サンプル 1-1-1' },
      { id: 'k2', name: 'B商事', color: '#10b981', officialName: 'B商事株式会社', honorific: '御中', zip: '210-0000', address: '神奈川県川崎市サンプル 2-2-2' },
      { id: 'k3', name: 'C通販', color: '#f59e0b', officialName: '株式会社C通販', honorific: '御中', zip: '272-0000', address: '千葉県市川市サンプル 3-3-3' },
      { id: 'k4', name: 'D食品', color: '#8b5cf6', officialName: 'D食品株式会社', honorific: '御中', zip: '330-0000', address: '埼玉県さいたま市サンプル 4-4-4' },
      HELPER_SAMPLE_CLIENT,
    ],
    jobs: [],
    rates: [
      { id: 'r1', name: 'A物流 定期便', clientId: 'k1', from: '', to: '', billAmount: 25000, payDefault: 18000, payByPayee: {}, distance: 60, note: '平日毎日の固定業務', pickups: ['A物流 定期便'], dropoffs: [], pickupTime: '08:00' },
      { id: 'r2', name: '年末増便（A物流）', clientId: 'k1', from: `${today().slice(0, 4)}-12-01`, to: `${today().slice(0, 4)}-12-31`, billAmount: 30000, payDefault: 21000, payByPayee: { 'company:c1': 22000 }, distance: 45, note: '12月限定。E運送は22,000円', pickups: ['A物流 東雲センター'], dropoffs: ['都内各所'], pickupTime: '07:30', dropoffTime: '15:00' },
      { id: 'r3', name: 'D食品 冷凍便', clientId: 'k4', from: '', to: '', billAmount: 22000, payDefault: 17000, payByPayee: {}, distance: 50, note: '', pickups: ['D食品 冷凍便'], dropoffs: [], pickupTime: '14:00' },
      { id: 'r4', name: 'C通販 個配', clientId: 'k3', from: '', to: '', billAmount: 100, payDefault: 80, payByPayee: { 'company:c2': 75 }, note: '1個あたり。F急便は75円', mode: 'piece', unit: '個' },
      { id: 'r5', name: '作業助手1日', clientId: 'k-helper', from: '', to: '', billAmount: 15000, payDefault: 12000, payByPayee: {}, note: '', pickups: ['作業助手1日'], dropoffs: [], pickupTime: '09:00' },
      { id: 'r6', name: '作業助手半日', clientId: 'k-helper', from: '', to: '', billAmount: 8000, payDefault: 6000, payByPayee: {}, note: '', pickups: ['作業助手半日'], dropoffs: [], pickupTime: '13:00' },
    ],
    monthlyCases: [
      {
        id: 'm1', name: 'C通販 配送便', clientId: 'k3', note: '平日毎日。配送表を月末に提出してもらい精算',
        items: [
          { id: 'i1', name: '小物', unit: '個', billUnit: 120, payUnit: 100, payByPayee: { 'company:c2': 95 } },
          { id: 'i2', name: '大物', unit: '件', billUnit: 350, payUnit: 300, payByPayee: {} },
        ],
      },
    ],
    monthlyEntries: [],
    closedMonths: [monthStart(addDays(monthStart(today()), -1)).slice(0, 7)], // 先月は締め済み
    docs: [],
    settings: DEFAULT_SETTINGS,
    ...seedRetail(),
    leaves: [],
    memos: [
      { id: uid(), date: today(), driverId: null, time: '', text: `A物流より${+next[0].slice(5, 7)}月の増便の打診あり`, color: '#fde68a' },
      { id: uid(), date: addDays(today(), 1), driverId: 'd4', time: '13:00', text: '車両点検（午後）', color: '#bfdbfe' },
      { id: uid(), date: day(3), driverId: null, time: '', text: 'C通販 個配エリア拡大の相談（来月から）', color: '#fde68a' },
      { id: uid(), date: day(16), driverId: 'd3', time: '09:00', text: '佐藤さん 健康診断のため出発遅れ', color: '#fecaca' },
    ],
    vehicles: [
      { id: 'v1', plate: '品川 480 あ 12-34', name: 'ハイゼット', inspectionDate: addDays(today(), 20), lentTo: '佐藤', lastUsed: addDays(today(), -1), repairs: [{ date: addDays(today(), -60), description: 'タイヤ交換', cost: 32000 }] },
      { id: 'v2', plate: '品川 480 い 56-78', name: 'エブリイ', inspectionDate: addDays(today(), 200), lentTo: '', lastUsed: addDays(today(), -10), repairs: [] },
      { id: 'v3', plate: '足立 480 う 90-12', name: 'NV200', inspectionDate: addDays(today(), 45), lentTo: '鈴木', lastUsed: today(), repairs: [{ date: addDays(today(), -120), description: 'オイル交換', cost: 6800 }] },
    ],
  }

  /** 繰り返しの案件を先月1日〜来月末まで作る（シリーズIDを返す） */
  const series = (type: SeriesType, rule: RecurRule, p: Partial<Job>, from = p0, to = until) => {
    const sid = uid()
    for (const d of recurDates(from, to, rule)) db.jobs.push(emptyJob({ ...p, date: d, seriesId: sid, seriesType: type, seriesRule: rule, seriesUntil: to }))
    return sid
  }
  /** シリーズのうち、ある日のカードの内容を変える（代走・金額変更・キャンセルなど） */
  const patch = (sid: string, date: string, p: Partial<Job>) => {
    db.jobs = db.jobs.map((j) => (j.seriesId === sid && j.date === date ? { ...j, ...p } : j))
  }
  /** シリーズのうち、n番目（0始まり）の日付。範囲は月の中 */
  const nth = (sid: string, month: string, n: number) => db.jobs.filter((j) => j.seriesId === sid && j.date.startsWith(month)).map((j) => j.date).sort()[n]
  const M = m0.slice(0, 7)
  const PM = p0.slice(0, 7)

  // ---- 固定業務：社員2名が平日毎日（社員なので支払額は0） ----
  series('fixed', weekdays, { driverId: 'd1', clientId: 'k1', pickups: ['A物流 定期便'], dropoffs: [], pickupTime: '08:00', billAmount: 25000, payAmount: 0, distance: 60, rateId: 'r1' })
  series('fixed', weekdays, { driverId: 'd2', clientId: 'k2', pickups: ['B商事 午後便'], dropoffs: [], pickupTime: '13:00', billAmount: 18000, payAmount: 0, distance: 40 })

  // ---- 定期案件 ----
  // 個人委託の佐藤さん（月水金）。今月の1回は鈴木さんが代走
  const sSato = series('regular', { ...weekdays, dows: [1, 3, 5] }, { driverId: 'd3', clientId: 'k3', pickups: ['C通販 市川DC'], dropoffs: ['千葉市内'], pickupTime: '09:00', billAmount: 16000, payAmount: 12000, distance: 35 })
  patch(sSato, nth(sSato, M, 4), { driverId: 'd4', note: '佐藤さん通院のため鈴木さんが代走' })
  // E運送の田中さん（火木・高速代あり）。今月の2回は同じE運送の高橋さんが代走（支払明細はドライバーごとの行になる）
  const sTanaka = series('regular', { ...weekdays, dows: [2, 4] }, { driverId: 'd7', clientId: 'k4', pickups: ['D食品 冷凍便'], dropoffs: [], pickupTime: '14:00', billAmount: 22000, payAmount: 17000, distance: 50, advance: 800, rateId: 'r3' })
  patch(sTanaka, nth(sTanaka, M, 2), { driverId: 'd6' })
  patch(sTanaka, nth(sTanaka, M, 5), { driverId: 'd6' })
  // 隔週の定期案件（F急便の加藤さん・水曜・夕方）。今月の1回だけ金額を変えた日がある（別の行になる）
  const sKato = series('regular', { ...weekdays, dows: [3], interval: 2 }, { driverId: 'd9', clientId: 'k2', pickups: ['B商事 本社'], dropoffs: ['大宮', '浦和'], pickupTime: '16:00', billAmount: 14000, payAmount: 10500, distance: 42 })
  patch(sKato, nth(sKato, M, 1), { billAmount: 16000, payAmount: 12000, note: '荷量増のため増額' })
  // 個配の定期案件（C通販・平日・F急便の小林さん）：数量 × 単価。数量0の日もある
  const sPiece = series('regular', weekdays, { driverId: 'd8', clientId: 'k3', pickups: ['C通販 個配'], dropoffs: ['市川市内'], pickupTime: '13:00', rateId: 'r4', piece: { unit: '個', qty: 0, billUnit: 100, payUnit: 75 } })
  db.jobs = db.jobs.map((j, i) => (j.seriesId === sPiece && j.date < today() ? withPiece({ ...j, piece: { ...j.piece!, qty: [120, 95, 0, 140, 110, 80, 130][i % 7] } }) : j))
  // 期間限定の定期案件：今月だけの年末増便（定番案件 r2）。E運送の高橋さん、月水金
  series('regular', { ...weekdays, dows: [1, 3, 5] }, { driverId: 'd6', clientId: 'k1', pickups: ['A物流 東雲センター'], dropoffs: ['都内各所'], pickupTime: '07:30', dropoffTime: '15:00', billAmount: 30000, payAmount: 22000, distance: 45, rateId: 'r2' }, day(15), monthDays(m0).at(-1)!)

  // ---- 月末集計案件：C通販の配送便。F急便の小林さんが平日毎日、今月の何日かは加藤さん ----
  const sMonthly = series('fixed', weekdays, { driverId: 'd8', clientId: 'k3', pickups: ['C通販 配送便'], dropoffs: [], pickupTime: '10:00', monthlyId: 'm1' })
  patch(sMonthly, nth(sMonthly, M, 3), { driverId: 'd9' })
  patch(sMonthly, nth(sMonthly, M, 4), { driverId: 'd9' })
  db.monthlyEntries.push(
    // 先月：請求（先方データ）と支払（配送表）とも入力済み・完了。請求に調整額あり
    { id: uid(), month: PM, caseId: 'm1', driverId: null, qty: { i1: 1900, i2: 45 }, adjust: -2000, note: '破損1件分を減額', done: true },
    { id: uid(), month: PM, caseId: 'm1', driverId: 'd8', qty: { i1: 1880, i2: 44 }, adjust: 0, note: '', done: true },
    // 今月：先方データは未入力（帳票に「先方データ未入力」の行が出る）。配送表は小林さんだけ途中まで入力、加藤さんは未入力
    { id: uid(), month: M, caseId: 'm1', driverId: 'd8', qty: { i1: 1150, i2: 26 }, adjust: 0, note: '配送表（前半分）', done: false },
  )

  // ---- スポット・複数台・複数日・作業助手・キャンセル ----
  const g1 = uid() // 複数台（台数ごとに請求）
  const g2 = uid() // 複数台（請求は定額）
  const g3 = uid() // 複数台（2台目が担当者未定）
  db.jobs.push(
    // 先月：伊藤さん（予定表に出さない個人委託）が1回だけ。高速代あり
    emptyJob({ date: addDays(p0, 9), driverId: 'd5', clientId: 'k2', pickups: ['B商事 川崎倉庫'], dropoffs: ['町田'], pickupTime: '09:30', billAmount: 17000, payAmount: 12500, distance: 32, advance: 900 }),
    // 先月：スポット（積み地・降ろし地が複数）
    emptyJob({ date: addDays(p0, 13), driverId: 'd4', clientId: 'k1', pickups: ['A物流 東雲センター', '有明倉庫'], dropoffs: ['羽田', '品川'], pickupTime: '08:30', dropoffTime: '12:00', billAmount: 26000, payAmount: 19000, distance: 38, advance: 1300, note: '首都高利用' }),
    // 今月：スポット（高速代あり）
    emptyJob({ date: day(6), driverId: 'd4', clientId: 'k1', pickups: ['A物流 東雲センター'], dropoffs: ['羽田'], pickupTime: '10:00', billAmount: 18000, payAmount: 13000, distance: 25, advance: 1200, note: '首都高利用' }),
    // 複数台（台数ごとに請求）：F急便の2名
    emptyJob({ date: day(12), driverId: 'd8', clientId: 'k3', pickups: ['C通販 市川DC'], dropoffs: ['船橋'], pickupTime: '07:00', groupId: g1, groupIndex: 1, billAmount: 15000, payAmount: 11000, distance: 20 }),
    emptyJob({ date: day(12), driverId: 'd9', clientId: 'k3', pickups: ['C通販 市川DC'], dropoffs: ['船橋'], pickupTime: '07:00', groupId: g1, groupIndex: 2, billAmount: 15000, payAmount: 11000, distance: 20 }),
    // 複数台（請求は案件全体で定額）：3台。請求額は1台目だけが持つ
    emptyJob({ date: day(20), driverId: 'd3', clientId: 'k4', pickups: ['D食品 さいたま工場'], dropoffs: ['都内量販店'], pickupTime: '06:30', groupId: g2, groupIndex: 1, billPerCase: true, billAmount: 60000, payAmount: 15000, distance: 55 }),
    emptyJob({ date: day(20), driverId: 'd4', clientId: 'k4', pickups: ['D食品 さいたま工場'], dropoffs: ['都内量販店'], pickupTime: '06:30', groupId: g2, groupIndex: 2, billPerCase: true, billAmount: 0, payAmount: 15000, distance: 55 }),
    emptyJob({ date: day(20), driverId: 'd6', clientId: 'k4', pickups: ['D食品 さいたま工場'], dropoffs: ['都内量販店'], pickupTime: '06:30', groupId: g2, groupIndex: 3, billPerCase: true, billAmount: 0, payAmount: 16000, distance: 55 }),
    // 複日の案件（3日間）
    emptyJob({ date: day(16), days: 3, driverId: 'd4', clientId: 'k2', pickups: ['B商事 川崎倉庫'], dropoffs: ['名古屋', '大阪'], pickupTime: '06:00', billAmount: 120000, payAmount: 90000, distance: 980, advance: 18600, note: '長距離。高速代・宿泊は立替' }),
    // スポット（積み地・降ろし地が複数）
    emptyJob({ date: day(18), driverId: 'd3', clientId: 'k2', pickups: ['B商事 川崎倉庫'], dropoffs: ['横浜市内', '藤沢市'], pickupTime: '13:30', billAmount: 30000, payAmount: 22000, distance: 70, advance: 1500 }),
    // キャンセル3種（キャンセル料のあるものは金額を入れる）
    emptyJob({ date: day(9), driverId: 'd3', clientId: 'k1', pickups: ['A物流 スポット便'], dropoffs: ['川口'], pickupTime: '15:00', billAmount: 0, payAmount: 0, status: 'cancel', note: '前日に先方都合でキャンセル' }),
    emptyJob({ date: day(10), driverId: 'd6', clientId: 'k2', pickups: ['B商事 本社'], dropoffs: ['千葉'], pickupTime: '10:00', billAmount: 5000, payAmount: 3000, status: 'cancelPickup', note: '積み地で荷物なし。キャンセル料5,000円' }),
    emptyJob({ date: day(11), driverId: 'd9', clientId: 'k4', pickups: ['D食品 冷凍便（臨時）'], dropoffs: ['横浜'], pickupTime: '11:00', billAmount: 10000, payAmount: 7000, status: 'cancelDepart', note: '出発後に先方都合で中止。半額請求' }),
    // 複数台で、2台目の担当者が未定
    emptyJob({ date: addDays(today(), 4), driverId: 'd7', clientId: 'k1', pickups: ['A物流 東雲センター'], dropoffs: ['千葉市内'], pickupTime: '08:00', groupId: g3, groupIndex: 1, billAmount: 20000, payAmount: 15000, distance: 40 }),
    emptyJob({ date: addDays(today(), 4), driverId: null, clientId: 'k1', pickups: ['A物流 東雲センター'], dropoffs: ['千葉市内'], pickupTime: '08:00', groupId: g3, groupIndex: 2, billAmount: 20000, payAmount: 15000, distance: 40, note: '2台目の担当を手配中' }),
    // 担当者未定のスポット
    emptyJob({ date: addDays(today(), 2), driverId: null, clientId: 'k2', pickups: ['B商事 本社'], dropoffs: ['大宮'], pickupTime: '14:00', billAmount: 20000, payAmount: 15000, note: '担当未定・要調整' }),
    // スポット（会社のドライバー）・業務名だけ（降ろし地なし）
    emptyJob({ date: addDays(today(), 3), driverId: 'd6', clientId: 'k1', pickups: ['A物流 スポット便'], dropoffs: [], pickupTime: '09:00', billAmount: 20000, payAmount: 15000, distance: 30 }),
    // 来月：スポット（請求先未設定のまま・時間未設定）
    emptyJob({ date: addDays(next[0], 7), driverId: null, clientId: null, pickups: ['引越し手伝い（問い合わせ中）'], dropoffs: [], note: '請求先・金額は未定' }),
  )
  // 作業助手（1日・半日）：H倉庫。日によって件数が違う
  const helper = (date: string, kind: HelperKind, driverId: string | null, pay: number) =>
    db.jobs.push(emptyJob(withHelper(db, { date, driverId, pickupTime: kind === 'full' ? '09:00' : '13:00', billAmount: kind === 'full' ? 15000 : 8000, payAmount: pay, rateId: kind === 'full' ? 'r5' : 'r6' }, kind)))
  helper(addDays(p0, 20), 'full', 'd4', 12000)
  helper(day(5), 'full', 'd3', 12000)
  helper(day(5), 'full', 'd4', 12000)
  helper(day(5), 'half', 'd9', 6000)
  helper(day(19), 'half', 'd3', 6000)
  helper(addDays(today(), 1), 'full', 'd9', 12000)
  helper(addDays(today(), 1), 'half', null, 6000)
  helper(addDays(today(), 1), 'half', null, 6000)

  // 過去の案件は完了済みにしておく（キャンセルはそのまま。昨日の1件だけ未完了のまま残す）
  const yesterday = addDays(today(), -1)
  let leftOpen = false
  db.jobs = db.jobs.map((j) => {
    if (j.date >= today() || j.status) return j
    if (!leftOpen && j.date === yesterday && !j.monthlyId) { leftOpen = true; return j }
    return { ...j, status: 'done' as const }
  })

  // 休暇：案件のない日に入れる（通常休暇・希望休、社員・個人・会社のドライバー）
  const free = (driverId: string, from: string) => {
    for (let d = from; d <= until; d = addDays(d, 1)) if (!db.jobs.some((j) => j.driverId === driverId && covers(j, d))) return d
    return from
  }
  db.leaves.push(
    { id: uid(), driverId: 'd1', date: free('d1', addDays(weekStart(today()), 5)) },
    { id: uid(), driverId: 'd1', date: free('d1', addDays(p0, 5)) },
    { id: uid(), driverId: 'd2', date: free('d2', day(8)), kind: 'request' },
    { id: uid(), driverId: 'd3', date: free('d3', addDays(today(), 1)), kind: 'request' },
    { id: uid(), driverId: 'd4', date: free('d4', addDays(today(), 2)) },
    { id: uid(), driverId: 'd7', date: free('d7', addDays(today(), 5)) },
  )
  // 帳票などの、ほかの画面の初期データを足す（帳票は sampleDocs.ts）
  for (const f of seedSteps) f(db)
  return db
}
/** 初期データを作った後に行う処理（帳票の作成など。画面側のモジュールから登録する） */
const seedSteps: ((db: DB) => void)[] = []
export const addSeedStep = (f: (db: DB) => void) => { seedSteps.push(f) }

const KEY = 'arsapps-db-v4' // データ構造を変えたらバージョンを上げる（サンプル版は初期データに戻る）
const load = (): DB => {
  try {
    // 古い形式のデータは使わないので消しておく
    for (const old of ['arsapps-db-v1', 'arsapps-db-v2', 'arsapps-db-v3']) localStorage.removeItem(old)
    const raw = localStorage.getItem(KEY)
    if (raw) {
      // 後から追加した項目は既定値で補う
      const db: DB = { memos: [], rates: [], monthlyCases: [], monthlyEntries: [], closedMonths: [], docs: [], settings: DEFAULT_SETTINGS, users: SEED_USERS, ...seedRetail(), ...JSON.parse(raw) }
      // 雑貨：旧形式の「標準の売値」は、売値が空の請求先へ移して消す
      db.products = db.products.map((p) => {
        if (p.price === undefined) return p
        const by = { ...p.priceByClient }
        for (const c of db.retailClients) if (!(c.id in by)) by[c.id] = p.price
        const { price: _drop, ...rest } = p
        void _drop
        return { ...rest, priceByClient: by }
      })
      // 雑貨：旧形式の税抜の価格は税込に直す（1円未満は四捨五入）
      db.products = db.products.map((p) => {
        if (p.taxIn) return p
        const rate = p.reduced ? db.settings.reducedTaxRate ?? 8 : db.settings.taxRate
        const by = Object.fromEntries(Object.entries(p.priceByClient).map(([k, v]) => [k, Math.round((v * (100 + rate)) / 100)]))
        return { ...p, priceByClient: by, taxIn: true }
      })
      // 雑貨：旧形式の税抜の請求書は、単価・金額を税込に直して税込の帳票にする
      db.retailDocs = db.retailDocs.map((d) => {
        if (d.taxIncluded) return d
        const inc = (v: number, reduced?: boolean) => Math.round((v * (100 + (reduced ? db.settings.reducedTaxRate ?? 8 : db.settings.taxRate))) / 100)
        return { ...d, taxIncluded: true, lines: d.lines.map((l) => ({ ...l, price: l.price === undefined ? undefined : inc(l.price, l.reduced), amount: inc(l.amount, l.reduced) })) }
      })
      // 旧形式の「完了」チェックを状態（status）に移す
      db.jobs = db.jobs.map((j) => (j.status || j.done === undefined ? j : (({ done, ...rest }) => ({ ...rest, status: done ? 'done' : 'open' }))(j)))
      // 初期の版で作った帳票は、月末集計の行の摘要に「　1,900個 × @120」と数量・単価が入っていた → それぞれの欄へ移す
      db.docs = db.docs.map((d) => ({ ...d, lines: d.lines.map(splitOldQtyText) }))
      // 作業助手の請求先（未設定なら、サンプルの請求先を加えて設定する）
      if (db.settings.helperClientId === undefined) {
        if (!db.clients.some((c) => c.id === HELPER_SAMPLE_CLIENT.id)) db.clients = [...db.clients, HELPER_SAMPLE_CLIENT]
        db.settings = { ...db.settings, helperClientId: HELPER_SAMPLE_CLIENT.id }
      }
      return db
    }
  } catch {
    /* noop */
  }
  return seed()
}

/**
 * サンプル版はブラウザの localStorage に保存。
 * 本番では Supabase などのDBに置き換える（このフックの中身を差し替えるだけで済む構成）。
 */
export function useDB() {
  const [db, setDb] = useState<DB>(load)
  /** ログイン中の人の名前（変更した記録に「最終更新者」として付ける） */
  const userRef = useRef<string | null>(null)
  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(db))
  }, [db])
  const update = useCallback((fn: (draft: DB) => DB) => setDb((prev) => stampChanges(prev, fn(prev), userRef.current)), [])
  const reset = useCallback(() => setDb(seed()), [])
  const setCurrentUser = useCallback((name: string | null) => { userRef.current = name }, [])
  return { db, update, reset, setCurrentUser }
}
export type Store = ReturnType<typeof useDB>

/** 請求・支払と帳票で共通の「表示中の月」（ブラウザを閉じるまで覚えておく） */
export function useMonth(): [string, (m: string) => void] {
  const [month, setMonthState] = useState(() => {
    try {
      return sessionStorage.getItem('arsapps-month') || today().slice(0, 7)
    } catch {
      return today().slice(0, 7)
    }
  })
  const setMonth = (m: string) => {
    setMonthState(m)
    try {
      sessionStorage.setItem('arsapps-month', m)
    } catch {
      /* noop */
    }
  }
  return [month, setMonth]
}

/** 作業助手の案件の請求先（サンプル） */
export const HELPER_SAMPLE_CLIENT = { id: 'k-helper', name: 'H倉庫', color: '#64748b', officialName: '株式会社H倉庫', honorific: '御中', zip: '144-0000', address: '東京都大田区サンプル 5-5-5' }
/**
 * 案件を作業助手（1日・半日）にする：案件名（積み地の欄）に「作業助手1日」などを入れ、請求先を自社情報で決めた作業助手の請求先にする。
 * kind が undefined なら作業助手をやめる（案件名が作業助手のままなら空に戻す）
 */
export function withHelper<J extends Partial<Job>>(db: DB, j: J, kind: HelperKind | undefined): J {
  const labels = Object.values(HELPER_LABEL) as string[]
  const pickups = j.pickups ?? []
  const nameIsHelper = !pickups.filter(Boolean).length || (pickups.length === 1 && labels.includes(pickups[0]))
  if (!kind) return { ...j, helper: undefined, pickups: nameIsHelper && pickups.length ? [''] : pickups }
  return {
    ...j,
    helper: kind,
    pickups: nameIsHelper ? [HELPER_LABEL[kind]] : pickups,
    clientId: db.settings.helperClientId || j.clientId || null,
  }
}
/** 作業助手の種類の表示 */
export const HELPER_LABEL = { full: '作業助手1日', half: '作業助手半日' } as const
/** その日の作業助手の案件の数（キャンセルは除く） */
export const helperCount = (db: DB, date: string, kind: 'full' | 'half') =>
  db.jobs.filter((j) => j.helper === kind && covers(j, date) && !isCancelled(j)).length

/** 旧形式の帳票の行「C通販 配送便 小物　1,900個 × @120（稼働22日）」を、摘要と数量・単位・単価に分ける */
export function splitOldQtyText<L extends { text: string; qty?: number; unit?: string; price?: number }>(l: L): L {
  if (l.qty !== undefined && l.qty !== null && (l.qty as unknown) !== '') return l
  const m = /^(.*?)[\s\u3000]+([\d,]+)\s*([^\d\s×@]+?)\s*×\s*@([\d,]+)(.*)$/.exec(l.text)
  if (!m) return l
  const num = (x: string) => Number(x.replace(/,/g, ''))
  return { ...l, text: `${m[1]}${m[5]}`, qty: num(m[2]), unit: m[3], price: num(m[4]) }
}

/** 月の表示（例：2026年12月） */
export const monthJa = (m: string) => `${m.slice(0, 4)}年${+m.slice(5, 7)}月`
