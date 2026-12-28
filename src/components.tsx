import { useEffect, useLayoutEffect, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Ic } from './icons'
import type { DB, Job, Memo, Piece, RecurRule, SeriesType, Stamped } from './types'
import { CARD_COLORS, withHelper, WEEKDAYS, WEEKDAYS_MON_FIRST, addDays, caseBill, covers, emptyJob, jobEnd, parseYmd, setCaseBill, isClosed, ratePay, ratesFor, recurDates, repriceForDriver, stampText, textColorFor, today, uid, withPiece, yen } from './store'

/** stamp を渡すと、タイトルの下に「最終更新：〇〇（日時）」を表示する */
export function Modal({ title, onClose, children, wide, stamp, info }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; stamp?: Stamped; info?: ReactNode }) {
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`}>
        <div className="modal-head">
          <h3>{title}</h3>
          {info && <Info label="この画面の説明">{info}</Info>}
          <span className="spacer" />
          <button className="ghost" onClick={onClose} aria-label="閉じる"><Ic name="close" size={16} /></button>
        </div>
        {stamp?.updatedBy && <p className="modal-stamp">最終更新：{stampText(stamp)}</p>}
        {children}
      </div>
    </div>
  )
}

/** ドライバー選択肢（所属会社ごとにグループ化） */
export function DriverOptions({ db }: { db: DB }) {
  const solo = db.drivers.filter((d) => d.kind !== 'company')
  return (
    <>
      <option value="">（担当者未定）</option>
      <optgroup label="自社・個人">
        {solo.map((d) => <option key={d.id} value={d.id}>{d.displayName}</option>)}
      </optgroup>
      {db.companies.map((c) => (
        <optgroup key={c.id} label={c.name}>
          {db.drivers.filter((d) => d.companyId === c.id).map((d) => <option key={d.id} value={d.id}>{d.displayName}</option>)}
        </optgroup>
      ))}
    </>
  )
}

export function StopList({ label, values, placeholder, onChange }: { label: string; values: string[]; placeholder?: string; onChange: (v: string[]) => void }) {
  const list = values.length ? values : ['']
  return (
    <div className="field">
      <span>{label}</span>
      {list.map((v, i) => (
        <div className="row" key={i}>
          <input value={v} onChange={(e) => onChange(list.map((x, j) => (j === i ? e.target.value : x)))} placeholder={placeholder ?? `${label}${list.length > 1 ? i + 1 : ''}`} />
          {list.length > 1 && <button type="button" className="ghost" onClick={() => onChange(list.filter((_, j) => j !== i))}>−</button>}
        </div>
      ))}
      <button type="button" className="link" onClick={() => onChange([...list, ''])}>＋ {label}を追加</button>
    </div>
  )
}

/** 全角数字・カンマ・単位などをふつうの数字の文字列に直す。入力途中（「-」だけ等）や数字でないときは null */
export function normalizeNum(raw: string): string | null {
  const t = raw
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[．。]/g, '.')
    .replace(/[－ー−‐]/g, '-')
    .replace(/[,，、\s¥￥円個件軒口台km]/g, '')
  if (t === '') return ''
  return /^-?\d*\.?\d+$|^-?\d+\.?$/.test(t) ? String(Number(t)) : null
}

/**
 * 数字の入力欄（自由入力）。全角数字・カンマ・「円」「km」などが混ざっていても数字として読み取る。
 * 入力中は打ったまま表示し、入力欄から離れると 3桁区切りで表示する。
 * onChange には、ふつうの input と同じ形 { target: { value } } で数字の文字列（空欄は ''）を渡す。
 */
/**
 * 説明の「ⓘ」ボタン。押したときだけ説明を吹き出しで出す（もう一度押す・外を押す・Esc で閉じる）。
 * badge に数を渡すと、確認したほうがよいことがあるときに小さな数字を付ける。
 */
export function Info({ children, label = '説明', badge, align = 'left' }: { children: ReactNode; label?: string; badge?: number; align?: 'left' | 'right' }) {
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  useLayoutEffect(() => {
    if (!open || !btn.current) return
    const place = () => {
      const r = btn.current!.getBoundingClientRect()
      const w = Math.min(420, window.innerWidth - 24)
      let left = align === 'right' ? r.right - w : r.left - 8
      left = Math.max(12, Math.min(left, window.innerWidth - w - 12))
      setPos({ top: r.bottom + 8, left })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true) }
  }, [open, align])
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (!pop.current?.contains(t) && !btn.current?.contains(t)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus() } }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])
  return (
    <>
      <button ref={btn} type="button" className={`info-btn ${open ? 'on' : ''}`} aria-label={`${label}を${open ? '閉じる' : '表示'}`} aria-expanded={open} title={label} onClick={() => setOpen(!open)}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
          <circle cx="12" cy="12" r="9.5" />
          <path d="M12 11v5.5M12 7.6v.01" strokeWidth={2.4} />
        </svg>
        {!!badge && <span className="info-badge">{badge}</span>}
      </button>
      {open && pos && createPortal(
        <div ref={pop} className="info-pop" role="dialog" aria-label={label} style={{ top: pos.top, left: pos.left }}>
          {children}
        </div>,
        document.body,
      )}
    </>
  )
}

/**
 * 一覧の絞り込みの帯（管理系の画面で共通）。中に検索欄や選択欄を並べ、絞り込み中は件数と「絞り込みを解除」を出す。
 */
export function FilterBar({ children, active, shown, total, unit = '件', onClear }: {
  children: ReactNode
  active: boolean
  shown: number
  total: number
  unit?: string
  onClear: () => void
}) {
  return (
    <div className="filter-bar" role="search">
      {children}
      <span className="small muted">{active ? `絞り込み中：${shown}${unit} / ${total}${unit}` : `${total}${unit}`}</span>
      {active && <button className="ghost small" onClick={onClear}>絞り込みを解除</button>}
    </div>
  )
}
/** 文字で探す欄（全角・半角の空白で区切ると、すべてを含むものを探す） */
export const matchText = (q: string, ...fields: (string | undefined | null)[]) => {
  const words = q.trim().split(/[\s　]+/).filter(Boolean)
  if (!words.length) return true
  const hay = fields.filter(Boolean).join(' ')
  return words.every((w) => hay.includes(w))
}

/**
 * 切り替えボタン（週／月 など）。選んだボタンの下の色の板が、横にすっと動いて移る。
 * 板の位置は選ばれているボタンの位置と幅を測って決める（文字の幅が違っても合う）。
 */
export function SlideSeg<T extends string>({ options, value, onChange, className = '', label }: {
  options: [T, ReactNode][]
  value: T
  onChange: (v: T) => void
  className?: string
  label?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [thumb, setThumb] = useState<{ x: number; w: number } | null>(null)
  const [ready, setReady] = useState(false) // 最初の表示では動かさない（端から滑ってこないように）
  useLayoutEffect(() => {
    const box = ref.current
    if (!box) return
    const measure = () => {
      const on = box.querySelector<HTMLElement>('button.on')
      if (on) setThumb({ x: on.offsetLeft, w: on.offsetWidth })
    }
    measure()
    const ro = new ResizeObserver(measure) // 文字の読み込みや画面の幅の変化にも合わせる
    ro.observe(box)
    const t = requestAnimationFrame(() => setReady(true))
    return () => { ro.disconnect(); cancelAnimationFrame(t) }
  }, [value, options.length])
  return (
    <div ref={ref} className={`seg slide ${ready ? 'ready' : ''} ${className}`} role="tablist" aria-label={label}>
      {thumb && <span className="seg-thumb" aria-hidden style={{ transform: `translateX(${thumb.x}px)`, width: thumb.w }} />}
      {options.map(([k, text]) => (
        <button key={k} type="button" role="tab" aria-selected={value === k} className={value === k ? 'on' : ''} onClick={() => value !== k && onChange(k)}>{text}</button>
      ))}
    </div>
  )
}

/**
 * 表の1行を「編集」→「保存」で直すための下書き。編集中の行だけ入力欄にし、保存を押すまでデータは変わらない。
 * 別の行の編集を始めるとき、保存していない変更があれば確認する。
 */
export function useRowEdit<T extends { id: string }>() {
  const [draft, setDraft] = useState<T | null>(null)
  const [orig, setOrig] = useState<string>('')
  const dirty = !!draft && JSON.stringify(draft) !== orig
  return {
    draft,
    /** 編集を始めてから中身が変わったか（変わっていなければ保存しても記録しない） */
    dirty,
    editing: (id: string) => draft?.id === id,
    start: (row: T) => {
      if (dirty && !confirm('保存していない変更があります。破棄して、別の行の編集を始めますか？')) return
      setDraft({ ...row })
      setOrig(JSON.stringify(row))
    },
    set: (patch: Partial<T>) => setDraft((d) => (d ? { ...d, ...patch } : d)),
    cancel: () => setDraft(null),
  }
}

/** 行の操作ボタン：表示中は「編集」、編集中は「保存」「キャンセル」 */
export function RowEditButtons({ editing, onEdit, onSave, onCancel, extra }: { editing: boolean; onEdit: () => void; onSave: () => void; onCancel: () => void; extra?: ReactNode }) {
  return editing ? (
    <span className="row-edit-btns">
      <button className="small" onClick={onSave}>保存</button>
      <button className="ghost small" onClick={onCancel}>キャンセル</button>
    </span>
  ) : (
    <span className="row-edit-btns">
      <button className="ghost small" onClick={onEdit}>編集</button>
      {extra}
    </span>
  )
}

export function NumInput({ value, onChange, className, onFocus, onBlur, min: _min, max: _max, ...rest }: {
  value: number | string | undefined | null
  onChange?: (e: { target: { value: string } }) => void
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'>) {
  const [draft, setDraft] = useState<string | null>(null)
  const empty = value === '' || value === undefined || value === null
  const shown = draft ?? (empty ? '' : Number(value).toLocaleString())
  return (
    <input
      {...rest}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      className={`num-input ${className ?? ''}`}
      value={shown}
      onFocus={(e) => {
        setDraft(empty ? '' : String(value))
        onFocus?.(e)
      }}
      onBlur={(e) => {
        setDraft(null)
        onBlur?.(e)
      }}
      onChange={(e) => {
        setDraft(e.target.value)
        const v = normalizeNum(e.target.value)
        if (v !== null) onChange?.({ target: { value: v } })
      }}
    />
  )
}

/** カード色の選択。fallback があれば「指定なし（＝fallback の色）」を選べる */
export function ColorPicker({ value, fallback, onChange }: { value?: string; fallback?: string; onChange: (v: string | undefined) => void }) {
  return (
    <div className="row wrap colors">
      {fallback !== undefined && (
        <button type="button" className={`swatch auto ${!value ? 'on' : ''}`} style={{ background: fallback, color: textColorFor(fallback) }} onClick={() => onChange(undefined)} title="請求先の色を使う">
          自動
        </button>
      )}
      {CARD_COLORS.map((c) => (
        <button type="button" key={c} className={`swatch ${value === c ? 'on' : ''}`} style={{ background: c }} onClick={() => onChange(c)} aria-label={c} />
      ))}
      <input type="color" value={value ?? fallback ?? '#3b82f6'} onChange={(e) => onChange(e.target.value)} title="その他の色" />
    </div>
  )
}

type Scope = 'one' | 'future'
const SHARED_KEYS = ['clientId', 'pickups', 'dropoffs', 'pickupTime', 'dropoffTime', 'note', 'color', 'distance', 'billPerCase'] as const
const pickShared = (j: Job) => Object.fromEntries(SHARED_KEYS.map((k) => [k, j[k]])) as Pick<Job, (typeof SHARED_KEYS)[number]>
const SERIES_LABEL: Record<SeriesType, string> = { fixed: '固定業務', regular: '定期案件' }
const DEFAULT_RULE: RecurRule = { freq: 'dow', dows: [1, 2, 3, 4, 5], holidays: false, interval: 1 }

/**
 * 案件の新規作成・編集フォーム。
 * - 繰り返し（固定業務・定期案件）は「1日1件の実体」をシリーズIDでまとめて生成するので、当日だけの担当変更も自由にできる。
 *   編集画面で繰り返し設定を変えると、その日より後のカードを新しい設定で作り直す。
 * - 複数台案件は台数分のカードを作り、グループIDでつなぐ（車両ごとに担当者を割り当てられる）。
 */
export function JobForm({ db, initial, isNew, title, header, defaultType, onSave, onDelete, onClose }: {
  db: DB
  initial: Partial<Job>
  isNew: boolean
  title?: string
  /** フォーム上部に出す要素（予定表の「登録の種類」タブなど） */
  header?: ReactNode
  defaultType?: SeriesType
  onSave: (fn: (db: DB) => DB) => void
  onDelete?: (fn: (db: DB) => DB) => void
  onClose: () => void
}) {
  // 請求が定額の複数台案件は、フォームでは案件全体の請求額を表示・入力する
  const [job, setJob] = useState<Job>(() => emptyJob(initial.billPerCase && initial.groupId ? { ...initial, billAmount: caseBill(db.jobs.filter((j) => j.date === initial.date), initial.groupId) } : initial))
  const origType: SeriesType | '' = initial.seriesId ? initial.seriesType ?? 'regular' : ''
  const [seriesType, setSeriesType] = useState<SeriesType | ''>(isNew ? defaultType ?? '' : origType)
  const [rule, setRule] = useState<RecurRule>(initial.seriesRule ?? DEFAULT_RULE)
  const [until, setUntil] = useState(initial.seriesUntil ?? '')
  const [vehicles, setVehicles] = useState(1)
  const [scope, setScope] = useState<Scope>('one')
  const set = <K extends keyof Job>(k: K, v: Job[K]) => setJob((j) => ({ ...j, [k]: v }))
  const original = db.jobs.find((j) => j.id === job.id)
  const inSeries = !isNew && !!job.seriesId
  // 締め済みの月の案件は変更できない（締め解除は受注案件一覧から）
  const locked = !isNew && !!original && isClosed(db, original.date)
  const rate = db.rates.find((r) => r.id === job.rateId)
  const rateOptions = ratesFor(db, job.date, job.clientId)
  const applyRate = (id: string) => {
    const r = db.rates.find((x) => x.id === id)
    if (!r) return set('rateId', undefined)
    setJob((j) => {
      // 定番案件に登録した内容（積み地・降ろし地・時間）があれば一緒に入れる
      const content = {
        ...(r.pickups?.some(Boolean) ? { pickups: [...r.pickups], dropoffs: r.dropoffs?.filter(Boolean).length ? [...r.dropoffs] : [''] } : {}),
        ...(r.pickupTime || r.dropoffTime ? { pickupTime: r.pickupTime ?? '', dropoffTime: r.dropoffTime ?? '' } : {}),
      }
      const base = { ...j, ...content, rateId: r.id, clientId: r.clientId ?? j.clientId, distance: r.distance ?? j.distance }
      // 個配の単価なら数量×単価、それ以外は1件の金額
      if (r.mode === 'piece') return withPiece({ ...base, piece: { unit: r.unit || '個', qty: j.piece?.qty ?? 0, billUnit: r.billAmount, payUnit: ratePay(db, r, j.driverId) } })
      return { ...base, piece: undefined, billAmount: r.billAmount, payAmount: ratePay(db, r, j.driverId) }
    })
  }
  /**
   * 積み日・降ろし日。内部では「積み日（date）＋日数（days）」で持つ。
   * 積み日を変えたとき、同じ日の案件は降ろし日も一緒に動かし、別の日なら降ろし日はそのまま（積み日より前にはしない）。
   */
  const daysBetween = (a: string, b: string) => Math.round((parseYmd(b).getTime() - parseYmd(a).getTime()) / 86400000)
  const setPickupDate = (d: string) =>
    setJob((j) => {
      if ((j.days ?? 1) <= 1) return { ...j, date: d }
      const n = Math.min(31, daysBetween(d, jobEnd(j)) + 1)
      return { ...j, date: d, days: n > 1 ? n : undefined }
    })
  const setDropoffDate = (d: string) =>
    setJob((j) => {
      const n = Math.min(31, Math.max(1, daysBetween(j.date, d) + 1))
      return { ...j, days: n > 1 ? n : undefined }
    })
  /** 単価適用中に担当者を変えたら、支払先に応じた支払額に更新 */
  const setDriver = (driverId: string | null) => setJob((j) => repriceForDriver(db, j, driverId))
  /** 単価・精算方法の選択（"r:単価ID" / "m:月末集計案件ID" / 手入力） */
  const setPricing = (v: string) => {
    const [t, id] = v.split(':')
    if (t === 'm') {
      const c = db.monthlyCases.find((x) => x.id === id)
      // 月末集計案件のカードは金額を持たない（月末に受注案件一覧で入力）
      return setJob((j) => ({ ...j, monthlyId: id, clientId: c?.clientId ?? j.clientId, rateId: undefined, piece: undefined, billAmount: 0, payAmount: 0, advance: undefined }))
    }
    setJob((j) => ({ ...j, monthlyId: undefined }))
    applyRate(t === 'r' ? id : '')
  }
  /** 個配の切り替えと入力（数量×単価で金額を自動計算） */
  const togglePiece = (on: boolean) => setJob((j) => (on ? withPiece({ ...j, piece: { unit: '個', qty: 0, billUnit: 0, payUnit: 0 } }) : { ...j, piece: undefined }))
  const setPiece = (patch: Partial<Piece>) => setJob((j) => withPiece({ ...j, piece: { ...j.piece!, ...patch } }))

  // 繰り返し設定の変更（編集時）。種類だけの変更はラベルの付け替え、それ以外はこの日より後を作り直す
  const ruleChanged = !isNew && (
    (origType === '') !== (seriesType === '') ||
    (seriesType !== '' && (JSON.stringify(rule) !== JSON.stringify(initial.seriesRule ?? DEFAULT_RULE) || until !== (initial.seriesUntil ?? ''))))
  const typeOnlyChanged = !isNew && !ruleChanged && seriesType !== origType

  // 複数台（編集時）: 同じグループの他車両と、追加予定の車両
  const siblings = isNew || !job.groupId ? [] : db.jobs.filter((j) => j.groupId === job.groupId && j.id !== job.id).sort((a, b) => (a.groupIndex ?? 0) - (b.groupIndex ?? 0))
  const [sibDrivers, setSibDrivers] = useState<Record<string, string | null>>({})
  const [extra, setExtra] = useState<(string | null)[]>([])

  const matchesScope = (j: Job) =>
    j.id === job.id || (scope === 'future' && !!job.seriesId && j.seriesId === job.seriesId && j.date >= (original?.date ?? job.date))

  const validateRule = () => {
    if (!seriesType) return true
    if (rule.freq === 'dow' && !rule.dows.length) return alert('曜日を1つ以上選択してください'), false
    if (until && until < job.date) return alert('終了日は開始日以降を指定してください'), false
    return true
  }
  const seriesMeta = () => (seriesType ? { seriesType, seriesRule: rule, seriesUntil: until } : { seriesType: undefined, seriesRule: undefined, seriesUntil: undefined })

  const save = () => {
    const clean = { ...job, pickups: job.pickups.filter(Boolean), dropoffs: job.dropoffs.filter(Boolean) }
    if (!clean.pickups.length) return alert('積み地（または業務名）を入力してください')
    if (locked || isClosed(db, clean.date)) return alert('締め済みの月の案件は登録・変更できません。受注案件一覧で締めを解除してください。')
    if (!validateRule()) return
    // 休暇の日にかかっていないか（複数日の案件は期間中すべて）
    const offDay = clean.driverId ? db.leaves.find((l) => l.driverId === clean.driverId && covers(clean, l.date)) : undefined
    if (offDay) {
      const name = db.drivers.find((d) => d.id === clean.driverId)?.displayName
      if (!confirm(`${name} さんは ${offDay.date} が休暇です。このまま保存しますか？`)) return
    }

    if (isNew) {
      const dates = seriesType ? recurDates(clean.date, until, rule) : [clean.date]
      if (!dates.length) return alert('条件に合う日がありません')
      const slotSeries = Array.from({ length: vehicles }, () => (seriesType ? uid() : undefined))
      const jobs: Job[] = dates.flatMap((d) => {
        const gid = vehicles > 1 ? uid() : undefined
        return slotSeries.map((sid, k) => ({
          ...clean,
          ...seriesMeta(),
          id: uid(),
          date: d,
          driverId: k === 0 ? clean.driverId : null, // 2台目以降は担当未定で作成
          billAmount: clean.billPerCase && k > 0 ? 0 : clean.billAmount, // 定額なら請求は1台目だけ
          billPerCase: vehicles > 1 ? clean.billPerCase : undefined,
          seriesId: sid,
          groupId: gid,
          groupIndex: gid ? k + 1 : undefined,
        }))
      })
      onSave((db) => ({ ...db, jobs: [...db.jobs, ...jobs] }))
    } else {
      // 日付・シリーズ・グループはその案件固有。それ以外は範囲指定で反映
      const { id: _id, date: _d, seriesId: _s, seriesType: _st, seriesRule: _sr, seriesUntil: _su, groupId: _g, groupIndex: _gi, ...fields } = clean
      const shared = pickShared(clean)
      let gid = clean.groupId
      const add: Job[] = []
      if (extra.length) {
        gid ??= uid()
        const maxIdx = Math.max(1, ...siblings.map((s) => s.groupIndex ?? 0), clean.groupIndex ?? 1)
        extra.forEach((drv, i) => add.push({ ...clean, id: uid(), driverId: drv, seriesId: undefined, groupId: gid, groupIndex: maxIdx + i + 1 }))
      }
      const self = { ...clean, groupId: gid, groupIndex: gid ? clean.groupIndex ?? 1 : undefined }
      onSave((db) => {
        const matched = db.jobs.filter(matchesScope)
        const groups = new Set(matched.map((j) => j.groupId).filter(Boolean))
        let jobs = [
          ...db.jobs.map((j) => {
            if (j.id === self.id) return self
            let n = j
            if (matchesScope(j)) {
              // 個配の数量は日ごとに違うので、範囲変更でも各日の数量は残す
              n = withPiece({ ...n, ...fields, piece: fields.piece && n.piece ? { ...fields.piece, qty: n.piece.qty } : fields.piece })
            }
            else if (j.groupId && groups.has(j.groupId)) {
              n = { ...n, ...shared } // 同じ案件の他車両には共通項目のみ反映
              // 定番案件を新しく選んだら、他の車両にも適用（支払額は各車両の支払先に応じて）
              if (rate && self.rateId !== original?.rateId) n = repriceForDriver(db, withPiece({ ...n, rateId: rate.id, billAmount: self.billAmount, piece: self.piece && { ...self.piece } }), n.driverId)
            }
            if (j.id in sibDrivers) n = repriceForDriver(db, n, sibDrivers[j.id])
            return n
          }),
          ...add,
        ]
        // 請求が定額の複数台案件：各日の案件全体の請求額を1台目にだけ持たせる。定額をやめたら全車両に1台分ずつ
        for (const g of new Set([...groups, gid].filter((x): x is string => !!x))) {
          if (self.billPerCase) jobs = setCaseBill(jobs, g, self.billAmount)
          else if (original?.billPerCase) jobs = jobs.map((j) => (j.groupId === g ? { ...j, billPerCase: undefined, billAmount: self.billAmount } : j))
        }
        // この日の全車両（複数台なら全台）を繰り返しの「枠」として扱う
        const slots = jobs.filter((j) => j.id === self.id || (gid && j.groupId === gid && j.date === self.date))
        const slotIds = new Set(slots.map((j) => j.id))
        const oldSids = new Set(slots.map((j) => j.seriesId).filter(Boolean))
        if (typeOnlyChanged) {
          jobs = jobs.map((j) => (j.seriesId && oldSids.has(j.seriesId) ? { ...j, seriesType: seriesType || undefined } : j))
        } else if (ruleChanged) {
          // この日より後の旧シリーズを消し、新しい設定で作り直す
          jobs = jobs.filter((j) => !(j.seriesId && oldSids.has(j.seriesId) && j.date > self.date))
          const newSlots = slots.map((j) => ({ ...j, ...seriesMeta(), seriesId: seriesType ? j.seriesId ?? uid() : undefined }))
          jobs = jobs.map((j) => (slotIds.has(j.id) ? newSlots.find((x) => x.id === j.id)! : j))
          if (seriesType) {
            for (const d of recurDates(self.date, until, rule).filter((d) => d > self.date)) {
              const ngid = newSlots.length > 1 ? uid() : undefined
              newSlots.forEach((sl, k) => jobs.push({ ...sl, id: uid(), date: d, groupId: ngid, groupIndex: ngid ? sl.groupIndex ?? k + 1 : undefined }))
            }
          }
        }
        return { ...db, jobs }
      })
    }
    onClose()
  }

  const remove = (wholeGroup: boolean) => {
    if (locked) return alert('締め済みの月の案件は削除できません。受注案件一覧で締めを解除してください。')
    const msg = wholeGroup ? `この案件の全${siblings.length + 1}台を削除しますか？` : scope === 'future' ? 'この日以降の同じ繰り返しカードをすべて削除しますか？' : 'この案件を削除しますか？'
    if (!confirm(msg)) return
    onDelete?.((db) => {
      const removed = (j: Job) => matchesScope(j) || (wholeGroup && j.groupId === job.groupId)
      let jobs = db.jobs.filter((j) => !removed(j))
      // 定額の複数台案件から1台だけ減らしたときは、案件全体の請求額を残りの車両に引き継ぐ
      for (const g of new Set(db.jobs.filter((j) => removed(j) && j.billPerCase && j.groupId).map((j) => j.groupId!))) jobs = setCaseBill(jobs, g, caseBill(db.jobs, g))
      return { ...db, jobs }
    })
    onClose()
  }

  /** 複数台の案件か（新規は台数、編集は同じ案件の他の車両があるか） */
  const multi = isNew ? vehicles > 1 : siblings.length + extra.length > 0
  const toggleDow = (d: number) => setRule((r) => ({ ...r, dows: r.dows.includes(d) ? r.dows.filter((x) => x !== d) : [...r.dows, d] }))
  const clientColor = db.clients.find((c) => c.id === job.clientId)?.color ?? '#94a3b8'

  return (
    <Modal title={title ?? (isNew ? '案件登録' : '案件編集')} onClose={onClose} wide stamp={original}>
      <div className="job-form">
      {(header || isNew) && (
        <div className="job-form-header">
          {header}
          {isNew && db.rates.length > 0 && (
            <label className="pick-template">
              <span>定番案件から選ぶ</span>
              <select value="" onChange={(e) => e.target.value && setPricing(`r:${e.target.value}`)}>
                <option value="">（選ぶと内容と金額がまとめて入ります）</option>
                {ratesFor(db, job.date, null).map((r) => {
                  const cl = db.clients.find((c) => c.id === r.clientId)?.name
                  // 名称に請求先が入っていなければ、後ろに請求先を付けて見分けやすくする
                  return <option key={r.id} value={r.id}>{r.name}{cl && !r.name.includes(cl) ? `（${cl}）` : ''}</option>
                })}
              </select>
            </label>
          )}
        </div>
      )}
      <div className="form col">
        <div className={isNew ? 'grid-date-row' : 'grid-date-row edit'}>
          <label className="field"><span>積み日{isNew && seriesType ? '（開始日）' : ''}</span>
            <input type="date" value={job.date} onChange={(e) => e.target.value && setPickupDate(e.target.value)} />
          </label>
          <label className="field" title="1日で終わらない案件は、降ろし日を後の日にすると予定表で日をまたいで表示されます（最長31日）"><span>降ろし日{(job.days ?? 1) > 1 ? `（${job.days}日間）` : ''}</span>
            <input type="date" value={jobEnd(job)} min={job.date} max={addDays(job.date, 30)} onChange={(e) => e.target.value && setDropoffDate(e.target.value)} />
          </label>
          <label className="field"><span>担当者{isNew ? (vehicles > 1 ? '（1台目）' : '') : siblings.length > 0 || extra.length > 0 ? `（${job.groupIndex ?? 1}台目）` : ''}</span>
            <select value={job.driverId ?? ''} onChange={(e) => setDriver(e.target.value || null)}>
              <DriverOptions db={db} />
            </select>
          </label>
          {isNew && (
            <label className="field" title="台数分のカードを作ります。2台目以降は「担当者未定」に入るので、予定表でドラッグして割り当ててください。"><span>台数</span>
              <NumInput min={1} max={20} value={vehicles} onChange={(e) => setVehicles(Math.min(20, Math.max(1, +e.target.value)))} />
            </label>
          )}
        </div>
        {locked && <p className="small warn-text">この案件は締め済みの月のため変更できません（締め解除は「受注案件一覧」から）。</p>}
        <label className="field"><span>請求先</span>
          <select value={job.clientId ?? ''} onChange={(e) => set('clientId', e.target.value || null)}>
            <option value="">（未設定）</option>
            {db.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <div className="grid2">
          <StopList label="積み地" placeholder="積み地 または 業務名（例：○○便業務）" values={job.pickups} onChange={(v) => set('pickups', v)} />
          <StopList label="降ろし地" placeholder="降ろし地（空欄可）" values={job.dropoffs} onChange={(v) => set('dropoffs', v)} />
          <label className="field"><span>積み時間</span>
            <input type="time" value={job.pickupTime} onChange={(e) => set('pickupTime', e.target.value)} />
          </label>
          <label className="field"><span>降ろし時間</span>
            <input type="time" value={job.dropoffTime} onChange={(e) => set('dropoffTime', e.target.value)} />
          </label>
        </div>
        <div className="grid3 rate-row">
          <label className="field"><span>単価・精算方法</span>
            <select value={job.monthlyId ? `m:${job.monthlyId}` : job.rateId ? `r:${job.rateId}` : ''} onChange={(e) => setPricing(e.target.value)}>
              <option value="">（手入力）</option>
              <optgroup label="定番案件（内容・金額を自動入力）">
                {rateOptions.map((r) => <option key={r.id} value={`r:${r.id}`}>{r.name}</option>)}
                {rate && !rateOptions.includes(rate) && <option value={`r:${rate.id}`}>{rate.name}（期間外）</option>}
              </optgroup>
              {db.monthlyCases.length > 0 && (
                <optgroup label="月末集計案件（月末に数量で精算）">
                  {db.monthlyCases.map((c) => <option key={c.id} value={`m:${c.id}`}>月末集計：{c.name}</option>)}
                </optgroup>
              )}
            </select>
          </label>
          <label className="field"><span>距離(km)</span>
            <NumInput min={0} value={job.distance ?? ''} placeholder="後から入力可" onChange={(e) => set('distance', e.target.value === '' ? undefined : +e.target.value)} />
          </label>
          <label className="field"><span>立替金(円・税込)</span>
            <NumInput min={0} disabled={!!job.monthlyId} value={job.advance ?? ''} placeholder={job.monthlyId ? '月末に調整額で' : '高速代など'} onChange={(e) => set('advance', e.target.value === '' ? undefined : +e.target.value)} />
          </label>
        </div>
        {job.monthlyId ? (
          <p className="boxed small monthly-note">
            <Ic name="calendar" size={14} /> 月末集計案件のカードです。金額はカードでは入力せず、月末に「受注案件一覧」の<b>月末集計案件</b>で、配送表の数量（支払）と先方のデータ（請求）から入力します。
          </p>
        ) : (
          <>
        <div className="piece-toggle">
          <label className="inline small"><input type="checkbox" checked={!!job.piece} onChange={(e) => togglePiece(e.target.checked)} />個配（数量 × 単価で計算）</label>
          {job.piece && <span className="small muted">請求 {yen(job.billAmount)} ／ 支払 {yen(job.payAmount)}</span>}
        </div>
        {job.piece ? (
          <div className="amount-row cols-4">
            <label className="field"><span>数量</span>
              <NumInput min={0} value={job.piece.qty || ''} placeholder="後から入力可" onChange={(e) => setPiece({ qty: +e.target.value })} />
            </label>
            <label className="field"><span>単位</span>
              <select value={job.piece.unit} onChange={(e) => setPiece({ unit: e.target.value })}>
                {['個', '軒', '件', '口'].map((u) => <option key={u}>{u}</option>)}
              </select>
            </label>
            <label className="field"><span>請求単価</span>
              <NumInput min={0} value={job.piece.billUnit} onChange={(e) => setPiece({ billUnit: +e.target.value })} />
            </label>
            <label className="field"><span>支払単価</span>
              <NumInput min={0} value={job.piece.payUnit} onChange={(e) => setPiece({ payUnit: +e.target.value })} />
            </label>
          </div>
        ) : (
          <div className="grid3">
            <label className="field"><span>請求額(円){job.billPerCase && multi ? ' ※案件全体' : multi ? ' ※1台あたり' : ''}</span>
              <NumInput min={0} value={job.billAmount} onChange={(e) => set('billAmount', +e.target.value)} />
            </label>
            <label className="field"><span>支払額(円){multi ? ' ※1台あたり' : ''}</span>
              <NumInput min={0} value={job.payAmount} onChange={(e) => set('payAmount', +e.target.value)} />
            </label>
            {multi && (
              <div className="field">
                <span>請求の計算</span>
                <label className="inline small case-bill"><input type="checkbox" checked={!!job.billPerCase} onChange={(e) => set('billPerCase', e.target.checked || undefined)} />台数に関係なく定額</label>
              </div>
            )}
          </div>
        )}
          </>
        )}
        <div className="field">
          <span>カードの色（「自動」は請求先の色）</span>
          <ColorPicker value={job.color} fallback={clientColor} onChange={(v) => set('color', v)} />
        </div>
      </div>
      <div className="form col">

        {!isNew && (
          <div className="boxed">
            <div className="row">
              <span className="small"><b>{siblings.length + extra.length > 0 ? `複数台案件（全${siblings.length + extra.length + 1}台）` : '台数：1台'}</b></span>
              <span className="spacer" />
              <button type="button" className="link" onClick={() => setExtra([...extra, null])}>＋ 1台追加</button>
            </div>
            {siblings.map((s) => (
              <div className="row" key={s.id}>
                <span className="small nowrap">{s.groupIndex}台目</span>
                <select value={(s.id in sibDrivers ? sibDrivers[s.id] : s.driverId) ?? ''} onChange={(e) => setSibDrivers({ ...sibDrivers, [s.id]: e.target.value || null })}>
                  <DriverOptions db={db} />
                </select>
              </div>
            ))}
            {extra.map((drv, i) => (
              <div className="row" key={`x${i}`}>
                <span className="small nowrap">追加{i + 1}</span>
                <select value={drv ?? ''} onChange={(e) => setExtra(extra.map((x, j) => (j === i ? e.target.value || null : x)))}>
                  <DriverOptions db={db} />
                </select>
                <button type="button" className="ghost" onClick={() => setExtra(extra.filter((_, j) => j !== i))}>−</button>
              </div>
            ))}
            {siblings.length > 0 && <p className="small muted">請求先・積み地・降ろし地・時間・色・備考の変更は、同じ案件の全車両に反映されます。</p>}
          </div>
        )}

        <div className="boxed form">
          <div className="grid2">
            <label className="field"><span>案件種別</span>
              <select value={job.helper ? `helper-${job.helper}` : seriesType} onChange={(e) => {
                const v = e.target.value
                // 作業助手（1日・半日）はスポットと同じく、その日だけの案件
                // 作業助手を選ぶと、案件名（積み地の欄）と請求先が自動で入る
                if (v.startsWith('helper-')) { setSeriesType(''); setJob((j) => withHelper(db, j, v.slice(7) as 'full' | 'half')) }
                else { if (job.helper) setJob((j) => withHelper(db, j, undefined)); setSeriesType(v as SeriesType | '') }
              }}>
                <option value="">スポット</option>
                <option value="regular">定期案件</option>
                <option value="fixed">固定業務</option>
                <option value="helper-full">作業助手1日</option>
                <option value="helper-half">作業助手半日</option>
              </select>
            </label>
            {seriesType && (
              <label className="field"><span>頻度</span>
                <select value={rule.freq} onChange={(e) => setRule({ ...rule, freq: e.target.value as RecurRule['freq'] })}>
                  <option value="daily">毎日</option>
                  <option value="dow">曜日選択</option>
                </select>
              </label>
            )}
          </div>
          {seriesType && rule.freq === 'dow' && (
            <>
              <div className="row wrap dows">
                {WEEKDAYS_MON_FIRST.map((d) => (
                  <label key={d} className={`chip ${rule.dows.includes(d) ? 'on' : ''}`}>
                    <input type="checkbox" checked={rule.dows.includes(d)} onChange={() => toggleDow(d)} />{WEEKDAYS[d]}
                  </label>
                ))}
              </div>
              <div className="row wrap">
                <span className="small">繰り返し：</span>
                <label className="inline"><input type="radio" checked={rule.interval === 1} onChange={() => setRule({ ...rule, interval: 1 })} />毎週</label>
                <label className="inline"><input type="radio" checked={rule.interval === 2} onChange={() => setRule({ ...rule, interval: 2 })} />隔週</label>
                <label className="inline"><input type="radio" checked={rule.interval === 0} onChange={() => setRule({ ...rule, interval: 0 })} />開始日の週のみ</label>
              </div>
            </>
          )}
          {seriesType && !(rule.freq === 'dow' && rule.interval === 0) && (
            <label className="field"><span>終了日（空欄＝未定。1年先まで作成）</span>
              <input type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
            </label>
          )}
          {seriesType && (
            <label className="inline"><input type="checkbox" checked={rule.holidays} onChange={(e) => setRule({ ...rule, holidays: e.target.checked })} />祝日も稼働する（オフの場合、祝日はカードを作りません）</label>
          )}
          {ruleChanged && (
            <p className="small warn-text">
              保存すると、この日より後の繰り返しカードを{seriesType ? '新しい設定で作り直します' : '削除し、この日だけのスポット案件にします'}（この日より後に個別で変更した内容はリセットされます）。
            </p>
          )}
          {typeOnlyChanged && seriesType && <p className="small muted">このシリーズのカードをすべて「{SERIES_LABEL[seriesType]}」に変更します。</p>}
        </div>

        {inSeries && !ruleChanged && (
          <div className="boxed">
            <span className="small">この案件は{SERIES_LABEL[origType || 'regular']}です。変更の反映範囲：</span>
            <label className="inline"><input type="radio" checked={scope === 'one'} onChange={() => setScope('one')} />この日のみ</label>
            <label className="inline"><input type="radio" checked={scope === 'future'} onChange={() => setScope('future')} />この日以降すべて</label>
          </div>
        )}
      </div>
        <label className="field note-field"><span>備考</span>
          <textarea rows={2} value={job.note} onChange={(e) => set('note', e.target.value)} />
        </label>
        <div className="actions">
          {!isNew && onDelete && (
            <>
              <button className="danger-btn" disabled={locked} onClick={() => remove(false)}>{siblings.length ? 'この車両を削除' : '削除'}</button>
              {siblings.length > 0 && scope === 'one' && <button className="danger-btn" disabled={locked} onClick={() => remove(true)}>全台削除</button>}
            </>
          )}
          <span className="spacer" />
          <button className="ghost" onClick={onClose}>キャンセル</button>
          <button onClick={save} disabled={locked}>保存</button>
        </div>
      </div>
    </Modal>
  )
}

/** メモ用カードの登録・編集 */
export function MemoForm({ db, initial, onSave, onClose }: { db: DB; initial: Partial<Memo>; onSave: (fn: (db: DB) => DB) => void; onClose: () => void }) {
  const [m, setM] = useState<Memo>(() => ({ id: uid(), date: today(), driverId: null, time: '', text: '', color: '#fde68a', ...initial }))
  const set = <K extends keyof Memo>(k: K, v: Memo[K]) => setM((x) => ({ ...x, [k]: v }))
  const exists = db.memos.some((x) => x.id === m.id)
  return (
    <Modal title={exists ? 'メモ編集' : 'メモ追加'} onClose={onClose} stamp={db.memos.find((x) => x.id === m.id)}>
      <div className="form">
        <div className="grid3">
          <label className="field"><span>日付</span><input type="date" value={m.date} onChange={(e) => set('date', e.target.value)} /></label>
          <label className="field"><span>担当者（未定＝一番上の行）</span>
            <select value={m.driverId ?? ''} onChange={(e) => set('driverId', e.target.value || null)}><DriverOptions db={db} /></select>
          </label>
          <label className="field"><span>時間（任意）</span><input type="time" value={m.time} onChange={(e) => set('time', e.target.value)} /></label>
        </div>
        <label className="field"><span>内容</span>
          <textarea rows={3} value={m.text} onChange={(e) => set('text', e.target.value)} autoFocus />
        </label>
        <div className="field"><span>カードの色</span><ColorPicker value={m.color} onChange={(v) => set('color', v ?? '#fde68a')} /></div>
        <div className="actions">
          {exists && (
            <button className="danger-btn" onClick={() => {
              if (!confirm('このメモを削除しますか？')) return
              onSave((db) => ({ ...db, memos: db.memos.filter((x) => x.id !== m.id) }))
              onClose()
            }}>削除</button>
          )}
          <span className="spacer" />
          <button className="ghost" onClick={onClose}>キャンセル</button>
          <button onClick={() => {
            if (!m.text.trim()) return alert('内容を入力してください')
            onSave((db) => ({ ...db, memos: exists ? db.memos.map((x) => (x.id === m.id ? m : x)) : [...db.memos, m] }))
            onClose()
          }}>保存</button>
        </div>
      </div>
    </Modal>
  )
}

/** 月の選択（左右の矢印で前の月・次の月へ） */
export function MonthPicker({ value, onChange }: { value: string; onChange: (m: string) => void }) {
  const shift = (n: number) => {
    const [y, m] = value.split('-').map(Number)
    const d = new Date(y, m - 1 + n, 1)
    onChange(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`)
  }
  return (
    <span className="month-picker">
      <button type="button" className="ghost month-step" onClick={() => shift(-1)} aria-label="前の月" title="前の月"><Ic name="left" size={14} /></button>
      <input type="month" value={value} onChange={(e) => e.target.value && onChange(e.target.value)} />
      <button type="button" className="ghost month-step" onClick={() => shift(1)} aria-label="次の月" title="次の月"><Ic name="right" size={14} /></button>
    </span>
  )
}
