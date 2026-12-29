/**
 * (0.16) KHUNG VIDEO LẤY HÌNH Ở ĐÂU: clip nào, giây thứ mấy. Cảnh mở đầu đã dựng, cảnh Claude chọn, hoặc rải đều source khi chưa biết. Màn
 * chính và điện thoại dùng chung nên cùng một video thì thấy cùng một hình (hàm thuần)
 */
import type { SourceScan } from '../control'
import type { JobPlan, JobState, PlanScript } from './job'

export type Shot = { path: string; sec?: number } | null
export type SourceFile = { path: string; kind: 'video' | 'image'; sec: number; /** (0.18) clip app chưa đo lần nào */ fresh?: true }

/** (0.18) cùng một file dù đường dẫn ghi khác kiểu gạch chéo, chữ hoa, hay dấu tiếng Việt tách rời */
export const sameFile = (p: string): string => p.normalize('NFC').replace(/[\\/]+/g, '/').toLowerCase()
/** (0.18) trừ ra những file người dùng đã bỏ bằng dấu X */
export function keepFiles<T extends { path: string }>(files: T[], drop: string[] | undefined): T[] {
  if (!drop?.length) return files
  const out = new Set(drop.map(sameFile))
  return files.filter((f) => !out.has(sameFile(f.path)))
}

/** (0.18) clip của mọi thư mục source; hai thư mục lồng nhau thì mỗi clip chỉ tính một lần, đúng như lúc dựng */
export function gather(folders: string[], scans: Record<string, { files: SourceFile[] } | null | undefined>): SourceFile[] {
  const all = folders.flatMap((f) => scans[f]?.files ?? [])
  return folders.length < 2 ? all : [...new Map(all.map((x) => [sameFile(x.path), x])).values()]
}
/** các clip và ảnh app đọc được trong một thư mục source */
export function sourceFiles(r: Pick<SourceScan, 'folder' | 'files'>): SourceFile[] {
  const sep = r.folder.includes('\\') ? '\\' : '/'
  return r.files.flatMap((x) => (x.kind === 'audio' ? [] : [{ path: r.folder + sep + x.name, kind: x.kind, sec: x.durationSec ?? 0, ...(x.fresh ? { fresh: x.fresh } : {}) }]))
}
/** (0.18) lượt dựng đầu phải đo chừng bao nhiêu giây video; clip dài chỉ đo khung khoá và vài đoạn hay nên tính như 30 giây */
export const freshSec = (files: SourceFile[]): number => Math.round(files.reduce((n, x) => n + (x.fresh ? Math.min(30, x.sec) : 0), 0))

export const scriptsOf = (plan: JobPlan | undefined): PlanScript[] => plan?.scripts ?? (plan?.script ? [plan.script] : [])
/** nhiều video đọc chung một bài thì video nào cũng lấy bài đó */
export const scriptAt = (plan: JobPlan | undefined, i: number): PlanScript | undefined => {
  const list = scriptsOf(plan)
  return list[i % (list.length || 1)]
}

/** cảnh mở đầu của kịch bản thứ `i`, nếu Claude đã chọn */
export function hookShot(plan: JobPlan | undefined, i: number): Shot {
  const s = scriptAt(plan, i)
  const c = plan?.clips.find((x) => x.id === s?.hookClip && x.path) ?? plan?.clips.find((x) => x.id === s?.points[0]?.clipIds[0] && x.path)
  return c?.path ? { path: c.path, ...(c.kind === 'video' ? { sec: s?.hookAt === undefined ? Math.min(1, c.durationSec / 2) : Math.round((s.hookAt + 0.4) * 10) / 10 } : {}) } : null
}

/** chưa có kịch bản thì rải đều source ra các khung; ít clip hơn khung thì lấy những giây khác nhau */
export function spread(files: SourceFile[], i: number, n: number): Shot {
  const list = files.some((f) => f.kind === 'video') ? files.filter((f) => f.kind === 'video') : files
  if (!list.length) return null
  const f = list[Math.floor(((i + 0.5) * list.length) / n) % list.length]
  return f.kind === 'image' ? { path: f.path } : { path: f.path, sec: Math.round((list.length < n ? (f.sec * (i + 1)) / (n + 1) : Math.min(1, f.sec / 2)) * 10) / 10 }
}

/** ba hình nhỏ đại diện cho cả bộ source */
export const threeOf = (files: SourceFile[]): Shot[] => [0, 1, 2].slice(0, files.length).map((i) => spread(files, i, Math.min(3, files.length)))

/** source của lượt dựng, đọc từ những gì app đã xem */
export const planFiles = (s: JobState): SourceFile[] => (s.plan?.clips ?? []).flatMap((c) => (c.path && !c.skip ? [{ path: c.path, kind: c.kind, sec: c.durationSec }] : []))

/** video thứ `i` của một lượt dựng. `real` = ảnh bìa hoặc hình từ file đã xuất, đã có sẵn chữ */
export function jobShot(s: JobState, i: number, files: SourceFile[] = planFiles(s)): { shot: Shot; real: boolean } {
  const v = s.variants[i]
  if (v?.thumbnailFile) return { shot: { path: v.thumbnailFile }, real: true }
  if (v?.status === 'done' && v.videoFile) return { shot: { path: v.videoFile, sec: 1 }, real: true }
  const hook = v?.picks?.hook
  const c = hook && s.plan?.clips.find((x) => x.id === hook.clipId && x.path)
  if (c) return { shot: { path: c.path!, ...(c.kind === 'video' ? { sec: Math.round((hook.from + 0.4) * 10) / 10 } : {}) }, real: false }
  return { shot: hookShot(s.plan, i) ?? spread(files, i, s.variants.length), real: false }
}
