import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Clock3, FolderOpen, MapPin, Search, Star, X } from 'lucide-react'
import type { Blueprint, Catalog } from '../../api/model'
import { GetPresetsMessage, type Preset } from '../../apis/presets/GetPresetsMessage'
import { ImportLayoutMessage } from '../../apis/simulation/messages'
import { useDialog } from '../../components/DialogHost'
import { createRedstoneMarquee } from './blueprints'
import { label } from './catalog'
import { completeShoudun } from './completeShoudun'
import { example } from './demo'
import { TerminalBuilder } from './TerminalBuilder'
import './blueprintTools.css'

type ToolsProps = {
  c: Catalog
  load: (url: string, place?: boolean, fullOutput?: string, edit?: boolean) => Promise<void>
  close: () => void
}

export function BlueprintDesigner({ c, load, back, close }: ToolsProps & { back: () => void }) {
  const [search, setSearch] = useState('')
  const urls = useMemo(() => {
    const terms = search.trim().toLowerCase().split(/\s+/)
    return new Set(c.library.filter(e => {
      if (!e.terminal) return false
      const items = [...e.mainOutputs, ...e.mainInputs, ...Object.keys(e.terminal.pickupsByItem), ...Object.keys(e.terminal.resources)]
      const text = [e.name, ...items, ...items.map(id => label(c, id))].join(' ').toLowerCase()
      return terms.every(term => text.includes(term))
    }).map(e => e.url))
  }, [c, search])
  return (
    <div className="bpTools" role="dialog" aria-modal="true" aria-label="蓝图设计器">
      <div className="bpDesignHead">
        <button onClick={back}><ArrowLeft />蓝图中心</button>
        <b>按产物选方案</b>
        <label><Search /><input type="search" placeholder="产物、原料或 ID" value={search}
          onChange={ev => setSearch(ev.target.value)} /></label>
        <button title="返回画布" onClick={close}><X /></button>
      </div>
      <TerminalBuilder c={c} urls={urls} load={load} edit={url => void load(url, false, undefined, true)} />
    </div>
  )
}

function readIds(key: string): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(raw) ? raw.filter(id => typeof id === 'string') : []
  } catch { return [] }
}

const samples: Record<string, () => Blueprint> = {
  'sample:example': example,
  'sample:redstone-marquee': createRedstoneMarquee,
  'sample:shoudun-raw': completeShoudun,
  'sample:shoudun-full': () => completeShoudun('full'),
  'sample:shoudun-recovery': () => completeShoudun('recovery'),
  'sample:shoudun-blocked': () => completeShoudun('blocked'),
}

export function QuickBlueprints({ c, saved, deploy, load, browse, close }: ToolsProps & {
  saved: Blueprint[]
  deploy: (doc: Blueprint) => void
  browse: () => void
}) {
  const dialog = useDialog()
  const [pinned] = useState(() => readIds('aic.favorites.v1'))
  const [recent] = useState(() => readIds('aic.recent.v1'))
  const [presets, setPresets] = useState<Preset[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (![...pinned, ...recent].some(id => id.startsWith('preset:'))) return
    let active = true
    void new GetPresetsMessage().send().then(reply => {
      if (active) setPresets([...reply.modularLines, ...reply.techLab])
    }).catch(() => { if (active) dialog.toast('预设暂不可用，可从蓝图库重试', 'warn') })
    return () => { active = false }
  }, [pinned, recent, dialog])

  const entries = useMemo(() => {
    const rows = new Map<string, { name: string; place: () => void | Promise<void> }>()
    for (const id of new Set([...pinned, ...recent])) {
      const doc = saved.find(x => x.blueprintId === id) ?? (Object.hasOwn(samples, id) ? samples[id]() : undefined)
      const entry = c.library.find(x => (x.id || x.url) === id)
      const preset = presets.find(x => 'preset:' + x.id === id)
      if (doc) rows.set(id, { name: doc.name, place: () => deploy(doc) })
      else if (entry) rows.set(id, { name: entry.name, place: () => load(entry.url, true) })
      else if (preset) rows.set(id, { name: preset.title, place: async () => deploy((await new ImportLayoutMessage(preset.layout).send()).blueprint) })
    }
    return rows
  }, [c, saved, pinned, recent, presets, deploy, load])

  return (
    <div className="bpQuickShade" onClick={close}>
      <section className="bpQuick" role="dialog" aria-modal="true" aria-label="常用蓝图" onClick={ev => ev.stopPropagation()}>
        <div className="bpDesignHead">
          <b>选择蓝图摆放</b>
          <button onClick={browse}><FolderOpen />蓝图库</button>
          <button title="关闭常用蓝图" onClick={close}><X /></button>
        </div>
        <div className="bpQuickList">
          {!entries.size && <p>在蓝图库点击星标收藏，或打开一张蓝图，下次就能从这里直接摆放。</p>}
          {[...entries].map(([id, entry]) => (
            <button key={id} disabled={busy} title={entry.name} onClick={async () => {
              setBusy(true)
              try { await entry.place() }
              catch (err) { dialog.toast((err as Error).message, 'error') }
              finally { setBusy(false) }
            }}>
              {pinned.includes(id) ? <Star color="var(--accent)" /> : <Clock3 />}
              <span>{entry.name}</span><MapPin />
            </button>
          ))}
        </div>
      </section>
    </div>
  )
}
