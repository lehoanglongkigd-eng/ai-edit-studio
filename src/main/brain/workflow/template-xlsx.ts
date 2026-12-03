/**
 * FILE KỊCH BẢN MẪU (.xlsx) cho team — viết bằng jszip, không cần thư viện Excel.
 *  - Sheet "Kịch bản": STT | Cảnh | Thời lượng | Lời thoại Host | Voice | Chữ trên màn hình | Hình ảnh/Diễn xuất | Mã SP | Ghi chú quay
 *    (tên cột khớp bộ đọc của app: COL_PATTERNS trong ai/script.ts). Mẫu có 4 cảnh ví dụ; trang Kịch bản & Voice ghi kịch bản thật.
 *  - Sheet "Luật quay": quy tắc quay để app tự cắt/ghép được.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { ScriptDoc, ScriptDocScene } from '@shared/brain/script-doc'

type Cell = string | number | null
interface SheetRow {
  cells: Cell[]
  style?: number
  height?: number
}

const esc = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // ký tự điều khiển không hợp lệ trong XML (trừ tab/xuống dòng)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')

const colName = (i: number): string => {
  let n = i + 1
  let s = ''
  while (n > 0) {
    const r = (n - 1) % 26
    s = String.fromCharCode(65 + r) + s
    n = Math.floor((n - 1) / 26)
  }
  return s
}

/** Kiểu ô trong styles.xml */
const ST = { normal: 0, header: 1, body: 2, title: 3, wrap: 4, center: 5, bold: 6 } as const

function sheetXml(opts: { rows: SheetRow[]; widths: number[]; freezeRows?: number; merges?: string[] }): string {
  const { rows, widths, freezeRows, merges } = opts
  const lastCol = colName(Math.max(0, widths.length - 1))
  const view = freezeRows
    ? `<sheetView workbookViewId="0"><pane ySplit="${freezeRows}" topLeftCell="A${freezeRows + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${freezeRows + 1}" sqref="A${freezeRows + 1}"/></sheetView>`
    : '<sheetView workbookViewId="0"/>'
  const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')
  const body = rows
    .map((r, ri) => {
      const rn = ri + 1
      const cells = r.cells
        .map((c, ci) => {
          const ref = `${colName(ci)}${rn}`
          const s = r.style ?? ST.normal
          if (c === null || c === '') return s ? `<c r="${ref}" s="${s}"/>` : ''
          if (typeof c === 'number') return `<c r="${ref}" s="${s === ST.body ? ST.center : s}"><v>${c}</v></c>`
          return `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(c)}</t></is></c>`
        })
        .join('')
      const ht = r.height ? ` ht="${r.height}" customHeight="1"` : ''
      return `<row r="${rn}"${ht}>${cells}</row>`
    })
    .join('')
  const mc = merges?.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `<dimension ref="A1:${lastCol}${Math.max(1, rows.length)}"/>` +
    `<sheetViews>${view}</sheetViews>` +
    '<sheetFormatPr defaultRowHeight="15"/>' +
    `<cols>${cols}</cols>` +
    `<sheetData>${body}</sheetData>` +
    mc +
    '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>' +
    '</worksheet>'
  )
}

const STYLES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<fonts count="4">' +
  '<font><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/></font>' +
  '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>' +
  '<font><b/><sz val="14"/><color rgb="FF1F3864"/><name val="Calibri"/><family val="2"/></font>' +
  '<font><b/><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/></font>' +
  '</fonts>' +
  '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FF1F4E79"/><bgColor indexed="64"/></patternFill></fill></fills>' +
  '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>' +
  '<border><left style="thin"><color rgb="FFBFBFBF"/></left><right style="thin"><color rgb="FFBFBFBF"/></right><top style="thin"><color rgb="FFBFBFBF"/></top><bottom style="thin"><color rgb="FFBFBFBF"/></bottom><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="7">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
  '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
  '<xf numFmtId="0" fontId="3" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top" wrapText="1"/></xf>' +
  '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '</cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>'

