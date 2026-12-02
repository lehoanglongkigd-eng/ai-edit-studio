# Nhật ký thay đổi

Mỗi lần phát hành, thêm một mục `## [x.y.z] — ngày` ở trên cùng. Nội dung mục đó được đăng làm
ghi chú phát hành trên GitHub và hiện trong app của người dùng ("Có gì mới").

## [0.4.3] — chưa phát hành
- Bộ cài Mac được ký ad-hoc: không còn báo "AI Edit Studio bị hỏng và không thể mở" khi tải về; lần đầu chỉ cần bấm **Vẫn mở** trong Cài đặt hệ thống → Quyền riêng tư & Bảo mật.
- **A-roll chọn lần quay tốt nhất**: quay nhiều clip theo kịch bản (kể cả quay hỏng, quay lại) → AI nhận dạng lời nói, chọn đúng câu, đúng lần quay khớp kịch bản, cắt gọn đầu/cuối câu.
- **Kịch bản dạng bảng** (Word .docx và **Excel .xlsx**): mỗi hàng là một phân cảnh, không còn biến tiêu đề cột/chỉ dẫn thành phụ đề; file có nhiều kịch bản → chọn kịch bản muốn dựng ngay trong hộp thoại.
- Thêm nhiều clip tự quay mà chưa bật nhận dạng giọng nói → hộp thoại cảnh báo và có nút **Bật whisper.cpp** (app tự tìm whisper.cpp + model đã cài); Cài đặt AI cũng tự điền đường dẫn khi chọn whisper.cpp.
- Sửa khung đen chớp giữa các clip trên track chính khi xuất video.
- Nhạc nền ngắn hơn video → tự lặp cho đủ, không còn tắt nhạc trước khi hết video.
- Ảnh không tên rõ ràng không còn bị chèn nhầm sản phẩm khác mã (A-091 dưới chữ của mã khác).
- Đường dẫn file hiển thị đúng (dấu "/" không nhảy ra cuối); bấm dựng là tự cuộn tới tiến trình; hộp chọn file mở lại thư mục vừa chọn; tên thư mục dự án theo giờ máy thay vì giờ UTC.
- **Đọc hiểu kịch bản đúng vai trò từng cột**: chỉ cột *lời thoại* là lời nói (chọn câu, làm phụ đề); cột *Hook / phân cảnh* thành tên phân cảnh, cột *hình ảnh / diễn xuất / góc máy / ghi chú* thành gợi ý chèn cảnh, cột *text* thành chữ trên màn hình. Chỉ dẫn trong ngoặc "(cười, chỉ vào nồi)" và nhãn "Host:" không còn bị đọc/thành phụ đề. Hộp thoại hiện rõ cột nào dùng vào việc gì.
- **Không tự đọc kịch bản bằng giọng AI khi đã có video tự quay**: app tự tìm clip người nói trong thư mục media và dùng làm voice (A-roll); clip người nói & video đã dựng sẵn không còn bị chèn làm hình minh hoạ tắt tiếng.
- **Mắt Thần** (offline trên Mac, dùng Apple Vision): xem từng ảnh/video nguồn — người nói, có người, sản phẩm, ảnh chữ, cảnh, video đã dựng — và đọc chữ trên hình (kể cả tiếng Việt, mã sản phẩm). Nhãn hiện ngay trên ảnh thu nhỏ; nút **AI xem** chạy Mắt Thần trước, rồi mới tới AI thị giác (nếu có cấu hình). Ảnh tên chung chung nhưng có in mã sản phẩm vẫn được chèn đúng chỗ.
- **Chữ không che mặt người mẫu**: tiêu đề và phụ đề tự tránh vùng mặt (Mắt Thần biết vị trí mặt trong từng clip), tiêu đề cũng không đè phụ đề.
- **Proxy xem trước**: video 4K / HEVC / ProRes / bitrate cao trên timeline tự có bản nhẹ 540p chạy nền → xem & tua mượt; xuất video vẫn dùng file gốc. Tắt/bật trong Cài đặt.
- **Xuất video nhanh gấp ~3 lần**: dựng song song nhiều khúc theo số nhân CPU, ảnh tĩnh chỉ giải mã một lần, trộn âm thanh song song với hình; tăng tốc GPU (Mac: VideoToolbox; Windows: NVIDIA NVENC / Intel Quick Sync / AMD AMF — tự dò, lỗi thì tự chuyển về mã hoá phần mềm).
- **Bộ não Kiểu Edit**: tự học sau mỗi lần xuất video (bỏ qua bản AI chưa sửa và bản đã học), mỗi lần học/lưu đều cất phiên bản cũ — xem và **quay lại** bất kỳ phiên bản nào; **xuất/nạp cả bộ não (.aibrain)** để mang sang máy khác hoặc gửi đồng nghiệp.
- Sửa lỗi **Học từ dự án** không lưu được (âm thầm thất bại) khi dự án dùng từ 2 kiểu chuyển cảnh hoặc có hiệu ứng phủ.

