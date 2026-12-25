import { device, scene, slot } from './storage-scenes.mjs'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
const p = await browser.newPage({ viewport: { width: 1600, height: 900 } })
const errors = []
p.on('pageerror', (e) => errors.push(e.message))
p.setDefaultTimeout(14500)
const right = p.locator('.right')
const click = (t) => p.getByRole('button', { name: t, exact: true }).first().click()
const pick = async (id) => {
  if (await p.locator('.app[data-run=ready]').count()) await p.getByLabel('蓝图名称').fill('验收 ' + id)
  await p.locator('header').getByText('分析', { exact: true }).click()
  await right
    .getByRole('button', { name: new RegExp(' · ' + id + '$') })
    .first()
    .click()
}
const run = async () => {
  await click('运行仿真')
  await p.locator('.app[data-run=ready]').waitFor()
  await p.getByTitle('到最新帧').click()
  await p.locator('.app[data-tick="48"]').waitFor()
}
const d = scene(
  device('inlet', 'udpipe_loader_1', 0, 0, slot(0, 'item_liquid_water', 6)),
  device('outlet', 'udpipe_unloader_1', 5, 0),
  device('depot', 'wonder_supply_port_1', 10, 0),
  device('clean', 'water_purifier_node_1', 25, 0),
  device('crop', 'soil_grass_1', 60, 0),
  device('meter', 'transmuter_2_gastrans', 75, 0),
  device('projector', 'magic_spawner_2', 100, 0),
)
try {
  await p.goto(process.env.AIC_URL ?? 'http://127.0.0.1:18790')
  await p.locator('canvas').waitFor()
  await p.locator('input[type=file]').setInputFiles({
    name: 'special.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(d)),
  })
  await p.locator('.status').getByText('7 实体', { exact: true }).waitFor()
  await p.getByLabel('仿真秒数').fill('12')
  await pick('outlet')
  await p.getByLabel('暗管入口').selectOption('inlet')
  await right.getByText('定位 · inlet').waitFor()
  await pick('depot')
  await right.getByText('端口与优先级', { exact: true }).click()
  assert.equal(await right.getByLabel('总量限制').count(), 3)
  await right.getByLabel('总量限制').last().fill('7')
  await right
    .getByLabel(/优先级 item_input/)
    .last()
    .selectOption('2')
  await pick('projector')
  await right.getByLabel('配方 east').selectOption('r_bipolar_magic_spawner_ming')
  await right.getByLabel('配方 south').selectOption('r_bipolar_magic_spawner_hui')
  assert.equal(await right.getByLabel('配方 east').inputValue(), 'r_bipolar_magic_spawner_ming')
  await pick('clean')
  await p.getByLabel('净水输出方式').selectOption('manual-rate')
  await p.getByLabel('每分钟输出').fill('60')
  await right.getByTitle('旋转 R').click()
  await p.getByTitle('查看设备内部').click()
  const interior = p.getByRole('dialog', { name: '设备内部' })
  await interior.getByText(/90°/).first().waitFor()
  assert.equal(await interior.locator('.portmap span').count(), 4)
  await p.keyboard.press('Escape')
  await run()
  await right.getByText(/生效优先级 · 第 48 拍/).waitFor()
  assert.match(await right.innerText(), /12\s*\/\s*50/)
  await click('搭建')
  await pick('meter')
  await right.getByText('计量消耗', { exact: false }).waitFor()
  await run()
  await right.getByText('运行消耗', { exact: true }).waitFor()
  await click('搭建')
  await pick('depot')
  await run()
  await right.getByText('生效优先级 · 第 48 拍').click()
  await right.getByText(/in_n_2 · 组 2/).waitFor()
  await right.getByText(/累计 0 \/ 7/).waitFor()
  await click('搭建')
  await pick('crop')
  await run()
  await right.getByText(/生长阶段 · 待灌溉/).waitFor()
  await p.getByTitle('回到起点').click()
  await right.getByText(/生长阶段 · 等待启动/).waitFor()
  await p.getByTitle('下一帧').click()
  await p.locator('.app[data-tick="1"]').waitFor()
  await right.getByText(/生长阶段 · 育苗/).waitFor()
  assert.deepEqual(errors, [])
  console.log('PASS dark-pipe, purifier rotation, meter, depot and crop seek')
} catch (e) {
  console.log((await p.locator('body').innerText()).slice(-990), errors)
  throw e
} finally {
  await browser.close()
}
