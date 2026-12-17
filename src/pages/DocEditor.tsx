import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { NumInput } from '../components'
import * as XLSX from 'xlsx'
import { entryPay, itemPayUnit, stampText, jobEnd, monthDays, monthlyRows, payeeOf, pieceText, routeText, today, uid, yen } from '../store'
import type { BillingDoc, DB, DocLine, Job, SendStatus, Settings } from '../types'

/** 帳票の対象となる案件（請求書は請求先ごと、支払明細書は支払先ごと） */
export function partyJobs(db: DB, month: string, kind: BillingDoc['kind'], partyKey: string) {
  return db.jobs
    .filter((j) => j.date.startsWith(month) && !j.monthlyId) // 月末集計案件は monthlyLines で別に出す
    .filter((j) => (kind === 'invoice' ? `client:${j.clientId}` === partyKey : payeeOf(db, j.driverId)?.key === partyKey))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.pickupTime || a.dropoffTime).localeCompare(b.pickupTime || b.dropoffTime))
}
/**
 * 月末集計案件の帳票の行。請求は先方データ、支払はドライバーごとの配送表の数量から。
 * 品目ごとに「数量 × 単価」の1行、調整額があれば1行追加。
 */
export function monthlyLines(db: DB, month: string, kind: BillingDoc['kind'], partyKey: string): DocLine[] {
  const lines: DocLine[] = []
  for (const r of monthlyRows(db, month)) {
    /** 稼働した日の範囲（支払はそのドライバーが入った日） */
    const rangeOf = (driverId?: string) => {
      const ds = db.jobs.filter((j) => j.monthlyId === r.c.id && j.date.startsWith(month) && (!driverId || j.driverId === driverId)).map((j) => j.date).sort()
      return ds.length ? (ds.length === 1 ? md(ds[0]) : `${md(ds[0])}〜${md(ds[ds.length - 1])}`) : ''
    }
    let date = rangeOf()
    if (kind === 'invoice') {
      if (`client:${r.c.clientId}` !== partyKey) continue
      const e = r.billEntry
      if (!e) {
        lines.push({ date, text: `${r.c.name}（先方データ未入力）`, amount: 0 })
        continue
      }
      const before = lines.length
      for (const it of r.c.items) if (e.qty[it.id]) lines.push({ date, text: `${r.c.name} ${it.name}　${e.qty[it.id].toLocaleString()}${it.unit} × @${it.billUnit.toLocaleString()}`, amount: e.qty[it.id] * it.billUnit })
      if (e.adjust) lines.push({ date, text: `${r.c.name} 調整${e.note ? `（${e.note}）` : ''}`, amount: e.adjust })
      if (lines.length === before) lines.push({ date, text: r.c.name, amount: 0 })
    } else {
      for (const d of r.drivers) {
        if (d.payee?.key !== partyKey) continue
        date = rangeOf(d.driverId)
        const who = partyKey.startsWith('company:') ? ` ／ ${db.drivers.find((x) => x.id === d.driverId)?.displayName ?? ''}` : ''
        const e = d.entry
        if (!e) {
          lines.push({ date, text: `${r.c.name}（配送表未入力・稼働${d.days}日）${who}`, amount: 0 })
          continue
        }
        for (const it of r.c.items) {
          const u = itemPayUnit(db, it, d.driverId)
          if (e.qty[it.id]) lines.push({ date, text: `${r.c.name} ${it.name}　${e.qty[it.id].toLocaleString()}${it.unit} × @${u.toLocaleString()}（稼働${d.days}日）${who}`, amount: e.qty[it.id] * u })
        }
        if (e.adjust) lines.push({ date, text: `${r.c.name} 調整${e.note ? `（${e.note}）` : ''}${who}`, amount: e.adjust })
        if (entryPay(db, r.c, e, d.driverId) === 0 && !e.adjust) lines.push({ date, text: `${r.c.name}（稼働${d.days}日）${who}`, amount: 0 })
      }
    }
  }
  return lines
}

