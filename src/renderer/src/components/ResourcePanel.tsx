import { AudioWaveform, Brain, Clapperboard, Contrast, Copy, Eye, FileUp, Film, FolderOpen, Gauge, GraduationCap, LayoutTemplate, Music, Palette, Plus, ShieldCheck, Shuffle, Sparkles, Sticker, SwatchBook, Type, Wand2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactElement } from 'react'
import type { Asset, AssetEye, EffectType, TransitionType } from '@shared/schema/project'
import { EYE_ROLE_LABEL, EYE_ROLE_SHORT } from '@shared/eye'
import { learnStyle } from '@shared/styles/learn'
import { formatClock, sec } from '@shared/time'
import { assetFromProbe, createEffectClip } from '@shared/timeline/factory'
import { addAsset, ensureTrack, findClip, insertMedia, placeClip } from '@shared/timeline/ops'
import { absPath, api, cleanError, isDesktop } from '../api'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { describeAllMedia, learnFromProject } from '../lib/actions'
import { useThumb } from '../lib/media'
import { usePreviewResolver } from '../lib/proxy'
import { canReplace, openPreview, openReplace } from './MediaPreview'
import { editor, useEditor, type Panel } from '../store/editor'
import { activeBrand, library, useLibrary } from '../store/library'
import type { TextPreset } from '@shared/library'
import { addTextPreset, brandTextPresets, BUILTIN_TEXT_PRESETS, presetCss } from '../lib/textPresets'
import { loadFonts } from '../lib/fonts'
import { StickerTab } from './StickerTab'
import { SfxTab } from './SfxTab'
import { BrandTab } from './BrandTab'
import { ClaudeConnect } from './ClaudeConnect'
import { MusicTab, rightsBadge } from './MusicTab'
import { checkAssetsRights, markLicensed } from '../lib/music'
import { TemplatesTab } from './TemplatesTab'
import { TransitionThumb } from './TransitionThumb'
import { GROUP_LABEL, TRANSITION_CATALOG, type TransitionGroup } from '@shared/timeline/transitions'
import { EFFECT_CATALOG } from '@shared/timeline/effects'
import { ASSET_DRAG_TYPE } from './Timeline'
import { AutoEditReport, useBrainReport } from './AutoEditReport'
import { ColorTab } from './ColorTab'

const TABS: { id: Panel; label: string; icon: ReactElement }[] = [
  { id: 'media', label: 'Media', icon: <Film size={17} /> },
  { id: 'audio', label: 'Âm thanh', icon: <Music size={17} /> },
  { id: 'sfx', label: 'SFX', icon: <AudioWaveform size={17} /> },
  { id: 'text', label: 'Văn bản', icon: <Type size={17} /> },
  { id: 'color', label: 'Màu', icon: <Contrast size={17} /> },
  { id: 'stickers', label: 'Sticker', icon: <Sticker size={17} /> },
  { id: 'templates', label: 'Template', icon: <LayoutTemplate size={17} /> },
  { id: 'effects', label: 'Hiệu ứng', icon: <Palette size={17} /> },
  { id: 'transitions', label: 'Chuyển cảnh', icon: <Shuffle size={17} /> },
  { id: 'brand', label: 'Thương hiệu', icon: <SwatchBook size={17} /> },
  { id: 'styles', label: 'Kiểu edit', icon: <Clapperboard size={17} /> },
  { id: 'ai', label: 'AI dựng', icon: <Sparkles size={17} /> },
]

const ORIGIN_BADGE: Record<string, [string, string]> = {
  generated: ['AI', 'ai'],
  stock: ['Stock', 'accent'],
  tts: ['Voice AI', 'ai'],
  placeholder: ['Khung tạm', 'warn'],
}

/** Mắt Thần thấy gì (hiện khi rê chuột) */
function eyeSummary(e: AssetEye): string {
  const parts = [`Mắt Thần: ${EYE_ROLE_LABEL[e.role]}`]
  if (e.face > 0) parts.push(`thấy mặt người ${Math.round(e.face * 100)}% khung hình`)
  if (e.speech !== undefined) parts.push(`có tiếng nói ${Math.round(e.speech * 100)}%`)
  if (e.cutsPerMin) parts.push(`${e.cutsPerMin} điểm cắt/phút`)
  if (e.text.length) parts.push(`chữ trên hình: ${e.text.slice(0, 6).join(' · ')}`)
  return parts.join(' — ')
}

