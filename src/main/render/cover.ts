/** (0.17) LÀM ẢNH BÌA cho một video vừa xếp xong: xem thử các cảnh, Claude chọn khung hợp tít nhất (chưa kết nối thì app tự chấm), dán khối tít lên */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import { coverSpots, coverTitle, rankSpots, readFrame, type CoverSpot } from '@shared/cover'
import type { TextOverlay } from '@shared/ipc'
import type { Asset, Project } from '@shared/schema/project'
import { thumbTitleProject } from '@shared/thumbnail'
import { claudeClient, type UsageMeter } from '../brain/claude/client'
import { runFfmpegCapture, type FfmpegBins } from '../media/ffmpeg'
import { mapLimit } from '../media/probe'
import { stillOf } from '../media/still'
import { THUMB_CLAUDE_MODEL } from './thumbnail'

export interface CoverInput {
  project: Project
  out: string
  /** tít và nhãn của video, dùng khi video không có khối tít mở đầu */
  title: string
  kicker?: string
  /** (0.18) video không có chữ nào trên hình: bìa cũng chỉ là khung đẹp nhất */
  plain?: boolean
  /** hình các video khác trong lượt đã lấy */
  taken?: { path: string; at: number }[]
}
export interface CoverDeps {
  bins: FfmpegBins
  tmpDir: string
  path(a: Asset): string | null
  rasterize(p: Project, signal?: AbortSignal): Promise<TextOverlay[]>
  claude?: { apiKey: string; model?: string } | null
  meter?: UsageMeter
  signal?: AbortSignal
}
export interface CoverMade {
  path: string
  /** hình đã dùng */
  shot: { path: string; at: number }
  by: 'claude' | 'auto'
}

const PickSchema = z.object({ frame: z.number().int().describe('Số của khung được chọn, bắt đầu từ 1') })
/** bao nhiêu khung đưa Claude xem */
const SHOW = 6

export async function makeCover(i: CoverInput, d: CoverDeps): Promise<CoverMade> {
  const { width: W, height: H } = i.project.settings
  const src = { bins: d.bins, path: d.path, ...(d.signal ? { signal: d.signal } : {}) }
  const own = i.plain ? null : coverTitle(i.project)
  const small = H > W ? { w: 270, h: 480 } : W > H ? { w: 480, h: 270 } : { w: 360, h: 360 }
  const looks = (
    await mapLimit(coverSpots(i.project), 4, async (s) => {
      const data = await stillOf(i.project, s.sec, small, src).catch(() => null)
      return data ? { ...s, data, look: readFrame({ ...small, data }, own?.box ?? null) } : null
    })
  ).filter((x) => x !== null)
  if (d.signal?.aborted) throw new Error('Đã huỷ')
  if (!looks.length) throw new Error('không lấy được khung hình nào từ video')
  const best = rankSpots(looks, i.taken)
  await mkdir(d.tmpDir, { recursive: true })
  const dir = await mkdtemp(join(d.tmpDir, 'bia-'))
  try {
    const picked = d.claude && best.length > 1 ? await ask(best.slice(0, SHOW), i, d, dir, small).catch(() => null) : null
    if (d.signal?.aborted) throw new Error('Đã huỷ')
    const spot: CoverSpot = picked ?? best[0]
    const frame = join(dir, 'khung.png')
    if (!(await stillOf(i.project, spot.sec, { w: W, h: H }, src, frame))) throw new Error('không lấy được khung hình đã chọn')
    const title = i.plain ? null : (own?.project ?? thumbTitleProject(i.project.settings.aspectRatio, i.title, i.kicker, { width: W, height: H }))
    const pngs = (title ? await d.rasterize(title, d.signal) : []).filter((o) => o.pngBase64)
    const files = await Promise.all(
      pngs.map(async (o, k) => {
        const f = join(dir, `chu-${k}.png`)
        await writeFile(f, Buffer.from(o.pngBase64, 'base64'))
        return f
      }),
    )
    await mkdir(dirname(i.out), { recursive: true })
    await runFfmpegCapture(d.bins, ['-loglevel', 'error', '-y', '-i', frame, ...files.flatMap((f) => ['-i', f]), '-filter_complex', coverFilter(pngs), '-map', '[out]', '-frames:v', '1', '-q:v', '2', i.out], d.signal)
    return { path: i.out, shot: { path: spot.path, at: spot.at }, by: picked ? 'claude' : 'auto' }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** hình tươi và nét hơn một chút vì ngoài lưới chỉ thấy bằng đầu ngón tay, rồi dán từng khối chữ */
export function coverFilter(at: { x: number; y: number }[]): string {
  const parts = ['[0:v]eq=contrast=1.05:saturation=1.12,unsharp=5:5:0.5:5:5:0,setsar=1[b0]']
  at.forEach((o, k) => parts.push(`[b${k}][${k + 1}:v]overlay=${Math.round(o.x)}:${Math.round(o.y)}[b${k + 1}]`))
  parts.push(`[b${at.length}]format=yuvj420p[out]`)
  return parts.join(';')
}

async function ask(list: (CoverSpot & { data: Buffer })[], { title, plain }: Pick<CoverInput, 'title' | 'plain'>, d: CoverDeps, dir: string, size: { w: number; h: number }): Promise<CoverSpot | null> {
  // các khung đã đọc sẵn, chỉ việc nén lại thành ảnh nhỏ
  const raw = join(dir, 'xem.rgb')
  await writeFile(raw, Buffer.concat(list.map((x) => x.data.subarray(0, size.w * size.h * 3))))
  await runFfmpegCapture(d.bins, ['-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${size.w}x${size.h}`, '-i', raw, '-q:v', '4', join(dir, 'xem-%d.jpg')], d.signal)
  const pics = await Promise.all(list.map(async (_, k) => (await readFile(join(dir, `xem-${k + 1}.jpg`))).toString('base64')))
  const content: Anthropic.ContentBlockParam[] = pics.flatMap((data, k) => [
    { type: 'text', text: `Khung ${k + 1}` },
    { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } },
  ])
  content.push({
    type: 'text',
    text: `Chọn MỘT khung làm ảnh bìa cho video ngắn ${plain ? `chỉ có hình và nhạc, bộ cảnh «${title}». Bìa không có chữ, nên khung phải tự đẹp: bố cục gọn, ánh sáng đẹp, thấy rõ thành phẩm hoặc động tác đẹp nhất.` : `có tít «${title}». Tít sẽ được dán lên nửa dưới khung hình.`}\nƯu tiên khung nhìn một giây là hiểu video nói về gì: đúng sản phẩm hoặc đúng hành động${plain ? '' : ' trong tít'}, người có biểu cảm rõ, hình nét và sáng. Tránh khung nhắm mắt, há miệng dở, tay che sản phẩm, mờ vì đang chuyển động, nền trống, đã dày đặc chữ chèn sẵn, và mọi cảnh có máu hay người bị thương.`,
  })
  const msg = await claudeClient(d.claude!.apiKey).messages.parse(
    { model: d.claude!.model || THUMB_CLAUDE_MODEL, max_tokens: 500, output_config: { format: zodOutputFormat(PickSchema) }, messages: [{ role: 'user', content }] },
    { signal: d.signal },
  )
  d.meter?.add(msg.model, msg.usage)
  return list[(msg.parsed_output?.frame ?? 0) - 1] ?? null
}
