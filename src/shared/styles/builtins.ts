import { newId } from '../ids'
import type { EditingStyle } from '../schema/style'
import { defaultTextStyle } from '../timeline/factory'
import { fontCssById as F } from '../fonts'

const EPOCH = '2026-01-01T00:00:00.000Z'

function base(): Omit<EditingStyle, 'id' | 'name' | 'description'> {
  return {
    version: 1,
    builtIn: true,
    updatedAt: EPOCH,
    pacing: { avgShotSec: 3.5, minShotSec: 1.5, maxShotSec: 7, cutOn: 'sentence', scenePaddingSec: 0.35, leadInSec: 0.3, tailSec: 1 },
    transitions: { betweenScenes: 'fade', withinScene: 'none', durationSec: 0.5, withinProbability: 0 },
    effects: { kenBurnsOnImages: true, kenBurnsOnVideo: false, kenBurnsStrength: 0.5, colorPreset: 'none' },
    text: {
      subtitles: {
        enabled: true,
        maxCharsPerLine: 42,
        maxLines: 2,
        position: 'bottom',
        style: defaultTextStyle('subtitle'),
        animation: 'fade',
      },
      titles: { showSceneTitles: false, durationSec: 2.5, style: defaultTextStyle('title'), animation: 'slide-up' },
    },
    audio: {
      voiceVolume: 1,
      music: { enabled: true, volume: 0.18, ducking: true, fadeInSec: 1, fadeOutSec: 2.5 },
      speakingRate: 3.2,
    },
    footage: {
      sourcePriority: ['local', 'stock', 'ai-image', 'ai-video', 'placeholder'],
      minMatchScore: 0.25,
      autoGenerate: true,
      extraBrollEverySec: 0,
      brollDurationSec: 2.5,
      preferVideo: true,
      generationStyle: 'cinematic, natural light, high detail, no text, no watermark',
      avoidReuse: true,
    },
    format: {},
    rules: [],
    learning: { learnRate: 0.3, samples: 0, history: [] },
  }
}

