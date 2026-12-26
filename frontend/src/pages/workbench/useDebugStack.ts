import { useEffect, useMemo, useRef, useState } from 'react'
import { blueprintSchema, type Blueprint, type Catalog, type Frame, type Replay } from '../../api/model'
import {
  clearDebugStack,
  deleteDraft as idbDeleteDraft,
  ensureBlueprintId,
  LEGACY_KEYS,
  loadAllWorkbenchData,
  saveBases,
  saveDebugStack,
  saveDraft,
  saveDrafts,
  saveFolders,
  type DebugStackEntry,
  type FoldersState,
} from '../../api/storage'
import type { DialogContextValue } from '../../components/DialogHost'
import { baseDoc, basesKey, diagnose, isCore, readBases } from './bases'
import { combine } from './cases'
import { humanBase } from './catalog'
import { forkFromTick } from './debug'
import type { Trial } from './experiment'
import { subgraph } from './geometry'

export type Run =
  | { kind: 'idle' }
  | { kind: 'busy'; result?: Replay; isolated: boolean; seconds: number }
  | { kind: 'error'; issues: string[] }
  | { kind: 'ready'; result: Replay; isolated: boolean }

export type Session = {
  trial?: Trial
  doc: Blueprint
  past: Blueprint[]
  future: Blueprint[]
  run: Run
  index: number
  controller: AbortController | null
  seconds: number
  selected: string[]
  dirty: boolean
  yaw: number
  layer: number
  watch: boolean
}

export function createSession(doc: Blueprint): Session {
  return {
    doc,
    past: [],
    future: [],
    run: { kind: 'idle' },
    index: 0,
    controller: null,
    seconds: 30,
    selected: [],
    dirty: false,
    yaw: 0,
    layer: 0,
    watch: false,
  }
}

export function readLegacyDraftsSync(): Blueprint[] {
  try {
    const value = JSON.parse(localStorage.getItem(LEGACY_KEYS.drafts) ?? '[]')
    return blueprintSchema
      .array()
      .parse(Array.isArray(value) ? value : [value])
      .map(ensureBlueprintId)
  } catch {
    return []
  }
}

function mirrorDraftsToLocalStorage(list: Blueprint[]) {
  try {
    localStorage.setItem(LEGACY_KEYS.drafts, JSON.stringify(list))
  } catch {
    // Quota-safe best-effort mirror for synchronous reload & legacy readers.
  }
}

