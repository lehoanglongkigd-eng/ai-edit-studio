/**
 * TỰ CÀI NHẬN LỜI NÓI (whisper.cpp) bằng một nút bấm — người dùng Windows không phải tự tải, giải nén, gõ đường dẫn.
 * - Windows x64/arm64: tải bản build sẵn chính thức của whisper.cpp (GitHub, bản ghim, kiểm sha256) → giải nén vào
 *   %LOCALAPPDATA%\NSV Edit\whisper\bin. Chạy thử `whisper-cli -h` NGAY sau khi giải nén (trước khi tải model nặng)
 *   → máy thiếu bộ thư viện Microsoft Visual C++ thì báo luôn kèm nút tải.
 * - Mac / Linux: chương trình cài bằng Homebrew (`brew install whisper-cpp`) — app chỉ tải model.
 * - Model: ggml-large-v3-turbo-q8_0 (874 MB, Hugging Face, kiểm sha256) — chính xác gần như bản gốc 1,6 GB, chạy CPU nhanh hơn.
 * Tải có tiếp tục (HTTP Range) khi mạng rớt / bấm huỷ / tắt app, mạng đứng 60 giây thì dừng, kiểm dung lượng ổ đĩa trước khi tải.
 */
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, type Dirent } from 'node:fs'
import { mkdir, readdir, readFile, rm, stat, statfs, writeFile } from 'node:fs/promises'
import { once } from 'node:events'
import { finished } from 'node:stream/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'
import JSZip from 'jszip'
import type { WhisperInstallEvent, WhisperPlan, WhisperStatus } from '@shared/ipc'
import { renameRetry } from '../fs-retry'

export interface WhisperAsset {
  name: string
  url: string
  size: number
  sha256: string
}

/** bản whisper.cpp ghim — đổi bản thì cập nhật cả size + sha256 (lấy từ GitHub API, trường `digest` của asset) */
export const WHISPER_BUILD = 'b5907'
const gh = (name: string): string => `https://github.com/ggml-org/whisper.cpp/releases/download/${WHISPER_BUILD}/${name}`
export const WHISPER_BINARIES: Record<string, WhisperAsset> = {
  'win32-x64': { name: 'whisper-bin-x64.zip', url: gh('whisper-bin-x64.zip'), size: 9_168_428, sha256: 'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b' },
  'win32-arm64': { name: 'whisper-bin-win-cpu-arm64.zip', url: gh('whisper-bin-win-cpu-arm64.zip'), size: 4_379_517, sha256: '4e522946827dcbc517d3cd7ee8d6cfe760e8143076924ac8513622694aa3ccfd' },
}
/** sha256 = oid của con trỏ Git LFS trên Hugging Face */
export const WHISPER_MODEL: WhisperAsset = {
  name: 'ggml-large-v3-turbo-q8_0.bin',
  url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q8_0.bin',
  size: 874_188_075,
  sha256: '317eb69c11673c9de1e1f0d459b253999804ec71ac4c23c17ecf5fbe24e259a1',
}
export const VC_REDIST_URL = 'https://aka.ms/vs/17/release/vc_redist.x64.exe'

const BIN_NAMES = ['whisper-cli.exe', 'whisper-cpp.exe', 'whisper-cli']

export type InstallErrorCode = 'cancel' | 'vcredist' | 'brew' | 'unsupported' | 'disk' | 'network' | 'corrupt' | 'broken'
export class InstallError extends Error {
  constructor(
    message: string,
    readonly code: InstallErrorCode,
  ) {
    super(message)
  }
}

export interface ProbeResult {
  /** mã thoát (số), mã lỗi khởi chạy (ENOENT, EACCES…) hoặc null khi quá giờ */
  code: number | string | null
  output: string
}

export interface WhisperInstallDeps {
  /** thư mục cài riêng của app: bin/, models/, dl/ */
  root: string
  platform: NodeJS.Platform
  arch: string
  fetch(url: string, init: { signal: AbortSignal; headers: Record<string, string> }): Promise<Response>
  /** chạy thử `whisper-cli -h` */
  probe(bin: string): Promise<ProbeResult>
  /** whisper.cpp đã có trên máy (PATH, Homebrew, thư mục cài của app) */
  findBinary(): string | null
  findModel(): string | null
  /** byte còn trống trên ổ chứa thư mục (null = không đo được) */
  freeBytes?(dir: string): Promise<number | null>
  /** đổi file tải (cho test) */
  assets?: { binary?: WhisperAsset | null; model?: WhisperAsset }
  /** mạng không nhận thêm byte nào trong khoảng này → dừng (mặc định 60 giây) */
  stallMs?: number
}

