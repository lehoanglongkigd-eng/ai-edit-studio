/**
 * BỘ NÃO OFFLINE (không cần Claude): ra EDL từ kịch bản đã hiểu + trí nhớ media + chỉ mục lần quay.
 *  - Mỗi câu: lần quay điểm cao nhất (ưu tiên đủ câu, trôi chảy, cùng một file trong cảnh); câu liền nhau
 *    cùng file → gộp một đoạn A-roll.
 *  - B-roll: shot đúng mã SP của câu/cảnh, rồi cận SP / tay demo; cảnh chưa quay → B-roll video phủ kín.
 *  - Chữ: từ cột "Text trên màn hình"; hiệu ứng: từ ý đồ cột "Hình ảnh/Diễn xuất" (#tag).
 *  - Câu đọc thuyết minh (cột Voice) hoặc câu chỉ có ở file voice / voice AI → voice-over (vo[]), B-roll phủ kín.
 * Cùng hợp đồng EDL với agent Claude → chạy qua cùng trình dựng & QA.
 */
import type { Anchor, Edl, EdlAroll, EdlBroll, EdlFx, EdlGraphic, EdlScene, EdlVo, Graphic } from '@shared/brain/edl'
import { takeKind, type MediaEntry, type MediaIndex, type TakeCandidate, type TakeIndex } from '@shared/brain/media-index'
import { deliveryOf, type ScreenText, type ScriptSpec, type SpecLine, type SpecScene } from '@shared/brain/script-spec'
import type { AspectRatio } from '@shared/schema/project'
import type { EditingStyle } from '@shared/schema/style'
import { normCode } from '@shared/brain/codes'
import { codeKey, parseViAmounts, sameAmount } from '../script/numbers-vi'
import { ASPECT_PRESETS } from '@shared/aspect'
import { findShots, type ShotHit, type ShotQuery } from '../index/shot-search'

export interface OfflineBrainInput {
  spec: ScriptSpec
  index: MediaIndex
  takes: TakeIndex
  style: EditingStyle
  aspect: AspectRatio
  /** có clip mẫu để khớp màu */
  hasReference?: boolean
}

const r2 = (v: number): number => Math.round(v * 100) / 100

/** Nhịp của clip mẫu (từ các shot đã chia khi hiểu source) — để bản dựng "học theo" nhịp cắt */
export interface ReferencePace {
  name: string
  durationSec: number
  shots: number
  medianShotSec: number
}

export function referencePace(index: MediaIndex): ReferencePace | null {
  const ref = index.media
    .filter((m) => m.role === 'reference' && m.kind === 'video' && (m.shots?.length ?? 0) >= 2)
    .sort((a, b) => (b.durationSec ?? 0) - (a.durationSec ?? 0))[0]
  if (!ref) return null
  const d = ref.shots!.map((s) => s.out - s.in).filter((x) => x > 0.1).sort((a, b) => a - b)
  if (d.length < 2) return null
  return { name: ref.name, durationSec: r2(ref.durationSec ?? d.reduce((a, b) => a + b, 0)), shots: d.length, medianShotSec: r2(d[Math.floor(d.length / 2)]) }
}

/** độ dài tối đa một B-roll phủ lên host: theo nhịp clip mẫu (≈1,5 shot của mẫu), mặc định 2,8s */
export const brollMaxSec = (pace: ReferencePace | null): number => (pace ? r2(Math.max(1.2, Math.min(3.5, pace.medianShotSec * 1.5))) : 2.8)

/**
 * Chọn lần quay cho các câu của một cảnh — ưu tiên MỘT file phủ nhiều câu nhất (tổng điểm), miễn điểm từng câu
 * không kém bản tốt nhất quá 0.2: cảnh liền mạch một lần nói đẹp hơn ghép từng câu từ nhiều file.
 */
