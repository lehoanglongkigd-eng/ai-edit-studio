/**
 * Kiểm thử 0.6 — kho nhạc theo mood (phần thuần): chấm mood (từ khoá + đặc trưng), chọn bài, khớp nhạc vào độ dài video.
 */
import { describe, expect, it } from 'vitest'
import { autoPickable, chooseMusicWindow, MOOD_KEYWORDS, MOOD_QUERIES, moodAsked, moodFit, moodOfName, MOODS, musicVolume, DUCK, pickTrack, scoreMoods, topMood, windowLufs, type LibTrack, type MusicFeatures, type MusicMood, type MusicWindow } from '@shared/music-mood'

const MOOD_IDS = MOODS.map((m) => m.id)

/** đặc trưng giả: lưới nhịp đều từ `offset`, độ to theo giây qua `loud(s)` */
function feats(o: { dur: number; end?: number; bpm?: number; offset?: number; natural?: boolean; loud?: (s: number) => number; conf?: number; energy?: number; brightness?: number; dynamics?: number }): MusicFeatures {
  const bpm = o.bpm ?? 120
  const end = o.end ?? o.dur
  const beat = bpm > 0 ? 60 / bpm : 0
  const beats: number[] = []
  if (beat) for (let t = o.offset ?? 0; t <= end + 1e-9; t += beat) beats.push(Math.round(t * 1000) / 1000)
  const downbeats = beats.filter((_, i) => i % 4 === 0)
  const loudness = Array.from({ length: Math.ceil(o.dur) }, (_, s) => (s >= end ? 0 : (o.loud ?? (() => 0.8))(s)))
  const barSec = bpm > 0 ? 240 / bpm : 0
  const W = barSec ? 8 * barSec : 16
  let peak = { start: 0, end: W }
  let best = -1
  for (const d of downbeats.length ? downbeats : [0]) {
    if (d + W > end) break
    let s = 0
    for (let i = Math.floor(d); i < Math.ceil(d + W); i++) s += loudness[i] ?? 0
    if (s > best) {
      best = s
      peak = { start: d, end: d + W }
    }
  }
  return {
    v: 1,
    durationSec: o.dur,
    bpm,
    beats,
    barSec,
    downbeats,
    loudness,
    energy: o.energy ?? 0.6,
    brightness: o.brightness ?? 0.5,
    dynamics: o.dynamics ?? 0.3,
    peak,
    endSec: end,
    naturalEnd: o.natural ?? false,
    beatConfidence: o.conf ?? 1,
  }
}

const total = (w: MusicWindow): number => w.segments.reduce((s, x) => s + x.out - x.in, 0)
const near = (arr: number[], x: number, tol = 0.06): boolean => arr.some((v) => Math.abs(v - x) <= tol)

/** downbeat trên timeline (theo các đoạn nối nhau) */
function timelineDowns(w: MusicWindow, f: MusicFeatures): number[] {
  const out: number[] = []
  let t0 = 0
  for (const s of w.segments) {
    for (const d of f.downbeats) if (d >= s.in - 1e-6 && d < s.out - 1e-6) out.push(t0 + d - s.in)
    t0 += s.out - s.in
  }
  return out
}

function expectSane(w: MusicWindow, f: MusicFeatures, need: number): void {
  expect(Math.abs(total(w) - need)).toBeLessThanOrEqual(0.02)
  for (const s of w.segments) {
    expect(s.in).toBeGreaterThanOrEqual(0)
    expect(s.out).toBeGreaterThan(s.in)
    expect(s.out).toBeLessThanOrEqual(f.durationSec + 1e-6)
  }
  expect(w.fadeInSec).toBeGreaterThanOrEqual(0)
  expect(w.fadeOutSec).toBeGreaterThanOrEqual(0)
}

describe('từ khoá & câu tìm theo mood', () => {
  it('đủ 7 mood, có cả tiếng Việt lẫn tiếng Anh', () => {
    for (const m of MOOD_IDS) {
      expect(MOOD_KEYWORDS[m].length).toBeGreaterThan(8)
      expect(MOOD_QUERIES[m].length).toBeGreaterThan(0)
      expect(MOOD_KEYWORDS[m].some((k) => /[à-ỹđ]/i.test(k))).toBe(true)
    }
    expect(MOOD_KEYWORDS.dramatic).toEqual(expect.arrayContaining(['epic trailer', 'tension', 'suspense', 'kịch tính', 'gay cấn']))
  })
})

