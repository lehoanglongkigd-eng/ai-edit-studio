/** Cài đặt: Ra lệnh từ Claude (mục Chung), Kho nhạc (mục Ảnh và nhạc) */
import { Bot, Copy, FolderOpen, FolderPlus, Music2, RefreshCw, Trash2, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { ControlInfo, MusicLibInfo } from '@shared/ipc'
import { autoPickable, MOODS, moodLabel, type LibTrack, type MusicMood } from '@shared/music-mood'
import type { AppSettings } from '@shared/schema/settings'
import { blockTitle } from '@shared/settings-index'
import { api, cleanError } from '../../api'
import { editor } from '../../store/editor'
import { Field, Section, Toggle } from '../ui'
import { playFile } from '../VoicePicker'

type Edit = (fn: (x: AppSettings) => void) => void

const fmtSec = (s: number): string => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`

/** «Kết nối Claude (MCP)»: bật cổng, cài 1 chạm vào Claude Desktop, lệnh cho Claude Code */
export function ClaudeMcpSection({ s, edit }: { s: AppSettings; edit: Edit }) {
  const [info, setInfo] = useState<ControlInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const load = (): void => void api.control.info().then(setInfo, () => setInfo(null))
  useEffect(load, [])
  const enabled = info?.enabled ?? s.control?.enabled ?? true
  const run = async (fn: () => Promise<{ ok: boolean; message: string }>): Promise<void> => {
    setBusy(true)
    try {
      const r = await fn()
      editor().notify(r.message, r.ok ? 'success' : 'error')
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    } finally {
      setBusy(false)
      load()
    }
  }
  const cd = info?.claudeDesktop
  return (
    <Section title={blockTitle('mcp')}>
      <Field label="Cho phép">
        <Toggle
          checked={enabled}
          disabled={busy}
          onChange={(v) => {
            // ghi ngay (không đợi nút Lưu) và giữ trạng thái hộp Cài đặt khớp để Lưu không ghi đè
            edit((x) => void (x.control = { enabled: v }))
            setBusy(true)
            void api.control
              .setEnabled(v)
              .then(setInfo, (e) => editor().notify(cleanError(e), 'error'))
              .finally(() => setBusy(false))
          }}
          label="Claude trên máy này được gửi lệnh dựng cho app"
        />
      </Field>
      {info && (
        <div className="hint" style={{ marginTop: -2 }}>
          {info.running ? 'Đang chờ lệnh.' : enabled ? 'Đang khởi động…' : 'Đang tắt.'}
          {!info.bridgeReady && ' Bản này chưa đóng gói phần kết nối.'}
        </div>
      )}
      <Field label="Claude Desktop">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn sm primary" disabled={busy || !enabled || !info?.bridgeReady} onClick={() => void run(() => api.control.installClaudeDesktop())}>
            <Bot size={12} /> {cd?.installed ? (cd.stale ? 'Cập nhật trong Claude Desktop' : 'Cài lại vào Claude Desktop') : 'Cài vào Claude Desktop'}
          </button>
          {cd?.installed && (
            <button className="btn sm ghost" disabled={busy} onClick={() => void run(() => api.control.uninstallClaudeDesktop())}>
              Gỡ
            </button>
          )}
          <span className="hint" style={{ margin: 0 }}>
            {cd ? (cd.installed ? (cd.stale ? 'Đã cài nhưng trỏ sang bản cũ, bấm Cập nhật.' : 'Đã cài.') : 'Chưa cài.') : ''}
          </span>
        </div>
      </Field>
      <Field label="Claude Code">
        {info?.claudeCodeCommand ? (
          <div className="mcp-cmd">
            <code title={info.claudeCodeCommand}>{info.claudeCodeCommand}</code>
            <button
              className="icon-btn"
              title="Chép lệnh" aria-label="Chép lệnh"
              onClick={() =>
                void navigator.clipboard.writeText(info.claudeCodeCommand).then(
                  () => editor().notify('Đã chép lệnh. Dán vào Terminal để thêm CUKCUK vào Claude Code.', 'success'),
                  () => editor().notify('Không chép được, bạn bôi đen rồi chép tay nhé.', 'error'),
                )
              }
            >
              <Copy size={12} />
            </button>
          </div>
        ) : (
          <span className="hint" style={{ margin: 0 }}>—</span>
        )}
      </Field>
      <div className="hint">
        Cài xong thì mở lại Claude Desktop rồi nhắn kiểu: «Dựng 3 video thời sự 30 giây từ thư mục D:\Source\Bao-lu, nhạc kịch tính». Claude xem source, viết
        lời rồi gửi lệnh cho app này.
      </div>
    </Section>
  )
}

/** «Kho nhạc»: thư mục nhạc, quét lại, sửa mood từng bài, bật tìm online */
export function MusicLibrarySection({ s, edit }: { s: AppSettings; edit: Edit }) {
  const [lib, setLib] = useState<MusicLibInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [filter, setFilter] = useState<MusicMood | 'all'>('all')
  const [open, setOpen] = useState(false)
  const folders = s.musicLibrary?.folders ?? []
  const online = s.musicLibrary?.online ?? true
  const capcut = s.musicLibrary?.capcut ?? true
  const load = (refresh = false): void => {
    setBusy(true)
    void api.musicLib
      .list(refresh)
      .then(setLib, (e) => editor().notify(cleanError(e), 'error'))
      .finally(() => setBusy(false))
  }
  useEffect(() => load(false), [])
  const setLibSettings = (next: { folders?: string[]; online?: boolean; capcut?: boolean }): void =>
    edit((x) => void (x.musicLibrary = { folders: next.folders ?? x.musicLibrary?.folders ?? [], online: next.online ?? x.musicLibrary?.online ?? true, capcut: next.capcut ?? x.musicLibrary?.capcut ?? true }))
  // thư mục mới thêm chưa có trong lần quét gần nhất
  const dirty = !!lib && folders.some((f) => !lib.folders.includes(f))
  const tracks = useMemo(() => (lib?.tracks ?? []).filter((t) => filter === 'all' || t.mood === filter).sort((a, b) => a.title.localeCompare(b.title)), [lib, filter])
  const setMood = async (t: LibTrack, mood: MusicMood | null): Promise<void> => {
    try {
      await api.musicLib.setMood(t.path, mood)
      load(false)
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    }
  }
  return (
    <Section
      title={blockTitle('music')}
      right={
        <button className="btn sm ghost" disabled={busy} onClick={() => load(true)} title="Quét lại thư mục nhạc (bài mới / bài đã xoá)">
          <RefreshCw size={12} className={busy ? 'spin' : undefined} /> Quét lại
        </button>
      }
    >
      <Field label="Thư mục nhạc">
        <div className="lib-folders">
          <div className="lib-folder dim">
            <Music2 size={12} /> Kho nhạc của app
          </div>
          {folders.map((f) => (
            <div key={f} className="lib-folder">
              <FolderOpen size={12} />
              <span title={f}>{f}</span>
              <button className="icon-btn" title="Bỏ thư mục này (không xoá file)" onClick={() => setLibSettings({ folders: folders.filter((x) => x !== f) })}>
                <X size={12} />
              </button>
            </div>
          ))}
          <button
            className="btn sm"
            onClick={async () => {
              const f = await api.dialog.openFolder({ title: 'Chọn thư mục nhạc' })
              if (f && !folders.includes(f)) setLibSettings({ folders: [...folders, f] })
            }}
          >
            <FolderPlus size={12} /> Thêm thư mục
          </button>
          {dirty && <span className="hint" style={{ margin: 0 }}>Bấm Lưu rồi «Quét lại» để nạp thư mục mới.</span>}
        </div>
      </Field>
      <Field label="Kho CapCut">
        <Toggle checked={capcut} onChange={(v) => setLibSettings({ capcut: v })} label="Ưu tiên nhạc và tiếng động CapCut bạn từng dùng trên máy này. Muốn thêm bài thì cho bài đó vào một dự án CapCut rồi bấm Quét lại" />
      </Field>
      <Field label="Tìm online">
        <Toggle checked={online} onChange={(v) => setLibSettings({ online: v })} label="Thiếu bài hợp không khí thì tìm nhạc được phép dùng thương mại, tải về kho" />
      </Field>
      {lib && (
        <>
          <div className="qt-moods" style={{ marginTop: 4 }}>
            <button className={`qt-mood ${filter === 'all' ? 'on' : ''}`} onClick={() => setFilter('all')}>
              Tất cả <span>{lib.tracks.length}</span>
            </button>
            {MOODS.map((m) => (
              <button key={m.id} className={`qt-mood ${filter === m.id ? 'on' : ''}`} title={m.hint} onClick={() => setFilter(m.id)}>
                {m.label} <span>{lib.byMood[m.id] ?? 0}</span>
              </button>
            ))}
            <button className="btn sm ghost" style={{ marginLeft: 'auto' }} onClick={() => setOpen(!open)}>
              {open ? 'Ẩn danh sách' : 'Xem từng bài'}
            </button>
          </div>
          {open && (
            <div className="lib-tracks">
              {!tracks.length && <div className="hint">Chưa có bài nào{filter !== 'all' ? ` mood «${moodLabel(filter)}»` : ''}.</div>}
              {tracks.map((t) => (
                <div key={t.path} className="lib-track">
                  <button className="icon-btn" title="Nghe thử" onClick={() => playFile(t.path)}>
                    <Music2 size={12} />
                  </button>
                  <span className="lib-title" title={t.path}>
                    {t.title}
                  </span>
                  <span className="hint" style={{ margin: 0 }}>
                    {t.source === 'capcut' ? 'CapCut · ' : ''}{fmtSec(t.durationSec)} · {Math.round(t.bpm)} BPM{t.license ? ` · ${t.license.code.toUpperCase()}` : ''}
                    {!autoPickable(t) && ' · không tự chọn'}
                  </span>
                  <select className="input" style={{ width: 120, height: 26, padding: '0 6px' }} value={t.mood} title={t.manual ? 'Bạn đã gán tay' : 'App tự chấm — đổi nếu chưa đúng'} onChange={(e) => void setMood(t, e.target.value as MusicMood)}>
                    {MOODS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                  {t.manual ? (
                    <button className="icon-btn" title="Bỏ gán tay — để app tự chấm lại" onClick={() => void setMood(t, null)}>
                      <Trash2 size={11} />
                    </button>
                  ) : (
                    <span style={{ width: 22 }} />
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </Section>
  )
}
