import { shoudun } from '../frontend/src/pages/workbench/shoudun.ts'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const b = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
const p = await b.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const click = (name) => p.getByRole('button', { name, exact: true }).click()
try {
  await p.goto(process.env.AIC_URL ?? 'http://127.0.0.1:18790')
  await p.locator('canvas').waitFor()
  await p.locator('input[type=file]').setInputFiles({
    name: 's.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(shoudun('full'))),
  })
  await p.locator('.status').getByText('53 实体', { exact: true }).waitFor()
  await p.getByLabel('仿真秒数').fill('120')
  await click('运行仿真')
  await p.locator('.app[data-run=ready]').waitFor()
  await p.getByTitle('到最新帧').click()
  await p.keyboard.press('F10')
  const report = p.locator('.right')
  await report.getByText(/全程分析/).waitFor()
  assert.match(await report.innerText(), /堵塞 106s/)
  await click('物流')
  await report
    .getByText(/120 每分/)
    .first()
    .waitFor()
  await click('仓库预测')
  await report
    .getByText(/无限库存/)
    .first()
    .waitFor()
  await click('故障')
  const first = report.getByRole('button', { name: /堵塞 · 第 .* · fill/ }).first()
  const tick = Number((await first.innerText()).match(/第 (\d+)/)[1])
  await report
    .getByText(/下游 ·/)
    .first()
    .click()
  await report
    .getByRole('button', { name: / · out$/ })
    .first()
    .waitFor()
  await first.click()
  await p.locator('.app[data-tick="' + tick + '"]').waitFor()
  await report
    .getByText(/输出受阻/)
    .first()
    .waitFor()
  assert.deepEqual(errors, [])
  console.log('PASS forecast, full-run bottleneck and jump to first waiting tick', tick)
} catch (e) {
  console.log((await p.locator('body').innerText()).slice(-800), errors)
  throw e
} finally {
  await b.close()
}
