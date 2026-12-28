/**
 * (0.12) TỰ BẤM TẠO GIỌNG TRONG CAPCUT — CapCut không cho app khác gọi giọng của họ, nên app làm đúng việc người dùng vẫn làm tay:
 * mở dự án «Giọng đọc», chọn hết chữ, mở «Chuyển văn bản thành lời nói», chọn giọng, bấm «Tạo lời nói».
 * Nhìn màn hình bằng bộ đọc chữ có sẵn của Windows + màu, bấm bằng chuột thật nên khoảng 20 giây đó máy phải đang mở khoá.
 * Người dùng động vào chuột → dừng tay ngay. Nút «Tạo lời nói» chỉ bấm MỘT lần vì có giọng tốn điểm CapCut.
 * (0.16) CapCut vừa bật thì trang chủ còn nhảy chỗ nên cú bấm mở dự án dễ trượt: chờ thẻ đứng yên mới bấm, chưa mở thì bấm lại.
 * (0.17) Trượt ở bước nào thì lần sau làm lại từ trang chủ; lúc CapCut đang tải, người dùng động vào chuột thì chờ họ nghỉ tay rồi bấm
 * tiếp; xong việc thì trả lại đúng cửa sổ họ đang xem và chỗ con trỏ.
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
/** (0.17) làm lại bao nhiêu lần cũng vậy, phải có người giúp */
export class NeedsYou extends Error {}

const MARK = parseInt(VOICE_MARK.slice(1), 16)
const LOCKED = 'Máy đang khoá màn hình: mở khoá để app tự tạo giọng trong CapCut…'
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

/** các dự án có bìa màu đánh dấu trên trang chủ, mới nhất trước. Bìa là một mảng màu kín; chữ hay viền hồng trên bảng quảng cáo thì không (0.16) */
export const pickCards = (blobs: Blob[]): Blob[] =>
  blobs.filter((b) => b.w >= 45 && b.h >= 45 && b.w / b.h > 0.4 && b.w / b.h < 1.8 && b.n >= (b.w / 3) * (b.h / 3) * 0.6).sort((a, b) => a.y - b.y || a.x - b.x)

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
  /** (0.17) lần trước trượt giữa chừng: đóng dự án, làm lại từ trang chủ */
  fresh?: boolean
  /** (0.17) CapCut đang mở dự án khác (true) / đã về trang chủ, app bấm được rồi (false) */
  blocked?(on: boolean): void
  /** (0.17) người dùng vừa bấm nút cho app đóng dự án đang mở (đọc một lần là hết) */
  go?(): boolean
  say?(m: string): void
  signal?: AbortSignal
}
export interface AutoVoiceDone {
  /** giọng này tốn điểm CapCut */
  credits: boolean
}

