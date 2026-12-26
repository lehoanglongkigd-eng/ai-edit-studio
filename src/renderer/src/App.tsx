import { Clapperboard, Cpu, Download, FilePlus2, FolderOpen, Home, Save, ScrollText, Sparkles, SpellCheck, Smartphone } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { APP_NAME } from '@shared/app'
import { ASPECT_PRESETS } from '@shared/aspect'
import appLogo from './assets/app-logo.png'
import type { AppInfo, RecentProject, RecoveryItem } from '@shared/ipc'
import type { AspectRatio } from '@shared/schema/project'
import { frameUs } from '@shared/time'
import { autosaveMs } from '@shared/settings-index'
import { createProject } from '@shared/timeline/factory'
import { shortProjectPath } from '@shared/paths'
import { docLines } from '@shared/brain/script-doc'
import { newId } from '@shared/ids'
import { splitAtPlayhead } from '@shared/timeline/ops'
import { beatSyncAction, describeAllMedia, deleteSelected, duplicateSelected, learnFromProject, redoSceneAction } from './lib/actions'
import { api, cleanError, isDesktop } from './api'
import { AiHub } from './components/ai/AiHub'
import { AI_TABS } from './components/ai/AiTabs'
import { JobsButton } from './components/templates/JobsPanel'
import { TextFixDialog } from './components/TextFixDialog'
import { MediaPopups } from './components/MediaPreview'
import { watchJobs } from './store/jobs'
import { ExportDialog } from './components/ExportDialog'
import { buildTextOverlays } from './lib/overlays'
import { Inspector } from './components/Inspector'
import { Player } from './components/Player'
import { ResourcePanel } from './components/ResourcePanel'
import { ScriptPage } from './components/ScriptPage'
import { SettingsDialog } from './components/settings/SettingsDialog'
import { UpdateButton } from './components/Updates'
import { watchUpdates } from './lib/update'
import { StyleManager } from './components/StyleManager'
import { Timeline } from './components/Timeline'
import { buildDemoProject } from './demo'
import { editor, useEditor } from './store/editor'
import { scriptStore } from './store/script'
import { ensureProjectFonts, library } from './store/library'
import { hydrateStickers } from './lib/stickerInsert'
import { CommandPanel } from './components/command/CommandPanel'
import { PhoneDialog } from './components/command/PhoneDialog'
import { OutputTarget, baseOf, safeFile, useOutDir } from './components/OutputTarget'
import { useProxies } from './lib/proxy'
import { onMusicDownloaded, startMusicAutoSave } from './lib/music'

/** Hỏi trước khi bỏ thay đổi chưa lưu */
export function confirmDiscard(): boolean {
  const s = editor()
  if (!s.project || !s.dirty) return true
  return window.confirm('Dự án hiện tại có thay đổi chưa lưu. Bỏ qua các thay đổi đó?')
}

async function openProject(file?: string): Promise<void> {
  if (!confirmDiscard()) return
  try {
    const r = await api.project.open(file)
    if (!r) return
    // sticker thiếu file (vd chép dự án sang máy khác) → vẽ lại từ công thức
    if (r.missing.length && (await hydrateStickers(r.project, r.file).catch(() => 0))) {
      const fixed = new Set(r.project.assets.filter((a) => a.origin.provider === 'sticker' && a.origin.prompt).map((a) => a.id))
      r.missing = r.missing.filter((id) => !fixed.has(id))
    }
    editor().load(r.project, r.file, r.missing)
    if (r.missing.length) editor().notify(`${r.missing.length} media không tìm thấy (đã đổi chỗ/xoá?). Bấm "Tìm lại…" trên timeline.`, 'error')
    else if (r.warnings.length) editor().notify(`Mở dự án kèm ${r.warnings.length} cảnh báo:\n${r.warnings.slice(0, 3).join('\n')}`, 'info')
    void ensureProjectFonts(r.project).then((msg) => msg && editor().notify(msg, /Chưa/.test(msg) ? 'error' : 'success'))
  } catch (e) {
    editor().notify(cleanError(e), 'error')
  }
}

