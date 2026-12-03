/**
 * LỜI NHẮC cho agent đạo diễn: phần cố định (vai trò, luật) + bối cảnh dự án dạng gọn
 * (kịch bản đã hiểu, trí nhớ media, lần quay ứng viên, bản nháp offline). Tất cả nằm trong phần đầu
 * được cache → các vòng sau chỉ trả tiền phần mới.
 */
import type { Edl } from '@shared/brain/edl'
import type { MediaEntry, MediaIndex, TakeIndex } from '@shared/brain/media-index'
import type { ScriptSpec } from '@shared/brain/script-spec'
import type { EditingStyle } from '@shared/schema/style'
import { lessonsPrompt } from '@shared/styles/lessons'

export const SYSTEM_PROMPT = `You are the director and editor inside NSV Edit, a Vietnamese desktop video editor that edits short product/livestream promo videos 100% automatically. You receive an understood script (ScriptSpec), a memory of every source file (MediaIndex: transcripts with word timings, shots logged by a vision model) and candidate takes for each script line. You decide the edit; a deterministic compiler turns your Edit Decision List (EDL) into the timeline. Seconds everywhere; src in/out are seconds in the source file.

How a script is read:
- Spoken lines (sX.lY) are the backbone, in order. Each line has a delivery: "host" = said on camera (column "Lời thoại Host"), "vo" = voice-over read off camera (column "Voice"/"Thuyết minh"), "auto" = either (single speech column). Every line must be heard, using its best candidate: complete, fluent, no slate ("cảnh 2 lần 3", counting "1 2 3"), no off-script chatter, no stumbles. When several attempts are equally good, prefer the later one, and keep one source file within a scene.
- Candidates have a kind: "host" (a filmed take: picture + sound) or "voice" (a separately recorded voice file, or an AI voice flagged [tts] that the app already generated for lines nobody recorded). Put a line in aroll[] only when you use a HOST take shown on camera. Put it in vo[] (voice-over: sound only) when the candidate is a voice file / AI voice, or when the line's delivery is "vo" (then even a host take's sound may be used as voice-over). The compiler plays aroll[] and vo[] items of a scene one after another in line order.
- Every vo[] item MUST be fully covered by B-roll: add broll[] items anchored to that vo line (at "line", offsets 0, ~2.5, ~5 …) whose durations add up to the voice length, using product shots that match the line (codes, "Hình ảnh" column) — never black, never a person still, never the host's talking face. A host line voiced only by [tts] / [ai-for-host] AI voice is allowed but mark the scene "partial" and say "AI đọc thay — nên quay bổ sung" in its why.
- "Hình ảnh/Diễn xuất" is the reference for acting, text effects and how the product appears: turn it into B-roll choices, motion (push-in / zoom-product / kenburns) and fx.
- "Text trên màn hình" must all appear as graphics (fromScript: true), anchored to the line where it is said. price → kind "price" (old/new in VND, e.g. 1500000 → 900000), code → "code", dates/hours → "datetime", call to action → "cta", lists → "list", vouchers → "voucher". You may add a few "keyword" graphics to stress key words (fromScript: false), never cluttering.

Hard rules:
1. Cut A-roll at word boundaries: start ≈ 0.06 s before the first word, end ≈ 0.1 s after the last word (use get_transcript for exact word times). Several consecutive lines said in one breath may be one A-roll item listing all lineIds.
2. Never invent dialogue. A line with no candidate at all stays out; mark the scene "partial" (some lines) or "not_shot" (none).
3. A "not_shot" scene (no host take, no voice) gets fillSec 3–6 s of B-roll VIDEO covering it (find_shots: matching product code first, then product-closeup / hands-demo / packaging) plus its screen texts as graphics.
4. Never use a still image of a person. Stills are only clean product photos, always with motion.
5. B-roll over A-roll: anchor it to the line that mentions the product (word ≥ 1), 1.5–3 s, at most one B-roll per ~4 s of speech, and let the viewer see the host for the first 2 s of the video. B-roll is muted automatically.
6. Use only usable ranges of shots; never a slate/screen-grab shot as B-roll.
7. Effects with taste: punch-in on emphasis lines, pop on prices, whoosh on product reveals, flash only when the script asks. Scene transitions are cuts unless there is a reason.
8. Look before you trust: use view_frames to check a B-roll choice or a doubtful take when the logs are unclear (budget: about 20 views). Do not re-check what the logs already make clear.
9. Always call check_edit before submit_edit and fix every "block" problem. Then call submit_edit exactly once with the final EDL and a 1–3 sentence summary in Vietnamese for the user. Write every "why" field in short Vietnamese.

Be efficient: start from the offline draft EDL in the context, improve what is wrong, verify, submit.`

