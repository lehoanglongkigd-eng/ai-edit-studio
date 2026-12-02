# Lộ trình phát triển

## ✅ Giai đoạn 0 — Nền tảng (v0.1, đã xong)
- Timeline JSON Schema (Zod → JSON Schema), thao tác thuần + Undo/Redo bằng Immer patches.
- UI kiểu CapCut: thư viện, trình phát, thuộc tính, timeline đa track (tách/cắt/kéo/nam châm/dính mép/làn phân cảnh/sóng âm/thumbnail).
- AI Director offline-first: phân cảnh, chỉ dẫn kịch bản, căn voice (ASR/khoảng lặng), TTS, khớp media, footage tự động, phụ đề, nhạc + ducking, chuyển cảnh, Ken Burns.
- Kiểu edit: 3 mặc định, tạo/nạp/xuất, quy tắc LLM, học từ dự án đã sửa & video tham chiếu.
- 16:9 ⇄ 9:16 (bố cục riêng theo tỉ lệ, xuất cả 2 bản); thời lượng theo voice + reflow.
- Xuất MP4 theo khúc (không giới hạn thời lượng), đóng gói `.dmg`, cấu hình `.exe` (NSIS), CI build 3 nền tảng.

## ✅ Giai đoạn 1 — Hoàn thiện biên tập (v0.2, đã xong)
- Menu chuột phải trên clip: tách tại đầu phát, nhân bản (⌘D), tách âm thanh ra track riêng, đóng băng khung 3s, thay media, bật/tắt clip, đánh dấu đã xem, xoá / xoá & dồn (⇧Del).
- **Keyframe** cho vị trí X/Y, thu phóng, xoay, độ đục (video/ảnh), X/Y/độ đục (chữ), **đường cong âm lượng** (audio & video): nút ◆ trong Inspector, tự tạo keyframe khi sửa, chuyển động mượt (ease), điều hướng mốc, chấm vàng trên clip, đường cong vàng trên clip âm thanh. Tách/cắt clip giữ đúng keyframe; reflow co giãn keyframe theo voice.
- Hoạt ảnh chữ theo khung: **bật nảy (pop)**, **đánh máy**, **karaoke** tô màu từng từ theo mốc voice (renderer xuất chuỗi ảnh có thời lượng → FFmpeg concat).
- Chuyển cảnh mới: **quét** 4 hướng, **mở tròn**, **phóng vào**, **nhoè dần** — Preview & Export dùng chung công thức.
- **Tự lưu** bản khôi phục mỗi 20 giây (không ghi đè file dự án), danh sách **khôi phục** ở màn hình chào; **hỏi Lưu/Không lưu/Huỷ** khi đóng cửa sổ, xác nhận khi mở/tạo dự án khác lúc chưa lưu.
- **Media offline**: phát hiện file mất khi mở dự án, clip gạch đỏ "Thiếu media", "Tìm lại…" theo thư mục (khớp tên, ưu tiên cùng dung lượng), chặn xuất khi còn thiếu.

## Giai đoạn 1.5 — Còn lại của biên tập (đề xuất)
- Kéo trực tiếp điểm keyframe/đường cong âm lượng trên timeline; keyframe cho màu & Ken Burns.
- Keyframe thu phóng/xoay cho chữ (hiện chữ hỗ trợ X/Y/độ đục).
- Thêm hoạt ảnh chữ: chữ bay từng từ, nảy theo nhịp; preset hiệu ứng chữ kiểu CapCut.

