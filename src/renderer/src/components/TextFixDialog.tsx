/** Sửa chữ hàng loạt: tìm & thay chính tả trong mọi phụ đề / tít / chữ, hoặc sửa từng dòng; bấm mốc giờ để nhảy tới */
import { Replace, SpellCheck } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { TextClip } from '@shared/schema/project'
import { formatClock } from '@shared/time'
import { findClip } from '@shared/timeline/ops'
import { countMatches, findPattern, replaceAllText, setClipText, textItems } from '@shared/timeline/text-fix'
import { editor, useEditor } from '../store/editor'
import { Modal, Toggle } from './ui'

const KIND: Record<TextClip['kind'], string> = { subtitle: 'Phụ đề', title: 'Tít', caption: 'Chữ', 'lower-third': 'Tên' }
const MAX_ROWS = 500

export function TextFixDialog() {
  const project = useEditor((s) => s.project)
  const apply = useEditor((s) => s.apply)
  const [find, setFind] = useState('')
  const [repl, setRepl] = useState('')
  const [matchCase, setMatchCase] = useState(false)
  const [wholeWord, setWholeWord] = useState(true)
  const o = { matchCase, wholeWord }
  const items = useMemo(() => (project ? textItems(project) : []), [project])
  const re = findPattern(find, o)
  const shown = re ? items.filter((x) => x.text.normalize('NFC').search(new RegExp(re.source, re.flags.replace('g', ''))) >= 0) : items
  const hits = project && re ? countMatches(project, find, o) : 0
  if (!project) return null
  const close = (): void => editor().set('dialog', null)
  const replaceAll = (): void => {
    let n = 0
    apply('Thay chữ hàng loạt', (d) => void (n = replaceAllText(d, find, repl, o)))
    editor().notify(n ? `Đã thay ${n} chỗ «${find.trim()}» → «${repl}»` : 'Không có chỗ nào để thay', n ? 'success' : 'info')
  }
  const jump = (id: string, start: number): void => {
    editor().setPlayhead(start)
    editor().select([id])
  }
  return (
    <Modal
      title="Sửa chữ (chính tả, phụ đề, tít)"
      icon={<SpellCheck size={16} color="var(--accent)" />}
      onClose={close}
      width={720}
      footer={
        <button className="btn" onClick={close}>
          Xong
        </button>
      }
    >
      <div className="tf-bar">
        <input className="input" autoFocus placeholder="Tìm chữ sai (VD: lồi)" value={find} onChange={(e) => setFind(e.target.value)} />
        <input className="input" placeholder="Thay bằng (VD: nồi)" value={repl} onChange={(e) => setRepl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && hits > 0 && replaceAll()} />
        <button className="btn sm primary" disabled={!hits} onClick={replaceAll} title="Thay mọi chỗ khớp trong cả video (hoàn tác được bằng ⌘Z)">
          <Replace size={12} /> Thay tất cả{hits ? ` (${hits})` : ''}
        </button>
      </div>
      <div className="tf-opts">
        <Toggle checked={wholeWord} onChange={setWholeWord} label="Nguyên từ" />
        <Toggle checked={matchCase} onChange={setMatchCase} label="Phân biệt hoa / thường" />
        <span className="hint" style={{ margin: '0 0 0 auto' }}>
          {re ? `${shown.length}/${items.length} dòng có «${find.trim()}»` : `${items.length} dòng chữ — sửa trực tiếp, bấm giờ để nhảy tới`}
        </span>
      </div>
      <div className="tf-list">
        {shown.slice(0, MAX_ROWS).map((x) => (
          <div key={x.clipId} className="tf-row">
            <button className="tf-time" title="Nhảy tới chỗ này" onClick={() => jump(x.clipId, x.start)}>
              {formatClock(x.start)}
            </button>
            <span className={`tf-kind ${x.kind}`}>{KIND[x.kind]}</span>
            <input
              className="input"
              value={x.text}
              onChange={(e) => {
                const v = e.target.value
                apply('Sửa chữ', (d) => {
                  const c = findClip(d, x.clipId)?.clip
                  if (c?.type === 'text') setClipText(c, v)
                }, { key: `${x.clipId}:text` })
              }}
            />
          </div>
        ))}
        {shown.length > MAX_ROWS && <div className="hint">… còn {shown.length - MAX_ROWS} dòng — gõ vào ô Tìm để lọc.</div>}
        {!items.length && <div className="hint">Dự án chưa có chữ nào.</div>}
      </div>
    </Modal>
  )
}
