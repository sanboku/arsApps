import { useState } from 'react'
import type { Store } from '../store'
import { fmtMD, isClosed, monthJa, payeeOf, stampText, today, useMonth, yen } from '../store'
import type { BillingDoc, SendStatus } from '../types'
import { monthSummary, payeeList, type SumRow } from '../billing'
import { FilterBar, Info, Modal, MonthPicker, matchText } from '../components'
import { Ic } from '../icons'
import DocEditor, { SEND_STATUSES, buildDoc, duplicateDoc, nextDocNumber, partyTotal, withRecipient } from './DocEditor'

/** 帳票：請求先ごとの請求書・支払先ごとの支払明細書を作成・編集・PDF出力（締め前でも作成できる） */
export default function Docs({ store }: { store: Store }) {
  const { db, update } = store
  const [month, setMonth] = useMonth()
  const [openDoc, setOpenDoc] = useState<string | null>(null)
  const [editNow, setEditNow] = useState(false) // 新規作成・複製の直後は編集画面で開く
  const openView = (id: string | null) => { setEditNow(false); setOpenDoc(id) }
  const [creating, setCreating] = useState(false)
  const [copying, setCopying] = useState<string | null>(null) // 複製する帳票のID
  const closed = isClosed(db, `${month}-01`)
  const { byClient, byPayee } = monthSummary(db, month)
  const docs = db.docs.filter((d) => d.month === month)
  const sent = docs.filter((d) => d.sendStatus === '送付済み').length
  return (
    <div className="page wide billing">
      <div className="toolbar">
        <MonthPicker value={month} onChange={setMonth} />
        {closed ? <span className="badge-closed"><Ic name="lock" size={13} /> 締め済み</span> : <span className="small muted">締め前</span>}
        <span className="small muted">作成 {docs.length}件・送付済み {sent}件</span>
        <span className="spacer" />
        <button onClick={() => setCreating(true)}>＋ 新規作成</button>
      </div>
      {creating && <NewDocForm store={store} month={month} onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); setOpenDoc(id); setEditNow(true) }} />}
      {copying && db.docs.find((d) => d.id === copying) && (
        <CopyDocForm
          store={store}
          src={db.docs.find((d) => d.id === copying)!}
          onClose={() => setCopying(null)}
          onCreated={(id, m) => { setCopying(null); setMonth(m); setOpenDoc(id); setEditNow(true) }}
        />
      )}
      <DocLists store={store} month={month} closed={closed} onOpen={openView} byClient={byClient} byPayee={byPayee} />
      {openDoc && db.docs.find((d) => d.id === openDoc) && (
        <DocEditor
          key={`${openDoc}-${editNow}`}
          startEditing={editNow}
          doc={withRecipient(db, db.docs.find((d) => d.id === openDoc)!)}
          settings={db.settings}
          onChange={(doc) => update((db) => ({ ...db, docs: db.docs.map((d) => (d.id === doc.id ? doc : d)) }))}
          onRegenerate={db.docs.find((d) => d.id === openDoc)!.manual ? undefined : () => { const d = db.docs.find((x) => x.id === openDoc)!; return withRecipient(db, buildDoc(db, d.month, d.kind, d.partyKey, d.number)) }}
          onDuplicate={() => { setCopying(openDoc); setOpenDoc(null) }}
          onClose={() => openView(null)}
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
  const docOf = (kind: BillingDoc['kind'], key: string) => db.docs.find((d) => d.month === month && d.kind === kind && d.partyKey === key && !d.manual)
  // 絞り込み：宛先・番号の文字、種類、作成状況、送付状況
  const [q, setQ] = useState('')
  const [fKind, setFKind] = useState<'' | BillingDoc['kind']>('')
  const [fMade, setFMade] = useState<'' | 'none' | 'made' | 'edited'>('')
  const [fSend, setFSend] = useState<'' | SendStatus>('')
  const fActive = !!(q || fKind || fMade || fSend)
  const listed = (rows: SumRow[]) => rows.filter((r) => r.key.startsWith('client:') || r.key.startsWith('company:') || r.key.startsWith('driver:'))
  const keep = (kind: BillingDoc['kind'], r: SumRow) => {
    const doc = docOf(kind, r.key)
    return matchText(q, r.label, r.official, doc?.number) &&
      (!fKind || fKind === kind) &&
      (!fMade || (fMade === 'none' ? !doc : fMade === 'made' ? !!doc && !doc.edited : !!doc?.edited)) &&
      (!fSend || (!!doc && (doc.sendStatus ?? '未送付') === fSend))
  }
  const inv = listed(byClient).filter((r) => keep('invoice', r))
  const pay = listed(byPayee).filter((r) => keep('payment', r))
  const manual = db.docs.filter((d) => d.month === month && d.manual)
  const manualShown = manual.filter((d) => {
    const to = withRecipient(db, d)
    return matchText(q, to.toName, d.number) && (!fKind || fKind === d.kind) && fMade !== 'none' && (fMade !== 'made' || !d.edited) && (fMade !== 'edited' || d.edited) && (!fSend || (d.sendStatus ?? '未送付') === fSend)
  })
  // 宛先・番号の文字で探すときは、月をまたいで作成済みの帳票すべてから探す（新しい月から順に）
  const searching = !!q.trim()
  const shortOf = (d: BillingDoc) => d.partyKey.startsWith('client:') ? db.clients.find((c) => `client:${c.id}` === d.partyKey)?.name : db.drivers.map((x) => payeeOf(db, x.id)).find((p) => p?.key === d.partyKey)?.short
  const allFound = db.docs
    .filter((d) => matchText(q, withRecipient(db, d).toName, shortOf(d), d.number) && (!fKind || fKind === d.kind) &&
      (fMade !== 'none') && (fMade !== 'made' || !d.edited) && (fMade !== 'edited' || d.edited) && (!fSend || (d.sendStatus ?? '未送付') === fSend))
    .sort((a, b) => b.month.localeCompare(a.month) || a.kind.localeCompare(b.kind) || a.number.localeCompare(b.number))
  const total = searching ? db.docs.length : listed(byClient).length + listed(byPayee).length + manual.length
  const shownCount = searching ? allFound.length : inv.length + pay.length + manualShown.length
  /** 帳票を開く（なければ受注案件一覧から作成） */
  const open = (kind: BillingDoc['kind'], key: string) => {
    const existing = docOf(kind, key)
    if (existing) return onOpen(existing.id)
    const doc = buildDoc(db, month, kind, key, nextDocNumber(db, month, kind))
    update((db) => ({ ...db, docs: [...db.docs, doc] }))
    onOpen(doc.id)
  }
  const section = (kind: BillingDoc['kind'], rows: SumRow[]) => (
    <table>
      <thead><tr><th>宛先（略称）</th><th>正式名称</th><th className="right">件数</th><th className="right">金額（税抜）</th><th className="right">立替金</th><th>作成</th><th>送付状況</th><th></th></tr></thead>
      <tbody>
        {rows.length === 0 && <tr><td colSpan={8} className="muted">条件に合う帳票はありません。</td></tr>}
        {rows.map((r) => {
          const ok = r.key !== 'client:none'
          const doc = docOf(kind, r.key)
          // 帳票を作った後に受注案件一覧（金額・立替金）が変わっていたら知らせる
          const changed = doc && doc.sourceTotal !== undefined && doc.sourceTotal !== partyTotal(db, month, kind, r.key)
          return (
            <tr key={r.key} className={ok ? 'clickable' : ''} onClick={() => ok && open(kind, r.key)} title={ok ? (doc ? 'クリックで帳票を開きます' : 'クリックで受注案件一覧から帳票を作って開きます') : undefined}>
              <td><b>{r.label}</b></td>
              <td className="muted">{r.official ?? ''}</td>
              <td className="right">{r.count}</td>
              <td className="right">{yen(kind === 'invoice' ? r.bill : r.pay)}</td>
              <td className="right">{r.advance ? yen(r.advance) : '—'}</td>
              <td>
                {!ok ? <span className="muted">対象外</span> : !doc ? <span className="muted">未作成</span> : doc.edited ? '編集済み' : '作成済み'}
                {doc?.updatedBy && <div className="small muted">最終更新：{stampText(doc)}</div>}
                {changed && <div className="small warn-text">作成後に受注案件一覧が変わっています</div>}
              </td>
              <td onClick={(e) => e.stopPropagation()}>
                {doc ? (
                  <select className={`send-${doc.sendStatus ?? '未送付'}`} value={doc.sendStatus ?? '未送付'} onChange={(e) => {
                    const v = e.target.value as SendStatus
                    update((db) => ({ ...db, docs: db.docs.map((d) => (d.id === doc.id ? { ...d, sendStatus: v, sentAt: v === '送付済み' ? today() : d.sentAt } : d)) }))
                  }}>
                    {SEND_STATUSES.map((x) => <option key={x}>{x}</option>)}
                  </select>
                ) : <span className="muted">—</span>}
                <div className="small muted send-date">{doc?.sendStatus === '送付済み' && doc.sentAt ? `${fmtMD(doc.sentAt)} 送付` : '\u00a0'}</div>
              </td>
              <td className="nowrap">
                {ok && <button className="small" onClick={(e) => { e.stopPropagation(); open(kind, r.key) }}>{doc ? '開く' : '作成して開く'}</button>}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
  return (
    <>
      <FilterBar active={fActive} shown={shownCount} total={total} onClear={() => { setQ(''); setFKind(''); setFMade(''); setFSend('') }}>
        <Info label="この画面の説明" badge={closed ? 0 : 1}>
          {!closed && <p className="warn-text">この月はまだ締めていません。</p>}
          {!closed && <p>帳票は今すぐ作れますが、このあと案件や金額を変えると帳票と合わなくなります（その場合は「作成後に受注案件一覧が変わっています」と表示されるので、帳票の「受注案件一覧から作り直す」で更新してください）。月の締めは<a href="#ledger">「受注案件一覧」</a>で行います。</p>}
          <p>行をクリックすると帳票の画面が開きます（まだ作っていない帳票は、受注案件一覧の内容から作って開きます）。帳票の画面で「編集」「印刷」「PDF保存」「複製」ができます。右上の「＋ 新規作成」で白紙の帳票も作れます。</p>
          <p>自社正社員・担当者未定の案件は支払明細書の対象外です。</p>
        </Info>
        <input className="q q-wide" placeholder="宛先・番号で探す（すべての月）" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={fKind} onChange={(e) => setFKind(e.target.value as typeof fKind)}>
          <option value="">種類：すべて</option>
          <option value="invoice">請求書</option>
          <option value="payment">支払明細書</option>
        </select>
        <select value={fMade} onChange={(e) => setFMade(e.target.value as typeof fMade)}>
          <option value="">作成：すべて</option>
          <option value="none">未作成</option>
          <option value="made">作成済み（編集なし）</option>
          <option value="edited">編集済み</option>
        </select>
        <select value={fSend} onChange={(e) => setFSend(e.target.value as typeof fSend)}>
          <option value="">送付状況：すべて</option>
          {SEND_STATUSES.map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
      </FilterBar>
      {searching && <SearchResults store={store} q={q.trim()} list={allFound} onOpen={onOpen} />}
      {!searching && (!fKind || fKind === 'invoice') && (
        <div className="card">
          <h3>請求書</h3>
          {section('invoice', inv)}
        </div>
      )}
      {!searching && (!fKind || fKind === 'payment') && (
        <div className="card">
          <h3>支払明細書</h3>
          {section('payment', pay)}
        </div>
      )}
      {!searching && <ManualDocs store={store} list={manualShown} onOpen={onOpen} />}
    </>
  )
}


/** 宛先・番号で探したときの結果（すべての月の作成済みの帳票） */
function SearchResults({ store, q, list, onOpen }: { store: Store; q: string; list: BillingDoc[]; onOpen: (id: string) => void }) {
  const { db, update } = store
  return (
    <div className="card">
      <h3>「{q}」の検索結果 <span className="small muted">すべての月の作成済みの帳票（{list.length}件）。まだ作っていない帳票は出ません。</span></h3>
      <table>
        <thead><tr><th>月</th><th>種類</th><th>番号</th><th>宛先</th><th className="right">金額（税抜）</th><th>送付状況</th><th>最終更新</th><th></th></tr></thead>
        <tbody>
          {list.length === 0 && <tr><td colSpan={8} className="muted">条件に合う帳票はありません。</td></tr>}
          {list.map((d) => (
            <tr key={d.id} className="clickable" onClick={() => onOpen(d.id)} title="クリックで帳票を開きます">
              <td className="nowrap">{monthJa(d.month)}</td>
              <td className="nowrap">{d.kind === 'invoice' ? '請求書' : '支払明細書'}{d.manual && <span className="small muted">（新規作成）</span>}</td>
              <td>{d.number}</td>
              <td>{withRecipient(db, d).toName || <span className="muted">（宛先なし）</span>}</td>
              <td className="right">{yen(d.lines.reduce((s, l) => s + (l.amount || 0), 0))}</td>
              <td onClick={(e) => e.stopPropagation()}>
                <select className={`send-${d.sendStatus ?? '未送付'}`} value={d.sendStatus ?? '未送付'} onChange={(e) => {
                  const v = e.target.value as SendStatus
                  update((db) => ({ ...db, docs: db.docs.map((x) => (x.id === d.id ? { ...x, sendStatus: v, sentAt: v === '送付済み' ? today() : x.sentAt } : x)) }))
                }}>
                  {SEND_STATUSES.map((x) => <option key={x}>{x}</option>)}
                </select>
                <div className="small muted send-date">{d.sendStatus === '送付済み' && d.sentAt ? `${fmtMD(d.sentAt)} 送付` : '\u00a0'}</div>
              </td>
              <td className="small muted">{stampText(d) || '—'}</td>
              <td className="nowrap"><button className="small" onClick={(e) => { e.stopPropagation(); onOpen(d.id) }}>開く</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** 「＋ 新規作成」で作った帳票の一覧（受注案件一覧とは連動しない） */
function ManualDocs({ store, list, onOpen }: { store: Store; list: BillingDoc[]; onOpen: (id: string) => void }) {
  const { db, update } = store
  if (!list.length) return null
  return (
    <div className="card">
      <h3>新規作成した帳票</h3>
      <table>
        <thead><tr><th>種類</th><th>番号</th><th>宛先</th><th className="right">金額（税抜）</th><th>送付状況</th><th>最終更新</th><th></th></tr></thead>
        <tbody>
          {list.map((d) => {
            const to = withRecipient(db, d)
            return (
              <tr key={d.id} className="clickable" onClick={() => onOpen(d.id)} title="クリックで帳票を開きます">
                <td>{d.kind === 'invoice' ? '請求書' : '支払明細書'}</td>
                <td>{d.number}</td>
                <td>{to.toName || <span className="muted">（宛先なし）</span>}</td>
                <td className="right">{yen(d.lines.reduce((s, l) => s + (l.amount || 0), 0))}</td>
                <td onClick={(e) => e.stopPropagation()}>
                  <select className={`send-${d.sendStatus ?? '未送付'}`} value={d.sendStatus ?? '未送付'} onChange={(e) => {
                    const v = e.target.value as SendStatus
                    update((db) => ({ ...db, docs: db.docs.map((x) => (x.id === d.id ? { ...x, sendStatus: v, sentAt: v === '送付済み' ? today() : x.sentAt } : x)) }))
                  }}>
                    {SEND_STATUSES.map((x) => <option key={x}>{x}</option>)}
                  </select>
                  <div className="small muted send-date">{d.sendStatus === '送付済み' && d.sentAt ? `${fmtMD(d.sentAt)} 送付` : '\u00a0'}</div>
                </td>
                <td className="small muted">{stampText(d) || '—'}</td>
                <td className="nowrap" onClick={(e) => e.stopPropagation()}>
                  <button className="small" onClick={() => onOpen(d.id)}>開く</button>{' '}
                  <button className="ghost small" onClick={() => confirm(`${d.number} を削除しますか？`) && update((db) => ({ ...db, docs: db.docs.filter((x) => x.id !== d.id) }))}>削除</button>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/** 複製：複製先の月と宛先（初期値は元と同じ）を選んで、中身をコピーした帳票を作る */
function CopyDocForm({ store, src, onClose, onCreated }: { store: Store; src: BillingDoc; onClose: () => void; onCreated: (id: string, month: string) => void }) {
  const { db, update } = store
  const [m, setM] = useState(src.month)
  const [key, setKey] = useState(src.partyKey)
  const parties = partyOptions(db, src.kind)
  const create = () => {
    const doc = duplicateDoc(db, src, m, key)
    update((db) => ({ ...db, docs: [...db.docs, doc] }))
    onCreated(doc.id, m)
  }
  return (
    <Modal title={`帳票の複製（${src.number}）`} onClose={onClose} info={<p>明細・備考などの中身をそのままコピーして、新しい{src.kind === 'invoice' ? '請求書' : '支払明細書'}を作ります。複製した帳票は「新規作成した帳票」に並び、受注案件一覧とは連動しません。</p>}>
      <div className="form">
        <label className="field"><span>複製先の月（番号・請求日・入金期日はこの月に合わせます）</span>
          <input type="month" value={m} onChange={(e) => e.target.value && setM(e.target.value)} />
        </label>
        <label className="field"><span>宛先</span>
          <select value={key} onChange={(e) => setKey(e.target.value)}>
            {!parties.some((p) => p.key === key) && <option value={key}>（元の宛先）</option>}
            {parties.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
          </select>
        </label>
        <div className="row">
          <span className="spacer" />
          <button className="ghost" onClick={onClose}>やめる</button>
          <button onClick={create}>複製して編集</button>
        </div>
      </div>
    </Modal>
  )
}

/** 帳票の宛先の選択肢（請求書＝請求先、支払明細書＝支払先） */
const partyOptions = (db: Store['db'], kind: BillingDoc['kind']) =>
  kind === 'invoice'
    ? db.clients.map((c) => ({ key: `client:${c.id}`, label: c.officialName ? `${c.name}（${c.officialName}）` : c.name }))
    : payeeList(db).filter((p) => p.kind !== 'self').map((p) => ({ key: p.key, label: p.officialName ? `${p.short}（${p.officialName}）` : p.short }))

/** 新規作成：種類と宛先（請求先・ドライバー管理に登録済みのもの）を選んで、白紙の帳票を作る */
function NewDocForm({ store, month, onClose, onCreated }: { store: Store; month: string; onClose: () => void; onCreated: (id: string) => void }) {
  const { db, update } = store
  const [kind, setKind] = useState<BillingDoc['kind']>('invoice')
  const [key, setKey] = useState('')
  const [m, setM] = useState(month)
  const parties = partyOptions(db, kind)
  const create = () => {
    if (!key) return alert('宛先を選んでください')
    const doc = { ...buildDoc(db, m, kind, key, nextDocNumber(db, m, kind)), lines: [{ date: '', text: '', amount: 0 }], manual: true, sourceTotal: undefined }
    update((db) => ({ ...db, docs: [...db.docs, doc] }))
    onCreated(doc.id)
  }
  return (
    <Modal title="帳票の新規作成" onClose={onClose} info={<p>受注案件一覧とは別に、白紙の帳票を作ります（例：スポットの追加請求、案件以外の請求など）。明細は作成後の画面で入力します。</p>}>
      <div className="form">
        <label className="field"><span>種類</span>
          <select value={kind} onChange={(e) => { setKind(e.target.value as BillingDoc['kind']); setKey('') }}>
            <option value="invoice">請求書</option>
            <option value="payment">支払明細書</option>
          </select>
        </label>
        <label className="field"><span>宛先（{kind === 'invoice' ? '請求先' : 'ドライバー管理'}に登録済みのものから選びます）</span>
          <select value={key} onChange={(e) => setKey(e.target.value)}>
            <option value="">選んでください</option>
            {parties.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
          </select>
        </label>
        <label className="field"><span>対象の月（番号・請求日の初期値に使います）</span>
          <input type="month" value={m} onChange={(e) => e.target.value && setM(e.target.value)} />
        </label>
        <div className="row">
          <span className="spacer" />
          <button className="ghost" onClick={onClose}>やめる</button>
          <button onClick={create}>作成して編集</button>
        </div>
      </div>
    </Modal>
  )
}
