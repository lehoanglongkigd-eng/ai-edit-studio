# Kiến trúc AI Edit Studio

> Ứng dụng desktop (macOS + Windows) dựng video bằng AI từ **kịch bản + media + voice**, rồi mở lên
> **Timeline đa track kiểu CapCut** để chỉnh hậu kỳ. Tài liệu này mô tả tech stack, kiến trúc,
> luồng dữ liệu và cách mỗi module đáp ứng 5 yêu cầu cốt lõi.

## 1. Năm yêu cầu → module

| # | Yêu cầu | Module chính | Trạng thái v0.3 |
|---|---------|--------------|-----------------|
| 1 | Hệ thống **Kiểu edit** (dạy & thêm dần) | `shared/schema/style.ts`, `shared/styles/{builtins,learn,lessons}.ts`, `StyleManager.tsx` | ✅ 3 kiểu mặc định, tạo/nhân bản/nạp/xuất, quy tắc cho LLM, **học từ dự án đã sửa** & **từ video tham chiếu**, **ví dụ few-shot** (bản AI → bản đã sửa), **từ điển sửa phụ đề** |
| 2 | Chỉnh sửa hậu kỳ kiểu CapCut | `renderer/components/{Timeline,Player,Inspector,ResourcePanel}.tsx`, `shared/timeline/ops.ts` | ✅ Timeline đa track, tách/cắt/kéo/nam châm/dính mép, Undo/Redo, menu chuột phải, **keyframe** + đường cong âm lượng, chữ pop/đánh máy/karaoke, 14 chuyển cảnh, tự lưu/khôi phục, tìm lại media, **dựng lại 1 phân cảnh**, **căn cắt theo beat** |
| 3 | Tự tạo & tự chèn footage | `main/ai/providers/footage.ts`, `director.ts` (bước *footage*) | ✅ Theo chỉ dẫn `[FOOTAGE:…]` & khi thiếu hình: Pexels, **Pixabay**, API tạo ảnh, **ComfyUI API** (ảnh/video), lệnh AI local, khung tạm |
| 4 | AI đọc & dựng toàn bộ video | `main/ai/{script,planner,align,matcher,visuals,director}.ts`, `main/media/analyze.ts` | ✅ Phân cảnh, LLM suy luận hình ảnh, **AI thị giác mô tả media**, **chọn đoạn đẹp**, căn voice (ASR/khoảng lặng), TTS (máy/OpenAI/**FPT.AI**/**ElevenLabs**), khớp media, phụ đề, nhạc, **beat-sync**, chuyển cảnh |
| 5 | 16:9 & 9:16, thời lượng theo voice | `shared/aspect.ts`, `shared/timeline/reflow.ts` | ✅ Toạ độ chuẩn hoá + bố cục riêng theo tỉ lệ, xuất cả 2 bản; thời lượng = voice, **reflow** khi đổi voice |

## 2. Tech stack

| Lớp | Lựa chọn | Lý do |
|-----|----------|-------|
| Vỏ desktop | **Electron 45** + electron-vite + electron-builder | Một Chromium thống nhất trên Mac/Win → giải mã H.264/AAC, Canvas, WebCodecs giống nhau; đóng gói `.dmg`/`.exe` sẵn. (Tauri dùng WebView hệ điều hành → khác biệt codec/hiệu năng video giữa WKWebView và WebView2.) |
| Giao diện | **React 19** + TypeScript + Zustand + **Immer patches** | Timeline nhiều thành phần; Immer sinh patch & patch ngược → Undo/Redo chính xác, nhẹ |
| Dữ liệu | **Zod 4** → TS types + JSON Schema | Một nguồn sự thật cho schema, tự kiểm tra file dự án khi mở |
| Media/Render | **FFmpeg 6** (ffmpeg-static) + ffprobe (@ffprobe-installer) | Đóng gói kèm theo từng nền tảng; filter graph đủ mạnh (overlay, zoompan, sidechaincompress, silencedetect, scene-detect) |
| Preview | Canvas 2D + `<video>/<audio>` pool | Dùng **chung công thức** với Export (`render-model.ts`) → thấy gì xuất nấy |
| AI qua API | **Claude** (`@anthropic-ai/sdk`, mặc định `claude-opus-5-5`, structured outputs, streaming, fallback phía máy chủ) · dịch vụ tương thích OpenAI (ASR/TTS/ảnh) · Pexels | Cấu hình được, key mã hoá bằng `safeStorage` |
| AI local | **Ollama/LM Studio** (LLM), **whisper.cpp** (ASR), **TTS hệ điều hành** (macOS `say`, Windows SAPI), **lệnh tuỳ chỉnh** (ComfyUI, SDXL, Wan2.x…) | Chạy offline; mọi năng lực đều có đường dự phòng không cần AI |
| Kiểm thử | Vitest (unit + tích hợp FFmpeg thật), smoke test Electron (`--smoke-test`, `--smoke-export`) | |

