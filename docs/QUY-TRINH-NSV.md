# Quy trình làm video với NSV Edit

Mục tiêu: team chỉ cần **có kịch bản đúng mẫu** (tự viết, hoặc để Claude viết ở trang **Kịch bản & Voice**) và **quay đúng luật** — app tự chọn lần quay hay nhất, cắt khớp lời thoại, lấy tiếng đúng nguồn cho từng câu (host / file voice / giọng AI), chèn B-roll, chữ, giá, hiệu ứng, rồi xuất báo cáo để xem lại.

**Cần nhiều video tin ngắn từ một thư mục clip, không cần kịch bản?** Dùng **Mẫu nhanh ⚡** (mục 8) — hoặc nói với Claude để Claude ra lệnh cho app (mục 9).

**Ba thứ bỏ vào là đủ:** kịch bản → `01_Kich-ban`, source quay thô → `02_Quay-Host` / `04_B-roll`, voice → `03_Voice` (không có voice thì app tự đọc bằng giọng AI theo cột Voice của kịch bản).

---

## 1. Thư mục dự án

Mỗi video một thư mục. Để app tạo dự án chuẩn (có sẵn kịch bản mẫu + hướng dẫn) hoặc tự tạo theo đúng tên:

```
Teaser-27-11/
├── 01_Kich-ban/     kịch bản .xlsx / .docx (có sẵn Kich-ban-mau.xlsx)
├── 02_Quay-Host/    video host nói theo kịch bản
├── 03_Voice/        file thu giọng đọc các câu cột Voice (không bắt buộc)
│   └── AI/          voice giọng AI app tạo (trang Kịch bản & Voice hoặc lúc dựng)
├── 04_B-roll/       cảnh phụ — tên file bắt đầu bằng MÃ SẢN PHẨM
├── 05_San-pham/     ảnh sản phẩm, ảnh giá, logo
├── 06_Nhac/         nhạc nền
├── 07_Clip-mau/     video mẫu muốn dựng giống (nhịp, chữ, hiệu ứng)
├── _NSV/            của app (bản dựng, báo cáo, bộ nhớ đệm) — không sửa tay
└── HUONG-DAN.txt
```

- Tên thư mục viết lỏng cũng được: "Quay host", "Voice", "Thu âm", "Thuyết minh", "B roll", "San pham", "Nhạc", "Clip mẫu", "Kịch bản" đều được nhận ra.
- Source thô để lẫn lộn cũng được: clip **có người nói nhưng không khớp kịch bản** được dùng làm **B-roll (tắt tiếng)**; file âm thanh để trong thư mục voice mà **không khớp câu nào** (vd bài hát) được coi là nhạc / âm thanh, không bị đọc nhầm thành voice.
- **Không** để project Premiere, ảnh chụp màn hình, file nháp trong các thư mục quay — app sẽ phải đoán và có thể chọn nhầm.

---

## 2. Kịch bản (file Excel mẫu)

Mỗi hàng là một cảnh. Tên cột giữ nguyên như mẫu:

| Cột | Dùng để | Ví dụ |
|---|---|---|
| **STT** | số thứ tự (app bỏ qua) | 1 |
| **Cảnh** | tên cảnh, hiện trong báo cáo | Deal sữa hạt |
| **Thời lượng** | thời lượng mong muốn | `0–6s`, `4-17s`, `5 giây` |
| **Lời thoại Host (nói trước máy)** | câu host **phải nói** trước máy — app cắt các lần quay theo cột này | Máy làm sữa hạt A-100 từ 1 triệu 590 chỉ còn 900K! |
| **Voice (đọc thuyết minh)** | câu **đọc phủ** lên B-roll, không cần quay host — lấy từ file thu trong `03_Voice`, chưa có thì giọng AI đọc | Lưỡi dao 8 cánh xay mịn trong 90 giây. |
| **Chữ trên màn hình** | chữ hiện trên video | `GIÁ: 1.590.000 → 900.000` |
| **Hình ảnh/Diễn xuất** | diễn xuất, cách sản phẩm xuất hiện, hiệu ứng | Host giơ máy, cận sản phẩm. `#zoom-sp #gach-gia` |
| **Mã SP** | mã sản phẩm của cảnh | A-100 |
| **Ghi chú quay** | ghi chú cho ekip | Quay 2 lần |

