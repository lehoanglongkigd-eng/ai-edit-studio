/**
 * (0.12) TỰ BẤM TẠO GIỌNG TRONG CAPCUT — CapCut không cho app khác gọi giọng của họ, nên app làm đúng việc người dùng vẫn làm tay:
 * mở dự án «Giọng đọc», chọn hết chữ, mở «Chuyển văn bản thành lời nói», chọn giọng, bấm «Tạo lời nói».
 * Nhìn màn hình bằng bộ đọc chữ có sẵn của Windows + màu, bấm bằng chuột thật nên khoảng 20 giây đó máy phải đang mở khoá.
 * Người dùng động vào chuột → dừng tay ngay. Nút «Tạo lời nói» chỉ bấm MỘT lần vì có giọng tốn điểm CapCut.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import script from './robot.ps1?raw'
import { plain, VOICE_MARK } from './voice'

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}
export type Word = Rect & { t: string }
export type Blob = Rect & { n: number }
export type Win = Rect & { id: number; cls: string; small: boolean; front: boolean; dpi: number }
export interface Robot {
  ask<T = unknown>(cmd: Record<string, unknown>): Promise<T>
  stop(): void
}

/** dừng được, thử lại sau (người dùng đang dùng máy) */
export class Busy extends Error {}

const MARK = parseInt(VOICE_MARK.slice(1), 16)
/** màu nút chính và viền thẻ đang chọn của CapCut */
const CYAN = 0x00c1cd

// ───────── đọc màn hình (hàm thuần) ─────────

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return row[b.length]
}

/** tên trên thẻ (thường bị cắt «Nguồn nhỏ ngọ…», đọc sai vài chữ) giống tên giọng cần tìm cỡ nào, 0–1 */
export function nameScore(seen: string, want: string): number {
  const a = plain(seen)
  const b = plain(want)
  if (a.length < 4 || !b) return 0
  // tên không bị cắt mà ngắn hơn hẳn → giọng khác (tên dài thì có khi chỉ là đọc sót dấu «…»)
  const cut = /[.…„]\s*$/.test(seen) || a.length >= 9
  const full = cut ? b.slice(0, a.length) : b
  return Math.max(0, 1 - distance(a, full) / Math.max(a.length, full.length)) * Math.min(1, 0.7 + a.length / 30)
}

/** chữ rời → dòng chữ */
export function linesOf(words: Word[], gap = 14): Word[] {
  const out: Word[] = []
  for (const w of [...words].sort((a, b) => a.x - b.x)) {
    const l = out.find((k) => Math.abs(k.y + k.h / 2 - w.y - w.h / 2) < 8 && w.x - (k.x + k.w) < gap && w.x >= k.x)
    if (!l) out.push({ ...w })
    else {
      const y = Math.min(l.y, w.y)
      l.h = Math.max(l.y + l.h, w.y + w.h) - y
      l.y = y
      l.w = w.x + w.w - l.x
      l.t += ` ${w.t}`
    }
  }
  return out.sort((a, b) => a.y - b.y || a.x - b.x)
}

/** thẻ giọng khớp nhất; hai thẻ khớp ngang nhau thì thôi, không đoán */
export function pickVoice(words: Word[], want: string): Word | null {
  const list = linesOf(words)
    .map((l) => ({ l, s: nameScore(l.t, want) }))
    .sort((a, b) => b.s - a.s)
  const [best, second] = list
  return best && best.s >= 0.6 && (!second || best.s - second.s >= 0.08) ? best.l : null
}

/** dự án mới nhất có bìa màu đánh dấu trên trang chủ */
export const pickCard = (blobs: Blob[]): Blob | null => blobs.filter((b) => b.w >= 45 && b.h >= 45 && b.w / b.h > 0.4 && b.w / b.h < 1.8).sort((a, b) => a.y - b.y || a.x - b.x)[0] ?? null

const center = (r: Rect): { x: number; y: number } => ({ x: Math.round(r.x + r.w / 2), y: Math.round(r.y + r.h / 2) })
const big = (ws: Win[]): Win | null => ws.filter((w) => w.cls.endsWith('QWindowIcon') && (w.small || w.w > 700)).sort((a, b) => b.w * b.h - a.w * a.h)[0] ?? null
/** khung xem trước là cửa sổ con riêng, chỉ có khi đang mở một dự án */
export const playerOf = (ws: Win[]): Win | null => ws.filter((w) => /ToolSaveBits$/.test(w.cls) && !/ToolTip/.test(w.cls) && w.w >= 250 && w.h >= 250).sort((a, b) => b.w * b.h - a.w * a.h)[0] ?? null

// ───────── các bước ─────────

export interface AutoVoiceRequest {
  /** tên giọng trong CapCut */
  voice: string
  /** thư mục dự án giọng (CapCut đặt file .locked vào đó khi đang mở) */
  folder: string
  say?(m: string): void
  signal?: AbortSignal
}
export interface AutoVoiceDone {
  /** giọng này tốn điểm CapCut */
  credits: boolean
}