describe('scoreMoods', () => {
  const calmLike = feats({ dur: 120, bpm: 70, energy: 0.25, brightness: 0.25, dynamics: 0.35 })

  it('từ khoá trong tên thắng đặc trưng âm thanh', () => {
    const s = scoreMoods(calmLike, 'Epic Trailer - Tension Rising.mp3')
    expect(topMood(s)).toBe('dramatic')
    expect(s.dramatic).toBeGreaterThan(0.5)
    expect(s.dramatic).toBeGreaterThan(s.epic) // "epic trailer" (cụm 2 từ) + "tension" > chỉ "epic"
    expect(s.calm).toBeLessThan(0.45) // đặc trưng giống calm nhưng không có từ khoá
    for (const m of MOOD_IDS) {
      expect(s[m]).toBeGreaterThanOrEqual(0)
      expect(s[m]).toBeLessThanOrEqual(1)
    }
  })

  it('tiếng Việt có dấu / không dấu / gạch nối / camelCase', () => {
    expect(topMood(scoreMoods(null, 'Nhạc nền KỊCH TÍNH gay cấn.mp3'))).toBe('dramatic')
    expect(topMood(scoreMoods(null, 'nhac-vui-ve_khuyen-mai.mp3'))).toBe('happy')
    expect(topMood(scoreMoods(null, 'Bản tin thời sự 19h.m4a'))).toBe('news')
    expect(topMood(scoreMoods(null, 'nhẹ nhàng sâu lắng piano.mp3'))).toBe('calm')
    expect(topMood(scoreMoods(null, 'HungTrang_HoanhTrang.wav'))).toBe('epic')
    expect(topMood(scoreMoods(null, 'MorningCoffeeVlog.mp3'))).toBe('daily')
    expect(topMood(scoreMoods(null, 'review san pham cong nghe.mp3'))).toBe('review')
    // không khớp nửa từ: "tinh" ≠ "tin"
    expect(scoreMoods(null, 'tinh yeu.mp3').news).toBeLessThan(0.5)
    // bỏ dấu không gây trùng từ thông dụng: em (≠ êm), hai (≠ hài), tuổi (≠ tươi)
    for (const n of ['Em của ngày hôm qua.mp3', 'Hai đứa trẻ.mp3', 'Tuổi trẻ.mp3']) for (const m of MOOD_IDS) expect(scoreMoods(null, n)[m]).toBeLessThan(0.5)
  })

  // tên thật trong kho CapCut của người dùng: trước đây «Trailer01», «Legends» và chữ Hán không khớp từ khoá nào
  it('(0.13) tên dính số, số nhiều, chữ Hán', () => {
    const top = { 'Cinema Trailer01': 'dramatic', '电子世界-Undercover Ops (Underscore version)': 'dramatic', 'How Legends Are Made': 'epic', '狂野热血激燃摇滚  霸气出场': 'epic', '紧张悬疑': 'dramatic', '剧情搞怪诙谐幽默  The Giraffe Comedy': 'happy', Sunset: 'daily', 'Cute life': 'happy', 'Vacation Vibe': 'daily', 'Funk Music02': 'happy', 'Island Vibes': 'daily', 'my cute puppy': 'happy' }
    for (const [name, mood] of Object.entries(top)) expect([name, moodOfName(name)]).toEqual([name, mood])
    for (const name of ['Power Up', 'RESOLVED', 'Cleopatras Crown', 'Cat Purring, Pt. 07']) expect([name, moodOfName(name)]).toEqual([name, null])
  })

  it('không từ khoá: đặc trưng định hình mood', () => {
    const happy = feats({ dur: 120, bpm: 126, energy: 0.8, brightness: 0.8, dynamics: 0.2 })
    const calm = feats({ dur: 120, bpm: 68, energy: 0.22, brightness: 0.2, dynamics: 0.35 })
    const epic = feats({ dur: 120, bpm: 96, energy: 0.85, brightness: 0.45, dynamics: 0.8 })
    const daily = feats({ dur: 120, bpm: 86, energy: 0.47, brightness: 0.45, dynamics: 0.22 })
    expect(topMood(scoreMoods(happy, 'track 01.mp3'))).toBe('happy')
    expect(topMood(scoreMoods(calm, 'track 02.mp3'))).toBe('calm')
    expect(topMood(scoreMoods(epic, 'track 03.mp3'))).toBe('epic')
    expect(topMood(scoreMoods(daily, 'track 04.mp3'))).toBe('daily')
    // máy dò nhịp báo nửa tempo (63 thay vì 126) vẫn ra vui vẻ
    expect(topMood(scoreMoods({ ...happy, bpm: 63 }, 'x.mp3'))).toBe('happy')
    const s = scoreMoods(happy, 'track 01.mp3')
    expect(s.happy).toBeGreaterThan(s.calm + 0.2)
  })

  it('không tên gợi ý, không đặc trưng → điểm thấp đều (không bài nào "hợp")', () => {
    const s = scoreMoods(null, 'audio_0001.mp3')
    for (const m of MOOD_IDS) expect(s[m]).toBeLessThan(0.3)
  })
})

