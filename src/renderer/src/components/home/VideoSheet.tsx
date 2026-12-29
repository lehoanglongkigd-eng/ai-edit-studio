/** (0.17) TẤM 3, VIDEO (đang soạn): dạng video, mấy video, nói về gì, rồi Dựng. Mỗi video là một khung vẽ đúng hình và tít sẽ ra */
import { FileText, Loader2, Mic, Music, RefreshCw, Scissors, Type } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { COUNTS, draftTitle, varietyText } from '@shared/command'
import { FORM_LABEL, VideoFormSchema, type VideoForm } from '@shared/templates/form'
import { OWN_MAX } from '@shared/templates/own-script'
import { FACTS_SAY, FORM_SAY, NEWS_SAY, VOICE_SAY } from '@shared/templates/say'
import { pickFor, setTake, TAKE_TEXT_MAX, topicChoices } from '@shared/templates/takes'
import { editor } from '../../store/editor'
import { SHEET, useGlass } from '../Glass'
import { WhisperSetup } from '../WhisperSetup'
import { Seg, withNow } from './bits'
import { Frame } from './Frame'
import { Options } from './Options'
import { ScriptText } from './ScriptText'
import { hookShot, scriptAt, spread } from './shots'
import type { Command } from './useCommand'

/** cùng hình với trang điện thoại */
const FORM_ICON = { voice: Mic, text: Type, music: Music, live: Scissors }
const formLabel = (v: VideoForm): ReactNode => {
  const Icon = FORM_ICON[v]
  return (
    <>
      <Icon size={18} aria-hidden /> <span>{FORM_LABEL[v]}</span>
    </>
  )
}

/** máy đặt giảm chuyển động */
const calm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches
/** ô chữ thấp nhất mấy dòng; dài hơn thì tự giãn (home.css) */
const rows = (n: number): CSSProperties => ({ '--rows': n }) as CSSProperties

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
  useGlass(ref, SHEET)
  const news = to.kind === 'news'
  const mode = news ? 'voice' : d.mode
  /** AI viết hay tự viết: chỉ hai dạng có lời, có chữ mới phải viết */
  const written = mode === 'voice' || mode === 'text'
  const mine = written && d.script === 'own'
  const say = FORM_SAY[mode]
  const n = size.count
  const files = c.files
  const plan = c.script?.plan
  const gap = c.ask ? c.gaps.find((g) => g.at === c.ask!.at) : undefined
  const bad = (at: string): boolean => gap?.at === at

  // thiếu gì thì đưa con trỏ tới đúng ô đó
  useEffect(() => {
    if (c.ask) ref.current?.querySelector<HTMLElement>(`[data-ask="${c.ask.at}"]`)?.focus()
  }, [c.ask])
  // lệnh đổi thì bài đã viết hết hiệu lực: gập lại. (0.18) Bài MỚI về thì không gập, vì nút «Xem kịch bản» vừa mở nó ra
  useEffect(() => {
    if (!c.script) setOpen(null)
  }, [c.script])
  // nhiều video thì chỗ đọc nằm dưới khay khung hình, không cuộn tới là tưởng bấm không ăn
  useEffect(() => {
    if (open !== null) ref.current?.querySelector('.read')?.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' })
  }, [open])

  // Thời sự đọc nguyên văn câu mở đầu, livestream là lời thật, chỉ nhạc thì không nói gì: không cần dặn AI được nói gì về sản phẩm
  const canFacts = !mine && written && !news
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
        {open === i ? 'Gấp lại' : mode === 'text' ? 'Đọc chữ' : mode === 'music' ? 'Xem cảnh' : 'Đọc kịch bản'}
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
        style={rows(n > 1 ? 5 : 10)}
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
        <textarea id="v-topic" data-ask="topic" style={rows(n > 1 ? 2 : 3)} maxLength={400} value={d.topic} placeholder={news ? NEWS_SAY.hint : say.hint} onChange={(e) => c.set('topic', e.target.value)} />
      </Field>
      <Field id="v-text" label={say.how} bad={bad('text')}>
        <textarea id="v-text" data-ask="text" style={rows(n > 1 ? 2 : 3)} value={d.text} placeholder={say.tip} onChange={(e) => c.set('text', e.target.value)} />
      </Field>
      {canFacts && showFacts && (
        <Field id="v-facts" label={FACTS_SAY.ask}>
          <textarea id="v-facts" autoFocus={facts} maxLength={4000} value={d.facts} placeholder={FACTS_SAY.hint} onChange={(e) => c.set('facts', e.target.value)} />
        </Field>
      )}
    </>
  )

  // giọng CapCut thì chỗ chọn giọng đã nói rõ, ở đây chỉ nhắc dịch vụ tính tiền
  const cost = d.voice?.type === 'capcut' ? '' : c.cost
  // (0.18) chỉ nhạc thì không có Claude vẫn dựng được, nhưng phải nói trước là app không theo được lời dặn
  const blind = mode === 'music' && !c.hasClaude ? 'Chưa kết nối Claude nên app chọn cảnh theo độ êm, chưa theo được lời dặn.' : ''
  const status = gap ? gap.say : c.noEar ? 'Cài phần nghe lời nói ở trên rồi mới dựng được.' : c.noClaude ? 'Chưa kết nối Claude nên AI chưa làm được phần này.' : [c.minutes && `Mất ${c.minutes}.`, say.quiet, varietyText(d, to.kind, c.hasClaude), cost, blind].filter(Boolean).join(' ')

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
        <Seg label="Dạng video" big value={d.mode} onPick={c.setMode} options={VideoFormSchema.options.map((v) => ({ value: v, label: formLabel(v), title: FORM_SAY[v].about }))} />
        <div className="line">
          {c.wantsVoice ? (
            <p className="say-need" role="alert">
              {mode === 'live' ? VOICE_SAY.live : VOICE_SAY.ask}{' '}
              <button type="button" className="link" onClick={() => c.setMode('voice')}>
                {VOICE_SAY.go}
              </button>
            </p>
          ) : (
            <p className="mode-say">{say.about}</p>
          )}
          {written && (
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
                const pick = pickFor(t?.pick ?? '', to.kind, mode)
                const topics = topicChoices(to.kind, mode)
                return (
                  <li key={i}>
                    <b>Video {i + 1}</b>
                    {frame(i)}
                    <div>
                      {ai ? (
                        <>
                          <select aria-label={`Chủ đề video ${i + 1}`} value={pick} onChange={(e) => c.set('takes', setTake(d.takes, i, { pick: e.target.value }))}>
                            <option value="">AI tự chọn</option>
                            {(pick && !topics.includes(pick) ? [pick, ...topics] : topics).map((x) => (
                              <option key={x}>{x}</option>
                            ))}
                          </select>
                          <input aria-label={`Ghi rõ chủ đề video ${i + 1}`} maxLength={TAKE_TEXT_MAX} value={t?.text ?? ''} placeholder={n > 3 ? 'Tự ghi' : mode === 'live' ? 'Ghi đoạn muốn lấy' : mode === 'music' ? 'Ghi cảnh muốn thấy' : 'Tự ghi chủ đề'} onChange={(e) => c.set('takes', setTake(d.takes, i, { text: e.target.value }))} />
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
                  <RefreshCw size={15} /> {mode === 'music' ? 'Chọn lại cảnh' : 'Viết lại bài này'}
                </button>
                {written && (
                  <button type="button" className="soft" onClick={c.editScript}>
                    Sửa từng chữ
                  </button>
                )}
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
              {mode === 'text' ? 'Xem chữ' : mode === 'music' ? 'Xem cảnh' : 'Xem kịch bản'}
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
