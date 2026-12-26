/** (0.10) Nguồn giọng đọc: Vbee hoặc giọng trong CapCut (hai lựa chọn ngang nhau), dịch vụ khác để riêng */
import type { VoiceOptions } from '@shared/ipc'
import type { TtsProvider } from '@shared/schema/settings'
import { defaultTts, type VoiceEmotion } from '@shared/tts-voices'
import { VoicePicker } from '../VoicePicker'

type Source = 'vbee' | 'capcut' | 'other'

export function VoiceSource({ value, onChange, options, sample, emotion, ask }: { value: TtsProvider | null; onChange(v: TtsProvider | null): void; options: VoiceOptions | null; sample?: string; emotion?: VoiceEmotion; /** chưa chọn thì để trống cho người dùng chọn (không lấy theo Cài đặt) */ ask?: boolean }) {
  const on: Source | null = value ? (value.type === 'vbee' || value.type === 'capcut' ? value.type : 'other') : ask ? null : 'other'
  const other = (): TtsProvider => (options?.settings && !['none', 'system', 'vbee', 'capcut'].includes(options.settings.type) ? structuredClone(options.settings) : defaultTts('elevenlabs', options?.settings))
  const pick = (s: Source): void => onChange(s === 'capcut' ? { type: 'capcut', voice: options?.capcut?.[0] ?? '' } : s === 'vbee' ? defaultTts('vbee', options?.settings) : ask ? other() : null)
  return (
    <>
      <div className="chip-set" style={{ marginBottom: 8 }}>
        {(
          [
            ['vbee', '1. Vbee'],
            ['capcut', '2. Giọng CapCut'],
            ['other', 'Dịch vụ khác'],
          ] as const
        ).map(([id, label]) => (
          <button key={id} className={`chip-toggle ${on === id ? 'on' : ''}`} onClick={() => on !== id && pick(id)}>
            {label}
          </button>
        ))}
      </div>
      {on === null && <div className="hint">Chọn Vbee (app tự đọc, tốn phí theo tài khoản Vbee) hoặc giọng CapCut (app tự bấm tạo trong CapCut).</div>}
      {value?.type === 'capcut' && <CapcutVoice voice={value.voice ?? options?.capcut?.[0] ?? ''} known={options?.capcut ?? []} onChange={(voice) => onChange({ type: 'capcut', voice })} />}
      {(on === 'vbee' || on === 'other') && <VoicePicker value={value} onChange={(v) => onChange(v ?? (ask ? other() : null))} options={options} sample={sample} emotion={emotion} settingsLink />}
    </>
  )
}

/** (0.12) chọn giọng CapCut để app tự bấm; để trống = tự bấm tay */
function CapcutVoice({ voice, known, onChange }: { voice: string; known: string[]; onChange(v: string): void }) {
  return (
    <>
      <div className="chip-set" style={{ marginBottom: 8 }}>
        {known.map((v) => (
          <button key={v} className={`chip-toggle ${voice === v ? 'on' : ''}`} onClick={() => onChange(v)}>
            {v}
          </button>
        ))}
        <button className={`chip-toggle ${voice === '' ? 'on' : ''}`} onClick={() => onChange('')}>
          Tôi tự bấm
        </button>
      </div>
      <input className="input" value={voice} maxLength={80} placeholder="Hoặc gõ đúng tên giọng trong CapCut" onChange={(e) => onChange(e.target.value)} />
      <div className="hint">
        {voice
          ? 'App tự mở CapCut, chọn giọng này và bấm tạo, mất khoảng 20–40 giây. Lúc đó máy phải mở khoá màn hình và bạn đừng động vào chuột. Bấm ★ Yêu thích giọng này trong CapCut để app nhận đúng. Giọng có dấu ✦ tốn điểm CapCut mỗi lần tạo.'
          : 'App tạo sẵn dự án «Giọng đọc - …» trong CapCut. Bạn mở dự án đó, bấm một dòng chữ, Ctrl+A, chọn «Chuyển văn bản thành lời nói» rồi chọn giọng. Có đủ giọng là app tự dựng tiếp.'}
      </div>
    </>
  )
}