## 3. Kiến trúc tổng thể

```mermaid
flowchart LR
  subgraph Renderer["Renderer (React, sandbox)"]
    RP[ResourcePanel<br/>media · chữ · hiệu ứng · kiểu edit]
    PL[Player<br/>Canvas compositor]
    IN[Inspector]
    TL[Timeline đa track]
    ST[(Zustand store<br/>Immer patches · Undo/Redo)]
    TR[textRaster<br/>chữ → PNG]
    RP & PL & IN & TL <--> ST
  end
  subgraph Preload["Preload (contextBridge)"]
    API[window.studio: StudioApi]
  end
  subgraph Main["Main process (Node)"]
    IPC[ipc.ts]
    PROTO[studio-media://<br/>Range + allowlist]
    STORE[store.ts<br/>settings · secrets · styles · recent]
    DIR[AI Director]
    PROV[Provider registry<br/>LLM · Vision · ASR · TTS · Footage]
    MED[media/<br/>probe · thumbs · waveform · silence · scene-cut<br/>analyze: đoạn đẹp · beat · khung cho vision]
    EXP[render/<br/>graph builder · chunked exporter]
  end
  FF[(FFmpeg / ffprobe)]
  LOCAL[(AI local:<br/>Ollama · whisper.cpp · TTS OS · ComfyUI…)]
  CLOUD[(API: Claude · OpenAI-compatible · FPT.AI · ElevenLabs · Pexels · Pixabay)]
  ST <--> API <--> IPC
  PL -- "media" --> PROTO
  IPC --> STORE & DIR & MED & EXP
  DIR --> PROV & MED
  PROV --> LOCAL & CLOUD
  MED & EXP --> FF
```

**Nguyên tắc:**
- `src/shared/` là **lõi thuần TypeScript** (schema, thao tác timeline, reflow, mô hình hiển thị, học kiểu edit) — dùng chung cho renderer, main, CLI và test.
- Renderer **không** có quyền Node: `contextIsolation`, `sandbox`, không `nodeIntegration`, CSP chặt ở bản build; mọi I/O qua `StudioApi` (`src/shared/ipc.ts`).
- Main không import `electron` ở tầng AI/media/render → chạy được trong unit test & CLI (`npm run demo:autoedit`).

## 4. Luồng AI dựng video (Director)

```mermaid
flowchart TD
  A[Kịch bản .txt/.md/.docx/.srt] --> S[script: chia phân cảnh<br/>đọc chỉ dẫn FOOTAGE/ẢNH/VIDEO/TEXT]
  M[Thư mục media] --> I[ingest: quét + ffprobe]
  I --> EN[enrich: AI thị giác mô tả media<br/>chấm điểm đoạn đẹp video dài]
  S --> L{LLM?}
  L -- có --> P[planner: visual, prompt EN,<br/>từ khoá, gợi ý media]
  L -- không --> K[từ khoá tiếng Việt bỏ dấu]
  V[Voice file] --> AL{ASR?}
  AL -- có --> W[căn theo mốc từ]
  AL -- không --> SI[chia theo âm tiết + hít vào khoảng lặng]
  T[TTS] --> PV[voice từng phân cảnh]
  W & SI & PV & E[ước lượng tốc độ đọc] --> D[thời lượng phân cảnh = voice]
  MU[Nhạc nền] --> BT[beat: BPM + mốc beat]
  P & K & EN & D & BT --> SH[VisualPlanner: chia shot theo nhịp kiểu edit<br/>ưu tiên cắt đúng beat · khớp media · chọn đoạn đẹp]
  SH --> F[footage: stock → AI ảnh → ComfyUI → lệnh local → khung tạm]
  F --> AS[assemble: video chính · B-roll · phụ đề · tiêu đề<br/>voice · nhạc nền · chuyển cảnh · Ken Burns · màu]
  AS --> PJ[(project.json → mở trên Timeline)]
```

