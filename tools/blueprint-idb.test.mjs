import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { chromium } from 'playwright'

test('IndexedDB keeps homonyms distinct and rejects stale writes without damaging either draft', async (t) => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.route('http://localhost/**', (route) => route.fulfill({ contentType: 'text/html', body: '<html></html>' }))
  await page.goto('http://localhost/')
  const bundle = await build({
    entryPoints: ['frontend/src/api/storage.ts'],
    bundle: true, write: false, format: 'iife', globalName: 'storage',
  })
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  const check = await page.evaluate(async () => {
    const { saveDrafts, commitDraftEdit, loadDrafts, LEGACY_KEYS } = window.storage
    const first = {
      blueprintId: 'A', schemaVersion: 7, name: '测试', baseId: 'draft_box',
      entities: {}, entityOrder: [], slotLinks: [], updatedAt: 'one',
    }
    const second = { ...first, blueprintId: 'B' }
    await saveDrafts([first, second])
    const updated = { ...first, updatedAt: 'two', name: '新名字' }
    await commitDraftEdit({ kind: 'save', doc: updated, previous: first }, [updated, second])
    const stale = await Promise.allSettled([
      commitDraftEdit({ kind: 'delete', previous: first }, [second]),
      commitDraftEdit({ kind: 'save', previous: first, doc: first }, [first, second]),
      saveDrafts([second, { ...first, nonCloneable: () => {} }]),
    ])
    const snapshots = {
      results: stale.map((r) => r.status),
      names: (await loadDrafts()).map((d) => d.name),
      mirrored: JSON.parse(localStorage.getItem(LEGACY_KEYS.drafts)).map((d) => d.name),
    }
    await commitDraftEdit({ kind: 'delete', previous: updated }, [second])
    return { ...snapshots, remaining: (await loadDrafts()).map((d) => d.blueprintId) }
  })
  assert.deepEqual(check, {
    results: ['rejected', 'rejected', 'rejected'],
    names: ['新名字', '测试'],
    mirrored: ['新名字', '测试'],
    remaining: ['B'],
  })
})
