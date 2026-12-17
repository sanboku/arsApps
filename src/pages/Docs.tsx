import { useState } from 'react'
import type { Store } from '../store'
import { fmtMD, isClosed, stampText, today, useMonth, yen } from '../store'
import type { BillingDoc, SendStatus } from '../types'
import { monthSummary, type SumRow } from '../billing'
import DocEditor, { SEND_STATUSES, buildDoc, partyTotal, withRecipient } from './DocEditor'

/** 帳票：請求先ごとの請求書・支払先ごとの支払明細書を作成・編集・PDF出力（締め前でも作成できる） */
export default function Docs({ store }: { store: Store }) {
  const { db, update } = store
  const [month, setMonth] = useMonth()
  const [openDoc, setOpenDoc] = useState<string | null>(null)
  const closed = isClosed(db, `${month}-01`)
  const { byClient, byPayee } = monthSummary(db, month)
  const docs = db.docs.filter((d) => d.month === month)
  const sent = docs.filter((d) => d.sendStatus === '送付済み').length
  return (
    <div className="page wide billing">
      <div className="toolbar">
        <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
        {closed ? <span className="badge-closed">🔒 締め済み</span> : <span className="small muted">締め前</span>}
        <span className="small muted">作成 {docs.length}件・送付済み {sent}件</span>
      </div>
      <DocLists store={store} month={month} closed={closed} onOpen={setOpenDoc} byClient={byClient} byPayee={byPayee} />
      {openDoc && db.docs.find((d) => d.id === openDoc) && (
        <DocEditor
          doc={withRecipient(db, db.docs.find((d) => d.id === openDoc)!)}
          settings={db.settings}
          onChange={(doc) => update((db) => ({ ...db, docs: db.docs.map((d) => (d.id === doc.id ? doc : d)) }))}
          onRegenerate={() => update((db) => ({ ...db, docs: db.docs.map((d) => (d.id === openDoc ? { ...buildDoc(db, d.month, d.kind, d.partyKey, d.number), id: d.id, sendStatus: d.sendStatus, sentAt: d.sentAt } : d)) }))}
          onClose={() => setOpenDoc(null)}
        />
      )}
    </div>
  )
}

/** 帳票タブ：請求先ごとの請求書・支払先ごとの支払明細書を作成・編集・PDF出力（締め前でも作成できる） */
function DocLists({ store, month, closed, onOpen, byClient, byPayee }: {
  store: Store
  month: string
  closed: boolean
  onOpen: (id: string) => void
  byClient: SumRow[]
  byPayee: SumRow[]
}) {
  const { db, update } = store
  const docOf = (kind: BillingDoc['kind'], key: string) => db.docs.find((d) => d.month === month && d.kind === kind && d.partyKey === key)
  /** 帳票を開く（なければ受注案件一覧から作成） */
  const open = (kind: BillingDoc['kind'], key: string) => {
    const existing = docOf(kind, key)
    if (existing) return onOpen(existing.id)
    const seq = db.docs.filter((d) => d.month === month && d.kind === kind).length + 1
    const doc = buildDoc(db, month, kind, key, `${month.replace('-', '')}-${kind === 'invoice' ? 'S' : 'P'}${String(seq).padStart(3, '0')}`)
    update((db) => ({ ...db, docs: [...db.docs, doc] }))
    onOpen(doc.id)
  }
  const section = (kind: BillingDoc['kind'], rows: SumRow[]) => (
    <table>
      <thead><tr><th>宛先（略称）</th><th>正式名称</th><th className="right">件数</th><th className="right">金額（税抜）</th><th className="right">立替金</th><th>作成</th><th>送付状況</th><th></th></tr></thead>
      <tbody>
        {rows.filter((r) => r.key.startsWith('client:') || r.key.startsWith('company:') || r.key.startsWith('driver:')).map((r) => {
          const ok = r.key !== 'client:none'
          const doc = docOf(kind, r.key)
          // 帳票を作った後に受注案件一覧（金額・立替金）が変わっていたら知らせる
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
                {doc?.updatedBy && <div className="small muted">最終更新：{stampText(doc)}</div>}
                {changed && <div className="small warn-text">作成後に受注案件一覧が変わっています</div>}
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
          この月はまだ締めていません。帳票は今すぐ作れますが、このあと案件や金額を変えると帳票と合わなくなります（その場合は「作成後に受注案件一覧が変わっています」と表示されるので、帳票の「受注案件一覧から作り直す」で更新してください）。
          <a className="small" href="#ledger">月の締めは「受注案件一覧」で行います</a>
        </div>
      )}
      <div className="card">
        <h3>請求書（請求先ごと）</h3>
        {section('invoice', byClient)}
      </div>
      <div className="card">
        <h3>支払明細書（支払先ごと）</h3>
        {section('payment', byPayee)}
        <p className="small muted">自社正社員・担当者未定の案件は支払明細の対象外です。</p>
      </div>
    </>
  )
}

