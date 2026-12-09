import { AlertTriangle, AudioLines, BookmarkPlus, Brain, FileAudio, GraduationCap, ImagePlus, Mic, RefreshCw, Sparkles, Type, Video, Wand2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { ASPECT_PRESETS, resolveLayout } from '@shared/aspect'
import { dirnameOf } from '@shared/paths'
import type { AspectRatio, AudioClip, AudioFxType, Clip, EffectClip, Fit, KeyframeProp, MotionType, Project, TextAnimationType, TextClip, TextKind, Track, TransitionType, VisualClip } from '@shared/schema/project'
import { MOTION_LABEL } from '@shared/motion'
import { AUDIO_FX } from '@shared/audiofx'
import { newId } from '@shared/ids'
import type { TextPreset } from '@shared/library'
import { library } from '../store/library'
import { evalKeyframes, keyframeAt, keyframeTimes, removeKeyframe, setKeyframe } from '@shared/timeline/keyframes'
import { formatClock, sec } from '@shared/time'
import { assetFromProbe, defaultTransform } from '@shared/timeline/factory'
import { addAsset, deleteClips, findClip, projectDuration, projectGrade, replaceClipMedia, setAspectRatio, updateClip, updateTrack } from '@shared/timeline/ops'
import { retimeVoiceClip } from '@shared/timeline/reflow'
import { rebuildSceneSubtitles } from '@shared/timeline/subtitle-ops'
import { api, cleanError, isDesktop } from '../api'
import { learnFromProject, redoSceneAction } from '../lib/actions'
import { useThumb } from '../lib/media'
import { editor, useEditor } from '../store/editor'
import { TRANSITION_CATALOG } from '@shared/timeline/transitions'
import { FontPicker } from './FontPicker'
import { findFont, nearestWeight } from '@shared/fonts'

const WEIGHT_LABEL: Record<number, string> = { 400: 'Thường', 500: 'Vừa', 600: 'Hơi đậm', 700: 'Đậm', 800: 'Rất đậm', 900: 'Đậm nhất' }
import { ColorJump, colorSummary } from './ColorTab'
import { ColorField, Field, Section, Segmented, Select, Slider, Toggle, pct, secs } from './ui'
import type { CounterFormat } from '@shared/timeline/render-model'


export const TRANSITIONS: { value: TransitionType; label: string }[] = TRANSITION_CATALOG.map((t) => ({ value: t.type, label: t.label }))

const TEXT_ANIMS: { value: TextAnimationType; label: string }[] = [
  { value: 'none', label: 'Không' },
  { value: 'fade', label: 'Mờ dần' },
  { value: 'slide-up', label: 'Trượt lên' },
  { value: 'slide-down', label: 'Trượt xuống' },
  { value: 'pop', label: 'Bật nảy (pop)' },
  { value: 'typewriter', label: 'Đánh máy' },
]

const ORIGIN_LABEL: Record<string, { text: string; cls: string }> = {
  local: { text: 'Media có sẵn', cls: '' },
  generated: { text: 'AI tạo', cls: 'ai' },
  stock: { text: 'Kho stock', cls: 'accent' },
  tts: { text: 'Voice AI', cls: 'ai' },
  placeholder: { text: 'Khung tạm', cls: 'warn' },
}

type Upd = (label: string, patch: Record<string, unknown>, key?: string) => void

function useUpd(clip: Clip): Upd {
  const apply = useEditor((s) => s.apply)
  return (label, patch, key) => apply(label, (d) => updateClip(d, clip.id, patch), { key: key ? `${clip.id}:${key}` : undefined })
}

function projectDir(): string | null {
  const f = editor().file
  return f ? dirnameOf(f) : null
}

function AiBox({ clip }: { clip: Clip }) {
  const upd = useUpd(clip)
  if (!clip.ai?.generated) return null
  return (
    <Section title={<span><Sparkles size={12} style={{ verticalAlign: -2 }} /> Do AI dựng</span>}>
      <div className={`callout ${clip.ai.needsReview ? 'warn' : 'ai'}`}>
        {clip.ai.reason && <div style={{ marginBottom: 6 }}>{clip.ai.reason}</div>}
        {clip.ai.confidence !== undefined && <div className="hint">Độ tin cậy: {Math.round(clip.ai.confidence * 100)}%</div>}
        {clip.ai.userModified && <div className="hint">Bạn đã chỉnh tay — AI sẽ học từ chỉnh sửa này.</div>}
        {clip.ai.needsReview && (
          <button className="btn sm" style={{ marginTop: 8 }} onClick={() => upd('Đánh dấu đã xem', { ai: { needsReview: false } })}>
            Đánh dấu đã xem
          </button>
        )}
      </div>
    </Section>
  )
}

/** Ô thuộc tính có nút keyframe ◆ (giống CapCut): có keyframe → sửa giá trị tạo/cập nhật keyframe tại đầu phát */
function KfField(props: {
  clip: Clip
  prop: KeyframeProp
  label: string
  value: number
  min: number
  max: number
  step: number
  format?: (v: number) => string
  parse?: (s: string) => number
  onStatic: (v: number) => void
}) {
  const { clip, prop } = props
  const apply = useEditor((s) => s.apply)
  const kfs = clip.type === 'effect' ? undefined : clip.keyframes?.[prop]
  const has = Boolean(kfs?.length)
  // chỉ theo dõi đầu phát khi thuộc tính có keyframe (tránh vẽ lại Inspector mỗi khung khi đang phát)
  const subscribed = useEditor((s) => (has ? s.playhead : -1))
  const localOf = (ph: number): number => Math.max(0, Math.min(clip.duration, ph - clip.start))
  const local = localOf(has ? subscribed : editor().playhead)
  const inClip = has && subscribed >= clip.start && subscribed <= clip.start + clip.duration
  const value = has ? evalKeyframes(kfs, local, props.value) : props.value
  const at = inClip ? keyframeAt(clip, prop, local, 25_000) : undefined
  const setVal = (v: number): void => {
    if (has) {
      const l = localOf(editor().playhead)
      apply('Sửa keyframe', (d) => void ((c) => c && setKeyframe(c, prop, l, v, 25_000))(findClip(d, clip.id)?.clip), { key: `${clip.id}:kf-${prop}` })
    } else props.onStatic(v)
  }
  const toggle = (): void => {
    const ph = editor().playhead
    if (ph < clip.start || ph > clip.start + clip.duration) return editor().notify('Đưa đầu phát vào trong clip để thêm keyframe.', 'info')
    const l = localOf(ph)
    const existing = keyframeAt(clip, prop, l, 25_000)
    const cur = has ? evalKeyframes(kfs, l, props.value) : props.value
    apply(existing ? 'Xoá keyframe' : 'Thêm keyframe', (d) => {
      const c = findClip(d, clip.id)?.clip
      if (!c) return
      if (existing) removeKeyframe(c, prop, l, 25_000)
      else setKeyframe(c, prop, l, cur, 25_000)
    })
  }
  return (
    <div className="field kf">
      <label>{props.label}</label>
      <Slider value={value} min={props.min} max={props.max} step={props.step} onChange={setVal} format={props.format} parse={props.parse} />
      <button className={`kf-btn ${at ? 'on' : has ? 'has' : ''}`} title={at ? 'Xoá keyframe tại đầu phát' : 'Thêm keyframe tại đầu phát'} onClick={toggle}>
        <i />
      </button>
    </div>
  )
}

function KeyframeNav({ clip }: { clip: Clip }) {
  const apply = useEditor((s) => s.apply)
  const playhead = useEditor((s) => s.playhead)
  const times = keyframeTimes(clip)
  if (!times.length) return <div className="hint">Bấm ◆ cạnh thuộc tính để thêm keyframe tại đầu phát — tạo chuyển động, mờ dần, phóng to…</div>
  const local = playhead - clip.start
  const prev = [...times].reverse().find((t) => t < local - 1000)
  const next = times.find((t) => t > local + 1000)
  const allEase = clip.type !== 'effect' && Object.values(clip.keyframes ?? {}).every((l) => (l ?? []).every((k) => k.ease === 'ease'))
  return (
    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
      <button className="btn sm" disabled={prev === undefined} onClick={() => editor().setPlayhead(clip.start + (prev ?? 0))}>◀ Trước</button>
      <button className="btn sm" disabled={next === undefined} onClick={() => editor().setPlayhead(clip.start + (next ?? 0))}>Sau ▶</button>
      <span className="badge">{times.length} mốc</span>
      <Toggle
        checked={allEase}
        onChange={(v) =>
          apply('Kiểu chuyển động', (d) => {
            const c = findClip(d, clip.id)?.clip
            if (c && c.type !== 'effect' && c.keyframes) for (const l of Object.values(c.keyframes)) for (const k of l ?? []) k.ease = v ? 'ease' : 'linear'
          })
        }
        label="Mượt"
      />
      <button
        className="btn sm ghost danger"
        onClick={() =>
          apply('Xoá mọi keyframe', (d) => {
            const c = findClip(d, clip.id)?.clip
            if (c && c.type !== 'effect') delete c.keyframes
          })
        }
      >
        Xoá hết
      </button>
    </div>
  )
}

function LayoutSection({ clip, ar, withFit }: { clip: VisualClip | TextClip; ar: AspectRatio; withFit: boolean }) {
  const upd = useUpd(clip)
  const own = Boolean(clip.formatOverrides?.[ar])
  const fit = clip.type === 'text' ? 'contain' : clip.fit
  const lay = resolveLayout(ar, fit, clip.transform, clip.formatOverrides)
  const setT = (k: keyof typeof lay.transform, v: number): void => {
    if (own) upd('Chỉnh bố cục', { formatOverrides: { [ar]: { transform: { [k]: v } } } }, `ov-${k}`)
    else upd('Chỉnh bố cục', { transform: { [k]: v } }, `t-${k}`)
  }
  const isText = clip.type === 'text'
  const pctP = (s: string): number => Number(s) / 100
  return (
    <Section
      title="Khung hình & keyframe"
      right={
        <button className="btn sm ghost" onClick={() => upd('Đặt lại bố cục', own ? { formatOverrides: { [ar]: null } } : { transform: { ...defaultTransform(), y: clip.type === 'text' ? clip.transform.y : 0.5 } })}>
          Đặt lại
        </button>
      }
    >
      {withFit && clip.type !== 'text' && (
        <Field label="Vừa khung">
          <Segmented<Fit>
            value={lay.fit}
            onChange={(v) => (own ? upd('Đổi kiểu vừa khung', { formatOverrides: { [ar]: { fit: v } } }) : upd('Đổi kiểu vừa khung', { fit: v }))}
            options={[
              { value: 'cover', label: 'Lấp đầy' },
              { value: 'contain', label: 'Vừa khít' },
              { value: 'fill', label: 'Kéo giãn' },
            ]}
          />
        </Field>
      )}
      <KfField clip={clip} prop="x" label="Vị trí X" value={lay.transform.x} min={-0.5} max={1.5} step={0.005} onStatic={(v) => setT('x', v)} format={pct} parse={pctP} />
      <KfField clip={clip} prop="y" label="Vị trí Y" value={lay.transform.y} min={-0.5} max={1.5} step={0.005} onStatic={(v) => setT('y', v)} format={pct} parse={pctP} />
      {isText ? (
        <Field label="Thu phóng">
          <Slider value={lay.transform.scale} min={0.1} max={4} step={0.01} onChange={(v) => setT('scale', v)} format={pct} parse={pctP} />
        </Field>
      ) : (
        <KfField clip={clip} prop="scale" label="Thu phóng" value={lay.transform.scale} min={0.1} max={4} step={0.01} onStatic={(v) => setT('scale', v)} format={pct} parse={pctP} />
      )}
      {isText ? (
        <Field label="Xoay">
          <Slider value={lay.transform.rotation} min={-180} max={180} step={1} onChange={(v) => setT('rotation', v)} format={(v) => `${Math.round(v)}°`} />
        </Field>
      ) : (
        <KfField clip={clip} prop="rotation" label="Xoay" value={lay.transform.rotation} min={-180} max={180} step={1} onStatic={(v) => setT('rotation', v)} format={(v) => `${Math.round(v)}°`} />
      )}
      <KfField clip={clip} prop="opacity" label="Độ đục" value={lay.transform.opacity} min={0} max={1} step={0.01} onStatic={(v) => setT('opacity', v)} format={pct} parse={pctP} />
      <div style={{ margin: '8px 0' }}>
        <KeyframeNav clip={clip} />
      </div>
      <Toggle
        checked={own}
        onChange={(v) => upd(v ? `Bố cục riêng ${ar}` : 'Bỏ bố cục riêng', { formatOverrides: { [ar]: v ? { transform: { ...clip.transform } } : null } })}
        label={<span>Bố cục riêng cho tỉ lệ {ar}</span>}
      />
    </Section>
  )
}

function VisualInspector({ clip, track, project }: { clip: VisualClip; track: Track; project: Project }) {
  const upd = useUpd(clip)
  const apply = useEditor((s) => s.apply)
  const file = useEditor((s) => s.file)
  const asset = project.assets.find((a) => a.id === clip.assetId)
  const thumb = useThumb(asset, file)
  const scene = project.scenes.find((s) => s.id === clip.sceneId)
  const [prompt, setPrompt] = useState('')
  const [kind, setKind] = useState<'image' | 'video'>('image')
  const [busy, setBusy] = useState(false)
  useEffect(() => setPrompt(asset?.origin.prompt ?? scene?.visual ?? scene?.narration.slice(0, 120) ?? ''), [asset, scene])
  const origin = ORIGIN_LABEL[asset?.origin.type ?? 'local']
  const ar = project.settings.aspectRatio

  const replaceFromFile = async (): Promise<void> => {
    const files = await api.dialog.openFiles({ title: 'Chọn media thay thế', filters: [{ name: 'Video/Ảnh', extensions: ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'jpg', 'jpeg', 'png', 'webp'] }] })
    if (!files[0]) return
    const [pr] = await api.media.probe(files)
    if (!pr || pr.kind === 'audio') return editor().notify('File không phải video/ảnh', 'error')
    apply('Thay media', (d) => replaceClipMedia(d, clip.id, assetFromProbe(pr.path, pr.kind, pr.meta)))
  }
  const generate = async (): Promise<void> => {
    const dir = projectDir()
    if (!dir) return editor().notify('Hãy lưu dự án trước để có thư mục chứa footage AI.', 'error')
    setBusy(true)
    try {
      const a = await api.ai.generateFootage({ projectDir: dir, prompt, kind, aspectRatio: ar, durationSec: clip.duration / 1e6, sceneId: clip.sceneId, keywords: scene?.keywords })
      if (!a) throw new Error('Không nguồn footage nào trả về kết quả.')
      apply('Thay bằng footage AI', (d) => replaceClipMedia(d, clip.id, a))
      editor().notify(`Đã tạo footage (${a.origin.provider})`, 'success')
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Section title={<span>{clip.type === 'video' ? <Video size={12} /> : <ImagePlus size={12} />} {clip.type === 'video' ? 'Video' : 'Ảnh'} · {track.name}</span>}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <div style={{ width: 86, height: 50, borderRadius: 6, overflow: 'hidden', background: '#000', flex: '0 0 auto' }}>{thumb && <img src={thumb} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />}</div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{asset?.name}</div>
            <div style={{ marginTop: 4, display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              <span className={`badge ${origin.cls}`}>{origin.text}</span>
              <span className="badge">{formatClock(clip.duration)}</span>
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
          <button className="btn sm" onClick={() => void replaceFromFile()} disabled={!isDesktop}>
            <RefreshCw size={12} /> Thay media…
          </button>
          <Toggle checked={clip.enabled} onChange={(v) => upd(v ? 'Bật clip' : 'Tắt clip', { enabled: v })} label="Hiển thị" />
        </div>
      </Section>
      <Section title={<span><Wand2 size={12} style={{ verticalAlign: -2 }} /> Footage AI cho cảnh này</span>}>
        <textarea className="textarea" value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Mô tả cảnh quay cần tạo/tìm…" />
        <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
          <Segmented value={kind} onChange={setKind} options={[{ value: 'image', label: 'Ảnh' }, { value: 'video', label: 'Video' }]} />
          <button className="btn sm outline" onClick={() => void generate()} disabled={busy || !prompt.trim() || !isDesktop}>
            <Sparkles size={12} /> {busy ? 'Đang tạo…' : 'Tạo & thay'}
          </button>
        </div>
        <div className="hint" style={{ marginTop: 6 }}>Dùng nguồn trong Cài đặt → Nguồn media &amp; nhạc: kho stock, AI tạo ảnh, lệnh AI local… (luôn có khung tạm dự phòng).</div>
      </Section>
      <LayoutSection clip={clip} ar={ar} withFit />
      {clip.type === 'video' && (
        <Section title="Âm thanh & tốc độ">
          <KfField clip={clip} prop="volume" label="Âm lượng" value={clip.volume} min={0} max={2} step={0.01} onStatic={(v) => upd('Âm lượng', { volume: v }, 'vol')} format={pct} parse={(s) => Number(s) / 100} />
          <Field label="Tắt tiếng">
            <Toggle checked={clip.muted} onChange={(v) => upd('Tắt tiếng', { muted: v })} />
          </Field>
          <Field label="Tốc độ">
            <Slider value={clip.speed} min={0.25} max={4} step={0.05} onChange={(v) => upd('Tốc độ', { speed: v }, 'speed')} format={(v) => `${v.toFixed(2)}×`} />
          </Field>
        </Section>
      )}
      {clip.type === 'video' && project.assets.find((a) => a.id === clip.assetId)?.meta.hasAudio && <AudioFxSection value={clip.audioFx} onChange={(v) => upd('Hiệu ứng âm thanh', { audioFx: v === 'none' ? null : v })} />}
      <Section title="Chuyển cảnh vào">
        <Field label="Kiểu">
          <Select<TransitionType>
            value={clip.transitionIn?.type ?? 'none'}
            options={TRANSITIONS}
            onChange={(v) => upd('Chuyển cảnh', { transitionIn: v === 'none' ? null : { type: v, duration: clip.transitionIn?.duration ?? sec(0.5) } })}
          />
        </Field>
        {clip.transitionIn && (
          <Field label="Thời lượng">
            <Slider value={clip.transitionIn.duration / 1e6} min={0.1} max={2} step={0.05} onChange={(v) => upd('Thời lượng chuyển cảnh', { transitionIn: { duration: sec(v) } }, 'trd')} format={secs} />
          </Field>
        )}
      </Section>
      <MotionSection clip={clip} />
      <Section title="Hiệu ứng & màu">
        <Field label="Zoom chậm">
          <Toggle
            checked={Boolean(clip.kenBurns)}
            onChange={(v) => upd('Zoom chậm', { kenBurns: v ? { fromScale: 1, toScale: 1.2, fromX: 0.5, fromY: 0.5, toX: 0.5, toY: 0.5 } : null })}
          />
        </Field>
        {clip.kenBurns && (
          <>
            <Field label="Mức zoom">
              <Slider value={Math.max(clip.kenBurns.fromScale, clip.kenBurns.toScale)} min={1.02} max={1.6} step={0.01} onChange={(v) => upd('Mức zoom', clip.kenBurns!.toScale >= clip.kenBurns!.fromScale ? { kenBurns: { toScale: v } } : { kenBurns: { fromScale: v } }, 'kb')} format={pct} parse={(s) => Number(s) / 100} />
            </Field>
            <Field label="Hướng">
              <Segmented
                value={clip.kenBurns.toScale >= clip.kenBurns.fromScale ? 'in' : 'out'}
                onChange={(v) => {
                  const kb = clip.kenBurns!
                  const big = Math.max(kb.fromScale, kb.toScale)
                  upd('Hướng zoom', { kenBurns: v === 'in' ? { fromScale: 1, toScale: big } : { fromScale: big, toScale: 1 } })
                }}
                options={[{ value: 'in', label: 'Phóng vào' }, { value: 'out', label: 'Lùi ra' }]}
              />
            </Field>
          </>
        )}
      </Section>
      {(clip.type === 'video' || clip.type === 'image') && <ColorJump title="Màu" summary={`Màu clip: ${colorSummary(clip.color)}`} />}
      <AiBox clip={clip} />
    </>
  )
}

const MOTIONS = (Object.keys(MOTION_LABEL) as MotionType[]).map((m) => ({ value: m, label: MOTION_LABEL[m] }))

/** Chuyển động có sẵn (sticker, logo, ảnh, video): nhún nhảy, lắc lư, phập phồng… + nảy vào */
function MotionSection({ clip }: { clip: VisualClip }) {
  const upd = useUpd(clip)
  const m = clip.motion
  const set = (next: { type?: MotionType; pop?: boolean; amount?: number }, key?: string): void => {
    const merged = { type: m?.type ?? 'none', pop: m?.pop ?? false, amount: m?.amount ?? 1, ...next }
    const empty = merged.type === 'none' && !merged.pop
    upd('Chuyển động', { motion: empty ? null : { type: merged.type, pop: merged.pop, amount: merged.amount } }, key)
  }
  return (
    <Section title="Chuyển động">
      <Field label="Kiểu">
        <Select<MotionType> value={m?.type ?? 'none'} options={MOTIONS} onChange={(v) => set({ type: v })} />
      </Field>
      {m && m.type !== 'none' && (
        <Field label="Mức">
          <Slider value={m.amount ?? 1} min={0.2} max={3} step={0.05} onChange={(v) => set({ amount: v }, 'motion-amt')} format={pct} parse={(s) => Number(s) / 100} />
        </Field>
      )}
      <Field label="Nảy vào">
        <Toggle checked={Boolean(m?.pop)} onChange={(v) => set({ pop: v })} label="Phóng to rồi bật về khi xuất hiện" />
      </Field>
    </Section>
  )
}

const FX_GROUPS = [...new Set(AUDIO_FX.map((f) => f.group))]

/** Hiệu ứng âm thanh: đổi giọng, không gian, màu âm, sửa tiếng (Preview nghe được sau vài giây xử lý) */
function AudioFxSection({ value, onChange }: { value: AudioFxType | undefined; onChange: (v: AudioFxType) => void }) {
  const cur = value ?? 'none'
  return (
    <Section title={<span><AudioLines size={12} style={{ verticalAlign: -2 }} /> Hiệu ứng âm thanh</span>} right={cur !== 'none' ? <button className="btn sm ghost" onClick={() => onChange('none')}>Bỏ</button> : undefined}>
      {FX_GROUPS.map((g) => (
        <div key={g} style={{ marginBottom: 6 }}>
          <div className="hint" style={{ marginBottom: 3 }}>{g}</div>
          <div className="chip-set">
            {AUDIO_FX.filter((f) => f.group === g).map((f) => (
              <button key={f.id} className={`chip-toggle${cur === f.id ? ' on' : ''}`} title={f.hint} onClick={() => onChange(cur === f.id ? 'none' : f.id)}>
                {f.label}
              </button>
            ))}
          </div>
        </div>
      ))}
      {cur !== 'none' && <div className="hint">Preview cần vài giây xử lý lần đầu; video xuất ra áp đúng hiệu ứng này.</div>}
    </Section>
  )
}

function SaveTextPreset({ clip }: { clip: TextClip }) {
  const [name, setName] = useState<string | null>(null)
  const save = async (): Promise<void> => {
    const n = (name ?? '').trim() || clip.text.split('\n')[0].slice(0, 24) || 'Kiểu chữ'
    const preset: TextPreset = {
      id: newId('tp'),
      name: n,
      kind: clip.kind,
      sample: clip.text.split('\n')[0].slice(0, 40) || n,
      style: JSON.parse(JSON.stringify(clip.style)) as TextClip['style'],
      transform: { x: clip.transform.x, y: clip.transform.y, scale: clip.transform.scale },
      ...(clip.animationIn ? { animationIn: { ...clip.animationIn } } : {}),
      ...(clip.animationOut ? { animationOut: { ...clip.animationOut } } : {}),
      createdAt: new Date().toISOString(),
    }
    try {
      await library().save('textPresets', preset)
      editor().notify(`Đã lưu kiểu chữ "${n}" — xem ở tab Văn bản › Kiểu của tôi.`, 'success')
      setName(null)
    } catch (e) {
      editor().notify(`Không lưu được kiểu chữ: ${cleanError(e)}`, 'error')
    }
  }
  if (name === null)
    return (
      <button className="btn sm block" style={{ marginTop: 8 }} onClick={() => setName('')}>
        <BookmarkPlus size={12} /> Lưu kiểu chữ này
      </button>
    )
  return (
    <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
      <input
        className="input"
        autoFocus
        placeholder="Tên kiểu chữ…"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void save()
          if (e.key === 'Escape') setName(null)
        }}
        style={{ flex: 1, minWidth: 0 }}
      />
      <button className="btn sm primary" onClick={() => void save()}>
        Lưu
      </button>
    </div>
  )
}

type RevealUnit = 'none' | NonNullable<TextClip['reveal']>['unit']
const REVEAL_UNITS: { value: RevealUnit; label: string }[] = [
  { value: 'none', label: 'Không' },
  { value: 'word', label: 'Từng từ' },
  { value: 'line', label: 'Từng dòng' },
  { value: 'item', label: 'Từng mục (mỗi dòng gõ)' },
]
const COUNTER_FORMATS: { value: CounterFormat; label: string }[] = [
  { value: 'int', label: 'Số (1.234)' },
  { value: 'vnd', label: 'Tiền (1.590.000đ)' },
  { value: 'k', label: 'Tiền gọn (1.590K)' },
  { value: 'mm:ss', label: 'Phút:giây' },
  { value: 'hh:mm:ss', label: 'Giờ:phút:giây' },
  { value: 'days', label: 'Số ngày' },
]

/** Ô nhập số (sửa xong mới ghi — gõ được dấu trừ, số dở dang) */
function NumInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  // kiểu Việt: dấu chấm ngăn nghìn, dấu phẩy thập phân
  const fmt = (v: number): string => String(v).replace('.', ',')
  const [text, setText] = useState(fmt(value))
  useEffect(() => setText(fmt(value)), [value])
  const commit = (): void => {
    const v = Number(text.trim().replace(/\./g, '').replace(',', '.'))
    if (Number.isFinite(v) && text.trim() !== '') {
      if (v !== value) onChange(v)
    } else setText(fmt(value))
  }
  return <input className="input" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} style={{ width: '100%', minWidth: 0 }} />
}