/** Tiêu đề cột — khớp COL_PATTERNS (ai/script.ts): "Cảnh" = phân cảnh, "Lời thoại Host…" = câu host nói trước máy, "Voice…" = câu đọc thuyết minh */
export const TEMPLATE_HEADERS = [
  'STT',
  'Cảnh',
  'Thời lượng',
  'Lời thoại Host (nói trước máy)',
  'Voice (đọc thuyết minh)',
  'Chữ trên màn hình',
  'Hình ảnh/Diễn xuất',
  'Mã SP',
  'Ghi chú quay',
] as const
const WIDTHS = [6, 16, 11, 42, 42, 28, 40, 10, 28]

/** Một cảnh của file kịch bản .xlsx (theo thứ tự cột TEMPLATE_HEADERS, trừ STT) */
export type XlsxScene = ScriptDocScene
/** Một phương án kịch bản (một bảng) */
export type XlsxScript = ScriptDoc

/** 4 cảnh ví dụ: host nói · voice đọc · kết hợp · kêu gọi (minh hoạ GIÁ / MÃ / NGÀY / VOUCHER / CTA và #tag hiệu ứng) */
export const TEMPLATE_EXAMPLES: XlsxScene[] = [
  {
    scene: 'Deal sữa hạt',
    time: '0–5s',
    host: 'Máy làm sữa hạt A-100 từ 1 triệu 590 chỉ còn 900K! (cười, giơ máy về phía camera)',
    screenText: 'GIÁ: 1.590.000 → 900.000\nMÃ: A-100',
    visual: 'Host cầm máy A-100 giơ về phía camera, cười hào hứng.\n#zoom-sp #gach-gia',
    code: 'A-100',
    note: 'Quay 2 lần.',
  },
  {
    scene: 'Điểm nổi bật',
    time: '5–11s',
    vo: 'Lưỡi dao 8 cánh xay mịn trong 90 giây.\nTự vệ sinh sau mỗi lần dùng, không phải cọ rửa.',
    screenText: 'Xay mịn 90 giây\nTự vệ sinh',
    visual: 'Cận lưỡi dao, hạt xay mịn, rót sữa ra ly.\n#hien-tung-dong',
    code: 'A-100',
    note: 'Không cần quay host. B-roll: A-100_luoi-dao.mp4, A-100_rot-sua.mp4',
  },
  {
    scene: 'Ngày live',
    time: '11–17s',
    host: 'Hẹn cả nhà ngày 27/11 trên livestream Magic!',
    vo: 'Từ 9 giờ sáng đến 10 giờ tối, voucher 50K và 100K đang chờ bạn.',
    screenText: 'NGÀY: 27/11 9H–22H\nVOUCHER: 50K; 100K',
    visual: 'Host giơ bảng 27/11, chỉ tay vào lịch; câu sau chèn cảnh màn hình live.\n#nay',
  },
  {
    scene: 'Kêu gọi',
    time: '17–20s',
    host: 'Lưu lịch ngay, vào live Magic săn deal nhé!',
    screenText: 'CTA: Vào live ngay',
    visual: 'Host tiến sát camera, chỉ thẳng vào ống kính.\nKết bằng logo Magic.\n#punch-in #logo-cuoi',
    note: 'Nói to, rõ, dứt khoát',
  },
]

