/**
 * 0.9 — báo đủ chi phí sau lần chạy thật: ảnh OpenAI quy ra tiền theo token, thumbnail tính cả Claude chọn khung,
 * Edit theo mẫu đo cả Claude đạo diễn / xem hình (đồng hồ chung), dòng chi phí của job Mẫu nhanh.
 */
import { describe, expect, it } from 'vitest'
import { imageUsd } from '@shared/ai-image'
import { thumbCostText } from '@shared/ipc'
import { costLine, type JobCosts } from '@shared/templates/job'
import { activeMeter, setActiveMeter, UsageMeter, withMeter } from '../src/main/brain/claude/client'
import { buildCostText } from '../src/main/sample/build-topic'

const zero: JobCosts = { claudeUsd: 0, aiScenes: 0, aiCredits: 0, aiUsd: 0, aiTokens: 0, thumbImages: 0, thumbUsd: 0, thumbTokens: 0 }

describe('tiền ảnh OpenAI theo token', () => {
  it('gpt-image-2: chữ vào 5 / ảnh vào 8 / ảnh ra 30 USD mỗi triệu token', () => {
    const u = { total_tokens: 6300, input_tokens: 1300, output_tokens: 5000, input_tokens_details: { text_tokens: 300, image_tokens: 1000 } }
    expect(imageUsd('gpt-image-2', u)).toBeCloseTo((300 * 5 + 1000 * 8 + 5000 * 30) / 1e6, 6)
    // không có chi tiết → phần vào tính như chữ
    expect(imageUsd('gpt-image-2', { input_tokens: 200, output_tokens: 1000 })).toBeCloseTo((200 * 5 + 1000 * 30) / 1e6, 6)
  })

  it('model chưa biết giá / không có token → không đoán tiền', () => {
    expect(imageUsd('flux-local', { input_tokens: 10, output_tokens: 10 })).toBeNull()
    expect(imageUsd('gpt-image-2', { total_tokens: 1500 })).toBeNull()
    expect(imageUsd('gpt-image-2', undefined)).toBeNull()
  })
})

describe('dòng chi phí', () => {
  it('job Mẫu nhanh: Claude + ảnh thumbnail + cảnh AI', () => {
    expect(costLine({ ...zero, claudeUsd: 0.113, thumbImages: 1, thumbUsd: 0.16 })).toBe('Claude ~$0.11 · ảnh thumbnail ~$0.16')
    expect(costLine({ ...zero, claudeUsd: 0.1, aiScenes: 1, aiCredits: 75 })).toBe('Claude ~$0.10 · 1 cảnh AI (75 credit)')
    expect(costLine({ ...zero, thumbImages: 1, thumbTokens: 6300 })).toBe('ảnh thumbnail 6k token')
    expect(costLine(zero)).toBe('')
  })

  it('thumbnail ở hộp Xuất: tổng + tách ảnh AI / Claude; ảnh không vẽ lại thì không ghi tiền ảnh', () => {
    expect(thumbCostText({ redrawn: true, imageUsd: 0.1595, claudeUsd: 0.012 })).toBe('~$0.172 (ảnh AI $0.160 + Claude $0.012)')
    expect(thumbCostText({ redrawn: true, imageTokens: 6300 })).toBe('ảnh AI 6k token, chưa rõ giá')
    expect(thumbCostText({ redrawn: false, claudeUsd: 0.01 })).toBe('~$0.010 (Claude $0.010)')
    expect(thumbCostText({ redrawn: false })).toBe('')
  })

  it('Edit theo mẫu: Claude viết nội dung + đạo diễn / xem hình + cảnh AI', () => {
    expect(buildCostText({ topicUsd: 0.04, directorUsd: 0.21, scenes: 1, credits: 75, usd: 0 })).toBe(
      'Chi phí lần dựng: Claude ~$0.250 (viết nội dung $0.040 + đạo diễn / xem hình $0.210) · 1 cảnh AI tạo mới (75 credit) — phần lấy lại từ bộ nhớ đệm không tính',
    )
    expect(buildCostText({ topicUsd: 0.04, directorUsd: 0, scenes: 0, credits: 0, usd: 0 })).toMatch(/không tạo cảnh AI mới/)
  })
})

describe('đồng hồ chi phí chung cho Director', () => {
  it('đo trong lúc chạy, xong trả lại đồng hồ trước đó', async () => {
    const outer = new UsageMeter()
    setActiveMeter(outer)
    const m = new UsageMeter()
    const seen = await withMeter(m, async () => {
      activeMeter()?.add('claude-haiku-4-5', { input_tokens: 1000, output_tokens: 100 })
      return activeMeter()
    })
    expect(seen).toBe(m)
    expect(m.totals.calls).toBe(1)
    expect(m.usd).toBeGreaterThan(0)
    expect(outer.totals.calls).toBe(0)
    expect(activeMeter()).toBe(outer)
    // lỗi giữa chừng vẫn trả lại
    await expect(withMeter(new UsageMeter(), async () => Promise.reject(new Error('x')))).rejects.toThrow('x')
    expect(activeMeter()).toBe(outer)
    setActiveMeter(null)
  })
})
