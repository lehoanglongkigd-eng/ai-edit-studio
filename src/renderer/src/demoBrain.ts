/**
 * DỮ LIỆU MẪU cho bản xem thử trên trình duyệt (`npm run dev:web` → ?demo&brain): thẻ "AI hiểu được" và báo cáo
 * bản dựng của bộ não 0.5 — để duyệt giao diện mà không cần Electron, ffmpeg hay Claude.
 */
import type { BrainReport } from '@shared/brain/report'
import type { ProjectScanResult, QuickScriptInfo } from '@shared/ipc'

export const DEMO_ROOT = '/Demo/Teaser Black Friday'

export function demoScan(root = DEMO_ROOT): ProjectScanResult {
  const host = (n: number, d: number) => ({ path: `${root}/02_Quay-Host/C50${n}.MP4`, name: `C50${n}.MP4`, kind: 'video' as const, role: 'host' as const, why: 'thư mục 02_Quay-Host', durationSec: d })
  const broll = (n: number, d: number) => ({ path: `${root}/04_B-roll/C50${n}.MP4`, name: `C50${n}.MP4`, kind: 'video' as const, role: 'broll' as const, why: 'thư mục 04_B-roll', durationSec: d })
  return {
    root,
    standard: true,
    script: {
      path: `${root}/01_Kich-ban/Kich-ban-teaser.xlsx`,
      scenes: 6,
      lines: 11,
      screenTexts: 14,
      variants: 2,
      lint: [
        { sceneId: 's3', severity: 'warn', code: 'price-mismatch', message: 'Cảnh 3: lời thoại nói "300K" nhưng cột chữ ghi "MC-570: 30" — kiểm tra lại giá.' },
        { sceneId: 's5', severity: 'warn', code: 'placeholder', message: 'Cảnh 5: còn chỗ trống "4.XXX" trong cột chữ trên màn hình.' },
      ],
    },
    scriptCandidates: [`${root}/01_Kich-ban/Kich-ban-teaser.xlsx`, `${root}/01_Kich-ban/Kich-ban-teaser.docx`],
    files: [
      host(20, 31.2), host(21, 18.4), host(28, 14.9), host(29, 12.1), host(31, 15.6), host(32, 13.3), host(33, 11.8),
      broll(22, 9.4), broll(23, 12.0), broll(24, 7.7), broll(26, 10.2), broll(27, 8.8),
      { path: `${root}/03_Voice/voice-canh3.m4a`, name: 'voice-canh3.m4a', kind: 'audio', role: 'voice', why: 'thư mục 03_Voice', durationSec: 9.6 },
      { path: `${root}/03_Voice/thu-am-02.m4a`, name: 'thu-am-02.m4a', kind: 'audio', role: 'voice', why: 'thư mục 03_Voice', durationSec: 7.2 },
      { path: `${root}/05_San-pham/A-105.png`, name: 'A-105.png', kind: 'image', role: 'product', why: 'thư mục 05_San-pham' },
      { path: `${root}/05_San-pham/logo-magic.png`, name: 'logo-magic.png', kind: 'image', role: 'logo', why: 'tên file có "logo"' },
      { path: `${root}/06_Nhac/beat-sale.mp3`, name: 'beat-sale.mp3', kind: 'audio', role: 'music', why: 'thư mục 06_Nhac', durationSec: 62 },
      { path: `${root}/07_Clip-mau/mau-teaser.mp4`, name: 'mau-teaser.mp4', kind: 'video', role: 'reference', why: 'thư mục 07_Clip-mau', durationSec: 24 },
      { path: `${root}/04_B-roll/IMG_2231.MOV`, name: 'IMG_2231.MOV', kind: 'video', role: 'unknown', why: 'không rõ — không có tiếng nói, không có mã SP', durationSec: 4.1 },
    ],
    ignored: [
      { path: `${root}/Goc/AutoEdit/review/frame_12s.jpg`, reason: 'ảnh chụp khung hình (review)' },
      { path: `${root}/Goc/Adobe Premiere Pro Auto-Save/Teaser.prproj`, reason: 'thư mục Auto-Save của Premiere' },
      { path: `${root}/Goc/THUMBNAIL-MAGIC-65-370x370.jpg`, reason: 'ảnh tĩnh trong workspace Premiere' },
    ],
    estimateUsd: 0.75,
    speech: { host: 6, vo: 4, auto: 1, voiceFiles: 2, aiReady: 1, aiTts: null, aiDir: `${root}/03_Voice/AI` },
    warnings: [],
  }
}

