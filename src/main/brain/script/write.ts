/**
 * VIẾT KỊCH BẢN BẰNG CLAUDE (trang Kịch bản & Voice): brief + tài liệu → 1–3 phương án dạng bảng đúng cột
 * kịch bản mẫu NSV (Host / Voice tách riêng, chữ màn hình theo cú pháp GIÁ / MÃ / NGÀY / CTA / VOUCHER,
 * tag hiệu ứng). Sửa bằng lời cả bảng. Mở file cũ → bảng. Kiểm tra (lint + ước thời lượng) bằng đúng bộ đọc
 * mà bộ não dùng lúc dựng.
 */
import { readFile, stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import type Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import type { ScriptBrief, ScriptDoc, ScriptDocScene } from '@shared/brain/script-doc'
import { cellLines } from '@shared/brain/script-doc'
import type { ScriptCheck, ScriptOpenResult } from '@shared/ipc'
import { estimateSpeechSec } from '../../ai/align'
import { DEFAULT_CLAUDE_MODEL } from '../../ai/providers/llm'
import { readDocText, readScriptRows, readScriptVariants, tablesToRows, type ScriptRow } from '../../ai/script'
import { claudeClient, messageText, UsageMeter } from '../claude/client'
import { SHOOTING_RULES, TEMPLATE_EXAMPLES, TEMPLATE_HEADERS } from '../workflow/template-xlsx'
import { buildScriptSpec } from './spec'

/** tốc độ đọc tiếng Việt quảng cáo (âm tiết/giây) để ước thời lượng */
const SYL_PER_SEC = 4.8

// ───────────────────────── bảng ↔ HTML / hàng ─────────────────────────

const esc = (x: string): string => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Kịch bản → HTML bảng đúng tiêu đề kịch bản mẫu (để đọc lại bằng chính bộ đọc của bộ não) */
export function docToHtml(doc: ScriptDoc): string {
  const cell = (v: string | number | undefined): string => `<td>${esc(String(v ?? '')).replace(/\r?\n/g, '<br>')}</td>`
  const head = `<tr>${TEMPLATE_HEADERS.map((h) => `<td>${esc(h)}</td>`).join('')}</tr>`
  const rows = doc.scenes.map((s, i) => `<tr>${[i + 1, s.scene, s.time, s.host, s.vo, s.screenText, s.visual, s.code, s.note].map(cell).join('')}</tr>`).join('')
  return `<p>${esc(doc.title || 'Kịch bản')}</p><table>${head}${rows}</table>`
}

/** Hàng đã đọc (từ file / bảng) → cảnh của trang Kịch bản. Câu "chung" (một cột lời) xếp vào cột Host. */
export function rowToScene(r: ScriptRow): ScriptDocScene {
  const segs = r.speech?.length ? r.speech : r.narration.trim() ? [{ text: r.narration, delivery: 'auto' as const }] : []
  const join = (want: (d: string) => boolean): string =>
    segs
      .filter((x) => want(x.delivery))
      .map((x) => x.text.trim())
      .filter(Boolean)
      .join('\n')
  const v0 = r.visual.trim()
  const visual = [v0, ...r.acting.filter((a) => !v0.includes(a)).map((a) => `(${a})`)].filter(Boolean).join('\n')
  return {
    scene: (r.scene ?? r.label).trim(),
    time: r.timeHint ?? '',
    host: join((d) => d !== 'vo'),
    vo: join((d) => d === 'vo'),
    screenText: r.screenText,
    visual,
    code: r.productCode ?? '',
    note: r.notes.join('\n'),
  }
}

/** Mở file kịch bản có sẵn (.xlsx / .docx / .txt / .md) → các phương án dạng bảng */
export async function openScriptDocs(path: string): Promise<ScriptOpenResult> {
  const ext = extname(path).toLowerCase()
  const name = basename(path, ext)
  if (ext === '.xlsx' || ext === '.docx') {
    const variants = await readScriptVariants(path)
    if (variants.length > 1) {
      const docs: ScriptDoc[] = []
      for (let i = 0; i < variants.length; i++) {
        const r = await readScriptRows(path, i)
        docs.push({ title: r.title || variants[i].title || `${name} (${i + 1})`, scenes: r.rows.map(rowToScene) })
      }
      return { path, docs }
    }
  }
  const r = await readScriptRows(path, 0)
  if (!r.rows.length) throw new Error('Không đọc được cảnh nào trong file này (cần bảng có cột "Lời thoại" hoặc văn bản kịch bản).')
  return { path, docs: [{ title: r.title || name, scenes: r.rows.map(rowToScene) }] }
}

/** Bắt lỗi kịch bản + ước thời lượng đọc — dùng đúng bộ đọc của bộ não dựng */
export async function checkScriptDoc(doc: ScriptDoc): Promise<ScriptCheck> {
  const filled = doc.scenes.filter((s) => cellLines(s.host).length + cellLines(s.vo).length > 0 || s.screenText?.trim())
  const spec = filled.length ? await buildScriptSpec({ text: docToHtml({ ...doc, scenes: filled }) }) : null
  const sec = (t: string | undefined): number => {
    const ls = cellLines(t)
    return ls.length ? Math.round(estimateSpeechSec(ls.join('. '), SYL_PER_SEC) * 10) / 10 : 0
  }
  const scenes = doc.scenes.map((s) => {
    const hostSec = sec(s.host)
    const voSec = sec(s.vo)
    return { sec: Math.round((hostSec + voSec) * 10) / 10, hostSec, voSec }
  })
  // id cảnh trong lint (s1, s2…) đánh theo cảnh đã lọc → đổi lại theo số thứ tự cảnh của bảng
  const order = filled.map((s) => doc.scenes.indexOf(s))
  const lint = (spec?.lint ?? []).map((l) => {
    const m = l.sceneId ? /^s(\d+)$/.exec(l.sceneId) : null
    const real = m ? order[Number(m[1]) - 1] : undefined
    return real != null ? { ...l, sceneId: `s${real + 1}` } : l
  })
  return {
    lint,
    scenes,
    totalSec: Math.round(scenes.reduce((a, b) => a + b.sec, 0) * 10) / 10,
    lines: { host: doc.scenes.reduce((n, s) => n + cellLines(s.host).length, 0), vo: doc.scenes.reduce((n, s) => n + cellLines(s.vo).length, 0) },
  }
}

/** Đọc lại bảng do Claude trả về bằng bộ đọc của bộ não (kiểm tra có tách đúng Host / Voice) */
export function reparse(doc: ScriptDoc): ScriptDoc {
  const t = tablesToRows(docToHtml(doc))[0]
  return t ? { title: doc.title, scenes: t.rows.map(rowToScene) } : doc
}

// ───────────────────────── Claude ─────────────────────────

const OutSceneSchema = z.object({
  scene: z.string().describe('Tên cảnh ngắn (≤ 30 ký tự), vd "Hook giá sốc"'),
  time: z.string().describe('Mốc thời gian ước, vd "0–4s"'),
  host: z.string().describe('Câu HOST nói trước máy, mỗi câu một dòng (\\n). Rỗng nếu cảnh chỉ có voice.'),
  vo: z.string().describe('Câu VOICE đọc thuyết minh (phủ B-roll), mỗi câu một dòng. Rỗng nếu cảnh chỉ có host.'),
  screenText: z.string().describe('Chữ trên màn hình, mỗi chữ một dòng, theo cú pháp GIÁ: / MÃ: / NGÀY: / CTA: / VOUCHER: hoặc chữ ngắn'),
  visual: z.string().describe('Hình ảnh / diễn xuất / B-roll cần quay, kèm tag hiệu ứng #…'),
  code: z.string().describe('Mã sản phẩm của cảnh (vd A-100) hoặc rỗng'),
  note: z.string().describe('Ghi chú quay ngắn hoặc rỗng'),
})
const OutDocSchema = z.object({ title: z.string().describe('Tên phương án, vd "PA1 – Giá sốc mở đầu"'), scenes: z.array(OutSceneSchema) })
const OutWriteSchema = z.object({
  docs: z.array(OutDocSchema),
  notes: z.string().describe('2–4 câu: ý tưởng từng phương án, điều cần chuẩn bị khi quay. Tiếng Việt.'),
})
const OutReviseSchema = z.object({ doc: OutDocSchema, notes: z.string().describe('1–3 câu: đã sửa gì') })

const STYLE_TEXT: Record<ScriptBrief['style'], string> = {
  host: 'HOST NÓI: gần như toàn bộ lời do host nói trước máy (cột host). Chỉ dùng voice cho câu mô tả cận sản phẩm nếu thật cần.',
  vo: 'VOICE ĐỌC: không cần host. Mọi lời ở cột vo (đọc thuyết minh), hình là B-roll / sản phẩm. Cột host để trống.',
  mix: 'KẾT HỢP: host mở đầu, nói giá / ưu đãi / kêu gọi trước máy; các câu mô tả tính năng, thao tác, cận sản phẩm dùng voice phủ B-roll.',
}

const SYSTEM = [
  'Bạn là biên kịch video ngắn bán hàng (TikTok / Reels / Shorts / livestream teaser) cho thương hiệu gia dụng Việt Nam. Viết bằng tiếng Việt tự nhiên, nói được ngay, không sáo rỗng.',
  'Kịch bản dùng cho app NSV Edit: app nghe lời host đã quay để chọn lần quay, đọc cột Voice bằng file thu sẵn hoặc giọng AI, và tự dựng. Vì vậy:',
  '• Mỗi câu một dòng. Câu host ngắn (≤ 18 chữ), dễ nói một hơi, không chứa chỉ dẫn diễn xuất — chỉ dẫn để ở cột visual.',
  '• Câu host (nói trước máy) để ở cột host; câu đọc thuyết minh phủ B-roll để ở cột vo. Không lặp cùng câu ở cả hai cột.',
  '• Số, giá, ngày viết đúng như cần đọc: "900K", "1 triệu 590", "27/11". Không bịa thông số / giá / ưu đãi không có trong brief hoặc tài liệu.',
  '• Cột screenText theo cú pháp: "GIÁ: 1.590.000 → 900.000", "MÃ: A-100", "NGÀY: 27/11 9H–22H", "CTA: Vào live ngay", "VOUCHER: 50K; 100K"; chữ khác ngắn ≤ 6 chữ.',
  '• Cột visual: mô tả hình cần quay (host làm gì, B-roll cận gì) + tag hiệu ứng khi hợp: #punch-in #zoom-sp #gach-gia #dem-nguoc #hien-tung-chu #hien-tung-dong #logo-cuoi #flash #rung #whoosh #nay.',
  '• Hook 0–3 giây đầu phải giữ người xem (giá sốc / câu hỏi / kết quả trước-sau). Cảnh cuối là lời kêu gọi rõ ràng.',
  '• Tổng thời lượng đọc sát mục tiêu (~4,8 âm tiết / giây). Mỗi cảnh 2–8 giây.',
  '',
  'Luật quay của công ty (để kịch bản quay được):',
  ...SHOOTING_RULES.filter((l) => l.startsWith('•')).slice(0, 14),
].join('\n')

const exampleJson = JSON.stringify({ title: 'Ví dụ', scenes: TEMPLATE_EXAMPLES.map((s) => ({ scene: s.scene ?? '', time: s.time ?? '', host: s.host ?? '', vo: s.vo ?? '', screenText: s.screenText ?? '', visual: s.visual ?? '', code: s.code ?? '', note: s.note ?? '' })) })

function briefText(b: ScriptBrief): string {
  const f = (label: string, v?: string | number): string => (v != null && String(v).trim() ? `${label}: ${String(v).trim()}` : '')
  return [
    f('Sản phẩm', b.product),
    f('Mã SP', b.code),
    b.priceOld || b.priceNew ? `Giá: ${b.priceOld ? `${b.priceOld} → ` : ''}${b.priceNew ?? ''}` : '',
    f('Ưu đãi / voucher / quà', b.offer),
    f('Thời gian (live / hạn ưu đãi)', b.when),
    b.highlights?.trim() ? `Điểm nổi bật:\n${b.highlights.trim()}` : '',
    f('Khách hàng mục tiêu', b.audience),
    f('Kênh đăng', b.channel),
    f('Khung hình', b.aspect),
    `Độ dài mục tiêu: ${b.durationSec} giây`,
    `Kiểu video: ${STYLE_TEXT[b.style]}`,
    f('Giọng điệu', b.tone),
    f('Lời kêu gọi', b.cta),
    f('Yêu cầu thêm', b.notes),
  ]
    .filter(Boolean)
    .join('\n')
}

type Block = Anthropic.Beta.Messages.BetaContentBlockParam

/** Tài liệu đính kèm → khối nội dung cho Claude (PDF gửi nguyên file, còn lại lấy chữ) */
export async function attachmentBlocks(paths: string[], pasted?: string): Promise<Block[]> {
  const out: Block[] = []
  let budget = 80_000
  for (const p of paths.slice(0, 6)) {
    const ext = extname(p).toLowerCase()
    if (ext === '.pdf') {
      const st = await stat(p)
      if (st.size > 30 * 1024 * 1024) throw new Error(`${basename(p)} lớn hơn 30 MB — xuất bản PDF nhẹ hơn rồi thử lại.`)
      out.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: (await readFile(p)).toString('base64') }, title: basename(p) })
      continue
    }
    const text = (await readDocText(p).catch(() => '')).trim().slice(0, budget)
    if (!text) continue
    budget -= text.length
    out.push({ type: 'text', text: `<tai_lieu ten="${basename(p)}">\n${text}\n</tai_lieu>` })
    if (budget <= 0) break
  }
  if (pasted?.trim()) out.push({ type: 'text', text: `<tai_lieu ten="dán vào">\n${pasted.trim().slice(0, 40_000)}\n</tai_lieu>` })
  return out
}

