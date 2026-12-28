/**
 * (0.17) CẮT LIVESTREAM, phần chạy thật: nghe lướt cả clip → chọn đoạn → nghe kỹ lại đúng những đoạn đó → cân độ to. «Xem trước» và lúc dựng
 * cùng đi qua đây nên chọn ra cùng một thứ; lời đã nghe được nhớ theo file, dựng lại không phải nghe lần nữa.
 */
import type { MediaEntry, TranscriptChunk } from '@shared/brain/media-index'
import { LIVE_TOPIC } from '@shared/templates/form'
import type { PointsParams } from '@shared/templates/job'
import { textSimilarity } from '../../brain/index/asr-guard'
import type { Catalog } from '../catalog'
import type { BrainCache, BrainClaude, SpeechClip, SpeechSeg } from '../editor'
import { FAST_RATE, type CloseListen, type Said } from '../listen'
import { pickMoments, type Moment } from './moments'
import type { PointsScript } from './script'

/** bộ nghe lời nói trên máy */
export interface Listener {
  fast(path: string, durationSec: number, signal: AbortSignal, say: (heardSec: number, leftSec: number) => void): Promise<TranscriptChunk[]>
  close(path: string, clip: SpeechClip, spans: Said[], signal: AbortSignal): Promise<CloseListen>
}

export interface LiveCutDeps {
  ear: Listener
  claude: BrainClaude | null
  cache?: BrainCache
  /** độ to (LUFS) một đoạn của file */
  loudness?(path: string, from: number, to: number, signal: AbortSignal): Promise<number | null>
  signal: AbortSignal
}

/** một video cắt từ livestream, đã sẵn sàng để ghép */
export interface LiveTake {
  moment: Moment
  /** clip có lời dùng trong video */
  speech: MediaEntry[]
  /** trong clip đã có nhạc hay tiếng ồn to gần bằng giọng */
  noisy: boolean
}

const stopped = (s: AbortSignal): void => {
  if (s.aborted) throw new Error('Đã huỷ')
}
const minutes = (sec: number): string => (sec < 90 ? `${Math.round(sec)} giây` : `${Math.round(sec / 60)} phút`)

/** nghe lướt mọi clip có tiếng. `say(phần đã nghe 0..1, câu báo, còn chừng mấy giây)` */
export async function hearClips(cat: Pick<Catalog, 'media' | 'clips'>, d: LiveCutDeps, say: (part: number, message: string, leftSec: number) => void): Promise<{ clips: SpeechClip[]; warnings: string[] }> {
  const vids = cat.media.filter((m) => m.kind === 'video' && m.hasAudio !== false && !cat.clips.find((c) => c.id === m.id)?.unusable)
  if (!vids.length) throw new Error('Source không có video nào có tiếng. Cắt livestream cần clip có người nói.')
  const all = vids.reduce((a, m) => a + (m.durationSec ?? 0), 0) || 1
  const clips: SpeechClip[] = []
  const warnings: string[] = []
  let before = 0
  let pace = FAST_RATE
  for (const [i, m] of vids.entries()) {
    stopped(d.signal)
    const sec = m.durationSec ?? 0
    const tell = (heard: number, left: number): void => {
      if (sec - heard > 1) pace = left / (sec - heard)
      const done = before + heard
      say(done / all, `Đang nghe clip${vids.length > 1 ? ` ${i + 1} trên ${vids.length}` : ''}${done < 1 ? `, dài ${minutes(all)}` : `: ${minutes(done)} trên ${minutes(all)}`}`, left + (all - before - sec) * pace)
    }
    tell(0, sec * pace)
    try {
      const transcript = await d.ear.fast(m.path, sec, d.signal, tell)
      const c = cat.clips.find((x) => x.id === m.id)
      if (transcript.length) clips.push({ id: m.id, name: m.name, durationSec: sec, order: c?.order ?? i, transcript })
    } catch (e) {
      if (d.signal.aborted) throw e
      warnings.push(`Không nghe được lời trong «${m.name}»: ${(e as Error).message.split('\n')[0].slice(0, 120)}`)
    }
    before += sec
  }
  return { clips, warnings }
}

