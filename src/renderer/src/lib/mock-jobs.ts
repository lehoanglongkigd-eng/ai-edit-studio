/** Bản xem thử trên trình duyệt (?demo): giả lập job Mẫu nhanh, kho nhạc, kết nối Claude — để thử giao diện */
import type { CapcutStyle } from '@shared/capcut-style'
import type { ControlInfo, MusicLibInfo, StudioApi } from '@shared/ipc'
import { MOODS, type LibTrack, type MusicMood } from '@shared/music-mood'
import { scriptsIn, TemplateJobSchema, type JobState } from '@shared/templates/job'

export function mockTemplateApis(): Pick<StudioApi, 'jobs' | 'musicLib' | 'control' | 'capcut' | 'phone'> {
  const jobs = new Map<string, JobState>()
  const subs = new Set<(s: JobState) => void>()
  const emit = (s: JobState): void => subs.forEach((cb) => cb(structuredClone(s)))
  const tracks: LibTrack[] = MOODS.flatMap((m, i) =>
    Array.from({ length: i % 3 === 2 ? 0 : 2 + (i % 2) }, (_, k) => ({
      path: `/demo/music/${m.id}-${k + 1}.mp3`,
      title: `${m.label} ${k + 1}`,
      durationSec: 95 + 20 * k,
      bpm: 90 + 10 * i,
      mood: m.id,
      scores: Object.fromEntries(MOODS.map((x) => [x.id, x.id === m.id ? 0.8 : 0.1])) as Record<MusicMood, number>,
      source: 'library' as const,
      naturalEnd: k % 2 === 0,
      energy: 0.5,
    })),
  )
  const control: ControlInfo = {
    enabled: true,
    running: false,
    bridgeReady: false,
    claudeDesktop: { configPath: '~/Library/Application Support/Claude/claude_desktop_config.json', installed: false, stale: false },
    claudeCodeCommand: 'claude mcp add nsv-edit -- "/Applications/CUKCUK.app/…" …',
  }
  const lib = (): MusicLibInfo => ({
    tracks,
    byMood: Object.fromEntries(MOODS.map((m) => [m.id, tracks.filter((t) => t.mood === m.id).length])) as Record<MusicMood, number>,
    folders: ['~/Library/Application Support/CUKCUK/library/music'],
    online: true,
    scannedAt: Date.now(),
  })
  let styles: CapcutStyle[] = []
  const phone = { on: false, running: false, links: [], folders: [], tailscale: 'none' as const, bell: { on: false, phones: 0 } }
  return {
    phone: { info: async () => phone, setOn: async () => phone, renew: async () => phone, setFolders: async () => phone, setBell: async () => phone, openTailscale: async () => '' },
    capcut: {
      open: async () => undefined,
      drafts: async () => ['Máy sấy tóc', 'Nồi chiên', 'Bình giữ nhiệt'].map((name, i) => ({ name, durationSec: 34 + i * 9, updatedAt: Date.now() - i * 86_400_000 })),
      styles: async () => styles,
      learn: async (r) => {
        const s: CapcutStyle = { id: `cc_demo${styles.length + 1}`, name: r.name || r.drafts[0], kind: r.kind, from: r.drafts, createdAt: new Date().toISOString(), shotSec: 1.6, transPerMin: 4, transitions: [], music: [], musicVolume: 0.25 }
        styles = [s, ...styles]
        return s
      },
      learnVideo: async (r) => {
        const s: CapcutStyle = { id: `cc_demo${styles.length + 1}`, name: r.name || r.title || 'Video mẫu', kind: r.kind ?? 'knowledge', form: /tóc|son|da\b/i.test(r.title ?? '') ? 'text' : 'voice', sfx: 'few', stickers: false, from: [r.title ?? 'Video mẫu'], ...(r.link ? { link: r.link } : {}), createdAt: new Date().toISOString(), shotSec: 1.2, transPerMin: 6, transitions: [], music: [], musicVolume: 0.2, guide: ['Mở bằng câu hỏi, cắt nhanh'] }
        styles = [s, ...styles]
        return { style: s, usedClaude: true, costUsd: 0.31, warnings: [] }
      },
      removeStyle: async (id) => (styles = styles.filter((x) => x.id !== id)),
      renameStyle: async (id, name) => (styles = styles.map((x) => (x.id === id ? { ...x, name, named: true } : x))),
    },
    jobs: {
      submit: async (input) => {
        const job = TemplateJobSchema.parse(input)
        const id = `job_demo${jobs.size + 1}`
        const s: JobState = {
          id,
          job,
          status: 'running',
          progress: 0,
          stage: 'source',
          message: 'Đang hiểu source…',
          variants: Array.from({ length: job.count }, (_, i) => ({ index: i + 1, status: 'queued', warnings: [] })),
          createdAt: Date.now(),
          startedAt: Date.now(),
          outDir: `~/Movies/CUKCUK/${job.name}`,
        }
        jobs.set(id, s)
        emit(s)
        const t = setInterval(() => {
          const cur = jobs.get(id)
          if (!cur || cur.status !== 'running') return clearInterval(t)
          cur.progress = Math.min(1, cur.progress + 0.07)
          const k = Math.min(cur.variants.length - 1, Math.floor(cur.progress * cur.variants.length))
          cur.variants.forEach((v, i) => (v.status = i < k ? 'done' : i === k ? 'running' : 'queued'))
          cur.stage = cur.progress < 0.2 ? 'source' : 'export'
          cur.message = cur.progress < 0.2 ? 'Đang hiểu source…' : `Xuất video ${k + 1}/${cur.variants.length}: ${Math.round(((cur.progress * cur.variants.length) % 1) * 100)}%`
          if (cur.progress >= 1) {
            cur.status = 'done'
            cur.stage = 'done'
            cur.message = `Xong ${cur.variants.length} video`
            cur.finishedAt = Date.now()
            cur.variants.forEach((v) => {
              v.status = 'done'
              v.videoFile = `${cur.outDir}/${job.name}_v${v.index}.mp4`
              if (job.export.thumbnail?.on) v.thumbnailFile = `${cur.outDir}/${job.name}_v${v.index}_thumb.jpg`
              v.projectFile = `~/Documents/AI Edit Studio/${job.name}/${job.name}_v${v.index}/project.json`
              v.durationSec = job.template.params.durationSec ?? 30
            })
            clearInterval(t)
          }
          emit(cur)
        }, 700)
        return s
      },
      list: async () => [...jobs.values()].reverse(),
      cancel: async (id) => {
        const s = jobs.get(id)
        if (!s || s.status !== 'running') return false
        s.status = 'cancelled'
        s.message = 'Đã huỷ'
        emit(s)
        return true
      },
      remove: async (id) => jobs.delete(id),
      retryVoice: async (id) => {
        const s = jobs.get(id)
        if (s?.need?.kind !== 'voice') return false
        s.need = { ...s.need, kind: 'hands' }
        emit(s)
        return true
      },
      toCapcut: async () => false,
      onEvent: (cb) => {
        subs.add(cb)
        return () => subs.delete(cb)
      },
      readText: async () => 'Chỉ trong một tuần, nhiều vụ cháy nổ bình ga xảy ra liên tiếp khiến người dân lo lắng.',
      readScript: async () => [
        { hook: 'Hàng loạt vụ nổ bình ga khiến người dân TP.HCM hoảng sợ!', narration: 'Chỉ trong một tuần, nhiều vụ cháy nổ xảy ra liên tiếp.' },
        { hook: 'Bếp ga cũ trong nhà bạn có thể là quả bom nổ chậm' },
        { hook: 'Người dân đổ xô đi mua bếp điện sau loạt vụ cháy' },
      ],
      onPreview: () => () => undefined,
      cancelPreview: async () => undefined,
      preview: async (_id, input) => {
        await new Promise((r) => setTimeout(r, 700))
        const job = TemplateJobSchema.parse(input)
        const first = {
          angle: 'Lỗi nhiều người mắc',
          hook: 'Sấy mãi mà tóc vẫn xẹp?',
          hookTitle: 'Tóc xẹp vì sấy sai',
          hookClip: 'a',
          points: [
            { label: 'Bước 1', title: 'Sấy ngược chân tóc', say: 'Cúi đầu, sấy ngược từ gốc cho chân tóc phồng lên.', clipIds: ['a'] },
            { label: 'Bước 2', title: 'Khoá nếp bằng gió mát', say: 'Chuyển sang gió mát mười giây cuối để giữ nếp.', clipIds: [], ...(job.template.id !== 'news' && job.template.params.illustrate !== 'off' ? { image: 'luồng gió mát thổi qua mái tóc bồng' } : {}) },
          ],
          ending: 'Lưu lại để mai thử nhé.',
        }
        const second = {
          angle: 'Hiểu lầm hay gặp',
          hook: 'Sấy càng nóng thì tóc càng nhanh vào nếp?',
          hookTitle: 'Nóng chưa chắc đẹp',
          hookClip: 'b',
          points: [{ label: 'Sự thật', title: 'Nóng quá làm khô tóc', say: 'Giữ máy cách tóc một gang tay và luôn di chuyển.', clipIds: ['b'] }],
          ending: 'Còn bạn hay sấy ở mức nào?',
        }
        return {
          topic: 'máy sấy tóc, tạo kiểu tại nhà',
          clips: [
            { id: 'a', name: 'C0101.MP4', kind: 'video' as const, durationSec: 12.4, what: 'tay cầm máy sấy, sấy từ gốc tóc' },
            { id: 'b', name: 'C0102.MP4', kind: 'video' as const, durationSec: 8.1, what: 'cận cảnh đầu sấy tạo kiểu' },
            { id: 'c', name: 'C0103.MP4', kind: 'video' as const, durationSec: 0.8, what: '', skip: 'quá ngắn' },
          ],
          script: job.template.id === 'news' ? null : first,
          ...(job.template.id !== 'news' && scriptsIn(job) > 1 ? { scripts: [first, second].map((x, i) => ({ ...x, ...(job.template.params.topics?.[i] ? { topic: job.template.params.topics[i] } : {}) })) } : {}),
          sec: 24,
          costUsd: 0.04,
          warnings: [],
        }
      },
      steady: async () => null,
      filterSource: async (folders) => {
        await new Promise((r) => setTimeout(r, 600))
        const f = folders[0] ?? '/source'
        return [
          { path: `${f}/canh-1.mp4`, name: 'canh-1.mp4', kind: 'video', durationSec: 12.4, keep: true, why: '' },
          { path: `${f}/canh-2.mp4`, name: 'canh-2.mp4', kind: 'video', durationSec: 8.1, keep: true, why: '', note: 'có logo TikTok / mạng xã hội — video tải về, cân nhắc bản quyền' },
          { path: `${f}/canh-2b.mp4`, name: 'canh-2b.mp4', kind: 'video', durationSec: 7.9, keep: false, why: 'gần giống «canh-2.mp4» (cảnh quay lại) — giữ bản tốt hơn' },
          { path: `${f}/toi.mp4`, name: 'toi.mp4', kind: 'video', durationSec: 5.2, keep: false, why: 'tối quá, gần như không thấy hình' },
          { path: `${f}/video-da-dung.mp4`, name: 'video-da-dung.mp4', kind: 'video', durationSec: 34, keep: false, why: 'video đã dựng sẵn (có phụ đề / chữ cháy trên hình)' },
          { path: `${f}/anh-san-pham.jpg`, name: 'anh-san-pham.jpg', kind: 'image', durationSec: 0, keep: true, why: '' },
        ]
      },
      scanSource: async (folder) => ({
        folder,
        files: [
          { name: 'canh-1.mp4', kind: 'video', durationSec: 12.4, width: 1080, height: 1920 },
          { name: 'canh-2.mp4', kind: 'video', durationSec: 8.1, width: 1920, height: 1080 },
          { name: 'anh-san-pham.jpg', kind: 'image', width: 1200, height: 1200 },
        ],
        totals: { video: 2, image: 1, audio: 0, durationSec: 20.5 },
        warnings: [],
      }),
    },
    musicLib: {
      list: async () => lib(),
      setMood: async (path, mood) => {
        const t = tracks.find((x) => x.path === path)
        if (t && mood) Object.assign(t, { mood, manual: true })
      },
      save: async (paths) => ({ saved: [], known: paths }),
      remove: async () => false,
    },
    control: {
      info: async () => control,
      setEnabled: async (on) => Object.assign(control, { enabled: on }),
      installClaudeDesktop: async () => ({ ok: false, message: 'Chỉ có trong ứng dụng desktop.' }),
      uninstallClaudeDesktop: async () => ({ ok: false, message: 'Chỉ có trong ứng dụng desktop.' }),
    },
  }
}
