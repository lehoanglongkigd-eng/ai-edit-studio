/**
 * Ô CHỌN GIỌNG AI tại chỗ (không đổi Cài đặt AI): engine + giọng + tốc độ, nghe thử.
 * `value = null` = theo Cài đặt AI. Dùng ở hộp Dựng và trang Kịch bản & Voice.
 */
import { AlertTriangle, ChevronDown, ChevronUp, Loader2, Play, Square } from 'lucide-react'
import { useEffect, useState } from 'react'
import { mediaUrl, type VoiceOptions } from '@shared/ipc'
import type { TtsProvider } from '@shared/schema/settings'
import { defaultTts, FPT_VOICES, TTS_ENGINES, ttsLabel, ttsProblem, VBEE_VOICES, VIETTEL_VOICES, viVoices, type TtsEngine, type VnVoice, type VoiceEmotion } from '@shared/tts-voices'
import { api, cleanError, isDesktop } from '../api'
import { editor } from '../store/editor'
import { Segmented, Slider } from './ui'
import { VbeeVoices } from './templates/VbeeVoices'

let playing: HTMLAudioElement | null = null
/** Phát một file âm thanh (dừng file đang phát); trả về hàm dừng */
export function playFile(path: string, onEnd?: () => void): () => void {
  playing?.pause()
  const a = new Audio(mediaUrl(path))
  playing = a
  a.onended = () => onEnd?.()
  a.onerror = () => onEnd?.()
  void a.play().catch(() => onEnd?.())
  return () => {
    a.pause()
    if (playing === a) playing = null
    onEnd?.()
  }
}
export function stopPlayback(): void {
  playing?.pause()
  playing = null
}

/** Danh sách giọng dùng được (nạp một lần) */
export function useVoiceOptions(): VoiceOptions | null {
  const [o, setO] = useState<VoiceOptions | null>(null)
  useEffect(() => {
    void api.voice.options().then(setO, () => setO(null))
  }, [])
  return o
}

/** danh sách giọng + mã đang dùng nếu không có trong danh sách (mã Vbee tự dán ở Cài đặt) */
const withCurrent = (list: VnVoice[], code: string): { value: string; label: string }[] => (!code || list.some((v) => v.value === code) ? list : [...list, { value: code, label: `Mã tự nhập: ${code}` }])

/** Nhịp đọc (ngắt nghỉ) + nhấn nhá của giọng Vbee */
export function VbeeTuning({ value, onChange }: { value: Extract<TtsProvider, { type: 'vbee' }>; onChange(v: Extract<TtsProvider, { type: 'vbee' }>): void }) {
  return (
    <div className="voice-picker-row">
      <span className="hint" style={{ margin: 0, minWidth: 56 }}>Nhịp</span>
      <Segmented<'snappy' | 'natural'>
        value={value.pace ?? 'natural'}
        onChange={(pace) => onChange({ ...value, pace })}
        options={[
          { value: 'snappy', label: 'Nhanh gọn (TikTok)' },
          { value: 'natural', label: 'Tự nhiên' },
        ]}
      />
      <span className="hint" style={{ margin: '0 0 0 6px' }} title="Mức nhấn nhá — chỉ một số giọng Vbee hỗ trợ (giọng khác bỏ qua)">
        Nhấn nhá
      </span>
      <Slider label="Mức nhấn nhá" value={value.emphasis ?? 0} min={0} max={100} step={10} onChange={(v) => onChange({ ...value, emphasis: Math.round(v / 10) * 10 })} format={(v) => (v ? String(v) : 'tắt')} />
    </div>
  )
}

/** Giọng thực sự dùng (null → theo Cài đặt) */
export const effectiveTts = (v: TtsProvider | null, o: VoiceOptions | null): TtsProvider | null => v ?? o?.settings ?? null

