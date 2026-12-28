import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Store } from '../store'
import { findProduct, fmtMD, monthJa, productPrice, stampText, today, uid, useMonth, yen } from '../store'
import type { BillingDoc, Product, RetailClient, SendStatus } from '../types'
import { FilterBar, Info, Modal, MonthPicker, NumInput, RowEditButtons, SlideSeg, matchText, useRowEdit } from '../components'
import DocEditor, { LOGO_SRC, SEND_STATUSES, defaultDue, docTotals, nextNumber, withRecipient } from './DocEditor'

/**
 * 雑貨（小売）部門。運送とは切り離して、商品の価格・請求先・請求書を管理する。
 * 帳票は運送と同じ形式（DocEditor）で、品名を入れると請求先ごとの価格（税込）が入る。
 */

// ---- 単価管理 ----
/** その請求先の請求書で、その商品（どのバリエーションでも）が最後に出た日（請求書を作った日） */
const lastShipped = (docs: BillingDoc[], products: Product[], clientId: string, productId: string) =>
  docs
    .filter((d) => d.partyKey === `retail:${clientId}` && d.lines.some((l) => findProduct(products, l.text)?.p.id === productId && (l.qty ?? 0) !== 0))
    .map((d) => d.createdAt ?? d.issueDate)
    .sort()
    .at(-1)

