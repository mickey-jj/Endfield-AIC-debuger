import { BoxSelect, Cable, Hexagon, PanelTopOpen, Plus, Route, FolderHeart, SquareDashedMousePointer } from 'lucide-react'
import type { Catalog } from '../../api/model'
import { label } from './catalog'
import { Art } from './Inspector'
import { vent } from './resources'

const BUILD_ACTIONS = [
  ['box', '框选 X', BoxSelect],
  ['belt', '传送带 E', Route],
  ['pipe', '管道 Q', Cable],
  [vent, '气矿', Hexagon],
] as const

export function BuildDock({
  onCapture, onQuick, hasSelection,
  c,
  tool,
  hot,
  onOpenCatalog,
  onChooseTool,
  onPinSlot,
}: {
  c: Catalog
  tool: string
  hot: string[]
  onOpenCatalog: () => void
  onCapture: () => void
  onQuick: () => void
  hasSelection: boolean
  onChooseTool: (id: string) => void
  onPinSlot: (id: string, slot: number) => void
}) {
  return (
    <div className="dock row">
      <button type="button" onClick={onOpenCatalog}>
        <PanelTopOpen />
        <span>制造 Z</span>
      </button>
      {BUILD_ACTIONS.map(([id, name, Icon]) => (
        <button
          type="button"
          key={id}
          className={tool === id ? 'active' : ''}
          onClick={() => onChooseTool(tool === id ? 'select' : id)}
        >
          <Icon />
          <span>{name}</span>
        </button>
      ))}
      <button type="button" onClick={onCapture} title="框选设备保存为新蓝图">
        <SquareDashedMousePointer /><span>{hasSelection ? '存选区' : '制蓝图'}</span>
      </button>
      <button type="button" onClick={onQuick} title="从收藏和最近使用中直接摆放">
        <FolderHeart /><span>常用图</span>
      </button>
      {hot.map((id, i) => (
        <button
          type="button"
          key={i}
          className={'hot ' + (tool === id ? 'active' : '')}
          title={id ? label(c, id) : '指定设备'}
          onClick={() => (id ? onChooseTool(id) : onOpenCatalog())}
          onContextMenu={(ev) => {
            ev.preventDefault()
            onPinSlot('', i)
          }}
        >
          <small>{i + 1}</small>
          {id ? <Art c={c} id={id} /> : <Plus />}
        </button>
      ))}
    </div>
  )
}
