/**
 * SỬA HÀNG LOẠT: lọc theo nhóm (phụ đề / chữ AI & tít / box tin tức) → đổi kiểu chung một lần: kiểu nhanh (bấm là đổi
 * cả phông, màu, viền, box, karaoke, hiệu ứng), phông, độ đậm, box, màu, viền, đổ bóng, karaoke, cỡ chữ, vị trí dọc,
 * hiệu ứng vào / ra, hiện từng từ; «Xem thử» phát đoạn chữ đầu; tìm & thay chính tả; sửa chữ từng dòng.
 */
import { Play, Replace, SpellCheck } from 'lucide-react'
import { useMemo, useState } from 'react'
import { findFont, nearestWeight } from '@shared/fonts'
import type { TextAnimationType, TextClip } from '@shared/schema/project'
import { formatClock, sec } from '@shared/time'
import { findClip } from '@shared/timeline/ops'
import { countMatches, DEFAULT_BOX, findPattern, replaceAllText, restyleTexts, setClipText, TEXT_ANIM_OPTIONS, TEXT_PRESETS, textItems, type TextGroup, type TextPreset, type TextStylePatch } from '@shared/timeline/text-fix'
import { editor, useEditor } from '../store/editor'
import { FontPicker } from './FontPicker'
import { ColorField, Modal, Segmented, Select, Slider, Toggle, secs } from './ui'

const WEIGHT_LABEL: Record<number, string> = { 400: 'Thường', 500: 'Vừa', 600: 'Hơi đậm', 700: 'Đậm', 800: 'Rất đậm', 900: 'Đậm nhất' }

/** nút kiểu nhanh — vẽ chữ mẫu đúng màu / viền / box */
function PresetChip({ p, onClick }: { p: TextPreset; onClick: () => void }) {
  const s = p.sample
  const stroke = s.stroke ? `-1.5px -1.5px 0 ${s.stroke}, 1.5px -1.5px 0 ${s.stroke}, -1.5px 1.5px 0 ${s.stroke}, 1.5px 1.5px 0 ${s.stroke}` : undefined
  return (
    <button className="tf-preset" onClick={onClick} title={`Áp kiểu «${p.label}» cho cả nhóm (⌘Z để hoàn tác)`}>
      <span className="tf-preset-demo" style={{ background: s.box ?? undefined }}>
        <b style={{ color: s.color, textShadow: stroke, textTransform: s.upper ? 'uppercase' : undefined }}>Chữ</b>
        {s.hl && <b style={{ color: s.hl, textShadow: stroke, textTransform: s.upper ? 'uppercase' : undefined, marginLeft: 5 }}>mẫu</b>}
      </span>
      <span className="tf-preset-name">{p.label}</span>
    </button>
  )
}

const KIND: Record<TextClip['kind'], string> = { subtitle: 'Phụ đề', title: 'Tít', caption: 'Chữ', 'lower-third': 'Tên' }
const GROUP: Record<TextGroup, string> = { subtitle: 'Phụ đề', text: 'Chữ AI & tít', newsbox: 'Box tin tức' }
const MAX_ROWS = 500
type Filter = 'all' | TextGroup

