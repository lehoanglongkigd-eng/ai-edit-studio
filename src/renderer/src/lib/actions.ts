/** Lệnh chỉnh sửa dùng chung cho menu chuột phải, phím tắt và thanh công cụ */
import type { Asset, VisualClip } from '@shared/schema/project'
import { beatsOnTimeline, snapCutsToBeats } from '@shared/timeline/beat-ops'
import { ensureTrack, sortClips } from '@shared/timeline/ops'
import { analyzeProject, learnStyle } from '@shared/styles/learn'
import { lessonsFromEdit, mergeLessons } from '@shared/styles/lessons'
import { sec } from '@shared/time'
import { assetFromProbe } from '@shared/timeline/factory'
import { clipEnd, deleteClips, detachAudio, duplicateClip, findClip, insertFreezeFrame, replaceClipMedia, splitAtPlayhead } from '@shared/timeline/ops'
import { absPath, api, cleanError } from '../api'
import { editor } from '../store/editor'

const fail = (e: unknown): void => editor().notify(cleanError(e), 'error')

export function splitSelected(): void {
  const s = editor()
  s.apply('Tách clip', (d) => void splitAtPlayhead(d, s.playhead, s.selection))
}

export function duplicateSelected(ids = editor().selection): void {
  const created: string[] = []
  editor().apply('Nhân bản clip', (d) => {
    for (const id of ids) {
      const n = duplicateClip(d, id)
      if (n) created.push(n)
    }
  })
  if (created.length) editor().select(created)
}

export function deleteSelected(ripple: boolean, ids = editor().selection): void {
  const s = editor()
  if (!ids.length) return
  s.apply(ripple ? 'Xoá & dồn' : 'Xoá clip', (d) => deleteClips(d, ids, { magnet: s.magnet, ripple }))
  s.select([])
}

export function toggleEnabled(ids = editor().selection): void {
  editor().apply('Bật/tắt clip', (d) => {
    for (const id of ids) {
      const c = findClip(d, id)?.clip
      if (c) c.enabled = !c.enabled
    }
  })
}

export function markReviewed(ids = editor().selection): void {
  editor().apply('Đánh dấu đã xem', (d) => {
    for (const id of ids) {
      const c = findClip(d, id)?.clip
      if (c?.ai) c.ai.needsReview = false
    }
    d.markers = d.markers.filter((m) => m.kind !== 'review' || d.tracks.some((t) => t.clips.some((c) => c.ai?.needsReview && Math.abs(c.start - m.time) < 1000)))
  })
}

export function detachAudioOf(id: string): void {
  let made: string | null = null
  editor().apply('Tách âm thanh', (d) => void (made = detachAudio(d, id)))
  if (made) editor().notify('Đã tách âm thanh ra track riêng', 'success')
  else editor().notify('Clip này không có âm thanh', 'info')
}

export async function freezeFrame(id: string, durSec = 3): Promise<void> {
  const s = editor()
  const ref = s.project && findClip(s.project, id)
  if (!ref || ref.clip.type !== 'video') return
  const c = ref.clip
  const at = Math.min(Math.max(s.playhead, c.start), clipEnd(c) - 1)
  const asset = s.project!.assets.find((a) => a.id === c.assetId)
  if (!asset) return
  try {
    const srcSec = (c.sourceIn + (at - c.start) * c.speed) / 1e6
    const pr = await api.media.extractFrame(absPath(asset, s.file), srcSec, s.file)
    const frame = assetFromProbe(pr.path, 'image', pr.meta, { type: 'generated', provider: 'freeze-frame', createdAt: new Date().toISOString() })
    s.apply('Đóng băng khung', (d) => void insertFreezeFrame(d, id, at, frame, sec(durSec)))
    s.notify(`Đã chèn khung đứng ${durSec}s`, 'success')
  } catch (e) {
    fail(e)
  }
}

