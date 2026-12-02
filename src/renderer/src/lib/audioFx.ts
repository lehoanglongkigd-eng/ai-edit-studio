/**
 * Preview hiệu ứng âm thanh: xin main "nướng" file nguồn qua bộ lọc của hiệu ứng (cùng chuỗi với lúc xuất),
 * trong lúc chờ thì Player phát tiếng gốc.
 */
import { audioFxDef } from '@shared/audiofx'
import { mediaUrl } from '@shared/ipc'
import type { AudioFxType } from '@shared/schema/project'
import { api, cleanError, isDesktop } from '../api'
import { editor } from '../store/editor'

const baked = new Map<string, string | 'pending' | 'error'>()

/** URL file đã áp hiệu ứng nếu sẵn sàng; chưa có thì bắt đầu tạo và trả null */
export function fxSource(path: string, fx: AudioFxType | undefined): string | null {
  if (!fx || fx === 'none' || !isDesktop || /^(data:|https?:|blob:)/.test(path)) return null
  const key = `${path}|${fx}`
  const v = baked.get(key)
  if (v === 'pending' || v === 'error') return null
  if (v) return v
  baked.set(key, 'pending')
  api.media.audioFx(path, fx).then(
    (out) => baked.set(key, mediaUrl(out)),
    (e) => {
      baked.set(key, 'error')
      editor().notify(`Không áp được hiệu ứng "${audioFxDef(fx)?.label ?? fx}": ${cleanError(e)}`, 'error')
    },
  )
  return null
}
