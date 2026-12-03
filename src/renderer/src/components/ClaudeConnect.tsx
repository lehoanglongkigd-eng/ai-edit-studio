/**
 * KẾT NỐI CLAUDE: dán API key → kiểm tra → bật Claude cho AI đọc kịch bản, AI thị giác và chế độ
 * "Claude đạo diễn toàn bộ". Key lưu mã hoá trong Keychain (macOS) / DPAPI (Windows), không hiện lại.
 */
import { CheckCircle2, KeyRound, Loader2, Unplug } from 'lucide-react'
import { useEffect, useState } from 'react'
import { DEFAULT_DIRECTOR, type PublicSettings } from '@shared/schema/settings'
import { api, cleanError, isDesktop } from '../api'
import { editor } from '../store/editor'
import { Select } from './ui'

const MODELS = [
  { value: 'claude-opus-5-5', label: 'Claude Opus 5.5 — dựng hay nhất' },
  { value: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 — nhanh, rẻ hơn' },
  { value: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 — nhanh nhất' },
]

const VISION_MODEL = 'claude-haiku-5-5'

export const claudeReady = (s: PublicSettings | null): boolean => Boolean(s && s.providers.llm.type === 'anthropic' && s.secrets.anthropic)

export function ClaudeConnect({ settings, onChange, compact }: { settings: PublicSettings | null; onChange?: (s: PublicSettings) => void; compact?: boolean }) {
  const [s, setS] = useState<PublicSettings | null>(settings)
  const [key, setKey] = useState('')
  const [model, setModel] = useState(settings?.providers.llm.type === 'anthropic' ? settings.providers.llm.model : 'claude-opus-5-5')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [edit, setEdit] = useState(false)

  useEffect(() => {
    if (settings) setS(settings)
    else void api.settings.get().then(setS, () => undefined)
  }, [settings])

  const ready = claudeReady(s)
  const curModel = s?.providers.llm.type === 'anthropic' ? s.providers.llm.model : null

  const connect = async (): Promise<void> => {
    if (!s) return
    setBusy(true)
    setMsg(null)
    try {
      const k = key.trim()
      const r = await api.ai.testClaude(k || undefined, model)
      setMsg({ ok: r.ok, text: r.message })
      if (!r.ok) return
      const { secrets: _has, ...cur } = s
      void _has
      const effort = cur.providers.llm.type === 'anthropic' ? cur.providers.llm.effort : 'medium'
      const next = await api.settings.update({
        settings: {
          ...cur,
          providers: {
            ...cur.providers,
            llm: { type: 'anthropic', model, effort },
            // AI thị giác dùng Claude Haiku (rẻ, nhanh — xem hàng trăm khung hình) nếu chưa chọn dịch vụ khác
            vision: !cur.providers.vision || cur.providers.vision.type === 'none' || cur.providers.vision.type === 'anthropic' ? { type: 'anthropic', model: VISION_MODEL } : cur.providers.vision,
          },
          director: cur.director ?? { ...DEFAULT_DIRECTOR },
        },
        ...(k ? { secrets: { anthropic: k } } : {}),
      })
      setS(next)
      onChange?.(next)
      setKey('')
      setEdit(false)
      editor().notify('Đã kết nối Claude — AI đọc kịch bản, xem hình và đạo diễn video bằng Claude.', 'success')
    } catch (e) {
      setMsg({ ok: false, text: cleanError(e) })
    } finally {
      setBusy(false)
    }
  }

  const disconnect = async (): Promise<void> => {
    if (!s) return
    const { secrets: _has, ...cur } = s
    void _has
    const next = await api.settings.update({
      settings: {
        ...cur,
        providers: { ...cur.providers, llm: { type: 'none' }, vision: cur.providers.vision?.type === 'anthropic' ? { type: 'none' } : cur.providers.vision },
      },
      secrets: { anthropic: null },
    })
    setS(next)
    onChange?.(next)
    setMsg(null)
  }

  if (!isDesktop) return null

  if (ready && !edit)
    return (
      <div className="claude-card ok">
        <CheckCircle2 size={16} color="var(--ok)" />
        <div style={{ flex: 1, minWidth: 0 }}>
          <b>Đã kết nối Claude</b>
          <div className="hint">{MODELS.find((m) => m.value === curModel)?.label ?? curModel}</div>
        </div>
        <button className="btn sm ghost" onClick={() => setEdit(true)}>
          Đổi
        </button>
        <button className="btn sm ghost" title="Ngắt kết nối & xoá key" onClick={() => void disconnect()}>
          <Unplug size={13} />
        </button>
      </div>
    )

  return (
    <div className="claude-card">
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
        <KeyRound size={15} color="#a855f7" />
        <b>Kết nối Claude</b>
        {!compact && <span className="hint">— để AI tự dựng trọn video</span>}
      </div>
      <div style={{ display: 'grid', gap: 6 }}>
        <input
          className="input"
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder={s?.secrets.anthropic ? 'Đã có key — dán key mới để thay (bỏ trống = giữ key cũ)' : 'Dán API key Claude (sk-ant-…)'}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void connect()}
        />
        <div style={{ display: 'flex', gap: 6 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <Select value={model} options={MODELS} onChange={setModel} />
          </div>
          <button className="btn sm primary" disabled={busy || (!key.trim() && !s?.secrets.anthropic)} onClick={() => void connect()}>
            {busy ? <Loader2 size={13} className="spin" /> : null} Kiểm tra & kết nối
          </button>
          {edit && (
            <button className="btn sm" onClick={() => setEdit(false)}>
              Huỷ
            </button>
          )}
        </div>
        {msg && <div className={`hint ${msg.ok ? 'ok-text' : 'err-text'}`}>{msg.text}</div>}
        {!compact && (
          <div className="hint">
            Lấy key tại console.anthropic.com › API Keys. Key được mã hoá trong Keychain của máy, chỉ dùng để gọi Claude khi dựng.
          </div>
        )}
      </div>
    </div>
  )
}
