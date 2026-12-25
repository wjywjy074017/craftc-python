import React from 'react'
import ReactDOM from 'react-dom/client'
import '@xterm/xterm/css/xterm.css'
import App from './App'
import { PRODUCT_NAME } from '../shared/product'
import './styles.css'
import './theme-claude.css'

// 首帧标题：在 React 挂载前就写入产品名，避免静态 index.html 的 CraftC Pro 标题闪现。
document.title = PRODUCT_NAME

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
