/**
 * NGUỒN FOOTAGE TỰ ĐỘNG (theo thứ tự ưu tiên của kiểu edit):
 *  - stock:   Pexels (video/ảnh có giấy phép miễn phí)
 *  - ai-image: API tạo ảnh tương thích OpenAI /images/generations (OpenAI gpt-image-2, LocalAI…)
 *  - ai-video: Seedance (BytePlus ModelArk — seedance.ts), Replicate, ComfyUI
 *  - command: gọi BẤT KỲ công cụ AI local nào qua dòng lệnh (ComfyUI script, SDXL, Wan2.x, …)
 *  - placeholder: khung nền gradient tạo bằng FFmpeg — luôn có, đánh dấu "cần thay"
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { gptImageSize, imageUsd, isGptImage, validGptSize, type ImageUsage } from '@shared/ai-image'
import { hashString, seededRandom } from '@shared/ids'
import { normalizeVi } from '@shared/text-vi'
import { runFfmpegCapture, type FfmpegBins } from '../../media/ffmpeg'
import { fetchBytes, fetchJson, trimSlash, type FootageClient } from './types'

const slug = (s: string): string => normalizeVi(s).replace(/\s+/g, '-').slice(0, 40) || 'footage'

const PALETTES = [
  ['0x0f172a', '0x0e7490', '0x22d3ee'],
  ['0x1e1b4b', '0x7c3aed', '0xf472b6'],
  ['0x052e16', '0x15803d', '0xbef264'],
  ['0x431407', '0xc2410c', '0xfcd34d'],
  ['0x172554', '0x1d4ed8', '0x93c5fd'],
  ['0x3f0d12', '0xbe123c', '0xfda4af'],
]

export function placeholderFootage(bins: FfmpegBins): FootageClient {
  return {
    id: 'placeholder',
    source: 'placeholder',
    supports: () => true,
    async generate(req, signal) {
      await mkdir(req.outDir, { recursive: true })
      const seed = hashString(`${req.prompt}#${req.variant}`)
      const rnd = seededRandom(seed)
      const pal = PALETTES[seed % PALETTES.length]
      const out = join(req.outDir, `placeholder_${slug(req.prompt)}_${req.variant}_${seed.toString(16)}.png`)
      if (!existsSync(out)) {
        const { width: w, height: h } = req
        const x0 = Math.round(rnd() * w * 0.3)
        const y0 = Math.round(rnd() * h * 0.3)
        await runFfmpegCapture(
          bins,
          [
            '-loglevel', 'error', '-f', 'lavfi', '-i',
            `gradients=s=${w}x${h}:c0=${pal[0]}:c1=${pal[1]}:c2=${pal[2]}:n=3:x0=${x0}:y0=${y0}:x1=${w - x0}:y1=${h - y0}:d=0.1`,
            '-frames:v', '1', out,
          ],
          signal,
        )
      }
      return { path: out, kind: 'image', provider: 'placeholder', prompt: req.prompt }
    },
  }
}

interface PexelsVideo {
  id: number
  url: string
  user?: { name?: string }
  duration: number
  video_files: { link: string; width: number; height: number; file_type: string }[]
}
interface PexelsPhoto {
  id: number
  url: string
  photographer?: string
  src: { large2x?: string; original?: string; large?: string }
}

export function pexelsFootage(apiKey: string): FootageClient {
  return {
    id: 'pexels',
    source: 'stock',
    supports: () => true,
    async generate(req, signal) {
      const query = (req.promptEn || req.keywords.join(' ') || req.prompt).slice(0, 120)
      const orientation = req.aspect === '9:16' ? 'portrait' : 'landscape'
      const locale = req.promptEn ? '' : '&locale=vi-VN'
      const headers = { Authorization: apiKey }
      await mkdir(req.outDir, { recursive: true })
      if (req.kind !== 'image') {
        const r = await fetchJson<{ videos?: PexelsVideo[] }>(
          `https://api.pexels.com/videos/search?query=${encodeURIComponent(query)}&orientation=${orientation}&per_page=10${locale}`,
          { headers, signal },
        )
        const vids = (r.videos ?? []).filter((v) => v.duration >= Math.min(4, req.durationSec))
        const v = vids[req.variant % Math.max(1, vids.length)]
        if (v) {
          const files = v.video_files.filter((f) => f.file_type === 'video/mp4' && f.width && f.height)
          const target = Math.max(req.width, req.height)
          const file = files.sort((a, b) => Math.abs(Math.max(a.width, a.height) - target) - Math.abs(Math.max(b.width, b.height) - target))[0]
          if (file) {
            const out = join(req.outDir, `pexels_${v.id}.mp4`)
            if (!existsSync(out)) await writeFile(out, await fetchBytes(file.link, { signal }))
            return { path: out, kind: 'video', provider: 'pexels', prompt: query, sourceUrl: v.url, license: `Pexels License — ${v.user?.name ?? ''}` }
          }
        }
        if (req.kind === 'video') return null
      }
      const r = await fetchJson<{ photos?: PexelsPhoto[] }>(
        `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&orientation=${orientation}&per_page=10${locale}`,
        { headers, signal },
      )
      const photos = r.photos ?? []
      const ph = photos[req.variant % Math.max(1, photos.length)]
      const link = ph?.src.large2x ?? ph?.src.large ?? ph?.src.original
      if (!ph || !link) return null
      const out = join(req.outDir, `pexels_${ph.id}.jpg`)
      if (!existsSync(out)) await writeFile(out, await fetchBytes(link, { signal }))
      return { path: out, kind: 'image', provider: 'pexels', prompt: query, sourceUrl: ph.url, license: `Pexels License — ${ph.photographer ?? ''}` }
    },
  }
}

/** ảnh base64 → data URL (gửi ảnh tham chiếu cho /images/edits) */
async function dataUrl(path: string): Promise<string> {
  const { readFile } = await import('node:fs/promises')
  const ext = path.slice(path.lastIndexOf('.')).toLowerCase()
  const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg'
  return `data:${mime};base64,${(await readFile(path)).toString('base64')}`
}

