export type ID = string

/** 最後に変更した人と日時（保存のたびに自動で記録） */
export interface Stamped {
  updatedBy?: string
  updatedAt?: string // ISO日時
}

/** ログインするアカウント（事務所スタッフ） */
export interface User extends Stamped {
  id: ID
  loginId: string
  password: string // サンプル版のため平文。本番ではサーバー側で管理する
  name: string // 最終更新者として表示する名前
}

/** 受注案件の状態 */
export type JobStatus = 'open' | 'done' | 'cancel' | 'cancelPickup' | 'cancelDepart'

/** 委託区分: 個人 / 所属会社 / 自社正社員 */
export type DriverKind = 'individual' | 'company' | 'employee'

/** 帳票の宛先情報（正式名称など）。画面の表示は略称（name）を使う */
export interface PartyInfo {
  officialName?: string
  honorific?: string // 御中 / 様
  zip?: string
  address?: string
}

export interface Company extends Stamped, PartyInfo {
  id: ID
  name: string // 略称
}

export interface Driver extends Stamped {
  id: ID
  fullName: string
  kana: string
  phone: string
  displayName: string
  kind: DriverKind
  companyId?: ID // kind === 'company' のとき
  showOnCalendar: boolean
  /** 支払明細の宛先住所（個人委託） */
  zip?: string
  address?: string
  /** 所属会社のドライバーを、会社の行とは別に独立した行で表示する */
  ownRow?: boolean
}

export interface Client extends Stamped, PartyInfo {
  id: ID
  name: string // 略称
  color: string
}

/** 定期案件の繰り返しルール */
export interface RecurRule {
  freq: 'daily' | 'dow' // 毎日 / 曜日選択
  dows: number[] // 曜日選択時の曜日（0=日〜6=土）
  holidays: boolean // 祝日も稼働するか
  interval: 1 | 2 | 0 // 1=毎週, 2=隔週, 0=開始週のみ（曜日選択時）
}

/** 固定業務（毎日固定の役割） / 定期案件（期間限定の定期案件など） */
export type SeriesType = 'fixed' | 'regular'
export type HelperKind = 'full' | 'half'

export interface Job extends Stamped {
  id: ID
  date: string // YYYY-MM-DD（複数日の案件は初日）
  /** 何日かかる案件か（2以上で日をまたいで表示。未指定は1日） */
  days?: number
  driverId: ID | null // null = 担当者未定
  clientId: ID | null
  /** 積み地。降ろし地が空の場合は「○○便業務」など業務名として扱う */
  pickups: string[]
  dropoffs: string[]
  pickupTime: string // HH:MM（空=未設定）
  dropoffTime: string
  note: string
  /** カードの色（未指定なら請求先の色） */
  color?: string
  /** 繰り返しで一括生成された場合のシリーズID と その設定 */
  seriesId?: ID
  seriesType?: SeriesType
  /** 作業助手の案件（1日・半日）。予定表の「作業助手」の行で日ごとの件数を数える */
  helper?: HelperKind
  seriesRule?: RecurRule
  seriesUntil?: string
  /** 複数台案件: 同じ日・同じ案件の車両をまとめるID と 何台目か */
  groupId?: ID
  groupIndex?: number
  /** 請求額 / 支払額（税抜, 円） */
  billAmount: number
  payAmount: number
  /** 距離（km）。後から手入力、または定番案件の標準距離 */
  distance?: number
  /** 立替金（高速代・駐車代など。税込の実費で、請求・支払とも同額を消費税なしで計上） */
  advance?: number
  /** 適用した単価（定番案件） */
  rateId?: ID
  /** 状態（未完了・完了・キャンセル…）。受注案件一覧で後日チェック */
  status?: JobStatus
  /** 旧形式の完了フラグ（読み込み時に status へ移す） */
  done?: boolean
  /** 個配：数量×単価で金額を決める案件。設定時は billAmount / payAmount を自動計算 */
  piece?: Piece
  /** 月末集計案件のカード。金額はカードでは持たず、月末に受注案件一覧でまとめて入力する */
  monthlyId?: ID
  /** 複数台案件で、請求は台数に関係なく定額（案件全体で1件分）。請求額は1台目のカードだけが持ち、他の車両は0円 */
  billPerCase?: boolean
}

/**
 * 月末集計案件（例：たのめーる配送便）。毎日カードは出すが、精算は月単位。
 * 支払はドライバーごとに配送表の数量 × 支払単価、請求は先方のデータの数量 × 請求単価で別々に入力する。
 */
export interface MonthlyCase extends Stamped {
  id: ID
  name: string
  clientId: ID | null
  items: MonthlyItem[]
  note: string
}
export interface MonthlyItem {
  id: ID
  name: string // 例：小物、大物
  unit: string // 個 / 件 / 軒 / 口
  billUnit: number
  payUnit: number // 支払単価（標準）
  payByPayee: Record<string, number> // 支払先ごとの支払単価
}
/** 月末集計案件の月ごとの実績。driverId があれば支払（配送表）、null なら請求（先方データ） */
export interface MonthlyEntry extends Stamped {
  id: ID
  month: string
  caseId: ID
  driverId: ID | null
  qty: Record<ID, number> // 品目ID → 数量
  adjust: number // 調整額（＋−）
  note: string
  done: boolean
}

/** 個配の数量と単価（例：120個 × 請求@100・支払@80） */
export interface Piece {
  unit: string // 個 / 軒 / 件 / 口
  qty: number
  billUnit: number
  payUnit: number
}

/**
 * 定番案件（シーズン案件などの請求額・支払先ごとの支払額）。
 * 支払先のキーは "company:会社ID" / "driver:ドライバーID"。
 */
