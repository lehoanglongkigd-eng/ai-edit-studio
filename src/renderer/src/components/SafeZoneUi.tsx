/**
 * Giao diện mô phỏng của nền tảng trên trình phát (0.9.1, kiểu khung an toàn CapCut): cột nút thích / bình luận / lưu /
 * chia sẻ, avatar, tên kênh + mô tả, thanh trên / dưới — vẽ bằng icon chung (không dùng logo hay hình của nền tảng), toạ độ
 * theo khung 1080×1920 / 1920×1080 khớp số đo `SAFE_ZONES`, co giãn theo trình phát.
 */
import { memo, type ReactNode } from 'react'
import type { SafeZone } from '@shared/safe-zones'

const P = {
  heart: 'M50 90 C22 70 4 52 4 32 C4 15 16 5 30 5 C40 5 46 11 50 18 C54 11 60 5 70 5 C84 5 96 15 96 32 C96 52 78 70 50 90 Z',
  bubble: 'M50 8 C24 8 6 25 6 45 C6 57 12 67 22 74 L17 93 L40 82 C43 83 47 83 50 83 C76 83 94 66 94 45 C94 25 76 8 50 8 Z',
  bookmark: 'M22 6 H78 Q84 6 84 12 V94 L50 72 L16 94 V12 Q16 6 22 6 Z',
  share: 'M58 8 L96 44 L58 80 V60 C34 60 18 68 4 88 C8 58 26 36 58 32 Z',
  plane: 'M4 46 L96 6 L64 94 L48 58 Z M48 58 L96 6',
  thumb: 'M30 44 L48 8 C56 8 62 14 60 24 L56 40 H86 C93 40 98 47 96 54 L88 86 C86 92 81 95 75 95 H30 Z M6 44 H24 V95 H6 Z',
  search: 'M42 10 A32 32 0 1 0 42 74 A32 32 0 1 0 42 10 Z M66 66 L92 92',
  camera: 'M8 28 H30 L38 14 H62 L70 28 H92 V86 H8 Z M50 38 A18 18 0 1 0 50 74 A18 18 0 1 0 50 38 Z',
  home: 'M8 46 L50 10 L92 46 V92 H62 V64 H38 V92 H8 Z',
  people: 'M34 14 A16 16 0 1 0 34 46 A16 16 0 1 0 34 14 Z M4 90 C4 66 18 54 34 54 C50 54 64 66 64 90 Z M70 22 A13 13 0 1 0 70 48 A13 13 0 1 0 70 22 Z M70 56 C86 56 96 68 96 88 H72',
  inbox: 'M8 18 H92 V82 H8 Z M8 18 L50 54 L92 18',
  person: 'M50 8 A20 20 0 1 0 50 48 A20 20 0 1 0 50 8 Z M10 94 C10 70 28 56 50 56 C72 56 90 70 90 94 Z',
  reel: 'M10 10 H90 V90 H10 Z M40 32 L68 50 L40 68 Z',
  remix: 'M14 36 H76 L62 22 M86 64 H24 L38 78',
  dots: '',
  play: 'M20 8 L88 50 L20 92 Z',
  next: 'M10 10 L64 50 L10 90 Z M74 10 H90 V90 H74 Z',
  volume: 'M6 34 H28 L56 10 V90 L28 66 H6 Z M70 30 C80 40 80 60 70 70 M80 18 C98 36 98 64 80 82',
  gear: 'M50 30 A20 20 0 1 0 50 70 A20 20 0 1 0 50 30 Z M50 4 V18 M50 82 V96 M4 50 H18 M82 50 H96 M17 17 L27 27 M73 73 L83 83 M83 17 L73 27 M27 73 L17 83',
  full: 'M6 34 V6 H34 M66 6 H94 V34 M94 66 V94 H66 M34 94 H6 V66',
  clock: 'M50 6 A44 44 0 1 0 50 94 A44 44 0 1 0 50 6 Z M50 24 V52 L68 64',
} as const

type IconName = keyof typeof P
/** icon nét (stroke) thay vì tô kín */
const LINE: ReadonlySet<IconName> = new Set(['search', 'inbox', 'remix', 'volume', 'gear', 'full', 'clock', 'plane'])

