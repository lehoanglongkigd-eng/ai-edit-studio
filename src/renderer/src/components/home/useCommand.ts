/** LỆNH ĐANG SOẠN: nháp, source đã quét, mẫu, kịch bản xem trước, gửi đi dựng. Các tấm trên màn chính chỉ vẽ */
import { useEffect, useMemo, useRef, useState } from 'react'
import { aiImageSource, canHear } from '@shared/ai-sources'
import type { CapcutStyle } from '@shared/capcut-style'
import { buildCommand, commandGaps, commandMinutes, coverOf, draftOfJob, needsClaude, ownScripts, scriptKey, sizeOf, takesFrom, targetOf, varietyOf, vibeHints, voiceCost, wantsVoice, withPick, withVoice, type CommandDraft, type CommandTarget, type GapAt } from '@shared/command'
import type { PublicSettings } from '@shared/schema/settings'
import { formOfJob, type JobPlan, type TemplateJob, type TemplateJobInput } from '@shared/templates/job'
import type { VideoForm } from '@shared/templates/form'
import { scriptsText } from '@shared/templates/own-script'
import { linesText } from '@shared/templates/text-form'
import { api, cleanError } from '../../api'
import { editor, useEditor } from '../../store/editor'
import { useJobs } from '../../store/jobs'
import { COMMAND_KEY, loadCommand } from './draft'
import { stopPlayback, useVoiceOptions } from '../VoicePicker'
import { freshSec, gather, keepFiles, sameFile, sourceFiles, type SourceFile } from './shots'
import { CLIP_EXTS } from './useLearn'

export const base = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p

export interface Scan {
  video: number
  image: number
  files: SourceFile[]
  /** điều cần biết về thư mục này: có file không đọc được, nhiều file quá */
  notes?: string[]
  error?: string
}
/** các lượt dựng xong sau lúc này thì đã đo hết source của nó */
const OPENED = Date.now()
/** kịch bản đang xem, viết từ lệnh nào và đã bấm «Viết lại» những video nào */
export interface Script {
  key: string
  plan: JobPlan
  redo: number[]
}

/** kèm các lần bấm «Viết lại bài này» để lúc dựng ra đúng kịch bản đang xem */
const withRedo = (job: TemplateJobInput, redo: number[]): TemplateJobInput =>
  redo.length && job.template.id !== 'news' ? ({ ...job, template: { ...job.template, params: { ...job.template.params, redo } } } as TemplateJobInput) : job

/** những gì suy ra từ một bản nháp, để vẽ cùng một cột lệnh cho nháp đang soạn lẫn lệnh đã gửi */
const derive = (d: CommandDraft, to: CommandTarget, hasClaude: boolean) => {
  const vibe = vibeHints(d, to)
  return {
    d,
    to,
    size: sizeOf(d, to.kind),
    own: ownScripts(d),
    variety: varietyOf(d, to.kind),
    from: takesFrom(d, to.kind, hasClaude),
    vibe,
    cost: voiceCost(d, to.kind, hasClaude),
    cover: coverOf(d, to, vibe),
  }
}
/** cùng cột lệnh, nhưng hiện lệnh `d` của một lượt đã gửi (cột bị khoá nên không sửa được) */
export const withDraft = (c: Command, d: CommandDraft): Command => ({ ...c, ...derive(d, targetOf(d.pick, c.styles, d.mode), c.hasClaude) })

/** nháp có chữ người dùng đã gõ */
const typed = (d: CommandDraft): boolean => Boolean((d.topic + d.text + d.own + d.facts).trim())

/** giao diện nạp lại thì kịch bản đã duyệt, source đã quét vẫn còn */
const memo: { last: Script | null; kept: CommandDraft | null; scans: Record<string, Scan | null> } = { last: null, kept: null, scans: {} }

