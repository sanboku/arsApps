import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { NumInput } from '../components'
import { Ic } from '../icons'
import * as XLSX from 'xlsx'
import { addDays, findProduct, itemName, productPrice, entryPay, itemPayUnit, stampText, jobEnd, monthDays, monthlyRows, payeeOf, routeText, today, uid } from '../store'
import type { BillingDoc, DB, DocLine, Job, Product, SendStatus, Settings } from '../types'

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
      for (const it of r.c.items) if (e.qty[it.id]) lines.push({ date, text: `${r.c.name} ${it.name}`, qty: e.qty[it.id], unit: it.unit, price: it.billUnit, amount: e.qty[it.id] * it.billUnit })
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
          if (e.qty[it.id]) lines.push({ date, text: `${r.c.name} ${it.name}（稼働${d.days}日）${who}`, qty: e.qty[it.id], unit: it.unit, price: u, amount: e.qty[it.id] * u })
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
  if (doc.partyKey.startsWith('retail:')) {
    // 雑貨の請求先
    const c = db.retailClients.find((x) => `retail:${x.id}` === doc.partyKey)
    return c ? { ...doc, toName: c.officialName || c.name, honorific: c.honorific || '御中', toZip: c.zip ?? '', toAddress: c.address ?? '' } : doc
  }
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
    // 距離は1件だけの案件に付ける（定期案件など、まとめた行には合計距離を書かない）
    const kmText = km && g.length === 1 ? `（${km.toLocaleString()}km）` : ''
    // 複数日の案件は最終日まで（例：12/15〜12/17）
    const date = g.length === 1 ? ((j.days ?? 1) > 1 ? `${md(j.date)}〜${md(jobEnd(j))}` : md(j.date)) : `${md(j.date)}〜${md(jobEnd(g[g.length - 1]))}`
    if (j.piece) {
      const qty = g.reduce((s, x) => s + (x.piece?.qty ?? 0), 0)
      const worked = g.filter((x) => (x.piece?.qty ?? 0) > 0).length // 数量が入っている日だけ数える
      const days = g.length > 1 ? `（${worked}日稼働）` : ''
      return { date, text: `${routeText(j)}${days}${kmText}${whoOf(j)}`, qty, unit: j.piece.unit, price: unitOf(j), advance, amount }
    }
    if (g.length === 1) return { date, text: `${routeText(j)}${caseText(j)}${kmText}${whoOf(j)}`, qty: 1, unit: '件', price: amount, advance, amount }
    return { date, text: `${routeText(j)}${caseText(j)}${kmText}${whoOf(j)}`, qty: g.length, unit: '回', price: amountOf(j), advance, amount }
  })
  lines.unshift(...monthlyLines(db, month, kind, partyKey))
  // 請求書：宛先の請求先の名前は摘要に書かない（例：A物流あての請求書で「A物流 定期便」→「定期便」）
  if (kind === 'invoice') {
    const c = db.clients.find((x) => `client:${x.id}` === partyKey)
    const names = [c?.officialName, c?.name].filter((n): n is string => !!n).sort((a, b) => b.length - a.length)
    for (const l of lines) {
      for (const n of names) {
        if (l.text.startsWith(n)) {
          const rest = l.text.slice(n.length).replace(/^[\s　・:：]+/, '')
          if (rest) l.text = rest
          break
        }
      }
    }
  }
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
    dueDate: defaultDue(month),
    note: kind === 'invoice' ? '恐れ入りますが、振込手数料は貴社にてご負担ください。' : '',
    edited: false,
    sourceTotal: partyTotal(db, month, kind, partyKey),
    sendStatus: '未送付',
  }
}

/** 次の帳票番号（例：202612-S004）。その月・種類の番号の最大＋1 */
export function nextDocNumber(db: DB, month: string, kind: BillingDoc['kind']) {
  return nextNumber(db.docs, month, kind === 'invoice' ? 'S' : 'P')
}
/** 帳票番号の続き番号（docs の中で「YYYYMM-記号」から始まる番号の最大＋1） */
export function nextNumber(docs: BillingDoc[], month: string, mark: string) {
  const prefix = `${month.replace('-', '')}-${mark}`
  const max = docs.filter((d) => d.number.startsWith(prefix)).reduce((m, d) => Math.max(m, parseInt(d.number.slice(prefix.length), 10) || 0), 0)
  return `${prefix}${String(max + 1).padStart(3, '0')}`
}
/**
 * 帳票の複製。中身（明細・備考など）はそのままで、新規作成した帳票として扱う（受注案件一覧とは連動しない）。
 * 番号は複製先の月の続き番号、月を変えたときは請求日・入金期日もその月に合わせる。
 */
