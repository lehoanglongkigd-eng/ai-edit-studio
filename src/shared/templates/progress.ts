/**
 * (0.16) LƯỢT DỰNG NÓI BẰNG LỜI NGƯỜI DÙNG: đang ở bước nào trong năm bước, từng video tới đâu, còn mấy phút, đang cần bạn làm gì. Màn
 * chính và điện thoại cùng đọc chỗ này nên nói giống nhau (hàm thuần)
 */
import type { VideoForm } from './form'
import { formOfJob, hookHeadline, scriptsIn, templateLabel, type JobNeed, type JobState, type TemplateJob } from './job'
import { shortTitle } from './own-script'
import { presetOf } from './presets'
import { takeOf } from './takes'
import { noteByVideo } from './variety'

// ───────── bước và phần đã xong ─────────

const STEPS: Record<VideoForm, string[]> = {
  voice: ['Xem source', 'Viết lời', 'Tạo giọng', 'Ghép cảnh'],
  text: ['Xem source', 'Viết chữ', 'Chọn nhạc', 'Ghép cảnh'],
  music: ['Xem source', 'Chọn khúc đẹp', 'Chọn nhạc', 'Ghép cảnh'],
  live: ['Nghe hết clip', 'Chọn đoạn hay', 'Chọn nhạc', 'Ghép cảnh'],
}
export const stepNames = (job: TemplateJob): string[] => [...STEPS[formOfJob(job)], job.capcut?.on ? 'Sang CapCut' : job.export.on ? 'Xuất video' : 'Lưu dự án']

/** thanh tiến độ chung: 0 → 0,4 là phần làm chung cả lượt, sau đó mỗi video một khúc bằng nhau (hàng đợi ở main tính theo đúng hai số này) */
export const VIDEO_FROM = 0.4
export const VIDEO_ALL = 0.58
/** trong khúc của một video, dựng xong tới đây rồi mới xuất MP4 (xuất lâu hơn dựng) hoặc đưa sang CapCut (chép nhanh) */
export const buildPart = (job: Pick<TemplateJob, 'export'>): number => (job.export.on ? 0.35 : 0.85)

/** bước đang chạy, từ 0; 5 = xong cả năm. Lượt lỗi hoặc đã huỷ thì là bước nó dừng lại */
export function stepAt(s: JobState): number {
  if (s.status === 'done') return 5
  if (s.need) return 2
  if (s.progress >= VIDEO_FROM) return (s.stage === 'capcut' || s.stage === 'export') && s.variants[s.variants.length - 1]?.status !== 'queued' ? 4 : 3
  // (0.17) video không có giọng đọc: bước thứ ba là chọn nhạc, bắt đầu sớm hơn bước tạo giọng
  return s.progress < 0.3 ? 0 : s.progress < (formOfJob(s.job) === 'voice' ? 0.38 : 0.36) ? 1 : s.progress < 0.39 ? 2 : 3
}

/** video thứ `i` (từ 0) xong bao nhiêu phần, 0 → 1 */
export function videoPart(s: JobState, i: number): number {
  const v = s.variants[i]
  if (v?.status === 'done') return 1
  if (v?.status !== 'running') return 0
  const share = VIDEO_ALL / s.variants.length
  return Math.max(0, Math.min(0.99, (s.progress - VIDEO_FROM - i * share) / share))
}

