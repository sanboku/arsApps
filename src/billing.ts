import type { MonthlyRow, Payee } from './store'
import { monthlyRows, payeeOf, profitRate } from './store'
import type { DB, Job } from './types'

// 請求・支払の集計（「請求・支払管理」と「帳票」の両方で使う）

export const rateText = (bill: number, pay: number) => {
  const r = profitRate(bill, pay)
  return r === null ? '—' : `${r}%`
}

/** 請求先・支払先ごとの集計 */
export function summarize(jobs: Job[], keyOf: (j: Job) => { key: string; label: string; official?: string } | null) {
  const m = new Map<string, { key: string; label: string; official?: string; count: number; bill: number; pay: number; distance: number; advance: number }>()
  for (const j of jobs) {
    const k = keyOf(j)
    if (!k) continue
    const v = m.get(k.key) ?? { ...k, count: 0, bill: 0, pay: 0, distance: 0, advance: 0 }
    v.count++
    v.bill += j.billAmount
    v.pay += j.payAmount
    v.distance += j.distance ?? 0
    v.advance += j.advance ?? 0
    m.set(k.key, v)
  }
  return [...m.values()]
}
export type SumRow = ReturnType<typeof summarize>[number]
/** 集計に月末集計案件の金額を足し込む */
function addTo(list: SumRow[], key: string, label: string, official: string | undefined, add: Partial<SumRow>) {
  let r = list.find((x) => x.key === key)
  if (!r) list.push((r = { key, label, official, count: 0, bill: 0, pay: 0, distance: 0, advance: 0 }))
  r.count += add.count ?? 0
  r.bill += add.bill ?? 0
  r.pay += add.pay ?? 0
}
/** 月末集計案件の支払合計 */
export const rowPay = (r: MonthlyRow) => r.drivers.reduce((s, d) => s + d.pay, 0)


/**
 * その月の集計。月末集計案件のカードは日々の案件から除き、月末集計案件として別に足し込む。
 * 支払先ごとの集計は、自社正社員を1人ずつ分けて売上を出す。
 */
export function monthSummary(db: DB, month: string) {
  const mrows = monthlyRows(db, month)
  const monthJobs = db.jobs
    .filter((j) => j.date.startsWith(month) && !j.monthlyId)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.pickupTime || a.dropoffTime).localeCompare(b.pickupTime || b.dropoffTime))
  const client = (j: Job) => db.clients.find((c) => c.id === j.clientId)
  const driver = (j: Job) => db.drivers.find((d) => d.id === j.driverId)
  const byClient = summarize(monthJobs, (j) => (client(j) ? { key: `client:${j.clientId}`, label: client(j)!.name, official: client(j)!.officialName } : { key: 'client:none', label: '（請求先未設定）' }))
  const byPayee = summarize(monthJobs, (j) => {
    const p = payeeOf(db, j.driverId)
    if (!p) return { key: 'none', label: '（担当者未定）' }
    if (p.kind === 'self') return { key: `self:${j.driverId}`, label: `${driver(j)?.displayName}（自社正社員）` }
    return { key: p.key, label: p.kind === 'driver' ? `${p.short}（個人）` : p.short, official: p.officialName }
  })
  // 月末集計案件：請求は案件の請求先へ、支払は各ドライバーの支払先へ。支払先別の売上は稼働日数で按分
  for (const r of mrows) {
    const cl = db.clients.find((c) => c.id === r.c.clientId)
    addTo(byClient, cl ? `client:${cl.id}` : 'client:none', cl?.name ?? '（請求先未設定）', cl?.officialName, { count: r.days, bill: r.bill, pay: rowPay(r) })
    for (const d of r.drivers) {
      const dr = db.drivers.find((x) => x.id === d.driverId)
      const share = r.days ? Math.round((r.bill * d.days) / r.days) : 0
      if (d.payee?.kind === 'self') addTo(byPayee, `self:${d.driverId}`, `${dr?.displayName}（自社正社員）`, undefined, { count: d.days, bill: share })
      else if (d.payee) addTo(byPayee, d.payee.key, d.payee.kind === 'driver' ? `${d.payee.short}（個人）` : d.payee.short, d.payee.officialName, { count: d.days, bill: share, pay: d.pay })
    }
  }
  byPayee.sort((a, b) => Number(a.key.startsWith('self:')) - Number(b.key.startsWith('self:')))
  return { mrows, monthJobs, byClient, byPayee }
}
/** 支払先の一覧（委託会社・個人・自社） */
export const payeeList = (db: DB): Payee[] => [...new Map(db.drivers.map((d) => payeeOf(db, d.id)).filter((p): p is Payee => !!p).map((p) => [p.key, p])).values()]

export type { MonthlyRow }

/** 社員1人分の売上 */
export type EmployeeSales = {
  driverId: string
  name: string
  count: number // 日々の案件の件数
  distance: number
  advance: number
  bill: number // 日々の案件の売上（請求額）
  monthlyDays: number // 月末集計案件の稼働日数
  monthlyBill: number // 月末集計案件の売上（案件の請求額を稼働日数で按分）
  total: number
}

/**
 * 自社正社員ごとの売上（税抜）。社員は支払がないので、請求額をそのまま売上として集計する。
 * 月末集計案件は請求額が案件全体の金額なので、稼働日数の割合で各社員に按分する。
 */
export function employeeSales(db: DB, month: string): EmployeeSales[] {
  const { mrows, monthJobs } = monthSummary(db, month)
  return db.drivers
    .filter((d) => d.kind === 'employee')
    .map((d) => {
      const jobs = monthJobs.filter((j) => j.driverId === d.id)
      const shares = mrows.map((r) => {
        const me = r.drivers.find((x) => x.driverId === d.id)
        return { days: me?.days ?? 0, bill: me && r.days ? Math.round((r.bill * me.days) / r.days) : 0 }
      })
      const bill = jobs.reduce((s, j) => s + j.billAmount, 0)
      const monthlyBill = shares.reduce((s, x) => s + x.bill, 0)
      return {
        driverId: d.id,
        name: d.displayName,
        count: jobs.length,
        distance: jobs.reduce((s, j) => s + (j.distance ?? 0), 0),
        advance: jobs.reduce((s, j) => s + (j.advance ?? 0), 0),
        bill,
        monthlyDays: shares.reduce((s, x) => s + x.days, 0),
        monthlyBill,
        total: bill + monthlyBill,
      }
    })
}
