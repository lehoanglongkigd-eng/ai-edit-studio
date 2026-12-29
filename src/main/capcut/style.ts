/**
 * (0.10) HỌC MẪU TỪ DỰ ÁN CAPCUT — đọc dự án người dùng tự dựng (chỉ đọc), rút nhịp cắt, chuyển cảnh, kiểu chữ, độ to nhạc và
 * tiếng động → «mẫu của tôi». Khi dựng: nhịp + số chuyển cảnh vào lúc chia cảnh, kiểu chữ + độ to vào dự án của app
 * (`applyStyle`), còn phông / hiệu ứng chữ / chuyển cảnh CapCut gắn lúc ghi sang CapCut (đọc từ `project.capcut`).
 */
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { CapcutStyleSchema, freeName, fromVideo, tidyName, type CapcutDraftInfo, type CapcutLook, type CapcutStyle } from '@shared/capcut-style'
import { fontCssById } from '@shared/fonts'
import { DUCK } from '@shared/music-mood'
import type { AudioClip, Clip, Project, TextClip, Track } from '@shared/schema/project'
import { renameRetry } from '../fs-retry'
import { PX_PER_SIZE, talkSpans } from './draft'
import { MIN_MUSIC_SEC } from './library'

type Json = Record<string, unknown>
const SEC = 1e6
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown, or = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : or)
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})
const arr = (v: unknown): Json[] => (Array.isArray(v) ? v.filter((x): x is Json => !!x && typeof x === 'object') : [])
const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v))
const r2 = (v: number): number => Math.round(v * 100) / 100

export function median(xs: number[]): number | undefined {
  if (!xs.length) return undefined
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}
/** giá trị gặp nhiều nhất */
function mode<T>(xs: T[], key: (x: T) => string): T | undefined {
  const n = new Map<string, { x: T; n: number }>()
  for (const x of xs) {
    const k = key(x)
    const e = n.get(k)
    if (e) e.n++
    else n.set(k, { x, n: 1 })
  }
  return [...n.values()].sort((a, b) => b.n - a.n)[0]?.x
}

interface TextUse {
  role: 'hook' | 'title' | 'sub'
  font: string
  size: number
  color: string
  stroke?: { color: string; width: number }
  background?: { color: string; radius: number }
  upper: boolean
  y: number
  anim?: { id: string; name: string }
}
export interface DraftStyle {
  shots: number[]
  sec: number
  transitions: { id: string; name: string }[]
  texts: TextUse[]
  musicVolumes: number[]
  music: { name: string; path: string }[]
  sfxVolumes: number[]
}

const hex = (rgb: unknown, or: string): string =>
  Array.isArray(rgb) && rgb.length >= 3 ? `#${rgb.slice(0, 3).map((v) => Math.round(clamp(num(v), 0, 1) * 255).toString(16).padStart(2, '0')).join('')}` : or
const solid = (x: unknown): unknown => obj(obj(obj(x).content).solid).color

