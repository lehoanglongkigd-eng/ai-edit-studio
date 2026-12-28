/**
 * (0.17) NHÃN DÁN CAPCUT: nhãn nào hợp với ý nào. App chỉ dán nhãn người dùng đã từng dán trong CapCut và file còn nằm trên máy.
 * Nhận loại theo mã trước (những nhãn đã xem tận mắt), rồi tới tên vì kho mỗi máy mỗi khác. Nhãn không rõ nghĩa thì bỏ qua: dán
 * nhầm còn tệ hơn không dán. Hàm thuần.
 */
export const STICKER_ROLES = ['warn', 'stop', 'announce', 'money', 'sale', 'gift', 'love', 'shine', 'flower', 'sun', 'music', 'idea', 'ask', 'clock', 'check', 'fire', 'yum', 'emph'] as const
export type StickerRole = (typeof STICKER_ROLES)[number]

export interface StickerKind {
  role: StickerRole
  /** hình gốc hướng về bên nào: loa, tay đưa tiền phải quay vào trong; nét nhấn phải toả ra ngoài khung chữ */
  dir?: 'left' | 'right'
}

const KNOWN: Record<string, StickerKind> = {
  '7489038608054226237': { role: 'announce', dir: 'left' },
  '7534540489312324925': { role: 'warn' },
  '7661818415312669973': { role: 'stop' },
  '7531778543026588989': { role: 'money', dir: 'left' },
  '7548000087666969917': { role: 'money' },
  '7546818512543681845': { role: 'sale' },
  '7592159533078678789': { role: 'gift' },
  '7601021508001221893': { role: 'gift' },
  '7514644221949758781': { role: 'love' },
  '7570664243284970805': { role: 'shine' },
  '7637537876766362900': { role: 'shine' },
  '7613146207212277045': { role: 'flower' },
  '7668224693232569620': { role: 'flower' },
  '7576105151132405045': { role: 'sun' },
  '7667042503169674513': { role: 'sun' },
  '7260483507816893702': { role: 'music' },
  '7553705037365628221': { role: 'emph', dir: 'right' },
  '7474778985684159797': { role: 'emph', dir: 'right' },
  '7497559438786678069': { role: 'emph', dir: 'left' },
  '7254852046686375173': { role: 'emph', dir: 'left' },
}

/** thú cưng, che mặt, logo mạng xã hội, khung, hiệu ứng phủ cả hình: không tự dán */
const NEVER = /\bmeme|\bcats?\b|\bpets?\b|kucing|animal|face-?block|\bblur\b|subscri|\bfollow|tik ?tok|you ?tube|facebook|instagram|\bzalo|\blogo|\bframe\b|\blive\b|green screen|\bvfx\b|mouse|cursor|\bclick\b|loading|\bcircle\b|\barrow\b/i

const NAMES: [RegExp, StickerRole][] = [
  [/\bsale\b|discount|\d ?% ?off|promo|giảm giá|khuyến mãi|打折|折扣|促销|优惠/i, 'sale'],
  [/\bgifts?\b|present box|hộp quà|\bquà\b|礼物|礼盒|プレゼント/i, 'gift'],
  [/money|\bcash\b|dollar|\bcoins?\b|\btiền\b|\bprice\b|钱|金币/i, 'money'],
  [/megaphone|loud ?speaker|announce|\bloa\b|喇叭|扩音|メガホン/i, 'announce'],
  [/\balert|warning|danger|caution|exclamation|cảnh báo|nguy hiểm|警告|危险|感叹号|びっくり/i, 'warn'],
  [/\bstop\b|forbid|prohibit|no entry|\bcấm\b|禁止/i, 'stop'],
  [/\bfire\b|\bflames?\b|\blửa\b|火焰|着火/i, 'fire'],
  [/hearts?\b|\blove\b|trái tim|爱心|心形|ハート/i, 'love'],
  [/sparkl|twinkl|glitter|\bbling|\bshin(?:e|y|ing)\b|lấp lánh|闪光|闪亮|星星|キラキラ/i, 'shine'],
  [/flower|tulip|blossom|\broses?\b|bông hoa|(?<![雪烟])花/i, 'flower'],
  [/\bsun\b|sunny|mặt trời|太阳/i, 'sun'],
  [/\bmusic|melody|nốt nhạc|音符|音乐/i, 'music'],
  [/light ?bulb|\bideas?\b|\btips?\b|bóng đèn|灯泡/i, 'idea'],
  [/question|\bwhy\b|dấu hỏi|问号|疑问|\?{2,}/i, 'ask'],
  [/\bclock|\btimer\b|hourglass|stopwatch|đồng hồ|时钟|闹钟|沙漏/i, 'clock'],
  [/check ?mark|\btick\b|approved|verified|\bcorrect\b|dấu tích|对勾|打勾|正确/i, 'check'],
  [/yumm?y|delicious|tasty|\bngon\b|好吃|美味|おいしい/i, 'yum'],
  [/emphasis|three lines|impact line|强调|注意線|集中線/i, 'emph'],
]

export function stickerKind(id: string, name: string): StickerKind | null {
  if (KNOWN[id]) return KNOWN[id]
  if (NEVER.test(name)) return null
  const role = NAMES.find(([re]) => re.test(name))?.[1]
  return role ? { role, ...(role === 'emph' ? { dir: 'right' as const } : {}) } : null
}

/** nhãn cỡ 1 trong CapCut rộng bằng số điểm ảnh gốc trên khung quy về 720 (đo trên các bản đã xuất của người dùng, dọc lẫn ngang) */
export const STICKER_BASE = 720
