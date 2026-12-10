# AI Edit Studio

Ứng dụng desktop **macOS + Windows** dựng video bằng AI từ **kịch bản + media + voice**, sau đó mở toàn bộ
dự án lên **Timeline đa track kiểu CapCut** để chỉnh hậu kỳ.

- **Kiểu edit** dạy được & học dần (từ dự án bạn đã sửa, từ video tham chiếu, từ file quy tắc) — nhớ cả **những chỗ bạn sửa bản AI** (ví dụ few-shot + từ điển sửa phụ đề) để lần sau dựng đúng ý hơn.
- **AI dựng toàn bộ video**: chia phân cảnh, đọc chỉ dẫn `[FOOTAGE: …]`, **AI thị giác xem media**, chọn **đoạn đẹp** trong video dài, căn voice, khớp media, **tự tạo & chèn footage**, phụ đề, nhạc nền (tự hạ khi có lời), **cắt theo nhịp nhạc**, chuyển cảnh.
- **Dựng video AI** (một hộp, 4 tab): **Mẫu nhanh** (dựng hàng loạt MP4 từ thư mục, box tin tức cố định, ghi chú khi dựng), **Edit theo mẫu** (học y chang clip mẫu — box chữ, vị trí, nhạc, SFX, nhịp — rồi dựng chủ đề mới bạn nhập), **Từ thư mục dự án**, **Viết kịch bản & voice**.
- **Thumbnail khi xuất**: Claude chọn khung hình theo ghi chú, AI vẽ lại không chữ, app dán tít đúng dấu → `_thumb.jpg` cạnh video.
- **Dựng lại 1 phân cảnh** bằng AI (chuột phải làn phân cảnh) — giữ nguyên clip bạn đã chỉnh tay, bấm lại để ra phương án khác.
- **Voice từ video tự quay**: thả video/ghi âm vào mục Voice → tự nhận diện, tách giọng, lọc ồn AI (RNNoise), cân âm lượng, rút khoảng lặng dài.
- **A-roll người nói**: dùng luôn hình trong video tự quay làm cảnh chính — cắt lặng đồng bộ hình + tiếng, zoom xen kẽ ở chỗ cắt, B-roll tự phủ lên theo kịch bản.
- **41 phông tiếng Việt**, **30 chuyển cảnh**, **14 hiệu ứng** (hạt phim, viền điện ảnh, VHS, rung máy…) — kiểu edit tự chọn & xen kẽ; AI tự tạo **footage video** khi cảnh cần chuyển động (**Seedance qua BytePlus ModelArk hoặc Seevio**, hoặc Replicate: Wan 2.2/Kling/Veo/Seedance).
- **Chỉnh sửa như CapCut**: tách/cắt/kéo, nam châm, Undo/Redo, **menu chuột phải** (nhân bản, tách âm thanh, đóng băng khung…), **keyframe** (vị trí, thu phóng, xoay, độ đục, đường cong âm lượng), chữ **bật nảy / đánh máy / karaoke**, 14 kiểu chuyển cảnh; đổi voice → **tự căn nhịp** các phần liên quan.
- **An toàn dữ liệu**: tự lưu bản khôi phục, hỏi trước khi đóng khi chưa lưu, phát hiện & **tìm lại media bị thiếu**.
- **16:9 (YouTube) & 9:16 (TikTok/Reels/Shorts)**, thời lượng **theo voice/kịch bản** — không giới hạn cứng.
- AI **local** (Ollama/LM Studio, whisper.cpp, giọng đọc của máy, ComfyUI…) hoặc **API** (Claude, dịch vụ tương thích OpenAI, FPT.AI, ElevenLabs, Pexels, Pixabay) — không cấu hình gì vẫn chạy được.

- **Tự cập nhật**: phát hành bản mới lên GitHub → app của người dùng tự báo, tải và cài (Windows; Mac đã ký số) hoặc mở link tải (Mac chưa ký số).

Tài liệu: [Kiến trúc](docs/ARCHITECTURE.md) · [Timeline JSON Schema](docs/TIMELINE_SCHEMA.md) · [Lộ trình](docs/ROADMAP.md) · [Sửa lỗi & phát hành bản cập nhật](docs/RELEASE.md) · [Nhật ký thay đổi](CHANGELOG.md)

## Chạy nhanh

Yêu cầu: Node.js ≥ 22.12, npm. FFmpeg/ffprobe được tải kèm khi cài.

```bash
npm install
```

npm 11 có thể chặn script cài đặt — duyệt cho FFmpeg & esbuild rồi chạy lại:

```bash
npm install-scripts approve ffmpeg-static esbuild && npm rebuild ffmpeg-static esbuild
```

Chạy app (chế độ phát triển, tự nạp lại khi sửa mã):