/**
 * (0.9.3) rê chuột trên thẻ video → tua xem trước (như CapCut): vị trí chuột trên thẻ = vị trí trong clip.
 * Chỉ tạo <video> khi đang rê (bản proxy nếu có) → không tốn tài nguyên khi để yên.
 */
function HoverScrub({ asset, frac }: { asset: Asset; frac: number }) {
  const resolve = usePreviewResolver()
  const src = useMemo(() => resolve(asset), [resolve, asset])
  const ref = useRef<HTMLVideoElement>(null)
  const [ready, setReady] = useState(false)
  const dur = asset.meta.duration ?? 0
  useEffect(() => {
    const v = ref.current
    if (!v || !ready || !dur) return
    const raf = requestAnimationFrame(() => {
      v.currentTime = Math.min(dur / 1e6 - 0.05, Math.max(0, frac * (dur / 1e6)))
    })
    return () => cancelAnimationFrame(raf)
  }, [frac, ready, dur])
  return (
    <>
      <video ref={ref} className="scrub-video" src={src} muted preload="auto" playsInline onLoadedMetadata={() => setReady(true)} style={{ opacity: ready ? 1 : 0 }} />
      <div className="scrub-line" style={{ left: `${frac * 100}%` }} />
      <span className="scrub-time">{formatClock(frac * dur, 1)}</span>
    </>
  )
}

