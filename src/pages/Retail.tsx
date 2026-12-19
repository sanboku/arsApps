import { useState } from 'react'
import type { Store } from '../store'
import { fmtMD, productPrice, stampText, today, uid, useMonth, yen } from '../store'
import type { BillingDoc, Product, RetailClient, SendStatus } from '../types'
import { Modal, NumInput } from '../components'
import DocEditor, { SEND_STATUSES, defaultDue, docTotals, nextNumber, withRecipient } from './DocEditor'

/**
 * 雑貨（小売）部門。運送とは切り離して、商品の売値・請求先・請求書を管理する。
 * 帳票は運送と同じ形式（DocEditor）で、品名を入れると請求先ごとの売値が入る。
 */

// ---- 単価管理 ----
export function RetailRatesPage({ store }: { store: Store }) {
  const { db, update } = store
  const [q, setQ] = useState('')
  const [draft, setDraft] = useState({ name: '', unit: '個', price: 0, reduced: false })
  const setProduct = (id: string, patch: Partial<Product>) => update((db) => ({ ...db, products: db.products.map((p) => (p.id === id ? { ...p, ...patch } : p)) }))
  const setClientPrice = (p: Product, clientId: string, v: string) => {
    const by = { ...p.priceByClient }
    if (v === '') delete by[clientId]
    else by[clientId] = +v
    setProduct(p.id, { priceByClient: by })
  }
  const list = db.products.filter((p) => !q || p.name.includes(q.trim()))
  return (
    <div className="page wide">
      <p className="muted small">
        商品ごとの売値（税抜）を登録します。「標準の売値」はすべての請求先に使う金額で、請求先ごとに違う金額にしたいときだけ、その請求先の欄に入力します（空欄なら標準の売値）。
        雑貨の請求書で品名を入れると、ここの金額が自動で入ります。
      </p>
      <div className="toolbar">
        <input placeholder="商品名で探す" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="small muted">{list.length}品目</span>
      </div>
      <div className="card scroll-x">
        <table className="product-table">
          <thead>
            <tr>
              <th>商品名</th><th>単位</th><th>税率</th><th className="right">標準の売値</th>
              {db.retailClients.map((c) => <th key={c.id} className="right">{c.name}</th>)}
              <th>最終更新</th><th></th>
            </tr>
          </thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.id}>
                <td><input value={p.name} onChange={(e) => setProduct(p.id, { name: e.target.value })} /></td>
                <td><input className="unit" value={p.unit} onChange={(e) => setProduct(p.id, { unit: e.target.value })} /></td>
                <td>
                  <select value={p.reduced ? 'r' : 's'} onChange={(e) => setProduct(p.id, { reduced: e.target.value === 'r' })}>
                    <option value="s">標準 {db.settings.taxRate}%</option>
                    <option value="r">軽減 {db.settings.reducedTaxRate ?? 8}%</option>
                  </select>
                </td>
                <td className="right"><NumInput className="num" min={0} value={p.price} onChange={(e) => setProduct(p.id, { price: +e.target.value })} /></td>
                {db.retailClients.map((c) => (
                  <td key={c.id} className="right">
                    <NumInput className="num" min={0} value={p.priceByClient[c.id] ?? ''} placeholder={p.price.toLocaleString()} onChange={(e) => setClientPrice(p, c.id, e.target.value)} />
                  </td>
                ))}
                <td className="stamp-cell">{stampText(p) || '—'}</td>
                <td>
                  <button className="ghost small" onClick={() => confirm(`${p.name} を削除しますか？\n作成済みの請求書の金額は変わりません。`) && update((db) => ({ ...db, products: db.products.filter((x) => x.id !== p.id) }))}>削除</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="row wrap">
          <input placeholder="商品名" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          <input className="unit" placeholder="単位" value={draft.unit} onChange={(e) => setDraft({ ...draft, unit: e.target.value })} />
          <select value={draft.reduced ? 'r' : 's'} onChange={(e) => setDraft({ ...draft, reduced: e.target.value === 'r' })}>
            <option value="s">標準 {db.settings.taxRate}%</option>
            <option value="r">軽減 {db.settings.reducedTaxRate ?? 8}%（食品など）</option>
          </select>
          <label className="inline small">標準の売値 <NumInput className="num" min={0} value={draft.price || ''} onChange={(e) => setDraft({ ...draft, price: +e.target.value })} /></label>
          <button onClick={() => {
            const name = draft.name.trim()
            if (!name) return alert('商品名を入力してください')
            if (db.products.some((p) => p.name === name)) return alert('同じ名前の商品がすでにあります')
            update((db) => ({ ...db, products: [...db.products, { id: uid(), name, unit: draft.unit || '個', reduced: draft.reduced, price: draft.price, priceByClient: {} }] }))
            setDraft({ name: '', unit: '個', price: 0, reduced: false })
          }}>追加</button>
        </div>
        <p className="small muted">※ 商品名は請求書で入力する名前と同じにしてください（同じ名前の商品は登録できません）。売値を変えても、作成済みの請求書の金額は変わりません。</p>
      </div>
    </div>
  )
}

