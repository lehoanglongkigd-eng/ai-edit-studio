/**
 * VISUAL PLANNER — dùng chung cho "Dựng toàn bộ" và "Dựng lại một phân cảnh":
 *   chia shot theo nhịp (câu/cụm/BEAT nhạc) → khớp media (từ khoá + mô tả AI thị giác + gợi ý LLM)
 *   → tìm/tạo footage còn thiếu → phủ clip (chọn ĐOẠN ĐẸP trong video dài) → màu/Ken Burns
 *   → chuyển cảnh → B-roll bổ sung.
 */
import { applyLook as lookColor, COLOR_LOOKS } from '@shared/color'
import { seededRandom } from '@shared/ids'
import { normalizeVi } from '@shared/text-vi'
import type { AspectRatio, Asset, ColorAdjust, Directive, Scene, TransitionType, VisualClip } from '@shared/schema/project'
import type { EditingStyle } from '@shared/schema/style'
import type { TimedWord } from '@shared/subtitles'
import { sec } from '@shared/time'
import { assetFromProbe, createImageClip, createVideoClip } from '@shared/timeline/factory'
import { clipEnd } from '@shared/timeline/ops'
import { TRANSITION_CATALOG } from '@shared/timeline/transitions'
import type { ProbeResult } from '@shared/ipc'
import { pickBestWindow, type VideoAnalysis } from '../media/analyze'
import { mapLimit } from '../media/probe'
import { buildQuery, indexAsset, queryCoverage, rankAssets, type Candidate, type IndexedAsset } from './matcher'
import type { FootageRequest, GeneratedFootage, ProviderSet } from './providers/types'

export interface Shot {
  sceneIdx: number
  start: number
  end: number
  pick?: Candidate
  footageKey?: string
  directive?: boolean
  /** media có sẵn gần nhất khi phải tạo AI — dùng nếu hết lượt tạo AI (không mượn cảnh AI của phân cảnh khác / khung tạm) */
  fallback?: Candidate
}

interface FootageJob {
  req: FootageRequest
  sceneIdx: number
  result?: Asset
  /** điểm media có sẵn tốt nhất của shot cần job này (-1: không có) — lượt tạo AI ưu tiên shot không có media thay thế */
  localScore?: number
}

const COLOR_PRESETS: Record<EditingStyle['effects']['colorPreset'], ColorAdjust | undefined> = {
  none: undefined,
  vivid: { brightness: 0.02, contrast: 1.08, saturation: 1.25 },
  warm: { brightness: 0.03, contrast: 1.04, saturation: 1.12 },
  cool: { brightness: 0, contrast: 1.06, saturation: 0.92 },
  mono: { brightness: 0, contrast: 1.1, saturation: 0 },
}

const mediaKindOf = (t: Directive['type']): FootageRequest['kind'] => (t === 'image' ? 'image' : t === 'video' ? 'video' : 'any')

export interface PlannerOptions {
  style: EditingStyle
  scenes: Scene[]
  assets: Asset[]
  aspect: AspectRatio
  width: number
  height: number
  genDir: string
  genEnabled: boolean
  runId: string
  seed: number
  /** phân tích "đoạn đẹp" theo asset id */
  analysis?: Map<string, VideoAnalysis>
  /** mốc beat nhạc trên timeline (µs) — để cắt theo nhịp */
  beats?: number[]
  /** gợi ý media của LLM theo chỉ số phân cảnh */
  suggested?: Map<number, string[]>
  needsFootage?: Map<number, boolean>
  /** LLM quyết định footage AI là video hay ảnh (không có → đoán theo động từ chuyển động) */
  footageKind?: Map<number, 'video' | 'image'>
}

/** Động từ/hiện tượng gợi chuyển động (tiếng Việt bỏ dấu + tiếng Anh) → nên tạo VIDEO thay vì ảnh */
const MOTION_WORDS =
  /\b(chay|bay|di bo|buoc|nhay|mua|boi|lai xe|dap xe|cheo|keo|nau|xao|rot|do nuoc|song vo|song|thac|chay xiet|gio thoi|mua roi|tuyet roi|lua chay|phao hoa|xe co|giao thong|dong nguoi|tap luyen|the thao|da bong|choi|cuoi dua|bieu dien|hat|nhac cong|lam viec|san xuat|lap rap|run|fly|walk|dance|swim|drive|cook|pour|wave|waterfall|traffic|crowd|sport|play|perform)\b/

