import type { Store } from '../store'
import { Icon } from '../icons'
import { addDays, covers, daysUntil, fmtMD, routeText, today, weekStart } from '../store'

const TILES = [
  { key: 'schedule', title: '案件予定表', desc: 'ドライバー×日付で案件を管理' },
  { key: 'ledger', title: '受注案件一覧', desc: '請求額・支払額・月の締め' },
  { key: 'monthly', title: '月末集計案件管理', desc: '配送表で月末に精算する案件' },
  { key: 'rates', title: '定番案件・単価管理', desc: 'よく出る案件の内容と金額' },
  { key: 'docs', title: '帳票作成', desc: '請求書・支払明細書・PDF' },
  { key: 'employee', title: '社員売上', desc: '自社正社員ごとの売上と推移' },
  { key: 'charts', title: 'グラフ', desc: '請求先ごとの売上（7月始まりの年度）' },
  { key: 'drivers', title: 'ドライバー管理', desc: 'ドライバー情報・委託業者・表示順' },
  { key: 'clients', title: '請求先', desc: '略称・正式名称・カードの色' },
  { key: 'vehicles', title: '車両管理', desc: '車検・修理・貸出' },
  { key: 'settings', title: '自社情報', desc: '帳票の発行元・振込先' },
  { key: 'users', title: 'アカウント', desc: 'ログインする人と最終更新者の名前' },
  { key: 'retailRates', title: '雑貨：単価管理', desc: '商品ごと・請求先ごとの売値' },
  { key: 'retailDocs', title: '雑貨：帳票作成', desc: '雑貨の請求書（軽減税率対応）' },
  { key: 'retailClients', title: '雑貨：請求先管理', desc: '雑貨の請求先' },
]

export default function Home({ store }: { store: Store }) {
  const { db } = store
  const t = today()
  const ws = weekStart(t)
  const we = addDays(ws, 6)
  const todayJobs = db.jobs.filter((j) => covers(j, t)) // 複数日の案件は期間中ずっと数える
  const unassigned = db.jobs.filter((j) => !j.driverId && j.date >= t && j.date <= we)
  const inspections = [...db.vehicles]
    .sort((a, b) => a.inspectionDate.localeCompare(b.inspectionDate))
    .filter((v) => daysUntil(v.inspectionDate) <= 60)

  return (
    <div className="page">
      <div className="stats home-stats">
        <div className="stat"><span>本日の案件</span><b>{todayJobs.length}件</b></div>
        <div className={`stat ${unassigned.length ? 'warn' : ''}`}><span>今週の担当未定</span><b>{unassigned.length}件</b></div>
        <div className={`stat ${inspections.length ? 'warn' : ''}`}><span>60日以内の車検</span><b>{inspections.length}台</b></div>
      </div>

      <div className="tiles">
        {TILES.map((x) => (
          <a key={x.key} href={`#${x.key}`} className="tile">
            <span className="icon"><Icon name={x.key} /></span>
            <b>{x.title}</b>
            <span className="muted small">{x.desc}</span>
          </a>
        ))}
      </div>

      <div className="grid2">
        <section className="card">
          <h3>車両ダッシュボード</h3>
          <table>
            <thead><tr><th>車両</th><th>車検満了</th><th>貸出先</th><th>最終使用</th></tr></thead>
            <tbody>
              {db.vehicles.map((v) => {
                const left = daysUntil(v.inspectionDate)
                return (
                  <tr key={v.id}>
                    <td>{v.name}<div className="muted small">{v.plate}</div></td>
                    <td className={left <= 30 ? 'danger' : left <= 60 ? 'warn-text' : ''}>
                      {v.inspectionDate}<div className="small">あと{left}日</div>
                    </td>
                    <td>{v.lentTo || '—'}</td>
                    <td>{v.lastUsed || '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </section>
        <section className="card">
          <h3>今週の担当未定案件</h3>
          {unassigned.length === 0 ? (
            <p className="muted">なし</p>
          ) : (
            <ul className="list">
              {unassigned.map((j) => (
                <li key={j.id}>
                  {fmtMD(j.date)} {db.clients.find((c) => c.id === j.clientId)?.name ?? '請求先未設定'}：{routeText(j)}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}
