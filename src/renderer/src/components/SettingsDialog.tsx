import { Cpu, KeyRound, Save } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AppInfo } from '@shared/ipc'
import type { AppSettings, PublicSettings, SecretName } from '@shared/schema/settings'
import { api, cleanError } from '../api'
import { editor } from '../store/editor'
import { Field, Modal, Section, Segmented, Select, Slider, Toggle } from './ui'
import { UpdateSettings } from './Updates'
import { WhisperSetup } from './WhisperSetup'
import { REPLICATE_VIDEO_MODELS } from '@shared/replicate-models'
import { defaultTts, ELEVEN_MODELS, FPT_VOICES, VBEE_DEFAULT_VOICE, VIETTEL_VOICES, type TtsEngine } from '@shared/tts-voices'
import { playFile, VbeeTuning } from './VoicePicker'
import { VbeeVoices } from './templates/VbeeVoices'
import { saveProject } from '../App'
import { ClaudeMcpSection, MusicLibrarySection } from './templates/TemplateSettings'

function SecretInput({ name, has, value, onChange, placeholder }: { name: SecretName; has: boolean; value: string | null | undefined; onChange: (n: SecretName, v: string | null) => void; placeholder?: string }) {
  return (
    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
      <input
        className="input"
        type="password"
        placeholder={has && value === undefined ? '•••••• (đã lưu, mã hoá)' : placeholder ?? 'Dán API key…'}
        value={value ?? ''}
        onChange={(e) => onChange(name, e.target.value)}
      />
      {has && (
        <button className="btn sm ghost" onClick={() => onChange(name, null)} title="Xoá key đã lưu">
          Xoá
        </button>
      )}
    </div>
  )
}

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

