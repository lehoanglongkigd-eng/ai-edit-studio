/**
 * KHỚP MEDIA CÓ SẴN ↔ PHÂN CẢNH
 * Điểm = mức "phủ" của các từ có nghĩa trong tên file/thư mục/tag/mô tả của media
 * bởi nội dung phân cảnh (lời thoại + mô tả hình ảnh + từ khoá), có thưởng cho từ ghép
 * và tăng mạnh nếu LLM đã gợi ý đúng media đó.
 */
import { eyeDescription, notBroll } from '@shared/eye'
import type { Asset } from '@shared/schema/project'
import { grams, normalizeVi, splitFileName, tokenize } from '@shared/text-vi'

const GENERIC = new Set([
  'img', 'dsc', 'dscn', 'mov', 'mvi', 'vid', 'video', 'videos', 'clip', 'clips', 'final', 'copy', 'ban', 'sao',
  'media', 'footage', 'footages', 'broll', 'images', 'image', 'anh', 'hinh', 'photo', 'photos', 'pic', 'pexels',
  'stock', 'raw', 'export', 'new', 'untitled', 'screen', 'recording', 'download', 'downloads', 'desktop',
  'mp4', 'jpg', 'png', 'hd', 'fhd', '4k', '1080p', '720p', 'uhd', 'edit', 'v1', 'v2', 'audio', 'music', 'nhac',
])

export interface IndexedAsset {
  asset: Asset
  tokens: string[]
  bigrams: Set<string>
  /** mã sản phẩm trong tên file (vd "a091" từ "noi-lau-magic-a-091.jpg") */
  codes: Set<string>
  /** mã sản phẩm Mắt Thần đọc được trên hình (bao bì, thông số) */
  seenCodes: Set<string>
}

/** Mã sản phẩm dạng chữ + số ("A-091", "AC261", "MC 570") → khoá thường, không gạch: "a091", "ac261", "mc570" */
export function productCodes(s: string): Set<string> {
  return new Set([...s.matchAll(/(?<![\p{L}\d])([A-Za-z]{1,4})\s*-?\s*(\d{2,5})(?![\d])/gu)].map((m) => `${m[1]}${m[2]}`.toLowerCase()))
}

export function indexAsset(asset: Asset): IndexedAsset {
  const parts = asset.path.split(/[\\/]/)
  const name = parts.pop() ?? ''
  const folders = parts.slice(-2)
  // chữ/nhãn Mắt Thần đọc được (bao bì, thông số) cũng là từ khoá để khớp — không cần nằm trong mô tả
  const seen = asset.eye && !asset.description?.includes(eyeDescription(asset.eye)) ? eyeDescription(asset.eye) : ''
  const text = [splitFileName(name), ...folders.map(splitFileName), ...asset.tags, asset.description ?? '', seen].join(' ')
  const tokens = [...new Set(tokenize(text).filter((t) => t.length >= 2 && !/^\d+$/.test(t) && !GENERIC.has(t)))]
  const toks = tokenize(text).filter((t) => !GENERIC.has(t))
  const bigrams = new Set<string>()
  for (let i = 0; i + 1 < toks.length; i++) bigrams.add(`${toks[i]} ${toks[i + 1]}`)
  return { asset, tokens, bigrams, codes: productCodes(name.replace(/\.[^.]+$/, '')), seenCodes: productCodes((asset.eye?.text ?? []).join(' ; ')) }
}

export interface Query {
  unigrams: Set<string>
  bigrams: Set<string>
  /** mã sản phẩm nhắc tới trong phân cảnh */
  codes: Set<string>
}

export function buildQuery(...texts: (string | undefined | string[])[]): Query {
  const flat = texts.flatMap((t) => (Array.isArray(t) ? t : t ? [t] : []))
  const toks = tokenize(flat.join(' . '))
  const g = grams(toks)
  return {
    unigrams: new Set(g.filter((x) => !x.includes(' '))),
    bigrams: new Set(g.filter((x) => x.includes(' '))),
    codes: productCodes(flat.join(' ')),
  }
}

export function scoreAsset(q: Query, ia: IndexedAsset): number {
  if (!ia.tokens.length) return 0
  const hits = ia.tokens.filter((t) => q.unigrams.has(t)).length
  const cov = hits / ia.tokens.length
  let bigramHit = false
  for (const b of ia.bigrams) if (q.bigrams.has(b)) bigramHit = true
  // phủ một phần nhưng có ≥ 2 từ trùng vẫn đáng kể
  const partial = hits >= 2 ? 0.15 : 0
  return Math.min(1, cov * 0.8 + (bigramHit ? 0.2 : 0) + partial)
}

/** Tỉ lệ nội dung yêu cầu (chỉ dẫn kịch bản) được media đáp ứng — dùng cho chỉ dẫn [FOOTAGE: …] */
export function queryCoverage(q: Query, ia: IndexedAsset): number {
  const req = [...q.unigrams].filter((t) => t.length >= 2 && !GENERIC.has(t))
  if (!req.length) return 0
  const have = new Set(ia.tokens)
  return req.filter((t) => have.has(t)).length / req.length
}

export interface Candidate {
  asset: Asset
  score: number
  reason: string
}

export function rankAssets(
  q: Query,
  index: IndexedAsset[],
  opts: { kinds: Asset['kind'][]; suggested?: string[]; usage: Map<string, number>; avoidReuse: boolean; preferVideo: boolean },
): Candidate[] {
  const out: Candidate[] = []
  for (const ia of index) {
    if (!opts.kinds.includes(ia.asset.kind)) continue
    // người đang nói (tắt tiếng trông kỳ) / video đã dựng sẵn (có chữ, nhiều cắt) → không làm hình minh hoạ
    if (notBroll(ia.asset.eye)) continue
    // ảnh/clip ghi rõ mã sản phẩm KHÁC sản phẩm phân cảnh đang nói → không dùng (dễ gây hiểu nhầm giá)
    const codes = ia.codes.size ? ia.codes : ia.seenCodes
    if (q.codes.size && codes.size && ![...codes].some((c) => q.codes.has(c))) continue
    let score = scoreAsset(q, ia)
    let reason = score > 0 ? `khớp từ khoá: ${ia.tokens.filter((t) => q.unigrams.has(t)).slice(0, 4).join(', ')}` : 'không khớp từ khoá'
    const codeHit = [...ia.codes, ...ia.seenCodes].find((c) => q.codes.has(c))
    if (codeHit && score < 0.9) {
      score = 0.9
      reason = ia.codes.has(codeHit) ? `đúng mã sản phẩm ${codeHit.toUpperCase()}` : `Mắt Thần đọc thấy mã ${codeHit.toUpperCase()} trên hình`
    }
    const rank = opts.suggested?.indexOf(ia.asset.id) ?? -1
    if (rank >= 0) {
      score = Math.max(score, 0.92 - rank * 0.05)
      reason = 'AI gợi ý theo nội dung'
    }
    const used = opts.usage.get(ia.asset.id) ?? 0
    if (opts.avoidReuse && used > 0) score *= Math.pow(0.55, used)
    if (opts.preferVideo && ia.asset.kind === 'video') score *= 1.05
    out.push({ asset: ia.asset, score: Math.min(1, score), reason })
  }
  return out.sort((a, b) => b.score - a.score)
}

/** Nhận diện file nhạc nền theo tên/thư mục */
export function looksLikeMusic(asset: Asset): boolean {
  return /\b(music|nhac|bgm|beat|background|soundtrack|instrumental|nhac nen)\b/.test(normalizeVi(asset.path))
}
