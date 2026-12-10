/**
 * STATE CỦA EDITOR — Zustand + Immer patches.
 * Mọi chỉnh sửa dự án đi qua `apply(label, recipe)` → sinh patch & patch ngược → Undo/Redo
 * chính xác, nhẹ (không chụp lại toàn bộ dự án). Thao tác kéo thanh trượt được gộp (coalesce).
 */
import { applyPatches, enablePatches, produceWithPatches, setAutoFreeze, type Patch } from 'immer'
import { create } from 'zustand'
import type { UpdateStatus } from '@shared/ipc'
import type { Project } from '@shared/schema/project'
import type { EditingStyle } from '@shared/schema/style'
import type { SettingsTab } from '@shared/settings-index'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import { ensureGradeSpan, findClip, projectDuration } from '@shared/timeline/ops'

enablePatches()
setAutoFreeze(true)

export type Panel = 'media' | 'audio' | 'sfx' | 'text' | 'color' | 'stickers' | 'templates' | 'effects' | 'transitions' | 'brand' | 'styles' | 'ai'
export type DialogName = null | 'ai' | 'styles' | 'export' | 'settings' | 'textFix'
/**
 * Tab của hộp «Dựng video AI» (0.9): Mẫu nhanh · Edit theo mẫu · Từ thư mục dự án · Viết kịch bản & voice.
 * 'write' chỉ là lối sang trang Kịch bản & Voice (trang rộng, không nằm trong hộp) — không nhớ làm tab lần sau.
 */
export type AiTab = 'quick' | 'sample' | 'folder' | 'write'
const AI_TAB_KEY = 'nsv.ai.tab'
/** (0.9.2) công tắc timeline kiểu CapCut — nhớ giữa các lần mở app */
const TL_KEY = 'nsv.tl.prefs'
type TlPrefs = { magnet: boolean; snapping: boolean; linkage: boolean }
function savedTl(): TlPrefs {
  const d: TlPrefs = { magnet: true, snapping: true, linkage: true }
  try {
    const raw = JSON.parse(localStorage.getItem(TL_KEY) ?? 'null') as Partial<TlPrefs> | null
    return raw ? { magnet: raw.magnet ?? d.magnet, snapping: raw.snapping ?? d.snapping, linkage: raw.linkage ?? d.linkage } : d
  } catch {
    return d
  }
}

function savedAiTab(): AiTab {
  try {
    const t = localStorage.getItem(AI_TAB_KEY)
    if (t === 'quick' || t === 'sample' || t === 'folder') return t
    // bản ≤ 0.8 nhớ chế độ ở khoá cũ của hộp Dựng
    const old = localStorage.getItem('nsv.autoedit.mode')
    return old && old !== 'quick' ? 'folder' : 'quick'
  } catch {
    return 'quick'
  }
}
function rememberAiTab(t: AiTab): void {
  try {
    if (t !== 'write') localStorage.setItem(AI_TAB_KEY, t)
  } catch {
    // không nhớ được thì thôi
  }
}
/** 'editor' = trang dựng (hoặc trang chủ) · 'script' = trang Kịch bản & Voice */
export type ViewName = 'editor' | 'script'
/** Mở hộp Dựng với thư mục dự án + kịch bản chọn sẵn (từ trang Kịch bản & Voice) */
export interface AutoEditPreset {
  projectFolder: string
  scriptPath?: string
  scriptVariant?: number
  name?: string
}

interface HistoryEntry {
  label: string
  patches: Patch[]
  inverse: Patch[]
  key?: string
  at: number
}

export interface Toast {
  id: number
  text: string
  kind: 'info' | 'error' | 'success'
}

