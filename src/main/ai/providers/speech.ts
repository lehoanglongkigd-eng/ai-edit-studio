/**
 * ASR (nhận dạng lời nói → mốc từng từ) & TTS (tạo voice).
 *  ASR: whisper.cpp (LOCAL, chạy offline) | API tương thích OpenAI /audio/transcriptions
 *       (OpenAI Whisper, hoặc server local như speaches/faster-whisper-server)
 *  TTS: giọng có sẵn của hệ điều hành (macOS `say`, Windows SAPI — offline, miễn phí)
 *       | API tương thích OpenAI /audio/speech (OpenAI, Kokoro-FastAPI, openedai-speech…)
 */
import { execFile, spawn } from 'node:child_process'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { tmpdir } from 'node:os'
import { runFfmpegCapture, type FfmpegBins } from '../../media/ffmpeg'
import type { AsrWord } from '../align'
import { fetchBytes, fetchJson, trimSlash, type AsrClient, type TtsClient, type TtsResult } from './types'

function run(cmd: string, args: string[], opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { windowsHide: true })
    let out = ''
    let err = ''
    const timer = setTimeout(() => child.kill('SIGKILL'), opts.timeoutMs ?? 600_000)
    child.stdout.on('data', (d: Buffer) => (out += d.toString()))
    child.stderr.on('data', (d: Buffer) => (err += d.toString()))
    opts.signal?.addEventListener('abort', () => child.kill('SIGKILL'), { once: true })
    child.on('error', reject)
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve(out)
      else reject(new Error(`${basename(cmd)} lỗi (${code}): ${err.slice(-600)}`))
    })
  })
}

// ---------------- ASR ----------------

interface VerboseTranscription {
  text?: string
  words?: { word?: string; text?: string; start: number; end: number }[]
  segments?: { text: string; start: number; end: number }[]
}

export function openAiCompatibleAsr(cfg: { baseUrl: string; model: string; language: string }, apiKey: string | null): AsrClient {
  return {
    id: `openai-compatible-asr:${cfg.model}`,
    async transcribe(audioPath, { language, signal }) {
      const form = new FormData()
      const bytes = await readFile(audioPath)
      form.append('file', new Blob([bytes]), basename(audioPath))
      form.append('model', cfg.model)
      form.append('response_format', 'verbose_json')
      form.append('timestamp_granularities[]', 'word')
      form.append('timestamp_granularities[]', 'segment')
      if (language || cfg.language) form.append('language', language || cfg.language)
      const res = await fetchJson<VerboseTranscription>(`${trimSlash(cfg.baseUrl)}/audio/transcriptions`, {
        method: 'POST',
        body: form,
        signal,
        timeoutMs: 900_000,
        headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
      })
      let words: AsrWord[] = (res.words ?? []).map((w) => ({ text: (w.word ?? w.text ?? '').trim(), start: w.start, end: w.end }))
      if (!words.length && res.segments) {
        words = res.segments.flatMap((s) => {
          const parts = s.text.trim().split(/\s+/).filter(Boolean)
          const d = (s.end - s.start) / Math.max(1, parts.length)
          return parts.map((p, i) => ({ text: p, start: s.start + i * d, end: s.start + (i + 1) * d }))
        })
      }
      return { text: res.text ?? words.map((w) => w.text).join(' '), words }
    },
  }
}

interface WhisperCppJson {
  transcription?: { offsets: { from: number; to: number }; text: string }[]
}

export function whisperCppAsr(cfg: { binaryPath: string; modelPath: string; language: string }, bins: FfmpegBins): AsrClient {
  return {
    id: 'whisper.cpp',
    async transcribe(audioPath, { language, signal }) {
      const base = join(tmpdir(), `aies-asr-${Date.now()}`)
      const wav = `${base}.wav`
      await runFfmpegCapture(bins, ['-loglevel', 'error', '-i', audioPath, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wav], signal)
      try {
        await run(cfg.binaryPath, ['-m', cfg.modelPath, '-f', wav, '-l', language || cfg.language || 'vi', '-ml', '1', '-sow', '-oj', '-of', base], {
          signal,
          timeoutMs: 3_600_000,
        })
        const j = JSON.parse(await readFile(`${base}.json`, 'utf8')) as WhisperCppJson
        const words = (j.transcription ?? [])
          .map((t) => ({ text: t.text.trim(), start: t.offsets.from / 1000, end: t.offsets.to / 1000 }))
          .filter((w) => w.text && !/^\[.*\]$/.test(w.text))
        return { text: words.map((w) => w.text).join(' '), words }
      } finally {
        await rm(wav, { force: true })
        await rm(`${base}.json`, { force: true })
      }
    },
  }
}

// ---------------- TTS ----------------

