/** (0.17) trạng thái chung của cửa sổ: hộp đang mở, lời nhắn ngắn, bản cập nhật. App chỉ ra lệnh nên không còn giữ dự án timeline nào ở đây */
import { create } from 'zustand'
import type { UpdateStatus } from '@shared/ipc'
import type { SettingsTab } from '@shared/settings-index'

export interface Toast {
  id: number
  text: string
  kind: 'info' | 'success' | 'error'
}

interface EditorState {
  dialog: null | 'settings' | 'phone'
  /** mở thẳng một mục trong Cài đặt */
  settingsTab: SettingsTab | null
  toast: Toast | null
  update: UpdateStatus | null
  /** việc đang chặn cả app, VD đang cài bản mới */
  busy: string | null
  set<K extends 'dialog' | 'settingsTab' | 'update' | 'busy'>(k: K, v: EditorState[K]): void
  notify(text: string, kind?: Toast['kind']): void
  openSettings(tab?: SettingsTab): void
}

let toastId = 0

export const useEditor = create<EditorState>((set, get) => ({
  dialog: null,
  settingsTab: null,
  toast: null,
  update: null,
  busy: null,
  set: (k, v) => set({ [k]: v } as Pick<EditorState, typeof k>),
  openSettings: (tab) => set({ dialog: 'settings', settingsTab: tab ?? null }),
  notify(text, kind = 'info') {
    const id = ++toastId
    set({ toast: { id, text, kind } })
    // câu dài thì để lâu hơn cho đọc kịp
    setTimeout(() => get().toast?.id === id && set({ toast: null }), Math.max(kind === 'error' ? 7000 : 3500, text.length * 60))
  },
}))

export const editor = (): EditorState => useEditor.getState()
