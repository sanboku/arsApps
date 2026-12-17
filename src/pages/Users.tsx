import { useState } from 'react'
import type { Store } from '../store'
import { stampText, uid } from '../store'
import type { User } from '../types'

/** ログインするアカウント（事務所スタッフ）。名前は「最終更新者」として各画面に表示される */
export default function Users({ store }: { store: Store }) {
  const { db, update } = store
  const [draft, setDraft] = useState({ name: '', loginId: '', password: '' })
  const setUser = (id: string, patch: Partial<User>) => update((db) => ({ ...db, users: db.users.map((x) => (x.id === id ? { ...x, ...patch } : x)) }))
  const dupId = (loginId: string, self?: string) => db.users.some((u) => u.id !== self && u.loginId === loginId.trim())

  return (
    <div className="page">
      <p className="muted small">
        ログインするアカウントです。一人ひとつ作ると、案件などを変更したときに、その人の名前が「最終更新者」として残ります。
        名前を変えた場合は、次にログインしたときから新しい名前で記録されます。
      </p>
      <div className="card scroll-x">
        <table className="user-table">
          <thead><tr><th>名前（最終更新者の表示）</th><th>ログインID</th><th>パスワード</th><th>最終更新</th><th></th></tr></thead>
          <tbody>
            {db.users.map((u) => (
              <tr key={u.id}>
                <td><input value={u.name} onChange={(e) => setUser(u.id, { name: e.target.value })} /></td>
                <td>
                  <input value={u.loginId} onChange={(e) => !dupId(e.target.value, u.id) && setUser(u.id, { loginId: e.target.value })} />
                </td>
                <td><input value={u.password} onChange={(e) => setUser(u.id, { password: e.target.value })} /></td>
                <td className="small muted nowrap">{stampText(u) || '—'}</td>
                <td>
                  <button className="ghost small" disabled={db.users.length <= 1} title={db.users.length <= 1 ? 'アカウントが1つだけのときは削除できません' : undefined} onClick={() => {
                    if (!confirm(`${u.name}（${u.loginId}）のアカウントを削除しますか？\nこれまでの「最終更新者」の記録はそのまま残ります。`)) return
                    update((db) => ({ ...db, users: db.users.filter((x) => x.id !== u.id) }))
                  }}>削除</button>
                </td>
              </tr>
            ))}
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
