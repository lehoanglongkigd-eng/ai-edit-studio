# CUKCUK

App máy tính **ra lệnh cho CapCut dựng video**. Đưa thư mục clip, chọn mẫu, ghi video nói về gì. App viết lời, chọn cảnh, giọng, nhạc, tiếng động, rồi đưa sang CapCut thành từng dự án sửa được.

Tên cũ là NSV Edit. Tên gói và thư mục dữ liệu vẫn là «AI Edit Studio», để máy đang dùng cập nhật lên mà không mất cài đặt.

## App làm được gì

- **Source + Mẫu = Video**: ba tấm trên một màn hình, làm từ trái sang phải.
- **Học từ clip mẫu**: dán link TikTok, YouTube hoặc thả file. App học nhịp cắt, kiểu chữ, không khí nhạc, tiếng động, rồi tự lưu thành mẫu để dùng cho lần sau.
- **Ba dạng video**: đọc lời, chỉ nhạc và chữ, cắt đoạn hay từ livestream.
- **Nhiều video một lượt**, mỗi video một chủ đề, kịch bản, tít và nhạc riêng.
- **Giọng đọc** của CapCut (app tự bấm tạo giọng) hoặc Vbee, FPT.AI, Viettel AI, ElevenLabs.
- **Nhạc, tiếng động, nhãn dán** lấy từ kho CapCut có sẵn trên máy. **Ảnh bìa** làm luôn trong lượt dựng.
- **Ra lệnh từ xa**: trang web trên điện thoại (cùng Wi-Fi hoặc qua Tailscale), hoặc nhắn Claude (MCP).
- **Tự cập nhật** khi có bản mới trên GitHub.

Dự án CapCut chỉ có trên Windows có cài CapCut. Trên Mac app xuất thẳng MP4.

Tài liệu: [Cách dùng](docs/QUY-TRINH-NSV.md) · [Nhật ký thay đổi](CHANGELOG.md) · [Kiến trúc](docs/ARCHITECTURE.md) · [Schema dự án](docs/TIMELINE_SCHEMA.md) · [Phát hành bản cập nhật](docs/RELEASE.md)

## Chạy nhanh

Cần Node.js ≥ 22.12 và npm. FFmpeg, ffprobe được tải kèm khi cài.

```bash
npm install
```

npm 11 có thể chặn script cài đặt. Duyệt cho FFmpeg và esbuild rồi chạy lại:

```bash
npm install-scripts approve ffmpeg-static esbuild && npm rebuild ffmpeg-static esbuild
```

Chạy app khi phát triển, tự nạp lại lúc sửa mã:

```bash
npm run dev
```

Xem giao diện trên trình duyệt với dữ liệu giả, không cần Electron, ở http://localhost:5199/?demo :

```bash
npm run dev:web
```

## Kiểm thử và đóng gói

```bash
npm run typecheck && npm test
```

Đóng gói trên đúng hệ điều hành đích, vì FFmpeg tải theo nền tảng:

```bash
npm run dist:win
```

```bash
npm run dist:mac
```

Bộ cài build tại máy chỉ để thử, nó **không tự cập nhật**. Bản phát hành được build trên GitHub.

## Phát hành bản cập nhật

Ghi thay đổi vào `CHANGELOG.md`, tăng `version` trong `package.json` và `package-lock.json`, commit rồi gắn tag `v<phiên bản>`. GitHub Actions (`.github/workflows/build.yml`) build cho macOS và Windows, tạo Release, app của người dùng tự nhận bản mới. Hướng dẫn đầy đủ: [docs/RELEASE.md](docs/RELEASE.md).

## Dịch vụ AI (Cài đặt trong app)

| Việc | Dùng được | Không có thì |
|---|---|---|
| Viết lời, chọn cảnh, học mẫu (mục AI) | Claude, hoặc dịch vụ tương thích OpenAI | tự viết lời, chọn cảnh theo tên file |
| Nghe lời nói trong clip (mục AI) | whisper.cpp ngay trên máy, app tự cài | không cắt được livestream, phụ đề của giọng thu sẵn rải đều |
| Giọng đọc (mục Giọng đọc) | CapCut, Vbee, FPT.AI, Viettel AI, ElevenLabs, giọng của máy | chọn dạng «Nhạc và chữ» |
| Ảnh minh hoạ (mục Ảnh và nhạc) | OpenAI hoặc dịch vụ tương thích, tính phí theo ảnh | chỉ dùng cảnh trong source |
| Cảnh video AI (mục Ảnh và nhạc) | Seedance, Replicate, tính phí theo cảnh | dùng lại cảnh trong source |

API key được mã hoá bằng DPAPI (Windows) hoặc Keychain (macOS).

## Giới hạn hiện tại

- App chưa ký số. Windows SmartScreen có thể cảnh báo lúc cài; macOS lần đầu báo «không xác minh được», xem [RELEASE.md](docs/RELEASE.md).
- Tạo giọng CapCut phải mượn chuột khoảng nửa phút mỗi lượt, vì CapCut không có lối nào khác cho app bên ngoài.
- Nhãn dán chỉ có trong dự án CapCut, video app tự xuất MP4 không có.
- Livestream được nghe bằng máy nên con số có thể nghe nhầm, cần nghe lại trước khi đăng.