/** Chữ đồ hoạ: hiện dần, bộ đếm số, gạch ngang (giá cũ), tô màu từ khoá */
function GraphicTextSection({ clip }: { clip: TextClip }) {
  const upd = useUpd(clip)
  const st = clip.style
  const words = clip.text.split(/\s+/).filter(Boolean)
  const emph = new Set(st.emphasis?.words ?? [])
  const toggleWord = (i: number): void => {
    const next = new Set(emph)
    if (next.has(i)) next.delete(i)
    else next.add(i)
    upd('Từ nhấn mạnh', { style: { emphasis: { words: [...next].sort((a, b) => a - b), color: st.emphasis?.color ?? '#FFE14D' } } })
  }
  const guessTo = (): number => {
    const d = clip.text.replace(/[^\d]/g, '')
    return d ? Math.min(1e12, Number(d)) : 100
  }
  const c = clip.counter
  return (
    <Section title="Chữ đồ hoạ">
      <Field label="Hiện dần">
        <Select<RevealUnit> value={clip.reveal?.unit ?? 'none'} options={REVEAL_UNITS} onChange={(v) => upd('Hiện dần', { reveal: v === 'none' ? null : { unit: v } })} />
      </Field>
      {clip.reveal?.unit === 'word' && <div className="hint">{clip.words?.length ? `Theo mốc ${clip.words.length} từ của voice.` : 'Chưa có mốc từ — các từ hiện đều trong 70% đầu clip.'}</div>}
      <Field label="Bộ đếm số">
        <Toggle checked={Boolean(c)} onChange={(v) => upd('Bộ đếm số', { counter: v ? { from: 0, to: guessTo(), format: 'int' } : null })} label="Số chạy" />
      </Field>
      {c && (
        <>
          <Field label="Từ → đến">
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <NumInput value={c.from} onChange={(v) => upd('Bộ đếm: số đầu', { counter: { from: v } })} />
              <span>→</span>
              <NumInput value={c.to} onChange={(v) => upd('Bộ đếm: số cuối', { counter: { to: v } })} />
            </div>
          </Field>
          <Field label="Định dạng">
            <Select<CounterFormat> value={c.format} options={COUNTER_FORMATS} onChange={(v) => upd('Bộ đếm: định dạng', { counter: { format: v } })} />
          </Field>
          <div className="hint">Gõ {'{n}'} trong chữ để chèn số (VD: Còn {'{n}'} ngày); không có {'{n}'} thì số là toàn bộ chữ. Đếm lùi chạy đều theo thời gian thật.</div>
        </>
      )}
      <Field label="Gạch ngang">
        <Toggle checked={Boolean(st.strike)} onChange={(v) => upd('Gạch ngang', { style: { strike: v ? { color: '#FF2D2D', width: 6, animUs: sec(0.4) } : null } })} label="Giá cũ" />
      </Field>
      {st.strike && (
        <>
          <Field label="Màu gạch">
            <ColorField value={st.strike.color} onChange={(v) => upd('Màu gạch ngang', { style: { strike: { color: v } } }, 'strike-c')} />
          </Field>
          <Field label="Độ dày">
            <Slider value={st.strike.width} min={1} max={20} step={0.5} onChange={(v) => upd('Độ dày gạch', { style: { strike: { width: v } } }, 'strike-w')} format={(v) => String(v)} />
          </Field>
          <Field label="Gạch chạy">
            <Toggle checked={Boolean(st.strike.animUs)} onChange={(v) => upd('Gạch chạy dần', { style: { strike: { animUs: v ? sec(0.4) : null } } })} />
          </Field>
          {Boolean(st.strike.animUs) && (
            <Field label="Thời gian gạch">
              <Slider value={(st.strike.animUs ?? 0) / 1e6} min={0.1} max={2} step={0.05} onChange={(v) => upd('Thời gian gạch', { style: { strike: { animUs: sec(v) } } }, 'strike-t')} format={secs} />
            </Field>
          )}
        </>
      )}
      <Field label="Nhấn mạnh">
        <Toggle checked={Boolean(st.emphasis)} onChange={(v) => upd('Nhấn mạnh từ', { style: { emphasis: v ? { words: words.map((w, i) => (/\d/.test(w) ? i : -1)).filter((i) => i >= 0), color: '#FFE14D' } : null } })} label="Tô màu từ khoá" />
      </Field>
      {st.emphasis && (
        <>
          <Field label="Màu nhấn">
            <ColorField value={st.emphasis.color} onChange={(v) => upd('Màu nhấn mạnh', { style: { emphasis: { color: v } } }, 'emph-c')} />
          </Field>
          <div className="chip-set" style={{ marginBottom: 4 }}>
            {words.slice(0, 40).map((w, i) => (
              <button key={i} className={`chip-toggle${emph.has(i) ? ' on' : ''}`} onClick={() => toggleWord(i)}>
                {w}
              </button>
            ))}
          </div>
          <div className="hint">Bấm vào từ để bật/tắt tô màu.</div>
        </>
      )}
    </Section>
  )
}

