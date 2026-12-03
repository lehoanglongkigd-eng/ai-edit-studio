import { describe, expect, it } from 'vitest'
import { RenderSlots } from '../src/main/render/slots'

const tick = (ms = 5): Promise<void> => new Promise((r) => setTimeout(r, ms))

describe('RenderSlots', () => {
  it('không bao giờ chạy quá số suất, bản chờ chạy theo thứ tự', async () => {
    const slots = new RenderSlots(2)
    let now = 0
    let peak = 0
    const order: number[] = []
    const job = (i: number) =>
      slots.run(`k${i}`, `bản ${i}`, async () => {
        now++
        peak = Math.max(peak, now)
        order.push(i)
        await tick(10 + (i % 3) * 5)
        now--
        return i
      })
    const out = await Promise.all([1, 2, 3, 4, 5, 6].map(job))
    expect(out).toEqual([1, 2, 3, 4, 5, 6])
    expect(peak).toBe(2)
    expect(order.slice(0, 2).sort()).toEqual([1, 2])
    expect(slots.active).toHaveLength(0)
    expect(slots.waiting).toBe(0)
  })

  it('huỷ một bản đang chạy không ảnh hưởng bản khác; huỷ lúc đang chờ suất', async () => {
    const slots = new RenderSlots(1)
    const a = slots.run('a', 'A', (signal) => new Promise((_r, rej) => signal.addEventListener('abort', () => rej(new Error('huỷ A')))))
    const outer = new AbortController()
    const b = slots.run('b', 'B', async () => 'B', outer.signal)
    const c = slots.run('c', 'C', async () => 'C')
    await tick()
    expect(slots.waiting).toBe(2)
    outer.abort()
    await expect(b).rejects.toThrow('Đã huỷ')
    expect(slots.cancel('a')).toBe(true)
    await expect(a).rejects.toThrow('huỷ A')
    await expect(c).resolves.toBe('C')
  })

  it('trùng khoá bị từ chối; bản ưu tiên chạy ngay không chiếm suất', async () => {
    const slots = new RenderSlots(1)
    let release!: () => void
    const a = slots.run('a', 'A', () => new Promise<void>((r) => (release = r)))
    await expect(slots.run('a', 'A', async () => undefined)).rejects.toThrow('đang được xuất')
    await expect(slots.run('ui', 'UI', async () => 'ui', undefined, true)).resolves.toBe('ui')
    const b = slots.run('b', 'B', async () => 'B')
    await tick()
    expect(slots.waiting).toBe(1)
    release()
    await a
    await expect(b).resolves.toBe('B')
  })
})
