/**
 * KIỂM TRA BẢN DỰNG (QA, thuần): khe hở, chồng clip, in/out vượt file, ảnh tĩnh có người, A-roll / voice dính slate
 * / lời ngoài lề / lời bịa, câu kịch bản chưa dùng hoặc chưa có tiếng, câu host do AI đọc thay, đoạn voice thiếu hình,
 * chữ đè mặt hoặc đè nhau, lệch thời lượng mục tiêu.
 * `block` = phải sửa trước khi nộp (agent tự sửa; offline thì báo đỏ), `warn` = nên xem, `info` = ghi chú.
 */
import { faceOnCanvas, textBlockHeight } from '@shared/eye'
import type { Edl } from '@shared/brain/edl'
import type { MediaIndex, TakeIndex } from '@shared/brain/media-index'
import type { QaProblem } from '@shared/brain/report'
import { deliveryOf, type ScriptSpec } from '@shared/brain/script-spec'
import type { Project, TextClip } from '@shared/schema/project'
import { clipEnd } from '@shared/timeline/ops'
import type { CompileResult } from '../compile/compile'

const S = (us: number): number => Math.round(us / 1e4) / 100

export interface QaInput {
  edl: Edl
  spec: ScriptSpec
  index: MediaIndex
  takes?: TakeIndex
  compiled: CompileResult
}