/** Chọn loại footage cần tạo cho một phân cảnh: LLM quyết định, không có thì đoán theo nội dung */
export function decideFootageKind(text: string, preferVideo: boolean, llm?: 'video' | 'image'): FootageRequest['kind'] {
  if (llm === 'video') return 'video'
  if (llm === 'image') return preferVideo ? 'any' : 'image'
  return MOTION_WORDS.test(normalizeVi(text)) ? 'video' : preferVideo ? 'any' : 'image'
}

export class VisualPlanner {
  readonly usage = new Map<string, number>()
  private readonly cursor = new Map<string, number>()
  private readonly used = new Map<string, [number, number][]>()
  readonly jobs = new Map<string, FootageJob>()
  private readonly variants = new Map<string, number>()
  private readonly rnd: () => number
  private kbFlip = false
  index: IndexedAsset[]

  constructor(private readonly o: PlannerOptions) {
    this.rnd = seededRandom(o.seed)
    // không lấy hình người nói (A-roll) / voice làm B-roll
    this.index = o.assets.filter((a) => a.kind !== 'audio' && a.origin.type !== 'placeholder' && !a.tags.includes('aroll') && !a.tags.includes('voice')).map(indexAsset)
  }

  /** Hình local bất kỳ (ưu tiên video, ít dùng nhất) cho phân cảnh — thay khung tạm khi không tìm/tạo được footage */
  fallbackPick(i: number): Candidate | undefined {
    const sc = this.o.scenes[i]
    const q = buildQuery(sc.narration, sc.visual, sc.keywords)
    const best = rankAssets(q, this.index, { kinds: ['video', 'image'], usage: this.usage, avoidReuse: true, preferVideo: true })
      .map((c) => ({ ...c, score: c.score + (c.asset.kind === 'video' ? 0.05 : 0) - 0.3 * (this.usage.get(c.asset.id) ?? 0) }))
      .sort((a, b) => b.score - a.score)[0]
    if (!best) return undefined
    this.markUsed(best.asset.id)
    return { ...best, score: Math.max(0.3, Math.min(1, best.score)), reason: `B-roll có sẵn (không tìm được footage khớp "${(sc.visual ?? sc.title ?? '').slice(0, 60)}")` }
  }

  /** Đánh dấu media đã dùng (vd ở các phân cảnh khác) để hạn chế lặp */
  markUsed(assetId: string, times = 1): void {
    this.usage.set(assetId, (this.usage.get(assetId) ?? 0) + times)
  }

  private addJob(sceneIdx: number, prompt: string, promptEn: string | undefined, kind: FootageRequest['kind'], durUs: number): string {
    const base = `${kind}|${prompt}`
    const v = (this.variants.get(base) ?? 0) + Math.floor(this.o.seed % 7)
    this.variants.set(base, (this.variants.get(base) ?? 0) + 1)
    const key = `${base}|${v}|${this.jobs.size}`
    this.jobs.set(key, {
      sceneIdx,
      req: {
        prompt,
        promptEn,
        keywords: this.o.scenes[sceneIdx].keywords,
        kind,
        width: this.o.width,
        height: this.o.height,
        aspect: this.o.aspect,
        durationSec: durUs / 1e6,
        outDir: this.o.genDir,
        variant: v,
        stylePrompt: this.o.style.footage.generationStyle,
      },
    })
    return key
  }

