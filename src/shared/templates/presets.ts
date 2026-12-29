/**
 * (0.18) CÁC MẪU CÓ SẴN. Ba mẫu gốc (Kiến thức, Beauty, Thời sự) là ba bộ khung dựng; các mẫu còn lại là «mẫu đã học» soạn sẵn: mỗi mẫu một
 * cách kể (`guide`, Claude đọc lúc viết lời hoặc xếp cảnh), một nhịp cắt, một không khí nhạc, một kiểu chữ, nhiều hay ít tiếng động. Nhờ vậy
 * chúng đi đúng con đường của mẫu người dùng tự dạy, chỉ khác là không xoá được. Mã bắt đầu bằng `nsv_`.
 */
import type { CapcutLook, CapcutStyle } from '../capcut-style'
import type { TransitionType } from '../schema/project'
import type { VideoForm } from './form'
import type { CardArt } from './say'

export interface Preset extends CardArt {
  id: string
  name: string
  /** câu vẽ trên hình đại diện */
  say: string
  /** mẫu này hợp chuyện gì, một câu */
  note: string
  form: VideoForm
  style: CapcutStyle
}

type Own = Omit<CapcutStyle, 'id' | 'name' | 'from' | 'createdAt' | 'music' | 'transitions' | 'form' | 'moves'> & { moves?: TransitionType[] }
const preset = (id: string, form: VideoForm, name: string, say: string, note: string, tint: [string, string], art: string, own: Own): Preset => ({
  id: `nsv_${id}`,
  name,
  say,
  note,
  art,
  tint,
  form,
  style: { id: `nsv_${id}`, name, form, from: [], createdAt: '', music: [], transitions: [], ...own },
})

/** chữ có chân, trắng, đứng trên cao: cho video kể chuyện */
const STORY: CapcutLook = { css: { id: 'lora', weight: 700 }, size: 13.5, color: '#FFFFFF', upper: false, y: 0.42 }
/** chữ nhỏ trên nền trắng bo góc như dòng nhật ký */
const DIARY: CapcutLook = { css: { id: 'quicksand', weight: 700 }, size: 10.5, color: '#2B2118', background: { color: '#FFFFFF', radius: 0.45 }, upper: false, y: -0.3 }
/** chữ to trắng viền đen giữa hình */
const POSTER: CapcutLook = { css: { id: 'montserrat', weight: 900 }, size: 16, color: '#FFFFFF', stroke: { color: '#111111', width: 0.12 }, upper: true, y: -0.24 }

