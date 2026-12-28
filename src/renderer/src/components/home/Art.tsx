/** (0.17) hình vẽ của ba mẫu có sẵn: bóng đèn, máy sấy, micro. Mẫu đã học thì dùng một khung hình thật của clip mẫu */
const line = { fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' } as const

export function Art({ id }: { id: 'knowledge' | 'beauty' | 'news' }) {
  return (
    <svg className="art" viewBox="0 0 90 160" aria-hidden="true">
      {id === 'knowledge' && (
        <>
          <path d="M45 16v9M19 27l6 7M71 27l-6 7M10 52h9M80 52h-9" stroke="#6d1327" strokeWidth="4" {...line} />
          <path d="M45 33a21 21 0 0 0-12 38c3 2 4 5 4 8h16c0-3 1-6 4-8a21 21 0 0 0-12-38Z" fill="#fffdf9" />
          <path d="M38 55l7 6 7-6M45 61v17" stroke="#6d1327" strokeWidth="3" {...line} />
          <path d="M37 84h16M40 90h10" stroke="#6d1327" strokeWidth="4.5" {...line} />
        </>
      )}
      {id === 'beauty' && (
        <>
          <path d="M34 106l22 4 4 36c1 6-12 7-13 1l-3-24-13-4Z" fill="#4d0c1b" />
          <path d="M35 76h32l12-5v38l-12-5H35a14 14 0 0 1 0-28Z" fill="#6d1327" />
          <circle cx="36" cy="90" r="6.5" fill="#f4b79e" />
          <path d="M11 78c-5 3-5 6 0 9M11 94c-5 3-5 6 0 9" stroke="#fffdf9" strokeWidth="3.6" {...line} />
        </>
      )}
      {id === 'news' && (
        <>
          <rect x="34" y="20" width="22" height="38" rx="11" fill="#fbf5ea" />
          <path d="M26 44v4a19 19 0 0 0 38 0v-4M45 67v13M34 81h22" stroke="#fbf5ea" strokeWidth="4.5" {...line} />
          <path d="M16 34c-4 6-4 13 0 19M74 34c4 6 4 13 0 19" stroke="#f4b79e" strokeWidth="4" {...line} />
        </>
      )}
    </svg>
  )
}