function MediaItem({ asset, file }: { asset: Asset; file: string | null }) {
  const thumb = useThumb(asset, file)
  const apply = useEditor((s) => s.apply)
  const [scrub, setScrub] = useState<number | null>(null)
  // đúng 1 clip hình / tiếng đang chọn và cùng loại → «Thay clip đang chọn bằng file này»
  const swapTarget = useEditor((s) => {
    if (s.selection.length !== 1 || !s.project) return null
    const ref = findClip(s.project, s.selection[0])
    return ref && !ref.track.locked && canReplace(ref.clip, asset.kind) ? ref.clip.id : null
  })
  const badge = ORIGIN_BADGE[asset.origin.type]
  const rb = asset.kind === 'audio' ? rightsBadge(asset.rights?.status) : null
  const abs = absPath(asset, file)
  const proxyReady = useEditor((s) => asset.kind === 'video' && s.proxyMode !== 'off' && asset.proxy !== 'off' && Boolean(s.proxies[abs]))
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const setProxy = (v: Asset['proxy']): void =>
    apply(v === 'on' ? 'Bật proxy cho file' : v === 'off' ? 'Tắt proxy cho file' : 'Proxy tự động', (d) => {
      const a = d.assets.find((x) => x.id === asset.id)
      if (!a) return
      if (v) a.proxy = v
      else delete a.proxy
    })
  const items: MenuItem[] = [
    { label: 'Xem trước', icon: <Eye size={13} />, onClick: () => openPreview(asset) },
    { label: 'Thêm vào timeline tại đầu phát', icon: <Plus size={13} />, onClick: () => apply('Thêm media', (d) => void insertMedia(d, asset, editor().playhead)) },
    ...(swapTarget ? [{ label: 'Thay clip đang chọn bằng file này…', icon: <Shuffle size={13} />, onClick: () => openReplace(swapTarget, asset) }] : []),
    ...(asset.kind === 'audio' && asset.origin.type !== 'tts'
      ? ([
          { separator: true, label: '' },
          {
            label: 'Kiểm tra bản quyền',
            icon: <ShieldCheck size={13} />,
            disabled: !isDesktop,
            onClick: () =>
              void checkAssetsRights([asset], false).then(
                ({ rights }) => {
                  const r = rights.get(asset.id)
                  if (r) editor().notify(`${asset.name}: ${r.note}`, r.status === 'copyrighted' ? 'error' : 'info')
                },
                (e) => editor().notify(cleanError(e), 'error'),
              ),
          },
          { label: 'Đánh dấu: đã có giấy phép dùng nhạc này', onClick: () => markLicensed(asset.id, 'Người dùng xác nhận đã có giấy phép (tự sáng tác / đã mua / thư viện miễn phí)') },
        ] as MenuItem[])
      : []),
    ...(asset.kind === 'video'
      ? ([
          { separator: true, label: '' },
          {
            label: proxyReady ? 'Proxy: đã có bản nhẹ 540p ✓' : asset.proxy === 'on' ? 'Proxy: đang tạo…' : 'Tạo proxy cho file này (bản nhẹ 540p)',
            icon: <Gauge size={13} />,
            disabled: proxyReady || asset.proxy === 'on' || editor().proxyMode === 'off',
            onClick: () => setProxy('on'),
          },
          asset.proxy === 'off'
            ? { label: 'Dùng lại proxy tự động', onClick: () => setProxy(undefined) }
            : { label: 'Không dùng proxy cho file này', onClick: () => setProxy('off') },
        ] as MenuItem[])
      : []),
    ...(isDesktop && !/^(data:|https?:|blob:)/.test(asset.path) ? [{ separator: true, label: '' }, { label: 'Hiện trong thư mục', icon: <FolderOpen size={13} />, onClick: () => void api.render.reveal(abs) }] : []),
  ]
  return (
    <div
      className="media-item"
      onContextMenu={(e) => {
        e.preventDefault()
        setMenu({ x: e.clientX, y: e.clientY })
      }}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(ASSET_DRAG_TYPE, asset.id)
        e.dataTransfer.effectAllowed = 'copy'
      }}
      title={`${asset.name}${asset.eye ? `\n${eyeSummary(asset.eye)}` : ''}${asset.description ? `\nAI thấy: ${asset.description}` : ''}${asset.origin.prompt ? `\nPrompt: ${asset.origin.prompt}` : ''}${asset.origin.license ? `\n${asset.origin.license}` : ''}${asset.rights ? `\nBản quyền: ${asset.rights.note}` : ''}`}
      onDoubleClick={() => apply('Thêm media', (d) => void insertMedia(d, asset, editor().playhead))}
      onMouseMove={(e) => {
        if (asset.kind !== 'video' || !isDesktop || !asset.meta.duration) return
        const r = e.currentTarget.getBoundingClientRect()
        setScrub(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)))
      }}
      onMouseLeave={() => setScrub(null)}
      onDragStartCapture={() => setScrub(null)}
    >
      {thumb ? <img src={thumb} /> : <div className="ph">{asset.kind === 'audio' ? <Music size={22} /> : <Film size={22} />}</div>}
      {scrub !== null && <HoverScrub asset={asset} frac={scrub} />}
      <button
        className="peek"
        title={asset.kind === 'audio' ? 'Nghe thử' : 'Xem trước (có tiếng, tua được)'}
        onClick={(e) => {
          e.stopPropagation()
          openPreview(asset)
        }}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <Eye size={13} />
      </button>
      {badge && <span className={`badge ${badge[1]} tag`}>{badge[0]}</span>}
      {rb && (
        <span className={`badge ${rb[1]} rights-badge`} title={`${rb[2]}: ${asset.rights?.note ?? ''}`}>
          {rb[0]} {rb[2]}
        </span>
      )}
      {asset.eye ? (
        <span className={`badge seen ${asset.eye.role === 'talking' ? 'accent' : asset.eye.role === 'edited' ? 'warn' : 'ai'}`} title={eyeSummary(asset.eye)}>
          👁 {EYE_ROLE_SHORT[asset.eye.role]}
        </span>
      ) : (
        asset.description && asset.origin.type === 'local' && <span className="badge ai seen" title={asset.description}>👁</span>
      )}
      <button className="add" title="Thêm vào timeline tại đầu phát" onDoubleClick={(e) => e.stopPropagation()} onClick={() => apply('Thêm media', (d) => void insertMedia(d, asset, editor().playhead))}>
        <Plus size={14} />
      </button>
      {proxyReady && (
        <span className="badge ok proxy-badge" title="Đã có proxy 540p — xem & tua mượt (xuất vẫn dùng file gốc)">
          P
        </span>
      )}
      <div className="meta">
        <span>{asset.name}</span>
        {asset.meta.duration ? <span>{formatClock(asset.meta.duration, 0)}</span> : null}
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={items} onClose={() => setMenu(null)} />}
    </div>
  )
}