Dòng đầu tiên (trên hàng tiêu đề) là **tên kịch bản**: `KỊCH BẢN 1: Teaser Black Friday`. Một file có thể chứa nhiều kịch bản (nhiều bảng) — chọn phương án trong app.

### Lời thoại

- Một cảnh có thể có cả câu Host và câu Voice — app xếp theo thứ tự: câu Host trước, câu Voice sau.
- Kịch bản cũ chỉ có **một cột "Lời thoại"** chung vẫn dùng được: câu nào có lần quay host thì lấy host, không thì lấy file voice, không có nữa thì giọng AI đọc. Muốn chỉ định trong ô chung: viết `Host: …` hoặc `VO: …` ở đầu câu.
- Viết đúng câu sẽ nói, mỗi câu kết thúc bằng `.` `!` `?`.
- Chỉ dẫn diễn xuất để trong ngoặc: `(cười, giơ máy về phía camera)` — app tách ra, không coi là lời nói.
- Câu ≤ 35 từ (dài hơn host khó nói một hơi — app sẽ nhắc).
- Giá nói thế nào cũng được: "1 triệu 590", "1 triệu rưỡi", "2 triệu tư", "900K", "chín trăm".

### Chữ trên màn hình — cú pháp

Mỗi chữ **một dòng** (Alt+Enter trong Excel) hoặc cách nhau bằng dấu `;`.

| Viết | App hiểu |
|---|---|
| `GIÁ: 1.590.000 → 900.000` | giá cũ → giá mới, tự gạch giá cũ |
| `A-100: 900K` | giá của mã A-100 |
| `CHỈ CÒN 900K` · `TỪ 1.590K` | giá mới · giá gốc |
| `MÃ: A-100` | hiện mã sản phẩm |
| `NGÀY: 27/11 9H–22H` | ngày & giờ live |
| `CTA: Vào live ngay` | lời kêu gọi (nút/nhãn nổi bật) |
| `VOUCHER: 50K; 100K` | các mức voucher |
| `13 TIẾNG` · `ĐẾM NGƯỢC: …` | đếm ngược |
| `SĂN DEAL – SĂN QUÀ – SĂN VOUCHER` | danh sách |
| chữ khác | tiêu đề |

Giá chưa chốt cứ ghi `4.XXX` — app sẽ **báo đỏ** để nhớ sửa trước khi xuất (không thì video hiện nguyên "4.XXX").

### Tag hiệu ứng (cột Hình ảnh/Diễn xuất)

| Tag | Hiệu ứng |
|---|---|
| `#punch-in` | phóng cận mặt host nhấn câu |
| `#zoom-sp` | zoom vào sản phẩm |
| `#gach-gia` | gạch giá cũ → giá mới |
| `#dem-nguoc` | đếm ngược |
| `#hien-tung-chu` / `#hien-tung-dong` | chữ hiện theo từng từ / từng dòng |
| `#logo-cuoi` | logo / thẻ kết |
| `#flash` `#rung` `#whoosh` `#nay` | chớp sáng, rung, tiếng vút, nảy |

Không ghi tag thì app đoán theo chữ: "cận / zoom" → zoom, "gạch giá" → gạch giá, "đếm ngược", "logo", "nảy", "sản phẩm hiện ra"…

---

## 3. Trang Kịch bản & Voice

Mở bằng nút **Kịch bản & Voice** ở thanh trên (hoặc thẻ *Viết kịch bản & tạo voice* ở trang chủ). Bốn bước từ trên xuống:

