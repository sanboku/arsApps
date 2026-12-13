import { useEffect, useMemo, useRef, useState } from 'react'
import type { Store } from '../store'
import { today, yen } from '../store'
import { monthSummary } from '../billing'

/**
 * グラフ：請求先ごとの売上（請求額・税抜）を、7月始まりの1年（年度）で月ごとに積み上げ棒で表示。
 * 色は請求先の登録順に固定（検証済みの8色。CVD・明度の基準を満たす順番）。9社目以降は「その他」にまとめる。
 */
const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647']
const OTHER = '#9aa1b8'

/** 年度の開始年（7月〜翌6月）。12月なら同じ年、3月なら前の年 */
const fiscalYearOf = (ymd: string) => (+ymd.slice(5, 7) >= 7 ? +ymd.slice(0, 4) : +ymd.slice(0, 4) - 1)
const fyMonths = (fy: number) =>
  Array.from({ length: 12 }, (_, i) => {
    const m = ((6 + i) % 12) + 1
    return `${m >= 7 ? fy : fy + 1}-${String(m).padStart(2, '0')}`
  })
const mLabel = (ym: string) => `${+ym.slice(5, 7)}月`
/** 軸の目盛り用：万円で短く */
const man = (n: number) => (n === 0 ? '0' : n >= 10000 ? `${(n / 10000).toLocaleString(undefined, { maximumFractionDigits: 1 })}万` : n.toLocaleString())
/** きりのよい目盛り幅 */
function niceStep(max: number, ticks = 5) {
  const raw = max / ticks
  const pow = 10 ** Math.floor(Math.log10(raw || 1))
  const f = raw / pow
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * pow
}

type Series = { key: string; name: string; color: string }