async function importInto(paths: string[]): Promise<number> {
  if (!paths.length) return 0
  const probed = await api.media.probe(paths)
  editor().apply('Nhập media', (d) => {
    for (const pr of probed) addAsset(d, assetFromProbe(pr.path, pr.kind, pr.meta))
  })
  return probed.length
}

function MediaTab({ kinds }: { kinds: Asset['kind'][] }) {
  const project = useEditor((s) => s.project)!
  const file = useEditor((s) => s.file)
  const [filter, setFilter] = useState<'all' | 'ai'>('all')
  const list = useMemo(
    () => project.assets.filter((a) => kinds.includes(a.kind) && (filter === 'all' || a.origin.type !== 'local')),
    [project.assets, kinds, filter],
  )
  const importFiles = async (): Promise<void> => {
    const exts = kinds.includes('audio') && kinds.length === 1 ? ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg'] : ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'jpg', 'jpeg', 'png', 'webp', 'mp3', 'wav', 'm4a']
    const paths = await api.dialog.openFiles({ title: 'Nhập media', multi: true, filters: [{ name: 'Media', extensions: exts }] })
    try {
      const n = await importInto(paths)
      if (n) editor().notify(`Đã nhập ${n} media`, 'success')
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    }
  }
  const importFolder = async (): Promise<void> => {
    const dir = await api.dialog.openFolder({ title: 'Chọn thư mục media' })
    if (!dir) return
    try {
      const n = await importInto(await api.media.scan(dir))
      editor().notify(`Đã nhập ${n} media từ thư mục`, 'success')
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    }
  }
  return (
    <>
      <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
        <button className="btn sm primary" onClick={() => void importFiles()} disabled={!isDesktop}>
          <FileUp size={13} /> Nhập file
        </button>
        <button className="btn sm" onClick={() => void importFolder()} disabled={!isDesktop}>
          <FolderOpen size={13} /> Thư mục
        </button>
        {kinds.includes('video') && (
          <button className="btn sm" onClick={() => void describeAllMedia()} disabled={!isDesktop} title="Mắt Thần xem từng media (offline): ai là người nói, ảnh sản phẩm, ảnh chữ, video đã dựng, chữ trên hình — dùng để chọn hình minh hoạ & đặt chữ tránh mặt. Có cấu hình AI thị giác thì mô tả thêm nội dung.">
            <Eye size={13} /> AI xem
          </button>
        )}
        <span className="spacer" />
        <select className="select" style={{ width: 92, height: 24 }} value={filter} onChange={(e) => setFilter(e.target.value as 'all' | 'ai')}>
          <option value="all">Tất cả</option>
          <option value="ai">AI tạo</option>
        </select>
      </div>
      {list.length ? (
        <div className="media-grid">
          {list.map((a) => (
            <MediaItem key={a.id} asset={a} file={file} />
          ))}
        </div>
      ) : (
        <div className="empty">
          Chưa có media.
          <br />
          Nhập file/thư mục hoặc kéo-thả từ máy vào timeline.
        </div>
      )}
      <div className="hint" style={{ marginTop: 12 }}>Kéo media xuống timeline, hoặc bấm + để chèn tại đầu phát.</div>
    </>
  )
}

function PresetCard({ p, onContext }: { p: TextPreset; onContext?: (e: ReactMouseEvent) => void }) {
  return (
    <div className="preset text-preset" onClick={() => addTextPreset(p)} onContextMenu={onContext} title={`${p.name} — bấm để thêm tại đầu phát`}>
      <div style={presetCss(p.style, p.kind === 'subtitle' ? 13 : 17)}>{p.sample.split('\n')[0]}</div>
      <small>{p.name}</small>
    </div>
  )
}