export const PRESETS: Preset[] = [
  // ───── có giọng đọc ─────
  preset('canh-bao', 'voice', 'Cảnh báo', 'Đừng làm vậy với bếp ga', 'Nêu mối nguy, dấu hiệu nhận ra, rồi việc cần làm ngay.', ['#f3bd4c', '#c05a1f'], 'M21.73 18l-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3M12 9v4M12 17h.01', {
    kind: 'knowledge', shotSec: 1.8, hookShotSec: 0.9, transPerMin: 8, moves: ['flash', 'whip-left', 'zoom-in'], mood: 'dramatic', look: 'box', tone: 'night', sfx: 'many', stickers: true,
    guide: [
      'Video cảnh báo an toàn, căng mà điềm tĩnh: cho thấy mối nguy trước, rồi dấu hiệu, rồi cách xử lý. Nhạc hồi hộp, cắt nhanh lúc mở đầu.',
      'Câu đầu là lời cảnh báo thẳng vào một việc nhiều người vẫn làm hằng ngày, không chào hỏi.',
      'Các ý đi theo thứ tự: vì sao nguy hiểm, dấu hiệu nào nhận ra, làm gì ngay, lần sau tránh ra sao. Nhãn là việc của ý đó, VD «VÌ SAO», «DẤU HIỆU», «LÀM NGAY».',
      'Giữ đúng sự thật, không hù doạ quá mức. Câu kết mời gửi cho người nhà.',
    ],
  }),
  preset('tung-buoc', 'voice', 'Từng bước', 'Vệ sinh bếp ga trong 5 bước', 'Mỗi ý là một bước, xem xong làm theo được ngay.', ['#c4e6b8', '#5b9b69'], 'M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0ZM20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0ZM16 17h4M4 13h4', {
    kind: 'knowledge', shotSec: 2.6, hookShotSec: 1.6, transPerMin: 6, moves: ['slide-left', 'zoom-in'], mood: 'daily', look: 'box', tone: 'leaf', sfx: 'few', stickers: true,
    guide: [
      'Video hướng dẫn làm theo được ngay, giọng bình tĩnh, nhạc nền nhẹ. Hình luôn là đúng thao tác đang nói.',
      'Mở đầu khoe kết quả làm xong trong một câu, rồi vào bước 1 luôn.',
      'Mỗi ý là một bước, đúng thứ tự làm thật. Nhãn ghi «Bước 1», «Bước 2»… Tít bắt đầu bằng động từ, VD «Khoá van trước».',
      'Mỗi bước nói làm gì, làm thế nào, và một lỗi hay gặp ở bước đó.',
      'Câu kết nhắc lại các bước thật ngắn và mời lưu lại để làm theo.',
    ],
  }),
  preset('so-sanh', 'voice', 'So sánh', 'Bếp ga hay bếp từ?', 'Đặt hai lựa chọn cạnh nhau, nói rõ ai hợp cái nào.', ['#c1d4f7', '#5d7ec8'], 'M12 3v18M19 8l3 8a5 5 0 0 1-6 0zV7M3 7h1a17 17 0 0 0 8-2 17 17 0 0 0 8 2h1M5 8l3 8a5 5 0 0 1-6 0zV7M7 21h10', {
    kind: 'knowledge', shotSec: 2.2, hookShotSec: 1.4, transPerMin: 9, moves: ['slide-left', 'slide-right'], mood: 'review', look: 'box', tone: 'navy', sfx: 'few', stickers: true,
    guide: [
      'Video so sánh công bằng giữa hai lựa chọn, giọng tỉnh táo như người bạn rành đồ. Nhạc hiện đại, nhẹ.',
      'Cả bài là một màn so sánh, dù viết bao nhiêu video: chỉ đổi thứ đem ra so hoặc người đang phải chọn.',
      'Câu đầu nêu đúng chỗ người xem đang phân vân.',
      'Mỗi ý so một điểm (giá, điện, dễ dùng, an toàn…) và nói cả hai bên trong cùng ý đó. Nhãn là điểm đang so.',
      'Không dìm bên nào, không nêu tên hãng khác nếu người dùng không đưa. Câu kết nói rõ ai nên chọn cái nào.',
    ],
  }),
  preset('review', 'voice', 'Review thẳng', 'Nồi chiên này có đáng mua?', 'Kể cả chỗ thích lẫn chỗ chưa ưng, giọng như nhắn cho bạn.', ['#9a88cf', '#4a3f7e'], 'M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88ZM7 10v12', {
    kind: 'knowledge', shotSec: 2.4, hookShotSec: 1.5, transPerMin: 5, moves: ['zoom-in', 'fade'], mood: 'review', look: 'slim', sfx: 'few', stickers: false,
    guide: [
      'Video review thẳng thắn, thân như nhắn tin cho bạn. Nhạc nhẹ hiện đại, hình cận tay đang dùng đồ.',
      'Câu đầu là điều bất ngờ nhất, hoặc câu hỏi ai định mua cũng hỏi.',
      'Các ý: ấn tượng đầu, điều đáng tiền nhất, một điều chưa ưng, hợp với ai.',
      'Luôn có một điểm chưa ưng, nói nhẹ và thật. Không khen suông, không dùng giọng quảng cáo.',
      'Chỉ kể điều có trong thông tin người dùng đưa hoặc thấy trên hình, không bịa số ngày đã dùng, số tiền đã mua.',
    ],
  }),
  preset('mo-hop', 'voice', 'Mở hộp', 'Trong hộp có gì?', 'Khui hàng, lướt từng món, bật thử ngay.', ['#e6c9f5', '#9d69c9'], 'M12 22v-9M15.17 2.21a1.67 1.67 0 0 1 1.63 0L21 4.57a1.93 1.93 0 0 1 0 3.36L8.82 14.79a1.655 1.655 0 0 1-1.64 0L3 12.43a1.93 1.93 0 0 1 0-3.36zM20 13v3.87a2.06 2.06 0 0 1-1.11 1.83l-6 3.08a1.93 1.93 0 0 1-1.78 0l-6-3.08A2.06 2.06 0 0 1 4 16.87V13M21 12.43a1.93 1.93 0 0 0 0-3.36L8.83 2.2a1.64 1.64 0 0 0-1.63 0L3 4.57a1.93 1.93 0 0 0 0 3.36l12.18 6.86a1.636 1.636 0 0 0 1.63 0z', {
    kind: 'knowledge', shotSec: 1.7, hookShotSec: 1, transPerMin: 13, moves: ['slide-up', 'zoom-in', 'whip-left'], mood: 'happy', look: 'box', tone: 'plum', sfx: 'many', stickers: true,
    guide: [
      'Video khui hàng vui và nhanh, hồi hộp như đang mở quà. Nhạc tươi, nhiều tiếng động nhỏ, hình cận tay mở hộp.',
      'Câu đầu giữ lại một bất ngờ, chưa nói hết trong hộp có gì.',
      'Các ý đi theo thứ tự mở thật: vỏ hộp, món chính, phụ kiện, bật thử lần đầu. Nhãn là tên món.',
      'Câu ngắn, mỗi món một câu nhận xét. Câu kết nói món này hợp với ai.',
    ],
  }),
  preset('chot-don', 'voice', 'Chốt đơn', 'Đáng tiền ở chỗ nào?', 'Nêu đúng nỗi khổ, ba lợi ích, rồi mời mua.', ['#f47a68', '#b3222e'], 'M16 10a4 4 0 0 1-8 0M3.103 6.034h17.794M3.4 5.467a2 2 0 0 0-.4 1.2V20a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6.667a2 2 0 0 0-.4-1.2l-2-2.667A2 2 0 0 0 17 2H7a2 2 0 0 0-1.6.8z', {
    kind: 'knowledge', shotSec: 1.4, hookShotSec: 0.8, transPerMin: 14, moves: ['whip-left', 'zoom-in', 'flash'], mood: 'happy', look: 'box', tone: 'sun', sfx: 'many', stickers: true,
    guide: [
      'Video bán hàng nhịp nhanh, tươi, nói thẳng vào lợi ích. Nhạc vui bắt tai, nhiều tiếng động, chữ to.',
      'Câu đầu là nỗi khổ người mua đang gặp, nói bằng lời của chính họ.',
      'Ba ý là ba lợi ích, xếp từ mạnh nhất. Mỗi ý nói lợi ích trước, lý do sau, hình đang dùng thật.',
      'Ưu đãi, giá, quà, thời hạn chỉ nói khi người dùng có đưa. Không có thì mời xem ở giỏ hàng.',
      'Không nói nhất, không hứa chắc. Câu kết là một lời mời mua ngắn.',
    ],
  }),
  preset('hoi-dap', 'voice', 'Hỏi nhanh đáp gọn', 'Đêm nào cũng phải khoá van?', 'Mỗi ý là một câu hỏi thật và câu trả lời gọn.', ['#5cbcc0', '#1f6b77'], 'M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719M9 9.5a3 2.5 0 016 0c0 2-2 2-3 3.5M12 17h.01', {
    kind: 'knowledge', shotSec: 2, hookShotSec: 1.3, transPerMin: 9, moves: ['slide-up', 'zoom-in'], mood: 'happy', look: 'slim', sfx: 'few', stickers: true,
    guide: [
      'Video hỏi nhanh đáp gọn, giọng vui, như đang trả lời bình luận của người xem. Nhạc tươi nhẹ.',
      'Câu đầu là câu hỏi nhiều người thắc mắc nhất.',
      'Mỗi ý là một câu hỏi rồi trả lời liền trong một hai câu. Tít là câu hỏi rút gọn, nhãn ghi «Hỏi 1», «Hỏi 2»…',
      'Trả lời có, không hoặc tuỳ trước, lý do nói sau. Câu kết mời người xem để lại câu hỏi tiếp theo.',
    ],
  }),
  preset('dung-sai', 'voice', 'Đúng hay sai', 'Rút phích là hết tốn điện?', 'Nhắc điều nhiều người tin, rồi nói đúng hay sai.', ['#f6d8cb', '#d88a77'], 'M3 12l3.5 3.5L13 9M15.5 13.5l6 6M21.5 13.5l-6 6', {
    kind: 'knowledge', shotSec: 1.9, hookShotSec: 1.2, transPerMin: 11, moves: ['flash', 'slide-left'], mood: 'happy', look: 'box', tone: 'hot', sfx: 'many', stickers: true,
    guide: [
      'Video gỡ hiểu lầm, nhịp nhanh, hơi tinh nghịch. Nhạc tươi, có tiếng đúng sai.',
      'Câu đầu là một điều ai cũng tưởng đúng.',
      'Mỗi ý: nhắc điều mọi người hay tin, nói ngay đúng hay sai, rồi vì sao. Nhãn ghi «ĐÚNG» hoặc «SAI».',
      'Chỉ chọn điều chắc chắn biết đúng sai, chưa chắc thì bỏ. Câu kết hỏi người xem đã từng tin điều nào.',
    ],
  }),
  preset('ke-chuyen', 'voice', 'Kể chuyện', 'Căn bếp của mẹ', 'Một người, một tình huống, một điều đọng lại.', ['#a98a6d', '#4b3526'], 'M12 5v16M20.001 19A2 2 0 0022 17V5a2 2 0 00-1.999-2L16 3.002A5 5 0 0012 5a5 5 0 00-4-2H4a2 2 0 00-2 2v12a2 2 0 001.999 2H8a5 5 0 014 2 5 5 0 014-2z', {
    kind: 'knowledge', shotSec: 3.2, hookShotSec: 2.4, transPerMin: 7, moves: ['fade', 'blur'], mood: 'calm', look: 'sample', hook: STORY, title: { ...STORY, size: 11.5 }, sub: { css: { id: 'be-vietnam-pro', weight: 700 }, size: 8.5, color: '#FFFFFF', upper: false, y: -0.6 }, sfx: 'none', stickers: false,
    guide: [
      'Video kể một câu chuyện nhỏ, chậm và ấm. Nhạc nhẹ nhàng, cảnh để lâu, gần như không có tiếng động.',
      'Câu đầu đặt người xem vào giữa một khoảnh khắc: ai, đang làm gì, ở đâu.',
      'Các ý là các chặng của câu chuyện: chuyện thường ngày, điều bất ngờ xảy ra, cách xoay xở, mọi thứ sau đó. Không đánh số, nhãn để trống.',
      'Chỉ kể chuyện người dùng đưa. Chưa đưa thì kể một tình huống đời thường nói chung, không đặt tên người, không bịa vụ việc có thật.',
      'Câu kết là một câu lắng lại, không bán hàng.',
    ],
  }),
  // ───── nhạc và chữ ─────
  preset('truoc-sau', 'text', 'Trước và sau', 'Chờ tới cuối nhé', 'Lúc chưa làm, lúc đang làm, rồi khoe kết quả.', ['#f5a37f', '#bd4778'], 'M12 2v20M16 3h3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3', {
    kind: 'beauty', shotSec: 1.5, hookShotSec: 1.2, transPerMin: 9, moves: ['flash', 'zoom-in'], mood: 'happy', look: 'sample', hook: POSTER, title: { ...POSTER, size: 13.5 }, sfx: 'few', stickers: false,
    guide: [
      'Video trước và sau, chữ ngắn, hình tự nói. Nhạc bắt tai, cắt nhanh dần rồi dừng lại ở cảnh kết quả.',
      'Câu đầu chỉ nói lúc chưa làm, giữ lại kết quả để người xem chờ.',
      'Đi đúng thứ tự: trước khi làm, hai ba việc đã làm, kết quả. Không để lộ kết quả ở giữa bài.',
      'Câu đầu lấy clip quay lúc chưa làm, câu kết lấy clip thành phẩm. Source không có cảnh «trước» thì kể từ lúc bắt đầu làm, không dựng giả.',
      'Câu kết gọi tên kết quả, không hứa ai làm cũng được y như vậy.',
    ],
  }),
  preset('meo-nhanh', 'text', 'Mẹo nhanh', 'Rửa nồi cháy khỏi chà', 'Một mẹo duy nhất, xem một lần là làm được.', ['#f5e283', '#96bb3c'], 'M15.914 4a1.5 1.5 0 00-2.474-1.561l-9 9A1.5 1.5 0 005.5 14h4.002a.5.5 0 01.471.666L8.086 20a1.5 1.5 0 002.475 1.56l9-9A1.5 1.5 0 0018.5 10h-3.997a.5.5 0 01-.472-.667z', {
    kind: 'knowledge', shotSec: 1.5, hookShotSec: 1, transPerMin: 11, moves: ['slide-up', 'zoom-in'], mood: 'happy', look: 'box', tone: 'leaf', sfx: 'many', stickers: true,
    guide: [
      'Video một mẹo duy nhất, xem một lần là làm được. Nhạc vui, chữ nảy theo nhịp.',
      'Câu đầu nêu việc phiền ai cũng gặp.',
      'Mỗi câu một thao tác, bắt đầu bằng động từ, theo đúng thứ tự làm. Thao tác là một bước thì ghi nhãn «Bước 1», «Bước 2»…',
      'Câu kết khoe kết quả hoặc nhắc lưu lại.',
    ],
  }),
  preset('mot-ngay', 'text', 'Một ngày của mình', '6 giờ sáng, pha cà phê', 'Kiểu nhật ký, món đồ xuất hiện như một phần của ngày.', ['#ecd8b9', '#b78c60'], 'M10 2v2M14 2v2M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1M6 2v2', {
    kind: 'knowledge', shotSec: 2.4, hookShotSec: 2, transPerMin: 6, moves: ['fade'], mood: 'daily', look: 'sample', hook: DIARY, title: DIARY, sfx: 'few', stickers: false,
    guide: [
      'Video đời thường kiểu nhật ký, chữ nhỏ nhẹ như ghi chú. Nhạc thư thả, cảnh để đủ lâu cho người xem thở.',
      'Câu đầu mở bằng một thời điểm trong ngày.',
      'Các câu đi theo thời gian trong ngày, mỗi câu một việc nhỏ, xưng mình.',
      'Món đồ của người dùng xuất hiện tự nhiên trong một việc nào đó, không kể tính năng.',
      'Câu kết là một cảm giác, không kêu gọi mua.',
    ],
  }),
  preset('ra-mat', 'text', 'Ra mắt sản phẩm', 'Nhỏ mà làm được nhiều', 'Cận từng chi tiết, mỗi câu một điểm đáng giá.', ['#66779a', '#1f2741'], 'M10.5 3 8 9l4 13 4-13-2.5-6M17 3a2 2 0 0 1 1.6.8l3 4a2 2 0 0 1 .013 2.382l-7.99 10.986a2 2 0 0 1-3.247 0l-7.99-10.986A2 2 0 0 1 2.4 7.8l2.998-3.997A2 2 0 0 1 7 3zM2 9h20', {
    kind: 'knowledge', shotSec: 1.8, hookShotSec: 1.4, transPerMin: 9, moves: ['blur', 'zoom-in', 'fade'], mood: 'epic', look: 'slim', sfx: 'few', stickers: false,
    guide: [
      'Video ra mắt sản phẩm, sang và gọn như quảng cáo ngắn. Nhạc dâng dần, chữ ít, hình cận chất liệu và nút bấm.',
      'Câu đầu gợi sự tò mò, chưa nói tên món.',
      'Mỗi câu một điểm đáng giá, nói bằng lợi ích chứ không đọc bảng thông số. Con số chỉ dùng khi người dùng có đưa.',
      'Câu kết là tên món hoặc một câu dễ nhớ.',
    ],
  }),
  // ───── chỉ nhạc ─────
  preset('can-canh', 'music', 'Phim sản phẩm', 'Cận cảnh', 'Cận chất liệu, lia chậm, cảnh cuối ngân lâu.', ['#d2d6de', '#7b8394'], 'M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0M14.31 8l5.74 9.94M9.69 8h11.48M7.38 12l5.74-9.94M9.69 16 3.95 6.06M14.31 16H2.83M16.62 12l-5.74 9.94', {
    kind: 'knowledge', shotSec: 2.6, hookShotSec: 2, transPerMin: 10, moves: ['fade', 'blur'], mood: 'review', sfx: 'none', stickers: false,
    guide: [
      'Phim sản phẩm không lời, chậm và sang. Nhạc hiện đại, thoáng, ít nhịp dồn.',
      'Mở bằng một chi tiết thật gần, chưa nhìn ra là gì, rồi lùi dần cho thấy cả món đồ.',
      'Ưu tiên khúc lia ngang, đẩy vào chậm, ánh sáng đẹp. Có tay người dùng thật thì chen vào giữa.',
      'Cảnh cuối là toàn món đồ, đứng yên hoặc lia rất chậm, để lâu nhất.',
    ],
  }),
  preset('bat-nhip', 'music', 'Beauty bắt nhịp', 'Bắt nhịp', 'Mỗi phách một cảnh, nhanh và tươi.', ['#ffa9be', '#c03c7a'], 'M2 10v3M6 6v11M10 3v18M14 8v7M18 5v13M22 10v3', {
    kind: 'beauty', shotSec: 1.1, hookShotSec: 0.7, transPerMin: 6, moves: ['zoom-in', 'flash'], mood: 'happy', sfx: 'none', stickers: false,
    guide: [
      'Video làm đẹp cắt theo nhịp nhạc, nhanh và tươi, gần như mỗi phách một cảnh. Nhạc bắt tai.',
      'Mở bằng ánh mắt, nụ cười hoặc động tác nhanh nhất.',
      'Xen cận cảnh với trung cảnh liên tục, không để hai cảnh cùng cỡ đứng cạnh nhau.',
      'Giữa bài có một cảnh chậm để nghỉ mắt rồi nhanh lại. Kết bằng thành phẩm.',
    ],
  }),
  preset('nhe-nhu-phim', 'music', 'Nhẹ như phim', 'Nhẹ như phim', 'Quay chậm, nắng, tóc bay, da mịn.', ['#d4e4f4', '#87a4c9'], 'M14.086 18.412A2 2 0 0112.67 19H5v-7.672a2 2 0 01.586-1.414L11.75 3.75a6 6 0 118.49 8.49zM16 8 2 22M17.488 15H9', {
    kind: 'beauty', shotSec: 2.8, hookShotSec: 2.4, transPerMin: 12, moves: ['fade', 'blur'], mood: 'calm', sfx: 'none', stickers: false,
    guide: [
      'Video làm đẹp mơ màng như một đoạn phim. Nhạc chậm, êm, cảnh nối nhau bằng những lần hoà vào nhau.',
      'Mở bằng một động tác quay chậm thật đẹp: vuốt tóc, giọt nước, tay thoa kem.',
      'Lấy nhiều khúc chậm được, nhiều cú lia cùng hướng nối nhau, bớt cảnh toàn.',
      'Cảnh cuối là gương mặt hoặc mái tóc khi đã xong, đứng yên lâu.',
    ],
  }),
]

export const presetOf = (id: string | undefined): Preset | undefined => PRESETS.find((x) => x.id === id)
/** mẫu theo mã: mẫu người dùng đã học trước, rồi tới mẫu có sẵn */
export const styleById = (id: string | undefined, styles: CapcutStyle[]): CapcutStyle | undefined => styles.find((s) => s.id === id) ?? presetOf(id)?.style
