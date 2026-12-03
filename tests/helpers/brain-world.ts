/**
 * THẾ GIỚI GIẢ cho test bộ não: kịch bản 3 cảnh (cảnh 3 chưa quay), 2 file host có lời (có lần nói hỏng, slate),
 * 2 video B-roll, 1 ảnh SP lớn, 1 ảnh nhỏ, 1 ảnh có người, nhạc. Không cần file thật — trình dựng chỉ đọc chỉ mục.
 */
import type { Edl } from '@shared/brain/edl'
import type { MediaEntry, MediaIndex, Shot, TakeIndex, TranscriptChunk } from '@shared/brain/media-index'
import type { QaProblem } from '@shared/brain/report'
import type { ScriptSpec } from '@shared/brain/script-spec'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import type { EditingStyle } from '@shared/schema/style'
import { compileEdl, type CompileResult } from '../../src/main/brain/compile/compile'
import { offlineEdl } from '../../src/main/brain/heuristic/offline-brain'
import { buildTakeIndex } from '../../src/main/brain/index/take-index'
import { qaCheck } from '../../src/main/brain/qa/qa'
import { buildScriptSpec } from '../../src/main/brain/script/spec'

export const SCRIPT_HTML = `<table>
<tr><th>Cảnh</th><th>Lời thoại Host</th><th>Text trên màn hình</th><th>Hình ảnh/Diễn xuất</th></tr>
<tr><td>1. Mở đầu</td><td>Black Friday đại tiệc sale lớn nhất năm của Magic chính thức đổ bộ!</td><td>BLACK FRIDAY</td><td>Host nói vào máy, chữ nảy lên</td></tr>
<tr><td>2. Giá</td><td>Máy làm sữa hạt A-100 chỉ còn 900K. Nồi chiên không dầu A-105 chỉ còn 1 triệu 4.</td><td>A-100: 900K
A-105: 1.400K</td><td>Cận sản phẩm, zoom SP</td></tr>
<tr><td>3. Voucher</td><td>Voucher độc quyền chỉ có trên livestream của Magic.</td><td>VOUCHER: 50K; 100K</td><td>Cảnh sản phẩm</td></tr>
</table>`

const chunk = (text: string, at: number, flags: TranscriptChunk['flags'] = [], step = 0.32): TranscriptChunk => {
  const ws = text.split(' ').map((t, i) => ({ t, s: +(at + i * step).toFixed(2), e: +(at + i * step + step * 0.8).toFixed(2) }))
  return { in: at, out: ws[ws.length - 1].e, text, words: ws, flags }
}

const shot = (mediaId: string, i: number, a: number, b: number, o: Partial<Shot> = {}): Shot => ({
  id: `${mediaId}#${i}`,
  in: a,
  out: b,
  type: 'other',
  summary: '',
  codes: [],
  quality: { score: 0.75 },
  usable: [[a + 0.1, b - 0.1]],
  faceBand: null,
  people: false,
  source: 'heuristic',
  ...o,
})

export function worldMedia(): MediaEntry[] {
  return [
    {
      id: 'hostA',
      path: '/w/C001.MP4',
      name: 'C001.MP4',
      kind: 'video',
      role: 'host',
      durationSec: 14,
      width: 1080,
      height: 1920,
      hasAudio: true,
      eyeRole: 'talking',
      faceBox: [0.4, 0.3, 0.2, 0.12],
      codes: [],
      transcript: [
        chunk('Cảnh một lần một', 0.2, ['slate']),
        chunk('Black Friday đại tiệc sale lớn nhất năm của Magic chính thức đổ bộ', 2),
        chunk('Từ từ để mình uống nước', 8.5),
      ],
      shots: [shot('hostA', 0, 0, 14, { type: 'host', people: true, faceBand: 'middle' })],
    },
    {
      id: 'hostB',
      path: '/w/C002.MP4',
      name: 'C002.MP4',
      kind: 'video',
      role: 'host',
      durationSec: 16,
      width: 1080,
      height: 1920,
      hasAudio: true,
      eyeRole: 'talking',
      faceBox: [0.4, 0.3, 0.2, 0.12],
      codes: [],
      transcript: [
        chunk('Máy làm sữa hạt chỉ còn', 0.5),
        chunk('Máy làm sữa hạt A100 chỉ còn 900k Nồi chiên không dầu A105 chỉ còn 1 triệu tư', 4),
      ],
      shots: [shot('hostB', 0, 0, 16, { type: 'host', people: true, faceBand: 'middle' })],
    },
    { id: 'broll1', path: '/w/C010.MP4', name: 'C010.MP4', kind: 'video', role: 'broll', durationSec: 9, width: 2160, height: 3840, hasAudio: false, eyeRole: 'product', codes: [], shots: [shot('broll1', 0, 0, 9, { type: 'product-closeup', summary: 'cận máy làm sữa hạt' })] },
    { id: 'broll2', path: '/w/C011.MP4', name: 'C011.MP4', kind: 'video', role: 'broll', durationSec: 12, width: 2160, height: 3840, hasAudio: false, eyeRole: 'scene', codes: [], shots: [shot('broll2', 0, 0, 6, { type: 'lifestyle' }), shot('broll2', 1, 6, 12, { type: 'hands-demo' })] },
    { id: 'imgBig', path: '/w/A-105.jpg', name: 'A-105.jpg', kind: 'image', role: 'product', width: 2000, height: 2000, hasAudio: false, codes: ['A-105'], shots: [shot('imgBig', 0, 0, 0, { type: 'product-closeup', usable: [], codes: ['A-105'] })] },
    { id: 'imgSmall', path: '/w/thumb-370.jpg', name: 'thumb-370.jpg', kind: 'image', role: 'product', width: 370, height: 370, hasAudio: false, codes: [], shots: [shot('imgSmall', 0, 0, 0, { type: 'product-closeup', usable: [] })] },
    { id: 'imgPerson', path: '/w/host-still.jpg', name: 'host-still.jpg', kind: 'image', role: 'product', width: 2000, height: 2000, hasAudio: false, eyeRole: 'person', codes: [], shots: [shot('imgPerson', 0, 0, 0, { type: 'other', usable: [], people: true })] },
    { id: 'music', path: '/w/nhac.mp3', name: 'nhac.mp3', kind: 'audio', role: 'music', durationSec: 60, hasAudio: true, codes: [] },
  ]
}

export interface World {
  spec: ScriptSpec
  index: MediaIndex
  takes: TakeIndex
  style: EditingStyle
  draft: Edl
  compile(e: Edl): CompileResult
  check(e: Edl): QaProblem[]
}

export async function makeWorld(): Promise<World> {
  const spec = await buildScriptSpec({ text: SCRIPT_HTML })
  const index: MediaIndex = { v: 1, media: worldMedia(), ignored: [], hash: 'world' }
  const hosts = index.media.filter((m) => m.role === 'host')
  const takes = buildTakeIndex(spec.scenes.flatMap((s) => s.lines), hosts).index
  const style = BUILTIN_STYLES[0]
  const draft = offlineEdl({ spec, index, takes, style, aspect: '9:16' })
  const compile = (e: Edl): CompileResult => compileEdl({ edl: e, spec, index, style, runId: 'test', projectName: 'Thử' })
  return { spec, index, takes, style, draft, compile, check: (e) => qaCheck({ edl: e, spec, index, takes, compiled: compile(e) }) }
}