function TextInspector({ clip, project }: { clip: TextClip; project: Project }) {
  const upd = useUpd(clip)
  const apply = useEditor((s) => s.apply)
  const st = clip.style
  const applyAll = (): void =>
    apply('Áp dụng kiểu chữ cho cùng loại', (d) => {
      for (const t of d.tracks) for (const c of t.clips) {
        if (c.type !== 'text' || c.kind !== clip.kind || c.id === clip.id) continue
        c.style = JSON.parse(JSON.stringify(clip.style)) as TextClip['style']
        c.transform = { ...c.transform, x: clip.transform.x, y: clip.transform.y, scale: clip.transform.scale }
        if (clip.animationIn) c.animationIn = { ...clip.animationIn }
        else delete c.animationIn
        if (clip.animationOut) c.animationOut = { ...clip.animationOut }
        else delete c.animationOut
      }
    })
  return (
    <>
      <Section title={<span><Type size={12} /> Văn bản</span>} right={<span className="badge">{formatClock(clip.duration)}</span>}>
        <textarea className="textarea" data-text-edit value={clip.text} onChange={(e) => upd('Sửa chữ', { text: e.target.value }, 'text')} rows={3} />
        <Field label="Loại">
          <Select<TextKind>
            value={clip.kind}
            onChange={(v) => upd('Đổi loại chữ', { kind: v })}
            options={[
              { value: 'subtitle', label: 'Phụ đề' },
              { value: 'title', label: 'Tiêu đề' },
              { value: 'caption', label: 'Chú thích' },
              { value: 'lower-third', label: 'Lower third' },
            ]}
          />
        </Field>
      </Section>
      <Section title="Kiểu chữ" right={<button className="btn sm ghost" onClick={applyAll}>Áp dụng cho mọi {clip.kind === 'subtitle' ? 'phụ đề' : 'chữ cùng loại'}</button>}>
        <Field label="Phông">
          <FontPicker value={st.fontFamily} onChange={(v) => upd('Đổi phông', { style: { fontFamily: v } })} />
        </Field>
        <Field label="Cỡ chữ">
          <Slider value={st.fontSize} min={12} max={220} step={1} onChange={(v) => upd('Cỡ chữ', { style: { fontSize: v } }, 'fs')} format={(v) => String(Math.round(v))} />
        </Field>
        <Field label="Độ đậm">
          <Select
            value={String(nearestWeight(findFont(st.fontFamily), st.fontWeight))}
            onChange={(v) => upd('Độ đậm', { style: { fontWeight: Number(v) } })}
            options={(findFont(st.fontFamily)?.weights ?? [400, 500, 600, 700, 800, 900]).map((w) => ({ value: String(w), label: WEIGHT_LABEL[w] ?? String(w) }))}
          />
        </Field>
        <Field label="Màu chữ">
          <ColorField value={st.color} onChange={(v) => upd('Màu chữ', { style: { color: v } }, 'color')} />
        </Field>
        <Field label="Căn lề">
          <Segmented value={st.align} onChange={(v) => upd('Căn lề', { style: { align: v } })} options={[{ value: 'left', label: 'Trái' }, { value: 'center', label: 'Giữa' }, { value: 'right', label: 'Phải' }]} />
        </Field>
        <Field label="Định dạng">
          <div style={{ display: 'flex', gap: 14 }}>
            <Toggle checked={st.italic} onChange={(v) => upd('Nghiêng', { style: { italic: v } })} label="Nghiêng" />
            <Toggle checked={st.uppercase} onChange={(v) => upd('In hoa', { style: { uppercase: v } })} label="IN HOA" />
          </div>
        </Field>
        <Field label="Bề rộng">
          <Slider value={st.maxWidth} min={0.2} max={1} step={0.01} onChange={(v) => upd('Bề rộng chữ', { style: { maxWidth: v } }, 'mw')} format={pct} parse={(s) => Number(s) / 100} />
        </Field>
        <Field label="Viền chữ">
          <Toggle checked={Boolean(st.stroke && st.stroke.width > 0)} onChange={(v) => upd('Viền chữ', { style: { stroke: v ? { color: st.stroke?.color ?? '#000000', width: 6 } : null } })} />
        </Field>
        {st.stroke && st.stroke.width > 0 && (
          <>
            <Field label="Màu viền">
              <ColorField value={st.stroke.color} onChange={(v) => upd('Màu viền', { style: { stroke: { color: v } } }, 'sc')} />
            </Field>
            <Field label="Độ dày viền">
              <Slider value={st.stroke.width} min={1} max={20} step={0.5} onChange={(v) => upd('Độ dày viền', { style: { stroke: { width: v } } }, 'sw')} format={(v) => String(v)} />
            </Field>
          </>
        )}
        <Field label="Nền chữ">
          <Toggle checked={Boolean(st.background)} onChange={(v) => upd('Nền chữ', { style: { background: v ? { color: 'rgba(0,0,0,0.6)', padding: 14, radius: 8 } : null } })} />
        </Field>
        {st.background && (
          <Field label="Màu nền">
            <ColorField value={st.background.color} onChange={(v) => upd('Màu nền chữ', { style: { background: { color: v } } }, 'bgc')} />
          </Field>
        )}
        {st.background && (
          <Field label="Viền hộp">
            <Toggle checked={Boolean(st.background.border && st.background.border.width > 0)} onChange={(v) => upd('Viền hộp', { style: { background: { border: v ? { color: st.background?.border?.color ?? '#1A1A1A', width: 6 } : null } } })} />
          </Field>
        )}
        {st.background?.border && st.background.border.width > 0 && (
          <>
            <Field label="Màu viền hộp">
              <ColorField value={st.background.border.color} onChange={(v) => upd('Màu viền hộp', { style: { background: { border: { color: v } } } }, 'bbc')} />
            </Field>
            <Field label="Độ dày viền hộp">
              <Slider value={st.background.border.width} min={1} max={24} step={0.5} onChange={(v) => upd('Độ dày viền hộp', { style: { background: { border: { width: v } } } }, 'bbw')} format={(v) => String(v)} />
            </Field>
          </>
        )}
        <Field label="Đổ bóng">
          <Toggle checked={Boolean(st.shadow)} onChange={(v) => upd('Đổ bóng', { style: { shadow: v ? { color: 'rgba(0,0,0,0.55)', blur: 10, offsetX: 0, offsetY: 3 } : null } })} />
        </Field>
        <Field label="Karaoke">
          <Toggle checked={Boolean(st.highlight)} onChange={(v) => upd('Karaoke', { style: { highlight: v ? { color: '#FFE14D' } : null } })} label="Tô màu theo lời đọc" />
        </Field>
        {st.highlight && (
          <Field label="Màu tô">
            <ColorField value={st.highlight.color} onChange={(v) => upd('Màu karaoke', { style: { highlight: { color: v } } }, 'hl')} />
          </Field>
        )}
        {st.highlight && <div className="hint">{clip.words?.length ? `Theo mốc ${clip.words.length} từ của voice.` : 'Chưa có mốc từ của voice — chia đều theo số ký tự.'}</div>}
        <SaveTextPreset clip={clip} />
      </Section>
      <LayoutSection clip={clip} ar={project.settings.aspectRatio} withFit={false} />
      <Section title="Hoạt ảnh">
        <Field label="Xuất hiện">
          <Select<TextAnimationType> value={clip.animationIn?.type ?? 'none'} options={TEXT_ANIMS} onChange={(v) => upd('Hoạt ảnh vào', { animationIn: v === 'none' ? null : { type: v, duration: clip.animationIn?.duration ?? sec(0.3) } })} />
        </Field>
        {clip.animationIn && (
          <Field label="Thời gian vào">
            <Slider value={clip.animationIn.duration / 1e6} min={0.1} max={2} step={0.05} onChange={(v) => upd('Thời gian hoạt ảnh', { animationIn: { duration: sec(v) } }, 'ain')} format={secs} />
          </Field>
        )}
        <Field label="Biến mất">
          <Select<TextAnimationType> value={clip.animationOut?.type ?? 'none'} options={TEXT_ANIMS} onChange={(v) => upd('Hoạt ảnh ra', { animationOut: v === 'none' ? null : { type: v, duration: clip.animationOut?.duration ?? sec(0.25) } })} />
        </Field>
        {clip.animationOut && (
          <Field label="Thời gian ra">
            <Slider value={clip.animationOut.duration / 1e6} min={0.1} max={2} step={0.05} onChange={(v) => upd('Thời gian hoạt ảnh', { animationOut: { duration: sec(v) } }, 'aout')} format={secs} />
          </Field>
        )}
      </Section>
      <GraphicTextSection clip={clip} />
      <AiBox clip={clip} />
    </>
  )
}

