/**
 * Duyệt giọng Vbee: danh sách từ tài khoản (giọng Vbee + giọng riêng), nghe mẫu miễn phí, lọc nữ / nam / vùng miền.
 *  - «Tìm giọng ngọt, trẻ»: đo cao độ / độ sinh động / độ sáng từ file nghe mẫu rồi xếp giọng nữ cao vừa, sáng, lên xuống
 *    sinh động lên đầu (kiểu giọng review / TikTok).
 *  - «Giống giọng file…»: chọn một file có giọng bạn thích (video, âm thanh) → xếp giọng Vbee theo độ giống.
 */
import { AudioLines, Loader2, Play, RefreshCw, Search, Sparkles, Square } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { VbeeListResult } from '@shared/ipc'
import type { TtsProvider } from '@shared/schema/settings'
import { REGION_LABEL, vbeeChild, type VbeeVoice, type VoiceRegion } from '@shared/tts-voices'
import { isSweet, sweetScore, traitDistance, traitsLabel, type VoiceTraits } from '@shared/voice-match'
import { api, cleanError, isDesktop } from '../../api'
import { editor } from '../../store/editor'
import { Segmented } from '../ui'
import { playFile, stopPlayback } from '../VoicePicker'

type VbeeCfg = Extract<TtsProvider, { type: 'vbee' }>
type Sort = 'sweet' | 'like' | 'name'
const SHOW = 120