## [0.4.2] — 2026-12-02
Bản phát hành đầu tiên trên GitHub (gồm toàn bộ tính năng 0.4.0; v0.4.0 và v0.4.1 là các lần build thử bị lỗi, không có bộ cài).

- **A-roll — dùng luôn HÌNH người nói** trong video tự quay: AI cắt khoảng lặng ở cả hình lẫn tiếng (luôn khớp miệng, kiểu auto-editor), zoom xen kẽ ở mỗi chỗ cắt cho đỡ giật hình, chèn B-roll minh hoạ đè lên đúng phân cảnh (luôn để thấy mặt ở đầu video; chỗ kịch bản ghi [FOOTAGE] luôn có B-roll), nhạc tự hạ khi người nói lên tiếng. Mỗi đoạn nói là một clip (hình + tiếng) trên track chính — sửa tay như CapCut. "Dựng lại phân cảnh" chỉ làm lại B-roll, giữ người nói.
- **Tách giọng từ VIDEO tự quay**: thêm video (hoặc file ghi âm) vào mục Voice → app tự nhận diện có giọng nói không, tách tiếng, lọc ồn bằng AI (RNNoise), cân âm lượng chuẩn, rút gọn khoảng lặng dài (ngưỡng tự thích ứng theo độ ồn của từng bản thu). Tuỳ chọn tách giọng khỏi nhạc nền bằng audio-separator/Demucs.
- **41 phông chữ tiếng Việt** đóng gói kèm app (Be Vietnam Pro, Montserrat, Anton, Playfair Display, Lora, Cormorant, Baloo 2, Dancing Script, Pacifico…), bộ chọn phông có xem trước, kiểu edit chọn phông riêng cho phụ đề/tiêu đề.
- **30 chuyển cảnh** (thêm 16: hình thoi, khung chữ nhật, tách đôi, kim đồng hồ, rèm, quét chéo, bàn cờ, thu nhỏ, xoay, lia nhanh, loé sáng, glitch) — xem trước động trong thư viện; kiểu edit có **bộ chuyển cảnh** để AI xen kẽ, không lặp liền.
- **14 hiệu ứng** (thêm 10: ấm, lạnh, hoài cổ, đen trắng gắt, hạt phim, viền điện ảnh, toả sáng, lệch màu RGB, băng VHS, rung máy) — kiểu edit có **hiệu ứng phủ cả video** AI tự thêm.
- 2 kiểu edit mới: **Vlog / Tự quay nói chuyện**, **Điện ảnh / Du lịch**; các kiểu cũ dùng phông, bộ chuyển cảnh, hiệu ứng mới.
- **Học kiểu edit** học thêm: bộ chuyển cảnh, phông phụ đề/tiêu đề, hiệu ứng phủ từ dự án bạn đã sửa.
- **Footage VIDEO AI tự động**: AI quyết định từng phân cảnh cần video (có chuyển động) hay ảnh; nguồn mới **Replicate** (Wan 2.2, Seedance, Kling, Veo) có giới hạn số clip mỗi lần dựng.
- **Tự cập nhật ứng dụng**: app tự kiểm tra bản mới khi mở (và 6 giờ/lần), tải ngầm, bấm "Khởi động lại để cập nhật" (hỏi lưu dự án trước). Mac chưa ký số: báo bản mới + nút tải bộ cài để cài đè.
- Mục "Cập nhật ứng dụng" trong Cài đặt: xem phiên bản, kiểm tra ngay, bật/tắt tự kiểm tra; menu "Kiểm tra cập nhật…".
- Phát hành tự động trên GitHub: đẩy tag `v*` → build macOS (Apple Silicon + Intel) và Windows → tạo Release.

## [0.3.0] — 2026-12-02
- AI thị giác mô tả media (Claude vision hoặc model local) để khớp hình theo nội dung.
- Chọn đoạn đẹp trong video dài (độ sáng, màu, chuyển động, tránh điểm cắt).
- Nhà cung cấp mới: FPT.AI TTS, ElevenLabs, Pixabay, ComfyUI.
- Dựng lại một phân cảnh bằng AI, giữ clip đã chỉnh tay.
- Học few-shot từ bản AI → bản đã sửa; từ điển sửa lỗi phụ đề.
- Beat-sync: dò nhịp nhạc, cắt theo beat.

## [0.2.0] — 2026-12-01
- Menu chuột phải trên clip, keyframe (vị trí, thu phóng, xoay, độ đục, âm lượng), chữ pop/đánh máy/karaoke.
- Chuyển cảnh quét, mở tròn, phóng vào, nhoè dần.
- Tự lưu bản khôi phục, hỏi trước khi đóng, tìm lại media bị thiếu.

## [0.1.0] — 2026-12-01
- Bản đầu tiên: timeline đa track kiểu CapCut, AI Director dựng video từ kịch bản + media + voice, kiểu edit, 16:9 & 9:16, xuất MP4.