// ---- 請求先管理 ----
export function RetailClientsPage({ store }: { store: Store }) {
  const { db, update } = store
  const [name, setName] = useState('')
  const setClient = (id: string, patch: Partial<RetailClient>) => update((db) => ({ ...db, retailClients: db.retailClients.map((x) => (x.id === id ? { ...x, ...patch } : x)) }))
  return (
    <div className="page">
      <p className="muted small">雑貨の請求先です（運送の請求先とは別に管理します）。画面には「略称」を表示し、請求書には「正式名称・敬称・郵便番号・住所」を印字します。</p>
      <div className="card scroll-x">
        <table className="client-table">
          <thead><tr><th>略称（画面表示）</th><th>正式名称（請求書）</th><th>敬称</th><th>郵便番号</th><th>住所</th><th>請求書</th><th>最終更新</th><th></th></tr></thead>
          <tbody>
            {db.retailClients.map((c) => (
              <tr key={c.id}>
                <td><input value={c.name} onChange={(e) => setClient(c.id, { name: e.target.value })} /></td>
                <td><input value={c.officialName ?? ''} placeholder={c.name} onChange={(e) => setClient(c.id, { officialName: e.target.value })} /></td>
                <td>
                  <select value={c.honorific ?? '御中'} onChange={(e) => setClient(c.id, { honorific: e.target.value })}>
                    <option>御中</option><option>様</option>
                  </select>
                </td>
                <td><input className="zip" value={c.zip ?? ''} onChange={(e) => setClient(c.id, { zip: e.target.value })} /></td>
                <td><input value={c.address ?? ''} onChange={(e) => setClient(c.id, { address: e.target.value })} /></td>
                <td>{db.retailDocs.filter((d) => d.partyKey === `retail:${c.id}`).length}件</td>
                <td className="stamp-cell">{stampText(c) || '—'}</td>
                <td>
                  <button className="ghost small" onClick={() => {
                    const n = db.retailDocs.filter((d) => d.partyKey === `retail:${c.id}`).length
                    if (n) return alert(`${c.name} の請求書が${n}件あるため削除できません。`)
                    if (confirm(`${c.name} を削除しますか？`)) update((db) => ({ ...db, retailClients: db.retailClients.filter((x) => x.id !== c.id) }))
                  }}>削除</button>
                </td>
              </tr>
            ))}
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

const newRetailDoc = (docs: BillingDoc[], month: string, clientId: string): BillingDoc => ({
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
})

export function RetailDocsPage({ store }: { store: Store }) {
  const { db, update } = store
  const [month, setMonth] = useMonth()
  const [openDoc, setOpenDoc] = useState<string | null>(null)
  const [creating, setCreating] = useState<'new' | string | null>(null) // 'new' または 複製元のID
  const list = db.retailDocs.filter((d) => d.month === month)
  const doc = openDoc ? db.retailDocs.find((d) => d.id === openDoc) : undefined
  const setDocs = (fn: (docs: BillingDoc[]) => BillingDoc[]) => update((db) => ({ ...db, retailDocs: fn(db.retailDocs) }))
  const totalOf = (d: BillingDoc) => docTotals(d, db.settings.taxRate, db.settings.reducedTaxRate ?? 8).total
  return (
    <div className="page wide billing">
      <div className="toolbar">
        <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
        <span className="small muted">作成 {list.length}件・送付済み {list.filter((d) => d.sendStatus === '送付済み').length}件</span>
        <span className="spacer" />
        <button onClick={() => setCreating('new')} disabled={!db.retailClients.length} title={db.retailClients.length ? undefined : '先に「請求先管理」で請求先を登録してください'}>＋ 新規作成</button>
      </div>
      <div className="card">
        <h3>雑貨の請求書</h3>
        {list.length === 0 ? (
          <p className="muted">この月の請求書はまだありません。「＋ 新規作成」で作ります。</p>
        ) : (
          <table>
            <thead><tr><th>番号</th><th>請求先</th><th>請求日</th><th className="right">請求金額（税込）</th><th>送付状況</th><th>最終更新</th><th></th></tr></thead>
            <tbody>
              {list.map((d) => (
                <tr key={d.id}>
                  <td>{d.number}</td>
                  <td>{withRecipient(db, d).toName || <span className="muted">（請求先なし）</span>}</td>
                  <td>{d.issueDate.replace(/-/g, '/')}</td>
                  <td className="right">{yen(totalOf(d))}</td>
                  <td>
                    <select className={`send-${d.sendStatus ?? '未送付'}`} value={d.sendStatus ?? '未送付'} onChange={(e) => {
                      const v = e.target.value as SendStatus
                      setDocs((docs) => docs.map((x) => (x.id === d.id ? { ...x, sendStatus: v, sentAt: v === '送付済み' ? today() : x.sentAt } : x)))
                    }}>
                      {SEND_STATUSES.map((x) => <option key={x}>{x}</option>)}
                    </select>
                    {d.sendStatus === '送付済み' && d.sentAt && <div className="small muted">{fmtMD(d.sentAt)} 送付</div>}
                  </td>
                  <td className="small muted">{stampText(d) || '—'}</td>
                  <td className="nowrap">
                    <button className="small" onClick={() => setOpenDoc(d.id)}>編集</button>{' '}
                    <button className="ghost small" onClick={() => setCreating(d.id)}>複製</button>{' '}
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
          onCreated={(id, m) => { setCreating(null); setMonth(m); setOpenDoc(id) }}
        />
      )}
      {doc && (
        <DocEditor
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
    // 複製：明細・備考はそのまま。売値は複製先の請求先の金額に入れ直す（登録済みの商品のみ）
    const doc: BillingDoc = src
      ? {
          ...base,
          note: src.note,
          noTax: src.noTax,
          ...(m === src.month ? { issueDate: src.issueDate, dueDate: src.dueDate } : {}),
          lines: src.lines.map((l) => {
            const p = db.products.find((x) => x.name === l.text.trim())
            if (!p || l.qty === undefined) return { ...l }
            const price = productPrice(p, clientId)
            return { ...l, price, amount: Math.round(l.qty * price) }
          }),
        }
      : base
    update((db) => ({ ...db, retailDocs: [...db.retailDocs, doc] }))
    onCreated(doc.id, m)
  }
  return (
    <Modal title={src ? `請求書の複製（${src.number}）` : '雑貨の請求書の新規作成'} onClose={onClose}>
      <div className="form">
        {src && <p className="small muted">明細・備考をコピーして新しい請求書を作ります。請求先を変えた場合、登録済みの商品の単価はその請求先の売値に入れ直します。</p>}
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
