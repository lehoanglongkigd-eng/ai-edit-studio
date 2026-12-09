import { Brain, Clapperboard, Copy, Download, FileUp, Save, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { TextAnimationType, TransitionType } from '@shared/schema/project'
import type { StyleVersion } from '@shared/ipc'
import type { EditingStyle } from '@shared/schema/style'
import { duplicateStyle } from '@shared/styles/builtins'
import { api, cleanError } from '../api'
import { editor, useEditor } from '../store/editor'
import { TRANSITIONS } from './Inspector'
import { FontPicker } from './FontPicker'
import { TRANSITION_CATALOG } from '@shared/timeline/transitions'
import { EFFECT_CATALOG } from '@shared/timeline/effects'

/** Nhóm nút bật/tắt nhiều lựa chọn */
function ChipSet<T extends string>({ all, value, onChange }: { all: { value: T; label: string }[]; value: T[]; onChange: (v: T[]) => void }) {
  return (
    <div className="chip-set">
      {all.map((o) => {
        const on = value.includes(o.value)
        return (
          <button key={o.value} type="button" className={`chip-toggle ${on ? 'on' : ''}`} onClick={() => onChange(on ? value.filter((x) => x !== o.value) : [...value, o.value])}>
            {o.label}
          </button>
        )
      })}
    </div>
  )
}
import { ColorField, Field, Modal, Section, Segmented, Select, Slider, Toggle, pct, secs } from './ui'

type Draft = EditingStyle

/** "Bộ não Kiểu Edit": tóm tắt những gì AI đã học + các phiên bản đã cất (quay lại được) */
function BrainPanel({ style, dirty, onRestored }: { style: EditingStyle; dirty: boolean; onRestored: (s: EditingStyle) => void }) {
  const [versions, setVersions] = useState<StyleVersion[] | null>(null)
  const [showAll, setShowAll] = useState(false)
  useEffect(() => {
    setVersions(null)
    void api.styles.versions(style.id).then(setVersions, () => setVersions([]))
  }, [style.id, style.updatedAt])
  const restore = async (v: StyleVersion): Promise<void> => {
    if (dirty && !window.confirm('Các thay đổi chưa lưu của kiểu này sẽ mất. Quay lại phiên bản đã chọn?')) return
    try {
      const saved = await api.styles.restore(style.id, v.file)
      onRestored(saved)
      editor().notify(`Đã quay lại phiên bản v${v.version} (${new Date(v.at).toLocaleString('vi-VN')}). Bản vừa rồi vẫn được cất trong lịch sử.`, 'success')
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    }
  }
  const last = style.learning.history[style.learning.history.length - 1]
  const list = versions ? (showAll ? versions : versions.slice(0, 5)) : []
  return (
    <Section title="🧠 Bộ não Kiểu Edit">
      <div className="brain-stats">
        <div>
          <b>{style.learning.samples}</b>
          <span>lần học</span>
        </div>
        <div>
          <b>{style.examples?.length ?? 0}</b>
          <span>bài học từ chỉnh sửa</span>
        </div>
        <div>
          <b>{style.corrections?.length ?? 0}</b>
          <span>từ sửa phụ đề</span>
        </div>
        <div>
          <b>{versions?.length ?? '…'}</b>
          <span>phiên bản đã cất</span>
        </div>
      </div>
      <div className="hint" style={{ margin: '8px 0' }}>
        {last ? `Học gần nhất: ${new Date(last.at).toLocaleString('vi-VN')} — ${last.ref.split(/[\\/]/).pop()}.` : 'Chưa học lần nào.'} Bộ não tự học mỗi lần bạn xuất video (tắt trong Cài đặt), mỗi lần học đều cất phiên bản cũ để quay lại.
      </div>
      {list.map((v) => (
        <div key={v.file} className="version-row">
          <div style={{ flex: 1, minWidth: 0 }}>
            <b>v{v.version}</b> · {new Date(v.at).toLocaleString('vi-VN')}
            <div className="hint" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {v.reason} · học {v.samples} lần · {v.examples} bài học · {v.corrections} từ sửa
            </div>
          </div>
          <button className="btn sm" onClick={() => void restore(v)} title="Khôi phục kiểu edit về đúng như lúc này">
            Quay lại bản này
          </button>
        </div>
      ))}
      {versions && versions.length > 5 && (
        <button className="btn sm ghost" onClick={() => setShowAll(!showAll)}>
          {showAll ? 'Thu gọn' : `Xem cả ${versions.length} phiên bản`}
        </button>
      )}
      {versions?.length === 0 && <div className="hint">Chưa có phiên bản cũ — phiên bản đầu tiên được cất ở lần lưu/học kế tiếp.</div>}
    </Section>
  )
}

export function StyleManager() {
  const styles = useEditor((s) => s.styles)
  const activeStyleId = useEditor((s) => s.activeStyleId)
  const [selId, setSelId] = useState(activeStyleId)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [dirty, setDirty] = useState(false)
  useEffect(() => {
    const s = styles.find((x) => x.id === selId) ?? styles[0]
    setDraft(s ? (JSON.parse(JSON.stringify(s)) as Draft) : null)
    setDirty(false)
  }, [selId, styles])

  const edit = (fn: (d: Draft) => void): void => {
    setDraft((cur) => {
      if (!cur) return cur
      const next = JSON.parse(JSON.stringify(cur)) as Draft
      fn(next)
      return next
    })
    setDirty(true)
  }
  const refresh = async (focus?: string): Promise<void> => {
    const list = await api.styles.list()
    editor().set('styles', list)
    if (focus) setSelId(focus)
  }
  const save = async (): Promise<void> => {
    if (!draft) return
    try {
      const saved = await api.styles.save({ ...draft, version: dirty ? draft.version + 1 : draft.version })
      await refresh(saved.id)
      editor().notify(`Đã lưu kiểu edit "${saved.name}"`, 'success')
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    }
  }
  const dup = async (): Promise<void> => {
    if (!draft) return
    const c = duplicateStyle(draft)
    await api.styles.save(c)
    await refresh(c.id)
  }
  const remove = async (): Promise<void> => {
    if (!draft) return
    try {
      await api.styles.remove(draft.id)
      await refresh(styles[0]?.id)
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    }
  }
  const imp = async (): Promise<void> => {
    try {
      const s = await api.styles.importFile()
      if (s) await refresh(s.id)
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    }
  }

  const exportBrain = async (): Promise<void> => {
    // kiểu do người dùng tạo hoặc đã học (kiểu mặc định chưa học gì thì không cần mang theo)
    const mine = styles.filter((x) => !x.builtIn || x.learning.samples > 0 || (x.examples?.length ?? 0) > 0)
    if (!mine.length) return editor().notify('Chưa có kiểu edit nào được học hoặc tạo riêng để xuất.', 'info')
    try {
      const f = await api.styles.exportBrain(mine)
      if (f) editor().notify(`Đã xuất bộ não (${mine.length} kiểu edit) → ${f}`, 'success')
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    }
  }

  const d = draft
  return (
    <Modal
      title="Kiểu edit & Bộ não — dạy AI cách dựng"
      icon={<Clapperboard size={16} color="var(--accent)" />}
      onClose={() => editor().set('dialog', null)}
      width={1000}
      footer={
        <>
          <button className="btn" onClick={() => editor().set('dialog', null)}>
            Đóng
          </button>
          {d && (
            <button className="btn" onClick={() => editor().set('activeStyleId', d.id)} disabled={activeStyleId === d.id}>
              Dùng cho lần dựng tới
            </button>
          )}
          <button className="btn primary" disabled={!dirty} onClick={() => void save()}>
            <Save size={14} /> Lưu
          </button>
        </>
      }
    >
      <div className="style-editor">
        <div>
          {styles.map((s) => (
            <div key={s.id} className={`list-item ${s.id === selId ? 'on' : ''}`} onClick={() => setSelId(s.id)}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>
                  {s.name} {s.sample && <span className="badge accent">Mẫu</span>}
                </div>
                <div className="hint">
                  v{s.version} {s.builtIn ? '· mặc định' : ''} {s.learning.samples ? `· học ${s.learning.samples} lần` : ''} {s.id === activeStyleId ? '· đang dùng' : ''}
                </div>
              </div>
            </div>
          ))}
          <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
            <button className="btn sm" onClick={() => void dup()}>
              <Copy size={12} /> Tạo kiểu mới (nhân bản)
            </button>
            <button className="btn sm" onClick={() => void imp()}>
              <FileUp size={12} /> Nạp bộ não / kiểu / quy tắc
            </button>
            <button className="btn sm" onClick={() => void exportBrain()} title="Gói các kiểu edit bạn đã tạo/đã học thành một file .aibrain — mang sang máy khác hoặc gửi đồng nghiệp">
              <Brain size={12} /> Xuất bộ não (.aibrain)
            </button>
            {d && (
              <button className="btn sm" onClick={() => void api.styles.exportFile(d)}>
                <Download size={12} /> Xuất JSON
              </button>
            )}
            {d && !d.builtIn && (
              <button className="btn sm danger" onClick={() => void remove()}>
                <Trash2 size={12} /> Xoá
              </button>
            )}
          </div>
        </div>
        {d && (
          <div style={{ minWidth: 0 }}>
            <BrainPanel style={styles.find((x) => x.id === d.id) ?? d} dirty={dirty} onRestored={(st) => void refresh(st.id)} />
            <Section title="Thông tin">
              <Field label="Tên">
                <input className="input" value={d.name} onChange={(e) => edit((x) => void (x.name = e.target.value))} />
              </Field>
              <Field label="Mô tả">
                <input className="input" value={d.description} onChange={(e) => edit((x) => void (x.description = e.target.value))} />
              </Field>
              <Field label="Định dạng ưu tiên">
                <Segmented value={d.format.preferredAspect ?? 'none'} onChange={(v) => edit((x) => void (x.format.preferredAspect = v === 'none' ? undefined : v))} options={[{ value: 'none', label: 'Tuỳ' }, { value: '16:9', label: '16:9' }, { value: '9:16', label: '9:16' }]} />
              </Field>
            </Section>
            <div className="cols-2">
              <Section title="Nhịp cắt cảnh">
                <Field label="Shot TB">
                  <Slider value={d.pacing.avgShotSec} min={0.5} max={10} step={0.1} onChange={(v) => edit((x) => void (x.pacing.avgShotSec = v))} format={secs} />
                </Field>
                <Field label="Ngắn nhất">
                  <Slider value={d.pacing.minShotSec} min={0.3} max={6} step={0.1} onChange={(v) => edit((x) => void (x.pacing.minShotSec = v))} format={secs} />
                </Field>
                <Field label="Dài nhất">
                  <Slider value={d.pacing.maxShotSec} min={1} max={20} step={0.1} onChange={(v) => edit((x) => void (x.pacing.maxShotSec = v))} format={secs} />
                </Field>
                <Field label="Cắt theo">
                  <Segmented value={d.pacing.cutOn} onChange={(v) => edit((x) => void (x.pacing.cutOn = v))} options={[{ value: 'sentence', label: 'Câu' }, { value: 'phrase', label: 'Cụm' }, { value: 'even', label: 'Đều' }]} />
                </Field>
                <Field label="Nghỉ sau cảnh">
                  <Slider value={d.pacing.scenePaddingSec} min={0} max={2} step={0.05} onChange={(v) => edit((x) => void (x.pacing.scenePaddingSec = v))} format={secs} />
                </Field>
                <Field label="Theo nhịp nhạc">
                  <Toggle checked={Boolean(d.pacing.beatSync)} onChange={(v) => edit((x) => void (x.pacing.beatSync = v))} label="Cắt cảnh đúng beat" />
                </Field>
              </Section>
              <Section title="Chuyển cảnh & hiệu ứng">
                <Field label="Giữa phân cảnh">
                  <Select<TransitionType> value={d.transitions.betweenScenes} options={TRANSITIONS} onChange={(v) => edit((x) => void (x.transitions.betweenScenes = v))} />
                </Field>
                <Field label="Trong phân cảnh">
                  <Select<TransitionType> value={d.transitions.withinScene} options={TRANSITIONS} onChange={(v) => edit((x) => void (x.transitions.withinScene = v))} />
                </Field>
                <Field label="Bộ AI xen kẽ">
                  <ChipSet
                    all={TRANSITION_CATALOG.filter((t) => t.type !== 'none').map((t) => ({ value: t.type, label: t.label }))}
                    value={d.transitions.betweenPool ?? []}
                    onChange={(v) =>
                      edit((x) => {
                        x.transitions.betweenPool = v.length ? v : undefined
                        x.transitions.withinPool = v.length ? v : undefined
                      })
                    }
                  />
                </Field>
                <Field label="Tần suất">
                  <Slider value={d.transitions.withinProbability} min={0} max={1} step={0.05} onChange={(v) => edit((x) => void (x.transitions.withinProbability = v))} format={pct} parse={(s) => Number(s) / 100} />
                </Field>
                <Field label="Thời lượng">
                  <Slider value={d.transitions.durationSec} min={0.1} max={2} step={0.05} onChange={(v) => edit((x) => void (x.transitions.durationSec = v))} format={secs} />
                </Field>
                <Field label="Zoom chậm">
                  <div style={{ display: 'flex', gap: 12 }}>
                    <Toggle checked={d.effects.kenBurnsOnImages} onChange={(v) => edit((x) => void (x.effects.kenBurnsOnImages = v))} label="Ảnh" />
                    <Toggle checked={d.effects.kenBurnsOnVideo} onChange={(v) => edit((x) => void (x.effects.kenBurnsOnVideo = v))} label="Video" />
                  </div>
                </Field>
                <Field label="Phủ cả video">
                  <ChipSet
                    all={EFFECT_CATALOG.filter((e) => e.type !== 'blur' && e.type !== 'shake').map((e) => ({ value: e.type, label: e.label }))}
                    value={(d.effects.overlays ?? []).map((o) => o.effect)}
                    onChange={(v) =>
                      edit((x) => {
                        const k = x.effects.overlays?.[0]?.intensity ?? 0.5
                        x.effects.overlays = v.length ? v.map((effect) => ({ effect, intensity: x.effects.overlays?.find((o) => o.effect === effect)?.intensity ?? k })) : undefined
                      })
                    }
                  />
                </Field>
                {Boolean(d.effects.overlays?.length) && (
                  <Field label="Độ mạnh hiệu ứng">
                    <Slider
                      value={d.effects.overlays?.[0]?.intensity ?? 0.5}
                      min={0.1}
                      max={1}
                      step={0.05}
                      onChange={(v) => edit((x) => void (x.effects.overlays = x.effects.overlays?.map((o) => ({ ...o, intensity: v }))))}
                      format={pct}
                      parse={(t) => Number(t) / 100}
                    />
                  </Field>
                )}
                <Field label="Màu">
                  <Select value={d.effects.colorPreset} onChange={(v) => edit((x) => void (x.effects.colorPreset = v))} options={[{ value: 'none', label: 'Gốc' }, { value: 'vivid', label: 'Rực rỡ' }, { value: 'warm', label: 'Ấm' }, { value: 'cool', label: 'Lạnh' }, { value: 'mono', label: 'Đen trắng' }]} />
                </Field>
              </Section>
            </div>
            <div className="cols-2">
              <Section title="Phụ đề & chữ">
                <Field label="Phụ đề">
                  <Toggle checked={d.text.subtitles.enabled} onChange={(v) => edit((x) => void (x.text.subtitles.enabled = v))} />
                </Field>
                <Field label="Ký tự/dòng">
                  <Slider value={d.text.subtitles.maxCharsPerLine} min={10} max={70} step={1} onChange={(v) => edit((x) => void (x.text.subtitles.maxCharsPerLine = Math.round(v)))} format={(v) => String(Math.round(v))} />
                </Field>
                <Field label="Vị trí">
                  <Segmented value={d.text.subtitles.position} onChange={(v) => edit((x) => void (x.text.subtitles.position = v))} options={[{ value: 'bottom', label: 'Dưới' }, { value: 'middle', label: 'Giữa' }, { value: 'top', label: 'Trên' }]} />
                </Field>
                <Field label="Phông phụ đề">
                  <FontPicker value={d.text.subtitles.style.fontFamily} onChange={(v) => edit((x) => void (x.text.subtitles.style.fontFamily = v))} />
                </Field>
                <Field label="Phông tiêu đề">
                  <FontPicker value={d.text.titles.style.fontFamily} onChange={(v) => edit((x) => void (x.text.titles.style.fontFamily = v))} />
                </Field>
                <Field label="Cỡ chữ">
                  <Slider value={d.text.subtitles.style.fontSize} min={24} max={140} step={1} onChange={(v) => edit((x) => void (x.text.subtitles.style.fontSize = Math.round(v)))} format={(v) => String(Math.round(v))} />
                </Field>
                <Field label="Màu chữ">
                  <ColorField value={d.text.subtitles.style.color} onChange={(v) => edit((x) => void (x.text.subtitles.style.color = v))} />
                </Field>
                <Field label="Hoạt ảnh">
                  <Select<TextAnimationType> value={d.text.subtitles.animation} onChange={(v) => edit((x) => void (x.text.subtitles.animation = v))} options={[{ value: 'none', label: 'Không' }, { value: 'fade', label: 'Mờ dần' }, { value: 'slide-up', label: 'Trượt lên' }, { value: 'slide-down', label: 'Trượt xuống' }, { value: 'pop', label: 'Bật nảy' }, { value: 'typewriter', label: 'Đánh máy' }]} />
                </Field>
                <Field label="Kiểu chữ">
                  <div style={{ display: 'flex', gap: 12 }}>
                    <Toggle checked={d.text.subtitles.style.uppercase} onChange={(v) => edit((x) => void (x.text.subtitles.style.uppercase = v))} label="IN HOA" />
                    <Toggle checked={d.text.titles.showSceneTitles} onChange={(v) => edit((x) => void (x.text.titles.showSceneTitles = v))} label="Tiêu đề cảnh" />
                  </div>
                </Field>
              </Section>
              <Section title="Âm thanh">
                <Field label="Âm lượng voice">
                  <Slider value={d.audio.voiceVolume} min={0} max={2} step={0.05} onChange={(v) => edit((x) => void (x.audio.voiceVolume = v))} format={pct} parse={(s) => Number(s) / 100} />
                </Field>
                <Field label="Nhạc nền">
                  <Toggle checked={d.audio.music.enabled} onChange={(v) => edit((x) => void (x.audio.music.enabled = v))} />
                </Field>
                <Field label="Âm lượng nhạc">
                  <Slider value={d.audio.music.volume} min={0} max={1} step={0.01} onChange={(v) => edit((x) => void (x.audio.music.volume = v))} format={pct} parse={(s) => Number(s) / 100} />
                </Field>
                <Field label="Tự hạ nhạc">
                  <Toggle checked={d.audio.music.ducking} onChange={(v) => edit((x) => void (x.audio.music.ducking = v))} label="khi có lời (ducking)" />
                </Field>
                <Field label="Tốc độ đọc">
                  <Slider value={d.audio.speakingRate} min={2} max={6} step={0.1} onChange={(v) => edit((x) => void (x.audio.speakingRate = v))} format={(v) => `${v.toFixed(1)} âm/s`} />
                </Field>
              </Section>
            </div>
            <Section title="Footage bổ sung">
              <div className="cols-2">
                <div>
                  <Field label="Ngưỡng khớp">
                    <Slider value={d.footage.minMatchScore} min={0} max={1} step={0.05} onChange={(v) => edit((x) => void (x.footage.minMatchScore = v))} format={pct} parse={(s) => Number(s) / 100} />
                  </Field>
                  <Field label="Tự tạo khi thiếu">
                    <Toggle checked={d.footage.autoGenerate} onChange={(v) => edit((x) => void (x.footage.autoGenerate = v))} />
                  </Field>
                  <Field label="B-roll mỗi">
                    <Slider value={d.footage.extraBrollEverySec} min={0} max={20} step={0.5} onChange={(v) => edit((x) => void (x.footage.extraBrollEverySec = v))} format={(v) => (v ? secs(v) : 'Tắt')} />
                  </Field>
                </div>
                <div>
                  <Field label="Ưu tiên video">
                    <Toggle checked={d.footage.preferVideo} onChange={(v) => edit((x) => void (x.footage.preferVideo = v))} />
                  </Field>
                  <Field label="Tránh lặp hình">
                    <Toggle checked={d.footage.avoidReuse} onChange={(v) => edit((x) => void (x.footage.avoidReuse = v))} />
                  </Field>
                  <Field label="Nguồn ưu tiên">
                    <span className="hint">{d.footage.sourcePriority.join(' → ')}</span>
                  </Field>
                </div>
              </div>
              <Field label="Phong cách hình">
                <input className="input" value={d.footage.generationStyle} onChange={(e) => edit((x) => void (x.footage.generationStyle = e.target.value))} />
              </Field>
            </Section>
            <Section title="Quy tắc cho AI (mỗi dòng một quy tắc)">
              <textarea
                className="textarea"
                rows={4}
                value={d.rules.join('\n')}
                onChange={(e) => edit((x) => void (x.rules = e.target.value.split('\n')))}
                placeholder={'Ví dụ:\nMở đầu bằng cảnh rộng, giàu không khí.\nKhông dùng chuyển cảnh trượt.\nNhấn mạnh con số bằng chữ trên màn hình.'}
              />
            </Section>
            <Section title={`Bài học từ chỉnh sửa (${d.examples?.length ?? 0}) · Từ điển phụ đề (${d.corrections?.length ?? 0})`}>
              {(d.examples ?? []).slice(0, 8).map((e, i) => (
                <div key={`${e.at}${i}`} className="callout ai" style={{ marginBottom: 6, display: 'flex', gap: 8 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <span className="badge">{e.kind}</span> <span className="hint">{e.context.slice(0, 80)}</span>
                    <div>
                      AI: {e.ai} → <b>bạn: {e.user}</b>
                    </div>
                  </div>
                  <button className="btn sm ghost" onClick={() => edit((x) => void (x.examples = (x.examples ?? []).filter((_, k) => k !== i)))}>
                    Bỏ
                  </button>
                </div>
              ))}
              {(d.corrections ?? []).length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {(d.corrections ?? []).slice(0, 40).map((c, i) => (
                    <span key={`${c.from}${i}`} className="path-chip" title={`Đã sửa ${c.count} lần`}>
                      {c.from} → <b>{c.to}</b>
                      <span style={{ cursor: 'pointer', color: 'var(--dim)' }} onClick={() => edit((x) => void (x.corrections = (x.corrections ?? []).filter((_, k) => k !== i)))}>
                        ✕
                      </span>
                    </span>
                  ))}
                </div>
              )}
              {!d.examples?.length && !d.corrections?.length && <div className="hint">Sửa bản AI dựng rồi bấm "Học từ bản chỉnh sửa này" — AI sẽ nhớ bạn hay đổi hình gì, sửa chữ nào.</div>}
            </Section>
            <Section title={`Lịch sử học (${d.learning.history.length})`}>
              <Field label="Tốc độ học">
                <Slider value={d.learning.learnRate} min={0.05} max={1} step={0.05} onChange={(v) => edit((x) => void (x.learning.learnRate = v))} format={pct} parse={(s) => Number(s) / 100} />
              </Field>
              {d.learning.history
                .slice(-6)
                .reverse()
                .map((h) => (
                  <div key={h.at} className="callout" style={{ marginBottom: 6 }}>
                    <b>{new Date(h.at).toLocaleString('vi-VN')}</b> · {h.source === 'project' ? 'từ dự án' : h.source === 'reference-video' ? 'từ video mẫu' : h.source} · <span className="hint">{h.ref.split(/[\\/]/).pop()}</span>
                    <div className="hint">{h.changes.length ? h.changes.join(' · ') : 'Không thay đổi'}</div>
                  </div>
                ))}
            </Section>
          </div>
        )}
      </div>
    </Modal>
  )
}