export function SettingsDialog() {
  const [s, setS] = useState<PublicSettings | null>(null)
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [secrets, setSecrets] = useState<Partial<Record<SecretName, string | null>>>({})
  useEffect(() => {
    void api.settings.get().then(setS)
    void api.app.info().then(setInfo)
  }, [])
  if (!s) return null
  const P = s.providers
  // cập nhật theo trạng thái MỚI NHẤT (an toàn cho cả lời gọi bất đồng bộ, vd tự điền whisper.cpp)
  const edit = (fn: (x: AppSettings) => void): void =>
    setS((cur) => {
      if (!cur) return cur
      const next = JSON.parse(JSON.stringify(cur)) as PublicSettings
      fn(next)
      return next
    })
  const setSecret = (n: SecretName, v: string | null): void => setSecrets((cur) => ({ ...cur, [n]: v }))
  const save = async (): Promise<void> => {
    try {
      const { secrets: _has, ...settings } = s
      void _has
      const changed = Object.fromEntries(Object.entries(secrets).filter(([, v]) => v === null || (typeof v === 'string' && v.trim()))) as Partial<Record<SecretName, string | null>>
      const r = await api.settings.update({ settings, secrets: changed })
      setS(r)
      setSecrets({})
      editor().set('proxyMode', r.preview?.proxy ?? 'auto')
      editor().notify('Đã lưu cài đặt', 'success')
      editor().set('dialog', null)
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    }
  }

  return (
    <Modal
      title="Cài đặt — AI (Local & API), cập nhật"
      icon={<Cpu size={16} color="var(--accent)" />}
      onClose={() => editor().set('dialog', null)}
      width={760}
      footer={
        <>
          <button className="btn" onClick={() => editor().set('dialog', null)}>
            Huỷ
          </button>
          <button className="btn primary" onClick={() => void save()}>
            <Save size={14} /> Lưu
          </button>
        </>
      }
    >
      <div className="callout" style={{ marginBottom: 12 }}>
        <KeyRound size={12} /> API key được mã hoá bằng kho khoá của hệ điều hành (Keychain/DPAPI) và chỉ dùng trong tiến trình chính. Không cấu hình gì, app vẫn dựng được (phân tích từ khoá, căn voice theo khoảng lặng, giọng đọc của máy, khung tạm).
      </div>
      <Section title="LLM — đọc hiểu kịch bản, chọn hình">
        <Segmented
          value={P.llm.type}
          onChange={(v) =>
            edit((x) => {
              x.providers.llm = v === 'anthropic' ? { type: 'anthropic', model: 'claude-opus-5-5', effort: 'medium' } : v === 'openai-compatible' ? { type: 'openai-compatible', baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5:14b' } : { type: 'none' }
            })
          }
          options={[
            { value: 'none', label: 'Không (từ khoá)' },
            { value: 'anthropic', label: 'Claude (API)' },
            { value: 'openai-compatible', label: 'Local / tương thích OpenAI' },
          ]}
        />
        {P.llm.type === 'anthropic' && (
          <>
            <Field label="Model">
              <input className="input" value={P.llm.model} onChange={(e) => edit((x) => x.providers.llm.type === 'anthropic' && void (x.providers.llm.model = e.target.value))} />
            </Field>
            <Field label="Mức suy luận">
              <Segmented value={P.llm.effort} onChange={(v) => edit((x) => x.providers.llm.type === 'anthropic' && void (x.providers.llm.effort = v))} options={[{ value: 'low', label: 'Thấp' }, { value: 'medium', label: 'Vừa' }, { value: 'high', label: 'Cao' }]} />
            </Field>
            <Field label="API key">
              <SecretInput name="anthropic" has={s.secrets.anthropic} value={secrets.anthropic} onChange={setSecret} />
            </Field>
          </>
        )}
        {P.llm.type === 'openai-compatible' && (
          <>
            <Field label="Địa chỉ">
              <input className="input" value={P.llm.baseUrl} onChange={(e) => edit((x) => x.providers.llm.type === 'openai-compatible' && void (x.providers.llm.baseUrl = e.target.value))} />
            </Field>
            <Field label="Model">
              <input className="input" value={P.llm.model} onChange={(e) => edit((x) => x.providers.llm.type === 'openai-compatible' && void (x.providers.llm.model = e.target.value))} />
            </Field>
            <Field label="API key">
              <SecretInput name="llm" has={s.secrets.llm} value={secrets.llm} onChange={setSecret} />
            </Field>
            <div className="hint">Ollama: http://localhost:11434/v1 · LM Studio: http://localhost:1234/v1 (không cần key).</div>
          </>
        )}
      </Section>
      <Section title="Nhận dạng giọng nói (ASR) — căn lời với voice">
        <Segmented
          value={P.asr.type}
          onChange={(v) => {
            edit((x) => {
              x.providers.asr = v === 'whisper-cpp' ? { type: 'whisper-cpp', binaryPath: '', modelPath: '', language: 'vi' } : v === 'openai-compatible' ? { type: 'openai-compatible', baseUrl: 'https://api.openai.com/v1', model: 'whisper-1', language: 'vi' } : { type: 'none' }
            })
            // tự điền đường dẫn whisper.cpp + model nếu đã cài trên máy
            if (v === 'whisper-cpp')
              void api.ai.detectWhisper().then((w) => {
                if (w)
                  edit((x) => {
                    if (x.providers.asr.type === 'whisper-cpp' && !x.providers.asr.binaryPath && !x.providers.asr.modelPath) {
                      x.providers.asr.binaryPath = w.binaryPath
                      x.providers.asr.modelPath = w.modelPath
                    }
                  })
              }, () => undefined)
          }}
          options={[
            { value: 'none', label: 'Không (khoảng lặng)' },
            { value: 'whisper-cpp', label: 'whisper.cpp (local)' },
            { value: 'openai-compatible', label: 'API tương thích OpenAI' },
          ]}
        />
        {(P.asr.type === 'none' || (P.asr.type === 'whisper-cpp' && (!P.asr.binaryPath || !P.asr.modelPath))) && (
          <WhisperSetup
            onInstalled={(_s, r) =>
              edit((x) => {
                const language = x.providers.asr.type === 'whisper-cpp' ? x.providers.asr.language || 'vi' : 'vi'
                x.providers.asr = { type: 'whisper-cpp', binaryPath: r.binaryPath, modelPath: r.modelPath, language }
              })
            }
          />
        )}
        {P.asr.type === 'whisper-cpp' && (
          <>
            <Field label="File chạy">
              <input className="input" placeholder="/opt/homebrew/bin/whisper-cli" value={P.asr.binaryPath} onChange={(e) => edit((x) => x.providers.asr.type === 'whisper-cpp' && void (x.providers.asr.binaryPath = e.target.value))} />
            </Field>
            <Field label="Model">
              <input className="input" placeholder="…/ggml-large-v3-turbo.bin" value={P.asr.modelPath} onChange={(e) => edit((x) => x.providers.asr.type === 'whisper-cpp' && void (x.providers.asr.modelPath = e.target.value))} />
            </Field>
          </>
        )}
        {P.asr.type === 'openai-compatible' && (
          <>
            <Field label="Địa chỉ">
              <input className="input" value={P.asr.baseUrl} onChange={(e) => edit((x) => x.providers.asr.type === 'openai-compatible' && void (x.providers.asr.baseUrl = e.target.value))} />
            </Field>
            <Field label="Model">
              <input className="input" value={P.asr.model} onChange={(e) => edit((x) => x.providers.asr.type === 'openai-compatible' && void (x.providers.asr.model = e.target.value))} />
            </Field>
            <Field label="API key">
              <SecretInput name="asr" has={s.secrets.asr} value={secrets.asr} onChange={setSecret} />
            </Field>
          </>
        )}
      </Section>
      <Section title="Giọng đọc (TTS)">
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
              <SecretInput name="fpt" has={s.secrets.fpt} value={secrets.fpt} onChange={setSecret} />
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
              <SecretInput name="viettel" has={s.secrets.viettel} value={secrets.viettel} onChange={setSecret} placeholder="Dán token Viettel AI…" />
            </Field>
            <div className="hint">
              Đăng ký tài khoản ở <b>viettelai.vn</b> (tặng 50.000 ký tự dùng thử) → lấy token ở <b>viettelai.vn/dashboard/token</b>. Giọng nữ trẻ, hoạt ngôn: <b>Phương Trang</b> (Bắc), <b>Diễm My</b> (Nam) — bấm Nghe thử để chọn. Cảm xúc «Hào hứng» / «Gấp gáp» đọc nhanh hơn.
            </div>
          </>
        )}
        {P.tts.type === 'vbee' && (
          <>
            <Field label="Token">
              <SecretInput name="vbee" has={s.secrets.vbee} value={secrets.vbee} onChange={setSecret} placeholder="Dán access token Vbee…" />
            </Field>
            <Field label="App ID">
              <SecretInput name="vbeeApp" has={s.secrets.vbeeApp} value={secrets.vbeeApp} onChange={setSecret} placeholder="Dán App ID Vbee…" />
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
              <SecretInput name="elevenlabs" has={s.secrets.elevenlabs} value={secrets.elevenlabs} onChange={setSecret} />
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
              <SecretInput name="tts" has={s.secrets.tts} value={secrets.tts} onChange={setSecret} />
            </Field>
            <div className="hint">
              Giọng Việt miễn phí chạy trên máy, nhân bản giọng của bạn từ 3–8 giây mẫu: <b>VieNeu-TTS</b> (github.com/pnnbao97/VieNeu-TTS, Apache-2.0) — chạy server tương thích OpenAI của nó rồi đặt địa chỉ <code>http://127.0.0.1:8000/v1</code>.
            </div>
          </>
        )}
        {P.tts.type !== 'none' && <TtsTryButton tts={P.tts} unsavedKey={Boolean(secrets.fpt || secrets.elevenlabs || secrets.tts || secrets.vbee || secrets.vbeeApp || secrets.viettel)} />}
      </Section>
      <Section title="Xử lý giọng thu sẵn / tách từ video">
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
      </Section>
      <Section title="AI thị giác — xem nội dung media để khớp hình">
        <Segmented
          value={P.vision?.type ?? 'none'}
          onChange={(v) =>
            edit((x) => {
              x.providers.vision = v === 'anthropic' ? { type: 'anthropic', model: 'claude-opus-5-5' } : v === 'openai-compatible' ? { type: 'openai-compatible', baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5vl:7b' } : { type: 'none' }
            })
          }
          options={[
            { value: 'none', label: 'Tắt (theo tên file)' },
            { value: 'anthropic', label: 'Claude (API)' },
            { value: 'openai-compatible', label: 'Local / tương thích OpenAI' },
          ]}
        />
        {P.vision?.type === 'anthropic' && (
          <>
            <Field label="Model">
              <input className="input" value={P.vision.model} onChange={(e) => edit((x) => x.providers.vision?.type === 'anthropic' && void (x.providers.vision.model = e.target.value))} />
            </Field>
            <div className="hint">Dùng chung API key Claude ở mục LLM. Mỗi media gửi 1–3 ảnh nhỏ (512px), kết quả được lưu đệm.</div>
            <Field label="API key">
              <SecretInput name="anthropic" has={s.secrets.anthropic} value={secrets.anthropic} onChange={setSecret} />
            </Field>
          </>
        )}
        {P.vision?.type === 'openai-compatible' && (
          <>
            <Field label="Địa chỉ">
              <input className="input" value={P.vision.baseUrl} onChange={(e) => edit((x) => x.providers.vision?.type === 'openai-compatible' && void (x.providers.vision.baseUrl = e.target.value))} />
            </Field>
            <Field label="Model">
              <input className="input" value={P.vision.model} onChange={(e) => edit((x) => x.providers.vision?.type === 'openai-compatible' && void (x.providers.vision.model = e.target.value))} />
            </Field>
            <Field label="API key">
              <SecretInput name="vision" has={s.secrets.vision} value={secrets.vision} onChange={setSecret} />
            </Field>
            <div className="hint">Ollama: `ollama pull qwen2.5vl:7b` (hoặc llava) rồi dùng http://localhost:11434/v1.</div>
          </>
        )}
      </Section>
      <Section title="Nguồn footage tự động">
        <Field label="Pexels (stock)">
          <Toggle checked={P.footage.pexels.enabled} onChange={(v) => edit((x) => void (x.providers.footage.pexels.enabled = v))} label="Tìm video/ảnh miễn phí bản quyền" />
        </Field>
        {P.footage.pexels.enabled && (
          <Field label="Pexels key">
            <SecretInput name="pexels" has={s.secrets.pexels} value={secrets.pexels} onChange={setSecret} />
          </Field>
        )}
        <Field label="Pixabay (stock)">
          <Toggle checked={Boolean(P.footage.pixabay?.enabled)} onChange={(v) => edit((x) => void (x.providers.footage.pixabay = { enabled: v }))} label="Video/ảnh miễn phí, tải về máy, ghi nguồn tác giả" />
        </Field>
        {P.footage.pixabay?.enabled && (
          <Field label="Pixabay key">
            <SecretInput name="pixabay" has={s.secrets.pixabay} value={secrets.pixabay} onChange={setSecret} />
          </Field>
        )}
        <Field label="ComfyUI (local)">
          <Toggle
            checked={Boolean(P.footage.comfyui?.enabled)}
            onChange={(v) => edit((x) => void (x.providers.footage.comfyui = { ...(x.providers.footage.comfyui ?? { baseUrl: 'http://127.0.0.1:8188', workflowPath: '', kind: 'image', timeoutSec: 900 }), enabled: v }))}
            label="Tạo ảnh/video bằng workflow ComfyUI của bạn (SDXL, Flux, Wan2.x…)"
          />
        </Field>
        {P.footage.comfyui?.enabled && (
          <>
            <Field label="Địa chỉ">
              <input className="input" value={P.footage.comfyui.baseUrl} onChange={(e) => edit((x) => x.providers.footage.comfyui && void (x.providers.footage.comfyui.baseUrl = e.target.value))} />
            </Field>
            <Field label="Workflow (API)">
              <div style={{ display: 'flex', gap: 6 }}>
                <input className="input" placeholder="…/workflow_api.json" value={P.footage.comfyui.workflowPath} onChange={(e) => edit((x) => x.providers.footage.comfyui && void (x.providers.footage.comfyui.workflowPath = e.target.value))} />
                <button
                  className="btn sm"
                  onClick={async () => {
                    const f = await api.dialog.openFiles({ title: 'Chọn workflow ComfyUI (Save → API Format)', filters: [{ name: 'JSON', extensions: ['json'] }] })
                    if (f[0]) edit((x) => x.providers.footage.comfyui && void (x.providers.footage.comfyui.workflowPath = f[0]))
                  }}
                >
                  Chọn…
                </button>
              </div>
            </Field>
            <Field label="Loại">
              <Segmented value={P.footage.comfyui.kind} onChange={(v) => edit((x) => x.providers.footage.comfyui && void (x.providers.footage.comfyui.kind = v))} options={[{ value: 'image', label: 'Ảnh' }, { value: 'video', label: 'Video' }]} />
            </Field>
            <div className="hint">Trong workflow, đặt các ô cần thay bằng {'{{prompt}} {{negative}} {{seed}} {{width}} {{height}} {{frames}} {{fps}}'}.</div>
          </>
        )}
        <Field label="Video AI (Replicate)">
          <Toggle
            checked={Boolean(P.footage.replicate?.enabled)}
            onChange={(v) => edit((x) => void (x.providers.footage.replicate = { ...(x.providers.footage.replicate ?? { model: REPLICATE_VIDEO_MODELS[0].slug, maxPerRun: 6 }), enabled: v }))}
            label="AI tự tạo footage VIDEO khi kịch bản cần mà không có sẵn (Wan 2.2, Seedance, Kling, Veo)"
          />
        </Field>
        {P.footage.replicate?.enabled && (
          <>
            <Field label="Model">
              <Select
                value={P.footage.replicate.model}
                onChange={(v) => edit((x) => x.providers.footage.replicate && void (x.providers.footage.replicate.model = v))}
                options={[
                  ...REPLICATE_VIDEO_MODELS.map((m) => ({ value: m.slug, label: `${m.label} — ${m.price}` })),
                  ...(REPLICATE_VIDEO_MODELS.some((m) => m.slug === P.footage.replicate?.model) ? [] : [{ value: P.footage.replicate.model, label: P.footage.replicate.model }]),
                ]}
              />
            </Field>
            <Field label="Tối đa / lần dựng">
              <Slider value={P.footage.replicate.maxPerRun} min={1} max={30} step={1} onChange={(v) => edit((x) => x.providers.footage.replicate && void (x.providers.footage.replicate.maxPerRun = Math.round(v)))} format={(v) => `${Math.round(v)} clip`} />
            </Field>
            <Field label="API token">
              <SecretInput name="replicate" has={s.secrets.replicate} value={secrets.replicate} onChange={setSecret} />
            </Field>
            <div className="hint">Tính phí theo lượt trên tài khoản Replicate của bạn (replicate.com/account/api-tokens). Giới hạn số clip để kiểm soát chi phí.</div>
          </>
        )}
        <Field label="AI tạo ảnh">
          <Select
            value={P.footage.image.type}
            onChange={(v) => edit((x) => void (x.providers.footage.image = v === 'openai-compatible' ? { type: 'openai-compatible', baseUrl: 'https://api.openai.com/v1', model: 'gpt-image-1', size: '' } : { type: 'none' }))}
            options={[
              { value: 'none', label: 'Tắt' },
              { value: 'openai-compatible', label: 'API /images/generations' },
            ]}
          />
        </Field>
        {P.footage.image.type === 'openai-compatible' && (
          <>
            <Field label="Địa chỉ / model">
              <div className="cols-2">
                <input className="input" value={P.footage.image.baseUrl} onChange={(e) => edit((x) => x.providers.footage.image.type === 'openai-compatible' && void (x.providers.footage.image.baseUrl = e.target.value))} />
                <input className="input" value={P.footage.image.model} onChange={(e) => edit((x) => x.providers.footage.image.type === 'openai-compatible' && void (x.providers.footage.image.model = e.target.value))} />
              </div>
            </Field>
            <Field label="API key">
              <SecretInput name="image" has={s.secrets.image} value={secrets.image} onChange={setSecret} />
            </Field>
          </>
        )}
        <Field label="Lệnh AI local">
          <Toggle checked={P.footage.command.enabled} onChange={(v) => edit((x) => void (x.providers.footage.command.enabled = v))} label="Gọi script của bạn (ComfyUI, SDXL, Wan…)" />
        </Field>
        {P.footage.command.enabled && (
          <>
            <Field label="Loại">
              <Segmented value={P.footage.command.kind} onChange={(v) => edit((x) => void (x.providers.footage.command.kind = v))} options={[{ value: 'image', label: 'Ảnh' }, { value: 'video', label: 'Video' }]} />
            </Field>
            <Field label="Lệnh">
              <input className="input" value={P.footage.command.command} onChange={(e) => edit((x) => void (x.providers.footage.command.command = e.target.value))} />
            </Field>
            <Field label="Tham số">
              <textarea className="textarea" rows={3} value={P.footage.command.args.join('\n')} onChange={(e) => edit((x) => void (x.providers.footage.command.args = e.target.value.split('\n').filter((a) => a.length)))} />
            </Field>
            <div className="hint">Mỗi dòng một tham số. Biến: {'{prompt} {out} {seconds} {width} {height} {aspect}'} — script phải ghi file ra {'{out}'}.</div>
          </>
        )}
      </Section>
      <Section title="Xem trước, xuất video & Bộ não Kiểu Edit">
        <Field label="Proxy xem trước">
          <Select
            value={s.preview?.proxy ?? 'auto'}
            onChange={(v) => edit((x) => void (x.preview = { proxy: v as 'auto' | 'all' | 'off' }))}
            options={[
              { value: 'auto', label: 'Tự động — video 4K / HEVC / ProRes / bitrate cao' },
              { value: 'all', label: 'Mọi video trên timeline' },
              { value: 'off', label: 'Tắt — luôn xem file gốc' },
            ]}
          />
        </Field>
        <ProxyStorage />
        <div className="hint">
          Proxy là bản nhẹ 540p tạo nền, chỉ dùng để xem & tua mượt; xuất video luôn dùng file gốc. Bật/tắt proxy cho từng file: chuột phải vào media trong
          thư viện. Nút "Proxy" trên trình phát chuyển nhanh giữa proxy và file gốc.
        </div>
        <Field label="Xuất video">
          <Toggle checked={s.render?.hardware !== false} onChange={(v) => edit((x) => void (x.render = { hardware: v }))} label="Tăng tốc phần cứng (GPU) nếu máy có" />
        </Field>
        <Field label="Bộ não Kiểu Edit">
          <Toggle checked={s.brain?.autoLearn !== false} onChange={(v) => edit((x) => void (x.brain = { autoLearn: v }))} label="Tự học kiểu edit mỗi lần xuất video (lưu phiên bản, quay lại được)" />
        </Field>
      </Section>
      <ClaudeMcpSection s={s} edit={edit} />
      <MusicLibrarySection s={s} edit={edit} />
      <Section title="Cập nhật ứng dụng">
        <UpdateSettings autoCheck={s.updates?.autoCheck !== false} onAutoCheck={(v) => edit((x) => void (x.updates = { autoCheck: v }))} onSave={() => saveProject()} />
      </Section>
      <Section title="FFmpeg">
        <div className="kv">
          <div>ffmpeg</div>
          <div>{info?.ffmpeg.ok ? info.ffmpeg.version.slice(0, 60) : 'chưa tìm thấy'}</div>
          <div>ffprobe</div>
          <div>{info?.ffprobe.ok ? info.ffprobe.version.slice(0, 60) : 'chưa tìm thấy'}</div>
        </div>
        <Field label="ffmpeg riêng">
          <input className="input" placeholder="Để trống = dùng bản đóng gói" value={s.ffmpegPath ?? ''} onChange={(e) => edit((x) => void (x.ffmpegPath = e.target.value || undefined))} />
        </Field>
        <Field label="Thư mục dự án">
          <input className="input" placeholder={info?.projectsDir} value={s.projectsDir ?? ''} onChange={(e) => edit((x) => void (x.projectsDir = e.target.value || undefined))} />
        </Field>
      </Section>
    </Modal>
  )
}

function ProxyStorage() {
  const [st, setSt] = useState<{ count: number; bytes: number } | null>(null)
  const load = (): void => void api.media.proxyStats().then(setSt, () => setSt(null))
  useEffect(load, [])
  if (!st) return null
  return (
    <Field label="Bộ nhớ proxy">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span className="hint" style={{ margin: 0 }}>
          {st.count} file · {(st.bytes / 1024 / 1024).toFixed(st.bytes > 1e9 ? 0 : 1)} MB
        </span>
        <button
          className="btn sm"
          disabled={!st.count}
          onClick={async () => {
            const n = await api.media.proxyClear()
            editor().set('proxies', {})
            editor().set('proxyQueued', 0)
            editor().set('proxyEpoch', editor().proxyEpoch + 1)
            editor().notify(`Đã xoá ${n} proxy — app sẽ tạo lại khi cần.`, 'success')
            load()
          }}
        >
          Xoá toàn bộ proxy
        </button>
      </div>
    </Field>
  )
}