  /** Chia một khoảng [S,E) của phân cảnh thành shot & chọn hình cho từng shot */
  planInterval(i: number, S: number, E: number, words: TimedWord[] = [], opts: { directives?: boolean } = {}): Shot[] {
    const sc = this.o.scenes[i]
    const st = this.o.style
    const avg = sec(st.pacing.avgShotSec)
    const minShot = sec(st.pacing.minShotSec)
    const maxShot = sec(st.pacing.maxShotSec)
    const T = E - S
    if (T <= 0) return []
    let n = Math.max(1, Math.round(T / avg))
    n = Math.max(n, Math.ceil(T / maxShot))
    n = Math.min(n, Math.max(1, Math.floor(T / minShot)))
    // điểm cắt ưu tiên: BEAT nhạc (nếu bật) > hết câu/cụm theo mốc từ > ước lượng theo ký tự
    let candidates: number[] = []
    if (st.pacing.beatSync && this.o.beats?.length) {
      candidates = this.o.beats.filter((b) => b > S + minShot * 0.8 && b < E - minShot * 0.8)
    }
    if (!candidates.length) {
      if (words.length) {
        const re = st.pacing.cutOn === 'phrase' ? /[.!?…,;:]$/ : /[.!?…]$/
        for (const w of words) if (re.test(w.text) && w.end > S && w.end < E) candidates.push(w.end)
      } else if (sc.narration && st.pacing.cutOn !== 'even') {
        const re = st.pacing.cutOn === 'phrase' ? /[.!?…,;:]/g : /[.!?…]/g
        let m: RegExpExecArray | null
        while ((m = re.exec(sc.narration)) !== null) candidates.push(S + (T * (m.index + 1)) / sc.narration.length)
      }
    }
    const reach = st.pacing.beatSync && this.o.beats?.length ? avg * 0.5 : avg * 0.35
    const cuts: number[] = []
    for (let k = 1; k < n; k++) {
      const ideal = S + (T * k) / n
      let best = ideal
      let bestD = reach
      for (const c of candidates) {
        const d = Math.abs(c - ideal)
        if (d < bestD) {
          bestD = d
          best = c
        }
      }
      const prev = cuts.length ? cuts[cuts.length - 1] : S
      if (best - prev >= minShot && E - best >= minShot * 0.8) cuts.push(Math.round(best))
    }
    const bounds = [S, ...cuts, E]
    const footageDirectives = opts.directives === false ? [] : sc.directives.filter((d) => d.type === 'footage' || d.type === 'image' || d.type === 'video')
    const q = buildQuery(sc.narration, sc.visual, sc.keywords)
    const shots: Shot[] = []
    const fs = this.o.style.footage
    for (let k = 0; k + 1 < bounds.length; k++) {
      const shot: Shot = { sceneIdx: i, start: bounds[k], end: bounds[k + 1] }
      const len = shot.end - shot.start
      const dir = footageDirectives[k]
      if (dir) {
        shot.directive = true
        const dq = buildQuery(dir.value)
        const local = rankAssets(dq, this.index, { kinds: ['video', 'image'], usage: this.usage, avoidReuse: fs.avoidReuse, preferVideo: fs.preferVideo })[0]
        const li = local ? this.index.find((x) => x.asset.id === local.asset.id) : undefined
        if (local && li && local.score >= Math.max(0.6, fs.minMatchScore) && queryCoverage(dq, li) >= 0.5) shot.pick = local
        else shot.footageKey = this.addJob(i, dir.value, k === 0 ? sc.visualPrompt : undefined, this.o.genEnabled ? mediaKindOf(dir.type) : 'image', len)
      } else {
        const ranked = rankAssets(q, this.index, { kinds: ['video', 'image'], suggested: this.o.suggested?.get(i), usage: this.usage, avoidReuse: fs.avoidReuse, preferVideo: fs.preferVideo })
        const best = ranked[0]
        const llmSaysMissing = this.o.needsFootage?.get(i) === true && !this.o.suggested?.get(i)?.length
        if (best && best.score >= fs.minMatchScore && !llmSaysMissing) shot.pick = best
        else if (this.o.genEnabled) {
          const kind = decideFootageKind(`${sc.visual} ${sc.narration}`, fs.preferVideo, this.o.footageKind?.get(i))
          shot.footageKey = this.addJob(i, sc.visual || sc.narration.slice(0, 140) || sc.title || 'b-roll', sc.visualPrompt, kind, len)
          const job = this.jobs.get(shot.footageKey)!
          if (best && best.score >= fs.minMatchScore * 0.6) shot.fallback = best
          job.localScore = Math.max(job.localScore ?? -1, shot.fallback?.score ?? -1)
        }
        else if (best) shot.pick = best
        else shot.footageKey = this.addJob(i, sc.visual || sc.narration.slice(0, 140) || 'b-roll', undefined, 'image', len)
      }
      if (shot.pick) this.markUsed(shot.pick.asset.id)
      shots.push(shot)
    }
    return shots
  }

