/**
 * Trạng thái trang "Kịch bản & Voice": brief, các phương án kịch bản, file đã lưu, giọng AI, voice đã tạo.
 * Giữ nguyên khi chuyển qua lại trang dựng; bản nháp lưu vào localStorage (mất cũng không sao).
 */
import { create } from 'zustand'
import { newId } from '@shared/ids'
import type { ScriptBrief, ScriptDoc, ScriptDocScene } from '@shared/brain/script-doc'
import type { VoiceManifestInfo } from '@shared/ipc'
import type { TtsProvider } from '@shared/schema/settings'

const KEY = 'nsv.scriptDraft.v1'

export const EMPTY_BRIEF: ScriptBrief = { product: '', durationSec: 30, style: 'mix', variants: 2, channel: 'TikTok', aspect: '9:16' }

export const newScene = (o: Partial<ScriptDocScene> = {}): ScriptDocScene => ({ id: newId('sc'), scene: '', time: '', host: '', vo: '', screenText: '', visual: '', code: '', note: '', ...o })
const withIds = (d: ScriptDoc): ScriptDoc => ({ ...d, scenes: d.scenes.map((s) => (s.id ? s : { ...s, id: newId('sc') })) })

interface Draft {
  folder: string | null
  brief: ScriptBrief
  docs: ScriptDoc[]
  active: number
  path: string | null
  notes: string
  tts: TtsProvider | null
  withHost: boolean
}

interface ScriptState extends Draft {
  dirty: boolean
  manifest: VoiceManifestInfo | null
  set<K extends keyof ScriptState>(k: K, v: ScriptState[K]): void
  setBrief(p: Partial<ScriptBrief>): void
  setDocs(docs: ScriptDoc[], o?: { path?: string | null; notes?: string; active?: number }): void
  /** sửa phương án đang mở */
  edit(fn: (d: ScriptDoc) => ScriptDoc): void
  saved(path: string): void
}

function loadDraft(): Partial<Draft> {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? (JSON.parse(raw) as Partial<Draft>) : {}
  } catch {
    return {}
  }
}

const d0 = loadDraft()

export const useScript = create<ScriptState>((set, get) => ({
  folder: d0.folder ?? null,
  brief: { ...EMPTY_BRIEF, ...(d0.brief ?? {}) },
  docs: (d0.docs ?? []).map(withIds),
  active: d0.active ?? 0,
  path: d0.path ?? null,
  notes: d0.notes ?? '',
  tts: d0.tts ?? null,
  withHost: d0.withHost ?? false,
  dirty: false,
  manifest: null,
  set: (k, v) => set({ [k]: v } as Partial<ScriptState>),
  setBrief: (p) => set({ brief: { ...get().brief, ...p } }),
  setDocs: (docs, o = {}) =>
    set({
      docs: docs.map(withIds),
      active: Math.max(0, Math.min(o.active ?? 0, docs.length - 1)),
      ...(o.path !== undefined ? { path: o.path } : {}),
      ...(o.notes !== undefined ? { notes: o.notes } : {}),
      dirty: o.path === undefined,
    }),
  edit: (fn) => {
    const { docs, active } = get()
    if (!docs[active]) return
    const next = docs.slice()
    next[active] = fn(docs[active])
    set({ docs: next, dirty: true })
  },
  saved: (path) => set({ path, dirty: false }),
}))

export const scriptStore = (): ScriptState => useScript.getState()

// bản nháp → localStorage (chậm 600 ms)
let timer: ReturnType<typeof setTimeout> | null = null
useScript.subscribe((s) => {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    try {
      const d: Draft = { folder: s.folder, brief: s.brief, docs: s.docs, active: s.active, path: s.path, notes: s.notes, tts: s.tts, withHost: s.withHost }
      localStorage.setItem(KEY, JSON.stringify(d))
    } catch {
      /* hết chỗ / chặn lưu → bỏ qua */
    }
  }, 600)
})