/** Nội dung sheet "Luật quay" (mỗi dòng một ô, < 160 ký tự để bộ đọc kịch bản bỏ qua; tiêu đề mục > 40 ký tự hoặc không chứa tên cột) */
export const SHOOTING_RULES: string[] = [
  'LUẬT QUAY ĐỂ APP TỰ CẮT & DỰNG',
  '',
  '1. TRƯỚC MỖI LẦN QUAY',
  '• Đọc to "Cảnh X lần Y" (vd "Cảnh 2 lần 1") rồi im 1 giây mới bắt đầu nói.',
  '• Nói đúng lời trong cột "Lời thoại Host" — app so lời nói với kịch bản để chọn lần quay.',
  '',
  '2. KHI NÓI SAI',
  '• Không cần dừng máy: im 1 giây rồi nói lại CẢ CÂU từ đầu.',
  '• App tự giữ lần nói đúng/hay nhất, bỏ đoạn hỏng.',
  '',
  '3. CÂU NÀO HOST NÓI TRƯỚC MÁY, CÂU NÀO ĐỌC THUYẾT MINH',
  '• Cột "Lời thoại Host": câu host nói trước máy — app lấy cả hình lẫn tiếng từ video quay host.',
  '• Cột "Voice": câu đọc thuyết minh — app phủ B-roll lên trên, không cần quay host.',
  '• Một ô có cả hai: đầu dòng ghi "Host:" hoặc "VO:" để đổi cách nói cho các câu phía sau.',
  '• Bảng chỉ có một cột "Lời thoại": app tự chọn — có lần quay host thì dùng, không thì dùng voice.',
  '',
  '4. THU ÂM GIỌNG ĐỌC (KHÔNG BẮT BUỘC)',
  '• Thu vào thư mục 03_Voice (.m4a / .mp3 / .wav), đọc đúng chữ trong cột Voice. Một file có thể chứa nhiều câu.',
  '• Không cần đặt tên theo cảnh — app nghe và tự khớp từng câu. Đọc sai: im 1 giây, đọc lại cả câu.',
  '• Chưa thu: app đọc bằng giọng AI (chọn giọng ở trang Kịch bản & Voice), lưu vào 03_Voice/AI.',
  '• Câu host chưa quay được: AI đọc thay, báo cáo đánh dấu "nên quay bổ sung".',
  '',
  '5. B-ROLL SẢN PHẨM',
  '• Mỗi sản phẩm quay ít nhất 2 cảnh B-roll, mỗi cảnh 3–5 giây (cận nắp, thao tác, thành phẩm…).',
  '• Câu đọc thuyết minh cần B-roll phủ kín: khoảng 1 cảnh cho mỗi 3 giây lời đọc.',
  '• Tên file bắt đầu bằng mã sản phẩm: A-100_can-nap.mp4, A-100_rot-sua.mp4.',
  '',
  '6. THƯ MỤC DỰ ÁN',
  '• 01_Kich-ban: file kịch bản (.xlsx/.docx)',
  '• 02_Quay-Host: video host nói theo kịch bản',
  '• 03_Voice: file thu giọng đọc (thư mục con AI/ là voice app tạo)',
  '• 04_B-roll: cảnh phụ, đặt tên theo mã sản phẩm',
  '• 05_San-pham: ảnh sản phẩm, ảnh giá, logo',
  '• 06_Nhac: nhạc nền',
  '• 07_Clip-mau: video mẫu muốn dựng giống',
  '• _NSV: thư mục của app — không sửa tay',
  '• KHÔNG để project Premiere, ảnh chụp màn hình, file nháp trong các thư mục quay.',
  '',
  '7. CÚ PHÁP CỘT "CHỮ TRÊN MÀN HÌNH" (mỗi chữ một dòng, hoặc cách nhau bằng dấu ;)',
  '• GIÁ: 1.590.000 → 900.000   (giá cũ → giá mới, app tự gạch giá cũ)',
  '• MÃ: A-100   ·   NGÀY: 27/11 9H–22H   ·   CTA: Vào live ngay   ·   VOUCHER: 50K; 100K',
  '',
  '8. TAG HIỆU ỨNG Ở CỘT "HÌNH ẢNH/DIỄN XUẤT"',
  '• #punch-in (phóng cận mặt)  #zoom-sp (zoom sản phẩm)  #gach-gia  #dem-nguoc',
  '• #hien-tung-chu  #hien-tung-dong  #logo-cuoi  #flash  #rung  #whoosh  #nay',
]

/** chiều cao hàng theo ô dài nhất (ước số dòng khi ngắt chữ theo bề rộng cột) */
function rowHeight(cells: Cell[]): number {
  let lines = 1
  cells.forEach((c, i) => {
    if (typeof c !== 'string' || !c) return
    const perLine = Math.max(4, Math.floor((WIDTHS[i] ?? 20) * 1.15))
    const n = c.split('\n').reduce((a, l) => a + Math.max(1, Math.ceil(l.length / perLine)), 0)
    lines = Math.max(lines, n)
  })
  return Math.min(300, Math.max(30, lines * 15 + 6))
}