export function pickTakes(lines: SpecLine[], takes: TakeIndex, used: Set<string>): Map<string, TakeCandidate> {
  const TOL = 0.2
  const out = new Map<string, TakeCandidate>()
  const cands = lines.map((l) => (takes.lines[l.id] ?? []).filter((c) => !used.has(c.takeId)))
  const best = cands.map((cs) => cs[0]?.score ?? 0)
  let favMedia: string | null = null
  let favScore = -1
  for (const f of new Set(cands.flat().map((c) => c.mediaId))) {
    let sum = 0
    let n = 0
    cands.forEach((cs, i) => {
      const c = cs.find((x) => x.mediaId === f)
      if (c && c.score >= best[i] - TOL) {
        sum += c.score
        n++
      }
    })
    if (n >= 2 && sum > favScore) {
      favMedia = f
      favScore = sum
    }
  }
  const taken: { mediaId: string; in: number; out: number }[] = []
  // chồng ≤ 0.3s là đệm mép chữ của hai câu nói liền — không tính là trùng
  const ok = (c: TakeCandidate): boolean => !taken.some((t) => t.mediaId === c.mediaId && c.in < t.out - 0.3 && c.out > t.in + 0.3)
  let prev: TakeCandidate | undefined
  lines.forEach((l, i) => {
    const cs = cands[i]
    if (!cs.length) return
    const good = cs.filter((c) => c.score >= best[i] - TOL && ok(c))
    // nối tiếp lần nói của câu trước (cùng file, ngay sau) → một mạch liền, không nhảy qua lại giữa các lần thử
    const cont = prev ? good.find((c) => c.mediaId === prev!.mediaId && c.in >= prev!.out - 0.35 && c.in - prev!.out <= 2) : undefined
    const pick = cont ?? (favMedia ? good.find((c) => c.mediaId === favMedia) : undefined) ?? cs.find(ok)
    if (!pick) return
    out.set(l.id, pick)
    taken.push({ mediaId: pick.mediaId, in: pick.in, out: pick.out })
    prev = pick
  })
  return out
}

/** Khe giữa hai câu cùng file là lời nói liền mạch (không im > 0.6s, không slate/bịa) → nên giữ cả khe */
function speechBridge(m: MediaEntry | undefined, a: number, b: number): boolean {
  if (!m?.transcript?.length || b - a > 3) return false
  const ws: { s: number; e: number }[] = []
  for (const c of m.transcript) {
    if (c.out < a - 0.05 || c.in > b + 0.05) continue
    if (c.flags.includes('slate') || c.flags.includes('hallucination')) return false
    for (const w of c.words) if (w.e > a - 0.05 && w.s < b + 0.05) ws.push({ s: w.s, e: w.e })
  }
  ws.sort((x, y) => x.s - y.s)
  let t = a
  for (const w of ws) {
    if (w.s - t > 0.6) return false
    t = Math.max(t, w.e)
  }
  return b - t <= 0.6
}

/** Lần quay này phát dưới dạng voice-over (chỉ tiếng, phủ B-roll) hay A-roll (hình + tiếng host)? */
export const playsAsVo = (line: Pick<SpecLine, 'delivery'>, c: Pick<TakeCandidate, 'kind'>): boolean => takeKind(c) === 'voice' || deliveryOf(line) === 'vo'

/**
 * Lời của cảnh theo thứ tự câu: câu liền nhau cùng file, cùng kiểu (A-roll / voice) → gộp một đoạn
 * (khe ≤ 0.9s, hoặc khe là lời nói liền mạch ≤ 3s). Câu voice → `vo`, câu host → `aroll`.
 */
