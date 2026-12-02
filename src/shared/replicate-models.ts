/**
 * Mô hình tạo VIDEO trên Replicate (đã đối chiếu trang model replicate.com, 12/2026) — dùng cho footage AI.
 * Giá tham khảo theo trang model; có thể thay đổi.
 */
export interface ReplicateVideoModel {
  slug: string
  label: string
  price: string
}

export const REPLICATE_VIDEO_MODELS: ReplicateVideoModel[] = [
  { slug: 'wan-video/wan-2.2-t2v-fast', label: 'Wan 2.2 (nhanh, rẻ — mặc định)', price: '≈0,05–0,10 USD/clip' },
  { slug: 'bytedance/seedance-1-lite', label: 'Seedance 1 Lite', price: '≈0,018–0,072 USD/giây' },
  { slug: 'kwaivgi/kling-v2.5-turbo-pro', label: 'Kling 2.5 Turbo Pro', price: '≈0,07 USD/giây' },
  { slug: 'google/veo-3.1-fast', label: 'Google Veo 3.1 Fast', price: '≈0,10 USD/giây' },
]
