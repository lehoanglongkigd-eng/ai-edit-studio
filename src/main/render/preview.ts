/** Ảnh xem trước cho video đã xuất: 3 khung (20% · 50% · 80%) ghép ngang — để Claude/người dùng liếc nhanh kết quả */
import { runFfmpeg, runFfprobeJson, type FfmpegBins } from '../media/ffmpeg'

export async function videoPreview(bins: FfmpegBins, video: string, out: string, frameHeight = 480): Promise<void> {
  const meta = (await runFfprobeJson(bins, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', video])) as { format?: { duration?: string } }
  const dur = Number(meta.format?.duration ?? 0)
  if (!(dur > 0)) throw new Error('Không đọc được độ dài video.')
  const at = [0.2, 0.5, 0.8].map((f) => Math.max(0, Math.min(dur - 0.05, dur * f)).toFixed(3))
  // -ss trước -i: nhảy thẳng tới khung (không giải mã cả video)
  const inputs = at.flatMap((t) => ['-ss', t, '-i', video])
  const chains = at.map((_, i) => `[${i}:v]scale=-2:${frameHeight},setsar=1,trim=end_frame=1[f${i}]`)
  const graph = `${chains.join(';')};[f0][f1][f2]hstack=inputs=3`
  await runFfmpeg(bins, [...inputs, '-filter_complex', graph, '-frames:v', '1', '-q:v', '4', out])
}
