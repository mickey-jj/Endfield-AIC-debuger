import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 810 } })
page.setDefaultTimeout(30000)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' })
const builder = page.getByLabel('终端蓝图自建')
const open = async () => {
  await page.keyboard.press('F1')
  await button('蓝图自建').click()
  await builder.getByText('终端产物 · 39').waitFor()
}
try {
  await page.goto(process.env.AIC_URL ?? 'http://127.0.0.1:18790')
  await page.locator('canvas').first().waitFor()
  const original = await page.getByLabel('蓝图名称').inputValue()
  const previous = await page.getByLabel('仿真秒数').inputValue()
  await open()
  const search = page.getByPlaceholder('产物、原料或 ID')
  await search.fill('item_equip_script_3')
  await button('高晶装备原件').click()
  await button(/满速省地.*720 格.*12 口/).click()
  await button(/满速省口.*750 格.*10 口/).click()
  await builder.getByText(/30 × 25 格/).waitFor()
  await search.fill('不存在的产物')
  await page.getByText(/没有匹配的产线/).waitFor()
  await search.fill('')
  await button('高容武陵电池').click()
  await builder.getByText(/衡息壤需预先加工/).waitFor()
  await button('中容武陵电池').click()
  await button(/满速防爆/).click()
  await builder.getByText(/满仓转产致密源石粉末/).waitFor()
  const image = builder.locator('img[alt$="布局"]')
  await image.evaluate((img) => img.decode())
  assert.ok(await image.evaluate((img) => img.naturalWidth > 0))
  assert.equal(await builder.evaluate((e) => e.scrollWidth <= e.clientWidth), true)
  if (process.env.AIC_CAPTURE) await page.screenshot({ path: '.local/term-ui.png' })
  const next = page.waitForRequest((r) => r.url().endsWith('/api/replayindustrial'))
  await button(/满仓压测 · 780 秒/).click()
  const body = (await next).postDataJSON()
  assert.equal(body.blueprint.aicWarehouse.stock.item_proc_battery_5, 90000)
  assert.match(body.blueprint.name, /满仓转产致密源石粉末/)
  assert.equal(body.seconds, 780)
  assert.ok(
    Object.values(body.blueprint.entities).some(
      (e) => e.definitionId === 'log_splitter' && e.config.customPortPriorityGroups,
    ),
  )
  assert.ok(!body.strictBase)
  await page.locator('.app[data-run=ready]').waitFor()
  await button(/返回上层/).click()
  assert.equal(await page.getByLabel('蓝图名称').inputValue(), original)
  assert.equal(await page.getByLabel('仿真秒数').inputValue(), previous)
  await open()
  await button('中容武陵电池').click()
  await button(/最小实现/).click()
  await button('独立调试').click()
  await button(/返回上层/).waitFor()
  assert.equal(await page.getByLabel('蓝图名称').inputValue(), '中容武陵电池 · 最小实现')
  assert.deepEqual(errors, [])
  console.log('PASS 终端蓝图搜索、面积与取货口对比、预览、满仓副本回放、返回和独立调试')
} finally {
  await browser.close()
}
