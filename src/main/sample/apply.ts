/**
 * ÁP MẪU lên dự án vừa dựng (sau Director / Montage / Bộ não), cho những phần kiểu edit chưa tự diễn tả được:
 *  - hiệu ứng chữ vào / ra + thời lượng đúng như mẫu (phụ đề, tít, chú thích) — chỉ chữ do AI tạo, giữ chữ bạn tự thêm;
 *    có Brand kit thì phông / màu của brand vẫn thắng (ở đây chỉ đổi chuyển động);
 *  - khớp màu cả bài về tông của mẫu (thống kê màu đã lưu — không cần clip mẫu còn trên máy).
 *  - nhạc theo lựa chọn ở màn xem lại (bài miễn phí giống mẫu / kho của bạn / âm gốc): thay nhạc AI chọn, canh đoạn
 *    bùng nổ đúng giây như trong mẫu (dời theo số nguyên nhịp để không lệch nhịp cắt);
 *  - SFX theo luật của mẫu (mỗi lần cắt, tít hiện, có số / giá, trước đoạn bùng nổ…) — thay SFX do AI chèn, giữ SFX
 *    bạn tự thêm, cách nhau ≥ 0,25 s.
 * Số chữ mỗi lần hiện phụ đề + thời lượng chuyển cảnh đã áp ngay lúc dựng (qua kiểu edit).
 */
import type { ProbeResult } from '@shared/ipc'
import { ASPECT_PRESETS } from '@shared/aspect'
import { pickTextY, textBlockHeight } from '@shared/eye'
import { commonSafe, subtitleSafeBottom } from '@shared/safe-zones'
import type { AspectRatio, Asset, AudioClip, Project, TextClip, TextStyle, Track } from '@shared/schema/project'
import type { SampleProfile, SampleText, SfxRef, SfxRule, SfxTrigger } from '@shared/schema/sample'
import type { EditingStyle } from '@shared/schema/style'
import { assetFromProbe, createAudioClip, createTextClip, createTrack } from '@shared/timeline/factory'
import { placeClip, projectGrade, setProjectGrade } from '@shared/timeline/ops'
import { existsSync } from 'node:fs'
import { matchProjectToStats } from '../brain/compile/grade'
import type { FfmpegBins } from '../media/ffmpeg'

const US = 1_000_000
const ROLE_OF: Record<TextClip['kind'], SampleText['role'] | null> = { subtitle: 'subtitle', title: 'title', caption: 'caption', 'lower-third': 'caption' }

/** Chỉ số các từ có chữ số (giá, ngày, phần trăm…) — cùng cách tách từ với lúc vẽ chữ (/\S+/) */
export const keywordWords = (text: string): number[] => (text.match(/\S+/g) ?? []).flatMap((w, i) => (/\d/.test(w) ? [i] : []))

/** Đổi hiệu ứng chữ theo mẫu (hàm thuần) → số clip đã đổi */
export function applySampleTextMotion(project: Project, sample: SampleProfile): number {
  const byRole = new Map(sample.texts.map((t) => [t.role, t]))
  let n = 0
  for (const tr of project.tracks)
    for (const c of tr.clips) {
      if (c.type !== 'text' || !c.ai?.generated) continue
      const role = ROLE_OF[c.kind]
      const t = (role && byRole.get(role)) ?? (role === 'caption' ? byRole.get('title') : undefined)
      if (!t) continue
      // hiệu ứng không dài quá ~40% thời lượng chữ (chữ ngắn 2–3 từ vẫn kịp đọc)
      const cap = Math.max(0.05 * US, Math.round(c.duration * 0.4))
      const inDur = Math.min(cap, Math.round(t.animInSec * US))
      const outDur = Math.min(cap, Math.round(t.animOutSec * US))
      if (t.animIn !== 'none' && inDur > 0) c.animationIn = { type: t.animIn, duration: inDur }
      else delete c.animationIn
      // mẫu tô màu từ khoá: số / giá / ngày trong chữ đổi màu (không có số → để nguyên, không đoán bừa)
      const em = t.highlight === 'keywords' ? t.style.emphasis : undefined
      if (em && !c.style.emphasis?.words.length) {
        const words = keywordWords(c.text)
        if (words.length) c.style = { ...c.style, emphasis: { words, color: em.color } }
        else if (c.style.emphasis) c.style = { ...c.style, emphasis: undefined }
      }
      if (t.animOut !== 'none' && outDur > 0) c.animationOut = { type: t.animOut, duration: outDur }
      else delete c.animationOut
      n++
    }
  return n
}

