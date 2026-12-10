/**
 * CẢNH MỞ ĐẦU (Mẫu nhanh 0.9) — «AI chọn» (Claude xem từng clip, chọn khoảnh khắc khớp lời hook) hoặc «Tôi chọn»:
 * lưới ảnh nhỏ các file trong thư mục source, bấm một clip làm cảnh mở đầu (tuỳ chọn giây bắt đầu).
 */
import { Film, Image as ImageIcon, Sparkles, Check } from 'lucide-react'
import type { SourceScan } from '@shared/control'
import { isDesktop } from '../../api'
import { usePathThumb } from '../../lib/media'
import { Segmented } from '../ui'

export interface HookChoice {
  mode: 'auto' | 'file'
  path: string | null
  from: number | null
}

const MAX_TILES = 60

/** nối thư mục + tên tương đối (giữ kiểu dấu gạch của hệ điều hành) */
export const joinSource = (folder: string, name: string): string => {
  const sep = folder.includes('\\') && !folder.includes('/') ? '\\' : '/'
  return `${folder.replace(/[\\/]+$/, '')}${sep}${name}`
}

function Tile({ path, file, on, onPick }: { path: string; file: SourceScan['files'][number]; on: boolean; onPick(): void }) {
  const url = usePathThumb(path, file.kind)
  return (
    <button className={`hook-tile ${on ? 'on' : ''}`} title={file.name} onClick={onPick} aria-pressed={on}>
      {url ? <img src={url} alt="" loading="lazy" draggable={false} /> : <span className="hook-tile-ph">{file.kind === 'image' ? <ImageIcon size={18} /> : <Film size={18} />}</span>}
      <span className="hook-tile-name">{file.name.split(/[\\/]/).pop()}</span>
      {file.durationSec ? <span className="hook-tile-dur">{Math.round(file.durationSec)}s</span> : null}
      {on && (
        <span className="hook-tile-check">
          <Check size={12} />
        </span>
      )}
    </button>
  )
}

export function HookPicker({ value, onChange, sources, hasClaude }: { value: HookChoice; onChange(v: HookChoice): void; sources: { folder: string; files: SourceScan['files'] }[]; hasClaude: boolean }) {
  const tiles = sources.flatMap((s) => s.files.filter((f) => f.kind !== 'audio').map((f) => ({ path: joinSource(s.folder, f.name), file: f }))).slice(0, MAX_TILES)
  const picked = tiles.find((t) => t.path === value.path)
  return (
    <div className="hook-pick">
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span className="hint" style={{ margin: 0 }}>Cảnh mở đầu</span>
        <Segmented<HookChoice['mode']>
          value={value.mode}
          onChange={(m) => onChange({ ...value, mode: m })}
          options={[
            { value: 'auto', label: 'AI chọn' },
            { value: 'file', label: 'Tôi chọn' },
          ]}
        />
        {value.mode === 'file' && picked?.file.kind === 'video' && (
          <>
            <span className="hint" style={{ margin: 0 }}>bắt đầu từ</span>
            <input
              className="input"
              type="number"
              min={0}
              step={0.5}
              max={picked.file.durationSec ?? undefined}
              style={{ width: 64 }}
              value={value.from ?? ''}
              placeholder="tự"
              aria-label="Giây bắt đầu của cảnh mở đầu"
              onChange={(e) => onChange({ ...value, from: e.target.value === '' ? null : Math.max(0, Number(e.target.value) || 0) })}
            />
            <span className="hint" style={{ margin: 0 }}>giây</span>
          </>
        )}
      </div>
      {value.mode === 'auto' ? (
        <div className="hint">
          <Sparkles size={11} />{' '}
          {hasClaude ? 'Claude xem từng clip, chọn khoảnh khắc khớp đúng lời hook cho bản 1; các bản sau tự mở đầu bằng cảnh khác.' : 'Chưa kết nối Claude → chọn khoảnh khắc chuyển động mạnh nhất.'}
        </div>
      ) : !tiles.length ? (
        <div className="hint">{isDesktop ? 'Chọn thư mục source ở bước 1 để hiện các clip.' : 'Bản web: chưa đọc được thư mục.'}</div>
      ) : (
        <>
          <div className="hook-grid" role="listbox" aria-label="Chọn clip mở đầu">
            {tiles.map((t) => (
              <Tile key={t.path} path={t.path} file={t.file} on={t.path === value.path} onPick={() => onChange({ mode: 'file', path: t.path, from: t.path === value.path ? value.from : null })} />
            ))}
          </div>
          <div className="hint">{picked ? `Mở đầu mọi bản bằng «${picked.file.name}»${value.from !== null ? ` từ giây ${value.from}` : ' (app chọn đoạn đẹp nhất trong clip)'}.` : 'Bấm một clip để làm cảnh mở đầu.'}</div>
        </>
      )}
    </div>
  )
}