/** đọc một dự án CapCut (hàm thuần) */
export function readDraftStyle(content: unknown): DraftStyle {
  const c = obj(content)
  const m = obj(c.materials)
  const byId = (k: string): Map<string, Json> => new Map(arr(m[k]).map((x) => [str(x.id), x]))
  const tracks = arr(c.tracks)
  const range = (s: Json): { start: number; dur: number } => ({ start: num(obj(s.target_timerange).start) / SEC, dur: num(obj(s.target_timerange).duration) / SEC })
  const main = arr(tracks.find((t) => t.type === 'video' && arr(t.segments).length)?.segments)
  const out: DraftStyle = { shots: main.map((s) => range(s).dur).filter((d) => d > 0.1), sec: num(c.duration) / SEC, transitions: [], texts: [], musicVolumes: [], music: [], sfxVolumes: [] }

  const trans = byId('transitions')
  for (const s of main)
    for (const r of Array.isArray(s.extra_material_refs) ? s.extra_material_refs : []) {
      const t = trans.get(str(r))
      if (t && str(t.effect_id)) out.transitions.push({ id: str(t.effect_id), name: str(t.name) })
    }

  const texts = byId('texts')
  const anims = byId('material_animations')
  for (const t of tracks) {
    if (t.type !== 'text') continue
    for (const s of arr(t.segments)) {
      const x = texts.get(str(s.material_id))
      if (!x) continue
      let body: Json
      try {
        body = obj(JSON.parse(str(x.content)))
      } catch {
        continue
      }
      const text = str(body.text).trim()
      // sticker chữ một ký tự, emoji… không nói lên kiểu chữ
      if ((text.match(/\p{L}/gu)?.length ?? 0) < 3) continue
      const st = arr(body.styles)[0] ?? {}
      const clip = obj(s.clip)
      const y = num(obj(clip.transform).y)
      // chữ dán ngang giữa hình (nhãn chỉ vào sản phẩm) không phải tít cũng không phải phụ đề
      if (x.type !== 'subtitle' && y < -0.1 && y > -0.3) continue
      const stroke = arr(st.strokes)[0]
      const width = stroke ? num(stroke.width) : 0
      const inn = (Array.isArray(s.extra_material_refs) ? s.extra_material_refs : []).flatMap((r) => arr(anims.get(str(r))?.animations)).find((a) => a.type === 'in' && a.material_type === 'sticker')
      out.texts.push({
        role: x.type === 'subtitle' || y < -0.1 ? 'sub' : range(s).start < 0.5 ? 'hook' : 'title',
        font: str(obj(st.font).path) || str(x.font_path),
        size: num(st.size, num(x.font_size, 15)) * num(obj(clip.scale).x, 1),
        color: hex(solid(st.fill), str(x.text_color) || '#ffffff'),
        ...(width > 0.005 ? { stroke: { color: hex(solid(stroke), '#000000'), width: r2(Math.min(0.2, width)) } } : {}),
        ...(num(x.background_style) > 0 && num(x.background_alpha, 1) > 0.05 && str(x.background_color) ? { background: { color: str(x.background_color).slice(0, 7), radius: clamp(num(x.background_round_radius), 0, 1) } } : {}),
        upper: text === text.toUpperCase(),
        y,
        ...(inn ? { anim: { id: str(inn.resource_id) || str(inn.id), name: str(inn.name) } } : {}),
      })
    }
  }

  const audios = byId('audios')
  const voiced = [...audios.values()].some((a) => ['text_to_audio', 'extract_music', 'video_original_sound', 'record'].includes(str(a.type)))
  for (const t of tracks) {
    if (t.type !== 'audio') continue
    for (const s of arr(t.segments)) {
      const a = audios.get(str(s.material_id))
      if (!a) continue
      const volume = num(s.volume, 1)
      const len = num(a.duration) / SEC
      if (a.type === 'music' && len >= MIN_MUSIC_SEC) {
        out.music.push({ name: str(a.name), path: str(a.path) })
        // chỉ video có giọng mới cho biết nhạc nền để nhỏ cỡ nào
        if (voiced && volume > 0.03 && volume <= 0.6) out.musicVolumes.push(volume)
      } else if (a.type === 'sound' && len < 6 && volume > 0) out.sfxVolumes.push(volume)
    }
  }
  return out
}

function lookOf(xs: TextUse[], has: (p: string) => boolean): CapcutLook | undefined {
  if (!xs.length) return undefined
  // chữ trang trí cỡ lạ (rất to / rất nhỏ) không phải kiểu chính
  const ok = xs.filter((x) => x.size >= 5 && x.size <= 22)
  const from = ok.length ? ok : xs
  const font = mode(from.filter((x) => /\.(ttf|otf)$/i.test(x.font) && has(x.font)), (x) => x.font.toLowerCase())?.font
  // viền, nền, hiệu ứng: theo số đông (kể cả «không có»)
  const main = mode(from, (x) => `${x.color}|${x.stroke?.color ?? ''}|${x.background?.color ?? ''}`)!
  const anim = mode(from, (x) => x.anim?.id ?? '')?.anim
  return {
    ...(font ? { font } : {}),
    size: r2(clamp(median(from.map((x) => x.size))!, 5, 22)),
    color: main.color,
    ...(main.stroke ? { stroke: main.stroke } : {}),
    ...(main.background ? { background: main.background } : {}),
    upper: from.filter((x) => x.upper).length > from.length / 2,
    y: r2(clamp(median(from.map((x) => x.y))!, -0.76, 0.76)),
    ...(anim ? { anim } : {}),
  }
}