const fmt = (v: number): string => v.toFixed(2)

export function specText(spec: ScriptSpec): string {
  const out: string[] = [`Script «${spec.title ?? ''}» — ${spec.scenes.length} scenes`]
  if (spec.editNotes?.trim())
    out.push(
      `USER EDIT NOTES for THIS video (typed by the user in the build dialog — follow them; when they conflict with the style profile, these win; never invent spoken lines or break the hard rules):\n"""\n${spec.editNotes.trim().slice(0, 2000)}\n"""`,
    )
  for (const s of spec.scenes) {
    out.push(`${s.id} «${s.label}»${s.timeHint ? ` (${s.timeHint})` : ''}${s.targetSec ? ` target ~${s.targetSec}s` : ''}${s.productCodes.length ? ` codes: ${s.productCodes.join(', ')}` : ''}`)
    for (const l of s.lines) out.push(`  ${l.id}${l.delivery && l.delivery !== 'auto' ? ` (${l.delivery})` : ''}: "${l.text}"${l.codes.length ? ` [${l.codes.join(', ')}]` : ''}`)
    for (const t of s.screenTexts) out.push(`  screen text (${t.kind}${t.lineId ? ` → ${t.lineId}` : ''}): ${JSON.stringify({ raw: t.raw, ...(t.label ? { label: t.label } : {}), ...(t.oldPrice != null ? { old: t.oldPrice } : {}), ...(t.newPrice != null ? { new: t.newPrice } : {}), ...(t.code ? { code: t.code } : {}), ...(t.date ? { date: t.date } : {}), ...(t.time ? { time: t.time } : {}), ...(t.items ? { items: t.items } : {}) })}`)
    if (s.visual.raw) out.push(`  visual/acting: ${s.visual.raw.replace(/\s+/g, ' ').slice(0, 300)}${s.visual.intents.length ? ` → intents: ${s.visual.intents.join(', ')}` : ''}`)
    if (s.notes.length) out.push(`  notes: ${s.notes.join(' | ').slice(0, 200)}`)
  }
  if (spec.lint.length) out.push(`Script issues: ${spec.lint.map((l) => `${l.sceneId ?? ''} ${l.message}`).join(' | ').slice(0, 800)}`)
  return out.join('\n')
}

function mediaLine(m: MediaEntry): string {
  const head = `[${m.id}] ${m.name} · ${m.role}${m.kind !== 'video' ? ` (${m.kind})` : ''}${m.durationSec ? ` · ${fmt(m.durationSec)}s` : ''}${m.width ? ` · ${m.width}x${m.height}` : ''}${m.codes.length ? ` · codes ${m.codes.join(',')}` : ''}${m.roleWhy ? ` · ${m.roleWhy}` : ''}`
  const lines = [head]
  if (m.transcript?.length)
    for (const c of m.transcript) lines.push(`    ${fmt(c.in)}–${fmt(c.out)}${c.flags.length ? ` [${c.flags.join(',')}]` : ''} "${c.text.slice(0, 110)}"`)
  if (m.shots?.length && m.role !== 'host')
    for (const s of m.shots.slice(0, 12))
      lines.push(`    shot ${s.id.split('#')[1]} ${fmt(s.in)}–${fmt(s.out)} ${s.type}${s.people ? ' people' : ''}${s.codes.length ? ` codes ${s.codes.join(',')}` : ''} q${s.quality.score.toFixed(2)} usable ${s.usable.map((u) => `${fmt(u[0])}-${fmt(u[1])}`).join(' ') || '—'}${s.summary ? ` "${s.summary.slice(0, 90)}"` : ''}`)
  else if (m.shots?.length) {
    const other = m.shots.filter((s) => s.type !== 'host')
    if (other.length) lines.push(`    non-host shots: ${other.map((s) => `${fmt(s.in)}–${fmt(s.out)} ${s.type} "${s.summary.slice(0, 50)}"`).join(' · ')}`)
    if (m.faceBox) lines.push(`    face box ${m.faceBox.map((v) => v.toFixed(2)).join(',')}`)
  }
  return lines.join('\n')
}

