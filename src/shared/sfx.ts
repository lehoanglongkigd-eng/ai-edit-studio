/**
 * KHO SFX: hiệu ứng âm thanh dựng sẵn được TỔNG HỢP bằng FFmpeg (aevalsrc + bộ lọc) ngay trên máy
 * → không cần tải, không lo bản quyền. Main tạo file .wav lần đầu dùng rồi lưu cache.
 * Thêm: SFX của tôi (nhập file) và Pixabay Sound Effects (tải trong app).
 */

import type { Project } from './schema/project'

export type SfxGroup = 'Chuyển cảnh' | 'Nút & giao diện' | 'Nhấn mạnh' | 'Vui nhộn' | 'Game 8-bit' | 'Đời thường'

export interface SfxDef {
  id: string
  label: string
  group: SfxGroup
  /** giây */
  dur: number
  /** biểu thức aevalsrc: 1 kênh (mono) hoặc "trái|phải" */
  exprs: string
  filters?: string[]
}

/** đổi số này khi sửa công thức → file cũ trong cache được tạo lại */
export const SFX_VERSION = 1

const N = (i: number): string => `(random(${i})*2-1)`
/** bao hình lên-xuống mượt trong d giây */
const bell = (d: number): string => `pow(sin(PI*t/${d}),2)`
/** nốt có cao độ, bắt đầu ở giây t0, tắt dần theo k */
const note = (f: number, t0: number, k: number, amp = 1): string =>
  `${amp}*gte(t,${t0})*sin(2*PI*${f}*(t-${t0}))*exp(-${k}*(t-${t0}))*min(1,(t-${t0})*400)`
/** quét cao độ tuyến tính f0 → f1 trong d giây (pha = tích phân tần số) */
const sweep = (f0: number, f1: number, d: number): string => `sin(2*PI*(${f0}*t+${(f1 - f0) / (2 * d)}*t*t))`
/** bao hình chuông bắt đầu ở t0, dài d giây */
const bellAt = (t0: number, d: number): string => `between(t,${t0},${t0 + d})*pow(sin(PI*(t-${t0})/${d}),2)`
/** sóng vuông 8-bit tần số f, bật trong [a, b] */
const sq = (f: number, a: number, b: number): string => `sgn(sin(2*PI*${f}*t))*between(t,${a},${b})`