export function VbeeVoices({ value, onChange }: { value: VbeeCfg | null; onChange(v: VbeeCfg): void }) {
  const [res, setRes] = useState<VbeeListResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [q, setQ] = useState('')
  const [gender, setGender] = useState<'female' | 'male' | 'all'>('female')
  const [region, setRegion] = useState<VoiceRegion | 'all'>('all')
  const [sort, setSort] = useState<Sort>('name')
  const [traits, setTraits] = useState<Record<string, VoiceTraits>>({})
  const [measuring, setMeasuring] = useState<{ done: number; total: number } | null>(null)
  const [ref, setRef] = useState<{ name: string; t: VoiceTraits } | null>(null)
  const [playing, setPlaying] = useState<string | null>(null)
  const load = (refresh = false): void => {
    setBusy(true)
    void api.voice
      .vbeeList({ refresh })
      .then(setRes, (e) => setRes({ voices: [], fromAccount: false, error: cleanError(e) }))
      .finally(() => setBusy(false))
  }
  useEffect(() => {
    load()
    return () => stopPlayback()
  }, [])

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase()
    return (res?.voices ?? []).filter((v) => (gender === 'all' || v.gender === gender) && (region === 'all' || v.region === region) && (!s || `${v.label} ${v.value}`.toLowerCase().includes(s)))
  }, [res, q, gender, region])

  const list = useMemo(() => {
    const t = (v: VbeeVoice): VoiceTraits | undefined => (v.demo ? traits[v.demo] : undefined)
    const arr = [...filtered]
    const sweetOf = (v: VbeeVoice): number => (t(v) && v.gender === 'female' && !vbeeChild(v.value) ? sweetScore(t(v)!) : -1)
    if (sort === 'sweet') arr.sort((a, b) => sweetOf(b) - sweetOf(a))
    else if (sort === 'like' && ref) arr.sort((a, b) => (t(a) ? traitDistance(t(a)!, ref.t) : 99) - (t(b) ? traitDistance(t(b)!, ref.t) : 99))
    return arr
  }, [filtered, sort, traits, ref])

  /** đo các giọng đang lọc (tải file nghe mẫu, ~vài trăm KB / giọng; nhớ kết quả) */
  const measure = async (voices: VbeeVoice[]): Promise<void> => {
    const todo = voices.filter((v) => v.demo && !traits[v.demo])
    if (!todo.length) return
    setMeasuring({ done: 0, total: todo.length })
    let done = 0
    let failed = 0
    const queue = [...todo]
    const worker = async (): Promise<void> => {
      for (let v = queue.shift(); v; v = queue.shift()) {
        try {
          const t = await api.voice.demoTraits(v.demo!)
          setTraits((cur) => ({ ...cur, [v.demo!]: t }))
        } catch {
          failed++
        }
        setMeasuring({ done: ++done, total: todo.length })
      }
    }
    await Promise.all([worker(), worker(), worker()])
    setMeasuring(null)
    if (failed) editor().notify(`Không đo được ${failed} giọng (không tải được file nghe mẫu).`, 'info')
  }

  const findSweet = async (): Promise<void> => {
    setGender('female')
    setSort('sweet')
    await measure((res?.voices ?? []).filter((v) => v.gender === 'female' && !vbeeChild(v.value) && (region === 'all' || v.region === region)))
  }

  const findLike = async (): Promise<void> => {
    const files = await api.dialog.openFiles({ title: 'Chọn file có giọng bạn thích (video hoặc âm thanh)', filters: [{ name: 'Âm thanh / video', extensions: ['mp3', 'wav', 'm4a', 'aac', 'mp4', 'mov', 'm4v', 'webm', 'ogg'] }] })
    if (!files[0]) return
    try {
      const t = await api.voice.fileTraits(files[0])
      setRef({ name: files[0].split(/[\\/]/).pop() ?? files[0], t })
      setSort('like')
      await measure(res?.voices.filter((v) => gender === 'all' || v.gender === gender) ?? [])
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    }
  }

  const play = async (v: VbeeVoice): Promise<void> => {
    if (playing === v.value) {
      stopPlayback()
      setPlaying(null)
      return
    }
    if (!v.demo) return
    setPlaying(v.value)
    try {
      const p = await api.voice.demo(v.demo)
      playFile(p, () => setPlaying((cur) => (cur === v.value ? null : cur)))
    } catch (e) {
      setPlaying(null)
      editor().notify(cleanError(e), 'error')
    }
  }

  const pick = (v: VbeeVoice): void => onChange({ type: 'vbee', voice: v.value, speed: value?.speed ?? 1, pace: value?.pace ?? 'snappy', ...(value?.emphasis ? { emphasis: value.emphasis } : {}), name: v.label.split(' — ')[0] })

  const best = sort === 'like' && ref ? list.find((v) => v.demo && traits[v.demo]) : undefined
  return (
    <div className="qt-voices">
      <div className="vb-bar">
        <div className="qt-search">
          <Search size={12} />
          <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm giọng (Ngọc, kể chuyện, SG…)" />
        </div>
        <Segmented<'female' | 'male' | 'all'>
          value={gender}
          onChange={setGender}
          options={[
            { value: 'female', label: 'Nữ' },
            { value: 'male', label: 'Nam' },
            { value: 'all', label: 'Tất cả' },
          ]}
        />
        <Segmented<VoiceRegion | 'all'> value={region} onChange={setRegion} options={[{ value: 'all', label: 'Mọi miền' }, ...(Object.keys(REGION_LABEL) as VoiceRegion[]).map((r) => ({ value: r, label: REGION_LABEL[r].replace('Miền ', '') }))]} />
        <button className="btn sm ghost" title="Tải lại danh sách giọng từ tài khoản Vbee" disabled={busy || !isDesktop} onClick={() => load(true)}>
          {busy ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />}
        </button>
      </div>
      <div className="vb-bar">
        <button className={`btn sm ${sort === 'sweet' ? 'primary' : ''}`} disabled={!!measuring || !res} onClick={() => void findSweet()} title="Nghe mẫu từng giọng nữ, đo cao độ / độ sinh động / độ sáng → giọng ngọt, trẻ lên đầu">
          <Sparkles size={12} /> Tìm giọng ngọt, trẻ
        </button>
        <button className={`btn sm ${sort === 'like' ? 'primary' : ''}`} disabled={!!measuring || !res || !isDesktop} onClick={() => void findLike()} title="Chọn một file có giọng bạn thích (video / âm thanh) → xếp giọng Vbee giống nhất lên đầu">
          <AudioLines size={12} /> Giống giọng file…
        </button>
        {sort !== 'name' && (
          <button className="btn sm ghost" onClick={() => setSort('name')}>
            Bỏ sắp xếp
          </button>
        )}
        <span className="hint" style={{ margin: '0 0 0 auto' }}>
          {measuring ? `Đang nghe mẫu ${measuring.done}/${measuring.total}…` : sort === 'like' && ref ? `Giống «${ref.name}» (${traitsLabel(ref.t)})` : `${filtered.length} giọng${res?.fromAccount ? ' trong tài khoản' : ''}`}
        </span>
      </div>
      {res?.error && <div className="understand-warn">{res.error}</div>}
      <div className="vb-list">
        {list.slice(0, SHOW).map((v) => {
          const t = v.demo ? traits[v.demo] : undefined
          const sweet = t && v.gender === 'female' && !vbeeChild(v.value) && isSweet(t)
          const on = value?.voice === v.value
          return (
            <div key={v.value} className={`vb-row ${on ? 'on' : ''}`} onClick={() => pick(v)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && pick(v)}>
              <button
                className="vb-play"
                disabled={!v.demo || !isDesktop}
                title={v.demo ? 'Nghe mẫu (miễn phí)' : 'Giọng này không có file nghe mẫu'}
                onClick={(e) => {
                  e.stopPropagation()
                  void play(v)
                }}
              >
                {playing === v.value ? <Square size={11} /> : <Play size={11} />}
              </button>
              <div className="vb-main">
                <b>
                  {v.label.split(' — ')[0]}
                  {sweet && <span className="vb-tag sweet">ngọt, trẻ</span>}
                  {v === best && <span className="vb-tag like">giống nhất</span>}
                  {v.ownership === 'PERSONAL' && <span className="vb-tag">của bạn</span>}
                  {v.realtime && <span className="vb-tag" title="Có API Realtime: câu ngắn đọc gần như tức thì">nhanh</span>}
                </b>
                <span>{[v.label.split(' — ')[1], t ? traitsLabel(t) : null, v.creditFactor && v.creditFactor !== 1 ? `×${v.creditFactor} ký tự` : null].filter(Boolean).join(' · ')}</span>
              </div>
            </div>
          )
        })}
        {!busy && res && !list.length && <div className="hint">Không có giọng khớp bộ lọc.</div>}
        {list.length > SHOW && <div className="hint">… còn {list.length - SHOW} giọng — gõ ô tìm để lọc.</div>}
      </div>
      <div className="hint" style={{ marginTop: 6 }}>
        Bấm ▶ nghe mẫu (miễn phí), bấm tên để chọn. «Nghe thử» ở trên đọc câu của bạn bằng giọng đã chọn (trừ ký tự Vbee).
      </div>
    </div>
  )
}
