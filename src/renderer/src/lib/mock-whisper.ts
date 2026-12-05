/**
 * Bản xem thử trên trình duyệt (?demo): giả lập nút «Tự cài nhận lời nói» — tải chương trình rồi model có tiến độ, huỷ được,
 * xong thì bật whisper.cpp trong Cài đặt giả. `?demo&whisperfail=vcredist` giả lỗi thiếu bộ Visual C++.
 */
import type { StudioApi, WhisperInstallEvent, WhisperPlan } from '@shared/ipc'
import type { PublicSettings } from '@shared/schema/settings'

type WhisperApi = Pick<StudioApi['ai'], 'whisperStatus' | 'installWhisper' | 'cancelWhisperInstall' | 'onWhisperInstall' | 'openVcRedist'>

export function mockWhisperApis(settings: PublicSettings): WhisperApi {
  const subs = new Set<(e: WhisperInstallEvent) => void>()
  let last: WhisperInstallEvent = { state: 'idle' }
  let running: Promise<WhisperInstallEvent> | null = null
  let cancelled = false
  let modelDone = 0
  const fail = new URLSearchParams(location.search).get('whisperfail')
  const MODEL = 874
  const send = (e: WhisperInstallEvent): WhisperInstallEvent => {
    last = e
    subs.forEach((cb) => cb(e))
    return e
  }
  const installed = (): boolean => settings.providers.asr.type === 'whisper-cpp' && !!settings.providers.asr.binaryPath
  const plan = (): WhisperPlan =>
    installed()
      ? { binary: { status: 'found', path: 'C:\\demo\\whisper-cli.exe' }, model: { status: 'found', path: 'C:\\demo\\ggml-large-v3-turbo-q8_0.bin' }, downloadMB: 0, build: 'b5907' }
      : { binary: { status: 'download', mb: 9 }, model: { status: 'download', name: 'ggml-large-v3-turbo-q8_0.bin', mb: MODEL, doneMB: modelDone }, downloadMB: 9 + MODEL - modelDone, build: 'b5907' }
  const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

  const run = async (): Promise<WhisperInstallEvent> => {
    cancelled = false
    send({ state: 'running', step: 'plan' })
    await wait(300)
    for (let got = 0; got <= 9; got += 3) {
      send({ state: 'running', step: 'binary', received: got * 2 ** 20, total: 9 * 2 ** 20, bytesPerSec: 6 * 2 ** 20 })
      await wait(200)
    }
    send({ state: 'running', step: 'check' })
    await wait(400)
    if (fail === 'vcredist') return send(err('Windows thiếu bộ thư viện Microsoft Visual C++ (whisper.cpp cần). Bấm «Tải bộ VC++», chạy file vừa tải (khoảng 1 phút), rồi bấm Thử lại.', 'vcredist'))
    for (; modelDone < MODEL; modelDone = Math.min(MODEL, modelDone + 37)) {
      if (cancelled) return send(err('Đã huỷ — bấm lại để tải tiếp phần còn lại.', 'cancel'))
      send({ state: 'running', step: 'model', received: modelDone * 2 ** 20, total: MODEL * 2 ** 20, bytesPerSec: 7.4 * 2 ** 20 })
      await wait(200)
    }
    send({ state: 'running', step: 'save' })
    await wait(200)
    settings.providers.asr = { type: 'whisper-cpp', binaryPath: 'C:\\demo\\whisper-cli.exe', modelPath: 'C:\\demo\\ggml-large-v3-turbo-q8_0.bin', language: 'vi' }
    return send({ state: 'done', binaryPath: settings.providers.asr.binaryPath, modelPath: settings.providers.asr.modelPath })
  }
  const err = (message: string, code: string): WhisperInstallEvent => ({ state: 'error', message, code })

  return {
    whisperStatus: async () => ({ plan: plan(), progress: last }),
    installWhisper: () => (running ??= run().finally(() => (running = null))),
    cancelWhisperInstall: async () => void (cancelled = true),
    onWhisperInstall: (cb) => {
      subs.add(cb)
      return () => subs.delete(cb)
    },
    openVcRedist: async () => undefined,
  }
}