/** wait = chưa tới lượt · voice = đang chờ giọng đọc · run = đang ghép · left = dựng xong mà chưa sang được CapCut · stop = cả lượt đã dừng mà video này chưa xong */
export type VideoAt = 'wait' | 'voice' | 'run' | 'done' | 'left' | 'error' | 'stop'
export function videoAt(s: JobState, i: number): VideoAt {
  const v = s.variants[i]
  if (v?.status === 'done') return s.status === 'done' && s.job.capcut?.on && v.projectFile && !v.capcut ? 'left' : 'done'
  if (v?.status === 'error') return 'error'
  if (s.status !== 'running' && s.status !== 'queued') return 'stop'
  return s.need ? 'voice' : v?.status === 'running' ? 'run' : 'wait'
}
/** dòng nhỏ dưới tên từng video */
export function videoLine(s: JobState, i: number): string {
  const v = s.variants[i]
  switch (videoAt(s, i)) {
    case 'done':
      return v.durationSec ? `Xong, dài ${Math.round(v.durationSec)} giây` : 'Xong'
    case 'left':
      return 'Đã dựng, chưa sang CapCut'
    case 'error':
      return 'Chưa dựng được'
    case 'stop':
      return 'Chưa dựng'
    case 'voice':
      return 'Chờ giọng đọc'
    case 'run': {
      const p = videoPart(s, i)
      if (p < buildPart(s.job)) return `Đang ghép cảnh, ${Math.round((p / buildPart(s.job)) * 100)}%`
      return s.job.export.on ? `Đang xuất, ${Math.round(((p - 0.35) / 0.65) * 100)}%` : 'Đang đưa vào CapCut'
    }
    default:
      return 'Đang chờ'
  }
}

/** như `videoLine` nhưng ngắn, cho khung hẹp trên điện thoại */
export function videoShort(s: JobState, i: number): string {
  const v = s.variants[i]
  switch (videoAt(s, i)) {
    case 'done':
      return v.durationSec ? `${Math.round(v.durationSec)} giây` : 'Xong'
    case 'left':
      return 'Chưa sang CapCut'
    case 'error':
      return 'Chưa được'
    case 'stop':
      return 'Chưa dựng'
    case 'voice':
      return 'Chờ giọng'
    case 'run':
      return `${Math.round(videoPart(s, i) * 100)}%`
    default:
      return 'Đang chờ'
  }
}

export const doneCount = (s: JobState): number => s.variants.filter((v) => v.status === 'done').length
/** (0.17) video dựng xong mà chưa sang được CapCut */
export const leftCount = (s: JobState): number => s.variants.filter((_, i) => videoAt(s, i) === 'left').length

// ───────── mất bao lâu ─────────

/** cỡ một lượt dựng, đủ để đoán mất bao lâu */
export interface JobSize {
  count: number
  /** số bài đọc khác nhau */
  scripts: number
  /** Claude viết lời; không thì chỉ ghép cảnh vào bài có sẵn */
  writes: boolean
  news: boolean
  /** (0.17) video có giọng đọc, chỉ có chữ, hay cắt từ livestream; bỏ trống = có giọng đọc */
  form?: VideoForm
  voice?: { type: string; voice?: string }
  capcut: boolean
  /** số giây mỗi video phải xuất MP4; bỏ trống = không xuất */
  exportSec?: number
  /** app đã xem source này ở lượt trước */
  seen: boolean
  /** (0.17) cắt livestream: tổng số giây video phải nghe. (0.18) các dạng khác: số giây video app chưa đo lần nào */
  sourceSec?: number
  /** (0.17) mỗi đoạn cắt dài mấy giây */
  cutSec?: number
}

export function sizeOfJob(job: TemplateJob, seen: boolean, sourceSec?: number): JobSize {
  const t = job.template
  const form = formOfJob(job)
  const voice = form !== 'voice' ? undefined : t.id === 'news' ? t.params.hook.voice : t.params.voice
  return {
    count: job.count,
    ...(form === 'voice' ? {} : { form }),
    scripts: scriptsIn(job),
    writes: job.useClaude && !t.params.scripts?.length && (t.id === 'news' ? t.params.body.form === 'voice' && t.params.body.ai : !t.params.points.length || (job.count > 1 && Boolean(t.params.vary))),
    news: t.id === 'news',
    ...(voice ? { voice } : {}),
    capcut: Boolean(job.capcut?.on),
    ...(job.export.on ? { exportSec: (t.params.durationSec ?? 30) * (job.export.hardware ? 1 : 2.4) } : {}),
    seen,
    ...(sourceSec ? { sourceSec } : {}),
    ...(form === 'live' ? { cutSec: t.params.durationSec ?? 40 } : {}),
  }
}