- **A. Thông tin video** — sản phẩm, mã, giá cũ → mới, ưu đãi, ngày giờ live, điểm nổi bật, khách hàng, kênh & khung hình, độ dài 15–90 giây, kiểu video (*Host nói / Voice đọc / Kết hợp*), giọng điệu, lời kêu gọi, số phương án (1–3). Dán sale kit / thông số hoặc chọn file (.pdf .docx .xlsx .txt) — Claude chỉ dùng thông tin có trong đó, không bịa. Bấm **Viết kịch bản** (cần kết nối Claude; chi phí hiện sau khi viết). Có sẵn kịch bản thì bấm **Mở kịch bản có sẵn…**.
- **B. Kịch bản** — bảng đúng các cột mẫu NSV, sửa trực tiếp; thêm / xoá / nhân đôi / đổi thứ tự cảnh; mỗi phương án một tab. App **ước thời lượng đọc** từng cảnh và cả bài (so với mục tiêu) và **bắt lỗi** ngay khi sửa (giá lệch, chỗ "XXX"…). Ô **Sửa bằng lời**: gõ *"cảnh 2 ngắn lại"*, *"chuyển cảnh 3 sang voice"*… Claude sửa cả bảng. **Lưu .xlsx** vào `01_Kich-ban` (mọi phương án trong một file).
- **C. Voice** — chọn giọng AI (giọng của máy miễn phí, FPT.AI, ElevenLabs, API kiểu OpenAI; mặc định theo Cài đặt AI hoặc giọng đã dùng lần trước của dự án), bấm **Nghe thử**. Danh sách câu cột Voice (bật *Tạo cả câu Host* nếu muốn có giọng AI dự phòng cho câu host chưa quay), mỗi câu: trạng thái, ▶ nghe, ↻ tạo lại. **Tạo voice N câu** chỉ tạo câu còn thiếu hoặc khác giọng; **Nghe cả bài**. File lưu vào `03_Voice/AI` — lúc dựng app **dùng lại**, không tạo lại; sửa chữ một câu thì câu đó tự thành "chưa tạo".
- **D. Dựng video** — lưu kịch bản vào `01_Kich-ban` rồi mở hộp Dựng với thư mục dự án và đúng phương án đang mở.

Phải chọn (hoặc **Tạo dự án chuẩn…**) thư mục dự án ở đầu trang thì mới tạo voice và dựng được.

### Ghi nhanh trong hộp Dựng (không cần file kịch bản)

Video ngắn, cần làm nhanh: mở **Dựng video AI** → tab **Từ thư mục dự án** → chọn thư mục dự án → ở mục **Kịch bản** bấm **Ghi nhanh**, rồi gõ thẳng:

```
Chấn động! Vừa mở hộp quà, cả nhà đứng hình vì thứ bốc khói bên trong.
Chữ: TIÊU ĐỀ: CHẤN ĐỘNG

Host: Trời ơi, hàu nướng phô mai!
Nồi chiên Magic nướng chín đều chỉ mười phút.
Hình: cận khay hàu, khói bốc lên

Giá chỉ một triệu hai trăm chín mươi nghìn, chốt đơn ngay!
Chữ: GIÁ: 2.490K → 1.290K
```

- Mỗi dòng là một câu **voice**. App dùng file thu sẵn trong `03_Voice` nếu khớp lời, không thì AI đọc.
- Dòng trống = cảnh mới.
- `Host:` = câu host nói trước máy.
- `Chữ:` = chữ trên màn hình, cú pháp như cột *Chữ trên màn hình* ở trên.
- `Hình:` = gợi ý hình cho cảnh.

Ô **Dặn AI cách edit** để ghi ý đồ dựng (nhịp, hiệu ứng, chỗ cần nhấn). Chỉ Claude đạo diễn làm theo; bộ não offline bỏ qua và sẽ báo.

---

## 4. Luật quay

1. **Trước mỗi lần quay**: đọc to **"Cảnh X lần Y"** (vd "Cảnh 2 lần 1"), im **1 giây**, rồi nói.
2. **Nói sai**: không cần dừng máy — im 1 giây rồi **nói lại cả câu** từ đầu. App tự giữ lần đúng/hay nhất.
3. **B-roll**: mỗi sản phẩm **≥ 2 cảnh, mỗi cảnh 3–5 giây** (cận nắp, thao tác, thành phẩm…).
4. **Tên file B-roll bắt đầu bằng mã sản phẩm**: `A-100_can-nap.mp4`, `A-100_rot-sua.mp4`, `AC-261_mo-nap.mov`.
5. **Thu voice** (không bắt buộc): đọc đúng chữ cột Voice, lưu .m4a / .mp3 / .wav vào `03_Voice`. Một file đọc nhiều câu cũng được, đọc lại câu sai cũng được — app tự nghe và chọn đoạn đúng.
6. Ảnh sản phẩm/logo bỏ vào `05_San-pham`, nhạc vào `06_Nhac`.
7. Quay xong chép thẳng file gốc vào thư mục, không cần đổi tên video host.