/** Nhạc đã chọn theo mẫu (chuẩn bị trước khi dựng) */
export interface SampleMusicPick {
  path: string
  title: string
  note: string
  /** giây đoạn bùng nổ trong bài + nhịp (để canh) */
  dropSec?: number
  bpm?: number
}

export interface ApplySampleDeps {
  bins: FfmpegBins
  signal?: AbortSignal
  /** false = bỏ khớp màu (vd đã khớp theo clip mẫu thật trong thư mục dự án) */
  color?: boolean
  probe?: (path: string) => Promise<ProbeResult>
  /** file SFX có sẵn theo id (tự tạo bằng FFmpeg) */
  sfx?: (id: string) => Promise<string>
  music?: SampleMusicPick | null
  runId?: string
}

const projectEnd = (p: Project): number => Math.max(0, ...p.tracks.filter((t) => t.role === 'main' || t.role === 'voice').flatMap((t) => t.clips.map((c) => c.start + c.duration)))

async function assetFor(project: Project, path: string, kind: 'music' | 'sfx', name: string, d: ApplySampleDeps, license?: string): Promise<Asset | null> {
  const have = project.assets.find((a) => a.path === path)
  if (have) return have
  if (!d.probe || !existsSync(path)) return null
  const pr = await d.probe(path)
  const a = assetFromProbe(pr.path, 'audio', { ...pr.meta, hasVideo: false }, { type: 'generated', provider: 'nsv-sample', license: license ?? (kind === 'sfx' ? 'SFX' : 'Nhạc'), createdAt: new Date().toISOString() }, { tags: [kind], name })
  project.assets.push(a)
  return a
}

/**
 * Điểm vào bài nhạc để đoạn bùng nổ rơi đúng giây như trong mẫu; dời theo số nguyên nhịp (giữ lưới nhịp).
 * Hàm thuần — giây.
 */
export function musicInPoint(trackDropSec: number | undefined, sampleDropSec: number | undefined, bpm: number | undefined, trackSec: number): number {
  if (trackDropSec == null || sampleDropSec == null) return 0
  let x = trackDropSec - sampleDropSec
  if (bpm && bpm > 0) {
    const beat = 60 / bpm
    x = Math.round(x / beat) * beat
  }
  return x > 0 && x < trackSec - 8 ? Math.round(x * 1000) / 1000 : 0
}

/** Thay nhạc AI chọn bằng nhạc theo mẫu (giữ nhạc bạn tự thêm). Bài đã đúng → giữ nguyên (không phá nhịp cắt). */
export async function applySampleMusic(project: Project, style: EditingStyle, pick: SampleMusicPick, d: ApplySampleDeps): Promise<boolean> {
  const tracks = project.tracks.filter((t) => t.role === 'music')
  const aiClips = tracks.flatMap((t) => t.clips.filter((c) => c.ai?.generated))
  const byId = new Map(project.assets.map((a) => [a.id, a]))
  if (tracks.some((t) => t.clips.some((c) => !c.ai?.generated))) return false // bạn đã tự đặt nhạc
  const asset = await assetFor(project, pick.path, 'music', pick.title, d)
  if (!asset) return false
  const total = projectEnd(project)
  if (total <= 0) return false
  const trackUs = asset.meta.duration ?? 0
  if (trackUs < 1_000_000) return false
  const inSec = musicInPoint(pick.dropSec, style.sample?.music?.dropSec, pick.bpm, trackUs / US)
  // bài đã đúng VÀ đã vào bài đúng điểm (montage cắt theo nhịp từ điểm này) → giữ nguyên, không phá nhịp cắt.
  // Director đặt bài từ giây 0 → đặt lại để đoạn bùng nổ rơi đúng giây như mẫu
  const first = [...aiClips].sort((a, b) => a.start - b.start)[0]
  if (aiClips.length && aiClips.every((c) => c.type === 'audio' && byId.get(c.assetId)?.path === pick.path) && first?.type === 'audio' && Math.abs(first.sourceIn - Math.round(inSec * US)) < 60_000)
    return false
  let track = tracks[0]
  if (!track) {
    track = createTrack('audio', 'music')
    project.tracks.push(track)
  }
  track.clips = track.clips.filter((c) => !c.ai?.generated)
  const m = style.audio.music
  const segs: { start: number; sourceIn: number; duration: number }[] = []
  let t = 0
  let src = Math.round(inSec * US)
  while (t < total) {
    const dur = Math.min(trackUs - src, total - t)
    if (dur < 500_000 && segs.length) break
    segs.push({ start: t, sourceIn: src, duration: dur })
    t += dur
    src = 0
  }
  segs.forEach((g, k) => {
    track.clips.push(
      createAudioClip(asset, g.start, {
        duration: g.duration,
        sourceIn: g.sourceIn,
        volume: m.volume,
        fadeIn: k === 0 ? Math.round(m.fadeInSec * US) : 400_000,
        fadeOut: k === segs.length - 1 ? Math.round(m.fadeOutSec * US) : 400_000,
        name: segs.length > 1 ? `${pick.title} (lặp ${k + 1})` : pick.title,
        ai: { generated: true, runId: d.runId ?? 'sample', reason: `Nhạc theo mẫu: ${pick.note}` },
      }),
    )
  })
  return true
}