function TextTab() {
  const brandId = useEditor((s) => s.project?.settings.brandId)
  const { brands, textPresets: mine } = useLibrary()
  const brand = activeBrand(brandId, brands)
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null)
  const brandPresets = useMemo(() => (brand ? brandTextPresets(brand) : []), [brand])
  useEffect(() => {
    void loadFonts([...BUILTIN_TEXT_PRESETS, ...brandPresets, ...mine].map((p) => p.style))
  }, [brandPresets, mine])
  return (
    <>
      {brand && (
        <>
          <div className="preset-group" style={{ marginTop: 0 }}>
            Thương hiệu · <span style={{ color: brand.primary }}>{brand.name}</span>
          </div>
          <div className="preset-grid">
            {brandPresets.map((p) => (
              <PresetCard key={p.id} p={p} />
            ))}
          </div>
        </>
      )}
      {mine.length > 0 && (
        <>
          <div className="preset-group">Kiểu của tôi</div>
          <div className="preset-grid">
            {mine.map((p) => (
              <PresetCard
                key={p.id}
                p={p}
                onContext={(e) => {
                  e.preventDefault()
                  setMenu({ x: e.clientX, y: e.clientY, id: p.id })
                }}
              />
            ))}
          </div>
        </>
      )}
      <div className="preset-group" style={brand || mine.length ? undefined : { marginTop: 0 }}>
        Kiểu có sẵn
      </div>
      <div className="preset-grid">
        {BUILTIN_TEXT_PRESETS.map((p) => (
          <PresetCard key={p.id} p={p} />
        ))}
      </div>
      <div className="hint" style={{ marginTop: 10 }}>
        Muốn lưu kiểu chữ riêng: chọn một clip chữ → bảng bên phải → <b>Lưu kiểu chữ này</b>.
      </div>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[{ label: 'Xoá kiểu chữ này', danger: true, onClick: () => void library().remove('textPresets', menu.id) }]}
        />
      )}
    </>
  )
}

const EFFECTS: { id: EffectType; label: string; css: string }[] = EFFECT_CATALOG.map((e) => ({ id: e.type, label: e.label, css: e.thumbCss }))

function EffectsTab() {
  const apply = useEditor((s) => s.apply)
  return (
    <>
      <div className="preset-grid">
        {EFFECTS.map((f) => (
          <div
            key={f.id}
            className="preset"
            onClick={() => {
              const c = createEffectClip(f.id, editor().playhead, sec(3))
              apply('Thêm hiệu ứng', (d) => void placeClip(d, c, ensureTrack(d, 'effect', 'effect').id))
              editor().select([c.id])
            }}
          >
            <div style={{ width: 46, height: 28, borderRadius: 5, background: 'linear-gradient(135deg,#22c7b8,#a855f7)', filter: f.css }} />
            <small>{f.label}</small>
          </div>
        ))}
      </div>
      <div className="hint" style={{ marginTop: 10 }}>Hiệu ứng áp dụng cho mọi lớp phía dưới trong khoảng thời gian của nó.</div>
    </>
  )
}

function TransitionsTab() {
  const apply = useEditor((s) => s.apply)
  const set = (type: TransitionType): void => {
    const s = editor()
    const ids = s.selection.filter((id) => {
      const c = findClip(s.project!, id)?.clip
      return c && (c.type === 'video' || c.type === 'image')
    })
    if (!ids.length) return s.notify('Hãy chọn clip video/ảnh để thêm chuyển cảnh vào đầu clip.', 'info')
    apply('Chuyển cảnh', (d) => {
      for (const id of ids) {
        const c = findClip(d, id)?.clip
        if (c && (c.type === 'video' || c.type === 'image')) {
          if (type === 'none') delete c.transitionIn
          else c.transitionIn = { type, duration: c.transitionIn?.duration ?? sec(0.5) }
        }
      }
    })
  }
  return (
    <>
      {(Object.keys(GROUP_LABEL) as TransitionGroup[]).map((g) => (
        <div key={g}>
          <div className="preset-group">{GROUP_LABEL[g]}</div>
          <div className="preset-grid">
            {TRANSITION_CATALOG.filter((t) => t.group === g).map((t) => (
              <div key={t.type} className="preset" onClick={() => set(t.type)} title={`${t.label} — rê chuột để xem trước`}>
                {t.type === 'none' ? <Shuffle size={18} color="var(--accent)" /> : <TransitionThumb type={t.type} />}
                <small>{t.label}</small>
              </div>
            ))}
          </div>
        </div>
      ))}
      <div className="hint" style={{ marginTop: 10 }}>Chọn clip trên timeline rồi bấm kiểu chuyển cảnh (áp vào đầu clip, nối từ clip liền trước).</div>
    </>
  )
}

