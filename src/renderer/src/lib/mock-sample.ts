/**
 * Bản xem thử trên trình duyệt (?demo): giả lập «Edit theo mẫu» — chạy đủ các bước có tiến độ, huỷ được,
 * trả về một mẫu giả (phông, hiệu ứng chữ, nhạc, SFX, chuyển cảnh, màu) để thử màn xem lại. Không gọi Claude thật.
 */
import type { SampleAssetProgress, SampleLinkProgress, SampleProgress, StudioApi } from '@shared/ipc'
import type { SampleProfile } from '@shared/schema/sample'
import type { EditingStyle } from '@shared/schema/style'

type SampleApi = Pick<
  StudioApi['ai'],
  'analyzeSample' | 'cancelSample' | 'onSampleProgress' | 'fetchSampleAssets' | 'onSampleAssetProgress' | 'gallery' | 'sampleLinkStatus' | 'fetchSampleLink' | 'onSampleLinkProgress' | 'discardSampleLinks'
>

export function mockSampleApis(getStyles: () => EditingStyle[]): SampleApi {
  const subs = new Set<(p: SampleProgress) => void>()
  const assetSubs = new Set<(p: SampleAssetProgress) => void>()
  const linkSubs = new Set<(p: SampleLinkProgress) => void>()
  let ytdlp = false
  const cancelled = new Set<string>()
  const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  return {
    analyzeSample: async (req) => {
      const say = (step: SampleProgress['step'], progress: number, message: string): void => subs.forEach((cb) => cb({ runId: req.runId, step, progress, message }))
      const check = (): void => {
        if (cancelled.delete(req.runId)) throw new Error('Đã huỷ')
      }
      const files = req.files.slice(0, 5)
      const prompt = req.prompt?.trim() ?? ''
      if (!files.length && !prompt) throw new Error('Thêm ít nhất một clip mẫu hoặc gõ câu lệnh mô tả kiểu edit.')
      for (const [i, f] of files.entries()) {
        const name = f.title || (f.path.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') ?? 'clip')
        const steps: [SampleProgress['step'], string][] = [
          ['probe', `Đọc clip ${i + 1}/${files.length}: ${name}`],
          ['cuts', `Đo nhịp cắt, chuyển cảnh: ${name}`],
          ['color', `Đo tông màu: ${name}`],
          ['audio', `Nghe nhạc, lời nói: ${name}`],
        ]
        for (const [k, [step, msg]] of steps.entries()) {
          say(step, (i + k / 4) / files.length, msg)
          await wait(350)
          check()
        }
      }
      say('claude', 0, files.length ? `Claude đang xem ${files.length} clip mẫu (phông, chữ, hiệu ứng, nhạc)…` : 'Claude đang đọc câu lệnh…')
      await wait(1200)
      check()
      say('build', 0.95, 'Ghép thành mẫu…')
      await wait(300)
      const styles = getStyles()
      const base = styles.find((s) => s.id === req.baseStyleId) ?? styles[0]
      const name = req.name?.trim() || files[0]?.title || files[0]?.path.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') || promptName(prompt) || 'Mẫu mới'
      const style = demoSampleStyle(base, name, files.map((f) => ({ path: f.path, own: Boolean(f.own), link: f.link, title: f.title })), prompt)
      say('done', 1, 'Xong')
      return {
        style,
        changes: [
          'Nhịp cắt: trung bình 1,4 giây / cảnh (hook 0,8 giây)',
          'Phụ đề: Bungee 72px vàng viền đen, 2–4 chữ mỗi lần, nảy vào 0,15 giây, tô từ theo lời',
          'Tít: Be Vietnam Pro đậm, hộp đỏ bo góc, trượt lên 0,3 giây',
          'Chuyển cảnh: 70% cắt cứng · 20% loé trắng 0,12 giây · 10% zoom 0,25 giây',
          'Nhạc: 128 BPM, sôi động, 82% điểm cắt trúng nhịp, nhạc thấp hơn giọng 12 dB',
          'SFX: whoosh trước mỗi lần cắt (mỗi 2 lần), pop khi tít hiện, ding khi có số / giá',
          'Màu: ấm, tương phản cao',
        ],
        usedClaude: true,
        costUsd: 0.21 * Math.max(1, files.length),
        warnings: ['Bản xem thử trên trình duyệt — kết quả giả, chưa xem clip thật.'],
      }
    },
    cancelSample: async (runId) => {
      cancelled.add(runId)
    },
    onSampleProgress: (cb) => {
      subs.add(cb)
      return () => subs.delete(cb)
    },
    // giả lập tải: phông OK, SFX OK, nhạc OK (bài giả) — không tải gì thật
    fetchSampleAssets: async (req) => {
      const out = structuredClone(req.style)
      const sm = out.sample
      const warnings: string[] = []
      if (!sm) return { style: out, warnings }
      for (const a of sm.assets) {
        if (!req.keys.includes(a.key) || a.status === 'downloaded') continue
        if (cancelled.delete(req.runId)) throw new Error('Đã huỷ')
        assetSubs.forEach((cb) => cb({ runId: req.runId, key: a.key, state: 'start', message: `Đang tải ${a.name}…` }))
        await wait(a.kind === 'music' ? 1400 : 600)
        if (cancelled.delete(req.runId)) throw new Error('Đã huỷ')
        if (a.kind === 'music' && sm.music) {
          sm.music.track = { path: '/demo/music/openverse/sunny-run.mp3', title: 'Sunny Run (demo)', license: 'CC BY', attribution: '"Sunny Run" by Demo Artist, CC BY 4.0' }
          sm.music.choice = 'match-free'
          a.name = `Nhạc: ${sm.music.track.title}`
          a.license = 'CC BY'
        } else if (a.kind === 'sfx') {
          const q = a.key.replace(/^sfx:/, '')
          for (const r of sm.sfx?.rules ?? []) if (r.sfx.kind === 'openverse' && r.sfx.query === q) r.sfx = { ...r.sfx, id: 'demo-' + q, path: `/demo/sfx/${q}.wav`, license: 'CC0' }
          a.license = 'CC0'
        } else if (a.kind === 'font') {
          for (const t of sm.texts) {
            if (t.font.googleFamily !== a.name) continue
            const css = `'${a.name}', ${t.style.fontFamily}`
            t.font = { ...t.font, source: 'google', family: css }
            t.style = { ...t.style, fontFamily: css }
            if (t.role === 'subtitle') out.text.subtitles.style.fontFamily = css
            if (t.role === 'title') out.text.titles.style.fontFamily = css
          }
        }
        a.status = 'downloaded'
        assetSubs.forEach((cb) => cb({ runId: req.runId, key: a.key, state: 'done', message: `Đã tải ${a.name}` }))
      }
      return { style: out, warnings }
    },
    onSampleAssetProgress: (cb) => {
      assetSubs.add(cb)
      return () => assetSubs.delete(cb)
    },
    // giả lập link TikTok / YouTube: «cài» công cụ một lần rồi «tải» (không gọi mạng)
    sampleLinkStatus: async () => ({ installed: ytdlp, supported: true, sizeMB: 36 }),
    fetchSampleLink: async (req) => {
      const say = (stage: SampleLinkProgress['stage'], progress: number, message: string): void => linkSubs.forEach((cb) => cb({ runId: req.runId, stage, progress, message }))
      const m = /^(?:https?:\/\/)?(?:www\.|m\.|vm\.|vt\.)?(tiktok\.com|youtube\.com|youtu\.be|capcut\.com)\/\S+$/i.exec(req.url.trim())
      if (!m) throw new Error('Chỉ nhận link TikTok hoặc YouTube (vd https://www.tiktok.com/@kenh/video/…).')
      if (!ytdlp && !/capcut/i.test(m[1])) {
        if (!req.install) throw new Error('Cần cài công cụ tải video trước.')
        for (let i = 1; i <= 5; i++) {
          if (cancelled.delete(req.runId)) throw new Error('Đã huỷ')
          say('install', i / 5, `Cài công cụ tải video (${Math.round((36 * i) / 5)}/36 MB)…`)
          await wait(250)
        }
        ytdlp = true
      }
      const site = /tiktok/i.test(m[1]) ? 'TikTok' : /capcut/i.test(m[1]) ? 'CapCut' : 'YouTube'
      for (let i = 0; i <= 10; i++) {
        if (cancelled.delete(req.runId)) throw new Error('Đã huỷ')
        say('download', i / 10, `Đang tải video… ${i * 10}%`)
        await wait(150)
      }
      const id = Math.abs([...req.url].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)).toString(36)
      return { path: `/demo/samples/links/${site.toLowerCase()}-${id}.mp4`, title: `Clip ${site} (demo)`, durationSec: 24, url: req.url.trim() }
    },
    onSampleLinkProgress: (cb) => {
      linkSubs.add(cb)
      return () => linkSubs.delete(cb)
    },
    discardSampleLinks: async () => undefined,
    gallery: async (q) => {
      await wait(400)
      return Array.from({ length: 18 }, (_, i) => ({ id: `${q.site}_${q.theme}_${i}`, site: q.site, title: `${q.words || q.theme} ${i + 1}`, uses: 1_300_000 / (i + 1), sec: q.site === 'capcut' ? 9 + i : 0, clips: q.site === 'capcut' ? 4 + (i % 7) : 0, cover: '', link: `https://www.${q.site}.com/template-detail/demo/${i}` }))
    },
  }
}