export function demoReport(): BrainReport {
  const take = (takeId: string, mediaName: string, a: number, b: number, heard: string, score: number, chosen: boolean, kind: 'host' | 'voice' | 'ai' = 'host') => ({ takeId, mediaName, in: a, out: b, heard, score, chosen, kind })
  return {
    v: 1,
    by: 'claude',
    model: 'claude-opus-5-5',
    startedAt: new Date(Date.now() - 214_000).toISOString(),
    finishedAt: new Date().toISOString(),
    durationSec: 214,
    costUsd: 0.82,
    summary: 'Dựng 6 cảnh theo Kịch bản 2 (khớp 60% lời đã quay). Mở đầu bằng lần quay C5020 tự tin nhất; cảnh voucher chưa quay nên dùng B-roll cận sản phẩm + chữ voucher nảy theo lời.',
    scenes: [
      {
        sceneId: 's1', label: 'Mở đầu', status: 'ok', startSec: 0, durationSec: 6.1,
        lines: [{ lineId: 's1.l1', text: 'Black Friday đại tiệc sale lớn nhất năm của Magic chính thức đổ bộ!', covered: true, delivery: 'host', via: 'host', takes: [take('t1', 'C5020.MP4', 22.5, 28.6, 'black friday đại tiệc sale lớn nhất năm của magic chính thức đổ bộ', 0.94, true), take('t2', 'C5020.MP4', 3.1, 9.0, 'black friday đại tiệc sale lớn nhất năm', 0.71, false), take('t3', 'C5008.MP4', 1.2, 7.4, 'black friday đại tiệc sale lớn nhất năm của magic', 0.66, false)] }],
        brollNames: [], graphics: ['Tiêu đề · BLACK FRIDAY'], why: 'Lần quay cuối, đủ câu, năng lượng tốt nhất', problems: [],
      },
      {
        sceneId: 's2', label: 'Giá sốc', status: 'ok', startSec: 6.1, durationSec: 10.2,
        lines: [
          { lineId: 's2.l1', text: 'Máy làm sữa hạt A-100 chỉ còn 900K.', covered: true, delivery: 'host', via: 'host', takes: [take('t4', 'C5021.MP4', 2.6, 6.9, 'máy làm sữa hạt a100 chỉ còn 900k', 0.9, true), take('t5', 'C5021.MP4', 13.1, 17.0, 'máy làm sữa hạt chỉ còn', 0.52, false)] },
          { lineId: 's2.l2', text: 'Lưỡi dao tám cánh xay mịn trong chín mươi giây.', covered: true, delivery: 'vo', via: 'voice', takes: [take('t6', 'voice-canh3.m4a', 0.3, 3.4, 'lưỡi dao tám cánh xay mịn trong chín mươi giây', 0.93, true, 'voice')] },
        ],
        brollNames: ['C5023.MP4', 'C5027.MP4'], graphics: ['Giá · A-100 900K', 'Giá · A-105 1.400K'], problems: [{ severity: 'info', code: 'zoom', message: 'Zoom cận SP ở chữ "A-105"', at: 11.4 }],
      },
      {
        sceneId: 's3', label: 'Voucher độc quyền', status: 'partial', startSec: 16.3, durationSec: 4.5,
        lines: [{ lineId: 's3.l1', text: 'Voucher độc quyền chỉ có trên livestream của Magic.', covered: true, delivery: 'host', via: 'ai', takes: [take('t9', 's3-l1-1a2b3c4d.m4a', 0.25, 3.9, 'Voucher độc quyền chỉ có trên livestream của Magic.', 0.7, true, 'ai')] }],
        brollNames: ['C5026.MP4'], graphics: ['Voucher · 50K; 100K'], why: 'Câu host chưa quay — AI đọc thay, hình B-roll cận sản phẩm + chữ voucher', problems: [{ severity: 'info', code: 'ai-read-host', message: 'Câu host «Voucher độc quyền…» do AI đọc thay — nên quay bổ sung', at: 16.3 }],
      },
    ],
    scriptLint: demoScan().script!.lint,
    ignored: demoScan().ignored,
    qa: [],
    warnings: ['Lời host đã quay khớp «Kịch bản 2» (60%) hơn «Kịch bản 1» (38%) → app dựng theo «Kịch bản 2».'],
    timings: { scan: 0.4, index: 96, think: 104, assemble: 9 },
  }
}

/** Bản xem thử trên trình duyệt: đếm ô «Ghi nhanh» gần đúng (bản desktop dùng bộ đọc thật của bộ não) */
export function demoQuickScript(text: string, speakingRate: number): QuickScriptInfo {
  const scenes = text
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((b) => b.split('\n').map((l) => l.trim()).filter(Boolean))
    .filter((b) => b.length)
  const label = /^(chữ|chu|tiêu đề|tieu de|text|hình|hinh|hình ảnh|nhạc|nhac)\s*[:：]/i
  const spoken = scenes.map((b) => b.filter((l) => !label.test(l)))
  const all = spoken.flat()
  const host = all.filter((l) => /^host\s*[:：]/i.test(l)).length
  const words = all.reduce((n, l) => n + l.replace(/^(host|vo|voice)\s*[:：]/i, '').split(/\s+/).filter(Boolean).length, 0)
  if (!all.length) return { script: null, speech: null, estSec: 0 }
  return {
    script: { path: '', scenes: spoken.filter((b) => b.length).length, lines: all.length, screenTexts: scenes.flat().length - all.length, lint: [], variants: 1, quick: true },
    speech: { host, vo: all.length - host, auto: 0, voiceFiles: 0, aiReady: 0, aiTts: null, aiDir: `${DEMO_ROOT}/03_Voice/AI` },
    estSec: Math.round((words / (speakingRate > 0 ? speakingRate : 4)) * 10) / 10,
  }
}