function Icon({ name, x, y, s, fill = '#fff', opacity = 0.95, rotate = 0 }: { name: IconName; x: number; y: number; s: number; fill?: string; opacity?: number; rotate?: number }) {
  const line = LINE.has(name)
  const rot = rotate ? ` rotate(${rotate} 50 50)` : ''
  return (
    <g transform={`translate(${x - s / 2} ${y - s / 2}) scale(${s / 100})${rot}`} opacity={opacity}>
      {name === 'dots' ? (
        [20, 50, 80].map((cx) => <circle key={cx} cx={cx} cy={50} r={9} fill={fill} />)
      ) : (
        // viền tối mảnh thay bóng đổ (rẻ hơn filter SVG khi video đang chạy bên dưới)
        <path d={P[name]} fill={line ? 'none' : fill} stroke={line ? fill : 'rgba(0,0,0,0.35)'} strokeWidth={line ? 9 : 3} strokeLinecap="round" strokeLinejoin="round" />
      )}
    </g>
  )
}

function Txt({ x, y, size, children, bold, anchor = 'start', opacity = 0.95, fill = '#fff' }: { x: number; y: number; size: number; children: ReactNode; bold?: boolean; anchor?: 'start' | 'middle' | 'end'; opacity?: number; fill?: string }) {
  return (
    <text x={x} y={y} fontSize={size} fontWeight={bold ? 700 : 500} textAnchor={anchor} fill={fill} opacity={opacity} stroke="rgba(0,0,0,0.4)" strokeWidth={3} paintOrder="stroke">
      {children}
    </text>
  )
}

/** cột nút bên phải: icon + số đếm bên dưới */
function Column({ x, items, s = 78 }: { x: number; items: { icon: IconName; y: number; label?: string; rotate?: number }[]; s?: number }) {
  return (
    <>
      {items.map((it) => (
        <g key={`${it.icon}${it.y}`}>
          <Icon name={it.icon} x={x} y={it.y} s={s} rotate={it.rotate} />
          {it.label && (
            <Txt x={x} y={it.y + s / 2 + 34} size={26} bold anchor="middle">
              {it.label}
            </Txt>
          )}
        </g>
      ))}
    </>
  )
}

function Avatar({ x, y, r, plus }: { x: number; y: number; r: number; plus?: boolean }) {
  return (
    <g>
      <circle cx={x} cy={y} r={r} fill="#9ca3af" stroke="#fff" strokeWidth={4} />
      <circle cx={x} cy={y - r * 0.18} r={r * 0.34} fill="#e5e7eb" />
      <path d={`M${x - r * 0.62} ${y + r * 0.72} C${x - r * 0.5} ${y + r * 0.2} ${x + r * 0.5} ${y + r * 0.2} ${x + r * 0.62} ${y + r * 0.72} Z`} fill="#e5e7eb" />
      {plus && (
        <g>
          <circle cx={x} cy={y + r} r={r * 0.36} fill="#ef4444" />
          <path d={`M${x - r * 0.18} ${y + r} H${x + r * 0.18} M${x} ${y + r - r * 0.18} V${y + r + r * 0.18}`} stroke="#fff" strokeWidth={5} strokeLinecap="round" />
        </g>
      )}
    </g>
  )
}

function Disc({ x, y, r }: { x: number; y: number; r: number }) {
  return (
    <g>
      <circle cx={x} cy={y} r={r} fill="#1f2937" stroke="#4b5563" strokeWidth={10} />
      <circle cx={x} cy={y} r={r * 0.42} fill="#9ca3af" />
    </g>
  )
}

/** thanh điều hướng dưới cùng (app điện thoại) */
function NavBar({ y, h, icons }: { y: number; h: number; icons: (IconName | 'plus')[] }) {
  const step = 1080 / icons.length
  return (
    <g>
      <rect x={0} y={y} width={1080} height={h} fill="#000" opacity={0.55} />
      {icons.map((n, i) => {
        const cx = step * (i + 0.5)
        const cy = y + h * 0.42
        return n === 'plus' ? (
          <g key={i}>
            <rect x={cx - 52} y={cy - 32} width={104} height={64} rx={16} fill="#fff" opacity={0.95} />
            <path d={`M${cx - 18} ${cy} H${cx + 18} M${cx} ${cy - 18} V${cy + 18}`} stroke="#111" strokeWidth={8} strokeLinecap="round" />
          </g>
        ) : (
          <Icon key={i} name={n} x={cx} y={cy} s={56} opacity={i === 0 ? 0.95 : 0.7} />
        )
      })}
    </g>
  )
}

