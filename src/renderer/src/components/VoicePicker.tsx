/**
 * Ô CHỌN GIỌNG AI tại chỗ (không đổi Cài đặt AI): engine + giọng + tốc độ, nghe thử.
 * `value = null` = theo Cài đặt AI. Dùng ở hộp Dựng và trang Kịch bản & Voice.
 */
import { AlertTriangle, Loader2, Play, Square } from 'lucide-react'
import { useEffect, useState } from 'react'
import { mediaUrl, type VoiceOptions } from '@shared/ipc'
import type { TtsProvider } from '@shared/schema/settings'
import { defaultTts, FPT_VOICES, TTS_ENGINES, ttsLabel, ttsProblem, type TtsEngine, type VoiceEmotion } from '@shared/tts-voices'
import { api, cleanError, isDesktop } from '../api'
import { editor } from '../store/editor'
import { Slider } from './ui'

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

/** Giọng thực sự dùng (null → theo Cài đặt) */
export const effectiveTts = (v: TtsProvider | null, o: VoiceOptions | null): TtsProvider | null => v ?? o?.settings ?? null

export function VoicePicker({ value, onChange, options, sample, compact, settingsLink, emotion }: { value: TtsProvider | null; onChange(v: TtsProvider | null): void; options: VoiceOptions | null; sample?: string; compact?: boolean; /** hiện nút mở Cài đặt AI (không dùng trong hộp thoại khác) */ settingsLink?: boolean; /** nghe thử theo cảm xúc này */ emotion?: VoiceEmotion }) {
  const [busy, setBusy] = useState(false)
  const [stop, setStop] = useState<null | (() => void)>(null)
  useEffect(() => () => stopPlayback(), [])
  const eff = effectiveTts(value, options)
  const problem = options ? ttsProblem(eff, options.keys, options.system.length) : null
  const engine: TtsEngine | 'settings' = value ? value.type : 'settings'
  const viVoices = options?.system.filter((v) => v.lang.startsWith('vi')) ?? []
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
        <select
          className="select"
          value={engine}
          onChange={(e) => {
            const v = e.target.value as TtsEngine | 'settings'
            onChange(v === 'settings' ? null : defaultTts(v, options?.settings))
          }}
        >
          <option value="settings">Theo Cài đặt AI ({ttsLabel(options?.settings)})</option>
          {TTS_ENGINES.map((x) => (
            <option key={x.value} value={x.value}>
              {x.label}
            </option>
          ))}
        </select>
        {value?.type === 'system' && (
          <select className="select" value={value.voice} onChange={(e) => onChange({ ...value, voice: e.target.value })}>
            <option value="">Tự chọn giọng tiếng Việt</option>
            {viVoices.map((v) => (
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
        {value?.type === 'elevenlabs' && <input className="input" placeholder="Voice ID ElevenLabs" title={value.name ? `${value.name} · ${value.voiceId}` : undefined} value={value.voiceId} onChange={(e) => onChange({ ...value, voiceId: e.target.value.trim(), name: undefined })} />}
        {value?.type === 'openai-compatible' && <input className="input" placeholder="Tên giọng (vd alloy)" value={value.voice} onChange={(e) => onChange({ ...value, voice: e.target.value.trim() })} />}
        <button className="btn sm" disabled={!isDesktop || busy || Boolean(problem)} onClick={() => void preview()} title="Đọc thử một câu bằng giọng này">
          {busy ? <Loader2 size={12} className="spin" /> : stop ? <Square size={12} /> : <Play size={12} />} {stop ? 'Dừng' : 'Nghe thử'}
        </button>
      </div>
      {value?.type === 'system' && (
        <div className="voice-picker-row">
          <span className="hint" style={{ margin: 0, minWidth: 56 }}>Tốc độ</span>
          <Slider value={value.rate} min={0.6} max={1.6} step={0.05} onChange={(v) => onChange({ ...value, rate: v })} format={(v) => `${v.toFixed(2)}×`} />
        </div>
      )}
      {value?.type === 'fpt' && (
        <div className="voice-picker-row">
          <span className="hint" style={{ margin: 0, minWidth: 56 }}>Tốc độ</span>
          <Slider value={value.speed} min={-3} max={3} step={1} onChange={(v) => onChange({ ...value, speed: Math.round(v) })} format={(v) => (v > 0 ? `+${v}` : String(v))} />
        </div>
      )}
      {problem && (
        <div className="understand-warn">
          <AlertTriangle size={12} /> {problem}
          {settingsLink && (eff?.type === 'fpt' || eff?.type === 'elevenlabs' || !eff || eff.type === 'none') && (
            <button className="btn ghost sm" style={{ marginLeft: 6 }} onClick={() => editor().set('dialog', 'settings')}>
              Mở Cài đặt AI
            </button>
          )}
        </div>
      )}
    </div>
  )
}
