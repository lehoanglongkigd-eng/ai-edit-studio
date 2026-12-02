# Model lọc ồn giọng nói RNNoise (dùng với FFmpeg `arnndn`)

- `voice.rnnn` = model **somnolent-hogwash (`sh.rnnn`)** — huấn luyện cho *giọng nói + tiếng ồn khi thu âm* (hợp video tự quay).
- Nguồn: https://github.com/richardpl/arnndn-models (bản chuyển đổi cho FFmpeg) từ https://github.com/GregorR/rnnoise-models
  — README của GregorR/rnnoise-models ghi các model "not subject to copyright".
- App dùng trong bước "Làm sạch giọng" (src/main/media/voice-prep.ts). Không có file này thì app tự dùng `afftdn`.
