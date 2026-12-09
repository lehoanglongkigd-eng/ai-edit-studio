/**
 * LẤP HÌNH THIẾU BẰNG AI (0.8) — nối bộ não với các nguồn footage đã bật trong Cài đặt (Replicate video, ComfyUI,
 * ảnh AI, Pexels / Pixabay, lệnh riêng):
 *  1. dựng thử → cảnh còn trống hình (lời voice chưa có B-roll / phần lấp không đủ) kèm mốc + số giây trống;
 *  2. Claude (model xem shot, rẻ) viết mô tả hình tiếng Anh theo lời + ghi chú hình của cảnh (Seedance / Kling / stock
 *     hiểu tiếng Anh tốt hơn) — không có Claude thì dùng lời gốc;
 *  3. nguồn theo thứ tự ưu tiên tạo / tìm footage → thêm vào chỉ mục media (vai trò B-roll) + gắn vào đúng chỗ trống
 *     của cảnh → dựng lại kín hình. Giới hạn chi phí: số clip tối đa mỗi lần dựng của nguồn + tối đa 8 cảnh.
 * Footage tạo ra lưu ở `<dự án>/_brain/ai-footage` — dựng lại cùng mô tả thì dùng lại file (không tốn tiền lần 2).
 */
import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import type { Edl, EdlBroll } from '@shared/brain/edl'
import type { MediaEntry, MediaIndex } from '@shared/brain/media-index'
import type { QaProblem } from '@shared/brain/report'
import type { ScriptSpec } from '@shared/brain/script-spec'
import { ASPECT_PRESETS } from '@shared/aspect'
import type { ProbeResult } from '@shared/ipc'
import type { AspectRatio } from '@shared/schema/project'
import type { FootageClient, FootageRequest, GeneratedFootage } from '../ai/providers/types'
import { activeMeter, claudeClient, messageText } from './claude/client'

/** Một chỗ trống hình cần lấp */
export interface FillGap {
  sceneId: string
  /** giây trên timeline (bản dựng thử) */
  at: number
  /** giây so với đầu cảnh — để neo B-roll mới đúng chỗ trống */
  offset: number
  gapSec: number
}

const MAX_SCENES = 8

/** Chỗ trống từ kết quả kiểm tra của bản dựng thử — mỗi cảnh lấy chỗ trống lớn nhất (hàm thuần) */
export function fillGaps(problems: QaProblem[], sceneStart: (sceneId: string) => number | undefined): FillGap[] {
  const best = new Map<string, FillGap>()
  for (const p of problems) {
    if ((p.code !== 'vo-uncovered' && p.code !== 'fill-short') || !p.sceneId || p.at == null || !p.gapSec || p.gapSec < 0.5) continue
    const s0 = sceneStart(p.sceneId)
    if (s0 == null) continue
    const g = { sceneId: p.sceneId, at: p.at, offset: Math.max(0, Math.round((p.at - s0) * 100) / 100), gapSec: p.gapSec }
    const have = best.get(p.sceneId)
    if (!have || g.gapSec > have.gapSec) best.set(p.sceneId, g)
  }
  // lời voice trống hình trước (lỗi nặng hơn), rồi chỗ trống lớn
  const order = new Map(problems.map((p, i) => [p.sceneId, p.code === 'vo-uncovered' ? i : i + 1e6]))
  return [...best.values()].sort((a, b) => (order.get(a.sceneId) ?? 0) - (order.get(b.sceneId) ?? 0) || b.gapSec - a.gapSec).slice(0, MAX_SCENES)
}

/** Mô tả tiếng Việt của cảnh (lời + ghi chú hình) — dùng khi không có Claude / để đặt tên file */
export function sceneBrief(spec: ScriptSpec, sceneId: string): string {
  const sc = spec.scenes.find((s) => s.id === sceneId)
  if (!sc) return ''
  const visual = [sc.visual.raw, sc.visual.productAppearance].filter(Boolean).join('. ')
  const words = sc.lines.map((l) => l.text).join(' ')
  return [visual, words].filter((x) => x && x.trim()).join(' — ').replace(/\s+/g, ' ').trim().slice(0, 400)
}

/** Claude viết mô tả hình tiếng Anh cho các cảnh (một lượt, model rẻ). Lỗi → map rỗng (dùng lời gốc). */
export async function englishPrompts(scenes: { sceneId: string; brief: string }[], o: { apiKey: string | null; model: string; topic?: string; signal?: AbortSignal }): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  if (!o.apiKey || !scenes.length) return out
  try {
    const client = claudeClient(o.apiKey, { maxRetries: 1, timeout: 60_000 })
    const msg = await client.messages.create(
      {
        model: o.model,
        max_tokens: 1200,
        messages: [
          {
            role: 'user',
            content: [
              'You write short prompts for an AI video generator (B-roll for a Vietnamese social video).',
              o.topic ? `Video topic: ${o.topic}` : '',
              'For each scene below, write ONE concrete English shot description (max 40 words): subject, action, setting, camera move, lighting. No on-screen text, no logos, no brand names, no people speaking to camera.',
              'Answer ONLY with JSON: {"<sceneId>": "<prompt>", ...}',
              ...scenes.map((s) => `${s.sceneId}: ${s.brief}`),
            ]
              .filter(Boolean)
              .join('\n'),
          },
        ],
      },
      { signal: o.signal },
    )
    activeMeter()?.add(o.model, msg.usage)
    const text = messageText(msg.content)
    const json = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) as Record<string, unknown>
    for (const s of scenes) {
      const v = json[s.sceneId]
      if (typeof v === 'string' && v.trim()) out.set(s.sceneId, v.trim().slice(0, 600))
    }
  } catch {
    // không viết được → dùng lời gốc
  }
  return out
}