---

## 5. App tự làm gì

- **Đọc hiểu kịch bản**: tách câu thoại, phân loại chữ (giá, mã, ngày giờ, CTA, voucher…), gắn chữ với câu nói tương ứng, nhận tag/hiệu ứng, gom mã sản phẩm.
- **Soát kịch bản** trước khi dựng: chỗ chưa điền (`XXX`, `???`), **giá nói khác giá chữ** cho cùng mã (vd nói "1 triệu tư" mà chữ ghi "1.390K"), câu lặp, câu quá dài, cảnh không lời.
- **Chọn lần quay**: nghe từng lần quay, so với lời thoại, bỏ lần nói vấp/sai, giữ lần đúng và tự nhiên nhất.
- **Lấy tiếng cho từng câu** (theo thứ tự ưu tiên):
  1. Câu Host (hoặc câu cột chung) có lần quay khớp trong `02_Quay-Host` → lấy cả hình lẫn tiếng của lần quay đó.
  2. Câu Voice (hoặc câu cột chung) khớp một đoạn trong file `03_Voice` → voice đọc từ file, hình là B-roll.
  3. Không có hai nguồn trên → **giọng AI đọc** (dùng lại file trong `03_Voice/AI` nếu đã tạo), hình là B-roll. Câu **Host** phải để AI đọc thay được đánh dấu *"AI đọc thay — nên quay bổ sung"*.
  4. Tắt giọng AI trong hộp Dựng → câu đó không có tiếng (vẫn có phụ đề, cảnh tính theo tốc độ đọc), báo rõ trong báo cáo.

  Đoạn voice luôn được **phủ kín B-roll** (đúng mã sản phẩm / mô tả cột Hình ảnh; hết B-roll thì dùng ảnh sản phẩm chuyển động hoặc shot không người) — không bao giờ để đen màn hình. Nhạc tự nhỏ lại khi có lời.
- **Dựng**: cắt khớp từng câu, chèn B-roll đúng sản phẩm (theo mã trong tên file), hiện chữ đúng lúc nói, gạch giá, zoom, logo cuối, nhạc nền.
- **Có Claude** (khi bật): Claude Opus làm đạo diễn — xem lưới khung hình từng shot (nhìn thật), nghe lời từng lần quay, tự dựng thử và tự kiểm tra lỗi rồi mới nộp bản dựng; không bao giờ sửa lời thoại. Có trần chi phí mỗi lần dựng (Cài đặt AI), chi phí hiện trong báo cáo.
- **Không có Claude**: bộ não offline vẫn tự chọn lần quay, B-roll, chữ, nhạc, màu — chất lượng thấp hơn một chút.
- **Học theo clip mẫu** (`07_Clip-mau`): học nhịp cắt (độ dài B-roll) và khớp màu theo mẫu.

**Các bước trong app:** Dựng video AI → tab *Từ thư mục dự án* → chọn thư mục → xem thẻ **AI hiểu được** (số cảnh, câu thoại, file quay, file voice, **nguồn tiếng dự kiến**: bao nhiêu câu host / voice / tự động, bao nhiêu câu đã có voice AI; lỗi kịch bản, chi phí ước tính) → bật/tắt **Câu chưa có tiếng → AI đọc** và chọn giọng → **Dựng tự động**. Đi từ trang Kịch bản & Voice (nút *Dựng video*) thì thư mục và kịch bản đã chọn sẵn.

---

## 6. Đọc báo cáo

Sau khi dựng, app mở báo cáo — **không chặn**, chỉ để xem lại nhanh:

| Mục | Ý nghĩa |
|---|---|
| **Trạng thái cảnh** | `ok` đủ câu · `partial` thiếu câu hoặc có câu host phải để AI đọc thay · `not_shot` chưa có tiếng nào |
| **Câu thoại** | mỗi câu dùng lần quay / đoạn voice nào, các lựa chọn khác (điểm, app nghe được gì) — muốn thì đổi sang lựa chọn khác |
| **Nguồn tiếng** | nhãn từng câu: **Host** (lần quay) · **Voice** (file thu) · **AI đọc** · **Chưa có tiếng** |
| **Soát kịch bản** | `error` cần sửa (giá lệch, chữ còn "XXX") · `warn` nên xem · `info` ghi chú |
| **QA** | `block` bản dựng hỏng · `warn` nên xem lại · `info` ghi chú |
| **File bỏ qua** | file app không dùng và lý do (project Premiere, ảnh chụp màn hình…) |
| **Chi phí** | số tiền gọi Claude cho lượt dựng này |

