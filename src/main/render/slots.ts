/**
 * SUẤT XUẤT VIDEO — tối đa N bản xuất cùng lúc (mặc định 2: bộ mã hoá phần cứng chạy song song tốt,
 * nhiều hơn thì tranh nhau giải mã). Mỗi bản có AbortController riêng → huỷ một bản không ảnh hưởng bản khác.
 */
export interface SlotInfo {
  key: string
  label: string
  startedAt: number
}

interface Waiter {
  key: string
  label: string
  start(): void
  reject(e: Error): void
}

export class RenderSlots {
  private running = new Map<string, { ctrl: AbortController; info: SlotInfo }>()
  private queue: Waiter[] = []
  /** số suất đang giữ (kể cả suất vừa trao cho bản đang chờ) */
  private busy = 0

  constructor(private readonly max = 2) {}

  get active(): SlotInfo[] {
    return [...this.running.values()].map((r) => r.info)
  }

  get waiting(): number {
    return this.queue.length
  }

  has(key: string): boolean {
    return this.running.has(key) || this.queue.some((w) => w.key === key)
  }

  /**
   * Chạy `fn` khi có suất trống. `outer` huỷ được cả lúc đang chờ suất.
   * `priority`: không chờ, không chiếm suất (người dùng bấm Xuất → chạy ngay dù job tự động đang xuất).
   */
  async run<T>(key: string, label: string, fn: (signal: AbortSignal) => Promise<T>, outer?: AbortSignal, priority = false): Promise<T> {
    if (this.has(key)) throw new Error(`"${label}" đang được xuất.`)
    if (outer?.aborted) throw new Error('Đã huỷ.')
    if (priority) {
      // không đụng tới bộ đếm suất
    } else if (this.busy >= this.max) {
      await new Promise<void>((resolve, reject) => {
        const w: Waiter = {
          key,
          label,
          start: () => {
            outer?.removeEventListener('abort', onAbort)
            resolve()
          },
          reject,
        }
        const onAbort = (): void => {
          this.queue = this.queue.filter((x) => x !== w)
          reject(new Error('Đã huỷ.'))
        }
        outer?.addEventListener('abort', onAbort, { once: true })
        this.queue.push(w)
      })
    } else this.busy++
    const ctrl = new AbortController()
    const forward = (): void => ctrl.abort()
    outer?.addEventListener('abort', forward, { once: true })
    this.running.set(key, { ctrl, info: { key, label, startedAt: Date.now() } })
    // bị huỷ đúng lúc vừa được trao suất → fn nhận tín hiệu đã huỷ, thoát ngay và nhả suất
    if (outer?.aborted) ctrl.abort()
    try {
      return await fn(ctrl.signal)
    } finally {
      outer?.removeEventListener('abort', forward)
      this.running.delete(key)
      if (!priority) {
        // trao thẳng suất cho bản đang chờ (không nhả ra) → không bao giờ vượt quá `max`
        const next = this.queue.shift()
        if (next) next.start()
        else this.busy--
      }
    }
  }

  /** Huỷ bản đang xuất (hoặc đang chờ) theo khoá; trả về có huỷ được gì không */
  cancel(key: string): boolean {
    const r = this.running.get(key)
    if (r) {
      r.ctrl.abort()
      return true
    }
    const w = this.queue.find((x) => x.key === key)
    if (!w) return false
    this.queue = this.queue.filter((x) => x !== w)
    w.reject(new Error('Đã huỷ.'))
    return true
  }

  cancelAll(): void {
    for (const w of this.queue.splice(0)) w.reject(new Error('Đã huỷ.'))
    for (const r of this.running.values()) r.ctrl.abort()
  }
}