/** 受注案件一覧上の合計（金額＋立替金。月末集計案件の実績も含む） */
export const partyTotal = (db: DB, month: string, kind: BillingDoc['kind'], partyKey: string) =>
  partyJobs(db, month, kind, partyKey).reduce((s, j) => s + (kind === 'invoice' ? j.billAmount : j.payAmount) + (j.advance ?? 0), 0) +
  monthlyLines(db, month, kind, partyKey).reduce((s, l) => s + l.amount, 0)

/**
 * 受注案件一覧（その月の案件）から帳票を作る。
 * 固定業務・定期案件（同じシリーズで金額が同じもの）は「期間・回数 × 単価」の1行にまとめる。
 */
/** 帳票の宛名（請求先・ドライバー管理の登録内容から求める。帳票では編集しない） */
export function recipientOf(db: DB, kind: BillingDoc['kind'], partyKey: string) {
  let to = { name: '', honorific: '御中', zip: '', address: '' }
  if (kind === 'invoice') {
    const c = db.clients.find((x) => `client:${x.id}` === partyKey)
    if (c) to = { name: c.officialName || c.name, honorific: c.honorific || '御中', zip: c.zip ?? '', address: c.address ?? '' }
  } else {
    // 支払先は担当者から求める（月末集計案件だけの支払先もあるので、ドライバー一覧から探す）
    const d = db.drivers.find((x) => payeeOf(db, x.id)?.key === partyKey)
    const p = d ? payeeOf(db, d.id) : null
    if (p) to = { name: p.officialName ?? p.short, honorific: p.honorific ?? '様', zip: p.zip ?? '', address: p.address ?? '' }
  }
  return to
}
/** 帳票に、いま登録されている宛名を入れる */
export const withRecipient = (db: DB, doc: BillingDoc): BillingDoc => {
  const to = recipientOf(db, doc.kind, doc.partyKey)
  return { ...doc, toName: to.name, honorific: to.honorific, toZip: to.zip, toAddress: to.address }
}

export function buildDoc(db: DB, month: string, kind: BillingDoc['kind'], partyKey: string, number: string): BillingDoc {
  const jobs = partyJobs(db, month, kind, partyKey)
  const to = recipientOf(db, kind, partyKey)
  const amountOf = (j: Job) => (kind === 'invoice' ? j.billAmount : j.payAmount)
  // 会社あての支払明細は、どのドライバーの分か分かるように名前を付ける
  const whoOf = (j: Job) => (kind === 'payment' && partyKey.startsWith('company:') ? ` ／ ${db.drivers.find((d) => d.id === j.driverId)?.displayName ?? ''}` : '')

  const unitOf = (j: Job) => (j.piece ? (kind === 'invoice' ? j.piece.billUnit : j.piece.payUnit) : 0)

  // まとめる単位：繰り返しの案件は同じシリーズ・同じ内容・同じ金額（個配は同じ単価）ごと
  // 請求が定額の複数台案件は、請求書では1台目の行だけにする（他の車両は0円なので出さない）
  const caseSize = (j: Job) => db.jobs.filter((x) => x.groupId === j.groupId).length
  const isRep = (j: Job) => db.jobs.filter((x) => x.groupId === j.groupId).every((x) => (x.groupIndex ?? 0) >= (j.groupIndex ?? 0))
  const caseText = (j: Job) => (kind === 'invoice' && j.billPerCase && j.groupId ? `（${caseSize(j)}台・定額）` : '')
  const groups = new Map<string, Job[]>()
  for (const j of jobs.filter((x) => !(kind === 'invoice' && x.billPerCase && x.groupId && !isRep(x)))) {
    const price = j.piece ? `p${unitOf(j)}${j.piece.unit}` : amountOf(j)
    const key = j.seriesId ? `s:${j.seriesId}:${price}:${whoOf(j)}:${routeText(j)}` : `j:${j.id}`
    groups.set(key, [...(groups.get(key) ?? []), j])
  }
  const lines: DocLine[] = [...groups.values()].map((g) => {
    const j = g[0]
    const km = g.reduce((s, x) => s + (x.distance ?? 0), 0)
    const advance = g.reduce((s, x) => s + (x.advance ?? 0), 0)
    const amount = g.reduce((s, x) => s + amountOf(x), 0)
    const kmText = km ? `（${g.length > 1 ? '計' : ''}${km.toLocaleString()}km）` : ''
    // 複数日の案件は最終日まで（例：12/15〜12/17）
    const date = g.length === 1 ? ((j.days ?? 1) > 1 ? `${md(j.date)}〜${md(jobEnd(j))}` : md(j.date)) : `${md(j.date)}〜${md(jobEnd(g[g.length - 1]))}`
    if (j.piece) {
      const qty = g.reduce((s, x) => s + (x.piece?.qty ?? 0), 0)
      const worked = g.filter((x) => (x.piece?.qty ?? 0) > 0).length // 数量が入っている日だけ数える
      const days = g.length > 1 ? `${worked}日 計` : ''
      return { date, text: `${routeText(j)}　${days}${pieceText({ ...j.piece, qty }, unitOf(j))}${kmText}${whoOf(j)}`, advance, amount }
    }
    if (g.length === 1) return { date, text: `${routeText(j)}${caseText(j)}${kmText}${whoOf(j)}`, advance, amount }
    return { date, text: `${routeText(j)}${caseText(j)}　${g.length}回 × @${amountOf(j).toLocaleString()}${kmText}${whoOf(j)}`, advance, amount }
  })
  lines.unshift(...monthlyLines(db, month, kind, partyKey))
  return {
    id: uid(),
    month,
    kind,
    partyKey,
    toName: to.name,
    honorific: to.honorific,
    toZip: to.zip,
    toAddress: to.address,
    number,
    issueDate: monthDays(`${month}-01`).at(-1)!,
    lines,
    note: kind === 'invoice' ? 'お振込期限：翌月末日\n恐れ入りますが、振込手数料は貴社にてご負担ください。' : 'お支払予定日：翌月末日',
    edited: false,
    sourceTotal: partyTotal(db, month, kind, partyKey),
    sendStatus: '未送付',
  }
}

