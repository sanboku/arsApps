import type { Store } from '../store'
import { useMonth, yen } from '../store'
import { Info } from '../components'
import { employeeSales } from '../billing'

/** 前後の月（YYYY-MM） */
const shiftMonth = (ym: string, n: number) => {
  const d = new Date(+ym.slice(0, 4), +ym.slice(5, 7) - 1 + n, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}
const monthLabel = (ym: string) => `${+ym.slice(5, 7)}月`

/** 社員売上：自社正社員ごとの売上（請求額）。月末集計案件の分は稼働日数で按分 */
export default function EmployeeSalesPage({ store }: { store: Store }) {
  const { db } = store
  const [month, setMonth] = useMonth()
  const rows = employeeSales(db, month)
  const sum = (k: 'count' | 'distance' | 'advance' | 'bill' | 'monthlyDays' | 'monthlyBill' | 'total') => rows.reduce((s, r) => s + r[k], 0)
  // 直近6か月の推移（選んだ月を含む）
  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(month, i - 5))
  const history = months.map((m) => employeeSales(db, m))
  const max = Math.max(1, ...history.flat().map((r) => r.total))

  return (
    <div className="page wide">
      <div className="toolbar">
        <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
        <span className="small muted">自社正社員が担当した案件の売上（請求額・税抜）です。社員には支払がないので、請求額をそのまま売上としています。</span>
      </div>

      <div className="stats">
        <div className="stat"><span>社員の売上 合計</span><b>{yen(sum('total'))}</b></div>
        <div className="stat"><span>日々の案件</span><b>{yen(sum('bill'))}<small>{sum('count')}件</small></b></div>
        <div className="stat"><span>月末集計案件（按分）</span><b>{yen(sum('monthlyBill'))}<small>{sum('monthlyDays')}日</small></b></div>
      </div>

      <div className="card scroll-x">
        <div className="with-info"><h3>{monthLabel(month)}の社員別売上</h3><Info label="この画面の説明"><p>月末集計案件の売上は、受注案件一覧で入力した請求額（先方のデータ）を、その社員の稼働日数の割合で分けた金額です。</p><p>請求が定額の複数台案件は、請求額が1台目の担当者に計上されます。</p></Info></div>
        {rows.length === 0 ? (
          <p className="muted">自社正社員が登録されていません。「ドライバー」で区分を「自社正社員」にすると、ここに表示されます。</p>
        ) : (
          <table className="sales-table">
            <thead>
              <tr>
                <th>社員</th>
                <th className="right">日々の案件</th>
                <th className="right">距離(km)</th>
                <th className="right">立替金</th>
                <th className="right">売上（日々の案件）</th>
                <th className="right">月末集計案件の稼働</th>
                <th className="right">売上（月末集計案件）</th>
                <th className="right">売上 合計</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.driverId}>
                  <td><b>{r.name}</b></td>
                  <td className="right">{r.count}件</td>
                  <td className="right">{r.distance.toLocaleString()}</td>
                  <td className="right">{r.advance ? yen(r.advance) : '—'}</td>
                  <td className="right">{yen(r.bill)}</td>
                  <td className="right">{r.monthlyDays ? `${r.monthlyDays}日` : '—'}</td>
                  <td className="right">{r.monthlyBill ? yen(r.monthlyBill) : '—'}</td>
                  <td className="right"><b>{yen(r.total)}</b></td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th>合計</th>
                <th className="right">{sum('count')}件</th>
                <th className="right">{sum('distance').toLocaleString()}</th>
                <th className="right">{sum('advance') ? yen(sum('advance')) : '—'}</th>
                <th className="right">{yen(sum('bill'))}</th>
                <th className="right">{sum('monthlyDays') ? `${sum('monthlyDays')}日` : '—'}</th>
                <th className="right">{sum('monthlyBill') ? yen(sum('monthlyBill')) : '—'}</th>
                <th className="right">{yen(sum('total'))}</th>
              </tr>
            </tfoot>
          </table>
        )}
      </div>

      {rows.length > 0 && (
        <div className="card scroll-x">
          <h3>直近6か月の推移</h3>
          <table className="sales-table history">
            <thead>
              <tr>
                <th>社員</th>
                {months.map((m) => <th key={m} className={`right ${m === month ? 'cur' : ''}`}>{monthLabel(m)}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.driverId}>
                  <td><b>{r.name}</b></td>
                  {history.map((h, i) => {
                    const v = h.find((x) => x.driverId === r.driverId)?.total ?? 0
                    return (
                      <td key={months[i]} className={`right ${months[i] === month ? 'cur' : ''}`}>
                        <div>{v ? yen(v) : '—'}</div>
                        <div className="bar" aria-hidden><span style={{ width: `${(v / max) * 100}%` }} /></div>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th>合計</th>
                {history.map((h, i) => <th key={months[i]} className={`right ${months[i] === month ? 'cur' : ''}`}>{yen(h.reduce((s, r) => s + r.total, 0))}</th>)}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  )
}