function execList(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 15000, windowsHide: true }, (_e, stdout) => resolve(String(stdout ?? '')))
  })
}

/** Chọn giọng tiếng Việt có sẵn trên máy (nếu người dùng chưa chọn) */
export async function listSystemVoices(): Promise<{ name: string; lang: string }[]> {
  if (process.platform === 'darwin') {
    const out = await execList('say', ['-v', '?'])
    return out
      .split('\n')
      .map((l) => /^(.+?)\s{2,}([a-z]{2}_[A-Z]{2})\s+#/.exec(l))
      .filter((m): m is RegExpExecArray => Boolean(m))
      .map((m) => ({ name: m[1].trim(), lang: m[2] }))
  }
  if (process.platform === 'win32') {
    const ps =
      'Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | % { $_.VoiceInfo.Name + "|" + $_.VoiceInfo.Culture.Name }'
    const out = await execList('powershell.exe', ['-NoProfile', '-Command', ps])
    return out
      .split(/\r?\n/)
      .filter((l) => l.includes('|'))
      .map((l) => {
        const [name, lang] = l.split('|')
        return { name: name.trim(), lang: lang.trim().replace('-', '_') }
      })
  }
  return []
}

export async function systemTts(cfg: { voice: string; rate: number }, bins: FfmpegBins): Promise<TtsClient> {
  let voice = cfg.voice
  if (!voice) {
    const voices = await listSystemVoices()
    voice = voices.find((v) => v.lang.startsWith('vi'))?.name ?? ''
  }
  const once = async (text: string, outBase: string, signal: AbortSignal | undefined, timeoutMs: number): Promise<TtsResult> => {
    const out = `${outBase}.m4a`
    const txt = `${outBase}.txt`
    await writeFile(txt, text, 'utf8')
    try {
      if (process.platform === 'darwin') {
        const aiff = `${outBase}.aiff`
        const args = ['-o', aiff, '-f', txt, '-r', String(Math.round(185 * (cfg.rate || 1)))]
        if (voice) args.unshift('-v', voice)
        await run('say', args, { signal, timeoutMs })
        await runFfmpegCapture(bins, ['-loglevel', 'error', '-i', aiff, '-c:a', 'aac', '-b:a', '160k', out], signal)
        await rm(aiff, { force: true })
      } else if (process.platform === 'win32') {
        const wav = `${outBase}.wav`
        const esc = (s: string): string => s.replace(/'/g, "''")
        const ps = [
          'Add-Type -AssemblyName System.Speech',
          '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
          voice ? `$s.SelectVoice('${esc(voice)}')` : '',
          `$s.Rate = ${Math.max(-10, Math.min(10, Math.round(((cfg.rate || 1) - 1) * 10)))}`,
          `$s.SetOutputToWaveFile('${esc(wav)}')`,
          `$s.Speak([IO.File]::ReadAllText('${esc(txt)}', [Text.Encoding]::UTF8))`,
          '$s.Dispose()',
        ]
          .filter(Boolean)
          .join('; ')
        await run('powershell.exe', ['-NoProfile', '-Command', ps], { signal, timeoutMs })
        await runFfmpegCapture(bins, ['-loglevel', 'error', '-i', wav, '-c:a', 'aac', '-b:a', '160k', out], signal)
        await rm(wav, { force: true })
      } else {
        throw new Error('TTS hệ thống chưa hỗ trợ trên nền tảng này — hãy cấu hình TTS qua API.')
      }
    } finally {
      await rm(txt, { force: true })
    }
    return { path: out }
  }
  return {
    id: `system-tts:${process.platform}`,
    voice: voice || 'mặc định',
    async synthesize(text, outBase, signal) {
      // dịch vụ đọc của hệ điều hành đôi khi treo → giới hạn thời gian theo độ dài & thử lại 1 lần
      const timeoutMs = Math.min(180_000, 20_000 + text.length * 150)
      try {
        return await once(text, outBase, signal, timeoutMs)
      } catch (e) {
        if (signal?.aborted) throw e
        return once(text, `${outBase}_r`, signal, timeoutMs)
      }
    }
  }
}

export function openAiCompatibleTts(cfg: { baseUrl: string; model: string; voice: string }, apiKey: string | null): TtsClient {
  return {
    id: `openai-compatible-tts:${cfg.model}`,
    voice: cfg.voice,
    async synthesize(text, outBase, signal) {
      const out = `${outBase}.mp3`
      const bytes = await fetchBytes(`${trimSlash(cfg.baseUrl)}/audio/speech`, {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
        body: JSON.stringify({ model: cfg.model, voice: cfg.voice, input: text, response_format: 'mp3' }),
      })
      await writeFile(out, bytes)
      return { path: out }
    },
  }
}

/** Ghép mốc ký tự (ElevenLabs) thành mốc từ */
export function wordsFromCharTimes(chars: string[], starts: number[], ends: number[]): AsrWord[] {
  const words: AsrWord[] = []
  let cur = ''
  let s0 = 0
  let e0 = 0
  chars.forEach((ch, i) => {
    if (/\s/.test(ch)) {
      if (cur) words.push({ text: cur, start: s0, end: e0 })
      cur = ''
      return
    }
    if (!cur) s0 = starts[i] ?? 0
    cur += ch
    e0 = ends[i] ?? s0
  })
  if (cur) words.push({ text: cur, start: s0, end: e0 })
  return words
}

interface ElevenResponse {
  audio_base64: string
  alignment?: { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] } | null
}

/** ElevenLabs: POST /v1/text-to-speech/{voice_id}/with-timestamps (header xi-api-key) */
export function elevenLabsTts(cfg: { voiceId: string; model: string }, apiKey: string): TtsClient {
  return {
    id: `elevenlabs:${cfg.model}`,
    voice: cfg.voiceId,
    async synthesize(text, outBase, signal): Promise<TtsResult> {
      const r = await fetchJson<ElevenResponse>(
        `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(cfg.voiceId)}/with-timestamps?output_format=mp3_44100_128`,
        {
          method: 'POST',
          signal,
          timeoutMs: 300_000,
          headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, model_id: cfg.model || 'eleven_multilingual_v2' }),
        },
      )
      const out = `${outBase}.mp3`
      await writeFile(out, Buffer.from(r.audio_base64, 'base64'))
      const al = r.alignment
      const words = al ? wordsFromCharTimes(al.characters, al.character_start_times_seconds, al.character_end_times_seconds) : undefined
      return { path: out, words }
    },
  }
}

