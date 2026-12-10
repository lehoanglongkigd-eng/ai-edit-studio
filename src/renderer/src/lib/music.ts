/** Nhạc: nhận bài tải từ thư viện nhạc trong app, kiểm tra bản quyền nhạc của dự án */
import type { MusicDownload } from '@shared/ipc'
import { musicSource } from '@shared/music'
import type { Asset, MusicRights, Project } from '@shared/schema/project'
import { assetFromProbe } from '@shared/timeline/factory'
import { addAsset } from '@shared/timeline/ops'
import { absPath, api, cleanError } from '../api'
import { editor, useEditor } from '../store/editor'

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

// ───────── (0.9.3) tự lưu nhạc nền đã nhập vào Kho nhạc của app ─────────

const AUTO_KEY = 'nsv.music.autosave'
export const musicAutoSaveOn = (): boolean => {
  try {
    return localStorage.getItem(AUTO_KEY) !== '0'
  } catch {
    return true
  }
}
export function setMusicAutoSave(on: boolean): void {
  try {
    localStorage.setItem(AUTO_KEY, on ? '1' : '0')
  } catch {
    /* bỏ qua */
  }
}

/** nhạc nền người dùng tự nhập (không phải giọng đọc, SFX, tiếng tách từ video) và đủ dài để là một bài nhạc */
export const isImportedMusic = (a: Asset): boolean =>
  a.kind === 'audio' &&
  a.origin.type === 'local' &&
  !a.tags.some((t) => t === 'sfx' || t === 'voice' || t === 'detached' || t === 'recording') &&
  (a.meta.duration ?? 0) >= 20e6

/** mỗi bài chỉ lưu một lần trong phiên (khoá = đường dẫn tuyệt đối) */
const savedPaths = new Set<string>()

/**
 * Theo dõi dự án: có file nhạc nền MỚI được thêm vào (nhập từ bảng Media, kéo từ Finder, tải từ thư viện…) → chép vào
 * Kho nhạc của app (Âm thanh → Kho nhạc). Lúc mở dự án thì không lưu lại nhạc cũ của dự án.
 */
export function startMusicAutoSave(): () => void {
  let projectId: string | null = null
  let known = new Set<string>()
  let queue: string[] = []
  let timer: ReturnType<typeof setTimeout> | null = null
  const flush = (): void => {
    timer = null
    const paths = queue.filter((p) => !savedPaths.has(p))
    queue = []
    if (!paths.length || !musicAutoSaveOn()) return
    for (const p of paths) savedPaths.add(p)
    void api.musicLib.save(paths).then(
      (r) => {
        if (r.saved.length) editor().notify(`Đã lưu ${r.saved.length === 1 ? 'bài nhạc' : `${r.saved.length} bài nhạc`} vào Kho nhạc của app — dự án khác dùng lại được (Âm thanh → Kho nhạc)`, 'success')
      },
      () => {
        for (const p of paths) savedPaths.delete(p)
      },
    )
  }
  return useEditor.subscribe((s) => {
    const p = s.project
    if (!p) {
      projectId = null
      known = new Set()
      return
    }
    if (p.id !== projectId) {
      // vừa mở / tạo dự án: nhạc có sẵn coi như đã biết
      projectId = p.id
      known = new Set(p.assets.map((a) => a.id))
      return
    }
    if (p.assets.length === known.size) return
    for (const a of p.assets) {
      if (known.has(a.id)) continue
      known.add(a.id)
      if (isImportedMusic(a) && !/^(data:|https?:|blob:)/.test(a.path)) queue.push(absPath(a, s.file))
    }
    if (queue.length && !timer) timer = setTimeout(flush, 600)
  })
}
