/** (0.17) HỌC MỘT CLIP MẪU ngay trên màn chính: tải (nếu là link), xem, rồi lưu thành mẫu. Đang học vẫn soạn lệnh bình thường */
import { useEffect, useRef, useState } from 'react'
import { isLearnLink, linkIn, type CapcutStyle } from '@shared/capcut-style'
import { CAPCUT_LINK } from '@shared/gallery'
import { api, cleanError } from '../../api'

export const CLIP_EXTS = ['mp4', 'mov', 'm4v', 'webm', 'mkv']
type Clip = { path: string; title: string; link?: string }
const nameOf = (path: string): string => (path.split(/[\\/]/).pop() ?? path).replace(/\.[^.]+$/, '')

export function useLearn(onLearned: (s: CapcutStyle) => void) {
  const [prog, setProg] = useState<{ message: string; progress: number } | null>(null)
  const [error, setError] = useState('')
  /** chưa có công cụ tải video: nặng mấy MB, và link đang chờ */
  const [install, setInstall] = useState<{ mb: number; url: string } | null>(null)
  const [done, setDone] = useState<{ style: CapcutStyle; notes: string[] } | null>(null)
  const run = useRef<string | null>(null)
  /** clip vừa tải từ link mà học lỗi: thử lại thì khỏi tải lần nữa */
  const kept = useRef<Clip | null>(null)
  const temp = useRef<string[]>([])
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    const off = [
      api.ai.onSampleLinkProgress((p) => p.runId === run.current && setProg({ message: p.message, progress: p.progress * 0.3 })),
      api.ai.onSampleProgress((p) => p.runId === run.current && setProg({ message: p.message, progress: 0.3 + p.progress * 0.7 })),
    ]
    return () => {
      alive.current = false
      off.forEach((f) => f())
      if (run.current) void api.ai.cancelSample(run.current)
      if (temp.current.length) void api.ai.discardSampleLinks(temp.current)
    }
  }, [])

  const start = async (from: { url: string; agreed?: boolean } | { path: string }): Promise<boolean> => {
    if (run.current) return false
    const id = `learn_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
    run.current = id
    setError('')
    setInstall(null)
    setDone(null)
    try {
      let clip: Clip
      if ('path' in from) clip = { path: from.path, title: nameOf(from.path) }
      else if (kept.current?.link === from.url) clip = kept.current
      else {
        // mẫu trên trang CapCut tải thẳng, không cần công cụ tải video
        if (!from.agreed && !CAPCUT_LINK.test(from.url)) {
          const st = await api.ai.sampleLinkStatus()
          if (!st.supported) throw new Error('Máy này chưa tải được video từ link. Tải video về máy rồi thả vào đây.')
          if (!st.installed) return (setInstall({ mb: st.sizeMB, url: from.url }), false)
        }
        setProg({ message: 'Đang tải video', progress: 0 })
        const r = await api.ai.fetchSampleLink({ runId: id, url: from.url, install: Boolean(from.agreed) })
        temp.current.push(r.path)
        clip = { path: r.path, title: r.title, link: from.url }
        kept.current = clip
      }
      if (run.current !== id) return false
      setProg({ message: 'Đang xem video', progress: 0.3 })
      const r = await api.capcut.learnVideo({ runId: id, path: clip.path, title: clip.title, ...(clip.link ? { link: clip.link } : {}), name: '' })
      if (!alive.current || run.current !== id) return false
      kept.current = null
      setDone({ style: r.style, notes: r.usedClaude ? r.warnings : ['Chưa kết nối Claude nên mới học được nhịp cắt và độ to nhạc.'] })
      onLearned(r.style)
      return true
    } catch (e) {
      const msg = cleanError(e)
      if (alive.current && run.current === id && !/huỷ|abort/i.test(msg)) setError(msg)
      return false
    } finally {
      if (run.current === id) run.current = null
      if (alive.current && !run.current) setProg(null)
    }
  }

  return {
    prog,
    error,
    install,
    done,
    isLink: (s: string): boolean => isLearnLink(linkIn(s)),
    fromLink: (url: string, agreed = false): Promise<boolean> => start({ url: linkIn(url), agreed }),
    fromFile: (path: string): Promise<boolean> => start({ path }),
    pickFile: async (): Promise<void> => {
      const [path] = await api.dialog.openFiles({ title: 'Chọn clip mẫu', filters: [{ name: 'Video', extensions: CLIP_EXTS }] })
      if (path) await start({ path })
    },
    stop: (): void => {
      if (run.current) void api.ai.cancelSample(run.current)
      run.current = null
      setProg(null)
    },
    clear: (): void => {
      setError('')
      setInstall(null)
      setDone(null)
    },
  }
}