Báo cáo nằm ở tab **AI dựng** (cột trái). Sửa nhanh ngay trong báo cáo:

- **Đổi lần quay**: bấm vào một lần quay khác (hoặc đoạn voice / bản AI) dưới câu thoại → app dựng lại ngay, không gọi AI.
- **Sửa bằng lời** (cần Claude): gõ điều muốn sửa, vd *"cảnh 2 lấy lần quay khác, giá to hơn"*, *"bỏ B-roll ở cảnh 4"*.
- Dựng lại luôn **giữ** màu toàn bài, clip bạn tự thêm, chữ bạn đã sửa; **Ctrl+Z** để quay lại bản trước. Bản cũ được cất trong `brain/history` của thư mục bản dựng.
- Sau khi xuất video, app **học** từ chỗ bạn sửa (đổi lần quay, cắt B-roll, xoá ảnh, cỡ/vị trí chữ) cho lần dựng sau.

---

## 7. Chỉnh màu

Mọi chỉnh màu nằm ở tab **Màu** (cột trái):

- **Màu toàn bài**: bộ lọc + cường độ, sáng / tương phản / bão hoà / ấm–lạnh, **Tự cân màu** (đưa từng clip về trung tính), **Khớp màu clip mẫu**. Áp cho mọi video / ảnh, không đổi màu chữ & sticker.
- **Màu clip đang chọn** (bấm một clip video / ảnh trên timeline): bộ lọc riêng, chỉnh tay (phơi sáng, nhiệt độ, vùng sáng / tối…), HSL, sao chép / dán màu, áp cho tất cả clip.

Bảng Thuộc tính chỉ hiện tóm tắt màu và nút **Chỉnh màu → mở mục Màu**.

---

## 8. Mẫu nhanh ⚡ — video thời sự hàng loạt, tự xuất MP4

Dùng khi có một thư mục clip / ảnh (**không cần kịch bản**) và cần nhiều video ngắn kiểu tin nóng thật nhanh.

**Mở:** trang chủ → thẻ **Dựng video AI** → tab **Mẫu nhanh ⚡** (hoặc nút *Dựng video AI* trên thanh trên). Chọn kiểu edit **Thời sự** (Beauty, Hàng loạt sắp có).

| Mục | Điền gì |
|---|---|
| **Source** | thư mục chứa video / ảnh |
| **Số video** | 1–20 video. Mỗi video chọn clip, cảnh mở đầu và nhạc khác nhau. Muốn khác cả lời: chọn «Mỗi video một hook», «Mỗi video một lời thân»; còn ở màn ra lệnh và mẫu Kiến thức, Beauty thì mỗi video tự có một kịch bản, giọng đọc và tít riêng. Từ 2 video thì chọn hoặc ghi được chủ đề cho từng video (Nguyên nhân, Tính năng, Lý do…), AI viết đúng theo đó |
| **Khung hình, thời lượng** | mặc định 9:16; 15 / 20 / 30 / 45 / 60 giây hoặc tuỳ |
| **Kiểu chữ** | *Hóng biến* (mặc định): khung tít, chữ tóm ý 2 dòng, phụ đề từng cụm chữ · *Bản tin*: tít chạy theo chữ, chữ dạng thanh tên |
| **Hook** | lời mở đầu, giọng AI đọc. Chọn giọng + cảm xúc (*Tự động* = theo mood nhạc). Kiểu Hóng biến: thêm **nhãn**, **tít** (trống = Claude viết) và vị trí khung Dưới / Trên |
| **Thân** | *Giọng của mẫu*: giữ lời nói thật trong clip, Claude chọn đoạn hay · *Chỉ nhạc*: phần còn lại là nhạc + hình cắt theo beat · *Nhạc + giọng AI đọc tiếp*: gõ thêm lời, có phụ đề |
| **Mood nhạc** | *Tự động* (mặc định): Claude chọn nhạc theo hook · hoặc Kịch tích, Tin tức, Vui vẻ, Review, Daily, Nhẹ nhàng, Hùng tráng |
| **Chữ** (tuỳ chọn) | mỗi dòng một câu. App rải đều trong thân, mỗi dòng hiện **đúng một lần**, theo thứ tự |
| **CTA** (tuỳ chọn) | chữ chốt (vd *THEO DÕI NGAY*) + SFX chốt hạ |