interface OpenAiImageResponse {
  data?: { b64_json?: string; url?: string }[]
  usage?: ImageUsage
}

/** token + tiền (khi biết giá model) của một lần gọi ảnh */
function imageCost(model: string, u: ImageUsage | undefined): { tokens?: number; usd?: number } {
  const tokens = u?.total_tokens ?? ((u?.input_tokens ?? 0) + (u?.output_tokens ?? 0) || undefined)
  const usd = imageUsd(model, u)
  return { ...(tokens ? { tokens } : {}), ...(usd != null ? { usd: Math.round(usd * 10000) / 10000 } : {}) }
}

async function saveImage(r: OpenAiImageResponse, out: string, signal?: AbortSignal): Promise<boolean> {
  const d = r.data?.[0]
  if (!d) return false
  if (d.b64_json) await writeFile(out, Buffer.from(d.b64_json, 'base64'))
  else if (d.url) await writeFile(out, await fetchBytes(d.url, { signal }))
  else return false
  return true
}

/** Ảnh AI (OpenAI gpt-image-2 hoặc API tương thích /images/generations) cho cảnh thiếu hình */
export function openAiImageFootage(cfg: { baseUrl: string; model: string; size: string }, apiKey: string | null): FootageClient {
  const gpt = isGptImage(cfg.model)
  return {
    id: `ai-image:${cfg.model}`,
    source: 'ai-image',
    supports: (k) => k !== 'video',
    async generate(req, signal) {
      await mkdir(req.outDir, { recursive: true })
      const prompt = `${req.promptEn || req.prompt}. ${req.stylePrompt}. ${req.aspect === '9:16' ? 'vertical 9:16 composition' : 'wide 16:9 composition'}. No text, no letters, no logos.`
      // gpt-image-2: mỗi cạnh chia hết cho 16 → 1152x2048 / 2048x1152 (app tự cắt vừa khung 1080x1920)
      const size = cfg.size || (gpt ? gptImageSize(req.aspect).size : req.aspect === '9:16' ? '1024x1536' : '1536x1024')
      const r = await fetchJson<OpenAiImageResponse>(`${trimSlash(cfg.baseUrl)}/images/generations`, {
        method: 'POST',
        signal,
        timeoutMs: 600_000,
        headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
        body: JSON.stringify({ model: cfg.model, prompt, size, n: 1, ...(gpt ? { quality: 'medium' } : {}) }),
      })
      const out = join(req.outDir, `ai_${slug(req.prompt)}_${Date.now()}.png`)
      if (!(await saveImage(r, out, signal))) return null
      const cost = imageCost(cfg.model, r.usage)
      return { path: out, kind: 'image', provider: `ai-image:${cfg.model}`, prompt, ...(cost.tokens || cost.usd != null ? { usage: cost } : {}) }
    },
  }
}