/** gộp các dự án → phong cách (hàm thuần) */
export function mergeStyles(list: DraftStyle[], has: (p: string) => boolean): Omit<CapcutStyle, 'id' | 'name' | 'kind' | 'from' | 'createdAt'> {
  const shots = list.flatMap((d) => d.shots)
  if (shots.length < 3) throw new Error('Dự án này có quá ít cảnh để học. Chọn dự án đã dựng xong, có từ 3 cảnh trở lên.')
  const uses = new Map<string, { id: string; name: string; n: number }>()
  for (const t of list.flatMap((d) => d.transitions)) uses.set(t.id, { ...t, n: (uses.get(t.id)?.n ?? 0) + 1 })
  const sec = list.reduce((a, d) => a + d.sec, 0)
  const texts = list.flatMap((d) => d.texts)
  const pick = (role: TextUse['role']): CapcutLook | undefined => lookOf(texts.filter((x) => x.role === role), has)
  const title = pick('title')
  const hook = pick('hook')
  const music = new Map(list.flatMap((d) => d.music).filter((x) => x.path && has(x.path)).map((x) => [x.name, x]))
  const vol = median(list.flatMap((d) => d.musicVolumes))
  const sfx = median(list.flatMap((d) => d.sfxVolumes))
  return {
    shotSec: r2(clamp(median(shots)!, 0.3, 10)),
    transPerMin: sec > 0 ? r2((list.reduce((a, d) => a + d.transitions.length, 0) * 60) / sec) : 0,
    transitions: [...uses.values()].sort((a, b) => b.n - a.n).slice(0, 8).map(({ id, name }) => ({ id, name })),
    ...(hook ?? title ? { hook: hook ?? title } : {}),
    ...(title ?? hook ? { title: title ?? hook } : {}),
    ...(pick('sub') ? { sub: pick('sub') } : {}),
    ...(vol !== undefined ? { musicVolume: r2(vol) } : {}),
    music: [...music.values()].slice(0, 12),
    ...(sfx !== undefined ? { sfxVolume: r2(clamp(sfx, 0.2, 1.5)) } : {}),
  }
}

/**
 * Chữ tối màu của mẫu thường nằm trên nền sáng (tít xanh đậm trên thẻ kem). Đặt thẳng lên cảnh quay thì chìm mất → chưa có viền,
 * chưa có nền thì thêm viền trắng (0.11.1, hàm thuần).
 */
export function readable(l: CapcutLook): CapcutLook {
  if (l.stroke || l.background) return l
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(l.color)
  if (!m) return l
  const [r, g, b] = m.slice(1).map((x) => parseInt(x, 16))
  return 0.299 * r + 0.587 * g + 0.114 * b < 110 ? { ...l, stroke: { color: '#FFFFFF', width: 0.12 } } : l
}

/** kiểu chữ học được → clip chữ của app (phông để CapCut lo: `project.capcut`) */
function wear(c: TextClip, learned: CapcutLook, dy: number): TextClip {
  const l = readable(learned)
  const fontSize = clamp((l.size * PX_PER_SIZE) / (c.transform.scale || 1), 26, 130)
  const { stroke: _s, background: _b, highlight: _h, emphasis: _e, ...rest } = c.style
  const anim = l.anim ? (c.animationIn && c.animationIn.type !== 'none' ? c.animationIn : { type: 'fade' as const, duration: 200_000 }) : undefined
  const { animationIn: _a, formatOverrides: _f, ...clip } = c
  return {
    ...clip,
    style: {
      ...rest,
      // (0.18) mẫu có sẵn: đổi cả họ phông trong dự án, lúc ghi sang CapCut app tìm file cùng họ
      ...(l.css ? { fontFamily: fontCssById(l.css.id), fontWeight: l.css.weight } : {}),
      fontSize,
      color: l.color,
      uppercase: l.upper,
      ...(l.stroke ? { stroke: { color: l.stroke.color, width: Math.round(l.stroke.width * fontSize * 10) / 10 } } : {}),
      ...(l.background ? { background: { color: l.background.color, padding: Math.round(fontSize * 0.3), radius: Math.round(l.background.radius * fontSize * 0.8) } } : {}),
      // chữ không viền, không nền luôn có bóng cho đọc được
      ...(l.stroke || l.background ? { shadow: undefined } : { shadow: { color: '#000000A6', blur: 10, offsetX: 0, offsetY: 3 } }),
    },
    transform: { ...c.transform, y: r2(c.transform.y + dy) },
    ...(anim ? { animationIn: anim } : {}),
  }
}