export function speechFromTakes(sceneId: string, lines: SpecLine[], picks: Map<string, TakeCandidate>, media?: Map<string, MediaEntry>): { aroll: EdlAroll[]; vo: EdlVo[] } {
  const aroll: EdlAroll[] = []
  const vo: EdlVo[] = []
  let last: { kind: 'a' | 'v'; item: EdlAroll | EdlVo } | null = null
  let na = 0
  let nv = 0
  for (const l of lines) {
    const c = picks.get(l.id)
    if (!c) continue
    const kind = playsAsVo(l, c) ? 'v' : 'a'
    const prev = last?.kind === kind ? last.item : null
    if (prev && prev.src.mediaId === c.mediaId && c.in >= prev.src.out - 0.35 && (c.in - prev.src.out <= 0.9 || speechBridge(media?.get(c.mediaId), prev.src.out, c.in))) {
      prev.src.out = Math.max(prev.src.out, c.out)
      prev.lineIds.push(l.id)
      prev.why = `${prev.why}; ${l.id} nói liền`
      continue
    }
    const src = { mediaId: c.mediaId, in: r2(c.in), out: r2(c.out) }
    const m = media?.get(c.mediaId)
    const why = c.flags.includes('tts')
      ? `giọng AI${m?.tts ? ` ${m.tts.voice}` : ''}${deliveryOf(l) === 'host' ? ' đọc thay host (nên quay bổ sung)' : ''}`
      : `${takeKind(c) === 'voice' ? 'file voice' : kind === 'v' ? 'tiếng file host' : 'lần'} ${c.attempt}/${c.attempts}, phủ ${Math.round(c.coverage * 100)}%${c.complete ? ', đủ câu' : ''}`
    if (kind === 'a') {
      const item: EdlAroll = { id: `${sceneId}.a${++na}`, lineIds: [l.id], src, why }
      aroll.push(item)
      last = { kind, item }
    } else {
      const item: EdlVo = { id: `${sceneId}.v${++nv}`, lineIds: [l.id], src, why }
      vo.push(item)
      last = { kind, item }
    }
  }
  return { aroll, vo }
}

/** Gộp câu liền nhau trong cùng file thành đoạn A-roll (mọi lần quay coi như A-roll — giữ cho mã cũ/test) */
export function arollFromTakes(sceneId: string, lines: SpecLine[], picks: Map<string, TakeCandidate>, media?: Map<string, MediaEntry>): EdlAroll[] {
  const asHost = new Map([...picks].map(([k, c]) => [k, { ...c, kind: 'host' as const }]))
  return speechFromTakes(
    sceneId,
    lines.map((l) => ({ ...l, delivery: 'host' as const })),
    asHost,
    media,
  ).aroll
}

/** Chữ màn hình kịch bản → đồ hoạ EDL */
export function graphicOf(st: ScreenText): Graphic | null {
  const text = (st.text ?? st.raw).trim()
  switch (st.kind) {
    case 'price':
      if (st.newPrice != null) return { kind: 'price', ...(st.label ? { label: st.label } : {}), ...(st.oldPrice != null ? { old: st.oldPrice } : {}), new: st.newPrice, ...(st.code ? { code: st.code } : {}) }
      return text ? { kind: 'headline', text } : null
    case 'code':
      return st.code ? { kind: 'code', code: st.code, ...(st.label ? { label: st.label } : {}) } : null
    case 'datetime':
      return st.date ? { kind: 'datetime', date: st.date, ...(st.time ? { time: st.time } : {}) } : text ? { kind: 'headline', text } : null
    case 'cta':
      return text ? { kind: 'cta', text } : null
    case 'list':
      return st.items?.length ? { kind: 'list', items: st.items, reveal: 'item' } : text ? { kind: 'headline', text } : null
    case 'voucher':
      return st.items?.length ? { kind: 'voucher', values: st.items } : text ? { kind: 'headline', text } : null
    case 'keyword':
      return text ? { kind: 'keyword', text, reveal: 'word' } : null
    default:
      return text ? { kind: 'headline', text } : null
  }
}

/** Câu thoại hợp nhất với một chữ màn hình (theo mã SP, con số, từ trùng) */
export function lineForText(st: ScreenText, lines: SpecLine[]): SpecLine | undefined {
  if (st.lineId) return lines.find((l) => l.id === st.lineId)
  const code = st.code ? normCode(st.code) : null
  if (code) {
    const hit = lines.find((l) => l.codes.some((c) => normCode(c) === code))
    if (hit) return hit
  }
  const nums = [st.newPrice, st.oldPrice].filter((x): x is number => x != null)
  if (nums.length) {
    const hit = lines.find((l) => l.numbers.some((n) => nums.some((x) => Math.abs(n - x) / Math.max(1, x) < 0.12)))
    if (hit) return hit
  }
  const fold = (s: string): string[] =>
    s
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/đ/g, 'd')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 3)
  const tt = new Set(fold(st.label ?? st.text ?? st.raw))
  let best: SpecLine | undefined
  let bestN = 1
  for (const l of lines) {
    const n = fold(l.text).filter((t) => tt.has(t)).length
    if (n > bestN) {
      best = l
      bestN = n
    }
  }
  return best
}

