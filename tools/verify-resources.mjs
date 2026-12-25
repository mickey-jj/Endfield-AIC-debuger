import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
p.on('dialog', (d) => d.accept())
p.setDefaultTimeout(10000)
const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const base = () =>
  p.evaluate(() =>
    JSON.parse(localStorage.getItem('aic.bases.v1')).find((d) => d.baseId === 'wuling_heart_repair_station'),
  )
const click = (name) => p.getByRole('button', { name, exact: true }).click()
const wait = (n) =>
  p
    .locator('.status')
    .getByText(n + ' 实体', { exact: true })
    .waitFor()
try {
  await p.goto(process.env.AIC_URL ?? 'http://127.0.0.1:18790')
  const canvas = p.locator('canvas')
  await canvas.waitFor()
  await p.getByLabel('基地管理').selectOption('wuling_heart_repair_station')
  await wait(1)
  await click('气矿')
  await p.waitForTimeout(350)
  const aim = async () => {
    const { width, height } = await canvas.boundingBox()
    const scale = await canvas.evaluate((el) => el.getBoundingClientRect().height / el.clientHeight)
    const z = (height - 68 * scale) / 71
    return { x: width / 2 - 26.5 * z, y: height / 2 }
  }
  await canvas.click({ position: await aim() })
  await wait(2)
  await p.getByLabel('气矿种类').selectOption('item_gas_inert')
  await p.getByLabel('气矿调速').press('Home')
  assert.equal(await p.getByLabel('气矿产速').inputValue(), '0')
  await p.getByLabel('气矿产速').fill('37')
  await p.getByTitle('收起面板').click()
  await p.keyboard.press('z')
  await p
    .locator('[data-device="gas_pump_1"]')
    .first()
    .count()
    .then(async (n) => {
      if (!n) await p.getByPlaceholder('搜索设备').fill('gas_pump_1')
    })
  await p.locator('[data-device="gas_pump_1"]').click()
  await p.waitForTimeout(350)
  await canvas.click({ position: await aim() })
  await wait(3)
  assert.equal(await p.getByLabel('气矿产速').inputValue(), '37')
  assert.equal(await p.locator('.right').getByText('加工配方', { exact: true }).count(), 0)
  const parent = await base()
  const v = Object.values(parent.entities).find((e) => e.definitionId === 'aic_gas_vent')
  assert.equal(v.config.itemId, 'item_gas_inert')
  assert.ok(v.position.x < 0)
  await p.getByTitle('收起面板').click()
  await canvas.click({ position: await aim(), modifiers: ['Alt'] })
  await p.getByLabel('气矿种类').waitFor()
  await p.keyboard.press('Control+c')
  const pt = await aim()
  await canvas.click({ position: { x: pt.x, y: pt.y + 80 } })
  await wait(4)
  await p.getByTitle('撤销').click()
  await wait(3)
  await p.reload()
  await wait(3)
  await canvas.waitFor()
  assert.deepEqual((await base()).entities[v.id], v)
  await p.getByLabel('仿真秒数').fill('9')
  await click('运行仿真')
  await p.locator('.app[data-run=ready]').waitFor()
  assert.deepEqual(errors, [])
  console.log('PASS ring placement, Alt selection, rate slider, undo copy, persistence and strict replay')
} catch (e) {
  await p.screenshot({ path: '.local/p0-fail.png' })
  console.error((await p.locator('body').innerText()).slice(-350), errors)
  throw e
} finally {
  await browser.close()
}