export function TextFixDialog() {
  const project = useEditor((s) => s.project)
  const apply = useEditor((s) => s.apply)
  const [find, setFind] = useState('')
  const [repl, setRepl] = useState('')
  const [matchCase, setMatchCase] = useState(false)
  const [wholeWord, setWholeWord] = useState(true)
  const [filter, setFilter] = useState<Filter>('subtitle')
  const o = { matchCase, wholeWord }
  const items = useMemo(() => (project ? textItems(project) : []), [project])
  const counts = useMemo(() => {
    const n: Record<TextGroup, number> = { subtitle: 0, text: 0, newsbox: 0 }
    for (const x of items) n[x.group]++
    return n
  }, [items])
  // nhóm đang chọn không còn dòng nào → xem tất cả
  const group: Filter = filter !== 'all' && !counts[filter] ? 'all' : filter
  const inGroup = group === 'all' ? items : items.filter((x) => x.group === group)
  const re = findPattern(find, o)
  const shown = re ? inGroup.filter((x) => x.text.normalize('NFC').search(new RegExp(re.source, re.flags.replace('g', ''))) >= 0) : inGroup
  const hits = project && re ? countMatches(project, find, o) : 0
  const first = useMemo(() => {
    const id = inGroup[0]?.clipId
    const c = project && id ? findClip(project, id)?.clip : undefined
    return c?.type === 'text' ? c : null
  }, [project, inGroup])
  if (!project) return null
  const close = (): void => editor().set('dialog', null)
  const replaceAll = (): void => {
    let n = 0
    apply('Thay chữ hàng loạt', (d) => void (n = replaceAllText(d, find, repl, o)))
    editor().notify(n ? `Đã thay ${n} chỗ «${find.trim()}» → «${repl}»` : 'Không có chỗ nào để thay', n ? 'success' : 'info')
  }
  const restyle = (label: string, patch: TextStylePatch, key: string): void => {
    const ids = new Set(inGroup.map((x) => x.clipId))
    apply(label, (d) => void restyleTexts(d, ids, patch), { key: `batch:${group}:${key}` })
  }
  const jump = (id: string, start: number): void => {
    editor().setPlayhead(start)
    editor().select([id])
  }
  /** phát thử từ dòng đầu của nhóm (lùi 0,3 s để thấy hiệu ứng vào) */
  const preview = (): void => {
    const x = inGroup[0]
    if (!x) return
    editor().setPlaying(false)
    editor().setPlayhead(Math.max(0, x.start - sec(0.3)))
    editor().setPlaying(true)
  }
  const anim = (which: 'in' | 'out', type: TextAnimationType, duration?: number): void => {
    const cur = which === 'in' ? first?.animationIn : first?.animationOut
    const dur = duration ?? cur?.duration ?? sec(which === 'in' ? 0.25 : 0.18)
    restyle(which === 'in' ? 'Hiệu ứng vào hàng loạt' : 'Hiệu ứng ra hàng loạt', which === 'in' ? { animIn: type === 'none' ? null : { type, duration: dur } } : { animOut: type === 'none' ? null : { type, duration: dur } }, `anim-${which}${duration !== undefined ? '-t' : ''}`)
  }
  const st = first?.style
  const filters: { value: Filter; label: string }[] = [
    { value: 'all', label: `Tất cả (${items.length})` },
    ...(['subtitle', 'text', 'newsbox'] as const).filter((g) => counts[g]).map((g) => ({ value: g as Filter, label: `${GROUP[g]} (${counts[g]})` })),
  ]
  return (
    <Modal
      title="Sửa hàng loạt — phụ đề, chữ AI, box"
      icon={<SpellCheck size={16} color="var(--accent)" />}
      onClose={close}
      width={780}
      footer={
        <button className="btn" onClick={close}>
          Xong
        </button>
      }
    >
      <div className="tf-opts" style={{ marginTop: 0 }}>
        <Segmented<Filter> value={group} onChange={setFilter} options={filters} />
      </div>
      {st && (
        <div className="tf-style">
          <div className="tf-style-head">
            Kiểu chung cho <b>{inGroup.length}</b> dòng {group === 'all' ? '' : `«${GROUP[group]}»`}
            <span className="hint" style={{ margin: '0 0 0 8px' }}>
              đang hiện kiểu của dòng đầu · đổi ô nào thì mọi dòng đổi ô đó · ⌘Z để hoàn tác
            </span>
            <button className="btn sm" style={{ marginLeft: 'auto' }} onClick={preview} title="Phát từ dòng đầu của nhóm để xem cỡ chữ và hiệu ứng trên trình phát">
              <Play size={12} /> Xem thử
            </button>
          </div>
          <div className="tf-presets">
            {TEXT_PRESETS.map((p) => (
              <PresetChip key={p.id} p={p} onClick={() => restyle(`Kiểu «${p.label}» hàng loạt`, p.patch, `preset-${p.id}`)} />
            ))}
          </div>
          <div className="tf-style-grid">
            <label>Phông</label>
            <div className="tf-cell">
              <div style={{ flex: 1, minWidth: 180 }}>
                <FontPicker value={st.fontFamily} onChange={(v) => restyle('Đổi phông hàng loạt', { fontFamily: v }, 'font')} />
              </div>
              <Select
                value={String(nearestWeight(findFont(st.fontFamily), st.fontWeight))}
                onChange={(v) => restyle('Đổi độ đậm hàng loạt', { fontWeight: Number(v) }, 'weight')}
                options={(findFont(st.fontFamily)?.weights ?? [400, 500, 600, 700, 800, 900]).map((w) => ({ value: String(w), label: WEIGHT_LABEL[w] ?? String(w) }))}
              />
            </div>
            <label>Box nền</label>
            <div className="tf-cell">
              <Toggle checked={Boolean(st.background)} onChange={(v) => restyle(v ? 'Bật box chữ hàng loạt' : 'Tắt box chữ hàng loạt', { box: v, ...(v ? { boxColor: st.background?.color ?? DEFAULT_BOX } : {}) }, 'box')} label={st.background ? 'Bật' : 'Tắt'} />
              {st.background && <ColorField value={st.background.color} onChange={(v) => restyle('Đổi màu box hàng loạt', { boxColor: v }, 'boxColor')} />}
            </div>
            <label>Màu chữ</label>
            <div className="tf-cell">
              <ColorField value={st.color} onChange={(v) => restyle('Đổi màu chữ hàng loạt', { color: v }, 'color')} />
              <Toggle checked={st.uppercase} onChange={(v) => restyle('In hoa hàng loạt', { uppercase: v }, 'upper')} label="In hoa" />
            </div>
            <label>Viền chữ</label>
            <div className="tf-cell">
              <ColorField value={st.stroke?.color ?? '#000000'} onChange={(v) => restyle('Đổi màu viền hàng loạt', { strokeColor: v, ...(st.stroke?.width ? {} : { strokeWidth: 6 }) }, 'strokeColor')} />
              <div style={{ flex: 1, minWidth: 140 }}>
                <Slider value={st.stroke?.width ?? 0} min={0} max={20} step={1} format={(v) => `${Math.round(v)}`} onChange={(v) => restyle('Đổi độ dày viền hàng loạt', { strokeWidth: v }, 'strokeWidth')} />
              </div>
            </div>
            <label>Karaoke</label>
            <div className="tf-cell">
              <Toggle checked={Boolean(st.highlight)} onChange={(v) => restyle(v ? 'Bật karaoke hàng loạt' : 'Tắt karaoke hàng loạt', { highlight: v ? (st.highlight?.color ?? '#FFE14D') : null }, 'hl')} label={st.highlight ? 'Từ đang nói đổi màu' : 'Tắt'} />
              {st.highlight && <ColorField value={st.highlight.color} onChange={(v) => restyle('Đổi màu karaoke hàng loạt', { highlight: v }, 'hlColor')} />}
              <Toggle checked={Boolean(st.shadow)} onChange={(v) => restyle(v ? 'Bật đổ bóng hàng loạt' : 'Tắt đổ bóng hàng loạt', { shadow: v }, 'shadow')} label="Đổ bóng" />
            </div>
            <label>Cỡ chữ</label>
            <Slider value={st.fontSize} min={16} max={160} step={1} format={(v) => `${Math.round(v)}`} onChange={(v) => restyle('Đổi cỡ chữ hàng loạt', { fontSize: v }, 'size')} />
            <label>Vị trí dọc</label>
            <Slider value={first.transform.y} min={0.05} max={0.95} step={0.005} format={(v) => `${Math.round(v * 1000) / 10}%`} parse={(s) => Number(s) / 100} onChange={(v) => restyle('Dời chữ hàng loạt', { y: v }, 'y')} />
            <label>Hiệu ứng vào</label>
            <div className="tf-cell">
              <Select<TextAnimationType> value={first.animationIn?.type ?? 'none'} options={TEXT_ANIM_OPTIONS} onChange={(v) => anim('in', v)} />
              {first.animationIn && (
                <div style={{ flex: 1, minWidth: 140 }}>
                  <Slider value={first.animationIn.duration / 1e6} min={0.1} max={1.5} step={0.05} format={secs} onChange={(v) => anim('in', first.animationIn!.type, sec(v))} />
                </div>
              )}
            </div>
            <label>Hiệu ứng ra</label>
            <div className="tf-cell">
              <Select<TextAnimationType> value={first.animationOut?.type ?? 'none'} options={TEXT_ANIM_OPTIONS} onChange={(v) => anim('out', v)} />
              {first.animationOut && (
                <div style={{ flex: 1, minWidth: 140 }}>
                  <Slider value={first.animationOut.duration / 1e6} min={0.1} max={1.5} step={0.05} format={secs} onChange={(v) => anim('out', first.animationOut!.type, sec(v))} />
                </div>
              )}
            </div>
            <label>Hiện dần</label>
            <div className="tf-cell">
              <Segmented<'none' | 'word' | 'line'>
                value={first.reveal?.unit === 'word' || first.reveal?.unit === 'line' ? first.reveal.unit : 'none'}
                onChange={(v) => restyle('Hiện dần hàng loạt', { reveal: v === 'none' ? null : v }, 'reveal')}
                options={[
                  { value: 'none', label: 'Cả câu' },
                  { value: 'word', label: 'Từng từ' },
                  { value: 'line', label: 'Từng dòng' },
                ]}
              />
            </div>
          </div>
          <div className="hint" style={{ marginTop: 6 }}>Hiệu ứng tự ngắn lại nếu dài quá nửa dòng chữ (phụ đề từng cụm chỉ dài khoảng nửa giây).</div>
        </div>
      )}
      <div className="tf-bar">
        <input className="input" placeholder="Tìm chữ sai (VD: lồi)" value={find} onChange={(e) => setFind(e.target.value)} />
        <input className="input" placeholder="Thay bằng (VD: nồi)" value={repl} onChange={(e) => setRepl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && hits > 0 && replaceAll()} />
        <button className="btn sm primary" disabled={!hits} onClick={replaceAll} title="Thay mọi chỗ khớp trong cả video (hoàn tác được bằng ⌘Z)">
          <Replace size={12} /> Thay tất cả{hits ? ` (${hits})` : ''}
        </button>
      </div>
      <div className="tf-opts">
        <Toggle checked={wholeWord} onChange={setWholeWord} label="Nguyên từ" />
        <Toggle checked={matchCase} onChange={setMatchCase} label="Phân biệt hoa / thường" />
        <span className="hint" style={{ margin: '0 0 0 auto' }}>
          {re ? `${shown.length}/${inGroup.length} dòng có «${find.trim()}»` : `${inGroup.length} dòng — sửa trực tiếp, bấm giờ để nhảy tới`}
        </span>
      </div>
      <div className="tf-list">
        {shown.slice(0, MAX_ROWS).map((x) => (
          <div key={x.clipId} className="tf-row">
            <button className="tf-time" title="Nhảy tới chỗ này" onClick={() => jump(x.clipId, x.start)}>
              {formatClock(x.start)}
            </button>
            <span className={`tf-kind ${x.kind}`}>{x.group === 'newsbox' ? 'Box' : KIND[x.kind]}</span>
            {x.text.includes('\n') ? (
              <textarea
                className="input"
                rows={2}
                value={x.text}
                onChange={(e) => {
                  const v = e.target.value
                  apply('Sửa chữ', (d) => {
                    const c = findClip(d, x.clipId)?.clip
                    if (c?.type === 'text') setClipText(c, v)
                  }, { key: `${x.clipId}:text` })
                }}
              />
            ) : (
              <input
                className="input"
                value={x.text}
                onChange={(e) => {
                  const v = e.target.value
                  apply('Sửa chữ', (d) => {
                    const c = findClip(d, x.clipId)?.clip
                    if (c?.type === 'text') setClipText(c, v)
                  }, { key: `${x.clipId}:text` })
                }}
              />
            )}
          </div>
        ))}
        {shown.length > MAX_ROWS && <div className="hint">… còn {shown.length - MAX_ROWS} dòng — gõ vào ô Tìm để lọc.</div>}
        {!items.length && <div className="hint">Dự án chưa có chữ nào.</div>}
      </div>
    </Modal>
  )
}
