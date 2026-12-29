# CUKCUK (AI Edit Studio, tên cũ NSV Edit): ghi chú cho Claude

Claude Code tự đọc file này mỗi khi mở dự án, trên Mac hay Windows. Nó gom những điều đã thống nhất với chủ dự án qua phiên chat «APP NSV» trên Mac (01–13/12/2026). Bản chữ đầy đủ của phiên đó: `NSV-Edit-doan-chat-APP-NSV.md`, file này không nằm trong repo; chủ dự án tự chép sang máy.

## Dự án

- App desktop ra lệnh cho CapCut dựng video. App là «đầu não»: đọc source, học clip mẫu, viết lời, chọn cảnh, giọng, nhạc, tiếng động; CapCut là nơi dựng và chỉnh tay. Windows x64 đưa sang CapCut; macOS (arm64, x64) chỉ xuất MP4.
- Từ 0.17 (28/12/2026) giao diện chỉ còn ba tấm Source, Mẫu, Video. Chủ dự án muốn tinh gọn, ai cũng dùng được: đừng thêm lại timeline, mục «Đã dựng» hay «Công cụ khác».
- Từ 0.18 (29/12/2026) giao diện kiểu kính lỏng (Liquid Glass), chủ dự án muốn thân thiện, sang, hơi tương lai: không có dấu «+» và «=» giữa các tấm. Nền thép đen, kính khói, cả app một màu nhấn (`shared/accent.ts`, mặc định xanh chanh, đổi trong Cài đặt). Bản lụa hồng đã làm và bị chê «nữ tính quá» (29/12/2026), đừng quay lại hồng. Trang điện thoại luôn theo cùng kiểu với máy tính. Màu của giao diện không dính tới màu chữ trong video (hộp trắng viền đen, phụ đề đỏ viền trắng là chuẩn đã duyệt).
- Công nghệ: Electron + TypeScript + React + Zustand + Immer + zod. Build bằng electron-vite, đóng gói bằng electron-builder 26, test bằng vitest.
- Repo GitHub công khai: `lehoanglongkigd-eng/ai-edit-studio`, nhánh `main`.
- Tài liệu (đọc khi cần):
  - `docs/ARCHITECTURE.md`: kiến trúc.
  - `docs/RELEASE.md`: phát hành và cập nhật.
  - `docs/TIMELINE_SCHEMA.md`: schema dự án.
  - `docs/ROADMAP.md`.
  - `docs/QUY-TRINH-NSV.md`: cách dùng app, viết cho người dùng.
  - `CHANGELOG.md`: lịch sử từng bản, mới nhất ở trên.
- Bố cục mã:
  - `src/main`: tiến trình Electron chính.
    - `render/`: `exporter.ts` xuất video, `graph.ts` dựng filter FFmpeg, `hw.ts` tăng tốc phần cứng.
    - `media/camera.ts`: đo máy quay rung hay lia êm ở từng khoảnh khắc, để chọn khúc cắt.
    - `templates/`: hàng đợi dựng (`runner.ts`, `service.ts`), Thời sự (`news/plan.ts`, `grid.ts`, `editor.ts`), nghe lời nói (`listen.ts`), thông báo góc màn hình và về điện thoại (`notice.ts`).
      - `points/` là Kiến thức, Beauty và mẫu của người dùng: `script.ts` + `plan.ts` cho video đọc lời, `text.ts` nhạc và chữ, `reel.ts` + `reel-ask.ts` chỉ nhạc, `live-cut.ts` + `live.ts` cắt livestream, `moments.ts` + `sounds.ts` chọn chỗ và loại tiếng động.
    - `capcut/`: ghi dự án CapCut, kho nhạc, hiệu ứng và nhãn dán CapCut trên máy, học mẫu từ clip (`host.ts`, `from-sample.ts`), bộ tự bấm giọng (`auto-voice.ts`, `robot.ps1`).
    - `phone/`: trang ra lệnh trên điện thoại (`page.html`, `host.ts`, `server.ts`), nhận clip (`inbox.ts`), báo về điện thoại (`push.ts`, `sw.js`, `tailnet.ts`), mặc định tắt.
    - `brain/`, `ai/`, `sample/`: đọc hiểu source, gọi Claude và các dịch vụ AI, kho mẫu trên mạng (`sample/gallery.ts`). Còn vài luồng dựng cũ (Director, Montage, Edit theo mẫu) không có cửa vào trên giao diện nữa.
    - `updater*.ts`: tự cập nhật.
  - `src/renderer`: giao diện React. Màn duy nhất nằm ở `components/home/` (`SourceSheet`, `SampleSheet`, `VideoSheet`, lúc dựng là `JobSheet`; màu ở `home.css`), Cài đặt ở `components/settings/`.
  - `src/shared`: schema zod (`schema/project.ts`, `templates/job.ts`, …) và hàm dùng chung. Máy tính và điện thoại cùng lấy chữ từ `templates/progress.ts`, `templates/say.ts`, lệnh ra từ `command.ts`, tên app từ `app.ts`.
  - `src/mcp`: MCP server `nsv-edit`, để Claude Desktop ra lệnh dựng video.
  - `tests/`: toàn bộ test vitest.

