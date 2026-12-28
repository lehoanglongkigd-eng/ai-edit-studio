/**
 * (0.10) DỰ ÁN APP → DỰ ÁN CAPCUT (hàm thuần): mỗi clip thành một đoạn sửa được — hình, chữ, giọng, nhạc, tiếng động — đúng mốc,
 * đúng khung, phóng / lia, âm lượng. Không mang sang được: chỉnh màu, lớp hiệu ứng, chuyển cảnh (thành cắt thẳng), chữ
 * hiện từng từ → liệt kê trong `notes` cho người dùng biết.
 *
 * Định dạng CapCut không công khai: khung file (`skeleton.json`) lấy từ dự án CapCut 10.1 trên Windows, đã xoá mọi thông tin
 * máy. Đơn vị µs; vị trí −1..1 từ tâm (y hướng lên); phóng 1.0 = vừa lọt khung; mốc keyframe của video / âm thanh tính theo
 * giờ FILE NGUỒN, của chữ tính từ đầu đoạn; cỡ chữ 1 = 5,9 px trên khung rộng 1080.
 */
import { fitSize, kenBurnsAt, resolveLayout, textScale } from '@shared/aspect'
import { expandMotions } from '@shared/motion'
import type { Asset, AudioClip, Clip, Keyframe, Project, TextClip, Track, TransitionType, VideoClip, VisualClip } from '@shared/schema/project'
import { STICKER_BASE } from '@shared/capcut-stickers'
import { DUCK } from '@shared/music-mood'
import { animatedTransform, counterDisplay, counterLayoutText, volumeAt } from '@shared/timeline/render-model'
import { projectDuration } from '@shared/timeline/ops'
import { boxSize, type BoxSpec, type Paint } from './box-art'
import type { DraftFont } from './fonts'
import skeleton from './skeleton.json'

export const PX_PER_SIZE = 5.9
/** chữ rộng hơn mức này thì CapCut tự xuống dòng */
const MAX_LINE = 0.93

type Json = Record<string, any>
interface Mold {
  track: Json
  segment: Json
  kind: string
  material: Json
  extras: [string, Json][]
}
const MOLD = skeleton as unknown as Record<'photo' | 'video' | 'text' | 'audio' | 'sticker', Mold> & Record<'content' | 'meta_item' | 'meta' | 'project' | 'layout' | 'agency', Json>

export interface DraftMedia {
  id: string
  path: string
  name: string
  still: boolean
  width: number
  height: number
  durationUs: number
  /** (0.13) ảnh hộp chữ app tự vẽ, không phải cảnh của người dùng */
  drawn?: boolean
}

export interface Draft {
  content: Json
  media: DraftMedia[]
  /** điều người dùng cần biết (thứ không mang sang, phông thay thế…) */
  notes: string[]
}

export interface DraftOptions {
  /** đường dẫn tuyệt đối của file media; null = không có trên máy */
  path(a: Asset): string | null
  font(css: string, weight: number, text: string, clip?: TextClip): DraftFont
  id(): string
  /** bài / tiếng trong kho CapCut → CapCut nhận ra đúng bài của nó */
  sound?(path: string): Json | null
  /** hiệu ứng chữ CapCut cho kiểu hiện chữ của app; null = dùng keyframe */
  textIn?(type: string, clip: TextClip): { material: Json; durationUs: number; name: string } | null
  /** (0.13) hộp chữ có viền / bóng lệch → đường dẫn ảnh hộp sẽ được ghi ra; bỏ trống = chỉ giữ màu nền của CapCut */
  box?(spec: BoxSpec): string
  /** giữ chữ nguyên một dòng */
  rawText?: boolean
  /** chuyển cảnh CapCut cho kiểu của app (`turn` = lần thứ mấy); null = cắt thẳng */
  transition?(type: TransitionType, turn: number): { material: Json; durationUs: number; name: string } | null
  /** (0.17) nhãn dán theo mã trong kho CapCut; null = máy này không có */
  sticker?(id: string): { material: Json; width: number; name: string } | null
}

const clone = <T>(v: T): T => structuredClone(v)
const r6 = (v: number): number => Math.round(v * 1e6) / 1e6

/** màu CSS (#rgb, #rrggbb, #rrggbbaa, rgb(a)) → [r,g,b] 0..1 + độ đục */
export function parseColor(c: string): { rgb: [number, number, number]; a: number } {
  const h = /^#([0-9a-f]{3,8})$/i.exec(c.trim())?.[1]
  if (h) {
    const x = h.length < 6 ? [...h].map((d) => d + d).join('') : h
    const n = (i: number): number => parseInt(x.slice(i, i + 2), 16) / 255
    return { rgb: [n(0), n(2), n(4)], a: x.length >= 8 ? n(6) : 1 }
  }
  const m = c.match(/[\d.]+/g)?.map(Number)
  if (!m || m.length < 3) return { rgb: [1, 1, 1], a: 1 }
  return { rgb: [m[0] / 255, m[1] / 255, m[2] / 255], a: m[3] ?? 1 }
}
const hexOf = (rgb: number[]): string => `#${rgb.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`

