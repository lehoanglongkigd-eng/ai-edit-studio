/**
 * «EDIT THEO MẪU» — học kiểu edit từ 1–5 clip mẫu và/hoặc câu lệnh:
 *   đo hình (cắt, hoà tan, chớp, màu) → nghe tiếng (nhịp, độ to, lời) → Claude xem khung hình + số đo → ghép thành kiểu edit có `sample`.
 * Có tiến độ từng bước và huỷ được. Không cần Claude vẫn học được nhịp, chuyển cảnh, màu, nhạc (phần chữ cần Claude).
 */
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { TranscriptChunk } from '@shared/brain/media-index'
import type { SampleProgress, SampleRequest, SampleResult } from '@shared/ipc'
import type { SampleSource } from '@shared/schema/sample'
import type { EditingStyle } from '@shared/schema/style'
import { statsFromCutTimes } from '@shared/styles/learn'
import { CancelledError, type FfmpegBins } from '../media/ffmpeg'
import { probeMedia } from '../media/probe'
import { sampleAbout } from './about'
import { analyzeSampleAudio, cutsOnBeat } from './audio'
import { buildSampleStyle, type ClipMeasure } from './build'
import { claudeAnalyzeSample, type ClipFacts, type SampleAnalysis } from './claude'
import { analyzeCuts, frameMeta, hookShotSec, SAMPLE_MAX_SEC, sampleColor } from './measure'
import { scanSampleSfx, sfxRulesFrom, type MeasuredSfxRule } from './sfx-detect'
import { SFX_TRIGGER_LABEL } from '@shared/schema/sample'

export interface SampleDeps {
  bins: FfmpegBins
  base: EditingStyle
  apiKey: string | null
  model?: string
  tmpRoot: string
  /** nghe lời (whisper đã cài) — null = bỏ qua */
  transcribe: ((file: string) => Promise<TranscriptChunk[] | null>) | null
  /** cache kết quả Claude theo khoá (cùng clip + câu lệnh → không tốn phí lần 2) */
  cacheClaude?: <T>(key: string, make: () => Promise<T>) => Promise<T>
  signal?: AbortSignal
  progress?: (p: Omit<SampleProgress, 'runId'>) => void
}

export const MAX_SAMPLE_CLIPS = 5

async function contentHash(path: string): Promise<string> {
  const st = await stat(path)
  return createHash('sha1').update(`${path}|${st.size}|${Math.round(st.mtimeMs)}`).digest('hex').slice(0, 16)
}