export function RetailRatesPage({ store }: { store: Store }) {
  const { db, update } = store
  const [tab, setTab] = useState(() => db.retailClients[0]?.id ?? '')
  // 商品の行の編集（「編集」→「保存」）。価格・備考は表示中の請求先の分
  const prow = useRowEdit<{ id: string; name: string; variants: string; unit: string; reduced: boolean; price: string; note: string }>()
  const [q, setQ] = useState('')
  const [onlyPriced, setOnlyPriced] = useState(false)
  const [fTax, setFTax] = useState<'' | 's' | 'r'>('')
  const [fVar, setFVar] = useState<'' | 'yes' | 'no'>('')
  const [draft, setDraft] = useState({ name: '', unit: '個', price: '', reduced: false, hasVariants: false, variants: '' })
  const [printing, setPrinting] = useState(false)
  const client = db.retailClients.find((c) => c.id === tab) ?? db.retailClients[0]
  if (!client) {
    return (
      <div className="page">
        <div className="card"><p>先に「請求先管理」で雑貨の請求先を登録してください。<a href="#retailClients">請求先管理へ</a></p></div>
      </div>
    )
  }
  const cid = client.id
  const setProduct = (id: string, patch: Partial<Product>) => update((db) => ({ ...db, products: db.products.map((p) => (p.id === id ? { ...p, ...patch } : p)) }))
  const list = db.products.filter((p) =>
    matchText(q, p.name, ...(p.variants ?? []), p.noteByClient?.[cid]) &&
    (!onlyPriced || p.priceByClient[cid] !== undefined) &&
    (!fTax || (fTax === 'r') === p.reduced) &&
    (!fVar || (fVar === 'yes') === !!p.variants?.length))
  const fActive = !!(q || onlyPriced || fTax || fVar)
  const priced = db.products.filter((p) => p.priceByClient[cid] !== undefined).length
  return (
    <div className="page wide">
      <SlideSeg
        className="retail-tabs"
        label="請求先"
        options={db.retailClients.map((c) => [c.id, c.name] as [string, string])}
        value={cid}
        onChange={(id) => {
          if (prow.draft && !confirm('保存していない変更があります。破棄してタブを切り替えますか？')) return
          prow.cancel()
          setTab(id)
        }}
      />
      <div className="toolbar">
        <Info label="この画面の説明">
          <p>請求先ごとに、商品の価格（税込）と備考を管理します。各行の「編集」で書き換え、「保存」で確定します。</p>
          <p>商品を追加すると、ほかの請求先にも価格が空欄のまま並びます（その請求先で扱うようになったら価格を入れてください）。商品名・単位・税率・バリエーションはすべての請求先で共通です。雑貨の請求書で品名を入れると、その請求先の価格が自動で入ります。</p>
          <p>バリエーション（色など）は「、」で区切って入れます。価格は商品で共通で、請求書の品名で「マグカップ（黒）」のように選べます。</p>
          <p>最終出荷日は、この請求先の雑貨の請求書で、その商品（どのバリエーションでも、数量あり）が最後に載った請求書を作った日です。価格を変えても、作成済みの請求書の金額は変わりません。</p>
        </Info>
        <span className="small muted">{client.name}：価格あり {priced}品目 / 全{db.products.length}品目</span>
        <span className="spacer" />
        <button className="secondary" onClick={() => setPrinting(true)}>{client.name} の価格表を印刷</button>
      </div>
      <FilterBar active={fActive} shown={list.length} total={db.products.length} unit="品目" onClear={() => { setQ(''); setOnlyPriced(false); setFTax(''); setFVar('') }}>
        <input className="q" placeholder="商品名・バリエーション・備考で探す" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={fTax} onChange={(e) => setFTax(e.target.value as typeof fTax)}>
          <option value="">税率：すべて</option>
          <option value="s">標準 {db.settings.taxRate}%</option>
          <option value="r">軽減 {db.settings.reducedTaxRate ?? 8}%</option>
        </select>
        <select value={fVar} onChange={(e) => setFVar(e.target.value as typeof fVar)}>
          <option value="">バリエーション：すべて</option>
          <option value="yes">あり</option>
          <option value="no">なし</option>
        </select>
        <label className="inline small"><input type="checkbox" checked={onlyPriced} onChange={(e) => setOnlyPriced(e.target.checked)} />価格が入っている商品だけ</label>
      </FilterBar>
      <div className="card scroll-x">
        <table className="product-table">
          <thead>
            <tr><th>商品名</th><th>バリエーション</th><th>単位</th><th>税率</th><th className="right">価格（税込）</th><th>備考</th><th>最終出荷日</th><th>最終更新</th><th></th></tr>
          </thead>
          <tbody>
            {list.length === 0 && <tr><td colSpan={9} className="muted">該当する商品はありません。</td></tr>}
            {list.map((p) => {
              const last = lastShipped(db.retailDocs, db.products, cid, p.id)
              const ed = prow.editing(p.id) && prow.draft ? prow.draft : null
              const tax = (r: boolean) => (r ? `軽減 ${db.settings.reducedTaxRate ?? 8}%` : `標準 ${db.settings.taxRate}%`)
              if (ed) {
                return (
                  <tr key={p.id} className="row-editing">
                    <td><input value={ed.name} title="商品名はすべての請求先で共通です" onChange={(e) => prow.set({ name: e.target.value })} /></td>
                    <td><input className="variants" value={ed.variants} placeholder="なし（例：白、黒）" onChange={(e) => prow.set({ variants: e.target.value })} /></td>
                    <td><input className="unit" value={ed.unit} onChange={(e) => prow.set({ unit: e.target.value })} /></td>
                    <td>
                      <select value={ed.reduced ? 'r' : 's'} onChange={(e) => prow.set({ reduced: e.target.value === 'r' })}>
                        <option value="s">{tax(false)}</option>
                        <option value="r">{tax(true)}</option>
                      </select>
                    </td>
                    <td className="right"><NumInput className="num" min={0} value={ed.price} placeholder="未設定" onChange={(e) => prow.set({ price: e.target.value })} /></td>
                    <td><input className="note" value={ed.note} onChange={(e) => prow.set({ note: e.target.value })} /></td>
                    <td className="nowrap">{last ? last.replace(/-/g, '/') : <span className="muted">—</span>}</td>
                    <td className="stamp-cell">{stampText(p) || '—'}</td>
                    <td><RowEditButtons editing onEdit={() => {}} onCancel={prow.cancel} onSave={() => {
                    if (!prow.dirty) return prow.cancel() // 変更なし
                      const name = ed.name.trim()
                      if (!name) return alert('商品名を入力してください')
                      if (db.products.some((x) => x.id !== p.id && x.name === name)) return alert('同じ名前の商品がすでにあります')
                      const variants = splitVariants(ed.variants)
                      const priceByClient = { ...p.priceByClient }
                      if (ed.price === '') delete priceByClient[cid]
                      else priceByClient[cid] = +ed.price
                      setProduct(p.id, { name, unit: ed.unit || '個', reduced: ed.reduced, variants: variants.length ? variants : undefined, priceByClient, noteByClient: { ...p.noteByClient, [cid]: ed.note } })
                      prow.cancel()
                    }} /></td>
                  </tr>
                )
              }
              return (
                <tr key={p.id} className={p.priceByClient[cid] === undefined ? 'no-price' : ''}>
                  <td><b>{p.name}</b></td>
                  <td>{p.variants?.length ? p.variants.join('、') : <span className="muted">なし</span>}</td>
                  <td>{p.unit}</td>
                  <td>{tax(p.reduced)}</td>
                  <td className="right">{p.priceByClient[cid] !== undefined ? `${p.priceByClient[cid].toLocaleString()}円` : <span className="muted">未設定</span>}</td>
                  <td>{p.noteByClient?.[cid] ?? ''}</td>
                  <td className="nowrap">{last ? last.replace(/-/g, '/') : <span className="muted">—</span>}</td>
                  <td className="stamp-cell">{stampText(p) || '—'}</td>
                  <td>
                    <RowEditButtons
                      editing={false}
                      onEdit={() => prow.start({ id: p.id, name: p.name, variants: (p.variants ?? []).join('、'), unit: p.unit, reduced: p.reduced, price: p.priceByClient[cid] !== undefined ? String(p.priceByClient[cid]) : '', note: p.noteByClient?.[cid] ?? '' })}
                      onSave={() => {}}
                      onCancel={() => {}}
                      extra={<button className="ghost small" onClick={() => confirm(`${p.name} を削除しますか？\nすべての請求先から消えます（作成済みの請求書の金額は変わりません）。`) && update((db) => ({ ...db, products: db.products.filter((x) => x.id !== p.id) }))}>削除</button>}
                    />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <div className="row wrap add-product">
          <input placeholder="商品名" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          <input className="unit" placeholder="単位" value={draft.unit} onChange={(e) => setDraft({ ...draft, unit: e.target.value })} />
          <select value={draft.reduced ? 'r' : 's'} onChange={(e) => setDraft({ ...draft, reduced: e.target.value === 'r' })}>
            <option value="s">標準 {db.settings.taxRate}%</option>
            <option value="r">軽減 {db.settings.reducedTaxRate ?? 8}%（食品など）</option>
          </select>
          <label className="inline small"><input type="checkbox" checked={draft.hasVariants} onChange={(e) => setDraft({ ...draft, hasVariants: e.target.checked })} />バリエーションあり</label>
          {draft.hasVariants && <input className="variants" placeholder="例：白、黒、ネイビー" value={draft.variants} onChange={(e) => setDraft({ ...draft, variants: e.target.value })} />}
          <label className="inline small">{client.name} の価格（税込） <NumInput className="num" min={0} value={draft.price} placeholder="未設定" onChange={(e) => setDraft({ ...draft, price: e.target.value })} /></label>
          <button onClick={() => {
            const name = draft.name.trim()
            if (!name) return alert('商品名を入力してください')
            if (db.products.some((p) => p.name === name)) return alert('同じ名前の商品がすでにあります（ほかの請求先のタブで追加済みかもしれません）')
            const priceByClient: Record<string, number> = draft.price === '' ? {} : { [cid]: +draft.price }
            const variants = draft.hasVariants ? splitVariants(draft.variants) : []
            if (draft.hasVariants && !variants.length) return alert('バリエーションを入力してください（例：白、黒、ネイビー）')
            update((db) => ({ ...db, products: [...db.products, { id: uid(), name, unit: draft.unit || '個', reduced: draft.reduced, priceByClient, taxIn: true, ...(variants.length ? { variants } : {}) }] }))
            setDraft({ name: '', unit: '個', price: '', reduced: false, hasVariants: false, variants: '' })
          }}>追加</button>
        </div>
      </div>
      {printing && <PriceList store={store} clientId={cid} onClose={() => setPrinting(false)} />}
    </div>
  )
}

/** バリエーションの入力（「、」「,」区切り）。入力中の文字はそのまま保ち、欄を離れたときに整える */
const splitVariants = (v: string) => [...new Set(v.split(/[、,，\s]+/).map((x) => x.trim()).filter(Boolean))]

/** 請求先ごとの価格表（A4で印刷・PDF保存）。価格が入っている商品だけを載せる（バリエーションは分けない） */
function PriceList({ store, clientId, onClose }: { store: Store; clientId: string; onClose: () => void }) {
  const { db } = store
  const c = db.retailClients.find((x) => x.id === clientId)!
  const s = db.settings
  const [date, setDate] = useState(today())
  const [withNote, setWithNote] = useState(false)
  const [withTaxEx, setWithTaxEx] = useState(false)
  const items = db.products.filter((p) => p.priceByClient[clientId] !== undefined)
  const rate = (p: Product) => (p.reduced ? s.reducedTaxRate ?? 8 : s.taxRate)
  const anyReduced = items.some((p) => p.reduced)
  useEffect(() => {
    document.body.classList.add('doc-open')
    return () => document.body.classList.remove('doc-open')
  }, [])
  const print = () => {
    const prev = document.title
    document.title = `価格表_${c.name}_${date}`
    window.print()
    document.title = prev
  }
  return createPortal(
    <div className="doc-overlay">
      <div className="doc-toolbar">
        <button className="ghost" onClick={onClose}>← 閉じる</button>
        <b>価格表：{c.name}</b>
        <span className="spacer" />
        <label className="inline small">作成日 <input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label className="inline small"><input type="checkbox" checked={withTaxEx} onChange={(e) => setWithTaxEx(e.target.checked)} />税抜価格も載せる</label>
        <label className="inline small"><input type="checkbox" checked={withNote} onChange={(e) => setWithNote(e.target.checked)} />備考も載せる</label>
        <Info label="価格表の説明" align="right"><p>価格が入っている商品だけが載ります。</p><p>PDFにするには「印刷・PDF保存」を押し、印刷先で「PDFに保存」を選んでください。</p></Info>
        <button onClick={print}>印刷・PDF保存</button>
      </div>
      <div className="doc-sheet">
        <div className="doc-head">
          <div className="doc-to">
            <div className="doc-zip">{c.zip && `〒${c.zip}`}</div>
            <div className="doc-addr">{c.address}</div>
            <div className="doc-toname"><span className="doc-name">{c.officialName || c.name}</span><span className="doc-hon">{c.honorific || '御中'}</span></div>
          </div>
          {/* 自社の情報（左）とロゴ（右）を横に並べる */}
          <div className="doc-from">
            <div className="doc-from-info">
              <b>{s.companyName}</b>
              <div>〒{s.zip}</div>
              <div>{s.address}</div>
              <div>TEL {s.tel}</div>
            </div>
            <img className="doc-logo" src={LOGO_SRC} alt="" />
          </div>
        </div>
        <h1 className="doc-title">価 格 表</h1>
        <div className="doc-sub">
          <p className="doc-lead">平素より格別のお引き立てを賜り、誠にありがとうございます。下記の通りご案内申し上げます。</p>
          <table className="doc-kv"><tbody><tr><th>作成日</th><td>{date.replace(/-/g, '/')}</td></tr></tbody></table>
        </div>
        <table className="doc-lines price-list">
          <thead>
            <tr>
              <th className="c-no">No.</th><th>商品名</th><th className="c-unit">単位</th><th className="c-tax">税率</th>
              <th className="c-price">価格（税込）</th>{withTaxEx && <th className="c-price">価格（税抜）</th>}{withNote && <th>備考</th>}
            </tr>
          </thead>
          <tbody>
            {items.map((p, i) => {
              const price = p.priceByClient[clientId]
              return (
                <tr key={p.id}>
                  <td className="c-no">{i + 1}</td>
                  <td>{p.name}</td>
                  <td className="c-unit">{p.unit}</td>
                  <td className="c-tax">{rate(p)}%{p.reduced ? '※' : ''}</td>
                  <td className="r">{price.toLocaleString()}円</td>
                  {withTaxEx && <td className="r">{Math.round((price * 100) / (100 + rate(p))).toLocaleString()}円</td>}
                  {withNote && <td>{p.noteByClient?.[clientId] ?? ''}</td>}
                </tr>
              )
            })}
            {items.length === 0 && <tr><td colSpan={7} className="muted">価格が入っている商品がありません。</td></tr>}
          </tbody>
        </table>
        {anyReduced && <p className="doc-reduced-note">※印は軽減税率（{s.reducedTaxRate ?? 8}%）対象です。</p>}
        {withTaxEx && <p className="doc-reduced-note">税抜価格は1点あたりの参考価格です（1円未満四捨五入）。</p>}
      </div>
    </div>,
    document.body,
  )
}

// ---- 請求先管理 ----
export function RetailClientsPage({ store }: { store: Store }) {
  const { db, update } = store
  const [name, setName] = useState('')
  const crow = useRowEdit<RetailClient>()
  const [q, setQ] = useState('')
  const clients = db.retailClients.filter((c) => matchText(q, c.name, c.officialName, c.address, c.zip))
  const setClient = (id: string, patch: Partial<RetailClient>) => update((db) => ({ ...db, retailClients: db.retailClients.map((x) => (x.id === id ? { ...x, ...patch } : x)) }))
  return (
    <div className="page">
      <FilterBar active={!!q} shown={clients.length} total={db.retailClients.length} unit="社" onClear={() => setQ('')}>
        <Info label="この画面の説明"><p>雑貨の請求先です（運送の請求先とは別に管理します）。各行の「編集」で書き換え、「保存」で確定します。</p><p>画面には「略称」を表示し、請求書には「正式名称・敬称・郵便番号・住所」を印字します。</p></Info>
        <input className="q" placeholder="略称・正式名称・住所で探す" value={q} onChange={(e) => setQ(e.target.value)} />
      </FilterBar>
      <div className="card scroll-x">
        <table className="client-table">
          <thead><tr><th>略称（画面表示）</th><th>正式名称（請求書）</th><th>敬称</th><th>郵便番号</th><th>住所</th><th>請求書</th><th>最終更新</th><th></th></tr></thead>
          <tbody>
            {clients.length === 0 && <tr><td colSpan={8} className="muted">条件に合う請求先はありません。</td></tr>}
            {clients.map((c) => {
              const ed = crow.editing(c.id) && crow.draft ? crow.draft : null
              const docs = db.retailDocs.filter((d) => d.partyKey === `retail:${c.id}`).length
              return ed ? (
                <tr key={c.id} className="row-editing">
                  <td><input value={ed.name} onChange={(e) => crow.set({ name: e.target.value })} /></td>
                  <td><input value={ed.officialName ?? ''} placeholder={ed.name} onChange={(e) => crow.set({ officialName: e.target.value })} /></td>
                  <td>
                    <select value={ed.honorific ?? '御中'} onChange={(e) => crow.set({ honorific: e.target.value })}>
                      <option>御中</option><option>様</option>
                    </select>
                  </td>
                  <td><input className="zip" value={ed.zip ?? ''} onChange={(e) => crow.set({ zip: e.target.value })} /></td>
                  <td><input value={ed.address ?? ''} onChange={(e) => crow.set({ address: e.target.value })} /></td>
                  <td>{docs}件</td>
                  <td className="stamp-cell">{stampText(c) || '—'}</td>
                  <td><RowEditButtons editing onEdit={() => {}} onCancel={crow.cancel} onSave={() => {
                    if (!crow.dirty) return crow.cancel() // 変更なし
                    if (!ed.name.trim()) return alert('略称を入力してください')
                    setClient(c.id, { ...ed, name: ed.name.trim() })
                    crow.cancel()
                  }} /></td>
                </tr>
              ) : (
                <tr key={c.id}>
                  <td><b>{c.name}</b></td>
                  <td>{c.officialName || <span className="muted">（略称と同じ）</span>}</td>
                  <td>{c.honorific ?? '御中'}</td>
                  <td>{c.zip}</td>
                  <td>{c.address}</td>
                  <td>{docs}件</td>
                  <td className="stamp-cell">{stampText(c) || '—'}</td>
                  <td>
                    <RowEditButtons editing={false} onEdit={() => crow.start(c)} onSave={() => {}} onCancel={() => {}} extra={
                      <button className="ghost small" onClick={() => {
                        if (docs) return alert(`${c.name} の請求書が${docs}件あるため削除できません。`)
                        if (confirm(`${c.name} を削除しますか？`)) update((db) => ({ ...db, retailClients: db.retailClients.filter((x) => x.id !== c.id) }))
                      }}>削除</button>
                    } />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <div className="row">
          <input placeholder="略称" value={name} onChange={(e) => setName(e.target.value)} />
          <button onClick={() => {
            if (!name.trim()) return
            update((db) => ({ ...db, retailClients: [...db.retailClients, { id: uid(), name: name.trim(), honorific: '御中' }] }))
            setName('')
          }}>追加</button>
        </div>
      </div>
    </div>
  )
}

// ---- 帳票作成 ----
/** 雑貨の請求書の番号は「YYYYMM-G001」（G＝雑貨） */
const nextRetailNumber = (docs: BillingDoc[], month: string) => nextNumber(docs, month, 'G')

export const newRetailDoc = (docs: BillingDoc[], month: string, clientId: string): BillingDoc => ({
  id: uid(),
  month,
  kind: 'invoice',
  partyKey: `retail:${clientId}`,
  toName: '',
  honorific: '御中',
  toZip: '',
  toAddress: '',
  number: nextRetailNumber(docs, month),
  issueDate: `${month}-${String(new Date(+month.slice(0, 4), +month.slice(5, 7), 0).getDate()).padStart(2, '0')}`,
  dueDate: defaultDue(month),
  lines: [{ date: '', text: '', amount: 0 }],
  note: '恐れ入りますが、振込手数料は貴社にてご負担ください。',
  edited: false,
  manual: true,
  sendStatus: '未送付',
  createdAt: today(),
  taxIncluded: true,
})

export function RetailDocsPage({ store }: { store: Store }) {
  const { db, update } = store
  const [month, setMonth] = useMonth()
  const [openDoc, setOpenDoc] = useState<string | null>(null)
  const [editNow, setEditNow] = useState(false) // 新規作成・複製の直後は編集画面で開く
  const [creating, setCreating] = useState<'new' | string | null>(null) // 'new' または 複製元のID
  const all = db.retailDocs.filter((d) => d.month === month)
  // 絞り込み：請求先・番号の文字、請求先、送付状況
  const [q, setQ] = useState('')
  const [fClient, setFClient] = useState('')
  const [fSend, setFSend] = useState<'' | SendStatus>('')
  // 文字で探すときは、月をまたいですべての請求書から探す（新しい月から順に）
  const base = q.trim() ? [...db.retailDocs].sort((a, b) => b.number.localeCompare(a.number)) : all
  const list = base.filter((d) => matchText(q, withRecipient(db, d).toName, d.number, ...d.lines.map((l) => l.text)) && (!fClient || d.partyKey === `retail:${fClient}`) && (!fSend || (d.sendStatus ?? '未送付') === fSend))
  const fActive = !!(q || fClient || fSend)
  const doc = openDoc ? db.retailDocs.find((d) => d.id === openDoc) : undefined
  const setDocs = (fn: (docs: BillingDoc[]) => BillingDoc[]) => update((db) => ({ ...db, retailDocs: fn(db.retailDocs) }))
  const totalOf = (d: BillingDoc) => docTotals(d, db.settings.taxRate, db.settings.reducedTaxRate ?? 8).total
  return (
    <div className="page wide billing">
      <div className="toolbar">
        <MonthPicker value={month} onChange={setMonth} />
        <span className="small muted">作成 {all.length}件・送付済み {all.filter((d) => d.sendStatus === '送付済み').length}件</span>
        <span className="spacer" />
        <button onClick={() => setCreating('new')} disabled={!db.retailClients.length} title={db.retailClients.length ? undefined : '先に「請求先管理」で請求先を登録してください'}>＋ 新規作成</button>
      </div>
      <FilterBar active={fActive} shown={list.length} total={base.length} onClear={() => { setQ(''); setFClient(''); setFSend('') }}>
        <input className="q q-wide" placeholder="請求先・番号・品名で探す（すべての月）" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={fClient} onChange={(e) => setFClient(e.target.value)}>
          <option value="">請求先：すべて</option>
          {db.retailClients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select value={fSend} onChange={(e) => setFSend(e.target.value as typeof fSend)}>
          <option value="">送付状況：すべて</option>
          {SEND_STATUSES.map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
      </FilterBar>
      <div className="card">
        <h3>雑貨関連請求書{q.trim() && <span className="small muted">　「{q.trim()}」の検索結果（すべての月）</span>}</h3>
        {list.length === 0 ? (
          <p className="muted">{all.length ? '条件に合う請求書はありません。' : 'この月の請求書はまだありません。「＋ 新規作成」で作ります。'}</p>
        ) : (
          <table>
            <thead><tr>{q.trim() && <th>月</th>}<th>番号</th><th>請求先</th><th>請求日</th><th className="right">請求金額（税込）</th><th>送付状況</th><th>最終更新</th><th></th></tr></thead>
            <tbody>
              {list.map((d) => (
                <tr key={d.id} className="clickable" onClick={() => { setEditNow(false); setOpenDoc(d.id) }} title="クリックで請求書を開きます">
                  {q.trim() && <td className="nowrap">{monthJa(d.month)}</td>}
                  <td>{d.number}</td>
                  <td>{withRecipient(db, d).toName || <span className="muted">（請求先なし）</span>}</td>
                  <td>{d.issueDate.replace(/-/g, '/')}</td>
                  <td className="right">{yen(totalOf(d))}</td>
                  <td onClick={(e) => e.stopPropagation()}>
                    <select className={`send-${d.sendStatus ?? '未送付'}`} value={d.sendStatus ?? '未送付'} onChange={(e) => {
                      const v = e.target.value as SendStatus
                      setDocs((docs) => docs.map((x) => (x.id === d.id ? { ...x, sendStatus: v, sentAt: v === '送付済み' ? today() : x.sentAt } : x)))
                    }}>
                      {SEND_STATUSES.map((x) => <option key={x}>{x}</option>)}
                    </select>
                    <div className="small muted send-date">{d.sendStatus === '送付済み' && d.sentAt ? `${fmtMD(d.sentAt)} 送付` : '\u00a0'}</div>
                  </td>
                  <td className="small muted">{stampText(d) || '—'}</td>
                  <td className="nowrap" onClick={(e) => e.stopPropagation()}>
                    <button className="small" onClick={() => { setEditNow(false); setOpenDoc(d.id) }}>開く</button>{' '}
                    <button className="ghost small" onClick={() => confirm(`${d.number} を削除しますか？`) && setDocs((docs) => docs.filter((x) => x.id !== d.id))}>削除</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {creating && (
        <RetailDocForm
          store={store}
          month={month}
          src={creating === 'new' ? undefined : db.retailDocs.find((d) => d.id === creating)}
          onClose={() => setCreating(null)}
          onCreated={(id, m) => { setCreating(null); setMonth(m); setOpenDoc(id); setEditNow(true) }}
        />
      )}
      {doc && (
        <DocEditor
          key={`${doc.id}-${editNow}`}
          startEditing={editNow}
          doc={withRecipient(db, doc)}
          settings={db.settings}
          retail={{ products: db.products, clientId: doc.partyKey.slice('retail:'.length) }}
          onChange={(d) => setDocs((docs) => docs.map((x) => (x.id === d.id ? d : x)))}
          onDuplicate={() => { setCreating(doc.id); setOpenDoc(null) }}
          onClose={() => setOpenDoc(null)}
        />
      )}
    </div>
  )
}

/** 新規作成／複製：請求先と月を選ぶ（複製は中身をコピー） */
function RetailDocForm({ store, month, src, onClose, onCreated }: { store: Store; month: string; src?: BillingDoc; onClose: () => void; onCreated: (id: string, month: string) => void }) {
  const { db, update } = store
  const [m, setM] = useState(src?.month ?? month)
  const [clientId, setClientId] = useState(src ? src.partyKey.slice('retail:'.length) : '')
  const create = () => {
    if (!clientId) return alert('請求先を選んでください')
    const base = newRetailDoc(db.retailDocs, m, clientId)
    // 複製：明細・備考はそのまま。価格は複製先の請求先の金額に入れ直す（登録済みの商品のみ）
    const doc: BillingDoc = src
      ? {
          ...base,
          note: src.note,
          noTax: src.noTax,
          taxIncluded: src.taxIncluded,
          ...(m === src.month ? { issueDate: src.issueDate, dueDate: src.dueDate } : {}),
          lines: src.lines.map((l) => {
            const p = findProduct(db.products, l.text)?.p
            if (!p || l.qty === undefined) return { ...l }
            const price = productPrice(p, clientId)
            if (price === undefined) return { ...l } // 複製先の請求先に価格がない商品は、元の単価のまま
            return { ...l, price, amount: Math.round(l.qty * price) }
          }),
        }
      : base
    update((db) => ({ ...db, retailDocs: [...db.retailDocs, doc] }))
    onCreated(doc.id, m)
  }
  return (
    <Modal title={src ? `請求書の複製（${src.number}）` : '雑貨の請求書の新規作成'} onClose={onClose} info={src ? <p>明細・備考をコピーして新しい請求書を作ります。請求先を変えた場合、登録済みの商品の単価はその請求先の価格に入れ直します（価格が未設定の商品は元の単価のまま）。</p> : <p>請求先と月を選ぶと、白紙の請求書が開きます。</p>}>
      <div className="form">
        <label className="field"><span>請求先（「請求先管理」に登録済みのものから選びます）</span>
          <select value={clientId} onChange={(e) => setClientId(e.target.value)}>
            <option value="">選んでください</option>
            {db.retailClients.map((c) => <option key={c.id} value={c.id}>{c.officialName ? `${c.name}（${c.officialName}）` : c.name}</option>)}
          </select>
        </label>
        <label className="field"><span>対象の月（番号・請求日・入金期日の初期値に使います）</span>
          <input type="month" value={m} onChange={(e) => e.target.value && setM(e.target.value)} />
        </label>
        <div className="row">
          <span className="spacer" />
          <button className="ghost" onClick={onClose}>やめる</button>
          <button onClick={create}>{src ? '複製して編集' : '作成して編集'}</button>
        </div>
      </div>
    </Modal>
  )
}
