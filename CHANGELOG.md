# Nhật ký thay đổi

Mỗi lần phát hành, thêm một mục `## [x.y.z] — ngày` ở trên cùng. Nội dung mục đó được đăng làm
ghi chú phát hành trên GitHub và hiện trong app của người dùng ("Có gì mới").

## [0.4.5] — 2026-12-02
- **Mac tự cập nhật**: từ bản này, máy Mac tự tải bản mới chạy ngầm. Bấm **Khởi động lại để cập nhật**, hoặc cứ tắt app, là bản mới tự thay vào thư mục Applications; không còn phải tải file .dmg và kéo thả. Bản mới được kiểm tra toàn vẹn (sha512) và chữ ký trước khi cài; lỗi giữa chừng thì giữ nguyên bản cũ. Sau mỗi lần cập nhật, Mac có thể hỏi mật khẩu máy một lần để mở API key đã lưu — chọn **Luôn cho phép**. (Lần này vẫn cần cài tay một lần từ bản 0.4.2.)
- **Đổi tên thành NSV Edit**, logo Magic làm biểu tượng app. Dự án, cài đặt, bộ não Kiểu Edit, API key giữ nguyên. Trên Mac, app mới có tên "NSV Edit"; bản "AI Edit Studio" cũ có thể xoá sau khi mở bản mới.
- **Dựng montage chỉ nhạc + video** (Dựng bằng AI → *Chỉ nhạc + video*): chọn thư mục video/ảnh + 1 bài nhạc, chọn độ dài (tự động / 15–60 giây). App đo chuyển động từng clip. Khi đã kết nối Claude, Claude xem lưới khung hình của mọi clip để hiểu video có gì, đoán chủ đề, chọn khoảnh khắc đáng giá, bỏ đoạn thừa và sắp mạch kể. Mỗi khoảnh khắc được canh đúng giây có hành động (vd lúc thả đồ ăn vào nồi), điểm cắt bắt theo nhịp nhạc, kết thúc tròn câu nhạc. App còn tự tông màu, chuyển cảnh, whoosh, chữ mở đầu và lời kêu gọi theo thương hiệu. Chưa kết nối Claude thì app tự chọn theo chuyển động và độ sáng hình. Tuỳ chọn giữ tiếng gốc của video.
- **Kho SFX** (tab SFX): 30 hiệu ứng âm thanh tạo ngay trên máy, không bản quyền (whoosh, riser, pop, click, ding, boom, tada, cash, shutter, vỗ tay…), nghe thử và thêm vào timeline. Nút **Whoosh chuyển cảnh** và **Pop cho sticker** gắn tự động. **SFX của tôi**: nhập file riêng hoặc tải từ Pixabay ngay trong app.
- **Chỉnh màu HSL**: 8 dải màu (đỏ, cam, vàng, lục, lục lam, lam, tím, hồng tía), mỗi dải chỉnh được sắc độ / bão hoà / độ sáng (vd làm xanh lá dịu lại, da cam ấm hơn). Thêm thanh **Trắng / Đen** để tăng giảm vùng sáng nhất và tối nhất. Xem trước khớp với khi xuất.
- **Hiệu ứng âm thanh** cho clip video và âm thanh (Thuộc tính → Hiệu ứng âm thanh), gồm 19 kiểu: giọng chuột / em bé / trầm / quái vật / robot, tiếng vọng, hội trường, dưới nước, điện thoại, radio cũ, loa phóng thanh, lo-fi, tăng bass, hợp xướng, rung giọng, nhấp nháy, giọng rõ, khử ồn, đều tiếng. Nghe được ngay khi phát, xuất ra áp đúng hiệu ứng.
- Bộ cài Mac được ký ad-hoc: không còn báo "app bị hỏng và không thể mở" khi tải về; lần đầu chỉ cần bấm **Vẫn mở** trong Cài đặt hệ thống → Quyền riêng tư & Bảo mật.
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
- **Chỉnh trực tiếp trên khung hình**: bấm vào hình/chữ trong khung xem trước để chọn, kéo để dời, kéo góc để phóng to/thu nhỏ, núm xoay để xoay; chữ có thêm khung chỉnh cỡ chữ & bề rộng dòng; tự hút vào giữa khung.
- **Bộ chỉnh màu**: phơi sáng, tương phản, vùng sáng/tối, nhiệt độ, tint, bão hoà, hue, fade, tối góc + 12 bộ lọc dựng sẵn (Tươi sáng, Ẩm thực, Sản phẩm trong, Da đẹp, Điện ảnh…) với cường độ; xem trước ≡ khi xuất.
- **Proxy theo từng file**: chuột phải media → tạo proxy / không dùng proxy cho file đó; nhãn **P** trên file đã có bản nhẹ.
- **Kết nối Claude**: dán API key, bấm Kiểm tra & kết nối (key mã hoá trong Keychain/DPAPI) → bật chế độ **Claude đạo diễn toàn bộ**: Claude chọn chữ lớn trên màn hình, sticker, chuyển cảnh và tông màu từng cảnh, lời kêu gọi cuối video.
- **Copy style từ video mẫu** (tab Kiểu edit): kéo thả video mẫu → app đo nhịp cắt, tông màu; có Claude thì xem khung hình để chép cả kiểu phụ đề (phông, màu, viền, nền, tô từng từ, vị trí), chữ tiêu đề, mức dùng sticker, chuyển cảnh, hiệu ứng phủ, zoom, nhạc → tạo kiểu edit mới và chọn luôn cho lần dựng AI sau.
- **Bộ nhận diện thương hiệu** (tab Thương hiệu): đọc guideline PDF bằng Claude hoặc tự nhập màu, phông (nạp file phông riêng), logo, slogan, hotline, quy tắc; xuất/nạp file **.aibrand** để chia sẻ. Khi dựng AI: phụ đề/tiêu đề theo phông & màu thương hiệu, logo suốt video, hotline cuối video.
- **Sticker**: thư viện sticker vẽ sẵn (bán hàng, chỉ dẫn, mạng xã hội, emoji…), đổi màu theo thương hiệu, nạp sticker/ảnh PNG của bạn; chuyển động (nảy, lắc, nhịp tim, trôi…) và hiệu ứng bật vào.
- **Kiểu chữ & template dựng sẵn**: 16 kiểu chữ có sẵn + kiểu chữ theo thương hiệu + **Lưu kiểu chữ này** để dùng lại; 8 template (combo giảm giá, flash sale, freeship, hotline, intro logo, theo dõi, mở hộp, tính năng) và **lưu cụm clip đang chọn thành template**.
- **Nhạc**: mở YouTube Audio Library, Pixabay Music, TikTok Commercial Music Library / nhạc thịnh hành, YouTube Music ngay trong app (đăng nhập 1 lần, app nhớ) — bài tải về tự vào dự án kèm nhãn giấy phép. **Kiểm tra bản quyền** nhạc: giấy phép nguồn tải, mã ISRC/hãng đĩa, tên file, tuỳ chọn nhận diện bài hát bằng AudD; nhãn ✓ / © / ? trên từng file và cảnh báo khi xuất video có nhạc bản quyền.

## [0.4.4] — không phát hành
Bản build bị GitHub huỷ do thiếu máy Mac chip Apple; toàn bộ thay đổi nằm trong 0.4.5.

## [0.4.3] — không phát hành
Bản build bị GitHub huỷ do thiếu máy Mac chip Apple; toàn bộ thay đổi nằm trong 0.4.5.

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