export function duplicateDoc(db: DB, src: BillingDoc, month: string, partyKey: string): BillingDoc {
  const sameMonth = month === src.month
  return {
    ...src,
    id: uid(),
    month,
    partyKey,
    number: nextDocNumber(db, month, src.kind),
    issueDate: sameMonth ? src.issueDate : monthDays(`${month}-01`).at(-1)!,
    dueDate: sameMonth ? src.dueDate : defaultDue(month),
    lines: src.lines.map((l) => ({ ...l })),
    manual: true,
    sourceTotal: undefined,
    sendStatus: '未送付',
    sentAt: undefined,
    edited: true,
    updatedBy: undefined,
    updatedAt: undefined,
  }
}
/** 入金期日・お支払予定日の初期値（翌月末） */
export const defaultDue = (month: string) => monthDays(addDays(monthDays(`${month}-01`).at(-1)!, 1)).at(-1)!
/** 数量と単価が両方入っている行（金額は自動計算） */
const autoAmount = (l: DocLine) => l.qty !== undefined && l.price !== undefined
const numOrUndef = (v: string) => (v === '' ? undefined : +v)
const md = (s: string) => `${+s.slice(5, 7)}/${+s.slice(8, 10)}`

/**
 * 合計。消費税は税率ごと（標準／軽減）に対象額を合計してから計算する（1円未満切り捨て）。
 * 立替金は税込の実費なので消費税の対象外として最後に足す。
 */
export const docTotals = (doc: BillingDoc, taxRate: number, reducedRate = 8) => {
  const sum = (ls: DocLine[]) => ls.reduce((s, l) => s + (l.amount || 0), 0)
  const sub10 = sum(doc.lines.filter((l) => !l.reduced))
  const sub8 = sum(doc.lines.filter((l) => l.reduced))
  if (doc.taxIncluded) {
    // 税込の帳票（雑貨）：sub10・sub8 は税込の合計。消費税はその中に含まれる額（1円未満切り捨て）
    const tax10 = doc.noTax ? 0 : Math.floor((sub10 * taxRate) / (100 + taxRate))
    const tax8 = doc.noTax ? 0 : Math.floor((sub8 * reducedRate) / (100 + reducedRate))
    const tax = tax10 + tax8
    const advance = doc.lines.reduce((s, l) => s + (l.advance || 0), 0)
    return { subtotal: sub10 + sub8 - tax, sub10, sub8, tax10, tax8, tax, advance, advanceTax: 0, total: sub10 + sub8 + advance }
  }
  const subtotal = sub10 + sub8
  const tax10 = doc.noTax ? 0 : Math.floor((sub10 * taxRate) / 100)
  const tax8 = doc.noTax ? 0 : Math.floor((sub8 * reducedRate) / 100)
  const tax = tax10 + tax8
  const advance = doc.lines.reduce((s, l) => s + (l.advance || 0), 0)
  // 立替金（税込）に含まれる消費税（参考表示。合計には足さない）
  const advanceTax = Math.floor((advance * taxRate) / (100 + taxRate))
  return { subtotal, sub10, sub8, tax10, tax8, tax, advance, advanceTax, total: subtotal + tax + advance }
}

const TITLE = { invoice: '請求書', payment: '支払明細書' }
const MIN_ROWS = 8
/** 会社ロゴ（public/company-logo.png。差し替えるときは同じ名前で置き換える） */
export const LOGO_SRC = `${import.meta.env.BASE_URL}company-logo.png`
export const SEND_STATUSES: SendStatus[] = ['未送付', '送付済み', '保留']

