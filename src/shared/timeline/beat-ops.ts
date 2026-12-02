/** Căn các điểm cắt trên track chính vào beat nhạc gần nhất (giữ tổng thời lượng) */
import { isSourcedClip, type Project } from '../schema/project'
import { frameUs } from '../time'
import { shiftKeyframes } from './keyframes'
import { clipEnd, getAsset } from './ops'

/** Beat trên timeline (µs) từ beat của file nhạc (giây) theo các clip nhạc nền */
export function beatsOnTimeline(p: Project, beatsSec: number[], assetId: string): number[] {
  const out: number[] = []
  for (const t of p.tracks) {
    if (t.role !== 'music') continue
    for (const c of t.clips) {
      if (c.type !== 'audio' || c.assetId !== assetId) continue
      for (const b of beatsSec) {
        const tl = c.start + (b * 1e6 - c.sourceIn) / c.speed
        if (tl >= c.start && tl <= clipEnd(c)) out.push(Math.round(tl))
      }
    }
  }
  return [...new Set(out)].sort((a, b) => a - b)
}

export function snapCutsToBeats(p: Project, beats: number[], toleranceUs: number): number {
  const main = p.tracks.find((t) => t.role === 'main')
  if (!main || main.locked || !beats.length) return 0
  const minDur = Math.max(1, Math.round(frameUs(p.settings.fps) * 6))
  const clips = [...main.clips].sort((a, b) => a.start - b.start)
  let n = 0
  for (let i = 0; i + 1 < clips.length; i++) {
    const A = clips[i]
    const B = clips[i + 1]
    if (Math.abs(clipEnd(A) - B.start) > 2000) continue
    const cut = B.start
    let best: number | null = null
    for (const b of beats) if (Math.abs(b - cut) <= toleranceUs && (best === null || Math.abs(b - cut) < Math.abs(best - cut))) best = b
    if (best === null || best === cut) continue
    const delta = best - cut
    if (best - A.start < minDur || clipEnd(B) - best < minDur) continue
    if (delta > 0 && isSourcedClip(A)) {
      const d = getAsset(p, A.assetId)?.meta.duration
      if (d && A.sourceIn + (A.duration + delta) * A.speed > d) continue
    }
    if (delta < 0 && isSourcedClip(B) && B.sourceIn + delta * B.speed < 0) continue
    A.duration += delta
    B.start += delta
    B.duration -= delta
    if (isSourcedClip(B)) B.sourceIn = Math.round(B.sourceIn + delta * B.speed)
    if (B.type !== 'effect' && B.keyframes) {
      const k = shiftKeyframes(B.keyframes, -delta, B.duration)
      if (k) B.keyframes = k
      else delete B.keyframes
    }
    n++
  }
  return n
}