```bash
npm run dev
```

Dữ liệu mẫu để thử "Dựng bằng AI" (media đặt tên có nghĩa + kịch bản tiếng Việt):

```bash
npm run demo:media
```

Hoặc dựng thẳng từ dòng lệnh (giọng đọc tiếng Việt của máy, xuất MP4 nháp):

```bash
npm run demo:autoedit -- --tts --export
```

Xem giao diện trên trình duyệt với dữ liệu giả lập (không cần Electron) — mở http://localhost:5199/?demo :

```bash
npm run dev:web
```

## Kiểm thử & đóng gói

```bash
npm run typecheck && npm test
```

Smoke test app thật (mở dự án, chụp màn hình, thoát):

```bash
npm run build && npx electron . --open=examples/demo/output/project.json --smoke-test=out/smoke.png
```

Đóng gói (chạy trên đúng hệ điều hành đích — FFmpeg tải theo nền tảng):

```bash
npm run dist:mac
```

```bash
npm run dist:win
```

Bộ cài build tại máy dùng để thử: nó **không tự cập nhật**. Bản phát hành chính thức được build tự động trên GitHub, nên người dùng nhận được cập nhật.

## Phát hành bản cập nhật

Ghi thay đổi vào `CHANGELOG.md`, tăng `version` trong package.json, commit và gắn tag `v<phiên bản>` bằng GitHub Desktop (không cần gõ lệnh — xem hướng dẫn), hoặc chạy:

```bash
npm run release:patch
```

GitHub Actions (`.github/workflows/build.yml`) sẽ build macOS (Apple Silicon + Intel) và Windows, tạo Release, và app của người dùng tự nhận bản mới.
Hướng dẫn đầy đủ (thiết lập GitHub lần đầu, ký số, mã nguồn riêng tư, máy chủ riêng): [docs/RELEASE.md](docs/RELEASE.md). Cấu hình đóng gói nằm ở `electron-builder.cjs`.

## Cú pháp kịch bản

```markdown
# Mở đầu
[FOOTAGE: flycam bay qua bờ biển lúc bình minh]
Xin chào các bạn! Hôm nay chúng ta cùng khám phá biển miền Trung.

# Làng chài
Từ sáng sớm, người dân làng chài đã tất bật kéo lưới. [TEXT: Làng chài Nhơn Lý]

# Kết
[ẢNH: hoàng hôn trên biển | 3s]
Cảm ơn các bạn đã theo dõi!
```

| Cú pháp | Ý nghĩa |
|---------|---------|
| `# Tiêu đề`, `CẢNH 2: …` | Bắt đầu phân cảnh (không có → mỗi đoạn văn là 1 phân cảnh) |
| `[FOOTAGE: …]` `[B-ROLL: …]` `[HÌNH: …]` | Yêu cầu cảnh quay — dùng media khớp tốt, nếu không AI tự tìm/tạo và chèn đúng phân cảnh |
| `[ẢNH: …]` `[VIDEO: …]` | Như trên nhưng chỉ định loại |
| `[TEXT: …]` `[TIÊU ĐỀ: …]` | Chữ/tiêu đề trên màn hình |
| `[… \| 3s]` | Cảnh không lời dài 3 giây |
| `[NHẠC: …]` `[GHI CHÚ: …]` | Gợi ý nhạc, ghi chú (không đọc) |

Mẹo: đặt tên file/thư mục media có nghĩa (`bien-hoang-hon.mp4`, `nhac-nen/…`) — AI khớp được cả khi tên không dấu. Bật LLM trong **Cài đặt AI** để khớp theo ngữ nghĩa.

## Cấu hình AI (Cài đặt AI trong app)

| Năng lực | Local (offline) | API | Không cấu hình |
|----------|-----------------|-----|-----------------|
| Đọc hiểu kịch bản | Ollama / LM Studio (tương thích OpenAI) | Claude (mặc định `claude-opus-5-5`) | Phân tích từ khoá |
| Xem & mô tả media | LM Studio / Ollama (model có thị giác) | Claude vision | Tên file, thư mục |
| Căn lời với voice | whisper.cpp | `/audio/transcriptions` | Dò khoảng lặng bằng FFmpeg |
| Giọng đọc | Giọng của máy (macOS `say`, Windows SAPI) | **FPT.AI** (giọng Việt), **ElevenLabs** (có mốc từ cho karaoke), `/audio/speech` | Ước lượng thời lượng |
| Footage | **ComfyUI API** (workflow ảnh/video), lệnh tuỳ chỉnh (SDXL, Wan…) | Pexels, **Pixabay**, OpenAI **gpt-image-2** (`/images/generations`, `/images/edits` cho thumbnail) | Khung tạm (đánh dấu cần thay) |
| Đoạn đẹp, nhịp nhạc, lọc ồn giọng | FFmpeg + RNNoise (luôn có) | — | — |
| Video AI cho cảnh thiếu hình | ComfyUI (Wan 2.2, LTX…) | **Seedance (BytePlus ModelArk hoặc Seevio)**, **Replicate** (Wan 2.2, Seedance, Kling, Veo) — tính phí, giới hạn cảnh/lần | Ảnh AI / khung tạm |
| Tách giọng khỏi nhạc nền | audio-separator / Demucs (cài riêng, gọi qua lệnh) | — | Chỉ lọc ồn |

