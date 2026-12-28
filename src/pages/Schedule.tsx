import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { CSSProperties } from 'react'
import type { Store } from '../store'
import { HELPER_LABEL, helperCount, JOB_STATUS, LEAVE_LABEL, addDays, isCancelled, jobStatus, stampText, byTime, covers, jobDateText, jobEnd, fmtMD, hasOwnRow, holidayName, isClosed, isPM, repriceForDriver, leaveCount, monthDays, orderedRowKeys, parseYmd, routeText, textColorFor, today, uid, weekStart, ymd } from '../store'
import type { DB, Job, Leave, LeaveKind, Memo } from '../types'
import { Info, JobForm, MemoForm, Modal, SlideSeg } from '../components'
import { Ic } from '../icons'
import { useCrumb } from '../crumb'
import { ICONS } from '../icons'

/** 月末集計案件の印（左メニューの「月末集計案件管理」と同じ形。白い地に紺の線なので、どのカードの色でも見える） */
const MonthlyMark = () => (
  <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {ICONS.monthly}
  </svg>
)

type Row =
  | { kind: 'none'; key: string; label: string }
  | { kind: 'driver'; key: string; label: string; driverId: string }
  | { kind: 'company'; key: string; label: string; companyId: string; driverIds: string[] }

/** 検索条件。driverId は ''=すべて / 'none'=担当者未定 / ID */
/** カードに出すキャンセルの短い表示 */
const CANCEL_SHORT: Record<string, string> = { cancel: '取消', cancelPickup: '積地取消', cancelDepart: '出発後取消' }

type Search = { q: string; driverId: string; clientId: string; type: '' | 'single' | 'regular' | 'fixed' | 'memo'; from: string; to: string }
const EMPTY_SEARCH: Search = { q: '', driverId: '', clientId: '', type: '', from: '', to: '' }

/** 登録ダイアログ。新規のときは上部のタブで 案件 / 通常休暇 / 希望休 を切り替える */
type RegTab = 'job' | LeaveKind
type FormState = { initial: Partial<Job>; isNew: boolean; title?: string; fixed?: boolean; tab?: RegTab }
/** セルに並ぶもの：案件カード or メモカード */
type Item = { kind: 'job'; j: Job; time: string } | { kind: 'memo'; m: Memo; time: string }
type Mode = 'week' | 'month'

