import type { StudioApi } from '../shared/ipc'

declare global {
  interface Window {
    /** Có trong Electron; không có khi chạy giao diện trên trình duyệt (npm run dev:web) */
    studio?: StudioApi
  }
}

export {}
