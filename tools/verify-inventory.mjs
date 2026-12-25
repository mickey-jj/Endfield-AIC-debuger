import { scene, device } from './storage-scenes.mjs'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const b = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
const page = await b.newPage({ viewport: { width: 1440, height: 900 } })
page.setDefaultTimeout(10000)
page.on('dialog', (d) => d.accept())
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
const base = () =>
  page.evaluate(() =>
    JSON.parse(localStorage.getItem('aic.bases.v1')).find((d) => d.baseId === 'wuling_heart_repair_station'),
  )
const button = (name) => page.getByRole('button', { name, exact: true })
const get = () => page.evaluate(() => JSON.parse(localStorage.getItem('aic.bases.v1'))[0])
try {
  await page.goto(process.env.AIC_URL ?? 'http://127.0.0.1:18790')
  const canvas = page.locator('canvas')
  await canvas.waitFor()
  await button('仓库').click()
  await page.getByLabel('初始库存 item_iron_ore').fill('73')
  await page.getByLabel('外部产量 item_iron_ore').fill('37')
  await page.getByRole('checkbox', { name: /将 .*取货口/ }).check()
  await page.screenshot({ path: '.local/stock21.png' })
  await button('应用到初始状态').click()
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('aic.bases.v1'))[0].aicWarehouse?.stock.item_iron_ore === 73,
  )
  assert.equal((await get()).slotLinks.length, 3)
  await page.getByTitle('撤销').click()
  assert.equal((await get()).aicWarehouse, undefined)
  await page.getByTitle('重做').click()
  await page.reload()
  await canvas.waitFor()
  await button('仓库').click()
  assert.equal(await page.getByLabel('外部产量 item_iron_ore').inputValue(), '37')
  await button('取消').click()
  await page.getByLabel('仿真秒数').fill('6')
  await button('运行仿真').click()
  await page.locator('.app[data-run=ready]').waitFor()
  await page.getByTitle('到最新帧').click()
  assert.match(await page.locator('.streamInfo').innerText(), /运输 [1-9]/)
  await button('搭建').click()
  await page.getByLabel('基地管理').selectOption('wuling_heart_repair_station')
  await page.locator('.status').getByText('1 实体', { exact: true }).waitFor()
  await page.waitForTimeout(450)
  const box = await canvas.boundingBox(),
    x = box.x + box.width / 2,
    y = box.y + box.height / 2
  const before = await base()
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 170, y + 50, { steps: 12 })
  await page.mouse.up()
  await page.waitForTimeout(200)
  assert.equal(await page.locator('.right').count(), 0)
  assert.deepEqual(await base(), before)
  await page.mouse.click(x + 170, y + 50)
  await page.getByTitle('查看设备内部').click()
  const dialog = page.getByRole('dialog', { name: '设备内部' })
  await dialog.waitFor()
  const size = await dialog.boundingBox()
  assert.ok(size.width < 1440 * 0.91 && size.height < 900 * 0.9, JSON.stringify(size))
  await page.keyboard.press('Escape')
  await page.getByTitle('收起面板').click()
  await page.waitForTimeout(400)
  const beforeMove = await base()
  await page.keyboard.down('Control')
  await page.mouse.move(x + 170, y + 50)
  await page.mouse.down()
  await page.mouse.move(x + 300, y + 50, { steps: 10 })
  await page.mouse.up()
  await page.keyboard.up('Control')
  await page.waitForFunction(
    (oldX) =>
      JSON.parse(localStorage.getItem('aic.bases.v1')).find((d) => d.baseId === 'wuling_heart_repair_station')
        .entities.core.position.x !== oldX,
    beforeMove.entities.core.position.x,
  )
  await page.getByTitle('撤销').click()
  assert.deepEqual((await base()).entities, beforeMove.entities)
  const packed = scene(
    ...Array.from({ length: 625 }, (_, i) =>
      device('tile' + i, 'belt_straight_1x1', i % 25, Math.floor(i / 25)),
    ),
  )
  await page
    .locator('input[type=file]')
    .setInputFiles({
      name: 'packed.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(packed)),
    })
  await page.locator('.status').getByText('625 实体', { exact: true }).waitFor()
  await page.waitForTimeout(600)
  const rect = await canvas.boundingBox()
  const cx = rect.x + rect.width / 2,
    cy = rect.y + rect.height / 2
  await page.mouse.move(cx, cy)
  for (let i = 0; i < 15; i++) await page.mouse.wheel(0, -120)
  await page.waitForTimeout(350)
  const initial = await canvas.screenshot()
  await page.mouse.down()
  await page.mouse.move(cx + 145, cy + 43, { steps: 12 })
  await page.mouse.up()
  await page.waitForTimeout(200)
  assert.equal(await page.locator('.right').count(), 0)
  assert.ok(!initial.equals(await canvas.screenshot()))
  await page.mouse.click(cx + 145, cy + 43)
  await page.getByTitle('查看设备内部').waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'PASS stock, mining, bindings, undo, reload, transport, pan from core and packed canvas, Ctrl drag, click and dialog size',
    size,
  )
} catch (e) {
  console.log((await page.locator('body').innerText()).slice(-440), errors)
  throw e
} finally {
  await b.close()
}