/**
 * Áp phong cách vào dự án vừa dựng (hàm thuần, trả bản mới). `titles` = tít từng ý của Kiến thức / Beauty; Thời sự có khung tít
 * riêng nên chỉ đổi phụ đề. Tít nằm giữa thẻ chữ (y ≈ 0,5) giữ chỗ. (0.13) `text: false` = giữ nguyên chữ app đã dựng (hộp như
 * «Mẫu nhanh»), chỉ lấy độ to và chuyển cảnh của mẫu.
 */
export function applyStyle(p: Project, s: CapcutStyle, o: { titles: boolean; text?: boolean }): Project {
  const clips = p.tracks.flatMap((t) => t.clips)
  const families = new Set<string>()
  const moves: { a: number; b: number; dy: number }[] = []
  const inCard = (c: TextClip): boolean => c.transform.y > 0.4 && c.transform.y < 0.6
  const keep = o.text === false
  const lookFor = (c: TextClip): CapcutLook | undefined => (keep ? undefined : c.kind === 'subtitle' ? s.sub : c.kind === 'title' && o.titles ? (c.start < 300_000 ? s.hook : s.title) : undefined)
  for (const c of clips)
    if (!keep && c.type === 'text' && c.kind === 'title' && o.titles && s.title) moves.push({ a: c.start, b: c.start + c.duration, dy: inCard(c) ? 0 : (1 - lookFor(c)!.y) / 2 - c.transform.y })

  const level = (xs: Clip[]): number | undefined => median(xs.flatMap((c) => (c.type === 'audio' && !c.muted ? [c.keyframes?.volume?.length ? Math.min(...c.keyframes.volume.map((k) => k.v)) : c.volume] : [])).filter((v) => v > 0))
  const gain = (role: Track['role'], want: number | undefined): number => {
    const now = level(p.tracks.filter((t) => t.role === role).flatMap((t) => t.clips))
    return want !== undefined && now ? want / now : 1
  }
  // (0.13) mẫu từ dự án của người dùng: lúc có lời đúng mức họ để. Mẫu từ video: app đã cân theo độ to của bài lúc lên kế hoạch.
  // (0.17) video không có lời thì mức «nhạc dưới lời» của mẫu không dùng được, nhạc đang là tiếng chính
  const under = s.musicVolume !== undefined && !fromVideo(s) && talkSpans(p).length ? s.musicVolume / DUCK : undefined
  const gains: Partial<Record<Track['role'], number>> = { music: gain('music', under), sfx: gain('sfx', s.sfxVolume) }
  const louder = (c: AudioClip, k: number, most: number): AudioClip => ({
    ...c,
    volume: r2(clamp(c.volume * k, 0, most)),
    ...(c.keyframes?.volume ? { keyframes: { ...c.keyframes, volume: c.keyframes.volume.map((x) => ({ ...x, v: r2(clamp(x.v * k, 0, most)) })) } } : {}),
  })
  const tracks = p.tracks.map((t) => ({
    ...t,
    clips: t.clips.map((c): Clip => {
      if (c.type === 'audio') return Math.abs((gains[t.role] ?? 1) - 1) > 0.02 ? louder(c, gains[t.role]!, t.role === 'music' ? 1 : 1.5) : c
      if (c.type !== 'text' || keep) return c
      const l = lookFor(c)
      // chưa học được kiểu phụ đề → giữ kiểu của mẫu gốc, chỉ đổi phông cho cùng bộ (lúc sang CapCut)
      if (c.kind === 'subtitle' && !l && s.title?.font) families.add(c.style.fontFamily)
      if (l) {
        families.add(c.style.fontFamily)
        return wear(c, l, c.kind === 'subtitle' ? (1 - l.y) / 2 - c.transform.y : (moves.find((m) => m.a === c.start && m.b === c.start + c.duration)?.dy ?? 0))
      }
      // nhãn nhỏ («Bước 1») đi theo tít của nó
      const with_ = c.kind === 'caption' && o.titles ? moves.find((m) => c.start < m.b && c.start + c.duration > m.a) : undefined
      return with_?.dy ? { ...c, transform: { ...c.transform, y: r2(c.transform.y + with_.dy) } } : c
    }),
  }))
  return { ...p, tracks, capcut: { style: s, families: [...families] } }
}

