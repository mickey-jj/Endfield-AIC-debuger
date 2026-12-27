import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { scene, device, box, iron, copper, tank, gas, water, sink, feed } from './storage-scenes.mjs'
const base = process.env.AIC_URL ?? 'http://127.0.0.1:18790'
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.setDefaultTimeout(10000)
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
const right = page.locator('.right')
const title = (s) => page.getByTitle(s, { exact: true })
const button = (s) => page.getByRole('button', { name: s, exact: true })
async function show(doc) {
  const wait = page.waitForResponse((r) => r.url().endsWith('/normalizeindustrialblueprint'))
  await page.locator('input[type=file]').setInputFiles({
    name: 'scene.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(doc)),
  })
  await wait
  await page.locator('.status').getByText('1 实体', { exact: true }).waitFor()
  await right.getByText('设备详情', { exact: true }).waitFor({ state: 'hidden' })
  await page.locator('canvas').click()
  await right.getByText('设备详情', { exact: true }).waitFor()
}
async function simulate(seconds = 3) {
  await page.getByLabel('仿真秒数').fill(String(seconds))
  const waiting = page.waitForResponse((r) => r.url().endsWith('/replayindustrial'))
  await button('运行仿真').click()
  const response = await waiting
  assert.match(response.headers()['content-type'], /ndjson/)
  if (seconds === 30)
    await page.waitForFunction(() => {
      const a = document.querySelector('.app')
      return Number(a.dataset.tick) > 0 && (a.dataset.run === 'busy' || a.dataset.run === 'ready')
    })
  await button('运行仿真').waitFor()
  await title('到最新帧').click()
  await page
    .locator('footer')
    .getByText(seconds.toFixed(2) + ' s', { exact: true })
    .waitFor()
}
async function details() {
  await title('查看设备内部').click()
  const dialog = page.getByRole('dialog')
  const b = await dialog.boundingBox()
  assert.ok(b.y >= 0 && b.y + b.height <= 900, 'dialog is fully visible')
  return dialog
}
async function noFactory() {
  const text = await right.innerText()
  assert.doesNotMatch(text, /加工配方|产速|加工通道|供货速度|生产速度/)
}
try {
  await page.goto(base)
  await page.locator('canvas').waitFor()
  assert.equal(await right.count(), 0)
  await page.keyboard.press('z')
  await page.getByRole('dialog', { name: '制造目录' }).waitFor()
  await page.keyboard.press('Escape')
  await page.keyboard.press('1')
  await page.keyboard.press('Tab')
  assert.match(await page.locator('.status').innerText(), /液体/)
  await page.keyboard.press('Escape')
  await page.keyboard.press('F2')
  assert.match(await title('物流分层 F2').innerText(), /传送带/)
  await page.keyboard.press('F2')
  await page.keyboard.press('F2')
  await page.keyboard.press('F10')
  await page.getByText('运行前分析',{exact:true}).waitFor()
  await page.keyboard.press('F10')
  await title('产线概览').click()
  await right.getByText(/精炼炉 · furnace1/).click()
  console.log('PASS clear canvas, Z, quick slot, Tab, F2, F10 and focus')
  await simulate(30)
  assert.match(await right.innerText(), /1.75 \/ 2 s/)
  await page.keyboard.press('Control+a')
  await button('自动分析').click()
  await right.getByText('选区边界').waitFor()
  await button('隔离调试').click()
  await page.locator('.app[data-run="ready"]').waitFor()
  await button('退出隔离').click()
  assert.equal(await page.locator('footer strong').innerText(), '30.00 s')
  await title('收起面板').click()
  await page.locator('canvas').click()
  await right.getByText('设备详情', { exact: true }).waitFor()
  await page.keyboard.press('F10')
  const workspace = page.getByRole('dialog', { name: '分析工作台' })
  await workspace.getByText('平均运行率', { exact: true }).waitFor()
  await page.keyboard.press('F10')
  await workspace.waitFor({ state: 'hidden' })
  await right.getByText('设备详情', { exact: true }).waitFor()
  // The inactive React Activity keeps its dialog mounted. Restore workbench focus before pressing F10 again.
  await title('分析工作台 F10').focus()
  await page.keyboard.press('F10')
  await workspace.getByRole('button', { name: '工业简报', exact: true }).click()
  await right.getByLabel('工业简报曲线').waitFor()
  await right.locator('button.summary').click()
  await right.getByText('设备详情', { exact: true }).waitFor()
  await title('上一帧').click()
  await page.locator('footer').getByText('29.75 s', { exact: true }).waitFor()
  const panel = await details()
  assert.equal(await panel.locator('.portmap span').count(), 6)
  assert.match(await panel.innerText(), /关联 · 固体输入/)
  await panel.getByLabel('工作模式').selectOption('furnance_1_liquid')
  await page.getByRole('button', { name: '切换并重置', exact: true }).click()
  assert.equal(await panel.locator('.portmap span').count(), 8)
  assert.equal(await panel.locator('.portmap .fluid').count(), 2)
  assert.match(await panel.innerText(), /管道输入/)
  assert.equal(await page.locator('footer strong').innerText(), '0.00 s')
  await title('关闭详情').click()
  await title('撤销').click()
  console.log('PASS live detail, quarter-tick step, mode-specific ports and undo')

  await show(scene(device('furnace', 'furnance_1', 0, 0)))
  const editor = await details()
  assert.equal(await editor.locator('img[src*="device-icons"],img[src*="sprites"]').count(), 0)
  const search = editor.getByLabel('搜索全部物品')
  const range = editor.getByLabel('物品数量')
  const catalogNames = await editor
    .locator('.itemGrid button')
    .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('aria-label')))
  assert.equal(catalogNames.length, 266)
  assert.ok(catalogNames.every((name) => name && !name.startsWith('item_')))
  await search.fill('赤铜瓶（清水）')
  assert.equal(await editor.locator('.itemGrid button img').count(), 2)
  assert.equal(await range.getAttribute('max'), '50')
  assert.equal(await range.getAttribute('min'), '0')
  await search.fill('蓝铁矿')
  const mineral = editor.getByRole('button', { name: '蓝铁矿', exact: true })
  const inputSlot = editor.getByLabel('固体输入槽位')
  await range.focus()
  await range.press('Home')
  assert.ok(await editor.getByText('放入选中格').isDisabled())
  await range.press('ArrowRight')
  await mineral.dragTo(inputSlot)
  assert.equal(await inputSlot.innerText(), '1 / 50')
  await range.press('End')
  await mineral.dragTo(inputSlot)
  assert.equal(await inputSlot.innerText(), '50 / 50')
  await search.fill('赤铜矿')
  await editor.getByRole('button', { name: '赤铜矿', exact: true }).dragTo(inputSlot)
  assert.match(await editor.getByRole('status').innerText(), /先取出/)
  await editor.getByLabel('移送数量').fill('12')
  await inputSlot.dragTo(editor.locator('.itemGrid'))
  assert.equal(await inputSlot.innerText(), '38 / 50')
  await range.press('End')
  await inputSlot.dragTo(editor.locator('.itemGrid'))
  assert.equal(await inputSlot.innerText(), '0 / 50')
  await search.fill('item_liquid_water')
  await editor.locator('.itemGrid button').first().dragTo(inputSlot)
  assert.match(await editor.getByRole('status').innerText(), /不符合/)
  assert.equal(await inputSlot.innerText(), '0 / 50')
  assert.ok(await editor.getByLabel('固体输出槽位').isDisabled())
  await page.keyboard.press('Escape')
  await editor.waitFor({ state: 'hidden' })
  await title('撤销').click()
  assert.equal(await right.getByLabel('固体输入数量').inputValue(), '38')
  await simulate(2)
  assert.match(await right.innerText(), /38 \/ 50/)
  console.log('PASS material search, real drag both ways, limits, undo and backend replay')

  await show(scene(box()))
  await noFactory()
  assert.match(await right.innerText(), /6 个独立储物格 × 50/)
  assert.equal(await right.locator('.six>div').count(), 6)
  assert.equal(await right.locator('select[aria-label^="储物格"]').count(), 6)
  for (const [i, item, n] of [
    [1, iron, 50],
    [2, iron, 2],
    [3, copper, 3],
  ]) {
    await right.getByLabel('储物格 ' + i, { exact: true }).selectOption(item)
    await right.getByLabel('储物格 ' + i + '数量', { exact: true }).fill(String(n))
  }
  await simulate()
  await noFactory()
  assert.deepEqual(
    (await right.locator('.six>div').allInnerTexts()).map((x) => x.replace('—', '').trim()),
    ['50/50', '2/50', '3/50', '0/50', '0/50', '0/50'],
  )
  const inside = await details()
  assert.equal(await inside.locator('.boxSlots .socket').count(), 6)
  assert.deepEqual(await inside.locator('.boxSlots .socket b').allInnerTexts(), [
    '50 / 50',
    '2 / 50',
    '3 / 50',
    '0 / 50',
    '0 / 50',
    '0 / 50',
  ])
  assert.ok(await inside.getByLabel('物品数量').isDisabled())
  await inside.getByText('初始配置', { exact: true }).first().click()
  assert.ok(await inside.getByLabel('物品数量').isEnabled())
  assert.match(await inside.innerText(), /储物格 6/)
  await title('关闭详情').click()
  console.log('PASS independent mixed storage, split stacks and six-slot detail')
  await show(scene(box(Array(6).fill([iron, 50]), true)))
  await simulate(12)
  assert.match(await right.innerText(), /超出供电范围/)
  assert.deepEqual(
    (await right.locator('.six>div').allInnerTexts()).map((x) => x.trim()),
    Array(6).fill('50/50'),
  )
  await button('配置').click()
  assert.ok(await right.getByLabel('通电时转入仓库').isChecked())
  await noFactory()
  console.log('PASS full unpowered box retains six stacks in playback')

  for (const [kind, item, description] of [
    ['liquid_storager_1', water, '单种液体'],
    ['gas_storager_1', gas, '单种气体'],
  ]) {
    await show(scene(tank(item, 500, 0, kind)))
    await noFactory()
    assert.ok((await right.innerText()).includes(description + ' · 容量 500'))
    const opts = await right
      .locator('select')
      .first()
      .locator('option')
      .evaluateAll((rows) => rows.map((o) => o.value))
    assert.ok(opts.includes(item) && !opts.includes(item === gas ? water : gas) && !opts.includes(iron))
    await simulate()
    await noFactory()
    const tankPanel = await details()
    assert.equal(await tankPanel.getByLabel('物品数量').getAttribute('max'), '500')
    assert.doesNotMatch(await tankPanel.innerText(), /加工配方|产速/)
    await title('关闭详情').click()
    assert.match(await right.innerText(), /500 \/ 500/)
  }
  for (const e of [feed(), sink]) {
    await show(scene(e))
    await noFactory()
    assert.doesNotMatch(await right.innerText(), /容量|数量|初始槽位/)
    assert.equal(await right.locator('input[type="number"]').count(), 0)
    if (e.definitionId === 'unloader_1') assert.equal(await right.getByLabel('取货物品').inputValue(), iron)
    else assert.match(await right.innerText(), /仓库存货口/)
    const portPanel = await details()
    assert.equal(await portPanel.getByLabel('物品数量').count(), 0)
    assert.doesNotMatch(await portPanel.innerText(), /产速|容量|加工通道/)
    await title('关闭详情').click()
    await simulate()
    await noFactory()
    assert.doesNotMatch(await right.innerText(), /容量|加工通道/)
  }
  console.log('PASS tank filters and warehouse endpoints, configuration and runtime')

  await show(
    scene(
      device('converger', 'log_converger', 0, 0, {
        customPortPriorityGroups: true,
        portPriorityGroups: { 'item_input:in_n': 1 },
      }),
    ),
  )
  await page.getByText('端口与优先级', { exact: true }).click()
  const selector = right.getByLabel('优先级 item_input:in_n')
  assert.equal(await selector.inputValue(), '1')
  await selector.selectOption('8')
  await title('保存草稿 Ctrl+S').click()
  await page.waitForTimeout(200)
  const saved = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('aic-workbench-db', 1)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    const all = await new Promise((resolve, reject) => {
      const tx = db.transaction('drafts', 'readonly')
      const req = tx.objectStore('drafts').getAll()
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    db.close()
    return all.find((d) => d.entities?.converger)
  })
  assert.deepEqual(saved.entities.converger.config.portPriorityGroups, { 'item_input:in_n': 8 })
  await page.reload()
  await page.locator('.status').getByText('1 实体', { exact: true }).waitFor()
  await page.locator('canvas').click()
  await page.getByText('端口与优先级', { exact: true }).click()
  assert.equal(await selector.inputValue(), '8')
  console.log('PASS port priority group binding')

  await show(scene(tank(gas)))
  await button('运行仿真').click()
  await page.getByRole('alert').waitFor()
  assert.match(await page.getByRole('alert').innerText(), /无法存放/)
  assert.ok(await title('播放').isDisabled())
  console.log('PASS rejected stream displays cause and has no playable frames')

  await show(scene(device('p', 'power_diffuser_1', 0, 0)))
  await page.getByLabel('仿真秒数').fill('86400')
  await button('运行仿真').click()
  await page.waitForFunction(
    () =>
      document.querySelector('footer input').max > 0 &&
      document.querySelector('.primary').innerText.includes('停止仿真'),
  )
  await button('停止仿真').click()
  await page.locator('.app[data-run="ready"]').waitFor()
  assert.ok(!(await title('播放').isDisabled()), 'stopped simulation must retain playable frames')
  await title('清空回放').click()
  await page.locator('.app[data-run="idle"]').waitFor()
  assert.ok(await title('播放').isDisabled(), '清空回放 must disable playback')
  console.log('PASS incremental stream observable before completion, stop retains frames, and clear resets')

  await title('蓝图库与蓝图组 F1').click()
  await page.getByPlaceholder('搜索产线或基地').fill('全暗管优质芽针针剂')
  await page.locator('[data-blueprint-id]').filter({ hasText: '137 实体' }).first().getByRole('button', { name: '独立调试' }).click()
  await page.locator('.status').getByText('137 实体').waitFor()
  await simulate(3)
  await title('保存草稿 Ctrl+S').click()
  await page.getByText(/已保存蓝图「/).waitFor()
  await page.reload()
  await page.locator('.status').getByText('137 实体').waitFor()
  console.log('PASS public blueprint, run, save and reload')
  await button('实验室').click()
  await button('1 分').click()
  await button('诊断并运行').click()
  await page.getByText(/总负载/).waitFor()
  await page.getByLabel('共享仓时间').waitFor()
  await button('产耗统计').click()
  await page.locator('.regional').getByText('蓝铁块', { exact: true }).waitFor()
  await button('瓶颈定位').click()
  await page.locator('.regional .libraryRow').first().click()
  await page.getByLabel('基地时间').waitFor()
  await button('模块与赤石科技').click()
  await button('赤石科技').click()
  await button('观察要点').click()
  await page.getByText(/^原案例目标 ·/).waitFor()
  await button('10× 演示').click()
  await page.locator('.app[data-run="ready"]').waitFor()
  assert.equal(await page.getByLabel('播放速度').inputValue(), '10')
  await title('到最新帧').click()
  assert.match(await page.locator('.streamInfo').innerText(), /运输 [1-9]/)
  assert.deepEqual(errors, [])
  console.log('PASS workspace and Shoudun')
} catch (error) {
  console.error((await page.locator('body').innerText()).slice(-600), errors)
  await page.screenshot({ path: '.local/web-test-failure.png' })
  throw error
} finally {
  await browser.close()
}