/** khối chữ mô tả bên trái dưới (tên kênh, mô tả, nhạc) */
function Caption({ y, name, follow, x = 40 }: { y: number; name: string; follow?: string; x?: number }) {
  return (
    <g>
      <Txt x={x} y={y} size={40} bold>
        {name}
      </Txt>
      {follow && (
        <g>
          <rect x={x + 16 + name.length * 22} y={y - 38} width={follow.length * 19 + 36} height={50} rx={10} fill="none" stroke="#fff" strokeWidth={3} opacity={0.9} />
          <Txt x={x + 34 + name.length * 22} y={y - 4} size={28} bold>
            {follow}
          </Txt>
        </g>
      )}
      <Txt x={40} y={y + 56} size={34} opacity={0.9}>
        Mô tả video ngắn gọn… #hashtag
      </Txt>
      <Txt x={40} y={y + 112} size={30} opacity={0.85}>
        ♪ Âm thanh gốc · tên kênh
      </Txt>
    </g>
  )
}

/** lớp phủ dưới chân: tối dần cho dễ đọc như app thật */
function Shade({ y0, y1, w, up }: { y0: number; y1: number; w: number; up?: boolean }) {
  const id = `sz-shade-${up ? 'u' : 'd'}`
  return (
    <>
      <defs>
        <linearGradient id={id} x1="0" y1={up ? '1' : '0'} x2="0" y2={up ? '0' : '1'}>
          <stop offset="0" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.45" />
        </linearGradient>
      </defs>
      <rect x={0} y={y0} width={w} height={y1 - y0} fill={`url(#${id})`} />
    </>
  )
}

