/**
 * (0.10) GIỌNG CỦA CAPCUT — CapCut tạo giọng trên máy chủ của họ và không cho app khác gọi, nên đi đường vòng hợp lệ:
 * app ghi một dự án CapCut chỉ có lời đọc (mỗi câu một dòng chữ) → người dùng chọn hết chữ, bấm «Chuyển văn bản thành giọng nói»
 * với giọng mình thích → CapCut lưu file giọng ngay trong thư mục dự án → app thấy đủ câu thì lấy về, dựng tiếp.
 * Mỗi câu một file nên mốc phụ đề khớp từng câu.
 * (0.14) Lời của nhiều video nằm chung một dự án giọng, bấm một lần; CapCut bỏ sót câu nào thì chỉ tạo lại câu đó.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { spreadWords } from '@shared/brain/voice-ai'
import type { Project, TextClip } from '@shared/schema/project'
import { SCHEMA_VERSION } from '@shared/schema/project'
import type { JobNeed } from '@shared/templates/job'
import type { TtsClient, TtsPrepare } from '../ai/providers/types'
import { runFfmpegCapture, type FfmpegBins } from '../media/ffmpeg'
import { speechBounds } from '../brain/voice/generate'

type Json = Record<string, unknown>
const SEC = 1_000_000
const norm = (s: string): string => s.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase()
/** chữ đọc từ màn hình hay tên giọng gõ tay hay sai dấu → chỉ còn a–z, 0–9 */
export const plain = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]/g, '')