function StylesTab() {
  const styles = useEditor((s) => s.styles)
  const active = useEditor((s) => s.activeStyleId)
  const project = useEditor((s) => s.project)
  const [busy, setBusy] = useState(false)
  const learnFromVideo = async (): Promise<void> => {
    const files = await api.dialog.openFiles({ title: 'Chọn video tham chiếu (mẫu nhịp dựng mong muốn)', filters: [{ name: 'Video', extensions: ['mp4', 'mov', 'm4v', 'mkv', 'webm'] }] })
    if (!files[0]) return
    setBusy(true)
    try {
      const ref = await api.media.analyzeReference(files[0])
      const style = styles.find((s) => s.id === active) ?? styles[0]
      const { style: next, changes } = learnStyle(style, ref.stats, 'reference-video', files[0])
      const saved = await api.styles.save(next)
      editor().set('styles', [...styles.filter((s) => s.id !== saved.id), saved])
      editor().notify(`Video mẫu: ${ref.cutTimesSec.length} điểm cắt, nhịp TB ${ref.stats.avgShotSec?.toFixed(1) ?? '?'}s.\n${changes.slice(0, 3).join('\n') || 'Không đổi'}`, 'success')
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <CopyStyleBox />
      <div className="hint" style={{ marginBottom: 8 }}>Kiểu edit dùng cho lần dựng AI tiếp theo:</div>
      {styles.map((s) => (
        <div key={s.id} className={`list-item ${s.id === active ? 'on' : ''}`} onClick={() => editor().set('activeStyleId', s.id)} style={{ alignItems: 'flex-start' }}>
          <Clapperboard size={16} color={s.id === active ? 'var(--accent)' : 'var(--dim)'} style={{ marginTop: 2 }} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600 }}>
              {s.name} <span className="badge">v{s.version}</span> {s.sample && <span className="badge accent">Mẫu</span>} {s.learning.samples > 0 && <span className="badge ai">đã học {s.learning.samples}</span>}
            </div>
            <div className="hint">{s.description}</div>
          </div>
        </div>
      ))}
      <div style={{ display: 'grid', gap: 6, marginTop: 10 }}>
        <button className="btn sm" onClick={() => editor().set('dialog', 'styles')}>
          <Wand2 size={13} /> Quản lý / tạo kiểu edit…
        </button>
        <button className="btn sm" onClick={() => void learnFromProject()} disabled={!project}>
          <GraduationCap size={13} /> Học từ dự án đang mở
        </button>
        <button className="btn sm" onClick={() => void learnFromVideo()} disabled={busy || !isDesktop}>
          <Brain size={13} /> {busy ? 'Đang phân tích…' : 'Học nhịp từ video tham chiếu…'}
        </button>
      </div>
    </>
  )
}

const VIDEO_EXTS = ['mp4', 'mov', 'm4v', 'mkv', 'webm']