  /** Chạy các yêu cầu footage theo chuỗi nguồn (stock → AI → local → khung tạm) */
  async runJobs(
    providers: ProviderSet,
    probe: (p: string) => Promise<ProbeResult>,
    relPath: (p: string) => string,
    hooks: { warn: (m: string) => void; progress: (done: number, total: number, provider?: string) => void; signal?: AbortSignal },
  ): Promise<Asset[]> {
    const created: Asset[] = []
    let done = 0
    // lượt tạo AI (có trần) dành trước cho shot KHÔNG có media thay thế, rồi tới shot có media khớp yếu nhất
    const jobs = [...this.jobs.values()].filter((j) => !j.result).sort((a, b) => (a.localScore ?? -1) - (b.localScore ?? -1))
    await mapLimit(jobs, 2, async (j) => {
      if (hooks.signal?.aborted) throw new Error('Đã huỷ')
      const chain = this.o.genEnabled ? providers.footage : providers.footage.filter((f) => f.source === 'placeholder')
      let got: GeneratedFootage | null = null
      for (const prov of chain) {
        if (!prov.supports(j.req.kind)) continue
        try {
          got = await prov.generate(j.req, hooks.signal)
          if (got) break
        } catch (e) {
          hooks.warn(`Footage (${prov.id}) lỗi: ${(e as Error).message.slice(0, 140)}`)
        }
      }
      if (got) {
        try {
          const pr = await probe(got.path)
          // cùng một file (nguồn AI đã chạm trần → dùng lại cảnh đã tạo) → dùng chung một media
          const same = created.find((a) => a.path === relPath(pr.path))
          if (same) j.result = same
          else {
            const originType = got.provider === 'placeholder' ? 'placeholder' : got.provider === 'pexels' || got.provider === 'pixabay' ? 'stock' : 'generated'
            const asset = assetFromProbe(relPath(pr.path), pr.kind, pr.meta, {
              type: originType,
              provider: got.provider,
              prompt: got.prompt,
              sceneId: this.o.scenes[j.sceneIdx].id,
              sourceUrl: got.sourceUrl,
              license: got.license,
              createdAt: new Date().toISOString(),
            })
            asset.description = j.req.prompt
            created.push(asset)
            j.result = asset
          }
        } catch (e) {
          hooks.warn(`Không đọc được footage tạo ra: ${(e as Error).message.slice(0, 120)}`)
        }
      }
      done++
      hooks.progress(done, jobs.length, got?.provider)
    })
    return created
  }

  /** Phủ khoảng [a,b) bằng asset; video dài → chọn đoạn đẹp; video ngắn → nối media khác */
  fill(asset: Asset, a: number, b: number, meta: { sceneId: string; confidence: number; reason: string; needsReview: boolean }, depth = 0): VisualClip[] {
    const len = b - a
    if (len <= 0) return []
    const ai = { generated: true, runId: this.o.runId, confidence: Math.round(meta.confidence * 100) / 100, reason: meta.reason, needsReview: meta.needsReview }
    if (asset.kind === 'image') return [createImageClip(asset, a, { duration: len, sceneId: meta.sceneId, ai })]
    const D = asset.meta.duration ?? len
    if (D >= len || depth > 3) {
      const room = Math.max(0, D - len)
      let sourceIn: number
      const an = this.o.analysis?.get(asset.id)
      if (an && room > 0) {
        const used = this.used.get(asset.id) ?? []
        sourceIn = Math.round(pickBestWindow(an, len / 1e6, used, room / 1e6) * 1e6)
        this.used.set(asset.id, [...used, [sourceIn / 1e6, (sourceIn + len) / 1e6]])
        ai.reason = `${ai.reason} · đoạn đẹp ${(sourceIn / 1e6).toFixed(1)}s`
      } else {
        const cur = this.cursor.get(asset.id) ?? Math.min(room, Math.round(D * 0.1))
        sourceIn = room > 0 ? cur % (room + 1) : 0
        this.cursor.set(asset.id, sourceIn + len)
      }
      return [createVideoClip(asset, a, { sourceIn, duration: Math.min(len, D), sceneId: meta.sceneId, muted: true, ai })]
    }
    const first = createVideoClip(asset, a, { sourceIn: 0, duration: D, sceneId: meta.sceneId, muted: true, ai })
    const sc = this.o.scenes.find((s) => s.id === meta.sceneId)
    const next = rankAssets(buildQuery(sc?.narration, sc?.visual, sc?.keywords), this.index, {
      kinds: ['video', 'image'],
      usage: new Map([...this.usage, [asset.id, 99]]),
      avoidReuse: true,
      preferVideo: this.o.style.footage.preferVideo,
    })[0]
    return [first, ...this.fill(next?.asset ?? asset, a + D, b, { ...meta, reason: next ? next.reason : meta.reason }, depth + 1)]
  }

