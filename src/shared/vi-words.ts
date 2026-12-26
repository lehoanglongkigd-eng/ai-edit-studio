/**
 * (0.13) TỪ GHÉP TIẾNG VIỆT hay gặp trong lời đọc (tin, gia dụng, làm đẹp, bán hàng) — để phụ đề không cắt đôi một từ
 * («sự / cố», «bắt / đầu», «chia / sẻ»). Danh sách chỉ dùng để ƯU TIÊN chỗ ngắt đẹp hơn: thiếu từ thì ngắt đều như cũ.
 */
const WORDS = `
an toàn|an tâm|yên tâm|nguy hiểm|nguy cơ|rủi ro|sự cố|sự thật|sự việc|tai nạn|tai hoạ|thảm hoạ|hoả hoạn|cứu hoả|cứu hộ|cứu nạn|cứu thương|cấp cứu|cháy nổ|vụ nổ|vụ cháy|vụ việc|phát nổ|bốc cháy|bùng cháy|bùng phát|bùng lên|
ngọn lửa|đám cháy|đám đông|khói đen|hiện trường|hiện tại|hiện nay|hiện đại|hiện tượng|hiện ra|nạn nhân|nhân chứng|bị thương|tử vong|thiệt hại|hư hại|hư hỏng|đổ nát|đổ sập|sập nhà|rò rỉ|khí gas|khí độc|bình gas|bình ga|bếp gas|bếp ga|van gas|khoá van|dây dẫn|ống dẫn|
hoang mang|lo lắng|lo ngại|lo sợ|sợ hãi|bất ngờ|bất cứ|bất kỳ|bất tiện|chủ quan|cảnh báo|cảnh giác|cảnh sát|công an|cơ quan|chức năng|lực lượng|điều tra|nguyên nhân|nguyên liệu|nguyên vẹn|nguyên bản|hậu quả|kết quả|kết hợp|kết luận|kết nối|kết thúc|xảy ra|gây ra|diễn ra|nhận ra|phát hiện|phát triển|phát sinh|
thực trạng|thực tế|thực hiện|thực phẩm|thực sự|thật sự|sự kiện|tình trạng|tình huống|tình hình|tình cảm|thời gian|thời điểm|thời sự|thời tiết|thời trang|thời đại|gần đây|trước đây|sau đó|sau khi|trước khi|trong khi|đến khi|khi nào|bao giờ|bây giờ|bao nhiêu|bao lâu|lâu dài|lâu năm|liên tiếp|liên tục|liên hệ|liên quan|
hàng loạt|hàng ngày|hằng ngày|hàng tháng|hàng đầu|hàng hoá|hàng xóm|mỗi ngày|mỗi lần|mỗi tháng|ngày nay|hôm nay|hôm qua|ngày mai|buổi sáng|buổi tối|buổi trưa|buổi chiều|cuối tuần|đầu tiên|cuối cùng|cùng lúc|lập tức|ngay lập|tức thì|đột ngột|nhanh chóng|nhanh gọn|nhanh nhất|chậm rãi|từ từ|thường xuyên|định kỳ|thỉnh thoảng|đôi khi|luôn luôn|
gia đình|gia dụng|gia chủ|gia vị|gia tăng|người dân|người dùng|người thân|người già|người lớn|người nhà|người bán|người mua|người Việt|người ta|mọi người|con người|trẻ em|trẻ nhỏ|trẻ con|trẻ trung|em bé|con cái|cha mẹ|bố mẹ|ông bà|vợ chồng|chị em|anh em|bạn bè|bạn trẻ|bà nội|nội trợ|bà con|khách hàng|khách sạn|nhân viên|chuyên gia|bác sĩ|bệnh viện|bệnh nhân|
nhà cửa|nhà mình|nhà bếp|nhà ở|nhà tắm|nhà vệ|căn bếp|căn nhà|căn hộ|căn phòng|chung cư|khu dân|dân cư|đường phố|thành phố|nông thôn|khu vực|địa phương|địa chỉ|xe cộ|xe máy|xe tải|xe hơi|giao thông|môi trường|không gian|không khí|không khói|không chỉ|không phải|không thể|không nên|không cần|không còn|không bao|
kiểm tra|kiểm soát|kiểm định|theo dõi|quan sát|quan tâm|quan trọng|sử dụng|tận dụng|áp dụng|tác dụng|công dụng|công suất|công nghệ|công việc|công thức|công ty|công trình|công bố|chất lượng|chất liệu|chất béo|chất độc|chế độ|chế biến|chế tạo|tính năng|hiệu quả|hiệu suất|thiết kế|thiết bị|thiết yếu|sản phẩm|sản xuất|vật liệu|vật dụng|đồ dùng|đồ ăn|đồ chơi|đồ gia|
bếp từ|bếp điện|bếp đơn|bếp đôi|bếp hồng|hồng ngoại|bếp lửa|bếp núc|nhiễm từ|cảm ứng|cảm biến|cảm giác|cảm nhận|cảm ơn|hẹn giờ|tự động|tự nhiên|tự tin|tự tay|tự ngắt|bảng điều|điều khiển|điều chỉnh|điều kiện|điều này|điều hoà|nút bấm|bảng nút|màn hình|mặt kính|mặt bếp|đáy nồi|nồi cơm|nồi chiên|nồi áp|áp suất|chiên không|không dầu|dầu mỡ|lò vi|vi sóng|lò nướng|máy xay|máy sấy|máy ép|máy lọc|máy giặt|máy hút|máy làm|sữa hạt|sinh tố|ấm đun|đun nước|đun nấu|nấu ăn|nấu nướng|nấu chín|nước sôi|nước nóng|nước lạnh|nước lọc|
nguồn điện|dòng điện|ổ điện|ổ cắm|phích cắm|điện áp|điện năng|tiết kiệm|tiêu thụ|tiêu chuẩn|tiêu dùng|ổn định|nhiệt độ|nhiệt lượng|toả nhiệt|cách nhiệt|chịu nhiệt|chịu lực|chống dính|chống nước|chống tràn|chống trượt|chống cháy|thép không|không gỉ|thuỷ tinh|nhôm đúc|gốm sứ|dung tích|dung lượng|trọng lượng|kích thước|nhỏ gọn|gọn gàng|gọn nhẹ|sạch sẽ|vệ sinh|lau chùi|lau rửa|rửa bát|rửa chén|dọn dẹp|bảo quản|bảo hành|bảo vệ|bảo đảm|đảm bảo|bảo dưỡng|bền bỉ|bền đẹp|sang trọng|tiện lợi|tiện nghi|tiện ích|dễ dàng|dễ dùng|dễ chịu|dễ hiểu|đơn giản|thông minh|thông tin|thông thường|thông số|thông gió|
lựa chọn|chọn lựa|chọn mua|cân nhắc|so sánh|khác biệt|khác nhau|giống nhau|phù hợp|thích hợp|yêu thích|yêu cầu|yêu thương|ưa chuộng|tin tưởng|tin dùng|tin tức|tin nóng|uy tín|chính hãng|chính xác|chính là|chính thức|thương hiệu|giá cả|giá rẻ|giá bán|giá trị|giá thành|chi phí|chi tiết|chi tiêu|khuyến mãi|ưu đãi|ưu điểm|ưu tiên|nhược điểm|giảm giá|giảm hẳn|giảm thiểu|mua sắm|mua hàng|bán hàng|bán chạy|đặt hàng|giao hàng|giỏ hàng|miễn phí|đổi trả|thanh toán|số lượng|số liệu|số tiền|triệu đồng|nghìn đồng|
bắt đầu|bắt buộc|bắt mắt|bắt gặp|kết bạn|chia sẻ|lưu lại|lưu ý|chú ý|để ý|ghi nhớ|ghi chú|ghi nhận|đừng quên|đừng bỏ|bỏ lỡ|bỏ qua|bình luận|bình thường|bình tĩnh|bình yên|đăng ký|tham khảo|tham gia|tìm hiểu|tìm kiếm|tìm thấy|giải pháp|giải thích|giải quyết|phương pháp|phương án|cách làm|cách dùng|mẹo hay|mẹo nhỏ|mẹo vặt|bí quyết|kinh nghiệm|kiến thức|khám phá|hướng dẫn|bài học|bài viết|lời khuyên|sai lầm|nhầm lẫn|thói quen|vấn đề|câu hỏi|câu chuyện|câu trả|trả lời|ý nghĩa|ý kiến|suy nghĩ|quyết định|chuẩn bị|chuẩn xác|hoàn toàn|hoàn thành|hoàn hảo|hoàn thiện|tuyệt đối|tuyệt vời|rõ ràng|đầy đủ|đặc biệt|đặc điểm|cụ thể|cơ bản|cơ thể|cơ hội|căn bản|cần thiết|cần biết|chắc chắn|chắc hẳn|chắc tay|có thể|có lẽ|mặc dù|tuy nhiên|tuy vậy|thậm chí|đồng thời|bởi vì|cho nên|vì vậy|vì sao|vì thế|tại sao|làm sao|như thế|như vậy|thế nào|thế này|thế giới|ngoài ra|bên cạnh|bên trong|bên ngoài|xung quanh|phía trước|phía sau|phần lớn|đa số|toàn bộ|tất cả|một số|một chút|một ít|một cách|vài lần|nhiều lần|ít nhất|tối đa|tối thiểu|ít hơn|nhiều hơn|cao cấp|cao điểm|
sức khoẻ|sức mạnh|dinh dưỡng|ăn uống|bữa ăn|bữa cơm|món ăn|thức ăn|thơm ngon|ngon miệng|giòn rụm|tươi ngon|hấp dẫn|hương vị|gia truyền|rau củ|trái cây|hoa quả|thịt cá|hải sản|vi khuẩn|ngộ độc|ung thư|dị ứng|tiêu hoá|miễn dịch|tập luyện|vận động|nghỉ ngơi|giấc ngủ|mất ngủ|mệt mỏi|căng thẳng|thư giãn|thoải mái|nhẹ nhàng|mềm mại|mềm mượt|mịn màng|bóng mượt|óng ả|suôn mượt|suôn thẳng|bồng bềnh|chắc khoẻ|khô xơ|chẻ ngọn|hư tổn|gãy rụng|rụng tóc|mái tóc|sợi tóc|chân tóc|ngọn tóc|da đầu|làn da|da mặt|da dầu|da khô|dưỡng ẩm|dưỡng da|dưỡng tóc|dưỡng chất|chăm sóc|làm đẹp|làm sạch|làm khô|làm nóng|làm mát|làm việc|làm mới|trang điểm|trang trí|trang bị|tẩy trang|kem nền|kem dưỡng|chống nắng|son môi|mỹ phẩm|tinh chất|tinh dầu|tinh tế|sấy tóc|sấy khô|uốn tóc|tạo kiểu|tạo ra|kiểu tóc|đầu sấy|ion âm|vẻ đẹp|xinh đẹp|rạng rỡ|
kho hàng|đơn hàng|cháy hàng|phần trăm|phiên live|chốt đơn|chốt deal|săn sale|kỷ lục|kỉ lục|cùng kỳ|cùng kì|mặt trận|sức mua|sẵn sàng|đáng kể|đột nhập|khổng lồ|bí mật|tung ra|lượng khách|hồ chí|chí minh|hà nội|sài gòn|đà nẵng|việt nam|hàn quốc|nhật bản|trung quốc|nồi hấp|chiên hấp|tươi trẻ|lão hoá|nếp nhăn|thâm nám|mụn đầu|
`
/** dấu thanh kiểu cũ «hòa, khỏe, thủy» và kiểu mới «hoà, khoẻ, thuỷ» coi như một */
const OLD = 'òa óa ỏa õa ọa òe óe ỏe õe ọe ùy úy ủy ũy ụy'.split(' ')
const NEW = 'oà oá oả oã oạ oè oé oẻ oẽ oẹ uỳ uý uỷ uỹ uỵ'.split(' ')
const plain = (s: string): string => OLD.reduce((x, o, i) => (x.endsWith(o) ? x.slice(0, -2) + NEW[i] : x), s.normalize('NFC').toLowerCase())
const bare = (s: string): string => plain(s.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))