/** tên mẫu từ câu lệnh: vế đầu (trước dấu : , . xuống dòng) */
const promptName = (p: string): string => p.split(/[:.,\n]/)[0].trim().slice(0, 40)

function demoSampleStyle(base: EditingStyle, name: string, files: { path: string; own: boolean; link?: string; title?: string }[], prompt: string): EditingStyle {
  const s = structuredClone(base)
  const now = new Date().toISOString()
  const sub = {
    ...s.text.subtitles.style,
    fontFamily: 'Bungee',
    fontSize: 72,
    fontWeight: 400,
    color: '#FFE14D',
    uppercase: true,
    stroke: { color: '#000000', width: 8 },
    highlight: { color: '#FF3B30' },
  }
  // 0.9: box tin tức (nền trắng, viền đen dày, bóng đỏ lệch, chữ đỏ viền trắng) + nhãn «CHẤN ĐỘNG»
  const title = {
    ...s.text.titles.style,
    fontFamily: 'Be Vietnam Pro',
    fontSize: 84,
    fontWeight: 900,
    color: '#E3121B',
    uppercase: true,
    maxWidth: 0.74,
    stroke: { color: '#FFFFFF', width: 3 },
    background: { color: '#FFFFFF', padding: 30, radius: 26, border: { color: '#111111', width: 8 }, shadow: { color: '#E3121B', blur: 0, offsetX: 14, offsetY: 14 } },
  }
  const kicker = { ...title, fontSize: 46, stroke: undefined, background: { color: '#FFFFFF', padding: 12, radius: 14, border: { color: '#111111', width: 5 }, shadow: { color: '#E3121B', blur: 0, offsetX: 7, offsetY: 7 } } }
  const sample: SampleProfile = {
    v: 1,
    createdAt: now,
    prompt: prompt || undefined,
    summary: 'Kiểu review TikTok nhịp nhanh: phụ đề vàng to viền đen nảy theo lời, tít hộp đỏ, loé trắng khi chuyển ý, whoosh mỗi cú cắt, nhạc điện tử 128 BPM.',
    sources: [
      ...files.map((f) =>
        f.link
          ? { kind: 'link' as const, ref: f.link, name: f.title ?? 'Clip từ link', durationSec: 24, own: f.own, ...(f.own ? { file: f.path } : {}) }
          : { kind: 'file' as const, ref: f.path, name: f.path.split(/[\\/]/).pop() ?? 'clip', durationSec: 42.5, own: f.own },
      ),
      ...(prompt ? [{ kind: 'prompt' as const, ref: prompt, name: 'Câu lệnh', durationSec: 0, own: true }] : []),
    ],
    texts: [
      {
        role: 'subtitle',
        font: { seen: 'Bungee Inline', family: 'Bungee', source: 'google', googleFamily: 'Bungee Inline' },
        style: sub,
        position: 'middle',
        animIn: 'pop',
        animInSec: 0.15,
        animOut: 'none',
        animOutSec: 0,
        wordsPerChunk: { min: 2, max: 4 },
        highlight: 'karaoke',
        note: 'Chữ in hoa, vàng, viền đen dày, từ đang đọc chuyển đỏ',
      },
      {
        role: 'title',
        font: { seen: 'SVN-Gilroy Heavy', family: 'Be Vietnam Pro', source: 'missing' },
        style: title,
        position: 'top',
        animIn: 'slide-up',
        animInSec: 0.3,
        animOut: 'fade',
        animOutSec: 0.2,
        highlight: 'none',
        holdSec: 2.5,
        note: 'Box tin tức trắng viền đen, bóng đỏ lệch; phông trả phí (SVN-Gilroy) → dùng Be Vietnam Pro gần nhất',
        layout: { x: 0.5, y: 0.45, maxWidth: 0.74, align: 'center' },
        timing: 'video',
        lines: 3,
        wordsPerLine: 5,
        example: 'Sự thật phía sau vụ việc',
        kicker: { text: 'CHẤN ĐỘNG', style: kicker },
      },
    ],
    music: { present: true, bpm: 128, energy: 0.82, brightness: 0.66, mood: 'happy', query: 'upbeat electronic pop energetic', dropSec: 8.4, cutsOnBeat: 0.82, underVoiceDb: 12, choice: 'match-free' },
    sfx: {
      perMinute: 38,
      rules: [
        { trigger: 'cut', sfx: { kind: 'builtin', id: 'whoosh', name: 'Whoosh' }, offsetSec: -0.15, every: 2, gainDb: -4, label: 'whoosh trước mỗi 2 lần cắt', enabled: true },
        { trigger: 'title-in', sfx: { kind: 'builtin', id: 'pop', name: 'Pop' }, offsetSec: 0, every: 1, gainDb: -4, label: 'pop khi tít hiện', enabled: true },
        { trigger: 'number', sfx: { kind: 'builtin', id: 'ding', name: 'Ding' }, offsetSec: 0, every: 1, gainDb: -6, label: 'ding khi có số / giá', enabled: true },
        { trigger: 'before-drop', sfx: { kind: 'openverse', id: '', name: 'riser', query: 'riser', fallbackId: 'riser' }, offsetSec: -2, every: 1, gainDb: -6, label: 'riser trước đoạn bùng nổ', enabled: true },
      ],
    },
    pacing: { medianShotSec: 1.4, shotCount: 30, hookShotSec: 0.8 },
    transitions: [
      { type: 'none', durationSec: 0, share: 0.7 },
      { type: 'flash', durationSec: 0.12, share: 0.2 },
      { type: 'zoom-in', durationSec: 0.25, share: 0.1 },
    ],
    zoom: { punchIn: true, slowZoom: false, shake: true },
    color: { stats: { r: 0.52, g: 0.47, b: 0.41, luma: 0.48, contrast: 0.24, chroma: 0.11, n: 8 }, look: 'warm' },
    loudnessLufs: -13.5,
    speechRatio: 0.6,
    assets: [
      { kind: 'font', key: 'font:Bungee Inline', name: 'Bungee Inline', source: 'Google Fonts', sizeMB: 0.1, license: 'OFL', status: 'needed' },
      { kind: 'sfx', key: 'sfx:riser', name: 'SFX «riser»', source: 'Freesound (Openverse)', sizeMB: 0.3, license: 'CC0 / CC BY', status: 'needed' },
      { kind: 'music', key: 'music:match-free', name: 'Nhạc miễn phí giống mẫu (128 BPM, sôi động)', source: 'Openverse', sizeMB: 6, license: 'CC0 / CC BY', status: 'needed' },
    ],
    costUsd: 0.21 * Math.max(1, files.length),
  }
  return {
    ...s,
    id: `style_sample_${Date.now().toString(36)}`,
    name: `Mẫu: ${name}`.slice(0, 60),
    description: sample.summary,
    builtIn: false,
    updatedAt: now,
    pacing: { ...s.pacing, avgShotSec: 1.4, minShotSec: Math.min(s.pacing.minShotSec, 0.6) },
    text: {
      subtitles: { ...s.text.subtitles, enabled: true, position: 'middle', style: sub, animation: 'pop', wordsPerChunk: { min: 2, max: 4 } },
      titles: { ...s.text.titles, style: title, animation: 'slide-up', durationSec: 2.5 },
    },
    sample,
  }
}
