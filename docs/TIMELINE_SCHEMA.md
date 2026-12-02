# Timeline JSON Schema (v1.1.0)

Nguồn sự thật: [`src/shared/schema/project.ts`](../src/shared/schema/project.ts) (Zod).
JSON Schema sinh tự động: [`schemas/timeline.schema.json`](../schemas/timeline.schema.json) (`npm run schema`).
Kiểu edit: [`schemas/editing-style.schema.json`](../schemas/editing-style.schema.json).

## Quy ước thiết kế

| Quy ước | Lý do |
|---------|-------|
| **Thời gian = số nguyên micro-giây (µs)** | Không phụ thuộc fps; đổi fps/voice không làm lệch dữ liệu; mốc từ của ASR (~10ms) lưu chính xác |
| **Không có giới hạn trên** cho thời lượng | Tổng thời lượng = điểm kết thúc lớn nhất của clip; phân cảnh = theo voice (`durationMode: "auto"`) |
| **Toạ độ chuẩn hoá 0..1** (`transform.x/y` là tâm) | Cùng dự án đổi 16:9 ⇄ 9:16 vẫn hợp lý; `formatOverrides["9:16"]` cho bố cục riêng |
| **Cỡ chữ quy theo cạnh ngắn = 1080** | Chữ giữ tỉ lệ khi đổi độ phân giải/tỉ lệ |
| **Thứ tự `tracks` = xếp lớp dưới → trên** | Renderer & FFmpeg vẽ theo cùng thứ tự |
| **`sceneId` trên clip** | Liên kết với phân cảnh kịch bản → reflow khi voice thay đổi |
| **`ai` trên clip** | Biết clip nào AI tạo, độ tin cậy, lý do, cần xem lại, người dùng đã sửa (để học) |
| **Mốc từ của voice theo thời gian NGUỒN** | Cắt/di chuyển clip không làm hỏng dữ liệu căn lời |
| **Asset dùng đường dẫn tuyệt đối hoặc tương đối thư mục dự án** | Footage AI tạo nằm trong `generated/` → dự án mang đi được |
| **Keyframe tính từ đầu clip** (`t` µs) | Di chuyển clip không cần sửa keyframe; tách/cắt đầu clip tự dời & thêm keyframe biên |

## Cấu trúc

```
Project
├─ schemaVersion, id, name, createdAt, updatedAt
├─ settings      { aspectRatio "16:9"|"9:16", width, height, fps, sampleRate, background,
│                  durationMode "auto"|"fixed", fixedDuration? }
├─ style?        { id, name, version }            ← kiểu edit đã dùng
├─ source?       { scriptPath?, mediaFolders[], voicePaths[] }
├─ scenes[]      Scene   — phân cảnh từ kịch bản
├─ assets[]      Asset   — media (local | generated | stock | tts | placeholder)
├─ tracks[]      Track   — video | audio | text | effect (role: main, overlay, voice, music, sfx, subtitle, title, effect)
│   └─ clips[]   VideoClip | ImageClip | AudioClip | TextClip | EffectClip
├─ markers[]     { id, time, label, kind: review|note|scene }
└─ generation?   { runId, styleId, styleVersion, providers{}, warnings[], stats{} }
```

### Scene
| Trường | Ý nghĩa |
|--------|---------|
| `narration` | Lời thoại (đọc thành voice) |
| `visual`, `visualPrompt` | Mô tả hình (VI) & prompt tiếng Anh cho stock/AI tạo ảnh |
| `keywords[]`, `mood`, `directives[]` | Từ khoá khớp media; chỉ dẫn `footage/image/video/text/music/note` |
| `start`, `duration` | µs — **theo voice** |
| `timingSource` | `voice-file` · `voice-aligned` (ASR) · `tts` · `estimated` · `manual` |

### Clip chung
`id, type, start, duration, sceneId?, name?, enabled, ai?{generated, runId, confidence, reason, needsReview, userModified}`

