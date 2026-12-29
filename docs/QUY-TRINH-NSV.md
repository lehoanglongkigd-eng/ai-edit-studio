# Quy trình làm video với CUKCUK

CUKCUK là nơi ra lệnh, CapCut là nơi dựng. App xem source, viết lời, chọn cảnh, giọng, nhạc, tiếng động, rồi đưa sang CapCut thành một dự án sửa được từng lớp. Chỉnh tay và xuất video làm trong CapCut.

Dùng trên Windows có cài CapCut. Quy trình cũ (kịch bản Excel, thư mục chuẩn, timeline trong app) chỉ có ở bản 0.16.0 trở về trước; tài liệu của quy trình đó nằm trong lịch sử của file này, tag `v0.15.0`.

---

## Ba bước

Mở app là thấy ba tấm đứng cạnh nhau: **Source**, **Mẫu**, **Video**. Muốn đổi màu nhấn của app thì vào Cài đặt, mục Chung; trang trên điện thoại đổi theo.

1. **Source**: thả thư mục clip vào, hoặc bấm để chọn. Thêm được nhiều thư mục. Kéo thanh bên phải để xem hết clip, để chuột vào một clip thì xem trước, bấm **×** ở góc clip để bỏ clip đó khỏi lượt dựng (file trong máy vẫn còn nguyên, bấm **Lấy lại hết** là dùng lại).
2. **Mẫu**: chọn một mẫu bằng hình. Muốn video giống một clip nào đó thì gửi clip ấy cho app học (phần dưới).
3. **Video**: chọn dạng video, ghi video nói về gì, chọn số video, rồi bấm **Dựng**.

Muốn đọc lời trước thì bấm **Xem kịch bản**. Sửa được từng chữ, hoặc cho AI viết lại riêng một bài.

### Bốn dạng video

| Dạng | Hợp với | Bạn cần đưa |
|---|---|---|
| **Có giọng đọc** | chia sẻ kiến thức, tin nóng, giới thiệu sản phẩm | thư mục clip, chủ đề (hoặc bài tự viết), giọng đọc |
| **Chỉ nhạc và chữ** | clip beauty quay đẹp, không cần nói (video ra KHÔNG có giọng đọc) | thư mục clip, video giới thiệu gì (hoặc tự ghi từng dòng chữ) |
| **Beauty, chỉ nhạc** | khoe hình: tóc bay, da mịn, cận sản phẩm (không giọng, không chữ) | thư mục clip; muốn thấy cảnh gì thì ghi, để trống cũng được |
| **Cắt livestream** | lấy nội dung từ phiên live, buổi quay dài có người nói | file video live, muốn lấy đoạn nói về gì (để trống thì app tự chọn) |

### Nhiều video một lượt

Chọn số video từ 2 trở lên thì mỗi video có một khung riêng, kèm ô chọn chủ đề và ô tự ghi (Nguyên nhân, Tính năng, Lý do…). Để trống thì AI tự chọn, không trùng các video khác. Mỗi video một kịch bản, tít, nhạc và cảnh mở đầu riêng; người đọc thì giữ một giọng cho cả lượt.

Tự viết nhiều bài: dán hết vào một ô, ngăn nhau bằng dòng «Video 1», «Video 2».

### Thông tin sản phẩm

Bấm **Thêm thông tin sản phẩm** rồi dán thông số, giá, công dụng. AI chỉ được dùng con số có ở đây. Không đưa thì AI nói chung chung và app nhắc chỗ còn thiếu, không bịa số.

---

## Gửi clip mẫu cho app học

Dán link TikTok, YouTube hoặc link mẫu CapCut vào tấm Mẫu rồi bấm **Học**, hoặc thả file video vào đó. Mất khoảng 1 đến 2 phút, phí Claude khoảng 0,35 USD một clip, clip dài tối đa 3 phút.

App học nhịp cắt, kiểu chữ, vị trí chữ, không khí nhạc, cách dùng tiếng động và dạng video. Học xong app **tự lưu thành mẫu**, tự đặt tên, có hình của clip đó và dùng luôn cho lệnh đang soạn. Lần sau chỉ cần bấm chọn lại. Muốn đổi tên hay xoá thì bấm chọn mẫu đó, hai nút nằm ngay bên dưới.

