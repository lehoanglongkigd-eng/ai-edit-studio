/** (0.17) TẤM 3, VIDEO (đang soạn): dạng video, mấy video, nói về gì, rồi Dựng. Mỗi video là một khung vẽ đúng hình và tít sẽ ra */
import { FileText, Loader2, Mic, Music, RefreshCw, Scissors } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { COUNTS, draftTitle, varietyText } from '@shared/command'
import { FORM_LABEL, type VideoForm } from '@shared/templates/form'
import { OWN_MAX } from '@shared/templates/own-script'
import { FACTS_SAY, FORM_SAY, NEWS_SAY, VOICE_SAY } from '@shared/templates/say'
import { setTake, TAKE_TEXT_MAX, TOPIC_CHOICES } from '@shared/templates/takes'
import { editor } from '../../store/editor'
import { WhisperSetup } from '../WhisperSetup'
import { Seg, withNow } from './bits'
import { Frame } from './Frame'
import { Options } from './Options'
import { ScriptText } from './ScriptText'
import { hookShot, scriptAt, spread } from './shots'
import type { Command } from './useCommand'

/** cùng hình với trang điện thoại */
const FORM_ICON = { voice: Mic, text: Music, live: Scissors }
const formLabel = (v: VideoForm): ReactNode => {
  const Icon = FORM_ICON[v]
  return (
    <>
      <Icon size={16} aria-hidden /> {FORM_LABEL[v]}
    </>
  )
}

/** ô chữ có nhãn; nút phụ đứng cạnh nhãn chứ không nằm trong nhãn, không thì bấm vào nhãn lại trúng nút */
function Field({ id, label, bad, aside, children }: { id: string; label: string; bad?: boolean; aside?: ReactNode; children: ReactNode }) {
  return (
    <div className={`f ${bad ? 'bad' : ''}`}>
      <div>
        <label htmlFor={id}>{label}</label>
        {aside}
      </div>
      {children}
    </div>
  )
}

