import { chromium } from 'playwright'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const url = process.env.AIC_URL ?? 'http://127.0.0.1:18790'
const seconds = Number(process.argv[2] ?? 600)
const entry = JSON.parse(readFileSync('dist/manifest.json')).library[Number(process.argv[3] ?? 5)]
const source = readFileSync('dist/' + entry.url)
const size = JSON.parse(source).entityOrder.length
const browser = await chromium.launch({
  args: ['--enable-unsafe-swiftshader', '--enable-precise-memory-info'],
})
const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
p.setDefaultTimeout(600000)
const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const app = p.locator('.app')
try {
  await p.goto(url)
  await p.locator('canvas').waitFor()
  await p
    .locator('input[type=file]')
    .setInputFiles({ name: 'large.json', mimeType: 'application/json', buffer: source })
  await p
    .locator('.status')
    .getByText(size + ' 实体', { exact: true })
    .waitFor()
  await p.getByLabel('仿真秒数').fill('2')
  const run = () => p.getByRole('button', { name: '运行仿真' }).click()
  const ready = () => p.locator('.app[data-run=ready]').waitFor()
  await run()
  await ready()
  await p.getByLabel('仿真秒数').fill(String(seconds))
  await app.evaluate((el) => {
    const state = (window.perf = { peak: 0, first: null, progress: 0, play: 0 })
    const measure = () => (state.peak = Math.max(state.peak, performance.memory.usedJSHeapSize))
    const timer = setInterval(measure, 100)
    const observer = new MutationObserver(() => {
      const { run, frames, tick } = el.dataset
      if (run === 'busy') {
        state.start ??= performance.now()
        if (+frames > 0) state.first ??= performance.now() - state.start
        state.progress = Math.max(+frames, state.progress)
        state.play = Math.max(+tick, state.play)
      }
      if (run === 'ready' && state.start) {
        measure()
        state.total = performance.now() - state.start
        clearInterval(timer)
        observer.disconnect()
      }
    })
    observer.observe(el, { attributes: true, attributeFilter: ['data-run', 'data-frames', 'data-tick'] })
  })
  await run()
  await ready()
  const perf = await p.evaluate(() => window.perf)
  assert.equal(Number(await app.getAttribute('data-frames')), seconds * 4 + 1)
  assert.ok(perf.first < perf.total && perf.progress > 5 && perf.play > 0)
  await p.getByTitle('到最新帧').click()
  const end = seconds * 4
  await p.locator('.app[data-tick="' + end + '"]').waitFor()
  const transfers = Number((await p.locator('.streamInfo').innerText()).match(/运输\s*(\d+)/)?.[1])
  assert.ok(transfers > 0)
  const timings = []
  for (const ratio of [0.1, 0.9, 0.25, 0.6, 0.4, 0.02, 0.8, 0.55, 0.7]) {
    const tick = Math.floor(end * ratio)
    timings.push(
      await app.evaluate(async (el, n) => {
        const input = el.querySelector('.exactTick')
        const start = performance.now()
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, String(n))
        input.dispatchEvent(new Event('input', { bubbles: true }))
        while (+el.dataset.tick !== n) await new Promise(requestAnimationFrame)
        return performance.now() - start
      }, tick),
    )
  }
  timings.sort((a, b) => a - b)
  assert.deepEqual(errors, [])
  console.log(
    JSON.stringify({
      name: entry.name,
      size,
      seconds,
      end,
      transfers,
      ...perf,
      throughput: (end * 1000) / perf.total,
      peakMainHeapMiB: perf.peak / 1048576,
      seekMedianMs: timings[4],
      timings,
    }),
  )
} finally {
  await browser.close()
}
