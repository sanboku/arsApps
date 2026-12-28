import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Info, NumInput } from '../components'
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
/** 帳票に書くドライバー名：フルネームで、姓と名の間のスペースは詰める */
export const driverFullName = (db: DB, id: string | null | undefined) => {
  const d = db.drivers.find((x) => x.id === id)
  return d ? (d.fullName || d.displayName).replace(/[\s\u3000]+/g, '') : ''
}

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
        const who = partyKey.startsWith('company:') ? `／${driverFullName(db, d.driverId)}` : ''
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
  // 請求書と会社あての支払明細は、どのドライバーの分か分かるようにフルネーム（姓と名の間のスペースなし）を付ける
  const withWho = kind === 'invoice' || partyKey.startsWith('company:')
  const whoOf = (g: Job[]) => {
    // 定期案件・固定業務の行には付けない（会社あての支払明細は、どのドライバーの分か分かるように付ける）
    if (!withWho || (kind === 'invoice' && g[0].seriesId)) return ''
    // 請求が定額の複数台案件は、その案件の全車両のドライバーを書く
    const all = g.flatMap((x) => (kind === 'invoice' && x.billPerCase && x.groupId ? db.jobs.filter((y) => y.groupId === x.groupId).sort((a, b) => (a.groupIndex ?? 0) - (b.groupIndex ?? 0)) : [x]))
    const names = [...new Set(all.map((x) => driverFullName(db, x.driverId)).filter(Boolean))]
    return names.length ? `／${names.join('・')}` : ''
  }

  const unitOf = (j: Job) => (j.piece ? (kind === 'invoice' ? j.piece.billUnit : j.piece.payUnit) : 0)

  // まとめる単位：繰り返しの案件は同じシリーズ・同じ内容・同じ金額（個配は同じ単価）ごと
  // 請求が定額の複数台案件は、請求書では1台目の行だけにする（他の車両は0円なので出さない）
  const caseSize = (j: Job) => db.jobs.filter((x) => x.groupId === j.groupId).length
  const isRep = (j: Job) => db.jobs.filter((x) => x.groupId === j.groupId).every((x) => (x.groupIndex ?? 0) >= (j.groupIndex ?? 0))
  const caseText = (j: Job) => (kind === 'invoice' && j.billPerCase && j.groupId ? `（${caseSize(j)}台・定額）` : '')
  const groups = new Map<string, Job[]>()
  for (const j of jobs.filter((x) => !(kind === 'invoice' && x.billPerCase && x.groupId && !isRep(x)))) {
    const price = j.piece ? `p${unitOf(j)}${j.piece.unit}` : amountOf(j)
    // 会社あての支払明細は、ドライバーごとに分ける
    const who = kind === 'payment' && partyKey.startsWith('company:') ? j.driverId : ''
    const key = j.seriesId ? `s:${j.seriesId}:${price}:${who}:${routeText(j)}` : `j:${j.id}`
    groups.set(key, [...(groups.get(key) ?? []), j])
  }
  const lines: DocLine[] = [...groups.values()].map((g) => {
    const j = g[0]
    const km = g.reduce((s, x) => s + (x.distance ?? 0), 0)
    const advance = g.reduce((s, x) => s + (x.advance ?? 0), 0)
    const amount = g.reduce((s, x) => s + amountOf(x), 0)
    // 距離はスポットの案件だけに付ける（定期案件・固定業務には書かない）
    const kmText = km && !j.seriesId ? `（${km.toLocaleString()}km）` : ''
    // 複数日の案件は最終日まで（例：12/15〜12/17）
    const date = g.length === 1 ? ((j.days ?? 1) > 1 ? `${md(j.date)}〜${md(jobEnd(j))}` : md(j.date)) : `${md(j.date)}〜${md(jobEnd(g[g.length - 1]))}`
    if (j.piece) {
      const qty = g.reduce((s, x) => s + (x.piece?.qty ?? 0), 0)
      const worked = g.filter((x) => (x.piece?.qty ?? 0) > 0).length // 数量が入っている日だけ数える
      const days = g.length > 1 ? `（${worked}日稼働）` : ''
      return { date, text: `${routeText(j)}${days}${kmText}${whoOf(g)}`, qty, unit: j.piece.unit, price: unitOf(j), advance, amount }
    }
    // 1件だけの行：スポット（チャーター）は「1式」、繰り返しの案件の1回だけの行は「1件」
    if (g.length === 1) return { date, text: `${routeText(j)}${caseText(j)}${kmText}${whoOf(g)}`, qty: 1, unit: j.seriesId ? '件' : '式', price: amount, advance, amount }
    return { date, text: `${routeText(j)}${caseText(j)}${kmText}${whoOf(g)}`, qty: g.length, unit: '回', price: amountOf(j), advance, amount }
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
/** 件名の既定（例：12月分 配送料／12月分 商品代金） */
export const defaultSubject = (doc: Pick<BillingDoc, 'month' | 'kind' | 'taxIncluded'>) =>
  `${+doc.month.slice(5, 7)}月分 ${doc.taxIncluded ? '商品代金' : doc.kind === 'invoice' ? '配送料' : '業務委託料'}`
/** 帳票に出す件名（未設定なら既定、空なら出さない） */
export const subjectOf = (doc: BillingDoc) => doc.subject ?? defaultSubject(doc)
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
 * 帳票の画面。開くと概要（A4の見た目のまま、編集はできない）を表示し、
 * 「編集」で入力しやすい編集画面に切り替える（「保存」で確定、「キャンセル」で破棄）。
 * 印刷時は画面の他の部分を隠して帳票だけを出す（styles.css の body.doc-open）。
 */
export default function DocEditor({ doc, settings, onChange, onRegenerate, onDuplicate, retail, onClose, startEditing }: {
  doc: BillingDoc
  settings: Settings
  /** 保存（送付状況の変更・編集の保存） */
  onChange: (doc: BillingDoc) => void
  /** 受注案件一覧の内容から作り直した帳票を返す（編集画面の下書きに入る） */
  onRegenerate?: () => BillingDoc
  /** 雑貨の帳票：商品名を入れると価格・単位・税率を自動で入れる */
  retail?: { products: Product[]; clientId: string }
  onDuplicate?: () => void
  onClose: () => void
  /** 開いたらすぐ編集画面にする（新規作成・複製の直後） */
  startEditing?: boolean
}) {
  useEffect(() => {
    document.body.classList.add('doc-open')
    return () => document.body.classList.remove('doc-open')
  }, [])
  const [draft, setDraft] = useState<BillingDoc | null>(startEditing ? doc : null)
  const [pdfTip, setPdfTip] = useState(false)
  const isInvoice = doc.kind === 'invoice'
  const fileName = `${TITLE[doc.kind]}_${doc.month}_${doc.toName}`
  const reducedRate = settings.reducedTaxRate ?? 8
  const inc = !!doc.taxIncluded

  if (draft) {
    return createPortal(
      <DocEditForm
        draft={draft}
        setDraft={setDraft}
        original={doc}
        settings={settings}
        retail={retail}
        onRegenerate={onRegenerate}
        onSave={() => { onChange({ ...draft, edited: true }); setDraft(null) }}
        onCancel={() => {
          if (JSON.stringify(draft) !== JSON.stringify(doc) && !confirm('編集した内容を保存せずに戻りますか？')) return
          setDraft(null)
          if (startEditing && !doc.edited && !doc.lines.length) onClose()
        }}
      />,
      document.body,
    )
  }

  const exportExcel = () => {
    const { subtotal, sub10, sub8, tax10, tax8, tax, advance, advanceTax, total } = docTotals(doc, settings.taxRate, reducedRate)
    const splitTax = !!retail || sub8 !== 0 || doc.lines.some((l) => l.reduced)
    const tx = inc ? '税込' : '税抜'
    const due = doc.dueDate ?? defaultDue(doc.month)
    const aoa: (string | number)[][] = [
      [TITLE[doc.kind]],
      [`${doc.toName} ${doc.honorific}`, '', `No. ${doc.number}`],
      [doc.toAddress, '', `${isInvoice ? '請求日' : '発行日'} ${ymdJa(doc.issueDate)}`],
      ['', '', `${isInvoice ? '入金期日' : 'お支払予定日'} ${ymdJa(due)}`],
      ...(subjectOf(doc) ? [[`件名：${subjectOf(doc)}`]] : []),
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
    const prev = document.title
    document.title = fileName // PDF保存時のファイル名になる
    window.print()
    document.title = prev
  }
  /** PDF保存：ブラウザの印刷画面で「PDFに保存」を選ぶ（その案内を出してから印刷画面を開く） */
  const savePdf = () => {
    setPdfTip(true)
    setTimeout(print, 60)
  }

  return createPortal(
    <div className="doc-overlay">
      <div className="doc-toolbar">
        <button className="ghost" onClick={onClose}>← 一覧に戻る</button>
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
        <Info label="帳票の説明" align="right">
          <p>ここでは帳票の中身を確認できます（この画面では書き換えられません）。</p>
          <p>中身を直すときは「編集」を押します。編集画面で「保存」を押すと確定します。</p>
          <p>「PDF保存」を押すと印刷の画面が開くので、送信先（プリンター）で「PDFに保存」を選んでください。</p>
          <p>宛名は帳票では変えられません。<a href={retail ? '#retailClients' : isInvoice ? '#clients' : doc.partyKey.startsWith('company:') ? '#companies' : '#drivers'} onClick={onClose}>「{retail ? '雑貨 › 請求先管理' : isInvoice ? '請求先' : doc.partyKey.startsWith('company:') ? '委託業者登録' : 'ドライバー情報'}」の画面</a>で変更すると、ここにも反映されます。</p>
        </Info>
        <button className="ghost" onClick={exportExcel}>Excel出力</button>
        {onDuplicate && <button className="ghost" onClick={onDuplicate} title="この帳票の中身をコピーして、新しい帳票を作ります"><Ic name="copy" size={15} /> 複製</button>}
        <button className="ghost" onClick={savePdf}><Ic name="download" size={15} /> PDF保存</button>
        <button className="ghost" onClick={print}><Ic name="printer" size={15} /> 印刷</button>
        <button onClick={() => setDraft(doc)}><Ic name="edit" size={15} /> 編集</button>
      </div>
      {pdfTip && (
        <div className="doc-tip">
          印刷の画面で、送信先（プリンター）を<b>「PDFに保存」</b>にして「保存」を押してください。
          <button className="ghost small" onClick={() => setPdfTip(false)} aria-label="閉じる">×</button>
        </div>
      )}
      <DocSheet doc={doc} settings={settings} retail={!!retail} />
    </div>,
    document.body,
  )
}

/** 帳票の用紙（A4・表示と印刷用。書き換えはできない） */
function DocSheet({ doc, settings, retail }: { doc: BillingDoc; settings: Settings; retail: boolean }) {
  const reducedRate = settings.reducedTaxRate ?? 8
  const { subtotal, sub10, sub8, tax10, tax8, tax, advance, advanceTax, total } = docTotals(doc, settings.taxRate, reducedRate)
  const splitTax = retail || sub8 !== 0 || doc.lines.some((l) => l.reduced)
  const inc = !!doc.taxIncluded
  const tx = inc ? '税込' : '税抜'
  const isInvoice = doc.kind === 'invoice'
  const due = doc.dueDate ?? defaultDue(doc.month)
  const blankRows = Math.max(0, MIN_ROWS - doc.lines.length)
  const num = (v?: number) => (v !== undefined ? v.toLocaleString() : '')
  return (
    <div className="doc-sheet">
      <div className="doc-head">
        <div className="doc-to">
          <div className="doc-zip">{doc.toZip && `〒${doc.toZip}`}</div>
          <div className="doc-addr">{doc.toAddress}</div>
          <div className="doc-toname">
            <span className="doc-name">{doc.toName}</span>
            <span className="doc-hon">{doc.honorific}</span>
          </div>
        </div>
        {/* 自社の情報（左）とロゴ（右）を横に並べる */}
        <div className="doc-from">
          <div className="doc-from-info">
            <b>{settings.companyName}</b>
            <div>〒{settings.zip}</div>
            <div>{settings.address}</div>
            <div>TEL {settings.tel}</div>
          </div>
        </div>
      </div>

      {/* タイトルは中央、ロゴはその右（自社の情報の下）に大きめに */}
      <div className="doc-title-row">
        <span />
        <h1 className="doc-title">{isInvoice ? '御請求書' : '支払明細書'}</h1>
        <img className="doc-logo-lg" src={LOGO_SRC} alt="" />
      </div>

      <div className="doc-sub">
        <div className="doc-sub-left">
          {subjectOf(doc) && <p className="doc-subject"><span>件名</span>{subjectOf(doc)}</p>}
          <p className="doc-lead">{isInvoice ? '下記の通りご請求申し上げます。' : '下記の通りお支払いいたします。'}</p>
        </div>
        <table className="doc-kv">
          <tbody>
            <tr><th>{isInvoice ? '請求日' : '発行日'}</th><td>{ymdSlash(doc.issueDate)}</td></tr>
            <tr><th>{isInvoice ? '請求書番号' : '明細番号'}</th><td>{doc.number}</td></tr>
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
              <td className="nowrap">{ymdSlash(due)}</td>
              {isInvoice && <td className="doc-bank">{settings.bank || <span className="muted no-print">（自社情報の「振込先」を入力してください）</span>}</td>}
            </tr>
          </tbody>
        </table>
      </div>

      <table className="doc-lines">
        <thead><tr><th className="c-date">日付</th><th>{retail ? '品名' : '摘要'}</th><th className="c-qty">数量</th><th className="c-unit">単位</th><th className="c-price">単価{inc && '（税込）'}</th>{retail ? <th className="c-tax">税率</th> : <th className="c-adv">立替金（税込）</th>}<th className="c-amt">金額（{tx}）</th></tr></thead>
        <tbody>
          {doc.lines.map((l, i) => (
            <tr key={i}>
              <td>{l.date}</td>
              <td className="line-text-print">{l.text}</td>
              <td className="r">{num(l.qty)}</td>
              <td className="c-unit">{l.unit ?? ''}</td>
              <td className="r">{num(l.price)}</td>
              {retail ? <td className="c-tax">{l.reduced ? `${reducedRate}%※` : `${settings.taxRate}%`}</td> : <td className="r">{l.advance ? l.advance.toLocaleString() : ''}</td>}
              <td className="r">{l.amount.toLocaleString()}</td>
            </tr>
          ))}
          {Array.from({ length: blankRows }, (_, i) => (
            <tr key={`blank-${i}`} className="blank"><td /><td /><td /><td /><td /><td /><td /></tr>
          ))}
        </tbody>
      </table>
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
        {doc.note.trim() && (
          <div className="doc-note">
            <div className="doc-note-head">備考</div>
            <div className="doc-note-print">{doc.note}</div>
          </div>
        )}
      </div>
    </div>
  )
}

/** 帳票の編集画面（入力しやすいフォーム。「保存」で確定、「キャンセル」で破棄） */
function DocEditForm({ draft, setDraft, original, settings, retail, onRegenerate, onSave, onCancel }: {
  draft: BillingDoc
  setDraft: (d: BillingDoc) => void
  original: BillingDoc
  settings: Settings
  retail?: { products: Product[]; clientId: string }
  onRegenerate?: () => BillingDoc
  onSave: () => void
  onCancel: () => void
}) {
  const doc = draft
  const set = <K extends keyof BillingDoc>(k: K, v: BillingDoc[K]) => setDraft({ ...doc, [k]: v })
  /** 行の変更。数量と単価が両方入っていれば、金額は 数量×単価 で自動計算 */
  const setLine = (i: number, patch: Partial<DocLine>) =>
    set('lines', doc.lines.map((l, j) => {
      if (j !== i) return l
      const n = { ...l, ...patch }
      return autoAmount(n) ? { ...n, amount: Math.round(n.qty! * n.price!) } : n
    }))
  /** 雑貨：品名が登録済みの商品（または「商品名（バリエーション）」）と同じになったら、価格・単位・税率を入れる（数量が空なら1） */
  const setItemName = (i: number, text: string) => {
    const hit = retail ? findProduct(retail.products, text) : undefined
    if (!hit) return setLine(i, { text })
    const l = doc.lines[i]
    setLine(i, { text, unit: hit.p.unit, price: productPrice(hit.p, retail!.clientId), reduced: hit.p.reduced, qty: l.qty ?? 1 })
  }
  const insertLine = (at: number) => set('lines', [...doc.lines.slice(0, at), { date: '', text: '', advance: 0, amount: 0 }, ...doc.lines.slice(at)])
  const moveLine = (i: number, d: -1 | 1) => {
    const j = i + d
    if (j < 0 || j >= doc.lines.length) return
    const ls = [...doc.lines]
    ;[ls[i], ls[j]] = [ls[j], ls[i]]
    set('lines', ls)
  }
  const reducedRate = settings.reducedTaxRate ?? 8
  const { subtotal, tax, advance, total } = docTotals(doc, settings.taxRate, reducedRate)
  const inc = !!doc.taxIncluded
  const isInvoice = doc.kind === 'invoice'
  const due = doc.dueDate ?? defaultDue(doc.month)
  const dirty = JSON.stringify(draft) !== JSON.stringify(original)
  // 編集中に閉じる・再読み込みしようとしたら確認する
  useEffect(() => {
    if (!dirty) return
    const h = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [dirty])

  return (
    <div className="doc-overlay doc-editing">
      <div className="doc-toolbar">
        <button className="ghost" onClick={onCancel}>キャンセル</button>
        <b>{TITLE[doc.kind]}の編集：{doc.toName || '（宛先なし）'}</b>
        {dirty && <span className="small warn-text">未保存の変更があります</span>}
        <span className="spacer" />
        <Info label="編集の説明" align="right">
          <p>ここで直した内容は、「保存」を押すまで帳票に反映されません。「キャンセル」を押すと、直した内容は破棄されます。</p>
          <p>数量と単価の両方が入っている行は、金額が「数量×単価」で自動で計算されます（金額を直接入れるときは、数量か単価を空欄にします）。</p>
          {retail && <p>品名に登録済みの商品名を入れると、その請求先の価格（税込）・単位・税率が自動で入ります。</p>}
          <p>行の右の「↑」「↓」で順番を入れ替え、「＋」でその下に行を追加、「×」で削除します。</p>
        </Info>
        {onRegenerate && <button className="ghost" onClick={() => { if (confirm('受注案件一覧の内容から作り直しますか？\n（「保存」を押すまでは確定しません）')) { const r = onRegenerate(); setDraft({ ...r, id: doc.id, sendStatus: doc.sendStatus, sentAt: doc.sentAt }) } }}>受注案件一覧から作り直す</button>}
        <button onClick={onSave} disabled={!dirty}>保存</button>
      </div>

      <div className="doc-form">
        <section className="card">
          <h3>基本情報</h3>
          <div className="doc-form-grid">
            <div className="field"><span>宛先</span>
              <div className="doc-form-static">{doc.toName ? `${doc.toName} ${doc.honorific}` : '（宛先なし）'}<div className="small muted">{doc.toZip && `〒${doc.toZip} `}{doc.toAddress}</div></div>
            </div>
            <label className="field"><span>{isInvoice ? '請求書番号' : '明細番号'}</span><input value={doc.number} onChange={(e) => set('number', e.target.value)} /></label>
            <label className="field"><span>{isInvoice ? '請求日' : '発行日'}</span><input type="date" value={doc.issueDate} onChange={(e) => set('issueDate', e.target.value)} /></label>
            <label className="field"><span>{isInvoice ? '入金期日' : 'お支払予定日'}</span><input type="date" value={due} onChange={(e) => set('dueDate', e.target.value)} /></label>
            <label className="field doc-form-subject"><span>件名（空欄にすると帳票に出ません）</span><input value={subjectOf(doc)} placeholder={defaultSubject(doc)} onChange={(e) => set('subject', e.target.value)} /></label>
            <label className="field"><span>消費税</span>
              <label className="inline"><input type="checkbox" checked={!!doc.noTax} onChange={(e) => set('noTax', e.target.checked)} />消費税なし{!isInvoice && '（免税のドライバーへの支払など）'}</label>
            </label>
          </div>
        </section>

        <section className="card">
          <h3>明細（{doc.lines.length}行）</h3>
          <div className="scroll-x">
            <table className="edit-lines">
              <thead>
                <tr>
                  <th className="e-no">#</th>
                  <th className="e-date">日付</th>
                  <th>{retail ? '品名' : '摘要'}</th>
                  <th className="e-num">数量</th>
                  <th className="e-unit">単位</th>
                  <th className="e-num">単価{inc && '（税込）'}</th>
                  {retail ? <th className="e-tax">税率</th> : <th className="e-num">立替金（税込）</th>}
                  <th className="e-num">金額（{inc ? '税込' : '税抜'}）</th>
                  <th className="e-btns"></th>
                </tr>
              </thead>
              <tbody>
                {doc.lines.length === 0 && <tr><td colSpan={9} className="muted">明細がありません。下の「＋ 行を追加」で追加します。</td></tr>}
                {doc.lines.map((l, i) => (
                  <tr key={i}>
                    <td className="e-no muted">{i + 1}</td>
                    <td><DateCell value={l.date} onChange={(v) => setLine(i, { date: v })} /></td>
                    <td>
                      {retail ? (
                        <input list="doc-products" value={l.text} placeholder="商品名を入れると価格が入ります" onChange={(e) => setItemName(i, e.target.value)} />
                      ) : (
                        <textarea className="e-text" rows={1} value={l.text} onChange={(e) => setLine(i, { text: e.target.value.replace(/\n/g, ' ') })} />
                      )}
                    </td>
                    <td><NumInput className="r" value={l.qty ?? ''} onChange={(e) => setLine(i, { qty: numOrUndef(e.target.value) })} /></td>
                    <td><input className="c" value={l.unit ?? ''} onChange={(e) => setLine(i, { unit: e.target.value || undefined })} /></td>
                    <td><NumInput className="r" value={l.price ?? ''} onChange={(e) => setLine(i, { price: numOrUndef(e.target.value) })} /></td>
                    {retail ? (
                      <td>
                        <select value={l.reduced ? 'r' : 's'} onChange={(e) => setLine(i, { reduced: e.target.value === 'r' || undefined })}>
                          <option value="s">{settings.taxRate}%</option>
                          <option value="r">{reducedRate}%（軽減）</option>
                        </select>
                      </td>
                    ) : (
                      <td><NumInput className="r" value={l.advance || ''} onChange={(e) => setLine(i, { advance: +e.target.value })} /></td>
                    )}
                    <td><NumInput className="r" value={l.amount} disabled={autoAmount(l)} title={autoAmount(l) ? '数量×単価で自動計算されます（直接入れるときは数量か単価を空欄に）' : undefined} onChange={(e) => setLine(i, { amount: +e.target.value })} /></td>
                    <td className="e-btns">
                      <button className="ghost small" title="上へ" aria-label="上へ" disabled={i === 0} onClick={() => moveLine(i, -1)}>↑</button>
                      <button className="ghost small" title="下へ" aria-label="下へ" disabled={i === doc.lines.length - 1} onClick={() => moveLine(i, 1)}>↓</button>
                      <button className="ghost small add-line" title="この行の下に行を追加" aria-label="この行の下に行を追加" onClick={() => insertLine(i + 1)}>＋</button>
                      <button className="ghost small" title="この行を削除" aria-label="この行を削除" onClick={() => set('lines', doc.lines.filter((_, j) => j !== i))}>×</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button className="secondary" onClick={() => insertLine(doc.lines.length)}>＋ 行を追加</button>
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
          <dl className="edit-totals">
            <div><dt>小計{inc && '（税抜）'}</dt><dd>{yenStr(subtotal)}</dd></div>
            <div><dt>消費税{doc.noTax && '（なし）'}</dt><dd>{yenStr(tax)}</dd></div>
            {advance > 0 && <div><dt>立替金</dt><dd>{yenStr(advance)}</dd></div>}
            <div className="grand"><dt>{isInvoice ? '請求金額' : 'お支払金額'}</dt><dd>{yenStr(total)}</dd></div>
          </dl>
        </section>

        <section className="card">
          <h3>備考</h3>
          <textarea className="e-note" rows={3} value={doc.note} placeholder="（空欄のときは帳票に出ません）" onChange={(e) => set('note', e.target.value)} />
        </section>

        <div className="doc-form-actions">
          <button className="ghost" onClick={onCancel}>キャンセル</button>
          <button onClick={onSave} disabled={!dirty}>保存</button>
        </div>
      </div>
    </div>
  )
}
const yenStr = (n: number) => `${n.toLocaleString()}円`
