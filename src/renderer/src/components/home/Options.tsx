/** (0.17) CÁC TUỲ CHỌN của lượt dựng: mỗi dòng ghi luôn đang chọn gì, bấm vào thì chỗ chọn mở ngay bên dưới. Không đụng vào cũng dựng được */
import { ChevronDown } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { FROM_CAPCUT, secsOf } from '@shared/command'
import { AI_IMAGE_MAX, type TextLook } from '@shared/templates/job'
import type { SfxLevel } from '@shared/templates/form'
import { IMAGE_NAME, LOOK_NAME, SFX_NAME } from '@shared/templates/say'
import { reelSfx } from '@shared/templates/sfx-plan'
import { MOODS, moodLabel } from '@shared/music-mood'
import type { TtsProvider } from '@shared/schema/settings'
import { defaultTts, ttsLabel } from '@shared/tts-voices'
import { VoicePicker } from '../VoicePicker'
import { Picks, Seg, withNow } from './bits'
import type { Command } from './useCommand'

/** tên giọng đủ ngắn cho một dòng */
export const voiceName = (v: TtsProvider | null): string => (!v ? 'Chưa chọn' : v.type === 'capcut' ? (v.voice ?? 'Giọng hay dùng') : ttsLabel(v).split(' · ').slice(0, 2).join(' · '))

function Voice({ c }: { c: Command }) {
  const v = c.d.voice
  const known = c.voices?.capcut ?? []
  const on = !v ? null : v.type === 'capcut' || v.type === 'vbee' ? v.type : 'other'
  const saved = c.voices?.settings
  const other = (): TtsProvider => (saved && !['none', 'system', 'vbee', 'capcut'].includes(saved.type) ? structuredClone(saved) : defaultTts('elevenlabs', saved))
  const set = (x: TtsProvider): void => c.set('voice', x)
  return (
    <>
      <Seg
        label="Nguồn giọng đọc"
        value={on}
        onPick={(x) => x !== on && set(x === 'capcut' ? { type: 'capcut', voice: known[0] } : x === 'vbee' ? defaultTts('vbee', saved) : other())}
        options={[
          // giọng CapCut phải bấm trong CapCut trên Windows, máy Mac không làm được
          ...(c.capcut ? [{ value: 'capcut' as const, label: 'CapCut' }] : []),
          { value: 'vbee' as const, label: 'Vbee' },
          { value: 'other' as const, label: 'Dịch vụ khác' },
        ]}
      />
      {v?.type === 'capcut' && (
        <>
          <Picks label="Giọng CapCut" value={v.voice ?? known[0] ?? null} onPick={(voice) => set({ type: 'capcut', voice })} options={known.map((x) => ({ value: x, label: x }))} />
          <input value={v.voice ?? ''} maxLength={80} aria-label="Tên giọng trong CapCut" placeholder="Hoặc gõ đúng tên giọng trong CapCut" onChange={(e) => set({ type: 'capcut', ...(e.target.value.trim() ? { voice: e.target.value } : {}) })} />
          <p>App tự mở CapCut, chọn giọng và bấm tạo, mất chừng nửa phút. Lúc đó đừng khoá màn hình. Giọng có dấu ✦ tốn điểm CapCut mỗi lần tạo.</p>
        </>
      )}
      {v && v.type !== 'capcut' && <VoicePicker value={v} onChange={(x) => set(x ?? other())} options={c.voices} settingsLink fixed={v.type === 'vbee'} />}
    </>
  )
}

function Switch({ label, note, on, onChange }: { label: string; note: string; on: boolean; onChange(v: boolean): void }) {
  return (
    <button type="button" className="opt" role="switch" aria-checked={on} title={note} onClick={() => onChange(!on)}>
      <span>{label}</span>
      <b>{on ? 'Bật' : 'Tắt'}</b>
      <i className="sw" />
    </button>
  )
}

