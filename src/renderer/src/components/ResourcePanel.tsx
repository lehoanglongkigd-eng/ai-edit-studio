import { Brain, Clapperboard, Eye, FileUp, Film, FolderOpen, GraduationCap, Music, Palette, Plus, Shuffle, Sparkles, Type, Wand2 } from 'lucide-react'
import { useMemo, useState, type ReactElement } from 'react'
import type { Asset, AssetEye, EffectType, TextKind, TransitionType } from '@shared/schema/project'
import { EYE_ROLE_LABEL, EYE_ROLE_SHORT } from '@shared/eye'
import { learnStyle } from '@shared/styles/learn'
import { formatClock, sec } from '@shared/time'
import { assetFromProbe, createEffectClip, createTextClip, defaultTextStyle } from '@shared/timeline/factory'
import { addAsset, ensureTrack, findClip, insertMedia, placeClip } from '@shared/timeline/ops'
import { api, cleanError, isDesktop } from '../api'
import { describeAllMedia, learnFromProject } from '../lib/actions'
import { useThumb } from '../lib/media'
import { editor, useEditor, type Panel } from '../store/editor'
import { TransitionThumb } from './TransitionThumb'
import { GROUP_LABEL, TRANSITION_CATALOG, type TransitionGroup } from '@shared/timeline/transitions'
import { EFFECT_CATALOG } from '@shared/timeline/effects'
import { ASSET_DRAG_TYPE } from './Timeline'