/** hộp nền của app → số đo để vẽ ảnh hộp (px khung hình); `k` = tỉ lệ khung × độ phóng của chữ (hàm thuần) */
function boxSpec(bg: NonNullable<TextClip['style']['background']>, textW: number, boxH: number, k: number): BoxSpec {
  const paint = (c: string): Paint => {
    const { rgb, a } = parseColor(c)
    return [...rgb, a]
  }
  return {
    w: Math.round(textW + bg.padding * 2 * k),
    h: Math.round(boxH),
    radius: r6(bg.radius * k),
    fill: paint(bg.color),
    ...(bg.border?.width ? { border: { paint: paint(bg.border.color), width: r6(bg.border.width * k) } } : {}),
    ...(bg.shadow ? { shadow: { paint: paint(bg.shadow.color), x: r6(bg.shadow.offsetX * k), y: r6(bg.shadow.offsetY * k), blur: r6(bg.shadow.blur * k) } } : {}),
  }
}

/** xuống dòng theo bề rộng thật của phông (hàm thuần) */
export function wrapText(text: string, maxEm: number, width: (s: string) => number): string[] {
  return text.split('\n').flatMap((src) => {
    const out: string[] = []
    let cur = ''
    for (const w of src.split(/\s+/).filter(Boolean)) {
      const next = cur ? `${cur} ${w}` : w
      if (cur && width(next) > maxEm) {
        out.push(cur)
        cur = w
      } else cur = next
    }
    out.push(cur)
    return out
  })
}

/** (0.13) các khoảng có lời trên timeline (µs), nghỉ ngắn hơn một giây coi như liền; cùng cách nhận «lời» với bản xuất MP4 (hàm thuần) */
export function talkSpans(p: Project): { a: number; b: number }[] {
  const assets = new Map(p.assets.map((a) => [a.id, a]))
  const list = p.tracks
    .filter((t) => !t.muted && t.volume > 0 && t.role !== 'music')
    .flatMap((t) =>
      t.clips.flatMap((c) => {
        if ((c.type !== 'audio' && c.type !== 'video') || !c.enabled || c.muted || c.volume <= 0) return []
        const a = assets.get(c.assetId)
        if (c.type === 'video' && (t.hidden || !a?.meta.hasAudio)) return []
        return t.role === 'voice' || a?.tags.includes('voice') ? [{ a: c.start, b: c.start + c.duration }] : []
      }),
    )
    .sort((x, y) => x.a - y.a)
  const out: { a: number; b: number }[] = []
  for (const s of list) {
    const last = out[out.length - 1]
    if (last && s.a - last.b < 1e6) last.b = Math.max(last.b, s.b)
    else out.push({ ...s })
  }
  return out
}
const DUCK_IN = 150_000
const DUCK_OUT = 400_000
/** (0.13) hệ số nhạc tại một lúc trên timeline: có lời thì hạ, hết lời thì lên lại từ từ (hàm thuần) */
export function duckAt(spans: { a: number; b: number }[], at: number): number {
  const near = Math.min(1, ...spans.map((s) => (at < s.a ? (s.a - at) / DUCK_IN : at > s.b ? (at - s.b) / DUCK_OUT : 0)))
  return DUCK + (1 - DUCK) * near
}

/** mốc cần lấy mẫu (µs trong clip) để đường gấp khúc của CapCut bám đường cong của app */
export function sampleTimes(lists: (Keyframe[] | undefined)[], duration: number, ends: boolean): number[] {
  const t = new Set<number>(ends ? [0, duration] : [])
  for (const ks of lists) {
    ks?.forEach((k, i) => {
      t.add(k.t)
      const n = ks[i + 1]
      if (n && k.ease === 'ease') for (const f of [0.25, 0.5, 0.75]) t.add(Math.round(k.t + (n.t - k.t) * f))
    })
  }
  if (t.size && !ends) t.add(0).add(duration)
  return [...t].filter((x) => x >= 0 && x <= duration).sort((a, b) => a - b)
}