export interface EditorState {
  project: Project | null
  file: string | null
  dirty: boolean
  past: HistoryEntry[]
  future: HistoryEntry[]
  selection: string[]
  playhead: number
  playing: boolean
  /** pixel / giây */
  zoom: number
  magnet: boolean
  snapping: boolean
  /** (0.9.2) liên kết: chữ / lớp phủ / SFX dời theo clip chính khi kéo, cắt, xoá (như CapCut) */
  linkage: boolean
  panel: Panel
  dialog: DialogName
  view: ViewName
  autoEditPreset: AutoEditPreset | null
  /** mục mở sẵn khi mở hộp Cài đặt (null = mục lần trước) */
  settingsTab: SettingsTab | null
  /** «Edit theo mẫu»: clip mẫu thả sẵn khi mở hộp */
  sampleFiles: string[]
  /** tab đang mở / mở lần trước của hộp «Dựng video AI» */
  aiTab: AiTab
  styles: EditingStyle[]
  activeStyleId: string
  toast: Toast | null
  /** id asset không tìm thấy file (media offline) */
  missing: string[]
  /** beat nhạc nền trên timeline (µs) — hiển thị trên thước & căn cắt */
  beats: number[]
  /** đang chạy tác vụ AI nền (mô tả media, dựng lại phân cảnh…) */
  busy: string | null
  /** trạng thái tự cập nhật ứng dụng */
  update: UpdateStatus | null
  /** proxy xem trước: 'auto' = tự tạo cho video nặng, 'all' = mọi video */
  proxyMode: 'auto' | 'all' | 'off'
  /** tự lưu bản khôi phục mỗi N ms (Cài đặt → Hiệu năng) */
  autosaveMs: number
  /** Player đang xem bằng proxy (true) hay file gốc */
  proxyView: boolean
  /** tăng khi xoá proxy → yêu cầu tạo lại */
  proxyEpoch: number
  /** đường dẫn gốc → proxy đã sẵn sàng */
  proxies: Record<string, string>
  /** số proxy đang chờ tạo */
  proxyQueued: number
  load(project: Project, file: string | null, missing?: string[], dirty?: boolean): void
  close(): void
  apply(label: string, recipe: (draft: Project) => void, opts?: { key?: string }): void
  undo(): void
  redo(): void
  markSaved(file: string): void
  select(ids: string[], additive?: boolean): void
  setPlayhead(t: number): void
  setPlaying(p: boolean): void
  setZoom(z: number): void
  set<K extends keyof EditorState>(k: K, v: EditorState[K]): void
  notify(text: string, kind?: Toast['kind']): void
  /** mở hộp Cài đặt, nhảy thẳng tới một mục */
  openSettings(tab?: SettingsTab): void
  /** mở hộp «Dựng video AI» ở một tab (bỏ trống = tab lần trước) */
  openAi(tab?: AiTab): void
  openSample(files?: string[]): void
}

const MAX_HISTORY = 300
let toastId = 0