export async function replaceFromFile(id: string): Promise<void> {
  const files = await api.dialog.openFiles({ title: 'Chọn media thay thế', filters: [{ name: 'Media', extensions: ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'jpg', 'jpeg', 'png', 'webp', 'mp3', 'wav', 'm4a'] }] })
  if (!files[0]) return
  try {
    const [pr] = await api.media.probe(files)
    if (!pr) throw new Error('Không đọc được file')
    editor().apply('Thay media', (d) => replaceClipMedia(d, id, assetFromProbe(pr.path, pr.kind, pr.meta)))
  } catch (e) {
    fail(e)
  }
}

/** Tìm lại media bị thiếu trong một thư mục */
export async function relinkFromFolder(): Promise<void> {
  const s = editor()
  if (!s.project || !s.missing.length) return
  const folder = await api.dialog.openFolder({ title: 'Chọn thư mục chứa media bị thiếu' })
  if (!folder) return
  try {
    const wanted = s.project.assets.filter((a) => s.missing.includes(a.id)).map((a) => ({ assetId: a.id, name: a.path.split(/[\\/]/).pop() ?? a.name, sizeBytes: a.meta.sizeBytes }))
    const found = await api.media.relink(folder, wanted)
    applyRelink(found)
    const left = editor().missing.length
    s.notify(`Tìm lại được ${found.length} media${left ? ` · còn thiếu ${left}` : ''}`, found.length ? 'success' : 'info')
  } catch (e) {
    fail(e)
  }
}

export async function relinkOne(asset: Asset): Promise<void> {
  const files = await api.dialog.openFiles({ title: `Tìm lại: ${asset.name}` })
  if (files[0]) applyRelink([{ assetId: asset.id, path: files[0] }])
}

function applyRelink(found: { assetId: string; path: string }[]): void {
  if (!found.length) return
  editor().apply('Tìm lại media', (d) => {
    for (const f of found) {
      const a = d.assets.find((x) => x.id === f.assetId)
      if (a) a.path = f.path
    }
  })
  const ids = new Set(found.map((f) => f.assetId))
  editor().set('missing', editor().missing.filter((id) => !ids.has(id)))
}

// ───────── Giai đoạn 2 ─────────

const variants = new Map<string, number>()

/** Dựng lại hình ảnh một phân cảnh bằng AI (giữ clip đã chỉnh tay); gọi lại để ra phương án khác */
export async function redoSceneAction(sceneId: string): Promise<void> {
  const s = editor()
  if (!s.project) return
  const variant = (variants.get(sceneId) ?? 0) + 1
  variants.set(sceneId, variant)
  const scene = s.project.scenes.find((x) => x.id === sceneId)
  s.set('busy', `Đang dựng lại phân cảnh ${(scene?.index ?? 0) + 1}…`)
  try {
    const r = await api.ai.redoScene({
      project: s.project,
      projectFile: s.file,
      sceneId,
      styleId: s.project.style?.id ?? s.activeStyleId,
      variant,
      generateFootage: true,
    })
    editor().apply(`Dựng lại phân cảnh ${(scene?.index ?? 0) + 1}`, (d) => {
      const rm = new Set(r.removeIds)
      for (const t of d.tracks) t.clips = t.clips.filter((c) => !rm.has(c.id))
      for (const a of r.assets) if (!d.assets.some((x) => x.id === a.id)) d.assets.push(a)
      const main = d.tracks.find((t) => t.role === 'main')
      if (main) {
        main.clips.push(...(r.main as VisualClip[]))
        sortClips(main)
      }
      if (r.overlay.length) {
        const ov = ensureTrack(d, 'video', 'overlay', 'Footage bổ sung (AI)')
        ov.clips.push(...(r.overlay as VisualClip[]))
        sortClips(ov)
      }
    })
    editor().notify(`Đã dựng lại phân cảnh (phương án ${variant}) — ⌘Z để quay lại${r.warnings.length ? `\n${r.warnings[0]}` : ''}`, 'success')
  } catch (e) {
    fail(e)
  } finally {
    editor().set('busy', null)
  }
}