const md = (s: string) => `${+s.slice(5, 7)}/${+s.slice(8, 10)}`

/** 合計。立替金は税込の実費なので消費税の対象外として最後に足す */
export const docTotals = (doc: BillingDoc, taxRate: number) => {
  const subtotal = doc.lines.reduce((s, l) => s + (l.amount || 0), 0)
  const tax = doc.noTax ? 0 : Math.floor((subtotal * taxRate) / 100)
  const advance = doc.lines.reduce((s, l) => s + (l.advance || 0), 0)
  return { subtotal, tax, advance, total: subtotal + tax + advance }
}

const TITLE = { invoice: '請求書', payment: '支払明細書' }
export const SEND_STATUSES: SendStatus[] = ['未送付', '送付済み', '保留']

/** 帳票の日付欄：手入力（自由な書き方）と、📅 からカレンダーで選ぶ、の両方ができる */
function DateCell({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const picker = useRef<HTMLInputElement>(null)
  const open = () => {
    const el = picker.current
    if (!el) return
    try {
      el.showPicker()
    } catch {
      el.focus()
      el.click()
    }
  }
  return (
    <div className="date-cell">
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder="11/2" />
      <button type="button" className="cal-btn no-print" title="カレンダーから選ぶ" onClick={open}>📅</button>
      <input ref={picker} type="date" className="hidden-date" tabIndex={-1} onChange={(e) => e.target.value && onChange(md(e.target.value))} />
    </div>
  )
}
const ymdJa = (s: string) => (s ? `${s.slice(0, 4)}年${+s.slice(5, 7)}月${+s.slice(8, 10)}日` : '')

/**
 * 帳票の編集画面。A4の見た目のまま直接書き換えられ、「印刷・PDF保存」でPDFにできる。
 * 印刷時は画面の他の部分を隠して帳票だけを出す（styles.css の body.doc-open）。
 */
export default function DocEditor({ doc, settings, onChange, onRegenerate, onClose }: {
  doc: BillingDoc
  settings: Settings
  onChange: (doc: BillingDoc) => void
  onRegenerate: () => void
  onClose: () => void
}) {
  useEffect(() => {
    document.body.classList.add('doc-open')
    return () => document.body.classList.remove('doc-open')
  }, [])
  const set = <K extends keyof BillingDoc>(k: K, v: BillingDoc[K]) => onChange({ ...doc, [k]: v, edited: true })
  const setLine = (i: number, patch: Partial<DocLine>) => set('lines', doc.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)))
  const { subtotal, tax, advance, total } = docTotals(doc, settings.taxRate)
  const isInvoice = doc.kind === 'invoice'
  const fileName = `${TITLE[doc.kind]}_${doc.month}_${doc.toName}`

  const exportExcel = () => {
    const aoa: (string | number)[][] = [
      [TITLE[doc.kind]],
      [`${doc.toName} ${doc.honorific}`, '', `No. ${doc.number}`],
      [doc.toAddress, '', `発行日 ${ymdJa(doc.issueDate)}`],
      [],
      ['日付', '内容', '立替金（税込）', '金額（税抜）'],
      ...doc.lines.map((l) => [l.date, l.text, l.advance || '', l.amount]),
      [],
      ['', '小計（税抜）', '', subtotal],
      ['', doc.noTax ? '消費税' : `消費税（${settings.taxRate}%）`, '', tax],
      ['', '立替金（税込）', '', advance],
      ['', '合計', '', total],
      [],
      ['備考', doc.note],
    ]
    const ws = XLSX.utils.aoa_to_sheet(aoa)
    ws['!cols'] = [{ wch: 16 }, { wch: 50 }, { wch: 14 }, { wch: 14 }]
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, TITLE[doc.kind])
    XLSX.writeFile(wb, `${fileName}.xlsx`)
  }
  const print = () => {
    ;(document.activeElement as HTMLElement | null)?.blur() // 入力中の枠を印刷しない
    const prev = document.title
    document.title = fileName // PDF保存時のファイル名になる
    window.print()
    document.title = prev
  }

  return createPortal(
    <div className="doc-overlay">
      <div className="doc-toolbar">
        <button className="ghost" onClick={onClose}>← 閉じる</button>
        <b>{TITLE[doc.kind]}：{doc.toName}</b>
        {doc.updatedBy && <span className="small muted">最終更新：{stampText(doc)}</span>}
        <span className="spacer" />
        <label className="inline small">
          送付状況
          <select value={doc.sendStatus ?? '未送付'} onChange={(e) => {
            const v = e.target.value as SendStatus
            onChange({ ...doc, sendStatus: v, sentAt: v === '送付済み' ? today() : doc.sentAt })
          }}>
            {SEND_STATUSES.map((x) => <option key={x}>{x}</option>)}
          </select>
        </label>
        <label className="inline small"><input type="checkbox" checked={!!doc.noTax} onChange={(e) => set('noTax', e.target.checked)} />消費税なし</label>
        <button className="ghost" onClick={() => { if (confirm('受注案件一覧の内容から作り直しますか？\nこの帳票で編集した内容は消えます。')) onRegenerate() }}>受注案件一覧から作り直す</button>
        <button className="secondary" onClick={exportExcel}>Excel出力</button>
        <button onClick={print}>印刷・PDF保存</button>
      </div>
      <p className="doc-hint">白い用紙の部分は、クリックするとそのまま書き換えられます（自動で保存されます）。PDFにするには「印刷・PDF保存」を押し、印刷先で「PDFに保存」を選んでください。</p>

      <div className="doc-sheet">
        <h1 className="doc-title">{TITLE[doc.kind]}</h1>
        <div className="doc-meta">
          <div>No. <input value={doc.number} onChange={(e) => set('number', e.target.value)} /></div>
          <div>発行日 <input className="no-print" type="date" value={doc.issueDate} onChange={(e) => set('issueDate', e.target.value)} /><span className="print-only">{ymdJa(doc.issueDate)}</span></div>
        </div>
        <div className="doc-parties">
          <div className="doc-to">
            {/* 宛名は帳票では変えない（請求先・ドライバー管理の登録内容をそのまま使う） */}
            <div className="doc-to-fixed" title={`宛名は「${isInvoice ? '請求先' : 'ドライバー管理'}」の画面で変更します`}>
              <div className="doc-zip">{doc.toZip && `〒${doc.toZip}`}</div>
              <div className="doc-addr">{doc.toAddress}</div>
              <div className="doc-toname">
                <span className="doc-name">{doc.toName}</span>
                <span className="doc-hon">{doc.honorific}</span>
              </div>
            </div>
            <p className="doc-to-hint no-print">宛名（会社名・敬称・住所）は帳票では変えられません。<a href={isInvoice ? '#clients' : '#drivers'}>「{isInvoice ? '請求先' : 'ドライバー管理'}」の画面</a>で変更すると、ここにも反映されます。</p>
            <p>{isInvoice ? '下記のとおりご請求申し上げます。' : '下記のとおりお支払いいたします。'}</p>
            <div className="doc-total-box">
              <span>{isInvoice ? 'ご請求金額' : 'お支払金額'}（税込）</span>
              <b>{yen(total)}</b>
            </div>
          </div>
          <div className="doc-from">
            <b>{settings.companyName}</b>
            <div>〒{settings.zip}</div>
            <div>{settings.address}</div>
            <div>TEL {settings.tel}</div>
            {settings.invoiceNo && <div>登録番号 {settings.invoiceNo}</div>}
          </div>
        </div>

        <table className="doc-lines">
          <thead><tr><th className="c-date">日付</th><th>内容</th><th className="c-amt">立替金（税込）</th><th className="c-amt">金額（税抜）</th><th className="no-print c-del"></th></tr></thead>
          <tbody>
            {doc.lines.map((l, i) => (
              <tr key={i}>
                <td><DateCell value={l.date} onChange={(v) => setLine(i, { date: v })} /></td>
                <td>
                  {/* 長い内容も折り返して全部見えるように（印刷は下の文字で出す） */}
                  <textarea className="line-text no-print" rows={1} value={l.text} onChange={(e) => setLine(i, { text: e.target.value.replace(/\n/g, ' ') })} />
                  <span className="print-only line-text-print">{l.text}</span>
                </td>
                <td>
                  <NumInput className="amt no-print" value={l.advance || ''} onChange={(e) => setLine(i, { advance: +e.target.value })} />
                  <span className="print-only amt">{l.advance ? l.advance.toLocaleString() : ''}</span>
                </td>
                <td>
                  <NumInput className="amt no-print" value={l.amount} onChange={(e) => setLine(i, { amount: +e.target.value })} />
                  <span className="print-only amt">{l.amount.toLocaleString()}</span>
                </td>
                <td className="no-print"><button className="ghost small" title="この行を削除" onClick={() => set('lines', doc.lines.filter((_, j) => j !== i))}>×</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <button className="link no-print" onClick={() => set('lines', [...doc.lines, { date: '', text: '', advance: 0, amount: 0 }])}>＋ 行を追加（待機料・値引き・立替金など）</button>

        <table className="doc-sum">
          <tbody>
            <tr><th>小計（税抜）</th><td>{yen(subtotal)}</td></tr>
            <tr><th>{doc.noTax ? '消費税' : `消費税（${settings.taxRate}%）`}</th><td>{yen(tax)}</td></tr>
            {advance > 0 && <tr><th>立替金（税込・非課税）</th><td>{yen(advance)}</td></tr>}
            <tr className="grand"><th>合計</th><td>{yen(total)}</td></tr>
          </tbody>
        </table>

        {isInvoice && settings.bank && (
          <div className="doc-bank"><b>お振込先</b>　{settings.bank}</div>
        )}
        <div className="doc-note">
          <b>備考</b>
          <textarea rows={3} value={doc.note} onChange={(e) => set('note', e.target.value)} />
        </div>
      </div>
    </div>,
    document.body,
  )
}