/**
 * mỗi bước mất chừng bao nhiêu giây (`video` tính cho một video). Đo trên các lượt dựng thật cuối 2026: viết một kịch bản 33–46 giây, năm kịch
 * bản 232; app tự bấm giọng CapCut cho một bài 31; Vbee một bài 10–52; ghép một video rồi đưa sang CapCut 32–38. (0.17) nghe lướt một giây
 * livestream mất 0,27–0,4 giây tuỳ máy, nghe kỹ lại một đoạn đã chọn mất chừng đúng bằng độ dài đoạn đó. (0.18) đo lần đầu 500 giây clip
 * iPhone 4K hết 134 giây
 */
export function stepSec(z: JobSize): { source: number; script: number; voice: number; video: number } {
  const by = z.voice?.type
  const read = !z.form || z.form === 'voice'
  if (z.form === 'live') return { source: 4 + (z.seen ? 0 : (z.sourceSec ?? 600) * 0.33), script: (z.writes ? 45 : 5) + ((z.cutSec ?? 40) + 3) * z.count, voice: 10, video: (z.capcut ? 35 : 15) + (z.exportSec ? 4 + z.exportSec / 4 : 0) }
  return {
    source: z.seen ? 4 : z.sourceSec ? 4 + z.sourceSec * 0.27 : 40,
    // chữ trên hình ngắn hơn lời đọc nhiều nên viết nhanh hơn; chỉ nhạc thì Claude chỉ xếp thứ tự cảnh, hỏi một lần cho cả lượt
    script: z.form === 'music' ? (z.writes ? 24 + 8 * z.scripts : 3) : 12 + (!z.writes ? 20 * Math.ceil(z.scripts / 3) : z.news ? 10 + 10 * z.scripts : (read ? 45 : 22) * z.scripts),
    // không có giọng thì bước này là chọn nhạc
    voice: !read ? 10 : by === 'capcut' ? (z.voice?.voice === '' ? 120 : 30) + 15 * z.scripts : by === 'system' || by === 'none' ? 4 * z.scripts : 28 * Math.ceil(z.scripts / 2),
    video: (z.capcut ? 35 : 15) + (z.exportSec ? 4 + z.exportSec / 4 : 0),
  }
}
export function sizeSec(z: JobSize): number {
  const t = stepSec(z)
  return Math.round(t.source + t.script + t.voice + t.video * z.count)
}

/** Ước lượng thời gian chạy (giây) — để Claude/người dùng biết chờ bao lâu */
export const estimateJobSec = (job: TemplateJob, cachedSource: boolean): number => sizeSec(sizeOfJob(job, cachedSource))

/** (0.18) thanh tiến độ của bước xem source chạy từ đâu tới đâu (runner.ts) */
export const SCAN_FROM = 0.02
export const SCAN_TO = 0.29
/** còn chừng bao nhiêu giây; tới phần ghép video thì tính theo tốc độ thật của chính lượt này */
export function leftSec(s: JobState, now: number): number {
  const want = stepSec(sizeOfJob(s.job, true))
  const n = s.variants.length
  const at = stepAt(s)
  const t = s.timings ?? {}
  /** đã ở bước hiện tại bao lâu = từ lúc bắt đầu, trừ các bước đã đo xong */
  const since = Math.max(0, (now - (s.startedAt ?? now)) / 1000 - Object.values(t).reduce((a, x) => a + x, 0))
  const rest = (sec: number): number => Math.max(sec * 0.15, sec - since)
  // (0.18) source mới thì bước đầu lâu mau tuỳ số clip: chạy được một lúc thì tính theo tốc độ thật
  const seen = (s.progress - SCAN_FROM) / (SCAN_TO - SCAN_FROM)
  const scan = since > 8 && seen > 0.1 ? Math.max(0, (since * (1 - seen)) / seen) : rest(want.source)
  if (at <= 0) return (s.heardAt ? Math.max(5, (s.heardAt - now) / 1000) : scan) + want.script + want.voice + want.video * n
  if (at === 1 && s.heardAt) return Math.max(5, (s.heardAt - now) / 1000) + want.voice + want.video * n
  if (at === 1) return rest(want.script - (t.brain ?? 0) - (t.music ?? 0) - (t.notes ?? 0) - (t.speech ?? 0)) + want.voice + want.video * n
  if (at === 2) return rest(want.voice) + want.video * n
  const made = s.variants.reduce((a, _, i) => a + videoPart(s, i), 0)
  const left = n - made - s.variants.filter((v) => v.status === 'error').length
  return Math.max(0, left) * (made >= 0.5 && since > 5 ? since / made : want.video)
}