- Mỗi clip AI tạo mang `ai: { generated, confidence, reason, needsReview }` → Timeline đánh dấu **"chỗ cần xem lại"**, Inspector giải thích lý do.
- Một file voice dài được **cắt thành từng clip theo phân cảnh** tại khoảng lặng → sửa/đổi voice từng đoạn dễ dàng.
- Mọi bước đều có dự phòng: không LLM → từ khoá; không vision → tên file/thẻ; không ASR → khoảng lặng; không TTS → ước lượng; không nguồn footage → khung tạm (đánh dấu cần thay).
- Kết quả phân tích tốn thời gian (vision, đoạn đẹp, beat) cache trong `userData/cache/{vision,analysis,beats}` theo đường dẫn + mtime + nhà cung cấp.
- **Dựng lại phân cảnh** (`redoScene`): dùng chung `VisualPlanner` nhưng chỉ cho khoảng thời gian của 1 phân cảnh; clip `ai.generated && !ai.userModified` được thay, clip đã chỉnh tay giữ nguyên và chỉ lấp các khoảng trống còn lại; `variant > 0` phạt media đang dùng để ra phương án khác. Chỉ tạo footage mới khi có nguồn thật (không thay media có sẵn bằng khung tạm).

## 5. Vòng chỉnh sửa (Edit loop)

```
UI action → store.apply(label, recipe) → Immer produceWithPatches
          → { project mới, patches, inversePatches } → past[] (Undo) / future[] (Redo)
```
- Keyframe (`shared/timeline/keyframes.ts`): nội suy dùng chung; Export dịch sang biểu thức FFmpeg (`overlay` x/y, `scale eval=frame`, `rotate a=…`, độ đục bằng `alphaextract+eq(eval=frame)+alphamerge`, âm lượng `volume eval=frame`).
- Chữ động: renderer vẽ từng trạng thái (pop/đánh máy/karaoke) cùng kích thước → chuỗi PNG + danh sách `concat` có thời lượng → 1 đầu vào FFmpeg mỗi clip chữ.
- Chuyển cảnh mặt nạ (quét/mở tròn) dùng `geq` trên kênh alpha chỉ trong thời gian chuyển; nhoè dần dùng `gblur` + `sendcmd`.
- Thao tác thuần ở `shared/timeline/ops.ts`: `insertMedia`, `moveClip` (tự tạo track khi chồng lấn), `trimClip` (giới hạn theo nguồn), `splitClip` (tách cả Ken Burns), `deleteClips` (ripple/nam châm), `replaceClipMedia` (giữ nhịp), `setAspectRatio`…
- Kéo thanh trượt được **gộp** thành một bước Undo (`opts.key`).
- **Reflow theo voice** (`shared/timeline/reflow.ts`): mọi thay đổi voice → ánh xạ thời gian tuyến tính từng đoạn (old bounds → new bounds) áp lên clip/phân cảnh/marker; video thiếu nguồn được làm chậm ≤25% hoặc giữ khung cuối + đánh dấu; nhạc nền tự trải/lặp lại.

## 6. Preview & Export dùng chung mô hình

`shared/timeline/render-model.ts` định nghĩa **span** (khoảng hiển thị kèm "tay nắm" cho chuyển cảnh), trạng thái lớp tại thời điểm t (alpha, trượt, tiến độ Ken Burns), hoạt ảnh chữ. Preview vẽ bằng Canvas; Export dịch đúng công thức đó sang biểu thức FFmpeg.

**Export theo khúc (không giới hạn thời lượng):**
1. Renderer vẽ mọi clip chữ thành PNG (đúng font, tiếng Việt, viền, bóng, nền) → gửi qua IPC.
2. Main trộn **toàn bộ âm thanh một lượt** (voice + nhạc có *ducking* bằng `sidechaincompress` + tiếng video) → AAC.
3. Video chia **khúc 60s thẳng hàng khung hình**, tự chia đôi khi một khúc phải mở >48 media; mỗi khúc một filter graph (`overlay`, `zoompan`, `fade` alpha, biểu thức trượt, `eq`, hiệu ứng toàn khung).
4. Ghép concat (copy) + mux âm thanh → MP4 H.264/AAC `+faststart`. Hỗ trợ VideoToolbox trên Mac.

