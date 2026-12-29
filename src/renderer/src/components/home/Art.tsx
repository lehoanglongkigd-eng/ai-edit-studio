/** (0.18) hình đại diện của mẫu có sẵn: một nét vẽ trên nền chuyển hai màu, mỗi mẫu một cặp màu. Mẫu đã học thì dùng khung hình thật của clip mẫu */
import type { CSSProperties } from 'react'
import type { CardArt } from '@shared/templates/say'

export const Art = ({ of }: { of: CardArt }) => (
  <span className="art" style={{ '--a': of.tint[0], '--b': of.tint[1] } as CSSProperties}>
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={of.art} />
    </svg>
  </span>
)
