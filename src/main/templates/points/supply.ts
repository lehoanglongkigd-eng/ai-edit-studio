/**
 * (0.10) BÙ CẢNH cho ý không có clip khớp: 'card' = thẻ chữ app vẽ (miễn phí) · 'ai' = tạo bằng nguồn AI người dùng đã bật
 * (tốn phí — chỉ chạy khi họ chọn), nguồn lỗi / chưa bật thì dùng thẻ chữ · 'reuse' = để planner lấy cảnh khác đang có.
 * (0.11) `illustrate` = vẽ ảnh AI minh hoạ: ý thiếu cảnh, hoặc mỗi ý một ảnh xen với cảnh quay (tốn phí — chỉ khi người dùng chọn).
 * (0.14) mỗi video một kịch bản: gọi riêng cho từng kịch bản, `share` cho biết phần ảnh của nó và tên riêng để không lẫn với video khác.
 * (0.15) thiếu cảnh từ hai ý trở lên thì lấy cảnh gần nhất cùng câu chuyện (`nearPoints`), không để thẻ chữ nối nhau.
 */
import { basename, join } from 'node:path'
import type { MediaEntry } from '@shared/brain/media-index'
import type { ProbeResult } from '@shared/ipc'
import type { AspectRatio } from '@shared/schema/project'
import { AI_IMAGE_MAX, imagePoints, type PointKind, type PointsParams } from '@shared/templates/job'
import { fillMissing } from '../../ai/fill-missing'
import type { FootageClient } from '../../ai/providers/types'
import type { ClipInfo } from '../grid'
import { cardFile } from './cards'
import type { ScriptPoint } from './script'

export const CARD_PREFIX = 'card'
export const isCard = (clipId: string): boolean => clipId.startsWith(CARD_PREFIX)
const IMAGE_PREFIX = 'img'
/** ảnh AI người dùng đặt vẽ → planner phải cho lên hình */
export const isDrawn = (clipId: string): boolean => clipId.startsWith(`${IMAGE_PREFIX}_`)

/**
 * (0.15) những ý lên hình bằng cảnh gần nhất Claude chọn (số thứ tự từ 0; hàm thuần). Thiếu cảnh đúng một ý thì vẫn là một thẻ chữ; từ
 * hai ý trở lên mà toàn thẻ chữ thì video thành trình chiếu, hay gặp khi người dùng chọn chủ đề mà source ít quay tới. `drawn` = ý đã có ảnh AI
 */
export function nearPoints(mode: PointsParams['missing'], points: Pick<ScriptPoint, 'clipIds' | 'nearIds'>[], drawn: number[] = []): number[] {
  const lack = points.flatMap((p, i) => (p.clipIds.length || drawn.includes(i) ? [] : [i]))
  return mode === 'reuse' || lack.length > 1 ? lack.filter((i) => points[i].nearIds?.length) : []
}

export interface SupplyDeps {
  /** <userData>/jobs — thẻ và cảnh AI giữ ở đây vì dự án trỏ tới file */
  dataDir: string
  probe(path: string): Promise<ProbeResult>
  ai?: { footage: FootageClient[]; maxAi: number } | null
  stylePrompt: string
  signal?: AbortSignal
  say?(m: string): void
}

export interface Supply {
  points: ScriptPoint[]
  clips: ClipInfo[]
  media: MediaEntry[]
  cards: number
  /** (0.15) những ý dùng cảnh gần nhất vì source không có cảnh đúng việc */
  near: number[]
  /** `scenes` = số cảnh tạo cho ý thiếu cảnh (tính vào trần cảnh AI), phần còn lại của `made` là ảnh minh hoạ */
  ai: { made: number; scenes: number; credits: number; usd: number; tokens: number }
  warnings: string[]
}