/** Claude đã sửa chữ theo lời nghe lướt; nghe kỹ ra lời khác thì vẫn dùng bản sửa, trừ khi hai bên khác hẳn hay lệch con số (hàm thuần) */
export function keepFix(said: string, shown: string | undefined): string | undefined {
  if (!shown || shown === said) return undefined
  // «1 triệu 3,99» với «1 triệu 399» là một
  const nums = (s: string): string => (s.match(/\d[\d.,]*/g) ?? []).map((x) => x.replace(/[.,]/g, '')).sort().join(',')
  const [a, b] = [said.split(' ').length, shown.split(' ').length]
  if (b / a < 0.7 || b / a > 1.4 || textSimilarity(said, shown) < 0.5) return undefined
  return nums(said) && nums(shown) && nums(said) !== nums(shown) ? undefined : shown
}

/**
 * Hệ số âm lượng từng đoạn (hàm thuần): đưa cả video về `target` LUFS, chỗ nói nhỏ nâng thêm một nửa phần chênh. San bằng hết thì tiếng nền
 * nhảy to nhảy nhỏ ở mỗi chỗ cắt.
 */
export function levelGains(parts: { sec: number; lufs: number | null }[], target = -16): (number | undefined)[] {
  const heard = parts.filter((p): p is { sec: number; lufs: number } => p.lufs !== null && Number.isFinite(p.lufs) && p.lufs > -50)
  if (!heard.length) return parts.map(() => undefined)
  const mean = 10 * Math.log10(heard.reduce((a, p) => a + p.sec * 10 ** (p.lufs / 10), 0) / heard.reduce((a, p) => a + p.sec, 0))
  return parts.map((p) => {
    const own = p.lufs !== null && Number.isFinite(p.lufs) && p.lufs > -50 ? Math.max(-4, Math.min(4, (mean - p.lufs) / 2)) : 0
    return Math.round(Math.min(2.5, Math.max(0.25, 10 ** ((target - mean + own) / 20))) * 100) / 100
  })
}

/** nghe kỹ lại các đoạn đã chọn, căn mép cắt, cân độ to */
async function polish(moments: Moment[], clips: SpeechClip[], cat: Pick<Catalog, 'media'>, d: LiveCutDeps, say: (part: number, message: string, leftSec: number) => void): Promise<{ takes: LiveTake[]; warnings: string[] }> {
  const warnings: string[] = []
  const entry = new Map(cat.media.map((m) => [m.id, m]))
  const next = new Map<string, MediaEntry>()
  const noisy = new Set<string>()
  const segs = moments.map((m) => m.segments.map((s): SpeechSeg => ({ ...s })))
  const used = clips.filter((c) => segs.some((list) => list.some((s) => s.clipId === c.id)))
  // nghe kỹ mất chừng đúng bằng độ dài các đoạn, cộng ba giây nới hai đầu mỗi đoạn
  const long = (c: SpeechClip): number => segs.flat().reduce((a, s) => a + (s.clipId === c.id ? s.out - s.in + 3 : 0), 0)
  for (const [i, c] of used.entries()) {
    stopped(d.signal)
    say(i / used.length, `Đang nghe kỹ lại ${moments.length > 1 ? 'các đoạn' : 'đoạn'} đã chọn${used.length > 1 ? `, clip ${i + 1} trên ${used.length}` : ''}`, used.slice(i).reduce((a, x) => a + long(x), 0))
    const m = entry.get(c.id)!
    const mine = segs.flat().filter((s) => s.clipId === c.id)
    let transcript = c.transcript
    try {
      const r = await d.ear.close(m.path, c, mine.map((s) => ({ in: s.in, out: s.out, text: s.text })), d.signal)
      transcript = r.transcript
      if (r.over !== null && r.over < 16) noisy.add(c.id)
      mine.forEach((s, k) => {
        const x = r.spans[k]
        const shown = keepFix(x.text, s.shown)
        Object.assign(s, { in: x.in, out: x.out, text: x.text, shown })
      })
    } catch (e) {
      if (d.signal.aborted) throw e
      warnings.push(`Chưa nghe kỹ lại được «${c.name}» (${(e as Error).message.split('\n')[0].slice(0, 100)}), nên phụ đề của clip này có thể lệch chừng nửa giây.`)
    }
    next.set(c.id, { ...m, role: 'host', transcript })
  }
  for (const list of segs) {
    if (!d.loudness) break
    const parts: { sec: number; lufs: number | null }[] = []
    for (const s of list) {
      stopped(d.signal)
      parts.push({ sec: s.out - s.in, lufs: await d.loudness(entry.get(s.clipId)!.path, s.in, s.out, d.signal).catch(() => null) })
    }
    levelGains(parts).forEach((g, k) => g && (list[k].gain = g))
  }
  const takes = moments.map((m, i): LiveTake => {
    const ids = [...new Set(segs[i].map((s) => s.clipId))]
    return {
      moment: { ...m, segments: segs[i], sec: Math.round(segs[i].reduce((a, s) => a + s.out - s.in, 0) * 100) / 100 },
      speech: ids.map((id) => next.get(id)!),
      noisy: ids.some((id) => noisy.has(id)),
    }
  })
  return { takes, warnings }
}

