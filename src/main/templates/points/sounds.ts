/** (0.17) CÁC CHỖ CẦN TIẾNG → hiệu ứng tiếng trong từng cảnh của EDL. Tiếng nào thì `placeSounds` chọn, ở đây chỉ lo đặt đúng cảnh (hàm thuần) */
import { isSoundFx, type Anchor, type Edl, type EdlFx, type EdlScene } from '@shared/brain/edl'
import { isTenseMood, type MusicMood } from '@shared/music-mood'
import type { PointKind } from '@shared/templates/job'
import { sfxCues, type SfxRule } from '@shared/templates/sfx-cues'
import { placeSounds, UNFIT, type SfxAmount, type SfxTone, type SoundSpot } from '@shared/templates/sfx-plan'
import type { SectionTiming } from '@shared/templates/timing'

export interface Spot extends SoundSpot {
  /** neo riêng (theo chữ trong lời đọc); bỏ trống = theo giây trong cảnh */
  anchor?: Anchor
}
export interface SoundOptions {
  seed: number
  tone: SfxTone
  amount: SfxAmount
  rules?: SfxRule[]
  /** video không có giọng đọc: nhạc to hơn nên tiếng động cũng phải to theo */
  lift?: number
}

export const soundTone = (kind: PointKind, mood: MusicMood): SfxTone => (kind === 'beauty' ? 'soft' : isTenseMood(mood) || mood === 'news' ? 'tense' : 'bright')

/** chữ có nghĩa trong lời đang nghe → chỗ đặt tiếng, đúng lúc nói tới chữ đó. `from` = giây trong file ứng với giây `start` của video */
export const saidSpots = (lineId: string, words: { t: string; s: number }[], from: number, start: number, o: Pick<SoundOptions, 'amount' | 'rules' | 'tone'>): Spot[] =>
  o.amount === 'off'
    ? []
    : sfxCues(words, { ...(o.rules ? { rules: o.rules } : {}), level: o.amount, skip: UNFIT[o.tone] }).map((c) => ({ t: start + words[c.word].s - from, role: 'mark', cue: c.kind, gain: c.gain, anchor: { at: 'line', lineId, word: c.word } }))

/** đặt tiếng vào cảnh mở đầu và cảnh thân, thay cho tiếng cũ của hai cảnh đó; tắt tiếng động thì gỡ hết, kể cả ở câu chốt */
export function addSounds(edl: Edl, t: Pick<SectionTiming, 'hook' | 'body'>, spots: Spot[], o: SoundOptions): void {
  const silent = (sc: EdlScene): EdlFx[] => sc.fx.filter((f) => !isSoundFx(f.kind))
  if (o.amount === 'off') return edl.scenes.forEach((sc) => (sc.fx = silent(sc)))
  const placed = placeSounds(spots, o)
  for (const [id, span] of [['hook', t.hook], ['body', t.body]] as const) {
    const sc = edl.scenes.find((x) => x.sceneId === id)
    if (!sc) continue
    const here = placed.filter((x) => spots[x.spot].t >= span.start - 0.001 && spots[x.spot].t < span.end - 0.001)
    sc.fx = [
      ...here.map((x): EdlFx => {
        const s = spots[x.spot]
        return { kind: x.kind, anchor: s.anchor ?? { at: 'scene', offset: Math.round(Math.max(0, s.t - span.start) * 1000) / 1000 }, gain: Math.min(2, Math.round(x.gain * (o.lift ?? 1) * 100) / 100), pick: x.pick }
      }),
      ...silent(sc),
    ]
  }
}
