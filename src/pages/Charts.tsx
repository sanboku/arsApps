import { useCallback, useMemo, useRef, useState } from 'react'
import type { Store } from '../store'
import { today, yen } from '../store'
import { monthSummary } from '../billing'

/**
 * グラフ：請求先ごとの売上（請求額・税抜）を、7月始まりの1年（年度）で月ごとの折れ線グラフにする。
 * まだ来ていない月は線を引かない（0円に落ちて見えないように）。
 * 見たい請求先だけを選んで表示できる（選んだ内容はこのブラウザに覚えておく）。
 * 色は請求先の登録順に固定（検証済みの8色。CVD・明度の基準を満たす順番）。9社目以降は「その他」にまとめる。
 */
const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647']
const OTHER = '#9aa1b8'
const TOTAL = '#262a46' // 合計の線（文字と同じ色・点線）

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

type Series = { key: string; name: string; color: string }
const PREF = 'arsapps-chart-hidden'

export default function Charts({ store }: { store: Store }) {
  const { db } = store
  const [fy, setFy] = useState(() => fiscalYearOf(today()))
  const [hoverM, setHoverM] = useState<number | null>(null)
  // 外している請求先（選択はこのブラウザに保存）
  const [hidden, setHiddenState] = useState<Set<string>>(() => {
    try {
      const saved = localStorage.getItem(PREF)
      return new Set(saved ? JSON.parse(saved) : ['total']) // 最初は合計の線を出さない（ほかの線が小さく見えるため）
    } catch {
      return new Set(['total'])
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
    const list: Series[] = db.clients.slice(0, SERIES.length).map((c, i) => ({ key: `client:${c.id}`, name: c.name, color: SERIES[i] }))
    list.push({ key: 'other', name: 'その他', color: OTHER })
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
  const val = (i: number, key: string) => {
    const row = data[i]
    if (!row) return null
    if (key === 'total') return series.reduce((t, s) => t + (row[s.key] ?? 0), 0)
    return row[key] ?? 0
  }

  const used = series.filter((s) => data.some((row) => (row?.[s.key] ?? 0) > 0))
  const totalSeries: Series = { key: 'total', name: '全体の合計', color: TOTAL } // 選んでいない請求先も含めた合計
  const selectable = used.length ? [...used, totalSeries] : []
  const shown = selectable.filter((s) => !hidden.has(s.key))
  const yearTotal = data.reduce((t, row) => t + (row ? used.reduce((u, s) => u + (row[s.key] ?? 0), 0) : 0), 0)
  const activeMonths = data.filter((row) => row && used.some((s) => (row[s.key] ?? 0) > 0)).length
  const byClientYear = used.map((s) => ({ ...s, total: data.reduce((t, row) => t + (row?.[s.key] ?? 0), 0) })).sort((a, b) => b.total - a.total)
  const lastIdx = data.reduce((li, row, i) => (row ? i : li), -1) // 最後にデータのある月

  // ---- 図の寸法 ----
  const H = 360
  const endLabels = shown.length <= 4 // 4本以下なら線の右端に名前を出す
  const pad = { l: 56, r: endLabels ? 92 : 16, t: 18, b: 30 }
  const plotW = Math.max(200, width - pad.l - pad.r)
  const plotH = H - pad.t - pad.b
  const maxV = Math.max(1, ...shown.flatMap((s) => months.map((_, i) => val(i, s.key) ?? 0)))
  const step = niceStep(maxV)
  const yMax = Math.max(step, Math.ceil(maxV / step) * step)
  const band = plotW / 12
  const x = (i: number) => pad.l + band * i + band / 2
  const y = (v: number) => pad.t + plotH - (v / yMax) * plotH
  const ticks = Array.from({ length: Math.round(yMax / step) + 1 }, (_, i) => i * step)

  // 線の右端の名前：重ならないよう上下に最低14pxずらす
  const labels = endLabels && lastIdx >= 0
    ? shown
        .map((s) => ({ s, y: y(val(lastIdx, s.key) ?? 0) }))
        .sort((a, b) => a.y - b.y)
        .reduce<{ s: Series; y: number }[]>((acc, l) => [...acc, { ...l, y: acc.length ? Math.max(l.y, acc[acc.length - 1].y + 14) : l.y }], [])
    : []

  const toggle = (k: string) => {
    const n = new Set(hidden)
    if (n.has(k)) n.delete(k)
    else n.add(k)
    setHidden(n)
  }
  const tipRows = hoverM !== null ? shown.map((s) => ({ s, v: val(hoverM, s.key) })).filter((r) => r.v !== null).sort((a, b) => (b.v ?? 0) - (a.v ?? 0)) : []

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
          <p className="muted">この年度の売上はまだありません。受注案件一覧で請求額を入力すると、ここに表示されます。</p>
        ) : (
          <>
            <div className="chart-picker" role="group" aria-label="表示する請求先">
              <span className="small muted">表示する請求先：</span>
              {selectable.map((s) => (
                <label key={s.key} className={`pick ${hidden.has(s.key) ? 'off' : ''}`}>
                  <input type="checkbox" checked={!hidden.has(s.key)} onChange={() => toggle(s.key)} />
                  <i className={s.key === 'total' ? 'total' : ''} style={{ background: s.key === 'total' ? undefined : s.color, borderColor: s.color }} />
                  {s.name}
                </label>
              ))}
              <span className="pick-actions">
                <button className="link small" onClick={() => setHidden(new Set(['total']))}>すべての請求先</button>
                <button className="link small" onClick={() => setHidden(new Set(selectable.map((s) => s.key)))}>すべて外す</button>
              </span>
            </div>

            {shown.length === 0 ? (
              <p className="muted chart-empty">表示する請求先が選ばれていません。上の一覧でチェックを入れてください。</p>
            ) : (
              <div className="chart-wrap" ref={wrap} onMouseLeave={() => setHoverM(null)}>
                <svg width={width} height={H} role="img" aria-label={`${fy}年度の月別・請求先別売上の折れ線グラフ`}>
                  {ticks.map((t) => (
                    <g key={t}>
                      <line x1={pad.l} x2={pad.l + plotW} y1={y(t)} y2={y(t)} className={t === 0 ? 'axis' : 'grid'} />
                      <text x={pad.l - 8} y={y(t)} className="tick" textAnchor="end" dominantBaseline="middle">{man(t)}</text>
                    </g>
                  ))}
                  {months.map((m, i) => (
                    <text key={m} x={x(i)} y={pad.t + plotH + 18} className={`tick ${m === curMonth ? 'cur' : ''}`} textAnchor="middle">{mLabel(m)}</text>
                  ))}
                  {hoverM !== null && <line x1={x(hoverM)} x2={x(hoverM)} y1={pad.t} y2={pad.t + plotH} className="crosshair" />}

                  {shown.map((s) => {
                    const pts = months.map((_, i) => ({ i, v: val(i, s.key) })).filter((p): p is { i: number; v: number } => p.v !== null)
                    const d = pts.map((p, k) => `${k ? 'L' : 'M'}${x(p.i)},${y(p.v)}`).join(' ')
                    return (
                      <g key={s.key}>
                        <path d={d} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" strokeDasharray={s.key === 'total' ? '5 4' : undefined} />
                        {pts.map((p) => (
                          <circle key={p.i} cx={x(p.i)} cy={y(p.v)} r={hoverM === p.i ? 5 : 4} fill={s.color} className="dot-mark" />
                        ))}
                      </g>
                    )
                  })}
                  {labels.map((l) => (
                    <text key={l.s.key} x={x(lastIdx) + 10} y={l.y} className="end-label" dominantBaseline="middle">{l.s.name}</text>
                  ))}
                  {/* マウスの当たり判定（月ごとの縦の帯） */}
                  {months.map((m, i) => (
                    <rect key={m} x={pad.l + band * i} y={pad.t} width={band} height={plotH} fill="transparent" onMouseEnter={() => setHoverM(i)} onMouseMove={() => setHoverM(i)} />
                  ))}
                </svg>
                {hoverM !== null && tipRows.length > 0 && (
                  <div className="chart-tip" style={{ left: x(hoverM) + 14 > width - 210 ? x(hoverM) - 214 : x(hoverM) + 14, top: pad.t }}>
                    <div className="tip-head">{+months[hoverM].slice(0, 4)}年{mLabel(months[hoverM])}</div>
                    {tipRows.map(({ s, v }) => (
                      <div key={s.key} className="tip-row">
                        <i className={s.key === 'total' ? 'total' : ''} style={{ background: s.key === 'total' ? undefined : s.color, borderColor: s.color }} />
                        {s.name}
                        <b>{yen(v ?? 0)}</b>
                      </div>
                    ))}
                  </div>
                )}
                {hoverM !== null && tipRows.length === 0 && (
                  <div className="chart-tip" style={{ left: Math.min(x(hoverM) + 14, width - 210), top: pad.t }}>
                    <div className="tip-head">{+months[hoverM].slice(0, 4)}年{mLabel(months[hoverM])}</div>
                    <div className="muted">まだこの月になっていません</div>
                  </div>
                )}
              </div>
            )}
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
          <p className="small muted">金額は「万」＝1万円単位（例：25.6万＝256,000円）。年度合計は円で表示しています。グラフで外している請求先は薄く表示しています。色は請求先の登録順で決まり、9社目以降は「その他」にまとめます。</p>
        </div>
      )}
    </div>
  )
}