export const useEditor = create<EditorState>((set, get) => ({
  project: null,
  file: null,
  dirty: false,
  past: [],
  future: [],
  selection: [],
  playhead: 0,
  playing: false,
  zoom: 60,
  ...savedTl(),
  panel: 'media',
  dialog: null,
  view: 'editor',
  autoEditPreset: null,
  settingsTab: null,
  sampleFiles: [],
  aiTab: savedAiTab(),
  styles: BUILTIN_STYLES,
  activeStyleId: BUILTIN_STYLES[0].id,
  toast: null,
  missing: [],
  beats: [],
  busy: null,
  update: null,
  proxyMode: 'auto',
  autosaveMs: 20_000,
  proxyView: true,
  proxyEpoch: 0,
  proxies: {},
  proxyQueued: 0,

  load(project, file, missing = [], dirty = false) {
    const total = projectDuration(project)
    const zoom = total > 0 ? Math.min(160, Math.max(8, 1100 / (total / 1e6))) : 60
    // mở / dựng xong một dự án → luôn về trang dựng
    set({ project, file, dirty, past: [], future: [], selection: [], playhead: 0, playing: false, zoom, missing, beats: [], view: 'editor' })
  },
  close() {
    set({ project: null, file: null, dirty: false, past: [], future: [], selection: [], playhead: 0, playing: false, missing: [] })
  },
  apply(label, recipe, opts) {
    const { project, past } = get()
    if (!project) return
    const [next, patches, inverse] = produceWithPatches(project, (d) => {
      recipe(d)
      // lớp "Màu toàn bài" luôn phủ hết timeline & nằm đúng tầng sau mọi chỉnh sửa (cùng bước Undo)
      ensureGradeSpan(d)
    })
    if (!patches.length) return
    const now = Date.now()
    const last = past[past.length - 1]
    let nextPast: HistoryEntry[]
    if (opts?.key && last?.key === opts.key && now - last.at < 1500) {
      nextPast = [...past.slice(0, -1), { ...last, patches: [...last.patches, ...patches], inverse: [...inverse, ...last.inverse], at: now }]
    } else {
      nextPast = [...past, { label, patches, inverse, key: opts?.key, at: now }].slice(-MAX_HISTORY)
    }
    const selection = get().selection.filter((id) => findClip(next, id))
    set({ project: next, past: nextPast, future: [], dirty: true, selection })
  },
  undo() {
    const { project, past, future } = get()
    const e = past[past.length - 1]
    if (!project || !e) return
    const next = applyPatches(project, e.inverse)
    set({ project: next, past: past.slice(0, -1), future: [...future, e], dirty: true, selection: get().selection.filter((id) => findClip(next, id)) })
    get().notify(`Hoàn tác: ${e.label}`)
  },
  redo() {
    const { project, past, future } = get()
    const e = future[future.length - 1]
    if (!project || !e) return
    const next = applyPatches(project, e.patches)
    set({ project: next, past: [...past, e], future: future.slice(0, -1), dirty: true, selection: get().selection.filter((id) => findClip(next, id)) })
    get().notify(`Làm lại: ${e.label}`)
  },
  markSaved(file) {
    set({ file, dirty: false })
  },
  select(ids, additive) {
    if (!additive) return set({ selection: ids })
    const cur = new Set(get().selection)
    for (const id of ids) {
      if (cur.has(id)) cur.delete(id)
      else cur.add(id)
    }
    set({ selection: [...cur] })
  },
  setPlayhead(t) {
    const p = get().project
    const max = p ? Math.max(projectDuration(p), 0) : 0
    set({ playhead: Math.max(0, Math.min(Math.round(t), max)) })
  },
  setPlaying(playing) {
    set({ playing })
  },
  setZoom(z) {
    set({ zoom: Math.max(2, Math.min(600, z)) })
  },
  set(k, v) {
    set({ [k]: v } as Partial<EditorState>)
    if (k === 'magnet' || k === 'snapping' || k === 'linkage') {
      try {
        const g = get()
        localStorage.setItem(TL_KEY, JSON.stringify({ magnet: g.magnet, snapping: g.snapping, linkage: g.linkage }))
      } catch {
        /* bỏ qua */
      }
    }
  },
  openSettings(tab) {
    set({ dialog: 'settings', settingsTab: tab ?? null })
  },
  openAi(tab) {
    // mở không chỉ định tab: tab «Viết kịch bản» chỉ là lối sang trang Kịch bản → quay về tab dựng gần nhất
    const t = tab ?? (get().aiTab === 'write' ? savedAiTab() : get().aiTab)
    rememberAiTab(t)
    set({ dialog: 'ai', aiTab: t })
  },
  openSample(files) {
    rememberAiTab('sample')
    set({ dialog: 'ai', aiTab: 'sample', sampleFiles: files ?? [] })
  },
  notify(text, kind = 'info') {
    const id = ++toastId
    set({ toast: { id, text, kind } })
    setTimeout(() => {
      if (get().toast?.id === id) set({ toast: null })
    }, kind === 'error' ? 6000 : 2600)
  },
}))

export const editor = (): EditorState => useEditor.getState()