export const SFX: SfxDef[] = [
  // ── Chuyển cảnh
  { id: 'whoosh', label: 'Whoosh', group: 'Chuyển cảnh', dur: 0.7, exprs: `${N(0)}*${bell(0.7)}*(1.2-t/0.7)|${N(1)}*${bell(0.7)}*(0.2+t/0.7)`, filters: ['highpass=f=250', 'lowpass=f=2600'] },
  { id: 'swoosh', label: 'Swoosh nhanh', group: 'Chuyển cảnh', dur: 0.35, exprs: `${N(0)}*${bell(0.35)}*(1.2-t/0.35)|${N(1)}*${bell(0.35)}*(0.2+t/0.35)`, filters: ['highpass=f=600', 'lowpass=f=6000'] },
  { id: 'whoosh-deep', label: 'Whoosh trầm', group: 'Chuyển cảnh', dur: 1.0, exprs: `(${N(0)}*0.8+0.4*${sweep(120, 60, 1)})*${bell(1)}`, filters: ['lowpass=f=900', 'highpass=f=40'] },
  { id: 'riser', label: 'Riser (dâng lên)', group: 'Chuyển cảnh', dur: 2.0, exprs: `(${N(0)}*0.6+0.4*${sweep(200, 1400, 2)})*pow(t/2,2)*min(1,(2-t)*30)`, filters: ['highpass=f=180'] },
  { id: 'drop', label: 'Downlifter (hạ xuống)', group: 'Chuyển cảnh', dur: 1.5, exprs: `(0.6*${sweep(1200, 90, 1.5)}+0.4*${N(0)})*pow(1-t/1.5,1.5)*min(1,t*80)`, filters: ['lowpass=f=5000'] },
  { id: 'glitch', label: 'Glitch', group: 'Chuyển cảnh', dur: 0.45, exprs: `(0.5*sgn(sin(2*PI*(150+220*mod(floor(t*25)*7,5))*t))*gt(mod(floor(t*40),3),0)+0.35*${N(0)}*lt(mod(floor(t*30),4),1))*min(1,(0.45-t)*40)`, filters: ['acrusher=bits=6:mix=0.5:mode=lin'] },
  { id: 'page', label: 'Lật trang', group: 'Chuyển cảnh', dur: 0.4, exprs: `${N(0)}*${bell(0.4)}*(0.6+0.4*sin(2*PI*14*t))`, filters: ['highpass=f=1500', 'lowpass=f=8000'] },
  { id: 'whoosh-double', label: 'Whoosh kép', group: 'Chuyển cảnh', dur: 0.75, exprs: `${N(0)}*(${bellAt(0, 0.35)}+0.8*${bellAt(0.32, 0.4)})`, filters: ['highpass=f=350', 'lowpass=f=3800'] },
  { id: 'swipe', label: 'Vuốt màn hình', group: 'Chuyển cảnh', dur: 0.22, exprs: `${N(0)}*${bell(0.22)}*(1.3-t/0.22)`, filters: ['highpass=f=1800', 'lowpass=f=9000'] },
  { id: 'reverse', label: 'Hút ngược', group: 'Chuyển cảnh', dur: 1.2, exprs: `${N(0)}*pow(t/1.2,3)*min(1,(1.2-t)*60)`, filters: ['highpass=f=2500', 'lowpass=f=12000'] },
  { id: 'tape-stop', label: 'Dừng băng', group: 'Chuyển cảnh', dur: 0.8, exprs: `(0.6*sin(2*PI*(300*t-170*t*t))+0.25*sin(4*PI*(300*t-170*t*t)))*(1-t/0.8)*min(1,t*300)`, filters: ['lowpass=f=2500'] },
  { id: 'zoom', label: 'Zoom vèo', group: 'Chuyển cảnh', dur: 0.5, exprs: `(0.5*${sweep(200, 2200, 0.5)}+0.5*${N(0)})*${bell(0.5)}`, filters: ['highpass=f=150', 'lowpass=f=6000'] },
  { id: 'riser-short', label: 'Riser ngắn', group: 'Chuyển cảnh', dur: 1.0, exprs: `(${N(0)}*0.5+0.5*${sweep(300, 1800, 1)})*pow(t,2)*min(1,(1-t)*40)`, filters: ['highpass=f=200'] },
  { id: 'cine-hit', label: 'Cinematic hit', group: 'Chuyển cảnh', dur: 1.4, exprs: `0.9*sin(2*PI*(42*t+4*(1-exp(-10*t))))*exp(-2.2*t)+0.5*${N(0)}*exp(-9*t)+0.25*${N(1)}*exp(-2*t)`, filters: ['lowpass=f=1800'] },

  // ── Nút & giao diện
  { id: 'pop', label: 'Pop', group: 'Nút & giao diện', dur: 0.15, exprs: `sin(2*PI*(300*t+25.7*(1-exp(-35*t))))*exp(-30*t)*min(1,t*800)` },
  { id: 'bubble', label: 'Bong bóng', group: 'Nút & giao diện', dur: 0.12, exprs: `${sweep(250, 1300, 0.12)}*sin(PI*t/0.12)` },
  { id: 'click', label: 'Click', group: 'Nút & giao diện', dur: 0.05, exprs: `(${N(0)}*0.6+0.6*sin(2*PI*2400*t))*exp(-t*220)`, filters: ['highpass=f=1200'] },
  { id: 'notify', label: 'Thông báo', group: 'Nút & giao diện', dur: 0.6, exprs: `${note(880, 0, 9)}+${note(1320, 0.12, 7)}` },
  { id: 'success', label: 'Thành công', group: 'Nút & giao diện', dur: 0.9, exprs: `${note(523, 0, 7, 0.8)}+${note(659, 0.1, 7, 0.8)}+${note(784, 0.2, 5, 0.8)}+${note(1568, 0.2, 6, 0.2)}` },
  { id: 'wrong', label: 'Sai / Buzzer', group: 'Nút & giao diện', dur: 0.7, exprs: `(sgn(sin(2*PI*150*t))+sgn(sin(2*PI*156*t)))*0.3*min(1,t*200)*min(1,(0.7-t)*20)`, filters: ['lowpass=f=1800'] },
  { id: 'typing', label: 'Gõ phím', group: 'Nút & giao diện', dur: 1.6, exprs: `${N(0)}*exp(-mod(t+0.03*sin(t*37),0.13)*260)*(0.6+0.4*sin(t*23))`, filters: ['highpass=f=1800', 'lowpass=f=9000'] },
  { id: 'tap', label: 'Chạm nhẹ', group: 'Nút & giao diện', dur: 0.06, exprs: `sin(2*PI*1800*t)*exp(-120*t)+0.3*${N(0)}*exp(-300*t)` },
  { id: 'toggle', label: 'Bật công tắc', group: 'Nút & giao diện', dur: 0.14, exprs: `sin(2*PI*1500*t)*exp(-180*t)+gte(t,0.07)*sin(2*PI*2200*(t-0.07))*exp(-180*(t-0.07))`, filters: ['highpass=f=600'] },
  { id: 'message', label: 'Tin nhắn đến', group: 'Nút & giao diện', dur: 0.5, exprs: `${note(1046, 0, 12)}+${note(1568, 0.09, 10)}` },
  { id: 'level-up', label: 'Lên cấp', group: 'Nút & giao diện', dur: 0.6, exprs: `0.35*(${sq(523, 0, 0.08)}+${sq(659, 0.08, 0.16)}+${sq(784, 0.16, 0.24)}+sgn(sin(2*PI*1046*t))*gte(t,0.24)*exp(-6*(t-0.24)))`, filters: ['lowpass=f=5000'] },
  { id: 'error-soft', label: 'Lỗi nhẹ', group: 'Nút & giao diện', dur: 0.5, exprs: `${note(494, 0, 9, 0.8)}+${note(370, 0.14, 7, 0.8)}` },
  { id: 'scroll', label: 'Cuộn trang', group: 'Nút & giao diện', dur: 0.5, exprs: `${N(0)}*exp(-mod(t,0.05)*400)*(1-t/0.5)`, filters: ['highpass=f=2500', 'lowpass=f=9000'] },
  { id: 'focus-beep', label: 'Bíp lấy nét', group: 'Nút & giao diện', dur: 0.25, exprs: `0.6*sin(2*PI*2100*t)*(between(t,0,0.05)+between(t,0.12,0.17))` },

  // ── Nhấn mạnh
  { id: 'ding', label: 'Ding', group: 'Nhấn mạnh', dur: 1.3, exprs: `${note(1320, 0, 3)}+${note(2640, 0, 4, 0.35)}+${note(3960, 0, 6, 0.15)}` },
  { id: 'dingdong', label: 'Ding dong', group: 'Nhấn mạnh', dur: 1.5, exprs: `${note(660, 0, 4)}+${note(1320, 0, 6, 0.2)}+${note(523, 0.45, 3)}+${note(1046, 0.45, 5, 0.2)}` },
  { id: 'boom', label: 'Boom / Va chạm', group: 'Nhấn mạnh', dur: 1.6, exprs: `sin(2*PI*(45*t+3.75*(1-exp(-8*t))))*exp(-2.5*t)+0.6*${N(0)}*exp(-14*t)`, filters: ['lowpass=f=500'] },
  { id: 'hit', label: 'Hit mạnh', group: 'Nhấn mạnh', dur: 0.6, exprs: `0.8*sin(2*PI*(60*t+6*(1-exp(-20*t))))*exp(-7*t)+0.7*${N(0)}*exp(-30*t)`, filters: ['lowpass=f=3000'] },
  { id: 'tada', label: 'Ta-da', group: 'Nhấn mạnh', dur: 1.6, exprs: `${note(523, 0, 2.5, 0.5)}+${note(659, 0.06, 2.5, 0.5)}+${note(784, 0.12, 2.5, 0.5)}+${note(1047, 0.18, 2, 0.5)}+${note(1047, 0.18, 2, 0.15)}*sin(2*PI*2094*t)` },
  { id: 'sparkle', label: 'Lấp lánh', group: 'Nhấn mạnh', dur: 1.2, exprs: `${note(2637, 0, 8, 0.5)}+${note(3136, 0.12, 8, 0.45)}+${note(3520, 0.24, 8, 0.4)}+${note(4186, 0.36, 7, 0.35)}+${note(5274, 0.48, 7, 0.25)}` },
  { id: 'cash', label: 'Ka-ching (tiền)', group: 'Nhấn mạnh', dur: 0.9, exprs: `0.5*${N(0)}*exp(-60*t)+${note(2000, 0.07, 5, 0.5)}+${note(3000, 0.07, 6, 0.35)}+${note(4200, 0.07, 7, 0.25)}` },
  { id: 'coin', label: 'Đồng xu', group: 'Nhấn mạnh', dur: 0.5, exprs: `0.35*sgn(sin(2*PI*988*t))*lt(t,0.08)+0.35*sgn(sin(2*PI*1319*t))*gte(t,0.08)*exp(-6*(t-0.08))`, filters: ['lowpass=f=6000'] },
  { id: 'bass-drop', label: 'Bass drop', group: 'Nhấn mạnh', dur: 1.6, exprs: `sin(2*PI*(120*t-25*t*t))*exp(-1.4*t)*min(1,t*200)`, filters: ['lowpass=f=400'] },
  { id: 'punch', label: 'Cú đấm', group: 'Nhấn mạnh', dur: 0.35, exprs: `0.9*sin(2*PI*(70*t+7*(1-exp(-30*t))))*exp(-11*t)+0.8*${N(0)}*exp(-45*t)`, filters: ['lowpass=f=2500'] },
  { id: 'swell', label: 'Dâng hợp âm', group: 'Nhấn mạnh', dur: 2.0, exprs: `0.3*(sin(2*PI*220*t)+0.8*sin(2*PI*277.2*t)+0.7*sin(2*PI*329.6*t)+0.3*sin(2*PI*440*t))*pow(t/2,2)*min(1,(2-t)*25)` },
  { id: 'chime', label: 'Chuông gió', group: 'Nhấn mạnh', dur: 1.8, exprs: `${note(2093, 0, 3, 0.4)}+${note(2637, 0.15, 3, 0.35)}+${note(3136, 0.32, 3, 0.3)}+${note(2349, 0.5, 3, 0.3)}+${note(2794, 0.68, 3, 0.25)}` },
  { id: 'gong', label: 'Cồng', group: 'Nhấn mạnh', dur: 3.0, exprs: `0.4*(${note(110, 0, 1.1)}+${note(171, 0, 1.4, 0.6)}+${note(233, 0, 1.8, 0.45)}+${note(347, 0, 2.4, 0.3)})*(1+0.15*sin(2*PI*3*t))` },
  { id: 'magic', label: 'Phép thuật', group: 'Nhấn mạnh', dur: 1.1, exprs: `(${note(1318, 0, 5, 0.4)}+${note(1568, 0.07, 5, 0.4)}+${note(1976, 0.14, 5, 0.4)}+${note(2637, 0.21, 5, 0.35)}+${note(3136, 0.28, 4, 0.3)})*(0.75+0.25*sin(2*PI*14*t))` },
  { id: 'shop-bell', label: 'Chuông cửa hàng', group: 'Nhấn mạnh', dur: 1.0, exprs: `${note(1760, 0, 6)}+${note(3520, 0, 8, 0.25)}+${note(1760, 0.13, 5)}+${note(3520, 0.13, 7, 0.25)}` },

  // ── Vui nhộn
  { id: 'boing', label: 'Boing', group: 'Vui nhộn', dur: 0.8, exprs: `sin(2*PI*180*t+14*sin(2*PI*11*t)*exp(-4*t))*exp(-3.5*t)*min(1,t*400)` },
  { id: 'slide-up', label: 'Huýt sáo lên', group: 'Vui nhộn', dur: 0.8, exprs: `${sweep(500, 1600, 0.8)}*sqrt(sin(PI*t/0.8))*0.8` },
  { id: 'slide-down', label: 'Huýt sáo xuống', group: 'Vui nhộn', dur: 0.8, exprs: `${sweep(1600, 450, 0.8)}*sqrt(sin(PI*t/0.8))*0.8` },
  { id: 'spring', label: 'Lò xo', group: 'Vui nhộn', dur: 0.6, exprs: `sin(2*PI*(400+300*sin(2*PI*18*t))*t)*exp(-5*t)*min(1,t*300)` },
  { id: 'cartoon-run', label: 'Chạy (hoạt hình)', group: 'Vui nhộn', dur: 0.8, exprs: `0.5*sin(2*PI*700*t+6*sin(2*PI*16*t))*min(1,t*50)*min(1,(0.8-t)*20)` },
  { id: 'slip', label: 'Trượt ngã', group: 'Vui nhộn', dur: 0.6, exprs: `0.6*${sweep(1500, 300, 0.4)}*lt(t,0.4)+gte(t,0.42)*sin(2*PI*90*(t-0.42))*exp(-14*(t-0.42))` },
  { id: 'kiss', label: 'Hôn gió', group: 'Vui nhộn', dur: 0.35, exprs: `0.6*${N(0)}*exp(-80*t)+0.6*gte(t,0.03)*sin(2*PI*(900*(t-0.03)+2400*(t-0.03)*(t-0.03)))*exp(-12*(t-0.03))`, filters: ['highpass=f=300'] },
  { id: 'quack', label: 'Vịt kêu', group: 'Vui nhộn', dur: 0.5, exprs: `0.5*sgn(sin(2*PI*(380*t-150*t*t)))*(between(t,0,0.18)+between(t,0.26,0.46))`, filters: ['bandpass=f=1100:width_type=q:width=1.5'] },
  { id: 'drum-roll', label: 'Trống dồn', group: 'Vui nhộn', dur: 2.0, exprs: `${N(0)}*exp(-mod(t,0.045)*80)*(0.35+0.65*t/2)*lt(t,1.75)+gte(t,1.75)*(${N(1)}*exp(-(t-1.75)*9)+sin(2*PI*55*(t-1.75))*exp(-(t-1.75)*10))`, filters: ['lowpass=f=3500'] },
  { id: 'rimshot', label: 'Ba dum tss', group: 'Vui nhộn', dur: 1.6, exprs: `sin(2*PI*(55*t+5*(1-exp(-25*t))))*exp(-10*t)+gte(t,0.22)*(0.5*${N(0)}+0.3*sin(2*PI*190*(t-0.22)))*exp(-18*(t-0.22))+gte(t,0.48)*0.45*${N(1)}*exp(-3.5*(t-0.48))` },
  { id: 'jump', label: 'Nhảy lên', group: 'Vui nhộn', dur: 0.2, exprs: `0.4*sgn(sin(2*PI*(300*t+2000*t*t)))*(1-t/0.2)`, filters: ['lowpass=f=5000'] },

  // ── Game 8-bit
  { id: 'powerup', label: 'Tăng sức mạnh', group: 'Game 8-bit', dur: 0.7, exprs: `0.3*sgn(sin(2*PI*(400*t+3200*pow(mod(t,0.125),2))))*(1-t/0.7)*min(1,t*200)`, filters: ['lowpass=f=6000'] },
  { id: 'laser', label: 'Bắn laser', group: 'Game 8-bit', dur: 0.3, exprs: `0.35*sgn(sin(2*PI*(1500*t-2167*t*t)))*(1-t/0.3)`, filters: ['lowpass=f=7000'] },
  { id: 'explode-8bit', label: 'Nổ 8-bit', group: 'Game 8-bit', dur: 1.0, exprs: `${N(0)}*exp(-4*t)`, filters: ['acrusher=bits=5:samples=12:mix=1:mode=lin', 'lowpass=f=3000'] },
  { id: 'game-over', label: 'Thua cuộc', group: 'Game 8-bit', dur: 1.4, exprs: `0.3*(${sq(494, 0, 0.18)}+${sq(440, 0.2, 0.38)}+${sq(392, 0.4, 0.58)}+sgn(sin(2*PI*330*t))*gte(t,0.6)*exp(-2.5*(t-0.6)))`, filters: ['lowpass=f=4000'] },
  { id: 'win-8bit', label: 'Chiến thắng', group: 'Game 8-bit', dur: 1.1, exprs: `0.3*(${sq(523, 0, 0.12)}+${sq(523, 0.15, 0.27)}+${sq(523, 0.3, 0.42)}+sgn(sin(2*PI*698*t))*gte(t,0.45)*exp(-3*(t-0.45)))`, filters: ['lowpass=f=5000'] },
  { id: 'select-8bit', label: 'Chọn (8-bit)', group: 'Game 8-bit', dur: 0.12, exprs: `0.35*(${sq(880, 0, 0.05)}+${sq(1320, 0.05, 0.12)})`, filters: ['lowpass=f=6000'] },

  // ── Đời thường
  { id: 'shutter', label: 'Chụp ảnh', group: 'Đời thường', dur: 0.3, exprs: `${N(0)}*(exp(-t*120)+gte(t,0.09)*exp(-(t-0.09)*90)*0.8)`, filters: ['highpass=f=800', 'lowpass=f=9000'] },
  { id: 'heartbeat', label: 'Nhịp tim', group: 'Đời thường', dur: 1.2, exprs: `sin(2*PI*55*t)*(exp(-18*t)*min(1,t*300)+0.75*gte(t,0.25)*exp(-18*(t-0.25)))`, filters: ['lowpass=f=200'] },
  { id: 'ticktock', label: 'Tích tắc', group: 'Đời thường', dur: 2.0, exprs: `sin(2*PI*if(lt(mod(t,1),0.5),3200,2100)*t)*exp(-mod(t,0.5)*90)*0.7` },
  { id: 'knock', label: 'Gõ cửa', group: 'Đời thường', dur: 0.7, exprs: `(${N(0)}*0.6+sin(2*PI*140*t))*exp(-mod(t,0.2)*45)*lt(t,0.58)`, filters: ['lowpass=f=900'] },
  { id: 'footsteps', label: 'Bước chân', group: 'Đời thường', dur: 2.0, exprs: `(${N(0)}*0.7+0.5*sin(2*PI*80*t))*exp(-mod(t,0.48)*30)*(0.7+0.3*sin(t*13))`, filters: ['lowpass=f=700', 'highpass=f=40'] },
  { id: 'phone-ring', label: 'Chuông điện thoại', group: 'Đời thường', dur: 2.2, exprs: `0.5*sin(2*PI*if(lt(mod(t,0.06),0.03),1300,1600)*t)*(between(t,0,0.9)+between(t,1.2,2.1))`, filters: ['lowpass=f=5000'] },
  { id: 'water-drop', label: 'Giọt nước', group: 'Đời thường', dur: 0.25, exprs: `sin(2*PI*(500*t+5000*t*t))*exp(-25*t)*min(1,t*800)` },
  { id: 'wind', label: 'Gió thổi', group: 'Đời thường', dur: 3.0, exprs: `${N(0)}*(0.55+0.45*sin(2*PI*0.4*t+1))*min(1,t/0.6)*min(1,(3-t)/0.8)`, filters: ['lowpass=f=500', 'highpass=f=80'] },
  { id: 'alarm', label: 'Báo thức', group: 'Đời thường', dur: 1.3, exprs: `0.35*sgn(sin(2*PI*1000*t))*gt(sin(2*PI*8*t),0)*(between(t,0,0.5)+between(t,0.7,1.2))`, filters: ['lowpass=f=4500'] },
  { id: 'pen', label: 'Viết bút', group: 'Đời thường', dur: 1.2, exprs: `${N(0)}*(0.25+0.75*pow(sin(2*PI*2.6*t),2))*min(1,t*20)*min(1,(1.2-t)*20)`, filters: ['bandpass=f=3200:width_type=q:width=0.8'] },
  { id: 'paper', label: 'Vò giấy', group: 'Đời thường', dur: 0.8, exprs: `${N(0)}*pow(random(2),7)*min(1,t/0.05)*min(1,(0.8-t)/0.2)`, filters: ['highpass=f=1200', 'lowpass=f=9000'] },
  { id: 'applause', label: 'Vỗ tay', group: 'Đời thường', dur: 3.0, exprs: `${N(0)}*pow(random(2),6)*min(1,t/0.3)*min(1,(3-t)/1)|${N(1)}*pow(random(3),6)*min(1,t/0.3)*min(1,(3-t)/1)`, filters: ['highpass=f=700', 'lowpass=f=6500'] },
]

