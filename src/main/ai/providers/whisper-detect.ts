/**
 * Tìm whisper.cpp đã cài trên máy (Homebrew, PATH, thư mục model thường gặp) — để người dùng
 * bật nhận dạng giọng nói bằng một nút bấm thay vì phải tự gõ đường dẫn.
 */
import { existsSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

export interface WhisperCppFound {
  binaryPath: string
  modelPath: string
}

const BIN_NAMES = process.platform === 'win32' ? ['whisper-cli.exe', 'whisper-cpp.exe', 'whisper.exe'] : ['whisper-cli', 'whisper-cpp']

let home: string | null = null
/** thư mục app tự cài whisper.cpp (bin/ + models/ — nút «Tự cài nhận lời nói») → tìm ở đây trước */
export function setWhisperHome(dir: string | null): void {
  home = dir
}

/** Ưu tiên model chính xác mà vẫn nhanh cho tiếng Việt */
const MODEL_RANK = ['large-v3-turbo', 'large-v3', 'large-v2', 'large', 'medium', 'small', 'base', 'tiny']

function binDirs(): string[] {
  const env = (process.env.PATH ?? '').split(delimiter).filter(Boolean)
  // app mở từ Finder/Dock không có PATH của shell → thêm các thư mục cài đặt thường gặp
  const extra = process.platform === 'win32' ? [] : ['/opt/homebrew/bin', '/usr/local/bin', join(homedir(), '.local', 'bin'), join(homedir(), 'whisper.cpp', 'build', 'bin')]
  return [...new Set([...(home ? [join(home, 'bin')] : []), ...extra, ...env])]
}

function modelDirs(): string[] {
  const h = homedir()
  return [
    ...(home ? [join(home, 'models')] : []),
    join(h, '.cache', 'whisper.cpp'),
    join(h, '.cache', 'whisper'),
    join(h, 'whisper.cpp', 'models'),
    join(h, 'models'),
    join(h, 'Library', 'Application Support', 'whisper.cpp'),
    '/opt/homebrew/share/whisper-cpp',
    '/opt/homebrew/share/whisper.cpp/models',
    '/usr/local/share/whisper-cpp',
  ]
}

const isFile = (p: string): boolean => {
  try {
    return statSync(p).isFile()
  } catch {
    return false
  }
}

export function findWhisperBinary(dirs = binDirs()): string | null {
  for (const d of dirs) for (const n of BIN_NAMES) if (isFile(join(d, n))) return join(d, n)
  return null
}

/** Chọn model tốt nhất trong danh sách tên file ggml-*.bin (bỏ model VAD/kiểm thử) */
export function pickWhisperModel(names: string[]): string | null {
  const ok = names.filter((n) => /^ggml-.+\.bin$/i.test(n) && !/(silero|vad|for-tests|encoder)/i.test(n))
  const rank = (n: string): number => {
    const i = MODEL_RANK.findIndex((m) => n.toLowerCase().includes(`-${m}`))
    // bản lượng tử hoá (q5/q8) xếp sau bản gốc cùng cỡ
    return (i < 0 ? MODEL_RANK.length : i) * 2 + (/-q\d/i.test(n) ? 1 : 0)
  }
  return ok.sort((a, b) => rank(a) - rank(b))[0] ?? null
}

export function findWhisperModel(dirs = modelDirs()): string | null {
  for (const d of dirs) {
    if (!existsSync(d)) continue
    let names: string[] = []
    try {
      names = readdirSync(d)
    } catch {
      continue
    }
    const best = pickWhisperModel(names.filter((n) => isFile(join(d, n))))
    if (best) return join(d, best)
  }
  return null
}

export function detectWhisperCpp(): WhisperCppFound | null {
  const binaryPath = findWhisperBinary()
  const modelPath = binaryPath ? findWhisperModel() : null
  return binaryPath && modelPath ? { binaryPath, modelPath } : null
}
