/** Nhạc: nhận bài tải từ thư viện nhạc trong app, kiểm tra bản quyền nhạc của dự án */
import type { MusicDownload } from '@shared/ipc'
import { musicSource } from '@shared/music'
import type { Asset, MusicRights, Project } from '@shared/schema/project'
import { assetFromProbe } from '@shared/timeline/factory'
import { addAsset } from '@shared/timeline/ops'
import { absPath, api, cleanError } from '../api'
import { editor } from '../store/editor'

/** Âm thanh cần kiểm tra bản quyền (bỏ giọng đọc AI) */
export const isMusicAsset = (a: Asset): boolean => a.kind === 'audio' && a.origin.type !== 'tts'

/** Nhạc dùng trên timeline đang bị gắn "có bản quyền" */
export function copyrightedInUse(p: Project): Asset[] {
  const used = new Set<string>()
  for (const t of p.tracks) if (!t.muted) for (const c of t.clips) if ('assetId' in c && c.assetId && c.type === 'audio' && !c.muted && c.volume > 0) used.add(c.assetId)
  return p.assets.filter((a) => used.has(a.id) && a.rights?.status === 'copyrighted')
}

export async function checkAssetsRights(assets: Asset[], fingerprint: boolean): Promise<{ rights: Map<string, MusicRights>; errors: string[] }> {
  const file = editor().file
  const list = assets.map((a) => ({ path: absPath(a, file), ...(a.origin.license ? { license: a.origin.license } : {}), ...(a.origin.provider ? { provider: a.origin.provider } : {}) }))
  const r = await api.music.checkRights(list, fingerprint)
  const rights = new Map<string, MusicRights>()
  assets.forEach((a, i) => r.rights[i] && rights.set(a.id, r.rights[i]))
  editor().apply('Kiểm tra bản quyền nhạc', (d) => {
    for (const a of d.assets) {
      const v = rights.get(a.id)
      if (v) a.rights = v
    }
  })
  return { rights, errors: r.errors }
}

export function markLicensed(assetId: string, note: string): void {
  editor().apply('Đánh dấu nhạc có giấy phép', (d) => {
    const a = d.assets.find((x) => x.id === assetId)
    if (a) a.rights = { status: 'licensed', basis: 'manual', note, checkedAt: new Date().toISOString() }
  })
}

/** Bài tải về từ thư viện nhạc trong app → thêm vào dự án kèm nhãn giấy phép */
export async function onMusicDownloaded(d: MusicDownload): Promise<void> {
  if (!d.isAudio) {
    editor().notify(`Đã tải ${d.path.split(/[\\/]/).pop()} (không phải file nhạc nên không thêm vào dự án).`, 'info')
    return
  }
  if (!editor().project) {
    editor().notify(`Đã tải nhạc về ${d.path} — mở dự án rồi nhập file để dùng.`, 'info')
    return
  }
  try {
    const [pr] = await api.media.probe([d.path])
    if (!pr) return
    if (d.sfx) {
      const asset = assetFromProbe(pr.path, 'audio', { ...pr.meta, hasVideo: false }, { type: 'stock', provider: d.sourceId, license: d.license, ...(d.pageUrl ? { sourceUrl: d.pageUrl } : {}), createdAt: new Date().toISOString() }, { tags: ['sfx'] })
      asset.rights = { status: 'licensed', basis: 'license', note: d.license, checkedAt: new Date().toISOString() }
      editor().apply('Thêm SFX từ thư viện', (p) => void addAsset(p, asset))
      editor().notify(`Đã thêm SFX "${asset.name}" từ ${d.sourceName} — có trong tab SFX (SFX của tôi) và tab Âm thanh.`, 'success')
      return
    }
    const src = musicSource(d.sourceId)
    const asset = assetFromProbe(pr.path, 'audio', pr.meta, {
      type: 'stock',
      provider: d.sourceId,
      ...(d.license ? { license: d.license } : {}),
      ...(d.pageUrl ? { sourceUrl: d.pageUrl } : {}),
      createdAt: new Date().toISOString(),
    })
    if (d.license) asset.rights = { status: 'licensed', basis: 'license', note: d.license, checkedAt: new Date().toISOString() }
    editor().apply('Thêm nhạc từ thư viện', (p) => void addAsset(p, asset))
    editor().notify(`Đã thêm nhạc "${asset.name}" từ ${src?.name ?? d.sourceName} vào tab Âm thanh.`, 'success')
    if (!d.license) void checkAssetsRights([asset], false).catch(() => undefined)
  } catch (e) {
    editor().notify(cleanError(e), 'error')
  }
}