/** «48 giây», «6 phút», «1 giờ 12 phút» */
export function lengthText(sec: number): string {
  if (sec < 60) return `${Math.max(1, Math.round(sec))} giây`
  const m = Math.round(sec / 60)
  return m < 60 ? `${m} phút` : [`${Math.floor(m / 60)} giờ`, m % 60 ? `${m % 60} phút` : ''].filter(Boolean).join(' ')
}
/** «khoảng 6 phút», «chưa tới 1 phút» */
export const aboutMinutes = (sec: number): string => (sec < 50 ? 'chưa tới 1 phút' : `khoảng ${lengthText(Math.max(60, sec))}`)

// ───────── lúc nào ─────────

const two = (n: number): string => String(n).padStart(2, '0')
export const clockText = (at: number): string => `${two(new Date(at).getHours())}:${two(new Date(at).getMinutes())}`

// ───────── câu chữ ─────────

/** tên lượt dựng để người dùng nhận ra: chủ đề của nó, hoặc tên người dùng tự đặt. `styles` = «mẫu của tôi», để nhận ra lượt mang tên mẫu */
export function jobTitle(job: TemplateJob, styles: { id: string; name: string }[] = []): string {
  const t = job.template
  const about = (t.id === 'news' ? t.params.hook.text : t.params.topic).split('\n')[0]
  const plain = (x: string): string => x.replace(/[\\/:*?"<>|\s]+/g, ' ').trim().toLowerCase()
  const name = job.batch?.name ?? job.name
  // tên do app ghép («Kiến thức 3 lỗi khi sấy tóc») thì lấy lại đúng chủ đề
  const style = styles.find((x) => x.id === job.capcut?.style) ?? presetOf(job.capcut?.style)
  const auto = name === templateLabel(t.id) || name === 'Video' || plain(name).includes(plain(about).slice(0, 14)) || Boolean(style && plain(name).startsWith(plain(style.name).slice(0, 40)))
  return auto ? shortTitle(about, 72) || name : job.batch ? `${name}, video ${job.batch.index + 1}` : name
}

/** «Xong lúc 14:26, mất 4 phút.» */
export function doneLine(s: JobState): string {
  if (!s.finishedAt) return ''
  const sec = s.startedAt ? (s.finishedAt - s.startedAt) / 1000 : 0
  return `Xong lúc ${clockText(s.finishedAt)}${sec ? `, mất ${aboutMinutes(sec).replace('khoảng ', '')}` : ''}.`
}

/** những chỗ nên xem lại sau khi dựng: của từng video trước, của cả lượt sau */
export function reviewNotes(s: JobState): string[] {
  const each = s.variants.map((v) => [...(v.error ? [v.error] : []), ...v.warnings])
  const list = [...(each.length > 1 ? noteByVideo(each) : (each[0] ?? [])), ...(s.notes ?? [])]
  return [...new Set(list.map((x) => x.replace(/\s*(?:→|->)\s*/g, ', ').trim()).filter(Boolean))]
}

/** lý do bộ tự bấm ghi lại là một mẩu câu («CapCut không mở được dự án giọng») → câu trọn vẹn */
const whySay = (why: string): string => (/^app /.test(why) ? `A${why.slice(1)}` : `App chưa tự bấm được: ${why}`).replace(/[.\s]*$/, '.')
/** đang cần người dùng làm gì: câu to, vì sao, từng bước (rời chuột thì không có bước nào), `go` = chữ trên nút cho app làm tiếp */
export function needCopy(need: JobNeed): { title: string; body: string; steps: string[]; go?: string } {
  if (need.kind === 'hands') return { title: 'Rời chuột khoảng 20 giây nhé', body: 'App đang tự bấm tạo giọng trong CapCut. Bấm xong app trả lại đúng cửa sổ bạn đang xem.', steps: [] }
  if (need.kind === 'open')
    return {
      title: 'CapCut đang mở một dự án khác',
      body: 'App cần trang chủ CapCut để tạo giọng. Bấm nút dưới đây là app đóng dự án đó (CapCut tự lưu) rồi làm tiếp. Bạn đang sửa dở thì cứ sửa, về trang chủ là app chạy.',
      steps: [],
      go: 'Đóng dự án đó, làm tiếp',
    }
  const some = Boolean(need.have)
  return {
    title: 'App đang chờ bạn tạo giọng',
    body: `${some ? `CapCut mới tạo ${need.have} trên ${need.total} câu.` : need.why ? whySay(need.why) : ''} Có đủ giọng là app dựng tiếp ngay.`.trim(),
    steps: [
      `Trong CapCut, mở dự án «${need.project}».`,
      some ? 'Chọn các dòng chữ chưa có giọng.' : 'Bấm vào một dòng chữ rồi nhấn Ctrl+A.',
      `Chọn «Chuyển văn bản thành lời nói», chọn giọng${need.voice ? ` «${need.voice}»` : ''} rồi bấm tạo.`,
    ],
    ...(need.retry ? { go: 'Cho app bấm lại' } : {}),
  }
}

/** cùng chuyện đó nhưng người xem đang ở xa máy tính: `go` = chữ trên nút cho app làm tiếp. null = không cần ai làm gì */
export function needFar(need: JobNeed): { title: string; body: string; go?: string } | null {
  if (need.kind === 'hands') return null
  if (need.kind === 'open')
    return { title: 'CapCut đang mở một dự án khác', body: 'Bấm nút này là app đóng dự án đó trên máy tính (CapCut tự lưu) rồi tạo giọng. Không bấm thì app tự đóng khi máy tính để yên 1 phút.', go: 'Đóng dự án đó, làm tiếp' }
  const why = need.have ? `CapCut mới tạo ${need.have} trên ${need.total} câu.` : need.why ? whySay(need.why) : ''
  const next = need.retry ? 'Ở xa máy thì bấm nút này để app thử lại.' : `Việc này cần người ngồi ở máy tính: trong CapCut, mở dự án «${need.project}» rồi tạo giọng${need.voice ? ` «${need.voice}»` : ''}.`
  return { title: 'App đang chờ tạo giọng', body: `${why} ${next}`.trim(), ...(need.retry ? { go: 'Cho app bấm lại' } : {}) }
}

/** câu to và câu nhỏ ở đầu màn «đang dựng / cần bạn / dựng xong». `far` = đang xem trên điện thoại */
export function jobHead(s: JobState, now: number, far = false): { title: string; note: string } {
  const n = s.variants.length
  const ok = doneCount(s)
  const some = ok < n ? `${ok} trên ${n} video` : `${n} video`
  switch (s.status) {
    case 'queued':
      return { title: `${n} video đang chờ tới lượt`, note: 'App dựng lần lượt từng lệnh, lượt trước xong là tới lượt này.' }
    case 'running': {
      if (s.need && s.need.kind !== 'hands') return { title: 'Đang dừng ở bước tạo giọng', note: 'Kịch bản và nhạc đã có. Chỉ còn thiếu giọng đọc.' }
      if (s.need) return { title: `Đang dựng ${n} video`, note: 'Kịch bản và nhạc đã có. Đang tạo giọng đọc.' }
      const voice = sizeOfJob(s.job, true).voice
      // app sắp mượn chuột thì nói trước, kẻo người dùng đang gõ dở việc khác
      const hands = stepAt(s) < 2 && voice?.type === 'capcut' && voice.voice
      return {
        title: `Đang dựng ${n} video`,
        note: `${ok ? `Xong ${ok} video, còn` : 'Còn'} ${aboutMinutes(leftSec(s, now))}. ${far ? 'Tắt điện thoại cũng được, máy tính vẫn làm.' : hands ? 'Tới bước tạo giọng, app mượn chuột của bạn khoảng 20 giây.' : 'Bạn cứ dùng máy bình thường.'}`,
      }
    }
    case 'done': {
      const at = far ? ' trên máy tính' : ''
      const left = leftCount(s)
      const fix = `Sửa xong thì bấm «Đưa lại sang CapCut»${at}, không phải dựng lại.`
      const [title, note] = s.variants.some((v) => v.capcut)
        ? left
          ? [`${ok - left} trên ${n} video đã nằm trong CapCut`, `Còn ${left} video chưa sang được, lý do ${far ? 'nằm ở phần nên xem lại' : 'ghi ngay ở video đó'}. ${fix}`]
          : [`${some} đã nằm trong CapCut`, `${far ? 'Trên máy tính, mở' : 'Mở'} CapCut để xem lại rồi xuất.`]
        : left
          ? [`${some} đã dựng, chưa sang CapCut`, `Lý do ${far ? 'nằm ở phần nên xem lại' : 'ghi ngay ở từng video'}. ${fix}`]
          : s.variants.some((v) => v.videoFile)
            ? [`${some} đã xuất xong`, `File nằm trong thư mục xuất${at}.`]
            : [`${some} đã dựng xong`, `Dự án nằm trong thư mục lưu${at}.`]
      return { title, note: `${doneLine(s)} ${note}`.trim() }
    }
    case 'error':
      return { title: 'Chưa dựng được video', note: s.error || s.message }
    default:
      return { title: 'Đã huỷ lượt dựng này', note: ok ? `${ok} video dựng xong trước khi huỷ vẫn còn.` : 'Lệnh vẫn còn, sửa rồi dựng lại lúc nào cũng được.' }
  }
}

/**
 * tít của video thứ `i`: đúng tít đã dựng, rồi tới tít trong kịch bản. Chưa có kịch bản thì câu người dùng viết cho nó, rồi tới chủ đề riêng của
 * nó. Rỗng = chưa biết gì về riêng video này (đừng lấy chủ đề chung kẻo khung nào cũng cùng một tít)
 */
export function videoTitle(s: JobState, i: number): string {
  const x = s.plan?.scripts?.[i % (s.plan.scripts.length || 1)] ?? s.plan?.script
  const made = s.variants[i]?.title || x?.headline || x?.hookTitle
  if (made) return made
  const t = s.job.template
  const one = scriptsIn(s.job) === 1
  if (t.id === 'news') {
    const own = t.params.scripts?.[i]
    const said = own ? own.headline || own.hook : one || i === 0 ? t.params.hook.card.headline || t.params.hook.text : ''
    if (said) return hookHeadline(said)
  } else {
    const own = t.params.scripts?.[i] ?? (one || i === 0 ? t.params : undefined)
    const said = own?.hookTitle || own?.hook || (one ? t.params.topic : '')
    if (said) return shortTitle(said)
  }
  const take = takeOf(t.params.topics?.[i] ?? '', t.id, formOfJob(s.job))
  return take.pick || shortTitle(take.text, 32)
}
