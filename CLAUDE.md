# NSV Edit (AI Edit Studio): ghi chú cho Claude

Claude Code tự đọc file này mỗi khi mở dự án, trên Mac hay Windows. Nó gom những điều đã thống nhất với chủ dự án qua phiên chat «APP NSV» trên Mac (01–13/12/2026). Bản chữ đầy đủ của phiên đó: `NSV-Edit-doan-chat-APP-NSV.md`, file này không nằm trong repo; chủ dự án tự chép sang máy.

## Dự án

- App desktop dựng video tự động bằng AI, giao diện kiểu CapCut. AI dựng xong, người dùng chỉnh tiếp trên timeline. Chạy trên macOS (arm64, x64) và Windows x64.
- Công nghệ: Electron + TypeScript + React + Zustand + Immer + zod. Build bằng electron-vite, đóng gói bằng electron-builder 26, test bằng vitest.
- Repo GitHub công khai: `lehoanglongkigd-eng/ai-edit-studio`, nhánh `main`.
- Tài liệu (đọc khi cần):
  - `docs/ARCHITECTURE.md`: kiến trúc.
  - `docs/RELEASE.md`: phát hành và cập nhật.
  - `docs/TIMELINE_SCHEMA.md`: schema dự án.
  - `docs/ROADMAP.md`.
  - `docs/QUY-TRINH-NSV.md`: cây thư mục dự án chuẩn NSV.
  - `CHANGELOG.md`: lịch sử từng bản, mới nhất ở trên.
- Bố cục mã:
  - `src/main`: tiến trình Electron chính.
    - `render/`: `exporter.ts` xuất video, `graph.ts` dựng filter FFmpeg, `hw.ts` tăng tốc phần cứng.
    - `templates/`: Mẫu nhanh (`runner.ts`, `news/plan.ts`, `grid.ts`, `editor.ts`).
    - `brain/` và `ai/`: dựng AI, Director, Montage.
    - `sample/`: Edit theo mẫu.
    - `updater*.ts`: tự cập nhật.
  - `src/renderer`: giao diện React (`App.tsx`, `components/…`, `store/editor.ts`).
  - `src/shared`: schema zod (`schema/project.ts`, `templates/job.ts`, …) và hàm dùng chung.
  - `src/mcp`: MCP server `nsv-edit`, để Claude Desktop ra lệnh dựng video.
  - `tests/`: toàn bộ test vitest.

## Lệnh

| Việc | Lệnh |
|---|---|
| Cài thư viện (máy mới) | `npm install` |
| Kiểm tra kiểu | `npm run typecheck` |
| Chạy toàn bộ test | `node node_modules/vitest/vitest.mjs run` (khoảng 870 test, khoảng 25 s) |
| Chạy app khi phát triển | `npm run dev` |
| Xem giao diện bằng trình duyệt (dữ liệu giả) | `node node_modules/vite/bin/vite.js --config vite.web.config.mts --port 5199 --strictPort` |
| Sửa schema dự án xong | `npm run schema` (sinh lại `schemas/*.json`) |
| Đóng gói tại máy | `npm run dist:win` / `npm run dist:mac` |

- Không có linter. Chỉ dùng typecheck và vitest; style tự giữ cho giống code xung quanh.
- `.claude/launch.json` bị gitignore vì chứa đường dẫn Mac. Trên máy mới, tạo lại cấu hình `ui-web-preview` cổng 5199 với lệnh ở bảng trên.

## Quy tắc làm việc (chủ dự án đã dặn)

- **Ngôn ngữ và báo cáo**
  - Trả lời bằng tiếng Việt, ngắn gọn. Việc dài thì báo tiến độ vài chữ.
  - Báo đúng sự thật: test lỗi thì nói lỗi, bước nào chưa làm hoặc chưa kiểm chứng thì nói rõ.