export function Options({ c }: { c: Command }) {
  const [open, setOpen] = useState<string | null>(null)
  const [more, setMore] = useState(false)
  const { d, to, size } = c
  const news = to.kind === 'news'
  const mode = news ? 'voice' : d.mode
  /** (0.18) chỉ nhạc: trên hình không có chữ, nhãn hay ảnh vẽ nào nên các mục đó cũng không hiện */
  const bare = mode === 'music'
  const typed = c.own.length > 0
  const sfxName = bare && d.sfx === 'auto' ? (reelSfx('auto', to.style?.sfx, d.text) === 'off' ? 'Tự chọn, không có' : 'Tự chọn, ít') : SFX_NAME[d.sfx]
  useEffect(() => {
    if (c.ask?.at === 'voice') setOpen('voice')
  }, [c.ask])
  const vibe = c.vibe
  const rows: { key: string; label: string; value: string; need?: boolean; body?: ReactNode; whole?: ReactNode }[] = [
    ...(mode === 'voice' ? [{ key: 'voice', label: 'Giọng đọc', value: voiceName(d.voice), need: !d.voice, body: <Voice c={c} /> }] : []),
    {
      key: 'sec',
      label: 'Độ dài',
      value: typed ? `Khoảng ${size.sec} giây, theo bài` : `${size.sec} giây`,
      ...(typed ? {} : { body: <Picks label="Độ dài mỗi video" value={size.sec} onPick={(v) => c.set('sec', v)} options={withNow(secsOf(mode), size.sec).map((s) => ({ value: s, label: `${s} giây` }))} /> }),
    },
    {
      key: 'music',
      label: 'Nhạc',
      value: d.mood === 'auto' ? (vibe.moodNow ? `Tự chọn, ${vibe.moodNow}` : 'Tự chọn') : moodLabel(d.mood),
      body: (
        <>
          <Picks label="Không khí nhạc" value={d.mood} onPick={(v) => c.set('mood', v)} options={[{ value: 'auto' as const, label: 'Tự chọn' }, ...MOODS.map((m) => ({ value: m.id, label: m.label, title: m.hint }))]} />
          <p>{vibe.music + (c.capcut ? FROM_CAPCUT : '')}</p>
        </>
      ),
    },
    ...(news || bare
      ? []
      : [
          {
            key: 'look',
            label: 'Kiểu chữ',
            value: d.look === 'auto' ? LOOK_NAME[vibe.lookNow] : LOOK_NAME[d.look],
            body: (
              <>
                <Picks label="Kiểu chữ" value={d.look} onPick={(v) => c.set('look', v)} options={(['auto', 'box', 'slim', ...(to.style?.hook || to.style?.title ? ['sample' as const] : [])] as TextLook[]).map((v) => ({ value: v, label: LOOK_NAME[v] }))} />
                <p>{vibe.look}</p>
              </>
            ),
          },
        ]),
    {
      key: 'sfx',
      label: 'Tiếng động',
      value: sfxName,
      body: (
        <>
          <Picks label="Tiếng động" value={d.sfx} onPick={(v) => c.set('sfx', v)} options={(Object.keys(SFX_NAME) as SfxLevel[]).map((v) => ({ value: v, label: bare && v === 'auto' ? 'Tự chọn' : SFX_NAME[v] }))} />
          <p>{bare ? 'Thường app để bài nhạc chạy một mình. Chọn «Ít» thì có thêm vài tiếng lướt nhẹ lúc đổi cảnh.' : c.capcut ? 'App lấy trong kho tiếng động CapCut trên máy, đổi theo câu đang nói và mỗi video một bộ khác.' : 'App đổi tiếng theo câu đang nói và mỗi video một bộ khác.'}</p>
        </>
      ),
    },
    ...(news || bare || mode === 'live'
      ? []
      : [
          {
            key: 'images',
            label: 'Ảnh AI minh hoạ',
            value: IMAGE_NAME[d.images],
            body: (
              <>
                <Picks label="Ảnh AI minh hoạ" value={d.images} onPick={(v) => c.set('images', v)} options={(Object.keys(IMAGE_NAME) as (keyof typeof IMAGE_NAME)[]).map((v) => ({ value: v, label: IMAGE_NAME[v] }))} />
                <p>{c.image ? `Tính phí theo ảnh, tối đa ${AI_IMAGE_MAX} ảnh mỗi video. Hình sản phẩm luôn lấy từ source.` : 'Chưa có dịch vụ tạo ảnh. Thêm ở Cài đặt, mục Ảnh và nhạc.'}</p>
              </>
            ),
          },
        ]),
    // nhãn dán nằm trong dự án CapCut, máy Mac xuất thẳng MP4 nên không có
    ...(c.capcut && !bare ? [{ key: 'stickers', label: 'Nhãn dán', value: '', whole: <Switch key="stickers" label="Nhãn dán" note="Dán nhãn trong kho CapCut ở chỗ hợp lời, mỗi video vài cái" on={d.stickers} onChange={(v) => c.set('stickers', v)} /> }] : []),
    { key: 'cover', label: 'Ảnh bìa', value: '', whole: <Switch key="cover" label="Ảnh bìa" note={`${bare ? 'Lấy khung hình đẹp nhất, không ghi chữ' : 'Ghép khung hình đẹp nhất với tít'}, ${c.capcut ? 'đặt làm bìa dự án CapCut và ' : ''}lưu thành ảnh để đăng`} on={d.cover} onChange={(v) => c.set('cover', v)} /> },
  ]
  const pairs = Array.from({ length: Math.ceil(rows.length / 2) }, (_, i) => rows.slice(i * 2, i * 2 + 2))
  // gấp lại thì vẫn ghi rõ mục nào đang khác mẫu
  const own = [
    mode === 'voice' && d.mood !== 'auto' && `nhạc ${moodLabel(d.mood).toLowerCase()}`,
    !news && !bare && d.look !== 'auto' && LOOK_NAME[d.look].toLowerCase(),
    d.sfx !== 'auto' && (d.sfx === 'off' ? 'tắt tiếng động' : `${SFX_NAME[d.sfx].toLowerCase()} tiếng động`),
    !news && !bare && mode !== 'live' && d.images !== 'off' && 'có ảnh AI',
    c.capcut && !bare && !d.stickers && 'không nhãn dán',
    !d.cover && 'không ảnh bìa',
  ].filter(Boolean)
  const now = own.length ? own.join(', ') : `${rows.slice(2).flatMap((r) => (r.key === 'images' ? [] : [r.label.toLowerCase()])).join(', ')} theo mẫu`
  return (
    <div className="opts">
      {(more ? pairs : pairs.slice(0, 1)).map((two) => {
        const now = two.find((r) => r.key === open && r.body)
        return (
          <div key={two[0].key} className="opt-pair">
            {two.map(
              (r) =>
                r.whole ?? (
                  <button key={r.key} type="button" className={`opt ${r.need ? 'need' : ''}`} aria-expanded={r.body ? r.key === open : undefined} disabled={!r.body} onClick={() => setOpen(r.key === open ? null : r.key)}>
                    <span>{r.label}</span>
                    <b>{r.value}</b>
                    {r.body && <ChevronDown size={16} />}
                  </button>
                ),
            )}
            {now && <div className="opt-body">{now.body}</div>}
          </div>
        )
      })}
      <button type="button" className="opt more" aria-expanded={more} onClick={() => setMore(!more)}>
        <span>{more ? 'Thu gọn' : 'Chỉnh thêm'}</span>
        <b>{more ? '' : now[0].toUpperCase() + now.slice(1)}</b>
        <ChevronDown size={16} />
      </button>
    </div>
  )
}