## Lệnh

| Việc | Lệnh |
|---|---|
| Cài thư viện (máy mới) | `npm install` |
| Kiểm tra kiểu | `npm run typecheck` |
| Chạy toàn bộ test | `node node_modules/vitest/vitest.mjs run` (khoảng 1.330 test; chia `--shard=1/4` … `4/4` chạy cùng lúc thì chưa tới 1 phút) |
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
2. Thêm mục `## [x.y.z] — YYYY-MM-DD` ở đầu `CHANGELOG.md`. Nội dung mục này hiện trong app («Có gì mới»). Viết cho người dùng đọc, bằng tiếng Việt, mỗi dòng một ý ngắn. Trang tải trên GitHub KHÔNG lấy nội dung này mà lấy đoạn mô tả giữa hai dòng đánh dấu trong `README.md`: chủ dự án dặn (28/12/2026) chỉ ghi tên app, phát triển bởi MAICOLONK, các tính năng, đơn giản, tiếng Việt và tiếng Anh. Muốn thay mô tả của bản đã đăng thì đẩy tag phụ `vX.Y.Z-notes`.
3. Chạy `npm run typecheck` và toàn bộ test, phải qua hết.
4. Commit, rồi gắn tag `vX.Y.Z` vào commit đó và đẩy cả commit lẫn tag.
   - Trên Mac đã làm bằng GitHub Desktop: History → chuột phải commit trên cùng → Create Tag… → gõ tag → Create Tag → Push origin.
   - Git dòng lệnh trên Mac không có quyền push.
5. GitHub Actions (`.github/workflows/build.yml`) đóng gói rồi tự đăng. Chủ dự án dặn (28/12/2026) ưu tiên Windows: bản Windows đăng ngay khi xong (khoảng 5 phút), bản Mac xong sau thì tự thêm vào đúng bản phát hành đó.
   - Theo dõi qua API công khai: `https://api.github.com/repos/lehoanglongkigd-eng/ai-edit-studio/actions/runs?per_page=1`. Không cần đăng nhập; máy không cài `gh`.
   - Runner Mac đôi khi kẹt («The job was not acquired by Runner»). Khi đó bấm «Re-run failed jobs» sau, hoặc đẩy tag phụ `vX.Y.Z-mac` (lần sau `-mac2`…) để chỉ làm lại phần Mac; `vX.Y.Z-win` thì chỉ làm Windows. Đừng chạy lại liên tục.
   - Đã đăng rồi thì không xoá hay dời tag `vX.Y.Z`: xoá tag là GitHub gỡ bản phát hành xuống, máy đang cập nhật bị lỗi.
6. App của người dùng tự cập nhật: Windows qua NSIS; Mac tự thay app trong Applications, kể cả khi app đang chạy từ file .dmg.

## Những chỗ dễ sai (đã từng gặp)

- **Đặt đoạn tiếng vào đúng giây** (`graph.ts` → `buildAudioJob`):
  - Dùng khoảng lặng thật (`anullsrc` + `atrim` + `concat`), không dùng `adelay`.
  - Lý do: FFmpeg 6.1 bản Windows dời mốc thời gian thay vì chèn lặng. Hậu quả là mất giọng hook và tiếng sớm hơn hình. Đã sửa ở 0.9.8.
- **Xuất song song nhiều khúc bằng GPU** (`exporter.ts` → `renderChunk`):
  - Mỗi khúc tự nhớ lần dựng có dùng GPU không. Lỗi NVENC/D3D11VA thì khúc nào cũng làm lại bằng phần mềm. Đã sửa ở 0.9.8.
