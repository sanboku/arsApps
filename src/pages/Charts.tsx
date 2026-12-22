import { useCallback, useMemo, useRef, useState } from 'react'
import type { Store } from '../store'
import { today, yen } from '../store'
import { monthSummary } from '../billing'
import { Ic } from '../icons'
import { Info } from '../components'

/**
 * グラフ：請求先ごとの売上（請求額・税抜）を、7月始まりの1年（年度）で月ごとの積み上げの山（なめらかな面グラフ）にする。
 * まだ来ていない月は描かない（0円に落ちて見えないように）。
 * 見たい請求先だけを選んで表示できる（選んだ内容はこのブラウザに覚えておく）。
 * 色は請求先の登録順に固定（検証済みの8色。CVD・明度の基準を満たす順番）。9社目以降は「その他」にまとめる。
 */
const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647']
const OTHER = '#9aa1b8'
/** 濃い紺のグラフ面（#0f1c3d）で使う同じ8色の暗い背景向けの段（検証済み：CVD・明度・コントラストとも合格） */
const SERIES_DARK = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263']
const OTHER_DARK = '#8c95b2'
const SURFACE = '#0f1c3d'

/** なめらかで行き過ぎない曲線（単調な3次補間：Fritsch–Carlson）。点の高さを越えて膨らまない */
function smooth(pts: [number, number][], move = true) {
  const n = pts.length
  if (n === 0) return ''
  if (n === 1) return `${move ? 'M' : 'L'}${pts[0][0]},${pts[0][1]}`
  const dx = pts.slice(1).map((p, i) => p[0] - pts[i][0])
  const m = pts.slice(1).map((p, i) => (p[1] - pts[i][1]) / dx[i])
  const t = pts.map((_, i) => (i === 0 ? m[0] : i === n - 1 ? m[n - 2] : m[i - 1] * m[i] <= 0 ? 0 : (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / m[i - 1] + (dx[i] + 2 * dx[i - 1]) / m[i])))
  let d = `${move ? 'M' : 'L'}${pts[0][0]},${pts[0][1]}`
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3
    d += ` C${pts[i][0] + h},${pts[i][1] + h * t[i]} ${pts[i + 1][0] - h},${pts[i + 1][1] - h * t[i + 1]} ${pts[i + 1][0]},${pts[i + 1][1]}`
  }
  return d
}

/** 年度の開始年（7月〜翌6月）。12月なら同じ年、3月なら前の年 */
const fiscalYearOf = (ymd: string) => (+ymd.slice(5, 7) >= 7 ? +ymd.slice(0, 4) : +ymd.slice(0, 4) - 1)
const fyMonths = (fy: number) =>
  Array.from({ length: 12 }, (_, i) => {
    const m = ((6 + i) % 12) + 1
    return `${m >= 7 ? fy : fy + 1}-${String(m).padStart(2, '0')}`
  })
const mLabel = (ym: string) => `${+ym.slice(5, 7)}月`
/** 軸・表の目盛り用：万円で短く */
const man = (n: number) => (n === 0 ? '0' : Math.abs(n) >= 10000 ? `${(n / 10000).toLocaleString(undefined, { maximumFractionDigits: 1 })}万` : n.toLocaleString())
/** きりのよい目盛り幅 */
function niceStep(max: number, ticks = 5) {
  const raw = max / ticks
  const pow = 10 ** Math.floor(Math.log10(raw || 1))
  const f = raw / pow
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * pow
}

type Series = { key: string; name: string; color: string; dark: string }
const PREF = 'arsapps-chart-hidden2'