export default function Schedule({ store }: { store: Store }) {
  const { db, update } = store
  const [mode, setMode] = useState<Mode>('week')
  useCrumb(mode === 'week' ? '週表示' : '月表示')
  const [cursor, setCursor] = useState(today) // 表示中の基準日
  const [form, setForm] = useState<FormState | null>(null)
  const [dayView, setDayView] = useState<string | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [search, setSearch] = useState<Search>(EMPTY_SEARCH)
  const [showHidden, setShowHidden] = useState(false)
  const [memoForm, setMemoForm] = useState<Partial<Memo> | null>(null)
  const [memoListOpen, setMemoListOpen] = useState(false)
  const [pick, setPick] = useState<{ key: string; date: string; label: string; driverIds: string[]; copy: boolean } | null>(null)
  const [overKey, setOverKey] = useState('')
  /** ドライバー名のドラッグで行を並べ替える（rowDrag＝つかんでいる行、rowOver＝落とす位置） */
  const [rowDrag, setRowDrag] = useState('')
  const [rowOver, setRowOver] = useState<{ key: string; after: boolean } | null>(null)
  const rowKeyOf = (row: Row) => (row.kind === 'driver' ? `d:${row.driverId}` : row.kind === 'company' ? `c:${row.companyId}` : '')
  const dropRow = (target: string, after: boolean) => {
    const from = rowDrag
    setRowDrag('')
    setRowOver(null)
    if (!from || from === target) return
    update((db) => {
      const keys = orderedRowKeys(db).filter((k) => k !== from)
      const i = keys.indexOf(target)
      if (i < 0) return db
      keys.splice(after ? i + 1 : i, 0, from)
      return { ...db, rowOrder: keys }
    })
  }
  const [hoverGroup, setHoverGroup] = useState<string | null>(null)
  // カードをドラッグ中（複数日のカードの上でも、下のマスにドロップできるようにする）
  const [cardDrag, setCardDrag] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  const days = mode === 'week' ? Array.from({ length: 7 }, (_, i) => addDays(weekStart(cursor), i)) : monthDays(cursor)
  const start = days[0]
  const end = days[days.length - 1]
  // 表示範囲にかかる案件（複数日の案件は、始まりが範囲より前でも期間が重なれば対象）
  const rangeJobs = db.jobs.filter((j) => j.date <= end && jobEnd(j) >= start)
  const rangeMemos = db.memos.filter((m) => m.date >= start && m.date <= end)
  const busy = new Set([...rangeJobs.map((j) => j.driverId), ...rangeMemos.map((m) => m.driverId)])
  const visible = (id: string) => showHidden || busy.has(id) || db.drivers.find((d) => d.id === id)?.showOnCalendar

  // 複数台案件の「何台目/全何台」
  const groupInfo = useMemo(() => {
    const m = new Map<string, Job[]>()
    for (const j of db.jobs) if (j.groupId) m.set(j.groupId, [...(m.get(j.groupId) ?? []), j])
    return m
  }, [db.jobs])

  const rows = useMemo<Row[]>(() => {
    // 並び順はドライバー管理画面の「予定表の表示順」で設定
    const r: Row[] = [{ kind: 'none', key: 'none', label: '担当者未定' }]
    for (const key of orderedRowKeys(db)) {
      const [t, id] = key.split(':')
      if (t === 'd') {
        const d = db.drivers.find((x) => x.id === id)!
        if (visible(d.id)) r.push({ kind: 'driver', key: d.id, label: d.displayName, driverId: d.id })
      } else {
        const c = db.companies.find((x) => x.id === id)!
        // 独立行で表示するドライバーは会社の行には含めない
        const ids = db.drivers.filter((d) => d.companyId === c.id && !hasOwnRow(d) && visible(d.id)).map((d) => d.id)
        if (ids.length) r.push({ kind: 'company', key: c.id, label: c.name, companyId: c.id, driverIds: ids })
      }
    }
    return r
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, start, end, showHidden])

  // 表示範囲に今日が含まれていれば、今日の列が見える位置までスクロール
  useEffect(() => {
    const wrap = wrapRef.current
    const el = wrap?.querySelector<HTMLElement>('th.today')
    if (!wrap) return
    if (!el) return void (wrap.scrollLeft = 0)
    const sticky = wrap.querySelector<HTMLElement>('th.sticky')?.offsetWidth ?? 0
    wrap.scrollLeft = Math.max(0, el.offsetLeft - sticky - 8)
  }, [mode, start])

  const inRow = (row: Row, driverId: string | null) =>
    row.kind === 'none' ? !driverId : row.kind === 'driver' ? driverId === row.driverId : row.driverIds.includes(driverId ?? '')
  /** セル内の案件とメモ（時間の早い順、時間未設定は先頭） */
  const itemsIn = (row: Row, date: string): Item[] => {
    // 複数日の案件は laneLayout で別に描くので、ここは1日だけの案件
    const jobs = rangeJobs.filter((j) => j.date === date && (j.days ?? 1) <= 1 && inRow(row, j.driverId)).sort(byTime)
    const memos = rangeMemos.filter((m) => m.date === date && inRow(row, m.driverId))
    return [
      ...jobs.map((j) => ({ kind: 'job' as const, j, time: j.pickupTime || j.dropoffTime })),
      ...memos.map((m) => ({ kind: 'memo' as const, m, time: m.time })),
    ].sort((a, b) => a.time.localeCompare(b.time))
  }
  /**
   * 複数日の案件の「段」の割り当て（行×AM/PMごと）。重ならない案件は同じ段に入れ、
   * どの日のマスでも同じ高さに並ぶようにする（カードは初日のマスから横に伸ばして描く）。
   */
  const dayIdx = (d: string) => Math.round((parseYmd(d).getTime() - parseYmd(start).getTime()) / 86400000)
  const laneLayout = (row: Row, half: 'am' | 'pm') => {
    const multi = rangeJobs
      .filter((j) => (j.days ?? 1) > 1 && inRow(row, j.driverId) && isPM(j) === (half === 'pm'))
      .sort((a, b) => a.date.localeCompare(b.date) || (b.days ?? 1) - (a.days ?? 1) || a.id.localeCompare(b.id))
    const lanes: { j: Job; s: number; e: number }[][] = []
    for (const j of multi) {
      const s = Math.max(0, dayIdx(j.date))
      const e = Math.min(days.length - 1, dayIdx(jobEnd(j)))
      const lane = lanes.find((l) => l[l.length - 1].e < s)
      if (lane) lane.push({ j, s, e })
      else lanes.push([{ j, s, e }])
    }
    return lanes
  }
  const itemIsPM = (it: Item) => (it.kind === 'job' ? isPM(it.j) : it.time >= '12:00')
  const clientOf = (j: Job) => db.clients.find((c) => c.id === j.clientId)
  const driverOf = (id: string | null) => db.drivers.find((d) => d.id === id)
  const leavesIn = (row: Row, date: string) =>
    row.kind === 'none' ? [] : db.leaves.filter((l) => l.date === date && (row.kind === 'driver' ? l.driverId === row.driverId : row.driverIds.includes(l.driverId)))

  // 検索・フィルター
  const searchActive = JSON.stringify(search) !== JSON.stringify(EMPTY_SEARCH)
  const matchCommon = (date: string, driverId: string | null) =>
    (!search.from || date >= search.from) && (!search.to || date <= search.to) &&
    (!search.driverId || (search.driverId === 'none' ? !driverId : driverId === search.driverId))
  const matchJob = (j: Job) => {
    if (!matchCommon(j.date, j.driverId)) return false
    if (search.clientId && j.clientId !== search.clientId) return false
    if (search.type === 'memo') return false
    if (search.type === 'single' && j.seriesId) return false
    if ((search.type === 'regular' || search.type === 'fixed') && (!j.seriesId || (j.seriesType ?? 'regular') !== search.type)) return false
    if (!search.q) return true
    const hay = [...j.pickups, ...j.dropoffs, j.note, db.clients.find((c) => c.id === j.clientId)?.name, driverOf(j.driverId)?.displayName, driverOf(j.driverId)?.fullName].join(' ')
    return hay.toLowerCase().includes(search.q.toLowerCase())
  }
  const matchMemo = (m: Memo) =>
    matchCommon(m.date, m.driverId) && !search.clientId && (!search.type || search.type === 'memo') &&
    (!search.q || `${m.text} ${driverOf(m.driverId)?.displayName ?? ''}`.toLowerCase().includes(search.q.toLowerCase()))
  const results = searchActive
    ? [
        ...db.jobs.filter(matchJob).map((j) => ({ kind: 'job' as const, j, date: j.date, time: j.pickupTime || j.dropoffTime })),
        ...db.memos.filter(matchMemo).map((m) => ({ kind: 'memo' as const, m, date: m.date, time: m.time })),
      ].sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time))
    : []

  /** ドロップ時の処理。key は "job:ID" または "memo:ID"。Ctrlキー（MacはOption）押しながらでコピー */
  const moveItem = (key: string, date: string, driverId: string | null, copy: boolean) =>
    update((db) => {
      const [kind, id] = key.split(':')
      if (kind === 'leave') {
        const l = db.leaves.find((x) => x.id === id)
        if (!l || !driverId) return db
        if (copy) return { ...db, leaves: [...db.leaves, { ...l, id: uid(), date, driverId }] }
        return { ...db, leaves: db.leaves.map((x) => (x.id === id ? { ...x, date, driverId } : x)) }
      }
      if (kind === 'memo') {
        const m = db.memos.find((x) => x.id === id)
        if (!m) return db
        if (copy) return { ...db, memos: [...db.memos, { ...m, id: uid(), date, driverId }] }
        return { ...db, memos: db.memos.map((x) => (x.id === id ? { ...x, date, driverId } : x)) }
      }
      const jobId = id
      const src = db.jobs.find((j) => j.id === jobId)
      if (!src) return db
      // 定番案件適用中なら、新しい担当（支払先）に応じた支払額にする
      const moved = { ...repriceForDriver(db, src, driverId), date }
      if (copy) return { ...db, jobs: [...db.jobs, { ...moved, id: uid(), done: undefined, status: undefined, seriesId: undefined, seriesType: undefined, seriesRule: undefined, seriesUntil: undefined, groupId: undefined, groupIndex: undefined }] }
      return { ...db, jobs: db.jobs.map((j) => (j.id === jobId ? moved : j)) }
    })

  /** 休暇を置けるか。置けない理由を返す（案件がある日・すでに休暇がある日は不可） */
  const leaveBlock = (driverId: string, date: string, leaveId: string, copy: boolean) => {
    const name = driverOf(driverId)?.displayName
    if (db.jobs.some((j) => j.driverId === driverId && covers(j, date))) return `${name} さんは ${fmtMD(date)} に案件が割り振られているため、休暇を置けません。`
    if (db.leaves.some((l) => l.driverId === driverId && l.date === date && (copy || l.id !== leaveId))) return `${name} さんは ${fmtMD(date)} にすでに休暇が登録されています。`
    return ''
  }
  /** 担当が決まった後の配置。休暇は置けるか確認し、案件は休暇日なら確認を出す */
  const place = (key: string, date: string, driverId: string | null, copy: boolean) => {
    const [kind, id] = key.split(':')
    if (kind === 'job') {
      const src = db.jobs.find((j) => j.id === id)
      if (src && ((!copy && isClosed(db, src.date)) || isClosed(db, date))) return alert('締め済みの月の案件は移動・コピーできません。受注案件一覧で締めを解除してください。')
    }
    if (kind === 'leave') {
      if (!driverId) return alert('担当者未定の行には休暇を置けません。')
      const msg = leaveBlock(driverId, date, id, copy)
      if (msg) return alert(msg)
    }
    if (kind === 'job' && driverId) {
      const src = db.jobs.find((j) => j.id === id)
      const span = { date, days: src?.days }
      const off = db.leaves.find((l) => l.driverId === driverId && covers(span, l.date))
      if (off && !confirm(`${driverOf(driverId)?.displayName} さんは ${fmtMD(off.date)} が休暇です。割り当てますか？`)) return
    }
    moveItem(key, date, driverId, copy)
  }

  const onDrop = (e: React.DragEvent, row: Row, date: string) => {
    e.preventDefault()
    setOverKey('')
    setHoverGroup(null)
    setCardDrag(false)
    const raw = e.dataTransfer.getData('text/plain')
    const copy = e.ctrlKey || e.altKey
    const [kind, id, grab] = raw.split(':')
    const key = `${kind}:${id}`
    // 複数日のカードは、つかんだ日がドロップした日に来るように初日をずらす
    if (grab) date = addDays(date, -Number(grab))
    const item = kind === 'memo' ? db.memos.find((m) => m.id === id) : kind === 'leave' ? db.leaves.find((l) => l.id === id) : db.jobs.find((j) => j.id === id)
    if (!item) return
    if (row.kind === 'none') place(key, date, null, copy)
    else if (row.kind === 'driver') place(key, date, row.driverId, copy)
    else if (item.driverId && row.driverIds.includes(item.driverId)) place(key, date, item.driverId, copy)
    else setPick({ key, date, label: row.label, driverIds: row.driverIds, copy }) // 会社行へのドロップは担当者を選ぶ
  }


  // コンポーネント化するとドラッグ中の再描画で要素が作り直されるため、関数として描画する
  const renderCard = (j: Job, showDriver: boolean, span?: { s: number; e: number }) => {
    const c = clientOf(j)
    const group = j.groupId ? groupInfo.get(j.groupId) ?? [] : []
    const gNo = group.length > 1 ? [...group].sort((a, b) => (a.groupIndex ?? 0) - (b.groupIndex ?? 0)).findIndex((x) => x.id === j.id) + 1 : 0
    const time = [j.pickupTime, j.dropoffTime].filter(Boolean).join('〜')
    const text = mode === 'month' ? j.pickups.filter(Boolean)[0] ?? '—' : routeText(j)
    const bg = j.color ?? c?.color ?? '#94a3b8'
    return (
      <div
        key={j.id}
        className={`job ${j.groupId && hoverGroup === j.groupId ? 'linked' : ''} ${searchActive && !matchJob(j) ? 'dim' : ''} ${jobStatus(j) === 'done' ? 'done' : ''} ${isCancelled(j) ? 'cancelled' : ''} ${span ? 'span' : ''} ${span && dayIdx(j.date) < 0 ? 'cont-left' : ''} ${span && dayIdx(jobEnd(j)) > days.length - 1 ? 'cont-right' : ''}`}
        draggable
        style={{
          background: bg,
          color: textColorFor(bg),
          ...({ '--glow': bg } as CSSProperties), // 複数台案件を強調するときの光の色（カードの色）
          // 複数日：日数分のマスの幅に伸ばす（マスの余白 6px＋枠線 1px ぶんを足す）
          ...(span ? { width: `calc(${span.e - span.s + 1} * 100% + ${7 * (span.e - span.s)}px)` } : {}),
        }}
        onDragStart={(e) => {
          // 複数日のカードは、何日目をつかんだかも渡す（表示より前に始まる案件はその分を足す）
          let grab = ''
          if (span) {
            const r = e.currentTarget.getBoundingClientRect()
            const seg = Math.min(span.e - span.s, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * (span.e - span.s + 1))))
            grab = `:${seg + span.s - dayIdx(j.date)}`
          }
          e.dataTransfer.setData('text/plain', `job:${j.id}${grab}`)
          e.dataTransfer.effectAllowed = 'copyMove'
          // ドラッグが始まってから切り替える（すぐに変えるとドラッグが止まるブラウザがある）
          setTimeout(() => setCardDrag(true), 0)
        }}
        onDragEnd={() => { setCardDrag(false); setOverKey('') }}
        onMouseEnter={() => j.groupId && setHoverGroup(j.groupId)}
        onMouseLeave={() => setHoverGroup(null)}
        onClick={(e) => {
          e.stopPropagation()
          setForm({ initial: j, isNew: false })
        }}
        title={[c?.name ?? '請求先未設定', time && `時間: ${time}`, routeText(j), j.note, jobStatus(j) !== 'open' && `状態: ${JOB_STATUS[jobStatus(j)]}`, j.updatedBy && `最終更新: ${stampText(j)}`].filter(Boolean).join('\n')}
      >
        {showDriver && <span className="job-driver">{driverOf(j.driverId)?.displayName}</span>}
        {gNo > 0 && <span className="badge" title="複数台案件">{mode === 'week' && <Ic name="truck" size={12} />}{gNo}/{group.length}</span>}
        {j.seriesId && mode === 'week' && (j.seriesType === 'fixed' ? <span className="job-icon" title="固定業務"><Ic name="pin" size={12} /></span> : <span className="job-icon" title="定期案件"><Ic name="repeat" size={12} /></span>)}
        {j.piece && <span className="badge" title={`個配 ${j.piece.qty}${j.piece.unit}`}>個配</span>}
        {j.helper && <span className="badge helper-badge" title={HELPER_LABEL[j.helper]}>{j.helper === 'full' ? '助手1日' : '助手半日'}</span>}
        {j.monthlyId && <span className="badge icon-badge" title={`月末集計案件：${db.monthlyCases.find((c) => c.id === j.monthlyId)?.name ?? ''}（金額は月末に受注案件一覧で入力）`}><MonthlyMark /></span>}
        {span && (j.days ?? 1) > 1 && <span className="badge" title={`${jobDateText(j)}（${j.days}日間）`}>{j.days}日</span>}
        {isCancelled(j) && <span className="badge cancel-badge" title={JOB_STATUS[jobStatus(j)]}>{mode === 'week' ? CANCEL_SHORT[jobStatus(j)] : '取消'}</span>}
        <span className="job-text">{text}</span>
        {jobStatus(j) === 'done' && <span className="job-done" title="完了"><Ic name="check" size={12} /></span>}
      </div>
    )
  }

  const renderMemo = (m: Memo, showDriver: boolean) => (
    <div
      key={m.id}
      className={`job memo ${searchActive && !matchMemo(m) ? 'dim' : ''}`}
      draggable
      style={{ background: m.color, color: textColorFor(m.color) }}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', `memo:${m.id}`)
        e.dataTransfer.effectAllowed = 'copyMove'
      }}
      onClick={(e) => {
        e.stopPropagation()
        setMemoForm(m)
      }}
      title={[m.time && `時間: ${m.time}`, m.text, m.updatedBy && `最終更新: ${stampText(m)}`].filter(Boolean).join('\n')}
    >
      {showDriver && m.driverId && <span className="job-driver">{driverOf(m.driverId)?.displayName}</span>}
      <span className="job-icon"><Ic name="note" size={12} /></span>
      <span className="job-text">{m.text}</span>
    </div>
  )
  const renderItem = (it: Item, showDriver: boolean) => (it.kind === 'job' ? renderCard(it.j, showDriver) : renderMemo(it.m, showDriver))
  /** 新規登録の初期日付：表示範囲に今日があれば今日、なければ範囲の初日 */
  const defaultDate = () => (start <= today() && today() <= end ? today() : start)

  const move = (n: number) => {
    if (mode === 'week') return setCursor(addDays(cursor, 7 * n))
    const d = parseYmd(cursor)
    setCursor(ymd(new Date(d.getFullYear(), d.getMonth() + n, 1)))
  }
  const title = mode === 'week' ? `${fmtMD(start)} 〜 ${fmtMD(end)}` : `${parseYmd(cursor).getFullYear()}年${parseYmd(cursor).getMonth() + 1}月`

  return (
    <div className="page wide">
      <div className="toolbar sched-toolbar">
        <SlideSeg label="表示の切り替え" options={[['week', '週'], ['month', '月']]} value={mode} onChange={setMode} />
        <div className="row">
          <button className="ghost icon-btn" onClick={() => move(-1)} aria-label="前へ"><Ic name="left" size={16} /></button>
          <button className="ghost today-btn" onClick={() => setCursor(today())}>今日</button>
          <button className="ghost icon-btn" onClick={() => move(1)} aria-label="次へ"><Ic name="right" size={16} /></button>
          <b className="range-title">{title}</b>
          <input type="date" value={cursor} onChange={(e) => e.target.value && setCursor(e.target.value)} />
        </div>
        <span className="spacer" />
        <div className="row">
          <button onClick={() => setForm({ initial: { date: defaultDate() }, isNew: true, tab: 'job' })}>＋ 案件・休暇登録</button>
          <button className="secondary" onClick={() => setMemoForm({ date: defaultDate() })}><Ic name="note" /> メモ追加</button>
          <button className="secondary" onClick={() => setMemoListOpen(true)}><Ic name="list" /> メモ一覧（{db.memos.length}）</button>
          <button className={searchActive ? '' : 'secondary'} onClick={() => setSearchOpen(!searchOpen)}><Ic name="search" /> 検索{searchActive ? `（${results.length}件）` : ''}</button>
          <label className="inline small" title="ふだん予定表に出さないドライバーも表示します"><input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} />非表示も表示</label>
          <a className="small nowrap" href="#drivers" title="表示順の詳細設定（委託会社の中のドライバーの順番は、ドライバー管理画面の「予定表の表示順」で変更します）">↕ 表示順</a>
          <Info label="この画面の説明">
            <ul>
              <li>カードをドラッグすると日付・担当を変えられます（Ctrl／Option を押しながらでコピー）。</li>
              <li>ドライバー名（⠿）をドラッグすると、行の順番を入れ替えられます。</li>
              <li>各ドライバーは上段＝AM・下段＝PM です（時間未設定は AM）。</li>
              <li>空きマスか、ドライバー名の「＋」で案件・休暇（通常休暇／希望休）を登録します。</li>
              <li>日付をクリックすると、その日の一覧が開きます。</li>
            </ul>
          </Info>
        </div>
      </div>

      {searchOpen && (
        <div className="card search-panel">
          <div className="search-grid">
            <input placeholder="キーワード（積み地・降ろし地・備考・請求先・担当者・メモ）" value={search.q} onChange={(e) => setSearch({ ...search, q: e.target.value })} autoFocus />
            <select value={search.driverId} onChange={(e) => setSearch({ ...search, driverId: e.target.value })}>
              <option value="">担当者：すべて</option>
              <option value="none">担当者未定</option>
              {db.drivers.map((d) => <option key={d.id} value={d.id}>{d.displayName}</option>)}
            </select>
            <select value={search.clientId} onChange={(e) => setSearch({ ...search, clientId: e.target.value })}>
              <option value="">請求先：すべて</option>
              {db.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <select value={search.type} onChange={(e) => setSearch({ ...search, type: e.target.value as Search['type'] })}>
              <option value="">種類：すべて</option>
              <option value="single">スポット</option>
              <option value="regular">定期案件</option>
              <option value="fixed">固定業務</option>
              <option value="memo">メモ</option>
            </select>
            <div className="row">
              <input type="date" value={search.from} onChange={(e) => setSearch({ ...search, from: e.target.value })} title="期間（から）" />
              〜
              <input type="date" value={search.to} onChange={(e) => setSearch({ ...search, to: e.target.value })} title="期間（まで）" />
            </div>
            <button className="ghost" onClick={() => setSearch(EMPTY_SEARCH)}>クリア</button>
          </div>
          {searchActive && (
            <>
              <p className="small muted">{results.length}件ヒット（予定表では該当しないカードが薄く表示されます）。行をクリックでその日へ移動して開きます。</p>
              <div className="search-results">
                <table>
                  <tbody>
                    {results.slice(0, 200).map((r) => (
                      <tr
                        key={r.kind === 'job' ? r.j.id : r.m.id}
                        className="clickable"
                        onClick={() => {
                          setCursor(r.date)
                          if (r.kind === 'job') setForm({ initial: r.j, isNew: false })
                          else setMemoForm(r.m)
                        }}
                      >
                        <td className="nowrap">{fmtMD(r.date)}</td>
                        <td className="nowrap">{r.time || '—'}</td>
                        <td className="nowrap">{driverOf(r.kind === 'job' ? r.j.driverId : r.m.driverId)?.displayName ?? '未定'}</td>
                        {r.kind === 'job' ? (
                          <>
                            <td className="nowrap"><i className="dot" style={{ background: r.j.color ?? clientOf(r.j)?.color }} />{clientOf(r.j)?.name ?? '—'}</td>
                            <td>{r.j.seriesId && <Ic name={r.j.seriesType === 'fixed' ? 'pin' : 'repeat'} size={13} />} {routeText(r.j)}</td>
                          </>
                        ) : (
                          <td colSpan={2}><Ic name="note" size={13} /> {r.m.text}</td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {results.length > 200 && <p className="small muted">先頭200件を表示しています。条件を絞り込んでください。</p>}
              </div>
            </>
          )}
        </div>
      )}

      <div className="sched-wrap" ref={wrapRef}>
        <table className={`sched ${mode} ${cardDrag ? 'card-dragging' : ''}`} style={mode === 'month' ? { minWidth: 200 + days.length * 104 } : undefined}>
          <colgroup>
            <col className="c-name" />
            <col className="c-half" />
            {days.map((d) => <col key={d} />)}
          </colgroup>
          <thead>
            <tr>
              <th className="sticky" colSpan={2}>ドライバー</th>
              {days.map((d) => {
                const dow = parseYmd(d).getDay()
                const hol = holidayName(d)
                return (
                  <th key={d} className={`day ${d === today() ? 'today' : ''} ${dow === 0 || hol ? 'sun' : dow === 6 ? 'sat' : ''}`} onClick={() => setDayView(d)} title={hol}>
                    {fmtMD(d)}
                    {hol && <div className="hol">{hol}</div>}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) =>
              (['am', 'pm'] as const).map((half) => (
                <tr key={`${row.key}_${half}`} className={`${half} ${row.kind === 'none' ? 'row-none' : row.kind === 'company' ? 'row-company' : ''} ${rowOver && rowOver.key === rowKeyOf(row) ? (rowOver.after ? (half === 'pm' ? 'drop-after' : '') : half === 'am' ? 'drop-before' : '') : ''}`}>
                  {half === 'am' && (
                    <th
                      className={`sticky ${row.kind !== 'none' ? 'row-movable' : ''} ${rowDrag && rowDrag === rowKeyOf(row) ? 'row-dragging' : ''} ${rowOver?.key === rowKeyOf(row) ? (rowOver.after ? 'row-drop-after' : 'row-drop-before') : ''}`}
                      rowSpan={2}
                      title={`${row.kind === 'company' ? `${row.label}（${row.driverIds.length}名）` : row.label}${row.kind !== 'none' ? '\nドラッグで行の順番を入れ替え' : ''}`}
                      draggable={row.kind !== 'none'}
                      onDragStart={(e) => {
                        e.dataTransfer.setData('text/plain', `row:${rowKeyOf(row)}`)
                        e.dataTransfer.effectAllowed = 'move'
                        setRowDrag(rowKeyOf(row))
                      }}
                      onDragEnd={() => { setRowDrag(''); setRowOver(null) }}
                      onDragOver={(e) => {
                        if (!rowDrag || row.kind === 'none') return
                        e.preventDefault()
                        const r = e.currentTarget.getBoundingClientRect()
                        const after = e.clientY > r.top + r.height / 2
                        const key = rowKeyOf(row)
                        if (rowOver?.key !== key || rowOver.after !== after) setRowOver({ key, after })
                      }}
                      onDrop={(e) => {
                        if (!rowDrag || row.kind === 'none') return
                        e.preventDefault()
                        const r = e.currentTarget.getBoundingClientRect()
                        dropRow(rowKeyOf(row), e.clientY > r.top + r.height / 2)
                      }}
                    >
                      <div className="row-head">
                        {row.kind !== 'none' && <span className="row-grip" aria-hidden>⠿</span>}
                        <span className="row-name">{row.label}</span>
                        <button
                          className="add-btn"
                          title="この担当で案件・休暇を登録"
                          onClick={() => setForm({ initial: { date: defaultDate(), driverId: row.kind === 'driver' ? row.driverId : row.kind === 'company' ? row.driverIds[0] : null }, isNew: true, tab: 'job' })}
                        >
                          ＋
                        </button>
                      </div>
                      {row.kind === 'driver' && driverOf(row.driverId)?.kind === 'employee' && (
                        <div className="leave-count" title="社員の月間休暇日数">
                          {parseYmd(cursor).getMonth() + 1}月 休暇 {leaveCount(db, row.driverId, cursor.slice(0, 7))}日
                        </div>
                      )}
                    </th>
                  )}
                  <th className="sticky2">{half === 'am' ? 'AM' : 'PM'}</th>
                  {(() => {
                    const lanes = laneLayout(row, half)
                    return days.map((d) => {
                    const leaves = leavesIn(row, d)
                    const leave = row.kind === 'driver' ? leaves[0] : undefined
                    const leaveCls = leave ? ((leave.kind ?? 'normal') === 'request' ? 'leave leave-request' : 'leave') : ''
                    const k = `${row.key}_${half}_${d}`
                    const list = itemsIn(row, d).filter((it) => itemIsPM(it) === (half === 'pm'))
                    const di = days.indexOf(d)
                    return (
                      <td
                        key={d}
                        className={`${leaveCls} ${overKey === k ? 'over' : ''} ${d === today() ? 'today-col' : ''}`}
                        onDragOver={(e) => {
                          e.preventDefault()
                          if (rowDrag) {
                            // 行の並べ替え中：AMの段なら上、PMの段なら下に入れる
                            if (row.kind !== 'none' && (rowOver?.key !== rowKeyOf(row) || rowOver.after !== (half === 'pm'))) setRowOver({ key: rowKeyOf(row), after: half === 'pm' })
                            return
                          }
                          if (overKey !== k) setOverKey(k)
                        }}
                        onDragLeave={() => setOverKey('')}
                        onDrop={(e) => {
                          if (!rowDrag) return onDrop(e, row, d)
                          e.preventDefault()
                          if (row.kind === 'none') { setRowDrag(''); setRowOver(null); return }
                          dropRow(rowKeyOf(row), half === 'pm')
                        }}
                        onClick={() =>
                          setForm({ initial: { date: d, driverId: row.kind === 'driver' ? row.driverId : row.kind === 'company' ? row.driverIds[0] : null }, isNew: true, tab: 'job' })
                        }
                      >
                        {/* 複数日の案件：段ごとに、初日のマスでカードを伸ばして描き、ほかの日は同じ高さを空けておく */}
                        {lanes.map((lane, li) => {
                          const hit = lane.find((x) => x.s <= di && di <= x.e)
                          if (hit && hit.s === di) return <div className="lane" key={`l${li}`}>{renderCard(hit.j, row.kind === 'company', hit)}</div>
                          return <div className="lane" key={`l${li}`} />
                        })}
                        {half === 'am' && leaves.map((l) => (
                          <div
                            className={`leave-tag ${(l.kind ?? 'normal') === 'request' ? 'request' : ''}`}
                            key={l.id}
                            draggable
                            title={`${LEAVE_LABEL[l.kind ?? 'normal'].long}（ドラッグで移動、Ctrl/Option＋ドラッグでコピー）`}
                            onDragStart={(e) => {
                              e.dataTransfer.setData('text/plain', `leave:${l.id}`)
                              e.dataTransfer.effectAllowed = 'copyMove'
                            }}
                            onClick={(e) => e.stopPropagation()}
                          >
                            {LEAVE_LABEL[l.kind ?? 'normal'].short}{row.kind === 'company' && ` ${driverOf(l.driverId)?.displayName}`}
                            <button className="leave-x" title="休暇を取り消す" onClick={() => update((db) => ({ ...db, leaves: db.leaves.filter((x) => x.id !== l.id) }))}>×</button>
                          </div>
                        ))}
                        {list.map((it) => renderItem(it, row.kind === 'company'))}
                      </td>
                    )
                    })
                  })()}
                </tr>
              )).concat(row.kind !== 'none' ? [] : (['full', 'half'] as const).map((hk) => (
                // 担当者未定の下に固定：その日の作業助手の案件の数
                <tr key={`helper_${hk}`} className="row-helper">
                  <th className="sticky" colSpan={2}>
                    <div className="row-head">
                      <span className="row-name">{HELPER_LABEL[hk]}</span>
                      <button className="add-btn" title={`${HELPER_LABEL[hk]}の案件を登録`} onClick={() => setForm({ initial: { date: defaultDate(), driverId: null, helper: hk }, isNew: true, tab: 'job' })}>＋</button>
                    </div>
                  </th>
                  {days.map((d) => {
                    const n = helperCount(db, d, hk)
                    return (
                      <td key={d} className={`helper-cell ${d === today() ? 'today-col' : ''}`} title={`${fmtMD(d)} ${HELPER_LABEL[hk]}：${n}件（クリックで登録）`}
                        onClick={() => setForm({ initial: { date: d, driverId: null, helper: hk }, isNew: true, tab: 'job' })}>
                        {n > 0 && <span className="helper-num">{n}</span>}
                      </td>
                    )
                  })}
                </tr>
              ))),
            )}
          </tbody>
        </table>
      </div>

      <div className="legend">
        {db.clients.map((c) => <span key={c.id}><i style={{ background: c.color }} />{c.name}</span>)}
        <span className="muted legend-icons"><Ic name="pin" size={13} /> 固定業務　<Ic name="repeat" size={13} /> 定期案件　<span className="badge icon-badge"><MonthlyMark /></span> 月末集計案件　<Ic name="note" size={13} /> メモ　3日 = 3日間の案件（日をまたいで表示）　<Ic name="truck" size={13} />2/3 = 複数台案件の2台目（全3台）・マウスを乗せると同じ案件の車両を強調</span>
      </div>

      {form && form.tab && form.tab !== 'job' && (
        <LeaveForm
          db={db}
          kind={form.tab}
          initialDriverId={form.initial.driverId ?? null}
          defaultDate={form.initial.date ?? defaultDate()}
          header={<RegTabs value={form.tab} onChange={(tab) => setForm({ ...form, tab })} />}
          onClose={() => setForm(null)}
          onSave={update}
        />
      )}
      {form && (!form.tab || form.tab === 'job') && (
        <JobForm
          db={db}
          initial={form.initial}
          isNew={form.isNew}
          title={form.title ?? (form.tab ? '案件・休暇登録' : undefined)}
          header={form.tab && <RegTabs value={form.tab} onChange={(tab) => setForm({ ...form, tab })} />}
          defaultType={form.fixed ? 'fixed' : undefined}
          onSave={update}
          onDelete={update}
          onClose={() => setForm(null)}
        />
      )}
      {dayView && <DayView db={db} date={dayView} onClose={() => setDayView(null)} onOpen={(j) => { setDayView(null); setForm({ initial: j, isNew: false }) }} />}
      {memoListOpen && (
        <MemoList
          db={db}
          onClose={() => setMemoListOpen(false)}
          onOpen={(m) => {
            setMemoListOpen(false)
            setCursor(m.date)
            setMemoForm(m)
          }}
        />
      )}
      {memoForm && <MemoForm db={db} initial={memoForm} onSave={update} onClose={() => setMemoForm(null)} />}
      {pick && (
        <Modal title="担当者を選択" onClose={() => setPick(null)}>
          <div className="form">
            <p>{pick.label} の誰に割り当てますか？</p>
            <div className="row wrap">
              {pick.driverIds.map((id) => (
                <button key={id} onClick={() => { setPick(null); place(pick.key, pick.date, id, pick.copy) }}>{driverOf(id)?.displayName}</button>
              ))}
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

/** メモ一覧：予定表にあるメモを一覧表示・検索。クリックでその日へ移動して編集 */
function MemoList({ db, onClose, onOpen }: { db: DB; onClose: () => void; onOpen: (m: Memo) => void }) {
  const [q, setQ] = useState('')
  const [driverId, setDriverId] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const name = (id: string | null) => db.drivers.find((d) => d.id === id)?.displayName
  const list = db.memos
    .filter((m) => (!q || `${m.text} ${name(m.driverId) ?? ''}`.toLowerCase().includes(q.toLowerCase())) &&
      (!driverId || (driverId === 'none' ? !m.driverId : m.driverId === driverId)) &&
      (!from || m.date >= from) && (!to || m.date <= to))
    .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time))
  return (
    <Modal title={`メモ一覧（${list.length}件）`} onClose={onClose} wide info={<p>行をクリックすると、その日の予定表に移動してメモを編集できます。</p>}>
      <div className="form">
        <div className="search-grid memo-search">
          <input placeholder="キーワード（内容・担当者）" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          <select value={driverId} onChange={(e) => setDriverId(e.target.value)}>
            <option value="">担当者：すべて</option>
            <option value="none">担当者未定（全体）</option>
            {db.drivers.map((d) => <option key={d.id} value={d.id}>{d.displayName}</option>)}
          </select>
          <div className="row">
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} title="期間（から）" />〜
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} title="期間（まで）" />
          </div>
          <button className="ghost" onClick={() => { setQ(''); setDriverId(''); setFrom(''); setTo('') }}>クリア</button>
        </div>
        <div className="search-results memo-results">
          {list.length === 0 ? (
            <p className="muted small">メモはありません。</p>
          ) : (
            <table>
              <thead><tr><th>日付</th><th>時間</th><th>担当者</th><th>内容</th></tr></thead>
              <tbody>
                {list.map((m) => (
                  <tr key={m.id} className="clickable" onClick={() => onOpen(m)}>
                    <td className="nowrap">{fmtMD(m.date)}</td>
                    <td className="nowrap">{m.time || '—'}</td>
                    <td className="nowrap">{name(m.driverId) ?? <span className="muted">未定（全体）</span>}</td>
                    <td><i className="dot" style={{ background: m.color }} />{m.text}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </Modal>
  )
}

function DayView({ db, date, onClose, onOpen }: { db: DB; date: string; onClose: () => void; onOpen: (j: Job) => void }) {
  const jobs = db.jobs.filter((j) => covers(j, date)).sort(byTime)
  const off = db.leaves.filter((l) => l.date === date).map((l) => `${db.drivers.find((d) => d.id === l.driverId)?.displayName}${(l.kind ?? 'normal') === 'request' ? '（希望休）' : ''}`)
  const memos = db.memos.filter((m) => m.date === date).sort((a, b) => a.time.localeCompare(b.time))
  return (
    <Modal title={`${fmtMD(date)} の予定（${jobs.length}件）`} onClose={onClose}>
      {off.length > 0 && <p className="small">休暇：{off.join('、')}</p>}
      {memos.length > 0 && (
        <ul className="list small">
          {memos.map((m) => (
            <li key={m.id}><i className="dot" style={{ background: m.color }} /><Ic name="note" size={13} /> {m.time && `${m.time} `}{m.driverId ? `[${db.drivers.find((d) => d.id === m.driverId)?.displayName}] ` : ''}{m.text}</li>
          ))}
        </ul>
      )}
      <table>
        <thead><tr><th>時間</th><th>担当</th><th>請求先</th><th>内容</th><th>備考</th></tr></thead>
        <tbody>
          {jobs.map((j) => {
            const c = db.clients.find((c) => c.id === j.clientId)
            return (
              <tr key={j.id} className="clickable" onClick={() => onOpen(j)}>
                <td className="nowrap">{[j.pickupTime, j.dropoffTime].filter(Boolean).join('〜') || '—'}</td>
                <td>{db.drivers.find((d) => d.id === j.driverId)?.displayName ?? <b className="danger">未定</b>}</td>
                <td><i className="dot" style={{ background: c?.color }} />{c?.name ?? '—'}</td>
                <td>{routeText(j)}{j.groupId && <span className="small muted">（複数台）</span>}</td>
                <td>{j.note}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </Modal>
  )
}

/** 登録の種類のタブ（案件 / 通常休暇 / 希望休） */
function RegTabs({ value, onChange }: { value: RegTab; onChange: (v: RegTab) => void }) {
  const tabs: [RegTab, string][] = [['job', '案件'], ['normal', '通常休暇'], ['request', '希望休']]
  return (
    <SlideSeg className="reg-tabs" label="登録の種類" options={tabs} value={value} onChange={onChange} />
  )
}

/**
 * 休暇登録（通常休暇・希望休）。予定表の空きマスやドライバー名の「＋」から開く。
 * 案件が割り振られている日には休暇を登録できない。
 */
function LeaveForm({ db, kind, initialDriverId, defaultDate, header, onClose, onSave }: {
  db: DB
  kind: LeaveKind
  initialDriverId: string | null
  defaultDate: string
  header: ReactNode
  onClose: () => void
  onSave: Store['update']
}) {
  const [driverId, setDriverId] = useState(initialDriverId ?? '')
  const [from, setFrom] = useState(defaultDate)
  const [to, setTo] = useState(defaultDate)
  const registered = db.leaves.filter((l) => l.driverId === driverId && l.date >= addDays(today(), -31)).sort((a, b) => a.date.localeCompare(b.date))
  const label = LEAVE_LABEL[kind].long
  return (
    <Modal title="案件・休暇登録" onClose={onClose} info={<p>休暇が1日だけの場合は、開始日と終了日を同じ日にします。案件が割り振られている日は休暇を登録できません。</p>}>
      <div className="form">
        {header}
        <div className="grid3">
          <label className="field"><span>ドライバー</span>
            <select value={driverId} onChange={(e) => setDriverId(e.target.value)}>
              <option value="">選択してください</option>
              {db.drivers.map((d) => <option key={d.id} value={d.id}>{d.displayName}</option>)}
            </select>
          </label>
          <label className="field"><span>開始日</span><input type="date" value={from} onChange={(e) => { setFrom(e.target.value); if (e.target.value > to) setTo(e.target.value) }} /></label>
          <label className="field"><span>終了日</span><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
        <div className="actions">
          <span className="spacer" />
          <button className="ghost" onClick={onClose}>キャンセル</button>
          <button
            onClick={() => {
              if (!driverId) return alert('ドライバーを選択してください')
              if (!from || !to || to < from) return alert('期間を正しく指定してください')
              const busy: string[] = []
              const add: Leave[] = []
              for (let d = from; d <= to; d = addDays(d, 1)) {
                if (db.jobs.some((j) => j.driverId === driverId && covers(j, d))) busy.push(fmtMD(d))
                else if (!db.leaves.some((l) => l.driverId === driverId && l.date === d)) add.push({ id: uid(), driverId, date: d, kind })
              }
              if (busy.length) return alert(`次の日は案件が割り振られているため${label}を登録できません。\n先に案件の担当を変更してください。\n\n${busy.join('、')}`)
              onSave((db) => ({ ...db, leaves: [...db.leaves, ...add] }))
              onClose()
            }}
          >
            {label}を登録
          </button>
        </div>
        {registered.length > 0 && (
          <div className="boxed">
            <span className="small"><b>登録済みの休暇</b></span>
            <ul className="list small">
              {registered.map((l) => (
                <li key={l.id}>
                  {fmtMD(l.date)} {LEAVE_LABEL[l.kind ?? 'normal'].long}
                  <button className="link small" onClick={() => onSave((db) => ({ ...db, leaves: db.leaves.filter((x) => x.id !== l.id) }))}>　取消</button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  )
}
