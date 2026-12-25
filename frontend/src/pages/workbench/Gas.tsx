import type { Catalog, Entity } from '../../api/model'
import { covered, gases, vent } from './resources'

export function Gas({
  e,
  c,
  es,
  update,
  locate,
}: {
  e: Entity
  c: Catalog
  es: Entity[]
  update: (e: Entity) => void
  locate: (id: string) => void
}) {
  const mineral = e.definitionId === vent
  const match = mineral ? [e] : covered(c, e, es)
  const node = match.length === 1 ? match[0] : undefined
  const field = mineral ? 'ratePerMin' : 'supplyRatePerMin'
  const value = Number(e.config[field] ?? node?.config.ratePerMin ?? 20)
  const patch = (key: string, n: unknown) => update({ ...e, config: { ...e.config, [key]: n } })
  const set = (n: number) => patch(field, Math.min(100000, Math.max(0, Math.floor(n))))
  if (!node) return <p className="warn">{match.length ? '覆盖多个气矿' : '未覆盖气矿 · 无产出'}</p>
  return (
    <section className="grid gap-3">
      <h3>{mineral ? '气矿环境' : '采集环境'}</h3>
      {mineral ? (
        <select
          aria-label="气矿种类"
          value={String(node.config.itemId)}
          onChange={(ev) => patch('itemId', ev.target.value)}
        >
          {Object.entries(gases).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      ) : (
        <button onClick={() => locate(node.id)}>查看气矿 · {gases[String(node.config.itemId)]}</button>
      )}
      <label>
        {mineral ? '基础产速' : '采集产速'} / 分
        <input
          aria-label="气矿产速"
          min={0}
          max={100000}
          type="number"
          value={value}
          onChange={(ev) => set(+ev.target.value)}
        />
      </label>
      <input
        aria-label="气矿调速"
        min={0}
        max={Math.max(120, value)}
        type="range"
        value={value}
        onChange={(ev) => set(+ev.target.value)}
      />
      {!mineral && (
        <button onClick={() => patch(field, undefined)}>
          跟随矿点 · {Number(node.config.ratePerMin ?? 20)} / 分
        </button>
      )}
      <p>气泵须整体位于外圈。按住 Alt 点击泵下矿点可修改气种。</p>
    </section>
  )
}
