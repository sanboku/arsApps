/**
 * 新しい版の自動読み込み（npm run auto で完成版を動かしているとき）。
 * 30秒ごとにサーバーの index.html を確認し、アプリのファイル名（中身が変わると変わる）が変わっていたら再読み込みする。
 * 入力中の画面（登録・編集の画面）が開いているときは再読み込みせず、画面の下に案内を出す。
 */
/** index.html が読み込むファイル名の一覧（JS・CSS。中身が変わるとファイル名も変わる） */
const scriptOf = (html: string) => [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]).sort().join(' ') || undefined

export function startAutoReload() {
  const current = scriptOf(document.documentElement.outerHTML)
  if (!current) return
  let banner: HTMLDivElement | null = null
  const busy = () => !!document.querySelector('.modal, .overlay, .doc-form, .doc-overlay')
  const showBanner = () => {
    if (banner) return
    banner = document.createElement('div')
    banner.className = 'update-banner'
    banner.innerHTML = '新しい版があります。入力が終わったら <button type="button">画面を更新</button>'
    banner.querySelector('button')!.addEventListener('click', () => location.reload())
    document.body.appendChild(banner)
  }
  const check = async () => {
    try {
      const html = await (await fetch(`${location.pathname}?v=${Date.now()}`, { cache: 'no-store' })).text()
      const latest = scriptOf(html)
      if (!latest || latest === current) return
      if (busy()) showBanner()
      else location.reload()
    } catch {
      // サーバーの再起動中などは次の確認で
    }
  }
  setInterval(check, 30_000)
}