- **`assignClips` (grid.ts) sửa thẳng vào map `used` được truyền vào.** Muốn so sánh trước và sau thì phải chụp lại bản sao trước khi gọi.
- **Mô tả tool MCP trong `src/mcp/tools.ts` phải ≤ 1200 ký tự.** Có test kiểm tra trong `tests/mcp-bridge.test.ts`.
- **Đổi tên app thì giữ nguyên các chỗ sau**, kẻo máy đang dùng mất cài đặt hoặc không cập nhật được: `appId`, `productName` «AI Edit Studio» (thư mục dữ liệu), tên bộ cài `AI-Edit-Studio-*`, `NSV Edit.exe`, mã MCP `nsv-edit`, `%LOCALAPPDATA%\NSV Edit\whisper`.
- **Lệnh cũ trên đĩa thiếu trường mới.** `job.json` được đọc thẳng, không qua zod, nên mọi trường thêm sau phải có giá trị thay thế (vd `formOfJob`). Đã làm trang điện thoại lỗi lúc làm 0.17.
- **Mac: app chạy thẳng từ .dmg bị macOS «dời chỗ» (AppTranslocation).** Updater đọc `/sbin/mount` (`updater.ts`) và dò ra đường dẫn gốc (`translocationOrigin` trong `updater-core.ts`).
- **Chỉ có trên Mac:**
  - OCR Apple Vision (`src/main/media/eye.ts`, `npm run build:vision`).
  - whisper-cli cài bằng Homebrew khi thử nghiệm.
  - Trên Windows các phần này tự lùi về cách khác; test nào cần chúng thì tự bỏ qua.
- **Chạy thử phần điện thoại thì phải thay `tailnet.ts` bằng bản giả.** `keepFar()` tự gọi `tailscale serve` thật khi `phone.json` có mục `https`: đã lỡ gọi trên máy chủ dự án lúc làm 0.18, may là chưa được cho phép nên không đổi gì. Test đã có `vi.mock` cho file này.
- **iPhone chỉ nhận báo khi trang được ghim ra màn hình chính và mở bằng https.** Trang ghim không dùng chung bộ nhớ với Safari nên `start_url` phải kèm mã ghép.
- **Dữ liệu của app không nằm trong repo:** cài đặt, khoá API, thư viện nhạc, job, giọng AI đã tạo. Nó nằm trong thư mục dữ liệu app trên từng máy. Sang máy mới, người dùng tự nhập lại khoá trong Cài đặt.

## Trạng thái (29/12/2026)

- Bản đã phát hành trên GitHub: **0.18.0** (giao diện tối kính khói một màu nhấn, xem trước và bỏ từng clip trong Source, app đo độ run và đường lia để chọn khúc quay, dạng «Beauty, chỉ nhạc», 16 mẫu có sẵn, kho mẫu trên mạng, gửi clip và nhận báo trên iPhone). 0.17.1: tên dạng nói rõ có giọng đọc hay không, hết đuôi đen. 0.17.0 là bản đổi tên CUKCUK: giao diện ba tấm, chỉ nhạc và chữ, cắt livestream, nhãn dán, ảnh bìa. Bản 0.16.0 chỉ dùng thử trên một máy, không phát hành: các máy khác đi thẳng từ 0.15.0 lên 0.17.0.
- Mã nguồn đầy đủ của 0.16.0 (còn timeline và các công cụ cũ): `release/0.16.0/ma-nguon-0.16.0.zip`, chỉ có trên máy của chủ dự án.
- Đã chạy thật ở 0.17.0 trên máy chủ dự án (28/12/2026): tự cập nhật qua GitHub, app tự bấm tạo giọng CapCut, nhãn dán và ảnh bìa vào dự án.
- Chưa thử trên CapCut thật: cắt livestream, «Beauty, chỉ nhạc» (0.18). Chưa thử với Claude thật: học mẫu, chọn đoạn livestream, viết gọn chữ khi bài quá dài (0.17.1), xếp cảnh cho «Beauty, chỉ nhạc» (0.18). Chưa thử trên iPhone thật: gửi clip, «Bật báo» qua Tailscale (0.18).
- README là trang giới thiệu cho người dùng, ngắn, hai ngôn ngữ Việt và Anh, sửa bên này thì sửa cả bên kia. Phần cho người sửa mã nằm ở `docs/PHAT-TRIEN.md`.