export function autoVoice(robot: Robot, o: { sleep?(ms: number): Promise<void>; opened?(folder: string): boolean; /** nhật ký từng bước, để lần sau trượt thì biết trượt ở đâu */ log?(m: string): void } = {}) {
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
      say?.(s.desk ? why : LOCKED)
      return false
    })
    if (!ok) throw new Busy('máy đang có người dùng')
    mouse = null
  }
  /** vừa chờ CapCut tải xong: trong lúc đó người dùng quay lại dùng chuột thì đợi họ nghỉ tay rồi làm tiếp từ chỗ này */
  const rested = async (say?: (m: string) => void): Promise<void> => {
    const s = await robot.ask<{ x: number; y: number }>({ do: 'state' })
    if (!mouse || Math.hypot(s.x - mouse.x, s.y - mouse.y) <= 12) return
    await quiet(2500, 5 * 60, 'Sắp bấm tiếp trong CapCut: rời chuột vài giây…', say)
    const w = big(await windows())
    if (w) await robot.ask({ do: 'front', id: w.id, max: true })
  }
  /** phần cửa sổ nằm trong màn hình (cửa sổ phóng to thò ra 8 px) */
  const inner = (w: Win): Rect => ({ x: w.x + 8, y: w.y + 8, w: w.w - 16, h: w.h - 16 })

  /** thẻ dự án giọng, khi nó đã đứng yên một chỗ; `skip` = số dự án đã mở nhầm */
  const settled = async (sec: number, skip: number): Promise<Rect | null> => {
    let [last, still, none, shown]: [Rect | null, number, number, number] = [null, 0, 0, 0]
    return until(sec, async () => {
      const at = big(await windows())
      // CapCut vừa bật: cửa sổ chờ đóng lại, cửa sổ chính mới hiện ra
      if (at && at.id !== shown) {
        await guard()
        await robot.ask({ do: 'front', id: at.id, max: true })
        shown = at.id
        return null
      }
      const c = at && pickCards(await blobs(inner(at), MARK, 24))[skip]
      if (!c) {
        last = null
        // bảng quảng cáo / tin mới che mất, hoặc danh sách đang cuộn
        if (++none === 12) await press(0x1b)
        if (at && none === 20) await robot.ask({ do: 'wheel', ...center(at), n: -4 })
        return null
      }
      still = last && Math.abs(last.x - c.x) <= 3 && Math.abs(last.y - c.y) <= 3 ? still + 1 : 0
      last = c
      return still >= 2 ? c : null
    })
  }

  /** từ trang chủ vào dự án giọng: bấm trượt thì bấm lại, mở nhầm dự án khác thì đóng (chưa sửa gì) rồi mở thẻ kế tiếp */
  const enter = async (folder: string): Promise<void> => {
    let wrong = 0
    for (let turn = 1; turn <= 4; turn++) {
      const card = await settled(turn > 1 ? 15 : 45, wrong)
      if (!card) throw new Error('không thấy dự án giọng ở trang chủ CapCut')
      await click(card)
      // CapCut đặt file .locked vào thư mục = đã nhận đúng dự án, chỉ còn chờ mở xong
      let got = await until(12, async () => (opened(folder) ? 'ours' : playerOf(await windows()) ? 'other' : null))
      if (got === 'other' && (await until(4, async () => opened(folder)))) got = 'ours'
      o.log?.(`bấm thẻ dự án giọng lần ${turn} ở ${card.x},${card.y} (${card.w}×${card.h}): ${got === 'ours' ? 'mở được' : got ? 'mở nhầm dự án khác' : 'chưa mở'}`)
      if (got === 'ours') {
        if (await until(40, async () => playerOf(await windows()))) return
        throw new Error('CapCut mở dự án giọng quá lâu')
      }
      if (got) {
        wrong++
        await guard()
        await robot.ask({ do: 'close', id: big(await windows())!.id })
        if (!(await until(15, async () => !playerOf(await windows())))) throw new Error('CapCut đang mở dự án khác')
      } else await press(0x1b)
      await sleep(1000)
    }
    throw new Error('CapCut không mở được dự án giọng')
  }

  /** đóng dự án giọng đang mở dở để làm lại từ trang chủ; bảng nào che thì tắt bảng đó trước */
  const restart = async (folder: string): Promise<void> => {
    const w = big(await windows())
    if (!w) return
    await robot.ask({ do: 'front', id: w.id, max: true })
    await press(0x1b)
    const ws = await windows()
    if (!playerOf(ws) || !opened(folder)) return
    await robot.ask({ do: 'close', id: big(ws)!.id })
    if (!(await until(15, async () => !playerOf(await windows())))) throw new Error('CapCut chưa đóng được dự án giọng')
    await sleep(1500)
  }

  return {
    /** (0.16) đưa cửa sổ CapCut đang chạy lên trước, giữ nguyên dự án đang mở; false = CapCut chưa có cửa sổ nào */
    async show(): Promise<boolean> {
      const w = big(await windows())
      if (w) await robot.ask({ do: 'front', id: w.id })
      return !!w
    },
    async run(r: AutoVoiceRequest): Promise<AutoVoiceDone> {
      signal = r.signal
      mouse = null
      const win = await until(60, async () => big(await windows()))
      if (!win) throw new Error('chưa thấy cửa sổ CapCut')
      // CapCut đang mở dự án khác → chờ người dùng về trang chủ, bảo app đóng, hoặc rời máy hẳn một phút rồi mới đóng (CapCut tự lưu)
      if (playerOf(await windows()) && !opened(r.folder)) {
        r.blocked?.(true)
        const how = await until(25 * 60, async () => {
          if (!playerOf(await windows())) return 'home'
          const s = await robot.ask<{ idleMs: number; desk: boolean }>({ do: 'state' })
          if (s.desk && (s.idleMs >= 60_000 || r.go?.())) return 'close'
          r.say?.(s.desk ? 'CapCut đang mở dự án khác: về trang chủ CapCut, hoặc rời máy 1 phút là app tự làm tiếp…' : LOCKED)
          return null
        })
        if (!how) throw new Busy('CapCut đang mở dự án khác')
        if (how === 'close') {
          await robot.ask({ do: 'close', id: big(await windows())!.id })
          if (!(await until(15, async () => !playerOf(await windows())))) throw new Error('CapCut đang mở dự án khác')
        }
        r.blocked?.(false)
        await sleep(1500)
      }
      await quiet(2500, 5 * 60, 'Sắp tự tạo giọng trong CapCut: rời chuột vài giây để app bấm…', r.say)
      r.say?.('Đang tự tạo giọng trong CapCut, đừng động vào chuột khoảng 20 giây…')
      const was = await robot.ask<{ x: number; y: number; front?: number }>({ do: 'state' })
      const own = new Set((await windows()).map((w) => w.id))
      try {
        return await this.press(r)
      } finally {
        // trả lại màn hình: cửa sổ người dùng đang xem, chỗ con trỏ cũ. Họ đang cầm chuột thì thôi, đừng giật
        const now = await robot.ask<{ x: number; y: number }>({ do: 'state' }).catch(() => null)
        const at = mouse as { x: number; y: number } | null
        if (now && at && Math.hypot(now.x - at.x, now.y - at.y) <= 12) {
          if (was.front && !own.has(was.front)) await robot.ask({ do: 'front', id: was.front }).catch(() => undefined)
          await robot.ask({ do: 'move', x: was.x, y: was.y }).catch(() => undefined)
        }
        mouse = null
      }
    },
    /** các cú bấm, từ trang chủ tới nút «Tạo lời nói» */
    async press(r: AutoVoiceRequest): Promise<AutoVoiceDone> {
      if (r.fresh) await restart(r.folder)
      // CapCut từng bị tắt ngang thì file .locked cũ còn sót lại: phải thấy cả khung xem trước mới là đang mở
      if (!(opened(r.folder) && (await until(5, async () => playerOf(await windows()))))) {
        await enter(r.folder)
        await sleep(1500)
        await rested(r.say)
      }

      const main = big(await windows())!
      await robot.ask({ do: 'front', id: main.id, max: true })
      await sleep(800)
      const player = await until(10, async () => playerOf(await windows()))
      if (!player) throw new Error('không thấy khung xem trước của CapCut')
      const box = inner(big(await windows())!)
      const left: Rect = { x: box.x, y: box.y, w: Math.max(200, player.x - box.x), h: box.h }
      let tab: Word | null = null
      // dự án vừa mở còn đang tải thì bấm vào dòng chữ có khi chưa ăn → chọn lại
      for (let turn = 0; turn < 3 && !tab; turn++) {
        const text = await until(turn ? 5 : 20, async () => (await blobs(player, MARK, 40)).sort((a, b) => b.n - a.n)[0])
        if (!text) throw new Error('không thấy dòng chữ trong khung xem trước')
        await click(text)
        await sleep(600)
        await press(0x11, 0x41)
        await sleep(600)
        tab = await until(6, async () => {
          const top = await words({ ...left, h: 90 })
          // thẻ bên trái cùng tên («Chuyển tiếp») nằm xa hơn về bên trái
          return top.filter((w) => /^(chuy|speech|texttosp)/.test(plain(w.t)) && w.x > left.x + left.w * 0.45).sort((a, b) => b.x - a.x)[0]
        })
      }
      if (!tab) throw new Error('không thấy thẻ «Chuyển văn bản thành lời nói»')
      await click(tab)

      // bảng giọng = nửa phải phần bên trái, từ dưới hàng thẻ tới hết
      const px = left.x + Math.round(left.w * 0.4)
      const list: Rect = { x: px, y: tab.y + tab.h + 8, w: left.x + left.w - px, h: Math.round(box.h * 0.6) }
      const chip = await until(30, async () => (await words({ ...list, h: 170 })).filter((w) => /^(xu|trending)$/.test(plain(w.t))).sort((a, b) => a.y - b.y)[0])
      if (!chip) throw new Error('bảng giọng CapCut chưa tải xong')
      await rested(r.say)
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
      if (!card) throw new NeedsYou(`không chắc thẻ nào là giọng «${r.voice}». Bấm ★ Yêu thích giọng đó trong CapCut là app nhận ra`)
      await click(card)
      await sleep(1200)
      const go = await until(10, async () => (await blobs(cards, CYAN, 30)).filter((b) => b.w >= 45 && b.h >= 9 && b.h <= 45).sort((a, b) => b.y - a.y)[0])
      if (!go) throw new Error('nút «Tạo lời nói» chưa sáng')
      const cost = linesOf(await words({ x: cards.x, y: go.y - 60, w: cards.w, h: 50 }), 60).map((l) => plain(l.t)).join(' ')
      await guard()
      // từ đây coi như đã bấm: bộ tự bấm có lỗi sau cú này cũng không bấm lần hai (giọng ✦ bị trừ điểm hai lần)
      mouse = center(go)
      await robot.ask({ do: 'click', ...mouse }).catch((e: Error) => o.log?.(`bấm «Tạo lời nói» xong nhưng bộ tự bấm báo: ${e.message}`))
      o.log?.(`đã bấm «Tạo lời nói» với giọng «${r.voice}»`)
      await sleep(1200)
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

export async function openRobot(dir: string, need: { ocr: boolean } = { ocr: true }): Promise<Robot> {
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
  if (need.ocr && !hello.ocr) {
    child.kill()
    throw new NeedsYou('Windows chưa có bộ đọc chữ trên màn hình (OCR)')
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
