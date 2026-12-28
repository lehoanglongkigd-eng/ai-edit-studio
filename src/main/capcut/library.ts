/**
 * (0.10) KHO CAPCUT TRÊN MÁY — nhạc, tiếng động, chuyển cảnh người dùng ĐÃ dùng trong các dự án CapCut của họ và file còn nằm
 * trong bộ nhớ đệm của CapCut. Chỉ ĐỌC dự án / bộ nhớ đệm, không sửa, không tải gì. CapCut không có cổng cho app khác tìm nhạc,
 * nên muốn thêm bài: thêm vào một dự án CapCut bất kỳ (CapCut tải file về) → lần quét sau app thấy.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { stickerKind, type StickerKind } from '@shared/capcut-stickers'
import { isTenseMood, moodOfName } from '@shared/music-mood'
import type { TransitionType } from '@shared/schema/project'
import { renameRetry } from '../fs-retry'
import { findDraftsDir } from './export'

type Json = Record<string, unknown>

export interface CapcutSound {
  name: string
  path: string
  durationSec: number
  /** nhóm trong kho CapCut («Tiếp thị», «Yêu thích»…) */
  category: string
  /** số lần người dùng đã dùng */
  uses: number
  /** thông tin CapCut cần để nhận ra bài trong kho của nó */
  material: Json
}

export interface CapcutTransition {
  id: string
  name: string
  /** µs — độ dài người dùng hay để nhất */
  durationUs: number
  uses: number
  material: Json
}

/** hiệu ứng chữ chạy vào */
export interface CapcutAnimation {
  id: string
  name: string
  durationUs: number
  uses: number
  material: Json
}

/** (0.17) nhãn dán người dùng đã từng dán, chỉ giữ cái app hiểu nghĩa */
export interface CapcutSticker extends StickerKind {
  id: string
  name: string
  /** file hình trong bộ nhớ đệm của CapCut */
  file: string
  /** cỡ gốc (điểm ảnh) và số khung hình */
  width: number
  height: number
  frames: number
  /** độ phóng người dùng hay để */
  scale: number
  uses: number
  material: Json
}

export interface CapcutLibrary {
  music: CapcutSound[]
  sfx: CapcutSound[]
  transitions: CapcutTransition[]
  textIn: CapcutAnimation[]
  stickers: CapcutSticker[]
  /** file phông người dùng hay dùng (nhiều nhất trước) */
  fonts: string[]
  /** tên giọng CapCut người dùng hay dùng */
  voices: string[]
}
export const EMPTY_LIBRARY: CapcutLibrary = { music: [], sfx: [], transitions: [], textIn: [], stickers: [], fonts: [], voices: [] }