export interface WriteOptions {
  apiKey: string | null
  model?: string
  signal?: AbortSignal
  say?(message: string): void
}

const clean = (d: z.infer<typeof OutDocSchema>): ScriptDoc =>
  reparse({
    title: d.title.trim() || 'Kịch bản',
    scenes: d.scenes.map((s) => ({
      scene: s.scene.trim(),
      time: s.time.trim(),
      host: s.host.trim(),
      vo: s.vo.trim(),
      screenText: s.screenText.trim(),
      visual: s.visual.trim(),
      code: s.code.trim(),
      note: s.note.trim(),
    })),
  })

async function ask<T>(schema: z.ZodType<T>, content: Block[], o: WriteOptions, effort: 'low' | 'medium' | 'high'): Promise<{ out: T; costUsd: number; model: string }> {
  if (!o.apiKey && !process.env.ANTHROPIC_API_KEY) throw new Error('Viết kịch bản cần kết nối Claude — dán API key ở Cài đặt → Cài đặt AI → Claude.')
  const client = claudeClient(o.apiKey)
  const fmt = zodOutputFormat(schema)
  const meter = new UsageMeter()
  const stream = client.beta.messages.stream(
    {
      model: o.model || DEFAULT_CLAUDE_MODEL,
      max_tokens: 32000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      thinking: { type: 'adaptive' },
      output_config: { effort, format: { type: 'json_schema', schema: fmt.schema } },
      system: SYSTEM,
      messages: [{ role: 'user', content }],
    },
    { signal: o.signal },
  )
  let chars = 0
  stream.on('text', (t) => {
    chars += t.length
    if (chars % 400 < t.length) o.say?.(`Claude đang viết… ${Math.round(chars / 100) / 10}k ký tự`)
  })
  const msg = await stream.finalMessage()
  meter.add(msg.model, msg.usage)
  if (msg.stop_reason === 'refusal') throw new Error('Claude từ chối yêu cầu này — thử diễn đạt brief khác.')
  if (msg.stop_reason === 'max_tokens') throw new Error('Kịch bản quá dài — giảm số phương án hoặc độ dài video.')
  return { out: fmt.parse(messageText(msg.content)) as T, costUsd: meter.usd, model: msg.model }
}