export async function analyzeSamples(req: SampleRequest, d: SampleDeps): Promise<SampleResult> {
  const files = req.files.slice(0, MAX_SAMPLE_CLIPS)
  const prompt = req.prompt?.trim() ?? ''
  if (!files.length && !prompt) throw new Error('Thêm ít nhất một clip mẫu hoặc gõ câu lệnh mô tả kiểu edit.')
  if (!files.length && !d.apiKey) throw new Error('Học từ câu lệnh cần kết nối Claude — dán API key ở Cài đặt → AI.')
  const say = (step: SampleProgress['step'], progress: number, message: string): void => d.progress?.({ step, progress, message })
  const check = (): void => {
    if (d.signal?.aborted) throw new CancelledError()
  }
  const warnings: string[] = []
  await mkdir(d.tmpRoot, { recursive: true })
  const tmp = await mkdtemp(join(d.tmpRoot, 'sample-'))
  try {
    const clips: ClipMeasure[] = []
    const sources: SampleSource[] = []
    /** số tiếng động nghe được ở clip đầu tiên */
    let sounds = 0
    for (const [i, f] of files.entries()) {
      check()
      const name = (f.title?.trim() || basename(f.path).replace(/\.[^.]+$/, '')).slice(0, 80)
      const part = (k: number): number => ((i + k / 4) / Math.max(1, files.length)) * 0.45
      say('probe', part(0), 'Đang mở clip')
      const pr = await probeMedia(d.bins, f.path)
      const dur = (pr.meta.duration ?? 0) / 1e6
      if (pr.kind !== 'video' || dur < 1) {
        warnings.push(`«${name}» không phải video (hoặc ngắn hơn 1 giây) — bỏ qua.`)
        continue
      }
      if (dur > SAMPLE_MAX_SEC + 1) warnings.push(`«${name}» dài ${Math.round(dur)}s — chỉ học ${SAMPLE_MAX_SEC} giây đầu.`)
      say('cuts', part(1), 'Đang đo nhịp cắt')
      const cut = analyzeCuts(await frameMeta(d.bins, f.path, d.signal))
      check()
      say('color', part(2), 'Đang đo màu')
      const color = await sampleColor(d.bins, f.path, dur, d.signal)
      check()
      say('audio', part(3), 'Đang nghe nhạc, lời nói, tiếng động')
      const au = pr.meta.hasAudio === false ? null : await analyzeSampleAudio(d.bins, f.path, tmp, d.transcribe, d.signal)
      check()
      const beats = au && (au.features.beatConfidence ?? 0.5) >= 0.25 ? au.features.beats : []
      // SFX nghe được → luật chèn đo từ âm thanh (thời điểm thật)
      let sfx: MeasuredSfxRule[] = []
      if (au) {
        const scan = await scanSampleSfx(d.bins, au.wav, { speech: au.speech, beats: (au.features.beatConfidence ?? 0) >= 0.5 ? au.features.beats : [] }).catch((e) => {
          if (d.signal?.aborted) throw e
          return null
        })
        if (scan && !clips.length) sounds = scan.events.length + scan.risers.length
        if (scan) sfx = sfxRulesFrom(scan, cut.cuts, Math.min(dur, SAMPLE_MAX_SEC), au.features.peak?.start ?? null)
      }
      check()
      const facts: ClipFacts = {
        name,
        path: f.path,
        width: pr.meta.width ?? 0,
        height: pr.meta.height ?? 0,
        durationSec: dur,
        cuts: cut.cuts,
        dissolves: cut.dissolves,
        flashes: cut.flashes,
        medianShotSec: statsFromCutTimes(cut.cuts, Math.min(dur, SAMPLE_MAX_SEC)).medianShotSec ?? null,
        bpm: au && au.features.bpm > 0 ? au.features.bpm : null,
        cutsOnBeat: beats.length ? cutsOnBeat(cut.cuts, beats) : null,
        lufs: au?.lufs ?? null,
        speechRatio: au?.heard ? au.speechRatio : null,
        underVoiceDb: au?.underVoiceDb ?? null,
        ...(sfx.length ? { sfxHeard: sfx.map((r) => `${r.count} lần ${SFX_TRIGGER_LABEL[r.trigger]}${r.trigger === 'cut' ? ` (lệch ${r.offsetSec}s${r.every > 1 ? `, mỗi ${r.every} lần cắt` : ''})` : ''}, âm dài ~${r.durSec}s, ${r.hf >= 0.45 ? 'sáng / chói' : 'trầm / đục'}`).join('; ') } : {}),
      }
      clips.push({
        facts,
        color,
        audio: au
          ? {
              bpm: au.features.bpm,
              beatConfidence: au.features.beatConfidence ?? 0.5,
              energy: au.features.energy,
              brightness: au.features.brightness,
              dropSec: au.features.peak ? au.features.peak.start : null,
              lufs: au.lufs,
              speechRatio: au.speechRatio,
              heard: au.heard,
              underVoiceDb: au.underVoiceDb,
            }
          : null,
        hookShotSec: hookShotSec(cut.cuts, dur),
        sfx,
      })
      const hash = await contentHash(f.path).catch(() => undefined)
      const durationSec = Math.round(dur * 10) / 10
      if (f.link) sources.push({ kind: 'link', ref: f.link, name, durationSec, own: Boolean(f.own), hash, ...(f.own ? { file: f.path } : {}) })
      else sources.push({ kind: 'file', ref: f.path, name, durationSec, own: Boolean(f.own), hash })
    }
    if (files.length && !clips.length) throw new Error(warnings[0] ?? 'Không đọc được clip mẫu nào.')
    if (prompt) sources.push({ kind: 'prompt', ref: prompt, name: 'Câu lệnh', durationSec: 0, own: true })

    // ── Claude xem mẫu ──
    let analysis: SampleAnalysis | null = null
    let costUsd = 0
    if (d.apiKey) {
      check()
      say('claude', 0.45, clips.length ? 'Claude đang xem cách dựng, kiểu chữ, nhạc' : 'Claude đang đọc câu lệnh')
      const key = createHash('sha1')
        // v2 (0.9): thêm vị trí / viền / bóng / nhãn ô chữ; v3 (0.17): thêm dạng video, tên, khung làm bìa; v4 (0.18): dạng chỉ nhạc, tên gọi
        // theo kiểu video — không dùng lại kết quả cũ
        .update(JSON.stringify({ v: 4, model: d.model ?? '', prompt, clips: sources.map((s) => s.hash ?? s.ref) }))
        .digest('hex')
        .slice(0, 24)
      const run = (): Promise<{ analysis: SampleAnalysis; costUsd: number }> =>
        claudeAnalyzeSample({ bins: d.bins, apiKey: d.apiKey!, model: d.model, clips: clips.map((c) => c.facts), prompt, signal: d.signal })
      const r = d.cacheClaude ? await d.cacheClaude(`sample-${key}`, run) : await run()
      analysis = r.analysis
      costUsd = r.costUsd
    } else warnings.push('Chưa kết nối Claude nên mới học được nhịp cắt, chuyển cảnh, màu, độ to nhạc. Kết nối Claude để học cả kiểu chữ và tiếng động.')
    check()
    say('build', 0.95, 'Đang lưu mẫu')
    const name = req.name?.trim() || clips[0]?.facts.name || prompt.split(/[:.,\n]/)[0].trim().slice(0, 40) || 'Mẫu mới'
    const { style, changes } = buildSampleStyle(d.base, { name, prompt, sources, clips, analysis, costUsd, now: new Date().toISOString() })
    say('done', 1, 'Đang lưu mẫu')
    const sum = (k: 'cuts' | 'dissolves' | 'flashes'): number => clips.reduce((a, c) => a + c.facts[k].length, 0)
    const counts = { cuts: sum('cuts'), dissolves: sum('dissolves'), flashes: sum('flashes'), sec: clips.reduce((a, c) => a + Math.min(c.facts.durationSec, SAMPLE_MAX_SEC), 0) }
    const one = clips[0]
    const about = one
      ? sampleAbout({ title: one.facts.name, sec: Math.min(one.facts.durationSec, SAMPLE_MAX_SEC), heard: one.audio ? one.audio.heard : true, speechRatio: one.audio?.speechRatio ?? 0, sounds, see: analysis })
      : undefined
    return { style, changes, usedClaude: Boolean(analysis), costUsd, warnings, counts, ...(about ? { about } : {}) }
  } finally {
    await rm(tmp, { recursive: true, force: true }).catch(() => undefined)
  }
}
