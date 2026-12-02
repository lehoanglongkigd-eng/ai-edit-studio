/**
 * Tạo bộ dữ liệu mẫu để thử AI dựng: media đặt tên có nghĩa + kịch bản tiếng Việt có chỉ dẫn.
 *   npm run demo:media  → examples/demo/{media, kich-ban.md}
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { resolveFfmpeg, runFfmpegCapture } from '../src/main/media/ffmpeg'

const ROOT = join('examples', 'demo')

const SCRIPT = `# Mở đầu
[FOOTAGE: flycam bay qua bờ biển miền Trung lúc bình minh]
Xin chào các bạn! Hôm nay chúng ta cùng khám phá vẻ đẹp của biển xanh miền Trung Việt Nam.

# Làng chài buổi sớm
Từ sáng sớm, người dân làng chài đã tất bật kéo lưới, những chiếc thuyền thúng nhỏ nhấp nhô trên sóng.
[TEXT: Làng chài Nhơn Lý]

# Cà phê sáng
Ghé một quán nhỏ ven biển, nhâm nhi ly cà phê sáng, nghe tiếng sóng vỗ rì rào.

# Thành phố về đêm
Khi màn đêm buông xuống, thành phố đêm rực rỡ ánh đèn, dòng người tấp nập trên những con phố.

# Kết
[ẢNH: hoàng hôn trên biển | 3s]
Cảm ơn các bạn đã đồng hành. Hẹn gặp lại ở hành trình tiếp theo!
`

async function main(): Promise<void> {
  const bins = await resolveFfmpeg()
  const media = join(ROOT, 'media')
  for (const d of ['canh-quay', 'anh', 'nhac-nen']) await mkdir(join(media, d), { recursive: true })
  const run = (args: string[]): Promise<string> => runFfmpegCapture(bins, ['-loglevel', 'error', ...args])
  const vid = (src: string, out: string, sec: number): Promise<string> =>
    run(['-f', 'lavfi', '-i', src, '-t', String(sec), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast', join(media, out)])
  console.log('Đang tạo media mẫu…')
  await vid('gradients=s=1280x720:r=30:c0=0x0b3b5c:c1=0x1fa2c2:c2=0x9be7f2:n=3:speed=0.015', 'canh-quay/bien-xanh.mp4', 9)
  await vid('gradients=s=1280x720:r=30:c0=0x3b2412:c1=0xb07a45:c2=0xf3d9b1:n=3:speed=0.012', 'canh-quay/ca-phe-sang.mp4', 8)
  await vid('mandelbrot=s=1280x720:r=30', 'canh-quay/thanh-pho-dem.mp4', 8)
  await vid('life=s=320x180:r=15:mold=10:ratio=0.2:death_color=#0f3d2e:life_color=#7dd3a8,scale=1280:720:flags=neighbor', 'canh-quay/lang-chai-keo-luoi.mp4', 7)
  await run(['-f', 'lavfi', '-i', 'gradients=s=1600x900:c0=0x2a1033:c1=0xd9480f:c2=0xffc078:n=3:x0=0:y0=900:x1=0:y1=0:d=0.1', '-frames:v', '1', join(media, 'anh', 'thuyen-thung-tren-song.jpg')])
  await run([
    '-f', 'lavfi', '-i',
    "aevalsrc='0.08*sin(2*PI*220*t)*(0.6+0.4*sin(2*PI*0.5*t))+0.06*sin(2*PI*277.2*t)+0.05*sin(2*PI*329.6*t)':s=44100:d=40",
    '-af', 'afade=t=in:d=1,afade=t=out:st=38:d=2', '-c:a', 'libmp3lame', '-q:a', '4', join(media, 'nhac-nen', 'nhac-nen-nhe-nhang.mp3'),
  ]).catch(() =>
    run(['-f', 'lavfi', '-i', "aevalsrc='0.08*sin(2*PI*220*t)+0.05*sin(2*PI*330*t)':s=44100:d=40", join(media, 'nhac-nen', 'nhac-nen-nhe-nhang.m4a')]),
  )
  await writeFile(join(ROOT, 'kich-ban.md'), SCRIPT)
  console.log(`✓ Media mẫu: ${media}\n✓ Kịch bản: ${join(ROOT, 'kich-ban.md')}`)
  console.log('Tiếp theo: npm run demo:autoedit  (hoặc mở app → "Dựng bằng AI" và chọn các file trên)')
}

void main()