/** lời → từng câu; câu quá ngắn gộp với câu sau cho giọng đọc liền mạch (hàm thuần) */
export function voiceChunks(text: string): string[] {
  const out: string[] = []
  for (const p of text.replace(/\s+/g, ' ').trim().split(/(?<=[.!?…])\s+/)) {
    if (!p) continue
    const last = out[out.length - 1]
    // câu trước quá ngắn, hoặc dấu chấm chỉ là viết tắt («v.v. và…») → nối vào
    if (last !== undefined && (last.length < 18 || !/^["“«(]?[\p{Lu}\d]/u.test(p))) out[out.length - 1] = `${last} ${p}`
    else out.push(p)
  }
  return out
}

/** màu đánh dấu dự án giọng (bìa + chữ): bộ tự bấm tìm đúng dự án và đúng dòng chữ nhờ màu này */
export const VOICE_MARK = '#FF2BD6'

/** giây dành cho một câu trong dự án giọng: sát với giọng CapCut (đo thật ~20–24 chữ cái mỗi giây) để nghe thử không bị hở */
const chunkSec = (c: string): number => Math.max(1, Math.round((c.length / 18 + 0.3) * 10) / 10)

/** giây bắt đầu của từng câu trong dự án giọng (hàm thuần) */
export function chunkStarts(chunks: string[]): number[] {
  let at = 0
  return chunks.map((c) => {
    const s = at
    at = Math.round((at + chunkSec(c)) * 10) / 10
    return s
  })
}

export function voiceProject(name: string, chunks: string[]): Project {
  const starts = chunkStarts(chunks)
  const style: TextClip['style'] = { fontFamily: 'Montserrat', fontSize: 60, fontWeight: 700, italic: false, color: VOICE_MARK, align: 'center', lineHeight: 1.2, letterSpacing: 0, maxWidth: 0.9, uppercase: false }
  const now = new Date().toISOString()
  return {
    schemaVersion: SCHEMA_VERSION,
    id: `voice_${createHash('sha1').update(chunks.join('|')).digest('hex').slice(0, 12)}`,
    name,
    createdAt: now,
    updatedAt: now,
    settings: { aspectRatio: '9:16', width: 1080, height: 1920, fps: 30, sampleRate: 48000, background: '#000000', durationMode: 'auto' },
    assets: [],
    scenes: [],
    markers: [],
    tracks: [
      {
        id: 'loi',
        type: 'text',
        role: 'title',
        name: 'Lời đọc',
        muted: false,
        hidden: false,
        locked: false,
        volume: 1,
        clips: chunks.map((text, i) => ({
          id: `c${i}`,
          type: 'text' as const,
          kind: 'title' as const,
          start: Math.round(starts[i] * SEC),
          duration: Math.round(chunkSec(text) * SEC),
          enabled: true,
          text,
          style,
          transform: { x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1 },
        })),
      },
    ],
  } as Project
}

/** file giọng CapCut đã tạo cho từng câu; null = câu chưa có (hàm thuần, trừ `has`) */
export function voicesIn(content: unknown, folder: string, chunks: string[], has: (p: string) => boolean = existsSync): (string | null)[] {
  const c = (content ?? {}) as { materials?: { audios?: Json[] }; tracks?: { segments?: Json[] }[] }
  const at = new Map<string, number>()
  for (const t of c.tracks ?? []) for (const s of t.segments ?? []) at.set(String(s.material_id), ((s.target_timerange as { start?: number } | undefined)?.start ?? 0) / SEC)
  const list = (c.materials?.audios ?? []).flatMap((a, i) => {
    if (a.type !== 'text_to_audio' || typeof a.path !== 'string' || !at.has(String(a.id))) return []
    const path = a.path.replace(/^##_draftpath_placeholder_[^#]*_##/, () => folder.replace(/\\/g, '/'))
    // tên bài = 10 chữ cái đầu của câu + «...»
    return has(path) ? [{ i, path, key: norm(String(a.name ?? '').replace(/(?:\.{3}|…)$/, '')), start: at.get(String(a.id))! }] : []
  })
  const starts = chunkStarts(chunks)
  const out: (string | null)[] = chunks.map(() => null)
  // nhiều câu có thể mở bằng cùng mấy chữ → cặp nào sát chỗ nhất ghép trước, để câu bị sót không lấy nhầm giọng của câu khác
  const pairs = chunks
    .flatMap((text, k) => {
      const t = norm(text)
      return list.filter((x) => x.key && (t.startsWith(x.key) || x.key.startsWith(t))).map((x) => ({ k, x, off: Math.abs(x.start - starts[k]) }))
    })
    .sort((a, b) => a.off - b.off || b.x.i - a.x.i)
  const used = new Set<number>()
  for (const { k, x } of pairs) {
    if (out[k] || used.has(x.i)) continue
    out[k] = x.path
    used.add(x.i)
  }
  // CapCut đặt tên khác nhưng đủ số câu → ghép theo thứ tự
  if (out.some((x) => !x) && list.length === chunks.length) return [...list].sort((a, b) => a.start - b.start).map((x) => x.path)
  return out
}

/** bản dự án mới nhất trên đĩa (CapCut ghi cả file gốc lẫn bản trong Timelines) */
async function newestContent(folder: string): Promise<unknown> {
  const files = [join(folder, 'draft_content.json')]
  for (const d of await readdir(join(folder, 'Timelines'), { withFileTypes: true }).catch(() => [])) if (d.isDirectory()) files.push(join(folder, 'Timelines', d.name, 'draft_content.json'))
  const dated = (await Promise.all(files.map(async (f) => ({ f, at: (await stat(f).catch(() => null))?.mtimeMs ?? 0 })))).filter((x) => x.at).sort((a, b) => b.at - a.at)
  // đang ghi dở → lượt sau đọc lại
  return dated.length ? readFile(dated[0].f, 'utf8').then((s) => JSON.parse(s) as unknown).catch(() => null) : null
}

export interface CapcutVoiceDeps {
  bins: FfmpegBins
  /** nhớ dự án giọng của từng lời (chạy lại thì dùng tiếp, không bắt làm lại) */
  indexFile: string
  /** ghi dự án sang CapCut, trả thư mục dự án */
  create(p: Project): Promise<{ name: string; folder: string; opened: boolean }>
  /** giọng người dùng hay dùng (gợi ý) */
  favorites?: string[]
  /** (0.12) tự bấm tạo giọng trong CapCut; không có = người dùng tự bấm */
  auto?: CapcutAuto
  /** (0.14) giọng người dùng chỉ định bằng tên; lời này từng đọc bằng giọng khác thì tạo lại, không lấy giọng cũ */
  want?: string
  /** chờ tối đa (ms) */
  waitMs?: number
  pollMs?: number
  /** (0.14) có vài câu rồi mà lâu chừng này không thêm câu nào = CapCut bỏ sót (ms) */
  stallMs?: number
}

/** (0.12) bộ tự bấm, xem auto-voice.ts */
export interface CapcutAuto {
  voice: string
  /** `voice` = đọc bằng giọng này thay cho giọng mặc định (câu tạo bù phải cùng giọng với các câu đã có) */
  run(o: {
    folder: string
    voice?: string
    say?(m: string): void
    signal?: AbortSignal
    /** (0.17) CapCut đang mở dự án khác (true) / hết vướng (false) */
    blocked?(on: boolean): void
    /** (0.17) người dùng vừa cho app đóng dự án đó */
    go?(): boolean
  }): Promise<{ credits: boolean }>
  /** xong thì đóng dự án giọng */
  close(folder: string): Promise<void>
  /** lỗi này tự làm lại được (người dùng đang dùng chuột, bấm trượt); false = phải có người giúp */
  again(e: unknown): boolean
}

export const CAPCUT_VOICE_STEPS = 'bấm vào một dòng chữ → Ctrl+A → «Chuyển văn bản thành giọng nói» → chọn giọng → Tạo giọng nói'

/** quãng nghỉ giữa lời (dấu phẩy) còn giữ lại: đủ nghe ra chỗ ngắt mà không hở */
const PAUSE = 0.12

/** các đoạn giữ lại của một câu: bỏ đầu/cuối im lặng, quãng nghỉ dài rút còn PAUSE (hàm thuần) */
export function keepRanges(b: { durationSec: number; speech: [number, number]; gaps?: [number, number][] }, last: boolean): [number, number][] {
  const out: [number, number][] = []
  let from = b.speech[0]
  for (const [s, e] of b.gaps ?? []) {
    if (e - s <= PAUSE + 0.04 || s <= from) continue
    out.push([from, s + PAUSE / 2])
    from = e - PAUSE / 2
  }
  out.push([from, Math.min(b.durationSec, b.speech[1] + (last ? 0.1 : 0.04))])
  return out
}

/**
 * (0.13) mốc từng chữ của một câu: chia đều theo độ dài chữ, rồi chốt lại ở chỗ giọng nghỉ sau dấu phẩy để phụ đề bật đúng lúc
 * giọng nói tiếp. Chỗ nghỉ phải nằm gần chỗ ước lượng mới nhận; không có thì giữ mốc chia đều (hàm thuần).
 */
export function phraseWords(text: string, speech: [number, number], rests: [number, number][] = []): ReturnType<typeof spreadWords> {
  const phrases = text.trim().split(/(?<=[,;:.!?…])\s+/)
  const out: ReturnType<typeof spreadWords> = []
  let from = speech[0]
  phrases.forEach((p, i) => {
    const all = spreadWords(phrases.slice(i).join(' '), from, speech[1])
    const n = p.split(/\s+/).filter(Boolean).length
    const guess = all[n]?.s
    if (guess === undefined) return void out.push(...all)
    // càng gần chỗ ước lượng và nghỉ càng lâu thì càng chắc là dấu phẩy
    const cost = ([a, b]: [number, number]): number => Math.abs((a + b) / 2 - guess) - (b - a)
    const near = rests.filter(([a, b]) => a > from + 0.1 && b < speech[1] && Math.abs((a + b) / 2 - guess) <= 0.45).sort((x, y) => cost(x) - cost(y))[0]
    out.push(...(near ? spreadWords(p, from, near[0]) : all.slice(0, n)))
    from = near ? near[1] : guess
  })
  return out
}

/** giọng CapCut đã đọc phần lớn các câu trong dự án (tên hiện trong CapCut); bằng nhau thì lấy giọng tạo sau */
function usedVoice(content: unknown): string {
  const n = new Map<string, { n: number; last: number }>()
  for (const [i, a] of ((content as { materials?: { audios?: Json[] } } | null)?.materials?.audios ?? []).entries())
    if (a.type === 'text_to_audio' && a.tone_type) n.set(String(a.tone_type), { n: (n.get(String(a.tone_type))?.n ?? 0) + 1, last: i })
  return [...n].sort((a, b) => b[1].n - a[1].n || b[1].last - a[1].last)[0]?.[0] ?? ''
}
/** tên giọng để so (tên không có chữ Latin thì để nguyên) */
const voiceKey = (s: string): string => plain(s) || norm(s)
/** tên gõ tay hay thiếu dấu, thiếu chữ → chứa nhau là cùng giọng */
const likeVoice = (a: string, b: string): boolean => voiceKey(a).includes(voiceKey(b)) || voiceKey(b).includes(voiceKey(a))

export function capcutTts(d: CapcutVoiceDeps): TtsClient {
  const notes: string[] = []
  const ready = new Map<string, { path: string; text: string }[]>()
  const pause = (ms: number, signal?: AbortSignal): Promise<void> =>
    new Promise((res, rej) => {
      const stop = (): void => {
        clearTimeout(t)
        rej(new Error('Đã huỷ'))
      }
      const t = setTimeout(() => {
        signal?.removeEventListener('abort', stop)
        res()
      }, ms)
      if (signal?.aborted) stop()
      else signal?.addEventListener('abort', stop, { once: true })
    })

  const readIndex = (): Promise<Record<string, string>> => readFile(d.indexFile, 'utf8').then((s) => JSON.parse(s) as Record<string, string>).catch(() => ({}))

  /**
   * một dự án giọng: ghi các câu sang CapCut rồi chờ file giọng. `partial` = CapCut bỏ sót vài câu thì về luôn, câu đó là null.
   * `want` = phải đọc bằng giọng này (trống = giọng nào cũng được, có sẵn thì dùng)
   */
  const collect = async (chunks: string[], o: TtsPrepare, partial: boolean, want: string): Promise<{ files: (string | null)[]; voice: string }> => {
    const key = createHash('sha1').update(chunks.map(norm).join('|')).digest('hex').slice(0, 16)
    const voice = want || (d.auto?.voice ?? '')
    const index = await readIndex()
    const has = (k: string): string | undefined => (index[k] && existsSync(index[k]) ? index[k] : undefined)
    // mỗi giọng một dự án: cùng lời mà đổi giọng thì tạo mới, chạy lại đúng giọng cũ thì dùng tiếp (khỏi tốn điểm lần nữa)
    const mine = `${key}@${voiceKey(voice)}`
    const slot = want ? mine : key
    let folder = has(slot)
    if (!folder && want && has(key)) {
      const read = usedVoice(await newestContent(has(key)!))
      if (!read || voiceKey(read) === voiceKey(want)) folder = has(key)
    }
    if (!folder && !want && voice) folder = has(mine)
    let name = folder?.split(/[\\/]/).pop() ?? ''
    if (!folder) {
      const made = await d.create(voiceProject(`Giọng đọc - ${o.name}`, chunks))
      folder = made.folder
      name = made.name
      await mkdir(dirname(d.indexFile), { recursive: true })
      await writeFile(d.indexFile, JSON.stringify({ ...index, [slot]: folder }))
    }
    // bấm tay cũng phải đúng giọng đã chọn, không thì cả lượt hai giọng
    const hint = want ? ` (chọn đúng giọng «${want}»)` : d.favorites?.length ? ` (bạn hay dùng: ${d.favorites.slice(0, 2).join(', ')})` : ''
    const until = Date.now() + (d.waitMs ?? 30 * 60_000)
    let before = ''
    let movedAt = Date.now()
    // tự bấm: chỉ khi dự án chưa có câu nào; bấm «Tạo lời nói» rồi thì không bấm lại (có giọng tốn điểm)
    let tries = d.auto ? 3 : 0
    let pressedAt = 0
    let why = ''
    let told = 'null'
    const need = (n: JobNeed | null): void => {
      const t = JSON.stringify(n)
      if (t !== told) o.need?.(n)
      told = t
    }
    for (;;) {
      if (o.signal?.aborted) throw new Error('Đã huỷ')
      if (!existsSync(folder)) throw new Error(`Dự án «${name}» đã bị xoá trong CapCut — bấm chạy lại để tạo lại.`)
      const content = await newestContent(folder)
      const found = voicesIn(content, folder, chunks)
      const have = found.filter(Boolean).length
      // đủ câu và hai lượt đọc như nhau → CapCut đã ghi xong
      const now = found.join('|')
      if (now !== before) movedAt = Date.now()
      const stuck = have > 0 && have < chunks.length && Date.now() - movedAt > (d.stallMs ?? 60_000)
      if ((have === chunks.length && now === before) || (stuck && partial && d.auto)) {
        const used = usedVoice(content)
        if (pressedAt) {
          if (used && !likeVoice(used, voice)) {
            notes.push(`App bấm nhầm sang giọng «${used}» thay vì «${voice}». Bấm ★ Yêu thích giọng bạn muốn trong CapCut rồi dựng lại, app tạo giọng mới.`)
            // quên dự án này để lần dựng lại không lấy đúng giọng nhầm đó nữa
            const all = await readIndex()
            await writeFile(d.indexFile, JSON.stringify(Object.fromEntries(Object.entries(all).filter(([, f]) => f !== folder))))
          }
          await d.auto!.close(folder).catch(() => undefined)
        }
        need(null)
        return { files: found, voice: used }
      }
      before = now
      // «Cho app bấm lại»: chỉ khi chưa bấm «Tạo lời nói» lần nào
      if (o.again?.() && d.auto && !pressedAt) tries = 3
      if (!have && tries > 0) {
        tries--
        need({ kind: 'hands', project: name, voice })
        try {
          const blocked = (on: boolean): void => need(on ? { kind: 'open', project: name, voice, retry: true } : { kind: 'hands', project: name, voice })
          const r = await d.auto!.run({ folder, voice, say: o.say, signal: o.signal, blocked, go: () => o.again?.() ?? false })
          if (r.credits && !notes.some((n) => n.includes('tốn điểm'))) notes.push(`Giọng «${voice}» là giọng tốn điểm CapCut (dấu ✦), mỗi lần tạo CapCut trừ điểm trong tài khoản của bạn.`)
          pressedAt = Date.now()
          tries = 0
        } catch (e) {
          if (o.signal?.aborted) throw new Error('Đã huỷ')
          why = (e as Error).message
          if (!d.auto!.again(e)) tries = 0
          if (tries) o.say?.(`App chưa bấm xong (${why}), đang tự làm lại…`)
        }
        if (tries) await pause(d.pollMs ?? 2000, o.signal)
        continue
      }
      if (pressedAt && !have && Date.now() - pressedAt < 90_000) {
        need(null)
        o.say?.(`CapCut đang tạo giọng «${voice}»…`)
      } else if (stuck) {
        const same = usedVoice(content)
        need({ kind: 'voice', project: name, ...(same || voice ? { voice: same || voice } : {}), have, total: chunks.length })
        o.say?.(`CapCut mới tạo ${have}/${chunks.length} câu. Mở dự án «${name}», chọn các dòng chữ chưa có giọng rồi bấm tạo lần nữa${same ? ` bằng giọng «${same}»` : ''}, app tự dựng tiếp.`)
      } else if (have) {
        need(null)
        if (have < chunks.length) o.say?.(`CapCut đã tạo ${have}/${chunks.length} câu giọng…`)
      } else {
        const reason = pressedAt ? 'app đã bấm «Tạo lời nói» nhưng CapCut chưa trả giọng về' : why
        const pick = voice || d.favorites?.[0]
        need({ kind: 'voice', project: name, ...(pick ? { voice: pick } : {}), ...(reason ? { why: reason } : {}), ...(d.auto && !pressedAt ? { retry: true } : {}), total: chunks.length })
        o.say?.(`${pressedAt ? 'App đã bấm «Tạo lời nói» nhưng CapCut chưa trả giọng về. ' : why ? `App chưa tự bấm được: ${why}. ` : ''}Chờ giọng CapCut: mở dự án «${name}», ${CAPCUT_VOICE_STEPS}${hint}. App tự dựng tiếp.`)
      }
      if (Date.now() > until) throw new Error(`Chưa thấy giọng trong dự án CapCut «${name}». Tạo giọng xong thì bấm chạy lại, app lấy tiếp từ đó.`)
      await pause(d.pollMs ?? 2000, o.signal)
    }
  }

  const prepare = async (texts: string[], o: TtsPrepare): Promise<void> => {
    const groups = texts.map(voiceChunks)
    const chunks = groups.flat()
    const { files: found, voice } = await collect(chunks, o, true, (d.want ?? '').trim())
    // chỉ tạo lại câu còn thiếu: câu có rồi mà tạo nữa thì giọng ✦ bị trừ điểm hai lần.
    // Đọc bằng đúng giọng của các câu đã có, để cả lượt một giọng
    const lost = chunks.flatMap((_, i) => (found[i] ? [] : [i]))
    if (lost.length) {
      o.say?.(`CapCut bỏ sót ${lost.length}/${chunks.length} câu, app tạo lại đúng những câu đó…`)
      const more = await collect(lost.map((i) => chunks[i]), { ...o, name: `${o.name} (bổ sung)` }, false, voice)
      lost.forEach((i, k) => (found[i] = more.files[k]))
    }
    let i = 0
    texts.forEach((t, g) => ready.set(t, groups[g].map((text) => ({ text, path: found[i++]! }))))
  }

  return {
    id: 'capcut-tts',
    voice: 'CapCut',
    fresh: true,
    notes,
    prepare,
    async synthesize(text, outBase, signal) {
      if (!ready.has(text)) await prepare([text], { name: text.slice(0, 40), signal })
      const parts = await Promise.all(ready.get(text)!.map(async (p) => ({ ...p, b: await speechBounds(d.bins, p.path) })))
      const words: { text: string; start: number; end: number }[] = []
      let at = 0
      let n = 0
      const cuts = parts.map((p, i) => {
        const keep = keepRanges(p.b, i === parts.length - 1)
        // mốc chữ tính trên câu gốc rồi trừ phần đã cắt
        const moved = (t: number): number => at + keep.reduce((s, [a, z]) => s + Math.max(0, Math.min(t, z) - a), 0)
        for (const w of phraseWords(p.text, p.b.speech, p.b.rests)) words.push({ text: w.t, start: moved(w.s), end: moved(w.e) })
        at += keep.reduce((s, [a, z]) => s + z - a, 0)
        return keep
          .map(([a, z], k) => {
            const len = z - a
            // mép cắt vuốt 8 ms để không nghe tiếng «tách»
            return `[${i}:a]atrim=${a.toFixed(3)}:${z.toFixed(3)},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=mono${k ? ',afade=t=in:d=0.008' : ''}${k < keep.length - 1 ? `,afade=t=out:st=${Math.max(0, len - 0.008).toFixed(3)}:d=0.008` : ''}[a${n++}]`
          })
          .join(';')
      })
      const out = `${outBase}.m4a`
      await runFfmpegCapture(d.bins, ['-loglevel', 'error', ...parts.flatMap((p) => ['-i', p.path]), '-filter_complex', `${cuts.join(';')};${Array.from({ length: n }, (_, i) => `[a${i}]`).join('')}concat=n=${n}:v=0:a=1[out]`, '-map', '[out]', '-c:a', 'aac', '-b:a', '192k', out], signal)
      return { path: out, words }
    },
  }
}
