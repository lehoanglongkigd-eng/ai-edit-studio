import { EFFECT_LABEL } from './effects'
import { fontCssById } from '../fonts'
import { ASPECT_PRESETS, subtitleAnchorY } from '../aspect'
import { newId } from '../ids'
import {
  SCHEMA_VERSION,
  type AspectRatio,
  type Asset,
  type AudioClip,
  type EffectClip,
  type EffectType,
  type ImageClip,
  type Project,
  type TextClip,
  type TextKind,
  type TextStyle,
  type Track,
  type TrackRole,
  type TrackType,
  type Transform,
  type VideoClip,
} from '../schema/project'
import { sec } from '../time'

export const defaultTransform = (): Transform => ({ x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1 })

export function defaultTextStyle(kind: TextKind = 'subtitle'): TextStyle {
  if (kind === 'title') {
    return {
      fontFamily: fontCssById('montserrat'),
      fontSize: 96,
      fontWeight: 900,
      italic: false,
      color: '#FFFFFF',
      align: 'center',
      lineHeight: 1.15,
      letterSpacing: 0,
      maxWidth: 0.85,
      uppercase: false,
      stroke: { color: '#000000', width: 0 },
      shadow: { color: 'rgba(0,0,0,0.55)', blur: 18, offsetX: 0, offsetY: 4 },
    }
  }
  return {
    fontFamily: fontCssById('be-vietnam-pro'),
    fontSize: 54,
    fontWeight: 700,
    italic: false,
    color: '#FFFFFF',
    align: 'center',
    lineHeight: 1.2,
    letterSpacing: 0,
    maxWidth: 0.86,
    uppercase: false,
    stroke: { color: '#000000', width: 6 },
    shadow: { color: 'rgba(0,0,0,0.5)', blur: 8, offsetX: 0, offsetY: 3 },
  }
}

const TRACK_NAMES: Record<TrackRole, string> = {
  main: 'Video chính',
  overlay: 'Lớp phủ',
  voice: 'Voice',
  music: 'Nhạc nền',
  sfx: 'Hiệu ứng âm',
  subtitle: 'Phụ đề',
  title: 'Tiêu đề',
  effect: 'Hiệu ứng',
  sticker: 'Sticker',
}

export function createTrack(type: TrackType, role: TrackRole, name?: string): Track {
  return {
    id: newId('trk'),
    type,
    role,
    name: name ?? TRACK_NAMES[role],
    muted: false,
    hidden: false,
    locked: false,
    volume: 1,
    clips: [],
  }
}

export function createProject(opts: { name?: string; aspectRatio?: AspectRatio; fps?: number } = {}): Project {
  const ar = opts.aspectRatio ?? '16:9'
  const preset = ASPECT_PRESETS[ar]
  const now = new Date().toISOString()
  return {
    schemaVersion: SCHEMA_VERSION,
    id: newId('prj'),
    name: opts.name ?? 'Dự án mới',
    createdAt: now,
    updatedAt: now,
    settings: {
      aspectRatio: ar,
      width: preset.width,
      height: preset.height,
      fps: opts.fps ?? 30,
      sampleRate: 48000,
      background: '#000000',
      durationMode: 'auto',
    },
    scenes: [],
    assets: [],
    tracks: [createTrack('video', 'main')],
    markers: [],
  }
}

/** Thời lượng mặc định khi thả ảnh/chữ lên timeline */
export const DEFAULT_STILL_US = sec(3)

export function createVideoClip(asset: Asset, start: number, opts: Partial<VideoClip> = {}): VideoClip {
  const full = asset.meta.duration ?? DEFAULT_STILL_US
  return {
    id: newId('clip'),
    type: 'video',
    start,
    duration: Math.max(1, full - (opts.sourceIn ?? 0)),
    enabled: true,
    assetId: asset.id,
    name: asset.name,
    fit: 'cover',
    transform: defaultTransform(),
    sourceIn: 0,
    speed: 1,
    volume: 1,
    muted: false,
    ...opts,
  }
}

export function createImageClip(asset: Asset, start: number, opts: Partial<ImageClip> = {}): ImageClip {
  return {
    id: newId('clip'),
    type: 'image',
    start,
    duration: DEFAULT_STILL_US,
    enabled: true,
    assetId: asset.id,
    name: asset.name,
    fit: 'cover',
    transform: defaultTransform(),
    ...opts,
  }
}

export function createAudioClip(asset: Asset, start: number, opts: Partial<AudioClip> = {}): AudioClip {
  const full = asset.meta.duration ?? DEFAULT_STILL_US
  return {
    id: newId('clip'),
    type: 'audio',
    start,
    duration: Math.max(1, full - (opts.sourceIn ?? 0)),
    enabled: true,
    assetId: asset.id,
    name: asset.name,
    sourceIn: 0,
    speed: 1,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    ...opts,
  }
}

export function createTextClip(
  text: string,
  start: number,
  opts: Partial<TextClip> & { aspectRatio?: AspectRatio } = {},
): TextClip {
  const { aspectRatio, ...rest } = opts
  const kind = rest.kind ?? 'title'
  const y = kind === 'subtitle' ? subtitleAnchorY(aspectRatio ?? '16:9', 'bottom') : 0.5
  return {
    id: newId('clip'),
    type: 'text',
    kind,
    text,
    start,
    duration: DEFAULT_STILL_US,
    enabled: true,
    style: defaultTextStyle(kind),
    transform: { ...defaultTransform(), y },
    animationIn: { type: 'fade', duration: sec(0.25) },
    animationOut: { type: 'fade', duration: sec(0.2) },
    ...rest,
  }
}

export function createEffectClip(effect: EffectType, start: number, duration = DEFAULT_STILL_US): EffectClip {
  const names = EFFECT_LABEL
  return {
    id: newId('clip'),
    type: 'effect',
    effect,
    intensity: 1,
    start,
    duration,
    enabled: true,
    name: names[effect],
  }
}

export function assetFromProbe(
  path: string,
  kind: Asset['kind'],
  meta: Asset['meta'],
  origin: Asset['origin'] = { type: 'local' },
  extra: Partial<Asset> = {},
): Asset {
  const name = path.split(/[\\/]/).pop() ?? path
  return { id: newId('ast'), kind, path, name, meta, origin, tags: [], ...extra }
}