/**
 * Vẽ lại / chỉnh ảnh từ ảnh tham chiếu (OpenAI /images/edits — thumbnail «AI vẽ từ khung hình», ảnh-từ-ảnh).
 * gpt-image-2 nhận ảnh dạng data URL trong JSON `images: [{ image_url }]`. Trả đường dẫn ảnh + token đã dùng.
 */
export async function openAiImageEdit(
  cfg: { baseUrl: string; model: string },
  apiKey: string | null,
  o: { images: string[]; prompt: string; size: string; quality?: 'low' | 'medium' | 'high'; out: string; signal?: AbortSignal },
): Promise<{ path: string; tokens?: number; usd?: number }> {
  if (!o.images.length) throw new Error('Cần ít nhất 1 ảnh tham chiếu')
  if (isGptImage(cfg.model) && !validGptSize(o.size)) throw new Error(`Kích thước ${o.size} không hợp lệ với ${cfg.model} (mỗi cạnh phải chia hết cho 16)`)
  const images = await Promise.all(o.images.slice(0, 4).map(async (p) => ({ image_url: await dataUrl(p) })))
  const r = await fetchJson<OpenAiImageResponse>(`${trimSlash(cfg.baseUrl)}/images/edits`, {
    method: 'POST',
    signal: o.signal,
    timeoutMs: 600_000,
    headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
    body: JSON.stringify({ model: cfg.model, prompt: o.prompt, images, size: o.size, n: 1, ...(isGptImage(cfg.model) ? { quality: o.quality ?? 'medium' } : {}) }),
  })
  await mkdir(dirname(o.out), { recursive: true })
  if (!(await saveImage(r, o.out, o.signal))) throw new Error('API ảnh không trả về ảnh')
  return { path: o.out, ...imageCost(cfg.model, r.usage) }
}

export function commandFootage(cfg: { kind: 'image' | 'video'; command: string; args: string[]; timeoutSec: number }): FootageClient {
  return {
    id: `command:${cfg.command}`,
    source: cfg.kind === 'video' ? 'ai-video' : 'ai-image',
    supports: (k) => k === 'any' || k === cfg.kind,
    async generate(req, signal) {
      await mkdir(req.outDir, { recursive: true })
      const out = join(req.outDir, `gen_${slug(req.prompt)}_${Date.now()}.${cfg.kind === 'video' ? 'mp4' : 'png'}`)
      const vars: Record<string, string> = {
        prompt: `${req.promptEn || req.prompt}. ${req.stylePrompt}`,
        out,
        seconds: String(Math.max(1, Math.round(req.durationSec))),
        width: String(req.width),
        height: String(req.height),
        aspect: req.aspect,
      }
      // Thay biến trong TỪNG tham số (không qua shell → an toàn với ký tự đặc biệt trong prompt)
      const args = cfg.args.map((a) => a.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m))
      await new Promise<void>((resolve, reject) => {
        const child = spawn(cfg.command, args, { windowsHide: true })
        let err = ''
        child.stderr.on('data', (d: Buffer) => (err += d.toString()))
        const timer = setTimeout(() => child.kill('SIGKILL'), cfg.timeoutSec * 1000)
        signal?.addEventListener('abort', () => child.kill('SIGKILL'), { once: true })
        child.on('error', reject)
        child.on('close', (code) => {
          clearTimeout(timer)
          if (code === 0) resolve()
          else reject(new Error(`Lệnh tạo footage lỗi (${code}): ${err.slice(-400)}`))
        })
      })
      if (!existsSync(out)) return null
      return { path: out, kind: cfg.kind, provider: `command:${cfg.command}`, prompt: vars.prompt }
    },
  }
}

