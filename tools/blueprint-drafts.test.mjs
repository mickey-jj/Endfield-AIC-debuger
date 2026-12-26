import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  commitDraftEdit, ensureBlueprintId, LEGACY_KEYS, loadAllWorkbenchData, loadDrafts,
  readLegacyDrafts, setFolderForBlueprint,
} from '../frontend/src/api/storage.ts'
import { empty, example } from '../frontend/src/pages/workbench/demo.ts'
import {
  availableDraftName, draftNameTaken, replaceDraft, selectionDraft,
} from '../frontend/src/pages/workbench/drafts.ts'

test('same title does not identify the asset, and copies get unique titles', () => {
  const a = empty('精炼线')
  const b = empty('精炼线')
  const renamed = { ...a, name: '第二版' }
  const list = replaceDraft([a, b], renamed)
  assert.deepEqual(list, [renamed, b])
  assert.equal(draftNameTaken(list, ' 精炼线 ', a.blueprintId), true)
  assert.equal(draftNameTaken(list, '精炼线', b.blueprintId), false)
  assert.equal(availableDraftName([...list, empty('精炼线 (2)')], '精炼线'), '精炼线 (3)')
  const copy = ensureBlueprintId({ ...renamed, blueprintId: undefined })
  assert.notEqual(copy.blueprintId, a.blueprintId)
})

test('selection preserves internal endpoints, order, configuration and extension fields only for selected entities', () => {
  const doc = example()
  const [a, b, c] = doc.entityOrder
  const port = (entityId) => ({ entityId, slotId: 'slot', storageSlotGroupId: 'group' })
  const internal = { source: port(a), target: port(b), metadata: 'persistent' }
  doc.slotLinks = [internal, { source: port(b), target: port(c) }]
  doc.aicAreas = [{ name: '产区', ids: [a, b, c] }, { name: '外部', ids: [c] }]
  doc.custom = { key: 'preserve' }
  const part = selectionDraft(doc, [b, a])
  assert.deepEqual(part.entityOrder, [a, b])
  assert.deepEqual(part.slotLinks, [internal])
  assert.deepEqual(part.aicAreas, [{ name: '产区', ids: [a, b] }])
  assert.deepEqual(part.custom, doc.custom)
  assert.deepEqual(part.entities[a], doc.entities[a])
  assert.ok(doc.entities[c])
  assert.equal(doc.aicAreas.length, 2)
})

test('legacy drafts survive migration, rename, failed quota write and single-ID deletion', async (t) => {
  const { blueprintId: _id, ...legacy } = empty('旧仓库')
  const records = new Map([
    [LEGACY_KEYS.drafts, JSON.stringify([legacy, {}, empty('旧仓库')])],
    [LEGACY_KEYS.folders, JSON.stringify({ names: ['产线'], byId: { 'draft:旧仓库': '产线' } })],
  ])
  const localStorage = {
    getItem: (k) => records.get(k) ?? null,
    setItem: (k, v) => records.set(k, v),
  }
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: localStorage })
  t.after(() => {
    if (oldStorage) Object.defineProperty(globalThis, 'localStorage', oldStorage)
    else delete globalThis.localStorage
  })
  const startup = readLegacyDrafts()
  const { drafts, folders } = await loadAllWorkbenchData()
  assert.equal(drafts.length, 2)
  assert.equal(drafts[0].blueprintId, startup[0].blueprintId)
  const [first, second] = drafts
  const renamed = { ...first, name: '新仓库' }
  assert.equal(folders.byId[renamed.blueprintId], '产线')
  await commitDraftEdit({ kind: 'save', doc: renamed, previous: first }, [renamed, second])
  const before = records.get(LEGACY_KEYS.drafts)
  const setItem = localStorage.setItem
  localStorage.setItem = () => { throw new Error('quota') }
  await assert.rejects(commitDraftEdit({ kind: 'delete', previous: renamed }, [second]), /quota/)
  assert.equal(records.get(LEGACY_KEYS.drafts), before)
  assert.deepEqual(await loadDrafts(), [renamed, second])
  localStorage.setItem = setItem
  await commitDraftEdit({ kind: 'delete', previous: renamed }, [second])
  assert.deepEqual(await loadDrafts(), [second])
  assert.deepEqual(setFolderForBlueprint(folders, renamed.blueprintId, null).byId, {})
})