const sceneCodes = (sc: SpecScene): string[] => [...new Set([...sc.productCodes, ...sc.lines.flatMap((l) => l.codes), ...sc.screenTexts.flatMap((s) => (s.code ? [s.code] : []))])]

/** Từ thứ mấy trong lời nghe được host nói tới giá/mã của chữ màn hình (null = không thấy) */
export function mentionWord(st: ScreenText, heard: string[], scriptText?: string): number | null {
  const amounts = [st.newPrice, st.oldPrice].filter((x): x is number => x != null && x > 0)
  const code = st.code ? codeKey(st.code) : null
  const find = (ws: string[]): number | null => {
    for (let i = 0; i < ws.length; i++) {
      if (amounts.length) {
        const win = ws.slice(Math.max(0, i - 3), i + 1).join(' ')
        if (parseViAmounts(win).some((a) => Number.isFinite(a) && amounts.some((x) => sameAmount(a, x)))) return i
      }
      if (code) {
        const win = codeKey(ws.slice(Math.max(0, i - 1), i + 1).join(''))
        if (win.endsWith(code) || (code.length >= 4 && win.includes(code))) return i
      }
    }
    return null
  }
  const hit = find(heard)
  if (hit != null) return hit
  if (!scriptText) return null
  const sw = scriptText.split(/\s+/).filter(Boolean)
  const k = find(sw)
  return k == null ? null : Math.min(heard.length - 1, Math.round((k / Math.max(1, sw.length - 1)) * (heard.length - 1)))
}