async function restoreRecovery(id: string): Promise<void> {
  try {
    const r = await api.project.restore(id)
    if (!r) return
    editor().load(r.project, r.file || null, r.missing, true)
    editor().notify('Đã khôi phục bản tự lưu — nhớ Lưu (⌘/Ctrl+S) để giữ lại.', 'success')
  } catch (e) {
    editor().notify(cleanError(e), 'error')
  }
}

export async function saveProject(saveAs = false): Promise<void> {
  const s = editor()
  if (!s.project) return
  try {
    const file = await api.project.save(s.project, saveAs ? null : s.file)
    if (file) {
      s.markSaved(file)
      s.notify('Đã lưu dự án', 'success')
    }
  } catch (e) {
    s.notify(cleanError(e), 'error')
  }
}

/**
 * Về trang chủ (kiểu CapCut): đóng dự án đang mở → màn tạo / mở dự án. Có thay đổi chưa lưu → hỏi Lưu / Không lưu / Huỷ
 * (Lưu mà bạn huỷ hộp chọn chỗ lưu thì ở lại). Dùng cho nút «Trang chủ» và nút đóng cửa sổ khi đang ở timeline.
 */
export async function goHome(): Promise<void> {
  const s = editor()
  if (s.project && s.dirty) {
    const c = await api.app.askSave('về trang chủ')
    if (c === 'cancel') return
    if (c === 'save') {
      await saveProject()
      if (editor().dirty) return
    } else void api.project.discardRecovery(s.project.id).catch(() => undefined)
  }
  editor().close()
  editor().set('view', 'editor')
}

function newProject(ar: AspectRatio, name = '', dir: string | null = null): void {
  if (!confirmDiscard()) return
  const p = createProject({ name: name.trim() || 'Dự án mới', aspectRatio: ar })
  // (0.9.8) nơi lưu chọn ngay lúc tạo → bấm Xuất ra đúng «<thư mục>/<tên>.mp4», Lưu dự án gợi ý cùng chỗ
  if (dir) p.settings.exportDir = dir
  editor().load(p, null)
}