const BY_ID = new Map(SFX.map((s) => [s.id, s]))
export const sfxDef = (id: string): SfxDef | undefined => BY_ID.get(id)
export const SFX_GROUPS: SfxGroup[] = ['Chuyển cảnh', 'Nút & giao diện', 'Nhấn mạnh', 'Vui nhộn', 'Game 8-bit', 'Đời thường']

/** Đồ thị lọc FFmpeg (dùng với -filter_complex, không cần file vào) → nhãn [out] stereo 48 kHz */
export function sfxGraph(s: SfxDef): string {
  const stereo = s.exprs.includes('|')
  const src = `aevalsrc=exprs='${s.exprs}':s=48000:d=${s.dur}${stereo ? ':c=stereo' : ''}`
  return [src, ...(s.filters ?? []), 'aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo'].join(',') + '[out]'
}

/** Tên file cache của SFX dựng sẵn */
export const sfxFileName = (id: string): string => `${id}-v${SFX_VERSION}.wav`

/** Kho SFX tải trong app (cửa sổ thư viện dùng chung với nhạc) */
export const SFX_SOURCES = [
  {
    id: 'pixabay-sfx',
    name: 'Pixabay Sound Effects',
    url: 'https://pixabay.com/sound-effects/',
    license: 'Pixabay Content License — miễn phí, dùng thương mại, không cần ghi nguồn',
    hint: 'Hàng chục nghìn SFX miễn phí. Bấm Download ở hiệu ứng muốn dùng → tự vào "SFX của tôi" và dự án.',
  },
]