export function autoVoice(robot: Robot, o: { sleep?(ms: number): Promise<void>; opened?(folder: string): boolean } = {}) {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const opened = o.opened ?? ((f: string) => existsSync(join(f, '.locked')))
  let mouse: { x: number; y: number } | null = null
  let signal: AbortSignal | undefined

  const guard = async (): Promise<void> => {
    if (signal?.aborted) throw new Error('Đã huỷ')
    const s = await robot.ask<{ x: number; y: number; desk: boolean }>({ do: 'state' })
    if (!s.desk) throw new Busy('máy đang khoá màn hình')
    if (mouse && Math.hypot(s.x - mouse.x, s.y - mouse.y) > 12) throw new Busy('bạn đang dùng chuột')
  }
  const click = async (r: Rect): Promise<void> => {
    await guard()
    const at = center(r)
    await robot.ask({ do: 'click', ...at })
    mouse = at
  }
  const press = async (...keys: number[]): Promise<void> => {
    await guard()
    await robot.ask({ do: 'press', keys })
  }
  const windows = (): Promise<Win[]> => robot.ask<Win[]>({ do: 'windows' })
  const words = (r: Rect): Promise<Word[]> => robot.ask<Word[]>({ do: 'words', x: r.x, y: r.y, w: r.w, h: r.h })
  const blobs = (r: Rect, rgb: number, tol: number): Promise<Blob[]> => robot.ask<Blob[]>({ do: 'blobs', x: r.x, y: r.y, w: r.w, h: r.h, rgb, tol })
  /** thử tới khi có, hết giờ thì null */
  const until = async <T>(sec: number, f: () => Promise<T | null | undefined | false>): Promise<T | null> => {
    for (let i = 0; i < sec * 2; i++) {
      if (signal?.aborted) throw new Error('Đã huỷ')
      const v = await f()
      if (v) return v
      await sleep(500)
    }
    return null
  }
  /** chờ người dùng rời tay khỏi chuột / bàn phím */
  const quiet = async (ms: number, sec: number, why: string, say?: (m: string) => void): Promise<void> => {
    const ok = await until(sec, async () => {
      const s = await robot.ask<{ idleMs: number; desk: boolean }>({ do: 'state' })
      if (s.desk && s.idleMs >= ms) return true
      say?.(s.desk ? why : 'Máy đang khoá màn hình: mở khoá để app tự tạo giọng trong CapCut…')
      return false
    })
    if (!ok) throw new Busy('máy đang có người dùng')
    mouse = null
  }
  /** phần cửa sổ nằm trong màn hình (cửa sổ phóng to thò ra 8 px) */
  const inner = (w: Win): Rect => ({ x: w.x + 8, y: w.y + 8, w: w.w - 16, h: w.h - 16 })

  return {
    async run(r: AutoVoiceRequest): Promise<AutoVoiceDone> {
      signal = r.signal
      mouse = null
      const win = await until(60, async () => big(await windows()))
      if (!win) throw new Error('chưa thấy cửa sổ CapCut')
      // CapCut đang mở dự án khác → chờ người dùng nghỉ tay hẳn rồi mới đóng (CapCut tự lưu)
      if (playerOf(await windows()) && !opened(r.folder)) {
        await quiet(60_000, 25 * 60, 'CapCut đang mở dự án khác: về trang chủ CapCut, hoặc rời máy 1 phút là app tự làm tiếp…', r.say)
        const open = await windows()
        if (playerOf(open)) await robot.ask({ do: 'close', id: big(open)!.id })
        if (!(await until(15, async () => !playerOf(await windows())))) throw new Error('CapCut đang mở dự án khác')
        await sleep(1500)
      }
      await quiet(2500, 5 * 60, 'Sắp tự tạo giọng trong CapCut: rời chuột vài giây để app bấm…', r.say)
      r.say?.('Đang tự tạo giọng trong CapCut, đừng động vào chuột khoảng 20 giây…')

      if (!opened(r.folder)) {
        const home = big(await windows())
        if (!home) throw new Error('chưa thấy cửa sổ CapCut')
        await robot.ask({ do: 'front', id: home.id, max: true })
        await sleep(800)
        let tries = 0
        const card = await until(25, async () => {
          const at = big(await windows())
          const c = at && pickCard(await blobs(inner(at), MARK, 24))
          // bảng quảng cáo / tin mới che mất, hoặc danh sách đang cuộn
          if (!c && ++tries === 12) await press(0x1b)
          if (!c && at && tries === 20) await robot.ask({ do: 'wheel', ...center(at), n: -4 })
          return c
        })
        if (!card) throw new Error('không thấy dự án giọng ở trang chủ CapCut')
        await click(card)
        if (!(await until(20, async () => opened(r.folder) && playerOf(await windows())))) throw new Error('CapCut không mở được dự án giọng')
        await sleep(1500)
      }

      const main = big(await windows())!
      await robot.ask({ do: 'front', id: main.id, max: true })
      await sleep(800)
      const player = playerOf(await windows())
      if (!player) throw new Error('không thấy khung xem trước của CapCut')
      const text = await until(10, async () => (await blobs(player, MARK, 40)).sort((a, b) => b.n - a.n)[0])
      if (!text) throw new Error('không thấy dòng chữ trong khung xem trước')
      await click(text)
      await sleep(600)
      await press(0x11, 0x41)
      await sleep(600)

      const box = inner(big(await windows())!)
      const left: Rect = { x: box.x, y: box.y, w: Math.max(200, player.x - box.x), h: box.h }
      const tab = await until(6, async () => {
        const top = await words({ ...left, h: 90 })
        // thẻ bên trái cùng tên («Chuyển tiếp») nằm xa hơn về bên trái
        return top.filter((w) => /^(chuy|speech|texttosp)/.test(plain(w.t)) && w.x > left.x + left.w * 0.45).sort((a, b) => b.x - a.x)[0]
      })
      if (!tab) throw new Error('không thấy thẻ «Chuyển văn bản thành lời nói»')
      await click(tab)

      // bảng giọng = nửa phải phần bên trái, từ dưới hàng thẻ tới hết
      const px = left.x + Math.round(left.w * 0.4)
      const list: Rect = { x: px, y: tab.y + tab.h + 8, w: left.x + left.w - px, h: Math.round(box.h * 0.6) }
      const chip = await until(15, async () => (await words({ ...list, h: 170 })).filter((w) => /^(xu|trending)$/.test(plain(w.t))).sort((a, b) => a.y - b.y)[0])
      if (!chip) throw new Error('bảng giọng CapCut chưa tải xong')
      // ★ đứng ngay trước «Xu hướng»
      await click({ x: chip.x - 46, y: chip.y, w: 14, h: chip.h })
      await sleep(1500)
      const cards: Rect = { ...list, y: chip.y + chip.h + 12, h: list.h - (chip.y + chip.h + 12 - list.y) }
      let card = pickVoice(await words(cards), r.voice)
      if (!card) {
        await click({ x: chip.x + 40, y: chip.y - 46, w: 20, h: 12 })
        await sleep(300)
        await guard()
        await robot.ask({ do: 'type', text: r.voice })
        await press(0x0d)
        await sleep(1500)
        card = await until(5, async () => pickVoice(await words(cards), r.voice))
      }
      if (!card) throw new Error(`không chắc thẻ nào là giọng «${r.voice}». Bấm ★ Yêu thích giọng đó trong CapCut là app nhận ra`)
      await click(card)
      await sleep(1200)
      const go = await until(5, async () => (await blobs(cards, CYAN, 30)).filter((b) => b.w >= 45 && b.h >= 9 && b.h <= 45).sort((a, b) => b.y - a.y)[0])
      if (!go) throw new Error('nút «Tạo lời nói» chưa sáng')
      const cost = linesOf(await words({ x: cards.x, y: go.y - 60, w: cards.w, h: 50 }), 60).map((l) => plain(l.t)).join(' ')
      await click(go)
      return { credits: /tindung|credit|t[i1l]nd/.test(cost) }
    },
    /** đóng dự án giọng: CapCut lưu lại và về trang chủ, lần sau app vào được ngay */
    async close(folder: string): Promise<void> {
      if (!opened(folder)) return
      const ws = await windows()
      const w = big(ws)
      if (w && playerOf(ws)) await robot.ask({ do: 'close', id: w.id })
    },
  }
}