function TopBar({ platform }: { platform: string }) {
  const project = useEditor((s) => s.project)
  const dirty = useEditor((s) => s.dirty)
  const apply = useEditor((s) => s.apply)
  const view = useEditor((s) => s.view)
  return (
    <div className={`topbar ${platform === 'darwin' ? 'mac' : platform === 'win32' ? 'win' : ''}`}>
      <div className="brand">
        <img className="app-logo" src={appLogo} alt="" />
        {APP_NAME}
      </div>
      <div className="no-drag" style={{ display: 'flex', gap: 2, marginLeft: 8 }}>
        <button className={project ? 'btn sm ghost home-btn' : 'icon-btn'} title="Về trang chủ — tạo / mở dự án (đóng dự án đang sửa)" onClick={() => void goHome()} disabled={!project && view !== 'script'}>
          <Home size={15} />
          {project && ' Trang chủ'}
        </button>
        <button className="icon-btn" title="Mở dự án (⌘/Ctrl+O)" onClick={() => void openProject()}>
          <FolderOpen size={16} />
        </button>
        <button className="icon-btn" title="Lưu (⌘/Ctrl+S)" onClick={() => void saveProject()} disabled={!project}>
          <Save size={16} />
        </button>
      </div>
      <span className="spacer" />
      {project && view === 'editor' && (
        <>
          <input className="title-input" value={project.name} onChange={(e) => apply('Đổi tên dự án', (d) => void (d.name = e.target.value), { key: 'name' })} />
          <span className="badge" style={{ marginLeft: 4 }}>
            {ASPECT_PRESETS[project.settings.aspectRatio].label}
          </span>
          {dirty && <span title="Chưa lưu" style={{ color: 'var(--warn)', marginLeft: 6 }}>●</span>}
        </>
      )}
      <span className="spacer" />
      {project && view === 'editor' && (
        <button className="btn sm ghost" title="Sửa hàng loạt: chữ phụ đề / tít (tìm & thay, sửa từng dòng) và kiểu chung (bật / tắt box, màu, viền, cỡ, vị trí)" onClick={() => editor().set('dialog', 'textFix')}>
          <SpellCheck size={13} /> Sửa hàng loạt
        </button>
      )}
      <JobsButton onOpenProject={(f) => void openProject(f)} />
      <UpdateButton onSave={() => saveProject()} />
      <button className="icon-btn" title="Cài đặt (AI, giọng đọc, hiệu năng…)" onClick={() => editor().openSettings()}>
        <Cpu size={16} />
      </button>
      <button
        className={`btn sm ${view === 'script' ? 'primary' : 'ghost'}`}
        title="Viết kịch bản bằng Claude, sửa bảng, tạo voice từng câu"
        onClick={() => editor().set('view', view === 'script' ? 'editor' : 'script')}
      >
        {view === 'script' ? <Clapperboard size={13} /> : <ScrollText size={13} />} {view === 'script' ? (project ? 'Về timeline' : 'Về trang chủ') : 'Kịch bản & Voice'}
      </button>
      <button className="btn sm outline" onClick={() => editor().openAi()}>
        <Sparkles size={13} /> Dựng video AI
      </button>
      <button className="btn sm primary" disabled={!project} onClick={() => editor().set('dialog', 'export')}>
        <Download size={13} /> Xuất
      </button>
    </div>
  )
}

/** thời gian sửa gần nhất: «14:05» hôm nay, «hôm qua», hoặc ngày */
function whenText(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const now = new Date()
  const day = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = Math.round((day(now) - day(d)) / 86_400_000)
  if (diff === 0) return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
  if (diff === 1) return 'hôm qua'
  return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' })
}

