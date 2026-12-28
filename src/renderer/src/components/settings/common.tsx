/** Phần dùng chung của các trang Cài đặt: bản nháp, ô API key, khối có tiêu đề theo mục lục (ẩn khi không khớp ô tìm) */
import type { ReactNode } from 'react'
import type { AppInfo } from '@shared/ipc'
import type { AppSettings, PublicSettings, SecretName } from '@shared/schema/settings'
import { blockTitle, type SettingsBlockId } from '@shared/settings-index'
import { Section } from '../ui'

export type Edit = (fn: (x: AppSettings) => void) => void

/** Mọi trang nhận cùng một bản nháp; bấm Lưu ở chân hộp thoại mới ghi */
export interface SettingsCtx {
  s: PublicSettings
  info: AppInfo | null
  edit: Edit
  secrets: Partial<Record<SecretName, string | null>>
  setSecret(n: SecretName, v: string | null): void
  /** khối này có hiện không (theo mục đang mở / ô tìm) */
  show(id: SettingsBlockId): boolean
}

export function Block({ id, ctx, right, children }: { id: SettingsBlockId; ctx: SettingsCtx; right?: ReactNode; children: ReactNode }) {
  if (!ctx.show(id)) return null
  return (
    <Section title={blockTitle(id)} right={right}>
      {children}
    </Section>
  )
}

export function SecretInput({ name, ctx, placeholder }: { name: SecretName; ctx: SettingsCtx; placeholder?: string }) {
  const has = ctx.s.secrets[name]
  const value = ctx.secrets[name]
  return (
    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
      <input
        className="input"
        type="password"
        autoComplete="off"
        placeholder={has && value === undefined ? '•••••• (đã lưu)' : placeholder ?? 'Dán khoá API vào đây'}
        value={value ?? ''}
        onChange={(e) => ctx.setSecret(name, e.target.value)}
      />
      {has && (
        <button className="btn sm ghost" onClick={() => ctx.setSecret(name, null)} title="Xoá khoá đã lưu">
          Xoá
        </button>
      )}
    </div>
  )
}

export const fmtBytes = (n: number): string => (n >= 1e9 ? `${(n / 2 ** 30).toFixed(1)} GB` : `${(n / 2 ** 20).toFixed(n > 1e8 ? 0 : 1)} MB`)
