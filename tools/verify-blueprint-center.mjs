import assert from 'node:assert/strict'
import { chromium } from 'playwright'

// A fresh browser profile keeps the real user's drafts, folders and favorites untouched.
const base = process.env.AIC_URL ?? 'http://127.0.0.1:18790'
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
page.setDefaultTimeout(15000)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
const center = page.getByRole('dialog', { name: '蓝图库与蓝图组' })
const cards = center.locator('[data-blueprint-id]')
const card = (id) => center.locator('[data-blueprint-id="' + id + '"]')
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const query = center.getByPlaceholder('搜索产线或基地')
const detail = center.getByLabel('蓝图快速分析')
const editor = page.locator('header').getByLabel('蓝图名称', { exact: true })
const tab = (name) => center.getByRole('tab', { name }).click()

async function saveAndReturn(name) {
  await page.locator('header .stackBackBtn').waitFor()
  await editor.fill(name)
  await page.getByTitle('存在未保存修改').waitFor()
  assert.equal(await editor.inputValue(), name)
  await page.getByTitle('保存草稿 Ctrl+S').click()
  await page.getByText('已保存蓝图「' + name + '」').waitFor()
  await page.locator('header .stackBackBtn').click()
  await center.waitFor()
  await tab('本机草稿')
  await query.fill(name)
  await cards.first().waitFor()
  assert.equal(await cards.count(), 1)
  assert.equal(await cards.locator('.libraryRow b').textContent(), name)
  return cards.getAttribute('data-blueprint-id')
}

try {
  const { library } = await (await page.request.get(base + '/manifest.json')).json()
  const { modularLines, techLab } = await (await page.request.get(base + '/api/getpresets')).json()
  const samples = ['shoudun-raw', 'shoudun-full', 'shoudun-blocked', 'shoudun-recovery', 'example', 'redstone-marquee']
  const expected = [
    ...library.map((entry) => entry.id || entry.url),
    ...samples.map((id) => 'sample:' + id),
    ...[...modularLines, ...techLab].map((entry) => 'preset:' + entry.id),
  ]
  assert.equal(library.length, 601)
  assert.equal(new Set(expected).size, expected.length)
  await page.goto(base)
  await page.locator('canvas').first().waitFor()
  await page.keyboard.press('F1')
  await center.locator('.pages').getByText('共 ' + expected.length + ' 项').waitFor()
  const ids = []
  const next = button(center, '下一页')
  for (;;) {
    ids.push(...await cards.evaluateAll((rows) => rows.map((row) => row.dataset.blueprintId)))
    assert.ok(ids.length <= expected.length, '重复翻页')
    if (await next.isDisabled()) break
    await next.click()
  }
  assert.deepEqual(ids.sort(), expected.sort())
  console.log('PASS 从界面逐页核对', ids.length, '张蓝图，包含全部清单、预设及示例')

  const selected = library.find((entry) => entry.source === 'blueprints' && entry.mainInputs.length)
  await query.fill(selected.name + ' ' + selected.mainInputs[0])
  const original = card(selected.id)
  await original.waitFor()
  assert.equal(await cards.count(), 1)
  await original.getByTitle('加入收藏').click()
  await query.clear()
  await tab('我的收藏')
  assert.equal(await cards.count(), 1)
  await original.getByTitle('取消收藏').waitFor()
  const preview = original.getByTitle('快速分析此蓝图')
  await preview.click()
  await button(detail, '查看蓝图详情').waitFor()
  assert.equal(await detail.locator('.bpMap rect').count(), selected.entityCount)
  await preview.dblclick()
  await button(detail, '放大预览').click()
  await detail.getByText('140%', { exact: true }).waitFor()
  await button(detail, '恢复全图').click()
  await button(detail, '物料').click()
  await detail.getByText('理论产出 / 分').waitFor()
  await button(detail, '设备').click()
  await detail.locator('.bpItemLine').first().click()
  assert.ok(await detail.locator('.bpMap g[opacity="0.23"]').count())
  await button(detail, '返回蓝图库').click()
  console.log('PASS 搜索、收藏、快速预览、详情缩放、物料及设备高亮')

  await original.getByTitle('编辑副本').click()
  await center.waitFor({ state: 'hidden' })
  const savedId = await saveAndReturn('验收 · 布局副本')
  assert.ok(savedId && savedId !== selected.id)
  await card(savedId).getByTitle('编辑蓝图').click()
  await center.waitFor({ state: 'hidden' })
  assert.equal(await editor.inputValue(), '验收 · 布局副本')
  assert.equal(await saveAndReturn('验收 · 已修改'), savedId)
  await page.reload()
  await page.locator('canvas').first().waitFor()
  await page.keyboard.press('F1')
  await tab('本机草稿')
  await card(savedId).getByText('验收 · 已修改', { exact: true }).waitFor()
  assert.equal(await cards.count(), 1)
  await tab('我的收藏')
  await original.getByTitle('取消收藏').waitFor()
  assert.equal(await original.locator('.libraryRow b').textContent(), selected.name)
  await original.getByTitle('取消收藏').click()
  await original.waitFor({ state: 'detached' })
  assert.deepEqual(errors, [])
  console.log('PASS 编辑内置副本、原 ID 更新草稿、重载后验证草稿和收藏、原图未变')
} finally {
  await browser.close()
}
