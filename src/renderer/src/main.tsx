import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles.css'
import './lib/fonts'

// cửa sổ ẩn chỉ để vẽ chữ cho job tự động — không dựng giao diện
if (new URLSearchParams(location.search).get('worker') === 'raster') void import('./raster-worker')
else
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