- **Thanh ước lượng** cuối form hiện Hook | Thân | CTA (giây) và vị trí từng dòng chữ. Dòng nào không đủ chỗ thì app báo trước khi dựng: bớt dòng hoặc tăng thời lượng.
- Bấm **Dựng** → nút **Job** trên thanh trên hiện tiến độ. Đóng hộp, làm việc khác cũng được.
- **Kết quả** ở `~/Movies/NSV Edit/<tên>-<thời điểm>/` (đổi trong Cài đặt → *Kho nhạc theo mood* → *Video Mẫu nhanh*):
  - `<tên>_v1.mp4`, `_v2.mp4`…, mỗi video kèm ảnh xem trước `.jpg`;
  - `report.json`: bài nhạc, clip đã dùng, chữ, thời gian từng bước;
  - `attribution.txt` khi có bài nhạc online cần ghi nguồn. Đăng video thì chép dòng này vào mô tả.
- Muốn chỉnh một bản: trong bảng Job bấm biểu tượng 🎬 cạnh bản đó để mở dự án, rồi chỉnh tay hoặc *Sửa bằng lời*.
- Rê chuột lên từng bản trong bảng Job để xem bài nhạc (kèm lý do Claude chọn) và các đoạn lời mẫu đã dùng.

**Kiểu «Hóng biến» — Claude làm bộ não:**

- **Thân «Giọng của mẫu»** hợp với clip có người nói (review, livestream, phản ứng):
  - Cần *Cài đặt → AI → Nhận lời nói* là **whisper.cpp**. Mỗi clip nghe một lần, lần sau dùng lại.
  - Claude chọn đoạn lời hay nối tiếp hook, viết chữ tóm ý từng đoạn, viết tít và nhãn khi bạn để trống. Không bịa điều clip không nói.
  - **Thời lượng là mục tiêu**: video dài theo các đoạn lời được chọn (thanh ước lượng ghi *Thân ≈ … (Claude chọn lời)*).
  - Hook vẫn là giọng AI + khoảnh khắc mạnh nhất, và không lặp cảnh đã dùng ở thân.
- **Nhạc *Tự động***: Claude đọc hook rồi chọn bài hợp không khí (drama, bóc phốt → hồi hộp; giá sốc, xả hàng → sôi động; cảm động → piano). Kho thiếu bài hợp thì app tìm thêm trên Openverse theo câu tìm Claude viết. Claude chọn luôn tiếng mở màn hook.
- **CTA 2 dòng**: gõ `SĂN NGAY TRÊN LIVE | 10H TỐI NAY` → dòng 1 trắng, dòng 2 đỏ.
- Chưa kết nối Claude vẫn dựng được: app chọn lời theo luật, đoán mood theo từ khoá của hook, nhãn mặc định *CHẤN ĐỘNG*, tít = lời hook.
- Phần biên tập dùng model Claude trong *Cài đặt → AI* (mặc định Opus), mỗi mẻ 1–3 lượt: chọn lời, chọn nhạc, thêm một lượt khi phải tìm nhạc online. Dựng lại cùng source, cùng lời thì không gọi lại. Chi phí hiện trên bảng Job.

**Kho nhạc** (Cài đặt → *Kho nhạc theo mood*):

- App quét kho nhạc của app và các thư mục bạn thêm, tự chấm mood từng bài (nhịp, năng lượng, tên bài). Thêm thư mục xong thì bấm *Lưu* rồi **Quét lại**.
- Chấm sai thì bấm *Xem / sửa mood từng bài* và đổi tay. App nhớ, quét lại không mất.
- Bật *Tìm online*: mood nào thiếu bài thì app tìm trên Openverse, **chỉ lấy bài cho phép dùng thương mại** (CC0 / CC-BY) và tải 2 bài vào kho. Bài CC BY-SA có sẵn trong kho app không tự chọn, vì ghép vào thì cả video phải chia sẻ theo BY-SA. Muốn dùng thì chọn tay.
- Đặt tên file nhạc có từ gợi ý mood (vd *"trailer tension"*, *"happy"*, *"chill"*, *"epic"*) thì app chấm đúng hơn.

