/**
 * TAB ÂM THANH: nguồn nhạc có giấy phép (mở trong app, đăng nhập TikTok/YouTube 1 lần), kiểm tra bản quyền nhạc
 * trong dự án, rồi danh sách âm thanh như cũ.
 */
import { ExternalLink, Loader2, LogIn, ShieldCheck } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { MUSIC_SOURCES, RIGHTS_LABEL } from '@shared/music'
import type { PublicSettings } from '@shared/schema/settings'
import { api, cleanError, isDesktop } from '../api'
import { checkAssetsRights, copyrightedInUse, isMusicAsset } from '../lib/music'
import { editor, useEditor } from '../store/editor'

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

      <div className="preset-group">Âm thanh trong dự án</div>
      {children}
    </>
  )
}

export const rightsBadge = (status: keyof typeof RIGHTS_LABEL | undefined): [string, string, string] | null =>
  status === 'licensed' ? ['✓', 'ok', RIGHTS_LABEL.licensed] : status === 'copyrighted' ? ['©', 'danger', RIGHTS_LABEL.copyrighted] : status === 'unknown' ? ['?', '', RIGHTS_LABEL.unknown] : null