export async function supplyPoints(kind: PointKind, mode: PointsParams['missing'], points: ScriptPoint[], hasFootage: boolean, aspect: AspectRatio, d: SupplyDeps, illustrate: PointsParams['illustrate'] = 'off', share: { tag?: string; draw?: number[] } = {}): Promise<Supply> {
  const out: Supply = { points: points.map((p) => ({ ...p })), clips: [], media: [], cards: 0, near: [], ai: { made: 0, scenes: 0, credits: 0, usd: 0, tokens: 0 }, warnings: [] }
  const add = (id: string, path: string, clip: Pick<ClipInfo, 'kind' | 'durationSec' | 'subject'>, size: { width?: number; height?: number }): void => {
    if (out.clips.some((c) => c.id === id)) return
    const what = (clip.subject ?? '').slice(0, 120)
    out.clips.push({ id, name: basename(path), order: 20_000 + out.clips.length, highlights: [{ from: 0, to: clip.kind === 'image' ? 0 : Math.max(0.5, clip.durationSec), what, importance: 3, kind: 'detail' }], motion: null, path, ...clip })
    out.media.push({ id, path, name: basename(path), kind: clip.kind, role: 'broll', ...(clip.kind === 'video' ? { durationSec: clip.durationSec } : {}), ...(size.width ? { width: size.width } : {}), ...(size.height ? { height: size.height } : {}), hasAudio: false, codes: [], description: what })
  }

  const place = async (shots: { id: string; footage: { path: string; kind: 'video' | 'image' } | null; errors: string[] }[], prefix: string, onFail: string): Promise<void> => {
    for (const row of shots) {
      const p = out.points[Number(row.id.slice(1)) - 1]
      if (!row.footage) {
        if (row.errors.length) out.warnings.push(`Không tạo được ${prefix === 'ai' ? 'cảnh' : 'ảnh'} AI cho ý «${p.title}»${p.clipIds.length ? '' : ` → ${onFail}`}: ${row.errors[0].slice(0, 160)}`)
        continue
      }
      const f = row.footage
      const pr = await d.probe(f.path).catch(() => null)
      const id = `${prefix}_${share.tag ?? ''}${row.id}`
      add(id, f.path, { kind: f.kind, durationSec: f.kind === 'image' ? 0 : (pr?.meta.duration ?? 5e6) / 1e6, subject: `${prefix === 'ai' ? 'Cảnh' : 'Ảnh'} AI: ${p.scene || p.title}` }, pr?.meta ?? {})
      p.clipIds = [...p.clipIds, id]
    }
  }

  // ── ảnh AI minh hoạ ──
  const draw = share.draw ?? imagePoints(illustrate, out.points)
  const painters = (d.ai?.footage ?? []).filter((c) => c.source === 'ai-image' && c.supports('image'))
  if (draw.length && !painters.length) out.warnings.push('Chưa bật nguồn vẽ ảnh AI (Cài đặt → Ảnh và nhạc) nên video không có ảnh minh hoạ.')
  else if (draw.length) {
    const res = await fillMissing(
      draw.map((i) => ({ id: `y${i + 1}`, prompt: out.points[i].scene || `${out.points[i].title}. ${out.points[i].say}`, ...(out.points[i].sceneEn ? { promptEn: out.points[i].sceneEn } : {}), kind: 'image' as const, sec: 3 })),
      { footage: painters, outDir: join(d.dataDir, 'ai-footage'), aspect, stylePrompt: d.stylePrompt, maxAi: AI_IMAGE_MAX, signal: d.signal, say: d.say },
    )
    Object.assign(out.ai, { made: res.made, credits: res.credits ?? 0, usd: res.usd ?? 0, tokens: res.tokens })
    await place(res.shots, IMAGE_PREFIX, 'dùng thẻ chữ hoặc cảnh khác')
  }

  const borrow = (): void => {
    for (const i of nearPoints(mode, out.points)) {
      out.points[i].clipIds = [...(out.points[i].nearIds ?? [])]
      out.near.push(i)
    }
  }
  // không còn footage nào thì «dùng cảnh khác» cũng phải có thẻ
  if (mode === 'reuse' && hasFootage) {
    borrow()
    return out
  }
  const need = out.points.map((p, i) => ({ p, i })).filter((x) => !x.p.clipIds.length)
  if (mode === 'ai' && need.length) {
    if (!d.ai) out.warnings.push(`Có ${need.length} ý thiếu cảnh nhưng chưa bật nguồn AI nào (Cài đặt → Ảnh và nhạc) → dùng thẻ chữ.`)
    else {
      const res = await fillMissing(
        need.map(({ p, i }) => ({ id: `y${i + 1}`, prompt: p.scene || p.title, ...(p.sceneEn ? { promptEn: p.sceneEn } : {}), kind: 'video' as const, sec: 5 })),
        { footage: d.ai.footage, outDir: join(d.dataDir, 'ai-footage'), aspect, stylePrompt: d.stylePrompt, maxAi: d.ai.maxAi, signal: d.signal, say: d.say },
      )
      Object.assign(out.ai, { made: out.ai.made + res.made, scenes: res.made, credits: out.ai.credits + (res.credits ?? 0), usd: out.ai.usd + (res.usd ?? 0), tokens: out.ai.tokens + res.tokens })
      await place(res.shots, 'ai', 'dùng thẻ chữ')
    }
  }
  borrow()
  for (const [n, { i }] of need.filter((x) => !out.points[x.i].clipIds.length).entries()) {
    const c = await cardFile(join(d.dataDir, 'cards'), kind, n, aspect)
    const id = `${CARD_PREFIX}_${basename(c.path, '.png')}`
    add(id, c.path, { kind: 'image', durationSec: 0, subject: 'Thẻ chữ app vẽ' }, c)
    out.points[i].clipIds = [id]
    out.cards++
  }
  return out
}
