/**
 * (0.10) MÀN HÌNH RA LỆNH — app chỉ là nơi ra lệnh: chọn source, mẫu, giọng, ghi yêu cầu rồi bấm Dựng. App chuẩn bị xong thì tự
 * tạo dự án trong CapCut; xem lại, chỉnh, xuất đều ở CapCut.
 */
import { AlertTriangle, CheckCircle2, Eye, FileText, FolderOpen, FolderPlus, Loader2, Plus, Settings2, Trash2, Wand2, X, XCircle, Zap } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { styleSummary, type CapcutStyle } from '@shared/capcut-style'
import { buildCommand, commandProblems, COUNTS, needsClaude, ownScripts, SECS, sizeOf, takesFrom, targetOf, varietyHint, varietyOf, vibeHints, type CommandDraft } from '@shared/command'
import { MOODS } from '@shared/music-mood'
import type { PublicSettings } from '@shared/schema/settings'
import { AI_IMAGE_MAX, type JobPlan, type JobState } from '@shared/templates/job'
import { OWN_MAX, scriptsText } from '@shared/templates/own-script'
import { notesAskForScenes } from '@shared/templates/notes'
import { api, cleanError, isDesktop } from '../../api'
import { aiFootageSources, aiImageSource } from '@shared/ai-sources'
import { editor, useEditor } from '../../store/editor'
import { isActive, useJobs } from '../../store/jobs'
import { TakeTopics } from '../templates/TakeTopics'
import { VoiceSource } from '../templates/VoiceSource'
import { stopPlayback, useVoiceOptions } from '../VoicePicker'
import { COMMAND_KEY, loadCommand } from './command-form'
import { LearnStyle } from './LearnStyle'
import { PlanView } from './PlanView'
import { Segmented } from '../ui'

const base = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p
const withNow = (xs: number[], n: number): number[] => [...new Set([...xs, n])].sort((a, b) => a - b)
const BUILTIN = [
  ['knowledge', 'Kiến thức'],
  ['beauty', 'Beauty'],
  ['news', 'Thời sự'],
] as const

