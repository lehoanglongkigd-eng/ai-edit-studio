/** (0.16) phông, biểu tượng và (0.18) nền thép của trang điện thoại: gói sẵn trong app, điện thoại lấy thẳng từ PC nên không phải tải gì từ mạng ngoài */
import icon from './icon.png?inline'
import steel from './nen.webp?inline'
import ui400 from '../../../node_modules/@fontsource/be-vietnam-pro/files/be-vietnam-pro-latin-400-normal.woff2?inline'
import ui400vi from '../../../node_modules/@fontsource/be-vietnam-pro/files/be-vietnam-pro-vietnamese-400-normal.woff2?inline'
import ui500 from '../../../node_modules/@fontsource/be-vietnam-pro/files/be-vietnam-pro-latin-500-normal.woff2?inline'
import ui500vi from '../../../node_modules/@fontsource/be-vietnam-pro/files/be-vietnam-pro-vietnamese-500-normal.woff2?inline'
import ui600 from '../../../node_modules/@fontsource/be-vietnam-pro/files/be-vietnam-pro-latin-600-normal.woff2?inline'
import ui600vi from '../../../node_modules/@fontsource/be-vietnam-pro/files/be-vietnam-pro-vietnamese-600-normal.woff2?inline'
import ui700 from '../../../node_modules/@fontsource/be-vietnam-pro/files/be-vietnam-pro-latin-700-normal.woff2?inline'
import ui700vi from '../../../node_modules/@fontsource/be-vietnam-pro/files/be-vietnam-pro-vietnamese-700-normal.woff2?inline'
import tit from '../../../node_modules/@fontsource/montserrat/files/montserrat-latin-900-normal.woff2?inline'
import titvi from '../../../node_modules/@fontsource/montserrat/files/montserrat-vietnamese-900-normal.woff2?inline'
import ten400 from '../../../node_modules/@fontsource/lexend/files/lexend-latin-400-normal.woff2?inline'
import ten400vi from '../../../node_modules/@fontsource/lexend/files/lexend-vietnamese-400-normal.woff2?inline'
import ten500 from '../../../node_modules/@fontsource/lexend/files/lexend-latin-500-normal.woff2?inline'
import ten500vi from '../../../node_modules/@fontsource/lexend/files/lexend-vietnamese-500-normal.woff2?inline'

const file = (url: string, type: string): { type: string; body: Buffer } => ({ type, body: Buffer.from(url.slice(url.indexOf(',') + 1), 'base64') })
const font = (url: string): { type: string; body: Buffer } => file(url, 'font/woff2')

/** đường dẫn trên trang → nội dung */
export const phoneAssets: Record<string, { type: string; body: Buffer }> = {
  '/icon.png': file(icon, 'image/png'),
  '/nen.webp': file(steel, 'image/webp'),
  '/font/ui-400.woff2': font(ui400),
  '/font/ui-400-vi.woff2': font(ui400vi),
  '/font/ui-500.woff2': font(ui500),
  '/font/ui-500-vi.woff2': font(ui500vi),
  '/font/ui-600.woff2': font(ui600),
  '/font/ui-600-vi.woff2': font(ui600vi),
  '/font/ui-700.woff2': font(ui700),
  '/font/ui-700-vi.woff2': font(ui700vi),
  '/font/tit.woff2': font(tit),
  '/font/tit-vi.woff2': font(titvi),
  '/font/ten-400.woff2': font(ten400),
  '/font/ten-400-vi.woff2': font(ten400vi),
  '/font/ten-500.woff2': font(ten500),
  '/font/ten-500-vi.woff2': font(ten500vi),
}