interface PixabayVideoHit {
  id: number
  pageURL: string
  user?: string
  duration: number
  videos: Record<'large' | 'medium' | 'small' | 'tiny', { url: string; width: number; height: number; size: number }>
}
interface PixabayImageHit {
  id: number
  pageURL: string
  user?: string
  largeImageURL?: string
  webformatURL?: string
  imageWidth?: number
  imageHeight?: number
}

/** Pixabay: tải về máy (không hotlink), ghi nguồn & tác giả theo yêu cầu của Pixabay */
export function pixabayFootage(apiKey: string): FootageClient {
  return {
    id: 'pixabay',
    source: 'stock',
    supports: () => true,
    async generate(req, signal) {
      const q = (req.promptEn || req.keywords.join(' ') || req.prompt).slice(0, 100)
      const lang = req.promptEn ? 'en' : 'vi'
      const portrait = req.aspect === '9:16'
      await mkdir(req.outDir, { recursive: true })
      if (req.kind !== 'image') {
        const r = await fetchJson<{ hits?: PixabayVideoHit[] }>(
          `https://pixabay.com/api/videos/?key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(q)}&lang=${lang}&safesearch=true&per_page=20`,
          { signal },
        )
        // video không có tham số hướng → tự lọc theo tỉ lệ khung
        const hits = (r.hits ?? []).filter((h) => {
          const v = h.videos.medium?.url ? h.videos.medium : h.videos.small
          return v?.url && (portrait ? v.height > v.width : v.width >= v.height) && h.duration >= Math.min(4, req.durationSec)
        })
        const h = hits[req.variant % Math.max(1, hits.length)]
        if (h) {
          const target = Math.max(req.width, req.height)
          const v = (['medium', 'large', 'small', 'tiny'] as const).map((k) => h.videos[k]).filter((x) => x?.url).sort((a, b) => Math.abs(Math.max(a.width, a.height) - target) - Math.abs(Math.max(b.width, b.height) - target))[0]
          const out = join(req.outDir, `pixabay_${h.id}.mp4`)
          if (!existsSync(out)) await writeFile(out, await fetchBytes(v.url, { signal }))
          return { path: out, kind: 'video', provider: 'pixabay', prompt: q, sourceUrl: h.pageURL, license: `Pixabay Content License — ${h.user ?? ''}` }
        }
        if (req.kind === 'video') return null
      }
      const r = await fetchJson<{ hits?: PixabayImageHit[] }>(
        `https://pixabay.com/api/?key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(q)}&lang=${lang}&image_type=photo&orientation=${portrait ? 'vertical' : 'horizontal'}&safesearch=true&per_page=20`,
        { signal },
      )
      const hits = r.hits ?? []
      const h = hits[req.variant % Math.max(1, hits.length)]
      const link = h?.largeImageURL ?? h?.webformatURL
      if (!h || !link) return null
      const out = join(req.outDir, `pixabay_${h.id}.jpg`)
      if (!existsSync(out)) await writeFile(out, await fetchBytes(link, { signal }))
      return { path: out, kind: 'image', provider: 'pixabay', prompt: q, sourceUrl: h.pageURL, license: `Pixabay Content License — ${h.user ?? ''}` }
    },
  }
}

interface ComfyHistory {
  [id: string]: { outputs?: Record<string, Record<string, { filename: string; subfolder?: string; type?: string }[] | unknown>>; status?: { status_str?: string; completed?: boolean } }
}