/** 帳票の日付欄：手入力（自由な書き方）と、カレンダーのアイコンから選ぶ、の両方ができる */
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
      <button type="button" className="cal-btn no-print" title="カレンダーから選ぶ" onClick={open}><Ic name="calendar" size={14} /></button>
      <input ref={picker} type="date" className="hidden-date" tabIndex={-1} onChange={(e) => e.target.value && onChange(md(e.target.value))} />
    </div>
  )
}
const ymdSlash = (s: string) => (s ? s.replace(/-/g, '/') : '')
const ymdJa = (s: string) => (s ? `${s.slice(0, 4)}年${+s.slice(5, 7)}月${+s.slice(8, 10)}日` : '')

/**
 * 帳票の編集画面。A4の見た目のまま直接書き換えられ、「印刷・PDF保存」でPDFにできる。
 * 印刷時は画面の他の部分を隠して帳票だけを出す（styles.css の body.doc-open）。
 */
export default function DocEditor({ doc, settings, onChange, onRegenerate, onDuplicate, retail, onClose }: {
  doc: BillingDoc
  settings: Settings
  onChange: (doc: BillingDoc) => void
  onRegenerate?: () => void
  /** 雑貨の帳票：商品名を入れると価格・単位・税率を自動で入れる */
  retail?: { products: Product[]; clientId: string }
  onDuplicate?: () => void
  onClose: () => void
}) {
  useEffect(() => {
    document.body.classList.add('doc-open')
    return () => document.body.classList.remove('doc-open')
  }, [])
  const set = <K extends keyof BillingDoc>(k: K, v: BillingDoc[K]) => onChange({ ...doc, [k]: v, edited: true })
  /** 行の変更。数量と単価が両方入っていれば、金額は 数量×単価 で自動計算 */
  const setLine = (i: number, patch: Partial<DocLine>) =>
    set('lines', doc.lines.map((l, j) => {
      if (j !== i) return l
      const n = { ...l, ...patch }
      return autoAmount(n) ? { ...n, amount: Math.round(n.qty! * n.price!) } : n
    }))
  const reducedRate = settings.reducedTaxRate ?? 8
  const { subtotal, sub10, sub8, tax10, tax8, tax, advance, advanceTax, total } = docTotals(doc, settings.taxRate, reducedRate)
  // 軽減税率の行があるとき（雑貨は常に）、内訳を税率ごとに分けて出す
  const splitTax = !!retail || sub8 !== 0 || doc.lines.some((l) => l.reduced)
  /** 雑貨：品名が登録済みの商品（または「商品名（バリエーション）」）と同じになったら、価格・単位・税率を入れる（数量が空なら1） */
  const setItemName = (i: number, text: string) => {
    const hit = retail ? findProduct(retail.products, text) : undefined
    if (!hit) return setLine(i, { text })
    const l = doc.lines[i]
    setLine(i, { text, unit: hit.p.unit, price: productPrice(hit.p, retail!.clientId), reduced: hit.p.reduced, qty: l.qty ?? 1 })
  }
  /** 指定の位置に空の行を入れる */
  const insertLine = (at: number) => set('lines', [...doc.lines.slice(0, at), { date: '', text: '', advance: 0, amount: 0 }, ...doc.lines.slice(at)])
  const inc = !!doc.taxIncluded // 税込の帳票（雑貨）
  const tx = inc ? '税込' : '税抜'
  const isInvoice = doc.kind === 'invoice'
  const due = doc.dueDate ?? defaultDue(doc.month)
  // 明細の行が少ないときは空の行で埋めて、表の形をそろえる
  const blankRows = Math.max(0, MIN_ROWS - doc.lines.length)
  const fileName = `${TITLE[doc.kind]}_${doc.month}_${doc.toName}`

  const exportExcel = () => {
    const aoa: (string | number)[][] = [
      [TITLE[doc.kind]],
      [`${doc.toName} ${doc.honorific}`, '', `No. ${doc.number}`],
      [doc.toAddress, '', `${isInvoice ? '請求日' : '発行日'} ${ymdJa(doc.issueDate)}`],
      ['', '', `${isInvoice ? '入金期日' : 'お支払予定日'} ${ymdJa(due)}`],
      [],
      ['日付', retail ? '品名' : '摘要', '数量', '単位', inc ? '単価（税込）' : '単価', retail ? '税率' : '立替金（税込）', `金額（${tx}）`],
      ...doc.lines.map((l) => [l.date, l.text, l.qty ?? '', l.unit ?? '', l.price ?? '', retail ? `${l.reduced ? reducedRate : settings.taxRate}%` : l.advance || '', l.amount]),
      [],
      ['', '小計（税抜）', '', '', '', '', subtotal],
      ...(splitTax
        ? [['', `${settings.taxRate}%対象（${tx}）`, '', '', '', '', sub10], ['', `${inc ? 'うち' : ''}${settings.taxRate}%消費税`, '', '', '', '', tax10], ['', `${reducedRate}%対象（${tx}）`, '', '', '', '', sub8], ['', `${inc ? 'うち' : ''}${reducedRate}%消費税`, '', '', '', '', tax8]]
        : [['', doc.noTax ? '消費税' : `消費税（${settings.taxRate}%）`, '', '', '', '', tax]]),
      ['', '立替金（税込）', '', '', '', '', advance],
      ...(advance ? [['', `　うち消費税相当額（${settings.taxRate}%）`, '', '', '', '', advanceTax]] : []),
      ['', '合計', '', '', '', '', total],
      [],
      ['備考', doc.note],
    ]
    const ws = XLSX.utils.aoa_to_sheet(aoa)
    ws['!cols'] = [{ wch: 14 }, { wch: 44 }, { wch: 8 }, { wch: 6 }, { wch: 10 }, { wch: 14 }, { wch: 14 }]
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
        {onRegenerate && <button className="ghost" onClick={() => { if (confirm('受注案件一覧の内容から作り直しますか？\nこの帳票で編集した内容は消えます。')) onRegenerate() }}>受注案件一覧から作り直す</button>}
        {onDuplicate && <button className="ghost" onClick={onDuplicate} title="この帳票の中身をコピーして、新しい帳票を作ります">複製</button>}
        <button className="secondary" onClick={exportExcel}>Excel出力</button>
        <button onClick={print}>印刷・PDF保存</button>
      </div>
      <p className="doc-hint">白い用紙の部分は、クリックするとそのまま書き換えられます（自動で保存されます）。PDFにするには「印刷・PDF保存」を押し、印刷先で「PDFに保存」を選んでください。</p>

      <div className="doc-sheet">
        <div className="doc-head">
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
            <p className="doc-to-hint no-print">宛名は帳票では変えられません。<a href={retail ? '#retailClients' : isInvoice ? '#clients' : doc.partyKey.startsWith('company:') ? '#companies' : '#drivers'}>「{retail ? '雑貨 › 請求先管理' : isInvoice ? '請求先' : doc.partyKey.startsWith('company:') ? '委託業者登録' : 'ドライバー情報'}」の画面</a>で変更すると、ここにも反映されます。</p>
          </div>
          {/* 自社の情報（左）とロゴ（右）を横に並べる */}
          <div className="doc-from">
            <div className="doc-from-info">
              <b>{settings.companyName}</b>
              <div>〒{settings.zip}</div>
              <div>{settings.address}</div>
              <div>TEL {settings.tel}</div>
            </div>
            <img className="doc-logo" src={LOGO_SRC} alt="" />
          </div>
        </div>

        <h1 className="doc-title">{isInvoice ? '御請求書' : '支払明細書'}</h1>

        <div className="doc-sub">
          <p className="doc-lead">{isInvoice ? '下記の通りご請求申し上げます。' : '下記の通りお支払いいたします。'}</p>
          <table className="doc-kv">
            <tbody>
              <tr>
                <th>{isInvoice ? '請求日' : '発行日'}</th>
                <td><input className="no-print" type="date" value={doc.issueDate} onChange={(e) => set('issueDate', e.target.value)} /><span className="print-only">{ymdSlash(doc.issueDate)}</span></td>
              </tr>
              <tr><th>{isInvoice ? '請求書番号' : '明細番号'}</th><td><input value={doc.number} onChange={(e) => set('number', e.target.value)} /></td></tr>
              {settings.invoiceNo && <tr><th>登録番号</th><td>{settings.invoiceNo}</td></tr>}
            </tbody>
          </table>
        </div>

        <div className="doc-boxes">
          <table className="doc-box">
            <thead>
              <tr><th>小計{inc && '（税抜）'}</th><th>消費税</th>{advance > 0 && <th>立替金</th>}<th>{isInvoice ? '請求金額' : 'お支払金額'}</th></tr>
            </thead>
            <tbody>
              <tr>
                <td>{subtotal.toLocaleString()}円</td>
                <td>{tax.toLocaleString()}円</td>
                {advance > 0 && <td>{advance.toLocaleString()}円<div className="doc-incl">（うち税 {advanceTax.toLocaleString()}円）</div></td>}
                <td className="grand">{total.toLocaleString()}円</td>
              </tr>
            </tbody>
          </table>
          <table className={`doc-box ${isInvoice ? '' : 'due-only'}`}>
            <thead><tr><th>{isInvoice ? '入金期日' : 'お支払予定日'}</th>{isInvoice && <th>振込先</th>}</tr></thead>
            <tbody>
              <tr>
                <td className="nowrap">
                  <input className="no-print" type="date" value={due} onChange={(e) => set('dueDate', e.target.value)} />
                  <span className="print-only">{ymdSlash(due)}</span>
                </td>
                {isInvoice && <td className="doc-bank">{settings.bank || <span className="muted no-print">（自社情報の「振込先」を入力してください）</span>}</td>}
              </tr>
            </tbody>
          </table>
        </div>

        <table className="doc-lines">
          <thead><tr><th className="c-date">日付</th><th>{retail ? '品名' : '摘要'}</th><th className="c-qty">数量</th><th className="c-unit">単位</th><th className="c-price">単価{inc && '（税込）'}</th>{retail ? <th className="c-tax">税率</th> : <th className="c-amt">立替金（税込）</th>}<th className="c-amt">金額（{tx}）</th><th className="no-print c-del"></th></tr></thead>
          <tbody>
            {doc.lines.map((l, i) => (
              <tr key={i}>
                <td><DateCell value={l.date} onChange={(v) => setLine(i, { date: v })} /></td>
                <td>
                  {/* 長い内容も折り返して全部見えるように（印刷は下の文字で出す） */}
                  {retail ? (
                    <input className="no-print" list="doc-products" value={l.text} placeholder="商品名を入れると価格が入ります" onChange={(e) => setItemName(i, e.target.value)} />
                  ) : (
                    <textarea className="line-text no-print" rows={1} value={l.text} onChange={(e) => setLine(i, { text: e.target.value.replace(/\n/g, ' ') })} />
                  )}
                  <span className="print-only line-text-print">{l.text}</span>
                </td>
                <td>
                  <NumInput className="amt no-print" value={l.qty ?? ''} onChange={(e) => setLine(i, { qty: numOrUndef(e.target.value) })} />
                  <span className="print-only amt">{l.qty !== undefined ? l.qty.toLocaleString() : ''}</span>
                </td>
                <td className="c-unit">
                  <input className="no-print unit-input" value={l.unit ?? ''} onChange={(e) => setLine(i, { unit: e.target.value || undefined })} />
                  <span className="print-only">{l.unit ?? ''}</span>
                </td>
                <td>
                  <NumInput className="amt no-print" value={l.price ?? ''} onChange={(e) => setLine(i, { price: numOrUndef(e.target.value) })} />
                  <span className="print-only amt">{l.price !== undefined ? l.price.toLocaleString() : ''}</span>
                </td>
                {retail ? (
                  <td className="c-tax">
                    <select className="no-print" value={l.reduced ? 'r' : 's'} onChange={(e) => setLine(i, { reduced: e.target.value === 'r' || undefined })}>
                      <option value="s">{settings.taxRate}%</option>
                      <option value="r">{reducedRate}%※</option>
                    </select>
                    <span className="print-only">{l.reduced ? `${reducedRate}%※` : `${settings.taxRate}%`}</span>
                  </td>
                ) : (
                  <td>
                    <NumInput className="amt no-print" value={l.advance || ''} onChange={(e) => setLine(i, { advance: +e.target.value })} />
                    <span className="print-only amt">{l.advance ? l.advance.toLocaleString() : ''}</span>
                  </td>
                )}
                <td>
                  <NumInput className="amt no-print" value={l.amount} disabled={autoAmount(l)} title={autoAmount(l) ? '数量×単価で自動計算されます（直接入れるときは数量か単価を空欄に）' : undefined} onChange={(e) => setLine(i, { amount: +e.target.value })} />
                  <span className="print-only amt">{l.amount.toLocaleString()}</span>
                </td>
                <td className="no-print row-btns">
                  <button className="ghost small add-line" title="この行の下に行を追加" aria-label="この行の下に行を追加" onClick={() => insertLine(i + 1)}>＋</button>
                  <button className="ghost small" title="この行を削除" aria-label="この行を削除" onClick={() => set('lines', doc.lines.filter((_, j) => j !== i))}>×</button>
                </td>
              </tr>
            ))}
            {Array.from({ length: blankRows }, (_, i) => (
              <tr key={`blank-${i}`} className="blank">
                <td /><td /><td /><td /><td /><td /><td />
                {/* 明細が1行もないときは、最初の空の行から追加できるように */}
                <td className="no-print row-btns">{i === 0 && doc.lines.length === 0 && <button className="ghost small add-line" title="行を追加" aria-label="行を追加" onClick={() => insertLine(0)}>＋</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="doc-row-hint no-print">各行の右の「＋」でその下に行を追加、「×」で削除します{retail ? '' : '（待機料・値引き・立替金などの行も追加できます）'}。</p>
        {retail && (
          <datalist id="doc-products">
            {retail.products.flatMap((p) => {
              const pr = productPrice(p, retail.clientId)
              const label = `${pr !== undefined ? `${pr.toLocaleString()}円（税込）` : '価格未設定'}／${p.unit}${p.reduced ? '（軽減税率）' : ''}`
              // バリエーションがある商品は「商品名（バリエーション）」を候補に並べる
              const names = p.variants?.length ? p.variants.map((v) => itemName(p, v)) : [p.name]
              return names.map((n) => <option key={`${p.id}-${n}`} value={n}>{label}</option>)
            })}
          </datalist>
        )}
        {splitTax && doc.lines.some((l) => l.reduced) && <p className="doc-reduced-note">※印は軽減税率（{reducedRate}%）対象です。</p>}

        <div className="doc-end">
          <table className="doc-breakdown">
            <tbody>
              {splitTax && !doc.noTax ? (
                <>
                  <tr><th rowSpan={4}>内訳</th><td>{settings.taxRate}%対象（{tx}）</td><td className="r">{sub10.toLocaleString()}円</td></tr>
                  <tr><td>{inc ? `うち${settings.taxRate}%消費税` : `${settings.taxRate}%消費税`}</td><td className="r">{tax10.toLocaleString()}円</td></tr>
                  <tr><td>{reducedRate}%対象（{tx}）※</td><td className="r">{sub8.toLocaleString()}円</td></tr>
                  <tr><td>{inc ? `うち${reducedRate}%消費税` : `${reducedRate}%消費税`}</td><td className="r">{tax8.toLocaleString()}円</td></tr>
                </>
              ) : (
                <>
                  <tr><th rowSpan={2}>内訳</th><td>{doc.noTax ? '消費税の対象外' : `${settings.taxRate}%対象（税抜）`}</td><td className="r">{subtotal.toLocaleString()}円</td></tr>
                  <tr><td>{doc.noTax ? '消費税' : `${settings.taxRate}%消費税`}</td><td className="r">{tax.toLocaleString()}円</td></tr>
                </>
              )}
              {advance > 0 && (
                <>
                  <tr><th rowSpan={2}>立替金</th><td>税込（実費）</td><td className="r">{advance.toLocaleString()}円</td></tr>
                  <tr className="sub"><td>うち消費税相当額（{settings.taxRate}%）</td><td className="r">{advanceTax.toLocaleString()}円</td></tr>
                </>
              )}
              <tr className="grand"><th colSpan={2}>合計</th><td className="r">{total.toLocaleString()}円</td></tr>
            </tbody>
          </table>
          <div className={`doc-note ${doc.note.trim() ? "" : "empty"}`}>
            <div className="doc-note-head">備考</div>
            <textarea className="no-print" rows={1} value={doc.note} placeholder="（空欄のときは印刷されません）" onChange={(e) => set('note', e.target.value)} />
            <div className="print-only doc-note-print">{doc.note}</div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
