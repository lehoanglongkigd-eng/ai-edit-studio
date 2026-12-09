/** Cài đặt → Cài đặt AI: Claude / LLM, Claude đạo diễn (chi phí), AI thị giác, nhận lời nói (whisper), bộ não tự học */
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
              <SecretInput name="anthropic" ctx={ctx} />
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
              <SecretInput name="llm" ctx={ctx} />
            </Field>
            <div className="hint">Ollama: http://localhost:11434/v1 · LM Studio: http://localhost:1234/v1 (không cần key).</div>
          </>
        )}
      </Block>
      <Block id="director" ctx={ctx}>
        <Field label="Trần / lần dựng">
          <Slider value={dir.maxUsd} min={0.5} max={20} step={0.5} onChange={(v) => setDir({ maxUsd: Math.round(v * 2) / 2 })} format={(v) => `$${v.toFixed(1)}`} />
        </Field>
        <Field label="Độ sâu">
          <Segmented value={dir.effort} onChange={(v) => setDir({ effort: v })} options={[{ value: 'low', label: 'Nhanh, rẻ' }, { value: 'medium', label: 'Vừa' }, { value: 'high', label: 'Kỹ nhất' }]} />
        </Field>
        <Field label="Xem từng shot">
          <Toggle checked={dir.shotLog} onChange={(v) => setDir({ shotLog: v })} label="Claude xem lưới khung hình từng shot (chính xác hơn, tốn thêm ít phí)" />
        </Field>
        <div className="hint">
          Dùng khi dựng bằng Claude (hộp Dựng video, Edit theo mẫu). Chạm trần chi phí thì app dừng và giữ bản dựng tốt nhất đã có. {P.llm.type !== 'anthropic' && 'Chưa kết nối Claude ở mục trên nên chưa dùng tới.'}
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
            <div className="hint">Dùng chung API key Claude ở mục trên. Mỗi media gửi 1–3 ảnh nhỏ (512px), kết quả được lưu đệm.</div>
            <Field label="API key">
              <SecretInput name="anthropic" ctx={ctx} />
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
              <SecretInput name="asr" ctx={ctx} />
            </Field>
          </>
        )}
      </Block>
      <Block id="brain" ctx={ctx}>
        <Field label="Tự học">
          <Toggle checked={s.brain?.autoLearn !== false} onChange={(v) => edit((x) => void (x.brain = { autoLearn: v }))} label="Tự học kiểu edit mỗi lần xuất video (lưu phiên bản, quay lại được)" />
        </Field>
      </Block>
    </>
  )
}