// ───────── bộ điều khiển thật ─────────

export async function openRobot(dir: string): Promise<Robot> {
  await mkdir(dir, { recursive: true })
  const file = join(dir, 'capcut-robot.ps1')
  await writeFile(file, script)
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file], { windowsHide: true })
  type Reply = { ok: boolean; data?: unknown; error?: string }
  const wait: ((r: Reply) => void)[] = []
  let dead = ''
  const end = (why: string): void => {
    dead ||= why
    for (const f of wait.splice(0)) f({ ok: false, error: dead })
  }
  createInterface({ input: child.stdout }).on('line', (l) => {
    try {
      const r = JSON.parse(l) as Reply
      wait.shift()?.(r)
    } catch {
      /* dòng lạ của PowerShell */
    }
  })
  child.stderr.resume()
  child.stdin.on('error', () => end('bộ tự bấm đã dừng'))
  child.on('error', (e) => end(e.message))
  child.on('close', () => end('bộ tự bấm đã dừng'))
  const reply = <T>(): Promise<T> =>
    new Promise((res, rej) => {
      const t = setTimeout(() => {
        end('bộ tự bấm không trả lời')
        child.kill()
      }, 30_000)
      const got = (r: Reply): void => {
        clearTimeout(t)
        if (r.ok) res(r.data as T)
        else rej(new Error(r.error || 'bộ tự bấm lỗi'))
      }
      if (dead) got({ ok: false, error: dead })
      else wait.push(got)
    })
  const hello = await reply<{ ocr: boolean }>()
  if (!hello.ocr) {
    child.kill()
    throw new Error('Windows chưa có bộ đọc chữ trên màn hình (OCR)')
  }
  return {
    ask: <T>(cmd: Record<string, unknown>) => {
      const r = reply<T>()
      if (!dead) child.stdin.write(`${JSON.stringify(cmd).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}\n`)
      return r
    },
    stop: () => void child.stdin.end(),
  }
}