## ✅ Giai đoạn 2 — AI mạnh hơn (v0.3, đã xong)
- **AI thị giác**: Claude vision hoặc model tương thích OpenAI (LM Studio/Ollama có model thị giác) xem 1–3 khung/ảnh → `asset.description` + `tags` → khớp hình theo **nội dung**, không chỉ tên file. Nút "AI xem" trong thư viện, tuỳ chọn khi "Dựng bằng AI"; kết quả cache theo file.
- **Chọn đoạn đẹp** trong video dài (≥ 6s): một lượt FFmpeg `signalstats` + `scdet` → chấm điểm độ sáng/độ bão hoà/chuyển động, tránh điểm cắt cảnh → mỗi shot lấy cửa sổ điểm cao nhất, không lặp đoạn đã dùng.
- Nhà cung cấp mới: **FPT.AI TTS** (giọng Việt, chia đoạn > 4.500 ký tự), **ElevenLabs** (kèm mốc từng ký tự → mốc từ cho karaoke), **Pixabay** (ảnh + video theo hướng khung), **ComfyUI API** (workflow JSON với biến `{{prompt}} {{seed}} {{width}}…`, ảnh hoặc video).
- **Dựng lại phân cảnh**: chuột phải làn phân cảnh hoặc nút ✨ trong Inspector → chạy lại phần hình của 1 phân cảnh, **giữ clip người dùng đã chỉnh** (`ai.userModified`), gọi lại để ra phương án khác; một bước ⌘Z.
- **Học few-shot**: khi dựng, lưu `project.ai-original.json`; "Học từ bản chỉnh sửa này" so sánh bản AI ↔ bản đã sửa → ví dụ (đổi hình, nhịp, chuyển cảnh, nhạc…) đưa vào prompt LLM lần sau + **từ điển sửa phụ đề** tự áp khi dựng.
- **Beat-sync**: dò nhịp nhạc nền (BPM + beat), hiện vạch beat trên thước; kiểu edit bật `beatSync` → điểm cắt ưu tiên rơi đúng beat khi dựng; nút "Căn cắt theo nhịp" cho dự án có sẵn.

## ✅ Giai đoạn 2.5 — Công cụ hot từ GitHub & tự động hoá sâu hơn (v0.4, đã xong)
- Tách giọng từ video tự quay: FFmpeg `arnndn` + model RNNoise (GregorR/rnnoise-models), ngưỡng lặng thích ứng (ý tưởng từ auto-editor), tuỳ chọn audio-separator/Demucs.
- 41 phông tiếng Việt (Fontsource/Google Fonts, OFL), 30 chuyển cảnh (công thức mặt nạ dùng chung Canvas ⇄ FFmpeg geq), 14 hiệu ứng.
- Kiểu edit: bộ chuyển cảnh xen kẽ, hiệu ứng phủ, phông riêng; học được từ dự án đã sửa. Thêm kiểu Vlog & Điện ảnh.
- AI quyết định footage video/ảnh theo phân cảnh; nguồn Replicate (Wan 2.2, Seedance, Kling, Veo).
- Tự cập nhật ứng dụng + phát hành tự động trên GitHub.

## Giai đoạn 2.6 — Đề xuất tiếp (từ khảo sát GitHub 12/2026)
- ✅ **A-roll người nói** (v0.4): dùng luôn hình video tự quay, cắt lặng đồng bộ hình + tiếng, zoom xen kẽ, B-roll phủ lên. Tiếp: lọc tiếng đệm "ờ/à" theo ASR, cắt câu nói lặp (đoạn quay hỏng).
- **Tự reframe 16:9 → 9:16 bám khuôn mặt**: YuNet ONNX (opencv_zoo, MIT) qua onnxruntime-node, làm mượt quỹ đạo → crop.
- **Chuyển cảnh nâng cao** port từ gl-transitions/xfade-easing (MIT): doorway, swirl, ripple, directional warp.
- **TTS Việt nhân bản giọng** chạy sẵn: tích hợp trực tiếp VieNeu-TTS (Apache-2.0); ASR tiếng Việt PhoWhisper (BSD-3) cho whisper.cpp.
- Video AI ảnh→video (Wan 2.2 i2v, Kling) từ ảnh có sẵn của người dùng; fal.ai làm nguồn thay thế Replicate.
- Gợi ý "đoạn viral" + hook mở đầu cho video ngắn (ý tưởng openshorts/FunClip).

## Giai đoạn 3 — Hiệu năng & quy mô (song song)
- Proxy 720p tự động cho media 4K/HEVC; giải mã khung chính xác bằng **WebCodecs**; compositor **WebGL**.
- Render nền đa tiến trình (mỗi khúc một tiến trình FFmpeg), hàng đợi xuất nhiều dự án.
- Bộ nhớ đệm khung hình cho scrub mượt trên timeline dài (> 30 phút).

## Giai đoạn 4 — Phát hành
- ✅ Tự cập nhật (electron-updater + GitHub Releases, v0.3.1) — xem [RELEASE.md](RELEASE.md).
- Ký số & notarize (Apple Developer ID, chứng chỉ Windows): pipeline đã sẵn, chỉ cần thêm chứng chỉ vào GitHub Secrets.
- Thu thập lỗi (tự nguyện), đa ngôn ngữ giao diện (vi/en).
- Mẫu dự án/kiểu edit chia sẻ trong nhóm.