const NUMBER_RE = /\d|\b(k|tr|triệu|nghìn|ngàn|đồng|vnđ|%)\b|₫|\$/i

/** Mốc thời gian (µs) cho từng loại luật SFX trên dự án đã dựng (hàm thuần) */
export function sfxAnchors(project: Project, trigger: SfxTrigger, sample: SampleProfile, musicDropUs?: number): number[] {
  const total = projectEnd(project)
  const texts = project.tracks.flatMap((t) => t.clips).filter((c): c is TextClip => c.type === 'text')
  const uniq = (xs: number[]): number[] => [...xs].sort((a, b) => a - b).filter((x, i, all) => i === 0 || x - all[i - 1] > 100_000)
  switch (trigger) {
    case 'cut':
      return uniq(project.tracks.filter((t) => t.role === 'main').flatMap((t) => t.clips.map((c) => c.start)).filter((x) => x > 50_000 && x < total - 50_000))
    case 'title-in':
    case 'emphasis':
      return uniq(texts.filter((c) => c.kind === 'title' || c.kind === 'lower-third').map((c) => c.start))
    case 'subtitle-in':
      return uniq(texts.filter((c) => c.kind === 'subtitle').map((c) => c.start))
    case 'number':
      return uniq(texts.filter((c) => c.kind !== 'subtitle' && NUMBER_RE.test(c.text)).map((c) => c.start))
    case 'video-start':
      return [0]
    case 'end':
      return total > 0 ? [total] : []
    case 'drop':
    case 'before-drop': {
      const at = musicDropUs ?? (sample.music?.dropSec != null ? Math.round(sample.music.dropSec * US) : undefined)
      return at != null && at > 0 && at < total ? [at] : []
    }
    case 'beat': {
      // theo nhịp nhạc của mẫu: lưới phách canh theo đoạn bùng nổ (nếu biết), từ giây 0 → hết video
      const bpm = sample.music?.bpm ?? 0
      if (!(bpm >= 40 && bpm <= 240)) return []
      const step = Math.round((60 / bpm) * US)
      const ref = musicDropUs ?? 0
      const out: number[] = []
      for (let t = ((ref % step) + step) % step; t < total - 50_000 && out.length < 2000; t += step) if (t > 50_000) out.push(t)
      return out
    }
    default:
      return []
  }
}