/** phần rút từ một dự án (lưu đệm theo ngày sửa để không đọc lại mấy trăm dự án mỗi lần) */
interface DraftUse {
  audios: Json[]
  transitions: Json[]
  textIn: Json[]
  /** (0.17) nhãn dán, `scale` = độ phóng lúc dán */
  stickers?: { scale: number; material: Json }[]
  fonts: string[]
  voices: string[]
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const AUDIO_KEYS = ['type', 'name', 'path', 'duration', 'music_id', 'category_id', 'category_name', 'app_id', 'check_flag', 'source_platform', 'effect_id', 'resource_id', 'third_resource_id', 'copyright_limit_type']
const TRANSITION_KEYS = ['type', 'name', 'path', 'duration', 'effect_id', 'resource_id', 'third_resource_id', 'source_platform', 'sub_type', 'adjust_params', 'is_overlap', 'platform', 'category_id', 'category_name', 'is_ai_transition', 'video_path', 'task_id']
const ANIM_KEYS = ['id', 'type', 'start', 'duration', 'path', 'platform', 'resource_id', 'third_resource_id', 'source_platform', 'name', 'category_id', 'category_name', 'panel', 'material_type', 'anim_adjust_params']
const STICKER_KEYS = ['type', 'name', 'path', 'sticker_id', 'resource_id', 'category_id', 'category_name', 'platform', 'source_platform', 'check_flag', 'sub_type', 'sequence_type', 'cycle_setting']
const pickKeys = (x: Json, keys: string[]): Json => Object.fromEntries(keys.filter((k) => k in x).map((k) => [k, x[k]]))

/** rút nhạc / tiếng động / chuyển cảnh lấy từ kho CapCut (bỏ file riêng của người dùng, giọng đọc) — hàm thuần */
export function usesOf(content: unknown): DraftUse {
  const m = ((content as Json | null)?.materials ?? {}) as Record<string, unknown>
  const objects = (v: unknown): Json[] => (Array.isArray(v) ? v.filter((x): x is Json => !!x && typeof x === 'object') : [])
  const list = (k: string): Json[] => objects(m[k])
  const pasted = new Map(list('stickers').filter((x) => str(x.path) && str(x.resource_id) && str(x.name)).map((x) => [str(x.id), x]))
  const segments = pasted.size ? objects((content as Json).tracks).filter((t) => t.type === 'sticker').flatMap((t) => objects(t.segments)) : []
  return {
    audios: list('audios').filter((x) => (x.type === 'music' || x.type === 'sound') && str(x.path) && str(x.name)).map((x) => pickKeys(x, AUDIO_KEYS)),
    transitions: list('transitions').filter((x) => str(x.path) && str(x.effect_id) && !x.is_ai_transition).map((x) => pickKeys(x, TRANSITION_KEYS)),
    textIn: list('material_animations')
      .flatMap((x) => (Array.isArray(x.animations) ? (x.animations as Json[]) : []))
      .filter((a) => a.type === 'in' && a.material_type === 'sticker' && str(a.path) && str(a.name))
      .map((a) => pickKeys(a, ANIM_KEYS)),
    stickers: segments.flatMap((s) => {
      const x = pasted.get(str(s.material_id))
      return x ? [{ scale: num(((s.clip as Json | undefined)?.scale as Json | undefined)?.x) || 1, material: pickKeys(x, STICKER_KEYS) }] : []
    }),
    fonts: list('texts').map((x) => str(x.font_path)).filter(Boolean),
    voices: list('audios').filter((x) => x.type === 'text_to_audio').map((x) => str(x.tone_type)).filter(Boolean),
  }
}

/** bài ngắn hơn mức này là tiếng động, không dùng làm nhạc nền */
export const MIN_MUSIC_SEC = 45

/**
 * (0.13) bản nhạc CapCut xếp trong mục «Hiệu ứng âm thanh» (VD «Cinema Trailer01» dài 2 phút): đủ dài và tên là nhạc thì cũng dùng làm
 * nhạc nền. Tiếng nền thật (mèo kêu, mưa, gõ phím) thì không.
 */
const isSong = (name: string): boolean => {
  const mood = moodOfName(name)
  return (mood !== null && isTenseMood(mood)) || /nhạc|music|bgm|theme|underscore|soundtrack|instrumental|配乐|音乐/i.test(name)
}

/** hình của một nhãn dán trong bộ nhớ đệm CapCut; null = loại cũ hoặc chưa tải đủ, không biết cỡ nên không dùng */
type StickerArt = Pick<CapcutSticker, 'file' | 'width' | 'height' | 'frames'>
export function stickerArt(dir: string): StickerArt | null {
  try {
    const x = JSON.parse(readFileSync(join(dir, 'heycanInfo.json'), 'utf8')) as Json
    const file = ['final.gif', 'singleImage.png', 'SequenceMap.png'].map((f) => join(dir, f)).find((f) => existsSync(f))
    const [width, height] = [num(x.singleWidth), num(x.singleHeight)]
    return file && width > 0 && height > 0 ? { file, width, height, frames: Math.max(1, num(x.frameCount)) } : null
  } catch {
    return null
  }
}

/** gộp các dự án (mới trước) → kho, xếp theo số lần dùng (hàm thuần khi đưa sẵn `has` và `art`) */
export function mergeUses(uses: DraftUse[], has: (path: string) => boolean, art: (dir: string) => StickerArt | null = stickerArt): CapcutLibrary {
  const sounds = new Map<string, CapcutSound & { kind: string }>()
  const trans = new Map<string, CapcutTransition & { lens: Map<number, number> }>()
  for (const u of uses) {
    for (const a of u.audios) {
      // bài CapCut đánh dấu hạn chế bản quyền → không tự chọn
      if (str(a.copyright_limit_type) && a.copyright_limit_type !== 'none') continue
      const key = str(a.music_id) || str(a.name)
      const old = sounds.get(key)
      if (old) old.uses++
      else if (has(str(a.path))) {
        const { path, ...material } = a
        sounds.set(key, { name: str(a.name), path: str(path), durationSec: num(a.duration) / 1e6, category: str(a.category_name), uses: 1, material, kind: str(a.type) })
      }
    }
    for (const t of u.transitions) {
      const id = str(t.effect_id)
      const old = trans.get(id)
      if (old) old.uses++
      else if (has(str(t.path))) trans.set(id, { id, name: str(t.name), durationUs: num(t.duration), uses: 1, material: t, lens: new Map() })
      const cur = trans.get(id)
      if (cur && num(t.duration) > 0) cur.lens.set(num(t.duration), (cur.lens.get(num(t.duration)) ?? 0) + 1)
    }
  }
  const anims = new Map<string, CapcutAnimation & { lens: Map<number, number> }>()
  const count = (xs: string[]): string[] => {
    const n = new Map<string, number>()
    for (const x of xs) n.set(x, (n.get(x) ?? 0) + 1)
    return [...n].sort((a, b) => b[1] - a[1]).map(([x]) => x)
  }
  for (const a of uses.flatMap((u) => u.textIn)) {
    const id = str(a.resource_id) || str(a.id)
    const old = anims.get(id)
    if (old) old.uses++
    else if (has(str(a.path))) anims.set(id, { id, name: str(a.name), durationUs: num(a.duration), uses: 1, material: a, lens: new Map() })
    const cur = anims.get(id)
    if (cur && num(a.duration) > 0) cur.lens.set(num(a.duration), (cur.lens.get(num(a.duration)) ?? 0) + 1)
  }
  const stickers = new Map<string, CapcutSticker & { scales: number[] }>()
  for (const { scale, material } of uses.flatMap((u) => u.stickers ?? [])) {
    const [id, name, path] = [str(material.resource_id), str(material.name), str(material.path)]
    const kind = stickerKind(id, name)
    if (!kind) continue
    const old = stickers.get(id)
    if (old) {
      old.uses++
      old.scales.push(scale)
      continue
    }
    const pic = has(path) ? art(path) : null
    if (pic) stickers.set(id, { ...kind, id, name, ...pic, scale, uses: 1, material, scales: [scale] })
  }
  const usual = (lens: Map<number, number>, or: number): number => [...lens].sort((a, b) => b[1] - a[1])[0]?.[0] ?? or
  const byUse = <T extends { uses: number }>(xs: T[]): T[] => xs.sort((a, b) => b.uses - a.uses)
  const all = byUse([...sounds.values()])
  const clean = ({ kind: _k, ...s }: CapcutSound & { kind: string }): CapcutSound => s
  return {
    music: all.filter((s) => s.durationSec >= MIN_MUSIC_SEC && (s.kind === 'music' || isSong(s.name))).map(clean),
    sfx: all.filter((s) => s.durationSec > 0 && s.durationSec < 6).map(clean),
    transitions: byUse([...trans.values()]).map(({ lens, ...t }) => ({ ...t, durationUs: usual(lens, 466_666) })),
    textIn: byUse([...anims.values()]).map(({ lens, ...a }) => ({ ...a, durationUs: usual(lens, 500_000) })),
    stickers: byUse([...stickers.values()]).map(({ scales, ...s }) => ({ ...s, scale: scales.sort((a, b) => a - b)[Math.floor(scales.length / 2)] })),
    fonts: count(uses.flatMap((u) => u.fonts)).filter((f) => /\.(ttf|otf)$/i.test(f) && has(f)).slice(0, 12),
    voices: count(uses.flatMap((u) => u.voices)).slice(0, 5),
  }
}

/** chuyển cảnh của app → chuyển cảnh CapCut gần nghĩa nhất (mã trong kho CapCut), xếp theo ưu tiên */
const NEAR: { types: TransitionType[]; ids: string[] }[] = [
  // Kết hợp · Mờ dần giao thoa · Chuyển ảnh mượt mà
  { types: ['fade', 'dip'], ids: ['6724845717472416269', '7647878809185799444', '7530461967044185360'] },
  { types: ['blur'], ids: ['7530461967044185360', '7134999483762348545', '6724845717472416269'] },
  // Kéo vào ii · Kéo vào · Giảm dần zoom
  { types: ['zoom-in', 'zoom-out', 'spin'], ids: ['7291211157254181377', '6724226861666144779', '7262258307128103425'] },
  // Sóng bên phải · Vuốt sang trái · Bên trái
  { types: ['slide-left', 'slide-right', 'whip-left', 'whip-right', 'wipe-left', 'wipe-right'], ids: ['7347595541234061826', '6858191510865711629', '6726711499676455435'] },
  { types: ['slide-up', 'slide-down', 'wipe-up', 'wipe-down'], ids: ['6724846395116753416', '6858191497280360973'] },
  // Chói lòa 2 · Flashback
  { types: ['flash', 'glitch'], ids: ['6952697917563998722', '7252586720078598658'] },
]

/**
 * chọn chuyển cảnh CapCut cho một kiểu của app: xoay vòng giữa các loại gần nghĩa (`turn` = lần thứ mấy dùng kiểu này) cho đỡ
 * lặp; không có loại gần nghĩa → loại người dùng hay dùng nhất (hàm thuần)
 */
export function nearTransition(list: CapcutTransition[], type: TransitionType, turn = 0): CapcutTransition | null {
  const near = (NEAR.find((n) => n.types.includes(type))?.ids ?? []).flatMap((id) => list.find((x) => x.id === id) ?? [])
  return near[turn % Math.max(1, near.length)] ?? list[0] ?? null
}

/** hiệu ứng chữ: Khắc laser · Sóng dồn · Bật lên | Trượt lên · Lên trên | Rõ dần · Trôi mờ dần (theo thứ tự người dùng hay dùng) */
const TEXT_NEAR: Record<string, string[]> = {
  pop: ['7229621702668325378', '6918927741362377218', '7145435451946439170'],
  'slide-up': ['6763470111253729803', '7149113228788765186'],
  'slide-down': ['6763470111253729803'],
  fade: ['6724916044072227332', '7645957241736285460'],
}
export function nearTextAnimation(list: CapcutAnimation[], type: string): CapcutAnimation | null {
  for (const id of TEXT_NEAR[type] ?? []) {
    const a = list.find((x) => x.id === id)
    if (a) return a
  }
  return null
}

/**
 * tiếng động của app → các bài thu cùng loại trong kho CapCut, xoay vòng cho đỡ nhàm (0.17). '' = bài app tự tạo cũng nằm trong vòng.
 * Loại nào không có tên ở đây thì luôn dùng bài của app.
 */
export const SFX_NAMES: Record<string, string[]> = {
  whoosh: ['Woosh', '挥动-100391', '转场 I1', '转场 E16', '转场 E7', 'Swing, sound of cutting the sky 2(881397)', '转场 E6', '挥舞-103894', 'WhooshCartoon CTE02_88.2', '转场 E5', 'Simple Whoosh sound(1039322)'],
  'whoosh-double': ['swish_whoosh (large)(794558)', 'Woosh Whoosh Short Fast Transition 6', 'Short Whoosh 2'],
  swoosh: ['Swish', '挥动-980464', '挥动-980465', '理想的 Swoosh', '挥动-980477', 'Swoosh', '转场 E14'],
  swipe: ['快速划过转场2', 'Swish', '唰 挥剑唰一声 短视频动作转场', '转场 E16'],
  zoom: ['Fast Swoosh Pop 01', 'Pop Whoosh', 'Short Whoosh 2'],
  'whoosh-deep': ['Deep woosh', 'Whoosh movie 6(1503715)', 'Remembering woosh', ''],
  page: ['Paper page turn sound 1 scene change swipe', '翻书-96247', 'Paper'],
  wind: ['Wind noise suitable for scene change', 'Fuwa: short wind noise: swipe etc(222764)', 'Woosh Wind_4(823270)'],
  pop: ['pop! (tapping the mouth with a hand)(912415)', 'Poyoi (jump, speech bubble, telop)', 'Pac (low) telop sound etc', '打开瓶塞-989036', 'Pop (lower) telop sound etc', '打开瓶盖-986455', 'Plop', 'Pack (Slightly lower) telop sound etc', 'Pon! Pop UI sound(1091642)', 'Patterop sound etc', 'Popi! Pop UI sound(1069107)', 'Pop!(1479450)'],
  bubble: ['游戏点击气泡声', 'Cute system Pyui', 'Meckuru', '可爱-101564', '"Poi (synth sound)"', 'Poyoi (jump, speech bubble, telop)'],
  tap: ['Pop-up_tap_decision sound_09(806023)', 'Pac !! (mouth sound effect)', 'Soft objects (skin, touch, etc.) Pit(1270574)', 'Click (Switch C)'],
  click: ['Click (Switch C)', 'Computer-Mouse-Click_PREM11-1148', '开关音效-971927', '鼠标点击-968045', 'Simple app sound effect "Poco" medium speed(1134032)', 'Click_Mouse_Click_02(864360)'],
  ding: ['回答正确-963433', 'Bell 02', 'Glocken 01-1 (single note)(865276)', 'Toy Glockenspiel single note Mi height(1079957)', 'Bell 03', '飞铃52', 'Bell ring "ding!"'],
  success: ['回答正确-985625', '答题正确电子提示声', '叮 答题对了', '正向-音效', 'Decision sound (game app menu screen)(1296129)', 'Right answer', 'You Are Right_01', 'Correct sound Pilone (glittering)(1248666)', 'Ping Pong Ping Pong! Quiz correct answer button(1213763)', 'Sound effect [decision / success / OK] Crystal(1000138)'],
  notify: ['Follow/like notification ding', 'UI提示-7718', 'UI提示-40022', 'UI提示-3262'],
  message: ['UI提示-40022', 'UI提示-3262', '特殊效果55', 'UI提示-7718'],
  'level-up': ['Culin. It looks like a light bulb mark is on the head.', '[Poko] The sound of cute creatures appearing', 'Decision sound (game app menu screen)(1296129)', 'Pop sound, "nice"'],
  sparkle: ['Kiratsu ☆ (light / beautiful / star)', 'Kirari ↑ (Cute, fairy tale, picture book)', 'Magic reveal', 'Kirarain ☆ beautiful acquisition sound SE', 'Kirararin ☆ Sound that a little good thing happened(134842)', 'Glitter sound / magic / star / cute / variety 05(1676085)'],
  magic: ['Magic reveal', 'Tarararan ↑ (glitter, scene change, rise)', 'Glitter ↑ (scene change, star, cute)', 'Kirarin glitter star Glocken 2', 'Glitter sound 02 / magic / star / cute(884513)'],
  chime: ['Fairy Chimes 3(1409289)', 'Bell sound title animation(954658)', 'Glocken 01-1 (single note)(865276)', 'Toy Glockenspiel single note Mi height(1079957)'],
  coin: ['Sound of coin', 'Get items, get coins, notification sounds, etc.(1682865)', 'coin! Get shop item 6', 'Coin (Kiraan) (2)(1413983)'],
  cash: ['Money, coin, cash register, shop, accounting 1', 'Ka-ching (shopping / cash register sound)(1243277)', '收银台-104490', 'Amount display (payment at the cash register)(846097)', 'Money Chakin(1184192)', 'Sound of coin'],
  shutter: ['按下相机快门1', 'Taking photos', '手机拍照', '相机快门声Camera shutter sound', '按下相机快门2', 'click (camera shutter sound single shot)(1111055)', 'click (camera shutter sound single)(930981)', 'Camera shutter sound (analog)(808890)'],
  wrong: ['Wrong answer', '回答错误-969705', '回答错误-100195'],
  typing: ['PC typing keyboard Kacha', 'Realistic sound effects for typing on keyboards', '打字声'],
  hit: ['', "I'm surprised, den sounds when I emphasize it! sound of(863204)"],
  glitch: ['Glitch sound that matches the sound logo(1192372)', 'Glitch sound that matches the sound logo(1123876)', ''],
  tada: ['A happy brass ending(1366692)', ''],
  'water-drop': ['水滴声'],
}
/** bài thu quá nhỏ, vặn hết cỡ vẫn khó nghe: chỉ dùng khi không còn bài nào cùng loại */
const SFX_FAINT: Record<string, string[]> = { ding: ['Ding'] }
/** bài thu thứ `turn` của loại tiếng này trong kho CapCut; null = dùng bài app tự tạo (hàm thuần) */
export function nearSfx(list: CapcutSound[], id: string, turn = 0): CapcutSound | null {
  const found = (names: string[] = []): (CapcutSound | null)[] => names.flatMap((n) => (n ? (list.find((x) => x.name === n) ?? []) : [null]))
  const near = found(SFX_NAMES[id])
  const pool = near.some(Boolean) ? near : found(SFX_FAINT[id])
  return pool[turn % Math.max(1, pool.length)] ?? null
}

const norm = (p: string): string => p.replace(/\\/g, '/').toLowerCase()
/** bài / tiếng trong kho theo đường dẫn file */
export function soundAt(lib: CapcutLibrary, path: string): CapcutSound | null {
  const k = norm(path)
  return lib.music.find((s) => norm(s.path) === k) ?? lib.sfx.find((s) => norm(s.path) === k) ?? null
}

interface CacheFile {
  v: 3
  drafts: Record<string, { key: string; uses: DraftUse }>
}

/** quét các dự án CapCut (có đệm ở `cacheFile`); chưa cài CapCut → kho rỗng */
export async function scanCapcutLibrary(o: { cacheFile: string; draftsDir?: string | null; /** tên dự án không tính (do app tạo) */ skip?: Set<string> }): Promise<CapcutLibrary> {
  const root = o.draftsDir === undefined ? await findDraftsDir() : o.draftsDir
  if (!root) return EMPTY_LIBRARY
  const cache = await readFile(o.cacheFile, 'utf8')
    .then((s) => JSON.parse(s) as CacheFile)
    .then((c) => (c.v === 3 && c.drafts ? c.drafts : {}))
    .catch(() => ({}) as CacheFile['drafts'])
  const found: { id: string; file: string; at: number; key: string }[] = []
  for (const e of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!e.isDirectory() || e.name.startsWith('.') || o.skip?.has(e.name)) continue
    const file = join(root, e.name, 'draft_content.json')
    const st = await stat(file).catch(() => null)
    if (st) found.push({ id: createHash('sha1').update(file).digest('hex').slice(0, 16), file, at: st.mtimeMs, key: `${st.mtimeMs}|${st.size}` })
  }
  found.sort((a, b) => b.at - a.at)
  const next: CacheFile['drafts'] = {}
  let changed = found.length !== Object.keys(cache).length
  for (const d of found) {
    const old = cache[d.id]
    if (old?.key === d.key) next[d.id] = old
    else {
      changed = true
      // dự án khoá / hỏng → coi như không có gì
      const uses = await readFile(d.file, 'utf8')
        .then((s) => usesOf(JSON.parse(s)))
        .catch((): DraftUse => ({ audios: [], transitions: [], textIn: [], stickers: [], fonts: [], voices: [] }))
      next[d.id] = { key: d.key, uses }
      // file dự án có khi vài chục MB → nhường cho giao diện giữa các file
      await new Promise((r) => setImmediate(r))
    }
  }
  if (changed) {
    const tmp = `${o.cacheFile}.${process.pid}.tmp`
    await mkdir(dirname(o.cacheFile), { recursive: true })
      .then(() => writeFile(tmp, JSON.stringify({ v: 3, drafts: next } satisfies CacheFile)))
      .then(() => renameRetry(tmp, o.cacheFile))
      .catch(() => undefined)
  }
  return mergeUses(found.map((d) => next[d.id].uses), existsSync)
}
