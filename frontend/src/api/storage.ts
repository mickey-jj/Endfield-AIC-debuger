import { blueprintSchema, type Blueprint } from './model.ts'

export const DB_NAME = 'aic-workbench-db'
export const DB_VERSION = 1

export const STORE_NAMES = ['bases', 'drafts', 'folders', 'groups', 'snapshots', 'debugStack'] as const
export type StoreName = (typeof STORE_NAMES)[number]

export const LEGACY_KEYS = {
  bases: 'aic.bases.v1',
  drafts: 'aic.workbench.v7',
  draftsAlt: 'aic.drafts.v1',
  folders: 'aic.folders',
  foldersAlt: 'aic.folders.v1',
  groups: 'aic.groups.v1',
  snapshots: 'aic.snapshots.v1',
  debugStack: 'aic.debugStack.v1',
  migrated: 'aic.idb.migrated.v1',
} as const

export const MAX_SNAPSHOTS_PER_KEY = 5
export const MAX_SNAPSHOTS_GLOBAL = 5

export type FoldersState = {
  names: string[]
  byId: Record<string, string>
}

export type StoredBlueprintGroup = {
  id: string
  name: string
  description: string
  builtin?: boolean
  sources: { kind: 'library' | 'draft' | 'base'; ref: string; label: string; copies?: number }[]
}

export type ComparisonSnapshot = {
  id: string
  groupKey: string
  name: string
  createdAt: number
  updatedAt: number
  blueprint: Blueprint
  summary?: Record<string, unknown>
  meta?: Record<string, unknown>
}

export type DebugStackEntry = {
  doc: Blueprint
  past: Blueprint[]
  future: Blueprint[]
  selected: string[]
  dirty: boolean
  yaw: number
  layer: number
  watch: boolean
  trial?: Record<string, unknown>
}

export type AllWorkbenchData = {
  bases: Blueprint[]
  drafts: Blueprint[]
  folders: FoldersState
  groups: StoredBlueprintGroup[]
  snapshots: ComparisonSnapshot[]
  debugStack: DebugStackEntry[]
}

const MEMORY_STORES = new Map<StoreName, Map<string, unknown>>()
function ensureMemoryStore(name: StoreName): Map<string, unknown> {
  let store = MEMORY_STORES.get(name)
  if (!store) {
    store = new Map<string, unknown>()
    MEMORY_STORES.set(name, store)
  }
  return store
}

export function resetMemoryFallbackForTests(): void {
  MEMORY_STORES.clear()
}

function hasIndexedDB(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null && typeof indexedDB.open === 'function'
  } catch {
    return false
  }
}

function getLocalStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' && localStorage !== null ? localStorage : null
  } catch {
    return null
  }
}

function cloneValue<T>(value: T): T {
  try {
    return structuredClone(value)
  } catch {
    return JSON.parse(JSON.stringify(value)) as T
  }
}

let dbPromise: Promise<IDBDatabase | null> | null = null

function openDatabase(): Promise<IDBDatabase | null> {
  if (!hasIndexedDB()) return Promise.resolve(null)
  if (dbPromise) return dbPromise
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION)
      request.onupgradeneeded = () => {
        const db = request.result
        for (const name of STORE_NAMES) {
          if (!db.objectStoreNames.contains(name)) {
            db.createObjectStore(name)
          }
        }
      }
      request.onsuccess = () => {
        const db = request.result
        db.onversionchange = () => {
          db.close()
          dbPromise = null
        }
        resolve(db)
      }
      request.onerror = () => {
        dbPromise = null
        resolve(null)
      }
      request.onblocked = () => {
        resolve(null)
      }
    } catch {
      dbPromise = null
      resolve(null)
    }
  })
  return dbPromise
}

function txRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'))
  })
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'))
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction error'))
  })
}

export async function idbGetAll<T>(storeName: StoreName): Promise<T[]> {
  const db = await openDatabase()
  if (!db) {
    return [...ensureMemoryStore(storeName).values()].map((v) => cloneValue(v as T))
  }
  const tx = db.transaction(storeName, 'readonly')
  const store = tx.objectStore(storeName)
  const values = await txRequest<T[]>(store.getAll())
  await txDone(tx)
  return values
}

export async function idbGet<T>(storeName: StoreName, key: string): Promise<T | undefined> {
  const db = await openDatabase()
  if (!db) {
    const val = ensureMemoryStore(storeName).get(key)
    return val === undefined ? undefined : cloneValue(val as T)
  }
  const tx = db.transaction(storeName, 'readonly')
  const store = tx.objectStore(storeName)
  const value = await txRequest<T | undefined>(store.get(key))
  await txDone(tx)
  return value
}

