import { useState } from 'react'
import type { Store } from '../store'
import { stampText, uid } from '../store'
import type { Client } from '../types'
import { FilterBar, Info, RowEditButtons, matchText, useRowEdit } from '../components'

const PALETTE = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6', '#64748b']

export default function Clients({ store }: { store: Store }) {
  const { db, update } = store
  const [name, setName] = useState('')
  const [color, setColor] = useState(PALETTE[db.clients.length % PALETTE.length])
  const row = useRowEdit<Client>()
  const [q, setQ] = useState('')
  const list = db.clients.filter((c) => matchText(q, c.name, c.officialName, c.address, c.zip))
  const setClient = (id: string, patch: Partial<Client>) => update((db) => ({ ...db, clients: db.clients.map((x) => (x.id === id ? { ...x, ...patch } : x)) }))

  return (
    <div className="page">
      <FilterBar active={!!q} shown={list.length} total={db.clients.length} unit="社" onClear={() => setQ('')}>
        <Info label="この画面の説明"><p>各行の「編集」で書き換え、「保存」で確定します。</p><p>ここで設定した色が予定表の案件カードに自動で反映されます。画面には「略称」を表示し、請求書には「正式名称・敬称・住所」を印字します。</p></Info>
        <input className="q" placeholder="略称・正式名称・住所で探す" value={q} onChange={(e) => setQ(e.target.value)} />
      </FilterBar>
      <div className="card scroll-x">
        <table className="client-table">
          <thead><tr><th>色</th><th>略称（画面表示）</th><th>正式名称（請求書）</th><th>敬称</th><th>郵便番号</th><th>住所</th><th>案件数</th><th>最終更新</th><th></th></tr></thead>
          <tbody>
            {list.length === 0 && <tr><td colSpan={9} className="muted">条件に合う請求先はありません。</td></tr>}
            {list.map((c) => {
              const ed = row.editing(c.id) && row.draft ? row.draft : null
              return ed ? (
                <tr key={c.id} className="row-editing">
                  <td><input type="color" value={ed.color} onChange={(e) => row.set({ color: e.target.value })} /></td>
                  <td><input value={ed.name} onChange={(e) => row.set({ name: e.target.value })} /></td>
                  <td><input value={ed.officialName ?? ''} placeholder={ed.name} onChange={(e) => row.set({ officialName: e.target.value })} /></td>
                  <td>
                    <select value={ed.honorific ?? '御中'} onChange={(e) => row.set({ honorific: e.target.value })}>
                      <option>御中</option><option>様</option>
                    </select>
                  </td>
                  <td><input className="zip" value={ed.zip ?? ''} onChange={(e) => row.set({ zip: e.target.value })} /></td>
                  <td><input value={ed.address ?? ''} onChange={(e) => row.set({ address: e.target.value })} /></td>
                  <td>{db.jobs.filter((j) => j.clientId === c.id).length}</td>
                  <td className="stamp-cell">{stampText(c) || '—'}</td>
                  <td><RowEditButtons editing onEdit={() => {}} onCancel={row.cancel} onSave={() => {
                    if (!row.dirty) return row.cancel() // 変更なし
                    if (!ed.name.trim()) return alert('略称を入力してください')
                    setClient(c.id, { ...ed, name: ed.name.trim() })
                    row.cancel()
                  }} /></td>
                </tr>
              ) : (
                <tr key={c.id}>
                  <td><span className="swatch" style={{ background: c.color }} /></td>
                  <td><b>{c.name}</b></td>
                  <td>{c.officialName || <span className="muted">（略称と同じ）</span>}</td>
                  <td>{c.honorific ?? '御中'}</td>
                  <td>{c.zip}</td>
                  <td>{c.address}</td>
                  <td>{db.jobs.filter((j) => j.clientId === c.id).length}</td>
                  <td className="stamp-cell">{stampText(c) || '—'}</td>
                  <td>
                    <RowEditButtons editing={false} onEdit={() => row.start(c)} onSave={() => {}} onCancel={() => {}} extra={
                      <button className="ghost small" onClick={() => {
                        if (!confirm(`${c.name} を削除しますか？`)) return
                        update((db) => ({ ...db, clients: db.clients.filter((x) => x.id !== c.id), jobs: db.jobs.map((j) => (j.clientId === c.id ? { ...j, clientId: null } : j)) }))
                      }}>削除</button>
                    } />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <div className="row">
          <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
          <input placeholder="略称" value={name} onChange={(e) => setName(e.target.value)} />
          <button onClick={() => {
            if (!name) return
            update((db) => ({ ...db, clients: [...db.clients, { id: uid(), name, color }] }))
            setName('')
            setColor(PALETTE[(db.clients.length + 1) % PALETTE.length])
          }}>追加</button>
        </div>
      </div>
    </div>
  )
}
