# Dành cho người phát triển

Giới thiệu app cho người dùng nằm ở [README](../README.md). Trang này dành cho người sửa mã nguồn.

Tên cũ của app là NSV Edit. Tên gói và thư mục dữ liệu vẫn là «AI Edit Studio», để máy đang dùng cập nhật lên mà không mất cài đặt.

Tài liệu khác: [Kiến trúc](ARCHITECTURE.md), [Schema dự án](TIMELINE_SCHEMA.md), [Phát hành bản cập nhật](RELEASE.md), [Lộ trình](ROADMAP.md).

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

Ghi thay đổi vào `CHANGELOG.md`, tăng `version` trong `package.json` và `package-lock.json`, commit rồi gắn tag `v<phiên bản>`. GitHub Actions (`.github/workflows/build.yml`) build cho macOS và Windows, tạo Release, app của người dùng tự nhận bản mới. Hướng dẫn đầy đủ: [RELEASE.md](RELEASE.md).

## Dịch vụ AI (Cài đặt trong app)

| Việc | Dùng được | Không có thì |
|---|---|---|
| Viết lời, chọn cảnh, học mẫu (mục AI) | Claude, hoặc dịch vụ tương thích OpenAI | tự viết lời, chọn cảnh theo tên file |
| Nghe lời nói trong clip (mục AI) | whisper.cpp ngay trên máy, app tự cài | không cắt được livestream, phụ đề của giọng thu sẵn rải đều |
| Giọng đọc (mục Giọng đọc) | CapCut, Vbee, FPT.AI, Viettel AI, ElevenLabs, giọng của máy | chọn dạng «Chỉ nhạc và chữ» hoặc «Beauty, chỉ nhạc» |
| Ảnh minh hoạ (mục Ảnh và nhạc) | OpenAI hoặc dịch vụ tương thích, tính phí theo ảnh | chỉ dùng cảnh trong source |
| Cảnh video AI (mục Ảnh và nhạc) | Seedance, Replicate, tính phí theo cảnh | dùng lại cảnh trong source |

API key được mã hoá bằng DPAPI (Windows) hoặc Keychain (macOS).

## Giới hạn hiện tại

- App chưa ký số. Windows SmartScreen có thể cảnh báo lúc cài; macOS lần đầu báo «không xác minh được», xem [RELEASE.md](RELEASE.md).
- Tạo giọng CapCut phải mượn chuột khoảng nửa phút mỗi lượt, vì CapCut không có lối nào khác cho app bên ngoài.
- Nhãn dán chỉ có trong dự án CapCut, video app tự xuất MP4 không có.
- Livestream được nghe bằng máy nên con số có thể nghe nhầm, cần nghe lại trước khi đăng.
