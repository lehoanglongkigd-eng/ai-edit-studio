import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { runFfmpegCapture, type FfmpegBins } from '../../src/main/media/ffmpeg'

/** Sinh media giả lập bằng FFmpeg để test (không cần file thật) */
export async function makeTestMedia(bins: FfmpegBins, dir: string): Promise<Record<string, string>> {
  await mkdir(dir, { recursive: true })
  const f = (n: string): string => join(dir, n)
  const run = (args: string[]): Promise<string> => runFfmpegCapture(bins, ['-loglevel', 'error', ...args])
  await run(['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=4', '-f', 'lavfi', '-i', 'sine=frequency=500:duration=4', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', f('bien-xanh.mp4')])
  await run(['-f', 'lavfi', '-i', 'mandelbrot=s=1280x720:r=30', '-t', '6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', f('thanh-pho-dem.mp4')])
  await run(['-f', 'lavfi', '-i', 'gradients=s=1600x900:c0=0x1e3a8a:c1=0xf59e0b:x0=0:y0=0:x1=1600:y1=900:d=0.1', '-frames:v', '1', f('ca-phe-sang.png')])
  await run(['-f', 'lavfi', '-i', 'color=c=0xffffff@0.85:s=600x90,format=rgba', '-frames:v', '1', f('text.png')])
  await run(['-f', 'lavfi', '-i', 'sine=frequency=220:duration=5', '-af', 'volume=0.6', f('voice.wav')])
  await run(['-f', 'lavfi', '-i', 'sine=frequency=880:duration=3', '-af', 'volume=0.3', f('nhac-nen.mp3')])
  return {
    video: f('bien-xanh.mp4'),
    video2: f('thanh-pho-dem.mp4'),
    image: f('ca-phe-sang.png'),
    textPng: f('text.png'),
    voice: f('voice.wav'),
    music: f('nhac-nen.mp3'),
  }
}
