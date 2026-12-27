import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { example } from '../frontend/src/pages/workbench/demo.ts'
import { shoudun } from '../frontend/src/pages/workbench/shoudun.ts'

const browser = await chromium.launch({args:['--enable-unsafe-swiftshader']})
const errors = []
async function inspect(doc, seconds, check) {
  const p = await browser.newPage({viewport:{width:1440,height:900}})
  p.setDefaultTimeout(15000)
  p.on('pageerror', e=>errors.push(e.message))
  const w = p.getByRole('dialog',{name:'分析工作台'})
  const view = w.locator('.aw-body:visible')
  const click = name => view.getByRole('button',{name,exact:typeof name==='string'}).click()
  try {
    await p.goto(process.env.AIC_URL ?? 'http://127.0.0.1:18790')
    await p.locator('canvas').waitFor()
    await p.locator('input[type=file]').setInputFiles({
      name:'target.json', mimeType:'application/json',buffer:Buffer.from(JSON.stringify(doc)),
    })
    await p.locator('.status').getByText(doc.entityOrder.length+' 实体',{exact:true}).waitFor()
    await p.getByLabel('仿真秒数').fill(String(seconds))
    await p.getByRole('button',{name:'运行仿真',exact:true}).click()
    await p.locator('.app[data-run=ready]').waitFor()
    await p.getByTitle('到最新帧').click()
    await p.keyboard.press('F10')
    await w.locator('.aw-nav').getByText('运行诊断').click()
    await check({w,p,view,click})
    assert.deepEqual(errors,[])
  } catch(error) {
    console.error((await p.locator('body').innerText()).slice(-1300),errors)
    throw error
  } finally { await p.close() }
}

try {
  await inspect(shoudun('full'),120,async({p,w,view,click})=>{
    const fault = view.locator('.ad-fault').filter({hasText:'堵塞 106s'})
    await fault.getByText(/待提交 ·/).waitFor()
    await fault.getByText(/输出槽已有 ·/).click()
    const item = view.getByLabel('分析物料')
    assert.equal(await item.inputValue(),'item_glass_bottle_filled_liquid_copper')
    await click('产能损失')
    await view.getByText('自动或未指定配方').waitFor()
    await item.selectOption('item_glass_bottle_filled_liquid_plant_grass_2')
    await click('副本复算')
    await click(/开始复算/)
    await click('取消复算')
    await view.getByText(/已取消/).waitFor()
    await click(/开始复算/)
    const comparison=view.getByLabel('副本复算指标')
    await comparison.waitFor()
    const rows=comparison.locator('tbody tr')
    assert.deepEqual(await rows.first().locator('td').allInnerTexts(),['目标产出 · 件','1','4','+3'])
    assert.deepEqual(await rows.nth(2).locator('td').allInnerTexts(),['堵塞 · 台秒','106','0','-106'])
    assert.equal(await rows.last().locator('td').nth(2).innerText(),'1,206')
    await click('产能损失')
    await click('副本复算')
    await comparison.waitFor()
    const download=p.waitForEvent('download')
    await w.getByRole('button',{name:'导出 JSON'}).click()
    const {readFile}=await import('node:fs/promises')
    const exported=JSON.parse(await readFile(await (await download).path(),'utf8'))
    const saved=exported.lastVerifiedScenario
    assert.equal(saved.options[0].id,'submit/store')
    assert.equal(saved.itemId,'item_glass_bottle_filled_liquid_plant_grass_2')
    assert.equal(saved.result.variants[0].after.produced,4)
    assert.equal(exported.summary.machines.fill.blocked,424)
    await w.locator('.aw-nav').getByText('运行总览').click()
    await view.getByText('堵塞 106s').waitFor()
    await p.keyboard.press('F10')
    await p.locator('.app[data-run=ready][data-tick="480"]').waitFor()
    console.log('PASS cancel, retry, full box 1→4, 106→0, 1206 transfers, original replay preserved')
  })
  const doc=example()
  Object.assign(doc.entities.furnace0.config,{aicPowerOffAt:1,aicRestoreAt:22})
  doc.entities.furnace1.config.aicSchedule=[{atMs:2000,powered:false},{atMs:20000,powered:true}]
  await inspect(doc,30,async({view,click})=>{
    await click('目标分析')
    await view.getByLabel('分析物料').selectOption('item_iron_nugget')
    await view.getByText('可折算 1 / 1 台').waitFor()
    await click('副本复算')
    await click(/取消计划停电 · furnace1/)
    await click('开始复算 · 2 项')
    await view.getByText(/原图校验通过/).waitFor()
    const variants = view.locator('details.aw-card')
    assert.equal(await variants.count(),2)
    assert.match(await variants.first().locator(':scope > summary').innerText(),/furnace0/)
    console.log('PASS fixed recipe, batch power comparison and ordering')
  })
  await inspect(example(),30,async({view,p})=>{
    await view.locator('.ad-fault').filter({has:p.getByRole('button',{name:/缺料 · 第 1 拍 · .* · furnace0$/})}).getByText(/输入不足 · 蓝铁矿/).click()
    assert.equal(await view.getByLabel('分析物料').inputValue(),'item_iron_ore')
    await view.getByText('首次到货晚于异常 6 秒。').waitFor()
    assert.equal(await view.getByTitle('定位首笔运输').count(),4)
    await view.getByTitle('定位首笔运输').first().click()
    await p.locator('.app[data-tick="25"]').waitFor()
    console.log('PASS evidenced shortage, four ore transfers and jump to first receipt')
  })
} finally { await browser.close() }