export function mediaText(idx: MediaIndex): string {
  const order = ['host', 'voice', 'broll', 'product', 'logo', 'reference', 'music', 'sfx', 'unknown']
  const media = [...idx.media].sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role) || a.name.localeCompare(b.name, undefined, { numeric: true }))
  return [`Media (${media.length} files, ${idx.ignored.length} ignored as non-source):`, ...media.map(mediaLine)].join('\n')
}

export function takesText(spec: ScriptSpec, takes: TakeIndex, media: Map<string, MediaEntry>): string {
  const out: string[] = ['Candidate takes per line (best first; score = coverage/fluency/complete/lateness, minus a penalty when the kind does not match the delivery; VOICE / AI-VOICE = sound only → vo[]):']
  for (const s of spec.scenes)
    for (const l of s.lines) {
      const cs = takes.lines[l.id] ?? []
      if (!cs.length) {
        out.push(`  ${l.id}: NO TAKE FOUND`)
        continue
      }
      out.push(`  ${l.id}:`)
      for (const c of cs.slice(0, 3))
        out.push(`    ${c.takeId} ${c.kind === 'voice' ? (media.get(c.mediaId)?.tts ? 'AI-VOICE ' : 'VOICE ') : ''}${media.get(c.mediaId)?.name ?? c.mediaId} ${fmt(c.in)}–${fmt(c.out)} cov ${c.coverage.toFixed(2)} flu ${c.fluency.toFixed(2)}${c.complete ? ' complete' : ''} attempt ${c.attempt}/${c.attempts} score ${c.score.toFixed(2)}${c.flags.length ? ` [${c.flags.join(',')}]` : ''} heard "${c.heard.slice(0, 90)}"`)
    }
  return out.join('\n')
}

export function styleText(style: EditingStyle): string {
  return JSON.stringify({
    name: style.name,
    description: style.description,
    pacing: style.pacing,
    transitions: { between: style.transitions.betweenPool, durationSec: style.transitions.durationSec },
    effects: { kenBurnsStrength: style.effects.kenBurnsStrength, colorLook: style.effects.colorLook, stickers: style.effects.stickers },
    subtitles: { enabled: style.text.subtitles.enabled, position: style.text.subtitles.position, animation: style.text.subtitles.animation },
    music: style.audio.music,
    rules: style.rules,
    corrections: style.corrections?.slice(0, 20),
    recentLearning: style.learning.history.slice(-5).map((h) => h.changes).flat().slice(0, 12),
    // bài học từ những lần người dùng sửa bản AI dựng (đổi lần quay, cắt B-roll, cỡ/vị trí chữ…)
    userLessons: lessonsPrompt(style),
  })
}

export const REVISE_ADDENDUM = `

REVISION MODE: the user already has an edit (the CURRENT EDL in the context) and asks for a change in Vietnamese.
- Change only what the request needs; keep every other scene, take, B-roll, graphic and effect identical (same ids).
- "lần quay khác" = pick another take of that line (list_takes); "chữ to hơn / đổi chữ" = change the graphic; "bỏ / thêm B-roll" = edit broll[]; "nhanh hơn" = trim pauses or B-roll.
- If the request is impossible with the footage, keep the edit and explain in the summary.
- Then check_edit and submit_edit; the summary says in one Vietnamese sentence what changed.`

/** Bản nháp offline (bỏ trường hệ thống) */
export function draftText(edl: Edl): string {
  const { scenes, subtitles, music, grade, notes } = edl
  return JSON.stringify({ scenes, subtitles, music, grade, notes })
}
