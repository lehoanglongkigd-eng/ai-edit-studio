export function mergeMacUpdateInfo(texts: string[]): string
export function releaseNotesFor(changelog: string, version: string): string | null
export function introFrom(readme: string): string | null
export function releasePage(intro: string, tag: string, repo: string | undefined): string
export function plainChanges(md: string): string
export function withNotes(yml: string, notes: string): string
