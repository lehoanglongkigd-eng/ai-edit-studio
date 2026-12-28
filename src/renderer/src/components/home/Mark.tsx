/** (0.17) chim CUKCUK: đầu là nút quay ●, mỏ là nút phát ▶, mào là ba vạch âm lượng (bản có nền: build/icon.svg) */
export function Mark({ height = 34 }: { height?: number }) {
  return (
    <svg className="mark" viewBox="44 40 460 420" height={height} width={(height * 460) / 420} aria-hidden="true">
      <circle className="mark-body" cx="204" cy="310" r="140" />
      <path className="mark-crest" d="M92.6 172.4L77.5 153.8M155.2 139.9L138.1 80.3M225.6 134.3L228.5 110.5" strokeWidth="42" strokeLinecap="round" />
      <path className="mark-beak" d="M364 236q0 -27 24 -13l90 56q23 18 0 36l-90 56q-24 14 -24 -13z" />
      <circle className="mark-eye" cx="250" cy="272" r="33" />
    </svg>
  )
}
