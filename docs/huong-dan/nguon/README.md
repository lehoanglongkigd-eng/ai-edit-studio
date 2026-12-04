# Nguồn tài liệu «Hướng dẫn sử dụng NSV Edit»

Trang HTML khổ A4 ngang theo guideline MAGIC 2026, in ra PDF bằng Electron của dự án.

```bash
cd "docs/huong-dan/nguon"
"../../../node_modules/electron/dist/Electron.app/Contents/MacOS/Electron" render.cjs --user-data-dir=/tmp/nsv-pdf "$PWD/index.html" "$PWD/../HUONG-DAN-NSV-EDIT-0.7.pdf"
```

- Cần phông `SVN-Gilroy Black` trong `~/Library/Fonts` (tiêu đề).
- `shots/`: ảnh chụp app (2×), `frames/`: khung hình video mẫu, `assets/`: logo MAGIC.
- Chấm số trên ảnh: `.mk` nằm bên trái điểm (mép trái nhãn), `.mk c` tâm đúng điểm, `.mk t` phía trên, `.mk o` lề trái ảnh. Toạ độ là % của ảnh.