/**
 * Mốc tự gắn SFX (µs):
 *  - 'cuts': chỗ chuyển cảnh trên track chính (clip có hiệu ứng chuyển cảnh; onlyTransitions=false → mọi điểm cắt)
 *  - 'stickers': lúc sticker/ảnh trang trí xuất hiện
 */
export function sfxCuePoints(p: Project, kind: 'cuts' | 'stickers', onlyTransitions = true): number[] {
  const out = new Set<number>()
  for (const t of p.tracks) {
    if (kind === 'cuts' && t.type === 'video' && t.role === 'main') {
      for (const c of t.clips) {
        if (!c.enabled || c.start <= 0) continue
        if (c.type !== 'video' && c.type !== 'image') continue
        if (onlyTransitions && (!c.transitionIn || c.transitionIn.type === 'none')) continue
        out.add(c.start)
      }
    }
    if (kind === 'stickers' && t.role === 'sticker') for (const c of t.clips) if (c.enabled) out.add(c.start)
  }
  return [...out].sort((a, b) => a - b)
}

// ───────── (0.9.3) RẢI SFX TỰ ĐỘNG cho sinh động ─────────

export type SfxLevel = 'light' | 'normal' | 'lively'
export const SFX_LEVEL_LABEL: Record<SfxLevel, string> = { light: 'Nhẹ', normal: 'Vừa', lively: 'Sôi động' }