Chưa có clip nào để gửi thì bấm **Kho mẫu**: chọn chủ đề (Làm đẹp, Tóc, Bếp ga, Nồi chiên…), để chuột vào để xem thử, ưng thì bấm học. Kho lấy từ trang mẫu công khai của CapCut và YouTube Shorts nên cần có mạng. TikTok không cho app đọc danh sách: bấm **Tìm trên TikTok** để mở trình duyệt, thấy clip hợp thì chép link dán vào tấm Mẫu.

Mẫu có sẵn, không cần học: Kiến thức, Beauty, Thời sự dùng cho mọi dạng; thêm 16 mẫu theo dạng như Cảnh báo, Từng bước, So sánh, Mở hộp, Trước và sau, Phim sản phẩm.

---

## Giọng, độ dài và Chỉnh thêm

**Giọng đọc** và **Độ dài** nằm ngay dưới ô chủ đề. Giọng lấy của CapCut hoặc của dịch vụ ngoài (Vbee…); giọng CapCut có dấu ✦ tốn điểm CapCut.

Những thứ còn lại nằm trong **Chỉnh thêm**. Không đụng vào thì app làm theo mẫu và nội dung:

| Mục | Chọn được gì |
|---|---|
| **Nhạc** | để app tự chọn theo câu chuyện, hoặc chọn không khí: Kịch tính, Tin tức, Vui vẻ… |
| **Kiểu chữ** | Tự chọn, Hộp trắng (tít trong hộp trắng viền đen), Chữ gọn, Chữ của mẫu |
| **Tiếng động** | Theo nội dung, Nhiều, Ít, Tắt |
| **Ảnh AI minh hoạ** | Tắt, Khi thiếu cảnh, Mỗi ý một ảnh. Bật thì tính phí theo ảnh |
| **Nhãn dán** | app dán vài nhãn trong kho CapCut ở chỗ hợp lời |
| **Ảnh bìa** | ghép khung hình đẹp nhất với tít |

---

## Lúc dựng và lúc xong

- Tấm Video cho biết từng video đến đâu, còn khoảng mấy phút. Bấm **Soạn lượt tiếp theo** để ra lệnh tiếp trong lúc chờ.
- **Bước tạo giọng CapCut**: app tự mở CapCut, chọn giọng, bấm tạo, mất khoảng nửa phút, rồi trả lại cửa sổ bạn đang dùng. Lúc đó đừng khoá màn hình và rời tay khỏi chuột. Trượt thì app tự thử lại.
- **Khối màu vàng** là app đang cần bạn: đọc câu trong khối rồi bấm nút ở đó.
- **Xong** thì bấm **Mở CapCut**. Mục «Xem lại trước khi đăng» ghi những chỗ nên kiểm tra, ví dụ con số AI viết mà không thấy trong thông tin bạn đưa.
- Video chưa sang được CapCut (đang cập nhật, chưa cài…): sửa xong bấm **Đưa lại sang CapCut**, không phải dựng lại.

### Ảnh bìa nằm ở đâu

Bấm **Mở ảnh bìa** lúc vừa dựng xong. File tên «Ảnh bìa 1 - <tít>.jpg», nằm trong thư mục của lượt đó, ở nơi lưu «Ảnh bìa, giọng đọc» (Cài đặt, mục Chung). Mặc định là `Documents\AI Edit Studio`.

---

## Quay sao cho app dựng hay

App đo độ run và đường lia của từng clip rồi mới chọn giây để cắt: lấy khúc êm và khúc lia đẹp, tránh khúc run. Clip nào run từ đầu tới cuối thì app không dùng và ghi lại lý do.

