/** Duyệt giọng ElevenLabs: của tôi + có sẵn (Adam…) + thư viện cộng đồng tiếng Việt (lọc vùng miền) */
import { Loader2, RefreshCw, Search } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { ElevenListResult } from '@shared/ipc'
import { ELEVEN_DEFAULT_MODEL, REGION_LABEL, type ElevenVoice, type VoiceRegion } from '@shared/tts-voices'
import type { TtsProvider } from '@shared/schema/settings'
import { api, cleanError, isDesktop } from '../../api'
import { editor } from '../../store/editor'
import { Segmented } from '../ui'

type ElevenCfg = Extract<TtsProvider, { type: 'elevenlabs' }>
const SOURCE_LABEL: Record<ElevenVoice['source'], string> = { mine: 'Của tôi', premade: 'Có sẵn', shared: 'Cộng đồng' }

export function ElevenVoices({ value, onChange }: { value: ElevenCfg | null; onChange(v: ElevenCfg): void }) {
  const [res, setRes] = useState<ElevenListResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [q, setQ] = useState('')
  const [region, setRegion] = useState<VoiceRegion | 'all'>('all')
  const [adding, setAdding] = useState<string | null>(null)
  const load = (refresh = false): void => {
    if (!isDesktop) return
    setBusy(true)
    void api.voice
      .elevenList({ shared: true, refresh })
      .then(setRes, (e) => setRes({ voices: [], error: cleanError(e) }))
      .finally(() => setBusy(false))
  }
  useEffect(() => load(), [])
  const list = useMemo(() => {
    const s = q.trim().toLowerCase()
    return (res?.voices ?? []).filter((v) => (region === 'all' || v.region === region) && (!s || `${v.name} ${v.accent ?? ''} ${v.description ?? ''}`.toLowerCase().includes(s)))
  }, [res, q, region])
  const pick = async (v: ElevenVoice): Promise<void> => {
    let id = v.id
    // giọng cộng đồng phải thêm vào tài khoản trước khi đọc được
    if (v.source === 'shared' && v.ownerId) {
      setAdding(v.id)
      try {
        id = await api.voice.elevenAdd({ ownerId: v.ownerId, id: v.id, name: v.name })
      } catch (e) {
        editor().notify(cleanError(e), 'error')
        return
      } finally {
        setAdding(null)
      }
    }
    onChange({ type: 'elevenlabs', voiceId: id, name: v.name, model: value?.model ?? ELEVEN_DEFAULT_MODEL })
  }
  return (
    <div className="qt-voices">
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <div className="qt-search">
          <Search size={12} />
          <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm giọng (Adam, nam, trầm…)" />
        </div>
        <Segmented<VoiceRegion | 'all'>
          value={region}
          onChange={setRegion}
          options={[{ value: 'all', label: 'Tất cả' }, ...(Object.keys(REGION_LABEL) as VoiceRegion[]).map((r) => ({ value: r, label: REGION_LABEL[r] }))]}
        />
        <button className="btn sm ghost" title="Tải lại danh sách" disabled={busy} onClick={() => load(true)}>
          {busy ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />}
        </button>
      </div>
      {res?.error && <div className="understand-warn">{res.error}</div>}
      <div className="qt-voice-list">
        {list.slice(0, 80).map((v) => (
          <button key={`${v.source}-${v.id}`} className={`qt-voice ${value?.voiceId === v.id || value?.name === v.name ? 'on' : ''}`} onClick={() => void pick(v)} disabled={adding === v.id}>
            <b>{v.name}</b>
            <span>
              {[SOURCE_LABEL[v.source], v.region ? REGION_LABEL[v.region] : null, v.gender === 'male' ? 'nam' : v.gender === 'female' ? 'nữ' : null, v.accent].filter(Boolean).join(' · ')}
            </span>
            {adding === v.id && <Loader2 size={11} className="spin" />}
          </button>
        ))}
        {!busy && res && !list.length && !res.error && <div className="hint">Không có giọng khớp bộ lọc.</div>}
      </div>
    </div>
  )
}
