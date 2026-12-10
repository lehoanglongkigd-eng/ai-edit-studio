/** Cài đặt → Nguồn media & nhạc: stock / AI tạo footage, kho nhạc theo mood, nhận diện bài hát (AudD) */
import { OPENAI_BASE_URL, OPENAI_IMAGE_MODEL, isGptImage } from '@shared/ai-image'
import { REPLICATE_VIDEO_MODELS } from '@shared/replicate-models'
import { SEEDANCE_DEFAULT, SEEDANCE_MODELS, seedanceModel, seedanceResolution, type SeedanceResolution, type SeedanceVia } from '@shared/seedance'
import { api } from '../../api'
import { Field, Segmented, Select, Slider, Toggle } from '../ui'
import { MusicLibrarySection } from '../templates/TemplateSettings'
import { Block, SecretInput, type SettingsCtx } from './common'

export function MediaPage({ ctx }: { ctx: SettingsCtx }) {
  const { s, edit } = ctx
  const P = s.providers
  return (
    <>
      <Block id="footage" ctx={ctx}>
        <Field label="Pexels (stock)">
          <Toggle checked={P.footage.pexels.enabled} onChange={(v) => edit((x) => void (x.providers.footage.pexels.enabled = v))} label="Tìm video/ảnh miễn phí bản quyền" />
        </Field>
        {P.footage.pexels.enabled && (
          <Field label="Pexels key">
            <SecretInput name="pexels" ctx={ctx} />
          </Field>
        )}
        <Field label="Pixabay (stock)">
          <Toggle checked={Boolean(P.footage.pixabay?.enabled)} onChange={(v) => edit((x) => void (x.providers.footage.pixabay = { enabled: v }))} label="Video/ảnh miễn phí, tải về máy, ghi nguồn tác giả" />
        </Field>
        {P.footage.pixabay?.enabled && (
          <Field label="Pixabay key">
            <SecretInput name="pixabay" ctx={ctx} />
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
        <Field label="Video AI (Seedance)">
          <Toggle
            checked={Boolean(P.footage.seedance?.enabled)}
            onChange={(v) => edit((x) => void (x.providers.footage.seedance = { ...(x.providers.footage.seedance ?? SEEDANCE_DEFAULT), enabled: v }))}
            label="Cảnh thiếu hình → Seedance tạo VIDEO theo mô tả (qua BytePlus ModelArk hoặc Seevio) — dùng trước các nguồn khác"
          />
        </Field>
        {P.footage.seedance?.enabled && (
          <>
            <Field label="Đi qua">
              <Segmented<SeedanceVia | 'auto'>
                value={P.footage.seedance.via ?? 'auto'}
                onChange={(v) =>
                  edit((x) => {
                    const sd = x.providers.footage.seedance
                    if (!sd) return
                    if (v === 'auto') delete sd.via
                    else sd.via = v
                  })
                }
                options={[
                  { value: 'auto', label: 'Tự nhận theo khoá' },
                  { value: 'byteplus', label: 'BytePlus ModelArk' },
                  { value: 'seevio', label: 'Seevio' },
                ]}
              />
            </Field>
            <Field label="Model">
              <Select
                value={P.footage.seedance.model}
                onChange={(v) =>
                  edit((x) => {
                    const sd = x.providers.footage.seedance
                    if (!sd) return
                    sd.model = v
                    sd.resolution = seedanceResolution(v, sd.resolution)
                  })
                }
                options={[
                  ...SEEDANCE_MODELS.map((m) => ({ value: m.id, label: `${m.label} — ${m.note}` })),
                  ...(SEEDANCE_MODELS.some((m) => m.id === P.footage.seedance?.model) ? [] : [{ value: P.footage.seedance.model, label: P.footage.seedance.model }]),
                ]}
              />
            </Field>
            <Field label="Độ phân giải">
              <Segmented<SeedanceResolution>
                value={seedanceResolution(P.footage.seedance.model, P.footage.seedance.resolution)}
                onChange={(v) => edit((x) => x.providers.footage.seedance && void (x.providers.footage.seedance.resolution = v))}
                options={seedanceModel(P.footage.seedance.model).resolutions.map((r) => ({ value: r, label: r }))}
              />
            </Field>
            <Field label="Tối đa / lần dựng">
              <Slider value={P.footage.seedance.maxPerRun} min={1} max={30} step={1} onChange={(v) => edit((x) => x.providers.footage.seedance && void (x.providers.footage.seedance.maxPerRun = Math.round(v)))} format={(v) => `${Math.round(v)} clip`} />
            </Field>
            <Field label="Khoá API">
              <SecretInput
                name="seedance"
                ctx={ctx}
                placeholder={P.footage.seedance.via === 'seevio' ? 'Dán API key Seevio (sk_live_…)…' : P.footage.seedance.via === 'byteplus' ? 'Dán API key BytePlus ModelArk…' : 'Dán API key BytePlus ModelArk hoặc Seevio (sk_live_…)…'}
              />
            </Field>
            {P.footage.seedance.via !== 'byteplus' && (
              <Field label="Đơn giá Seevio (tuỳ chọn)">
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    step={0.001}
                    style={{ width: 110 }}
                    placeholder="USD"
                    value={P.footage.seedance.usdPerCredit ?? ''}
                    onChange={(e) =>
                      edit((x) => {
                        const sd = x.providers.footage.seedance
                        if (!sd) return
                        const n = Number(e.target.value)
                        if (e.target.value === '' || !Number.isFinite(n) || n <= 0) delete sd.usdPerCredit
                        else sd.usdPerCredit = Math.min(10, n)
                      })
                    }
                  />
                  <span className="hint" style={{ margin: 0 }}>USD / 1 credit theo gói bạn mua (0,010–0,040) — báo cáo dựng quy credit ra tiền</span>
                </div>
              </Field>
            )}
            {P.footage.seedance.via !== 'seevio' && (
            <Field label="Đơn giá BytePlus (tuỳ chọn)">
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input
                  className="input"
                  type="number"
                  min={0}
                  step={0.1}
                  style={{ width: 110 }}
                  placeholder="USD"
                  value={P.footage.seedance.pricePerMTokens ?? ''}
                  onChange={(e) =>
                    edit((x) => {
                      const sd = x.providers.footage.seedance
                      if (!sd) return
                      const n = Number(e.target.value)
                      if (e.target.value === '' || !Number.isFinite(n) || n <= 0) delete sd.pricePerMTokens
                      else sd.pricePerMTokens = Math.min(1000, n)
                    })
                  }
                />
                <span className="hint" style={{ margin: 0 }}>USD / 1 triệu token — nhập theo bảng giá BytePlus để báo cáo dựng quy ra tiền</span>
              </div>
            </Field>
            )}
            <div className="hint">
              <b>BytePlus ModelArk</b>: tính theo token (~109k token cho 5 giây), cần nạp tiền và bật model trong ModelArk → Model activation; ảnh có người không dùng
              làm khung đầu được — app tự tạo chỉ từ mô tả. <b>Seevio</b> (khoá <code>sk_live_…</code> tạo ở seevio.ai → API Keys): trừ credit của gói (2.5 Flash
              720p: 15 credit / giây, 5 giây = 75 credit), chỉ tạo từ mô tả. Video tạo xong tải ngay về thư mục dự án; dựng lại cùng mô tả thì dùng lại, không tốn
              tiền lần 2.
            </div>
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
              <SecretInput name="replicate" ctx={ctx} />
            </Field>
            <div className="hint">Tính phí theo lượt trên tài khoản Replicate của bạn (replicate.com/account/api-tokens). Giới hạn số clip để kiểm soát chi phí.</div>
          </>
        )}
        <Field label="AI tạo ảnh">
          <Select
            value={P.footage.image.type}
            onChange={(v) => edit((x) => void (x.providers.footage.image = v === 'openai-compatible' ? { type: 'openai-compatible', baseUrl: OPENAI_BASE_URL, model: OPENAI_IMAGE_MODEL, size: '' } : { type: 'none' }))}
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
              <SecretInput name="image" ctx={ctx} />
            </Field>
            <div className="hint">
              {isGptImage(P.footage.image.model)
                ? 'OpenAI gpt-image-2: ảnh dọc 1152x2048 / ngang 2048x1152 (chất lượng vừa), app tự cắt vừa khung. Dùng cho cảnh thiếu hình khi không có / hết lượt Seedance và cho thumbnail.'
                : 'API tương thích OpenAI /images/generations (LocalAI, máy chủ riêng…).'}
            </div>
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
      </Block>
      {ctx.show('music') && <MusicLibrarySection s={s} edit={edit} />}
      <Block id="audd" ctx={ctx}>
        <Field label="AudD token">
          <SecretInput name="audd" ctx={ctx} placeholder="Dán API token AudD (tuỳ chọn, audd.io)…" />
        </Field>
        <div className="hint">
          Gửi 15 giây nhạc lên AudD để biết tên bài, ca sĩ, hãng đĩa: dùng ở tab Nhạc (kiểm tra bản quyền) và «Edit theo mẫu» (biết bài nhạc trong clip mẫu để tìm bản miễn phí
          giống nhất). Không có token thì app vẫn đo nhịp, năng lượng, mood của nhạc.
        </div>
      </Block>
    </>
  )
}