export interface WhisperInstalled {
  binaryPath: string
  modelPath: string
}

const MB = 1024 * 1024
const mb = (n: number): number => Math.round(n / MB)

async function sizeOf(p: string): Promise<number> {
  try {
    return (await stat(p)).size
  } catch {
    return 0
  }
}

export async function sha256File(p: string): Promise<string> {
  const h = createHash('sha256')
  for await (const chunk of createReadStream(p)) h.update(chunk as Buffer)
  return h.digest('hex')
}

/** 0xC0000135 = thiếu DLL (vcruntime140 / msvcp140), 0xC000007B = DLL sai kiến trúc — đều do bộ Visual C++ của Microsoft */
export function vcRuntimeMissing(r: ProbeResult): boolean {
  return r.code === 3221225781 || r.code === -1073741515 || r.code === 3221225595 || r.code === -1073741701
}

/** model đã có trên máy dùng được (đủ chính xác cho tiếng Việt) */
const goodModel = (p: string | null): p is string => !!p && /-(large|medium)/i.test(basename(p))

function binaryAsset(d: WhisperInstallDeps): WhisperAsset | null {
  if (d.assets && 'binary' in d.assets) return d.assets.binary ?? null
  return d.platform === 'win32' ? (WHISPER_BINARIES[`win32-${d.arch}`] ?? null) : null
}
const modelAsset = (d: WhisperInstallDeps): WhisperAsset => d.assets?.model ?? WHISPER_MODEL
const modelDest = (d: WhisperInstallDeps): string => join(d.root, 'models', modelAsset(d).name)

/** việc cần làm: chương trình / model đã có hay phải tải, tải bao nhiêu */
export async function planWhisper(d: WhisperInstallDeps): Promise<WhisperPlan> {
  const bin = d.findBinary()
  const asset = binaryAsset(d)
  const binary: WhisperPlan['binary'] = bin ? { status: 'found', path: bin } : asset ? { status: 'download', mb: mb(asset.size) } : { status: d.platform === 'darwin' ? 'brew' : 'unsupported' }
  const found = d.findModel()
  const m = modelAsset(d)
  const partial = goodModel(found) ? 0 : await sizeOf(`${modelDest(d)}.part`)
  const model: WhisperPlan['model'] = goodModel(found) ? { status: 'found', path: found } : { status: 'download', name: m.name, mb: mb(m.size), doneMB: mb(Math.min(partial, m.size)) }
  const left = (binary.status === 'download' && asset ? asset.size : 0) + (model.status === 'download' ? m.size - Math.min(partial, m.size) : 0)
  return { binary, model, downloadMB: mb(left), build: WHISPER_BUILD }
}

/**
 * Tải một file về `dest`: ghi vào `dest.part`, có phần cũ thì xin tải tiếp (Range), xong kiểm cỡ + sha256 rồi mới đổi tên.
 * File hỏng (sai mã) → xoá phần đã tải để lần sau tải lại từ đầu.
 */
