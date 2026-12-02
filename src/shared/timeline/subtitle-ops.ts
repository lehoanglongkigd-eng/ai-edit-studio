/** Tạo lại phụ đề của một phân cảnh sau khi sửa lời thoại / thay voice */
import { subtitleAnchorY } from '../aspect'
import type { Project, TextClip } from '../schema/project'
import { balanceLines, chunkNarration, timeChunks, type TimedWord } from '../subtitles'
import { sec } from '../time'
import { createTextClip } from './factory'
import { clipEnd, ensureTrack, sortClips } from './ops'

export function rebuildSceneSubtitles(p: Project, sceneId: string, text: string, opts: { maxCharsPerLine?: number; maxLines?: number } = {}): number {
  const scene = p.scenes.find((s) => s.id === sceneId)
  if (!scene) return 0
  scene.narration = text
  const subTrack = ensureTrack(p, 'text', 'subtitle')
  const old = subTrack.clips.filter((c): c is TextClip => c.type === 'text' && c.sceneId === sceneId)
  const template = old[0]
  subTrack.clips = subTrack.clips.filter((c) => !(c.type === 'text' && c.sceneId === sceneId))
  if (!text.trim()) return 0
  const voices = p.tracks
    .filter((t) => t.role === 'voice')
    .flatMap((t) => t.clips)
    .filter((c) => c.type === 'audio' && c.sceneId === sceneId)
  const start = voices.length ? Math.min(...voices.map((c) => c.start)) : scene.start
  const end = voices.length ? Math.max(...voices.map(clipEnd)) : scene.start + scene.duration
  const words: TimedWord[] = []
  for (const v of voices) {
    if (v.type !== 'audio' || !v.voice?.words) continue
    for (const w of v.voice.words) {
      if (w.end <= v.sourceIn || w.start >= v.sourceIn + v.duration * v.speed) continue
      words.push({ text: w.text, start: v.start + (w.start - v.sourceIn) / v.speed, end: v.start + (w.end - v.sourceIn) / v.speed })
    }
  }
  const perLine = opts.maxCharsPerLine ?? (template ? Math.round((template.style.maxWidth * p.settings.width) / (template.style.fontSize * 0.55 * Math.min(p.settings.width, p.settings.height) / 1080)) : 40)
  const lines = opts.maxLines ?? 2
  const chunks = chunkNarration(text, Math.max(10, Math.min(60, perLine)), lines)
  let n = 0
  for (const ch of timeChunks(chunks, start, end, words.length ? words : undefined)) {
    const upper = template?.style.uppercase
    const clip = createTextClip(balanceLines(upper ? ch.text.toUpperCase() : ch.text, perLine, lines), ch.start, {
      kind: 'subtitle',
      duration: Math.max(1, ch.end - ch.start),
      sceneId,
      aspectRatio: p.settings.aspectRatio,
    })
    const ws = words.filter((w) => w.start >= ch.start - 50_000 && w.start < ch.end)
    if (ws.length) clip.words = ws.map((w) => ({ text: w.text, start: Math.max(0, Math.round(w.start - ch.start)), end: Math.max(1, Math.round(w.end - ch.start)) }))
    if (template) {
      clip.style = JSON.parse(JSON.stringify(template.style)) as TextClip['style']
      clip.transform = { ...template.transform }
      if (template.animationIn) clip.animationIn = { ...template.animationIn }
      else delete clip.animationIn
      if (template.animationOut) clip.animationOut = { ...template.animationOut }
    } else {
      clip.transform.y = subtitleAnchorY(p.settings.aspectRatio, 'bottom')
      clip.animationIn = { type: 'fade', duration: sec(0.18) }
    }
    subTrack.clips.push(clip)
    n++
  }
  sortClips(subTrack)
  return n
}