function AudioInspector({ clip, track, project }: { clip: AudioClip; track: Track; project: Project }) {
  const upd = useUpd(clip)
  const apply = useEditor((s) => s.apply)
  const [text, setText] = useState(clip.voice?.text ?? '')
  const [busy, setBusy] = useState(false)
  useEffect(() => setText(clip.voice?.text ?? ''), [clip.id, clip.voice?.text])
  const scene = project.scenes.find((s) => s.id === clip.sceneId)
  const reflow = clip.voice?.autoReflow ?? true

  const regenerate = async (): Promise<void> => {
    const dir = projectDir()
    if (!dir) return editor().notify('Hãy lưu dự án trước.', 'error')
    setBusy(true)
    try {
      const r = await api.ai.regenerateVoice({ projectDir: dir, text, sceneId: clip.sceneId })
      apply('Tạo lại voice', (d) => {
        const a = addAsset(d, r.asset)
        retimeVoiceClip(d, clip.id, { assetId: a.id, sourceIn: 0, duration: a.meta.duration ?? clip.duration, words: r.words, text }, { reflow })
        if (clip.sceneId) rebuildSceneSubtitles(d, clip.sceneId, text)
        const c = findClip(d, clip.id)?.clip
        if (c?.type === 'audio' && c.voice) c.voice.source = 'tts'
      })
      editor().notify('Đã tạo lại voice & căn nhịp lại timeline', 'success')
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  const replaceFile = async (): Promise<void> => {
    const files = await api.dialog.openFiles({ title: 'Chọn file voice mới', filters: [{ name: 'Âm thanh', extensions: ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'mp4', 'mov'] }] })
    if (!files[0]) return
    const [pr] = await api.media.probe(files)
    if (!pr?.meta.hasAudio) return editor().notify('File không có âm thanh', 'error')
    apply('Thay file voice', (d) => {
      const a = addAsset(d, assetFromProbe(pr.path, 'audio', { ...pr.meta, hasVideo: false }, { type: 'local' }, { tags: ['voice'] }))
      retimeVoiceClip(d, clip.id, { assetId: a.id, sourceIn: 0, duration: a.meta.duration ?? clip.duration, words: [] }, { reflow })
      if (clip.sceneId) rebuildSceneSubtitles(d, clip.sceneId, text)
    })
    editor().notify('Đã thay voice — phân cảnh & các phần sau đã tự căn lại', 'success')
  }

  return (
    <>
      <Section title={<span>{clip.voice ? <Mic size={12} /> : <AudioLines size={12} />} {clip.voice ? 'Voice' : 'Âm thanh'} · {track.name}</span>} right={<span className="badge">{formatClock(clip.duration)}</span>}>
        <KfField clip={clip} prop="volume" label="Âm lượng" value={clip.volume} min={0} max={2} step={0.01} onStatic={(v) => upd('Âm lượng', { volume: v }, 'vol')} format={pct} parse={(s) => Number(s) / 100} />
        <div style={{ margin: '4px 0 8px' }}>
          <KeyframeNav clip={clip} />
        </div>
        <Field label="Cả track">
          <Slider value={track.volume} min={0} max={2} step={0.01} onChange={(v) => apply('Âm lượng track', (d) => updateTrack(d, track.id, { volume: v }), { key: `${track.id}:tvol` })} format={pct} parse={(s) => Number(s) / 100} />
        </Field>
        {Boolean(clip.keyframes?.volume?.length) && <div className="hint">Clip này có điểm tự nhỏ dưới lời (◆). Muốn to / nhỏ cả bài mà vẫn giữ chỗ nhỏ dưới lời → kéo «Cả track».</div>}
        <Field label="Tắt tiếng">
          <Toggle checked={clip.muted} onChange={(v) => upd('Tắt tiếng', { muted: v })} />
        </Field>
        <Field label="Fade vào">
          <Slider value={clip.fadeIn / 1e6} min={0} max={5} step={0.05} onChange={(v) => upd('Fade vào', { fadeIn: sec(v) }, 'fi')} format={secs} />
        </Field>
        <Field label="Fade ra">
          <Slider value={clip.fadeOut / 1e6} min={0} max={5} step={0.05} onChange={(v) => upd('Fade ra', { fadeOut: sec(v) }, 'fo')} format={secs} />
        </Field>
      </Section>
      <AudioFxSection value={clip.audioFx} onChange={(v) => upd('Hiệu ứng âm thanh', { audioFx: v === 'none' ? null : v })} />
      {clip.voice && (
        <Section title={<span><FileAudio size={12} /> Lời thoại & voice</span>}>
          {scene && (
            <div className="hint" style={{ marginBottom: 6 }}>
              Phân cảnh {scene.index + 1}
              {scene.title ? ` — ${scene.title}` : ''} · {formatClock(scene.duration)}
            </div>
          )}
          <textarea className="textarea" rows={4} value={text} onChange={(e) => setText(e.target.value)} />
          <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
            <button className="btn sm outline" onClick={() => void regenerate()} disabled={busy || !text.trim() || !isDesktop}>
              <Sparkles size={12} /> {busy ? 'Đang tạo…' : 'Tạo lại voice (TTS)'}
            </button>
            <button className="btn sm" onClick={() => void replaceFile()} disabled={!isDesktop}>
              <RefreshCw size={12} /> Thay file voice…
            </button>
            <button
              className="btn sm ghost"
              disabled={!clip.sceneId}
              onClick={() =>
                apply('Cập nhật phụ đề', (d) => {
                  const c = findClip(d, clip.id)?.clip
                  if (c?.type === 'audio' && c.voice) c.voice.text = text
                  if (clip.sceneId) rebuildSceneSubtitles(d, clip.sceneId, text)
                })
              }
            >
              Cập nhật phụ đề
            </button>
          </div>
          <div style={{ marginTop: 10 }}>
            <Toggle checked={reflow} onChange={(v) => upd('Tự căn nhịp', { voice: { autoReflow: v } })} label="Tự căn nhịp các phần liên quan khi sửa/đổi voice" />
          </div>
          <div className="hint" style={{ marginTop: 6 }}>Kéo mép clip voice trên timeline cũng tự co/giãn phân cảnh và dời các phần phía sau.</div>
        </Section>
      )}
      <AiBox clip={clip} />
    </>
  )
}

function EffectInspector({ clip }: { clip: EffectClip }) {
  const upd = useUpd(clip)
  const project = useEditor((s) => s.project)!
  // lớp "Màu toàn bài": sửa bằng thanh chỉnh màu toàn bài
  if (clip.effect === 'grade') return <ColorJump title="Lớp Màu toàn bài" summary={`Màu toàn bài: ${colorSummary(projectGrade(project))}`} />
  return (
    <Section title="Hiệu ứng">
      <Field label="Loại">
        <Select
          value={clip.effect}
          onChange={(v) => upd('Đổi hiệu ứng', { effect: v })}
          options={[
            { value: 'grayscale', label: 'Đen trắng' },
            { value: 'sepia', label: 'Màu cổ điển' },
            { value: 'blur', label: 'Làm mờ' },
            { value: 'vignette', label: 'Tối viền' },
          ]}
        />
      </Field>
      <Field label="Cường độ">
        <Slider value={clip.intensity} min={0} max={1} step={0.01} onChange={(v) => upd('Cường độ', { intensity: v }, 'int')} format={pct} parse={(s) => Number(s) / 100} />
      </Field>
    </Section>
  )
}

function ProjectInspector({ project }: { project: Project }) {
  const apply = useEditor((s) => s.apply)
  const styles = useEditor((s) => s.styles)
  const activeStyleId = useEditor((s) => s.activeStyleId)
  const busy = useEditor((s) => s.busy)
  const total = projectDuration(project)
  const gen = project.generation
  const learn = (): void => void learnFromProject()
  return (
    <>
      <Section title="Dự án">
        <Field label="Tên">
          <input className="input" value={project.name} onChange={(e) => apply('Đổi tên dự án', (d) => void (d.name = e.target.value), { key: 'name' })} />
        </Field>
        <Field label="Thời lượng">
          <span>
            {formatClock(total)} <span className="badge accent">Tự động theo voice/kịch bản</span>
          </span>
        </Field>
      </Section>
      <Section title="Định dạng video">
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          {(Object.keys(ASPECT_PRESETS) as AspectRatio[]).map((ar) => {
            const pr = ASPECT_PRESETS[ar]
            const on = project.settings.aspectRatio === ar
            return (
              <div key={ar} className={`list-item ${on ? 'on' : ''}`} style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 4 }} onClick={() => apply(`Đổi tỉ lệ ${ar}`, (d) => setAspectRatio(d, ar))}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <div style={{ width: ar === '16:9' ? 28 : 12, height: ar === '16:9' ? 16 : 22, border: '2px solid currentColor', borderRadius: 3, color: on ? 'var(--accent)' : 'var(--muted)' }} />
                  <b>{pr.label}</b>
                </div>
                <span className="hint">{pr.platform} · {pr.width}×{pr.height}</span>
              </div>
            )
          })}
        </div>
        <Field label="Khung/giây">
          <Select value={String(project.settings.fps)} onChange={(v) => apply('Đổi fps', (d) => void (d.settings.fps = Number(v)))} options={['24', '25', '30', '50', '60'].map((f) => ({ value: f, label: `${f} fps` }))} />
        </Field>
        <Field label="Màu nền">
          <ColorField value={project.settings.background} onChange={(v) => apply('Màu nền', (d) => void (d.settings.background = v), { key: 'bg' })} />
        </Field>
      </Section>
      <ColorJump title="Màu toàn bài" summary={colorSummary(projectGrade(project))} />
      <Section title={<span><GraduationCap size={12} /> Học kiểu edit</span>}>
        <div className="hint" style={{ marginBottom: 8 }}>
          Sau khi bạn sửa xong bản AI dựng, bấm để kiểu edit <b>{project.style?.name ?? styles.find((s) => s.id === activeStyleId)?.name}</b> học nhịp cắt, chuyển cảnh, phụ đề, nhạc… và rút <b>bài học</b> từ những chỗ bạn đổi hình, sửa chữ (so với bản AI gốc).
        </div>
        <button className="btn sm outline" onClick={() => void learn()}>
          <Brain size={12} /> Học từ bản chỉnh sửa này
        </button>
      </Section>
      {project.scenes.length > 0 && (
        <Section title={`Phân cảnh (${project.scenes.length})`}>
          {project.scenes.map((s) => (
            <div key={s.id} className="list-item" style={{ alignItems: 'flex-start' }} onClick={() => editor().setPlayhead(s.start)}>
              <b style={{ color: 'var(--accent)', minWidth: 18 }}>{s.index + 1}</b>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 600 }}>{s.title ?? s.narration.slice(0, 40)}</div>
                <div className="hint" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.narration || s.directives.map((d) => d.value).join(' · ')}</div>
              </div>
              <span className="badge" title="Nguồn thời lượng">{formatClock(s.duration)}</span>
              <button
                className="icon-btn"
                title="Dựng lại hình phân cảnh bằng AI (giữ clip bạn đã chỉnh)"
                disabled={!isDesktop || Boolean(busy)}
                onClick={(e) => {
                  e.stopPropagation()
                  void redoSceneAction(s.id)
                }}
              >
                <Wand2 size={13} />
              </button>
            </div>
          ))}
        </Section>
      )}
      {gen && (
        <Section title={<span><Sparkles size={12} /> Lần dựng AI</span>}>
          <div className="kv">
            {Object.entries(gen.providers).flatMap(([k, v]) => [<div key={`k${k}`}>{k.toUpperCase()}</div>, <div key={`v${k}`}>{v}</div>])}
            {Object.entries(gen.stats).flatMap(([k, v]) => [<div key={`sk${k}`}>{k}</div>, <div key={`sv${k}`}>{v}</div>])}
          </div>
          {gen.warnings.length > 0 && (
            <div className="callout warn" style={{ marginTop: 8 }}>
              {gen.warnings.slice(0, 6).map((w, i) => (
                <div key={i} style={{ marginBottom: 4 }}>
                  <AlertTriangle size={11} /> {w}
                </div>
              ))}
            </div>
          )}
        </Section>
      )}
    </>
  )
}