/** Đặt SFX theo luật của mẫu → số SFX đã chèn */
export async function applySampleSfx(project: Project, sample: SampleProfile, d: ApplySampleDeps, musicDropUs?: number): Promise<number> {
  const rules = (sample.sfx?.rules ?? []).filter((r) => r.enabled)
  if (!rules.length || !d.probe) return 0
  const total = projectEnd(project)
  const fileOf = async (ref: SfxRef): Promise<{ path: string; name: string; license?: string } | null> => {
    if (ref.path && existsSync(ref.path)) return { path: ref.path, name: ref.name, license: ref.license }
    const id = ref.kind === 'builtin' ? ref.id : ref.fallbackId
    if (!id || !d.sfx) return null
    return { path: await d.sfx(id), name: ref.kind === 'builtin' ? ref.name : id, license: 'SFX dựng sẵn của NSV Edit' }
  }
  const placed: { at: number; rule: SfxRule; asset: Asset }[] = []
  for (const rule of rules) {
    const f = await fileOf(rule.sfx).catch(() => null)
    if (!f) continue
    const asset = await assetFor(project, f.path, 'sfx', `SFX · ${f.name}`, d, f.license)
    if (!asset) continue
    const anchors = sfxAnchors(project, rule.trigger, sample, musicDropUs)
    anchors.forEach((a, i) => {
      if (i % rule.every) return
      const at = Math.round(a + rule.offsetSec * US)
      if (at < 0 || at > total - 50_000) return
      placed.push({ at, rule, asset })
    })
  }
  if (!placed.length) return 0
  // thay SFX do AI chèn, giữ SFX bạn tự thêm
  let track: Track | undefined = project.tracks.find((t) => t.role === 'sfx')
  for (const t of project.tracks) if (t.role === 'sfx') t.clips = t.clips.filter((c) => !c.ai?.generated)
  if (!track) {
    track = createTrack('audio', 'sfx')
    const mi = project.tracks.findIndex((t) => t.role === 'music')
    project.tracks.splice(mi >= 0 ? mi : project.tracks.length, 0, track)
  }
  const kept = project.tracks.flatMap((t) => (t.role === 'sfx' ? t.clips.map((c) => c.start) : []))
  const out: AudioClip[] = []
  for (const p of placed.sort((x, y) => x.at - y.at)) {
    if ([...kept, ...out.map((c) => c.start)].some((t) => Math.abs(t - p.at) < 250_000)) continue
    const dur = Math.min(p.asset.meta.duration ?? 1_000_000, Math.max(100_000, total - p.at))
    out.push(createAudioClip(p.asset, p.at, { duration: dur, volume: Math.round(10 ** (p.rule.gainDb / 20) * 100) / 100, ai: { generated: true, runId: d.runId ?? 'sample', reason: `SFX theo mẫu: ${p.rule.label}` } }))
  }
  // SFX dài (riser…) vướng SFX kế tiếp → sang track SFX khác (không đè nhau trên cùng track)
  for (const c of out) placeClip(project, c, track.id)
  return out.length
}

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v))
const r4 = (v: number): number => Math.round(v * 10000) / 10000

/** chiều cao khối chữ (tỉ lệ khung) kể cả đệm khối nền */
function blockH(text: string, st: TextStyle, ar: AspectRatio): number {
  const H = ar === '9:16' ? 1920 : 1080
  const k = Math.min(ar === '9:16' ? 1080 : 1920, H) / 1080
  return textBlockHeight(st.uppercase ? text.toUpperCase() : text, st.fontSize, st.lineHeight, st.maxWidth, ar) + (st.background ? (2 * st.background.padding * k) / H : 0)
}

/** kéo tâm dọc vào vùng an toàn chung của các nền tảng (phụ đề: đáy không quá mép an toàn thấp nhất) — hàm thuần */
export function safeY(y: number, h: number, ar: AspectRatio, subtitle = false): number {
  const s = commonSafe(ar)
  const top = s.y + h / 2
  const bottom = (subtitle ? subtitleSafeBottom(ar) - 0.012 : s.y + s.h) - h / 2
  return r4(bottom <= top ? (s.y + s.y + s.h) / 2 : clamp(y, top, bottom))
}

export interface SampleLayoutResult {
  /** số chữ đã chép kiểu + vị trí */
  styled: number
  /** số nhãn (kicker) đã thêm */
  kickers: number
  /** có box giữ suốt video */
  pinned: boolean
}

