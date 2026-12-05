/**
 * Nút «Tự cài nhận lời nói»: tải gói whisper.cpp (Windows) + model có kiểm sha256, tải tiếp khi mạng rớt / huỷ,
 * chạy thử chương trình trước khi tải model (thiếu VC++ báo ngay), Mac hướng dẫn brew, chặn zip có đường dẫn lạ.
 * Máy chủ giả trong bộ nhớ — không tải gì thật.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createWhisperInstaller, extractZip, installWhisper, InstallError, planWhisper, probeWhisper, type WhisperAsset, type WhisperInstallDeps } from '../src/main/ai/whisper-install'
import { dtwPreset } from '../src/main/ai/providers/speech'
import { detectWhisperCpp, setWhisperHome } from '../src/main/ai/providers/whisper-detect'
import type { WhisperInstallEvent } from '../src/shared/ipc'

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')
const BIN_URL = 'https://gh.test/whisper-bin-x64.zip'
const MODEL_URL = 'https://hf.test/ggml-large-v3-turbo-q8_0.bin'

interface Opt {
  /** cắt kết nối (một lần) khi đã gửi tới byte này */
  cutAt?: number
  /** đứng im (không gửi thêm) từ byte này */
  hangAt?: number
  ignoreRange?: boolean
}

/** máy chủ giả: hỗ trợ Range (206 / 416), cắt kết nối, đứng im, theo dõi các lượt gọi */
function server(files: Record<string, Buffer>, opts: Record<string, Opt> = {}) {
  const calls: { url: string; range?: string }[] = []
  const fetch: WhisperInstallDeps['fetch'] = async (url, init) => {
    calls.push({ url, range: init.headers.Range })
    const buf = files[url]
    if (!buf) return new Response('nope', { status: 404 })
    const o = opts[url] ?? {}
    const m = o.ignoreRange ? null : /bytes=(\d+)-/.exec(init.headers.Range ?? '')
    const start = m ? Number(m[1]) : 0
    if (m && start >= buf.length) return new Response(null, { status: 416 })
    let pos = start
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        if (init.signal.aborted) return c.error(new Error('aborted'))
        if (pos >= buf.length) return c.close()
        const limit = o.cutAt ?? o.hangAt ?? Infinity
        if (pos >= limit) {
          if (o.cutAt != null) {
            o.cutAt = undefined
            return c.error(new Error('socket hang up'))
          }
          return new Promise<void>((_, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted')), { once: true }))
        }
        const end = Math.min(buf.length, pos + 65_536, limit)
        c.enqueue(new Uint8Array(buf.subarray(pos, end)))
        pos = end
      },
    })
    return new Response(body, { status: m ? 206 : 200 })
  }
  return { fetch, calls }
}

let root = ''
let ZIP: Buffer
let MODEL: Buffer
let BIN: WhisperAsset
let MODEL_ASSET: WhisperAsset

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nsv-whisper-'))
  const z = new JSZip()
  z.file('Release/whisper-cli.exe', 'fake exe')
  z.file('Release/whisper.dll', 'fake dll')
  z.file('Release/ggml-cpu.dll', 'fake dll 2')
  ZIP = await z.generateAsync({ type: 'nodebuffer' })
  MODEL = Buffer.alloc(300_000)
  for (let i = 0; i < MODEL.length; i++) MODEL[i] = (i * 31 + 7) & 0xff
  BIN = { name: 'whisper-bin-x64.zip', url: BIN_URL, size: ZIP.length, sha256: sha(ZIP) }
  MODEL_ASSET = { name: 'ggml-large-v3-turbo-q8_0.bin', url: MODEL_URL, size: MODEL.length, sha256: sha(MODEL) }
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

function deps(over: Partial<WhisperInstallDeps> = {}, files?: Record<string, Buffer>, opts?: Record<string, Opt>): WhisperInstallDeps & { calls: { url: string; range?: string }[]; order: string[] } {
  const s = server(files ?? { [BIN_URL]: ZIP, [MODEL_URL]: MODEL }, opts)
  const order: string[] = []
  return {
    root,
    platform: 'win32',
    arch: 'x64',
    fetch: (url, init) => (order.push(url === MODEL_URL ? 'model' : 'binary'), s.fetch(url, init)),
    probe: async () => (order.push('probe'), { code: 0, output: 'usage: whisper-cli [options] file0 file1 ...' }),
    findBinary: () => (existsSync(join(root, 'bin', 'whisper-cli.exe')) ? join(root, 'bin', 'whisper-cli.exe') : null),
    findModel: () => null,
    assets: { binary: BIN, model: MODEL_ASSET },
    stallMs: 5000,
    calls: s.calls,
    order,
    ...over,
  }
}