export default function Charts({ store }: { store: Store }) {
  const { db } = store
  const [fy, setFy] = useState(() => fiscalYearOf(today()))
  const [hoverM, setHoverM] = useState<number | null>(null)
  // 外している請求先（選択はこのブラウザに保存）
  const [hidden, setHiddenState] = useState<Set<string>>(() => {
    try {
      const saved = localStorage.getItem(PREF)
      return new Set(saved ? JSON.parse(saved) : [])
    } catch {
      return new Set()
    }
  })
  const setHidden = (n: Set<string>) => {
    setHiddenState(n)
    try {
      localStorage.setItem(PREF, JSON.stringify([...n]))
    } catch {
      /* noop */
    }
  }
  // グラフの幅に合わせて描く。グラフの枠は「すべて外す」で消えて、また表示すると作り直されるので、
  // 枠ができるたびに幅の見張りを付け直す（消えた枠の幅 0 は使わない）
  const [width, setWidth] = useState(900)
  const observer = useRef<ResizeObserver | null>(null)
  const wrap = useCallback((el: HTMLDivElement | null) => {
    observer.current?.disconnect()
    observer.current = null
    if (!el) return
    const measure = () => {
      if (el.clientWidth > 0) setWidth(el.clientWidth)
    }
    observer.current = new ResizeObserver(measure)
    observer.current.observe(el)
    measure()
  }, [])

  const months = fyMonths(fy)
  const curMonth = today().slice(0, 7)
  // 請求先の並び（登録順）で色を固定。9社目以降と請求先未設定は「その他」
  const series: Series[] = useMemo(() => {
    const list: Series[] = db.clients.slice(0, SERIES.length).map((c, i) => ({ key: `client:${c.id}`, name: c.name, color: SERIES[i], dark: SERIES_DARK[i] }))
    list.push({ key: 'other', name: 'その他', color: OTHER, dark: OTHER_DARK })
    return list
  }, [db.clients])

  // 月 × 請求先 の売上（月末集計案件の請求額も含む）。まだ来ていない月は null（線を引かない）
  const data = useMemo(() => {
    const known = new Set(series.map((s) => s.key))
    return months.map((m) => {
      if (m > curMonth) return null
      const row: Record<string, number> = {}
      for (const r of monthSummary(db, m).byClient) {
        const k = known.has(r.key) ? r.key : 'other'
        row[k] = (row[k] ?? 0) + r.bill
      }
      return row
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, fy, series, curMonth])
  const val = (i: number, key: string) => data[i]?.[key] ?? 0

  const used = series.filter((s) => data.some((row) => (row?.[s.key] ?? 0) > 0))
  const shown = used.filter((s) => !hidden.has(s.key)) // 積み重ねる順は登録順（色と同じ順）で固定
  const yearTotal = data.reduce((t, row) => t + (row ? used.reduce((u, s) => u + (row[s.key] ?? 0), 0) : 0), 0)
  const activeMonths = data.filter((row) => row && used.some((s) => (row[s.key] ?? 0) > 0)).length
  const byClientYear = used.map((s) => ({ ...s, total: data.reduce((t, row) => t + (row?.[s.key] ?? 0), 0) })).sort((a, b) => b.total - a.total)
  const lastIdx = data.reduce((li, row, i) => (row ? i : li), -1) // 最後にデータのある月（今月）

  // ---- 図の寸法 ----
  const H = 340
  const pad = { l: 56, r: 24, t: 16, b: 30 }
  const plotW = Math.max(200, width - pad.l - pad.r)
  const plotH = H - pad.t - pad.b
  const idx = Array.from({ length: lastIdx + 1 }, (_, i) => i)
  // 積み重ねた高さ：cum[k][i] ＝ 下から k 番目までの合計
  const cum = shown.map((_, k) => idx.map((i) => shown.slice(0, k + 1).reduce((t, x) => t + val(i, x.key), 0)))
  const maxV = Math.max(1, ...(cum.at(-1) ?? [0]))
  const step = niceStep(maxV)
  const yMax = Math.max(step, Math.ceil(maxV / step) * step)
  const band = plotW / 12
  const x = (i: number) => pad.l + band * i + band / 2
  const y = (v: number) => pad.t + plotH - (v / yMax) * plotH
  const ticks = Array.from({ length: Math.round(yMax / step) + 1 }, (_, i) => i * step)
  const top = (k: number) => idx.map((i) => [x(i), y(cum[k][i])] as [number, number])
  const layerPath = (k: number) => {
    const upper = top(k)
    const lower = k === 0 ? idx.map((i) => [x(i), y(0)] as [number, number]) : top(k - 1)
    return `${smooth(upper)} ${smooth([...lower].reverse(), false)} Z`
  }

  const toggle = (k: string) => {
    const n = new Set(hidden)
    if (n.has(k)) n.delete(k)
    else n.add(k)
    setHidden(n)
  }
  const hoverOk = hoverM !== null && hoverM <= lastIdx
  const tipRows = hoverOk ? [...shown].reverse().map((s) => ({ s, v: val(hoverM!, s.key) })) : []
  const tipTotal = tipRows.reduce((t, r) => t + r.v, 0)

  return (
    <div className="page wide">
      <div className="toolbar">
        <div className="seg">
          <button onClick={() => setFy(fy - 1)} aria-label="前の年度"><Ic name="left" size={15} /></button>
          <button className="on" disabled>{fy}年度（{fy}年7月〜{fy + 1}年6月）</button>
          <button onClick={() => setFy(fy + 1)} aria-label="次の年度"><Ic name="right" size={15} /></button>
        </div>
        <button className="ghost" onClick={() => setFy(fiscalYearOf(today()))}>今年度</button>
        <span className="small muted">請求先ごとの売上（請求額・税抜）。月末集計案件の請求額も含みます。</span>
      </div>

      <div className="stats">
        <div className="stat"><span>{fy}年度の売上 合計</span><b>{yen(yearTotal)}</b></div>
        <div className="stat"><span>月平均（売上のある月）</span><b>{yen(activeMonths ? Math.round(yearTotal / activeMonths) : 0)}<small>{activeMonths}か月</small></b></div>
        <div className="stat"><span>いちばん多い請求先</span><b>{byClientYear[0]?.name ?? '—'}<small>{byClientYear[0] ? yen(byClientYear[0].total) : ''}</small></b></div>
      </div>

      <div className="card chart-card dark-chart">
        <div className="chart-head">
          <h3>月別・請求先別の売上<span className="chart-sub">{fy}年度・積み上げ（いちばん上の線が全体の合計）</span></h3>
          {used.length > 0 && (
            <div className="chart-picker" role="group" aria-label="表示する請求先">
              {used.map((s) => (
                <label key={s.key} className={`pick ${hidden.has(s.key) ? 'off' : ''}`}>
                  <input type="checkbox" checked={!hidden.has(s.key)} onChange={() => toggle(s.key)} />
                  <i style={{ background: s.dark }} />
                  {s.name}
                </label>
              ))}
              <span className="pick-actions">
                <button className="link small" onClick={() => setHidden(new Set())}>すべて</button>
                <button className="link small" onClick={() => setHidden(new Set(used.map((s) => s.key)))}>すべて外す</button>
              </span>
            </div>
          )}
        </div>
        {used.length === 0 ? (
          <p className="chart-empty">この年度の売上はまだありません。受注案件一覧で請求額を入力すると、ここに表示されます。</p>
        ) : shown.length === 0 ? (
          <p className="chart-empty">表示する請求先が選ばれていません。上の一覧でチェックを入れてください。</p>
        ) : (
          <div className="chart-wrap" ref={wrap} onMouseLeave={() => setHoverM(null)}>
            <svg width={width} height={H} role="img" aria-label={`${fy}年度の月別・請求先別売上の積み上げグラフ`}>
              <defs>
                {shown.map((s) => (
                  <linearGradient key={s.key} id={`g-${s.key.replace(':', '-')}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor={s.dark} stopOpacity={0.95} />
                    <stop offset="1" stopColor={s.dark} stopOpacity={0.7} />
                  </linearGradient>
                ))}
              </defs>
              {ticks.map((t) => (
                <g key={t}>
                  <line x1={pad.l} x2={pad.l + plotW} y1={y(t)} y2={y(t)} className={t === 0 ? 'axis' : 'grid'} />
                  <text x={pad.l - 10} y={y(t)} className="tick" textAnchor="end" dominantBaseline="middle">{man(t)}</text>
                </g>
              ))}
              {months.map((m, i) => (
                <text key={m} x={x(i)} y={pad.t + plotH + 20} className={`tick ${m === curMonth ? 'cur' : ''}`} textAnchor="middle">{m === curMonth ? '今月' : mLabel(m)}</text>
              ))}
              {/* 山（下から登録順に積む）。重なりの境目は面の色で2pxあけて見分けやすく */}
              {shown.map((s, k) => <path key={s.key} d={layerPath(k)} fill={`url(#g-${s.key.replace(':', '-')})`} />)}
              {shown.map((s, k) => <path key={`e-${s.key}`} d={smooth(top(k))} fill="none" stroke={SURFACE} strokeWidth={2} />)}
              {hoverOk && (
                <g>
                  <line x1={x(hoverM!)} x2={x(hoverM!)} y1={pad.t} y2={pad.t + plotH} className="crosshair" />
                  {shown.map((s, k) => <circle key={s.key} cx={x(hoverM!)} cy={y(cum[k][hoverM!])} r={4.5} fill={s.dark} stroke={SURFACE} strokeWidth={2} />)}
                </g>
              )}
              {/* マウスの当たり判定（月ごとの縦の帯） */}
              {months.map((m, i) => (
                <rect key={m} x={pad.l + band * i} y={pad.t} width={band} height={plotH} fill="transparent" onMouseEnter={() => setHoverM(i)} onMouseMove={() => setHoverM(i)} />
              ))}
            </svg>
            {hoverM !== null && (
              <div className="chart-tip" style={{ left: x(hoverM) + 16 > width - 220 ? x(hoverM) - 226 : x(hoverM) + 16, top: pad.t + 6 }}>
                <div className="tip-head">{+months[hoverM].slice(0, 4)}年{mLabel(months[hoverM])}</div>
                {hoverOk ? (
                  <>
                    <div className="tip-total">{yen(tipTotal)}</div>
                    {tipRows.map(({ s, v }) => (
                      <div key={s.key} className="tip-row">
                        <i style={{ background: s.dark }} />
                        {s.name}
                        <b>{yen(v)}</b>
                      </div>
                    ))}
                  </>
                ) : (
                  <div className="muted">まだこの月になっていません</div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {used.length > 0 && (
        <div className="card scroll-x">
          <div className="with-info"><h3>表で見る（{fy}年度）</h3><Info label="表の説明"><p>金額は「万」＝1万円単位（例：25.6万＝256,000円）。年度合計は円で表示しています。</p><p>グラフで外している請求先は薄く表示しています。色は請求先の登録順で決まり、9社目以降は「その他」にまとめます。</p></Info></div>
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
                <tr key={s.key} className={hidden.has(s.key) ? 'row-off' : ''}>
                  <td className="nowrap"><i className="dot" style={{ background: s.color }} />{s.name}</td>
                  {data.map((row, i) => <td key={months[i]} className={`right ${months[i] === curMonth ? 'cur' : ''}`}>{row?.[s.key] ? man(row[s.key]) : '—'}</td>)}
                  <td className="right"><b>{yen(s.total)}</b></td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th>合計</th>
                {data.map((row, i) => {
                  const t = row ? used.reduce((u, s) => u + (row[s.key] ?? 0), 0) : 0
                  return <th key={months[i]} className={`right ${months[i] === curMonth ? 'cur' : ''}`}>{t ? man(t) : '—'}</th>
                })}
                <th className="right">{yen(yearTotal)}</th>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  )
}