/**
 * CHÉP Y CHANG Ô CHỮ (0.9, chỉ mẫu có số đo vị trí): chữ do AI tạo lấy đúng kiểu (phông, màu, khối nền, viền, bóng lệch),
 * vị trí, nhãn dính trên box và cách giữ (box suốt video) của ô chữ tương ứng trong mẫu — kéo vào vùng an toàn.
 * Brand kit KHÔNG đè (chế độ y chang). Chữ bạn tự thêm giữ nguyên. Hàm thuần.
 */
export function applySampleLayout(project: Project, sample: SampleProfile, ar: AspectRatio, opts: { kickerText?: string; runId?: string; parts?: SamplePart[] } = {}): SampleLayoutResult {
  const out: SampleLayoutResult = { styled: 0, kickers: 0, pinned: false }
  const laid = sample.texts.filter((t) => t.layout)
  if (!laid.length) return out
  const total = projectEnd(project)
  const texts = project.tracks.flatMap((tr) => tr.clips.filter((c): c is TextClip => c.type === 'text' && Boolean(c.ai?.generated)))
  const sceneIdx = new Map(project.scenes.map((s, i) => [s.id, i]))
  const parts = opts.parts?.length === project.scenes.length ? opts.parts : undefined
  const chosen = new Map<TextClip, SampleText | undefined>()
  const slotOf = (c: TextClip): SampleText | undefined => {
    if (!chosen.has(c)) chosen.set(c, pickSlot(c, laid, partOf(c, sceneIdx, parts)))
    return chosen.get(c)
  }
  const kickers: TextClip[] = []
  const firstOf = new Map<SampleText, TextClip>()
  for (const c of [...texts].sort((a, b) => a.start - b.start)) {
    const t = slotOf(c)
    if (!t?.layout) continue
    if (!firstOf.has(t)) firstOf.set(t, c)
    const keep = { emphasis: c.style.emphasis?.words.length ? c.style.emphasis : undefined }
    c.style = { ...structuredClone(t.style), ...(keep.emphasis ? { emphasis: keep.emphasis } : {}) }
    if (!c.style.emphasis) delete c.style.emphasis
    if (c.kind !== 'subtitle') fitLines(c, t, ar)
    const h = blockH(c.text, c.style, ar)
    c.transform = { ...c.transform, x: r4(clamp(t.layout.x, 0.1, 0.9)), y: safeY(t.layout.y, h, ar, c.kind === 'subtitle') }
    out.styled++
  }
  // box giữ suốt video: chữ đầu tiên của ô đó kéo tới hết video; chữ cùng ô xuất hiện sau đó dời sang nửa kia khung
  for (const [t, c] of firstOf) {
    if (t.timing !== 'video' || c.kind === 'subtitle') continue
    c.duration = Math.max(c.duration, total - c.start)
    out.pinned = true
    for (const o of texts) {
      if (o === c || slotOf(o) !== t || o.start >= c.start + c.duration) continue
      const h = blockH(o.text, o.style, ar)
      o.transform = { ...o.transform, y: safeY(t.layout!.y < 0.5 ? 0.66 : 0.24, h, ar) }
    }
  }
  // chữ khác hiện cùng lúc với phụ đề mà đè lên dải phụ đề → dời sang chỗ trống gần nhất (phụ đề giữ chỗ, vì chạy suốt lời đọc)
  const subs = texts.filter((c) => c.kind === 'subtitle' && slotOf(c))
  for (const c of texts) {
    if (c.kind === 'subtitle' || !slotOf(c) || !subs.length) continue
    const avoid = subs
      .filter((s) => s.start < c.start + c.duration && c.start < s.start + s.duration)
      .map((s) => {
        const sh = blockH(s.text, s.style, ar)
        return { y0: s.transform.y - sh / 2, y1: s.transform.y + sh / 2 }
      })
    if (!avoid.length) continue
    const h = blockH(c.text, c.style, ar)
    if (!avoid.some((a) => c.transform.y - h / 2 < a.y1 && a.y0 < c.transform.y + h / 2)) continue
    // chỉ tìm trong vùng an toàn (tìm ngoài rồi kéo vào lại sẽ rơi đúng chỗ đè cũ — vd dời xuống dưới phụ đề rồi bị kéo lên)
    const s = commonSafe(ar)
    c.transform = { ...c.transform, y: safeY(pickTextY(c.transform.y, h, avoid, 0.015, { lo: s.y + h / 2, hi: s.y + s.h - h / 2 }), h, ar) }
  }
  // nhãn dính trên box (vd «CHẤN ĐỘNG»): mỗi chữ của ô có nhãn trong mẫu; chữ đầu dùng nhãn Claude viết theo chủ đề
  for (const [t, first] of firstOf) {
    if (!t.kicker || first.kind === 'subtitle') continue
    for (const c of texts) {
      if (slotOf(c) !== t) continue
      const label = (c === first && opts.kickerText?.trim()) || t.kicker.text
      if (!label) continue
      const st = structuredClone(t.kicker.style)
      const kh = blockH(label, st, ar)
      const h = blockH(c.text, c.style, ar)
      const k = createTextClip(label.slice(0, 40), c.start, {
        kind: 'caption',
        duration: c.duration,
        style: st,
        ai: { generated: true, runId: opts.runId ?? 'sample', reason: 'Nhãn trên box theo mẫu' },
        ...(c.sceneId ? { sceneId: c.sceneId } : {}),
      })
      // nhãn đè lên mép trên box ~30% chiều cao nhãn (như mẫu tin tức)
      k.transform = { ...k.transform, x: c.transform.x, y: r4(Math.max(commonSafe(ar).y + kh / 2, c.transform.y - h / 2 - kh * 0.2)) }
      if (c.animationIn) k.animationIn = { ...c.animationIn }
      kickers.push(k)
    }
  }
  if (kickers.length) {
    const track = createTrack('text', 'title', 'Nhãn theo mẫu')
    track.clips = kickers
    // nhãn vẽ TRÊN box: track đứng sau track chữ cuối cùng (track sau vẽ đè lên)
    const last = project.tracks.reduce((k, tr, i) => (tr.type === 'text' ? i : k), -1)
    project.tracks.splice(last + 1, 0, track)
    out.kickers = kickers.length
  }
  return out
}

