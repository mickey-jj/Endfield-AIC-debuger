import type { Blueprint } from '../../api/model'
import { subgraph } from './geometry.ts'

export function draftNameTaken(saved: Blueprint[], name: string, exceptId?: unknown) {
  return saved.some((d) => d.name.trim() === name.trim() && (!exceptId || d.blueprintId !== exceptId))
}

export function availableDraftName(saved: Blueprint[], preferred: string, exceptId?: unknown) {
  const name = preferred.trim() || '未命名蓝图'
  const names = new Set(saved.filter((d) => !exceptId || d.blueprintId !== exceptId).map((d) => d.name.trim()))
  if (!names.has(name)) return name
  let index = 2
  while (names.has(`${name} (${index})`)) index += 1
  return `${name} (${index})`
}

export function selectionDraft(doc: Blueprint, selected: string[]) {
  const part = subgraph(doc, selected)
  const areas = part.aicAreas
    ?.map((area) => ({ ...area, ids: area.ids.filter((id) => Object.hasOwn(part.entities, id)) }))
    .filter((area) => area.ids.length > 0)
  return areas ? { ...part, aicAreas: areas } : part
}

// Only the ID identifies the saved asset. Old libraries may contain homonyms.
export function replaceDraft(saved: Blueprint[], entry: Blueprint): Blueprint[] {
  return [entry, ...saved.filter((d) => d.blueprintId !== entry.blueprintId)]
}