| Loại | Trường riêng |
|------|--------------|
| `video` | `assetId, sourceIn, speed, volume, muted, fit (cover/contain/fill), transform{x,y,scale,rotation,opacity}, formatOverrides?, color?{brightness,contrast,saturation}, kenBurns?, transitionIn?{type,duration}, keyframes?{x,y,scale,rotation,opacity,volume}` |
| `image` | như video, không có `sourceIn/speed/volume` (keyframe: x,y,scale,rotation,opacity) |
| `audio` | `assetId, sourceIn, speed, volume, muted, fadeIn, fadeOut, voice?{text, source file/tts/recording, tts?{provider,voice}, words[]{text,start,end}, segments[]?, autoReflow}, keyframes?{volume}` |
| `text` | `kind (subtitle/title/caption/lower-third), text, style{fontFamily,fontSize,fontWeight,italic,color,align,lineHeight,letterSpacing,maxWidth,uppercase,stroke?,shadow?,background?,highlight?{color}}, transform, formatOverrides?, animationIn?, animationOut?, words?[]{text,start,end} (µs từ đầu clip — karaoke), keyframes?{x,y,opacity}` |
| `effect` | `effect (grayscale/blur/vignette/sepia), intensity` — áp lên mọi lớp phía dưới |

Chuyển cảnh: `none · fade (hoà tan) · dip (mờ qua nền) · slide-left/right/up/down · wipe-left/right/up/down · circle · zoom-in · blur`.
Hoạt ảnh chữ: `none · fade · slide-up · slide-down · pop · typewriter`; karaoke bật bằng `style.highlight`.

### Keyframe
```json
"keyframes": {
  "x":       [{ "t": 0, "v": 0.2 }, { "t": 2000000, "v": 0.8, "ease": "ease" }],
  "opacity": [{ "t": 0, "v": 0 },   { "t": 500000,  "v": 1 }],
  "volume":  [{ "t": 4000000, "v": 1 }, { "t": 6000000, "v": 0 }]
}
```
`t` = µs tính từ đầu clip; `v` = giá trị tuyệt đối thay cho giá trị tĩnh (`transform.*` hoặc `volume`);
`ease` ("linear" | "ease" = smoothstep) áp cho đoạn **bắt đầu** tại keyframe đó. Trước keyframe đầu/sau keyframe cuối giữ nguyên giá trị biên.

### Track
`id, type, role, name, muted, hidden, locked, volume, clips[]` — loại clip hợp lệ: `video: [video,image]`, `audio: [audio]`, `text: [text]`, `effect: [effect]`.

## Ví dụ rút gọn