/** Thay biến {{prompt}} {{negative}} {{seed}} {{width}} {{height}} {{frames}} {{fps}} trong workflow (dạng API) */
export function fillComfyWorkflow(wf: unknown, vars: Record<string, string | number>): unknown {
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') {
      const exact = /^\{\{(\w+)\}\}$/.exec(v)
      if (exact && exact[1] in vars) return vars[exact[1]]
      return v.replace(/\{\{(\w+)\}\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m))
    }
    if (Array.isArray(v)) return v.map(walk)
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]))
    return v
  }
  return walk(wf)
}

/** ComfyUI (local): POST /prompt → chờ /history/{id} → tải /view */
export function comfyFootage(cfg: { baseUrl: string; workflowPath: string; kind: 'image' | 'video'; timeoutSec: number }): FootageClient {
  const base = trimSlash(cfg.baseUrl || 'http://127.0.0.1:8188')
  return {
    id: `comfyui:${cfg.kind}`,
    source: cfg.kind === 'video' ? 'ai-video' : 'ai-image',
    supports: (k) => k === 'any' || k === cfg.kind,
    async generate(req, signal) {
      const { readFile } = await import('node:fs/promises')
      const wf = JSON.parse(await readFile(cfg.workflowPath, 'utf8')) as unknown
      const fps = 24
      const vars = {
        prompt: `${req.promptEn || req.prompt}. ${req.stylePrompt}`,
        negative: 'text, watermark, logo, blurry, low quality, deformed',
        seed: Math.floor(Math.random() * 2 ** 31) + req.variant,
        width: req.aspect === '9:16' ? 576 : 1024,
        height: req.aspect === '9:16' ? 1024 : 576,
        frames: Math.max(17, Math.min(121, Math.round(Math.min(5, req.durationSec) * fps) + 1)),
        fps,
      }
      const sent = await fetchJson<{ prompt_id: string }>(`${base}/prompt`, {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: fillComfyWorkflow(wf, vars), client_id: 'ai-edit-studio' }),
      })
      const deadline = Date.now() + cfg.timeoutSec * 1000
      for (;;) {
        if (signal?.aborted) throw new Error('Đã huỷ')
        if (Date.now() > deadline) throw new Error('ComfyUI: quá thời gian chờ')
        await new Promise((r) => setTimeout(r, 2000))
        const h = await fetchJson<ComfyHistory>(`${base}/history/${sent.prompt_id}`, { signal })
        const entry = h[sent.prompt_id]
        if (!entry?.outputs) continue
        if (entry.status?.status_str === 'error') throw new Error('ComfyUI báo lỗi khi chạy workflow')
        const files = Object.values(entry.outputs).flatMap((o) =>
          ['videos', 'gifs', 'images'].flatMap((k) => (Array.isArray(o[k]) ? (o[k] as { filename: string; subfolder?: string; type?: string }[]) : [])),
        )
        const want = cfg.kind === 'video' ? files.find((f) => /\.(mp4|webm|mov|mkv)$/i.test(f.filename)) ?? files[0] : files.find((f) => /\.(png|jpe?g|webp)$/i.test(f.filename)) ?? files[0]
        if (!want) {
          if (entry.status?.completed) return null
          continue
        }
        const url = `${base}/view?filename=${encodeURIComponent(want.filename)}&subfolder=${encodeURIComponent(want.subfolder ?? '')}&type=${encodeURIComponent(want.type ?? 'output')}`
        await mkdir(req.outDir, { recursive: true })
        const out = join(req.outDir, `comfy_${slug(req.prompt)}_${Date.now()}${want.filename.slice(want.filename.lastIndexOf('.'))}`)
        await writeFile(out, await fetchBytes(url, { signal }))
        return { path: out, kind: /\.(png|jpe?g|webp)$/i.test(out) ? 'image' : 'video', provider: `comfyui`, prompt: String(vars.prompt) }
      }
    },
  }
}

// ───────── Replicate: video AI (Wan 2.2, Seedance, Kling, Veo…) ─────────

interface ReplicatePrediction {
  id: string
  status: 'starting' | 'processing' | 'succeeded' | 'failed' | 'canceled'
  output?: unknown
  error?: string | null
}

