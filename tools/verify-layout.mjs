import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'

const base = process.env.AIC_URL ?? 'http://127.0.0.1:18790'

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    const st = statSync(full)
    if (st.isDirectory()) walk(full, out)
    else if (/\.(ts|tsx|css|js|jsx|mjs)$/.test(name)) out.push(full)
  }
  return out
}

function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
}

// 1. Static audit of frontend/src/
const files = walk('frontend/src')
const violations = []
const patterns = [
  { name: 'native-dialog-window', re: /\bwindow\.(alert|confirm|prompt)\s*\(/ },
  { name: 'native-dialog-bare', re: /(?<![.\w$])(alert|confirm|prompt)\s*\(/ },
  { name: 'css-zoom', re: /\bzoom\s*:/ },
  { name: 'css-scale-var', re: /--scale\b/ },
  { name: 'banned-abbr', re: /快析|待核|实产/ },
]

for (const file of files) {
  const raw = readFileSync(file, 'utf8')
  const cleaned = stripComments(raw)
  const lines = cleaned.split(/\r?\n/)
  lines.forEach((line, idx) => {
    for (const { name, re } of patterns) {
      if (re.test(line)) {
        // Allow DialogContextValue method definitions/calls like `dialog.confirm(` or `prompt: (` or `confirm: (`
        if (name === 'native-dialog-bare' && /(?:\b(?:async\s+)?(?:function\s+)?(alert|confirm|prompt)\s*\([^)]*:|^\s*(alert|confirm|prompt)\s*\(\s*\{)/.test(line)) {
          continue
        }
        violations.push(`${file}:${idx + 1} [${name}] ${line.trim()}`)
      }
    }
  })
}
assert.deepEqual(violations, [], `Static audit violations:\n${violations.join('\n')}`)
console.log('PASS static audit: 0 native dialogs, 0 zoom:, 0 --scale, 0 banned abbreviations')

// 2. Line-count audit
const countLines = (p) => readFileSync(p, 'utf8').split(/\r?\n/).length
const workbenchLines = countLines('frontend/src/pages/workbench/Workbench.tsx')
const styleLines = countLines('frontend/src/style.css')
const studioLines = countLines('frontend/src/studio.css')
const interiorLines = countLines('frontend/src/interior.css')
const cssTotal = styleLines + studioLines + interiorLines

assert.ok(workbenchLines <= 400, `Workbench.tsx too long: ${workbenchLines} > 400`)
assert.ok(cssTotal <= 1500, `Custom CSS too long: ${cssTotal} > 1500`)
console.log(
  `PASS line counts: Workbench.tsx=${workbenchLines} (<=400), CSS=${cssTotal} (style=${styleLines} + studio=${studioLines} + interior=${interiorLines} <=1500)`,
)

// 3. Manifest count check
const manifest = JSON.parse(readFileSync('dist/manifest.json', 'utf8'))
assert.ok(manifest.library.length >= 420, `manifest.library expected >= 420, got ${manifest.library.length}`)
console.log(`PASS manifest library count: ${manifest.library.length} (>=420)`)

function rectsOverlap(a, b, tolerance = 1) {
  return (
    a.x + a.width - tolerance > b.x &&
    b.x + b.width - tolerance > a.x &&
    a.y + a.height - tolerance > b.y &&
    b.y + b.height - tolerance > a.y
  )
}

async function checkVisibleBox(locator) {
  const count = await locator.count()
  if (!count) return null
  const el = locator.first()
  if (!(await el.isVisible())) return null
  return el.boundingBox()
}

// 4. Playwright multi-resolution layout, zero-jump, library perf, rename persistence, and 50MB IndexedDB
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
const viewports = [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
]

try {
  for (const vp of viewports) {
    const context = await browser.newContext({ viewport: vp })
    const page = await context.newPage()
    page.setDefaultTimeout(20000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))

    await page.goto(base)
    await page.locator('canvas').waitFor()
    await page.waitForTimeout(250)

    // Zero hidden [role="dialog"] when no modal is open
    const hiddenDialogs = await page.evaluate(() => {
      return [...document.querySelectorAll('[role="dialog"]')].filter((el) => {
        const s = getComputedStyle(el)
        return s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0
      }).length
    })
    assert.equal(hiddenDialogs, 0, `${vp.width}x${vp.height}: found hidden [role="dialog"]`)
    assert.equal(await page.locator('[role="dialog"]').count(), 0, `${vp.width}x${vp.height}: unexpected open dialog on load`)

    // Zero topbar horizontal overflow / wrapping
    const topbarCheck = await page.evaluate(() => {
      const header = document.querySelector('header.topbar')
      if (!header) return { ok: false, reason: 'missing header.topbar' }
      const hr = header.getBoundingClientRect()
      const overflow = header.scrollWidth > header.clientWidth + 1
      const outside = []
      const wrapped = []
      for (const btn of header.querySelectorAll('button')) {
        const r = btn.getBoundingClientRect()
        if (r.width === 0 || r.height === 0) continue
        if (r.left < hr.left - 1 || r.right > hr.right + 1 || r.top < hr.top - 1 || r.bottom > hr.bottom + 1) {
          outside.push({ text: btn.innerText.trim(), rect: r.toJSON(), header: hr.toJSON() })
        }
        if (r.height > hr.height + 1) {
          wrapped.push({ text: btn.innerText.trim(), height: r.height })
        }
      }
      return {
        ok: !overflow && outside.length === 0 && wrapped.length === 0,
        scrollWidth: header.scrollWidth,
        clientWidth: header.clientWidth,
        outside,
        wrapped,
      }
    })
    assert.ok(topbarCheck.ok, `${vp.width}x${vp.height} topbar issue: ${JSON.stringify(topbarCheck)}`)

    // Zero floating overlay overlap
    const candidates = [
      ['utility', page.locator('.utility')],
      ['buildDock', page.locator('.buildDock, .dock')],
      ['player', page.locator('footer')],
      ['zoom', page.locator('.zoomControls, .zoom')],
      ['status', page.locator('.status')],
    ]
    const boxes = []
    for (const [name, loc] of candidates) {
      const box = await checkVisibleBox(loc)
      if (box && box.width > 0 && box.height > 0) boxes.push({ name, box })
    }
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        // Note: .status sits cleanly in its own footer/bar; flag overlaps between floating overlays
        assert.ok(
          !rectsOverlap(boxes[i].box, boxes[j].box),
          `${vp.width}x${vp.height} overlay overlap: ${boxes[i].name} ${JSON.stringify(boxes[i].box)} vs ${boxes[j].name} ${JSON.stringify(boxes[j].box)}`,
        )
      }
    }

    // 0 px canvas height delta switching 搭建 -> 仿真 -> 分析 -> 搭建
    const getCanvasHeight = () => page.locator('canvas').evaluate((el) => el.getBoundingClientRect().height)
    const modeBar = page.locator('.modeBar')
    const h0 = await getCanvasHeight()
    await modeBar.getByRole('button', { name: '仿真', exact: true }).click()
    await page.waitForTimeout(80)
    const h1 = await getCanvasHeight()
    await modeBar.getByRole('button', { name: '分析', exact: true }).click()
    await page.waitForTimeout(80)
    const h2 = await getCanvasHeight()
    await modeBar.getByRole('button', { name: '搭建', exact: true }).click()
    await page.waitForTimeout(80)
    const h3 = await getCanvasHeight()

    assert.equal(Math.abs(h1 - h0), 0, `${vp.width}x${vp.height} canvas height delta 搭建->仿真: ${h1 - h0}px`)
    assert.equal(Math.abs(h2 - h0), 0, `${vp.width}x${vp.height} canvas height delta 搭建->分析: ${h2 - h0}px`)
    assert.equal(Math.abs(h3 - h0), 0, `${vp.width}x${vp.height} canvas height delta 搭建->搭建: ${h3 - h0}px`)

    assert.deepEqual(errors, [], `${vp.width}x${vp.height} page errors: ${errors.join('; ')}`)
    console.log(`PASS viewport ${vp.width}x${vp.height}: topbar ok, 0 overlap, 0px canvas delta (h=${h0}), 0 hidden dialogs`)
    await context.close()
  }

  // 5. Library thumbnails, filter/sort < 30ms, folder+rename persistence, and >= 50 MB IndexedDB round-trip
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))

  await page.goto(base)
  await page.locator('canvas').waitFor()

  // Save a draft from the initial base so we can assign it to a folder and rename it
  await page.getByLabel('基地管理').selectOption('wuling_protocol_core')
  await page.locator('.status').getByText('47 实体', { exact: true }).waitFor()
  await page.keyboard.press('Control+s')
  await page.waitForTimeout(200)

  // Open Library
  await page.locator('header').getByText('蓝图库').click()
  const libDialog = page.getByRole('dialog', { name: '蓝图库与蓝图组' })
  await libDialog.waitFor()

  // Confirm >= 420 entries rendered in counts & SVG thumbnails present
  const totalCountText = await libDialog.locator('.head').innerText()
  const m = totalCountText.match(/\/\s*(\d+)/)
  assert.ok(m && Number(m[1]) >= 420, `Library visible entries expected >= 420, got ${totalCountText}`)
  const svgRectCount = await libDialog.locator('svg rect').count()
  assert.ok(svgRectCount > 0, 'Library should render safe SVG thumbnails (<rect>)')

  // Measure warm filter/sort DOM latency inside the browser (< 30ms)
  const perfMs = await page.evaluate(async () => {
    const sortSelect = document.querySelector('select[aria-label="排序方式"]')
    const searchInput = document.querySelector('input[placeholder="搜索产线或基地"]')
    if (!sortSelect || !searchInput) return { error: 'missing controls' }

    const nativeValueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    const measureStep = (fn) =>
      new Promise((resolve) => {
        const t0 = performance.now()
        fn()
        requestAnimationFrame(() => {
          resolve(performance.now() - t0)
        })
      })

    // Warm up once
    await measureStep(() => {
      sortSelect.value = 'count'
      sortSelect.dispatchEvent(new Event('change', { bubbles: true }))
    })
    const sortMs = await measureStep(() => {
      sortSelect.value = 'power'
      sortSelect.dispatchEvent(new Event('change', { bubbles: true }))
    })
    const filterMs = await measureStep(() => {
      nativeValueSetter.call(searchInput, '电池')
      searchInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    // Reset
    await measureStep(() => {
      nativeValueSetter.call(searchInput, '')
      searchInput.dispatchEvent(new Event('input', { bubbles: true }))
      sortSelect.value = 'default'
      sortSelect.dispatchEvent(new Event('change', { bubbles: true }))
    })
    return { sortMs, filterMs }
  })
  assert.ok(!perfMs.error, perfMs.error)
  assert.ok(perfMs.sortMs < 30, `Library sort took ${perfMs.sortMs.toFixed(2)}ms (>= 30ms)`)
  assert.ok(perfMs.filterMs < 30, `Library filter took ${perfMs.filterMs.toFixed(2)}ms (>= 30ms)`)
  console.log(`PASS library perf: count=${m[1]}, svgRects=${svgRectCount}, sort=${perfMs.sortMs.toFixed(2)}ms, filter=${perfMs.filterMs.toFixed(2)}ms`)

  // Draft folder assignment + rename via DialogHost prompt + reload persistence
  await libDialog.getByRole('button', { name: '新建文件夹', exact: true }).click()
  await page.getByLabel('文件夹名称', { exact: true }).fill('布局验收文件夹')
  await page.getByRole('button', { name: '创建', exact: true }).click()
  await libDialog.getByRole('tab', { name: /本机草稿/ }).click()
  await libDialog.getByLabel('文件夹', { exact: true }).selectOption('*')

  const firstDraftRow = libDialog.locator('.libraryRow').first()
  const origDraftName = (await firstDraftRow.locator('b').innerText()).trim()
  await libDialog.getByLabel(`移动 ${origDraftName}`, { exact: true }).selectOption('布局验收文件夹')
  await libDialog.getByLabel(`重命名 ${origDraftName}`, { exact: true }).click()
  await page.getByLabel('新草稿名称', { exact: true }).fill('已重命名验收草稿')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await page.waitForTimeout(250)

  // Reload and confirm renamed draft remains in its original folder
  await page.reload()
  await page.locator('canvas').waitFor()
  await page.locator('header').getByText('蓝图库').click()
  const libAfter = page.getByRole('dialog', { name: '蓝图库与蓝图组' })
  await libAfter.waitFor()
  await libAfter.getByLabel('文件夹', { exact: true }).selectOption('布局验收文件夹')
  await libAfter.locator('.libraryRow').filter({ hasText: '已重命名验收草稿' }).waitFor()
  assert.equal(await libAfter.locator('.libraryRow').count(), 1)
  console.log('PASS draft rename via DialogHost preserves folder membership across reload')

  // >= 50 MB synthetic payload round-trip in IndexedDB aic-workbench-db (and clean up)
  const idbResult = await page.evaluate(async () => {
    const key = '__layout_test_50mb__'
    const targetBytes = 52 * 1024 * 1024
    const chunk = 'A'.repeat(1024 * 1024)
    const bigPayload = chunk.repeat(52)

    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('aic-workbench-db', 1)
      req.onupgradeneeded = () => {
        const d = req.result
        for (const s of ['bases', 'drafts', 'folders', 'groups', 'snapshots', 'debugStack']) {
          if (!d.objectStoreNames.contains(s)) d.createObjectStore(s)
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })

    const t0 = performance.now()
    await new Promise((resolve, reject) => {
      const tx = db.transaction('drafts', 'readwrite')
      tx.objectStore('drafts').put({ id: key, name: '50MB测试', blob: bigPayload }, key)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
    const writeMs = performance.now() - t0

    const t1 = performance.now()
    const readBack = await new Promise((resolve, reject) => {
      const tx = db.transaction('drafts', 'readonly')
      const req = tx.objectStore('drafts').get(key)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    const readMs = performance.now() - t1

    // Clean up test record
    await new Promise((resolve, reject) => {
      const tx = db.transaction('drafts', 'readwrite')
      tx.objectStore('drafts').delete(key)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()

    return {
      writtenLen: bigPayload.length,
      readLen: readBack?.blob?.length ?? -1,
      targetBytes,
      writeMs,
      readMs,
    }
  })
  assert.equal(idbResult.readLen, idbResult.writtenLen)
  assert.ok(idbResult.readLen >= 50 * 1024 * 1024)
  console.log(
    `PASS IndexedDB 52 MiB round-trip in aic-workbench-db (write=${idbResult.writeMs.toFixed(1)}ms, read=${idbResult.readMs.toFixed(1)}ms, cleaned up)`,
  )

  assert.deepEqual(errors, [], `Library/IDB page errors: ${errors.join('; ')}`)
  await context.close()
} finally {
  await browser.close()
}
