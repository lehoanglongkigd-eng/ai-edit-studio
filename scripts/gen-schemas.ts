/** Sinh JSON Schema từ Zod (nguồn sự thật) → schemas/*.schema.json */
import { mkdir, writeFile } from 'node:fs/promises'
import { z } from 'zod'
import { ProjectSchema, SCHEMA_VERSION } from '../src/shared/schema/project'
import { EditingStyleSchema } from '../src/shared/schema/style'

async function main(): Promise<void> {
  await mkdir('schemas', { recursive: true })
  const out: [string, z.ZodType, string][] = [
    ['schemas/timeline.schema.json', ProjectSchema, 'AI Edit Studio — Project / Timeline'],
    ['schemas/editing-style.schema.json', EditingStyleSchema, 'AI Edit Studio — Editing Style (Kiểu edit)'],
  ]
  for (const [file, schema, title] of out) {
    const js = z.toJSONSchema(schema, { io: 'input', target: 'draft-2020-12' }) as Record<string, unknown>
    const doc = { $id: `https://ai-edit-studio.local/${file.split('/').pop()}`, title, 'x-schema-version': SCHEMA_VERSION, ...js }
    await writeFile(file, `${JSON.stringify(doc, null, 2)}\n`)
    console.log(`✓ ${file}`)
  }
}

void main()