  applyLook(c: VisualClip): void {
    const st = this.o.style
    const look = st.effects.colorLook && st.effects.colorLook !== 'none' ? COLOR_LOOKS.find((l) => l.id === st.effects.colorLook) : undefined
    const color = look ? lookColor(look, 0.85) : COLOR_PRESETS[st.effects.colorPreset]
    if (color) c.color = { ...color }
    const want = c.type === 'image' ? st.effects.kenBurnsOnImages : st.effects.kenBurnsOnVideo
    if (!want) return
    const s = st.effects.kenBurnsStrength
    const z = 1 + (c.type === 'image' ? 0.08 + 0.22 * s : 0.04 + 0.1 * s)
    const fx = 0.35 + this.rnd() * 0.3
    const fy = 0.35 + this.rnd() * 0.3
    this.kbFlip = !this.kbFlip
    c.kenBurns = this.kbFlip ? { fromScale: 1, toScale: z, fromX: 0.5, fromY: 0.5, toX: fx, toY: fy } : { fromScale: z, toScale: 1, fromX: fx, fromY: fy, toX: 0.5, toY: 0.5 }
  }

  /** Shot → clip (đã áp màu/Ken Burns) */
  clipsFor(shots: Shot[]): VisualClip[] {
    const out: VisualClip[] = []
    const minScore = this.o.style.footage.minMatchScore
    for (const shot of shots) {
      const sc = this.o.scenes[shot.sceneIdx]
      let clips: VisualClip[] = []
      if (shot.pick) {
        clips = this.fill(shot.pick.asset, shot.start, shot.end, { sceneId: sc.id, confidence: shot.pick.score, reason: shot.pick.reason, needsReview: shot.pick.score < minScore })
      } else if (shot.footageKey) {
        const j = this.jobs.get(shot.footageKey)
        const asset = j?.result
        // hết lượt tạo AI: khung tạm / cảnh AI mượn của phân cảnh khác → media có sẵn gần nhất (nếu có)
        const borrowed = asset && asset.origin.type !== 'local' && 'sceneId' in asset.origin && asset.origin.sceneId && asset.origin.sceneId !== sc.id
        if (shot.fallback && (!asset || asset.origin.type === 'placeholder' || borrowed)) {
          const fb = shot.fallback
          this.markUsed(fb.asset.id)
          clips = this.fill(fb.asset, shot.start, shot.end, { sceneId: sc.id, confidence: fb.score, reason: `${fb.reason} · hết lượt tạo AI → media có sẵn gần nhất`, needsReview: true })
        } else if (asset) {
          const placeholder = asset.origin.type === 'placeholder'
          clips = this.fill(asset, shot.start, shot.end, {
            sceneId: sc.id,
            confidence: placeholder ? 0.1 : 0.7,
            reason: `${placeholder ? 'Khung tạm — cần thay footage' : `Footage ${asset.origin.provider}`}: "${j?.req.prompt.slice(0, 80)}"`,
            needsReview: placeholder,
          })
        }
      }
      for (const c of clips) {
        this.applyLook(c)
        out.push(c)
      }
    }
    return out
  }