## 7. Kiểu edit & học dần

`EditingStyle` gồm: nhịp cắt (shot TB/min/max, cắt theo câu/cụm), chuyển cảnh (giữa/trong phân cảnh, tần suất), hiệu ứng (Ken Burns, màu), chữ (phụ đề, tiêu đề), âm thanh (voice, nhạc, ducking, tốc độ đọc), footage (ngưỡng khớp, tự tạo, B-roll định kỳ, phong cách prompt), **quy tắc dạng câu chữ** (đưa vào prompt LLM), lịch sử học.

Ba cách "dạy":
1. **Tạo/sửa/nạp**: nhân bản kiểu có sẵn, chỉnh form, nạp `.json` hoặc file quy tắc `.txt/.md` (mỗi dòng 1 quy tắc).
2. **Học từ dự án đã sửa**: `analyzeProject` đo nhịp shot, tần suất/loại chuyển cảnh, cỡ/màu/vị trí phụ đề, âm lượng nhạc, Ken Burns… → `learnStyle` trộn bằng EMA (`learnRate`), tăng `version`, ghi lịch sử.
3. **Học từ video tham chiếu**: FFmpeg `select='gt(scene,…)'` dò điểm cắt → nhịp shot.
4. **Ví dụ few-shot** (`shared/styles/lessons.ts`): khi AI dựng xong, app lưu `project.ai-original.json` cạnh dự án. "Học từ bản chỉnh sửa này" so sánh bản AI với bản đã sửa theo phân cảnh → `examples[]` (đổi hình, nhịp, chữ, nhạc, chuyển cảnh; giữ 20 ví dụ mới nhất, 12 ví dụ đầu vào prompt) đưa vào prompt LLM (`lessonsFromUserEdits`), và `corrections[]` (từ phụ đề bị sửa, đếm số lần, tối đa 200) tự áp vào phụ đề khi dựng lần sau.

Tuỳ chọn `pacing.beatSync`: khi có nhạc nền, `VisualPlanner` ưu tiên điểm cắt trùng beat (trong giới hạn shot min/max); `snapCutsToBeats` căn lại điểm cắt track chính cho dự án có sẵn (giữ giới hạn nguồn và keyframe).

## 8. Bảo mật

- Renderer cô lập; `studio-media://` chỉ phục vụ file trong **allowlist** (thư mục người dùng chọn, thư mục dự án, cache).
- API key mã hoá bằng `safeStorage` (Keychain/DPAPI), không bao giờ gửi sang renderer.
- Lệnh AI local chạy bằng `spawn` **không qua shell**; biến `{prompt}` thay trong từng tham số.
- Điều hướng/popup lạ bị chặn; link ngoài mở bằng trình duyệt hệ thống.

## 9. Hiệu năng & mở rộng

- Preview vẽ ở ½ độ phân giải; thumbnail/waveform cache theo hash (đường dẫn + mtime).
- Kế hoạch tiếp: proxy media (720p) cho file 4K, giải mã khung chính xác bằng **WebCodecs**, compositor WebGL, render nền nhiều tiến trình.
- Thêm nhà cung cấp mới = 1 adapter theo `main/ai/providers/types.ts` (đã có: FPT.AI, ElevenLabs, Pixabay, ComfyUI; tiếp theo: Viettel AI, Runway/Kling/Veo).

## 9b. Chuyển cảnh, hiệu ứng, phông chữ, voice (v0.4)