export default function Charts({ store }: { store: Store }) {
  const { db } = store
  const [fy, setFy] = useState(() => fiscalYearOf(today()))
  const [hover, setHover] = useState<{ m: number; s: string; x: number; y: number } | null>(null)
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const wrap = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(900)
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [])

  const months = fyMonths(fy)
  // 請求先の並び（登録順）で色を固定。9社目以降と請求先未設定は「その他」
  const series: Series[] = useMemo(() => {
    const list: Series[] = db.clients.slice(0, SERIES.length).map((c, i) => ({ key: `client:${c.id}`, name: c.name, color: SERIES[i] }))
    list.push({ key: 'other', name: 'その他', color: OTHER })
    return list
  }, [db.clients])
  const keyOf = (k: string) => (series.some((s) => s.key === k) ? k : 'other')

  // 月 × 請求先 の売上（月末集計案件の請求額も含む）
  const data = useMemo(
    () =>
      months.map((m) => {
        const row: Record<string, number> = {}
        for (const r of monthSummary(db, m).byClient) row[keyOf(r.key)] = (row[keyOf(r.key)] ?? 0) + r.bill
        return row
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [db, fy, series],
  )
  const used = series.filter((s) => data.some((row) => (row[s.key] ?? 0) > 0))
  const shown = used.filter((s) => !hidden.has(s.key))
  const totals = data.map((row) => shown.reduce((t, s) => t + (row[s.key] ?? 0), 0))
  const yearTotal = data.reduce((t, row) => t + used.reduce((u, s) => u + (row[s.key] ?? 0), 0), 0)
  const activeMonths = data.filter((row) => used.some((s) => (row[s.key] ?? 0) > 0)).length
  const byClientYear = used.map((s) => ({ ...s, total: data.reduce((t, row) => t + (row[s.key] ?? 0), 0) })).sort((a, b) => b.total - a.total)
  const curMonth = today().slice(0, 7)

  // ---- 図の寸法 ----
  const H = 340
  const pad = { l: 56, r: 12, t: 26, b: 30 }
  const plotW = Math.max(200, width - pad.l - pad.r)
  const plotH = H - pad.t - pad.b
  const step = niceStep(Math.max(1, ...totals))
  const yMax = Math.max(step, Math.ceil(Math.max(1, ...totals) / step) * step)
  const y = (v: number) => pad.t + plotH - (v / yMax) * plotH
  const band = plotW / 12
  const barW = Math.min(44, band * 0.62)
  const ticks = Array.from({ length: Math.round(yMax / step) + 1 }, (_, i) => i * step)

  const hov = hover ? { s: series.find((x) => x.key === hover.s)!, v: data[hover.m][hover.s] ?? 0, total: totals[hover.m], month: months[hover.m] } : null

  return (
    <div className="page wide">
      <div className="toolbar">
        <div className="seg">
          <button onClick={() => setFy(fy - 1)} aria-label="前の年度">◀</button>
          <button className="on" disabled>{fy}年度（{fy}年7月〜{fy + 1}年6月）</button>
          <button onClick={() => setFy(fy + 1)} aria-label="次の年度">▶</button>
        </div>
        <button className="ghost" onClick={() => setFy(fiscalYearOf(today()))}>今年度</button>
        <span className="small muted">請求先ごとの売上（請求額・税抜）。月末集計案件の請求額も含みます。</span>
      </div>

      <div className="stats">
        <div className="stat"><span>{fy}年度の売上 合計</span><b>{yen(yearTotal)}</b></div>
        <div className="stat"><span>月平均（売上のある月）</span><b>{yen(activeMonths ? Math.round(yearTotal / activeMonths) : 0)}<small>{activeMonths}か月</small></b></div>
        <div className="stat"><span>いちばん多い請求先</span><b>{byClientYear[0]?.name ?? '—'}<small>{byClientYear[0] ? yen(byClientYear[0].total) : ''}</small></b></div>
      </div>

      <div className="card chart-card">
        <h3>月別・請求先別の売上</h3>
        {used.length === 0 ? (
          <p className="muted">この年度の売上はまだありません。管理表で請求額を入力すると、ここに表示されます。</p>
        ) : (
          <>
            <div className="chart-legend" role="group" aria-label="請求先（押すと表示・非表示を切り替え）">
              {used.map((s) => (
                <button key={s.key} className={`legend-item ${hidden.has(s.key) ? 'off' : ''}`} onClick={() => {
                  const n = new Set(hidden)
                  if (n.has(s.key)) n.delete(s.key)
                  else n.add(s.key)
                  setHidden(n)
                }} aria-pressed={!hidden.has(s.key)}>
                  <i style={{ background: s.color }} />{s.name}
                </button>
              ))}
              <span className="small muted">（押すと表示・非表示を切り替え）</span>
            </div>
            <div className="chart-wrap" ref={wrap} onMouseLeave={() => setHover(null)}>
              <svg width={width} height={H} role="img" aria-label={`${fy}年度の月別・請求先別売上の積み上げ棒グラフ`}>
                {ticks.map((t) => (
                  <g key={t}>
                    <line x1={pad.l} x2={pad.l + plotW} y1={y(t)} y2={y(t)} className={t === 0 ? 'axis' : 'grid'} />
                    <text x={pad.l - 8} y={y(t)} className="tick" textAnchor="end" dominantBaseline="middle">{man(t)}</text>
                  </g>
                ))}
                {months.map((m, i) => {
                  const cx = pad.l + band * i + band / 2
                  let acc = 0
                  const segs = shown.map((s) => ({ s, v: data[i][s.key] ?? 0 })).filter((x) => x.v > 0)
                  return (
                    <g key={m}>
                      {m === curMonth && <rect x={pad.l + band * i} y={pad.t} width={band} height={plotH} className="cur-band" />}
                      {segs.map(({ s, v }, k) => {
                        const y0 = y(acc)
                        acc += v
                        const y1 = y(acc)
                        const top = k === segs.length - 1
                        const h = Math.max(0, y0 - y1 - (k > 0 ? 2 : 0)) // 2px のすき間で区切る
                        const r = top ? Math.min(4, h / 2, barW / 2) : 0
                        const x0 = cx - barW / 2
                        const yTop = y1
                        // 一番上の段だけ角を丸める（データの端）
                        const d = `M${x0},${yTop + h} V${yTop + r} Q${x0},${yTop} ${x0 + r},${yTop} H${x0 + barW - r} Q${x0 + barW},${yTop} ${x0 + barW},${yTop + r} V${yTop + h} Z`
                        const isHov = hover?.m === i && hover.s === s.key
                        return (
                          <path
                            key={s.key}
                            d={d}
                            fill={s.color}
                            opacity={hover && !isHov ? 0.55 : 1}
                            onMouseEnter={(e) => setHover({ m: i, s: s.key, x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY })}
                            onMouseMove={(e) => setHover({ m: i, s: s.key, x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY })}
                          />
                        )
                      })}
                      {totals[i] > 0 && <text x={cx} y={y(totals[i]) - 6} className="bar-total" textAnchor="middle">{man(totals[i])}</text>}
                      <text x={cx} y={pad.t + plotH + 18} className={`tick ${m === curMonth ? 'cur' : ''}`} textAnchor="middle">{mLabel(m)}</text>
                    </g>
                  )
                })}
              </svg>
              {hov && hover && (
                <div className="chart-tip" style={{ left: Math.min(hover.x + 14, width - 190), top: Math.max(0, hover.y - 64) }}>
                  <div className="tip-head">{+hov.month.slice(0, 4)}年{mLabel(hov.month)}</div>
                  <div className="tip-row"><i style={{ background: hov.s.color }} />{hov.s.name}<b>{yen(hov.v)}</b></div>
                  <div className="tip-row muted">月の合計<b>{yen(hov.total)}</b></div>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {used.length > 0 && (
        <div className="card scroll-x">
          <h3>表で見る（{fy}年度）</h3>
          <table className="sales-table chart-table">
            <thead>
              <tr>
                <th>請求先</th>
                {months.map((m) => <th key={m} className={`right ${m === curMonth ? 'cur' : ''}`}>{mLabel(m)}</th>)}
                <th className="right">年度合計</th>
              </tr>
            </thead>
            <tbody>
              {byClientYear.map((s) => (
                <tr key={s.key}>
                  <td className="nowrap"><i className="dot" style={{ background: s.color }} />{s.name}</td>
                  {data.map((row, i) => <td key={months[i]} className={`right ${months[i] === curMonth ? 'cur' : ''}`}>{row[s.key] ? man(row[s.key]) : '—'}</td>)}
                  <td className="right"><b>{yen(s.total)}</b></td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th>合計</th>
                {data.map((row, i) => {
                  const t = used.reduce((u, s) => u + (row[s.key] ?? 0), 0)
                  return <th key={months[i]} className={`right ${months[i] === curMonth ? 'cur' : ''}`}>{t ? man(t) : '—'}</th>
                })}
                <th className="right">{yen(yearTotal)}</th>
              </tr>
            </tfoot>
          </table>
          <p className="small muted">金額は「万」＝1万円単位（例：25.6万＝256,000円）。年度合計は円で表示しています。色は請求先の登録順で決まり、9社目以降は「その他」にまとめます。</p>
        </div>
      )}
    </div>
  )
}