const saidIn = (s: SpeechSeg): string => (s.shown || s.text).trim()

/** đoạn đã chọn → cùng dạng với kịch bản để xem trước, đặt tên dự án, chọn nhạc (hàm thuần) */
export const liveScript = (m: Moment, own?: string): PointsScript => ({
  about: m.about,
  hook: saidIn(m.segments[0]),
  hookTitle: own?.trim() || m.headline,
  ...(m.kicker ? { kicker: m.kicker } : {}),
  headline: own?.trim() || m.headline,
  hookClip: m.segments[0].clipId,
  hookAt: m.segments[0].in,
  points: m.segments.slice(1).map((s) => ({ title: '', say: saidIn(s), clipIds: [s.clipId] })),
  ending: '',
  by: m.by === 'claude' ? 'claude' : 'user',
  sec: m.sec,
  warnings: [],
})

export interface LiveCut {
  takes: LiveTake[]
  scripts: PointsScript[]
  warnings: string[]
}

/**
 * `quick` = chỉ xem trước: bỏ bước nghe kỹ lại. Báo theo hai chặng: nghe hết clip (`hear`, kèm số giây còn lại) rồi chọn đoạn (`pick`)
 */
export async function cutLive(
  cat: Catalog,
  p: PointsParams,
  count: number,
  d: LiveCutDeps & { guide?: string[]; quick?: boolean },
  say: { hear(part: number, message: string, leftSec: number): void; pick(part: number, message: string, leftSec?: number): void },
): Promise<LiveCut> {
  const heard = await hearClips(cat, d, say.hear)
  say.pick(0, d.claude ? 'Claude đang đọc lời và chọn đoạn hay' : 'Đang chọn đoạn nói liền mạch')
  const picked = await pickMoments(
    { topic: p.topic === LIVE_TOPIC ? '' : p.topic, ...(p.topics?.length ? { topics: p.topics } : {}), ...(p.notes ? { notes: p.notes } : {}), ...(d.guide?.length ? { guide: d.guide } : {}), sec: p.durationSec, count, clips: heard.clips },
    { claude: d.claude, ...(d.cache ? { cache: d.cache } : {}), signal: d.signal, say: (at, of) => of > 1 && say.pick((0.6 * at) / of, `Claude đang đọc lời, phần ${at + 1} trên ${of}`) },
  )
  const warnings = [...heard.warnings, ...picked.warnings]
  const own = count === 1 ? p.hookTitle : undefined
  if (d.quick) return { takes: [], scripts: picked.moments.map((m) => liveScript(m, own)), warnings }
  const done = await polish(picked.moments, heard.clips, cat, d, (x, m, left) => say.pick(0.6 + 0.4 * x, m, left))
  return { takes: done.takes, scripts: done.takes.map((x) => liveScript(x.moment, own)), warnings: [...warnings, ...done.warnings] }
}
