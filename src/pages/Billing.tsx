import { useState } from 'react'
import * as XLSX from 'xlsx'
import type { MonthlyRow, Payee, Store } from '../store'
import { entryBill, entryPay, fmtMD, isClosed, itemPayUnit, monthlyRows, payeeOf, pieceText, profitRate, routeText, today, uid, withPiece, yen } from '../store'
import type { BillingDoc, Job, MonthlyCase, MonthlyEntry, MonthlyItem, Rate, SendStatus, Settings } from '../types'
import { JobForm, Modal } from '../components'
import DocEditor, { SEND_STATUSES, buildDoc, partyTotal } from './DocEditor'

type Tab = 'ledger' | 'client' | 'payee' | 'docs' | 'monthly' | 'rates' | 'settings'
const TABS: [Tab, string][] = [
  ['ledger', '管理表'],
  ['client', '請求先別'],
  ['payee', '支払先別'],
  ['docs', '帳票（請求書・支払明細）'],
  ['monthly', '月まとめ案件'],
  ['rates', '単価マスタ'],
  ['settings', '自社情報'],
]

const rateText = (bill: number, pay: number) => {
  const r = profitRate(bill, pay)
  return r === null ? '—' : `${r}%`
}

/** 請求先・支払先ごとの集計 */
function summarize(jobs: Job[], keyOf: (j: Job) => { key: string; label: string; official?: string } | null) {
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
type SumRow = ReturnType<typeof summarize>[number]
/** 集計に月まとめ案件の金額を足し込む */
function addTo(list: SumRow[], key: string, label: string, official: string | undefined, add: Partial<SumRow>) {
  let r = list.find((x) => x.key === key)
  if (!r) list.push((r = { key, label, official, count: 0, bill: 0, pay: 0, distance: 0, advance: 0 }))
  r.count += add.count ?? 0
  r.bill += add.bill ?? 0
  r.pay += add.pay ?? 0
}
/** 月まとめ案件の支払合計 */
const rowPay = (r: MonthlyRow) => r.drivers.reduce((s, d) => s + d.pay, 0)

export default function Billing({ store }: { store: Store }) {
  const { db, update } = store
  const [month, setMonth] = useState(today().slice(0, 7))
  const [tab, setTab] = useState<Tab>('ledger')
  const [clientFilter, setClientFilter] = useState('')
  const [payeeFilter, setPayeeFilter] = useState('')
  const [doneFilter, setDoneFilter] = useState<'' | 'done' | 'open'>('')
  const [editJob, setEditJob] = useState<Job | null>(null)
  const [openDoc, setOpenDoc] = useState<string | null>(null)
  const [entryFor, setEntryFor] = useState<{ caseId: string; driverId: string | null } | null>(null)

  const closed = isClosed(db, `${month}-01`)
  // 管理表の1行＝1案件。月まとめ案件のカードは行にせず、上の「月まとめ案件」でまとめて扱う
  const mrows = monthlyRows(db, month)
  const monthJobs = db.jobs.filter((j) => j.date.startsWith(month) && !j.monthlyId).sort((a, b) => a.date.localeCompare(b.date) || (a.pickupTime || a.dropoffTime).localeCompare(b.pickupTime || b.dropoffTime))
  const client = (j: Job) => db.clients.find((c) => c.id === j.clientId)
  const driver = (j: Job) => db.drivers.find((d) => d.id === j.driverId)
  const payee = (j: Job) => payeeOf(db, j.driverId)
  const jobs = monthJobs.filter((j) =>
    (!clientFilter || (j.clientId ?? 'none') === clientFilter) &&
    (!payeeFilter || (payee(j)?.key ?? 'none') === payeeFilter) &&
    (!doneFilter || (doneFilter === 'done') === !!j.done))
  const total = {
    bill: jobs.reduce((s, j) => s + j.billAmount, 0),
    pay: jobs.reduce((s, j) => s + j.payAmount, 0),
    distance: jobs.reduce((s, j) => s + (j.distance ?? 0), 0),
    advance: jobs.reduce((s, j) => s + (j.advance ?? 0), 0),
  }
  const unassigned = monthJobs.filter((j) => !j.driverId).length
  const noAmount = monthJobs.filter((j) => !j.billAmount).length
  const noClient = monthJobs.filter((j) => !j.clientId).length
  const notDone = monthJobs.filter((j) => !j.done).length
  // 月まとめ案件で、実績が未入力・未完了のもの（請求と、社員以外の支払）
  const monthlyOpen = mrows.reduce((n, r) => n + Number(!r.billEntry?.done) + r.drivers.filter((d) => d.payee?.kind !== 'self' && !d.entry?.done).length, 0)
  const billAll = monthJobs.reduce((s, j) => s + j.billAmount, 0) + mrows.reduce((s, r) => s + r.bill, 0)
  const payAll = monthJobs.reduce((s, j) => s + j.payAmount, 0) + mrows.reduce((s, r) => s + rowPay(r), 0)

  const byClient = summarize(monthJobs, (j) => (client(j) ? { key: `client:${j.clientId}`, label: client(j)!.name, official: client(j)!.officialName } : { key: 'client:none', label: '（請求先未設定）' }))
  // 支払先ごと。自社正社員は支払はないが、売上を見るために1人ずつ分けて集計する
  const byPayee = summarize(monthJobs, (j) => {
    const p = payee(j)
    if (!p) return { key: 'none', label: '（担当者未定）' }
    if (p.kind === 'self') return { key: `self:${j.driverId}`, label: `${driver(j)?.displayName}（自社正社員）` }
    return { key: p.key, label: p.kind === 'driver' ? `${p.short}（個人）` : p.short, official: p.officialName }
  }).sort((a, b) => Number(a.key.startsWith('self:')) - Number(b.key.startsWith('self:')))
  // 月まとめ案件：請求は案件の請求先へ、支払は各ドライバーの支払先へ。支払先別の売上は稼働日数で按分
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
  const selfRows = byPayee.filter((r) => r.key.startsWith('self:'))
  const payees = [...new Map(db.drivers.map((d) => payeeOf(db, d.id)).filter((p): p is Payee => !!p).map((p) => [p.key, p])).values()]

  const setJob = (id: string, patch: Partial<Job>) => update((db) => ({ ...db, jobs: db.jobs.map((j) => (j.id === id ? { ...j, ...patch } : j)) }))

  const close = () => {
    const warn = [monthlyOpen && `月まとめ案件の実績が未入力・未完了：${monthlyOpen}件`, notDone && `未完了：${notDone}件`, unassigned && `担当者未定：${unassigned}件`, noClient && `請求先未設定：${noClient}件`, noAmount && `請求額が0円：${noAmount}件`].filter(Boolean)
    const msg = `${month.replace('-', '年')}月を締めますか？\n締めると、この月の案件・金額は変更できなくなります。${warn.length ? `\n\n【確認】\n${warn.join('\n')}` : ''}`
    if (!confirm(msg)) return
    update((db) => ({ ...db, closedMonths: [...db.closedMonths, month] }))
    setTab('docs')
  }
  const reopen = () => {
    if (!confirm('締めを解除しますか？\n案件・金額が再び変更できるようになります。作成済みの帳票はそのまま残ります（必要なら「作り直す」で更新してください）。')) return
    update((db) => ({ ...db, closedMonths: db.closedMonths.filter((m) => m !== month) }))
  }

  const exportLedger = () => {
    const rows = jobs.map((j) => ({
      状態: j.done ? '完了' : '未完了',
      日付: j.date,
      担当者: driver(j)?.displayName ?? '未定',
      所属: payee(j)?.kind === 'driver' ? '個人' : payee(j)?.short ?? '',
      内容: `${routeText(j)}${j.piece ? ` 個配 ${pieceText(j.piece, j.piece.billUnit)}` : ''}`,
      距離km: j.distance ?? '',
      立替金: j.advance ?? '',
      請求先: client(j)?.name ?? '',
      請求額: j.billAmount,
      支払額: j.payAmount,
      利益率: rateText(j.billAmount, j.payAmount),
      備考: j.note,
    }))
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), '管理表')
    const mSheet = mrows.flatMap((r) => [
      { 案件: r.c.name, 区分: '請求（先方データ）', 担当者: '', 稼働日数: r.days, 請求額: r.bill, 支払額: '', 状態: r.billEntry?.done ? '完了' : r.billEntry ? '入力中' : '未入力' },
      ...r.drivers.map((d) => ({ 案件: r.c.name, 区分: '支払（配送表）', 担当者: db.drivers.find((x) => x.id === d.driverId)?.displayName ?? '', 稼働日数: d.days, 請求額: '', 支払額: d.pay, 状態: d.entry?.done ? '完了' : d.entry ? '入力中' : '未入力' })),
    ])
    if (mSheet.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(mSheet), '月まとめ案件')
    XLSX.writeFile(wb, `管理表_${month}.xlsx`)
  }

  return (
    <div className="page wide billing">
      <div className="toolbar">
        <h2>請求・支払管理</h2>
        <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
        {closed ? (
          <>
            <span className="badge-closed">🔒 締め済み</span>
            <button className="ghost" onClick={reopen}>締め解除</button>
          </>
        ) : (
          <button onClick={close}>この月を締める</button>
        )}
      </div>
      <div className="stats">
        <div className="stat"><span>案件数</span><b>{monthJobs.length}件{mrows.length > 0 && <small>＋月まとめ{mrows.length}</small>}</b></div>
        <div className="stat"><span>請求合計（税抜）</span><b>{yen(billAll)}</b></div>
        <div className="stat"><span>支払合計（税抜）</span><b>{yen(payAll)}</b></div>
        <div className="stat"><span>利益率</span><b>{rateText(billAll, payAll)}</b></div>
      </div>
      <div className="tabs">
        {TABS.map(([k, label]) => <button key={k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{label}</button>)}
      </div>

      {tab === 'ledger' && (
        <div className="card">
          <div className="row wrap ledger-tools">
            <select value={clientFilter} onChange={(e) => setClientFilter(e.target.value)}>
              <option value="">請求先：すべて</option>
              {db.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              <option value="none">（請求先未設定）</option>
            </select>
            <select value={payeeFilter} onChange={(e) => setPayeeFilter(e.target.value)}>
              <option value="">所属（支払先）：すべて</option>
              {payees.map((p) => <option key={p.key} value={p.key}>{p.kind === 'driver' ? `${p.short}（個人）` : p.short}</option>)}
              <option value="none">（担当者未定）</option>
            </select>
            <select value={doneFilter} onChange={(e) => setDoneFilter(e.target.value as typeof doneFilter)}>
              <option value="">状態：すべて</option>
              <option value="open">未完了のみ</option>
              <option value="done">完了のみ</option>
            </select>
            <span className="spacer" />
            {!closed && jobs.some((j) => !j.done) && (
              <button className="ghost" onClick={() => {
                const ids = new Set(jobs.filter((j) => !j.done).map((j) => j.id))
                if (confirm(`表示中の未完了 ${ids.size}件 をすべて「完了」にしますか？`)) update((db) => ({ ...db, jobs: db.jobs.map((j) => (ids.has(j.id) ? { ...j, done: true } : j)) }))
              }}>表示中の未完了をすべて完了に</button>
            )}
            <button className="secondary" onClick={exportLedger}>Excel出力</button>
          </div>
          {(notDone > 0 || unassigned > 0 || noClient > 0 || noAmount > 0) && (
            <p className="small warn-text">
              確認：{[notDone && `未完了 ${notDone}件`, unassigned && `担当者未定 ${unassigned}件`, noClient && `請求先未設定 ${noClient}件`, noAmount && `請求額0円 ${noAmount}件`].filter(Boolean).join('・')}（担当者未定・請求先未設定・請求額0円は黄色の行）
            </p>
          )}
          <p className="small muted">
            予定表の案件カードと連動しています。カードを追加するとこの表に行が増え、ここで距離・立替金・金額を直すとカードにも反映されます。内容をクリックするとカードの編集画面が開きます。
            立替金（高速代・駐車代など）は税込の実費で、請求書・支払明細書に消費税なしで同額を載せます。
            {closed && ' この月は締め済みのため変更できません。'}
          </p>
          {mrows.length > 0 && (
            <MonthlySection db={db} rows={mrows.filter((r) => !clientFilter || (r.c.clientId ?? 'none') === clientFilter)} onEdit={(caseId, driverId) => setEntryFor({ caseId, driverId })} />
          )}
          <h4 className="ledger-h">日々の案件</h4>
          <div className="scroll-x">
            <table className="ledger">
              <thead>
                <tr>
                  <th>状態</th><th>日付</th><th>担当者</th><th>所属</th><th>内容</th><th className="right">距離(km)</th><th className="right">立替金</th><th>請求先</th>
                  <th className="right">請求額</th><th className="right">支払額</th><th className="right">利益率</th><th>備考</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((j) => {
                  const p = payee(j)
                  const warn = !j.driverId || !j.clientId || !j.billAmount
                  return (
                    <tr key={j.id} className={`${warn ? 'warn-row' : ''} ${j.done ? 'done-row' : ''}`}>
                      <td>
                        <button className={`status-btn ${j.done ? 'on' : ''}`} disabled={closed} title="押すと完了／未完了が切り替わります" onClick={() => setJob(j.id, { done: !j.done })}>
                          {j.done ? '✓ 完了' : '未完了'}
                        </button>
                      </td>
                      <td className="nowrap">{fmtMD(j.date)}</td>
                      <td className="nowrap">{driver(j)?.displayName ?? <b className="danger">未定</b>}</td>
                      <td className="nowrap">{p ? (p.kind === 'driver' ? <span className="muted">個人</span> : p.short) : '—'}</td>
                      <td>
                        <button className="link" onClick={() => setEditJob(j)}>{routeText(j)}</button>{j.groupId && <span className="small muted">（複数台）</span>}
                        {j.piece && (
                          <div className="piece-cell small">
                            <span className="badge piece">個配</span>
                            <input className="num short" type="number" min={0} disabled={closed} value={j.piece.qty || ''} placeholder="数量"
                              onChange={(e) => setJob(j.id, withPiece({ ...j, piece: { ...j.piece!, qty: +e.target.value } }))} />
                            {j.piece.unit}
                            <span className="muted"> 請求@{j.piece.billUnit.toLocaleString()}・支払@{j.piece.payUnit.toLocaleString()}</span>
                          </div>
                        )}
                      </td>
                      <td className="right"><input className="num short" type="number" min={0} disabled={closed} value={j.distance ?? ''} onChange={(e) => setJob(j.id, { distance: e.target.value === '' ? undefined : +e.target.value })} /></td>
                      <td className="right"><input className="num mid" type="number" min={0} disabled={closed} value={j.advance || ''} onChange={(e) => setJob(j.id, { advance: e.target.value === '' ? undefined : +e.target.value })} /></td>
                      <td className="nowrap"><i className="dot" style={{ background: client(j)?.color }} />{client(j)?.name ?? <span className="danger">未設定</span>}</td>
                      <td className="right"><input className="num" type="number" min={0} disabled={closed || !!j.piece} title={j.piece ? '個配は 数量×単価 で自動計算されます' : undefined} value={j.billAmount} onChange={(e) => setJob(j.id, { billAmount: +e.target.value })} /></td>
                      <td className="right"><input className="num" type="number" min={0} disabled={closed || !!j.piece} title={j.piece ? '個配は 数量×単価 で自動計算されます' : undefined} value={j.payAmount} onChange={(e) => setJob(j.id, { payAmount: +e.target.value })} /></td>
                      <td className="right nowrap">{rateText(j.billAmount, j.payAmount)}</td>
                      <td><input className="note-input" disabled={closed} value={j.note} onChange={(e) => setJob(j.id, { note: e.target.value })} /></td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr>
                  <th colSpan={5}>合計（{jobs.length}件・完了 {jobs.filter((j) => j.done).length}件）</th>
                  <th className="right">{total.distance.toLocaleString()}</th>
                  <th className="right">{yen(total.advance)}</th>
                  <th></th>
                  <th className="right">{yen(total.bill)}</th>
                  <th className="right">{yen(total.pay)}</th>
                  <th className="right">{rateText(total.bill, total.pay)}</th>
                  <th></th>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {tab === 'client' && (
        <div className="card scroll-x">
          <table>
            <thead><tr><th>請求先</th><th>正式名称</th><th className="right">件数</th><th className="right">距離(km)</th><th className="right">立替金</th><th className="right">請求額（税抜）</th><th className="right">利益率</th></tr></thead>
            <tbody>
              {byClient.map((r) => (
                <tr key={r.key}>
                  <td>{r.label}</td>
                  <td className="muted">{r.official ?? ''}</td>
                  <td className="right">{r.count}</td>
                  <td className="right">{r.distance.toLocaleString()}</td>
                  <td className="right">{yen(r.advance)}</td>
                  <td className="right">{yen(r.bill)}</td>
                  <td className="right">{rateText(r.bill, r.pay)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'payee' && (
        <div className="card scroll-x">
          <table>
            <thead><tr><th>支払先（担当）</th><th>正式名称</th><th className="right">件数</th><th className="right">距離(km)</th><th className="right">立替金</th><th className="right">売上（請求額）</th><th className="right">支払額</th><th className="right">利益率</th></tr></thead>
            <tbody>
              {byPayee.map((r) => (
                <tr key={r.key} className={r.key.startsWith('self:') ? 'self-row' : ''}>
                  <td>{r.label}</td>
                  <td className="muted">{r.official ?? ''}</td>
                  <td className="right">{r.count}</td>
                  <td className="right">{r.distance.toLocaleString()}</td>
                  <td className="right">{yen(r.advance)}</td>
                  <td className="right">{yen(r.bill)}</td>
                  <td className="right">{r.key.startsWith('self:') ? <span className="muted">支払なし</span> : yen(r.pay)}</td>
                  <td className="right">{rateText(r.bill, r.pay)}</td>
                </tr>
              ))}
            </tbody>
            {selfRows.length > 0 && (
              <tfoot>
                <tr>
                  <th colSpan={2}>自社正社員の売上 合計</th>
                  <th className="right">{selfRows.reduce((s, r) => s + r.count, 0)}</th>
                  <th className="right">{selfRows.reduce((s, r) => s + r.distance, 0).toLocaleString()}</th>
                  <th className="right">{yen(selfRows.reduce((s, r) => s + r.advance, 0))}</th>
                  <th className="right">{yen(selfRows.reduce((s, r) => s + r.bill, 0))}</th>
                  <th></th><th></th>
                </tr>
              </tfoot>
            )}
          </table>
          <p className="small muted">自社正社員は支払明細の対象外ですが、売上（請求額）は1人ずつ集計しています。</p>
        </div>
      )}

      {tab === 'docs' && <DocsTab store={store} month={month} closed={closed} onClose={close} onOpen={setOpenDoc} byClient={byClient} byPayee={byPayee} />}
      {tab === 'monthly' && <MonthlyTab store={store} payees={payees} />}
      {tab === 'rates' && <RatesTab store={store} payees={payees} />}
      {tab === 'settings' && <SettingsTab store={store} />}

      {entryFor && (
        <MonthlyEntryForm
          store={store}
          month={month}
          caseId={entryFor.caseId}
          driverId={entryFor.driverId}
          locked={closed}
          onClose={() => setEntryFor(null)}
        />
      )}
      {editJob && <JobForm db={db} initial={editJob} isNew={false} onSave={update} onDelete={update} onClose={() => setEditJob(null)} />}
      {openDoc && db.docs.find((d) => d.id === openDoc) && (
        <DocEditor
          doc={db.docs.find((d) => d.id === openDoc)!}
          settings={db.settings}
          onChange={(doc) => update((db) => ({ ...db, docs: db.docs.map((d) => (d.id === doc.id ? doc : d)) }))}
          onRegenerate={() => update((db) => ({ ...db, docs: db.docs.map((d) => (d.id === openDoc ? { ...buildDoc(db, d.month, d.kind, d.partyKey, d.number), id: d.id } : d)) }))}
          onClose={() => setOpenDoc(null)}
        />
      )}
    </div>
  )
}

/** 帳票タブ：請求先ごとの請求書・支払先ごとの支払明細書を作成・編集・PDF出力（締め前でも作成できる） */
function DocsTab({ store, month, closed, onClose, onOpen, byClient, byPayee }: {
  store: Store
  month: string
  closed: boolean
  onClose: () => void
  onOpen: (id: string) => void
  byClient: ReturnType<typeof summarize>
  byPayee: ReturnType<typeof summarize>
}) {
  const { db, update } = store
  const docOf = (kind: BillingDoc['kind'], key: string) => db.docs.find((d) => d.month === month && d.kind === kind && d.partyKey === key)
  /** 帳票を開く（なければ管理表から作成） */
  const open = (kind: BillingDoc['kind'], key: string) => {
    const existing = docOf(kind, key)
    if (existing) return onOpen(existing.id)
    const seq = db.docs.filter((d) => d.month === month && d.kind === kind).length + 1
    const doc = buildDoc(db, month, kind, key, `${month.replace('-', '')}-${kind === 'invoice' ? 'S' : 'P'}${String(seq).padStart(3, '0')}`)
    update((db) => ({ ...db, docs: [...db.docs, doc] }))
    onOpen(doc.id)
  }
  const section = (kind: BillingDoc['kind'], rows: ReturnType<typeof summarize>) => (
    <table>
      <thead><tr><th>宛先（略称）</th><th>正式名称</th><th className="right">件数</th><th className="right">金額（税抜）</th><th className="right">立替金</th><th>作成</th><th>送付状況</th><th></th></tr></thead>
      <tbody>
        {rows.filter((r) => r.key.startsWith('client:') || r.key.startsWith('company:') || r.key.startsWith('driver:')).map((r) => {
          const ok = r.key !== 'client:none'
          const doc = docOf(kind, r.key)
          // 帳票を作った後に管理表（金額・立替金）が変わっていたら知らせる
          const changed = doc && doc.sourceTotal !== undefined && doc.sourceTotal !== partyTotal(db, month, kind, r.key)
          return (
            <tr key={r.key}>
              <td>{r.label}</td>
              <td className="muted">{r.official ?? ''}</td>
              <td className="right">{r.count}</td>
              <td className="right">{yen(kind === 'invoice' ? r.bill : r.pay)}</td>
              <td className="right">{r.advance ? yen(r.advance) : '—'}</td>
              <td>
                {!ok ? <span className="muted">対象外</span> : !doc ? <span className="muted">未作成</span> : doc.edited ? '編集済み' : '作成済み'}
                {changed && <div className="small warn-text">作成後に管理表が変わっています</div>}
              </td>
              <td>
                {doc ? (
                  <select className={`send-${doc.sendStatus ?? '未送付'}`} value={doc.sendStatus ?? '未送付'} onChange={(e) => {
                    const v = e.target.value as SendStatus
                    update((db) => ({ ...db, docs: db.docs.map((d) => (d.id === doc.id ? { ...d, sendStatus: v, sentAt: v === '送付済み' ? today() : d.sentAt } : d)) }))
                  }}>
                    {SEND_STATUSES.map((x) => <option key={x}>{x}</option>)}
                  </select>
                ) : <span className="muted">—</span>}
                {doc?.sendStatus === '送付済み' && doc.sentAt && <div className="small muted">{fmtMD(doc.sentAt)} 送付</div>}
              </td>
              <td className="nowrap">{ok && <button className="small" onClick={() => open(kind, r.key)}>{doc ? '編集' : '作成して編集'}</button>}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
  return (
    <>
      {!closed && (
        <div className="notice">
          この月はまだ締めていません。帳票は今すぐ作れますが、このあと案件や金額を変えると帳票と合わなくなります（その場合は「作成後に管理表が変わっています」と表示されるので、帳票の「管理表から作り直す」で更新してください）。
          <button className="small" onClick={onClose}>この月を締める</button>
        </div>
      )}
      <div className="card">
        <h3>請求書（請求先ごと）</h3>
        {section('invoice', byClient)}
      </div>
      <div className="card">
        <h3>支払明細書（支払先ごと）</h3>
        {section('payment', byPayee)}
        <p className="small muted">自社正社員・担当者未定の案件は支払明細の対象外です（自社正社員の売上は「支払先別」タブで確認できます）。</p>
      </div>
    </>
  )
}

/** 単価マスタ：シーズン案件などの請求額と、支払先ごとの支払額 */
function RatesTab({ store, payees }: { store: Store; payees: Payee[] }) {
  const { db } = store
  const [edit, setEdit] = useState<Rate | null>(null)
  const payeeLabel = (key: string) => {
    const p = payees.find((x) => x.key === key)
    return p ? (p.kind === 'driver' ? `${p.short}（個人）` : p.short) : key
  }
  return (
    <div className="card">
      <div className="row">
        <p className="small muted spacer">案件登録で単価を選ぶと、請求額・支払額（担当者の支払先に応じた額）・距離が自動で入ります。</p>
        <button onClick={() => setEdit({ id: uid(), name: '', clientId: null, from: '', to: '', billAmount: 0, payDefault: 0, payByPayee: {}, note: '' })}>＋ 単価を追加</button>
      </div>
      <div className="scroll-x">
        <table>
          <thead><tr><th>名称</th><th>種類</th><th>請求先</th><th>適用期間</th><th className="right">請求額・単価</th><th className="right">支払額・単価（標準）</th><th>支払先ごとの支払額</th><th className="right">距離</th><th className="right">使用</th></tr></thead>
          <tbody>
            {db.rates.map((r) => (
              <tr key={r.id} className="clickable" onClick={() => setEdit(r)}>
                <td><b>{r.name}</b>{r.note && <div className="small muted">{r.note}</div>}</td>
                <td className="nowrap">{r.mode === 'piece' ? `個配（1${r.unit ?? '個'}あたり）` : '1件ごと'}</td>
                <td>{db.clients.find((c) => c.id === r.clientId)?.name ?? '（指定なし）'}</td>
                <td className="nowrap">{r.from || r.to ? `${r.from || '…'} 〜 ${r.to || '…'}` : '通年'}</td>
                <td className="right">{yen(r.billAmount)}</td>
                <td className="right">{yen(r.payDefault)}</td>
                <td className="small">{Object.entries(r.payByPayee).map(([k, v]) => `${payeeLabel(k)} ${yen(v)}`).join('、') || '—'}</td>
                <td className="right">{r.distance ? `${r.distance}km` : '—'}</td>
                <td className="right">{db.jobs.filter((j) => j.rateId === r.id).length}件</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {edit && <RateForm store={store} initial={edit} payees={payees} onClose={() => setEdit(null)} />}
    </div>
  )
}

function RateForm({ store, initial, payees, onClose }: { store: Store; initial: Rate; payees: Payee[]; onClose: () => void }) {
  const { db, update } = store
  const [r, setR] = useState(initial)
  const set = <K extends keyof Rate>(k: K, v: Rate[K]) => setR((x) => ({ ...x, [k]: v }))
  const exists = db.rates.some((x) => x.id === r.id)
  const options = payees.filter((p) => p.kind !== 'self' && !(p.key in r.payByPayee))
  return (
    <Modal title={exists ? '単価の編集' : '単価の追加'} onClose={onClose}>
      <div className="form">
        <div className="grid2">
          <label className="field"><span>名称 *</span><input value={r.name} onChange={(e) => set('name', e.target.value)} placeholder="例：年末増便（〇〇物流）" /></label>
          <label className="field"><span>請求先</span>
            <select value={r.clientId ?? ''} onChange={(e) => set('clientId', e.target.value || null)}>
              <option value="">（指定なし）</option>
              {db.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="field"><span>適用開始日（空欄＝制限なし）</span><input type="date" value={r.from} onChange={(e) => set('from', e.target.value)} /></label>
          <label className="field"><span>適用終了日（空欄＝制限なし）</span><input type="date" value={r.to} onChange={(e) => set('to', e.target.value)} /></label>
        </div>
        <div className="grid2">
          <label className="field"><span>種類</span>
            <select value={r.mode ?? 'fixed'} onChange={(e) => set('mode', e.target.value as Rate['mode'])}>
              <option value="fixed">1件ごとの金額</option>
              <option value="piece">個配（数量 × 単価）</option>
            </select>
          </label>
          {r.mode === 'piece' && (
            <label className="field"><span>単位</span>
              <select value={r.unit ?? '個'} onChange={(e) => set('unit', e.target.value)}>
                {['個', '軒', '件', '口'].map((u) => <option key={u}>{u}</option>)}
              </select>
            </label>
          )}
        </div>
        <div className="grid3">
          <label className="field"><span>{r.mode === 'piece' ? `請求単価(円／1${r.unit ?? '個'})` : '請求額(円)'}</span><input type="number" min={0} value={r.billAmount} onChange={(e) => set('billAmount', +e.target.value)} /></label>
          <label className="field"><span>{r.mode === 'piece' ? '支払単価・標準(円)' : '支払額・標準(円)'}</span><input type="number" min={0} value={r.payDefault} onChange={(e) => set('payDefault', +e.target.value)} /></label>
          <label className="field"><span>標準の距離(km)</span><input type="number" min={0} value={r.distance ?? ''} onChange={(e) => set('distance', e.target.value === '' ? undefined : +e.target.value)} /></label>
        </div>
        <div className="boxed">
          <span className="small"><b>支払先ごとの{r.mode === 'piece' ? '支払単価' : '支払額'}</b>（ここにない支払先は「標準」の額。自社正社員は0円）</span>
          {Object.entries(r.payByPayee).map(([k, v]) => (
            <div className="row" key={k}>
              <span className="spacer">{payees.find((p) => p.key === k)?.short ?? k}</span>
              <input className="num" type="number" min={0} value={v} onChange={(e) => set('payByPayee', { ...r.payByPayee, [k]: +e.target.value })} />
              <button type="button" className="ghost" onClick={() => { const { [k]: _omit, ...rest } = r.payByPayee; set('payByPayee', rest) }}>−</button>
            </div>
          ))}
          {options.length > 0 && (
            <select value="" onChange={(e) => e.target.value && set('payByPayee', { ...r.payByPayee, [e.target.value]: r.payDefault })}>
              <option value="">＋ 支払先を追加…</option>
              {options.map((p) => <option key={p.key} value={p.key}>{p.kind === 'driver' ? `${p.short}（個人）` : p.short}</option>)}
            </select>
          )}
        </div>
        <label className="field"><span>メモ</span><input value={r.note} onChange={(e) => set('note', e.target.value)} /></label>
        <p className="small muted">単価を変更しても、すでに登録済みの案件の金額は変わりません（案件側で単価を選び直すと反映されます）。</p>
        <div className="actions">
          {exists && (
            <button className="danger-btn" onClick={() => {
              if (!confirm('この単価を削除しますか？（案件の金額はそのまま残ります）')) return
              update((db) => ({ ...db, rates: db.rates.filter((x) => x.id !== r.id), jobs: db.jobs.map((j) => (j.rateId === r.id ? { ...j, rateId: undefined } : j)) }))
              onClose()
            }}>削除</button>
          )}
          <span className="spacer" />
          <button className="ghost" onClick={onClose}>キャンセル</button>
          <button onClick={() => {
            if (!r.name) return alert('名称を入力してください')
            update((db) => ({ ...db, rates: exists ? db.rates.map((x) => (x.id === r.id ? r : x)) : [...db.rates, r] }))
            onClose()
          }}>保存</button>
        </div>
      </div>
    </Modal>
  )
}

/** 自社情報（帳票の発行元） */
function SettingsTab({ store }: { store: Store }) {
  const { db, update } = store
  const s = db.settings
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => update((db) => ({ ...db, settings: { ...db.settings, [k]: v } }))
  return (
    <div className="card form settings-form">
      <p className="small muted">請求書・支払明細書の発行元として印字されます。</p>
      <div className="grid2">
        <label className="field"><span>会社名</span><input value={s.companyName} onChange={(e) => set('companyName', e.target.value)} /></label>
        <label className="field"><span>電話番号</span><input value={s.tel} onChange={(e) => set('tel', e.target.value)} /></label>
        <label className="field"><span>郵便番号</span><input value={s.zip} onChange={(e) => set('zip', e.target.value)} /></label>
        <label className="field"><span>住所</span><input value={s.address} onChange={(e) => set('address', e.target.value)} /></label>
        <label className="field"><span>登録番号（インボイス）</span><input value={s.invoiceNo} onChange={(e) => set('invoiceNo', e.target.value)} placeholder="T から始まる13桁" /></label>
        <label className="field"><span>消費税率(%)</span><input type="number" min={0} value={s.taxRate} onChange={(e) => set('taxRate', +e.target.value)} /></label>
      </div>
      <label className="field"><span>振込先（請求書に印字）</span><input value={s.bank} onChange={(e) => set('bank', e.target.value)} /></label>
    </div>
  )
}

/** 管理表の上部：月まとめ案件ごとに、請求（先方データ）1行と、ドライバーごとの支払（配送表）を表示 */
function MonthlySection({ db, rows, onEdit }: { db: Store['db']; rows: MonthlyRow[]; onEdit: (caseId: string, driverId: string | null) => void }) {
  const status = (e?: MonthlyEntry) => (e?.done ? <span className="status-btn on">✓ 完了</span> : e ? <span className="status-btn mid">入力中</span> : <span className="status-btn">未入力</span>)
  const qtyText = (c: MonthlyCase, e?: MonthlyEntry) =>
    e ? c.items.filter((it) => e.qty[it.id]).map((it) => `${it.name} ${e.qty[it.id].toLocaleString()}${it.unit}`).join('・') + (e.adjust ? `・調整 ${yen(e.adjust)}` : '') || '—' : '—'
  return (
    <div className="monthly-section">
      <h4 className="ledger-h">📅 月まとめ案件 <span className="small muted">（毎日のカードはまとめて1か月分で精算。月末に配送表の数量と先方のデータを入力します）</span></h4>
      <div className="scroll-x">
        <table className="ledger monthly">
          <thead>
            <tr><th>状態</th><th>案件</th><th>区分</th><th>担当者</th><th className="right">稼働日数</th><th>数量</th><th className="right">請求額</th><th className="right">支払額</th><th className="right">利益率</th><th></th></tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const pay = r.drivers.reduce((s, d) => s + d.pay, 0)
              const cl = db.clients.find((c) => c.id === r.c.clientId)
              return [
                <tr key={`${r.c.id}-bill`} className="m-head">
                  <td>{status(r.billEntry)}</td>
                  <td><b>{r.c.name}</b><div className="small muted"><i className="dot" style={{ background: cl?.color }} />{cl?.name ?? '請求先未設定'}</div></td>
                  <td className="nowrap">請求（先方データ）</td>
                  <td className="muted">—</td>
                  <td className="right">{r.days}日{r.unassigned > 0 && <div className="small danger">未定 {r.unassigned}日</div>}</td>
                  <td className="small">{qtyText(r.c, r.billEntry)}</td>
                  <td className="right"><b>{yen(r.bill)}</b></td>
                  <td className="right muted">支払計 {yen(pay)}</td>
                  <td className="right">{rateText(r.bill, pay)}</td>
                  <td><button className="small" onClick={() => onEdit(r.c.id, null)}>請求を入力</button></td>
                </tr>,
                ...r.drivers.map((d) => {
                  const dr = db.drivers.find((x) => x.id === d.driverId)
                  const self = d.payee?.kind === 'self'
                  return (
                    <tr key={`${r.c.id}-${d.driverId}`}>
                      <td>{self ? <span className="muted small">支払なし</span> : status(d.entry)}</td>
                      <td className="muted small">└</td>
                      <td className="nowrap">支払（配送表）</td>
                      <td className="nowrap">{dr?.displayName}<span className="muted small">（{d.payee?.kind === 'driver' ? '個人' : d.payee?.short}）</span></td>
                      <td className="right">{d.days}日</td>
                      <td className="small">{qtyText(r.c, d.entry)}</td>
                      <td></td>
                      <td className="right">{self ? <span className="muted">—</span> : yen(d.pay)}</td>
                      <td></td>
                      <td>{!self && <button className="small secondary" onClick={() => onEdit(r.c.id, d.driverId)}>配送表を入力</button>}</td>
                    </tr>
                  )
                }),
              ]
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** 月まとめ案件の実績入力。支払はドライバーの配送表の数量、請求は先方のデータの数量 */
function MonthlyEntryForm({ store, month, caseId, driverId, locked, onClose }: {
  store: Store
  month: string
  caseId: string
  driverId: string | null
  locked: boolean
  onClose: () => void
}) {
  const { db, update } = store
  const c = db.monthlyCases.find((x) => x.id === caseId)!
  const existing = db.monthlyEntries.find((e) => e.caseId === caseId && e.month === month && e.driverId === driverId)
  const [e, setE] = useState<MonthlyEntry>(existing ?? { id: uid(), month, caseId, driverId, qty: {}, adjust: 0, note: '', done: false })
  const isBill = !driverId
  const dr = db.drivers.find((x) => x.id === driverId)
  const unitOf = (it: MonthlyItem) => (isBill ? it.billUnit : itemPayUnit(db, it, driverId))
  const total = isBill ? entryBill(c, e) : entryPay(db, c, e, driverId!)
  const days = db.jobs.filter((j) => j.monthlyId === caseId && j.date.startsWith(month) && (isBill || j.driverId === driverId)).length
  const save = () => {
    update((db) => ({ ...db, monthlyEntries: existing ? db.monthlyEntries.map((x) => (x.id === e.id ? e : x)) : [...db.monthlyEntries, e] }))
    onClose()
  }
  return (
    <Modal title={`${c.name}：${isBill ? '請求（先方のデータ）' : `支払（${dr?.displayName}さんの配送表）`}`} onClose={onClose}>
      <div className="form">
        <p className="small muted">
          {month.replace('-', '年')}月・稼働 {days}日（予定表のカードの数）。
          {isBill ? '先方から届いたデータの数量を入力します（こちらの配送表の合計と一致しなくても大丈夫です）。' : '提出された配送表の1か月分の合計数量を入力します。'}
        </p>
        <table>
          <thead><tr><th>品目</th><th className="right">{isBill ? '請求単価' : '支払単価'}</th><th className="right">数量</th><th className="right">金額</th></tr></thead>
          <tbody>
            {c.items.map((it) => (
              <tr key={it.id}>
                <td>{it.name}</td>
                <td className="right nowrap">@{unitOf(it).toLocaleString()} / {it.unit}</td>
                <td className="right"><input className="num" type="number" min={0} disabled={locked} value={e.qty[it.id] || ''} onChange={(ev) => setE({ ...e, qty: { ...e.qty, [it.id]: +ev.target.value } })} autoFocus={it === c.items[0]} /> {it.unit}</td>
                <td className="right">{yen((e.qty[it.id] || 0) * unitOf(it))}</td>
              </tr>
            ))}
            <tr>
              <td colSpan={2}>調整額（＋−。待機料・不足分・値引きなど）</td>
              <td className="right"><input className="num" type="number" disabled={locked} value={e.adjust || ''} onChange={(ev) => setE({ ...e, adjust: +ev.target.value })} /> 円</td>
              <td className="right">{yen(e.adjust || 0)}</td>
            </tr>
          </tbody>
          <tfoot><tr><th colSpan={3}>合計（税抜）</th><th className="right">{yen(total)}</th></tr></tfoot>
        </table>
        <label className="field"><span>備考（帳票の調整行にも載ります）</span><input disabled={locked} value={e.note} onChange={(ev) => setE({ ...e, note: ev.target.value })} /></label>
        <label className="inline"><input type="checkbox" disabled={locked} checked={e.done} onChange={(ev) => setE({ ...e, done: ev.target.checked })} />入力完了（確認済み）</label>
        {locked && <p className="small warn-text">締め済みの月のため変更できません。</p>}
        <div className="actions">
          <span className="spacer" />
          <button className="ghost" onClick={onClose}>キャンセル</button>
          <button onClick={save} disabled={locked}>保存</button>
        </div>
      </div>
    </Modal>
  )
}

/** 月まとめ案件の登録（品目と単価。支払先ごとの支払単価も） */
function MonthlyTab({ store, payees }: { store: Store; payees: Payee[] }) {
  const { db } = store
  const [edit, setEdit] = useState<MonthlyCase | null>(null)
  return (
    <div className="card">
      <div className="row">
        <p className="small muted spacer">
          毎日ある固定案件のうち、月末に配送表の数量でまとめて精算するものを登録します。予定表のカードで「単価・精算方法」にこの案件を選ぶと（「この日以降すべて」で一度に設定できます）、カードは管理表の1行ずつには出ず、管理表の上部にまとめて表示されます。
        </p>
        <button onClick={() => setEdit({ id: uid(), name: '', clientId: null, note: '', items: [{ id: uid(), name: '', unit: '個', billUnit: 0, payUnit: 0, payByPayee: {} }] })}>＋ 月まとめ案件を追加</button>
      </div>
      <div className="scroll-x">
        <table>
          <thead><tr><th>案件名</th><th>請求先</th><th>品目と単価（請求／支払）</th><th className="right">予定表のカード</th></tr></thead>
          <tbody>
            {db.monthlyCases.map((c) => (
              <tr key={c.id} className="clickable" onClick={() => setEdit(c)}>
                <td><b>{c.name}</b>{c.note && <div className="small muted">{c.note}</div>}</td>
                <td>{db.clients.find((x) => x.id === c.clientId)?.name ?? '（未設定）'}</td>
                <td className="small">{c.items.map((it) => `${it.name}：請求@${it.billUnit}／支払@${it.payUnit}${Object.keys(it.payByPayee).length ? '（支払先別あり）' : ''}`).join('　')}</td>
                <td className="right">{db.jobs.filter((j) => j.monthlyId === c.id).length}枚</td>
              </tr>
            ))}
          </tbody>
        </table>
        {db.monthlyCases.length === 0 && <p className="muted small">まだ登録がありません。</p>}
      </div>
      {edit && <MonthlyCaseForm store={store} initial={edit} payees={payees} onClose={() => setEdit(null)} />}
    </div>
  )
}

function MonthlyCaseForm({ store, initial, payees, onClose }: { store: Store; initial: MonthlyCase; payees: Payee[]; onClose: () => void }) {
  const { db, update } = store
  const [c, setC] = useState(initial)
  const exists = db.monthlyCases.some((x) => x.id === c.id)
  const setItem = (id: string, patch: Partial<MonthlyItem>) => setC({ ...c, items: c.items.map((it) => (it.id === id ? { ...it, ...patch } : it)) })
  const payeeLabel = (p: Payee) => (p.kind === 'driver' ? `${p.short}（個人）` : p.short)
  return (
    <Modal title={exists ? '月まとめ案件の編集' : '月まとめ案件の追加'} onClose={onClose} wide>
      <div className="form">
        <div className="grid3">
          <label className="field"><span>案件名 *</span><input value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} placeholder="例：たのめーる配送便" /></label>
          <label className="field"><span>請求先</span>
            <select value={c.clientId ?? ''} onChange={(e) => setC({ ...c, clientId: e.target.value || null })}>
              <option value="">（未設定）</option>
              {db.clients.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
          <label className="field"><span>メモ</span><input value={c.note} onChange={(e) => setC({ ...c, note: e.target.value })} /></label>
        </div>
        <div className="boxed">
          <span className="small"><b>品目と単価</b>（月末は数量だけ入力すれば金額が計算されます）</span>
          <table className="item-table">
            <thead><tr><th>品目</th><th>単位</th><th>請求単価</th><th>支払単価（標準）</th><th>支払先ごとの支払単価</th><th></th></tr></thead>
            <tbody>
              {c.items.map((it) => (
                <tr key={it.id}>
                  <td><input value={it.name} placeholder="例：小物" onChange={(e) => setItem(it.id, { name: e.target.value })} /></td>
                  <td>
                    <select value={it.unit} onChange={(e) => setItem(it.id, { unit: e.target.value })}>
                      {['個', '件', '軒', '口'].map((u) => <option key={u}>{u}</option>)}
                    </select>
                  </td>
                  <td><input className="num" type="number" min={0} value={it.billUnit} onChange={(e) => setItem(it.id, { billUnit: +e.target.value })} /></td>
                  <td><input className="num" type="number" min={0} value={it.payUnit} onChange={(e) => setItem(it.id, { payUnit: +e.target.value })} /></td>
                  <td>
                    {Object.entries(it.payByPayee).map(([k, v]) => (
                      <div className="row" key={k}>
                        <span className="small spacer">{payees.find((p) => p.key === k) ? payeeLabel(payees.find((p) => p.key === k)!) : k}</span>
                        <input className="num" type="number" min={0} value={v} onChange={(e) => setItem(it.id, { payByPayee: { ...it.payByPayee, [k]: +e.target.value } })} />
                        <button type="button" className="ghost small" onClick={() => { const { [k]: _omit, ...rest } = it.payByPayee; setItem(it.id, { payByPayee: rest }) }}>−</button>
                      </div>
                    ))}
                    <select value="" onChange={(e) => e.target.value && setItem(it.id, { payByPayee: { ...it.payByPayee, [e.target.value]: it.payUnit } })}>
                      <option value="">＋ 支払先を追加…</option>
                      {payees.filter((p) => p.kind !== 'self' && !(p.key in it.payByPayee)).map((p) => <option key={p.key} value={p.key}>{payeeLabel(p)}</option>)}
                    </select>
                  </td>
                  <td>{c.items.length > 1 && <button type="button" className="ghost small" onClick={() => setC({ ...c, items: c.items.filter((x) => x.id !== it.id) })}>削除</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <button type="button" className="link" onClick={() => setC({ ...c, items: [...c.items, { id: uid(), name: '', unit: '個', billUnit: 0, payUnit: 0, payByPayee: {} }] })}>＋ 品目を追加</button>
        </div>
        <p className="small muted">単価を変えると、この案件の金額は新しい単価で計算し直されます（作成済みの帳票の金額はそのままです。必要なら帳票の「管理表から作り直す」で更新します）。</p>
        <div className="actions">
          {exists && (
            <button className="danger-btn" onClick={() => {
              if (!confirm('この月まとめ案件を削除しますか？\n予定表のカードは残り、通常の案件（金額0円）に戻ります。入力した実績も削除されます。')) return
              update((db) => ({
                ...db,
                monthlyCases: db.monthlyCases.filter((x) => x.id !== c.id),
                monthlyEntries: db.monthlyEntries.filter((e) => e.caseId !== c.id),
                jobs: db.jobs.map((j) => (j.monthlyId === c.id ? { ...j, monthlyId: undefined } : j)),
              }))
              onClose()
            }}>削除</button>
          )}
          <span className="spacer" />
          <button className="ghost" onClick={onClose}>キャンセル</button>
          <button onClick={() => {
            if (!c.name) return alert('案件名を入力してください')
            if (c.items.some((it) => !it.name)) return alert('品目名を入力してください')
            update((db) => ({ ...db, monthlyCases: exists ? db.monthlyCases.map((x) => (x.id === c.id ? c : x)) : [...db.monthlyCases, c] }))
            onClose()
          }}>保存</button>
        </div>
      </div>
    </Modal>
  )
}
