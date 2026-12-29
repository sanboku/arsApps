import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './sampleDocs' // 初期サンプルデータの帳票（seed の最後に作る）
import './styles.css'
import { startAutoReload } from './autoReload'

// 完成版で動いているときは、新しい版を自動で読み込む
if (import.meta.env.PROD) startAutoReload()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
