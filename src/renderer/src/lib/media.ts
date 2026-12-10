/** Hook lấy thumbnail & dạng sóng (có cache) cho Media panel và Timeline */
import { useEffect, useState } from 'react'
import { mediaUrl } from '@shared/ipc'
import type { Asset } from '@shared/schema/project'
import { absPath, api, assetSrc, isDesktop } from '../api'

const thumbCache = new Map<string, Promise<string | null>>()
const waveCache = new Map<string, Promise<number[] | null>>()

export function useThumb(asset: Asset | undefined, file: string | null): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    if (!asset || asset.kind === 'audio') {
      setUrl(null)
      return
    }
    if (asset.kind === 'image' || !isDesktop) {
      setUrl(asset.kind === 'image' ? assetSrc(asset, file) : null)
      return
    }
    const p = absPath(asset, file)
    let pr = thumbCache.get(p)
    if (!pr) {
      pr = api.media.thumbnail(p).then((x) => (x ? mediaUrl(x) : null))
      thumbCache.set(p, pr)
    }
    void pr.then((u) => alive && setUrl(u))
    return () => {
      alive = false
    }
  }, [asset, file])
  return url
}

export function useWaveform(asset: Asset | undefined, file: string | null): number[] | null {
  const [peaks, setPeaks] = useState<number[] | null>(null)
  useEffect(() => {
    let alive = true
    if (!asset || !(asset.kind === 'audio' || asset.meta.hasAudio) || !isDesktop) {
      setPeaks(asset ? fakePeaks(asset.id, Math.ceil(((asset.meta.duration ?? 10e6) / 1e6) * 25)) : null)
      return
    }
    const p = absPath(asset, file)
    let pr = waveCache.get(p)
    if (!pr) {
      pr = api.media.waveform(p)
      waveCache.set(p, pr)
    }
    void pr.then((x) => alive && setPeaks(x))
    return () => {
      alive = false
    }
  }, [asset, file])
  return peaks
}

function fakePeaks(seed: string, n: number): number[] {
  let h = 0
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  const out: number[] = []
  for (let i = 0; i < Math.min(n, 20000); i++) {
    h = (h * 1103515245 + 12345) >>> 0
    out.push(0.25 + 0.6 * Math.abs(Math.sin(i / 7)) * ((h % 100) / 100))
  }
  return out
}

const pathThumbCache = new Map<string, Promise<string | null>>()

/** ảnh nhỏ cho một file theo đường dẫn (ảnh → chính file; video → khung đầu do app trích, có cache). Bản web → null */
export function usePathThumb(path: string | null, kind: 'video' | 'image' | 'audio'): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    if (!path || kind === 'audio' || !isDesktop) {
      setUrl(null)
      return
    }
    if (kind === 'image') {
      setUrl(mediaUrl(path))
      return
    }
    let pr = pathThumbCache.get(path)
    if (!pr) {
      pr = api.media.thumbnail(path).then((x) => (x ? mediaUrl(x) : null), () => null)
      pathThumbCache.set(path, pr)
    }
    void pr.then((u) => alive && setUrl(u))
    return () => {
      alive = false
    }
  }, [path, kind])
  return url
}
