/** Dự án mẫu cho chế độ xem thử trên trình duyệt (ảnh vẽ bằng canvas, không cần file thật) */
import { ASPECT_PRESETS, subtitleAnchorY } from '@shared/aspect'
import type { AspectRatio, Asset, Project } from '@shared/schema/project'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import { sec } from '@shared/time'
import { assetFromProbe, createAudioClip, createImageClip, createProject, createTextClip, createTrack } from '@shared/timeline/factory'

function card(label: string, c0: string, c1: string, w = 1600, h = 900): string {
  const cv = document.createElement('canvas')
  cv.width = w
  cv.height = h
  const ctx = cv.getContext('2d')!
  const g = ctx.createLinearGradient(0, 0, w, h)
  g.addColorStop(0, c0)
  g.addColorStop(1, c1)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, w, h)
  ctx.fillStyle = 'rgba(255,255,255,0.12)'
  for (let i = 0; i < 9; i++) {
    ctx.beginPath()
    ctx.arc((w * (i + 1)) / 10, h * (0.3 + 0.4 * ((i * 37) % 10) / 10), 40 + ((i * 53) % 90), 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.fillStyle = 'rgba(255,255,255,0.85)'
  ctx.font = `600 ${Math.round(h / 12)}px Inter, Arial, sans-serif`
  ctx.textAlign = 'center'
  ctx.fillText(label, w / 2, h / 2)
  return cv.toDataURL('image/jpeg', 0.85)
}

export function buildDemoProject(ar: AspectRatio = '16:9'): Project {
  const p = createProject({ name: 'Dự án mẫu — Biển miền Trung', aspectRatio: ar })
  const preset = ASPECT_PRESETS[ar]
  const style = BUILTIN_STYLES[0]
  const img = (name: string, a: string, b: string): Asset =>
    assetFromProbe(card(name, a, b), 'image', { width: 1600, height: 900, hasAudio: false, hasVideo: true }, { type: 'local' }, { name })
  const assets = [
    img('Biển xanh', '#0e7490', '#1e3a8a'),
    img('Thành phố đêm', '#312e81', '#be185d'),
    img('Cà phê sáng', '#78350f', '#f59e0b'),
    img('Hoàng hôn', '#7c2d12', '#fb7185'),
  ]
  assets[3].origin = { type: 'placeholder', provider: 'placeholder', prompt: 'hoàng hôn trên biển' }
  const voice = assetFromProbe('demo-voice.m4a', 'audio', { duration: sec(16), hasAudio: true, hasVideo: false }, { type: 'tts', provider: 'system-tts' }, { name: 'voice.m4a', tags: ['voice'] })
  const music = assetFromProbe('demo-music.mp3', 'audio', { duration: sec(60), hasAudio: true, hasVideo: false }, { type: 'local' }, { name: 'nhac-nen.mp3' })
  p.assets.push(...assets, voice, music)
  const narr = [
    'Chào mừng các bạn đến với hành trình khám phá biển xanh miền Trung.',
    'Khi màn đêm buông xuống, thành phố rực rỡ ánh đèn.',
    'Buổi sáng, không gì tuyệt hơn một ly cà phê bên bờ biển.',
    'Và khép lại một ngày là hoàng hôn rực đỏ trên mặt nước.',
  ]
  const durs = [4.6, 3.8, 4.2, 4.4]
  const main = p.tracks[0]
  const subs = createTrack('text', 'subtitle')
  const titles = createTrack('text', 'title')
  const vo = createTrack('audio', 'voice')
  const mu = createTrack('audio', 'music')
  let t = 0
  narr.forEach((n, i) => {
    const id = `scn_demo${i}`
    const d = sec(durs[i])
    p.scenes.push({ id, index: i, title: ['Mở đầu', 'Thành phố về đêm', 'Cà phê sáng', 'Kết'][i], narration: n, keywords: [], directives: [], start: t, duration: d, timingSource: 'tts' })
    const c = createImageClip(assets[i], t, { duration: d, sceneId: id, ai: { generated: true, confidence: i === 3 ? 0.1 : 0.82, reason: i === 3 ? 'Khung tạm — cần thay footage: "hoàng hôn trên biển"' : 'khớp từ khoá', needsReview: i === 3 } })
    c.kenBurns = i % 2 ? { fromScale: 1.2, toScale: 1, fromX: 0.4, fromY: 0.5, toX: 0.5, toY: 0.5 } : { fromScale: 1, toScale: 1.2, fromX: 0.5, fromY: 0.5, toX: 0.6, toY: 0.4 }
    if (i > 0) c.transitionIn = { type: 'fade', duration: sec(0.5) }
    main.clips.push(c)
    const sub = createTextClip(n, t + sec(0.2), { kind: 'subtitle', duration: d - sec(0.3), sceneId: id, style: structuredClone(style.text.subtitles.style) })
    sub.transform.y = subtitleAnchorY(ar, 'bottom')
    subs.clips.push(sub)
    vo.clips.push(createAudioClip(voice, t, { sourceIn: sec(durs.slice(0, i).reduce((a, b) => a + b, 0)), duration: d - sec(0.3), sceneId: id, voice: { text: n, source: 'tts', autoReflow: true } }))
    t += d
  })
  titles.clips.push(createTextClip('Biển miền Trung', sec(0.3), { kind: 'title', duration: sec(2.5) }))
  mu.clips.push(createAudioClip(music, 0, { duration: t, volume: 0.18, fadeIn: sec(1), fadeOut: sec(2) }))
  p.tracks = [main, titles, subs, vo, mu]
  p.settings.width = preset.width
  p.settings.height = preset.height
  p.markers.push({ id: 'mk_demo', time: sec(12.6), label: 'Cần xem lại: khung tạm', kind: 'review', color: '#f59e0b' })
  p.style = { id: style.id, name: style.name, version: style.version }
  return p
}