  /** Chuyển cảnh theo kiểu edit cho chuỗi clip đã sắp xếp (clip đầu phân cảnh = chuyển giữa phân cảnh) */
  applyTransitions(clips: VisualClip[], prevSceneOf?: (c: VisualClip, k: number) => string | undefined): void {
    const st = this.o.style.transitions
    const trDur = sec(st.durationSec)
    clips.sort((a, b) => a.start - b.start)
    // chọn từ bộ chuyển cảnh của kiểu edit — xen kẽ, không lặp liền kề
    let last: TransitionType | null = null
    const pick = (pool: TransitionType[] | undefined, fallback: TransitionType): TransitionType => {
      const list = (pool ?? []).filter((t) => t !== 'none')
      if (!list.length) return fallback
      const opts = list.length > 1 ? list.filter((t) => t !== last) : list
      return opts[Math.floor(this.rnd() * opts.length) % opts.length]
    }
    for (let k = 0; k < clips.length; k++) {
      const c = clips[k]
      const prevScene = prevSceneOf ? prevSceneOf(c, k) : k > 0 ? clips[k - 1].sceneId : undefined
      if (prevScene === undefined) continue
      const sceneChange = c.sceneId !== prevScene
      const styled = (): TransitionType => (sceneChange ? pick(st.betweenPool, st.betweenScenes) : pick(st.withinPool, st.withinScene))
      // mẫu đo được tỉ lệ cắt thẳng → giữ đúng tỉ lệ đó ở mọi chỗ nối (vd 90% cắt thẳng, 10% hoà tan)
      const type = st.cutShare != null ? (this.rnd() < st.cutShare ? 'none' : styled()) : sceneChange ? styled() : this.rnd() < st.withinProbability ? pick(st.withinPool, st.withinScene) : 'none'
      // chuyển cảnh nhanh (lia, glitch, loé) dùng thời lượng ngắn hơn
      const info = TRANSITION_CATALOG.find((x) => x.type === type)
      const dur = info && info.suggestSec > 0 && info.suggestSec < 0.4 ? Math.min(trDur, sec(info.suggestSec)) : trDur
      if (type !== 'none' && dur > 0 && c.duration > dur * 1.5) {
        c.transitionIn = { type, duration: dur }
        last = type
      } else delete c.transitionIn
    }
  }

  /** B-roll bổ sung định kỳ trong [from, to) */
  broll(main: VisualClip[], from: number, to: number, cap = 12): VisualClip[] {
    const fs = this.o.style.footage
    if (fs.extraBrollEverySec <= 0) return []
    const every = sec(fs.extraBrollEverySec)
    const bd = sec(fs.brollDurationSec)
    const out: VisualClip[] = []
    let extra = 0
    const first = Math.ceil((from + 1) / every) * every
    for (let at = first; at + bd < to - sec(0.5) && extra < cap; at += every) {
      const si = this.o.scenes.findIndex((s) => at >= s.start && at < s.start + s.duration)
      if (si < 0) continue
      const sc = this.o.scenes[si]
      if (at - sc.start < sec(0.8) || sc.start + sc.duration - at < bd) continue
      const underneath = main.find((c) => c.start <= at && clipEnd(c) > at)
      const ranked = rankAssets(buildQuery(sc.narration, sc.visual, sc.keywords), this.index, {
        kinds: ['video', 'image'],
        usage: new Map([...this.usage, ...(underneath ? ([[underneath.assetId, 99]] as [string, number][]) : [])]),
        avoidReuse: true,
        preferVideo: true,
      }).filter((c) => c.score > 0.05 && c.asset.id !== underneath?.assetId)
      const pick = ranked[0]
      if (!pick) continue
      this.markUsed(pick.asset.id)
      for (const c of this.fill(pick.asset, at, at + bd, { sceneId: sc.id, confidence: pick.score, reason: `B-roll: ${pick.reason}`, needsReview: false })) {
        this.applyLook(c)
        c.transitionIn = { type: 'fade', duration: sec(0.25) }
        out.push(c)
      }
      extra++
    }
    return out
  }
}