- `shared/timeline/transitions.ts`: danh mục 30 chuyển cảnh (nhóm, độ mạnh); 15 mặt nạ định nghĩa HAI lần cùng hình học — `maskPath()` (Canvas Preview) và `maskGeq()` (FFmpeg geq) — có test đối chiếu từng điểm. Chuyển động (thu nhỏ, xoay, lia nhanh, loé sáng, glitch) nằm trong `spanStateAt()` (Preview) và `graph.ts` (Export: scale/rotate biểu thức, gblur+sendcmd, `fade color=white`, rgbashift+sendcmd).
- `shared/timeline/effects.ts`: 14 hiệu ứng toàn khung; hiệu ứng màu dùng chung ma trận 3×3 → `colorchannelmixer` (Export) ≡ SVG `feColorMatrix` (Preview, `lib/svgFx.ts`); viền điện ảnh `drawbox`, hạt phim `noise`, toả sáng `split+gblur+blend=screen`, rung máy `crop` theo hàm sin thời gian tuyệt đối.
- `shared/fonts.ts` + `scripts/gen-fonts.ts`: 41 phông Fontsource có subset tiếng Việt → `assets/fonts.css` (chỉ latin, latin-ext, vietnamese dạng woff2). `lib/fonts.ts` tải trước phông dự án dùng (`document.fonts.load`) trước khi vẽ chữ/xuất, xoá cache chữ khi phông tải xong; độ đậm làm tròn về độ đậm có sẵn.
- `main/media/voice-prep.ts`: nhận diện nguồn voice (video/âm thanh, tỉ lệ có giọng nói theo ngưỡng thích ứng), tách tiếng, `arnndn` (model trong `resources/rnnoise`) hoặc `afftdn`, `loudnorm`, đo nền ồn rồi `silenceremove` với ngưỡng thích ứng; tuỳ chọn lệnh tách giọng ngoài. Cache theo file + tuỳ chọn.
- Kiểu edit: `transitions.betweenPool/withinPool` (AI xen kẽ, không lặp liền), `effects.overlays` (Director thêm mỗi hiệu ứng 1 track phủ cả video), `audio.maxPauseSec`.
- **A-roll** (`voice-prep.ts → prepareARoll`, `director.ts`): làm sạch tiếng → ghép lại với HÌNH GỐC (copy luồng hình, không nén lại) → `speechSegments()` (cửa sổ 20 ms, ngưỡng thích ứng, bỏ tiếng động < 0,12s, lề 0,12s/0,2s, giữ quãng nghỉ < maxPauseSec). Các đoạn nói nối liền thành "thời gian dựng"; lời (ASR) và khoảng lặng được đổi sang thời gian dựng để căn kịch bản, ranh giới phân cảnh kéo về chỗ cắt (`snapToJoints`). Mỗi đoạn = 1 VideoClip (hình + tiếng) trên track chính → sửa tay không lệch tiếng; `applyPunchIns` zoom xen kẽ ở chỗ cắt nhảy; `arollBrollWindows` chọn cửa sổ B-roll, B-roll khung tạm bị bỏ (trừ chỗ có chỉ dẫn). Export: tiếng của asset gắn thẻ `voice` vào bus giọng → ducking nhạc.
- Footage: planner LLM trả `footageKind` (video/ảnh); không có LLM thì `decideFootageKind()` đoán theo động từ chuyển động; `replicateVideoFootage()` (POST /v1/models/{owner}/{name}/predictions, Prefer: wait, thăm dò, tải ngay vì file hết hạn sau 1 giờ, giới hạn clip/lần dựng).

## 9c. Màn ra lệnh, chọn khúc quay, điện thoại (v0.17, v0.18)

Từ 0.17 giao diện chỉ còn màn ra lệnh ba tấm (`renderer/src/components/home/`); các phần timeline, Inspector ở trên vẫn còn trong lõi vì bản dựng vẫn là một `Project`, nhưng không còn cửa vào.

- **Máy quay đang làm gì** (`main/media/camera.ts`, hàm thuần): đo khung hình dịch đi bao nhiêu giữa hai khung liền nhau trên bản xám cạnh dài 96 điểm, cả khung và từng ô. Phần đi êm là lia hoặc đẩy máy, phần lắc quanh đường êm là rung. Kết quả nằm trong cache phân tích clip, dùng ở `montage-plan.ts`, `grid.ts`, `source-filter.ts`, `points/reel.ts`.
- **Dạng 'music'** (`points/reel.ts`, `points/reel-ask.ts`): chọn khúc đẹp trong đoạn máy êm, Claude xếp thứ tự, cắt theo phách. Không có Claude thì xếp theo quy tắc.
- **Mẫu**: `shared/templates/presets.ts` là mẫu có sẵn (cùng dạng `CapcutStyle` với mẫu đã học), `main/sample/gallery.ts` đọc trang mẫu công khai của CapCut và YouTube. Bản đóng gói chỉ được nạp hình và clip từ các nơi ghi trong `GALLERY_HOSTS`.
- **Lớp kính** (`renderer/src/lib/glass.ts`, `components/Glass.tsx`): một canvas WebGL2 nằm dưới giao diện, vẽ nền thép (`assets/nen.webp`), vệt đèn màu nhấn và các tấm kính bẻ cong nền ở mép. Chỉ vẽ lại khi có gì đổi. Máy không có WebGL2 thì dùng kính CSS (lớp `flat`); máy giảm chuyển động thì đèn đứng yên. Màu nhấn nằm ở `shared/accent.ts`, áp bằng biến CSS (`renderer/src/lib/accent.ts`), trang điện thoại nhận qua `/api/options`.
- **Điện thoại** (`main/phone/`): `server.ts` là máy chủ HTTP trong mạng nội bộ, kiểm tra Host, Origin và mã ghép; `inbox.ts` nhận clip từng khúc; `push.ts` là Web Push (RFC 8291, 8292) viết bằng `node:crypto`; `tailnet.ts` nhờ lệnh `tailscale serve` mở địa chỉ https, chỉ khi người dùng bấm «Bật báo»; `sw.js` là phần chạy ngầm trên điện thoại. Trang mở bằng http thì không có `sw.js` và không nhận báo được, đó là luật của trình duyệt.

