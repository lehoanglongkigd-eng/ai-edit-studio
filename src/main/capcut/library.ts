/**
 * (0.10) KHO CAPCUT TRÊN MÁY — nhạc, tiếng động, chuyển cảnh người dùng ĐÃ dùng trong các dự án CapCut của họ và file còn nằm
 * trong bộ nhớ đệm của CapCut. Chỉ ĐỌC dự án / bộ nhớ đệm, không sửa, không tải gì. CapCut không có cổng cho app khác tìm nhạc,
 * nên muốn thêm bài: thêm vào một dự án CapCut bất kỳ (CapCut tải file về) → lần quét sau app thấy.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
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

export interface CapcutLibrary {
  music: CapcutSound[]
  sfx: CapcutSound[]
  transitions: CapcutTransition[]
  textIn: CapcutAnimation[]
  /** file phông người dùng hay dùng (nhiều nhất trước) */
  fonts: string[]
  /** tên giọng CapCut người dùng hay dùng */
  voices: string[]
}
export const EMPTY_LIBRARY: CapcutLibrary = { music: [], sfx: [], transitions: [], textIn: [], fonts: [], voices: [] }

/** phần rút từ một dự án (lưu đệm theo ngày sửa để không đọc lại mấy trăm dự án mỗi lần) */
interface DraftUse {
  audios: Json[]
  transitions: Json[]
  textIn: Json[]
  fonts: string[]
  voices: string[]
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const AUDIO_KEYS = ['type', 'name', 'path', 'duration', 'music_id', 'category_id', 'category_name', 'app_id', 'check_flag', 'source_platform', 'effect_id', 'resource_id', 'third_resource_id', 'copyright_limit_type']
const TRANSITION_KEYS = ['type', 'name', 'path', 'duration', 'effect_id', 'resource_id', 'third_resource_id', 'source_platform', 'sub_type', 'adjust_params', 'is_overlap', 'platform', 'category_id', 'category_name', 'is_ai_transition', 'video_path', 'task_id']
const ANIM_KEYS = ['id', 'type', 'start', 'duration', 'path', 'platform', 'resource_id', 'third_resource_id', 'source_platform', 'name', 'category_id', 'category_name', 'panel', 'material_type', 'anim_adjust_params']
const pickKeys = (x: Json, keys: string[]): Json => Object.fromEntries(keys.filter((k) => k in x).map((k) => [k, x[k]]))

/** rút nhạc / tiếng động / chuyển cảnh lấy từ kho CapCut (bỏ file riêng của người dùng, giọng đọc) — hàm thuần */
export function usesOf(content: unknown): DraftUse {
  const m = ((content as Json | null)?.materials ?? {}) as Record<string, unknown>
  const list = (k: string): Json[] => (Array.isArray(m[k]) ? (m[k] as unknown[]).filter((x): x is Json => !!x && typeof x === 'object') : [])
  return {
    audios: list('audios').filter((x) => (x.type === 'music' || x.type === 'sound') && str(x.path) && str(x.name)).map((x) => pickKeys(x, AUDIO_KEYS)),
    transitions: list('transitions').filter((x) => str(x.path) && str(x.effect_id) && !x.is_ai_transition).map((x) => pickKeys(x, TRANSITION_KEYS)),
    textIn: list('material_animations')
      .flatMap((x) => (Array.isArray(x.animations) ? (x.animations as Json[]) : []))
      .filter((a) => a.type === 'in' && a.material_type === 'sticker' && str(a.path) && str(a.name))
      .map((a) => pickKeys(a, ANIM_KEYS)),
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

/** gộp các dự án (mới trước) → kho, xếp theo số lần dùng (hàm thuần) */
export function mergeUses(uses: DraftUse[], has: (path: string) => boolean): CapcutLibrary {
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
  const usual = (lens: Map<number, number>, or: number): number => [...lens].sort((a, b) => b[1] - a[1])[0]?.[0] ?? or
  const byUse = <T extends { uses: number }>(xs: T[]): T[] => xs.sort((a, b) => b.uses - a.uses)
  const all = byUse([...sounds.values()])
  const clean = ({ kind: _k, ...s }: CapcutSound & { kind: string }): CapcutSound => s
  return {
    music: all.filter((s) => s.durationSec >= MIN_MUSIC_SEC && (s.kind === 'music' || isSong(s.name))).map(clean),
    sfx: all.filter((s) => s.durationSec > 0 && s.durationSec < 6).map(clean),
    transitions: byUse([...trans.values()]).map(({ lens, ...t }) => ({ ...t, durationUs: usual(lens, 466_666) })),
    textIn: byUse([...anims.values()]).map(({ lens, ...a }) => ({ ...a, durationUs: usual(lens, 500_000) })),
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

/** tiếng động của app → tên tiếng trong kho CapCut (đầu danh sách = ưu tiên) */
const SFX_NAMES: Record<string, string[]> = {
  whoosh: ['Woosh', 'swish_whoosh (large)(794558)', 'Swish'],
  'whoosh-double': ['swish_whoosh (large)(794558)', 'Woosh'],
  swoosh: ['Swish', 'Woosh'],
  swipe: ['Swish'],
  zoom: ['Fast Swoosh Pop 01', 'Woosh'],
  pop: ['pop! (tapping the mouth with a hand)(912415)', 'Poyoi (jump, speech bubble, telop)'],
  bubble: ['游戏点击气泡声', 'Poyoi (jump, speech bubble, telop)'],
  ding: ['Ding', '回答正确-963433'],
  notify: ['Follow/like notification ding'],
  sparkle: ['Magic reveal'],
  coin: ['Sound of coin'],
  cash: ['Sound of coin'],
  shutter: ['按下相机快门1', 'Taking photos', '手机拍照'],
  wrong: ['Wrong answer'],
}
export function nearSfx(list: CapcutSound[], id: string): CapcutSound | null {
  for (const n of SFX_NAMES[id] ?? []) {
    const s = list.find((x) => x.name === n)
    if (s) return s
  }
  return null
}

const norm = (p: string): string => p.replace(/\\/g, '/').toLowerCase()
/** bài / tiếng trong kho theo đường dẫn file */
export function soundAt(lib: CapcutLibrary, path: string): CapcutSound | null {
  const k = norm(path)
  return lib.music.find((s) => norm(s.path) === k) ?? lib.sfx.find((s) => norm(s.path) === k) ?? null
}

interface CacheFile {
  v: 2
  drafts: Record<string, { key: string; uses: DraftUse }>
}

/** quét các dự án CapCut (có đệm ở `cacheFile`); chưa cài CapCut → kho rỗng */
export async function scanCapcutLibrary(o: { cacheFile: string; draftsDir?: string | null; /** tên dự án không tính (do app tạo) */ skip?: Set<string> }): Promise<CapcutLibrary> {
  const root = o.draftsDir === undefined ? await findDraftsDir() : o.draftsDir
  if (!root) return EMPTY_LIBRARY
  const cache = await readFile(o.cacheFile, 'utf8')
    .then((s) => JSON.parse(s) as CacheFile)
    .then((c) => (c.v === 2 && c.drafts ? c.drafts : {}))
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
        .catch((): DraftUse => ({ audios: [], transitions: [], textIn: [], fonts: [], voices: [] }))
      next[d.id] = { key: d.key, uses }
      // file dự án có khi vài chục MB → nhường cho giao diện giữa các file
      await new Promise((r) => setImmediate(r))
    }
  }
  if (changed) {
    const tmp = `${o.cacheFile}.${process.pid}.tmp`
    await mkdir(dirname(o.cacheFile), { recursive: true })
      .then(() => writeFile(tmp, JSON.stringify({ v: 2, drafts: next } satisfies CacheFile)))
      .then(() => renameRetry(tmp, o.cacheFile))
      .catch(() => undefined)
  }
  return mergeUses(found.map((d) => next[d.id].uses), existsSync)
}
