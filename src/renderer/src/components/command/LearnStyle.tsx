/**
 * «Học mẫu mới»: (0.11) dán link TikTok / YouTube hoặc chọn file video → app xem rồi rút phong cách; hoặc (0.10) chọn dự án CapCut đã
 * dựng tay. Đều thành một «mẫu của tôi».
 */
import { Check, Download, Film, Link2, Loader2, Search, Wand2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { CapcutDraftInfo, CapcutStyle } from '@shared/capcut-style'
import { mediaUrl } from '@shared/ipc'
import { api, cleanError } from '../../api'
import { Modal, Segmented } from '../ui'

const MAX = 12
const SHOW = 60
const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`
const LINK_RE = /^(?:https?:\/\/)?(?:www\.|m\.|vm\.|vt\.)?(?:tiktok\.com|youtube\.com|youtu\.be)\/\S+$/i
const VIDEO = ['mp4', 'mov', 'm4v', 'webm', 'mkv']
const plain = (s: string): string => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd')

type Clip = { path: string; title: string; link?: string }

export function LearnStyle({ claude, onClose, onLearned }: { claude: boolean; onClose(): void; onLearned(s: CapcutStyle, notes: string[]): void }) {
  const [from, setFrom] = useState<'video' | 'capcut'>('video')
  const [url, setUrl] = useState('')
  /** video đã tải / đã chọn — học lỗi thì thử lại không phải tải lần nữa */
  const [clip, setClip] = useState<Clip | null>(null)
  const [install, setInstall] = useState<number | null>(null)
  const [prog, setProg] = useState<{ message: string; progress: number } | null>(null)
  const run = useRef<string | null>(null)
  const temp = useRef<string[]>([])
  const alive = useRef(true)
  const [drafts, setDrafts] = useState<CapcutDraftInfo[] | null>(null)
  const [err, setErr] = useState('')
  const [find, setFind] = useState('')
  const [on, setOn] = useState<string[]>([])
  const [name, setName] = useState('')
  const [kind, setKind] = useState<CapcutStyle['kind']>('knowledge')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    alive.current = true
    const off = [api.ai.onSampleLinkProgress((p) => p.runId === run.current && setProg({ message: p.message, progress: p.progress * 0.3 })), api.ai.onSampleProgress((p) => p.runId === run.current && setProg({ message: p.message, progress: 0.3 + p.progress * 0.7 }))]
    return () => {
      alive.current = false
      off.forEach((f) => f())
      if (run.current) void api.ai.cancelSample(run.current)
      if (temp.current.length) void api.ai.discardSampleLinks(temp.current)
    }
  }, [])
  useEffect(() => {
    if (from !== 'capcut' || drafts) return
    void api.capcut.drafts().then(setDrafts, (e) => {
      setErr(cleanError(e))
      setDrafts([])
    })
  }, [from, drafts])
  const list = (drafts ?? []).filter((d) => plain(d.name).includes(plain(find.trim())))
  const learn = async (): Promise<void> => {
    setBusy(true)
    setErr('')
    try {
      onLearned(await api.capcut.learn({ drafts: on, name, kind }), [])
    } catch (e) {
      setErr(cleanError(e))
    } finally {
      setBusy(false)
    }
  }
  const linkOk = LINK_RE.test(url.trim())
  const pickFile = async (): Promise<void> => {
    const [path] = await api.dialog.openFiles({ title: 'Chọn video mẫu', filters: [{ name: 'Video', extensions: VIDEO }] })
    if (!path) return
    setClip({ path, title: (path.split(/[\\/]/).pop() ?? path).replace(/\.[^.]+$/, '') })
    setErr('')
    setInstall(null)
  }
  const learnVideo = async (agreed: boolean): Promise<void> => {
    const id = `learn_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
    setErr('')
    setInstall(null)
    setBusy(true)
    try {
      let c = clip
      if (!c) {
        if (!agreed) {
          const st = await api.ai.sampleLinkStatus()
          if (!st.supported) throw new Error('Máy này chưa tải được video từ link. Tải video về máy rồi bấm «Chọn file video».')
          if (!st.installed) return setInstall(st.sizeMB)
        }
        run.current = id
        setProg({ message: 'Đang tải video…', progress: 0 })
        const r = await api.ai.fetchSampleLink({ runId: id, url: url.trim(), install: agreed })
        c = { path: r.path, title: r.title, link: r.url }
        temp.current.push(r.path)
        if (!alive.current) return void api.ai.discardSampleLinks(temp.current)
        setClip(c)
      }
      run.current = id
      setProg({ message: 'Đang xem video…', progress: 0.3 })
      const r = await api.capcut.learnVideo({ runId: id, path: c.path, title: c.title, ...(c.link ? { link: c.link } : {}), name, kind })
      run.current = null
      if (alive.current) onLearned(r.style, r.usedClaude ? r.warnings : [...r.warnings.filter((w) => !w.startsWith('Chưa kết nối Claude')), 'Chưa có Claude nên mới học được nhịp cắt và độ to nhạc.'])
    } catch (e) {
      const msg = cleanError(e)
      if (alive.current && !/huỷ/i.test(msg)) setErr(msg)
    } finally {
      run.current = null
      if (alive.current) {
        setBusy(false)
        setProg(null)
      }
    }
  }
  const video = from === 'video'
  return (
    <Modal
      title="Học mẫu mới"
      icon={<Wand2 size={16} color="var(--accent)" />}
      onClose={onClose}
      width={860}
      footer={
        <>
          {err && <span className="hint qt-problem" title={err}>{err}</span>}
          <button className="btn" onClick={onClose}>
            Đóng
          </button>
          {video ? (
            <button className="btn primary" disabled={busy || install !== null || (!clip && !linkOk)} onClick={() => void learnVideo(false)}>
              {busy ? <Loader2 size={14} className="spin" /> : <Wand2 size={14} />} Học từ video này
            </button>
          ) : (
            <button className="btn primary" disabled={!on.length || busy} onClick={() => void learn()}>
              {busy ? <Loader2 size={14} className="spin" /> : <Wand2 size={14} />} {on.length ? `Học từ ${on.length} dự án` : 'Chọn dự án để học'}
            </button>
          )}
        </>
      }
    >
      <Segmented<'video' | 'capcut'>
        value={from}
        onChange={(v) => !busy && (setFrom(v), setErr(''))}
        options={[
          { value: 'video', label: 'Từ link video' },
          { value: 'capcut', label: 'Từ dự án CapCut' },
        ]}
      />
      {!video && <div className="hint">Chọn vài video bạn đã dựng xong và ưng ý, cùng một kiểu. App chỉ đọc, không sửa dự án của bạn.</div>}
      <div className="learn-bar">
        {!video && (
          <div className="qt-search">
            <Search size={13} />
            <input className="input" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Tìm dự án" placeholder="Tìm theo tên dự án" />
          </div>
        )}
        <input className="input" style={{ width: 200 }} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} aria-label="Tên mẫu" placeholder={(video ? clip?.title : on[0]) ? `Tên mẫu: ${video ? clip!.title : on[0]}` : 'Tên mẫu'} />
        <span className="hint" style={{ margin: 0 }}>Kể theo kiểu</span>
        <Segmented<CapcutStyle['kind']>
          value={kind}
          onChange={setKind}
          options={[
            { value: 'knowledge', label: 'Kiến thức' },
            { value: 'beauty', label: 'Beauty' },
          ]}
        />
      </div>
      {video ? (
        <div className="sample-link">
          {clip ? (
            <div className="path-chip" title={clip.link ?? clip.path}>
              <Film size={12} /> {clip.title}
              {!busy && (
                <button className="icon-btn" aria-label="Chọn video khác" onClick={() => (setClip(null), setErr(''))}>
                  <X size={11} />
                </button>
              )}
            </div>
          ) : (
            <div className="sample-link-row">
              <Link2 size={14} color="var(--dim)" />
              <input
                className="input"
                autoFocus
                value={url}
                disabled={busy}
                aria-label="Link video"
                placeholder="Dán link TikTok hoặc YouTube"
                onChange={(e) => (setUrl(e.target.value), setErr(''), setInstall(null))}
                onKeyDown={(e) => e.key === 'Enter' && linkOk && !busy && install === null && void learnVideo(false)}
              />
              <button className="btn" disabled={busy} onClick={() => void pickFile()}>
                <Film size={13} /> Chọn file video
              </button>
            </div>
          )}
          {!clip && url.trim() && !linkOk && <div className="hint err-text">Chỉ nhận link TikTok hoặc YouTube. Video Facebook, Instagram thì tải về máy rồi bấm «Chọn file video».</div>}
          {install !== null && (
            <div className="callout sample-ask">
              <b>Lần đầu cần cài công cụ tải video (yt-dlp, miễn phí, khoảng {install} MB).</b> Cài rồi tải video này luôn?
              <div className="sample-asset-actions">
                <button className="btn primary" onClick={() => void learnVideo(true)}>
                  <Download size={13} /> Cài và tải
                </button>
                <button className="btn" onClick={() => setInstall(null)}>
                  Không
                </button>
              </div>
            </div>
          )}
          {prog && (
            <div className="sample-link-prog" role="status">
              <span className="hint">{prog.message}</span>
              <div className="progress">
                <div style={{ width: `${Math.round(prog.progress * 100)}%` }} />
              </div>
            </div>
          )}
          <div className="hint">
            {claude
              ? 'App học nhịp cắt, chuyển cảnh, kiểu chữ, độ to nhạc và cách kể. Video dài tối đa 3 phút, xem mất khoảng 1–2 phút, phí Claude khoảng 0,35 USD mỗi video. Không lấy hình, nhạc hay lời của video đó.'
              : 'Chưa kết nối Claude nên chỉ học được nhịp cắt và độ to nhạc. Kết nối Claude ở Cài đặt AI để học cả chuyển cảnh, kiểu chữ và cách kể.'}
          </div>
        </div>
      ) : !drafts ? (
        <div className="hint">
          <Loader2 size={12} className="spin" /> Đang đọc danh sách dự án…
        </div>
      ) : (
        <div className="learn-grid">
          {list.slice(0, SHOW).map((d) => {
            const picked = on.includes(d.name)
            return (
              <button key={d.name} className={`learn-card ${picked ? 'on' : ''}`} aria-pressed={picked} title={d.name} disabled={!picked && on.length >= MAX} onClick={() => setOn(picked ? on.filter((x) => x !== d.name) : [...on, d.name])}>
                <span className="learn-cover">
                  {d.cover && <img src={mediaUrl(d.cover)} alt="" loading="lazy" />}
                  {picked && (
                    <i>
                      <Check size={13} />
                    </i>
                  )}
                </span>
                <b>{d.name}</b>
                <span>
                  {clock(d.durationSec)} · {new Date(d.updatedAt).toLocaleDateString('vi-VN')}
                  {d.mine ? ' · app tạo' : ''}
                </span>
              </button>
            )
          })}
        </div>
      )}
      {!video && drafts && !list.length && !err && <div className="hint">{find ? 'Không có dự án nào tên như vậy.' : 'Chưa có dự án CapCut nào trên máy.'}</div>}
      {!video && list.length > SHOW && <div className="hint">Đang hiện {SHOW} dự án mới nhất trong {list.length}. Gõ tên để tìm dự án cũ hơn.</div>}
    </Modal>
  )
}
