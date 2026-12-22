import { useState } from 'react'
import type { Store } from '../store'
import { orderedRowKeys, stampText, uid } from '../store'
import type { Company, Driver, DriverKind } from '../types'
import { FilterBar, Info, Modal, RowEditButtons, matchText, useRowEdit } from '../components'
import { Ic } from '../icons'

const KIND_LABEL: Record<DriverKind, string> = { individual: '個人委託', company: '所属会社', employee: '自社正社員' }

export default function Drivers({ store }: { store: Store }) {
  const { db } = store
  const [edit, setEdit] = useState<Driver | null>(null)
  const [q, setQ] = useState('')
  // 所属（区分・委託会社）と、予定表に出すかどうかで絞り込み
  const [group, setGroup] = useState('') // '' | 'employee' | 'individual' | 'company' | 'c:会社ID'
  const [shown, setShown] = useState<'' | 'on' | 'off'>('')
  const digits = (x: string) => x.replace(/\D/g, '')
  const list = db.drivers.filter((d) =>
    (!q || `${d.fullName}${d.kana}${d.displayName}${d.phone}`.includes(q) || (!!digits(q) && digits(d.phone).includes(digits(q)))) &&
    (!group || (group.startsWith('c:') ? d.companyId === group.slice(2) : d.kind === group)) &&
    (!shown || (shown === 'on') === d.showOnCalendar))
  const filtered = !!(q || group || shown)

  return (
    <div className="page">
      <div className="toolbar">
        <input placeholder="検索（氏名・かな・電話）" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={group} onChange={(e) => setGroup(e.target.value)}>
          <option value="">所属：すべて</option>
          <option value="employee">自社正社員</option>
          <option value="individual">個人委託</option>
          <option value="company">所属会社（すべての会社）</option>
          {db.companies.map((c) => <option key={c.id} value={`c:${c.id}`}>　{c.name}</option>)}
        </select>
        <select value={shown} onChange={(e) => setShown(e.target.value as typeof shown)}>
          <option value="">予定表：すべて</option>
          <option value="on">常時表示のみ</option>
          <option value="off">非表示のみ</option>
        </select>
        {filtered && (
          <>
            <span className="small muted">{list.length}名 / {db.drivers.length}名</span>
            <button className="ghost small" onClick={() => { setQ(''); setGroup(''); setShown('') }}>絞り込みを解除</button>
          </>
        )}
        <button onClick={() => setEdit({ id: uid(), fullName: '', kana: '', phone: '', displayName: '', kind: 'individual', showOnCalendar: true })}>＋ ドライバー登録</button>
      </div>
      <div className="card scroll-x">
        <table>
          <thead>
            <tr><th>表示名</th><th>氏名 / かな</th><th>電話番号</th><th>区分</th><th>予定表に常時表示</th><th></th></tr>
          </thead>
          <tbody>
            {list.length === 0 && <tr><td colSpan={6} className="muted">条件に合うドライバーはいません。</td></tr>}
            {list.map((d) => (
              <tr key={d.id}>
                <td><b>{d.displayName}</b></td>
                <td>{d.fullName}<div className="muted small">{d.kana}</div></td>
                <td><a href={`tel:${d.phone}`}>{d.phone}</a></td>
                <td>{KIND_LABEL[d.kind]}{d.companyId && <div className="muted small">{db.companies.find((c) => c.id === d.companyId)?.name}{d.ownRow && '・独立行'}</div>}</td>
                <td>{d.showOnCalendar ? '○' : <span className="muted">非表示</span>}</td>
                <td className="nowrap">
                  <button className="ghost small" onClick={() => setEdit(d)}>編集</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <RowOrderEditor store={store} />

      {edit && <DriverForm store={store} initial={edit} onClose={() => setEdit(null)} />}
    </div>
  )
}

function DriverForm({ store, initial, onClose }: { store: Store; initial: Driver; onClose: () => void }) {
  const { db, update } = store
  const [d, setD] = useState(initial)
  const set = <K extends keyof Driver>(k: K, v: Driver[K]) => setD((x) => ({ ...x, [k]: v }))
  const exists = db.drivers.some((x) => x.id === d.id)
  return (
    <Modal title={exists ? 'ドライバー編集' : 'ドライバー登録'} onClose={onClose} stamp={db.drivers.find((x) => x.id === d.id)}>
      <div className="form">
        <div className="grid2">
          <label className="field"><span>フルネーム *</span><input value={d.fullName} onChange={(e) => set('fullName', e.target.value)} /></label>
          <label className="field"><span>読み仮名</span><input value={d.kana} onChange={(e) => set('kana', e.target.value)} /></label>
          <label className="field"><span>電話番号</span><input type="tel" value={d.phone} onChange={(e) => set('phone', e.target.value)} /></label>
          <label className="field"><span>表示名（予定表に表示） *</span><input value={d.displayName} onChange={(e) => set('displayName', e.target.value)} /></label>
          <label className="field"><span>区分</span>
            <select value={d.kind} onChange={(e) => set('kind', e.target.value as DriverKind)}>
              {Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          {d.kind === 'company' && (
            <label className="field"><span>所属会社</span>
              <select value={d.companyId ?? ''} onChange={(e) => set('companyId', e.target.value || undefined)}>
                <option value="">選択してください</option>
                {db.companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
          )}
        </div>
        <label className="inline"><input type="checkbox" checked={d.showOnCalendar} onChange={(e) => set('showOnCalendar', e.target.checked)} />予定表に常に表示する（オフでも案件がある週は表示）</label>
        {d.kind === 'individual' && (
          <div className="grid2">
            <label className="field"><span>郵便番号（支払明細書の宛先）</span><input value={d.zip ?? ''} onChange={(e) => set('zip', e.target.value)} /></label>
            <label className="field"><span>住所（支払明細書の宛先）</span><input value={d.address ?? ''} onChange={(e) => set('address', e.target.value)} /></label>
          </div>
        )}
        {d.kind === 'company' && (
          <label className="inline"><input type="checkbox" checked={!!d.ownRow} onChange={(e) => set('ownRow', e.target.checked)} />会社の行とは別に、独立した行で表示する</label>
        )}
        <div className="actions">
          {exists && (
            <button className="danger-btn" onClick={() => {
              if (!confirm('削除しますか？担当案件は「担当者未定」になります')) return
              update((db) => ({ ...db, drivers: db.drivers.filter((x) => x.id !== d.id), jobs: db.jobs.map((j) => (j.driverId === d.id ? { ...j, driverId: null } : j)) }))
              onClose()
            }}>削除</button>
          )}
          <span className="spacer" />
          <button className="ghost" onClick={onClose}>キャンセル</button>
          <button onClick={() => {
            if (!d.fullName || !d.displayName) return alert('フルネームと表示名は必須です')
            if (d.kind === 'company' && !d.companyId) return alert('所属会社を選択してください')
            const clean = d.kind === 'company' ? d : { ...d, companyId: undefined, ownRow: undefined }
            update((db) => ({ ...db, drivers: exists ? db.drivers.map((x) => (x.id === d.id ? clean : x)) : [...db.drivers, clean] }))
            onClose()
          }}>保存</button>
        </div>
      </div>
    </Modal>
  )
}

function CompanyEditor({ store }: { store: Store }) {
  const { db, update } = store
  const [name, setName] = useState('')
  const row = useRowEdit<Company>()
  const [q, setQ] = useState('')
  const list = db.companies.filter((c) => matchText(q, c.name, c.officialName, c.address, c.zip, ...db.drivers.filter((d) => d.companyId === c.id).map((d) => `${d.displayName} ${d.fullName}`)))
  const setCompany = (id: string, patch: Partial<Company>) => update((db) => ({ ...db, companies: db.companies.map((x) => (x.id === id ? { ...x, ...patch } : x)) }))
  return (
    <section className="card">
      <div className="with-info"><h3>委託業者（所属会社）</h3><Info label="この画面の説明"><p>ドライバーが所属する委託業者を登録します。各行の「編集」で書き換え、「保存」で確定します。</p><p>画面には「略称」を表示し、支払明細書には「正式名称・敬称・住所」を印字します。ドライバーの所属は「ドライバー情報」の各ドライバーの編集画面で選びます。</p></Info></div>
      <FilterBar active={!!q} shown={list.length} total={db.companies.length} unit="社" onClear={() => setQ('')}>
        <input className="q" placeholder="会社名・住所・所属ドライバーで探す" value={q} onChange={(e) => setQ(e.target.value)} />
      </FilterBar>
      <div className="scroll-x">
        <table className="client-table">
          <thead><tr><th>略称（画面表示）</th><th>正式名称（支払明細書）</th><th>敬称</th><th>郵便番号</th><th>住所</th><th>人数</th><th>最終更新</th><th></th></tr></thead>
          <tbody>
            {list.length === 0 && <tr><td colSpan={8} className="muted">条件に合う委託業者はありません。</td></tr>}
            {list.map((c) => {
              const ed = row.editing(c.id) && row.draft ? row.draft : null
              const count = db.drivers.filter((d) => d.companyId === c.id).length
              return ed ? (
                <tr key={c.id} className="row-editing">
                  <td><input value={ed.name} onChange={(e) => row.set({ name: e.target.value })} /></td>
                  <td><input value={ed.officialName ?? ''} placeholder={ed.name} onChange={(e) => row.set({ officialName: e.target.value })} /></td>
                  <td>
                    <select value={ed.honorific ?? '御中'} onChange={(e) => row.set({ honorific: e.target.value })}>
                      <option>御中</option><option>様</option>
                    </select>
                  </td>
                  <td><input className="zip" value={ed.zip ?? ''} onChange={(e) => row.set({ zip: e.target.value })} /></td>
                  <td><input value={ed.address ?? ''} onChange={(e) => row.set({ address: e.target.value })} /></td>
                  <td>{count}名</td>
                  <td className="stamp-cell">{stampText(c) || '—'}</td>
                  <td><RowEditButtons editing onEdit={() => {}} onCancel={row.cancel} onSave={() => {
                    if (!row.dirty) return row.cancel() // 変更なし
                    if (!ed.name.trim()) return alert('略称を入力してください')
                    setCompany(c.id, { ...ed, name: ed.name.trim() })
                    row.cancel()
                  }} /></td>
                </tr>
              ) : (
                <tr key={c.id}>
                  <td><b>{c.name}</b></td>
                  <td>{c.officialName || <span className="muted">（略称と同じ）</span>}</td>
                  <td>{c.honorific ?? '御中'}</td>
                  <td>{c.zip}</td>
                  <td>{c.address}</td>
                  <td>{count}名</td>
                  <td className="stamp-cell">{stampText(c) || '—'}</td>
                  <td><RowEditButtons editing={false} onEdit={() => row.start(c)} onSave={() => {}} onCancel={() => {}} /></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="row">
        <input placeholder="会社名（略称）" value={name} onChange={(e) => setName(e.target.value)} />
        <button onClick={() => { if (!name) return; update((db) => ({ ...db, companies: [...db.companies, { id: uid(), name }] })); setName('') }}>追加</button>
      </div>
    </section>
  )
}

/** 予定表の行の並び順。ドラッグ（または▲▼）で入れ替える。会社内のドライバーの並びも変更できる */
function RowOrderEditor({ store }: { store: Store }) {
  const { db, update } = store
  const keys = orderedRowKeys(db)
  // ドラッグ中のもの（行＝"row:キー"／会社内のドライバー＝"in:ドライバーID"）と、落とす位置
  const [drag, setDrag] = useState('')
  const [over, setOver] = useState<{ id: string; after: boolean } | null>(null)
  const swap = <T,>(arr: T[], i: number, j: number) => {
    const a = [...arr]
    ;[a[i], a[j]] = [a[j], a[i]]
    return a
  }
  const moveRow = (i: number, dir: -1 | 1) => update((db) => ({ ...db, rowOrder: swap(orderedRowKeys(db), i, i + dir) }))
  const sameCompany = (db: Store['db'], d: Driver) => db.drivers.filter((x) => x.companyId === d.companyId && !x.ownRow)
  const moveInCompany = (driverId: string, dir: -1 | 1) =>
    update((db) => {
      const d = db.drivers.find((x) => x.id === driverId)!
      const same = sameCompany(db, d)
      const other = same[same.findIndex((x) => x.id === driverId) + dir]
      if (!other) return db
      return { ...db, drivers: swap(db.drivers, db.drivers.indexOf(d), db.drivers.indexOf(other)) }
    })
  /** 行を target の前（after=false）か後ろに移す */
  const dropRow = (from: string, target: string, after: boolean) =>
    update((db) => {
      const list = orderedRowKeys(db).filter((k) => k !== from)
      list.splice(list.indexOf(target) + (after ? 1 : 0), 0, from)
      return { ...db, rowOrder: list }
    })
  /** 会社内のドライバーを target の前か後ろに移す（同じ会社の中だけ） */
  const dropInner = (fromId: string, targetId: string, after: boolean) =>
    update((db) => {
      const d = db.drivers.find((x) => x.id === fromId)
      const t = db.drivers.find((x) => x.id === targetId)
      if (!d || !t || d.companyId !== t.companyId) return db
      const list = db.drivers.filter((x) => x.id !== fromId)
      list.splice(list.indexOf(t) + (after ? 1 : 0), 0, d)
      return { ...db, drivers: list }
    })
  const label = (key: string) => {
    const [t, id] = key.split(':')
    if (t === 'c') return <><Ic name="building" size={14} /> {db.companies.find((c) => c.id === id)?.name}</>
    const d = db.drivers.find((x) => x.id === id)!
    const company = d.ownRow && d.kind === 'company' ? `（${db.companies.find((c) => c.id === d.companyId)?.name}所属・独立行）` : ''
    return `${d.displayName}${d.kind === 'employee' ? '（社員）' : ''}${company}${d.showOnCalendar ? '' : '　※通常非表示'}`
  }
  const end = () => { setDrag(''); setOver(null) }
  /** ドラッグ中の位置（項目の上半分なら前、下半分なら後ろ） */
  const overHandler = (id: string, accepts: boolean) => (e: React.DragEvent) => {
    if (!accepts) return
    e.preventDefault()
    e.stopPropagation()
    const r = e.currentTarget.getBoundingClientRect()
    const after = e.clientY > r.top + r.height / 2
    if (over?.id !== id || over.after !== after) setOver({ id, after })
  }
  const cls = (id: string, base: string) => `${base} ${drag === id ? 'dragging' : ''} ${over?.id === id ? (over.after ? 'drop-after' : 'drop-before') : ''}`
  return (
    <section className="card">
      <div className="with-info"><h3>予定表の表示順</h3><Info label="表示順の説明"><p>左の「⠿」をつかんで上下にドラッグすると、予定表の行の順番を入れ替えられます（▲▼でも動かせます）。</p><p>委託会社の中のドライバーも、会社の中でドラッグして並べ替えられます。予定表の画面でドライバー名をドラッグしても入れ替えられます。</p></Info></div>
      <ol className="order-list">
        {keys.map((k, i) => {
          const rowId = `row:${k}`
          const members = k.startsWith('c:') ? db.drivers.filter((d) => d.companyId === k.slice(2) && !d.ownRow) : []
          return (
            <li
              key={k}
              className={cls(rowId, 'order-item')}
              draggable
              onDragStart={(e) => { e.dataTransfer.setData('text/plain', rowId); e.dataTransfer.effectAllowed = 'move'; setDrag(rowId) }}
              onDragEnd={end}
              onDragOver={overHandler(rowId, drag.startsWith('row:') && drag !== rowId)}
              onDrop={(e) => {
                if (!drag.startsWith('row:')) return
                e.preventDefault()
                if (over && drag !== rowId) dropRow(drag.slice(4), k, over.after)
                end()
              }}
            >
              <div className="row">
                <span className="grip" aria-hidden>⠿</span>
                <span className="spacer">{label(k)}</span>
                <button className="ghost small" disabled={i === 0} onClick={() => moveRow(i, -1)} aria-label="上へ">▲</button>
                <button className="ghost small" disabled={i === keys.length - 1} onClick={() => moveRow(i, 1)} aria-label="下へ">▼</button>
              </div>
              {members.length > 0 && (
                <ol className="order-list inner">
                  {members.map((d, j, arr) => {
                    const inId = `in:${d.id}`
                    const dragged = drag.startsWith('in:') ? db.drivers.find((x) => x.id === drag.slice(3)) : undefined
                    return (
                      <li
                        key={d.id}
                        className={cls(inId, 'order-item inner-item')}
                        draggable
                        onDragStart={(e) => { e.stopPropagation(); e.dataTransfer.setData('text/plain', inId); e.dataTransfer.effectAllowed = 'move'; setDrag(inId) }}
                        onDragEnd={(e) => { e.stopPropagation(); end() }}
                        onDragOver={overHandler(inId, !!dragged && dragged.id !== d.id && dragged.companyId === d.companyId)}
                        onDrop={(e) => {
                          if (!drag.startsWith('in:')) return
                          e.preventDefault()
                          e.stopPropagation()
                          if (over && drag !== inId) dropInner(drag.slice(3), d.id, over.after)
                          end()
                        }}
                      >
                        <div className="row">
                          <span className="grip" aria-hidden>⠿</span>
                          <span className="spacer">{d.displayName}</span>
                          <button className="ghost small" disabled={j === 0} onClick={() => moveInCompany(d.id, -1)} aria-label="上へ">▲</button>
                          <button className="ghost small" disabled={j === arr.length - 1} onClick={() => moveInCompany(d.id, 1)} aria-label="下へ">▼</button>
                        </div>
                      </li>
                    )
                  })}
                </ol>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

/** 左メニュー「ドライバー管理 › 委託業者登録」 */
export function CompaniesPage({ store }: { store: Store }) {
  return <div className="page"><CompanyEditor store={store} /></div>
}
