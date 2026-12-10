/** Hộp «Dựng video AI» (0.9): hiện đúng tab đang chọn — xem AiTabs.tsx */
import { useEditor } from '../../store/editor'
import { AutoEditDialog } from '../AutoEditDialog'
import { SampleStudio } from '../sample/SampleStudio'
import { WriteTab } from './AiTabs'

export function AiHub() {
  const tab = useEditor((s) => s.aiTab)
  if (tab === 'sample') return <SampleStudio />
  if (tab === 'write') return <WriteTab />
  // 'quick' (Mẫu nhanh) và 'folder' cùng nằm trong AutoEditDialog (đang dựng thư mục thì vẫn giữ màn tiến độ)
  return <AutoEditDialog />
}
