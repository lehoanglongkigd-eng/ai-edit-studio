/**
 * BÁO CÁO BẢN DỰNG: mỗi cảnh một thẻ (lần quay đã chọn + lần khác, B-roll, chữ, lỗi QA), tóm tắt, chi phí.
 */
import { graphicLabel } from '@shared/brain/graphics'
import type { Edl } from '@shared/brain/edl'
import type { MediaIndex, TakeIndex } from '@shared/brain/media-index'
import type { BrainReport, QaProblem, ReportScene } from '@shared/brain/report'
import type { ScriptSpec } from '@shared/brain/script-spec'
import type { CompileResult } from './compile/compile'

/** Thư mục con của dự án chứa EDL, trí nhớ media, báo cáo */
export const BRAIN_DIR = 'brain'

export interface ReportInput {
  edl: Edl
  spec: ScriptSpec
  index: MediaIndex
  takes: TakeIndex
  compiled: CompileResult
  qa: QaProblem[]
  summary: string
  model?: string
  costUsd: number
  startedAt: Date
  timings: Record<string, number>
  warnings: string[]
  ignored: MediaIndex['ignored']
}

export function buildReport(r: ReportInput): BrainReport {
  const media = new Map(r.index.media.map((m) => [m.id, m]))
  const scenes: ReportScene[] = r.spec.scenes.map((sc) => {
    const es = r.edl.scenes.find((s) => s.sceneId === sc.id)
    const span = r.compiled.scenes.find((s) => s.sceneId === sc.id)
    return {
      sceneId: sc.id,
      label: sc.label,
      status: es?.status ?? 'not_shot',
      startSec: span ? Math.round(span.start / 1e4) / 100 : 0,
      durationSec: span ? Math.round((span.end - span.start) / 1e4) / 100 : 0,
      lines: sc.lines.map((l) => {
        const a = es?.aroll.find((x) => x.lineIds.includes(l.id)) ?? (es?.vo ?? []).find((x) => x.lineIds.includes(l.id))
        const am = a ? media.get(a.src.mediaId) : undefined
        const isVo = Boolean(a && (es?.vo ?? []).includes(a as never))
        const via: 'host' | 'voice' | 'ai' | 'none' = !a ? 'none' : am?.tts ? 'ai' : isVo && am?.role !== 'host' ? 'voice' : 'host'
        const isChosen = (t: { mediaId: string; in: number; out: number }): boolean => Boolean(a && a.src.mediaId === t.mediaId && t.in >= a.src.in - 0.3 && t.out <= a.src.out + 0.3)
        const all = r.takes.lines[l.id] ?? []
        // 4 lần quay tốt nhất + lần đang dùng (nếu nằm ngoài top 4) — để đổi qua lại được
        const shown = all.slice(0, 4)
        const cur = all.find(isChosen)
        if (cur && !shown.includes(cur)) shown.push(cur)
        let marked = false
        return {
          lineId: l.id,
          text: l.text,
          covered: Boolean(a),
          ...(l.delivery ? { delivery: l.delivery } : {}),
          via,
          takes: shown.map((t) => {
            const chosen = !marked && isChosen(t)
            if (chosen) marked = true
            const tm = media.get(t.mediaId)
            const kind = tm?.tts ? ('ai' as const) : t.kind === 'voice' ? ('voice' as const) : ('host' as const)
            return { takeId: t.takeId, mediaName: tm?.name ?? t.mediaId, in: t.in, out: t.out, heard: t.heard, score: t.score, chosen, kind }
          }),
        }
      }),
      brollNames: [...new Set((es?.broll ?? []).map((b) => media.get(b.src.mediaId)?.name ?? b.src.mediaId))],
      graphics: (es?.graphics ?? []).map((g) => graphicLabel(g.graphic)),
      ...(es?.why ? { why: es.why } : {}),
      problems: r.qa.filter((q) => q.sceneId === sc.id),
    }
  })
  const finishedAt = new Date()
  return {
    v: 1,
    by: r.edl.by,
    ...(r.model ? { model: r.model } : {}),
    startedAt: r.startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    durationSec: Math.round((finishedAt.getTime() - r.startedAt.getTime()) / 100) / 10,
    costUsd: r.costUsd,
    summary: r.summary,
    scenes,
    scriptLint: r.spec.lint,
    ignored: r.ignored,
    qa: r.qa.filter((q) => !q.sceneId),
    warnings: r.warnings,
    timings: r.timings,
  }
}