export interface SfxCue {
  /** id SFX dựng sẵn */
  id: string
  /** lúc bắt đầu đặt clip (µs) — whoosh lùi sớm nửa tiếng để "vút" trùng điểm cắt, riser kết thúc đúng điểm */
  at: number
  /** mốc sự kiện (điểm cắt / chữ hiện) */
  anchor: number
  volume: number
  why: string
}

/** tiếng chuyển cảnh theo kiểu chuyển cảnh (zoom → zoom vèo, glitch → glitch, trượt / quét → vuốt…) */
function cutSoundFor(tr: string | undefined): string | null {
  if (!tr || tr === 'none') return null
  if (tr.startsWith('zoom') || tr === 'pop-in') return 'zoom'
  if (tr === 'glitch' || tr === 'shake') return 'glitch'
  if (tr.startsWith('flash') || tr === 'burn') return 'shutter'
  if (tr.startsWith('whip') || tr.startsWith('push')) return 'swoosh'
  if (tr.startsWith('slide') || tr.startsWith('wipe')) return 'swipe'
  if (tr.startsWith('spin') || tr === 'twirl') return 'whoosh-double'
  return null
}

const CUT_ROT = ['whoosh', 'swipe', 'whoosh-double', 'swoosh', 'zoom']
const TEXT_ROT = ['pop', 'bubble', 'swoosh', 'tap', 'pop']
const STICKER_ROT = ['pop', 'boing', 'sparkle', 'bubble']
/** tiếng "vút" — đặt sao cho giữa tiếng trùng điểm cắt */
const CENTERED = new Set(['whoosh', 'swoosh', 'whoosh-double', 'swipe', 'zoom', 'glitch'])

