// 自動更新つきでアプリを起動する（npm run auto）
// - アプリをビルドして（npm run build）、動作の軽い「完成版」として起動し、ブラウザを開く
//   （開発用サーバー npm run dev は確認用の処理が多く、5〜10倍ほど重いので使わない）
// - 一定間隔で GitHub を確認し、新しい修正があれば取り込む（git pull --ff-only）→ ビルドし直して再起動
// - ブラウザの画面は、新しい版になると自動で再読み込みされる（入力中の画面があるときは案内だけ出す。src/main.tsx）
// - package.json / package-lock.json が変わったときは npm install してからビルドする
// Windows / Mac / Linux 共通で動くよう Node.js だけで書いている。
import { execSync, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const INTERVAL_SEC = Number(process.env.AUTO_UPDATE_INTERVAL ?? 30)
const VITE = join('node_modules', 'vite', 'bin', 'vite.js')

const time = () => new Date().toLocaleTimeString('ja-JP')
const log = (msg) => console.log(`\x1b[36m[自動更新 ${time()}]\x1b[0m ${msg}`)
const warn = (msg) => console.log(`\x1b[33m[自動更新 ${time()}]\x1b[0m ${msg}`)
const git = (args) => execSync(`git ${args}`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

const PORT = process.env.PORT ?? '5173' // 以前の開発用サーバーと同じアドレス（http://localhost:5173）

let vite = null
let firstStart = true
/** ビルドする。失敗したら false（前の版のまま動かし続ける） */
function build() {
  try {
    log('アプリをビルドしています（npm run build）…')
    execSync('npm run build', { stdio: 'inherit' })
    return true
  } catch {
    warn('ビルドに失敗しました。前の版のまま動かします。')
    return false
  }
}
function startVite() {
  if (!existsSync(VITE)) {
    log('部品をインストールしています（npm install）…')
    execSync('npm install', { stdio: 'inherit' })
  }
  if (!existsSync(join('dist', 'index.html')) && !build()) process.exit(1)
  // 完成版（dist）を配信する。初回だけブラウザを開く。node で直接起動すると、再起動時に確実に止められる
  vite = spawn(process.execPath, [VITE, 'preview', '--port', PORT, '--strictPort', ...(firstStart ? ['--open'] : [])], { stdio: 'inherit' })
  firstStart = false
}
function stopVite() {
  return new Promise((resolve) => {
    if (!vite || vite.exitCode !== null) return resolve()
    vite.once('exit', resolve)
    vite.kill()
  })
}

/** 取り込み先（このブランチの追跡先。なければ origin/ブランチ名） */
function upstream() {
  try {
    return git('rev-parse --abbrev-ref --symbolic-full-name @{u}')
  } catch {
    return `origin/${git('rev-parse --abbrev-ref HEAD')}`
  }
}

let warned = ''
const warnOnce = (key, msg) => {
  if (warned !== key) warn(msg)
  warned = key
}

let busy = false
async function check() {
  if (busy) return
  busy = true
  try {
    git('fetch --quiet')
    const up = upstream()
    const head = git('rev-parse HEAD')
    const remote = git(`rev-parse ${up}`)
    if (head === remote) return
    // 手元で編集したファイルがあると取り込めない（上書きしない）
    if (git('status --porcelain --untracked-files=no')) {
      return warnOnce(`dirty:${remote}`, '新しい修正がありますが、手元で変更されたファイルがあるため取り込めません。\n  変更が不要なら、別のターミナルで「git restore .」を実行してください（次の確認で自動的に取り込みます）。')
    }
    try {
      git(`merge-base --is-ancestor HEAD ${up}`)
    } catch {
      return warnOnce(`diverged:${remote}`, `手元の履歴と GitHub の履歴が分かれているため、自動では取り込めません（${up}）。`)
    }
    const changed = git(`diff --name-only HEAD ${up}`).split('\n')
    git('pull --ff-only --quiet')
    warned = ''
    log(`最新版を取り込みました：${git('log -1 --format=%s')}`)
    if (changed.some((f) => f === 'package.json' || f === 'package-lock.json')) {
      log('使う部品が変わったので、インストールします…')
      execSync('npm install', { stdio: 'inherit' })
    }
    // ビルドし直して、完成版を再起動する（ビルドに失敗したら前の版のまま）
    if (build()) {
      await stopVite()
      startVite()
      log('ブラウザの画面は自動で更新されます（変わらない場合は Ctrl+Shift+R で再読み込み）。')
    }
  } catch (e) {
    warnOnce(`error:${e.message}`, `更新の確認に失敗しました（ネットワークを確認してください）：${String(e.stderr || e.message).trim().split('\n')[0]}`)
  } finally {
    busy = false
  }
}

const shutdown = async () => {
  await stopVite()
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

log(`起動します。${INTERVAL_SEC}秒ごとに GitHub の最新版を確認します（止めるときは Ctrl+C）。`)
await check()
if (firstStart) {
  build()
  startVite()
}
setInterval(check, INTERVAL_SEC * 1000)