export function qaCheck(input: QaInput): QaProblem[] {
  const { edl, spec, index, compiled } = input
  const p: Project = compiled.project
  const out: QaProblem[] = [...compiled.problems]
  const media = new Map(index.media.map((m) => [m.id, m]))
  const byPath = new Map(index.media.map((m) => [m.path, m]))
  const assets = new Map(p.assets.map((a) => [a.id, a]))
  const main = p.tracks.find((t) => t.role === 'main')
  const total = Math.max(0, ...p.tracks.flatMap((t) => t.clips.map(clipEnd)))

  // ── khe hở & chồng trên track chính ──
  const vis = (main?.clips ?? []).filter((c) => c.type === 'video' || c.type === 'image').sort((a, b) => a.start - b.start)
  if (!vis.length) out.push({ severity: 'block', code: 'empty', message: 'Timeline không có hình nào' })
  let cur = 0
  for (const c of vis) {
    if (c.start - cur > 100_000) out.push({ severity: 'block', code: 'gap', message: `Khoảng đen ${S(c.start - cur)}s ở ${S(cur)}s`, at: S(cur), sceneId: c.sceneId })
    else if (cur - c.start > 40_000) out.push({ severity: 'warn', code: 'overlap', message: `Hai clip chồng nhau ${S(cur - c.start)}s ở ${S(c.start)}s`, at: S(c.start), sceneId: c.sceneId })
    cur = Math.max(cur, clipEnd(c))
  }
  if (vis.length && total - cur > 100_000) out.push({ severity: 'block', code: 'gap', message: `Khoảng đen cuối video ${S(total - cur)}s`, at: S(cur) })

  // ── in/out vượt file, ảnh người ──
  for (const t of p.tracks)
    for (const c of t.clips) {
      if (c.type !== 'video' && c.type !== 'image' && c.type !== 'audio') continue
      const a = assets.get(c.assetId)
      if (!a) {
        out.push({ severity: 'block', code: 'missing-asset', message: `Clip ${c.name ?? c.id} mất media`, at: S(c.start) })
        continue
      }
      if ((c.type === 'video' || c.type === 'audio') && a.meta.duration != null && c.sourceIn + c.duration * c.speed > a.meta.duration + 60_000 && t.role !== 'music')
        out.push({ severity: 'block', code: 'src-range', message: `${a.name}: đoạn cắt vượt quá độ dài file (${S(c.sourceIn + c.duration * c.speed)}s > ${S(a.meta.duration)}s)`, at: S(c.start), sceneId: c.sceneId })
      if (c.type === 'image') {
        const m = byPath.get(a.path)
        if (m && (m.role === 'unknown' || m.shots?.[0]?.people)) out.push({ severity: 'block', code: 'person-still', message: `Ảnh tĩnh có người: ${a.name}`, at: S(c.start), sceneId: c.sceneId })
        if (!c.kenBurns && c.duration > 1_500_000) out.push({ severity: 'warn', code: 'static-still', message: `Ảnh ${a.name} đứng yên ${S(c.duration)}s`, at: S(c.start), sceneId: c.sceneId })
      }
    }

  // ── A-roll / voice thu sạch: không slate / lời ngoài lề / bịa ──
  for (const a of [...compiled.aroll, ...(compiled.vo ?? [])]) {
    const m = media.get(a.item.src.mediaId)
    if (!m?.transcript) continue
    for (const ch of m.transcript) {
      const ov = Math.min(ch.out, a.item.src.out) - Math.max(ch.in, a.item.src.in)
      if (ov < 0.25) continue
      if (ch.flags.includes('slate')) out.push({ severity: 'block', code: 'slate-in-aroll', sceneId: a.sceneId, message: `A-roll ${m.name} ${a.item.src.in.toFixed(1)}–${a.item.src.out.toFixed(1)}s dính câu slate "${ch.text}"`, at: S(a.start) })
      else if (ch.flags.includes('offscript') && ov > 0.6) out.push({ severity: 'warn', code: 'offscript-in-aroll', sceneId: a.sceneId, message: `A-roll ${m.name} có lời ngoài kịch bản: "${ch.text.slice(0, 60)}"`, at: S(a.start) })
      else if (ch.flags.includes('hallucination')) out.push({ severity: 'warn', code: 'unclear-in-aroll', sceneId: a.sceneId, message: `A-roll ${m.name} có đoạn nhận lời không chắc (${ch.in.toFixed(1)}s)`, at: S(a.start) })
    }
  }

  // ── câu kịch bản chưa dùng / chưa có tiếng / dùng sai cách nói ──
  const inAroll = new Set(edl.scenes.flatMap((s) => s.aroll.flatMap((a) => a.lineIds)))
  const inVo = new Map(edl.scenes.flatMap((s) => (s.vo ?? []).flatMap((v) => v.lineIds.map((id) => [id, v] as const))))
  for (const sc of spec.scenes)
    for (const l of sc.lines) {
      const v = inVo.get(l.id)
      if (inAroll.has(l.id)) {
        if (deliveryOf(l) === 'vo') out.push({ severity: 'info', code: 'vo-as-aroll', sceneId: sc.id, message: `Câu voice "${l.text.slice(0, 50)}" đang dùng hình host nói (kịch bản muốn đọc thuyết minh, phủ B-roll)` })
        continue
      }
      if (v) {
        const m = media.get(v.src.mediaId)
        if (m?.tts && deliveryOf(l) === 'host') out.push({ severity: 'info', code: 'ai-read-host', sceneId: sc.id, message: `Câu host "${l.text.slice(0, 50)}" chưa quay được — AI đọc thay, nên quay bổ sung` })
        else if (deliveryOf(l) === 'host') out.push({ severity: 'info', code: 'voice-for-host', sceneId: sc.id, message: `Câu host "${l.text.slice(0, 50)}" dùng file voice (không có hình host)` })
        continue
      }
      const has = (input.takes?.lines[l.id]?.length ?? 0) > 0
      out.push(
        has
          ? { severity: 'warn', code: 'line-unused', sceneId: sc.id, message: `Câu "${l.text.slice(0, 60)}" có lần quay nhưng chưa dùng` }
          : { severity: 'warn', code: 'line-unvoiced', sceneId: sc.id, message: `Câu "${l.text.slice(0, 60)}" chưa có tiếng (không có lần quay, file voice hay giọng AI) — cảnh chỉ có B-roll + chữ` },
      )
    }

  // ── chữ đè mặt / đè nhau ──
  const W = p.settings.width
  const H = p.settings.height
  const texts = p.tracks.filter((t) => t.type === 'text').flatMap((t) => t.clips.filter((c): c is TextClip => c.type === 'text'))
  const box = (c: TextClip): { y0: number; y1: number } => {
    const h = textBlockHeight(c.style.uppercase ? c.text.toUpperCase() : c.text, c.style.fontSize, c.style.lineHeight, c.style.maxWidth, p.settings.aspectRatio)
    return { y0: c.transform.y - h / 2, y1: c.transform.y + h / 2 }
  }
  const group = (c: TextClip): string => c.id.replace(/-\d+$/, '')
  let faceHits = 0
  let textHits = 0
  for (const c of texts) {
    if (c.kind === 'subtitle') continue
    const b = box(c)
    for (const v of [...(main?.clips ?? [])]) {
      if (v.type !== 'video' || v.start >= clipEnd(c) || clipEnd(v) <= c.start) continue
      const a = assets.get(v.assetId)
      if (!a?.eye?.faceBox || !a.tags.includes('host')) continue
      const f = faceOnCanvas(a.eye.faceBox, a.meta.width ?? 0, a.meta.height ?? 0, W, H, v.fit, v.transform)
      if (f && b.y0 < f.y + f.h * 0.9 && b.y1 > f.y + f.h * 0.1 && c.transform.x - c.style.maxWidth / 2 < f.x + f.w && c.transform.x + c.style.maxWidth / 2 > f.x) {
        if (faceHits++ < 3) out.push({ severity: 'warn', code: 'text-over-face', sceneId: c.sceneId, message: `Chữ "${c.text.slice(0, 30)}" đè lên mặt host ở ${S(c.start)}s`, at: S(c.start) })
        break
      }
    }
    for (const d of texts) {
      if (d === c || d.kind === 'subtitle' || group(d) === group(c) || d.start >= clipEnd(c) || clipEnd(d) <= c.start || d.id < c.id) continue
      const e = box(d)
      if (b.y0 < e.y1 && b.y1 > e.y0 && textHits++ < 3) out.push({ severity: 'warn', code: 'text-overlap', sceneId: c.sceneId, message: `Chữ "${c.text.slice(0, 24)}" đè chữ "${d.text.slice(0, 24)}" ở ${S(Math.max(c.start, d.start))}s`, at: S(c.start) })
    }
  }

  // ── thời lượng mục tiêu ──
  for (const span of compiled.scenes) {
    const sc = spec.scenes.find((s) => s.id === span.sceneId)
    if (!sc?.targetSec) continue
    const d = (span.end - span.start) / 1e6
    if (d > sc.targetSec * 1.8 + 1 || d < sc.targetSec * 0.4 - 0.5) out.push({ severity: 'info', code: 'scene-length', sceneId: sc.id, message: `${sc.label}: ${d.toFixed(1)}s (kịch bản gợi ý ~${sc.targetSec}s)` })
  }
  // ── cảnh thiếu ──
  for (const sc of spec.scenes) if (!edl.scenes.some((s) => s.sceneId === sc.id)) out.push({ severity: 'warn', code: 'scene-missing', sceneId: sc.id, message: `${sc.label} không có trong bản dựng` })
  return out
}

export const blocking = (ps: QaProblem[]): QaProblem[] => ps.filter((x) => x.severity === 'block')