- **Git**
  - Chỉ commit hoặc push khi được bảo.
  - Lời commit viết tiếng Việt, cuối có dòng `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Công cụ và thư viện**
  - Không chạy `npx` với công cụ chưa có trong `node_modules` (đã từng gây sự cố với prettier và eslint).
  - Hỏi trước khi tải file, thêm thư viện npm, hay tải model.
- **Khoá, mật khẩu, thông tin cá nhân**
  - Không đọc `secrets.json`, kể cả trong thư mục dữ liệu app và thư mục test. Chỉ dùng các cờ true/false từ `settings.get()`.
  - Không gõ API key hay mật khẩu thay người dùng.
  - Không gửi email hay thông tin cá nhân ra dịch vụ ngoài.
- **Dịch vụ tốn tiền**
  - Hỏi trước khi gọi thật ElevenLabs, Vbee, Viettel, Seedance (BytePlus/Seevio), OpenAI ảnh.
  - Gọi Claude để chạy lại test thì được.
  - Không tự tạo cảnh Seedance hay ảnh OpenAI. Job test không ghi chú kiểu «thiếu cảnh thì tạo».
  - Giọng đọc khi test: dùng giọng hệ thống (Mac: Linh), không dùng Vbee.
- **Không đụng dữ liệu thật của người dùng**
  - Thư mục source / footage của người dùng chỉ đọc: cần thì chép ra, không sửa, không xoá.
  - Không đổi cài đặt của app đang dùng thật. Chạy thử app bằng `--user-data-dir` riêng.
  - File tạm để trong thư mục tạm, không rải vào repo hay thư mục của người dùng.
  - Không xoá bài nhạc giấy phép CC BY-SA đã tải về thư viện.

## Phát hành bản mới

1. Nâng phiên bản ở ba chỗ: `package.json` (dòng `"version"`) và `package-lock.json` (hai dòng `"version"` ở đầu file).
2. Thêm mục `## [x.y.z] — YYYY-MM-DD` ở đầu `CHANGELOG.md`. Nội dung mục này thành ghi chú phát hành trên GitHub và hiện trong app («Có gì mới»). Viết cho người dùng đọc, bằng tiếng Việt.
3. Chạy `npm run typecheck` và toàn bộ test, phải qua hết.
4. Commit, rồi gắn tag `vX.Y.Z` vào commit đó và đẩy cả commit lẫn tag.
   - Trên Mac đã làm bằng GitHub Desktop: History → chuột phải commit trên cùng → Create Tag… → gõ tag → Create Tag → Push origin.
   - Git dòng lệnh trên Mac không có quyền push.
5. GitHub Actions (`.github/workflows/build.yml`) đóng gói mac-arm64, mac-x64, win-x64 rồi tự đăng bản phát hành, mất khoảng 15–25 phút.
   - Theo dõi qua API công khai: `https://api.github.com/repos/lehoanglongkigd-eng/ai-edit-studio/actions/runs?per_page=1`. Không cần đăng nhập; máy không cài `gh`.
   - Runner Mac đôi khi kẹt. Khi đó bấm «Re-run failed jobs» sau, đừng chạy lại liên tục.
6. App của người dùng tự cập nhật: Windows qua NSIS; Mac tự thay app trong Applications, kể cả khi app đang chạy từ file .dmg.

## Những chỗ dễ sai (đã từng gặp)

- **Đặt đoạn tiếng vào đúng giây** (`graph.ts` → `buildAudioJob`):
  - Dùng khoảng lặng thật (`anullsrc` + `atrim` + `concat`), không dùng `adelay`.
  - Lý do: FFmpeg 6.1 bản Windows dời mốc thời gian thay vì chèn lặng. Hậu quả là mất giọng hook và tiếng sớm hơn hình. Đã sửa ở 0.9.8.
- **Xuất song song nhiều khúc bằng GPU** (`exporter.ts` → `renderChunk`):
  - Mỗi khúc tự nhớ lần dựng có dùng GPU không. Lỗi NVENC/D3D11VA thì khúc nào cũng làm lại bằng phần mềm. Đã sửa ở 0.9.8.
- **`assignClips` (grid.ts) sửa thẳng vào map `used` được truyền vào.** Muốn so sánh trước và sau thì phải chụp lại bản sao trước khi gọi.
- **Mô tả tool MCP trong `src/mcp/tools.ts` phải ≤ 1200 ký tự.** Có test kiểm tra trong `tests/mcp-bridge.test.ts`.
- **Mac: app chạy thẳng từ .dmg bị macOS «dời chỗ» (AppTranslocation).** Updater đọc `/sbin/mount` (`updater.ts`) và dò ra đường dẫn gốc (`translocationOrigin` trong `updater-core.ts`).
- **Chỉ có trên Mac:**
  - OCR Apple Vision (`src/main/media/eye.ts`, `npm run build:vision`).
  - whisper-cli cài bằng Homebrew khi thử nghiệm.
  - Trên Windows các phần này tự lùi về cách khác; test nào cần chúng thì tự bỏ qua.
- **Dữ liệu của app không nằm trong repo:** cài đặt, khoá API, thư viện nhạc, job, giọng AI đã tạo. Nó nằm trong thư mục dữ liệu app trên từng máy. Sang máy mới, người dùng tự nhập lại khoá trong Cài đặt.

## Trạng thái (13/12/2026)

- Bản mới nhất là **0.9.8**, đã phát hành. Nội dung:
  - Windows xuất đủ giọng hook.
  - GPU lỗi thì tự chuyển sang mã hoá phần mềm.
  - Có ô «Tên video + Lưu vào» ở đầu các luồng dựng.
- Đang chờ chủ dự án thử trên Windows: mở lại dự án Mẫu nhanh rồi Xuất. Video phải có giọng hook ở đầu và tiếng dài bằng hình.
- Kế hoạch 0.9 (trang chủ 2 lối vào, Seedance + OpenAI ảnh, Edit theo mẫu chép y chang, Mẫu nhanh nâng cấp, thumbnail) đã làm qua các bản 0.9.0 → 0.9.8; chi tiết trong `CHANGELOG.md`.