export function buildDraft(source: Project, o: DraftOptions): Draft {
  const p = expandMotions(source)
  const { width: W, height: H, aspectRatio: ar } = p.settings
  const fps = Math.round(p.settings.fps) || 30
  const frame = (us: number): number => Math.round((us * fps) / 1e6)
  const us = (f: number): number => Math.round((f * 1e6) / fps)
  const total = frame(projectDuration(p))
  const assets = new Map(p.assets.map((a) => [a.id, a]))

  const content = clone(MOLD.content)
  Object.assign(content, { fps, duration: us(total) })
  Object.assign(content.canvas_config, { ratio: ar, width: W, height: H })
  const mats = content.materials as Record<string, Json[]>
  const media = new Map<string, DraftMedia>()
  const count: Record<string, number> = {}
  const tally = (k: string): void => void (count[k] = (count[k] ?? 0) + 1)
  const replaced = new Set<string>()
  const missing = new Set<string>()

  const newTrack = (type: 'photo' | 'text' | 'audio' | 'sticker'): Json => ({ ...clone(MOLD[type].track), id: o.id(), attribute: 0, segments: [] as Json[] })
  const span = (c: { start: number; duration: number }): { a: number; b: number } => {
    const a = frame(c.start)
    return { a, b: Math.min(total, Math.max(a + 1, frame(c.start + c.duration))) }
  }

  const addSegment = (kind: 'photo' | 'video' | 'text' | 'audio' | 'sticker', mat: Json, s: { a: number; b: number }, src: Json | null, extra: { volume?: number; speed?: number; fade?: [number, number] } = {}): Json => {
    const mold = MOLD[kind]
    const m = { ...clone(mold.material), ...mat, id: o.id() }
    mats[mold.kind].push(m)
    const refs = mold.extras.map(([bucket, x]) => {
      const e = { ...clone(x), id: o.id(), ...(bucket === 'speeds' && extra.speed ? { speed: extra.speed } : {}) }
      mats[bucket].push(e)
      return e.id
    })
    if (extra.fade && (extra.fade[0] > 0 || extra.fade[1] > 0)) {
      const e = { id: o.id(), type: 'audio_fade', fade_type: 0, fade_in_duration: extra.fade[0], fade_out_duration: extra.fade[1] }
      mats.audio_fades.push(e)
      refs.push(e.id)
    }
    const volume = r6(extra.volume ?? 1)
    return {
      ...clone(mold.segment),
      id: o.id(),
      material_id: m.id,
      extra_material_refs: refs,
      target_timerange: { start: us(s.a), duration: us(s.b) - us(s.a) },
      source_timerange: src,
      speed: extra.speed ?? 1,
      volume,
      ...(volume > 0 ? { last_nonzero_volume: volume } : {}),
    }
  }
  const keys = (seg: Json, prop: string, pts: { t: number; v: number }[]): void => {
    seg.common_keyframes.push({
      id: o.id(),
      material_id: '',
      property_type: prop,
      keyframe_list: pts.map(({ t, v }) => ({ id: o.id(), curveType: 'Line', time_offset: Math.round(t), left_control: { x: 0, y: 0 }, right_control: { x: 0, y: 0 }, values: [r6(v)], string_value: '', graphID: '' })),
    })
  }

  /** xếp clip của một track vào các làn không chồng nhau */
  const lanes = (type: 'photo' | 'text' | 'audio' | 'sticker'): { put(a: number, b: number, seg: Json): void; tracks: Json[] } => {
    const list: { track: Json; end: number }[] = []
    return {
      put(a, b, seg) {
        let l = list.find((x) => x.end <= a)
        if (!l) list.push((l = { track: newTrack(type), end: 0 }))
        l.track.segments.push(seg)
        l.end = b
      },
      get tracks() {
        return list.map((x) => x.track)
      },
    }
  }
  const live = <T extends Clip>(t: Track, type: T['type'][]): T[] => (t.hidden ? [] : (t.clips.filter((c) => c.enabled && type.includes(c.type) && frame(c.start) < total) as T[]).sort((a, b) => a.start - b.start))

  /** đoạn nguồn + điểm bắt đầu, không vượt quá độ dài file */
  const sourceRange = (c: VideoClip | AudioClip, len: number, fileUs: number): { start: number; duration: number } => {
    const duration = Math.round(len * c.speed)
    return { start: fileUs ? Math.max(0, Math.min(c.sourceIn, fileUs - duration)) : c.sourceIn, duration }
  }
  const fileOf = (c: { assetId: string }): { asset: Asset; path: string } | null => {
    const asset = assets.get(c.assetId)
    const path = asset ? o.path(asset) : null
    if (asset && path) return { asset, path }
    missing.add(asset?.name ?? c.assetId)
    return null
  }

  // ── hình ──
  const visual = (c: VisualClip, t: Track, firstTrack: boolean): { a: number; b: number; seg: Json } | null => {
    const f = fileOf(c)
    if (!f) return null
    const s = span(c)
    const len = us(s.b) - us(s.a)
    const still = c.type === 'image'
    const w = f.asset.meta.width ?? W
    const h = f.asset.meta.height ?? H
    const fileUs = still ? 0 : (f.asset.meta.duration ?? 0)
    const src = c.type === 'video' ? sourceRange(c, len, fileUs) : { start: 0, duration: len }
    const speed = c.type === 'video' ? c.speed : 1
    let m = media.get(f.path)
    if (!m) media.set(f.path, (m = { id: o.id().toLowerCase(), path: f.path, name: f.path.split(/[\\/]/).pop()!, still, width: w, height: h, durationUs: fileUs }))
    const muted = c.type !== 'video' || c.muted || t.muted
    const mat = { path: f.path.replace(/\\/g, '/'), material_name: m.name, local_material_id: m.id, width: w, height: h, ...(still ? {} : { duration: fileUs || src.start + src.duration, has_audio: f.asset.meta.hasAudio }) }
    const seg = addSegment(still ? 'photo' : 'video', mat, s, src, { volume: muted || c.type !== 'video' ? 0 : c.volume * t.volume, speed })

    const contain = fitSize(w, h, W, H, 'contain')
    const at = (local: number): { x: number; y: number; sx: number; sy: number; rot: number; alpha: number } => {
      const { fit, transform: tf } = animatedTransform(c, ar, local)
      const base = fitSize(w, h, W, H, fit)
      const kb = c.kenBurns ? kenBurnsAt(c.kenBurns, local / c.duration) : { zoom: 1, fx: 0.5, fy: 0.5 }
      // lia Ken Burns = dời tâm ảnh theo tiêu điểm, xoay cùng hình
      const dx = base.w * tf.scale * (kb.zoom - 1) * (0.5 - kb.fx)
      const dy = base.h * tf.scale * (kb.zoom - 1) * (0.5 - kb.fy)
      const q = (tf.rotation * Math.PI) / 180
      const cx = tf.x * W + dx * Math.cos(q) - dy * Math.sin(q)
      const cy = tf.y * H + dx * Math.sin(q) + dy * Math.cos(q)
      return { x: (cx / W) * 2 - 1, y: 1 - (cy / H) * 2, sx: (base.w / contain.w) * tf.scale * kb.zoom, sy: (base.h / contain.h) * tf.scale * kb.zoom, rot: tf.rotation, alpha: tf.opacity }
    }
    const k = c.keyframes
    const first = at(0)
    Object.assign(seg.clip, { transform: { x: r6(first.x), y: r6(first.y) }, scale: { x: r6(first.sx), y: r6(first.sy) }, rotation: r6(first.rot), alpha: r6(first.alpha) })
    if (Math.abs(first.sx - first.sy) > 0.001) seg.uniform_scale = { on: false, value: 1 }
    const pts = sampleTimes([k?.x, k?.y, k?.scale, k?.rotation, k?.opacity], c.duration, Boolean(c.kenBurns)).map((t) => ({ t: src.start + Math.min(t, len) * speed, ...at(t) }))
    const moves = (key: 'x' | 'y' | 'sx' | 'rot' | 'alpha'): boolean => pts.some((q) => Math.abs(q[key] - pts[0][key]) > 1e-4)
    const put = (prop: string, key: 'x' | 'y' | 'sx' | 'sy' | 'rot' | 'alpha'): void => keys(seg, prop, pts.map((q) => ({ t: q.t, v: q[key] })))
    // CapCut luôn lưu X và Y cùng nhau — thiếu một chiều có thể kéo hình về giữa khung
    if (moves('x') || moves('y')) {
      put('KFTypePositionX', 'x')
      put('KFTypePositionY', 'y')
    }
    if (moves('sx')) {
      put('KFTypeScaleX', 'sx')
      if (!seg.uniform_scale.on) put('KFTypeScaleY', 'sy')
    }
    if (moves('rot')) put('KFTypeRotation', 'rot')
    if (moves('alpha')) put('KFTypeAlpha', 'alpha')
    // lớp chồng hiện mờ dần: không có hình trước bên dưới nên đổi thẳng thành độ đục
    const tr = c.transitionIn
    if (tr && tr.type !== 'none' && !(firstTrack && o.transition)) {
      if (!firstTrack && !moves('alpha') && (tr.type === 'fade' || tr.type === 'zoom-in')) {
        const d = Math.min(tr.duration, len)
        keys(seg, 'KFTypeAlpha', [
          { t: src.start, v: 0 },
          { t: src.start + d * speed, v: first.alpha },
        ])
      } else tally('transition')
    }
    if (c.color) tally('color')
    return { ...s, seg }
  }

  // ── chữ ──
  const moved = new Set<string>()
  const scale = textScale(W, H)
  const text = (c: TextClip): { a: number; b: number; seg: Json; strike?: Json; box?: Json } | null => {
    const raw = c.counter ? counterDisplay(c, c.counter.to) : c.text
    if (!raw.trim()) return null
    const st = c.style
    const tf = resolveLayout(ar, 'contain', c.transform, c.formatOverrides).transform
    const up = (x: string): string => (st.uppercase ? x.toUpperCase() : x).normalize('NFC')
    const body = up(raw)
    const font = o.font(st.fontFamily, st.fontWeight, body, c)
    if (font.replaced) replaced.add(font.replaced)
    let px = Math.max(4, st.fontSize * scale * tf.scale)
    const room = Math.min(st.maxWidth, MAX_LINE) * W
    let lines = wrapText(body, room / px, font.width)
    const limit = Math.max(st.maxLines ?? 99, body.split('\n').length)
    for (const floor = px * 0.55; lines.length > limit && px > floor; ) {
      px = Math.max(floor, px * 0.95)
      lines = wrapText(body, room / px, font.width)
    }
    // hai dòng trở lên: dồn đều cho khỏi rớt một chữ xuống dòng cuối
    if (lines.length > 1 && !body.includes('\n'))
      for (let k = 0.95; k >= 0.5; k -= 0.05) {
        const even = wrapText(body, (room / px) * k, font.width)
        if (even.length !== lines.length) break
        lines = even
      }
    if (o.rawText) lines = [body]
    // khung đếm số giữ theo chuỗi rộng nhất như trong app
    const widest = Math.max(...lines.map(font.width), c.counter ? font.width(up(counterLayoutText(c))) : 0)
    if (!o.rawText && widest * px > MAX_LINE * W) px = (MAX_LINE * W) / widest
    const joined = lines.join('\n')
    const size = Math.round((px / scale / PX_PER_SIZE) * 10) / 10
    const shadow = !st.stroke?.width && !st.background ? st.shadow : undefined
    const stroke = st.stroke?.width ? { ...parseColor(st.stroke.color), w: Math.min(0.2, r6((st.stroke.width * scale * tf.scale) / px)) } : null
    const fill = (color: string): Json => ({ content: { render_type: 'solid', solid: { color: parseColor(color).rgb } } })
    const part = (from: number, to: number, color: string): Json => ({
      fill: fill(color),
      font: { id: '', path: font.path },
      range: [from, to],
      size,
      useLetterColor: true,
      ...(stroke ? { strokes: [{ content: { render_type: 'solid', solid: { color: stroke.rgb } }, mode: 0, width: stroke.w }] } : {}),
      ...(shadow ? { shadows: [{ diffuse: 0.025, alpha: parseColor(shadow.color).a, distance: 5, content: { render_type: 'solid', solid: { color: parseColor(shadow.color).rgb } }, angle: -45 }] } : {}),
    })
    // từ khoá tô màu riêng → tách kiểu theo khoảng ký tự
    const styles: Json[] = []
    const strong = new Set(st.emphasis?.words ?? [])
    let from = 0
    let color = st.color
    let i = 0
    for (const m of joined.matchAll(/\S+/g)) {
      const next = strong.has(i++) ? st.emphasis!.color : st.color
      if (next !== color) {
        if (m.index > from) styles.push(part(from, m.index, color))
        from = m.index
        color = next
      }
    }
    styles.push(part(from, joined.length, color))
    const base = parseColor(st.color)
    const bg = st.background
    // CapCut giãn dòng theo số đo của phông, không theo số của app → hộp vẽ sẵn phải cao theo đó mới ôm vừa chữ
    const pitch = bg?.border?.width || bg?.shadow ? Math.max(st.lineHeight, font.line ?? 0) : st.lineHeight
    const boxH = lines.length * px * pitch + (bg?.padding ?? 0) * 2 * scale
    // viền dày + bóng lệch CapCut không làm được → vẽ cả hộp thành ảnh đặt dưới chữ
    const art = bg && o.box && !o.rawText && (bg.border?.width || bg.shadow) ? boxSpec(bg, widest * px, boxH, scale * tf.scale) : null
    const mat: Json = {
      content: JSON.stringify({ styles, text: joined }),
      font_path: font.path,
      font_size: size,
      text_color: hexOf(base.rgb),
      line_max_width: 0.95,
      alignment: { left: 0, center: 1, right: 2 }[st.align],
      border_width: stroke?.w ?? 0,
      ...(stroke ? { border_color: hexOf(stroke.rgb), border_alpha: stroke.a } : {}),
    }
    let flag = MOLD.text.material.check_flag as number
    if (bg && !art) {
      const c2 = parseColor(bg.color)
      Object.assign(mat, { background_style: 2, background_color: hexOf(c2.rgb), background_alpha: r6(c2.a), background_round_radius: r6(Math.min(1, (bg.radius * 2 * scale) / boxH)) })
      flag |= 16
      if (bg.border?.width) tally('border')
    }
    if (shadow) {
      const c2 = parseColor(shadow.color)
      Object.assign(mat, { has_shadow: true, shadow_color: hexOf(c2.rgb), shadow_alpha: r6(c2.a) })
      flag |= 32
    }
    mat.check_flag = flag

    const s = span(c)
    const len = us(s.b) - us(s.a)
    const pose = (local: number): { x: number; y: number; alpha: number } => {
      const q = animatedTransform(c, ar, local).transform
      return { x: q.x * 2 - 1, y: 1 - q.y * 2, alpha: q.opacity }
    }
    /** `base` = độ phóng gốc của lớp (ảnh hộp khác 1); chữ có hộp thì hộp và chữ cùng một kiểu bật, không dùng hiệu ứng chữ CapCut */
    const place = (seg: Json, base = 1): Json => {
      const first = pose(0)
      Object.assign(seg.clip, { transform: { x: r6(first.x), y: r6(first.y) }, rotation: tf.rotation, alpha: r6(first.alpha) })
      const pts = sampleTimes([c.keyframes?.x, c.keyframes?.y, c.keyframes?.opacity], c.duration, false).map((t) => ({ t: Math.min(t, len), ...pose(t) }))
      if (pts.some((q) => Math.abs(q.x - pts[0].x) + Math.abs(q.y - pts[0].y) > 1e-4)) {
        keys(seg, 'KFTypePositionX', pts.map((q) => ({ t: q.t, v: q.x })))
        keys(seg, 'KFTypePositionY', pts.map((q) => ({ t: q.t, v: q.y })))
      }
      const cc = !art && c.animationIn && c.animationIn.type !== 'none' ? (o.textIn?.(c.animationIn.type, c) ?? null) : null
      const holder = cc ? mats.material_animations.find((m: Json) => seg.extra_material_refs.includes(m.id)) : null
      if (cc && holder) {
        holder.animations = [{ ...clone(cc.material), start: 0, duration: us(Math.max(2, frame(Math.min(cc.durationUs, len * 0.5)))) }]
        moved.add(cc.name)
      }
      const inn = cc && holder ? undefined : c.animationIn
      const out = c.animationOut
      if (base !== 1) seg.clip.scale = { x: r6(base), y: r6(base) }
      if (inn?.type === 'pop' && len > us(8)) {
        seg.clip.scale = { x: r6(base * 0.7), y: r6(base * 0.7) }
        keys(seg, 'KFTypeScaleX', [{ t: 0, v: base * 0.7 }, { t: us(4), v: base * 1.06 }, { t: us(7), v: base }])
      }
      const soft = (a?: { type: string }): boolean => Boolean(a && ['fade', 'slide-up', 'slide-down'].includes(a.type))
      if (c.keyframes?.opacity?.length) keys(seg, 'KFTypeAlpha', pts.map((q) => ({ t: q.t, v: q.alpha })))
      else if (soft(inn) || soft(out)) {
        const d1 = soft(inn) ? Math.min(inn!.duration, len / 2) : 0
        const d2 = soft(out) ? Math.min(out!.duration, len / 2) : 0
        keys(seg, 'KFTypeAlpha', [...(d1 ? [{ t: 0, v: 0 }] : []), { t: d1, v: first.alpha }, { t: len - d2, v: first.alpha }, ...(d2 ? [{ t: len, v: 0 }] : [])])
      }
      return seg
    }
    if ((c.reveal || st.highlight) && !o.rawText) tally('reveal')
    if (c.counter) tally('counter')
    const seg = place(addSegment('text', mat, s, null))
    // giá cũ bị gạch: CapCut không có chữ gạch ngang → đặt một nét dài đè lên, thiếu nét này là sai nghĩa
    let strike: Json | undefined
    if (st.strike?.width && lines.length === 1) {
      const dash = '—'.repeat(Math.max(1, Math.round(widest / Math.max(0.3, font.width('—')))))
      const dashSize = Math.round((widest / Math.max(0.1, font.width(dash))) * size * 10) / 10
      const only: Json = { ...part(0, dash.length, st.strike.color), size: dashSize }
      delete only.strokes
      strike = place(addSegment('text', { content: JSON.stringify({ styles: [only], text: dash }), font_path: font.path, font_size: dashSize, text_color: hexOf(parseColor(st.strike.color).rgb), line_max_width: 0.95, border_width: 0 }, s, null))
    }
    let box: Json | undefined
    if (art) {
      const path = o.box!(art)
      const { width, height } = boxSize(art)
      let m = media.get(path)
      if (!m) media.set(path, (m = { id: o.id().toLowerCase(), path, name: path.split(/[\\/]/).pop()!, still: true, width, height, durationUs: 0, drawn: true }))
      const photo = addSegment('photo', { path: path.replace(/\\/g, '/'), material_name: m.name, local_material_id: m.id, width, height }, s, { start: 0, duration: len }, { volume: 0 })
      box = place(photo, width / fitSize(width, height, W, H, 'contain').w)
      tally('box')
    }
    return { ...s, seg, ...(strike ? { strike } : {}), ...(box ? { box } : {}) }
  }

  // ── âm thanh ──
  const talk = talkSpans(p)
  const audio = (c: AudioClip, t: Track): { a: number; b: number; seg: Json } | null => {
    if (c.muted || t.muted) return null
    const f = fileOf(c)
    if (!f) return null
    const s = span(c)
    const len = us(s.b) - us(s.a)
    const fileUs = f.asset.meta.duration ?? 0
    const src = sourceRange(c, len, fileUs)
    const name = f.path.split(/[\\/]/).pop()!
    const mat = { ...(o.sound?.(f.path) ?? {}), path: f.path.replace(/\\/g, '/'), name: String(o.sound?.(f.path)?.name ?? name), duration: fileUs || src.start + src.duration, local_material_id: o.id().toLowerCase(), music_id: String(o.sound?.(f.path)?.music_id ?? o.id().toLowerCase()) }
    // (0.13) CapCut không tự hạ nhạc khi có lời như bản xuất của app → ghi sẵn mức đã hạ, không thì nhạc to bằng giọng
    const spans = t.role === 'music' ? talk : []
    const level = (q: number): number => volumeAt(c, q) * t.volume * (spans.length ? duckAt(spans, c.start + q) : 1)
    const bends = spans.flatMap((x) => [x.a - DUCK_IN, x.a, x.b, x.b + DUCK_OUT]).map((x) => Math.round(x - c.start)).filter((x) => x > 0 && x < c.duration)
    const at = [...new Set([...sampleTimes([c.keyframes?.volume], c.duration, false), ...(bends.length ? [0, ...bends, c.duration] : [])])].sort((x, y) => x - y)
    const seg = addSegment('audio', mat, s, src, { volume: level(0), speed: c.speed, fade: [Math.min(c.fadeIn, len), Math.min(c.fadeOut, len)] })
    // một mức từ đầu đến cuối thì không đặt mốc: người dùng kéo to nhỏ một phát là xong
    const vs = at.map((q) => ({ q, v: level(q) }))
    const pts = vs.filter((x, i) => !i || i === vs.length - 1 || Math.abs(x.v - vs[i - 1].v) > 0.002 || Math.abs(x.v - vs[i + 1].v) > 0.002)
    if (pts.some((x) => Math.abs(x.v - pts[0].v) > 0.002)) keys(seg, 'KFTypeVolume', pts.map(({ q, v }) => ({ t: src.start + Math.min(q, len) * c.speed, v })))
    if (c.audioFx && c.audioFx !== 'none') tally('audioFx')
    return { ...s, seg }
  }

  /** CapCut gắn chuyển cảnh vào đoạn TRƯỚC chỗ cắt; hai đoạn phải liền nhau */
  const join = (prev: { a: number; b: number; seg: Json } | null, next: { a: number; b: number }, type?: TransitionType): void => {
    if (!type || type === 'none' || !o.transition) return
    const x = prev && prev.b === next.a ? o.transition(type, turns.get(type) ?? 0) : null
    if (!prev || !x) return tally('transition')
    turns.set(type, (turns.get(type) ?? 0) + 1)
    const duration = us(Math.max(2, frame(Math.min(x.durationUs, us(Math.min(prev.b - prev.a, next.b - next.a)) * 0.4))))
    const e = { ...clone(x.material), id: o.id(), duration }
    mats.transitions.push(e)
    prev.seg.extra_material_refs.splice(2, 0, e.id)
    used.add(x.name)
  }
  /** ảnh hộp chữ: trên mọi hình, dưới mọi chữ; hộp hiện sau (nhãn nhỏ) nằm trên hộp hiện trước */
  const boxes = lanes('photo')
  const turns = new Map<TransitionType, number>()
  const used = new Set<string>()
  const pictures: Json[] = []
  const texts: Json[] = []
  const sounds: Json[] = []
  const mainTrack = p.tracks.find((t) => t.type === 'video' && t.role === 'main' && !t.hidden) ?? p.tracks.find((t) => t.type === 'video' && !t.hidden)
  for (const t of p.tracks) {
    if (t.type === 'video') {
      const l = lanes('photo')
      let last: { a: number; b: number; seg: Json } | null = null
      for (const c of live<VisualClip>(t, ['video', 'image'])) {
        const r = visual(c, t, t === mainTrack)
        if (!r) continue
        if (t === mainTrack) join(last, r, c.transitionIn?.type)
        l.put(r.a, r.b, r.seg)
        last = r
      }
      pictures.push(...(t === mainTrack ? l.tracks : l.tracks.map((x) => ({ ...x, flag: 2 }))))
    } else if (t.type === 'text') {
      const l = lanes('text')
      const over = lanes('text')
      for (const c of live<TextClip>(t, ['text'])) {
        const r = text(c)
        if (!r) continue
        l.put(r.a, r.b, r.seg)
        if (r.strike) over.put(r.a, r.b, r.strike)
        if (r.box) boxes.put(r.a, r.b, r.box)
      }
      texts.push(...l.tracks, ...over.tracks)
    } else if (t.type === 'audio') {
      const l = lanes('audio')
      for (const c of live<AudioClip>(t, ['audio'])) {
        const r = audio(c, t)
        if (r) l.put(r.a, r.b, r.seg)
      }
      sounds.push(...l.tracks)
    } else for (const c of live<Clip>(t, ['effect'])) if (c.type === 'effect') tally(c.effect === 'grade' ? 'color' : 'effect')
  }
  // ── nhãn dán ── nảy vào, mờ dần ra như người dựng hay làm
  const stuck = lanes('sticker')
  const pasted = new Set<string>()
  for (const x of [...(source.stickers ?? [])].sort((a, b) => a.start - b.start)) {
    const pic = frame(x.start) < total ? o.sticker?.(x.id) : null
    if (!pic) continue
    const s = span(x)
    const len = us(s.b) - us(s.a)
    const scale = (x.width * STICKER_BASE) / pic.width
    const seg = addSegment('sticker', pic.material, s, null)
    Object.assign(seg.clip, { transform: { x: r6(x.x * 2 - 1), y: r6(1 - x.y * 2) }, scale: { x: r6(scale), y: r6(scale) }, rotation: x.rotation, flip: { vertical: false, horizontal: Boolean(x.flip) } })
    if (len > us(16)) {
      seg.clip.scale = { x: r6(scale * 0.5), y: r6(scale * 0.5) }
      keys(seg, 'KFTypeScaleX', [{ t: 0, v: scale * 0.5 }, { t: us(4), v: scale * 1.12 }, { t: us(7), v: scale }])
      keys(seg, 'KFTypeAlpha', [{ t: 0, v: 1 }, { t: len - us(5), v: 1 }, { t: len, v: 0 }])
    }
    stuck.put(s.a, s.b, seg)
    pasted.add(pic.name)
  }
  const drawn = pictures.length
  pictures.push(...boxes.tracks.map((x) => ({ ...x, flag: 2 })))
  // CapCut: track hình chính ở dưới cùng, rồi lớp chồng, nhãn dán, chữ, âm thanh
  content.tracks = [...pictures, ...stuck.tracks, ...texts, ...sounds]
  ;(content.tracks as Json[]).forEach((t, i) => t.segments.forEach((s: Json) => (s.track_render_index = i)))
  pictures.slice(1).forEach((t, i) => t.segments.forEach((s: Json) => (s.render_index = i + 1)))
  // track chính có khoảng trống → tắt nam châm kẻo CapCut dồn clip lại
  let edge = 0
  for (const s of (pictures[0]?.segments ?? []) as Json[]) {
    if (s.target_timerange.start > edge) content.config.maintrack_adsorb = false
    edge = s.target_timerange.start + s.target_timerange.duration
  }

  const notes: string[] = []
  if (missing.size) notes.push(`Bỏ qua ${missing.size} file không còn trên máy: ${[...missing].slice(0, 4).join(', ')}.`)
  if (replaced.size) notes.push(`Máy chưa cài phông ${[...replaced].map((x) => `«${x}»`).join(', ')} → dùng phông bạn hay dùng trong CapCut (hoặc Segoe UI) thay thế. Cài phông đó vào Windows rồi bấm lại để giống hơn.`)
  if (count.color) notes.push('Chỉnh màu của app không mang sang được → dùng màu gốc, chỉnh lại trong CapCut nếu cần.')
  if (used.size) notes.push(`Chuyển cảnh CapCut đã gắn: ${[...used].join(', ')}.`)
  if (pasted.size) notes.push(`Nhãn dán CapCut đã dán: ${[...pasted].join(', ')}.`)
  if (moved.size) notes.push(`Hiệu ứng chữ CapCut: ${[...moved].join(', ')}.`)
  if (count.transition) notes.push(`${count.transition} chuyển cảnh thành cắt thẳng.`)
  if (count.effect) notes.push(`${count.effect} lớp hiệu ứng (rung, nhiễu, tối góc…) không mang sang.`)
  if (count.reveal) notes.push('Chữ hiện từng từ / đổi màu theo lời → hiện cả cụm một lần.')
  if (count.counter) notes.push('Số chạy → hiện sẵn số cuối.')
  if (count.border) notes.push('Hộp chữ có viền → CapCut chỉ giữ nền, không có viền.')
  if (count.audioFx) notes.push(`${count.audioFx} đoạn tiếng có hiệu ứng giọng → dùng tiếng gốc.`)
  if (count.box) notes.push('Hộp chữ là ảnh nằm ngay dưới lớp chữ. Sửa chữ dài hơn hoặc ngắn hơn trong CapCut thì kéo lại cỡ hộp cho vừa.')
  if (projectDuration(p) > 0 && !drawn) notes.push('Dự án không có hình nào.')
  return { content, media: [...media.values()], notes }
}