function Vertical({ zone }: { zone: SafeZone }) {
  switch (zone.id) {
    case 'tiktok':
      return (
        <>
          <Shade y0={0} y1={150} w={1080} up />
          <Shade y0={1360} y1={1780} w={1080} />
          <Txt x={385} y={98} size={34} anchor="middle" opacity={0.7} bold>
            Đang theo dõi
          </Txt>
          <Txt x={695} y={98} size={34} anchor="middle" bold>
            Dành cho bạn
          </Txt>
          <rect x={660} y={116} width={70} height={6} rx={3} fill="#fff" />
          <Icon name="search" x={1010} y={88} s={58} />
          <Avatar x={1015} y={720} r={50} plus />
          <Column x={1015} items={[{ icon: 'heart', y: 880, label: '123K' }, { icon: 'bubble', y: 1030, label: '1.024' }, { icon: 'bookmark', y: 1170, label: '8.765' }, { icon: 'share', y: 1310, label: '2.468' }]} />
          <Disc x={1015} y={1445} r={44} />
          <Caption y={1585} name="@tenkenh" />
          <NavBar y={1790} h={130} icons={['home', 'people', 'plus', 'inbox', 'person']} />
        </>
      )
    case 'shorts':
      return (
        <>
          <Shade y0={0} y1={120} w={1080} up />
          <Shade y0={1440} y1={1920} w={1080} />
          <Icon name="search" x={900} y={62} s={56} />
          <Icon name="camera" x={1010} y={62} s={60} />
          <Column x={1020} items={[{ icon: 'thumb', y: 830, label: '12K' }, { icon: 'thumb', y: 970, label: 'Không thích', rotate: 180 }, { icon: 'bubble', y: 1110, label: '321' }, { icon: 'share', y: 1250, label: 'Chia sẻ' }, { icon: 'remix', y: 1390, label: 'Remix' }]} s={70} />
          <rect x={985} y={1480} width={70} height={70} rx={12} fill="#9ca3af" stroke="#fff" strokeWidth={4} />
          <Txt x={40} y={1610} size={34}>
            Tiêu đề video #shorts
          </Txt>
          <Avatar x={74} y={1690} r={32} />
          <Txt x={122} y={1702} size={34} bold>
            @tenkenh
          </Txt>
          <rect x={300} y={1662} width={170} height={58} rx={29} fill="#fff" />
          <Txt x={385} y={1701} size={28} bold anchor="middle" fill="#111">
            Đăng ký
          </Txt>
          <NavBar y={1800} h={120} icons={['home', 'play', 'plus', 'reel', 'person']} />
        </>
      )
    case 'reels':
      return (
        <>
          <Shade y0={0} y1={200} w={1080} up />
          <Shade y0={1400} y1={1920} w={1080} />
          <Txt x={44} y={130} size={50} bold>
            Reels
          </Txt>
          <Icon name="camera" x={1010} y={112} s={62} />
          <Column x={1020} items={[{ icon: 'heart', y: 960, label: '45K' }, { icon: 'bubble', y: 1100, label: '512' }, { icon: 'plane', y: 1240, label: '1.203' }, { icon: 'dots', y: 1370 }]} s={70} />
          <rect x={985} y={1450} width={70} height={70} rx={12} fill="#9ca3af" stroke="#fff" strokeWidth={4} />
          <Avatar x={74} y={1590} r={32} />
          <Caption y={1602} x={122} name="tenkenh" follow="Theo dõi" />
          <NavBar y={1800} h={120} icons={['home', 'search', 'plus', 'reel', 'person']} />
        </>
      )
    case 'fb-reels':
      return (
        <>
          <Shade y0={0} y1={190} w={1080} up />
          <Shade y0={1360} y1={1920} w={1080} />
          <Txt x={44} y={124} size={50} bold>
            Reels
          </Txt>
          <Icon name="camera" x={900} y={108} s={60} />
          <Icon name="search" x={1010} y={108} s={56} />
          <Column x={1020} items={[{ icon: 'thumb', y: 950, label: '3,2K' }, { icon: 'bubble', y: 1090, label: '210' }, { icon: 'share', y: 1230, label: '98' }, { icon: 'dots', y: 1360 }]} s={70} />
          <rect x={985} y={1440} width={70} height={70} rx={12} fill="#9ca3af" stroke="#fff" strokeWidth={4} />
          <Avatar x={74} y={1538} r={32} />
          <Caption y={1550} x={122} name="Tên trang" follow="Theo dõi" />
          <NavBar y={1800} h={120} icons={['home', 'reel', 'people', 'inbox', 'person']} />
        </>
      )
    default:
      return null
  }
}

function Horizontal({ zone }: { zone: SafeZone }) {
  const yt = zone.id === 'youtube'
  return (
    <>
      {yt && (
        <>
          <Shade y0={0} y1={110} w={1920} up />
          <Txt x={40} y={50} size={30} bold>
            Tiêu đề video
          </Txt>
          <Icon name="clock" x={1770} y={38} s={44} />
          <Icon name="share" x={1860} y={38} s={44} />
        </>
      )}
      <Shade y0={900} y1={1080} w={1920} />
      <rect x={30} y={1000} width={1860} height={8} rx={4} fill="#fff" opacity={0.35} />
      <rect x={30} y={1000} width={560} height={8} rx={4} fill="#ef4444" opacity={0.9} />
      <circle cx={590} cy={1004} r={11} fill="#ef4444" />
      <Icon name="play" x={60} y={1045} s={38} />
      {yt && <Icon name="next" x={120} y={1045} s={34} />}
      <Icon name="volume" x={yt ? 185 : 130} y={1045} s={40} />
      <Txt x={yt ? 230 : 175} y={1056} size={26}>
        0:12 / 0:30
      </Txt>
      {yt && <Icon name="gear" x={1790} y={1045} s={40} />}
      <Icon name="full" x={1865} y={1045} s={36} />
    </>
  )
}

/** SVG phủ đúng khung hình — giao diện mô phỏng của nền tảng đang chọn (chỉ vẽ lại khi đổi nền tảng) */
export const PlatformUi = memo(function PlatformUi({ zone }: { zone: SafeZone }) {
  const v = zone.aspect === '9:16'
  const [W, H] = v ? [1080, 1920] : [1920, 1080]
  return (
    <svg className="safe-ui" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" fontFamily="'Be Vietnam Pro', system-ui, sans-serif">
      {v ? <Vertical zone={zone} /> : <Horizontal zone={zone} />}
    </svg>
  )
})
