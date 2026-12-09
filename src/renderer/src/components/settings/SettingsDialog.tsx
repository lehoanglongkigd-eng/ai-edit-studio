/**
 * Hộp Cài đặt kiểu CapCut: cột trái 5 mục (Cài đặt AI · Giọng đọc · Nguồn media & nhạc · Hiệu năng · Chung) + ô «Tìm cài đặt…»,
 * bên phải cuộn riêng. Một bản nháp chung cho mọi mục — bấm Lưu mới ghi; mục có thay đổi chưa lưu hiện chấm.
 */
import { Clapperboard, Gauge, KeyRound, Mic, Save, Search, Settings2, SlidersHorizontal, Sparkles, X } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { AppInfo } from '@shared/ipc'
import type { AppSettings, PublicSettings, SecretName } from '@shared/schema/settings'
import { autosaveMs, blocksOf, dirtyTabs, searchSettings, SETTINGS_BLOCKS, SETTINGS_TABS, type SettingsBlockId, type SettingsTab } from '@shared/settings-index'
import { api, cleanError } from '../../api'
import { editor, useEditor } from '../../store/editor'
import { Modal } from '../ui'
import { AiPage } from './AiPage'
import type { SettingsCtx } from './common'
import { GeneralPage } from './GeneralPage'
import { MediaPage } from './MediaPage'
import { PerformancePage } from './PerformancePage'
import { VoicePage } from './VoicePage'

const ICON: Record<SettingsTab, ReactNode> = {
  ai: <Sparkles size={14} />,
  voice: <Mic size={14} />,
  media: <Clapperboard size={14} />,
  performance: <Gauge size={14} />,
  general: <SlidersHorizontal size={14} />,
}
const PAGE: Record<SettingsTab, (p: { ctx: SettingsCtx }) => ReactNode> = { ai: AiPage, voice: VoicePage, media: MediaPage, performance: PerformancePage, general: GeneralPage }

/** mở lại hộp Cài đặt thì về mục lần trước */
let lastTab: SettingsTab = 'ai'

export function SettingsDialog() {
  const want = useEditor((st) => st.settingsTab)
  const [s, setS] = useState<PublicSettings | null>(null)
  const [saved, setSaved] = useState<PublicSettings | null>(null)
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [secrets, setSecrets] = useState<Partial<Record<SecretName, string | null>>>({})
  const [tab, setTabState] = useState<SettingsTab>(want ?? lastTab)
  const [query, setQuery] = useState('')
  const setTab = (t: SettingsTab): void => {
    lastTab = t
    setTabState(t)
    setQuery('')
  }
  useEffect(() => {
    void api.settings.get().then((r) => {
      setS(r)
      setSaved(r)
    })
    void api.app.info().then(setInfo)
  }, [])
  // mở thẳng một mục từ chỗ khác (vd «Mở Cài đặt → Giọng đọc») khi hộp đang mở
  useEffect(() => {
    if (want) setTab(want)
  }, [want])
  const hits = useMemo(() => searchSettings(query), [query])
  const dirty = useMemo(() => (s && saved ? dirtyTabs(saved, s, secrets) : new Set<SettingsTab>()), [s, saved, secrets])
  if (!s) return null

  const close = (): void => {
    editor().set('settingsTab', null)
    editor().set('dialog', null)
  }
  // cập nhật theo trạng thái MỚI NHẤT (an toàn cho cả lời gọi bất đồng bộ, vd tự điền whisper.cpp)
  const edit = (fn: (x: AppSettings) => void): void =>
    setS((cur) => {
      if (!cur) return cur
      const next = JSON.parse(JSON.stringify(cur)) as PublicSettings
      fn(next)
      return next
    })
  const setSecret = (n: SecretName, v: string | null): void => setSecrets((cur) => ({ ...cur, [n]: v }))
  const save = async (): Promise<void> => {
    try {
      const { secrets: _has, ...settings } = s
      void _has
      const changed = Object.fromEntries(Object.entries(secrets).filter(([, v]) => v === null || (typeof v === 'string' && v.trim()))) as Partial<Record<SecretName, string | null>>
      const r = await api.settings.update({ settings, secrets: changed })
      setS(r)
      setSaved(r)
      setSecrets({})
      editor().set('proxyMode', r.preview?.proxy ?? 'auto')
      editor().set('autosaveMs', autosaveMs(r.general?.autosaveSec))
      editor().notify('Đã lưu cài đặt', 'success')
      close()
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    }
  }

  const ctxFor = (show: (id: SettingsBlockId) => boolean): SettingsCtx => ({ s, info, edit, secrets, setSecret, show })
  const count = (t: SettingsTab): number => (hits ? blocksOf(t).filter((b) => hits.has(b.id)).length : 0)
  const Page = PAGE[tab]

  return (
    <Modal
      title="Cài đặt"
      icon={<Settings2 size={16} color="var(--accent)" />}
      onClose={close}
      width={940}
      footer={
        <>
          {dirty.size > 0 && <span className="hint settings-unsaved">Có thay đổi chưa lưu ở {[...dirty].map((t) => SETTINGS_TABS.find((x) => x.id === t)?.label).join(', ')}</span>}
          <button className="btn" onClick={close}>
            Huỷ
          </button>
          <button className="btn primary" onClick={() => void save()}>
            <Save size={14} /> Lưu
          </button>
        </>
      }
    >
      <div className="settings-layout">
        <nav className="settings-nav">
          <div className="settings-search">
            <Search size={13} />
            <input className="input" placeholder="Tìm cài đặt…" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
            {query && (
              <button className="icon-btn" title="Xoá ô tìm" onClick={() => setQuery('')}>
                <X size={12} />
              </button>
            )}
          </div>
          {SETTINGS_TABS.map((t) => {
            const n = count(t.id)
            return (
              <button key={t.id} className={`settings-tab${!hits && tab === t.id ? ' on' : ''}${hits && !n ? ' off' : ''}`} title={t.hint} onClick={() => setTab(t.id)}>
                {ICON[t.id]}
                <span>{t.label}</span>
                {hits ? n > 0 && <em>{n}</em> : dirty.has(t.id) && <i className="settings-dot" title="Có thay đổi chưa lưu" />}
              </button>
            )
          })}
          <div className="settings-note">
            <KeyRound size={11} /> API key được mã hoá bằng kho khoá của hệ điều hành (Keychain / DPAPI), chỉ dùng trong app. Không cấu hình gì app vẫn dựng được.
          </div>
        </nav>
        <div className="settings-pane">
          {hits ? (
            hits.size ? (
              SETTINGS_TABS.filter((t) => count(t.id) > 0).map((t) => {
                const P = PAGE[t.id]
                return (
                  <div key={t.id} className="settings-group">
                    <button className="settings-group-title" onClick={() => setTab(t.id)} title="Mở cả mục này">
                      {ICON[t.id]} {t.label}
                    </button>
                    <P ctx={ctxFor((id) => hits.has(id))} />
                  </div>
                )
              })
            ) : (
              <div className="hint settings-empty">Không thấy cài đặt nào khớp «{query}». Thử: giọng, whisper, nhạc, proxy, cache, cập nhật…</div>
            )
          ) : (
            <Page ctx={ctxFor((id) => SETTINGS_BLOCKS.some((b) => b.id === id && b.tab === tab))} />
          )}
        </div>
      </div>
    </Modal>
  )
}