export async function idbPut<T>(storeName: StoreName, key: string, value: T): Promise<void> {
  const db = await openDatabase()
  if (!db) {
    ensureMemoryStore(storeName).set(key, cloneValue(value))
    return
  }
  const tx = db.transaction(storeName, 'readwrite')
  tx.objectStore(storeName).put(value, key)
  await txDone(tx)
}

export async function idbDelete(storeName: StoreName, key: string): Promise<void> {
  const db = await openDatabase()
  if (!db) {
    ensureMemoryStore(storeName).delete(key)
    return
  }
  const tx = db.transaction(storeName, 'readwrite')
  tx.objectStore(storeName).delete(key)
  await txDone(tx)
}

export async function idbClear(storeName: StoreName): Promise<void> {
  const db = await openDatabase()
  if (!db) {
    ensureMemoryStore(storeName).clear()
    return
  }
  const tx = db.transaction(storeName, 'readwrite')
  tx.objectStore(storeName).clear()
  await txDone(tx)
}

export function ensureBlueprintId(doc: Blueprint): Blueprint {
  const existing = typeof doc.blueprintId === 'string' && doc.blueprintId.trim() ? doc.blueprintId.trim() : ''
  if (existing) return doc
  const generated =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `bp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  return { ...doc, blueprintId: generated }
}

/**
 * Pure helper migrating legacy folder keys (`draft:<name>`) to stable `blueprintId` keys,
 * so renaming a draft never loses its folder assignment.
 */
export function migrateFolderKeys(folders: FoldersState, drafts: Blueprint[]): FoldersState {
  const byName = new Map<string, string>()
  const knownIds = new Set<string>()
  for (const d of drafts) {
    const id = typeof d.blueprintId === 'string' && d.blueprintId.trim() ? d.blueprintId.trim() : ''
    if (!id) continue
    knownIds.add(id)
    if (!byName.has(d.name)) byName.set(d.name, id)
  }
  const nextById: Record<string, string> = {}
  const folderSet = new Set(folders.names)
  for (const [rawKey, folderName] of Object.entries(folders.byId ?? {})) {
    if (!folderName || !folderSet.has(folderName)) continue
    if (rawKey.startsWith('draft:')) {
      const rest = rawKey.slice('draft:'.length)
      if (knownIds.has(rest)) {
        nextById[rest] = folderName
      } else {
        const mappedId = byName.get(rest)
        nextById[mappedId ?? rawKey] = folderName
      }
      continue
    }
    nextById[rawKey] = folderName
  }
  return {
    names: [...new Set(folders.names.filter((n) => typeof n === 'string' && n.trim() && n !== '*'))],
    byId: nextById,
  }
}

export function setFolderForBlueprint(
  folders: FoldersState,
  blueprintId: string,
  folderName: string | null,
): FoldersState {
  const byId = { ...folders.byId }
  if (!folderName || folderName === '*') {
    delete byId[blueprintId]
  } else {
    byId[blueprintId] = folderName
  }
  const names =
    folderName && folderName !== '*' && !folders.names.includes(folderName)
      ? [...folders.names, folderName]
      : [...folders.names]
  return { names, byId }
}

function mirrorBasesToLocalStorage(bases: Blueprint[]): void {
  const ls = getLocalStorage()
  if (!ls) return
  try {
    ls.setItem(LEGACY_KEYS.bases, JSON.stringify(bases))
  } catch {
    // Best-effort quota-safe mirror for legacy readers (e.g. verify-resources.mjs).
  }
}

function parseJsonSafe(raw: string | null): unknown {
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function parseBlueprintArray(raw: unknown): Blueprint[] {
  if (raw === null || raw === undefined) return []
  const list = Array.isArray(raw) ? raw : [raw]
  const parsed: Blueprint[] = []
  for (const item of list) {
    const res = blueprintSchema.safeParse(item)
    if (res.success) parsed.push(ensureBlueprintId(res.data))
  }
  return parsed
}

// Startup and migration must use the same generated IDs for pre-ID drafts.
let initialLegacyDrafts: { raw: string | null; drafts: Blueprint[] } | undefined
export function readLegacyDrafts(): Blueprint[] {
  const raw = getLocalStorage()?.getItem(LEGACY_KEYS.drafts) ?? null
  if (initialLegacyDrafts?.raw !== raw) {
    initialLegacyDrafts = { raw, drafts: parseBlueprintArray(parseJsonSafe(raw)) }
  }
  return initialLegacyDrafts.drafts
}

function enforceSnapshotLimit(
  snapshots: ComparisonSnapshot[],
  maxPerKey = MAX_SNAPSHOTS_PER_KEY,
  maxGlobal = MAX_SNAPSHOTS_GLOBAL,
): ComparisonSnapshot[] {
  const sorted = [...snapshots].sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt))
  const perKeyCount = new Map<string, number>()
  const kept: ComparisonSnapshot[] = []
  for (const snap of sorted) {
    const key = snap.groupKey || 'default'
    const count = perKeyCount.get(key) ?? 0
    if (count >= maxPerKey) continue
    if (kept.length >= maxGlobal) break
    perKeyCount.set(key, count + 1)
    kept.push(snap)
  }
  return kept
}

let migrationPromise: Promise<boolean> | null = null

export async function migrateLegacyLocalStorage(force = false): Promise<boolean> {
  if (migrationPromise && !force) return migrationPromise
  const run = async (): Promise<boolean> => {
    const ls = getLocalStorage()
    if (!ls) return false
    if (!force && hasIndexedDB() && ls.getItem(LEGACY_KEYS.migrated) === '1') return false

    const existingBases = await idbGetAll<Blueprint>('bases')
    const legacyBases = parseBlueprintArray(parseJsonSafe(ls.getItem(LEGACY_KEYS.bases)))
    if (!existingBases.length && legacyBases.length) {
      for (const b of legacyBases) {
        await idbPut('bases', b.baseId, b)
      }
    }

    const existingDrafts = await idbGetAll<Blueprint>('drafts')
    const legacyDrafts = [
      ...readLegacyDrafts(),
      ...parseBlueprintArray(parseJsonSafe(ls.getItem(LEGACY_KEYS.draftsAlt))),
    ]
    const mergedDrafts: Blueprint[] = existingDrafts.length ? existingDrafts : []
    if (!existingDrafts.length && legacyDrafts.length) {
      const seen = new Set<string>()
      for (const d of legacyDrafts) {
        const withId = ensureBlueprintId(d)
        const id = String(withId.blueprintId)
        if (seen.has(id)) continue
        seen.add(id)
        mergedDrafts.push(withId)
      }
      await saveDrafts(mergedDrafts, 'append')
      // Keep the sync startup mirror's IDs aligned with the new records.
      // Do not replace legacy data that contains an unreadable entry.
      const rawDrafts = parseJsonSafe(ls.getItem(LEGACY_KEYS.drafts))
      const rawList = Array.isArray(rawDrafts) ? rawDrafts : rawDrafts ? [rawDrafts] : []
      const normalized = readLegacyDrafts()
      if (rawList.length === normalized.length && rawList.some((d) => !d?.blueprintId)) {
        try {
          const identified = rawList.map((d, i) => ({ ...d, blueprintId: normalized[i].blueprintId }))
          ls.setItem(LEGACY_KEYS.drafts, JSON.stringify(identified))
        } catch {
          // Quota-limited sync storage. The originals are preserved in IndexedDB.
        }
      }
    }

    const existingFolders = await idbGet<FoldersState>('folders', 'state')
    if (!existingFolders) {
      const rawFolders = (parseJsonSafe(ls.getItem(LEGACY_KEYS.folders)) ??
        parseJsonSafe(ls.getItem(LEGACY_KEYS.foldersAlt))) as Partial<FoldersState> | null
      if (rawFolders && Array.isArray(rawFolders.names)) {
        const migrated = migrateFolderKeys(
          { names: rawFolders.names, byId: rawFolders.byId ?? {} },
          mergedDrafts,
        )
        await idbPut('folders', 'state', migrated)
      }
    } else {
      const migrated = migrateFolderKeys(existingFolders, mergedDrafts)
      if (JSON.stringify(migrated) !== JSON.stringify(existingFolders)) {
        await idbPut('folders', 'state', migrated)
      }
    }

    const existingGroups = await idbGetAll<StoredBlueprintGroup>('groups')
    if (!existingGroups.length) {
      const rawGroups = parseJsonSafe(ls.getItem(LEGACY_KEYS.groups))
      if (Array.isArray(rawGroups)) {
        for (const g of rawGroups) {
          if (g && typeof g === 'object' && typeof (g as StoredBlueprintGroup).id === 'string') {
            await idbPut('groups', (g as StoredBlueprintGroup).id, g as StoredBlueprintGroup)
          }
        }
      }
    }

    const existingSnapshots = await idbGetAll<ComparisonSnapshot>('snapshots')
    if (!existingSnapshots.length) {
      const rawSnaps = parseJsonSafe(ls.getItem(LEGACY_KEYS.snapshots))
      if (Array.isArray(rawSnaps)) {
        const limited = enforceSnapshotLimit(rawSnaps as ComparisonSnapshot[])
        for (const s of limited) {
          await idbPut('snapshots', s.id, s)
        }
      }
    }

    const existingStack = await idbGet<DebugStackEntry[]>('debugStack', 'state')
    if (!existingStack) {
      const rawStack = parseJsonSafe(ls.getItem(LEGACY_KEYS.debugStack))
      if (Array.isArray(rawStack) && rawStack.length) {
        await idbPut('debugStack', 'state', rawStack as DebugStackEntry[])
      }
    }

    try {
      if (await openDatabase()) ls.setItem(LEGACY_KEYS.migrated, '1')
    } catch {
      // Ignore quota errors on migration flag.
    }
    return true
  }
  migrationPromise = run().finally(() => { initialLegacyDrafts = undefined })
  return migrationPromise
}

export async function loadBases(): Promise<Blueprint[]> {
  await migrateLegacyLocalStorage()
  return idbGetAll<Blueprint>('bases')
}

export async function saveBases(bases: Blueprint[]): Promise<void> {
  await idbClear('bases')
  for (const base of bases) {
    const doc = ensureBlueprintId(base)
    await idbPut('bases', doc.baseId, doc)
  }
  mirrorBasesToLocalStorage(bases)
}

export async function loadDrafts(): Promise<Blueprint[]> {
  await migrateLegacyLocalStorage()
  return idbGetAll<Blueprint>('drafts')
}

export async function saveDraft(draft: Blueprint): Promise<Blueprint> {
  const doc = ensureBlueprintId(draft)
  await idbPut('drafts', String(doc.blueprintId), doc)
  return doc
}

export async function saveDrafts(drafts: Blueprint[], mode: 'replace' | 'append' = 'replace'): Promise<Blueprint[]> {
  const normalized = drafts.map(ensureBlueprintId)
  const db = await openDatabase()
  if (!db) {
    const next = new Map(mode === 'append' ? ensureMemoryStore('drafts') : [])
    for (const d of normalized) next.set(String(d.blueprintId), cloneValue(d))
    MEMORY_STORES.set('drafts', next)
    return normalized
  }
  const tx = db.transaction('drafts', 'readwrite')
  const store = tx.objectStore('drafts')
  try {
    if (mode === 'replace') store.clear()
    for (const doc of normalized) store.add(doc, String(doc.blueprintId))
  } catch (error) {
    tx.abort()
    throw error
  }
  await txDone(tx)
  return normalized
}

export type DraftEdit =
  | { kind: 'save'; doc: Blueprint; previous?: Blueprint }
  | { kind: 'delete'; previous: Blueprint }

// Compare the asset in the same transaction as the write so a second window
// cannot silently overwrite or delete a newer version.
export async function commitDraftEdit(edit: DraftEdit, next: Blueprint[]): Promise<void> {
  const key = String(edit.kind === 'save' ? edit.doc.blueprintId : edit.previous.blueprintId)
  const db = await openDatabase()
  const ls = getLocalStorage()
  if (!db) {
    if (hasIndexedDB() || !ls) throw new Error('本地数据库暂时无法访问')
    // If localStorage is the only persistent store, quota failures must propagate.
    ls.setItem(LEGACY_KEYS.drafts, JSON.stringify(next))
    if (edit.kind === 'save') await saveDraft(edit.doc)
    else await deleteDraft(key)
    return
  }
  const tx = db.transaction('drafts', 'readwrite')
  const done = txDone(tx)
  const store = tx.objectStore('drafts')
  const request = store.get(key)
  let conflict = false
  request.onsuccess = () => {
    const previous = edit.previous
    const current: Blueprint | undefined = request.result
    if (current?.updatedAt !== previous?.updatedAt || current?.name !== previous?.name) {
      conflict = true
      tx.abort()
      return
    }
    try {
      if (edit.kind === 'save') store.put(edit.doc, key)
      else store.delete(key)
    } catch {
      tx.abort()
    }
  }
  await done.catch((error) => {
    if (conflict) throw new Error('该蓝图已在其他窗口更改，请另存为或重新加载')
    throw error
  })
  try {
    ls?.setItem(LEGACY_KEYS.drafts, JSON.stringify(next))
  } catch {
    // IndexedDB is authoritative. Preserve a startup preview even when the
    // growing library no longer fits into the synchronous cache.
    try {
      ls?.setItem(LEGACY_KEYS.drafts, JSON.stringify(next.slice(0, 1)))
    } catch {
      // The cache is optional and its failure cannot undo the commit.
    }
  }
}

export async function deleteDraft(blueprintId: string): Promise<void> {
  await idbDelete('drafts', blueprintId)
}

export async function loadFolders(): Promise<FoldersState> {
  await migrateLegacyLocalStorage()
  const state = await idbGet<FoldersState>('folders', 'state')
  return state ? { names: [...state.names], byId: { ...state.byId } } : { names: [], byId: {} }
}

export async function saveFolders(folders: FoldersState, drafts?: Blueprint[]): Promise<FoldersState> {
  const next = drafts ? migrateFolderKeys(folders, drafts) : folders
  await idbPut('folders', 'state', next)
  return next
}

export async function loadGroups(): Promise<StoredBlueprintGroup[]> {
  await migrateLegacyLocalStorage()
  return idbGetAll<StoredBlueprintGroup>('groups')
}

export async function saveGroups(groups: StoredBlueprintGroup[]): Promise<void> {
  await idbClear('groups')
  for (const g of groups) {
    await idbPut('groups', g.id, g)
  }
}

export async function loadSnapshots(groupKey?: string): Promise<ComparisonSnapshot[]> {
  await migrateLegacyLocalStorage()
  const all = await idbGetAll<ComparisonSnapshot>('snapshots')
  const sorted = all.sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt))
  return groupKey ? sorted.filter((s) => s.groupKey === groupKey) : sorted
}

export async function saveSnapshot(
  snapshot: ComparisonSnapshot,
  maxPerKey = MAX_SNAPSHOTS_PER_KEY,
  maxGlobal = MAX_SNAPSHOTS_GLOBAL,
): Promise<ComparisonSnapshot[]> {
  const current = await idbGetAll<ComparisonSnapshot>('snapshots')
  const nextList = enforceSnapshotLimit(
    [snapshot, ...current.filter((s) => s.id !== snapshot.id)],
    maxPerKey,
    maxGlobal,
  )
  await saveSnapshots(nextList, maxPerKey, maxGlobal)
  return nextList
}

export async function saveSnapshots(
  snapshots: ComparisonSnapshot[],
  maxPerKey = MAX_SNAPSHOTS_PER_KEY,
  maxGlobal = MAX_SNAPSHOTS_GLOBAL,
): Promise<ComparisonSnapshot[]> {
  const kept = enforceSnapshotLimit(snapshots, maxPerKey, maxGlobal)
  await idbClear('snapshots')
  for (const snap of kept) {
    await idbPut('snapshots', snap.id, snap)
  }
  return kept
}

export async function deleteSnapshot(snapshotId: string): Promise<void> {
  await idbDelete('snapshots', snapshotId)
}

export async function loadDebugStack(): Promise<DebugStackEntry[]> {
  await migrateLegacyLocalStorage()
  return (await idbGet<DebugStackEntry[]>('debugStack', 'state')) ?? []
}

export async function saveDebugStack(stack: DebugStackEntry[]): Promise<void> {
  await idbPut('debugStack', 'state', stack.slice(-8))
}

export async function clearDebugStack(): Promise<void> {
  await idbDelete('debugStack', 'state')
}

export async function loadAllWorkbenchData(): Promise<AllWorkbenchData> {
  await migrateLegacyLocalStorage()
  const [bases, drafts, folders, groups, snapshots, debugStack] = await Promise.all([
    idbGetAll<Blueprint>('bases'),
    idbGetAll<Blueprint>('drafts'),
    idbGet<FoldersState>('folders', 'state'),
    idbGetAll<StoredBlueprintGroup>('groups'),
    idbGetAll<ComparisonSnapshot>('snapshots'),
    idbGet<DebugStackEntry[]>('debugStack', 'state'),
  ])
  return {
    bases,
    drafts,
    folders: folders ?? { names: [], byId: {} },
    groups,
    snapshots: snapshots.sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt)),
    debugStack: debugStack ?? [],
  }
}