/** Claude viết 1–3 phương án kịch bản từ brief + tài liệu */
export async function writeScript(brief: ScriptBrief, o: WriteOptions): Promise<{ docs: ScriptDoc[]; notes: string; costUsd: number; model: string }> {
  if (!brief.product.trim() && !brief.docs?.trim() && !brief.docPaths?.length) throw new Error('Nhập tên sản phẩm (hoặc dán / chọn tài liệu) để Claude viết kịch bản.')
  const n = Math.max(1, Math.min(3, Math.round(brief.variants || 1)))
  o.say?.('Claude đang đọc brief & tài liệu…')
  const content: Block[] = [
    ...(await attachmentBlocks(brief.docPaths ?? [], brief.docs)),
    {
      type: 'text',
      text: [
        `Viết ${n} phương án kịch bản khác nhau (khác hook / cách dẫn) cho video sau.`,
        '',
        briefText(brief),
        '',
        'Bảng ví dụ đúng định dạng (chỉ tham khảo cách ghi cột, KHÔNG chép nội dung):',
        exampleJson,
      ].join('\n'),
    },
  ]
  const r = await ask(OutWriteSchema, content, o, 'medium')
  const docs = r.out.docs.slice(0, n).map(clean).filter((d) => d.scenes.length)
  if (!docs.length) throw new Error('Claude chưa trả về cảnh nào — thử lại hoặc bổ sung brief.')
  return { docs, notes: r.out.notes.trim(), costUsd: r.costUsd, model: r.model }
}

