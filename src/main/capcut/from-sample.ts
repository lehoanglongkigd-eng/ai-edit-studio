/**
 * (0.11) HỌC MẪU TỪ VIDEO (link TikTok / YouTube hoặc file) → «mẫu của tôi». Phần xem video (đo nhịp cắt, hoà tan, nhạc; Claude xem
 * chữ, chuyển cảnh, cách kể) dùng chung với «Edit theo mẫu»; ở đây chỉ đổi kết quả đó sang thang của CapCut và thứ có sẵn trong
 * kho CapCut trên máy. Không lấy nhạc, hình hay lời của video mẫu (hàm thuần).
 */
import type { CapcutLook, CapcutStyle } from '@shared/capcut-style'
import type { SampleResult } from '@shared/ipc'
import { MusicMoodSchema } from '@shared/music-mood'
import type { SampleText } from '@shared/schema/sample'
import { PX_PER_SIZE } from './draft'
import { nearTextAnimation, nearTransition, type CapcutLibrary } from './library'

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v))
const r2 = (v: number): number => Math.round(v * 100) / 100

export interface FromSampleDeps {
  library: Pick<CapcutLibrary, 'transitions' | 'textIn'>
  /** file phông giống nhất trên máy; null = để CapCut dùng phông của mẫu gốc */
  font(css: string, weight: number): string | null
}

const Y: Record<SampleText['position'], number> = { top: 0.62, middle: 0, bottom: -0.55 }

function lookOf(t: SampleText, d: FromSampleDeps): CapcutLook {
  const s = t.style
  const px = clamp(s.fontSize, 26, 130)
  const font = d.font(s.fontFamily, s.fontWeight)
  const anim = t.animIn === 'none' ? null : nearTextAnimation(d.library.textIn as CapcutLibrary['textIn'], t.animIn)
  return {
    ...(font ? { font } : {}),
    size: r2(clamp(px / PX_PER_SIZE, 5, 22)),
    color: s.color,
    ...(s.stroke && s.stroke.width > 0 ? { stroke: { color: s.stroke.color, width: r2(clamp(s.stroke.width / px, 0.01, 0.3)) } } : {}),
    ...(s.background ? { background: { color: s.background.color, radius: r2(clamp(s.background.radius / (px * 0.8), 0, 1)) } } : {}),
    upper: s.uppercase === true,
    y: r2(clamp(t.layout ? 1 - 2 * t.layout.y : Y[t.position], -0.76, 0.76)),
    ...(anim ? { anim: { id: anim.id, name: anim.name } } : {}),
  }
}

export function styleFromSample(r: Pick<SampleResult, 'style' | 'counts' | 'usedClaude' | 'about'>, d: FromSampleDeps): Omit<CapcutStyle, 'id' | 'name' | 'kind' | 'from' | 'createdAt'> {
  const p = r.style.sample
  if (!p) throw new Error('Chưa đọc được phong cách của video này. Thử video khác.')
  const n = r.counts ?? { cuts: 0, flashes: 0, sec: 0 }
  // số chuyển cảnh: theo tỉ lệ Claude nhìn thấy. Không dùng số «hoà tan» đo từ hình: giấy bay, nước bắn cũng bị đo thành hoà tan
  // (thử với video cắt thẳng ra hơn 20 lần mỗi phút). Chưa có Claude thì chỉ tính chớp sáng.
  const share = p.transitions.reduce((a, t) => a + t.share, 0)
  const soft = p.transitions.filter((t) => (r.usedClaude ? t.type !== 'none' : t.type === 'flash'))
  const seen = share > 0 ? (soft.reduce((a, t) => a + t.share, 0) / Math.max(1, share)) * n.cuts : 0
  const joins = r.usedClaude ? seen : soft.length ? n.flashes : 0
  const transitions = new Map<string, { id: string; name: string }>()
  for (const t of [...soft].sort((a, b) => b.share - a.share)) {
    const near = nearTransition(d.library.transitions as CapcutLibrary['transitions'], t.type)
    if (near) transitions.set(near.id, { id: near.id, name: near.name })
  }
  const titles = p.texts.filter((t) => t.role === 'title')
  const hook = titles.find((t) => t.timing === 'hook' || t.timing === 'video') ?? titles[0]
  const title = titles.find((t) => t.timing === 'scene') ?? titles.find((t) => t !== hook) ?? hook
  const sub = p.texts.find((t) => t.role === 'subtitle')
  const under = p.music?.present ? p.music.underVoiceDb : null
  const mood = r.usedClaude && p.music?.present ? MusicMoodSchema.safeParse(p.music.mood).data : undefined
  // chưa có Claude thì quy tắc trong kiểu edit là của mẫu nền, không phải của video này
  const guide = (r.usedClaude ? [p.summary, ...r.style.rules] : []).map((x) => x.replace(/\s+/g, ' ').trim().slice(0, 300)).filter(Boolean)
  return {
    shotSec: r2(clamp(p.pacing.medianShotSec || 2, 0.3, 10)),
    ...(p.pacing.hookShotSec ? { hookShotSec: r2(clamp(p.pacing.hookShotSec, 0.2, 10)) } : {}),
    transPerMin: n.sec > 0 ? r2((joins * 60) / n.sec) : 0,
    transitions: [...transitions.values()].slice(0, 8),
    ...(hook ? { hook: lookOf(hook, d) } : {}),
    ...(title ? { title: lookOf(title, d) } : {}),
    ...(sub ? { sub: lookOf(sub, d) } : {}),
    ...(under !== null && under !== undefined ? { musicVolume: r2(clamp(10 ** (-Math.abs(under) / 20), 0.05, 0.6)) } : {}),
    music: [],
    // (0.13) cái «chất» của mẫu: không khí nhạc, tít nằm trong hộp hay đặt thẳng lên hình
    ...(mood ? { mood } : {}),
    ...(titles.length ? { boxed: titles.some((t) => Boolean(t.kicker || t.style.background)) } : {}),
    ...(guide.length ? { guide: guide.slice(0, 12) } : {}),
    // (0.17) dạng video, tiếng động nhiều hay ít, có dán nhãn hay không
    ...(r.about?.form ? { form: r.about.form } : {}),
    ...(r.about ? { sfx: r.about.sfx } : {}),
    ...(r.about?.stickers !== undefined ? { stickers: r.about.stickers } : {}),
  }
}
