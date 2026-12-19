import { useState } from 'react'
import type { User } from '../types'

/**
 * サンプル用の簡易ログイン（アカウントは「アカウント」画面で管理）。
 * 本番では Supabase Auth 等に置き換え、パスワードはサーバー側で検証する。
 */
export default function Login({ users, onLogin }: { users: User[]; onLogin: (name: string) => void }) {
  const [id, setId] = useState('')
  const [pw, setPw] = useState('')
  const [err, setErr] = useState('')
  return (
    <div className="login">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          const u = users.find((x) => x.loginId === id.trim() && x.password === pw)
          if (u) onLogin(u.name)
          else setErr('IDまたはパスワードが違います')
        }}
      >
        <img className="login-logo" src={`${import.meta.env.BASE_URL}company-logo.png`} alt="ars" />
        <h1>arsApps</h1>
        <p className="muted">社内ポータル（サンプル版）</p>
        <label>ログインID<input value={id} onChange={(e) => setId(e.target.value)} autoFocus /></label>
        <label>パスワード<input type="password" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
        {err && <p className="error">{err}</p>}
        <button type="submit">ログイン</button>
        <p className="muted small">サンプル: admin / password（ほかに staff / password）</p>
      </form>
    </div>
  )
}
