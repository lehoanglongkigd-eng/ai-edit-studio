import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// phải đứng trước App: màn chính có CSS riêng đè lên bộ chung này
import './assets/ui-fonts.css'
import './styles.css'
import { App } from './App'
import { blockStrayDrops, ErrorBoundary, forwardRendererErrors } from './components/ErrorBoundary'
import { wearLastAccent } from './lib/accent'
import './lib/fonts'

// cửa sổ ẩn chỉ để vẽ chữ cho job tự động — không dựng giao diện
if (new URLSearchParams(location.search).get('worker') === 'raster') void import('./raster-worker')
else {
  forwardRendererErrors()
  blockStrayDrops()
  wearLastAccent()
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  )
}