export async function downloadAsset(d: Pick<WhisperInstallDeps, 'fetch' | 'stallMs'>, a: WhisperAsset, dest: string, onBytes: (got: number, total: number) => void, signal: AbortSignal): Promise<void> {
  await mkdir(dirname(dest), { recursive: true })
  const part = `${dest}.part`
  let start = await sizeOf(part)
  if (start > a.size) {
    await rm(part, { force: true })
    start = 0
  }
  if (start < a.size) {
    const ctrl = new AbortController()
    const stallMs = d.stallMs ?? 60_000
    let stalled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const arm = (): void => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        stalled = true
        ctrl.abort()
      }, stallMs)
    }
    const onAbort = (): void => ctrl.abort()
    signal.addEventListener('abort', onAbort)
    if (signal.aborted) ctrl.abort()
    try {
      arm()
      onBytes(start, a.size)
      const res = await d.fetch(a.url, { signal: ctrl.signal, headers: start ? { Range: `bytes=${start}-` } : {} })
      // 416 = phần đã tải đủ rồi (máy chủ không còn gì để gửi)
      if (res.status !== 416) {
        if (!res.ok || !res.body) throw new InstallError(`Máy chủ tải ${a.name} báo lỗi HTTP ${res.status} — thử lại sau ít phút.`, 'network')
        // máy chủ không hỗ trợ tải tiếp (trả cả file) → ghi lại từ đầu
        if (start && res.status !== 206) start = 0
        const ws = createWriteStream(part, { flags: start ? 'a' : 'w' })
        let werr: unknown = null
        ws.on('error', (e) => (werr = e))
        let got = start
        try {
          const reader = res.body.getReader()
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            arm()
            if (werr) throw werr
            got += value.byteLength
            if (!ws.write(value)) await once(ws, 'drain')
            onBytes(Math.min(got, a.size), a.size)
          }
        } finally {
          ws.end()
          await finished(ws).catch(() => undefined)
        }
        if (werr) throw werr
      }
    } catch (e) {
      if (e instanceof InstallError) throw e
      if (signal.aborted) throw new InstallError('Đã huỷ — bấm lại để tải tiếp phần còn lại.', 'cancel')
      const code = (e as NodeJS.ErrnoException).code
      if (code === 'ENOSPC') throw new InstallError('Ổ đĩa đầy — dọn bớt rồi bấm Thử lại (tải tiếp phần còn lại).', 'disk')
      if (stalled) throw new InstallError(`Mạng đứng quá ${Math.round(stallMs / 1000)} giây — kiểm tra mạng rồi bấm Thử lại (tải tiếp phần còn lại).`, 'network')
      throw new InstallError(`Lỗi mạng khi tải ${a.name}: ${(e as Error).message ?? e} — bấm Thử lại để tải tiếp.`, 'network')
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
    }
  }
  const size = await sizeOf(part)
  if (size !== a.size) throw new InstallError(`Tải ${a.name} chưa đủ (${mb(size)}/${mb(a.size)} MB) — bấm Thử lại để tải tiếp.`, 'network')
  if ((await sha256File(part)) !== a.sha256) {
    await rm(part, { force: true })
    throw new InstallError(`File ${a.name} tải về bị hỏng (sai mã kiểm tra) — đã xoá, bấm Thử lại để tải lại.`, 'corrupt')
  }
  await renameRetry(part, dest)
}

/** giải nén zip (JSZip — không cần tar/PowerShell của máy); chặn mục có đường dẫn thoát ra ngoài thư mục đích */
export async function extractZip(zipFile: string, dest: string): Promise<void> {
  const zip = await JSZip.loadAsync(await readFile(zipFile))
  const root = resolve(dest)
  await mkdir(root, { recursive: true })
  for (const [name, entry] of Object.entries(zip.files)) {
    const out = resolve(root, name)
    if (out !== root && !out.startsWith(root + sep)) throw new InstallError('Gói whisper.cpp có đường dẫn lạ — đã dừng cài.', 'corrupt')
    if (entry.dir) {
      await mkdir(out, { recursive: true })
      continue
    }
    await mkdir(dirname(out), { recursive: true })
    await writeFile(out, await entry.async('nodebuffer'))
  }
}

/** tìm whisper-cli trong cây thư mục vừa giải nén (gói chính thức để trong Release/) */
async function findDeep(dir: string, depth = 3): Promise<string | null> {
  let items: Dirent[] = []
  try {
    items = await readdir(dir, { withFileTypes: true })
  } catch {
    return null
  }
  for (const n of BIN_NAMES) {
    const f = items.find((i) => i.isFile() && i.name.toLowerCase() === n)
    if (f) return join(dir, f.name)
  }
  if (depth <= 0) return null
  for (const i of items) {
    if (!i.isDirectory()) continue
    const hit = await findDeep(join(dir, i.name), depth - 1)
    if (hit) return hit
  }
  return null
}

