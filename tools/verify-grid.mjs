import { chromium } from 'playwright'
import assert from 'node:assert/strict'

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(10000)
  await page.goto(process.env.AIC_URL ?? 'http://127.0.0.1:18790')
  await page.locator('canvas').waitFor()
  const grid = page.getByTitle('地区电网与备用电源')
  const panel = page.getByRole('dialog', { name: '地区电网' })
  await grid.click()
  await panel.getByLabel('模拟地区电网').check()
  await panel.getByLabel(/基础供电/).fill('0')
  await panel.getByLabel(/初始存电/).fill('0')
  await panel.getByLabel(/在线自动/).uncheck()
  await panel.getByText('应用到画布').click()
  await page.getByTitle('产线概览', {exact:true}).click()
  await page.locator('.right').getByText(/精炼炉 · furnace1/).click()
  await page.getByLabel('仿真秒数').fill('4')
  const waiting = page.waitForResponse(r => r.url().endsWith('/replayindustrial'))
  await page.getByRole('button', {name:'运行仿真', exact:true}).click()
  await waiting
  await page.locator('.app[data-run="ready"]').waitFor()
  await page.getByTitle('到最新帧').click()
  assert.match(await grid.innerText(), /停电/)
  assert.match(await page.locator('.right').innerText(), /地区停电/)
  await grid.click()
  assert.match(await panel.innerText(), /地区停电/)
  assert.match(await panel.innerText(), /发电 0 kW.*负载 [1-9]/)
  assert.equal(await panel.getByLabel(/在线自动/).isChecked(), false)
  await panel.getByText('关闭', {exact:true}).click()
  console.log('PASS grid settings, blackout and replay cause')

  const imported = page.waitForResponse(r => r.url().endsWith('/normalizeindustrialblueprint'))
  await page.locator('input[type=file]').setInputFiles('docs/单块电池停电验收.json')
  await imported
  await page.locator('.status').getByText('49 实体', { exact: true }).waitFor()
  await page.getByLabel('仿真秒数').fill('60')
  await page.getByRole('button', {name:'运行仿真', exact:true}).click()
  await page.locator('.app[data-run="ready"]').waitFor()
  await page.getByTitle('到最新帧').click()
  for (const [tick, supply, stored, state] of [
    [160, 420, 1170, '正常供电'],
    [161, 200, 1163.75, '正常供电'],
    [179, 200, 61.25, '正常供电'],
    [180, 200, 0, '地区停电'],
  ]) {
    await page.getByLabel('跳转拍号').fill(String(tick))
    await page.locator(`.app[data-tick="${tick}"]`).waitFor()
    await grid.click()
    const text = await panel.innerText()
    assert.ok(text.includes(state) && text.includes(`发电 ${supply} kW`) && text.includes(`核心存电 ${stored} /`), text)
    await panel.getByText('关闭', {exact:true}).click()
  }
  console.log('PASS imported single battery scenario and exact boundary seeks')
} finally {
  await browser.close()
}
