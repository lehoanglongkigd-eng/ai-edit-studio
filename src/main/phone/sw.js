/* (0.18) chạy ngầm trên điện thoại (chỉ có khi trang mở bằng https): nhận báo từ máy tính, và giữ sẵn khung trang để máy tính tắt thì vẫn mở ra được */
'use strict'
/** đổi theo từng bản của app: bản mới thì bỏ hết những gì bản cũ đã giữ */
const BOX = 'cukcuk-__PAGE__'
const KEEP = __KEEP__

self.addEventListener('install', (e) => {
  self.skipWaiting()
  // trình duyệt còn nhớ hình, phông của bản cũ: lấy mới hẳn từ máy tính
  e.waitUntil(caches.open(BOX).then((box) => box.addAll(['/', ...KEEP].map((x) => new Request(x, { cache: 'reload' })))).catch(() => undefined))
})
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((all) => Promise.all(all.filter((x) => x !== BOX).map((x) => caches.delete(x)))).then(() => self.clients.claim()))
})

/** trang: luôn lấy bản mới trên máy tính; máy tính không trả lời thì mở bản đang giữ, trong đó có lời hướng dẫn nối lại */
async function page(q) {
  const box = await caches.open(BOX)
  const old = () => box.match('/')
  const fresh = fetch(q).then(
    // máy tính bật mà CUKCUK chưa mở thì Tailscale trả lời thay bằng một trang lỗi
    async (r) => {
      if (!r.ok) return (await old()) || r
      void box.put('/', r.clone())
      return r
    },
    async (e) => {
      const x = await old()
      if (x) return x
      throw e
    },
  )
  const late = new Promise((ok) => setTimeout(ok, 4000)).then(old)
  return (await Promise.race([fresh, late])) || fresh
}
const kept = async (q) => (await (await caches.open(BOX)).match(q)) || fetch(q)
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url)
  if (e.request.method !== 'GET' || u.origin !== self.location.origin) return
  if (u.pathname === '/') e.respondWith(page(e.request))
  else if (KEEP.includes(u.pathname)) e.respondWith(kept(e.request))
})

self.addEventListener('push', (e) => {
  let x = {}
  try {
    x = e.data.json()
  } catch {
    /* tin trống vẫn phải hiện gì đó: im lặng vài lần là iPhone cắt quyền báo */
  }
  e.waitUntil(self.registration.showNotification(x.title || 'CUKCUK', { body: x.body || 'Mở ra để xem máy tính làm tới đâu rồi.', icon: '/icon.png', tag: x.id || 'cukcuk', renotify: true, data: x.id || '' }))
})
/** chạm vào thông báo: đưa trang đang mở lên trước, chưa mở thì mở, rồi tới đúng lượt dựng đó */
self.addEventListener('notificationclick', (e) => {
  const id = e.notification.data
  e.notification.close()
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((all) => {
      if (!all.length) return self.clients.openWindow('/?j=' + encodeURIComponent(id))
      all[0].postMessage({ job: id })
      return all[0].focus()
    }),
  )
})