export function offlineEdl(input: OfflineBrainInput): Edl {
  const { spec, index, takes, style } = input
  const usedTakes = new Set<string>()
  const usedShots = new Set<string>()
  const scenes: EdlScene[] = []
  const notes: string[] = []
  const take = (h: ShotHit): void => {
    usedShots.add(h.shot.id)
  }
  const mediaById = new Map(index.media.map((m) => [m.id, m]))
  const brollMax = brollMaxSec(referencePace(index))
  const preset = ASPECT_PRESETS[input.aspect] ?? ASPECT_PRESETS['9:16']
  const canvas = { w: preset.width, h: preset.height }
  const shots = (q: ShotQuery): ShotHit[] => findShots(index, { canvas, ...q })

  spec.scenes.forEach((sc, si) => {
    const picks = pickTakes(sc.lines, takes, usedTakes)
    for (const c of picks.values()) usedTakes.add(c.takeId)
    const { aroll, vo } = speechFromTakes(sc.id, sc.lines, picks, mediaById)
    const arollPicks = new Set(aroll.flatMap((a) => a.lineIds))
    // câu host mà phải dùng voice (thu riêng / AI đọc) → cảnh chưa trọn
    const hostByVoice = sc.lines.filter((l) => deliveryOf(l) === 'host' && picks.has(l.id) && !arollPicks.has(l.id))
    const status: EdlScene['status'] =
      !sc.lines.length || (!aroll.length && !vo.length) ? 'not_shot' : picks.size < sc.lines.length || hostByVoice.length ? 'partial' : 'ok'
    const intents = new Set(sc.visual.intents)
    const codes = sceneCodes(sc)
    const motion: EdlBroll['motion'] = intents.has('zoom-product') ? 'zoom-product' : intents.has('product-reveal') ? 'push-in' : 'kenburns'
    const broll: EdlBroll[] = []
    const graphics: EdlGraphic[] = []
    const fx: EdlFx[] = []
    let bn = 0
    let gn = 0

    // B-roll PHỦ KÍN từng đoạn voice-over: mảnh ≤ brollMax, ưu tiên shot đúng mã SP / ý hình của câu, chưa dùng;
    // hết thì dùng lại shot đã dùng (khác đoạn), cuối cùng shot không người từ clip host / ảnh SP (Ken Burns)
    for (const v of vo) {
      const vLines = sc.lines.filter((l) => v.lineIds.includes(l.id))
      const vCodes = [...new Set([...vLines.flatMap((l) => l.codes), ...codes])]
      const query = [...vLines.map((l) => l.text), sc.visual.productAppearance ?? '', sc.visual.raw].join(' ')
      const need = Math.max(0.3, v.src.out - v.src.in)
      const local = new Set<string>()
      let at = 0
      const piece = Math.max(1.4, brollMax)
      for (let guard = 0; at < need - 0.25 && guard < 24; guard++) {
        const want = Math.min(piece, need - at)
        // phần còn lại ngắn → kéo dài mảnh này thay vì thêm mảnh vụn
        const take1 = need - at - want < 1 ? need - at : want
        const minLen = Math.min(1.2, take1)
        const h =
          shots({ codes: vCodes, query, exclude: new Set([...usedShots, ...local]), minLen, images: true, limit: 1 })[0] ??
          shots({ codes: vCodes, query, exclude: local, minLen, images: true, limit: 1 })[0] ??
          shots({ codes: vCodes, query, exclude: local, minLen: 0.6, images: true, limit: 1 })[0]
        if (!h) break
        const len = h.media.kind === 'image' ? take1 : Math.min(take1, h.range[1] - h.range[0])
        if (len < 0.5) {
          local.add(h.shot.id)
          continue
        }
        broll.push({
          id: `${sc.id}.b${++bn}`,
          src: { mediaId: h.media.id, in: r2(h.range[0]), out: r2(h.media.kind === 'image' ? 0 : h.range[0] + len) },
          anchor: { at: 'line', lineId: v.lineIds[0], offset: r2(at) },
          dur: r2(len),
          motion: h.media.kind === 'image' ? 'kenburns' : motion,
          why: `phủ lời voice: ${h.why}`,
        })
        take(h)
        local.add(h.shot.id)
        at += len
      }
      if (at < need - 0.25) notes.push(`${sc.label}: thiếu ${(need - at).toFixed(1)}s B-roll để phủ lời voice — thêm cảnh phụ / ảnh sản phẩm.`)
    }

    if (status === 'not_shot') {
      // cảnh chưa quay: 3–6 giây B-roll video (đúng mã SP nếu có) + chữ kịch bản
      const fill = Math.max(3, Math.min(6, sc.targetSec ?? 3 + Math.min(3, sc.screenTexts.length)))
      let left = fill
      const hits = shots({ codes, query: sc.visual.productAppearance ?? sc.visual.raw, exclude: usedShots, minLen: 1.2, images: true, limit: 8 })
      for (const h of hits) {
        if (left <= 0.4) break
        const len = h.media.kind === 'image' ? Math.min(left, 2.5) : Math.min(left, h.range[1] - h.range[0], 3)
        if (len < 1) continue
        broll.push({
          id: `${sc.id}.b${++bn}`,
          src: { mediaId: h.media.id, in: r2(h.range[0]), out: r2(h.media.kind === 'image' ? 0 : h.range[0] + len) },
          anchor: { at: 'scene', offset: r2(fill - left) },
          dur: r2(len),
          motion: h.media.kind === 'image' ? 'kenburns' : motion,
          why: h.why,
        })
        take(h)
        left -= len
      }
      if (!broll.length) notes.push(`${sc.label}: chưa quay và không có B-roll phù hợp — cần thêm hình.`)
      scenes.push({ sceneId: sc.id, status, aroll: [], vo: [], fillSec: r2(fill), broll, graphics, fx, ...(si > 0 ? { transitionIn: 'fade' as const } : {}), why: 'Không có tiếng cho cảnh này (không lần quay host, không file voice, chưa có giọng AI) → dựng bằng B-roll + chữ kịch bản' })
    } else {
      // B-roll phủ lên lời: câu nhắc mã SP (hoặc cảnh có ý đồ hiện SP) → shot đúng mã
      const lineWithCode = sc.lines.filter((l) => arollPicks.has(l.id) && l.codes.length)
      const targets: { line: SpecLine; codes: string[] }[] = lineWithCode.map((l) => ({ line: l, codes: l.codes }))
      if (!targets.length && (intents.has('product-reveal') || intents.has('zoom-product') || sc.visual.productAppearance) && codes.length) {
        const l = sc.lines.find((x) => arollPicks.has(x.id))
        if (l) targets.push({ line: l, codes })
      }
      for (const tg of targets.slice(0, 2)) {
        // đầu video luôn thấy mặt host trước
        if (si === 0 && tg.line.id === sc.lines[0]?.id && sc.lines.length === 1) continue
        const h = shots({ codes: tg.codes, query: tg.line.text, exclude: usedShots, minLen: 1.2, images: true, limit: 1 })[0]
        if (!h || h.score < 2) continue
        const len = h.media.kind === 'image' ? Math.min(2, brollMax) : Math.min(brollMax, h.range[1] - h.range[0])
        broll.push({
          id: `${sc.id}.b${++bn}`,
          src: { mediaId: h.media.id, in: r2(h.range[0]), out: r2(h.media.kind === 'image' ? 0 : h.range[0] + len) },
          anchor: { at: 'line', lineId: tg.line.id, word: 1, offset: 0.1 },
          dur: r2(len),
          motion: h.media.kind === 'image' ? 'kenburns' : motion,
          why: h.why,
        })
        take(h)
      }
      // câu thiếu (partial): thêm một đoạn lấp ngắn sau lời
      if (status === 'partial') {
        const h = shots({ codes, exclude: usedShots, minLen: 1.5, images: true, limit: 1 })[0]
        if (h) {
          const len = h.media.kind === 'image' ? 2 : Math.min(2.5, h.range[1] - h.range[0])
          broll.push({ id: `${sc.id}.b${++bn}`, src: { mediaId: h.media.id, in: r2(h.range[0]), out: r2(h.media.kind === 'image' ? 0 : h.range[0] + len) }, anchor: { at: 'scene', offset: -0.01 }, dur: r2(len), motion, why: `lấp phần lời thiếu: ${h.why}` })
          take(h)
        }
      }
      if (intents.has('punch-in')) {
        const l = sc.lines.find((x) => arollPicks.has(x.id))
        if (l) fx.push({ kind: 'punch-in', anchor: { at: 'line', lineId: l.id, word: 2 }, dur: 1.4 })
      }
      const fillSec = status === 'partial' && broll.some((b) => b.anchor.at === 'scene') ? r2(broll.filter((b) => b.anchor.at === 'scene').reduce((s, b) => s + b.dur, 0)) : undefined
      const whyParts = [
        ...(picks.size < sc.lines.length ? [`thiếu ${sc.lines.length - picks.size}/${sc.lines.length} câu`] : []),
        ...(hostByVoice.length ? [`${hostByVoice.length} câu host chưa quay — dùng voice${hostByVoice.some((l) => picks.get(l.id)?.flags.includes('tts')) ? ' AI đọc thay' : ''}`] : []),
        ...(vo.length ? [`${vo.reduce((n, v) => n + v.lineIds.length, 0)} câu voice-over phủ B-roll`] : []),
      ]
      scenes.push({ sceneId: sc.id, status, aroll, vo, ...(fillSec ? { fillSec } : {}), broll, graphics, fx, why: whyParts.length ? whyParts.join(' · ') : undefined })
    }

    // chữ màn hình (cả cảnh chưa quay)
    const cur = scenes[scenes.length - 1]
    const fill = cur.fillSec ?? 0
    const free = sc.screenTexts.map((st) => ({ st, line: status !== 'not_shot' ? lineForText(st, sc.lines.filter((l) => picks.has(l.id))) : undefined }))
    const unanchored = free.filter((x) => !x.line)
    // nhiều chữ cùng một câu (vd 3 giá trong một câu) → hiện LẦN LƯỢT theo lúc host nói tới từng món
    const wordAt = new Map<ScreenText, { word: number; mention?: number }>()
    for (const line of new Set(free.map((x) => x.line).filter((l): l is SpecLine => Boolean(l)))) {
      const group = free.filter((x) => x.line === line)
      const heard = (picks.get(line.id)?.heard ?? line.text).split(/\s+/).filter(Boolean)
      const ms = group.map((x) => ({ st: x.st, m: mentionWord(x.st, heard, line.text) }))
      const known = ms.filter((x) => x.m != null).sort((a, b) => a.m! - b.m!)
      known.forEach((x, k) => wordAt.set(x.st, { word: k === 0 ? 0 : Math.min(heard.length - 1, known[k - 1].m! + 1), mention: x.m! }))
      const rest = ms.filter((x) => x.m == null)
      if (group.length > 1) rest.forEach((x, k) => wordAt.set(x.st, { word: Math.round(((k + (known.length ? 1 : 0)) * heard.length) / (rest.length + (known.length ? 1 : 0))) }))
    }
    free.forEach(({ st, line }) => {
      const g = graphicOf(st)
      if (!g) return
      let anchor: Anchor
      let dur: number | undefined
      let popAt: Anchor | undefined
      if (line) {
        const w = wordAt.get(st)
        anchor = { at: 'line', lineId: line.id, word: w?.word ?? 0, offset: w && w.word > 0 ? 0 : 0.15 }
        if (w?.mention != null) popAt = { at: 'line', lineId: line.id, word: w.mention }
      } else {
        const k = unanchored.findIndex((x) => x.st === st)
        const slot = status === 'not_shot' ? fill / Math.max(1, unanchored.length) : 2.2
        anchor = { at: 'scene', offset: r2(status === 'not_shot' ? k * slot + 0.2 : 0.3 + k * slot) }
        dur = r2(Math.max(1.4, slot - 0.2))
      }
      cur.graphics.push({ id: `${sc.id}.g${++gn}`, graphic: g, anchor, ...(dur ? { dur } : {}), slot: 'auto', fromScript: true })
      if (intents.has('pop') || g.kind === 'price') cur.fx.push({ kind: 'pop', anchor: popAt ?? anchor })
    })
    if (intents.has('whoosh') || intents.has('product-reveal')) cur.fx.push({ kind: 'whoosh', anchor: { at: 'scene', offset: 0 } })
    if (intents.has('flash') && si > 0) cur.transitionIn = 'flash'
    if (intents.has('shake')) cur.fx.push({ kind: 'shake', anchor: { at: 'scene', offset: 0.1 } })
    if (intents.has('logo-end') && si === spec.scenes.length - 1) cur.graphics.push({ id: `${sc.id}.g${++gn}`, graphic: { kind: 'endcard', logo: true }, anchor: { at: 'scene', offset: -2 }, dur: 2, slot: 'middle', fromScript: true })
  })

  const music = index.media.filter((m) => m.role === 'music').sort((a, b) => (b.durationSec ?? 0) - (a.durationSec ?? 0))[0]
  if (!music && style.audio.music.enabled) notes.push('Không có file nhạc nền — bản dựng không có nhạc.')
  return {
    v: 1,
    by: 'heuristic',
    scriptHash: spec.hash,
    indexHash: index.hash,
    aspect: input.aspect,
    scenes,
    subtitles: { on: style.text.subtitles.enabled, mode: 'line' },
    ...(music && style.audio.music.enabled ? { music: { mediaId: music.id, gain: 1, duck: true } } : {}),
    grade: { ...(style.effects.colorLook && style.effects.colorLook !== 'none' ? { look: style.effects.colorLook } : {}), amount: 0.6, autoBalance: true, matchRef: Boolean(input.hasReference) },
    notes,
  }
}