/** Tham số đầu vào theo từng model (tên trường lấy từ trang model trên replicate.com) */
export function replicateInput(model: string, prompt: string, aspect: '16:9' | '9:16', durationSec: number): Record<string, unknown> {
  switch (model) {
    case 'wan-video/wan-2.2-t2v-fast':
      return { prompt, aspect_ratio: aspect, resolution: '480p' }
    case 'bytedance/seedance-1-lite':
      return { prompt, aspect_ratio: aspect, duration: 5, resolution: '480p' }
    case 'kwaivgi/kling-v2.5-turbo-pro':
      return { prompt, aspect_ratio: aspect, duration: 5 }
    case 'google/veo-3.1-fast':
      return { prompt, aspect_ratio: aspect, duration: durationSec > 4 ? 6 : 4, generate_audio: false }
    default:
      return { prompt, aspect_ratio: aspect }
  }
}

const firstUrl = (o: unknown): string | null => {
  if (typeof o === 'string' && /^https?:\/\//.test(o)) return o
  if (Array.isArray(o)) for (const x of o) if (typeof x === 'string' && /^https?:\/\//.test(x)) return x
  if (o && typeof o === 'object' && 'video' in o) return firstUrl((o as { video: unknown }).video)
  return null
}

export function replicateVideoFootage(cfg: { model: string; maxPerRun: number }, token: string | null): FootageClient {
  let used = 0
  const API = 'https://api.replicate.com/v1'
  const auth = { Authorization: `Bearer ${token ?? ''}` }
  return {
    id: `replicate:${cfg.model}`,
    source: 'ai-video',
    supports: (k) => k === 'video' || k === 'any',
    async generate(req, signal) {
      if (!token) throw new Error('Chưa nhập Replicate API token')
      if (!/^[\w.-]+\/[\w.-]+$/.test(cfg.model)) throw new Error(`Tên model Replicate không hợp lệ: ${cfg.model}`)
      const prompt = `${req.promptEn || req.prompt}. ${req.stylePrompt}`.slice(0, 900)
      const out = join(req.outDir, `ai-video_${slug(req.prompt)}_${hashString(`${cfg.model}|${prompt}|${req.variant}`).toString(36)}.mp4`)
      const done = { path: out, kind: 'video' as const, provider: `replicate:${cfg.model.split('/')[1] ?? cfg.model}`, prompt, sourceUrl: `https://replicate.com/${cfg.model}` }
      // dựng lại cùng mô tả → dùng lại file đã tạo (không tính phí lần 2, không tính vào giới hạn)
      if (existsSync(out)) return done
      // giới hạn chi phí: số clip tối đa mỗi lần dựng
      if (used >= cfg.maxPerRun) return null
      used++
      let p = await fetchJson<ReplicatePrediction>(`${API}/models/${cfg.model}/predictions`, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json', Prefer: 'wait=60' },
        body: JSON.stringify({ input: replicateInput(cfg.model, prompt, req.aspect === '9:16' ? '9:16' : '16:9', req.durationSec) }),
        signal,
        timeoutMs: 90_000,
      })
      const deadline = Date.now() + 15 * 60_000
      while ((p.status === 'starting' || p.status === 'processing') && Date.now() < deadline) {
        if (signal?.aborted) throw new Error('Đã huỷ')
        await new Promise((r) => setTimeout(r, 4000))
        p = await fetchJson<ReplicatePrediction>(`${API}/predictions/${encodeURIComponent(p.id)}`, { headers: auth, signal, timeoutMs: 30_000 })
      }
      if (p.status !== 'succeeded') throw new Error(p.error || `Replicate: ${p.status === 'starting' || p.status === 'processing' ? 'quá thời gian chờ' : p.status}`)
      const url = firstUrl(p.output)
      if (!url) throw new Error('Replicate không trả về video')
      await mkdir(req.outDir, { recursive: true })
      // file kết quả bị xoá sau 1 giờ → tải về ngay (kèm token)
      await writeFile(out, await fetchBytes(url, { headers: auth, signal }))
      return done
    },
  }
}