export function CommandPanel({ platform }: { platform: string }) {
  const [d, setD] = useState<CommandDraft>(loadCommand)
  const set = <K extends keyof CommandDraft>(k: K, v: CommandDraft[K]): void => setD((x) => ({ ...x, [k]: v }))
  const [styles, setStyles] = useState<CapcutStyle[] | null>(null)
  const [settings, setSettings] = useState<PublicSettings | null>(null)
  const [scan, setScan] = useState<Record<string, string>>({})
  const [learn, setLearn] = useState(false)
  const [drop, setDrop] = useState(false)
  const [sending, setSending] = useState(false)
  const [jobId, setJobId] = useState<string | null>(null)
  const [plan, setPlan] = useState<{ key: string; plan: JobPlan } | null>(null)
  const [looking, setLooking] = useState<{ message: string; progress: number } | null>(null)
  const lookId = useRef<string | null>(null)
  const voiceOptions = useVoiceOptions()
  const dialog = useEditor((s) => s.dialog)
  const jobs = useJobs((s) => s.jobs)
  const job = jobs.find((j) => j.id === jobId) ?? jobs.find((j) => isActive(j) && j.job.origin === 'ui')

  const to = targetOf(d.pick, styles ?? [])
  const news = to.kind === 'news'
  const size = sizeOf(d, to.kind)
  const vibe = vibeHints(d, to)
  const capcut = platform !== 'darwin'
  const hasClaude = settings ? settings.secrets.anthropic : true
  const own = d.script === 'own'
  const ownList = ownScripts(d)
  const ownScript = ownList[0] ?? null
  const variety = varietyOf(d, to.kind)
  const topicsFrom = takesFrom(d, to.kind, hasClaude)
  const noClaude = needsClaude(d) && !hasClaude
  const problems = commandProblems(d, to)
  // xem kế hoạch chỉ cần source + lời, chưa cần chọn giọng
  const planProblems = commandProblems({ ...d, voice: d.voice ?? { type: 'capcut' } }, to)
  const planKey = JSON.stringify(buildCommand({ ...d, voice: null }, to, { capcut }))
  const image = aiImageSource(settings)
  const asksScenes = !news && notesAskForScenes(d.text) && aiFootageSources(settings).length > 0

  useEffect(() => {
    try {
      localStorage.setItem(COMMAND_KEY, JSON.stringify(d))
    } catch {
      // không nhớ được thì thôi
    }
  }, [d])
  useEffect(() => {
    const off = api.jobs.onPreview((p) => p.runId === lookId.current && setLooking({ message: p.message, progress: p.progress }))
    return () => {
      off()
      if (lookId.current) void api.jobs.cancelPreview(lookId.current)
      lookId.current = null
    }
  }, [])
  useEffect(() => {
    void api.capcut.styles().then(setStyles, () => setStyles([]))
    return () => stopPlayback()
  }, [])
  // đóng Cài đặt xong thì biết ngay đã kết nối Claude hay chưa
  useEffect(() => {
    if (!dialog) void api.settings.get().then(setSettings, () => undefined)
  }, [dialog])
  useEffect(() => {
    for (const f of d.folders) {
      if (scan[f] !== undefined) continue
      setScan((s) => ({ ...s, [f]: 'đang đọc…' }))
      void api.jobs.scanSource(f).then(
        (r) => setScan((s) => ({ ...s, [f]: `${r.totals.video} video${r.totals.image ? `, ${r.totals.image} ảnh` : ''}` })),
        (e) => setScan((s) => ({ ...s, [f]: cleanError(e) })),
      )
    }
  }, [d.folders, scan])

  const addFolder = async (): Promise<void> => {
    const f = await api.dialog.openFolder({ title: 'Chọn thư mục source (clip quay, ảnh, nhạc)' })
    if (f) setD((x) => (x.folders.includes(f) ? x : { ...x, folders: [...x.folders, f] }))
  }
  const removeStyle = async (s: CapcutStyle): Promise<void> => {
    try {
      setStyles(await api.capcut.removeStyle(s.id))
      setDrop(false)
      set('pick', s.kind)
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    }
  }
  const look = async (): Promise<void> => {
    const id = `plan_${Date.now().toString(36)}`
    lookId.current = id
    setLooking({ message: 'Đang đọc source…', progress: 0 })
    try {
      const r = await api.jobs.preview(id, buildCommand({ ...d, voice: null }, to, { capcut }))
      if (lookId.current === id) setPlan({ key: planKey, plan: r })
    } catch (e) {
      if (lookId.current === id && !/huỷ|abort/i.test(cleanError(e))) editor().notify(cleanError(e), 'error')
    } finally {
      if (lookId.current === id) {
        lookId.current = null
        setLooking(null)
      }
    }
  }
  const stopLook = (): void => {
    if (lookId.current) void api.jobs.cancelPreview(lookId.current)
    lookId.current = null
    setLooking(null)
  }
  const editPlan = (): void => {
    const list = plan?.plan.scripts ?? (plan?.plan.script ? [plan.plan.script] : [])
    if (list.length) setD((x) => ({ ...x, script: 'own', own: scriptsText(list) }))
  }
  const readFile = async (): Promise<void> => {
    try {
      const [f] = await api.dialog.openFiles({ title: 'Chọn file kịch bản', filters: [{ name: 'Kịch bản', extensions: ['docx', 'txt', 'md', 'xlsx', 'csv'] }] })
      if (f) set('own', (await api.jobs.readText(f)).trim())
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    }
  }
  const submit = async (): Promise<void> => {
    setSending(true)
    try {
      const s = await api.jobs.submit(buildCommand(d, to, { capcut }))
      useJobs.getState().upsert(s)
      setJobId(s.id)
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    } finally {
      setSending(false)
    }
  }

  return (
    <section className="cmd" aria-label="Ra lệnh dựng video">
      <div className="cmd-row">
        <span className="cmd-label">Source</span>
        <div>
          {d.folders.map((f) => (
            <div key={f} className="path-chip" title={f}>
              <FolderOpen size={12} /> {base(f)}
              <span className="cmd-scan">{scan[f] ?? 'đang đọc…'}</span>
              <button className="icon-btn" aria-label={`Bỏ thư mục ${base(f)}`} onClick={() => set('folders', d.folders.filter((x) => x !== f))}>
                <X size={11} />
              </button>
            </div>
          ))}
          <button className="btn sm" disabled={!isDesktop} onClick={() => void addFolder()}>
            {d.folders.length ? <FolderPlus size={13} /> : <FolderOpen size={13} />} {d.folders.length ? 'Thêm thư mục' : 'Chọn thư mục source'}
          </button>
        </div>
      </div>

      <div className="cmd-row">
        <span className="cmd-label">Mẫu</span>
        <div>
          <div className="chip-set">
            {BUILTIN.map(([id, label]) => (
              <button key={id} className={`chip-toggle ${!to.style && to.kind === id ? 'on' : ''}`} onClick={() => set('pick', id)}>
                {label}
              </button>
            ))}
            {(styles ?? []).map((s) => (
              <button key={s.id} className={`chip-toggle ${to.style?.id === s.id ? 'on' : ''}`} title={`Học từ: ${s.from.join(', ')}`} onClick={() => (setDrop(false), set('pick', s.id))}>
                <Wand2 size={11} /> {s.name}
              </button>
            ))}
            {capcut && (
              <button className="btn sm ghost" disabled={!isDesktop} onClick={() => setLearn(true)}>
                <Plus size={12} /> Học mẫu mới…
              </button>
            )}
          </div>
          {to.style && (
            <div className="hint cmd-style">
              <span>{styleSummary(to.style).join('. ')}.</span>
              {drop ? (
                <span className="cmd-drop">
                  Xoá mẫu này?
                  <button className="btn sm danger" onClick={() => void removeStyle(to.style!)}>
                    Xoá
                  </button>
                  <button className="btn sm ghost" onClick={() => setDrop(false)}>
                    Giữ lại
                  </button>
                </span>
              ) : (
                <button className="icon-btn" title="Xoá mẫu này" aria-label={`Xoá mẫu ${to.style.name}`} onClick={() => setDrop(true)}>
                  <Trash2 size={12} />
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {!news && (
        <div className="cmd-row">
          <span className="cmd-label">Chữ</span>
          <div>
            <Segmented<CommandDraft['look']>
              value={d.look === 'sample' && !to.style ? 'auto' : d.look}
              onChange={(v) => set('look', v)}
              options={[
                { value: 'auto', label: 'Tự chọn' },
                { value: 'box', label: 'Hộp chữ' },
                { value: 'slim', label: 'Chữ gọn' },
                ...(to.style ? [{ value: 'sample' as const, label: 'Như mẫu' }] : []),
              ]}
            />
            <div className="hint">{vibe.look}</div>
          </div>
        </div>
      )}

      <div className="cmd-row">
        <span className="cmd-label">Nhạc</span>
        <div>
          <div className="chip-set">
            <button className={`chip-toggle ${d.mood === 'auto' ? 'on' : ''}`} onClick={() => set('mood', 'auto')}>
              Tự chọn
            </button>
            {MOODS.map((m) => (
              <button key={m.id} className={`chip-toggle ${d.mood === m.id ? 'on' : ''}`} title={m.hint} onClick={() => set('mood', m.id)}>
                {m.label}
              </button>
            ))}
          </div>
          <div className="hint">{vibe.music}</div>
        </div>
      </div>

      <div className="cmd-row">
        <span className="cmd-label">Giọng</span>
        <div>
          <VoiceSource value={d.voice} onChange={(v) => set('voice', v)} options={voiceOptions} sample={(own ? (ownScript?.hook ?? '') : d.topic || d.text).slice(0, 120)} ask />
        </div>
      </div>

      <div className="cmd-row">
        <span className="cmd-label">Kịch bản</span>
        <div className="cmd-script">
          <Segmented<CommandDraft['script']>
            value={d.script}
            onChange={(v) => set('script', v)}
            options={[
              { value: 'ai', label: 'AI viết' },
              { value: 'own', label: 'Tự viết' },
            ]}
          />
          {own ? (
            <>
              <textarea
                className="textarea cmd-text"
                rows={9}
                value={d.own}
                onChange={(e) => set('own', e.target.value)}
                aria-label="Kịch bản của bạn"
                placeholder={'Mở đầu: Sấy mãi mà tóc vẫn xẹp?\n\nBước 1: Sấy ngược chân tóc\nCúi đầu, sấy từ gốc cho chân tóc phồng lên.\n\nBước 2: Khoá nếp\nChuyển sang gió mát mười giây cuối.\n\nKết: Lưu lại để mai thử nhé.'}
              />
              <div className="cmd-under">
                <span className="hint">
                  {ownList.length > 1
                    ? `Nhận ra ${ownList.length} bài. Giọng đọc đúng từng chữ, bài dài nhất khoảng ${size.sec} giây.`
                    : ownScript
                      ? `Giọng đọc đúng từng chữ: mở đầu, ${ownScript.points.length} ý${ownScript.ending ? ', lời kết' : ''}, khoảng ${size.sec} giây.`
                      : `Mỗi đoạn cách nhau một dòng trống là một ý. Đoạn đầu là câu mở đầu. Muốn mỗi video một bài thì ghi «Video 1», «Video 2» trên đầu từng bài, mỗi bài tối đa ${OWN_MAX} ký tự.`}
                </span>
                <button className="btn sm ghost" disabled={!isDesktop} onClick={() => void readFile()}>
                  <FileText size={12} /> Lấy từ file
                </button>
              </div>
            </>
          ) : (
            <label className="cmd-field">
              {news ? 'Câu mở đầu' : topicsFrom === null ? 'Chủ đề' : 'Chủ đề chung'}
              <textarea
                className="textarea cmd-text"
                rows={2}
                maxLength={400}
                value={d.topic}
                onChange={(e) => set('topic', e.target.value)}
                placeholder={news ? 'VD: Mưa lớn chiều nay làm ngập nhiều tuyến đường ở trung tâm' : to.kind === 'beauty' ? 'VD: Cách sấy tóc bồng tự nhiên tại nhà' : 'VD: 3 lỗi khiến đồ chiên bị khô'}
              />
              {news && <span className="hint">Giọng đọc đúng câu này để mở đầu. Claude viết phần còn lại theo source.</span>}
            </label>
          )}
          <label className="cmd-field">
            {own ? 'Dặn thêm khi dựng (không bắt buộc)' : 'Muốn kịch bản như nào'}
            <textarea
              className="textarea cmd-text"
              rows={own ? 2 : 3}
              maxLength={1000}
              value={d.text}
              onChange={(e) => set('text', e.target.value)}
              placeholder={own ? 'VD: nhịp nhanh, mở đầu bằng cảnh cận sản phẩm' : news ? 'VD: giọng nghiêm túc, câu ngắn, kết bằng lời khuyên cho người đi đường' : 'VD: nói gần gũi như bạn bè, mở đầu bằng một câu hỏi, 3 ý ngắn, cuối nhắc lưu video'}
            />
          </label>
          {!news && !own && (
            <details className="cmd-facts" open={Boolean(d.facts)}>
              <summary>Thông tin sản phẩm</summary>
              <textarea className="textarea" rows={3} maxLength={6000} value={d.facts} onChange={(e) => set('facts', e.target.value)} aria-label="Thông tin sản phẩm" placeholder="Thông số, công dụng thật. Claude chỉ dùng con số có ở đây hoặc trong chủ đề, yêu cầu." />
            </details>
          )}
          <div className="cmd-size">
            {!own && (
              <>
                <span>Dài</span>
                <div className="chip-set">
                  {withNow(SECS, size.sec).map((n) => (
                    <button key={n} className={`chip-toggle ${size.sec === n ? 'on' : ''}`} onClick={() => set('sec', n)}>
                      {n}s
                    </button>
                  ))}
                </div>
              </>
            )}
            <span>Số video</span>
            {variety === 'each' ? (
              <b>{size.count}</b>
            ) : (
              <div className="chip-set">
                {withNow(COUNTS, size.count).map((n) => (
                  <button key={n} className={`chip-toggle ${size.count === n ? 'on' : ''}`} onClick={() => set('count', n)}>
                    {n}
                  </button>
                ))}
              </div>
            )}
            {own && (variety === 'vary' || variety === 'same') && (
              <Segmented<'vary' | 'same'>
                value={variety}
                onChange={(v) => set('same', v === 'same')}
                options={[
                  { value: 'vary', label: 'Mỗi video một bài khác' },
                  { value: 'same', label: 'Cùng đọc bài này' },
                ]}
              />
            )}
          </div>
          {variety !== 'one' && <div className="hint cmd-variety">{varietyHint(d, to.kind, hasClaude)}</div>}
          {topicsFrom !== null && <TakeTopics kind={to.kind} count={size.count} from={topicsFrom} value={d.takes} onChange={(v) => set('takes', v)} />}
          {asksScenes && (
            <div className="hint cmd-warn">
              <AlertTriangle size={12} /> Bạn có dặn thêm cảnh. Chỗ nào source không có, app tạo cảnh bằng AI và tính tiền vào tài khoản của bạn.
            </div>
          )}
        </div>
      </div>

      {!news && (
        <div className="cmd-row">
          <span className="cmd-label">Ảnh AI</span>
          <div>
            <Segmented<CommandDraft['images']>
              value={d.images}
              onChange={(v) => set('images', v)}
              options={[
                { value: 'off', label: 'Không dùng' },
                { value: 'missing', label: 'Chỗ thiếu cảnh' },
                { value: 'each', label: 'Minh hoạ mỗi ý' },
              ]}
            />
            {d.images !== 'off' &&
              (image ? (
                <div className="hint">
                  {d.images === 'each' ? 'Mỗi ý có một ảnh vẽ đúng điều đang nói, xen với cảnh quay.' : 'Ý nào source không có cảnh thì vẽ ảnh thay cho thẻ chữ.'} Vẽ bằng {image}, tối đa {AI_IMAGE_MAX} ảnh mỗi lần bấm Dựng, tính tiền vào tài khoản của bạn.
                </div>
              ) : (
                <div className="hint cmd-warn">
                  <AlertTriangle size={12} /> Chưa có khoá vẽ ảnh nên chưa tạo được ảnh AI.
                  <button className="btn sm" onClick={() => editor().openSettings('media')}>
                    <Settings2 size={12} /> Thêm khoá
                  </button>
                </div>
              ))}
          </div>
        </div>
      )}

      {(looking || (plan && plan.key === planKey)) && (
        <div className="cmd-row">
          <span className="cmd-label">Kế hoạch</span>
          <div>
            {looking ? (
              <div className="sample-link-prog" role="status">
                <span className="hint">{looking.message}</span>
                <div className="progress">
                  <div style={{ width: `${Math.round(looking.progress * 100)}%` }} />
                </div>
                <div>
                  <button className="btn sm ghost" onClick={stopLook}>
                    Huỷ
                  </button>
                </div>
              </div>
            ) : (
              <PlanView plan={plan!.plan} {...(own ? {} : { onEdit: editPlan })} />
            )}
          </div>
        </div>
      )}

      <div className="cmd-foot">
        {noClaude ? (
          <div className="cmd-need">
            <span>Cần kết nối Claude để viết lời theo yêu cầu.</span>
            <button className="btn sm" onClick={() => editor().openSettings('ai')}>
              <Settings2 size={12} /> Kết nối Claude
            </button>
            <button className="btn sm ghost" onClick={() => set('script', 'own')}>
              Tự viết kịch bản
            </button>
          </div>
        ) : (
          <span className="hint" style={{ margin: 0 }}>
            {problems[0] ?? (capcut ? 'Dựng xong, dự án nằm sẵn trong CapCut để bạn xem và xuất.' : 'Dựng xong app tự xuất MP4.')}
          </span>
        )}
        <span className="cmd-acts">
          <button className="btn cmd-go" disabled={planProblems.length > 0 || noClaude || Boolean(looking)} onClick={() => void look()}>
            {looking ? <Loader2 size={15} className="spin" /> : <Eye size={15} />} Xem kế hoạch
          </button>
          <button className="btn primary cmd-go" disabled={problems.length > 0 || noClaude || sending} onClick={() => void submit()}>
            {sending ? <Loader2 size={15} className="spin" /> : <Zap size={15} />} Dựng {size.count} video
          </button>
        </span>
      </div>

      {job && <CommandResult j={job} />}
      {learn && (
        <LearnStyle
          claude={hasClaude}
          onClose={() => setLearn(false)}
          onLearned={(s, notes) => {
            setStyles((x) => [s, ...(x ?? [])])
            set('pick', s.id)
            setLearn(false)
            editor().notify(`Đã học xong mẫu «${s.name}».${notes.length ? ` ${notes.join(' ')}` : ''}`, notes.length ? 'info' : 'success')
          }}
        />
      )}
    </section>
  )
}

/** lệnh vừa gửi đang tới đâu, dự án nào đã có trong CapCut */
function CommandResult({ j }: { j: JobState }) {
  const act = isActive(j)
  const names = j.variants.flatMap((v) => (v.capcut ? [v.capcut.name] : []))
  const songs = [...new Map(j.variants.flatMap((v) => (v.music ? [[v.music.path, v.music] as const] : []))).values()]
  const troubles = [...new Set([...j.variants.flatMap((v) => [...(v.error ? [v.error] : []), ...v.warnings]), ...(j.notes ?? [])])]
  return (
    <div className="cmd-result" role="status">
      {act && (
        <div className="job-prog">
          <div style={{ width: `${Math.round(j.progress * 100)}%` }} />
        </div>
      )}
      <div className="cmd-line">
        {act ? <Loader2 size={14} className="spin" /> : j.status === 'done' ? <CheckCircle2 size={14} color="var(--ok)" /> : <XCircle size={14} color="var(--warn)" />}
        <span>{names.length && !act ? `Đã có trong CapCut: ${names.map((n) => `«${n}»`).join(', ')}. Mở CapCut, bấm vào dự án này ở màn hình chính.` : j.message}</span>
        {act && (
          <button className="btn sm ghost" onClick={() => void api.jobs.cancel(j.id).catch((e) => editor().notify(cleanError(e), 'error'))}>
            Huỷ
          </button>
        )}
      </div>
      {!act &&
        songs.map((m) => (
          <div key={m.path} className="hint">
            Nhạc: «{m.title}»{m.why ? ` · ${m.why}` : ''}
          </div>
        ))}
      {j.plan && (
        <details className="cmd-facts">
          <summary>Kịch bản và cách xếp cảnh</summary>
          <PlanView plan={j.plan} />
        </details>
      )}
      {!act && troubles.length > 0 && (
        <details className="cmd-facts">
          <summary>{troubles.length} điều cần xem lại</summary>
          <ul className="hint">
            {troubles.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