/** Claude sửa cả bảng theo lời (giữ nguyên phần không được yêu cầu sửa) */
export async function reviseScript(doc: ScriptDoc, instruction: string, brief: ScriptBrief | undefined, o: WriteOptions): Promise<{ docs: ScriptDoc[]; notes: string; costUsd: number; model: string }> {
  const ins = instruction.trim()
  if (!ins) throw new Error('Gõ điều muốn sửa, ví dụ: "cảnh 2 ngắn lại", "thêm cảnh voucher", "đổi hook thành câu hỏi".')
  o.say?.('Claude đang sửa kịch bản…')
  const cur = { title: doc.title, scenes: doc.scenes.map(({ id: _id, ...s }) => ({ scene: '', time: '', host: '', vo: '', screenText: '', visual: '', code: '', note: '', ...s })) }
  const content: Block[] = [
    {
      type: 'text',
      text: [
        brief ? `Brief gốc:\n${briefText(brief)}\n` : '',
        'Kịch bản hiện tại (JSON):',
        JSON.stringify(cur),
        '',
        `Yêu cầu sửa: ${ins}`,
        '',
        'Trả về TOÀN BỘ bảng sau khi sửa. Giữ nguyên câu chữ những cảnh / cột không liên quan tới yêu cầu.',
      ]
        .filter((x) => x !== '')
        .join('\n'),
    },
  ]
  const r = await ask(OutReviseSchema, content, o, 'low')
  return { docs: [clean(r.out.doc)], notes: r.out.notes.trim(), costUsd: r.costUsd, model: r.model }
}