export function VoicePicker({ value, onChange, options, sample, compact, settingsLink, emotion, fixed }: { value: TtsProvider | null; onChange(v: TtsProvider | null): void; options: VoiceOptions | null; sample?: string; compact?: boolean; /** (0.16) dịch vụ đã chọn ở hàng nút phía trên rồi, không cần chọn lại */ fixed?: boolean; /** hiện nút mở Cài đặt AI (không dùng trong hộp thoại khác) */ settingsLink?: boolean; /** nghe thử theo cảm xúc này */ emotion?: VoiceEmotion }) {
  const [busy, setBusy] = useState(false)
  const [stop, setStop] = useState<null | (() => void)>(null)
  const [browse, setBrowse] = useState(false)
  useEffect(() => () => stopPlayback(), [])
  const eff = effectiveTts(value, options)
  const problem = options ? ttsProblem(eff, options.keys, viVoices(options.system)) : null
  const engine: TtsEngine | 'settings' = value ? value.type : 'settings'
  const localVi = options?.system.filter((v) => v.lang.startsWith('vi')) ?? []
  const otherVoices = options?.system.filter((v) => !v.lang.startsWith('vi')) ?? []
  const preview = async (): Promise<void> => {
    if (stop) {
      stop()
      return
    }
    setBusy(true)
    try {
      const p = await api.voice.preview(value, sample || 'Ưu đãi độc quyền chỉ có trên livestream hôm nay, mọi người nhớ vào săn deal nhé!', emotion)
      const s = playFile(p, () => setStop(null))
      setStop(() => s)
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className={`voice-picker ${compact ? 'compact' : ''}`}>
      <div className="voice-picker-row">
        {!fixed && (
          <select
            className="select"
            value={engine}
            aria-label="Dịch vụ giọng đọc"
            onChange={(e) => {
              const v = e.target.value as TtsEngine | 'settings'
              onChange(v === 'settings' ? null : defaultTts(v, options?.settings))
              setBrowse(v === 'vbee')
            }}
          >
            <option value="settings">Theo Cài đặt AI ({ttsLabel(options?.settings)})</option>
            {TTS_ENGINES.map((x) => (
              <option key={x.value} value={x.value}>
                {x.label}
              </option>
            ))}
          </select>
        )}
        {value?.type === 'system' && (
          <select className="select" value={value.voice} onChange={(e) => onChange({ ...value, voice: e.target.value })}>
            <option value="">Tự chọn giọng tiếng Việt</option>
            {localVi.map((v) => (
              <option key={v.name} value={v.name}>
                {v.name} (tiếng Việt)
              </option>
            ))}
            {otherVoices.length > 0 && (
              <optgroup label="Giọng khác">
                {otherVoices.map((v) => (
                  <option key={v.name} value={v.name}>
                    {v.name} · {v.lang}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        )}
        {value?.type === 'fpt' && (
          <select className="select" value={value.voice} onChange={(e) => onChange({ ...value, voice: e.target.value })}>
            {FPT_VOICES.map((v) => (
              <option key={v.value} value={v.value}>
                {v.label}
              </option>
            ))}
          </select>
        )}
        {value?.type === 'vbee' && (
          <button className="btn sm" style={{ flex: '1 1 180px', justifyContent: 'space-between' }} onClick={() => setBrowse(!browse)} title="Chọn giọng Vbee: nghe mẫu, tìm giọng ngọt / trẻ, giống giọng file của bạn">
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Giọng: {value.name || VBEE_VOICES.find((v) => v.value === value.voice)?.label.split(' — ')[0] || value.voice || 'chưa chọn'}</span>
            {browse ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>
        )}
        {value?.type === 'viettel' && (
          <select className="select" value={value.voice} onChange={(e) => onChange({ ...value, voice: e.target.value })}>
            {withCurrent(VIETTEL_VOICES, value.voice).map((v) => (
              <option key={v.value} value={v.value}>
                {v.label}
              </option>
            ))}
          </select>
        )}
        {value?.type === 'elevenlabs' && <input className="input" placeholder="Voice ID ElevenLabs" title={value.name ? `${value.name} · ${value.voiceId}` : undefined} value={value.voiceId} onChange={(e) => onChange({ ...value, voiceId: e.target.value.trim(), name: undefined })} />}
        {value?.type === 'openai-compatible' && <input className="input" placeholder="Tên giọng (vd alloy)" value={value.voice} onChange={(e) => onChange({ ...value, voice: e.target.value.trim() })} />}
        <button className="btn sm" disabled={!isDesktop || busy || Boolean(problem)} onClick={() => void preview()} title="Đọc thử một câu bằng giọng này">
          {busy ? <Loader2 size={12} className="spin" /> : stop ? <Square size={12} /> : <Play size={12} />} {stop ? 'Dừng' : 'Nghe thử'}
        </button>
      </div>
      {value?.type === 'system' && (
        <div className="voice-picker-row">
          <span className="hint" style={{ margin: 0, minWidth: 56 }}>Tốc độ</span>
          <Slider label="Tốc độ đọc" value={value.rate} min={0.6} max={1.6} step={0.05} onChange={(v) => onChange({ ...value, rate: v })} format={(v) => `${v.toFixed(2)}×`} />
        </div>
      )}
      {value?.type === 'fpt' && (
        <div className="voice-picker-row">
          <span className="hint" style={{ margin: 0, minWidth: 56 }}>Tốc độ</span>
          <Slider label="Tốc độ đọc" value={value.speed} min={-3} max={3} step={1} onChange={(v) => onChange({ ...value, speed: Math.round(v) })} format={(v) => (v > 0 ? `+${v}` : String(v))} />
        </div>
      )}
      {(value?.type === 'viettel' || value?.type === 'vbee') && (
        <div className="voice-picker-row">
          <span className="hint" style={{ margin: 0, minWidth: 56 }}>Tốc độ</span>
          {value.type === 'viettel' ? (
            <Slider label="Tốc độ đọc" value={value.speed} min={0.8} max={1.2} step={0.1} onChange={(v) => onChange({ ...value, speed: Math.round(v * 10) / 10 })} format={(v) => `${v.toFixed(1)}×`} />
          ) : (
            <Slider label="Tốc độ đọc" value={value.speed} min={0.5} max={1.5} step={0.05} onChange={(v) => onChange({ ...value, speed: Math.round(v * 20) / 20 })} format={(v) => `${v.toFixed(2)}×`} />
          )}
        </div>
      )}
      {value?.type === 'vbee' && <VbeeTuning value={value} onChange={onChange} />}
      {value?.type === 'vbee' && browse && <VbeeVoices value={value} onChange={onChange} />}
      {problem && (
        <div className="understand-warn">
          <AlertTriangle size={12} /> {problem}
          {settingsLink && (!eff || ['none', 'fpt', 'elevenlabs', 'vbee', 'viettel'].includes(eff.type)) && (
            <button className="btn ghost sm" style={{ marginLeft: 6 }} onClick={() => editor().openSettings('voice')}>
              Mở Cài đặt
            </button>
          )}
        </div>
      )}
    </div>
  )
}