## 10. Tự cập nhật & phát hành

- `main/updater.ts` (electron-updater) đọc nguồn cập nhật mà electron-builder ghi vào `resources/app-update.yml` lúc build. Nguồn là GitHub Releases (`UPDATE_REPO`) hoặc máy chủ web (`UPDATE_URL`), xem `electron-builder.cjs`. App kiểm tra khi mở và 6 giờ/lần (tắt được trong Cài đặt), và qua menu "Kiểm tra cập nhật…".
- Windows, hoặc Mac ký Developer ID (kiểm tra bằng `codesign`): tải ngầm, có chênh lệch blockmap, rồi `quitAndInstall` sau khi renderer đã lưu dự án. Mac chưa ký: Squirrel từ chối chữ ký, nên app báo bản mới và mở link DMG đúng kiến trúc (`updater-core.ts` → `downloadUrlFor`).
- Renderer: `lib/update.ts` (trạng thái, thông báo, lưu rồi cài) và `components/Updates.tsx` (nút trên thanh tiêu đề, mục Cài đặt).
- Phát hành: tag `v*` kích hoạt `.github/workflows/build.yml`. Workflow build bản Windows và hai bản Mac trên máy chip Apple `macos-26` (bản x64 build chéo). Bản Windows đăng ngay, bản Mac tự thêm vào sau. `scripts/prepare-release.mjs` gộp `latest-mac.yml` của hai kiến trúc, lấy mô tả trang tải từ `README.md`, ghi «Có gì mới» từ `CHANGELOG.md` vào `latest*.yml`, rồi `gh release create`.
- Nhật ký cập nhật nằm ở `<userData>/logs/updater.log`.

## 11. Cấu trúc mã nguồn

```
src/
  shared/                 # lõi thuần TS (dùng chung)
    schema/               # project.ts (Timeline), style.ts (Kiểu edit), settings.ts
    timeline/             # factory, ops, keyframes, reflow, render-model, subtitle-ops, beat-ops, transitions, effects
    fonts.ts replicate-models.ts
    styles/               # builtins, learn (thống kê), lessons (few-shot + sửa phụ đề)
    aspect.ts time.ts text-vi.ts subtitles.ts vi-words.ts ipc.ts paths.ts ids.ts
  main/                   # Electron main
    index.ts ipc.ts protocol.ts store.ts updater.ts updater-core.ts
    media/                # ffmpeg, probe/thumb/waveform/silence/scene-cut, analyze (đoạn đẹp, beat, khung vision), voice-prep
    ai/                   # director, visuals (VisualPlanner), script, planner, align, matcher, providers/ (llm, vision, speech, footage)
    render/               # graph (filter graph), exporter (chunked)
  preload/                # contextBridge → window.studio
  renderer/src/           # React UI kiểu CapCut
    components/           # TopBar…, ResourcePanel, Player, Inspector, Timeline, dialogs
    lib/                  # compositor, textRaster, media hooks
    store/editor.ts       # Zustand + Immer (Undo/Redo)
tests/                    # vitest: timeline, export (FFmpeg thật), director end-to-end, phase1, phase2, phase3, updater
resources/                # tài nguyên kèm app: rnnoise/voice.rnnn (model lọc ồn)
scripts/                  # gen-schemas, make-demo-media, run-autoedit (CLI), prepare-release (gom file phát hành)
schemas/                  # JSON Schema sinh từ Zod
```
