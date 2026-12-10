/** Bản xem thử trên trình duyệt (?demo): giả lập job Mẫu nhanh, kho nhạc, kết nối Claude — để thử giao diện */
import type { ControlInfo, MusicLibInfo, StudioApi } from '@shared/ipc'
import { MOODS, type LibTrack, type MusicMood } from '@shared/music-mood'
import { TemplateJobSchema, type JobState } from '@shared/templates/job'

export function mockTemplateApis(): Pick<StudioApi, 'jobs' | 'musicLib' | 'control'> {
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
    claudeCodeCommand: 'claude mcp add nsv-edit -- "/Applications/NSV Edit.app/…" …',
  }
  const lib = (): MusicLibInfo => ({
    tracks,
    byMood: Object.fromEntries(MOODS.map((m) => [m.id, tracks.filter((t) => t.mood === m.id).length])) as Record<MusicMood, number>,
    folders: ['~/Library/Application Support/NSV Edit/library/music'],
    online: true,
    scannedAt: Date.now(),
  })
  return {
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
          outDir: `~/Movies/NSV Edit/${job.name}`,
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
          cur.message = cur.progress < 0.2 ? 'Đang hiểu source…' : `Xuất bản ${k + 1}/${cur.variants.length}: ${Math.round(((cur.progress * cur.variants.length) % 1) * 100)}%`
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