describe('pickTrack', () => {
  const sc = (m: MusicMood, v = 0.8): Record<MusicMood, number> => Object.fromEntries(MOOD_IDS.map((x) => [x, x === m ? v : 0.2])) as Record<MusicMood, number>
  const tr = (path: string, mood: MusicMood, o: Partial<LibTrack> = {}): LibTrack => ({
    path,
    title: path,
    durationSec: 120,
    bpm: 120,
    mood,
    scores: sc(mood),
    source: 'library',
    naturalEnd: true,
    energy: 0.6,
    ...o,
  })

  it('đúng mood; không có bài hợp → null (để tìm online)', () => {
    const lib = [tr('/a.mp3', 'happy'), tr('/b.mp3', 'calm')]
    expect(pickTrack(lib, 'happy', 30)?.path).toBe('/a.mp3')
    expect(pickTrack(lib, 'epic', 30)).toBeNull()
    expect(pickTrack([], 'epic', 30)).toBeNull()
  })

  it('mood gán tay thắng điểm tự động, gán tay sang mood khác thì không bao giờ chọn', () => {
    const lib = [tr('/auto.mp3', 'news', { scores: sc('news', 0.9) }), tr('/manual.mp3', 'news', { manual: true, scores: sc('calm', 0.9) })]
    for (let seed = 0; seed < 10; seed++) expect(pickTrack(lib, 'news', 30, { seed })?.path).toBe('/manual.mp3')
    const wrong = [tr('/x.mp3', 'calm', { manual: true, scores: sc('news', 0.95) })]
    expect(pickTrack(wrong, 'news', 30)).toBeNull()
  })

  it('không tự chọn bài CC BY-SA (kể cả khi là bài duy nhất hợp mood); CC0/BY vẫn chọn', () => {
    const lic = (code: 'cc0' | 'by' | 'by-sa') => ({ code, attribution: `x ${code}` })
    const sa = tr('/sa.mp3', 'epic', { source: 'openverse', license: lic('by-sa'), scores: sc('epic', 0.95) })
    const by = tr('/by.mp3', 'epic', { source: 'openverse', license: lic('by') })
    for (let seed = 0; seed < 10; seed++) expect(pickTrack([sa, by], 'epic', 30, { seed })?.path).toBe('/by.mp3')
    expect(pickTrack([sa], 'epic', 30)).toBeNull()
    expect(pickTrack([tr('/cc0.mp3', 'epic', { license: lic('cc0') })], 'epic', 30)?.path).toBe('/cc0.mp3')
    expect([sa, by, tr('/own.mp3', 'epic')].map(autoPickable)).toEqual([false, true, true])
  })

  it('(0.13) cùng phía hay khác phía: gán tay → tên → thể loại; không dựa vào số đo', () => {
    expect(moodFit(tr('/a', 'news', { title: 'Cute life' }), 'dramatic')).toBe('no')
    expect(moodFit(tr('/a', 'happy', { title: 'Cinema Trailer01' }), 'news')).toBe('yes')
    expect(moodFit(tr('/a', 'happy', { title: 'Cinema Trailer01' }), 'happy')).toBe('no')
    expect(moodFit(tr('/a', 'epic', { title: 'Power Up' }), 'dramatic')).toBe('maybe')
    expect(moodFit(tr('/a', 'news', { title: 'Tama', tags: ['Cute'] }), 'dramatic')).toBe('no')
    expect(moodFit(tr('/a', 'dramatic', { title: 'Happy', manual: true }), 'epic')).toBe('yes')
  })

  it('(0.13) near: thiếu đúng mood thì lấy bài cùng phía, chưa biết rõ, rồi mới tới bài khác phía; không gọi near thì như cũ', () => {
    const lib = [tr('/vui', 'happy', { title: 'Happy Day' }), tr('/la', 'review', { title: 'RESOLVED' }), tr('/hung', 'epic', { title: 'Legends' })]
    expect(pickTrack(lib, 'dramatic', 30)).toBeNull()
    expect(pickTrack(lib, 'dramatic', 30, { near: true })?.path).toBe('/hung')
    expect(pickTrack(lib.slice(0, 2), 'dramatic', 30, { near: true })?.path).toBe('/la')
    expect(pickTrack(lib.slice(0, 1), 'dramatic', 30, { near: true })?.path).toBe('/vui')
    expect(pickTrack([], 'dramatic', 30, { near: true })).toBeNull()
  })

  it('exclude: tránh bài đã dùng, chỉ dùng lại khi hết bài hợp', () => {
    const lib = [tr('/a.mp3', 'happy'), tr('/b.mp3', 'happy'), tr('/c.mp3', 'calm')]
    for (let seed = 0; seed < 12; seed++) expect(pickTrack(lib, 'happy', 30, { seed, exclude: ['/a.mp3'] })?.path).toBe('/b.mp3')
    expect(['/a.mp3', '/b.mp3']).toContain(pickTrack(lib, 'happy', 30, { exclude: new Set(['/a.mp3', '/b.mp3']) })?.path)
  })

  it('tất định theo seed, đổi seed thì đổi bài khi nhiều bài tốt ngang nhau', () => {
    const lib = ['/1.mp3', '/2.mp3', '/3.mp3', '/4.mp3'].map((p) => tr(p, 'daily'))
    for (let seed = 0; seed < 8; seed++) expect(pickTrack(lib, 'daily', 30, { seed })?.path).toBe(pickTrack([...lib].reverse(), 'daily', 30, { seed })?.path)
    const got = new Set(Array.from({ length: 24 }, (_, seed) => pickTrack(lib, 'daily', 30, { seed })?.path))
    expect(got.size).toBeGreaterThanOrEqual(3)
  })

  it('độ dài: ưu tiên bài đủ dài; bài ngắn lặp được hơn bài ngắn không nhịp', () => {
    const long = tr('/long.mp3', 'epic', { durationSec: 90 })
    const short = tr('/short.mp3', 'epic', { durationSec: 20 })
    for (let seed = 0; seed < 10; seed++) expect(pickTrack([short, long], 'epic', 60, { seed })?.path).toBe('/long.mp3')
    const loopable = tr('/loop.mp3', 'epic', { durationSec: 20, naturalEnd: false })
    const noBeat = tr('/nobeat.mp3', 'epic', { durationSec: 25, bpm: 0, naturalEnd: false })
    for (let seed = 0; seed < 10; seed++) expect(pickTrack([noBeat, loopable], 'epic', 60, { seed })?.path).toBe('/loop.mp3')
  })
})