export interface Rate extends Stamped {
  id: ID
  name: string
  clientId: ID | null
  from: string // 適用期間（空=制限なし）
  to: string
  billAmount: number
  payDefault: number
  payByPayee: Record<string, number>
  distance?: number
  note: string
  /** 'piece' のときは金額が「単価」（個配：数量×単価） */
  mode?: 'fixed' | 'piece'
  unit?: string
  /** 定番案件の内容（案件登録の「定番案件から選ぶ」でまとめて入る） */
  pickups?: string[] // 積み地（案件の通称でも可）
  dropoffs?: string[] // 降ろし地（空欄可）
  pickupTime?: string
  dropoffTime?: string
}

/** 帳票（請求書 / 支払明細書）。締め後に受注案件一覧から作成し、自由に編集できる */
export interface DocLine {
  date: string
  text: string
  qty?: number // 数量（数量と単価があれば 金額＝数量×単価）
  unit?: string // 単位（回・件・個 など）
  price?: number // 単価（税抜）
  advance?: number // 立替金（税込）
  amount: number // 金額（税抜）
  reduced?: boolean // 軽減税率の対象（雑貨の食品など）
}
export interface BillingDoc extends Stamped {
  id: ID
  month: string // YYYY-MM
  kind: 'invoice' | 'payment'
  partyKey: string // "client:ID" / "company:ID" / "driver:ID"
  toName: string
  honorific: string
  toZip: string
  toAddress: string
  number: string
  issueDate: string
  /** 入金期日（請求書）／お支払予定日（支払明細書）。未設定なら翌月末 */
  dueDate?: string
  lines: DocLine[]
  note: string
  edited: boolean
  /** 単価・金額を税込で書く帳票（雑貨）。消費税は税込の合計から「うち消費税」として出す */
  taxIncluded?: boolean
  /** 帳票を作った日（雑貨の「最終出荷日」に使う） */
  createdAt?: string
  /** 帳票作成画面の「新規作成」で作った帳票（受注案件一覧とは連動しない） */
  manual?: boolean
  /** 消費税を計算しない（免税の個人ドライバーへの支払など） */
  noTax?: boolean
  /** 作成時の受注案件一覧の合計（金額＋立替金）。受注案件一覧がその後変わったかの判定に使う */
  sourceTotal?: number
  /** 件名（例：12月分 配送料）。未設定なら月と種類から決まる既定の件名、空文字なら出さない */
  subject?: string
  /** 送付状況 */
  sendStatus?: SendStatus
  sentAt?: string
}

export type SendStatus = '未送付' | '送付済み' | '保留'

/** 自社情報（帳票の発行元） */
export interface Settings extends Stamped {
  companyName: string
  zip: string
  address: string
  tel: string
  invoiceNo: string // 適格請求書発行事業者 登録番号
  bank: string // 振込先
  taxRate: number // %
  reducedTaxRate?: number // 軽減税率（%）。未設定なら8
  /** 作業助手の案件の請求先（案件種別で作業助手を選ぶと自動で入る） */
  helperClientId?: string
}

/** 案件ではないメモ用カード */
export interface Memo extends Stamped {
  id: ID
  date: string
  driverId: ID | null // null = 担当者未定の行に表示
  time: string
  text: string
  color: string
}

/** 通常休暇 / 希望休 */
export type LeaveKind = 'normal' | 'request'

export interface Leave extends Stamped {
  id: ID
  driverId: ID
  date: string
  kind?: LeaveKind // 未指定は通常休暇
}

export interface Repair {
  date: string
  description: string
  cost: number
}

export interface Vehicle extends Stamped {
  id: ID
  plate: string
  name: string
  inspectionDate: string // 車検満了日
  lentTo: string // 貸出先（ドライバー名など自由入力）
  lastUsed: string
  repairs: Repair[]
}

export interface DB {
  companies: Company[]
  drivers: Driver[]
  clients: Client[]
  jobs: Job[]
  leaves: Leave[]
  memos: Memo[]
  vehicles: Vehicle[]
  rates: Rate[]
  monthlyCases: MonthlyCase[]
  monthlyEntries: MonthlyEntry[]
  /** 締めた月（YYYY-MM） */
  closedMonths: string[]
  docs: BillingDoc[]
  settings: Settings
  /** ログインするアカウント */
  users: User[]
  /** 最後に変更した人と日時（データ全体） */
  lastEdit?: { by: string; at: string }
  /** 雑貨（小売）部門。運送とは切り離して管理する */
  retailClients: RetailClient[]
  products: Product[]
  retailDocs: BillingDoc[]
  /** 予定表の行の並び順（"d:ドライバーID" / "c:会社ID"）。会社内の並びは drivers の配列順 */
  rowOrder?: string[]
}

/** 雑貨の請求先（運送の請求先とは別） */
export interface RetailClient extends Stamped, PartyInfo {
  id: ID
  name: string // 略称
}

/**
 * 雑貨の商品。商品の一覧（名前・単位・税率）はすべての請求先で共通で、売値と備考は請求先ごと。
 * ある請求先で商品を追加すると、ほかの請求先にも売値が空欄のまま並ぶ。
 */
export interface Product extends Stamped {
  id: ID
  name: string
  unit: string // 個・箱・袋 など
  reduced: boolean // 軽減税率（食品など）
  priceByClient: Record<ID, number> // 請求先ごとの価格（税込）。ない請求先は空欄
  /** バリエーション（色など）。帳票の品名で「商品名（バリエーション）」として選べる。価格は商品で共通 */
  variants?: string[]
  /** 価格が税込で入っている（旧データの税抜の価格は読み込み時に税込に直す） */
  taxIn?: boolean
  noteByClient?: Record<ID, string> // 請求先ごとの備考（自由記述）
  /** 旧：標準の売値（読み込み時に、売値が空の請求先へ移して消す） */
  price?: number
}