async function installBinary(d: WhisperInstallDeps, a: WhisperAsset, onBytes: (got: number, total: number) => void, signal: AbortSignal): Promise<string> {
  const zip = join(d.root, 'dl', a.name)
  await downloadAsset(d, a, zip, onBytes, signal)
  const tmp = join(d.root, `bin-new-${Date.now()}`)
  await rm(tmp, { recursive: true, force: true })
  await extractZip(zip, tmp)
  const exe = await findDeep(tmp)
  if (!exe) {
    await rm(tmp, { recursive: true, force: true })
    throw new InstallError('Gói whisper.cpp tải về không có whisper-cli — báo người hỗ trợ.', 'broken')
  }
  const bin = join(d.root, 'bin')
  // bản cũ có thể đang bị giữ (đang chạy / diệt virus quét) → dời sang tên khác rồi xoá dần, không chặn cài
  if (await stat(bin).then(() => true, () => false)) {
    const old = join(d.root, `bin-old-${Date.now()}`)
    await renameRetry(bin, old)
    void rm(old, { recursive: true, force: true }).catch(() => undefined)
  }
  await renameRetry(dirname(exe), bin)
  if (dirname(exe) !== tmp) await rm(tmp, { recursive: true, force: true })
  await rm(zip, { force: true })
  return join(bin, basename(exe))
}

/** chạy thử chương trình — lỗi thiếu thư viện thì báo ngay, trước khi tải model nặng */
export async function checkBinary(d: Pick<WhisperInstallDeps, 'probe' | 'platform'>, bin: string): Promise<void> {
  const r = await d.probe(bin)
  if (vcRuntimeMissing(r))
    throw new InstallError('Windows thiếu bộ thư viện Microsoft Visual C++ (whisper.cpp cần). Bấm «Tải bộ VC++», chạy file vừa tải (khoảng 1 phút), rồi bấm Thử lại.', 'vcredist')
  if (typeof r.code === 'string')
    throw new InstallError(`Không chạy được whisper-cli (${r.code})${d.platform === 'win32' ? ' — có thể phần mềm diệt virus đã chặn, cho phép thư mục cài rồi bấm Thử lại' : ''}.`, 'broken')
  if (r.code !== 0 && !/usage|whisper/i.test(r.output)) throw new InstallError(`whisper-cli chạy lỗi (mã ${r.code ?? 'quá giờ'}): ${r.output.trim().slice(0, 200)}`, 'broken')
}

export type Progress = (e: Omit<WhisperInstallEvent, 'state'>) => void

/** cài đủ chương trình + model; trả đường dẫn để lưu vào Cài đặt */
export async function installWhisper(d: WhisperInstallDeps, progress: Progress, signal: AbortSignal): Promise<WhisperInstalled> {
  const plan = await planWhisper(d)
  if (plan.binary.status === 'brew')
    throw new InstallError('Máy Mac cần cài chương trình whisper.cpp trước: mở Terminal, chạy «brew install whisper-cpp», xong bấm Kiểm tra lại — app sẽ tự tải model.', 'brew')
  if (plan.binary.status === 'unsupported') throw new InstallError('Máy này chưa hỗ trợ tự cài — cài whisper.cpp thủ công rồi chọn đường dẫn ở Cài đặt → AI.', 'unsupported')
  const binA = plan.binary.status === 'download' ? binaryAsset(d) : null
  const m = modelAsset(d)
  const modelLeft = plan.model.status === 'download' ? m.size - Math.min(await sizeOf(`${modelDest(d)}.part`), m.size) : 0
  if ((binA || modelLeft) && d.freeBytes) {
    // gói chương trình: file zip + bản giải nén (~3 lần) · chừa 200 MB cho máy
    const need = (binA ? 4 * binA.size : 0) + modelLeft + 200 * MB
    const free = await d.freeBytes(d.root).catch(() => null)
    if (free != null && free < need) throw new InstallError(`Ổ đĩa còn trống ${(free / 1024 / MB).toFixed(1)} GB, cần khoảng ${(need / 1024 / MB).toFixed(1)} GB để cài — dọn bớt rồi bấm Thử lại.`, 'disk')
  }
  await mkdir(d.root, { recursive: true })
  let binaryPath = plan.binary.path ?? ''
  if (binA) {
    progress({ step: 'binary', received: 0, total: binA.size })
    binaryPath = await installBinary(d, binA, (received, total) => progress({ step: 'binary', received, total }), signal)
  }
  progress({ step: 'check' })
  await checkBinary(d, binaryPath)
  let modelPath = plan.model.path ?? ''
  if (plan.model.status === 'download') {
    modelPath = modelDest(d)
    await downloadAsset(d, m, modelPath, (received, total) => progress({ step: 'model', received, total }), signal)
  }
  if (signal.aborted) throw new InstallError('Đã huỷ.', 'cancel')
  return { binaryPath, modelPath }
}