/** phần của video mà một đoạn (phân cảnh) thuộc về — theo kịch bản «mẫu + chủ đề» */
export type SamplePart = 'hook' | 'body' | 'cta'

/** đoạn chứa chữ → hook / thân / kết; không biết đoạn thì chữ trong giây đầu là hook */
function partOf(c: TextClip, sceneIdx: Map<string, number>, parts: SamplePart[] | undefined): SamplePart {
  const i = c.sceneId ? sceneIdx.get(c.sceneId) : undefined
  if (i != null && parts) return parts[i]
  return i === 0 || (i == null && c.start < 1_000_000) ? 'hook' : 'body'
}

const wordCount = (s: string): number => (s.match(/\S+/g) ?? []).length

/**
 * Ô chữ của mẫu cho một chữ AI (hàm thuần): phụ đề → ô phụ đề; chữ khác → ô cùng thời điểm (hook: ô đầu video / giữ suốt video,
 * thân: ô mỗi đoạn, kết: ô cuối video), trong đó chọn ô có sức chứa (dòng × chữ) gần số chữ nhất, ưu tiên cùng vai trò.
 * Mẫu có 2 ô tít (tít hook to ở trên + ô giá nhỏ) → tít hook vào ô hook, không dồn hết vào một ô.
 */
export function pickSlot(c: TextClip, slots: SampleText[], part: SamplePart): SampleText | undefined {
  const role = ROLE_OF[c.kind]
  if (role === 'subtitle') return slots.find((t) => t.role === 'subtitle')
  const pool = slots.filter((t) => t.role !== 'subtitle')
  if (!pool.length) return undefined
  const timing = (t: SampleText): string => t.timing ?? 'scene'
  const want = part === 'hook' ? ['hook', 'video'] : part === 'cta' ? ['end'] : ['scene']
  let cands = pool.filter((t) => want.includes(timing(t)))
  if (!cands.length && part === 'cta') cands = pool.filter((t) => timing(t) === 'scene')
  if (!cands.length) cands = pool.filter((t) => t.role === role)
  if (!cands.length) cands = pool
  const n = Math.max(1, wordCount(c.text))
  const score = (t: SampleText): number => Math.abs(Math.log(n / Math.max(1, (t.lines ?? 1) * (t.wordsPerLine ?? 4)))) + (t.role === role ? 0 : 0.3)
  return cands.reduce((best, t) => (score(t) < score(best) ? t : best))
}