const noop = (): void => undefined
const codeOf = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p
    return 'ok'
  } catch (e) {
    expect(e).toBeInstanceOf(InstallError)
    return (e as InstallError).code
  }
}

describe('tự cài nhận lời nói (whisper.cpp)', () => {
  it('Windows: tải gói → giải nén → chạy thử → tải model, kiểm sha256; dọn file zip', async () => {
    const d = deps()
    const steps: string[] = []
    const r = await installWhisper(d, (p) => void (steps.at(-1) !== p.step && steps.push(p.step!)), new AbortController().signal)
    expect(r.binaryPath).toBe(join(root, 'bin', 'whisper-cli.exe'))
    expect(await readFile(r.binaryPath, 'utf8')).toBe('fake exe')
    expect(existsSync(join(root, 'bin', 'ggml-cpu.dll'))).toBe(true)
    expect(r.modelPath).toBe(join(root, 'models', 'ggml-large-v3-turbo-q8_0.bin'))
    expect((await readFile(r.modelPath)).equals(MODEL)).toBe(true)
    expect(existsSync(join(root, 'dl', BIN.name))).toBe(false)
    expect(existsSync(`${r.modelPath}.part`)).toBe(false)
    // chạy thử chương trình TRƯỚC khi tải model nặng
    expect(d.order).toEqual(['binary', 'probe', 'model'])
    expect(steps).toEqual(['binary', 'check', 'model'])
    // lần sau: đã có đủ → không tải gì
    expect((await planWhisper({ ...d, findModel: () => r.modelPath })).downloadMB).toBe(0)
  })

  it('mạng rớt giữa chừng → báo lỗi, giữ phần đã tải; bấm lại thì tải tiếp bằng Range', async () => {
    const d = deps({}, undefined, { [MODEL_URL]: { cutAt: 100_000 } })
    expect(await codeOf(installWhisper(d, noop, new AbortController().signal))).toBe('network')
    const part = join(root, 'models', `${MODEL_ASSET.name}.part`)
    expect((await stat(part)).size).toBe(100_000)
    const plan = await planWhisper(d)
    expect(plan.binary.status).toBe('found')
    expect(plan.model.doneMB).toBe(0) // 100 KB làm tròn MB
    const r = await installWhisper(d, noop, new AbortController().signal)
    expect((await readFile(r.modelPath)).equals(MODEL)).toBe(true)
    expect(d.calls.filter((c) => c.url === MODEL_URL).map((c) => c.range)).toEqual([undefined, 'bytes=100000-'])
    // gói chương trình chỉ tải một lần
    expect(d.calls.filter((c) => c.url === BIN_URL)).toHaveLength(1)
  })

  it('máy chủ không hỗ trợ tải tiếp (trả cả file) → ghi lại từ đầu, file vẫn đúng', async () => {
    await mkdir(join(root, 'models'), { recursive: true })
    await writeFile(join(root, 'models', `${MODEL_ASSET.name}.part`), Buffer.alloc(50_000, 0xee))
    const d = deps({}, undefined, { [MODEL_URL]: { ignoreRange: true } })
    const r = await installWhisper(d, noop, new AbortController().signal)
    expect((await readFile(r.modelPath)).equals(MODEL)).toBe(true)
  })

  it('file tải về sai mã kiểm tra → xoá phần tải, báo lỗi «hỏng»', async () => {
    const bad = Buffer.from(MODEL)
    bad[1234] ^= 0xff
    const d = deps({}, { [BIN_URL]: ZIP, [MODEL_URL]: bad })
    expect(await codeOf(installWhisper(d, noop, new AbortController().signal))).toBe('corrupt')
    expect(existsSync(join(root, 'models', `${MODEL_ASSET.name}.part`))).toBe(false)
    expect(existsSync(join(root, 'models', MODEL_ASSET.name))).toBe(false)
  })

  it('Windows thiếu bộ Visual C++ (0xC0000135) → báo ngay kèm nút tải, KHÔNG tải model 874 MB', async () => {
    const d = deps({ probe: async () => ({ code: 3221225781, output: '' }) })
    expect(await codeOf(installWhisper(d, noop, new AbortController().signal))).toBe('vcredist')
    expect(d.calls.some((c) => c.url === MODEL_URL)).toBe(false)
    // chương trình bị chặn (ENOENT / diệt virus) → lỗi khác, cũng không tải model
    const d2 = deps({ probe: async () => ({ code: 'EACCES', output: '' }) })
    expect(await codeOf(installWhisper(d2, noop, new AbortController().signal))).toBe('broken')
    expect(d2.calls.some((c) => c.url === MODEL_URL)).toBe(false)
  })

  it('Mac chưa có whisper-cli → hướng dẫn brew, không tải gì; có rồi → chỉ tải model', async () => {
    const mac = deps({ platform: 'darwin', arch: 'arm64', assets: { binary: null, model: MODEL_ASSET }, findBinary: () => null })
    expect((await planWhisper(mac)).binary.status).toBe('brew')
    expect(await codeOf(installWhisper(mac, noop, new AbortController().signal))).toBe('brew')
    expect(mac.calls).toHaveLength(0)
    const brew = deps({ platform: 'darwin', arch: 'arm64', assets: { binary: null, model: MODEL_ASSET }, findBinary: () => '/opt/homebrew/bin/whisper-cli' })
    const r = await installWhisper(brew, noop, new AbortController().signal)
    expect(r.binaryPath).toBe('/opt/homebrew/bin/whisper-cli')
    expect(brew.calls.map((c) => c.url)).toEqual([MODEL_URL])
  })

  it('đã có whisper.cpp + model lớn trên máy → không tải gì; model nhỏ (base) thì vẫn tải model tốt', async () => {
    const have = deps({ findBinary: () => 'C:\\w\\whisper-cli.exe', findModel: () => 'C:\\w\\ggml-large-v3-turbo.bin' })
    const p = await planWhisper(have)
    expect(p).toMatchObject({ binary: { status: 'found' }, model: { status: 'found' }, downloadMB: 0 })
    const r = await installWhisper(have, noop, new AbortController().signal)
    expect(r).toEqual({ binaryPath: 'C:\\w\\whisper-cli.exe', modelPath: 'C:\\w\\ggml-large-v3-turbo.bin' })
    expect(have.calls).toHaveLength(0)
    const small = deps({ findBinary: () => 'C:\\w\\whisper-cli.exe', findModel: () => 'C:\\w\\ggml-base.bin' })
    expect((await planWhisper(small)).model.status).toBe('download')
  })

  it('bấm Huỷ giữa chừng → dừng ngay, giữ phần đã tải; lần sau tải tiếp', async () => {
    const d = deps({}, undefined, { [MODEL_URL]: { hangAt: 120_000 } })
    const ctrl = new AbortController()
    const part = join(root, 'models', `${MODEL_ASSET.name}.part`)
    const p = codeOf(installWhisper(d, noop, ctrl.signal))
    for (let i = 0; i < 200 && (await stat(part).then((s) => s.size, () => 0)) < 120_000; i++) await new Promise((r) => setTimeout(r, 10))
    ctrl.abort()
    expect(await p).toBe('cancel')
    expect((await stat(part)).size).toBe(120_000)
    const d2 = deps()
    const r = await installWhisper(d2, noop, new AbortController().signal)
    expect((await readFile(r.modelPath)).equals(MODEL)).toBe(true)
    expect(d2.calls.find((c) => c.url === MODEL_URL)?.range).toBe('bytes=120000-')
  })

  it('mạng đứng im quá lâu → dừng, báo kiểm tra mạng (không treo mãi)', async () => {
    const d = deps({ stallMs: 120 }, undefined, { [MODEL_URL]: { hangAt: 65_536 } })
    const t0 = Date.now()
    try {
      await installWhisper(d, noop, new AbortController().signal)
      expect.unreachable()
    } catch (e) {
      expect((e as InstallError).code).toBe('network')
      expect((e as Error).message).toMatch(/Mạng đứng/)
    }
    expect(Date.now() - t0).toBeLessThan(3000)
  })

  it('ổ đĩa không đủ chỗ → báo trước khi tải', async () => {
    const d = deps({ freeBytes: async () => 50 * 2 ** 20 })
    expect(await codeOf(installWhisper(d, noop, new AbortController().signal))).toBe('disk')
    expect(d.calls).toHaveLength(0)
  })

  it('gói zip có mục thoát ra ngoài thư mục (../) → chặn, không ghi file', async () => {
    const z = new JSZip()
    z.file('ok.txt', 'ok')
    z.file('../evil.txt', 'evil')
    const zipFile = join(root, 'evil.zip')
    await writeFile(zipFile, await z.generateAsync({ type: 'nodebuffer' }))
    expect(await codeOf(extractZip(zipFile, join(root, 'out')))).toBe('corrupt')
    expect(existsSync(join(root, 'evil.txt'))).toBe(false)
  })

  it('bộ cài chung: bấm hai lần chỉ chạy một lượt; lưu Cài đặt xong mới báo «xong»; nhớ trạng thái', async () => {
    const d = deps()
    const events: WhisperInstallEvent[] = []
    const log: string[] = []
    const inst = createWhisperInstaller({
      deps: () => d,
      emit: (e) => (events.push(e), e.state === 'done' && log.push('done')),
      onInstalled: async (r) => void log.push(`save:${r.modelPath.endsWith(MODEL_ASSET.name)}`),
    })
    const [a, b] = await Promise.all([inst.install(), inst.install()])
    expect(a).toBe(b)
    expect(a.state).toBe('done')
    expect(d.calls.filter((c) => c.url === MODEL_URL)).toHaveLength(1)
    expect(log).toEqual(['save:true', 'done'])
    expect(events[0]).toMatchObject({ state: 'running', step: 'plan' })
    expect((await inst.status()).progress.state).toBe('done')
    // lỗi → trả sự kiện lỗi (không ném), trạng thái nhớ lỗi
    const bad = createWhisperInstaller({ deps: () => deps({ probe: async () => ({ code: -1073741515, output: '' }), findBinary: () => null }), emit: noop, onInstalled: async () => undefined })
    expect(await bad.install()).toMatchObject({ state: 'error', code: 'vcredist' })
    expect((await bad.status()).progress.code).toBe('vcredist')
  })

  it('chạy thử file không tồn tại → mã lỗi khởi chạy (không văng)', async () => {
    const r = await probeWhisper(join(root, 'khong-co', 'whisper-cli'))
    expect(r.code).toBe('ENOENT')
  })

  it('DTW nhận cả model lượng tử hoá (q8_0 / q5_0 cùng kiến trúc)', () => {
    expect(dtwPreset('/x/ggml-large-v3-turbo-q8_0.bin')).toBe('large.v3.turbo')
    expect(dtwPreset('C:\\m\\ggml-large-v3-turbo-q5_0.bin')).toBe('large.v3.turbo')
    expect(dtwPreset('/x/ggml-base.en-q5_1.bin')).toBe('base.en')
    expect(dtwPreset('/x/ggml-large-v3-turbo.bin')).toBe('large.v3.turbo')
    expect(dtwPreset('/x/ggml-large-v3.bin')).toBe('large.v3')
    expect(dtwPreset('/x/model.bin')).toBeNull()
  })

  it('tìm whisper.cpp app đã tự cài (thư mục riêng) trước PATH / Homebrew', async () => {
    await mkdir(join(root, 'bin'), { recursive: true })
    await mkdir(join(root, 'models'), { recursive: true })
    for (const n of ['whisper-cli', 'whisper-cli.exe']) await writeFile(join(root, 'bin', n), 'x')
    await writeFile(join(root, 'models', 'ggml-large-v3-turbo-q8_0.bin'), 'x')
    setWhisperHome(root)
    try {
      const w = detectWhisperCpp()
      expect(w?.binaryPath.startsWith(join(root, 'bin'))).toBe(true)
      expect(w?.modelPath).toBe(join(root, 'models', 'ggml-large-v3-turbo-q8_0.bin'))
    } finally {
      setWhisperHome(null)
    }
  })
})