/** «Edit theo mẫu»: thả clip mẫu (hoặc bấm) → mở hộp học mẫu (clip + câu lệnh, xem lại, lưu / dựng theo mẫu) */
function CopyStyleBox() {
  const [over, setOver] = useState(false)
  return (
    <div style={{ marginBottom: 12 }}>
      <div
        className={`copy-drop ${over ? 'over' : ''}`}
        onClick={() => editor().openSample()}
        onDragOver={(e) => {
          if (![...e.dataTransfer.types].includes('Files')) return
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          const paths = [...e.dataTransfer.files].filter((x) => VIDEO_EXTS.includes(x.name.split('.').pop()?.toLowerCase() ?? '')).map((f) => api.media.pathForFile(f)).filter(Boolean)
          if (paths.length) editor().openSample(paths)
          else editor().notify('Hãy thả file video (mp4, mov…)', 'error')
        }}
      >
        <Copy size={20} color="var(--accent)" />
        <div style={{ minWidth: 0 }}>
          <b>Edit theo mẫu</b>
          <div className="hint">Thả 1–5 clip mẫu hoặc gõ câu lệnh — app học y chang nhịp cắt, phông &amp; kiểu chữ, hiệu ứng, nhạc, SFX, màu rồi dựng theo.</div>
        </div>
      </div>
    </div>
  )
}

function AiTab() {
  const [report, setReport] = useBrainReport()
  if (report)
    return (
      <div>
        <AutoEditReport report={report} onReport={setReport} />
        <button className="btn block" style={{ marginTop: 12 }} onClick={() => editor().openAi('folder')}>
          <Sparkles size={14} /> Dựng video mới bằng AI…
        </button>
      </div>
    )
  return (
    <div>
      <ClaudeConnect settings={null} />
      <div className="callout ai" style={{ marginBottom: 12 }}>
        <b>AI dựng toàn bộ video</b>
        <div className="hint" style={{ marginTop: 6 }}>
          Chọn THƯ MỤC DỰ ÁN (kịch bản + các lần quay host + B-roll + ảnh SP + nhạc + clip mẫu). AI đọc hiểu kịch bản, nghe lời từng lần quay, nhìn hình từng shot, tự chọn lần quay tốt nhất, chèn B-roll, chữ đồ hoạ, nhạc, màu — rồi mở lên timeline kèm báo cáo để bạn sửa nhanh.
        </div>
      </div>
      <button className="btn primary block" onClick={() => editor().openAi('folder')}>
        <Sparkles size={14} /> Dựng video AI…
      </button>
      <button className="btn block" style={{ marginTop: 8 }} onClick={() => editor().openSettings('ai')}>
        Cài đặt AI (Local / API)…
      </button>
      <div className="hint" style={{ marginTop: 14, lineHeight: 1.6 }}>
        Cú pháp chỉ dẫn trong kịch bản:
        <br />• <code># Tiêu đề</code> hoặc <code>CẢNH 1: …</code> — phân cảnh mới
        <br />• <code>[FOOTAGE: mô tả]</code> <code>[ẢNH: …]</code> <code>[VIDEO: …]</code> — yêu cầu cảnh quay
        <br />• <code>[TEXT: chữ trên màn hình]</code> — tiêu đề/chữ
        <br />• <code>[ẢNH: … | 3s]</code> — cảnh không lời 3 giây
      </div>
    </div>
  )
}

export function ResourcePanel() {
  const panel = useEditor((s) => s.panel)
  return (
    <div className="panel">
      <div className="res-tabs">
        {TABS.map((t) => (
          <button key={t.id} className={`res-tab ${panel === t.id ? 'on' : ''}`} onClick={() => editor().set('panel', t.id)}>
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>
      <div className="panel-body">
        {panel === 'media' && <MediaTab kinds={['video', 'image']} />}
        {panel === 'audio' && (
          <MusicTab>
            <MediaTab kinds={['audio']} />
          </MusicTab>
        )}
        {panel === 'sfx' && <SfxTab />}
        {panel === 'text' && <TextTab />}
        {panel === 'color' && <ColorTab />}
        {panel === 'stickers' && <StickerTab />}
        {panel === 'templates' && <TemplatesTab />}
        {panel === 'effects' && <EffectsTab />}
        {panel === 'transitions' && <TransitionsTab />}
        {panel === 'brand' && <BrandTab />}
        {panel === 'styles' && <StylesTab />}
        {panel === 'ai' && <AiTab />}
      </div>
    </div>
  )
}