**Giọng ElevenLabs:** Cài đặt → giọng đọc chọn **ElevenLabs** và nhập API key.

- Ô chọn giọng trong form có tìm kiếm (Adam, nam, trầm…), lọc giọng Việt **Bắc / Trung / Nam** từ thư viện cộng đồng, nghe thử.
- Cảm xúc: Bản tin, Kịch tích, Gấp gáp, Hào hứng, Ấm áp, Nghiêm túc, Trung tính.
- Model mặc định *Flash v2.5* (đọc tiếng Việt). *Eleven v3* biểu cảm mạnh nhất.
- Câu đã tạo được nhớ lại theo giọng + cảm xúc + lời, dựng lại không tốn thêm.
- Không có key thì app dùng giọng máy miễn phí.

**Nhanh nhất khi:** chép đủ clip vào thư mục rồi mới dựng. Source đã phân tích được nhớ lại, nên lần dựng sau cùng thư mục, hay thêm bản, chỉ phân tích clip mới.

---

## 9. Ra lệnh từ Claude (MCP) — sản xuất video không cần người ngồi máy

1. Cài đặt → **Kết nối Claude (MCP)** → bật **Cổng điều khiển**. Cổng chỉ nhận lệnh trong máy này và có mã bảo vệ.
2. **Claude Desktop**: bấm **Cài vào Claude Desktop**, rồi khởi động lại Claude Desktop. App chỉ thêm mục `nsv-edit`, giữ nguyên các mục khác và có bản sao lưu.
   **Claude Code**: bấm copy lệnh `claude mcp add nsv-edit …` và dán vào Terminal.
3. Nói với Claude, ví dụ:
   - *«Tôi vừa chép clip vào ~/Footage/Bao-lu, dựng 3 video thời sự 30 giây, nhạc kịch tính, có CTA»*
   - *«Làm 5 bản 20 giây từ thư mục này, hook: …, chữ: …»*
   - *«Dựng 2 video kiểu hóng biến từ thư mục Phạm Thoại, giữ giọng anh ấy, nhạc hợp hook»* → Claude đọc lời trong clip (`withSpeech`), viết hook, chọn thân *Giọng của mẫu*; Claude trong app chọn đoạn lời và nhạc.

   Claude tự xem ảnh ghép khung hình của source, viết hook / chữ / CTA (nếu bạn chưa đưa), gọi app dựng, chờ xong rồi trả đường dẫn MP4.
- App **không cần mở cửa sổ**: Claude gọi thì app tự bật chạy nền, rảnh 10 phút thì tự tắt.
- Job do Claude ra lệnh hiện trong bảng **Job** với nhãn *Claude*. Bạn mở dự án / thư mục như job tự tạo.
- Việc Claude làm được: xem trạng thái app, quét source, xem danh sách giọng và nhạc theo mood, tạo mẻ video, theo dõi / huỷ job, mở dự án trong app.

---

## 10. Mẹo

- Viết **mã sản phẩm** trong lời thoại hoặc cột Mã SP → app ghép B-roll và đối chiếu giá chính xác hơn.
- Giá trên chữ và giá nói **phải trùng** — app so từng mã và báo nếu lệch.
- Cảnh chỉ có hình (không lời) vẫn được: để trống cột lời thoại, ghi thời lượng.
- Muốn dựng giống một video sẵn có: bỏ video đó vào `07_Clip-mau`.
- Câu nào khó nói trước máy (thông số dài, nhiều số) → để ở cột **Voice**: đỡ phải quay lại, app phủ B-roll lên.
- Voice AI tạo ở trang Kịch bản & Voice được dùng lại khi dựng — tạo trước để nghe duyệt giọng, đỡ chờ lúc dựng.
- Kịch bản Word dạng bảng cũng đọc được; nên dùng file Excel mẫu để ít sai cột nhất.
