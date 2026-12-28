/** Cài đặt → AI: Claude viết kịch bản, chi phí mỗi lượt, xem hình, nghe lời nói */
import { DEFAULT_DIRECTOR, type AppSettings } from '@shared/schema/settings'
import { api } from '../../api'
import { Field, Segmented, Slider, Toggle } from '../ui'
import { WhisperSetup } from '../WhisperSetup'
import { AiHealthPanel } from './AiHealthPanel'
import { Block, SecretInput, type SettingsCtx } from './common'

type Director = NonNullable<AppSettings['director']>

export function AiPage({ ctx }: { ctx: SettingsCtx }) {
  const { s, edit } = ctx
  const P = s.providers
  const dir: Director = { ...DEFAULT_DIRECTOR, ...s.director }
  const setDir = (patch: Partial<Director>): void => edit((x) => void (x.director = { ...DEFAULT_DIRECTOR, ...x.director, ...patch }))
  return (
    <>
      <Block id="health" ctx={ctx}>
        <AiHealthPanel ctx={ctx} />
      </Block>
      <Block id="llm" ctx={ctx}>
        <Segmented
          value={P.llm.type}
          onChange={(v) =>
            edit((x) => {
              x.providers.llm = v === 'anthropic' ? { type: 'anthropic', model: 'claude-opus-5-5', effort: 'medium' } : v === 'openai-compatible' ? { type: 'openai-compatible', baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5:14b' } : { type: 'none' }
            })
          }
          options={[
            { value: 'anthropic', label: 'Claude' },
            { value: 'openai-compatible', label: 'AI khác' },
            { value: 'none', label: 'Tắt' },
          ]}
        />
        {P.llm.type === 'none' && <div className="hint">Chưa bật thì bạn phải tự viết kịch bản, và app ghép cảnh theo tên file.</div>}
        {P.llm.type === 'anthropic' && (
          <>
            <Field label="Khoá API Claude">
              <SecretInput name="anthropic" ctx={ctx} />
            </Field>
            <Field label="Bản Claude">
              <input className="input" value={P.llm.model} onChange={(e) => edit((x) => x.providers.llm.type === 'anthropic' && void (x.providers.llm.model = e.target.value))} />
            </Field>
            <Field label="Nghĩ kỹ">
              <Segmented value={P.llm.effort} onChange={(v) => edit((x) => x.providers.llm.type === 'anthropic' && void (x.providers.llm.effort = v))} options={[{ value: 'low', label: 'Nhanh' }, { value: 'medium', label: 'Vừa' }, { value: 'high', label: 'Kỹ' }]} />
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
            <Field label="Khoá API">
              <SecretInput name="llm" ctx={ctx} />
            </Field>
            <div className="hint">Ollama: http://localhost:11434/v1 · LM Studio: http://localhost:1234/v1 (không cần key).</div>
          </>
        )}
      </Block>
      <Block id="director" ctx={ctx}>
        <Field label="Tối đa mỗi lượt">
          <Slider value={dir.maxUsd} min={0.5} max={20} step={0.5} onChange={(v) => setDir({ maxUsd: Math.round(v * 2) / 2 })} format={(v) => `$${v.toFixed(1)}`} />
        </Field>
        <Field label="Xem kỹ">
          <Segmented value={dir.effort} onChange={(v) => setDir({ effort: v })} options={[{ value: 'low', label: 'Nhanh, rẻ' }, { value: 'medium', label: 'Vừa' }, { value: 'high', label: 'Kỹ nhất' }]} />
        </Field>
        <Field label="Từng cảnh">
          <Toggle checked={dir.shotLog} onChange={(v) => setDir({ shotLog: v })} label="Claude xem hình của từng cảnh trong clip mẫu: đúng hơn, tốn thêm một ít" />
        </Field>
        <div className="hint">
          Tính cho lúc học clip mẫu và lúc lệnh dựng có dặn thêm. Tới mức tối đa thì app dừng và giữ phần đã có.
        </div>
      </Block>
      <Block id="vision" ctx={ctx}>
        <Segmented
          value={P.vision?.type ?? 'none'}
          onChange={(v) =>
            edit((x) => {
              x.providers.vision = v === 'anthropic' ? { type: 'anthropic', model: 'claude-opus-5-5' } : v === 'openai-compatible' ? { type: 'openai-compatible', baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5vl:7b' } : { type: 'none' }
            })
          }
          options={[
            { value: 'anthropic', label: 'Claude' },
            { value: 'openai-compatible', label: 'AI khác' },
            { value: 'none', label: 'Tắt' },
          ]}
        />
        {(P.vision?.type ?? 'none') === 'none' && <div className="hint">Chưa bật thì app chỉ đoán nội dung clip theo tên file, cảnh dễ lệch lời.</div>}
        {P.vision?.type === 'anthropic' && (
          <>
            <Field label="Bản Claude">
              <input className="input" value={P.vision.model} onChange={(e) => edit((x) => x.providers.vision?.type === 'anthropic' && void (x.providers.vision.model = e.target.value))} />
            </Field>
            <div className="hint">Dùng chung khoá Claude ở trên. Mỗi clip gửi vài ảnh nhỏ, xem một lần rồi nhớ luôn.</div>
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
            <Field label="Khoá API">
              <SecretInput name="vision" ctx={ctx} />
            </Field>
            <div className="hint">Ollama: `ollama pull qwen2.5vl:7b` (hoặc llava) rồi dùng http://localhost:11434/v1.</div>
          </>
        )}
      </Block>
      <Block id="asr" ctx={ctx}>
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
            { value: 'whisper-cpp', label: 'Ngay trên máy' },
            { value: 'openai-compatible', label: 'AI khác' },
            { value: 'none', label: 'Tắt' },
          ]}
        />
        <div className="hint">Cần có để học lời của clip mẫu, để cắt livestream và để chữ chạy khớp lời. Chạy trên máy thì không mất phí.</div>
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
            <Field label="File whisper">
              <input className="input" placeholder="whisper-cli.exe" value={P.asr.binaryPath} onChange={(e) => edit((x) => x.providers.asr.type === 'whisper-cpp' && void (x.providers.asr.binaryPath = e.target.value))} />
            </Field>
            <Field label="File ngôn ngữ">
              <input className="input" placeholder="ggml-large-v3-turbo.bin" value={P.asr.modelPath} onChange={(e) => edit((x) => x.providers.asr.type === 'whisper-cpp' && void (x.providers.asr.modelPath = e.target.value))} />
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
            <Field label="Khoá API">
              <SecretInput name="asr" ctx={ctx} />
            </Field>
          </>
        )}
      </Block>
    </>
  )
}