/**
 * Kế hoạch rải SFX cho cả dự án: chuyển cảnh trên track chính (tiếng hợp kiểu chuyển cảnh, xoay vòng nhiều tiếng
 * khác nhau cho đỡ nhàm), chữ / tít hiện ra (pop, bubble…), sticker; mức «Sôi động» thêm riser dâng lên cao trào +
 * tiếng nện ở điểm cắt cao trào. Các tiếng cách nhau ≥ 0,3 s, bỏ chỗ đã có SFX sẵn → bấm lại không bị chồng.
 */
export function planLivelySfx(p: Project, level: SfxLevel): SfxCue[] {
  const mult = level === 'light' ? 0.8 : level === 'lively' ? 1.15 : 1
  const cand: (SfxCue & { prio: number })[] = []
  const push = (id: string, anchor: number, volume: number, why: string, prio: number): void => {
    const def = sfxDef(id)
    if (!def) return
    const d = Math.round(def.dur * 1e6)
    const at = ENDS_AT.has(id) ? anchor - d : CENTERED.has(id) ? anchor - Math.round(d / 2) : anchor
    if (at < 0) return
    cand.push({ id, at, anchor, volume: Math.round(Math.min(1.4, volume * mult) * 100) / 100, why, prio })
  }
  let end = 0
  for (const t of p.tracks) for (const c of t.clips) end = Math.max(end, c.start + c.duration)

  // 1) điểm cắt trên track chính
  const main = p.tracks.find((t) => t.type === 'video' && t.role === 'main')
  const cuts = (main?.clips ?? []).filter((c) => c.enabled && c.start > 0 && (c.type === 'video' || c.type === 'image')).sort((a, b) => a.start - b.start)
  cuts.forEach((c, i) => {
    const tr = c.type === 'video' || c.type === 'image' ? c.transitionIn?.type : undefined
    const matched = cutSoundFor(tr)
    // Nhẹ: chỗ có chuyển cảnh + cách 1 điểm cắt thường; Vừa / Sôi động: mọi điểm cắt
    if (level === 'light' && !matched && i % 2 === 1) return
    push(matched ?? CUT_ROT[i % CUT_ROT.length], c.start, matched ? 0.6 : 0.5, 'chuyển cảnh', 3)
  })

  // 2) chữ / tít hiện ra (không tính phụ đề chạy theo lời)
  const texts = p.tracks
    .filter((t) => t.type === 'text')
    .flatMap((t) => t.clips)
    .filter((c) => c.type === 'text' && c.enabled && c.kind !== 'subtitle' && (level !== 'light' || c.kind === 'title'))
    .map((c) => c.start)
    .sort((a, b) => a - b)
  const textAt = [...new Set(texts)]
  textAt.forEach((t, i) => push(TEXT_ROT[i % TEXT_ROT.length], t, 0.55, 'chữ hiện', 2))

  // 3) sticker
  const stickers = p.tracks.filter((t) => t.role === 'sticker').flatMap((t) => t.clips.filter((c) => c.enabled).map((c) => c.start))
  ;[...new Set(stickers)].sort((a, b) => a - b).forEach((t, i) => push(STICKER_ROT[i % STICKER_ROT.length], t, 0.6, 'sticker', 2))

  // 4) Sôi động: riser dâng tới điểm cắt cao trào (điểm cắt cuối trong 40% cuối video) + tiếng nện
  if (level === 'lively' && end >= 8e6) {
    const peak = [...cuts].reverse().find((c) => c.start >= end * 0.6 && c.start <= end - 1e6)
    if (peak) {
      push('riser-short', peak.start, 0.45, 'dâng lên cao trào', 4)
      push('hit', peak.start, 0.6, 'nện ở cao trào', 4)
    }
  }

  // SFX đã có sẵn trên timeline → không đặt chồng lên
  const existing = p.tracks
    .filter((t) => t.type === 'audio' && t.role === 'sfx')
    .flatMap((t) => t.clips.map((c) => [c.start, c.start + c.duration] as const))
  // có SFX bắt đầu ngay quanh mốc (whoosh lùi sớm ≤ 0,4 s) hoặc kết thúc đúng mốc (riser)
  const busy = (x: number): boolean => existing.some(([a, b]) => (x - a > -150_000 && x - a < 400_000) || Math.abs(b - x) < 100_000)
  const out: SfxCue[] = []
  const taken: number[] = []
  for (const c of [...cand].sort((a, b) => b.prio - a.prio || a.anchor - b.anchor)) {
    if (busy(c.anchor)) continue
    // cùng mốc riser + nện cao trào thì đặt cả hai; còn lại cách nhau ≥ 0,3 s
    const near = taken.some((t) => Math.abs(t - c.anchor) < 300_000)
    if (near && !(c.why.includes('cao trào') && out.some((o) => o.anchor === c.anchor && o.why.includes('cao trào')))) continue
    taken.push(c.anchor)
    const { prio: _p, ...cue } = c
    void _p
    out.push(cue)
  }
  return out.sort((a, b) => a.at - b.at)
}

const ENDS_AT = new Set(['riser', 'riser-short'])
