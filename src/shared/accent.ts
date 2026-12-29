/**
 * (0.18) MÀU NHẤN: nền và kính luôn tối, cả app chỉ có một màu nhấn, chọn trong Cài đặt → Chung. Trang điện thoại theo màu của máy tính.
 * `key` = nét, viền, hình trên nền tối, cũng là màu vệt đèn sau kính; `say` = chữ đang chọn (đỏ thì chữ để trắng, chứ đỏ đủ sáng để đọc lại thành hồng);
 * `top`, `low` = thân nút chính; `on` = chữ trên nút chính.
 */
export interface Accent {
  id: string
  name: string
  key: string
  say: string
  top: string
  low: string
  on: string
}

export const ACCENTS: readonly Accent[] = [
  { id: 'lime', name: 'Xanh chanh', key: '#a8ee1f', say: '#a8ee1f', top: '#bdf748', low: '#8bd40c', on: '#121a00' },
  { id: 'cyan', name: 'Xanh lơ', key: '#4fdbee', say: '#4fdbee', top: '#7be9f7', low: '#23bdd4', on: '#001b20' },
  { id: 'orange', name: 'Cam', key: '#ff9a4d', say: '#ff9a4d', top: '#ffb06a', low: '#f57f22', on: '#241000' },
  { id: 'red', name: 'Đỏ', key: '#ff4b3a', say: '#ffffff', top: '#d8332a', low: '#a5160e', on: '#ffffff' },
  { id: 'silver', name: 'Bạc', key: '#f3f3f6', say: '#ffffff', top: '#ffffff', low: '#cfd1d9', on: '#111114' },
]

/** màu chưa chọn, hay màu của bản app khác mà bản này không có → màu đầu */
export const accentOf = (id: string | null | undefined): Accent => ACCENTS.find((x) => x.id === id) ?? ACCENTS[0]
