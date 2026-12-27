import { useRef } from 'react'
import { createPortal } from 'react-dom'
import { Zap } from 'lucide-react'
import type { Blueprint, Frame } from '../../api/model'

export function GridControl({ doc, base, frame, locked, apply }: {
  doc: Blueprint
  base: boolean
  frame?: Frame
  locked: boolean
  apply: (doc: Blueprint) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const grid = frame?.grid
  const status = grid?.blackout ? '停电' : grid?.backupSeconds ? '备用' : '电网'
  const settings = doc.aicGrid ?? {
    enabled: base || Object.values(doc.entities).some(e => e.definitionId === 'power_sta_1'),
    baseKw: 200, stored: 100000, autoBackup: true,
  }
  return <>
    <button type="button" title="地区电网与备用电源" className="row" onClick={() => {
      dialog.current?.querySelector('form')?.reset()
      dialog.current?.showModal()
    }}>
      <Zap className={grid?.blackout ? 'text-red-400' : 'text-amber-300'} />{status}
    </button>
    {createPortal(<dialog ref={dialog} className="bpProperties" aria-label="地区电网" onKeyDown={ev => ev.stopPropagation()}>
      <form key={JSON.stringify(settings)} className="grid gap-4" onSubmit={ev => {
        ev.preventDefault()
        const data = new FormData(ev.currentTarget)
        const aicGrid = { ...settings, enabled: data.has('enabled'), autoBackup: data.has('autoBackup'),
          baseKw: Number(data.get('baseKw')), stored: Number(data.get('stored')) }
        dialog.current?.close()
        if (!locked && JSON.stringify(settings) !== JSON.stringify(aicGrid)) apply({ ...doc, aicGrid })
      }}>
        <h2>地区电网</h2>
        {grid && <section className="grid gap-1 border-l-4 border-cyan-400 bg-black/25 p-3">
          <strong>{frame?.elapsedSimulationSeconds} s · {grid.blackout ? '地区停电' : grid.backupSeconds ? '备用供电' : '正常供电'}</strong>
          <div>发电 {grid.supply} kW　负载 {grid.load} kW</div>
          <div>核心存电 {Number(grid.stored.toFixed(2))} / 100000 kW·s</div>
          {grid.backupSeconds > 0 && <div>备用剩余 {grid.backupSeconds} 秒</div>}
          {grid.rechargeSeconds > 0 && <div>备用恢复还需 {grid.rechargeSeconds} 秒</div>}
          {grid.supply < grid.load && <div className="text-amber-300">缺口 {grid.load - grid.supply} kW，检查热能池燃料或减少负载。</div>}
        </section>}
        <fieldset disabled={locked} className="grid gap-3">
          <label><input type="checkbox" name="enabled" defaultChecked={settings.enabled} /> 模拟地区电网</label>
          <label className="flex justify-between">基础供电（kW）<input className="w-40" required name="baseKw" type="number" min="0" max="10000000" step="any" defaultValue={settings.baseKw} /></label>
          <label className="flex justify-between">初始存电（kW·s）<input className="w-40" required name="stored" type="number" min="0" max="100000" step="any" defaultValue={settings.stored} /></label>
          <label><input type="checkbox" name="autoBackup" defaultChecked={settings.autoBackup} /> 在线自动启用备用电源</label>
        </fieldset>
        <p className="whitespace-normal text-slate-300">热能池燃料用尽后，发电不足时先消耗核心存电。存电归零后，备用电源可维持 30 分钟，用完需 12 小时恢复。关闭自动备用可测试缺电停机。</p>
        <div className="flex justify-end gap-4">
          <button type="button" onClick={() => dialog.current?.close()}>关闭</button>
          <button className="primary" disabled={locked}>应用到画布</button>
        </div>
      </form>
    </dialog>, document.body)}
  </>
}