/** số đọc bằng chữ: «mười lăm», «hai mươi», «chín trăm», «trăm nghìn» */
const NUMBERS = [
  ...'một hai ba bốn năm sáu bảy tám chín'.split(' ').flatMap((n) => [`${n} mươi`, `${n} trăm`, `mười ${n}`, `mươi ${n}`]),
  ...'mười lăm|mươi lăm|mươi mốt|mươi tư|trăm nghìn|trăm ngàn|trăm triệu|mươi nghìn|mươi triệu|mươi phút|mươi giây|mười phút|mười giây'.split('|'),
]

const PAIRS = new Set([...WORDS.split('|'), ...NUMBERS].map((w) => w.trim().split(/\s+/).map(plain).join(' ')).filter((w) => w.includes(' ')))

/** chữ nối, không tự thành từ với chữ bên cạnh: dùng khi đoán từ ghép theo số lần lặp */
const LOOSE = new Set('là và của thì mà có không đã đang sẽ cho để với từ đến ở trong ngoài trên dưới khi nếu hay hoặc nên cũng rất quá lại còn chỉ các những một hai ba bốn năm mấy này đó kia ấy ra vào lên xuống mình bạn tôi ta họ nó bị được cái chiếc con hãy đừng'.split(' '))

/** chữ luôn dựa vào chữ sau («và…», «quá…», «không…»): đứng cuối một cụm phụ đề thì nghe hụt */
const LEAN = new Set('và là của không để cho với những các một rất quá đã đang sẽ do vì nên mà thì hay hoặc nếu khi trong ở bị hãy đừng như bằng chỉ mỗi từng mọi vẫn cũng đều hơi khá tại'.split(' '))
export const leansOn = (word: string): boolean => LEAN.has(plain(word))

/**
 * Hai chữ liền nhau có phải một từ không (hàm thuần). `text` = cả lời đọc: cụm hai chữ lặp lại từ hai lần cũng coi là một từ, để
 * bắt cả tên hàng và từ riêng của video («bếp từ», «đáy nhiễm»).
 */
export function wordPairs(text = ''): (a: string, b: string) => boolean {
  const seen = new Map<string, number>()
  const ws = text.split(/\s+/).filter(Boolean)
  for (let i = 0; i + 1 < ws.length; i++) {
    const [a, b] = [bare(ws[i]), bare(ws[i + 1])]
    if (!a || !b || LOOSE.has(a) || LOOSE.has(b) || /[^\p{L}\p{N}]$/u.test(ws[i])) continue
    seen.set(`${a} ${b}`, (seen.get(`${a} ${b}`) ?? 0) + 1)
  }
  return (a, b) => {
    // có dấu câu ở giữa → hai ý khác nhau
    if (/[^\p{L}\p{N}]$/u.test(a)) return false
    const k = `${bare(a)} ${bare(b)}`
    return PAIRS.has(k) || (seen.get(k) ?? 0) >= 2
  }
}