**Giọng Việt miễn phí trên máy, nhân bản giọng của bạn**: [VieNeu-TTS](https://github.com/pnnbao97/VieNeu-TTS) (Apache-2.0) có server tương thích OpenAI → Cài đặt AI → TTS "Tương thích OpenAI", địa chỉ `http://127.0.0.1:8000/v1`.

**ComfyUI**: trong ComfyUI chọn *Export (API)* để lưu workflow `.json`, thay ô prompt bằng `{{prompt}}` (có thể dùng thêm `{{negative}} {{seed}} {{width}} {{height}} {{frames}} {{fps}}`), rồi trỏ tới file đó trong Cài đặt AI → Footage.

API key được mã hoá bằng Keychain (macOS) / DPAPI (Windows).

## Giới hạn hiện tại (v0.4)

- Ứng dụng chưa ký số Apple (đã ký ad-hoc): macOS lần đầu báo "không xác minh được" → Cài đặt hệ thống → Quyền riêng tư & Bảo mật → **Vẫn mở** (xem [RELEASE.md](docs/RELEASE.md) nếu báo "bị hỏng"); Windows SmartScreen cảnh báo. Tự cập nhật trên Mac cần ký Developer ID (đã kiểm chứng: Mac từ chối cài bản chưa ký). Khi chưa ký, app báo bản mới và mở link tải DMG để người dùng cài đè. Windows tự cập nhật được cả khi chưa ký.
- Tự cập nhật trên Windows dùng cơ chế chuẩn của electron-updater (NSIS) nhưng **chưa chạy thử trên máy Windows thật**. Trên Mac đã thử phát hiện bản mới, tải ngầm và chuyển sang tải tay với máy chủ cập nhật tạm.
- Keyframe chưa kéo trực tiếp trên timeline (sửa qua Inspector); chữ chưa có keyframe thu phóng/xoay.
- Karaoke chính xác theo từng từ khi có mốc từ của voice (ASR); nếu không, chia đều theo số ký tự.
- Crossfade cần clip trước còn "đuôi" nguồn; nếu hết nguồn, chuyển cảnh thành mờ qua nền.
- Preview đồng bộ theo `<video>` (đủ cho chỉnh sửa; độ chính xác từng khung sẽ nâng cấp bằng WebCodecs).
- Adapter API (Claude & Claude vision, FPT.AI, ElevenLabs, Pexels, Pixabay, ComfyUI, OpenAI-compatible ASR/TTS/ảnh/vision) đã viết theo tài liệu và có test với dữ liệu giả lập, nhưng **chưa chạy thử với key/máy chủ thật**; luồng offline (đoạn đẹp, beat-sync, dựng lại phân cảnh, học few-shot) đã kiểm thử trong app thật.
- Replicate (video AI) đã kiểm thử bằng máy chủ giả lập theo tài liệu API, **chưa chạy với token thật**; VieNeu-TTS chưa chạy thử thật.
- A-roll: zoom xen kẽ giữ phần trên khung (chưa bám khuôn mặt); video ngang đưa sang 9:16 được cắt giữa khung. Chưa lọc tiếng "ờ, à" (chỉ cắt lặng).
- Chọn "đoạn đẹp" dựa trên tín hiệu ảnh (sáng, màu, chuyển động, điểm cắt) chứ chưa hiểu nội dung từng khung; dò beat hợp nhạc có nhịp rõ (pop/EDM), kém hơn với nhạc không lời tự do.

## Phím tắt

| Phím | Tác dụng |
|------|----------|
| Space | Phát / dừng |
| ⌘/Ctrl+B | Tách tại đầu phát |
| ⌘/Ctrl+D | Nhân bản clip |
| Delete · ⇧Delete | Xoá · Xoá & dồn khoảng trống |
| ⌘/Ctrl+Z · ⌘/Ctrl+⇧+Z | Hoàn tác · Làm lại |
| ← → (⇧ = 1 giây) | Lùi/tiến 1 khung |
| ⌘/Ctrl+S · ⌘/Ctrl+⇧+S · ⌘/Ctrl+O | Lưu · Lưu thành · Mở |
| Chuột phải trên clip | Menu thao tác nhanh |