// ───────── danh sách dự án + kho mẫu trên đĩa ─────────

/** dự án CapCut trên máy, mới sửa trước */
export async function listDrafts(root: string, mine: Set<string>): Promise<CapcutDraftInfo[]> {
  const out: CapcutDraftInfo[] = []
  for (const e of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!e.isDirectory() || e.name.startsWith('.')) continue
    const dir = join(root, e.name)
    const st = await stat(join(dir, 'draft_content.json')).catch(() => null)
    if (!st) continue
    const meta = await readFile(join(dir, 'draft_meta_info.json'), 'utf8').then((s) => obj(JSON.parse(s))).catch(() => ({}) as Json)
    const cover = join(dir, 'draft_cover.jpg')
    const durationSec = num(meta.tm_duration) / SEC
    if (durationSec > 0) out.push({ name: e.name, durationSec, updatedAt: st.mtimeMs, ...(existsSync(cover) ? { cover } : {}), ...(mine.has(e.name) ? { mine: true } : {}) })
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function learnStyle(root: string, req: { drafts: string[]; name: string; kind: CapcutStyle['kind'] }): Promise<CapcutStyle> {
  const names = [...new Set(req.drafts)].filter((n) => n && basename(n) === n && n !== '..' && n !== '.').slice(0, 12)
  if (!names.length) throw new Error('Chọn ít nhất một dự án CapCut để học.')
  const list: DraftStyle[] = []
  const from: string[] = []
  for (const n of names) {
    const d = await readFile(join(root, n, 'draft_content.json'), 'utf8').then((s) => readDraftStyle(JSON.parse(s))).catch(() => null)
    if (!d) continue
    list.push(d)
    from.push(n)
  }
  if (!list.length) throw new Error('Không đọc được dự án đã chọn. Đóng dự án đó trong CapCut rồi thử lại.')
  return CapcutStyleSchema.parse({ id: `cc_${randomUUID().slice(0, 8)}`, name: (req.name.trim() || from[0]).slice(0, 60), kind: req.kind, from, createdAt: new Date().toISOString(), ...mergeStyles(list, existsSync) })
}

export async function readStyles(file: string): Promise<CapcutStyle[]> {
  const raw = await readFile(file, 'utf8').then((s) => JSON.parse(s) as unknown).catch(() => [])
  const list = Array.isArray(raw) ? raw.flatMap((x) => CapcutStyleSchema.safeParse(x).data ?? []) : []
  // (0.18) mẫu học từ bản cũ còn mang nguyên tên video: hiện tên gọn, file trên đĩa để yên
  const names = list.map((s) => s.name)
  return list.map((s, i) => {
    const name = tidyName(s)
    if (name === s.name) return s
    // so cả với những tên vừa rút gọn ở trên, kẻo hai mẫu cùng kiểu ra cùng một tên
    names[i] = freeName(name, names.filter((_, k) => k !== i))
    return { ...s, name: names[i] }
  })
}
export async function writeStyles(file: string, list: CapcutStyle[]): Promise<void> {
  const tmp = `${file}.${process.pid}.tmp`
  await mkdir(dirname(file), { recursive: true })
  await writeFile(tmp, JSON.stringify(list, null, 2))
  await renameRetry(tmp, file)
}
