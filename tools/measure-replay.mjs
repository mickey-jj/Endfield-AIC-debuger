import { chromium } from 'playwright'
import assert from 'node:assert/strict'
// Measure wall-clock throughput and display callbacks independently of the dense simulation clock.
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await page.goto(process.env.AIC_URL ?? 'http://127.0.0.1:18790')
  await page.locator('canvas').waitFor()
  await page.keyboard.press('F1')
  await page.locator('[data-blueprint-id="sample:shoudun-full"]').getByRole('button', { name: '独立调试' }).click()
  await page.getByLabel('仿真秒数').fill('864000')
  await page.getByRole('button', { name: '运行仿真' }).click()
  await page.waitForFunction(() => Number(document.querySelector('.app').dataset.frames) > 150)
  const result = await page.evaluate(async () => {
    const app = document.querySelector('.app'),
      start = performance.now(),
      before = { ...app.dataset },
      samples = []
    let prev = start
    while (performance.now() - start < 5000) {
      await new Promise(requestAnimationFrame)
      const now = performance.now()
      samples.push(now - prev)
      prev = now
    }
    samples.sort((a, b) => a - b)
    return {
      before,
      after: { ...app.dataset },
      callbackHz: Math.round((1000 * samples.length) / (prev - start)),
      p95Ms: samples[Math.floor(samples.length * 0.95)],
      maxMs: samples.at(-1),
    }
  })
  console.log(result)
  assert.equal(result.after.run, 'busy')
  assert.ok(Number(result.after.frames) > Number(result.before.frames))
  assert.ok(Number(result.after.tick) > Number(result.before.tick))
  await page.getByRole('button', { name: '停止仿真' }).click()
  await page.locator('.app[data-run="idle"]').waitFor()
} finally {
  await browser.close()
}
