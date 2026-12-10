/**
 * TAB SFX: kho hiệu ứng âm thanh dựng sẵn (tạo ngay trên máy, không bản quyền), SFX của tôi (nhập / tải Pixabay),
 * tự gắn whoosh vào chỗ chuyển cảnh và pop khi sticker xuất hiện.
 */
import { ExternalLink, FolderInput, Loader2, LogIn, Play, Plus, Search, Sparkles, Square, Trash2, Wand2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { mediaUrl, type SfxFile } from '@shared/ipc'
import type { Asset } from '@shared/schema/project'
import { planLivelySfx, SFX, SFX_GROUPS, SFX_LEVEL_LABEL, SFX_SOURCES, sfxCuePoints, sfxDef, type SfxDef, type SfxLevel } from '@shared/sfx'
import { sec } from '@shared/time'
import { assetFromProbe, createAudioClip } from '@shared/timeline/factory'
import { addAsset, ensureTrack, placeClip } from '@shared/timeline/ops'
import { api, cleanError, isDesktop } from '../api'
import { editor } from '../store/editor'
import { Segmented } from './ui'

const LEVEL_KEY = 'nsv.sfx.level'
const savedLevel = (): SfxLevel => {
  try {
    const v = localStorage.getItem(LEVEL_KEY)
    return v === 'light' || v === 'lively' ? v : 'normal'
  } catch {
    return 'normal'
  }
}

const BUILTIN_LICENSE = 'SFX dựng sẵn của NSV Edit (tổng hợp trên máy) — dùng tự do, không bản quyền'

/** Asset âm thanh cho 1 file SFX (đọc thời lượng bằng probe) */
async function sfxAsset(path: string, name: string, license: string, provider: string): Promise<Asset> {
  const [pr] = await api.media.probe([path])
  if (!pr) throw new Error('Không đọc được file SFX')
  const a = assetFromProbe(pr.path, 'audio', { ...pr.meta, hasVideo: false }, { type: 'generated', provider, license, createdAt: new Date().toISOString() }, { tags: ['sfx'] })
  a.name = name
  a.rights = { status: 'licensed', basis: 'license', note: license, checkedAt: new Date().toISOString() }
  return a
}

/** Đặt SFX lên track SFX tại các mốc (µs) */
function placeSfx(asset: Asset, times: number[], label: string, volume = 1): void {
  editor().apply(label, (d) => {
    const a = addAsset(d, asset)
    const track = ensureTrack(d, 'audio', 'sfx')
    for (const t of times) placeClip(d, createAudioClip(a, Math.max(0, Math.round(t)), { volume }), track.id)
  })
}

export function SfxTab() {
  const [q, setQ] = useState('')
  const [mine, setMine] = useState<SfxFile[]>([])
  const [playing, setPlaying] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const audio = useRef<HTMLAudioElement | null>(null)
  const [level, setLevelState] = useState<SfxLevel>(savedLevel)
  const setLevel = (v: SfxLevel): void => {
    setLevelState(v)
    try {
      localStorage.setItem(LEVEL_KEY, v)
    } catch {
      /* bỏ qua */
    }
  }

  const reload = (): void => void api.sfx.listMine().then(setMine, () => undefined)
  useEffect(() => {
    reload()
    // SFX tải từ Pixabay trong app → làm mới danh sách
    return api.music.onDownloaded((d) => d.sfx && reload())
  }, [])
  useEffect(() => () => audio.current?.pause(), [])

  const list = useMemo(() => {
    const k = q.trim().toLowerCase()
    return k ? SFX.filter((s) => s.label.toLowerCase().includes(k) || s.id.includes(k) || s.group.toLowerCase().includes(k)) : SFX
  }, [q])
  const mineList = useMemo(() => {
    const k = q.trim().toLowerCase()
    return k ? mine.filter((m) => m.name.toLowerCase().includes(k)) : mine
  }, [q, mine])

  const play = (key: string, url: string): void => {
    audio.current?.pause()
    if (playing === key) {
      setPlaying(null)
      return
    }
    const a = new Audio(url)
    audio.current = a
    a.onended = () => setPlaying((p) => (p === key ? null : p))
    setPlaying(key)
    void a.play().catch(() => setPlaying(null))
  }

  const run = async (key: string, fn: () => Promise<void>): Promise<void> => {
    setBusy(key)
    try {
      await fn()
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    } finally {
      setBusy(null)
    }
  }

  const previewBuiltin = (s: SfxDef): Promise<void> => run(`p:${s.id}`, async () => play(s.id, mediaUrl(await api.sfx.ensure(s.id))))
  const addBuiltin = (s: SfxDef, times?: number[], label?: string, volume?: number): Promise<void> =>
    run(`a:${s.id}`, async () => {
      const asset = await sfxAsset(await api.sfx.ensure(s.id), `SFX · ${s.label}`, BUILTIN_LICENSE, 'nsv-sfx')
      placeSfx(asset, times ?? [editor().playhead], label ?? `Thêm SFX ${s.label}`, volume)
    })
  const addMine = (m: SfxFile): Promise<void> =>
    run(`a:${m.path}`, async () => {
      const asset = await sfxAsset(m.path, m.name, 'SFX của tôi', 'my-sfx')
      asset.rights = undefined
      asset.origin = { type: 'local', createdAt: new Date().toISOString() }
      placeSfx(asset, [editor().playhead], `Thêm SFX ${m.name}`)
    })

  const autoAdd = (kind: 'cuts' | 'stickers'): Promise<void> => {
    const p = editor().project
    if (!p) return Promise.resolve()
    let times = sfxCuePoints(p, kind, true)
    if (kind === 'cuts' && !times.length) times = sfxCuePoints(p, kind, false)
    if (!times.length) {
      editor().notify(kind === 'cuts' ? 'Track chính chưa có điểm chuyển cảnh nào.' : 'Chưa có sticker nào trên timeline.', 'info')
      return Promise.resolve()
    }
    const s = sfxDef(kind === 'cuts' ? 'whoosh' : 'pop')!
    // whoosh đặt giữa điểm cắt (âm dâng lên trước, tắt sau)
    const offset = kind === 'cuts' ? -sec(s.dur / 2) : 0
    return addBuiltin(s, times.map((t) => t + offset), kind === 'cuts' ? `Whoosh cho ${times.length} chuyển cảnh` : `Pop cho ${times.length} sticker`, kind === 'cuts' ? 0.7 : 0.8).then(() =>
      editor().notify(`Đã gắn ${kind === 'cuts' ? 'whoosh' : 'pop'} vào ${times.length} chỗ (track SFX).`, 'success'),
    )
  }

  /** (0.9.3) rải SFX cả video: chuyển cảnh (tiếng hợp kiểu chuyển cảnh, xoay vòng), chữ hiện, sticker, cao trào */
  const autoLively = (): Promise<void> =>
    run('lively', async () => {
      const p = editor().project
      if (!p) return
      const cues = planLivelySfx(p, level)
      if (!cues.length) {
        editor().notify('Không còn chỗ cần thêm SFX — chưa có điểm cắt / chữ, hoặc các chỗ đó đã có SFX.', 'info')
        return
      }
      const ids = [...new Set(cues.map((c) => c.id))]
      const assets = new Map<string, Asset>()
      for (const id of ids) {
        const def = sfxDef(id)
        if (def) assets.set(id, await sfxAsset(await api.sfx.ensure(id), `SFX · ${def.label}`, BUILTIN_LICENSE, 'nsv-sfx'))
      }
      editor().apply(`Rải ${cues.length} SFX (${SFX_LEVEL_LABEL[level]})`, (d) => {
        const track = ensureTrack(d, 'audio', 'sfx')
        for (const c of cues) {
          const src = assets.get(c.id)
          if (!src) continue
          const a = addAsset(d, src)
          placeClip(d, createAudioClip(a, Math.max(0, Math.round(c.at)), { volume: c.volume }), track.id)
        }
      })
      const names = ids.map((id) => sfxDef(id)?.label ?? id).join(', ')
      editor().notify(`Đã rải ${cues.length} SFX (${names}) lên track SFX — ⌘Z để hoàn tác.`, 'success')
    })

  const remove = async (m: SfxFile): Promise<void> => {
    if (!window.confirm(`Xoá "${m.name}" khỏi SFX của tôi? (clip đã đặt trên timeline sẽ mất file nguồn)`)) return
    await api.sfx.remove(m.path).catch((e) => editor().notify(cleanError(e), 'error'))
    reload()
  }

  const row = (key: string, label: string, meta: string, onPlay: () => void, onAdd: () => void, extra?: React.ReactNode) => (
    <div key={key} className="sfx-row" onDoubleClick={onAdd}>
      <button className={`sfx-play${playing === key ? ' on' : ''}`} title="Nghe thử" disabled={!isDesktop || busy === `p:${key}`} onClick={onPlay}>
        {playing === key ? <Square size={11} /> : <Play size={11} />}
      </button>
      <span className="sfx-name">{label}</span>
      <span className="hint">{meta}</span>
      {extra}
      <button className="btn sm ghost" title="Thêm vào timeline tại đầu phát (track SFX)" disabled={!isDesktop || busy === `a:${key}`} onClick={onAdd}>
        <Plus size={12} />
      </button>
    </div>
  )

  return (
    <>
      <div className="sfx-search">
        <Search size={13} />
        <input className="input" placeholder="Tìm SFX: whoosh, pop, ding…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      <div className="preset-group" style={{ marginTop: 0 }}>Tự gắn</div>
      <div className="sfx-auto">
        <Segmented<SfxLevel>
          value={level}
          onChange={setLevel}
          options={(['light', 'normal', 'lively'] as SfxLevel[]).map((v) => ({ value: v, label: SFX_LEVEL_LABEL[v] }))}
        />
        <button
          className="btn sm primary block"
          disabled={!isDesktop || busy !== null}
          onClick={() => void autoLively()}
          title="Tự đặt SFX cả video: tiếng chuyển cảnh hợp kiểu chuyển cảnh (zoom, glitch, vuốt…) xoay vòng nhiều tiếng, pop khi chữ / sticker hiện; Sôi động thêm riser + tiếng nện ở cao trào. Chỗ đã có SFX thì bỏ qua."
        >
          {busy === 'lively' ? <Loader2 size={12} className="spin" /> : <Sparkles size={12} />} Rải SFX cho sinh động
        </button>
        <div className="hint" style={{ margin: 0 }}>
          {level === 'light' ? 'Chỉ chỗ chuyển cảnh + cách một điểm cắt, tít chính.' : level === 'lively' ? 'Mọi điểm cắt, chữ, sticker + riser dâng lên và tiếng nện ở cao trào, to hơn.' : 'Mọi điểm cắt (nhiều tiếng khác nhau), chữ và sticker hiện ra.'}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
        <button className="btn sm outline" style={{ flex: 1 }} disabled={!isDesktop || busy !== null} onClick={() => void autoAdd('cuts')} title="Đặt whoosh ở mọi chỗ chuyển cảnh trên track chính">
          <Wand2 size={12} /> Whoosh chuyển cảnh
        </button>
        <button className="btn sm outline" style={{ flex: 1 }} disabled={!isDesktop || busy !== null} onClick={() => void autoAdd('stickers')} title="Đặt tiếng pop khi mỗi sticker xuất hiện">
          <Wand2 size={12} /> Pop cho sticker
        </button>
      </div>

      {SFX_GROUPS.map((g) => {
        const items = list.filter((s) => s.group === g)
        if (!items.length) return null
        return (
          <div key={g}>
            <div className="preset-group">{g}</div>
            {items.map((s) =>
              row(
                s.id,
                s.label,
                `${s.dur.toFixed(s.dur < 1 ? 2 : 1)}s`,
                () => void previewBuiltin(s),
                () => void addBuiltin(s),
              ),
            )}
          </div>
        )
      })}

      <div className="preset-group" style={{ display: 'flex', alignItems: 'center' }}>
        <span style={{ flex: 1 }}>SFX của tôi</span>
        <button className="btn sm ghost" disabled={!isDesktop} title="Nhập file âm thanh vào SFX của tôi" onClick={() => void api.sfx.importFiles().then((a) => a.length && (reload(), editor().notify(`Đã nhập ${a.length} SFX.`, 'success')), (e) => editor().notify(cleanError(e), 'error'))}>
          <FolderInput size={12} /> Nhập
        </button>
      </div>
      {mineList.map((m) =>
        row(
          m.path,
          m.name,
          '',
          () => play(m.path, mediaUrl(m.path)),
          () => void addMine(m),
          <button className="btn sm ghost" title="Xoá khỏi SFX của tôi" onClick={() => void remove(m)}>
            <Trash2 size={12} />
          </button>,
        ),
      )}
      {!mineList.length && <div className="hint">Chưa có. Bấm Nhập để thêm file của bạn, hoặc tải miễn phí từ Pixabay bên dưới.</div>}
      {SFX_SOURCES.map((s) => (
        <div key={s.id} className="music-source" title={s.hint} style={{ marginTop: 8 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <b>{s.name}</b>
            <div className="hint">Tải về tự vào SFX của tôi</div>
          </div>
          <button className="btn sm" disabled={!isDesktop} onClick={() => void api.music.openLibrary(s.id).catch((e) => editor().notify(cleanError(e), 'error'))}>
            <LogIn size={12} /> Mở
          </button>
          <button className="btn sm ghost" title="Mở bằng trình duyệt của máy" onClick={() => void api.music.openExternal(s.id)}>
            <ExternalLink size={12} />
          </button>
        </div>
      ))}
      <div className="hint" style={{ marginTop: 8, lineHeight: 1.5 }}>Nhấp đúp hoặc bấm + để thêm vào timeline tại đầu phát. SFX dựng sẵn được tạo ngay trên máy, dùng tự do không lo bản quyền.</div>
    </>
  )
}