1. Mỗi clip một hành động, giữ máy 3–5 giây. Quay dư vài góc cho cùng một ý.
2. Quay dọc 9:16. Clip ngang vẫn dùng được nhưng bị cắt hai bên.
3. Để riêng clip của một video hay một sản phẩm vào một thư mục. Đừng để lẫn ảnh chụp màn hình, dự án Premiere, bản nháp.
4. Tên file ghi được nội dung thì càng tốt (`A-100 rót sữa.mp4`), nhất là khi chưa kết nối Claude.
5. Quay beauty chỉ có nhạc và chữ: cần nhiều cảnh cận, tay cầm sản phẩm, trước và sau.
6. Livestream: để nguyên một file. Người nói gần micro, nhạc nền nhỏ thì app nghe đúng hơn. Con số quan trọng nên nghe lại, vì máy có thể nghe nhầm.

Cắt livestream cần cài phần «Nghe lời nói trong clip» một lần (Cài đặt, mục AI). Lần đầu app nghe hết video, mất khoảng một phần ba độ dài video; lần sau dùng lại ngay.

---

## Nhạc

App lấy nhạc trong kho CapCut bạn từng dùng trên máy trước, rồi tới kho của app. Muốn thêm bài: cho bài đó vào một dự án CapCut bất kỳ, sau đó vào Cài đặt, mục Ảnh và nhạc, bấm **Quét lại**. Bài nào app xếp nhầm không khí thì bấm **Xem từng bài** và đổi.

Thiếu bài hợp không khí thì app tìm online, chỉ lấy bài được phép dùng thương mại. Bài CC BY-SA app không tự chọn, vì ghép vào thì cả video phải chia sẻ theo giấy phép đó.

---

## Ra lệnh từ điện thoại

Bấm **Điện thoại** ở thanh trên, bật lên rồi quét mã bằng camera. Trang trên điện thoại cũng ba tấm như máy tính: gửi clip từ điện thoại hoặc chọn source trong máy, chọn mẫu hoặc dán link để học, ghi yêu cầu rồi bấm Dựng. Mã cố định, thêm trang vào màn hình chính là lần sau mở được ngay.

- Cùng Wi-Fi thì dùng được luôn. Dùng 4G thì cài Tailscale trên cả hai máy.
- Máy tính phải đang bật và app đang chạy. Dùng giọng CapCut thì đừng khoá màn hình.
- **Gửi clip**: bấm «Gửi clip», chọn trong thư viện ảnh. Clip nằm trong `Documents\AI Edit Studio\Từ điện thoại` trên máy tính. Rớt mạng thì app gửi tiếp chỗ dở, đừng tắt màn hình lúc đang gửi.
- Dựng xong, chạm vào hình một video để xem và lưu ảnh bìa về điện thoại.

### Nhận báo khi dựng xong

Cần Tailscale trên cả hai máy, cùng một tài khoản.

1. Trên máy tính: bấm **Điện thoại**, bấm **Bật báo**. Lần đầu Tailscale có thể đưa ra một trang để bạn bấm cho phép.
2. Trên iPhone (iOS 16.4 trở lên): quét mã mới bằng camera, bấm nút Chia sẻ, chọn **Thêm vào MH chính**.
3. Mở CUKCUK từ màn hình chính, bấm **Bật** ở dòng «Báo khi dựng xong». Điện thoại nhận ngay một tin thử.

Từ đó, lượt nào gửi từ điện thoại mà dựng xong, bị lỗi hay cần bạn thì điện thoại có thông báo, kể cả khi đang tắt màn hình. Android làm tương tự, không cần thêm vào màn hình chính.

---

## Ra lệnh từ Claude

Cài đặt, mục Chung, bật cho Claude ra lệnh, bấm **Cài vào Claude Desktop** rồi mở lại Claude Desktop. Dùng Claude Code thì chép lệnh ghi ngay dưới đó. Sau đó nhắn kiểu:

- «Dựng 3 video thời sự 30 giây từ thư mục D:\Source\Bao-lu, nhạc kịch tính»
- «Làm 2 clip chỉ nhạc và chữ từ thư mục D:\Quay\May-say»
- «Cắt phiên live D:\Live\27-12.mp4 thành 5 clip nói về nồi chiên»

Claude xem source, viết lời, gửi lệnh cho app rồi báo kết quả. App không cần mở sẵn: có lệnh thì tự chạy nền.
