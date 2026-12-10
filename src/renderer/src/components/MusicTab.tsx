/**
 * TAB ÂM THANH: nguồn nhạc có giấy phép (mở trong app, đăng nhập TikTok/YouTube 1 lần), kiểm tra bản quyền nhạc
 * trong dự án, rồi danh sách âm thanh như cũ.
 */
import { ExternalLink, FolderOpen, Library, Loader2, LogIn, Pause, Play, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { MusicLibInfo } from '@shared/ipc'
import { mediaUrl } from '@shared/ipc'
import { MUSIC_SOURCES, RIGHTS_LABEL } from '@shared/music'
import { moodLabel, type LibTrack } from '@shared/music-mood'
import type { PublicSettings } from '@shared/schema/settings'
import { formatClock, sec } from '@shared/time'
import { assetFromProbe } from '@shared/timeline/factory'
import { insertMedia } from '@shared/timeline/ops'
import { api, cleanError, isDesktop } from '../api'
import { checkAssetsRights, copyrightedInUse, isMusicAsset, musicAutoSaveOn, setMusicAutoSave } from '../lib/music'
import { editor, useEditor } from '../store/editor'

/**
 * (0.9.3) KHO NHẠC CỦA APP: nhạc đã nhập (tự lưu), nhạc tải từ thư viện, bài Openverse — dùng lại ở mọi dự án.
 * Nghe thử, thêm vào timeline tại đầu phát, bỏ khỏi kho (vào Thùng rác).
 */
function MusicLibrary() {
  const [lib, setLib] = useState<MusicLibInfo | null>(null)
  const [loading, setLoading] = useState(false)
  const [open, setOpen] = useState(true)
  const [q, setQ] = useState('')
  const [auto, setAuto] = useState(musicAutoSaveOn)
  const [playing, setPlaying] = useState<string | null>(null)
  const audio = useRef<HTMLAudioElement | null>(null)
  const assetsLen = useEditor((s) => s.project?.assets.length ?? 0)
  const load = (refresh = false): void => {
    setLoading(true)
    void api.musicLib
      .list(refresh)
      .then(setLib, (e) => editor().notify(cleanError(e), 'error'))
      .finally(() => setLoading(false))
  }
  useEffect(() => {
    if (isDesktop) load()
    return () => audio.current?.pause()
  }, [])
  // vừa nhập nhạc mới (tự lưu vào kho) → làm mới danh sách sau chút
  useEffect(() => {
    if (!isDesktop || !assetsLen) return
    const t = setTimeout(() => void api.musicLib.list().then(setLib, () => undefined), 2500)
    return () => clearTimeout(t)
  }, [assetsLen])
  const tracks = useMemo(() => {
    const all = lib?.tracks ?? []
    const k = q.trim().toLowerCase()
    const list = k ? all.filter((t) => t.title.toLowerCase().includes(k) || t.path.toLowerCase().includes(k)) : all
    // nhạc đã nhập lên đầu
    const rank = (t: LibTrack): number => (/[\\/]Nhạc đã nhập[\\/]/.test(t.path) ? 0 : t.source === 'library' ? 1 : t.source === 'openverse' ? 2 : 3)
    return [...list].sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title, 'vi'))
  }, [lib, q])
  const toggle = (t: LibTrack): void => {
    if (playing === t.path) {
      audio.current?.pause()
      setPlaying(null)
      return
    }
    audio.current?.pause()
    const el = new Audio(mediaUrl(t.path))
    el.onended = () => setPlaying(null)
    audio.current = el
    void el.play().then(() => setPlaying(t.path), () => editor().notify('Không phát được file này', 'error'))
  }
  const add = async (t: LibTrack): Promise<void> => {
    try {
      const [pr] = await api.media.probe([t.path])
      if (!pr) throw new Error('Không đọc được file')
      const a = assetFromProbe(pr.path, 'audio', { ...pr.meta, hasVideo: false }, t.license ? { type: 'stock', provider: 'openverse', license: t.license.attribution } : undefined, { name: t.title })
      const at = editor().playhead
      editor().apply('Thêm nhạc từ kho', (d) => void insertMedia(d, a, at))
      editor().notify(`Đã thêm «${t.title}» tại ${formatClock(at)}`, 'success')
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    }
  }
  const remove = async (t: LibTrack): Promise<void> => {
    if (!window.confirm(`Bỏ «${t.title}» khỏi Kho nhạc của app?\nFile được chuyển vào Thùng rác (khôi phục được). Dự án đang dùng bài này vẫn giữ file gốc nếu bạn nhập từ chỗ khác.`)) return
    try {
      if (playing === t.path) audio.current?.pause()
      const ok = await api.musicLib.remove(t.path)
      if (!ok) throw new Error('Chỉ bỏ được bài nằm trong Kho nhạc của app (bài từ thư mục bạn thêm thì xoá trong Finder).')
      setLib((l) => (l ? { ...l, tracks: l.tracks.filter((x) => x.path !== t.path) } : l))
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    }
  }
  if (!isDesktop) return null
  return (
    <>
      <div className="preset-group" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <Library size={13} />
        <span style={{ flex: 1 }}>Kho nhạc của app{lib ? ` (${lib.tracks.length})` : ''}</span>
        <button className="btn sm ghost" title="Quét lại kho" disabled={loading} onClick={() => load(true)}>
          {loading ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />}
        </button>
        {lib?.folders[0] && (
          <button className="btn sm ghost" title="Mở thư mục kho nhạc" onClick={() => void api.render.reveal(lib.folders[0])}>
            <FolderOpen size={12} />
          </button>
        )}
        <button className="btn sm ghost" onClick={() => setOpen(!open)}>
          {open ? 'Thu gọn' : 'Mở rộng'}
        </button>
      </div>
      <label className="check" style={{ margin: '0 0 6px' }} title="Nhạc nền bạn nhập vào dự án (từ Finder, bảng Media, thư viện nhạc) được chép vào kho để dùng lại ở dự án khác và trong Mẫu nhanh">
        <input
          type="checkbox"
          checked={auto}
          onChange={(e) => {
            setAuto(e.target.checked)
            setMusicAutoSave(e.target.checked)
          }}
        />{' '}
        Tự lưu nhạc nền đã nhập vào kho
      </label>
      {open && (
        <div className="mlib">
          {(lib?.tracks.length ?? 0) > 6 && <input className="input" placeholder="Tìm bài…" value={q} onChange={(e) => setQ(e.target.value)} style={{ marginBottom: 6 }} />}
          {!lib && loading && <div className="hint">Đang đọc kho nhạc…</div>}
          {lib && !lib.tracks.length && <div className="hint">Kho trống — nhập nhạc nền vào dự án là app tự lưu vào đây.</div>}
          {tracks.slice(0, 80).map((t) => (
            <div key={t.path} className={`mlib-row ${playing === t.path ? 'on' : ''}`} title={`${t.path}${t.license ? `\n${t.license.attribution}` : ''}`}>
              <button className="btn sm ghost icon" title={playing === t.path ? 'Dừng' : 'Nghe thử'} onClick={() => toggle(t)}>
                {playing === t.path ? <Pause size={12} /> : <Play size={12} />}
              </button>
              <div className="mlib-name">
                <span>{t.title}</span>
                <span className="hint">
                  {formatClock(sec(t.durationSec), 0)} · {moodLabel(t.mood)}
                  {/[\\/]Nhạc đã nhập[\\/]/.test(t.path) ? ' · đã nhập' : t.source === 'openverse' ? ' · Openverse' : t.source === 'folder' ? ' · thư mục của bạn' : ''}
                </span>
              </div>
              <button className="btn sm ghost icon" title="Thêm vào timeline tại đầu phát" onClick={() => void add(t)}>
                <Plus size={13} />
              </button>
              {t.source !== 'folder' && (
                <button className="btn sm ghost icon" title="Bỏ khỏi kho (vào Thùng rác)" onClick={() => void remove(t)}>
                  <Trash2 size={12} />
                </button>
              )}
            </div>
          ))}
          {tracks.length > 80 && <div className="hint">… còn {tracks.length - 80} bài — gõ để tìm.</div>}
        </div>
      )}
    </>
  )
}