/** chữ dài hơn ô của mẫu → thu cỡ chữ (tối đa còn 55%) cho vừa số dòng của ô (+1 dòng) */
function fitLines(c: TextClip, t: SampleText, ar: AspectRatio): void {
  const st = c.style
  const text = st.uppercase ? c.text.toUpperCase() : c.text
  const { width: W, height: H } = ASPECT_PRESETS[ar]
  const k = Math.min(W, H) / 1080
  const lines = (size: number): number => Math.round((textBlockHeight(text, size, st.lineHeight, st.maxWidth, ar) * H) / (size * st.lineHeight * k))
  const max = Math.max(1, t.lines ?? 2) + 1
  const floor = Math.round(st.fontSize * 0.55)
  let size = st.fontSize
  while (lines(size) > max && size > floor) size = Math.max(floor, Math.round(size * 0.9))
  if (size !== st.fontSize) c.style = { ...st, fontSize: size, ...(st.stroke ? { stroke: { ...st.stroke, width: Math.max(1, Math.round((st.stroke.width * size) / st.fontSize)) } } : {}) }
}

/** Áp mẫu → ghi chú cho người dùng + cảnh báo (không làm hỏng bản dựng nếu một bước lỗi) */
export async function applySample(project: Project, style: EditingStyle, d: ApplySampleDeps): Promise<{ notes: string[]; warnings: string[] }> {
  const s = style.sample
  const notes: string[] = []
  const warnings: string[] = []
  if (!s) return { notes, warnings }
  const moved = applySampleTextMotion(project, s)
  if (moved) notes.push(`hiệu ứng chữ theo mẫu (${moved} chữ)`)
  // phông Google đã tải mà mẫu dùng → ghi vào dự án (mở trên máy khác thì hỏi tải)
  const gf = [...new Set(s.texts.filter((t) => t.font.source === 'google' && t.font.googleFamily && s.assets.some((x) => x.key === `font:${t.font.googleFamily}` && x.status === 'downloaded')).map((t) => t.font.googleFamily!))]
  if (gf.length) project.fonts = [...(project.fonts ?? []).filter((f) => !gf.includes(f.family)), ...gf.map((family) => ({ family, source: 'google' as const }))]
  let musicDropUs: number | undefined
  if (d.music && s.music?.present && s.music.choice !== 'none') {
    try {
      if (await applySampleMusic(project, style, d.music, d)) notes.push(d.music.note)
      const mc = project.tracks.filter((t) => t.role === 'music').flatMap((t) => t.clips).find((c) => c.type === 'audio' && project.assets.find((a) => a.id === c.assetId)?.path === d.music!.path)
      if (mc?.type === 'audio' && d.music.dropSec != null) {
        const at = mc.start + Math.round(d.music.dropSec * US) - mc.sourceIn
        if (at >= mc.start && at < mc.start + mc.duration) musicDropUs = at
      }
    } catch (e) {
      if (d.signal?.aborted) throw e
      warnings.push(`Không đặt được nhạc theo mẫu: ${(e as Error).message.split('\n')[0]}`)
    }
  }
  try {
    const n = await applySampleSfx(project, s, d, musicDropUs)
    if (n) notes.push(`${n} SFX theo mẫu`)
  } catch (e) {
    if (d.signal?.aborted) throw e
    warnings.push(`Không chèn được SFX theo mẫu: ${(e as Error).message.split('\n')[0]}`)
  }
  if (s.color.stats && d.color !== false) {
    try {
      const m = await matchProjectToStats(project, s.color.stats, d.bins, d.signal)
      const cur = projectGrade(project)
      setProjectGrade(project, cur ? { ...cur, ...m, look: cur.look, lookAmount: cur.lookAmount } : m)
      notes.push('khớp màu theo mẫu')
    } catch (e) {
      if (d.signal?.aborted) throw e
      warnings.push(`Không khớp màu theo mẫu được: ${(e as Error).message.split('\n')[0]}`)
    }
  }
  return { notes, warnings }
}
