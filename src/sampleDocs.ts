/**
 * 初期サンプルデータの帳票。受注案件一覧から帳票を作る処理（buildDoc）を使うので、store.ts の seed() からは
 * 直接呼べない（読み込みの順番の都合）。main.tsx でこのファイルを読み込むと、seed() の最後に実行される。
 *
 * 用意するパターン：
 * - 先月（締め済み）：すべての請求書・支払明細書を作成済み。送付済みが中心で、1件は保留
 *   - 個人の鈴木さんへの支払明細書は「消費税なし」で、行を1つ足した編集済み
 *   - 「新規作成」で作った請求書（受注案件一覧と連動しない）
 * - 今月（締め前）：A物流の請求書は作成後に案件が増えた（一覧に「作成後に受注案件一覧が変わっています」）。
 *   E運送の支払明細書は保留。ほかは未作成
 * - 雑貨：先月は送付済み、今月は未送付の請求書（軽減税率の商品を含む）
 */
import { monthSummary } from './billing'
import { buildDoc, nextDocNumber } from './pages/DocEditor'
import { newRetailDoc } from './pages/Retail'
import { addDays, addSeedStep, emptyJob, monthDays, monthStart, today } from './store'
import type { BillingDoc, DB, DocLine } from './types'

const STAMP = { updatedBy: '事務所 管理者' }

addSeedStep((db: DB) => {
  const m0 = monthStart(today())
  const M = m0.slice(0, 7)
  const PM = monthStart(addDays(m0, -1)).slice(0, 7)
  const sentDay = addDays(m0, Math.min(2, +today().slice(8, 10) - 1)) // 今月の3日（今日がそれより前なら今日）
  const stamp = (d: BillingDoc): BillingDoc => ({ ...d, ...STAMP, updatedAt: `${d.sentAt ?? today()}T10:00:00` })
  const add = (d: BillingDoc) => { db.docs.push(stamp(d)); return d }
  const listed = (k: string) => k.startsWith('client:') || k.startsWith('company:') || k.startsWith('driver:')

  // ---- 先月：すべて作成済み ----
  const { byClient, byPayee } = monthSummary(db, PM)
  for (const r of byClient.filter((r) => listed(r.key) && r.key !== 'client:none')) {
    const d = buildDoc(db, PM, 'invoice', r.key, nextDocNumber(db, PM, 'invoice'))
    const hold = r.key === 'client:k4' // D食品は先方の確認待ちで保留
    add({ ...d, sendStatus: hold ? '保留' : '送付済み', sentAt: hold ? undefined : sentDay })
  }
  for (const r of byPayee.filter((r) => listed(r.key))) {
    let d = buildDoc(db, PM, 'payment', r.key, nextDocNumber(db, PM, 'payment'))
    if (r.key === 'driver:d4') {
      // 免税の個人ドライバー：消費税なし。立替の駐車場代を1行足した編集済み
      const extra: DocLine = { date: `${+PM.slice(5, 7)}/14`, text: '駐車場代（立替分の精算）', qty: 1, unit: '式', price: 800, amount: 800 }
      d = { ...d, noTax: true, edited: true, lines: [...d.lines, extra], note: '免税事業者のため消費税は計上していません。' }
    }
    add({ ...d, sendStatus: '送付済み', sentAt: sentDay })
  }
  // 「＋ 新規作成」で作った請求書（受注案件一覧とは連動しない）
  const manual = buildDoc(db, PM, 'invoice', 'client:k2', nextDocNumber(db, PM, 'invoice'))
  add({
    ...manual,
    manual: true,
    edited: true,
    subject: `${+PM.slice(5, 7)}月分 追加作業料`,
    lines: [{ date: `${+PM.slice(5, 7)}/20`, text: 'B商事 川崎倉庫 倉庫内の荷物整理（追加作業）', qty: 1, unit: '式', price: 25000, amount: 25000 }],
    sourceTotal: undefined,
    sendStatus: '送付済み',
    sentAt: sentDay,
  })

  // ---- 今月 ----
  add({ ...buildDoc(db, M, 'invoice', 'client:k1', nextDocNumber(db, M, 'invoice')), sendStatus: '未送付' })
  // A物流の請求書を作った後に入った案件（一覧に「作成後に受注案件一覧が変わっています」と出る）
  db.jobs.push(emptyJob({ date: monthDays(m0).at(-1)!, driverId: 'd2', clientId: 'k1', pickups: ['A物流 スポット便（追加）'], dropoffs: ['市川'], pickupTime: '15:00', billAmount: 12000, payAmount: 0, distance: 18, note: '請求書の作成後に追加された案件' }))
  add({ ...buildDoc(db, M, 'payment', 'company:c1', nextDocNumber(db, M, 'payment')), sendStatus: '保留' })

  // ---- 雑貨の請求書 ----
  const md = (m: string, d: number) => `${+m.slice(5, 7)}/${d}`
  const line = (date: string, text: string, qty: number, unit: string, price: number, reduced = false): DocLine => ({ date, text, qty, unit, price, amount: qty * price, ...(reduced ? { reduced } : {}) })
  const r1 = newRetailDoc(db.retailDocs, PM, 'g1')
  db.retailDocs.push({
    ...r1, ...STAMP, updatedAt: `${sentDay}T11:00:00`, createdAt: `${PM}-25`,
    lines: [line(md(PM, 10), 'マグカップ（白）', 10, '個', 605), line(md(PM, 10), 'マグカップ（ネイビー）', 6, '個', 605), line(md(PM, 18), 'ハンドタオル', 20, '枚', 440), line(md(PM, 18), 'クッキー詰め合わせ', 4, '箱', 972, true)],
    sendStatus: '送付済み', sentAt: sentDay,
  })
  const r2 = newRetailDoc(db.retailDocs, M, 'g2')
  db.retailDocs.push({
    ...r2, ...STAMP, updatedAt: `${today()}T09:00:00`,
    lines: [line(md(M, 4), 'トートバッグ（ブラック）', 5, '個', 1265), line(md(M, 4), 'マグカップ（黒）', 8, '個', 660), line(md(M, 11), 'ドリップコーヒー（5袋入）', 12, '袋', 540, true), line(md(M, 11), 'クッキー詰め合わせ', 3, '箱', 918, true)],
  })
})
