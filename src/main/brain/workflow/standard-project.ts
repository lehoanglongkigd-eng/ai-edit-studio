/**
 * THƯ MỤC DỰ ÁN CHUẨN NSV — mỗi video một thư mục, chia sẵn chỗ để kịch bản, cảnh quay host, B-roll…
 * để app tự nhận ra file nào là gì (không cần chọn tay từng file).
 */
import { mkdir, readdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { stripDiacritics } from '../script/numbers-vi'
import { writeScriptTemplate } from './template-xlsx'

export type ProjectDirRole = 'script' | 'host' | 'voice' | 'broll' | 'product' | 'music' | 'reference' | 'app'

export const STANDARD_DIRS: readonly { dir: string; role: ProjectDirRole }[] = [
  { dir: '01_Kich-ban', role: 'script' },
  { dir: '02_Quay-Host', role: 'host' },
  { dir: '03_Voice', role: 'voice' },
  { dir: '04_B-roll', role: 'broll' },
  { dir: '05_San-pham', role: 'product' },
  { dir: '06_Nhac', role: 'music' },
  { dir: '07_Clip-mau', role: 'reference' },
  { dir: '_NSV', role: 'app' },
]

/** Tên thư mục (đã bỏ dấu, bỏ số thứ tự đầu) → vai trò. Nhận cả cách đặt tên lỏng: "Quay host", "B roll", "San pham", "Nhạc nền"… */
const ROLE_PATTERNS: [ProjectDirRole, RegExp][] = [
  ['app', /^nsv$/],
  ['script', /^(kich ban|kichban|script|scripts|kb)\b/],
  ['host', /^(quay host|host|a roll|aroll|quay chinh|video host|footage host)\b/],
  ['voice', /^(voice|vo|voice over|thu am|giong doc|loi doc|thuyet minh|long tieng)\b/],
  ['broll', /^(b roll|broll|canh phu|footage phu)\b/],
  ['product', /^(san pham|sanpham|product|products|anh san pham|anh sp|hinh san pham|sp)\b/],
  ['music', /^(nhac|music|am nhac|bgm|audio|am thanh)\b/],
  ['reference', /^(clip mau|video mau|mau tham khao|tham khao|reference|ref|mau)\b/],
]

/** Vai trò của một thư mục theo tên (không phân biệt dấu/hoa thường); null nếu không nhận ra */
export function dirRole(name: string): ProjectDirRole | null {
  const n = stripDiacritics(name)
    .toLowerCase()
    .replace(/[\s._\-–—]+/g, ' ')
    .trim()
    .replace(/^\d+\s*/, '')
  if (!n) return null
  for (const [role, re] of ROLE_PATTERNS) if (re.test(n)) return role
  return null
}

const GUIDE = `HƯỚNG DẪN THƯ MỤC DỰ ÁN NSV
============================

01_Kich-ban   Kịch bản (.xlsx / .docx). Dùng file Kich-ban-mau.xlsx: mỗi hàng một cảnh,
              cột "Lời thoại Host" là câu host nói trước máy, cột "Voice" là câu đọc thuyết minh.
02_Quay-Host  Video host nói theo kịch bản. Trước mỗi lần quay đọc "Cảnh X lần Y", im 1 giây.
              Nói sai: im 1 giây rồi nói lại CẢ CÂU, không cần dừng máy.
03_Voice      File thu giọng đọc các câu cột Voice (không bắt buộc). Chưa thu thì app đọc bằng
              giọng AI và lưu vào 03_Voice/AI.
04_B-roll     Cảnh phụ. Mỗi sản phẩm ≥ 2 cảnh, mỗi cảnh 3–5 giây.
              Tên file bắt đầu bằng mã sản phẩm: A-100_can-nap.mp4
05_San-pham   Ảnh sản phẩm, ảnh giá, logo.
06_Nhac       Nhạc nền.
07_Clip-mau   Video mẫu muốn dựng giống (nhịp, chữ, hiệu ứng).
_NSV          Thư mục của app (bản dựng, báo cáo, bộ nhớ đệm) — không sửa tay.

KHÔNG để project Premiere, ảnh chụp màn hình, file nháp trong các thư mục quay.
Xem thêm sheet "Luật quay" trong file kịch bản mẫu.
`

/** Thư mục rỗng (bỏ qua file rác của hệ điều hành) */
async function isEmptyDir(path: string): Promise<boolean> {
  const entries = await readdir(path)
  return entries.every((e) => e === '.DS_Store' || e === 'Thumbs.db' || e === 'desktop.ini')
}

/**
 * Tạo thư mục dự án chuẩn `parentDir/name` (+ kịch bản mẫu + HUONG-DAN.txt). Trả về đường dẫn thư mục dự án.
 * Không ghi đè: thư mục đã có dữ liệu → báo lỗi.
 */
export async function createStandardProject(parentDir: string, name: string): Promise<string> {
  const clean = name.trim()
  if (!clean || clean === '.' || clean === '..' || /[/\\:*?"<>|]/.test(clean)) throw new Error(`Tên dự án "${name}" không hợp lệ — không dùng các ký tự / \\ : * ? " < > |.`)
  const root = join(parentDir, clean)
  const st = await stat(root).catch(() => null)
  if (st) {
    if (!st.isDirectory()) throw new Error(`Đã có một file tên "${clean}" ở thư mục này — chọn tên dự án khác.`)
    if (!(await isEmptyDir(root))) throw new Error(`Thư mục "${root}" đã có dữ liệu — app không ghi đè. Hãy chọn tên dự án khác.`)
  }
  for (const d of STANDARD_DIRS) await mkdir(join(root, d.dir), { recursive: true })
  await writeScriptTemplate(join(root, '01_Kich-ban', 'Kich-ban-mau.xlsx'))
  await writeFile(join(root, 'HUONG-DAN.txt'), GUIDE, 'utf8')
  return root
}
