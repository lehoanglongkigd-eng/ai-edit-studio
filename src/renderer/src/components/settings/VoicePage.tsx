/** Cài đặt → Giọng đọc: giọng AI (Vbee, FPT, Viettel, ElevenLabs, giọng máy, OpenAI) + nghe thử, tách giọng khỏi nhạc nền */
import { useState } from 'react'
import type { AppSettings } from '@shared/schema/settings'
import { defaultTts, ELEVEN_MODELS, FPT_VOICES, VBEE_DEFAULT_VOICE, VIETTEL_VOICES, type TtsEngine } from '@shared/tts-voices'
import { api, cleanError } from '../../api'
import { editor } from '../../store/editor'
import { Field, Select, Slider, Toggle } from '../ui'
import { playFile, VbeeTuning } from '../VoicePicker'
import { VbeeVoices } from '../templates/VbeeVoices'
import { Block, SecretInput, type SettingsCtx } from './common'

/** Đọc thử giọng đang chọn (chưa cần lưu Cài đặt; key mới dán phải lưu trước) */
function TtsTryButton({ tts, unsavedKey }: { tts: AppSettings['providers']['tts']; unsavedKey: boolean }) {
  const [state, setState] = useState<'idle' | 'busy' | 'play'>('idle')
  const [stop, setStop] = useState<null | (() => void)>(null)
  const go = async (): Promise<void> => {
    if (stop) return stop()
    setState('busy')
    try {
      const p = await api.voice.preview(tts, 'Xin chào, đây là giọng đọc thử cho video của bạn. Ưu đãi chỉ có trên livestream hôm nay!')
      setState('play')
      const s = playFile(p, () => {
        setState('idle')
        setStop(null)
      })
      setStop(() => s)
    } catch (e) {
      setState('idle')
      editor().notify(cleanError(e), 'error')
    }
  }
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6 }}>
      <button className="btn sm" disabled={state === 'busy'} onClick={() => void go()}>
        {state === 'busy' ? 'Đang đọc…' : state === 'play' ? 'Dừng' : 'Nghe thử giọng này'}
      </button>
      {unsavedKey && <span className="hint" style={{ margin: 0 }}>Key vừa dán: bấm Lưu trước khi nghe thử.</span>}
    </div>
  )
}

