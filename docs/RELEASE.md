# Sửa lỗi, thêm tính năng & phát hành bản cập nhật

Tài liệu cho người duy trì ứng dụng. Mục tiêu: sửa xong → người đã cài **tự nhận bản mới**.

## Bức tranh tổng thể

```
Bạn sửa mã ──► tăng phiên bản + tag v… ──► GitHub Actions build Mac (Apple Silicon + Intel) & Windows
                                          └─► tạo GitHub Release (bộ cài + latest*.yml + mô tả app)
App người dùng (mở app / 6 giờ một lần) ──► thấy bản mới ──► Windows: tải ngầm → "Khởi động lại để cập nhật"
                                                         └─► Mac chưa ký số: nút "Tải bản mới" → cài đè DMG
```

Dự án, kiểu edit, cài đặt và API key của người dùng nằm ngoài thư mục app, nên cập nhật **không làm mất dữ liệu**.
File dự án có `schemaVersion`, nên bản mới luôn mở được dự án cũ (xem [TIMELINE_SCHEMA](TIMELINE_SCHEMA.md#phiên-bản--tương-thích)).

## Thiết lập một lần: tạo kho GitHub và đưa mã lên (không cần gõ lệnh)

**Bước 1 — Tạo tài khoản GitHub** (miễn phí): vào https://github.com/signup, làm theo hướng dẫn (email, mật khẩu, mã xác nhận gửi qua email).

**Bước 2 — Cài GitHub Desktop**: tải tại https://desktop.github.com → mở → *Sign in to GitHub.com* → đăng nhập tài khoản vừa tạo
(chọn *Configure Git* với tên/email của bạn khi được hỏi).

**Bước 3 — Đưa thư mục dự án vào GitHub Desktop**:
1. Menu *File → Add Local Repository…* → *Choose…* → chọn thư mục **Documents/app edit auto** → *Add Repository*.
2. GitHub Desktop báo thư mục chưa phải kho Git → bấm **create a repository** → để nguyên tên, *Git ignore: None*
   (dự án đã có sẵn file `.gitignore`) → **Create Repository**.
3. Ô *Summary* ở góc dưới bên trái gõ: `AI Edit Studio 0.3` → bấm **Commit to main**.

**Bước 4 — Đăng lên GitHub**: bấm **Publish repository** (thanh trên cùng):
- Name: `ai-edit-studio`
- **Bỏ chọn "Keep this code private"** nếu bạn muốn dùng tự cập nhật đơn giản nhất (kho công khai: ai cũng xem được mã).
  Muốn giữ mã **riêng tư** → để nguyên ô được chọn, rồi làm thêm mục *Mã nguồn riêng tư* bên dưới.
- Bấm **Publish Repository**. Xong: mở https://github.com/<tài-khoản>/ai-edit-studio để xem.

**Bước 5 — Bật quyền cho GitHub Actions đăng bản phát hành**: trên trang kho → *Settings → Actions → General* →
*Workflow permissions* → chọn **Read and write permissions** → *Save*.

**Bước 6 — Phát hành bản đầu tiên** (đã làm: bản **0.4.2**, tag `v0.4.2`). Tag `v0.4.0`, `v0.4.1`, `v0.4.3`, `v0.4.4` là các lần build lỗi, không có bộ cài —
có thể xoá ở trang *Tags* của kho trên GitHub. Từ nay mỗi bản mới làm theo mục "Mỗi lần phát hành" bên dưới.
**Người dùng cài bản này một lần bằng tay**; từ đó về sau app tự cập nhật.
Các bộ cài cũ (0.3.0 trở về trước) chưa có bộ tự cập nhật.

Hằng ngày: sửa mã xong → mở GitHub Desktop → gõ Summary → **Commit to main** → **Push origin** (sao lưu lên GitHub).
Chỉ khi muốn **gửi bản mới cho người dùng** mới làm mục "Mỗi lần phát hành".

## Mỗi lần phát hành

1. Sửa mã, rồi chạy kiểm tra:

   ```bash
   npm run typecheck && npm test
   ```

2. Ghi thay đổi vào đầu [CHANGELOG.md](../CHANGELOG.md), dạng `## [0.4.1] — 2026-12-20` kèm các gạch đầu dòng.
   Nội dung này hiện trong app của người dùng ở mục "Có gì mới". Trang tải trên GitHub thì lấy đoạn mô tả giữa hai dòng đánh dấu trong
   [README.md](../README.md); muốn thay mô tả của bản đã đăng thì sửa README, commit, rồi đẩy tag phụ `v0.4.1-notes` (lần sau `-notes2`…).
3. Tăng phiên bản và gắn tag — chọn **một** trong hai cách:

   **Cách A — chỉ bấm chuột (GitHub Desktop):**
   1. Mở `package.json`, sửa dòng `"version"` thành số mới (vd. `0.4.2` → `0.4.3`; bản có tính năng lớn thì tăng số giữa: `0.5.0`).
   2. GitHub Desktop → Summary `Phát hành 0.4.1` → **Commit to main**.
   3. Tab **History** → chuột phải commit vừa tạo → **Create Tag…** → gõ `v0.4.1` (có chữ v, đúng số trong package.json) → *Create Tag*.
   4. Bấm **Push origin** (GitHub Desktop đẩy kèm tag).

   **Cách B — một lệnh (Terminal, đã đăng nhập git):**

   ```bash
   npm run release:patch
   ```

   `release:patch` cho bản sửa lỗi (0.4.2 → 0.4.3), `release:minor` cho bản có tính năng mới (0.4.x → 0.5.0) — lệnh tự sửa package.json, tạo tag và đẩy lên.
4. Mở tab **Actions** trên GitHub để xem quá trình build. Bản Windows đăng trước (khoảng 5 phút), bản Mac tự thêm vào sau (khoảng 15–25 phút).
   Xong thì tab **Releases** có bản mới, và app của người dùng sẽ nhận trong lần mở tiếp theo.
   Tag sai số phiên bản so với package.json → bước "Gom file phát hành" báo lỗi rõ ràng, không phát hành nhầm.

Build lỗi vì GitHub không cấp được máy (thông báo *"The job was not acquired by Runner … even after multiple attempts"*):
trên trang lần chạy trong tab **Actions** bấm **Re-run failed jobs** (chạy lại đúng tag đó), hoặc gắn thêm tag phụ `v0.4.1-mac` vào đúng commit đó
rồi đẩy lên (lần sau `-mac2`, `-mac3`…): chỉ phần Mac chạy lại và thêm vào bản phát hành `v0.4.1`. Tag `v0.4.1-win` thì chỉ làm Windows.
**Không xoá tag chính `v0.4.1`** khi bản đó đã đăng: GitHub sẽ gỡ bản phát hành xuống.

Hai bản Mac (arm64 và x64) được build **trên cùng một loại máy** của GitHub, bản khác chip với máy đó là build chéo.
Từ 0.17.1 dùng máy chip Apple (`macos-26`) vì máy Intel hết (0.17.0, 0.17.1). Từ 0.4.5 tới 0.15.0 thì ngược lại: máy chip Apple
hết (0.4.3, 0.4.4) nên build trên máy Intel. Lại hết máy thì đổi `os` của cả hai dòng trong `build.yml` rồi chuyển `test` sang bản cùng chip.
Cách làm: `npm ci` với `npm_config_arch=<arm64|x64>` (FFmpeg tải đúng bản), `scripts/cross-deps.mjs` (cài ffprobe đúng bản),
Mắt Thần biên dịch với `-target` của kiến trúc đích; sau khi đóng gói, `scripts/check-mac-arch.mjs` kiểm tra Electron, FFmpeg,
ffprobe, Mắt Thần đều đúng kiến trúc, sai thì dừng, không phát hành. Test chỉ chạy ở job cùng chip với máy build.

Bản lỗi đã lỡ phát hành: **không xoá** bản đó. Hãy sửa lỗi rồi phát hành bản tiếp theo, vì app chỉ nâng lên, không hạ phiên bản.

## Ký số (khuyến nghị khi phát hành rộng)

| Nền tảng | Chưa ký | Đã ký |
|----------|---------|-------|
| Windows | Tự cập nhật **được**. Lần cài đầu SmartScreen cảnh báo ("More info → Run anyway") | Không còn cảnh báo |
| macOS | Lần cài đầu: mở app → macOS báo *không xác minh được* → **Cài đặt hệ thống → Quyền riêng tư & Bảo mật → Vẫn mở** (macOS cũ: chuột phải → Mở). Cập nhật (từ 0.4.5): **tự tải ngầm, tự thay app** khi khởi động lại hoặc tắt app; có thể hỏi mật khẩu Keychain một lần sau mỗi lần cập nhật. App chạy từ file .dmg / chưa kéo vào Applications / không có quyền ghi → báo bản mới + nút tải DMG | **Tự cập nhật** hoàn toàn, không cảnh báo |

**Mac báo "AI Edit Studio bị hỏng và không thể mở"** (bản 0.4.2 trở về trước, chưa ký ad-hoc): bấm *Huỷ*, mở Terminal chạy lệnh dưới rồi mở lại app:

```bash
xattr -dr com.apple.quarantine "/Applications/AI Edit Studio.app"
```

Từ bản 0.4.5, app được ký ad-hoc (chữ ký khớp nội dung) nên không còn báo "bị hỏng", chỉ cần bấm *Vẫn mở* như trên.

Đã kiểm chứng trên máy: Mac từ chối cài bằng Squirrel khi app chưa ký Developer ID ("Code signature … did not pass validation").
Vì vậy từ 0.4.5 app ký ad-hoc dùng bộ cập nhật riêng (src/main/updater.ts): tải gói .zip đúng kiến trúc, kiểm tra sha512,
chữ ký (codesign --verify --deep --strict), mã app và số phiên bản, giải nén sẵn vào `<dữ liệu app>/pending-update`;
khi app thoát, script tách rời (MAC_SWAP_SCRIPT) thay thư mục .app rồi mở lại. Đã chạy thử đầu-cuối: bản đóng gói 0.4.4
tự lên 0.4.5 qua máy chủ cục bộ (UPDATE_URL). Nhật ký: `<dữ liệu app>/logs/updater.log`.

Ký Mac cần tài khoản **Apple Developer Program** (99 USD/năm) và chứng chỉ *Developer ID Application*.
Đặt các giá trị sau trong GitHub → Settings → Secrets and variables → Actions → *Secrets*:

| Secret | Ý nghĩa |
|--------|---------|
| `CSC_LINK` | File `.p12` của chứng chỉ Developer ID, mã hoá base64 |
| `CSC_KEY_PASSWORD` | Mật khẩu file `.p12` |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | Để notarize với Apple |
| `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD` | (Tuỳ chọn) chứng chỉ ký số Windows |

Lần đầu bật ký Mac, người dùng đang chạy bản chưa ký cần cài tay bản đã ký một lần.
Từ đó trở đi Mac tự cập nhật.

## Mã nguồn riêng tư

1. Giữ kho mã nguồn ở chế độ Private, và tạo thêm một kho **Public rỗng** chỉ để phát hành (ví dụ `ai-edit-studio-releases`, có sẵn README).
2. Trong kho mã nguồn, vào Settings → Secrets and variables → Actions:
   - *Variables*: thêm `UPDATE_REPO` = `<tài-khoản>/ai-edit-studio-releases`.
   - *Secrets*: thêm `RELEASE_TOKEN`, là một Personal Access Token có quyền *Contents: Read and write* trên kho phát hành.

## Dùng máy chủ web riêng thay cho GitHub

Build với `UPDATE_URL=https://may-chu-cua-ban/ai-edit-studio` (biến môi trường), rồi chép toàn bộ
`release/<phiên bản>/*.{dmg,zip,exe,blockmap}` và `latest*.yml` lên đúng đường dẫn đó.
Với Mac, nếu build cả arm64 lẫn x64 thì gộp hai file `latest-mac.yml` bằng `node scripts/prepare-release.mjs`.

## Build tại máy

`npm run dist:mac` / `npm run dist:win` tạo bộ cài để **dùng thử**. Bản này không gắn nguồn cập nhật, nên mục Cập nhật sẽ báo "chưa gắn nguồn".
Muốn build tại máy mà vẫn tự cập nhật thì đặt biến môi trường trước lệnh build, ví dụ:

```bash
UPDATE_REPO=<tài-khoản>/ai-edit-studio npm run dist:mac
```

## Khi người dùng báo lỗi

- Nhờ người dùng gửi **phiên bản** (Cài đặt → Cập nhật ứng dụng) và các file nhật ký:
  - macOS: `~/Library/Application Support/AI Edit Studio/logs/updater.log`
  - Windows: `%APPDATA%\AI Edit Studio\logs\updater.log`
- Dự án lỗi: nhờ gửi file `.json` của dự án (không chứa API key).
- Mở thư mục dự án trong Claude Code, mô tả lỗi và đính kèm các file trên để sửa. Sau đó phát hành theo các bước ở trên.

## Kiểm thử luồng cập nhật trên máy

Dựng một máy chủ cập nhật tạm ở máy, rồi chạy bản cũ ở chế độ smoke-test:

1. Build bản "cũ" (0.3.0) trỏ tới máy chủ tạm:

   ```bash
   npm run build && UPDATE_URL=http://127.0.0.1:18765 npx electron-builder --mac zip --arm64 -c.directories.output=/tmp/upd/a
   ```

2. Build bản "mới" (0.3.1) vào thư mục khác:

   ```bash
   UPDATE_URL=http://127.0.0.1:18765 npx electron-builder --mac zip dmg --arm64 -c.directories.output=/tmp/upd/b -c.extraMetadata.version=0.3.1
   ```

3. Phục vụ bản mới qua máy chủ tạm (để chạy trong một cửa sổ terminal riêng):

   ```bash
   cd /tmp/upd/b && python3 -m http.server 18765 --bind 127.0.0.1
   ```

4. Chạy bản cũ để nó kiểm tra cập nhật:

   ```bash
   "/tmp/upd/a/mac-arm64/AI Edit Studio.app/Contents/MacOS/AI Edit Studio" --smoke-test=/tmp/upd/s.png --smoke-actions=update
   ```

Kết quả in ra dòng `[smoke-action] update → {"state":"available","version":"0.3.1",…}`.
Thêm cờ `--update-force-auto` (chỉ có tác dụng ở chế độ smoke-test) để thử luồng tải ngầm giống Windows.