/** AI thị giác mô tả nội dung media chưa có mô tả */
export async function describeAllMedia(): Promise<void> {
  const s = editor()
  if (!s.project) return
  const targets = s.project.assets.filter((a) => a.kind !== 'audio' && !a.description && a.origin.type !== 'placeholder')
  if (!targets.length) return s.notify('Mọi media đã có mô tả.', 'info')
  s.set('busy', `AI thị giác đang xem ${targets.length} media…`)
  try {
    const byPath = new Map(targets.map((a) => [absPath(a, s.file), a.id]))
    const res = await api.ai.describeMedia([...byPath.keys()])
    editor().apply('Mô tả media bằng AI', (d) => {
      for (const r of res) {
        const a = d.assets.find((x) => x.id === byPath.get(r.path))
        if (!a) continue
        a.description = r.description
        a.tags = [...new Set([...a.tags, ...r.tags])].slice(0, 16)
      }
    })
    editor().notify(`AI đã mô tả ${res.length}/${targets.length} media — dùng để khớp hình khi dựng`, 'success')
  } catch (e) {
    fail(e)
  } finally {
    editor().set('busy', null)
  }
}

/** Phát hiện nhịp nhạc nền → hiện beat trên thước; snap=true thì căn điểm cắt track chính theo beat */
export async function beatSyncAction(snap: boolean): Promise<void> {
  const s = editor()
  if (!s.project) return
  const mc = s.project.tracks.filter((t) => t.role === 'music').flatMap((t) => t.clips).find((c) => c.type === 'audio')
  if (!mc || mc.type !== 'audio') return s.notify('Chưa có nhạc nền trên timeline.', 'info')
  const asset = s.project.assets.find((a) => a.id === mc.assetId)
  if (!asset) return
  s.set('busy', 'Đang dò nhịp nhạc…')
  try {
    const bi = await api.media.beats(absPath(asset, s.file))
    const beats = beatsOnTimeline(editor().project!, bi.beats, asset.id)
    editor().set('beats', beats)
    if (snap) {
      let n = 0
      const tol = Math.round((60 / Math.max(60, bi.bpm)) * 1e6 * 0.5)
      editor().apply('Căn cắt theo nhịp', (d) => void (n = snapCutsToBeats(d, beats, tol)))
      editor().notify(`Nhịp ${bi.bpm} BPM — đã căn ${n} điểm cắt vào beat`, 'success')
    } else editor().notify(`Nhịp ${bi.bpm} BPM · ${beats.length} beat`, 'info')
  } catch (e) {
    fail(e)
  } finally {
    editor().set('busy', null)
  }
}

/** Học kiểu edit: thống kê dự án + (nếu có bản AI gốc) bài học few-shot & từ điển sửa lỗi */
export async function learnFromProject(): Promise<void> {
  const s = editor()
  if (!s.project) return
  const style = s.styles.find((x) => x.id === (s.project!.style?.id ?? s.activeStyleId)) ?? s.styles[0]
  const learned = learnStyle(style, analyzeProject(s.project), 'project', s.project.name)
  let next = learned.style
  const changes = [...learned.changes]
  try {
    const orig = s.file ? await api.project.aiOriginal(s.file) : null
    if (orig) {
      const m = mergeLessons(next, lessonsFromEdit(orig, s.project))
      next = m.style
      changes.push(...m.changes)
      if (m.changes.length && next.version === style.version) next.version += 1
    }
    const saved = await api.styles.save(next)
    editor().set('styles', [...editor().styles.filter((x) => x.id !== saved.id), saved])
    editor().notify(changes.length ? `Kiểu "${style.name}" đã học:\n${changes.slice(0, 5).join('\n')}` : 'Không có khác biệt đáng kể để học.', 'success')
  } catch (e) {
    fail(e)
  }
}
