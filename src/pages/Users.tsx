import { useState } from 'react'
import type { Store } from '../store'
import { stampText, uid } from '../store'
import type { User } from '../types'
import { FilterBar, RowEditButtons, matchText, useRowEdit } from '../components'

/** ログインするアカウント（事務所スタッフ）。名前は「最終更新者」として各画面に表示される */
export default function Users({ store }: { store: Store }) {
  const { db, update } = store
  const [draft, setDraft] = useState({ name: '', loginId: '', password: '' })
  const row = useRowEdit<User>()
  const [q, setQ] = useState('')
  const list = db.users.filter((u) => matchText(q, u.name, u.loginId))
  const setUser = (id: string, patch: Partial<User>) => update((db) => ({ ...db, users: db.users.map((x) => (x.id === id ? { ...x, ...patch } : x)) }))
  const dupId = (loginId: string, self?: string) => db.users.some((u) => u.id !== self && u.loginId === loginId.trim())

  return (
    <div className="page">
      <p className="muted small">
        ログインするアカウントです。各行の「編集」で書き換え、「保存」で確定します（パスワードは編集中だけ表示されます）。一人ひとつ作ると、案件などを変更したときに、その人の名前が「最終更新者」として残ります。
        名前を変えた場合は、次にログインしたときから新しい名前で記録されます。
      </p>
      <FilterBar active={!!q} shown={list.length} total={db.users.length} unit="人" onClear={() => setQ('')}>
        <input className="q" placeholder="名前・ログインIDで探す" value={q} onChange={(e) => setQ(e.target.value)} />
      </FilterBar>
      <div className="card scroll-x">
        <table className="user-table">
          <thead><tr><th>名前（最終更新者の表示）</th><th>ログインID</th><th>パスワード</th><th>最終更新</th><th></th></tr></thead>
          <tbody>
            {list.length === 0 && <tr><td colSpan={5} className="muted">条件に合うアカウントはありません。</td></tr>}
            {list.map((u) => {
              const ed = row.editing(u.id) && row.draft ? row.draft : null
              const del = (
                <button className="ghost small" disabled={db.users.length <= 1} title={db.users.length <= 1 ? 'アカウントが1つだけのときは削除できません' : undefined} onClick={() => {
                  if (!confirm(`${u.name}（${u.loginId}）のアカウントを削除しますか？\nこれまでの「最終更新者」の記録はそのまま残ります。`)) return
                  update((db) => ({ ...db, users: db.users.filter((x) => x.id !== u.id) }))
                }}>削除</button>
              )
              return ed ? (
                <tr key={u.id} className="row-editing">
                  <td><input value={ed.name} onChange={(e) => row.set({ name: e.target.value })} /></td>
                  <td><input value={ed.loginId} onChange={(e) => row.set({ loginId: e.target.value })} /></td>
                  <td><input value={ed.password} onChange={(e) => row.set({ password: e.target.value })} /></td>
                  <td className="small muted nowrap">{stampText(u) || '—'}</td>
                  <td><RowEditButtons editing onEdit={() => {}} onCancel={row.cancel} onSave={() => {
                    if (!row.dirty) return row.cancel() // 変更なし
                    const d = { ...ed, name: ed.name.trim(), loginId: ed.loginId.trim() }
                    if (!d.name || !d.loginId || !d.password) return alert('名前・ログインID・パスワードをすべて入力してください')
                    if (dupId(d.loginId, u.id)) return alert('そのログインIDはすでに使われています')
                    setUser(u.id, d)
                    row.cancel()
                  }} /></td>
                </tr>
              ) : (
                <tr key={u.id}>
                  <td><b>{u.name}</b></td>
                  <td>{u.loginId}</td>
                  <td className="muted">{'●'.repeat(Math.min(8, u.password.length))}</td>
                  <td className="small muted nowrap">{stampText(u) || '—'}</td>
                  <td><RowEditButtons editing={false} onEdit={() => row.start(u)} onSave={() => {}} onCancel={() => {}} extra={del} /></td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <div className="row wrap">
          <input placeholder="名前（例：事務 山本）" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          <input placeholder="ログインID" value={draft.loginId} onChange={(e) => setDraft({ ...draft, loginId: e.target.value })} />
          <input placeholder="パスワード" value={draft.password} onChange={(e) => setDraft({ ...draft, password: e.target.value })} />
          <button onClick={() => {
            const d = { name: draft.name.trim(), loginId: draft.loginId.trim(), password: draft.password }
            if (!d.name || !d.loginId || !d.password) return alert('名前・ログインID・パスワードをすべて入力してください')
            if (dupId(d.loginId)) return alert('そのログインIDはすでに使われています')
            update((db) => ({ ...db, users: [...db.users, { id: uid(), ...d }] }))
            setDraft({ name: '', loginId: '', password: '' })
          }}>追加</button>
        </div>
        <p className="small muted">※ サンプル版のため、パスワードはこのパソコンのブラウザにそのまま保存されます。本番版では安全な方法に置き換えます。</p>
      </div>
    </div>
  )
}
