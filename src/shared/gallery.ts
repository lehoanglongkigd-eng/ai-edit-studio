/**
 * (0.18) KHO MẪU: những clip công khai đang được nhiều người dùng, xem thử rồi bấm học, khỏi phải tự đi tìm link. Hai nguồn: mẫu trên trang
 * CapCut (có clip xem thử) và video ngắn trên YouTube (tiếng Việt, tìm được theo chuyện của mình).
 */
export type GallerySite = 'capcut' | 'youtube'
export const GALLERY_SITES: { id: GallerySite; name: string }[] = [
  { id: 'capcut', name: 'Mẫu CapCut' },
  { id: 'youtube', name: 'YouTube Shorts' },
]

/**
 * nơi chứa hình và clip xem thử của hai trang trên. Giao diện bản đóng gói chỉ được nạp hình từ đúng những nơi này (electron.vite.config.mts)
 */
export const GALLERY_HOSTS = { pictures: ['https://i.ytimg.com', 'https://*.ibyteimg.com'], clips: ['https://*.capcutvod.com'] }
/** link này có nằm ở một trong các nơi đó không */
export const fromHost = (url: string, hosts: string[]): boolean => hosts.some((h) => new RegExp(`^${h.replace(/\./g, '\\.').replace('*', '[a-z0-9-]+')}/`, 'i').test(url))

export interface GalleryItem {
  id: string
  site: GallerySite
  /** tên người đăng đặt; có thể rỗng */
  title: string
  /** mẫu CapCut: số lượt dùng; YouTube: số lượt xem */
  uses: number
  /** độ dài, giây; 0 = trang không cho biết */
  sec: number
  /** số cảnh của mẫu CapCut; 0 = không biết */
  clips: number
  cover: string
  /** clip xem thử phát được ngay */
  video?: string
  /** vài khung hình khác của clip, để lật qua khi không có clip xem thử */
  frames?: string[]
  /** link để app tải về học */
  link: string
}

export interface GalleryAsk {
  site: GallerySite
  theme: string
  /** tìm theo chữ người dùng gõ (chỉ YouTube) */
  words?: string
}

/**
 * chủ đề của từng nguồn → tên trang chủ đề trên CapCut (chỉ có tiếng Anh), thẻ # trên YouTube. Nơi nào cũng đã mở xem: trang «thịnh hành» của
 * CapCut và các thẻ chung (#xuhuong, #lamdep, #skincare) toàn video hài, video nước ngoài nên không đưa vào
 */
export const GALLERY_THEMES: Record<GallerySite, { id: string; name: string; from: string[] }[]> = {
  capcut: [
    { id: 'beauty', name: 'Làm đẹp', from: ['beauty', 'beauty-salon-video'] },
    { id: 'skin', name: 'Chăm da', from: ['skincare', 'skin-care-templates'] },
    { id: 'hair', name: 'Tóc', from: ['hairstyle', 'haircut-template'] },
    { id: 'makeup', name: 'Trang điểm', from: ['makeup-template', 'makeup-video-templates'] },
    { id: 'product', name: 'Sản phẩm', from: ['product-showcase', 'product-review'] },
    { id: 'kitchen', name: 'Nấu ăn', from: ['cooking', 'kitchen'] },
    { id: 'home', name: 'Nhà cửa', from: ['cleaning', 'home-decor'] },
    { id: 'change', name: 'Trước và sau', from: ['before-and-after'] },
    { id: 'day', name: 'Một ngày', from: ['day-in-my-life'] },
  ],
  youtube: [
    { id: 'blow', name: 'Sấy tóc', from: ['saytoc'] },
    { id: 'dryer', name: 'Máy sấy tóc', from: ['maysaytoc'] },
    { id: 'gas', name: 'Bếp ga', from: ['bepga'] },
    { id: 'induction', name: 'Bếp từ', from: ['beptu'] },
    { id: 'fryer', name: 'Nồi chiên', from: ['noichienkhongdau'] },
    { id: 'cook', name: 'Mẹo bếp', from: ['meobep'] },
    { id: 'tips', name: 'Mẹo vặt', from: ['meovat'] },
    { id: 'gadget', name: 'Đồ gia dụng', from: ['giadungthongminh'] },
  ],
}

/** «máy sấy tóc» → «maysaytoc»: thẻ # trên YouTube viết liền, không dấu */
export const tagOf = (words: string): string => words.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/[^a-z0-9]/g, '').slice(0, 40)

/** 1 234 567 → «1,2 triệu» */
export function countText(n: number): string {
  if (n >= 1e6) return `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0).replace('.', ',').replace(',0', '')} triệu`
  return n >= 1000 ? `${Math.round(n / 1000)} nghìn` : String(Math.max(0, Math.round(n)))
}

/** link mẫu trên trang CapCut: trang của mẫu, hoặc link bấm «Chia sẻ» trong app CapCut */
export const CAPCUT_LINK = /^(?:https?:\/\/)?(?:www\.)?capcut\.com\/(?:[a-z]{2}-[a-z]{2}\/)?(?:template-detail|t|tv2|watch)\/\S+$/i