export function downloadJsonFile(filename: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export function downloadBlueprint(doc: Blueprint) {
  downloadJsonFile(`${doc.name || 'blueprint'}.json`, JSON.stringify(doc, null, 2))
}

export function useDebugStack({
  c,
  dialog,
  tell,
}: {
  c: Catalog
  dialog: DialogContextValue
  tell: (msg: string) => void
}) {
  const [saved, setSaved] = useState<Blueprint[]>(readLegacyDraftsSync)
  const [bases, setBases] = useState<Blueprint[]>(() => readBases(c).map(ensureBlueprintId))
  const [foldersState, setFoldersState] = useState<FoldersState>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(LEGACY_KEYS.folders) ?? 'null')
      if (raw && Array.isArray(raw.names)) return { names: raw.names, byId: raw.byId ?? {} }
    } catch {}
    return { names: [], byId: {} }
  })

  const initialRoot = useMemo(() => {
    const preferred = localStorage.getItem('aic.base')
    return bases.find((d) => d.baseId === preferred) ?? bases[0]
  }, [])

  const startInDraft = Boolean(saved[0] && localStorage.getItem('aic.last') !== 'base')
  const [stack, setStack] = useState<Session[]>(() => (startInDraft ? [createSession(initialRoot)] : []))
  const initialDoc = startInDraft ? saved[0] : initialRoot
  const hydratedRef = useRef(false)
  const userTouchedRef = useRef(false)

  const base = stack.length === 0
  const trial = stack.at(-1)?.trial

  useEffect(() => {
    let alive = true
    void loadAllWorkbenchData().then((data) => {
      if (!alive) return
      hydratedRef.current = true
      if (data.drafts.length) {
        setSaved((prev) => {
          if (userTouchedRef.current && prev.length >= data.drafts.length) return prev
          return data.drafts
        })
      }
      if (
        data.bases.length &&
        data.bases.every(
          (d) =>
            Object.values(d.entities).filter(isCore).length === 1 &&
            d.entityOrder.every((k) => Boolean(c.defs[d.entities[k]?.definitionId])),
        )
      ) {
        setBases((prev) => (userTouchedRef.current ? prev : data.bases.map(ensureBlueprintId)))
      }
      if (data.folders.names.length || Object.keys(data.folders.byId).length) {
        setFoldersState(data.folders)
      }
      if (!userTouchedRef.current && data.debugStack.length > 0 && stack.length === 0 && !startInDraft) {
        const restored: Session[] = data.debugStack
          .filter((entry) => blueprintSchema.safeParse(entry.doc).success)
          .slice(-8)
          .map((entry) => ({
            doc: entry.doc,
            past: Array.isArray(entry.past) ? entry.past : [],
            future: Array.isArray(entry.future) ? entry.future : [],
            run: { kind: 'idle' },
            index: 0,
            controller: null,
            seconds: 30,
            selected: Array.isArray(entry.selected) ? entry.selected : [],
            dirty: Boolean(entry.dirty),
            yaw: Number(entry.yaw ?? 0),
            layer: Number(entry.layer ?? 0),
            watch: false,
          }))
        if (restored.length) setStack(restored)
      }
    })
    return () => {
      alive = false
    }
  }, [c])

  useEffect(() => {
    if (!hydratedRef.current && !userTouchedRef.current) return
    if (stack.length === 0) {
      void clearDebugStack()
      return
    }
    const entries: DebugStackEntry[] = stack.slice(-8).map((s) => ({
      doc: s.doc,
      past: s.past.slice(-10),
      future: s.future.slice(0, 10),
      selected: s.selected,
      dirty: s.dirty,
      yaw: s.yaw,
      layer: s.layer,
      watch: s.watch,
    }))
    void saveDebugStack(entries)
  }, [stack])

  function markTouched() {
    userTouchedRef.current = true
  }

  function syncBaseStorage(allBases: Blueprint[], activeBaseId: string) {
    try {
      localStorage.setItem(basesKey, JSON.stringify(allBases))
      localStorage.setItem('aic.base', activeBaseId)
      localStorage.setItem('aic.last', 'base')
    } catch {
      // IndexedDB still persists full data even if localStorage hits 5 MB cap.
    }
    void saveBases(allBases)
  }

  function updateFolders(next: FoldersState) {
    markTouched()
    setFoldersState(next)
    try {
      localStorage.setItem(LEGACY_KEYS.folders, JSON.stringify(next))
    } catch {}
    void saveFolders(next, saved)
  }

  async function saveDraftEntry(
    doc: Blueprint,
    selected: string[],
    part: boolean,
    setDirty: (v: boolean) => void,
    setDoc: (d: Blueprint) => void,
  ) {
    markTouched()
    if (!doc.name.trim()) {
      tell('请先填写蓝图名称')
      return
    }
    const rawEntry =
      part && selected.length
        ? {
            ...subgraph(doc, selected),
            name: `${doc.name} · 选区`,
            blueprintId: crypto.randomUUID(),
          }
        : ensureBlueprintId(doc)
    if (!part && rawEntry.blueprintId !== doc.blueprintId) {
      setDoc(rawEntry)
    }
    const existing = saved.find((d) => d.name === rawEntry.name)
    if (existing && existing.blueprintId !== rawEntry.blueprintId) {
      const ok = await dialog.confirm({
        title: '覆盖同名草稿',
        message: `已存在名为「${rawEntry.name}」的草稿，是否覆盖？`,
        confirmText: '覆盖保存',
      })
      if (!ok) return
    }
    const replacedIds = new Set(
      saved
        .filter((d) => d.name === rawEntry.name && d.blueprintId !== rawEntry.blueprintId)
        .map((d) => String(d.blueprintId)),
    )
    const next = [
      rawEntry,
      ...saved.filter((d) => d.blueprintId !== rawEntry.blueprintId && d.name !== rawEntry.name),
    ]
    setSaved(next)
    mirrorDraftsToLocalStorage(next)
    for (const oldId of replacedIds) {
      void idbDeleteDraft(oldId)
    }
    await saveDraft(rawEntry)
    if (!base && !part) {
      try {
        localStorage.setItem('aic.last', 'draft')
      } catch {}
    }
    if (!part) setDirty(false)
    tell('已保存到本机蓝图库')
  }

  function deleteDraftEntry(blueprintId: string) {
    markTouched()
    const target = saved.find((d) => String(d.blueprintId ?? d.name) === blueprintId)
    const next = saved.filter((d) => String(d.blueprintId ?? d.name) !== blueprintId)
    setSaved(next)
    mirrorDraftsToLocalStorage(next)
    if (target?.blueprintId) void idbDeleteDraft(String(target.blueprintId))
    void idbDeleteDraft(blueprintId)
    tell('已删除草稿')
  }

  function renameDraftEntry(blueprintId: string, name: string) {
    markTouched()
    const trimmed = name.trim()
    if (!trimmed) return
    let updated: Blueprint | undefined
    const next = saved.map((d) => {
      if (String(d.blueprintId ?? d.name) === blueprintId) {
        updated = ensureBlueprintId({ ...d, name: trimmed, updatedAt: new Date().toISOString() })
        return updated
      }
      return d
    })
    setSaved(next)
    mirrorDraftsToLocalStorage(next)
    if (updated) void saveDraft(updated)
    else void saveDrafts(next)
    tell('草稿已重命名为 ' + trimmed)
  }

  function duplicateDraftEntry(source: Blueprint) {
    markTouched()
    const copy = ensureBlueprintId({
      ...structuredClone(source),
      blueprintId: crypto.randomUUID(),
      name: `${source.name} · 副本`,
      updatedAt: new Date().toISOString(),
    })
    const next = [copy, ...saved]
    setSaved(next)
    mirrorDraftsToLocalStorage(next)
    void saveDraft(copy)
    tell(`已复制副本「${copy.name}」`)
  }

  async function renameCurrentBase(doc: Blueprint, edit: (next: Blueprint) => void) {
    if (!base) return
    const nextName = await dialog.prompt({
      title: '重命名当前基地',
      label: '基地显示名称',
      defaultValue: doc.name || humanBase(doc.baseId),
      required: true,
    })
    if (!nextName?.trim()) return
    markTouched()
    edit({ ...doc, name: nextName.trim() })
    tell(`基地名称已更新为「${nextName.trim()}」`)
  }

  function duplicateCurrentBase(doc: Blueprint) {
    markTouched()
    const copy: Blueprint = {
      ...structuredClone(doc),
      blueprintId: crypto.randomUUID(),
      name: `${doc.name || humanBase(doc.baseId)} · 基地备份`,
      updatedAt: new Date().toISOString(),
    }
    const next = [copy, ...saved]
    setSaved(next)
    mirrorDraftsToLocalStorage(next)
    void saveDraft(copy)
    tell(`已将当前基地备份至本机草稿「${copy.name}」`)
  }

  async function resetCurrentBase(doc: Blueprint, edit: (next: Blueprint, ids?: string[]) => void) {
    if (!base) return
    const ok = await dialog.confirm({
      title: '重置当前基地',
      message: `确定将「${humanBase(doc.baseId)}」恢复为初始默认布局吗？（可通过撤销恢复）`,
      confirmText: '确认重置',
      danger: true,
    })
    if (!ok) return
    markTouched()
    const fresh = ensureBlueprintId(baseDoc(doc.baseId))
    edit({ ...fresh, blueprintId: doc.blueprintId ?? fresh.blueprintId }, [])
    tell(`已重置基地「${humanBase(doc.baseId)}」`)
  }

  async function deleteCurrentBase(
    doc: Blueprint,
    allBases: Blueprint[],
    onResetDoc: (next: Blueprint) => void,
  ) {
    if (!base) return
    if (allBases.length <= 1) {
      dialog.toast('至少须保留一个基地，无法删除最后一个基地', 'warn')
      return
    }
    const ok = await dialog.confirm({
      title: '删除基地',
      message: `确定移除基地「${doc.name || humanBase(doc.baseId)}」吗？此操作无法撤销。`,
      confirmText: '删除基地',
      danger: true,
    })
    if (!ok) return
    markTouched()
    const remaining = allBases.filter((b) => b.baseId !== doc.baseId)
    setBases(remaining)
    syncBaseStorage(remaining, remaining[0].baseId)
    onResetDoc(remaining[0])
    tell(`已移除基地「${humanBase(doc.baseId)}」`)
  }

  function switchBaseId(
    id: string,
    allBases: Blueprint[],
    onOpenCombined: (combined: Blueprint) => void,
    onResetDoc: (next: Blueprint) => void,
  ) {
    if (!base || !id) return
    markTouched()
    if (id === 'joint') {
      if (allBases.some((b) => diagnose(c, b, true).length)) {
        tell('请先处理各基地的合规问题')
        return
      }
      onOpenCombined(combine(c, allBases))
      return
    }
    const next = allBases.find((d) => d.baseId === id) ?? ensureBlueprintId(baseDoc(id))
    const nextList = allBases.some((d) => d.baseId === id) ? allBases : [...allBases, next]
    setBases(nextList)
    syncBaseStorage(nextList, next.baseId)
    onResetDoc(next)
  }

  function buildForkBlueprint(doc: Blueprint, frame: Frame): Blueprint {
    return forkFromTick(c, doc, frame)
  }

  return {
    initialDoc,
    saved,
    setSaved,
    bases,
    setBases,
    foldersState,
    updateFolders,
    stack,
    setStack,
    base,
    trial,
    markTouched,
    syncBaseStorage,
    saveDraftEntry,
    deleteDraftEntry,
    renameDraftEntry,
    duplicateDraftEntry,
    renameCurrentBase,
    duplicateCurrentBase,
    resetCurrentBase,
    deleteCurrentBase,
    switchBaseId,
    buildForkBlueprint,
  }
}
