/**
 * Proxy xem trước: tìm video nặng trong dự án (4K, HEVC, ProRes, bitrate cao) → nhờ main tạo bản nhẹ 540p chạy nền.
 * Player đọc proxy khi đã sẵn sàng; xuất video luôn dùng file gốc.
 */
import { useEffect, useMemo } from 'react'
import { mediaUrl } from '@shared/ipc'
import { needsProxy } from '@shared/proxy'
import type { Asset, Project } from '@shared/schema/project'
import { absPath, api, assetSrc, isDesktop } from '../api'
import { editor, useEditor } from '../store/editor'

/**
 * Video cần proxy: video ĐANG nằm trên timeline (thư viện media chỉ hiện ảnh thu nhỏ, không phát) mà nặng
 * (hoặc mọi video khi chế độ 'all'), cộng file được bật proxy thủ công; xếp theo thứ tự xuất hiện
 * → đoạn đầu video xem mượt sớm nhất. File tắt proxy thủ công thì bỏ qua.
 */
export function proxyCandidates(p: Project, file: string | null, mode: 'auto' | 'all' | 'off' = 'auto'): { path: string; width: number; height: number }[] {
  if (mode === 'off') return []
  const firstUse = new Map<string, number>()
  for (const t of p.tracks)
    for (const c of t.clips) {
      if (c.type !== 'video') continue
      const cur = firstUse.get(c.assetId)
      if (cur === undefined || c.start < cur) firstUse.set(c.assetId, c.start)
    }
  const order = (a: Asset): number => firstUse.get(a.id) ?? Number.MAX_SAFE_INTEGER
  const assets = p.assets
    .filter((a) => a.kind === 'video' && a.proxy !== 'off' && (a.proxy === 'on' || (firstUse.has(a.id) && (mode === 'all' || needsProxy(a.kind, a.meta)))))
    .sort((a, b) => order(a) - order(b))
  const seen = new Set<string>()
  const out: { path: string; width: number; height: number }[] = []
  for (const a of assets) {
    if (/^(data:|https?:|blob:)/.test(a.path)) continue
    const path = absPath(a, file)
    if (seen.has(path)) continue
    seen.add(path)
    out.push({ path, width: a.meta.width ?? 0, height: a.meta.height ?? 0 })
  }
  return out
}

/** Gắn ở App: theo dõi media của dự án và tạo proxy nền khi bật */
export function useProxies(): void {
  const project = useEditor((s) => s.project)
  const file = useEditor((s) => s.file)
  const mode = useEditor((s) => s.proxyMode)
  const epoch = useEditor((s) => s.proxyEpoch)

  useEffect(() => {
    if (!isDesktop) return
    void api.settings.get().then((st) => editor().set('proxyMode', st.preview?.proxy ?? 'auto'), () => undefined)
    return api.media.onProxyReady((e) => {
      const s = editor()
      if (e.proxy) s.set('proxies', { ...s.proxies, [e.path]: e.proxy })
      s.set('proxyQueued', e.queued)
    })
  }, [])

  // tính lại khi media hoặc timeline đổi; chỉ gọi main khi danh sách thực sự khác
  const items = useMemo(() => (project ? proxyCandidates(project, file, mode) : []), [project?.assets, project?.tracks, file, mode])
  const key = items.map((i) => i.path).join('\n')
  useEffect(() => {
    if (!isDesktop || mode === 'off' || !items.length) {
      editor().set('proxyQueued', 0)
      return
    }
    let alive = true
    void api.media
      .proxies(items)
      .then((r) => {
        if (!alive) return
        const s = editor()
        const next = { ...s.proxies }
        let queued = 0
        for (const [p, x] of Object.entries(r)) {
          if (x) next[p] = x
          else queued++
        }
        s.set('proxies', next)
        s.set('proxyQueued', queued)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, mode, epoch])
}

/** Hàm chọn nguồn cho Player: proxy nếu có & đang bật, không thì file gốc */
export function usePreviewResolver(): (a: Asset) => string {
  const file = useEditor((s) => s.file)
  const proxies = useEditor((s) => s.proxies)
  const mode = useEditor((s) => s.proxyMode)
  const view = useEditor((s) => s.proxyView)
  return useMemo(
    () =>
      (a: Asset): string => {
        if (view && mode !== 'off' && a.kind === 'video' && a.proxy !== 'off') {
          const p = proxies[absPath(a, file)]
          if (p) return mediaUrl(p)
        }
        return assetSrc(a, file)
      },
    [file, proxies, mode, view],
  )
}