describe('(0.13) dặn nhạc trong câu lệnh', () => {
  it('nhận «nhạc … kịch tính / vui / nhẹ»; dặn đừng dùng, «vui lòng», chữ không nói về nhạc thì bỏ qua', () => {
    expect(moodAsked('Nhịp nhanh, nhạc nền kịch tính như phim')).toBe('dramatic')
    expect(moodAsked('Dùng nhạc vui tươi, chữ to')).toBe('happy')
    expect(moodAsked('nhạc nhẹ nhàng thôi')).toBe('calm')
    expect(moodAsked('nhạc kiểu bản tin')).toBe('news')
    expect(moodAsked('Nhạc hùng tráng hoặc kịch tính')).toBe('epic')
    for (const t of ['đừng dùng nhạc vui', 'không lấy nhạc buồn', 'nhạc đừng vui quá', 'nhạc vui lòng để nhỏ', 'video vui vẻ, trẻ trung', 'nhạc to hơn, cảnh vui', '']) expect([t, moodAsked(t)]).toEqual([t, null])
  })
})

describe('chooseMusicWindow', () => {
  // bài tự kết: thân 0.8, 3 giây cuối nhỏ dần, còn 1.5 s lặng cuối file; lưới nhịp lệch 0.25 s
  const fadeTail = (end: number) => (s: number) => (s < end - 3 ? 0.8 : Math.max(0.05, 0.8 * ((end - s) / 3)))

  it('backtime: kết tự nhiên rơi đúng cuối video, vào trên phách', () => {
    const f = feats({ dur: 62, end: 60.5, offset: 0.25, natural: true, loud: fadeTail(60.5) })
    const w = chooseMusicWindow(f, 30)
    expect(w.mode).toBe('backtime')
    expectSane(w, f, 30)
    expect(w.segments).toHaveLength(1)
    expect(w.endsNaturally).toBe(true)
    expect(w.fadeOutSec).toBe(0)
    const s = w.segments[0]
    expect(s.out).toBeGreaterThanOrEqual(f.endSec - 0.12) // không cắt mất đuôi
    expect(s.out).toBeLessThanOrEqual(f.durationSec)
    expect(near(f.beats, s.in)).toBe(true) // điểm vào trên phách
    expect(w.fadeInSec).toBeLessThanOrEqual(0.3)
  })

  it('backtime: điểm vào bám downbeat khi xê dịch được trong khoảng lặng cuối', () => {
    // in0 = 60.5 − 30 = 30.5; downbeat 30.25 / 32.25 … khoảng lặng cuối 1.5 s → đệm tối đa 1 s
    const f = feats({ dur: 62, end: 60.5, offset: 0.25 + 0.4, natural: true, loud: fadeTail(60.5) }) // downbeat 30.65
    const w = chooseMusicWindow(f, 30)
    expect(w.mode).toBe('backtime')
    expectSane(w, f, 30)
    expect(near(f.downbeats, w.segments[0].in)).toBe(true)
    expect(w.fadeInSec).toBeLessThanOrEqual(0.06)
    expect(w.endsNaturally).toBe(true)
  })

  it('backtime + anchor: downbeat rơi đúng đầu CTA', () => {
    const f = feats({ dur: 62, end: 60.5, offset: 0.25, natural: true, loud: fadeTail(60.5) })
    // khoảng xê dịch: đệm ≤ 1 s (lặng cuối file), cắt đuôi ≤ ~0.5 s → các anchor này căn được
    for (const anchor of [21.3, 21.8, 23, 25.2]) {
      const w = chooseMusicWindow(f, 30, { anchorSec: anchor })
      expect(w.mode).toBe('backtime')
      expectSane(w, f, 30)
      expect(near(timelineDowns(w, f), anchor)).toBe(true)
    }
  })

  it('peak: bài bị cắt → đoạn sôi nhất ở nửa sau, vào trên downbeat, fade ~1 ô nhịp', () => {
    const loud = (s: number): number => (s >= 70 && s < 88 ? 1 : s < 60 ? 0.35 : 0.6)
    const f = feats({ dur: 120, offset: 0.1, loud })
    const w = chooseMusicWindow(f, 30)
    expect(w.mode).toBe('peak')
    expectSane(w, f, 30)
    const s = w.segments[0]
    expect(near(f.downbeats, s.in)).toBe(true)
    const late = Math.max(0, Math.min(s.out, f.peak.end) - Math.max(s.in + 15, f.peak.start))
    expect(late / (f.peak.end - f.peak.start)).toBeGreaterThan(0.7)
    expect(w.fadeOutSec).toBeGreaterThanOrEqual(1)
    expect(w.fadeOutSec).toBeLessThanOrEqual(3)
    expect(w.endsNaturally).toBe(false)
    // có anchor: downbeat rơi đúng anchor, ngay đó là đoạn sôi
    const wa = chooseMusicWindow(f, 30, { anchorSec: 17.3 })
    expectSane(wa, f, 30)
    expect(near(timelineDowns(wa, f), 17.3)).toBe(true)
    expect(loud(wa.segments[0].in + 17.3 + 0.5)).toBe(1)
  })

  it('loop: bài ngắn → lặp nguyên ô nhịp, mối nối trên downbeat, phủ đủ độ dài', () => {
    const f = feats({ dur: 20.4, end: 20.4, offset: 0.3 })
    for (const need of [45, 75, 133.3]) {
      const w = chooseMusicWindow(f, need)
      expect(w.mode).toBe('loop')
      expectSane(w, f, need)
      expect(w.segments.length).toBeGreaterThan(1)
      w.segments.forEach((s, i) => {
        if (i > 0) expect(near(f.downbeats, s.in)).toBe(true)
        if (i < w.segments.length - 1) expect(near(f.downbeats, s.out)).toBe(true)
      })
      expect(w.fadeOutSec).toBeGreaterThanOrEqual(1)
      expect(w.endsNaturally).toBe(false)
    }
    const wa = chooseMusicWindow(f, 60, { anchorSec: 47.1 })
    expectSane(wa, f, 60)
    expect(near(timelineDowns(wa, f), 47.1)).toBe(true)
  })

  it('loop: bài ngắn tự kết → lặp phần thân, kết bằng đoạn kết thật', () => {
    const f = feats({ dur: 24, end: 22.5, offset: 0.5, natural: true, loud: fadeTail(22.5) })
    const w = chooseMusicWindow(f, 70)
    expect(w.mode).toBe('loop')
    expectSane(w, f, 70)
    expect(w.endsNaturally).toBe(true)
    const last = w.segments[w.segments.length - 1]
    expect(last.out).toBeGreaterThanOrEqual(f.endSec - 0.12)
    w.segments.forEach((s, i) => {
      if (i > 0) expect(near(f.downbeats, s.in)).toBe(true)
      if (i < w.segments.length - 1) expect(near(f.downbeats, s.out)).toBe(true)
    })
  })

  it('head: không rõ nhịp / nhịp yếu → từ đầu bài', () => {
    const noBeat = feats({ dur: 50, bpm: 0 })
    const w = chooseMusicWindow(noBeat, 30)
    expect(w.mode).toBe('head')
    expectSane(w, noBeat, 30)
    expect(w.segments[0].in).toBe(0)
    expect(w.fadeOutSec).toBeGreaterThan(0)
    const weak = feats({ dur: 12, conf: 0.05 })
    const w2 = chooseMusicWindow(weak, 30)
    expect(w2.mode).toBe('head')
    expectSane(w2, weak, 30)
    expect(chooseMusicWindow(weak, 0).segments).toHaveLength(0)
  })
})