/** các file mô tả dự án đi kèm `draft_content.json` */
export function draftFiles(d: Draft, o: { name: string; folder: string; root: string; nowUs: number; id(): string }): Record<string, Json> {
  const timeline = o.id()
  const sec = Math.floor(o.nowUs / 1e6)
  const content: Json = { ...d.content, id: timeline }
  const meta = clone(MOLD.meta)
  meta.draft_materials[0].value = d.media.map((m) => {
    const long = m.still ? 5_000_000 : m.durationUs
    return {
      ...clone(MOLD.meta_item),
      id: m.id,
      file_Path: m.path.replace(/\\/g, '/'),
      extra_info: m.name,
      metetype: m.still ? 'photo' : 'video',
      duration: long,
      width: m.width,
      height: m.height,
      create_time: sec,
      import_time: sec,
      import_time_ms: o.nowUs,
      roughcut_time_range: m.still ? { start: -1, duration: -1 } : { start: 0, duration: long },
    }
  })
  Object.assign(meta, { draft_id: o.id(), draft_name: o.name, draft_fold_path: o.folder.replace(/\\/g, '/'), draft_root_path: o.root, tm_draft_create: o.nowUs, tm_draft_modified: o.nowUs, tm_duration: content.duration })
  const project = clone(MOLD.project)
  Object.assign(project, { id: o.id(), main_timeline_id: timeline, create_time: o.nowUs, update_time: o.nowUs, timelines: [{ ...project.timelines[0], id: timeline, create_time: o.nowUs, update_time: o.nowUs }] })
  const layout = clone(MOLD.layout)
  layout.dockItems = [{ ...layout.dockItems[0], timelineIds: [timeline] }]
  return {
    'draft_content.json': content,
    [`Timelines/${timeline}/draft_content.json`]: content,
    'draft_meta_info.json': meta,
    'Timelines/project.json': project,
    'timeline_layout.json': layout,
    'draft_agency_config.json': clone(MOLD.agency),
  }
}