function Welcome({ info }: { info: AppInfo | null }) {
  const [recent, setRecent] = useState<RecentProject[]>([])
  const [recover, setRecover] = useState<RecoveryItem[]>([])
  const [newName, setNewName] = useState('')
  const [newDir, setNewDir] = useOutDir()
  const [phone, setPhone] = useState(false)
  useEffect(() => {
    void api.project.recent().then(setRecent)
    void api.project.recoveries().then(setRecover)
  }, [])
  return (
    <div className="welcome">
      <div className="welcome-inner">
        <div className="home-top">
          <h1>Hôm nay dựng video gì?</h1>
          <button className="btn" disabled={!isDesktop} onClick={() => setPhone(true)}>
            <Smartphone size={14} /> Điện thoại
          </button>
        </div>
        {phone && <PhoneDialog onClose={() => setPhone(false)} />}
        <div className="sub">Chọn source, mẫu, giọng rồi ghi yêu cầu. App dựng xong thì dự án nằm sẵn trong CapCut.</div>
        {info && <CommandPanel platform={info.platform} />}
        <h4 className="home-more">Cách khác</h4>
        <div className="big-cards two">
          <div className="big-card new-card">
            <FilePlus2 size={22} color="var(--accent)" />
            <h3>Tạo dự án mới</h3>
            <p>Dự án trống — tự thả media, cắt ghép trên timeline quen thuộc như CapCut.</p>
            <OutputTarget
              name={newName}
              onName={setNewName}
              dir={newDir}
              onDir={setNewDir}
              defaultLabel="Cạnh file dự án"
              result={newDir ? `→ ${baseOf(newDir)} / ${safeFile(newName.trim() || 'Dự án mới')}.mp4` : undefined}
            />
            <div className="aspect-picks">
              {(Object.keys(ASPECT_PRESETS) as AspectRatio[]).map((ar) => (
                <button key={ar} className="aspect-pick" onClick={() => newProject(ar, newName, newDir)}>
                  <span className={`ar-icon ${ar === '9:16' ? 'v' : 'h'}`} />
                  <b>{ASPECT_PRESETS[ar].label}</b>
                  <span>{ASPECT_PRESETS[ar].platform}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="big-card hero" onClick={() => editor().openAi()}>
            <Sparkles size={22} color="var(--accent)" />
            <h3>Dựng video AI</h3>
            <p>AI tự xem hình, nghe lời, viết chữ, chọn nhạc & SFX và dựng hoàn chỉnh — chọn cách bắt đầu:</p>
            <div className="ai-chips">
              {AI_TABS.map((t) => (
                <button
                  key={t.id}
                  className="ai-chip"
                  title={t.hint}
                  onClick={(e) => {
                    e.stopPropagation()
                    editor().openAi(t.id)
                  }}
                >
                  <t.icon size={13} /> {t.label}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
          <button className="btn" onClick={() => void openProject()}>
            <FolderOpen size={14} /> Mở dự án…
          </button>
          {!isDesktop && (
            <button className="btn outline" onClick={() => editor().load(buildDemoProject(), null)}>
              Mở dự án mẫu (xem thử trên trình duyệt)
            </button>
          )}
          <button className="btn ghost" onClick={() => editor().set('dialog', 'styles')}>
            Kiểu edit…
          </button>
        </div>
        {recover.length > 0 && (
          <div className="recent">
            <h4>Khôi phục dự án chưa lưu</h4>
            {recover.slice(0, 5).map((r) => (
              <div key={r.id} className="list-item recover">
                <FolderOpen size={14} color="var(--warn)" />
                <div style={{ minWidth: 0, flex: 1 }} onClick={() => void restoreRecovery(r.id)}>
                  <div style={{ fontWeight: 600 }}>{r.name}</div>
                  <div className="hint">Tự lưu lúc {new Date(r.savedAt).toLocaleString('vi-VN')}{r.file ? ` · ${r.file}` : ' · chưa từng lưu'}</div>
                </div>
                <button className="btn sm" onClick={() => void restoreRecovery(r.id)}>
                  Khôi phục
                </button>
                <button
                  className="btn sm ghost"
                  onClick={() => {
                    void api.project.discardRecovery(r.id)
                    setRecover(recover.filter((x) => x.id !== r.id))
                  }}
                >
                  Bỏ
                </button>
              </div>
            ))}
          </div>
        )}
        {recent.length > 0 && (
          <div className="recent">
            <h4>Gần đây</h4>
            {recent.slice(0, 6).map((r) => (
              <div key={r.file} className="list-item" title={r.file} onClick={() => void openProject(r.file)}>
                <FolderOpen size={14} color="var(--dim)" />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontWeight: 600 }}>{r.name}</div>
                  <div className="hint" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{shortProjectPath(r.file)}</div>
                </div>
                {r.updatedAt && <span className="hint recent-time">{whenText(r.updatedAt)}</span>}
              </div>
            ))}
          </div>
        )}
        {info?.rosetta && (
          <div className="callout warn" style={{ marginTop: 18 }}>
            <b>App đang chạy chậm hơn bình thường:</b> máy bạn là Apple Silicon (M1/M2/M3…) nhưng đang cài bản NSV Edit cho máy Intel, phải chạy qua Rosetta nên dựng và
            xuất chậm hơn khoảng 2 lần. Cài bản <b>mac-arm64</b> (file «AI-Edit-Studio-…-mac-arm64.dmg» ở trang phát hành) để app chạy mượt — lần cập nhật tự động tới app
            cũng tự chuyển sang bản arm64.
          </div>
        )}
        {info && isDesktop && !info.ffmpeg.ok && (
          <div className="callout warn" style={{ marginTop: 18 }}>
            Không tìm thấy FFmpeg — hãy cài FFmpeg hoặc chỉ đường dẫn trong Cài đặt → Hiệu năng để đọc media và xuất video.
          </div>
        )}
      </div>
    </div>
  )
}

function Toast() {
  const toast = useEditor((s) => s.toast)
  if (!toast) return null
  return <div className={`toast ${toast.kind}`}>{toast.text}</div>
}

function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null
  return Boolean(t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable))
}

export function App() {
  const project = useEditor((s) => s.project)
  const dialog = useEditor((s) => s.dialog)
  const view = useEditor((s) => s.view)
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [upper, setUpper] = useState<number | null>(null)
  const editorRef = useRef<HTMLDivElement>(null)
  // proxy xem trước cho video nặng (chạy nền)
  useProxies()

  // Tự lưu bản khôi phục mỗi N giây (Cài đặt → Hiệu năng, mặc định 20) khi có thay đổi
  const autosaveEvery = useEditor((s) => s.autosaveMs)
  useEffect(() => {
    void api.settings.get().then((st) => editor().set('autosaveMs', autosaveMs(st.general?.autosaveSec)), () => undefined)
  }, [])
  useEffect(() => {
    const timer = setInterval(() => {
      const s = editor()
      if (s.project && s.dirty) void api.project.autosave(s.project, s.file).catch(() => undefined)
    }, autosaveEvery)
    return () => clearInterval(timer)
  }, [autosaveEvery])
  // báo trạng thái chưa lưu cho main (hỏi khi đóng cửa sổ)
  useEffect(() => {
    let last = ''
    const unsub = useEditor.subscribe((s) => {
      const key = `${s.dirty}|${s.project?.id ?? ''}`
      if (key !== last) {
        last = key
        api.app.setDirty({ dirty: Boolean(s.project && s.dirty), projectId: s.project?.id ?? null })
      }
    })
    // (0.9.3) nhạc nền mới nhập → tự lưu vào Kho nhạc của app
    const offMusic = isDesktop ? startMusicAutoSave() : () => undefined
    // bấm nút đóng cửa sổ khi đang ở timeline → về trang chủ (main chặn thoát)
    const offHome = api.app.onGoHome(() => void goHome())
    const offClose = api.app.onSaveAndClose(() => {
      void (async () => {
        await saveProject()
        if (!editor().dirty) api.app.closeNow()
      })()
    })
    return () => {
      unsub()
      offMusic()
      offHome()
      offClose()
    }
  }, [])

  // nhạc tải từ thư viện nhạc trong app → thêm vào dự án kèm nhãn giấy phép
  useEffect(() => api.music.onDownloaded((d) => void onMusicDownloaded(d)), [])

  useEffect(() => {
    void api.app.info().then(setInfo)
    void library().load().catch(() => undefined)
    void api.styles.list().then((list) => {
      editor().set('styles', list)
      if (!list.some((s) => s.id === editor().activeStyleId) && list[0]) editor().set('activeStyleId', list[0].id)
    })
    const off = api.app.onOpenProject((f) => void openProject(f))
    const offJobs = watchJobs()
    const offUpdates = watchUpdates()
    // Móc kiểm thử tự động: chạy lệnh rồi báo tóm tắt trạng thái
    ;(window as unknown as { __aiesSmokeAction?: (a: string) => Promise<string> }).__aiesSmokeAction = async (a) => {
      const s = editor()
      if (a === 'update') {
        await api.update.check().catch(() => undefined)
        const t0 = Date.now()
        const done = (st: typeof s.update): boolean =>
          Boolean(st && (['latest', 'error', 'disabled', 'downloaded'].includes(st.state) || (st.state === 'available' && !st.autoInstall)))
        while (Date.now() - t0 < 120_000 && !done(editor().update)) await new Promise((r) => setTimeout(r, 500))
        const st = editor().update
        return JSON.stringify({ state: st?.state, current: st?.current, version: st?.version, autoInstall: st?.autoInstall, percent: st?.percent, message: st?.message, notes: st?.notes })
      }
      if (a === 'update:install') {
        await api.update.install()
        // Mac: Squirrel chép bản mới xong mới thoát app → chờ (app sẽ tự thoát giữa chừng)
        await new Promise((r) => setTimeout(r, 90_000))
        return 'quá 90 giây mà app chưa khởi động lại'
      }
      if (a.startsWith('script:')) {
        // trang Kịch bản & Voice: mở kịch bản .xlsx (trong 01_Kich-ban của dự án), tạo voice câu Voice bằng giọng máy
        const path = a.slice(7)
        const folder = path.replace(/[\\/][^\\/]*[\\/][^\\/]*$/, '')
        const sc = scriptStore()
        const r = await api.script.open(path)
        if (!r) return 'không mở được kịch bản'
        sc.setDocs(r.docs, { path: r.path, notes: '' })
        sc.set('folder', folder)
        sc.set('tts', { type: 'system', voice: 'Linh', rate: 1 })
        s.set('view', 'script')
        const lines = docLines(r.docs[0]).filter((l) => l.delivery === 'vo')
        const g = await api.voice.generate({ runId: newId('voice'), projectFolder: folder, tts: scriptStore().tts, lines: lines.map((l) => ({ text: l.text })) })
        const m = await api.voice.manifest(folder)
        sc.set('manifest', m)
        await new Promise((res) => setTimeout(res, 800))
        return JSON.stringify({ docs: r.docs.length, scenes: r.docs[0].scenes.length, voLines: lines.length, created: g.created, reused: g.reused, errors: g.errors, manifest: m.items.length, tts: m.tts })
      }
      if (!s.project) return 'không có dự án'
      if (a.startsWith('redo:')) {
        const sc = s.project.scenes[Number(a.slice(5))]
        const before = s.project.tracks.find((t) => t.role === 'main')?.clips.filter((c) => c.sceneId === sc?.id).map((c) => ('assetId' in c ? c.assetId : '')) ?? []
        if (sc) await redoSceneAction(sc.id)
        const after = editor().project!.tracks.find((t) => t.role === 'main')?.clips.filter((c) => c.sceneId === sc?.id).map((c) => ('assetId' in c ? c.assetId : '')) ?? []
        const kinds = after.map((id) => editor().project!.assets.find((x) => x.id === id)?.origin.type ?? '?')
        return `phân cảnh ${a.slice(5)}: ${before.length} clip → ${after.length} clip, khác media: ${JSON.stringify(before) !== JSON.stringify(after)}, nguồn: ${kinds.join('/')}; ${editor().toast?.text ?? ''}`
      }
      if (a === 'beats' || a === 'beats:snap') {
        await beatSyncAction(a === 'beats:snap')
        return `${editor().beats.length} beat; ${editor().toast?.text ?? ''}`
      }
      if (a === 'describe') {
        await describeAllMedia()
        return editor().toast?.text ?? ''
      }
      if (a === 'learn') {
        await learnFromProject()
        return editor().toast?.text ?? ''
      }
      if (a.startsWith('seek:')) {
        editor().setPlayhead(Number(a.slice(5)) * 1e6)
        return 'ok'
      }
      return 'không rõ lệnh'
    }
    // Móc kiểm thử tự động (smoke test): xuất dự án đang mở kèm chữ vẽ bằng canvas
    ;(window as unknown as { __aiesSmokeExport?: (out: string) => Promise<string> }).__aiesSmokeExport = async (out) => {
      const s = editor()
      if (!s.project) return 'không có dự án'
      const overlays = await buildTextOverlays(s.project)
      const r = await api.render.exportVideo({ project: s.project, projectFile: s.file, outPath: out, textOverlays: overlays, quality: 'draft', hardware: false })
      return `ok ${r.outPath} (${overlays.length} lớp chữ)`
    }
    api.app.ready()
    if (!isDesktop && new URLSearchParams(location.search).has('demo')) {
      const demo = buildDemoProject()
      // ?demo&brain: dự án mẫu như một bản dựng của bộ não 0.5 → tab AI dựng hiện báo cáo
      if (new URLSearchParams(location.search).has('brain'))
        demo.generation = { ...(demo.generation ?? { runId: 'run_demo', startedAt: new Date().toISOString(), styleId: 'demo', styleVersion: 1, providers: {}, warnings: [], stats: {} }), brain: { by: 'claude', costUsd: 0.82 } }
      editor().load(demo, null)
    }
    return () => {
      off()
      offUpdates()
      offJobs()
    }
  }, [])

  const onKey = useCallback((e: KeyboardEvent) => {
    const s = editor()
    const mod = e.metaKey || e.ctrlKey
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault()
      void saveProject(e.shiftKey)
      return
    }
    if (mod && e.key.toLowerCase() === 'o') {
      e.preventDefault()
      void openProject()
      return
    }
    if (!s.project || s.dialog || s.view !== 'editor' || isTyping(e)) return
    const fps = s.project.settings.fps
    if (e.key === ' ') {
      e.preventDefault()
      s.setPlaying(!s.playing)
    } else if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      if (e.shiftKey) s.redo()
      else s.undo()
    } else if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault()
      s.redo()
    } else if (mod && e.key.toLowerCase() === 'b') {
      e.preventDefault()
      s.apply('Tách clip', (d) => void splitAtPlayhead(d, s.playhead, s.selection))
    } else if (mod && e.key.toLowerCase() === 'd') {
      e.preventDefault()
      duplicateSelected()
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && s.selection.length) {
      e.preventDefault()
      deleteSelected(e.shiftKey)
    } else if (!mod && e.key.toLowerCase() === 'n') {
      // như CapCut: N = bật / tắt tự động gắn (dính mép)
      s.set('snapping', !s.snapping)
      s.notify(s.snapping ? 'Đã tắt tự động gắn (N)' : 'Đã bật tự động gắn (N)', 'info')
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      const step = e.shiftKey ? 1e6 : frameUs(fps)
      s.setPlaying(false)
      s.setPlayhead(s.playhead + (e.key === 'ArrowLeft' ? -step : step))
    } else if (e.key === 'Home') s.setPlayhead(0)
    else if (e.key === 'Escape') s.select([])
    else if (e.key === '=' || e.key === '+') s.setZoom(s.zoom * 1.25)
    else if (e.key === '-') s.setZoom(s.zoom / 1.25)
  }, [])
  useEffect(() => {
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onKey])

  const startResize = (e: React.PointerEvent): void => {
    const el = editorRef.current
    if (!el) return
    const top = el.getBoundingClientRect().top
    const h = el.clientHeight
    const move = (ev: PointerEvent): void => setUpper(Math.max(240, Math.min(h - 170, ev.clientY - top)))
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    e.preventDefault()
  }

  return (
    <div className="app">
      <TopBar platform={info?.platform ?? ''} />
      {view === 'script' ? (
        <ScriptPage />
      ) : project ? (
        <div className="editor" ref={editorRef} style={upper ? ({ '--upper': `${upper}px` } as React.CSSProperties) : undefined}>
          <div className="upper">
            <ResourcePanel />
            <Player />
            <Inspector />
          </div>
          <div className="row-resizer" onPointerDown={startResize} />
          <Timeline />
        </div>
      ) : (
        <Welcome info={info} />
      )}
      {dialog === 'ai' && <AiHub />}
      {dialog === 'styles' && <StyleManager />}
      {dialog === 'export' && project && <ExportDialog />}
      {dialog === 'settings' && <SettingsDialog />}
      {dialog === 'textFix' && project && <TextFixDialog />}
      <MediaPopups />
      <Toast />
    </div>
  )
}
