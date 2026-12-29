/** (0.17) KHUNG APP: một màn ra lệnh, hộp Cài đặt, hộp Điện thoại và lời nhắn. Timeline cùng các công cụ cũ đã bỏ, việc dựng làm trong CapCut */
import { useEffect, useState } from 'react'
import { api, cleanError } from './api'
import { PhoneDialog } from './components/command/PhoneDialog'
import { Glass } from './components/Glass'
import { Home } from './components/home/Home'
import { TopBar } from './components/home/TopBar'
import { SettingsDialog } from './components/settings/SettingsDialog'
import { wearAccent } from './lib/accent'
import { watchUpdates } from './lib/update'
import { editor, useEditor } from './store/editor'
import { watchJobs } from './store/jobs'

/** dự án nhận từ Claude, từ dòng lệnh hay bấm đúp file: đưa thẳng sang CapCut */
async function toCapcut(file: string): Promise<void> {
  editor().notify('Đang đưa dự án sang CapCut…')
  try {
    const r = await api.render.capcut({ file })
    editor().notify(`Đã tạo dự án «${r.name}» trong CapCut.`, 'success')
  } catch (e) {
    editor().notify(cleanError(e), 'error')
  }
}

/** lệnh kiểm tra tự động khi đóng gói (`--smoke-test`, scripts/): thử cập nhật mà không cần người bấm */
async function smoke(a: string): Promise<string> {
  if (a === 'update') {
    await api.update.check().catch(() => undefined)
    const t0 = Date.now()
    const done = (): boolean => {
      const st = editor().update
      return Boolean(st && (['latest', 'error', 'disabled', 'downloaded'].includes(st.state) || (st.state === 'available' && !st.autoInstall)))
    }
    while (Date.now() - t0 < 120_000 && !done()) await new Promise((r) => setTimeout(r, 500))
    const st = editor().update
    return JSON.stringify({ state: st?.state, current: st?.current, version: st?.version, autoInstall: st?.autoInstall, percent: st?.percent, message: st?.message, notes: st?.notes })
  }
  if (a === 'update:install') {
    await api.update.install()
    // Mac: Squirrel chép bản mới xong mới thoát app → chờ (app sẽ tự thoát giữa chừng)
    await new Promise((r) => setTimeout(r, 90_000))
    return 'quá 90 giây mà app chưa khởi động lại'
  }
  return `không có lệnh «${a}»`
}

function Toast() {
  const toast = useEditor((s) => s.toast)
  return toast ? (
    <div className={`toast ${toast.kind}`} role={toast.kind === 'error' ? 'alert' : 'status'}>
      {toast.text}
    </div>
  ) : null
}

export function App() {
  const dialog = useEditor((s) => s.dialog)
  const [platform, setPlatform] = useState('')
  useEffect(() => {
    void api.app.info().then((x) => setPlatform(x.platform))
    void api.settings.get().then((x) => wearAccent(x.look?.accent))
    ;(window as unknown as { __aiesSmokeAction?: typeof smoke }).__aiesSmokeAction = smoke
    const off = [api.app.onOpenProject((f) => void toCapcut(f)), watchJobs(), watchUpdates()]
    api.app.ready()
    return () => off.forEach((f) => f())
  }, [])
  return (
    <div className="app">
      <Glass />
      <TopBar platform={platform} />
      <Home platform={platform} />
      {dialog === 'settings' && <SettingsDialog />}
      {dialog === 'phone' && <PhoneDialog onClose={() => editor().set('dialog', null)} />}
      <Toast />
    </div>
  )
}