export function VoicePage({ ctx }: { ctx: SettingsCtx }) {
  const { s, edit, secrets } = ctx
  const P = s.providers
  return (
    <>
      <Block id="tts" ctx={ctx}>
        <Select
          value={P.tts.type}
          onChange={(v) =>
            edit((x) => {
              x.providers.tts = defaultTts(v as TtsEngine)
            })
          }
          options={[
            { value: 'none', label: 'Không' },
            { value: 'vbee', label: 'Vbee (giọng Việt, khuyên dùng — mọi giọng, nghe mẫu miễn phí)' },
            { value: 'system', label: 'Giọng của máy (offline, miễn phí)' },
            { value: 'fpt', label: 'FPT.AI (giọng Việt)' },
            { value: 'elevenlabs', label: 'ElevenLabs (có mốc từng từ → karaoke chuẩn)' },
            { value: 'openai-compatible', label: 'API tương thích OpenAI' },
            { value: 'viettel', label: 'Viettel AI (giọng Việt)' },
          ]}
        />
        {P.tts.type === 'fpt' && (
          <>
            <Field label="Giọng">
              <Select
                value={P.tts.voice}
                onChange={(v) => edit((x) => x.providers.tts.type === 'fpt' && void (x.providers.tts.voice = v))}
                options={FPT_VOICES}
              />
            </Field>
            <Field label="Tốc độ">
              <Slider value={P.tts.speed} min={-3} max={3} step={1} onChange={(v) => edit((x) => x.providers.tts.type === 'fpt' && void (x.providers.tts.speed = Math.round(v)))} format={(v) => (v > 0 ? `+${v}` : String(v))} />
            </Field>
            <Field label="API key">
              <SecretInput name="fpt" ctx={ctx} />
            </Field>
          </>
        )}
        {P.tts.type === 'viettel' && (
          <>
            <Field label="Giọng">
              <Select value={P.tts.voice} onChange={(v) => edit((x) => x.providers.tts.type === 'viettel' && void (x.providers.tts.voice = v))} options={VIETTEL_VOICES} />
            </Field>
            <Field label="Tốc độ">
              <Slider value={P.tts.speed} min={0.8} max={1.2} step={0.1} onChange={(v) => edit((x) => x.providers.tts.type === 'viettel' && void (x.providers.tts.speed = Math.round(v * 10) / 10))} format={(v) => `${v.toFixed(1)}×`} />
            </Field>
            <Field label="Token">
              <SecretInput name="viettel" ctx={ctx} placeholder="Dán token Viettel AI…" />
            </Field>
            <div className="hint">
              Đăng ký tài khoản ở <b>viettelai.vn</b> (tặng 50.000 ký tự dùng thử) → lấy token ở <b>viettelai.vn/dashboard/token</b>. Giọng nữ trẻ, hoạt ngôn: <b>Phương Trang</b> (Bắc), <b>Diễm My</b> (Nam) — bấm Nghe thử để chọn. Cảm xúc «Hào hứng» / «Gấp gáp» đọc nhanh hơn.
            </div>
          </>
        )}
        {P.tts.type === 'vbee' && (
          <>
            <Field label="Token">
              <SecretInput name="vbee" ctx={ctx} placeholder="Dán access token Vbee…" />
            </Field>
            <Field label="App ID">
              <SecretInput name="vbeeApp" ctx={ctx} placeholder="Dán App ID Vbee…" />
            </Field>
            <Field label="Mã giọng">
              <input className="input" placeholder={VBEE_DEFAULT_VOICE} value={P.tts.voice} onChange={(e) => edit((x) => x.providers.tts.type === 'vbee' && Object.assign(x.providers.tts, { voice: e.target.value.trim(), name: undefined }))} />
            </Field>
            <Field label="Tốc độ">
              <Slider value={P.tts.speed} min={0.5} max={1.5} step={0.05} onChange={(v) => edit((x) => x.providers.tts.type === 'vbee' && void (x.providers.tts.speed = Math.round(v * 20) / 20))} format={(v) => `${v.toFixed(2)}×`} />
            </Field>
            <VbeeTuning value={P.tts} onChange={(v) => edit((x) => void (x.providers.tts = v))} />
            <VbeeVoices value={P.tts} onChange={(v) => edit((x) => void (x.providers.tts = v))} />
            <div className="hint">
              Tạo ứng dụng ở <b>studio.vbee.vn/apps</b> → lấy <b>App ID</b> và <b>token</b> (chọn hạn dùng dài hoặc vĩnh viễn), dán vào đây rồi bấm Lưu → bấm ↻ trong danh sách để tải mọi giọng của tài khoản (cả giọng riêng của bạn). Đọc được mọi giọng Vbee; 5 giọng có nhãn «nhanh» đọc câu ngắn gần như tức thì. Có whisper (Nhận dạng giọng nói) thì app nghe lại giọng vừa tạo để phụ đề / tít chạy khớp từng chữ.
            </div>
          </>
        )}
        {P.tts.type === 'elevenlabs' && (
          <>
            <Field label="Voice ID">
              <input className="input" placeholder="Lấy trong thư viện giọng ElevenLabs" value={P.tts.voiceId} onChange={(e) => edit((x) => x.providers.tts.type === 'elevenlabs' && void (x.providers.tts.voiceId = e.target.value))} />
            </Field>
            <Field label="Model">
              <select className="select" value={P.tts.model} onChange={(e) => edit((x) => x.providers.tts.type === 'elevenlabs' && void (x.providers.tts.model = e.target.value))}>
                {P.tts.type === 'elevenlabs' && !ELEVEN_MODELS.some((m) => P.tts.type === 'elevenlabs' && m.id === P.tts.model) && <option value={P.tts.model}>{P.tts.model}</option>}
                {ELEVEN_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="API key">
              <SecretInput name="elevenlabs" ctx={ctx} />
            </Field>
          </>
        )}
        {P.tts.type === 'system' && (
          <>
            <Field label="Tên giọng">
              <input className="input" placeholder="Để trống = tự chọn giọng tiếng Việt (vd: Linh)" value={P.tts.voice} onChange={(e) => edit((x) => x.providers.tts.type === 'system' && void (x.providers.tts.voice = e.target.value))} />
            </Field>
            <Field label="Tốc độ">
              <Slider value={P.tts.rate} min={0.6} max={1.6} step={0.05} onChange={(v) => edit((x) => x.providers.tts.type === 'system' && void (x.providers.tts.rate = v))} format={(v) => `${v.toFixed(2)}×`} />
            </Field>
          </>
        )}
        {P.tts.type === 'openai-compatible' && (
          <>
            <Field label="Địa chỉ">
              <input className="input" value={P.tts.baseUrl} onChange={(e) => edit((x) => x.providers.tts.type === 'openai-compatible' && void (x.providers.tts.baseUrl = e.target.value))} />
            </Field>
            <Field label="Model / giọng">
              <div className="cols-2">
                <input className="input" value={P.tts.model} onChange={(e) => edit((x) => x.providers.tts.type === 'openai-compatible' && void (x.providers.tts.model = e.target.value))} />
                <input className="input" value={P.tts.voice} onChange={(e) => edit((x) => x.providers.tts.type === 'openai-compatible' && void (x.providers.tts.voice = e.target.value))} />
              </div>
            </Field>
            <Field label="API key">
              <SecretInput name="tts" ctx={ctx} />
            </Field>
            <div className="hint">
              Giọng Việt miễn phí chạy trên máy, nhân bản giọng của bạn từ 3–8 giây mẫu: <b>VieNeu-TTS</b> (github.com/pnnbao97/VieNeu-TTS, Apache-2.0) — chạy server tương thích OpenAI của nó rồi đặt địa chỉ <code>http://127.0.0.1:8000/v1</code>.
            </div>
          </>
        )}
        {P.tts.type !== 'none' && <TtsTryButton tts={P.tts} unsavedKey={Boolean(secrets.fpt || secrets.elevenlabs || secrets.tts || secrets.vbee || secrets.vbeeApp || secrets.viettel)} />}
      </Block>
      <Block id="isolate" ctx={ctx}>
        <div className="hint" style={{ marginBottom: 6 }}>
          Luôn có sẵn: tách tiếng khỏi video, lọc ồn bằng AI (RNNoise), cân âm lượng, rút khoảng lặng dài. Tuỳ chọn dưới đây dùng khi giọng bị lẫn NHẠC NỀN.
        </div>
        <Field label="Tách giọng khỏi nhạc">
          <Toggle
            checked={Boolean(s.voice?.isolate?.enabled)}
            onChange={(v) =>
              edit((x) => {
                x.voice = { ...(x.voice ?? {}), isolate: { ...(x.voice?.isolate ?? { command: 'audio-separator', args: ['{in}', '--model_filename', 'model_bs_roformer_ep_317_sdr_12.9755.ckpt', '--single_stem=Vocals', '--output_dir', '{outDir}'], timeoutSec: 900 }), enabled: v } }
              })
            }
            label="Gọi công cụ tách giọng đã cài trên máy (audio-separator / Demucs)"
          />
        </Field>
        {s.voice?.isolate?.enabled && (
          <>
            <Field label="Lệnh">
              <input className="input" value={s.voice.isolate.command} onChange={(e) => edit((x) => x.voice?.isolate && void (x.voice.isolate.command = e.target.value))} />
            </Field>
            <Field label="Tham số">
              <textarea
                className="input"
                rows={3}
                value={s.voice.isolate.args.join('\n')}
                onChange={(e) => edit((x) => x.voice?.isolate && void (x.voice.isolate.args = e.target.value.split('\n').filter((l) => l.trim())))}
              />
            </Field>
            <div className="hint">
              Mỗi dòng một tham số; biến {'{in}'} (file wav vào), {'{outDir}'} (thư mục ra). App tự tìm file có chữ "vocals". Ví dụ Demucs: lệnh <code>demucs</code>, tham số <code>--two-stems=vocals</code> · <code>-o</code> · <code>{'{outDir}'}</code> · <code>{'{in}'}</code>.
            </div>
          </>
        )}
      </Block>
    </>
  )
}