const TABS: { id: Panel; label: string; icon: ReactElement }[] = [
  { id: 'media', label: 'Media', icon: <Film size={17} /> },
  { id: 'audio', label: 'Âm thanh', icon: <Music size={17} /> },
  { id: 'text', label: 'Văn bản', icon: <Type size={17} /> },
  { id: 'effects', label: 'Hiệu ứng', icon: <Palette size={17} /> },
  { id: 'transitions', label: 'Chuyển cảnh', icon: <Shuffle size={17} /> },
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

function MediaItem({ asset, file }: { asset: Asset; file: string | null }) {
  const thumb = useThumb(asset, file)
  const apply = useEditor((s) => s.apply)
  const badge = ORIGIN_BADGE[asset.origin.type]
  return (
    <div
      className="media-item"
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(ASSET_DRAG_TYPE, asset.id)
        e.dataTransfer.effectAllowed = 'copy'
      }}
      title={`${asset.name}${asset.eye ? `\n${eyeSummary(asset.eye)}` : ''}${asset.description ? `\nAI thấy: ${asset.description}` : ''}${asset.origin.prompt ? `\nPrompt: ${asset.origin.prompt}` : ''}${asset.origin.license ? `\n${asset.origin.license}` : ''}`}
      onDoubleClick={() => apply('Thêm media', (d) => void insertMedia(d, asset, editor().playhead))}
    >
      {thumb ? <img src={thumb} /> : <div className="ph">{asset.kind === 'audio' ? <Music size={22} /> : <Film size={22} />}</div>}
      {badge && <span className={`badge ${badge[1]} tag`}>{badge[0]}</span>}
      {asset.eye ? (
        <span className={`badge seen ${asset.eye.role === 'talking' ? 'accent' : asset.eye.role === 'edited' ? 'warn' : 'ai'}`} title={eyeSummary(asset.eye)}>
          👁 {EYE_ROLE_SHORT[asset.eye.role]}
        </span>
      ) : (
        asset.description && asset.origin.type === 'local' && <span className="badge ai seen" title={asset.description}>👁</span>
      )}
      <button className="add" title="Thêm vào timeline tại đầu phát" onClick={() => apply('Thêm media', (d) => void insertMedia(d, asset, editor().playhead))}>
        <Plus size={14} />
      </button>
      <div className="meta">
        <span>{asset.name}</span>
        {asset.meta.duration ? <span>{formatClock(asset.meta.duration, 0)}</span> : null}
      </div>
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

const TEXT_PRESETS: { kind: TextKind; label: string; sample: string; patch?: (s: ReturnType<typeof defaultTextStyle>) => void }[] = [
  { kind: 'title', label: 'Tiêu đề lớn', sample: 'Tiêu đề' },
  { kind: 'subtitle', label: 'Phụ đề', sample: 'Phụ đề mặc định' },
  {
    kind: 'caption',
    label: 'Chữ có nền',
    sample: 'Chú thích',
    patch: (s) => {
      s.fontSize = 46
      s.stroke = { color: '#000000', width: 0 }
      s.background = { color: 'rgba(0,0,0,0.65)', padding: 14, radius: 8 }
    },
  },
  {
    kind: 'lower-third',
    label: 'Lower third',
    sample: 'Tên nhân vật',
    patch: (s) => {
      s.fontSize = 44
      s.align = 'left'
      s.stroke = { color: '#000000', width: 0 }
      s.background = { color: 'rgba(34,199,184,0.9)', padding: 12, radius: 4 }
      s.color = '#06201d'
    },
  },
]

function TextTab() {
  const apply = useEditor((s) => s.apply)
  const add = (p: (typeof TEXT_PRESETS)[number]): void => {
    const s = editor()
    const ar = s.project!.settings.aspectRatio
    const c = createTextClip(p.sample, s.playhead, { kind: p.kind, aspectRatio: ar })
    p.patch?.(c.style)
    if (p.kind === 'lower-third') c.transform = { ...c.transform, x: 0.3, y: ar === '9:16' ? 0.62 : 0.78 }
    apply('Thêm chữ', (d) => void placeClip(d, c, ensureTrack(d, 'text', p.kind === 'subtitle' ? 'subtitle' : 'title').id))
    s.select([c.id])
  }
  return (
    <div className="preset-grid">
      {TEXT_PRESETS.map((p) => (
        <div key={p.label} className="preset" onClick={() => add(p)}>
          <div style={{ fontWeight: 800, fontSize: p.kind === 'title' ? 18 : 13 }}>{p.sample}</div>
          <small>{p.label}</small>
        </div>
      ))}
    </div>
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
      <div className="hint" style={{ marginBottom: 8 }}>Kiểu edit dùng cho lần dựng AI tiếp theo:</div>
      {styles.map((s) => (
        <div key={s.id} className={`list-item ${s.id === active ? 'on' : ''}`} onClick={() => editor().set('activeStyleId', s.id)} style={{ alignItems: 'flex-start' }}>
          <Clapperboard size={16} color={s.id === active ? 'var(--accent)' : 'var(--dim)'} style={{ marginTop: 2 }} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600 }}>
              {s.name} <span className="badge">v{s.version}</span> {s.learning.samples > 0 && <span className="badge ai">đã học {s.learning.samples}</span>}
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

function AiTab() {
  return (
    <div>
      <div className="callout ai" style={{ marginBottom: 12 }}>
        <b>AI dựng toàn bộ video</b>
        <div className="hint" style={{ marginTop: 6 }}>
          Chọn kịch bản + thư mục media (+ voice). AI đọc hiểu kịch bản, chia phân cảnh, căn theo voice, khớp media, tự tạo/chèn footage còn thiếu, thêm phụ đề, nhạc nền, chuyển cảnh theo kiểu edit — rồi mở lên timeline để bạn sửa tiếp.
        </div>
      </div>
      <button className="btn primary block" onClick={() => editor().set('dialog', 'autoEdit')}>
        <Sparkles size={14} /> Dựng video bằng AI…
      </button>
      <button className="btn block" style={{ marginTop: 8 }} onClick={() => editor().set('dialog', 'settings')}>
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
        {panel === 'audio' && <MediaTab kinds={['audio']} />}
        {panel === 'text' && <TextTab />}
        {panel === 'effects' && <EffectsTab />}
        {panel === 'transitions' && <TransitionsTab />}
        {panel === 'styles' && <StylesTab />}
        {panel === 'ai' && <AiTab />}
      </div>
    </div>
  )
}