```json
{
  "schemaVersion": "1.1.0",
  "id": "prj_6b1f0c2a9d3e",
  "name": "Biển miền Trung",
  "createdAt": "2026-12-01T10:00:00.000Z",
  "updatedAt": "2026-12-01T10:02:11.000Z",
  "settings": { "aspectRatio": "9:16", "width": 1080, "height": 1920, "fps": 30, "sampleRate": 48000, "background": "#000000", "durationMode": "auto" },
  "style": { "id": "style_fast_social", "name": "Nhịp nhanh mạng xã hội", "version": 3 },
  "scenes": [
    { "id": "scn_a1", "index": 0, "title": "Mở đầu", "narration": "Xin chào các bạn!", "visual": "flycam bay qua bờ biển lúc bình minh",
      "visualPrompt": "aerial drone shot over a tropical coastline at sunrise", "keywords": ["biển", "bình minh", "drone"],
      "directives": [{ "type": "footage", "value": "flycam bay qua bờ biển lúc bình minh" }],
      "start": 0, "duration": 2950000, "timingSource": "tts" }
  ],
  "assets": [
    { "id": "ast_v1", "kind": "audio", "path": "generated/voice_001.m4a", "name": "voice_001.m4a",
      "meta": { "duration": 2650000, "hasAudio": true, "hasVideo": false }, "origin": { "type": "tts", "provider": "system-tts:darwin" }, "tags": ["voice"] },
    { "id": "ast_f1", "kind": "video", "path": "generated/pexels_123.mp4", "name": "pexels_123.mp4",
      "meta": { "duration": 12000000, "width": 1080, "height": 1920, "fps": 30, "hasAudio": false, "hasVideo": true },
      "origin": { "type": "stock", "provider": "pexels", "prompt": "aerial drone shot…", "sceneId": "scn_a1", "license": "Pexels License" }, "tags": [] }
  ],
  "tracks": [
    { "id": "trk_main", "type": "video", "role": "main", "name": "Video chính", "muted": false, "hidden": false, "locked": false, "volume": 1,
      "clips": [
        { "id": "clip_1", "type": "video", "assetId": "ast_f1", "start": 0, "duration": 2950000, "sceneId": "scn_a1", "enabled": true,
          "sourceIn": 1200000, "speed": 1, "volume": 1, "muted": true, "fit": "cover",
          "transform": { "x": 0.5, "y": 0.5, "scale": 1, "rotation": 0, "opacity": 1 },
          "kenBurns": { "fromScale": 1, "toScale": 1.15, "fromX": 0.5, "fromY": 0.5, "toX": 0.42, "toY": 0.55 },
          "ai": { "generated": true, "confidence": 0.7, "reason": "Footage pexels: \"flycam bay qua bờ biển…\"" } }
      ] },
    { "id": "trk_sub", "type": "text", "role": "subtitle", "name": "Phụ đề", "muted": false, "hidden": false, "locked": false, "volume": 1,
      "clips": [
        { "id": "clip_2", "type": "text", "kind": "subtitle", "text": "XIN CHÀO CÁC BẠN!", "start": 150000, "duration": 2500000, "sceneId": "scn_a1", "enabled": true,
          "style": { "fontFamily": "Inter, Arial, sans-serif", "fontSize": 74, "fontWeight": 900, "italic": false, "color": "#FFFFFF", "align": "center",
                     "lineHeight": 1.2, "letterSpacing": 0, "maxWidth": 0.86, "uppercase": true, "stroke": { "color": "#000000", "width": 10 } },
          "transform": { "x": 0.5, "y": 0.5, "scale": 1, "rotation": 0, "opacity": 1 },
          "formatOverrides": { "16:9": { "transform": { "y": 0.86 } } },
          "animationIn": { "type": "slide-up", "duration": 180000 } }
      ] },
    { "id": "trk_vo", "type": "audio", "role": "voice", "name": "Voice", "muted": false, "hidden": false, "locked": false, "volume": 1,
      "clips": [
        { "id": "clip_3", "type": "audio", "assetId": "ast_v1", "start": 0, "duration": 2650000, "sceneId": "scn_a1", "enabled": true,
          "sourceIn": 0, "speed": 1, "volume": 1.1, "muted": false, "fadeIn": 0, "fadeOut": 0,
          "voice": { "text": "Xin chào các bạn!", "source": "tts", "autoReflow": true,
                     "words": [{ "text": "Xin", "start": 0, "end": 310000 }, { "text": "chào", "start": 310000, "end": 640000 }] } }
      ] }
  ],
  "markers": []
}
```

## Phiên bản & tương thích

- `schemaVersion` theo SemVer. v1.1.0 chỉ **thêm** trường tuỳ chọn (keyframes, words, highlight, kiểu chuyển cảnh/hoạt ảnh mới) → dự án v1.0.0 mở bình thường.
- v1.2.0 (app 0.4): thêm 16 kiểu `transitionIn.type` và 10 kiểu `effect` (chỉ thêm giá trị enum → dự án cũ mở bình thường; bản app cũ không mở được dự án dùng kiểu mới). Kiểu edit thêm tuỳ chọn `transitions.betweenPool/withinPool`, `effects.overlays`, `audio.maxPauseSec`.
- v0.3 (Giai đoạn 2) **không đổi** schema dự án: mô tả AI thị giác dùng sẵn `asset.description`/`asset.tags`; bản AI gốc lưu ở file riêng `project.ai-original.json` (cùng schema). Thay đổi nằm ở schema Kiểu edit (`schemas/editing-style.schema.json`): thêm tuỳ chọn `pacing.beatSync`, `examples[]` (ví dụ few-shot `{at, kind, context, ai, user}`), `corrections[]` (`{from, to, count}`).
- Quy tắc chung: Thêm trường tuỳ chọn → tăng minor; đổi nghĩa/xoá → tăng major kèm hàm `migrate(vN→vN+1)` khi mở file.
- Khi mở dự án: `ProjectSchema.safeParse` (cấu trúc) + `validateProjectIntegrity` (id trùng, tham chiếu asset, loại clip/track, chồng lấn).