interface FptResponse {
  async?: string
  error?: number
  message?: string
  request_id?: string
}

/** Chia văn bản dài theo câu (FPT giới hạn 5.000 ký tự / lần) */
function splitForTts(text: string, max = 4500): string[] {
  if (text.length <= max) return [text]
  const out: string[] = []
  let buf = ''
  for (const s of text.split(/(?<=[.!?…])\s+/)) {
    if ((buf + ' ' + s).length > max && buf) {
      out.push(buf)
      buf = s
    } else buf = buf ? `${buf} ${s}` : s
  }
  if (buf) out.push(buf)
  return out
}

/** FPT.AI TTS v5: POST https://api.fpt.ai/hmi/tts/v5 (body = văn bản; header api_key, voice, speed, format) → link "async" cần chờ */
export function fptTts(cfg: { voice: string; speed: number }, apiKey: string, bins: FfmpegBins): TtsClient {
  const one = async (text: string, out: string, signal?: AbortSignal): Promise<void> => {
    const r = await fetchJson<FptResponse>('https://api.fpt.ai/hmi/tts/v5', {
      method: 'POST',
      signal,
      headers: { api_key: apiKey, voice: cfg.voice || 'banmai', speed: String(cfg.speed ?? 0), format: 'mp3', 'Content-Type': 'text/plain; charset=utf-8' },
      body: text,
    })
    if (r.error !== 0 || !r.async) throw new Error(`FPT.AI TTS lỗi: ${r.message ?? r.error}`)
    // file sẵn sàng sau 5 giây – 2 phút tuỳ độ dài
    const deadline = Date.now() + 180_000
    for (;;) {
      if (signal?.aborted) throw new Error('Đã huỷ')
      try {
        const bytes = await fetchBytes(r.async, { signal, timeoutMs: 60_000 })
        if (bytes.length > 1000) {
          await writeFile(out, bytes)
          return
        }
      } catch {
        // chưa sẵn sàng
      }
      if (Date.now() > deadline) throw new Error('FPT.AI TTS: quá thời gian chờ file âm thanh')
      await new Promise((res) => setTimeout(res, 2500))
    }
  }
  return {
    id: 'fpt-tts-v5',
    voice: cfg.voice || 'banmai',
    async synthesize(text, outBase, signal) {
      const parts = splitForTts(text)
      const out = `${outBase}.mp3`
      if (parts.length === 1) {
        await one(parts[0], out, signal)
        return { path: out }
      }
      const files: string[] = []
      for (let i = 0; i < parts.length; i++) {
        const f = `${outBase}_p${i}.mp3`
        await one(parts[i], f, signal)
        files.push(f)
      }
      const list = `${outBase}_list.txt`
      await writeFile(list, files.map((f) => `file '${f.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'))
      await runFfmpegCapture(bins, ['-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', out], signal)
      for (const f of [...files, list]) await rm(f, { force: true })
      return { path: out }
    },
  }
}