const sceneCells = (s: XlsxScene, i: number): Cell[] => [
  i + 1,
  s.scene ?? null,
  s.time ?? null,
  s.host ?? null,
  s.vo ?? null,
  s.screenText ?? null,
  s.visual ?? null,
  s.code ?? null,
  s.note ?? null,
]

/**
 * Ghi file kịch bản .xlsx: sheet "Kịch bản" (mỗi phương án một bảng: dòng tiêu đề + hàng tên cột + mỗi cảnh một hàng)
 * và sheet "Luật quay". Đọc lại được bằng readScriptRows / readScriptVariants. Tạo thư mục cha nếu cần.
 */
export async function writeScriptXlsx(path: string, scripts: XlsxScript[], opts: { docTitle?: string } = {}): Promise<void> {
  const last = colName(WIDTHS.length - 1)
  const rows: SheetRow[] = []
  const merges: string[] = []
  scripts.forEach((sc, k) => {
    if (k > 0) rows.push({ cells: [] }, { cells: [] })
    rows.push({ cells: [sc.title.trim() || `KỊCH BẢN ${k + 1}`], style: ST.title, height: 26 })
    merges.push(`A${rows.length}:${last}${rows.length}`)
    rows.push({ cells: [...TEMPLATE_HEADERS], style: ST.header, height: 32 })
    sc.scenes.forEach((s, i) => {
      const cells = sceneCells(s, i)
      rows.push({ cells, style: ST.body, height: rowHeight(cells) })
    })
  })
  const sheet1 = sheetXml({ widths: WIDTHS, freezeRows: scripts.length === 1 ? 2 : undefined, merges, rows })
  const sheet2 = sheetXml({
    widths: [110],
    rows: SHOOTING_RULES.map((t, i) => ({ cells: [t || null], style: i === 0 ? ST.title : /^\d\./.test(t) ? ST.bold : ST.wrap })),
  })
  const JSZip = ((await import('jszip')) as unknown as { default: new () => JSZipLike }).default
  const zip = new JSZip()
  // gói OOXML không cần mục "thư mục" trong zip
  const add = (name: string, data: string): unknown => zip.file(name, data, { createFolders: false })
  add(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
      '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
      '</Types>',
  )
  add(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
      '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' +
      '</Relationships>',
  )
  add(
    'docProps/core.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
      `<dc:title>${esc(opts.docTitle ?? scripts[0]?.title ?? 'Kịch bản NSV')}</dc:title><dc:creator>NSV Edit</dc:creator>` +
      '</cp:coreProperties>',
  )
  add(
    'docProps/app.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>NSV Edit</Application></Properties>',
  )
  add(
    'xl/workbook.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<bookViews><workbookView activeTab="0"/></bookViews>' +
      '<sheets><sheet name="Kịch bản" sheetId="1" r:id="rId1"/><sheet name="Luật quay" sheetId="2" r:id="rId2"/></sheets>' +
      '</workbook>',
  )
  add(
    'xl/_rels/workbook.xml.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>' +
      '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '</Relationships>',
  )
  add('xl/styles.xml', STYLES)
  add('xl/worksheets/sheet1.xml', sheet1)
  add('xl/worksheets/sheet2.xml', sheet2)
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, buf)
}

/** Ghi file kịch bản mẫu .xlsx (tạo thư mục cha nếu cần) */
export async function writeScriptTemplate(path: string): Promise<void> {
  await writeScriptXlsx(path, [{ title: 'KỊCH BẢN 1: Tên video (sửa dòng này)', scenes: TEMPLATE_EXAMPLES }], { docTitle: 'Kịch bản mẫu NSV' })
}

interface JSZipLike {
  file(name: string, data: string, o?: { createFolders?: boolean }): unknown
  generateAsync(o: { type: 'nodebuffer'; compression?: 'DEFLATE' | 'STORE' }): Promise<Buffer>
}
