/**
 * (0.9) Xoay thẳng clip quay nghiêng sau khi dựng: Mắt Thần (Apple Vision, offline, miễn phí) đo góc nghiêng mặt người
 * trên vài khung của từng file đang dùng; file nghiêng ±90° / lộn ngược → xoay clip trên timeline (file gốc không đổi).
 * Máy không có Mắt Thần (Windows) → bỏ qua.
 */
import { isAbsolute, join } from 'node:path'
import { eyeTimes, uprightFix } from '@shared/eye'
import type { Project } from '@shared/schema/project'
import { fixSidewaysClips, type UprightAngle, type UprightFix } from '@shared/timeline/upright'
import { runVisionNative } from './eye'

/** kết quả kiểm tra một file (lưu cache được: không dùng null) */
export interface UprightCheck {
  angle: 0 | UprightAngle
  faceBox?: number[]
}

export type UprightLook = (path: string, kind: 'video' | 'image', durationSec?: number) => Promise<UprightCheck | null>

const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0

/** Kiểm tra nhanh một file: chỉ dò mặt người (không đọc chữ), 3–8 khung nhỏ */
export async function lookUpright(bin: string, path: string, kind: 'video' | 'image', durationSec?: number, signal?: AbortSignal): Promise<UprightCheck> {
  const times = kind === 'video' ? eyeTimes(durationSec ?? 0) : undefined
  const r = (await runVisionNative(bin, [{ id: 'x', path, kind, times }], { ocr: 'off', signal })).get('x')
  if (!r?.ok || !r.frames?.length) return { angle: 0 }
  const angle = uprightFix(r.frames)
  if (!angle) return { angle: 0 }
  const faces = r.frames.map((f) => f.faces.filter((x) => (x[4] ?? 1) >= 0.5).sort((a, b) => b[2] * b[3] - a[2] * a[3])[0]).filter((f): f is number[] => Boolean(f))
  const faceBox = faces.length ? [0, 1, 2, 3].map((i) => Math.round(median(faces.map((b) => b[i])) * 1000) / 1000) : undefined
  return { angle, ...(faceBox ? { faceBox } : {}) }
}

/** Xoay thẳng các clip của file quay nghiêng trong dự án (sửa tại chỗ). Trả tên các file đã xoay. */
export async function uprightProject(project: Project, look: UprightLook, projectDir?: string): Promise<string[]> {
  const used = new Set<string>()
  for (const t of project.tracks) for (const c of t.clips) if (c.type === 'video' || c.type === 'image') used.add(c.assetId)
  const fixes = new Map<string, UprightFix>()
  for (const a of project.assets) {
    // footage AI tạo mới luôn đúng hướng → khỏi kiểm
    if (!used.has(a.id) || (a.kind !== 'video' && a.kind !== 'image') || a.origin.type === 'generated') continue
    const abs = isAbsolute(a.path) ? a.path : projectDir ? join(projectDir, a.path) : a.path
    const r = await look(abs, a.kind, a.meta.duration ? a.meta.duration / 1e6 : undefined).catch(() => null)
    if (r && r.angle) fixes.set(a.path, { angle: r.angle, ...(r.faceBox ? { faceBox: r.faceBox } : {}) })
  }
  return fixSidewaysClips(project, fixes)
}

/** câu báo cho người dùng */
export const uprightNote = (names: string[]): string =>
  `Clip quay nghiêng (máy quay ghi sai hướng) đã tự xoay thẳng trên timeline: ${names.join(', ')} — file gốc không đổi.`