export function Inspector() {
  const project = useEditor((s) => s.project)!
  const selection = useEditor((s) => s.selection)
  const apply = useEditor((s) => s.apply)
  const ref = selection.length === 1 ? findClip(project, selection[0]) : null
  let body
  if (selection.length > 1) {
    body = (
      <Section title={`${selection.length} clip đang chọn`}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button className="btn sm danger" onClick={() => apply('Xoá clip', (d) => deleteClips(d, selection, { magnet: editor().magnet }))}>
            Xoá
          </button>
          {TRANSITIONS.slice(1, 3).map((t) => (
            <button
              key={t.value}
              className="btn sm"
              onClick={() =>
                apply(`Chuyển cảnh ${t.label}`, (d) => {
                  for (const id of selection) {
                    const c = findClip(d, id)?.clip
                    if (c && (c.type === 'video' || c.type === 'image')) c.transitionIn = { type: t.value, duration: sec(0.5) }
                  }
                })
              }
            >
              {t.label}
            </button>
          ))}
        </div>
      </Section>
    )
  } else if (!ref) {
    body = <ProjectInspector project={project} />
  } else {
    const c = ref.clip
    body =
      c.type === 'video' || c.type === 'image' ? (
        <VisualInspector clip={c} track={ref.track} project={project} />
      ) : c.type === 'text' ? (
        <TextInspector clip={c} project={project} />
      ) : c.type === 'audio' ? (
        <AudioInspector clip={c} track={ref.track} project={project} />
      ) : (
        <EffectInspector clip={c} />
      )
  }
  return (
    <div className="panel inspector">
      <div className="panel-head">{ref ? 'Thuộc tính' : selection.length > 1 ? 'Nhiều clip' : 'Chi tiết dự án'}</div>
      <div className="panel-body">{body}</div>
    </div>
  )
}