export function VideoSheet({ c }: { c: Command }) {
  const { d, to, size, from, own } = c
  const [open, setOpen] = useState<number | null>(null)
  const [facts, setFacts] = useState(false)
  const ref = useRef<HTMLElement>(null)
  const news = to.kind === 'news'
  const mode = news ? 'voice' : d.mode
  const mine = mode !== 'live' && d.script === 'own'
  const say = FORM_SAY[mode]
  const n = size.count
  const files = d.folders.flatMap((f) => c.scans[f]?.files ?? [])
  const plan = c.script?.plan
  const gap = c.ask ? c.gaps.find((g) => g.at === c.ask!.at) : undefined
  const bad = (at: string): boolean => gap?.at === at

  // thiếu gì thì đưa con trỏ tới đúng ô đó
  useEffect(() => {
    if (c.ask) ref.current?.querySelector<HTMLElement>(`[data-ask="${c.ask.at}"]`)?.focus()
  }, [c.ask])
  useEffect(() => setOpen(null), [c.script?.key, n])

  // Thời sự đọc nguyên văn câu mở đầu, livestream là lời thật: cả hai không cần dặn AI được nói gì về sản phẩm
  const canFacts = !mine && mode !== 'live' && !news
  const showFacts = facts || Boolean(d.facts)
  const title = (i: number): string => {
    const s = scriptAt(plan, i)
    return s?.headline || s?.hookTitle || draftTitle(d, to.kind, i, c.hasClaude)
  }
  const toggle = (i: number): void => setOpen(open === i ? null : i)
  const frame = (i: number) => {
    const s = scriptAt(plan, i)
    return (
      <Frame
        cover={{ ...c.cover, text: title(i), kicker: s?.kicker || c.cover.kicker }}
        shot={hookShot(plan, i) ?? spread(files, i, n)}
        on={open === i}
        label={`Video ${i + 1}: ${title(i)}`}
        {...(s ? { onClick: () => toggle(i) } : {})}
      />
    )
  }
  const readable = (i: number) =>
    scriptAt(plan, i) && (
      <button type="button" className="link" aria-expanded={open === i} onClick={() => toggle(i)}>
        {open === i ? 'Gấp lại' : mode === 'text' ? 'Đọc chữ' : 'Đọc kịch bản'}
      </button>
    )

  const words = mine ? (
    <Field
      id="v-own"
      label={say.own}
      bad={bad('own')}
      aside={
        <button type="button" className="link" onClick={() => void c.readFile()}>
          <FileText size={14} /> Mở file
        </button>
      }
    >
      <textarea
        id="v-own"
        data-ask="own"
        rows={n > 1 ? 5 : 12}
        value={d.own}
        maxLength={OWN_MAX * 10}
        placeholder={say.sample}
        onChange={(e) => c.set('own', e.target.value)}
      />
    </Field>
  ) : (
    <>
      <Field
        id="v-topic"
        label={news ? NEWS_SAY.ask : say.ask}
        bad={bad('topic')}
        aside={
          canFacts &&
          !showFacts && (
            <button type="button" className="link" onClick={() => setFacts(true)}>
              Thêm thông tin sản phẩm
            </button>
          )
        }
      >
        <textarea id="v-topic" data-ask="topic" rows={n > 1 ? 2 : 3} maxLength={400} value={d.topic} placeholder={news ? NEWS_SAY.hint : say.hint} onChange={(e) => c.set('topic', e.target.value)} />
      </Field>
      <Field id="v-text" label={say.how} bad={bad('text')}>
        <textarea id="v-text" data-ask="text" rows={n > 1 ? 2 : 3} value={d.text} placeholder={say.tip} onChange={(e) => c.set('text', e.target.value)} />
      </Field>
      {canFacts && showFacts && (
        <Field id="v-facts" label={FACTS_SAY.ask}>
          <textarea id="v-facts" autoFocus={facts} rows={2} maxLength={4000} value={d.facts} placeholder={FACTS_SAY.hint} onChange={(e) => c.set('facts', e.target.value)} />
        </Field>
      )}
    </>
  )

  // giọng CapCut thì chỗ chọn giọng đã nói rõ, ở đây chỉ nhắc dịch vụ tính tiền
  const cost = d.voice?.type === 'capcut' ? '' : c.cost
  const status = gap ? gap.say : c.noEar ? 'Cài phần nghe lời nói ở trên rồi mới dựng được.' : c.noClaude ? 'Chưa kết nối Claude nên AI chưa làm được phần này.' : [c.minutes && `Mất ${c.minutes}.`, say.quiet, varietyText(d, to.kind, c.hasClaude), cost].filter(Boolean).join(' ')

  return (
    <section className="sheet video" aria-labelledby="t-video" ref={ref}>
      <header>
        <h2 id="t-video">Video</h2>
        <div className="many">
          <span>Số video</span>
          {c.variety === 'each' ? <b>{n}, mỗi video một bài</b> : <Seg label="Số video" value={n} onPick={(v) => c.set('count', v)} options={withNow(COUNTS, n).map((v) => ({ value: v, label: String(v) }))} />}
        </div>
      </header>
      <div className="body">
        {c.kept && (
          <p className="mode-say">
            Đang sửa lại lệnh của lượt trước.{' '}
            <button type="button" className="link" onClick={c.backToMine}>
              Quay lại lệnh đang soạn dở
            </button>
          </p>
        )}
        <div className="line">
          <Seg label="Dạng video" value={d.mode} onPick={c.setMode} options={(['voice', 'text', 'live'] as const).map((v) => ({ value: v, label: formLabel(v), title: FORM_SAY[v].about }))} />
          {mode !== 'live' && (
            <Seg
              label="Ai viết"
              value={d.script}
              onPick={(v) => c.set('script', v)}
              options={[
                { value: 'ai', label: 'AI viết' },
                { value: 'own', label: 'Tôi tự viết' },
              ]}
            />
          )}
        </div>
        {c.wantsVoice ? (
          <p className="say-need" role="alert">
            {VOICE_SAY.ask}
            <button type="button" className="link" onClick={() => c.setMode('voice')}>
              {VOICE_SAY.go}
            </button>
          </p>
        ) : (
          mode !== 'voice' && <p className="mode-say">{say.about}</p>
        )}
        {c.noEar && (
          <div className="ear">
            <b>Máy này chưa nghe được lời trong clip</b>
            <WhisperSetup onInstalled={c.earReady} />
          </div>
        )}

        {n === 1 ? (
          <div className="one">
            {frame(0)}
            <div className="fields">
              {words}
              {readable(0)}
            </div>
          </div>
        ) : (
          <>
            <div className={`fields ${mine ? '' : 'two'}`}>{words}</div>
            <ol className={`band n${n}`} style={{ '--n': n } as CSSProperties}>
              {Array.from({ length: n }, (_, i) => {
                const ai = from !== null && i >= from
                const t = d.takes[i]
                return (
                  <li key={i}>
                    <b>Video {i + 1}</b>
                    {frame(i)}
                    <div>
                      {ai ? (
                        <>
                          <select aria-label={`Chủ đề video ${i + 1}`} value={t?.pick ?? ''} onChange={(e) => c.set('takes', setTake(d.takes, i, { pick: e.target.value }))}>
                            <option value="">AI tự chọn</option>
                            {TOPIC_CHOICES[to.kind].map((x) => (
                              <option key={x}>{x}</option>
                            ))}
                          </select>
                          <input aria-label={`Ghi rõ chủ đề video ${i + 1}`} maxLength={TAKE_TEXT_MAX} value={t?.text ?? ''} placeholder={n > 3 ? 'Tự ghi' : mode === 'live' ? 'Ghi đoạn muốn lấy' : 'Tự ghi chủ đề'} onChange={(e) => c.set('takes', setTake(d.takes, i, { text: e.target.value }))} />
                        </>
                      ) : (
                        <p>{own[own.length > 1 ? i : 0]?.hook ?? 'Đọc bài của bạn'}</p>
                      )}
                      {readable(i)}
                    </div>
                  </li>
                )
              })}
            </ol>
          </>
        )}

        {plan && open !== null && scriptAt(plan, open) && (
          <div className="read">
            {n > 1 && <h3>Video {open + 1}</h3>}
            <ScriptText plan={plan} at={open} form={mode} />
            {!mine && (
              <div className="acts">
                <button type="button" className="soft" disabled={Boolean(c.writing)} onClick={() => void c.read([...(c.script?.redo ?? []), open])}>
                  <RefreshCw size={15} /> Viết lại bài này
                </button>
                <button type="button" className="soft" onClick={c.editScript}>
                  Sửa từng chữ
                </button>
              </div>
            )}
          </div>
        )}

        <Options c={c} />
      </div>
      <footer>
        {c.writing ? (
          <div className="learning" role="status">
            <b>{c.writing.message}</b>
            <div className="bar">
              <span style={{ width: `${Math.max(3, Math.round(c.writing.progress * 100))}%` }} />
            </div>
          </div>
        ) : (
          <p className={gap || c.noClaude || c.noEar ? 'say-need' : ''} role={gap ? 'alert' : undefined}>
            {status}
            {c.noClaude && !gap && !c.noEar && (
              <button type="button" className="link" onClick={() => editor().openSettings('ai')}>
                Kết nối Claude
              </button>
            )}
          </p>
        )}
        {c.writing ? (
          <button type="button" className="soft big" onClick={c.stopRead}>
            Dừng
          </button>
        ) : (
          mode !== 'live' &&
          !c.noClaude && (
            <button type="button" className="soft big" onClick={() => void c.read(c.script?.redo ?? []).then((ok) => ok && setOpen(0))}>
              {mode === 'text' ? 'Xem chữ' : 'Xem kịch bản'}
            </button>
          )
        )}
        <button type="button" className="do big" disabled={c.sending || ((c.noClaude || c.noEar) && !gap)} onClick={() => void c.send()}>
          {c.sending && <Loader2 size={18} className="spin" />} Dựng {n} video
        </button>
      </footer>
    </section>
  )
}