describe('(0.13) độ to nhạc dưới giọng', () => {
  /** nhạc thật sự nghe thấy lúc có lời (LUFS) */
  const heard = (music: number, v: number): number => music + 20 * Math.log10(v * DUCK)
  it('bài thu to hay nhỏ đều nằm dưới giọng một khoảng như nhau; nhạc căng rõ hơn nhạc khác', () => {
    for (const music of [-8, -12, -16]) {
      expect(heard(music, musicVolume({ music, voice: -17, mood: 'dramatic' }))).toBeCloseTo(-27, 1)
      expect(heard(music, musicVolume({ music, voice: -17, mood: 'happy' }))).toBeCloseTo(-30, 1)
    }
    expect(heard(-10, musicVolume({ music: -10, voice: -21, mood: 'news' }))).toBeCloseTo(-31, 1)
    // không đo được giọng → coi như giọng thường; bài quá nhỏ cũng không đẩy quá mức gốc
    expect(musicVolume({ music: -10, mood: 'news' })).toBe(musicVolume({ music: -10, voice: -17, mood: 'news' }))
    expect(musicVolume({ music: -40, mood: 'news' })).toBe(1)
  })
  it('mẫu để nhạc quá nhỏ thì vẫn nghe được; mẫu để nhạc to thì theo mẫu, có giới hạn', () => {
    const at = (under: number): number => heard(-10, musicVolume({ music: -10, voice: -17, mood: 'dramatic', under })) + 17
    expect(at(26)).toBeCloseTo(-10, 1)
    expect(at(8)).toBeCloseTo(-8, 1)
    expect(at(2)).toBeCloseTo(-6, 1)
  })
  it('đoạn được chọn to hay nhỏ hơn cả bài thì tính theo đúng đoạn đó', () => {
    const f = feats({ dur: 100, energy: 0.8, loud: (s) => (s < 50 ? 0.6 : 1) })
    const all = 0.8 * 22 - 30
    expect(windowLufs(f, [{ in: 0, out: 100 }])).toBeCloseTo(all, 5)
    expect(windowLufs(f, [{ in: 60, out: 80 }]) - windowLufs(f, [{ in: 10, out: 30 }])).toBeCloseTo(12, 1)
    expect(windowLufs(f, [])).toBeCloseTo(all, 5)
  })
})