export function MusicTab({ children }: { children: ReactNode }) {
  const project = useEditor((s) => s.project)!
  const [busy, setBusy] = useState(false)
  const [settings, setSettings] = useState<PublicSettings | null>(null)
  const [useAudd, setUseAudd] = useState(false)
  const [key, setKey] = useState('')
  const [showSources, setShowSources] = useState(true)
  const music = useMemo(() => project.assets.filter(isMusicAsset), [project.assets])
  const risky = useMemo(() => copyrightedInUse(project), [project])
  const counts = useMemo(() => {
    const c = { licensed: 0, copyrighted: 0, unknown: 0, unchecked: 0 }
    for (const a of music) c[a.rights?.status ?? 'unchecked']++
    return c
  }, [music])

  useEffect(() => {
    if (isDesktop) void api.settings.get().then(setSettings, () => undefined)
  }, [])
  const hasAudd = Boolean(settings?.secrets.audd)

  const saveKey = async (): Promise<void> => {
    if (!settings || !key.trim()) return
    const { secrets: _s, ...cur } = settings
    void _s
    const next = await api.settings.update({ settings: cur, secrets: { audd: key.trim() } })
    setSettings(next)
    setKey('')
    setUseAudd(true)
  }

  const checkAll = async (): Promise<void> => {
    if (!music.length) return
    setBusy(true)
    try {
      const { rights, errors } = await checkAssetsRights(music, useAudd && hasAudd)
      const bad = [...rights.values()].filter((r) => r.status === 'copyrighted').length
      editor().notify(
        `Đã kiểm tra ${rights.size} file nhạc: ${bad ? `${bad} file có bản quyền (dễ bị tắt tiếng/chặn khi đăng)` : 'không thấy file nào có bản quyền rõ ràng'}.${errors.length ? `\n${errors.slice(0, 2).join('\n')}` : ''}`,
        bad ? 'error' : 'success',
      )
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="preset-group" style={{ marginTop: 0, display: 'flex', alignItems: 'center' }}>
        <span style={{ flex: 1 }}>Nguồn nhạc có giấy phép</span>
        <button className="btn sm ghost" onClick={() => setShowSources(!showSources)}>
          {showSources ? 'Thu gọn' : 'Mở rộng'}
        </button>
      </div>
      {showSources && (
        <div className="music-sources">
          {MUSIC_SOURCES.map((s) => (
            <div key={s.id} className="music-source" title={s.hint}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <b>{s.name}</b>
                <div className="hint">
                  {s.download ? 'Tải về tự vào dự án' : 'Nghe thử, tìm bài'}
                  {s.login ? ` · đăng nhập ${s.login}` : ''}
                </div>
              </div>
              <button className="btn sm" disabled={!isDesktop} title={`Mở ${s.name} trong app${s.login ? ' (đăng nhập 1 lần, app nhớ)' : ''}`} onClick={() => void api.music.openLibrary(s.id).catch((e) => editor().notify(cleanError(e), 'error'))}>
                <LogIn size={12} /> Mở
              </button>
              <button className="btn sm ghost" title="Mở bằng trình duyệt của máy" onClick={() => void api.music.openExternal(s.id)}>
                <ExternalLink size={12} />
              </button>
            </div>
          ))}
          <div className="hint" style={{ lineHeight: 1.5 }}>
            TikTok và YouTube Music không cho tải nhạc thương mại để dựng. Dùng YouTube Audio Library / Pixabay (tải được, có giấy phép); với nhạc TikTok thì xuất video không nhạc rồi gắn bài khi đăng trên TikTok.
          </div>
        </div>
      )}

      <div className="preset-group">Kiểm tra bản quyền</div>
      <div className="rights-box">
        <div className="rights-counts">
          <span className="badge ok">✓ {counts.licensed}</span>
          <span className="badge danger">© {counts.copyrighted}</span>
          <span className="badge">? {counts.unknown}</span>
          {counts.unchecked > 0 && <span className="hint">{counts.unchecked} chưa kiểm tra</span>}
        </div>
        {risky.length > 0 && (
          <div className="callout warn" style={{ margin: '6px 0' }}>
            <b>Nhạc có bản quyền đang dùng trên timeline:</b>
            {risky.map((a) => (
              <div key={a.id} className="hint">
                • {a.name} — {a.rights?.note}
              </div>
            ))}
          </div>
        )}
        <label className="check" style={{ margin: '4px 0' }} title="Gửi 15 giây nhạc lên AudD (audd.io) để nhận diện tên bài, ca sĩ, hãng đĩa">
          <input type="checkbox" checked={useAudd && hasAudd} disabled={!hasAudd} onChange={(e) => setUseAudd(e.target.checked)} /> Nhận diện bài hát (AudD)
        </label>
        {!hasAudd && isDesktop && (
          <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
            <input className="input" type="password" autoComplete="off" placeholder="Dán API token AudD (tuỳ chọn, audd.io)" value={key} onChange={(e) => setKey(e.target.value)} />
            <button className="btn sm" disabled={!key.trim()} onClick={() => void saveKey()}>
              Lưu
            </button>
          </div>
        )}
        <button className="btn sm primary block" disabled={busy || !music.length || !isDesktop} onClick={() => void checkAll()}>
          {busy ? <Loader2 size={13} className="spin" /> : <ShieldCheck size={13} />} Kiểm tra bản quyền {music.length} file nhạc
        </button>
        <div className="hint" style={{ marginTop: 4 }}>
          Đọc giấy phép nguồn tải, mã ISRC/hãng đĩa trong file, tên file{hasAudd ? ', nhận diện bài bằng AudD' : ''}. Kết quả là đánh giá tham khảo, không thay cho giấy phép.
        </div>
      </div>

      <MusicLibrary />

      <div className="preset-group">Âm thanh trong dự án</div>
      {children}
    </>
  )
}

export const rightsBadge = (status: keyof typeof RIGHTS_LABEL | undefined): [string, string, string] | null =>
  status === 'licensed' ? ['✓', 'ok', RIGHTS_LABEL.licensed] : status === 'copyrighted' ? ['©', 'danger', RIGHTS_LABEL.copyrighted] : status === 'unknown' ? ['?', '', RIGHTS_LABEL.unknown] : null