export interface FillDeps {
  footage: FootageClient[]
  probe(path: string): Promise<ProbeResult>
  apiKey: string | null
  /** model rẻ để viết mô tả hình */
  promptModel: string
  stylePrompt: string
  aspect: AspectRatio
  outDir: string
  topic?: string
  signal?: AbortSignal
  say(message: string): void
}

export interface FillResult {
  edl: Edl
  added: { sceneId: string; provider: string; path: string }[]
  errors: string[]
}

/** Lấp các chỗ trống bằng footage AI / stock. Trả EDL mới (không sửa EDL cũ) + thêm media vào `index` */
export async function fillWithAi(gaps: FillGap[], spec: ScriptSpec, edl: Edl, index: MediaIndex, d: FillDeps): Promise<FillResult> {
  const clients = d.footage.filter((f) => f.source !== 'placeholder')
  const res: FillResult = { edl, added: [], errors: [] }
  if (!gaps.length || !clients.length) return res
  const briefs = gaps.map((g) => ({ sceneId: g.sceneId, brief: sceneBrief(spec, g.sceneId) })).filter((b) => b.brief)
  if (!briefs.length) return res
  d.say(`Thiếu hình ở ${briefs.length} cảnh → AI tạo / tìm footage (${clients.map((c) => c.id.split(':')[0]).join(', ')})`)
  const en = await englishPrompts(briefs, { apiKey: d.apiKey, model: d.promptModel, topic: d.topic, signal: d.signal })
  const { width, height } = ASPECT_PRESETS[d.aspect]
  const next: Edl = { ...edl, scenes: edl.scenes.map((s) => ({ ...s, broll: [...s.broll] })) }
  let k = 0
  for (const g of gaps) {
    if (d.signal?.aborted) throw new Error('Đã huỷ')
    const brief = briefs.find((b) => b.sceneId === g.sceneId)?.brief
    const scene = next.scenes.find((s) => s.sceneId === g.sceneId)
    if (!brief || !scene) continue
    const req: FootageRequest = {
      prompt: brief,
      ...(en.get(g.sceneId) ? { promptEn: en.get(g.sceneId) } : {}),
      keywords: brief.split(/\s+/).slice(0, 6),
      kind: 'video',
      width,
      height,
      aspect: d.aspect,
      // Seedance / Kling: 5 hoặc 10 giây
      durationSec: g.gapSec > 5.5 ? 10 : 5,
      outDir: d.outDir,
      variant: k++,
      stylePrompt: d.stylePrompt,
    }
    let got: GeneratedFootage | null = null
    let from = ''
    for (const c of clients) {
      if (!c.supports('video') && !c.supports('any') && !c.supports('image')) continue
      try {
        d.say(`Cảnh ${g.sceneId}: ${c.id.split(':')[0]} đang tạo / tìm hình (${g.gapSec.toFixed(1)}s trống)…`)
        got = await c.generate(c.supports('video') ? req : { ...req, kind: c.supports('any') ? 'any' : 'image' }, d.signal)
        from = c.id
        if (got) break
      } catch (e) {
        if (d.signal?.aborted) throw e
        res.errors.push(`${c.id.split(':')[0]} (cảnh ${g.sceneId}): ${(e as Error).message.split('\n')[0].slice(0, 160)}`)
      }
    }
    if (!got) continue
    let meta: ProbeResult['meta']
    try {
      meta = (await d.probe(got.path)).meta
    } catch (e) {
      res.errors.push(`Không đọc được file AI tạo ${basename(got.path)}: ${(e as Error).message.split('\n')[0]}`)
      continue
    }
    const durSec = got.kind === 'video' ? (meta.duration ?? 0) / 1e6 : 0
    const entry: MediaEntry = {
      id: `ai_${createHash('sha1').update(got.path).digest('hex').slice(0, 12)}`,
      path: got.path,
      name: basename(got.path),
      kind: got.kind,
      role: 'broll',
      roleWhy: `AI tạo để lấp cảnh thiếu hình (${got.provider})`,
      ...(durSec ? { durationSec: durSec } : {}),
      ...(meta.width ? { width: meta.width } : {}),
      ...(meta.height ? { height: meta.height } : {}),
      hasAudio: false,
      codes: [],
      description: got.prompt.slice(0, 300),
    }
    if (!index.media.some((m) => m.id === entry.id)) index.media.push(entry)
    const dur = Math.max(1, Math.min(g.gapSec + 0.3, got.kind === 'video' ? durSec || g.gapSec : g.gapSec))
    const item: EdlBroll = {
      id: `${entry.id}_${g.sceneId}`,
      src: { mediaId: entry.id, in: 0, out: got.kind === 'video' ? Math.min(durSec || dur, dur) : dur },
      anchor: { at: 'scene', offset: g.offset },
      dur,
      motion: got.kind === 'image' ? 'kenburns' : 'none',
      why: `AI tạo (${got.provider}) — cảnh thiếu B-roll`,
    }
    scene.broll.push(item)
    res.added.push({ sceneId: g.sceneId, provider: from, path: got.path })
  }
  res.edl = next
  return res
}
