/** Cài đặt → Nguồn media & nhạc: stock / AI tạo footage, kho nhạc theo mood, nhận diện bài hát (AudD) */
import { REPLICATE_VIDEO_MODELS } from '@shared/replicate-models'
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
              <SecretInput name="image" ctx={ctx} />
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