export function useCommand(platform: string) {
  const [d, setD] = useState<CommandDraft>(loadCommand)
  /** nháp đang soạn dở, cất lại khi người dùng lấy một lệnh cũ ra sửa */
  const [kept, setKept] = useState<CommandDraft | null>(memo.kept)
  const [styles, setStyles] = useState<CapcutStyle[] | null>(null)
  const [settings, setSettings] = useState<PublicSettings | null>(null)
  const [scans, setScans] = useState<Record<string, Scan | null>>(memo.scans)
  /** source của lượt dựng đang xem, khi lượt đó chưa ghi lại đã xem clip nào */
  const [also, setAlso] = useState<string[]>([])
  const [last, setLast] = useState<Script | null>(memo.last)
  const [writing, setWriting] = useState<{ message: string; progress: number; video: number | null } | null>(null)
  const [sending, setSending] = useState(false)
  /** vừa bấm Dựng mà còn thiếu: đưa tới ô này */
  const [ask, setAsk] = useState<{ at: GapAt; n: number } | null>(null)
  const run = useRef<string | null>(null)
  const voices = useVoiceOptions()
  const dialog = useEditor((s) => s.dialog)
  const jobs = useJobs((s) => s.jobs)

  const set = <K extends keyof CommandDraft>(k: K, v: CommandDraft[K]): void => setD((x) => ({ ...x, [k]: v }))
  const capcut = platform !== 'darwin'
  const to = useMemo(() => targetOf(d.pick, styles ?? [], d.mode), [d.pick, d.mode, styles])
  const hasClaude = settings ? settings.secrets.anthropic : true
  const noClaude = needsClaude(d) && !hasClaude
  // (0.18) đọc xong hết mà clip nào cũng bị bỏ: có thư mục nhưng coi như chưa có source
  const all = useMemo(() => gather(d.folders, scans), [d.folders, scans])
  const files = useMemo(() => keepFiles(all, d.drop), [all, d.drop])
  const noClip = d.drop.length > 0 && all.length > 0 && !files.length && d.folders.every((f) => scans[f])
  const gaps = useMemo(() => [...(noClip ? [{ at: 'folders' as const, say: 'Lấy lại vài clip trong source.' }] : []), ...commandGaps(d, to)], [d, to, noClip])
  const key = useMemo(() => scriptKey(d, to), [d, to])
  const script = last?.key === key ? last : null
  const live = d.mode === 'live' && to.kind !== 'news'
  const sourceSec = live ? files.reduce((n, x) => n + (x.kind === 'video' ? x.sec : 0), 0) : freshSec(files)
  const seen =
    d.folders.length > 0 &&
    ((!live && !sourceSec && d.folders.every((f) => scans[f])) ||
      jobs.some((j) => j.status === 'done' && (live ? formOfJob(j.job) === 'live' : (j.finishedAt ?? 0) > OPENED) && d.folders.every((f) => j.job.sourceFolders.includes(f))))
  const minutes = useMemo(() => commandMinutes(d, to, { capcut, seen, sourceSec }), [d, to, capcut, seen, sourceSec])
  /** cắt livestream mà máy chưa cài phần nghe lời nói */
  const noEar = live && Boolean(settings) && !canHear(settings)

  useEffect(() => {
    try {
      localStorage.setItem(COMMAND_KEY, JSON.stringify(d))
    } catch {
      // không nhớ được thì thôi
    }
  }, [d])
  // (0.17) máy Mac không bấm được giọng trong CapCut: lệnh nào đang để giọng đó thì chọn lại
  useEffect(() => {
    if (!capcut && d.voice?.type === 'capcut') setD((x) => ({ ...x, voice: null }))
  }, [capcut, d.voice])
  useEffect(() => {
    // mẫu học thêm từ điện thoại thì quay lại cửa sổ này là thấy
    const load = (): void => void api.capcut.styles().then(setStyles, () => setStyles((x) => x ?? []))
    load()
    window.addEventListener('focus', load)
    const off = api.jobs.onPreview((p) => p.runId === run.current && setWriting((w) => ({ video: w?.video ?? null, message: p.message, progress: p.progress })))
    return () => {
      window.removeEventListener('focus', load)
      off()
      stopPlayback()
      if (run.current) void api.jobs.cancelPreview(run.current)
      run.current = null
    }
  }, [])
  // đóng Cài đặt xong thì biết ngay đã kết nối Claude hay chưa
  useEffect(() => {
    if (!dialog) void api.settings.get().then(setSettings, () => undefined)
  }, [dialog])
  useEffect(() => {
    // lần quét dở lúc rời màn chính thì quét lại
    memo.scans = Object.fromEntries(Object.entries(scans).filter(([, s]) => s && !s.error))
    memo.last = last
    memo.kept = kept
  }, [scans, last, kept])
  useEffect(() => {
    for (const f of [...d.folders, ...also]) {
      if (scans[f] !== undefined) continue
      setScans((s) => ({ ...s, [f]: null }))
      void api.jobs.scanSource(f).then(
        (r) => setScans((s) => ({ ...s, [f]: { video: r.totals.video, image: r.totals.image, files: sourceFiles(r), notes: r.totals.video + r.totals.image ? r.warnings : [] } })),
        (e) => setScans((s) => ({ ...s, [f]: { video: 0, image: 0, files: [], error: cleanError(e) } })),
      )
    }
  }, [d.folders, also, scans])

  /** (0.18) bỏ một thư mục thì quên luôn những clip đã bỏ trong đó: thêm lại sau này là thấy đủ */
  const dropFolder = (f: string): void =>
    setD((x) => {
      const root = sameFile(f)
      return { ...x, folders: x.folders.filter((y) => y !== f), drop: x.drop.filter((p) => sameFile(p) !== root && !sameFile(p).startsWith(`${root}/`)) }
    })
  const addFolders = (more: string[]): void => setD((x) => ({ ...x, folders: [...new Set([...x.folders, ...more])] }))

  /** Claude viết thử; `redo` = các video đã bấm «Viết lại», theo thứ tự bấm */
  const read = async (redo: number[] = script?.redo ?? []): Promise<boolean> => {
    const need = gaps.find((g) => g.at !== 'voice')
    if (need) return (setAsk({ at: need.at, n: Date.now() }), false)
    const id = `plan_${Date.now().toString(36)}`
    run.current = id
    setWriting({ message: 'Đang đọc source…', progress: 0, video: redo.length > (script?.redo.length ?? 0) ? redo[redo.length - 1] : null })
    try {
      const plan = await api.jobs.preview(id, withRedo(buildCommand(d, to, { capcut }), redo))
      if (run.current !== id) return false
      setLast({ key, plan, redo })
      return true
    } catch (e) {
      if (run.current === id && !/huỷ|abort/i.test(cleanError(e))) editor().notify(cleanError(e), 'error')
      return false
    } finally {
      if (run.current === id) {
        run.current = null
        setWriting(null)
      }
    }
  }
  const stopRead = (): void => {
    if (run.current) void api.jobs.cancelPreview(run.current)
    run.current = null
    setWriting(null)
  }
  const send = async (): Promise<void> => {
    if (gaps.length) return setAsk({ at: gaps[0].at, n: Date.now() })
    // đang viết thử thì thôi, lúc dựng đằng nào cũng viết
    stopRead()
    setSending(true)
    try {
      const s = await api.jobs.submit(withRedo(buildCommand(d, to, { capcut }), script?.redo ?? []))
      useJobs.getState().upsert(s)
      useJobs.getState().show(s.id)
      setAsk(null)
      setKept(null)
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    } finally {
      setSending(false)
    }
  }

  return {
    ...derive(d, to, hasClaude),
    set,
    capcut,
    platform,
    styles: styles ?? [],
    settings,
    voices,
    scans,
    scanAlso: setAlso,
    hasClaude,
    noClaude,
    noEar,
    earReady: setSettings,
    minutes,
    gaps,
    ask,
    image: aiImageSource(settings),
    /** chọn mẫu: mẫu đã học mang theo dạng video của nó */
    pick: (id: string): void => setD((x) => withPick(x, id, styles ?? [])),
    /** «Thời sự» dựng bằng nhạc và chữ hay cắt livestream thì vẫn giữ mẫu Thời sự, xem targetOf */
    setMode: (mode: VideoForm): void => setD((x) => ({ ...x, mode })),
    script,
    writing,
    sending,
    read,
    stopRead,
    send,
    /** kịch bản đang xem → ô «Tự viết» để sửa từng chữ */
    editScript: (): void => {
      const list = script?.plan.scripts ?? (script?.plan.script ? [script.plan.script] : [])
      if (list.length) setD((x) => ({ ...x, script: 'own', own: x.mode === 'text' && to.kind !== 'news' ? linesText(list) : scriptsText(list) }))
    },
    kept,
    /** đang để dạng không giọng mà lời dặn nói tới giọng đọc */
    wantsVoice: wantsVoice(d, to),
    /** «Dùng lại lệnh»: false = lượt đó dùng thứ ô soạn không có. (0.17.1) `voice` = lượt cũ chỉ có nhạc và chữ, lần này cho có giọng đọc */
    reuse: (job: TemplateJob, voice = false): boolean => {
      const back = draftOfJob(job, styles ?? [])
      if (!back) return false
      // lượt không giọng thì không ghi giọng nào: giữ giọng đang chọn
      const old = { ...back, voice: back.voice ?? d.voice }
      if (typed(d) && JSON.stringify(old) !== JSON.stringify(d)) setKept(kept ?? d)
      setD(voice ? withVoice(old) : old)
      setAsk(null)
      return true
    },
    backToMine: (): void => {
      if (kept) setD(kept)
      setKept(null)
    },
    /** source sẽ dùng, đã trừ những clip bị bỏ */
    files,
    noClip,
    dropFile: (path: string): void => setD((x) => ({ ...x, drop: [...x.drop, path] })),
    /** bỏ trống = lấy lại hết */
    takeBack: (path?: string): void => setD((x) => ({ ...x, drop: path === undefined ? [] : x.drop.filter((p) => sameFile(p) !== sameFile(path)) })),
    dropFolder,
    addFolders,
    addFolder: async (): Promise<void> => {
      const f = await api.dialog.openFolder({ title: 'Chọn thư mục source (clip quay, ảnh, nhạc)' })
      if (f) addFolders([f])
    },
    /** livestream thường là một file dài, chọn thẳng file đó */
    addClips: async (): Promise<void> => addFolders(await api.dialog.openFiles({ title: 'Chọn video livestream', filters: [{ name: 'Video', extensions: CLIP_EXTS }], multi: true })),
    readFile: async (): Promise<void> => {
      try {
        const [f] = await api.dialog.openFiles({ title: 'Chọn file kịch bản', filters: [{ name: 'Kịch bản', extensions: ['docx', 'txt', 'md', 'xlsx', 'csv'] }] })
        if (f) set('own', (await api.jobs.readText(f)).trim())
      } catch (e) {
        editor().notify(cleanError(e), 'error')
      }
    },
    learned: (s: CapcutStyle): void => {
      // học lại link cũ thì mẫu cũ được làm mới, không thêm mẫu trùng. Trong lúc học người dùng có thể vừa đổi tên hay xoá mẫu khác
      const add = (list: CapcutStyle[] | null): CapcutStyle[] => [s, ...(list ?? []).filter((x) => x.id !== s.id)]
      setStyles(add)
      setD((x) => withPick(x, s.id, add(styles)))
    },
    renameStyle: async (s: CapcutStyle, name: string): Promise<void> => {
      try {
        setStyles(await api.capcut.renameStyle(s.id, name))
      } catch (e) {
        editor().notify(cleanError(e), 'error')
      }
    },
    dropStyle: async (s: CapcutStyle): Promise<void> => {
      try {
        const left = await api.capcut.removeStyle(s.id)
        setD((x) => withPick(x, x.pick === s.id ? s.kind : x.pick, styles ?? []))
        setStyles(left)
      } catch (e) {
        editor().notify(cleanError(e), 'error')
      }
    },
  }
}
export type Command = ReturnType<typeof useCommand>