export const BUILTIN_STYLES: EditingStyle[] = [
  {
    ...base(),
    id: 'style_storytelling',
    name: 'Kể chuyện / Tài liệu',
    description: 'Nhịp chậm, hoà tan/mờ qua nền giữa phân cảnh, zoom chậm ảnh tĩnh, tiêu đề có chân sang trọng — hợp video YouTube 16:9.',
    transitions: { betweenScenes: 'fade', withinScene: 'none', durationSec: 0.6, withinProbability: 0, betweenPool: ['fade', 'dip', 'blur', 'zoom-out'] },
    effects: { kenBurnsOnImages: true, kenBurnsOnVideo: false, kenBurnsStrength: 0.5, colorPreset: 'none', overlays: [{ effect: 'vignette', intensity: 0.3 }] },
    text: {
      subtitles: { ...base().text.subtitles, style: { ...defaultTextStyle('subtitle'), fontWeight: 600 } },
      titles: { ...base().text.titles, style: { ...defaultTextStyle('title'), fontFamily: F('playfair-display'), fontWeight: 700 } },
    },
    format: { preferredAspect: '16:9' },
    rules: [
      'Ưu tiên cảnh rộng, giàu không khí ở đầu mỗi phân cảnh; cảnh cận cho chi tiết.',
      'Không dùng chuyển cảnh trượt; giữ cảm giác điềm tĩnh.',
    ],
  },
  {
    ...base(),
    id: 'style_fast_social',
    name: 'Nhịp nhanh mạng xã hội',
    description: 'Cắt nhanh 1,5–2,5s, chữ lớn giữa khung, chèn B-roll dày — hợp TikTok/Reels/Shorts 9:16.',
    pacing: { avgShotSec: 1.8, minShotSec: 0.8, maxShotSec: 3, cutOn: 'phrase', scenePaddingSec: 0.12, leadInSec: 0, tailSec: 0.5, beatSync: true },
    transitions: {
      betweenScenes: 'slide-left',
      withinScene: 'zoom-in',
      durationSec: 0.3,
      withinProbability: 0.3,
      betweenPool: ['whip-left', 'whip-right', 'flash', 'glitch', 'zoom-in', 'spin'],
      withinPool: ['zoom-in', 'whip-left', 'whip-right', 'flash'],
    },
    effects: { kenBurnsOnImages: true, kenBurnsOnVideo: true, kenBurnsStrength: 0.8, colorPreset: 'vivid' },
    text: {
      subtitles: {
        enabled: true,
        maxCharsPerLine: 18,
        maxLines: 2,
        position: 'middle',
        style: { ...defaultTextStyle('subtitle'), fontFamily: F('montserrat'), fontSize: 74, fontWeight: 900, uppercase: true, stroke: { color: '#000000', width: 10 }, highlight: { color: '#FFE14D' } },
        animation: 'pop',
      },
      titles: { showSceneTitles: false, durationSec: 1.5, style: { ...defaultTextStyle('title'), fontFamily: F('anton'), fontWeight: 400, uppercase: true }, animation: 'slide-up' },
    },
    audio: {
      voiceVolume: 1.1,
      music: { enabled: true, volume: 0.25, ducking: true, fadeInSec: 0.2, fadeOutSec: 1 },
      speakingRate: 3.6,
    },
    footage: { ...base().footage, minMatchScore: 0.2, extraBrollEverySec: 4, brollDurationSec: 1.5 },
    format: { preferredAspect: '9:16' },
    rules: ['Mỗi 2 giây phải có chuyển động hoặc thay đổi khung hình.', 'Từ khoá quan trọng nên được nhấn mạnh trên chữ.'],
  },
  {
    ...base(),
    id: 'style_news_explainer',
    name: 'Tin tức / Giải thích',
    description: 'Nhịp vừa, tiêu đề phân cảnh rõ ràng, phụ đề có nền, nhạc rất nhỏ — hợp nội dung thông tin.',
    pacing: { avgShotSec: 3, minShotSec: 1.5, maxShotSec: 5, cutOn: 'sentence', scenePaddingSec: 0.25, leadInSec: 0.2, tailSec: 1 },
    transitions: { betweenScenes: 'dip', withinScene: 'none', durationSec: 0.4, withinProbability: 0, betweenPool: ['dip', 'wipe-left', 'iris', 'split-h', 'slide-left'] },
    text: {
      subtitles: {
        enabled: true,
        maxCharsPerLine: 40,
        maxLines: 2,
        position: 'bottom',
        style: {
          ...defaultTextStyle('subtitle'),
          fontFamily: F('roboto'),
          fontWeight: 700,
          fontSize: 48,
          stroke: { color: '#000000', width: 0 },
          background: { color: 'rgba(0,0,0,0.65)', padding: 14, radius: 8 },
        },
        animation: 'fade',
      },
      titles: {
        showSceneTitles: true,
        durationSec: 2.5,
        style: { ...defaultTextStyle('title'), fontFamily: F('barlow-condensed'), fontWeight: 700, uppercase: true, fontSize: 76, background: { color: 'rgba(20,120,200,0.85)', padding: 18, radius: 6 } },
        animation: 'slide-up',
      },
    },
    audio: { ...base().audio, music: { enabled: true, volume: 0.1, ducking: true, fadeInSec: 1, fadeOutSec: 2 } },
  },
  {
    ...base(),
    id: 'style_vlog_talking',
    name: 'Vlog / Tự quay nói chuyện',
    description: 'Cho video bạn tự quay & nói: tách giọng, cắt lặng chặt, phụ đề karaoke nổi bật, chèn B-roll đều, chuyển cảnh nhanh vừa phải.',
    pacing: { avgShotSec: 2.6, minShotSec: 1.2, maxShotSec: 4.5, cutOn: 'phrase', scenePaddingSec: 0.15, leadInSec: 0, tailSec: 0.6 },
    transitions: {
      betweenScenes: 'zoom-in',
      withinScene: 'zoom-in',
      durationSec: 0.35,
      withinProbability: 0.25,
      betweenPool: ['zoom-in', 'whip-left', 'whip-right', 'flash', 'fade'],
      withinPool: ['zoom-in', 'whip-left', 'whip-right'],
    },
    effects: { kenBurnsOnImages: true, kenBurnsOnVideo: true, kenBurnsStrength: 0.6, colorPreset: 'vivid' },
    text: {
      subtitles: {
        enabled: true,
        maxCharsPerLine: 24,
        maxLines: 2,
        position: 'bottom',
        style: { ...defaultTextStyle('subtitle'), fontFamily: F('be-vietnam-pro'), fontSize: 66, fontWeight: 900, stroke: { color: '#000000', width: 9 }, highlight: { color: '#7CFF6B' } },
        animation: 'pop',
      },
      titles: { showSceneTitles: false, durationSec: 1.8, style: { ...defaultTextStyle('title'), fontFamily: F('lexend'), fontWeight: 900 }, animation: 'slide-up' },
    },
    audio: { voiceVolume: 1.1, music: { enabled: true, volume: 0.15, ducking: true, fadeInSec: 0.5, fadeOutSec: 1.5 }, speakingRate: 3.6, maxPauseSec: 0.45 },
    footage: { ...base().footage, minMatchScore: 0.22, extraBrollEverySec: 6, brollDurationSec: 2 },
    format: { preferredAspect: '9:16' },
    rules: ['Giữ nhịp nói tự nhiên nhưng không có khoảng lặng dài.', 'Chèn B-roll minh hoạ đúng điều người nói đang nhắc tới.'],
  },
  {
    ...base(),
    id: 'style_cinematic',
    name: 'Điện ảnh / Du lịch',
    description: 'Nhịp chậm, viền điện ảnh, hạt phim, tông ấm, chuyển cảnh mờ/nhoè; tiêu đề có chân thanh lịch — hợp phim du lịch, giới thiệu địa danh 16:9.',
    pacing: { avgShotSec: 4.2, minShotSec: 2, maxShotSec: 8, cutOn: 'sentence', scenePaddingSec: 0.5, leadInSec: 0.6, tailSec: 1.5 },
    transitions: { betweenScenes: 'dip', withinScene: 'fade', durationSec: 0.8, withinProbability: 0.35, betweenPool: ['dip', 'blur', 'fade', 'zoom-out'], withinPool: ['fade', 'blur'] },
    effects: {
      kenBurnsOnImages: true,
      kenBurnsOnVideo: true,
      kenBurnsStrength: 0.35,
      colorPreset: 'none',
      overlays: [
        { effect: 'letterbox', intensity: 0.5 },
        { effect: 'warm', intensity: 0.4 },
        { effect: 'grain', intensity: 0.3 },
        { effect: 'vignette', intensity: 0.35 },
      ],
    },
    text: {
      subtitles: { ...base().text.subtitles, style: { ...defaultTextStyle('subtitle'), fontFamily: F('lora'), fontWeight: 400, fontSize: 46, stroke: { color: '#000000', width: 0 } } },
      titles: { showSceneTitles: true, durationSec: 3, style: { ...defaultTextStyle('title'), fontFamily: F('cormorant-garamond'), fontWeight: 700, fontSize: 104, letterSpacing: 2 }, animation: 'fade' },
    },
    audio: { ...base().audio, music: { enabled: true, volume: 0.22, ducking: true, fadeInSec: 2, fadeOutSec: 3 } },
    footage: { ...base().footage, generationStyle: 'cinematic travel film, golden hour, anamorphic, shallow depth of field, no text, no watermark' },
    format: { preferredAspect: '16:9' },
    rules: ['Mở đầu bằng cảnh rộng toàn cảnh; giữ khung hình lâu để người xem cảm nhận không khí.'],
  },
]

/** Tạo kiểu edit mới từ một kiểu có sẵn */
export function duplicateStyle(src: EditingStyle, name?: string): EditingStyle {
  const copy = JSON.parse(JSON.stringify(src)) as EditingStyle
  copy.id = newId('style')
  copy.name = name ?? `${src.name} (bản sao)`
  copy.builtIn = false
  copy.version = 1
  copy.updatedAt = new Date().toISOString()
  copy.learning = { learnRate: src.learning.learnRate, samples: 0, history: [] }
  return copy
}