/**
 * Bộ cài dùng chung cho cả app: một lượt cài một lúc (bấm ở hai hộp thoại thì cùng theo dõi một lượt), báo tiến độ
 * (~4 lần/giây, kèm tốc độ), huỷ được, nhớ trạng thái cuối để hộp thoại mở lại vẫn thấy.
 */
export function createWhisperInstaller(o: {
  deps: () => WhisperInstallDeps
  emit(e: WhisperInstallEvent): void
  /** lưu vào Cài đặt (trước khi báo xong) */
  onInstalled(r: WhisperInstalled): Promise<void>
  now?: () => number
}) {
  const now = o.now ?? Date.now
  let last: WhisperInstallEvent = { state: 'idle' }
  let running: Promise<WhisperInstallEvent> | null = null
  let ctrl: AbortController | null = null
  let sentAt = 0
  let speed: { t: number; bytes: number; bps: number } | null = null

  const send = (e: WhisperInstallEvent, force = false): void => {
    last = e
    const t = now()
    if (!force && t - sentAt < 250) return
    sentAt = t
    o.emit(e)
  }

  const run = async (): Promise<WhisperInstallEvent> => {
    ctrl = new AbortController()
    speed = null
    let step: WhisperInstallEvent['step']
    send({ state: 'running', step: 'plan' }, true)
    try {
      const r = await installWhisper(
        o.deps(),
        (p) => {
          const changed = p.step !== step
          step = p.step
          if (changed) speed = null
          let bytesPerSec: number | undefined
          if (p.received != null) {
            const t = now()
            if (!speed) speed = { t, bytes: p.received, bps: 0 }
            else if (t - speed.t >= 500) {
              const inst = ((p.received - speed.bytes) * 1000) / (t - speed.t)
              speed = { t, bytes: p.received, bps: speed.bps ? speed.bps * 0.7 + inst * 0.3 : inst }
            }
            bytesPerSec = speed.bps || undefined
          }
          send({ state: 'running', ...p, bytesPerSec }, changed)
        },
        ctrl.signal,
      )
      send({ state: 'running', step: 'save' }, true)
      await o.onInstalled(r)
      const done: WhisperInstallEvent = { state: 'done', ...r }
      send(done, true)
      return done
    } catch (e) {
      const err: WhisperInstallEvent =
        e instanceof InstallError ? { state: 'error', message: e.message, code: e.code } : { state: 'error', message: `Cài không được: ${(e as Error)?.message ?? e}`, code: 'broken' }
      if (!(e instanceof InstallError)) console.warn('[whisper-install]', e)
      send(err, true)
      return err
    } finally {
      ctrl = null
    }
  }

  return {
    async status(): Promise<WhisperStatus> {
      return { plan: await planWhisper(o.deps()), progress: last }
    },
    install(): Promise<WhisperInstallEvent> {
      running ??= run().finally(() => (running = null))
      return running
    },
    cancel(): void {
      ctrl?.abort()
    },
  }
}

/** chạy `whisper-cli -h` (in hướng dẫn rồi thoát 0) — thiếu DLL thì Windows trả mã 0xC0000135 */
export function probeWhisper(bin: string): Promise<ProbeResult> {
  return new Promise((res) => {
    execFile(bin, ['-h'], { timeout: 20_000, windowsHide: true }, (err, stdout, stderr) => {
      const e = err as (Error & { code?: number | string; killed?: boolean }) | null
      res({ code: !e ? 0 : e.killed ? null : (e.code ?? null), output: `${stdout ?? ''}${stderr ?? ''}` })
    })
  })
}

/** byte còn trống trên ổ chứa `dir` (đi lên thư mục cha gần nhất đã tồn tại) */
export async function freeBytes(dir: string): Promise<number | null> {
  for (let p = resolve(dir); ; p = dirname(p)) {
    try {
      const s = await statfs(p)
      return Number(s.bavail) * Number(s.bsize)
    } catch {
      if (dirname(p) === p) return null
    }
  }
}
