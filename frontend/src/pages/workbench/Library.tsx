import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Clock3,
  LayoutGrid,
  List,
  Maximize2,
  Scan,
  Beaker,
  PenLine,
  Shapes,
  FolderPlus,
  ArrowDown,
  ArrowUp,
  Box,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FilePlus2,
  FolderOpen,
  Layers,
  Pencil,
  RotateCcw,
  Search,
  Sparkles,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import type { Blueprint, BlueprintIndexEntry, Catalog } from '../../api/model'
import {
  ensureBlueprintId,
  loadFolders,
  loadGroups,
  migrateFolderKeys,
  saveFolders,
  setFolderForBlueprint,
  type FoldersState,
} from '../../api/storage'
import { GetPresetsMessage, type Preset } from '../../apis/presets/GetPresetsMessage'
import { ImportLayoutMessage, NormalizeIndustrialBlueprintMessage } from '../../apis/simulation/messages'
import { useDialog } from '../../components/DialogHost'
import { completeShoudun } from './completeShoudun.ts'
import { category, groups, humanBase, isWire, label } from './catalog'
import { combine, demonstration } from './cases'
import { BlueprintDetail } from './BlueprintDetail'
import { draftNameTaken } from './drafts'
import { Art } from './Inspector'
import './libraryCenter.css'
import { empty, example } from './demo.ts'
import { bounds, rect } from './geometry.ts'
import {
  builtinBlueprintGroups,
  createRedstoneMarquee,
  describeLibraryEntry,
  inferTopologicalRecipes,
  quickAnalyze,
  readBlueprintGroups,
  resolveEntryCategory,
  type BlueprintGroup,
  type InferredMachineRecipe,
  type ManifestBlueprintCategory,
  type QuickAnalysis,
} from './blueprints'

const RECENT_KEY = 'aic.recent.v1'
const FAVORITES_KEY = 'aic.favorites.v1'

type ThumbRect = { x: number; y: number; w: number; h: number; fill: string }

const RECT_RE = /<rect\b([^>]*?)\/?>/gi
const ATTR_RE = /(x|y|width|height|fill)="([^"]+)"/gi
const COLOR_RE = /^#[0-9a-fA-F]{3,8}$/

function parseThumbRects(svg?: string, layout?: BlueprintIndexEntry['thumbLayout']): ThumbRect[] {
  if (layout) {
    const cells: ThumbRect[] = []
    for (const [fill, values] of Object.entries(layout)) {
      for (let i = 0; i + 3 < values.length; i += 4) {
        const [x, y, w, h] = values.slice(i, i + 4)
        if (w > 0 && h > 0) cells.push({ x, y, w, h, fill })
      }
    }
    if (cells.length) return cells
  }
  if (!svg || svg.length > 4096) return []
  const lower = svg.toLowerCase()
  if (
    !lower.includes('<svg') ||
    lower.includes('<script') ||
    lower.includes('<foreignobject') ||
    lower.includes('javascript:') ||
    lower.includes('<image') ||
    lower.includes('<iframe')
  ) {
    return []
  }
  const rects: ThumbRect[] = []
  RECT_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = RECT_RE.exec(svg)) !== null) {
    const attrs = match[1]
    let x = NaN
    let y = NaN
    let w = NaN
    let h = NaN
    let fill = ''
    ATTR_RE.lastIndex = 0
    let a: RegExpExecArray | null
    while ((a = ATTR_RE.exec(attrs)) !== null) {
      const k = a[1].toLowerCase()
      const v = a[2]
      if (k === 'x') x = Number(v)
      else if (k === 'y') y = Number(v)
      else if (k === 'width') w = Number(v)
      else if (k === 'height') h = Number(v)
      else if (k === 'fill' && COLOR_RE.test(v)) fill = v
    }
    if (
      Number.isFinite(x) &&
      Number.isFinite(y) &&
      Number.isFinite(w) &&
      Number.isFinite(h) &&
      w > 0 &&
      h > 0 &&
      fill
    ) {
      rects.push({ x, y, w, h, fill })
      if (rects.length >= 48) break
    }
  }
  return rects
}

function buildDocThumbRects(c: Catalog, doc: Blueprint): ThumbRect[] {
  const es = doc.entityOrder.map((id) => doc.entities[id]).filter(Boolean)
  if (!es.length) return []
  const b = bounds(c, es)
  const w = Math.max(1, b.w)
  const h = Math.max(1, b.h)
  const scale = Math.min(112 / w, 72 / h)
  const ox = (120 - w * scale) / 2
  const oy = (80 - h * scale) / 2
  const step = Math.max(1, Math.ceil(es.length / 1500))
  const rects: ThumbRect[] = []
  for (let i = 0; i < es.length; i += step) {
    const e = es[i]
    const r = rect(c, e)
    const id = e.definitionId
    const fill = id.startsWith('pipe_')
      ? '#06b6d4'
      : id.startsWith('belt_')
        ? '#f59e0b'
        : isWire(id)
          ? '#f59e0b'
          : id.includes('storager') || id.includes('tank')
            ? '#10b981'
            : id.includes('core') || id.includes('loader') || id.includes('unloader')
              ? '#eab308'
              : '#3b82f6'
    rects.push({
      x: Math.round((ox + (r.x - b.x) * scale) * 10) / 10,
      y: Math.round((oy + (r.y - b.y) * scale) * 10) / 10,
      w: Math.max(.5, Math.round(r.w * scale * 10) / 10),
      h: Math.max(.5, Math.round(r.h * scale * 10) / 10),
      fill,
    })
  }
  return rects
}

function ThumbPreview({ rects, emptyLabel }: { rects: ThumbRect[]; emptyLabel?: string }) {
  // Keep large diagrams faithful without mounting hundreds of individual SVG elements.
  const paths = useMemo(() => {
    const groups = new Map<string, string>()
    if (rects.length > 8) {
      for (const { x, y, w, h, fill } of rects.slice(1)) {
        groups.set(fill, (groups.get(fill) ?? '') + `M${x},${y}h${w}v${h}h-${w}Z`)
      }
    }
    return groups
  }, [rects])
  return (
    <span
      className="bcThumb"
      aria-hidden="true"
    >
      {rects.length > 0 ? (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 120 80"
          preserveAspectRatio="xMidYMid meet"
        >
          {(paths.size ? rects.slice(0, 1) : rects).map((r, idx) => (
            <rect key={idx} x={r.x} y={r.y} width={r.w} height={r.h} fill={r.fill} />
          ))}
          {Array.from(paths, ([fill, d]) => <path key={fill} d={d} fill={fill} />)}
        </svg>
      ) : (
        <span>{emptyLabel ?? '预览'}</span>
      )}
    </span>
  )
}

function readIds(key: string): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function writeFavorites(ids: string[]): boolean {
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(ids))
    return true
  } catch {
    return false
  }
}

function downloadJson(doc: Blueprint) {
  const safeName = (doc.name || 'blueprint').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80)
  const blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${safeName}.json`
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function Paging({
  page,
  size,
  total,
  go,
}: {
  page: number
  size: number
  total: number
  go: (i: number) => void
}) {
  const maxPage = Math.max(1, Math.ceil(total / size))
  return (
    <div className="row pages">
      <button type="button" disabled={!page} onClick={() => go(page - 1)} aria-label="上一页">
        <ChevronLeft />
      </button>
      <select aria-label="跳转页码" value={page} onChange={(e) => go(Number(e.target.value))}>
        {Array.from({ length: maxPage }, (_, i) => <option key={i} value={i}>第 {i + 1} 页</option>)}
      </select>
      <span className="tabular-nums">/ {maxPage} 页 · 共 {total} 项</span>
      <button
        type="button"
        disabled={(page + 1) * size >= total}
        onClick={() => go(page + 1)}
        aria-label="下一页"
      >
        <ChevronRight />
      </button>
    </div>
  )
}

export function CatalogPanel({
  c,
  tool,
  choose,
  pin,
}: {
  c: Catalog
  tool: string
  choose: (s: string) => void
  pin: (s: string, n?: number) => void
}) {
  const [query, search] = useState(''),
    [group, groupBy] = useState('production')
  const list = c.definitions.filter((d) =>
    query
      ? (label(c, d.id) + d.id).toLowerCase().includes(query.toLowerCase())
      : category(d.uiGroup) === group,
  )
  return (
    <>
      <div className="row head">
        <Box /> 制造目录 <span>右键固定至快捷栏 · 悬停按数字指定</span>{' '}
        <span className="ml-auto">{list.length}</span>
      </div>
      <div className="search row">
        <Search />
        <input
          placeholder="搜索设备"
          type="search"
          value={query}
          onChange={(e) => {
            search(e.target.value)
          }}
        />
      </div>
      <select
        className="category"
        value={group}
        aria-label="设备分类"
        onChange={(e) => {
          search('')
          groupBy(e.target.value)
        }}
      >
        {Object.entries(groups).map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
      <div className="scroll cards" key={query + group}>
        {list.map((d) => (
          <button
            key={d.id}
            title={label(c, d.id) + ' · ' + d.footprint.width + '×' + d.footprint.height}
            className={tool === d.id ? 'active' : ''}
            onContextMenu={(ev) => {
              ev.preventDefault()
              pin(d.id)
            }}
            onMouseEnter={(ev) => (ev.currentTarget.dataset.hover = 'true')}
            onMouseLeave={(ev) => delete ev.currentTarget.dataset.hover}
            data-device={d.id}
            onClick={() => choose(d.id)}
          >
            <Art c={c} id={d.id} />
            <span>{label(c, d.id)}</span>
          </button>
        ))}
        {!list.length && <p>未找到设备</p>}
      </div>
    </>
  )
}

type LibraryTab = 'all' | 'recent' | 'terminal' | ManifestBlueprintCategory | 'drafts' | 'favorites'
type SortKey = 'default' | 'name' | 'count' | 'power' | 'area'

const CATEGORY_TABS: [LibraryTab, string][] = [
  ['all', '全部蓝图'],
  ['recent', '最近使用'],
  ['favorites', '我的收藏'],
  ['drafts', '本机草稿'],
  ['terminal', '终端方案'],
  ['complete', '完整产线'],
  ['unit', '标准单元'],
  ['variant', '工程变体'],
  ['mechanism', '机制演示'],
  ['fixture', '回归夹具'],
]

const CATEGORY_LABELS: Record<ManifestBlueprintCategory | 'draft', string> = {
  draft: '本机草稿',
  complete: '完整产线',
  unit: '标准单元',
  variant: '工程变体',
  mechanism: '机制演示',
  fixture: '回归夹具',
}

const CATEGORY_BADGE_CLASS: Record<ManifestBlueprintCategory | 'draft', string> = {
  draft: 'bg-[#1d2d40] text-[#93c9ff] border border-[#2d4a6a]',
  complete: 'bg-[#3a3115] text-[#ffe43b] border border-[#615221]',
  unit: 'bg-[#15313d] text-[#6ce3f8] border border-[#245366]',
  variant: 'bg-[#163329] text-[#5ee0aa] border border-[#245443]',
  mechanism: 'bg-[#361d3b] text-[#e2a4ff] border border-[#562e5e]',
  fixture: 'bg-[#22303c] text-[#c8d6df] border border-[#364959]',
}

type RowItem = {
  stableId: string
  url: string
  name: string
  baseId: string
  count: number
  machineCount: number
  wireCount: number
  powerDemandKw: number
  width: number
  height: number
  area: number
  fixture: boolean
  category: ManifestBlueprintCategory
  isDraft: boolean
  author: string
  tags: string[]
  mainInputs: string[]
  mainOutputs: string[]
  summary: string
  terminal?: boolean
  thumbRects: ThumbRect[]
  searchText: string
  draftId?: string
  docIndex?: number
  preset?: Preset
}

export type LibraryInspection = {
  stableId: string
  name: string
  summary?: string
  loading?: boolean
  error?: string
  stats?: QuickAnalysis
  ambiguousMachines?: InferredMachineRecipe[]
  doc?: Blueprint
  preset?: Preset
}

export type LibraryProps = {
  c: Catalog
  close: () => void
  open: (d: Blueprint, w?: string[]) => void
  load: (s: string, placeIt?: boolean) => void
  upload: () => void
  saved: Blueprint[]
  deploy: (doc: Blueprint) => void
  onEdit: (doc: Blueprint, isDraft: boolean) => void
  onDesign: () => void
  onCapture: () => void
  captureCount: number
  onDeleteDraft?: (blueprintId: string) => Promise<boolean>
  onRenameDraft?: (blueprintId: string, name: string) => Promise<boolean>
  onDuplicateDraft?: (doc: Blueprint) => Promise<boolean>
  onExportJson?: (doc: Blueprint) => void
  foldersState?: FoldersState
  onChangeFolders?: (next: FoldersState) => void
  openParallelGroup?: (group: BlueprintGroup) => void
  runDemo?: (doc: Blueprint, seconds: number, speed: number, warnings: string[]) => void
}

export function Library({
  c,
  close,
  open,
  load,
  upload,
  saved,
  deploy,
  onEdit,
  onCapture,
  captureCount,
  onDesign,
  onDeleteDraft,
  onRenameDraft,
  onDuplicateDraft,
  onExportJson,
  foldersState,
  onChangeFolders,
  openParallelGroup,
  runDemo,
}: LibraryProps) {
  const dialog = useDialog()
  const [tab, setTab] = useState<LibraryTab>('all')
  const [query, search] = useState('')
  const [page, go] = useState(0)
  const [base, setBase] = useState('draft_box')
  const [baseFilter, setBaseFilter] = useState('*')
  const [tagFilter, setTagFilter] = useState('*')
  const [productFilter, setProductFilter] = useState('*')
  const [sortBy, setSortBy] = useState<SortKey>('default')
  const [sortAsc, setSortAsc] = useState(true)
  const [areas, select] = useState<string[]>([])
  const [folder, setFolder] = useState('*')
  const [localFolders, setLocalFolders] = useState<FoldersState>({ names: [], byId: {} })
  const [favorites, setFavorites] = useState<string[]>(() => readIds(FAVORITES_KEY))
  const [userGroups, setUserGroups] = useState<BlueprintGroup[]>(() => readBlueprintGroups())
  const [presets, setPresets] = useState<{ variant: Preset[]; mechanism: Preset[] }>({
    variant: [],
    mechanism: [],
  })
  const [inspecting, setInspecting] = useState<LibraryInspection>()
  const [expanded, setExpanded] = useState(false)
  const [recent] = useState(() => readIds(RECENT_KEY))
  const [listMode, setListMode] = useState(false)
  const [creating, setCreating] = useState(false)
  const inspectingId = useRef<string | undefined>(undefined)
  const activeIds = areas.filter((id) => saved.some((d) => d.blueprintId === id))

  const folders = foldersState ?? localFolders

  useEffect(() => {
    if (foldersState) return
    let alive = true
    void loadFolders()
      .then((loaded) => {
        if (!alive) return
        const migrated = migrateFolderKeys(loaded, saved)
        setLocalFolders(migrated)
        if (JSON.stringify(migrated) !== JSON.stringify(loaded)) {
          void saveFolders(migrated, saved)
        }
      })
      .catch(() => {
        // Keep empty folders state if storage unavailable.
      })
    return () => {
      alive = false
    }
  }, [foldersState, saved])

  useEffect(() => {
    let alive = true
    void loadGroups()
      .then((stored) => {
        if (!alive) return
        const legacy = readBlueprintGroups()
        const byId = new Map<string, BlueprintGroup>()
        for (const g of legacy) byId.set(g.id, g)
        for (const g of stored) byId.set(g.id, g)
        setUserGroups([...byId.values()])
      })
      .catch(() => {
        if (alive) setUserGroups(readBlueprintGroups())
      })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    let alive = true
    void new GetPresetsMessage()
      .send()
      .then((p) => {
        if (!alive) return
        const isPureDecor = (entry: Preset) =>
          entry.id === 'tech-pipe-pixel-art' || entry.title.includes('画画') || entry.title.includes('画板')
        setPresets({
          variant: [...p.modularLines, ...p.techLab.filter((x) => !isPureDecor(x))],
          mechanism: p.techLab.filter(isPureDecor),
        })
      })
      .catch(() => {
        if (alive) dialog.toast('加载模块预设列表失败，已展示本地蓝图', 'warn')
      })
    return () => {
      alive = false
    }
  }, [dialog])

  const builtinGroups = useMemo(() => builtinBlueprintGroups(c), [c])

  const samples = useMemo(
    () => [
      {
        stableId: 'sample:shoudun-raw',
        doc: completeShoudun(),
        category: 'complete' as ManifestBlueprintCategory,
        author: '完整产线',
        tags: ['完整产线', '首墩', '灌装'],
        desc: '首墩 773 实体全流程合成与灌装产线',
      },
      {
        stableId: 'sample:shoudun-full',
        doc: completeShoudun('full'),
        category: 'complete' as ManifestBlueprintCategory,
        author: '完整产线',
        tags: ['完整产线', '首墩', '满载压测'],
        desc: '首墩完整产线 · 全仓 90,000 满载压测工况',
      },
      {
        stableId: 'sample:shoudun-blocked',
        doc: completeShoudun('blocked'),
        category: 'complete' as ManifestBlueprintCategory,
        author: '完整产线',
        tags: ['完整产线', '首墩', '反堵工况'],
        desc: '首墩完整产线 · 下游反堵压测工况',
      },
      {
        stableId: 'sample:shoudun-recovery',
        doc: completeShoudun('recovery'),
        category: 'complete' as ManifestBlueprintCategory,
        author: '完整产线',
        tags: ['完整产线', '首墩', '清空恢复'],
        desc: '首墩完整产线 · 自动清空恢复工况',
      },
      {
        stableId: 'sample:example',
        doc: example(),
        category: 'unit' as ManifestBlueprintCategory,
        author: '官方教学',
        tags: ['标准单元', '教学示例'],
        desc: '官方默认教学产线 · 三路精炼与粉碎联产',
      },
      {
        stableId: 'sample:redstone-marquee',
        doc: createRedstoneMarquee(),
        category: 'mechanism' as ManifestBlueprintCategory,
        author: '观赏演示',
        tags: ['机制演示', '观赏装置'],
        desc: '纯美观观赏装置 · 传送带与管道双环流光跑马灯（无生产作用）',
      },
    ],
    [],
  )

  const docs = useMemo(() => [...saved, ...samples.map((s) => s.doc)], [saved, samples])

  const favoriteSet = useMemo(() => new Set(favorites), [favorites])

  function persistFolders(next: FoldersState) {
    const cleaned = migrateFolderKeys(next, saved)
    if (onChangeFolders) {
      onChangeFolders(cleaned)
      go(0)
      return
    }
    setLocalFolders(cleaned)
    go(0)
    void saveFolders(cleaned, saved).catch(() => {
      dialog.toast('无法保存文件夹到本机存储', 'error')
    })
  }

  async function manageFolder(action: 'add' | 'rename' | 'remove') {
    if (action === 'remove') {
      const ok = await dialog.confirm({
        title: '删除文件夹',
        message: `删除文件夹「${folder}」后，其中的蓝图将移至未分类。是否继续？`,
        confirmText: '确认删除',
        danger: true,
      })
      if (!ok) return
      const byId = { ...folders.byId }
      for (const k of Object.keys(byId)) {
        if (byId[k] === folder) delete byId[k]
      }
      const names = folders.names.filter((n) => n !== folder)
      persistFolders({ names, byId })
      setFolder('*')
      dialog.toast(`已删除文件夹「${folder}」`, 'success')
      return
    }

    const input = await dialog.prompt({
      title: action === 'add' ? '新建文件夹' : '重命名文件夹',
      label: '文件夹名称',
      defaultValue: action === 'rename' ? folder : '',
      placeholder: '请输入文件夹名称',
      confirmText: action === 'add' ? '创建' : '保存',
      required: true,
      validate: (raw) => {
        const trimmed = raw.trim()
        if (!trimmed) return '文件夹名称不能为空'
        if (trimmed === '*') return '文件夹名称不能为 *'
        if (action === 'rename' && trimmed === folder) return null
        if (folders.names.includes(trimmed)) return '已存在同名文件夹'
        return null
      },
    })
    const name = input?.trim()
    if (!name) return
    if (action === 'rename' && name === folder) return
    const byId = { ...folders.byId }
    if (action === 'rename') {
      for (const k of Object.keys(byId)) {
        if (byId[k] === folder) byId[k] = name
      }
    }
    const names =
      action === 'add'
        ? [...folders.names, name]
        : folders.names.map((n) => (n === folder ? name : n))
    persistFolders({ names, byId })
    setFolder(name)
  }

  function toggleFavorite(stableId: string) {
    const next = favoriteSet.has(stableId)
      ? favorites.filter((id) => id !== stableId)
      : [...favorites, stableId]
    setFavorites(next)
    if (!writeFavorites(next)) {
      dialog.toast('无法保存收藏列表', 'error')
    }
  }

  const allRows: RowItem[] = useMemo(() => {
    // Index configured items without running a simulation for every saved drawing.
    const recipes = new Map(c.recipeDefinitions.map((recipe) => [recipe.id, recipe]))
    function indexDocument(doc: Blueprint) {
      const items = new Set<string>()
      const devices = new Set<string>()
      for (const { config, definitionId } of Object.values(doc.entities)) {
        devices.add(definitionId)
        for (const value of Object.values(config)) {
          if (typeof value === 'string' && Object.hasOwn(c.itemDomains, value)) items.add(value)
        }
        const ids = config.channelRecipes
        if (!ids || typeof ids !== 'object') continue
        for (const id of Object.values(ids)) {
          const recipe = recipes.get(id)
          if (!recipe) continue
          for (const item of [...recipe.inputs, ...recipe.outputs]) items.add(item.itemId)
        }
      }
      const description = typeof doc.description === 'string' ? doc.description.trim() : ''
      return {
        items: [...items],
        description,
        keywords: itemText([...items, ...devices]) + ' ' + description,
      }
    }
    const itemText = (items: string[]) => items.map((id) => label(c, id) + ' ' + id).join(' ')
    const draftRows: RowItem[] = saved.map((rawDoc, i) => {
      const doc = ensureBlueprintId(rawDoc)
      const stableId = String(doc.blueprintId)
      const b = bounds(
        c,
        doc.entityOrder.map((id) => doc.entities[id]).filter(Boolean),
      )
      let powerDemandKw = 0
      let wireCount = 0
      for (const id of doc.entityOrder) {
        const e = doc.entities[id]
        if (!e) continue
        const def = c.defs[e.definitionId]
        if (def) powerDemandKw += def.powerDemand
        if (isWire(e.definitionId)) wireCount++
      }
      const width = doc.entityOrder.length ? b.w : 0
      const height = doc.entityOrder.length ? b.h : 0
      const { items, description, keywords } = indexDocument(doc)
      const summary = description || '本机保存草稿'
      return {
        stableId,
        url: '#' + i,
        name: doc.name,
        baseId: doc.baseId,
        count: doc.entityOrder.length,
        machineCount: doc.entityOrder.length - wireCount,
        wireCount,
        powerDemandKw,
        width,
        height,
        area: width * height,
        fixture: false,
        category: 'complete',
        isDraft: true,
        author: '本机草稿',
        tags: ['本机草稿'],
        mainInputs: items,
        mainOutputs: [],
        summary,
        thumbRects: buildDocThumbRects(c, doc),
        searchText: `${doc.name} ${humanBase(doc.baseId)} ${doc.baseId} 本机草稿 ${keywords}`.toLowerCase(),
        draftId: stableId,
        docIndex: i,
      }
    })

    const sampleRows: RowItem[] = samples.map((s, idx) => {
      const doc = s.doc
      const { items, keywords } = indexDocument(doc)
      const es = doc.entityOrder.map((id) => doc.entities[id]).filter(Boolean)
      const b = bounds(c, es)
      let powerDemandKw = 0
      let wireCount = 0
      for (const e of es) {
        const def = c.defs[e.definitionId]
        if (def) powerDemandKw += def.powerDemand
        if (isWire(e.definitionId)) wireCount++
      }
      const width = es.length ? b.w : 0
      const height = es.length ? b.h : 0
      return {
        stableId: s.stableId,
        url: '#' + (saved.length + idx),
        name: doc.name,
        baseId: doc.baseId,
        count: es.length,
        machineCount: es.length - wireCount,
        wireCount,
        powerDemandKw,
        width,
        height,
        area: width * height,
        fixture: false,
        category: s.category,
        isDraft: false,
        author: s.author,
        tags: s.tags,
        mainInputs: items,
        mainOutputs: [],
        summary: s.desc,
        thumbRects: buildDocThumbRects(c, doc),
        searchText: `${doc.name} ${humanBase(doc.baseId)} ${doc.baseId} ${s.desc} ${s.author} ${s.tags.join(' ')} ${keywords}`.toLowerCase(),
        docIndex: saved.length + idx,
      }
    })

    const manifestRows: RowItem[] = c.library.map((rawEntry) => {
      const e = rawEntry as BlueprintIndexEntry
      const entryCat = resolveEntryCategory(e)
      const fallbackMeta = describeLibraryEntry(e.name)
      const author = e.author || fallbackMeta.author || ''
      const tags = e.tags ?? []
      const mainInputs = e.terminal
        ? [...e.mainInputs, ...Object.keys(e.terminal.pickupsByItem), ...Object.keys(e.terminal.resources)]
        : e.mainInputs
      const mainOutputs = e.mainOutputs ?? []
      const count = e.entityCount ?? e.count ?? 0
      const width = e.width ?? 0
      const height = e.height ?? 0
      const machineCount = e.machineCount ?? Math.max(0, count - (e.wireCount ?? 0))
      const wireCount = e.wireCount ?? 0
      const powerDemandKw = e.powerDemandKw ?? 0
      const productText = itemText([...mainInputs, ...mainOutputs])
      const sizeText = width && height ? `${width}×${height}` : ''
      const summaryParts = [
        author,
        sizeText,
        powerDemandKw ? `${powerDemandKw} kW` : '',
        mainOutputs.length ? `产物：${mainOutputs.slice(0, 3).map((id) => label(c, id)).join('、')}` : fallbackMeta.summary,
      ].filter(Boolean)
      const summary = summaryParts.join(' · ')
      return {
        stableId: e.id || e.url,
        url: e.url,
        name: e.name,
        baseId: e.baseId,
        count,
        machineCount,
        wireCount,
        powerDemandKw,
        width,
        height,
        area: width * height,
        fixture: entryCat === 'fixture',
        category: entryCat,
        isDraft: false,
        author,
        tags,
        mainInputs,
        mainOutputs,
        summary,
        terminal: Boolean(e.terminal),
        thumbRects: parseThumbRects(e.thumbSvg, e.thumbLayout),
        searchText: `${e.name} ${humanBase(e.baseId)} ${e.baseId} ${summary} ${author} ${tags.join(' ')} ${productText}`.toLowerCase(),
      }
    })

    const presetRows: RowItem[] = [
      ...presets.variant.map((p) => {
        const summary = `${p.footprintText} · ${p.subtitle}`
        return {
          stableId: 'preset:' + p.id,
          url: 'preset:' + p.id,
          name: p.title,
          baseId: 'draft_box',
          count: 0,
          machineCount: 0,
          wireCount: 0,
          powerDemandKw: 0,
          width: 0,
          height: 0,
          area: 0,
          fixture: false,
          category: 'variant' as ManifestBlueprintCategory,
          isDraft: false,
          author: '工程模块',
          tags: ['工程变体', '模块预设'],
          mainInputs: [],
          mainOutputs: [],
          summary,
          thumbRects: [],
          searchText: `${p.title} ${summary} 模块预设 工程变体`.toLowerCase(),
          preset: p,
        }
      }),
      ...presets.mechanism.map((p) => {
        const summary = `纯观赏装置 · ${p.subtitle}`
        return {
          stableId: 'preset:' + p.id,
          url: 'preset:' + p.id,
          name: p.title,
          baseId: 'draft_box',
          count: 0,
          machineCount: 0,
          wireCount: 0,
          powerDemandKw: 0,
          width: 0,
          height: 0,
          area: 0,
          fixture: false,
          category: 'mechanism' as ManifestBlueprintCategory,
          isDraft: false,
          author: '观赏演示',
          tags: ['机制演示', '模块预设'],
          mainInputs: [],
          mainOutputs: [],
          summary,
          thumbRects: [],
          searchText: `${p.title} ${summary} 模块预设 机制演示`.toLowerCase(),
          preset: p,
        }
      }),
    ]

    const orderRank: Record<ManifestBlueprintCategory, number> = {
      complete: 0,
      unit: 1,
      variant: 2,
      mechanism: 3,
      fixture: 4,
    }

    // Let users see a mix of layouts before the alternate operating cases.
    const featured = sampleRows.filter((e) => e.stableId === 'sample:shoudun-raw' || e.stableId === 'sample:shoudun-full')
    const otherCases = sampleRows.filter((e) => !featured.includes(e))
    return [...draftRows, ...featured, ...manifestRows, ...otherCases, ...presetRows].sort((a, b) => {
      if (a.isDraft !== b.isDraft) return a.isDraft ? -1 : 1
      return orderRank[a.category] - orderRank[b.category]
    })
  }, [saved, samples, c, presets])

  const filterFacets = useMemo(() => {
    const baseSet = new Set<string>()
    const tagCount = new Map<string, number>()
    const productSet = new Set<string>()
    for (const r of allRows) {
      if (r.baseId) baseSet.add(r.baseId)
      for (const t of r.tags) tagCount.set(t, (tagCount.get(t) ?? 0) + 1)
      for (const p of r.mainOutputs) productSet.add(p)
      for (const p of r.mainInputs) productSet.add(p)
    }
    const baseOptions = [...baseSet].sort((a, b) => humanBase(a).localeCompare(humanBase(b), 'zh-CN'))
    const tagOptions = [...tagCount.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
      .map(([t]) => t)
    const productOptions = [...productSet].sort((a, b) =>
      label(c, a).localeCompare(label(c, b), 'zh-CN'),
    )
    return {
      baseOptions: baseOptions.map((id) => <option key={id} value={id}>{humanBase(id)}</option>),
      tagOptions: tagOptions.map((tag) => <option key={tag} value={tag}>{tag}</option>),
      productOptions: productOptions.map((id) => <option key={id} value={id}>{label(c, id)}</option>),
    }
  }, [allRows, c])

  const tabCounts = useMemo(() => {
    const counts: Record<LibraryTab, number> = {
      all: 0,
      recent: 0,
      terminal: 0,
      complete: 0,
      unit: 0,
      variant: 0,
      mechanism: 0,
      fixture: 0,
      drafts: 0,
      favorites: 0,
    }
    for (const r of allRows) {
      counts.all++
      if (recent.includes(r.stableId)) counts.recent++
      if (r.terminal) counts.terminal++
      if (!r.isDraft) counts[r.category]++
      if (r.isDraft) counts.drafts++
      if (favoriteSet.has(r.stableId)) counts.favorites++
    }
    return counts
  }, [allRows, favoriteSet, recent])

  const filteredList = useMemo(() => {
    const words = query.trim() ? query.trim().toLowerCase().split(/\s+/) : []
    const filtered = allRows.filter((e) => {
      if (tab === 'recent') {
        if (!recent.includes(e.stableId)) return false
      } else if (tab === 'terminal') {
        if (!e.terminal) return false
      } else if (tab === 'drafts') {
        if (!e.isDraft) return false
      } else if (tab === 'favorites') {
        if (!favoriteSet.has(e.stableId)) return false
      } else if (tab !== 'all' && (e.isDraft || e.category !== tab)) {
        return false
      }
      if (folder !== '*' && (folders.byId[e.stableId] ?? '') !== folder) return false
      if (baseFilter !== '*' && e.baseId !== baseFilter) return false
      if (tagFilter !== '*' && !e.tags.includes(tagFilter)) return false
      if (
        productFilter !== '*' &&
        !e.mainOutputs.includes(productFilter) &&
        !e.mainInputs.includes(productFilter)
      ) {
        return false
      }
      if (words.length && !words.every((word) => e.searchText.includes(word))) return false
      return true
    })

    if (sortBy === 'default') return tab === 'recent'
      ? filtered.sort((a, b) => recent.indexOf(a.stableId) - recent.indexOf(b.stableId))
      : filtered
    const dir = sortAsc ? 1 : -1
    return [...filtered].sort((a, b) => {
      if (sortBy === 'name') return a.name.localeCompare(b.name, 'zh-CN') * dir
      if (sortBy === 'count') return (a.count - b.count) * dir
      if (sortBy === 'power') return (a.powerDemandKw - b.powerDemandKw) * dir
      return (a.area - b.area) * dir
    })
  }, [allRows, tab, folder, folders.byId, baseFilter, tagFilter, productFilter, query, favoriteSet, recent, sortBy, sortAsc])

  async function resolveEntryBlueprint(e: RowItem): Promise<Blueprint> {
    if (e.docIndex !== undefined) return docs[e.docIndex]
    if (e.preset) {
      const res = await new ImportLayoutMessage(e.preset.layout).send()
      return res.blueprint
    }
    const raw = await (await fetch('/' + e.url)).json()
    const res = await (raw.schema === 1
      ? new ImportLayoutMessage(raw)
      : new NormalizeIndustrialBlueprintMessage(raw, 1)
    ).send()
    return res.blueprint
  }

  async function inspectEntry(e: RowItem) {
    if (inspectingId.current === e.stableId && !inspecting?.error) return
    inspectingId.current = e.stableId
    setInspecting({ stableId: e.stableId, name: e.name, summary: e.summary, loading: true, preset: e.preset })
    try {
      const doc = await resolveEntryBlueprint(e)
      if (inspectingId.current !== e.stableId) return
      const stats = quickAnalyze(c, doc)
      const inference = inferTopologicalRecipes(c, doc)
      const ambiguousMachines = Object.values(inference.machines)
        .flat()
        .filter((m) => m.status === 'ambiguous')
      setInspecting({
        stableId: e.stableId,
        name: e.name,
        summary: e.summary,
        stats,
        ambiguousMachines,
        doc,
        preset: e.preset,
      })
    } catch (err) {
      if (inspectingId.current !== e.stableId) return
      setInspecting({
        stableId: e.stableId,
        name: e.name,
        summary: e.summary,
        error: (err as Error).message,
        preset: e.preset,
      })
    }
  }

  async function openPreset(p: Preset, placeIt: boolean, demoMode = false) {
    try {
      const res = await new ImportLayoutMessage(p.layout).send()
      if (placeIt) deploy(res.blueprint)
      else if (demoMode && runDemo) runDemo(demonstration(c, res.blueprint, p), p.options.seconds, 10, res.warnings)
      else open(res.blueprint, res.warnings)
    } catch (err) {
      dialog.toast(`加载预设「${p.title}」失败：${(err as Error).message}`, 'error')
    }
  }

  async function handleDuplicate(e: RowItem) {
    try {
      const doc = await resolveEntryBlueprint(e)
      if (onDuplicateDraft) await onDuplicateDraft(doc)
      else onEdit(doc, false)
    } catch (err) {
      dialog.toast(`复制副本失败：${(err as Error).message}`, 'error')
    }
  }

  async function handleExport(e: RowItem) {
    try {
      const doc = await resolveEntryBlueprint(e)
      if (onExportJson) {
        onExportJson(doc)
      } else {
        downloadJson(doc)
        dialog.toast(`已导出「${doc.name}」JSON`, 'success')
      }
    } catch (err) {
      dialog.toast(`导出失败：${(err as Error).message}`, 'error')
    }
  }

  async function handleRenameDraft(e: RowItem) {
    if (!e.draftId || !onRenameDraft) return
    const next = await dialog.prompt({
      title: '重命名草稿',
      label: '新草稿名称',
      defaultValue: e.name,
      placeholder: '请输入蓝图名称',
      validate: (v) => draftNameTaken(saved, v, e.draftId) ? '已有同名蓝图，请换个名称' : null,
      confirmText: '保存',
      required: true,
    })
    const trimmed = next?.trim()
    if (!trimmed || trimmed === e.name) return
    if (await onRenameDraft(e.draftId, trimmed)) {
      setInspecting((prev) => prev?.stableId === e.stableId
        ? { ...prev, name: trimmed, doc: prev.doc && { ...prev.doc, name: trimmed } }
        : prev)
    }
  }

  async function handleDeleteDraft(e: RowItem) {
    if (!e.draftId || !onDeleteDraft) return
    const ok = await dialog.confirm({
      title: '删除草稿',
      message: `确认删除草稿「${e.name}」？此操作不可撤销。`,
      confirmText: '确认删除',
      danger: true,
    })
    if (!ok) return
    if (await onDeleteDraft(e.draftId)) {
      select((ids) => ids.filter((id) => id !== e.stableId))
      if (inspectingId.current === e.stableId) clearPreview()
    }
  }

  const hasSecondaryFilter =
    baseFilter !== '*' || tagFilter !== '*' || productFilter !== '*' || folder !== '*' || Boolean(query.trim())
  const visibleGroups = tab === 'drafts' ? userGroups
    : tab === 'complete' || tab === 'all' ? [...userGroups, ...builtinGroups] : []
  const pageSize = 8
  const results = useRef<HTMLDivElement>(null)
  const safePage = Math.min(page, Math.max(0, Math.ceil(filteredList.length / pageSize) - 1))
  const pageItems = filteredList.slice(safePage * pageSize, safePage * pageSize + pageSize)
  const current = pageItems.find((e) => e.stableId === inspecting?.stableId)
  const [previewEnabled, setPreviewEnabled] = useState(() => window.innerWidth >= 1150)
  useEffect(() => {
    results.current?.scrollTo(0, 0)
  }, [safePage, query, tab, folder, sortBy, sortAsc, baseFilter, tagFilter, productFilter])

  function clearPreview() {
    inspectingId.current = undefined
    setExpanded(false)
    setInspecting(undefined)
  }

  useEffect(() => {
    if (!previewEnabled || current || !pageItems.length || window.innerWidth < 1150) return
    const timer = window.setTimeout(() => void inspectEntry(pageItems[0]), 250)
    return () => window.clearTimeout(timer)
  }, [previewEnabled, current, safePage, filteredList])

  useEffect(() => {
    const back = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return
      if (creating) setCreating(false)
      else if (expanded) setExpanded(false)
      else if (current && window.innerWidth < 1150) clearPreview()
      else return
      event.stopPropagation()
    }
    window.addEventListener('keydown', back, true)
    return () => window.removeEventListener('keydown', back, true)
  }, [creating, expanded, current])

  function preview(e: RowItem, fullscreen = false) {
    setPreviewEnabled(true)
    setExpanded(fullscreen)
    void inspectEntry(e)
  }

  function resetFilters() {
    search('')
    setFolder('*')
    setBaseFilter('*')
    setTagFilter('*')
    setProductFilter('*')
    go(0)
  }

  function remember(e: RowItem) {
    const ids = [e.stableId, ...readIds(RECENT_KEY).filter((id) => id !== e.stableId)]
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(ids.slice(0, 36)))
    } catch {
      dialog.toast('本机未能记录最近使用的蓝图', 'warn')
    }
  }

  function useEntry(e: RowItem, place = false) {
    remember(e)
    if (e.preset) void openPreset(e.preset, place)
    else if (e.docIndex !== undefined) {
      if (place) deploy(docs[e.docIndex])
      else open(docs[e.docIndex])
    } else load(e.url, place)
  }

  async function editEntry(e: RowItem) {
    try {
      const doc = inspecting?.stableId === e.stableId && inspecting.doc
        ? inspecting.doc
        : await resolveEntryBlueprint(e)
      remember(e)
      onEdit(doc, e.isDraft)
    } catch (error) {
      dialog.toast('无法编辑蓝图 · ' + (error as Error).message, 'error')
    }
  }

  function renderTab([key, title]: [LibraryTab, string]) {
    return (
      <button key={key} type="button" role="tab" aria-selected={tab === key}
        onClick={() => { setTab(key); setFolder('*'); go(0) }}>
        {key === 'recent' ? <Clock3 /> : key === 'favorites' ? <Star /> :
          key === 'drafts' ? <PenLine /> : key === 'all' ? <Layers /> : null}
        {title}
        <span>{tabCounts[key]}</span>
      </button>
    )
  }

  function renderCard(e: RowItem) {
    const badgeKey = e.isDraft ? 'draft' : e.category
    const isFav = favoriteSet.has(e.stableId)
    return (
      <article key={e.stableId} data-blueprint-id={e.stableId} className={'bcCard' + (current === e ? ' activeRow' : '')}>
        <div className="bcMedia">
          <button type="button" aria-label={'预览 ' + e.name} title="快速分析此蓝图"
            className="bcPreview" onClick={() => preview(e)} onDoubleClick={() => preview(e, true)}>
            {e.terminal ? <img alt="" loading="lazy" src={'/' + e.url + '.svg'} /> :
              <ThumbPreview rects={e.thumbRects} emptyLabel={e.preset ? '模块预设' : e.count ? '点击查看布局' : '空图'} />}
          </button>
          <span className={'bcBadge ' + CATEGORY_BADGE_CLASS[badgeKey]}>
            {e.terminal ? '终端方案' : CATEGORY_LABELS[badgeKey]}
          </span>
          <button type="button" className="bcStar" title={isFav ? '取消收藏' : '加入收藏'}
            aria-label={(isFav ? '取消收藏 ' : '收藏 ') + e.name} aria-pressed={isFav}
            onClick={() => toggleFavorite(e.stableId)}>
            <Star fill={isFav ? 'currentColor' : 'none'} />
          </button>
          <button type="button" className="bcEnlarge" title="查看详情" aria-label={'查看详情 ' + e.name}
            onClick={() => preview(e, true)}><Maximize2 /></button>
        </div>
        <button type="button" className="libraryRow" onClick={() => preview(e)} onDoubleClick={() => preview(e, true)}
          title={e.name + ' · 双击查看详情\n' + e.summary}>
          <b>{e.name}</b>
          <span>{[humanBase(e.baseId), e.area ? e.width + '×' + e.height : '', e.count ? e.count + ' 实体' : e.preset?.footprintText].filter(Boolean).join(' · ')}</span>
        </button>
        <div className="bcActions">
          <button type="button" onClick={() => void editEntry(e)} title={e.isDraft ? '编辑蓝图' : '编辑副本'}>
            <PenLine />编辑
          </button>
          <button type="button" onClick={() => useEntry(e)}><Beaker />独立调试</button>
          <button type="button" className="primary" onClick={() => useEntry(e, true)}>摆放</button>
        </div>
        <div className="bcTools">
          {e.isDraft && (
            <input type="checkbox" aria-label={'联调 ' + e.name} title="勾选多张草稿进行多基地联调"
              checked={activeIds.includes(e.stableId)}
              onChange={(event) => select(event.target.checked
                ? [...activeIds, e.stableId] : activeIds.filter((id) => id !== e.stableId))} />
          )}
          <select className="moveFolder" aria-label={'移动 ' + e.name} title="移动到文件夹"
            value={folders.byId[e.stableId] ?? ''}
            onChange={(event) => persistFolders(setFolderForBlueprint(folders, e.stableId, event.target.value || null))}>
            <option value="">未分类</option>
            {folders.names.map((n) => <option key={n}>{n}</option>)}
          </select>
          {e.preset && runDemo && (
            <button type="button" title="补充供电供料 10× 演示"
              onClick={() => { remember(e); void openPreset(e.preset!, false, true) }}><Sparkles />演示</button>
          )}
          {e.draftId && onRenameDraft && <button type="button" title="重命名草稿" aria-label={'重命名 ' + e.name}
            onClick={() => void handleRenameDraft(e)}><Pencil /></button>}
          <button type="button" title="复制副本" aria-label={'复制副本 ' + e.name}
            onClick={() => void handleDuplicate(e)}><Copy /></button>
          <button type="button" title="导出 JSON" aria-label={'导出 JSON ' + e.name}
            onClick={() => void handleExport(e)}><Download /></button>
          {e.draftId && onDeleteDraft && <button type="button" title="删除草稿" aria-label={'删除 ' + e.name}
            onClick={() => void handleDeleteDraft(e)}><Trash2 /></button>}
        </div>
      </article>
    )
  }

  return (
    <div className="shade bcShade" onClick={close}>
      <div className="dialog library bcCenter" onClick={(event) => event.stopPropagation()}
        role="dialog" aria-label="蓝图库与蓝图组" aria-modal="true">
        <div className="head row">
          <FolderOpen />
          <strong>蓝图中心</strong>
          <span>/ {filteredList.length}</span>
          <div className="search row librarySearch">
            <Search />
            <input type="search" placeholder="搜索产线或基地" aria-label="搜索蓝图、原料、产物或基地"
              value={query} onChange={(e) => { search(e.target.value); go(0) }} />
          </div>
          <button type="button" onClick={upload}><Upload />导入 JSON</button>
          <button type="button" onClick={onDesign}><Shapes />蓝图自建</button>
          <button type="button" className="primary" onClick={() => setCreating(true)}><FilePlus2 />新建蓝图</button>
          <button type="button" onClick={close} title="关闭" aria-label="关闭蓝图库"><X /></button>
        </div>

        <div className={'libraryBody' + (previewEnabled ? ' hasDetail' : '')}>
          <nav className="bcNav" aria-label="蓝图导航">
            <div className="libraryCats" role="tablist" aria-label="蓝图分类" aria-orientation="vertical">
              {CATEGORY_TABS.slice(0, 4).map(renderTab)}
              <div className="bcSection">内置蓝图</div>
              {CATEGORY_TABS.slice(4).map(renderTab)}
            </div>
            <div className="bcSection">文件夹</div>
            <select aria-label="文件夹" value={folder} onChange={(e) => { setFolder(e.target.value); go(0) }}>
              <option value="*">全部文件夹</option>
              <option value="">未分类</option>
              {folders.names.map((n) => <option key={n}>{n}</option>)}
            </select>
            <button type="button" onClick={() => void manageFolder('add')}><FolderPlus />新建文件夹</button>
            {folder && folder !== '*' && <>
              <button type="button" onClick={() => void manageFolder('rename')}><Pencil />重命名文件夹</button>
              <button type="button" onClick={() => void manageFolder('remove')}><Trash2 />删除文件夹</button>
            </>}
          </nav>
          <div className="libraryMaster">
            <div className="libraryToolbar">
              <select
                aria-label="筛选基地"
                value={baseFilter}
                onChange={(e) => {
                  setBaseFilter(e.target.value)
                  go(0)
                }}
              >
                <option value="*">全部基地</option>
                {filterFacets.baseOptions}
              </select>
              <select
                aria-label="筛选标签"
                value={tagFilter}
                onChange={(e) => {
                  setTagFilter(e.target.value)
                  go(0)
                }}
              >
                <option value="*">全部标签</option>
                {filterFacets.tagOptions}
              </select>
              <select
                aria-label="筛选产物"
                value={productFilter}
                onChange={(e) => {
                  setProductFilter(e.target.value)
                  go(0)
                }}
              >
                <option value="*">全部物品与产物</option>
                {filterFacets.productOptions}
              </select>
              <select
                aria-label="排序方式"
                value={sortBy}
                onChange={(e) => {
                  setSortBy(e.target.value as SortKey)
                  go(0)
                }}
              >
                <option value="default">分类默认</option>
                <option value="name">名称</option>
                <option value="count">实体数</option>
                <option value="power">功耗</option>
                <option value="area">尺寸</option>
              </select>
              <button
                type="button"
                disabled={sortBy === 'default'}
                onClick={() => setSortAsc((v) => !v)}
                title={sortAsc ? '当前升序，点击切换降序' : '当前降序，点击切换升序'}
                aria-label={sortAsc ? '升序' : '降序'}
              >
                {sortAsc ? <ArrowUp className="h-4 w-4" /> : <ArrowDown className="h-4 w-4" />}
              </button>
              <button type="button" title={listMode ? '卡片视图' : '列表视图'} onClick={() => setListMode(!listMode)}>
                {listMode ? <LayoutGrid /> : <List />}
              </button>
              {hasSecondaryFilter && <button type="button" title="重置筛选" onClick={resetFilters}>
                <RotateCcw />
              </button>}
            </div>
            <div ref={results} className="scroll">
              {visibleGroups.length > 0 && !hasSecondaryFilter && safePage === 0 && (
                <details className="bcGroups">
                  <summary>蓝图组 · {visibleGroups.length} 组并行分析</summary>
                  {visibleGroups.map((g) => (
                    <div key={g.id} className="groupStripCard row">
                      <Layers />
                      <div className="min-w-0 truncate">{g.name} · {g.sources.length} 座基地</div>
                      {openParallelGroup && <button type="button" className="ml-auto"
                        onClick={() => { close(); openParallelGroup(g) }}>并行分析</button>}
                    </div>
                  ))}
                </details>
              )}
              <div className={'bcGrid' + (listMode ? ' bcList' : '')}>{pageItems.map(renderCard)}</div>
              {!filteredList.length && <div className="bcEmpty">
                <FolderOpen />
                {hasSecondaryFilter ? '当前筛选下没有匹配的蓝图' : tab === 'favorites' ? '点击蓝图右上角的星标即可收藏'
                  : tab === 'recent' ? '编辑、调试或摆放过的蓝图会出现在这里' : '这里还没有蓝图'}
                {hasSecondaryFilter ? <button type="button" onClick={resetFilters}>重置筛选</button>
                  : <button type="button" onClick={() => setTab('all')}>浏览全部蓝图</button>}
              </div>}
            </div>
            {activeIds.length > 0 && <div className="bcJoint row">
              <button type="button" className="primary" disabled={activeIds.length < 2}
                onClick={() => open(combine(c, activeIds.map((id) => saved.find((d) => d.blueprintId === id)!)))}>
                多基地联调 · {activeIds.length}
              </button>
              <button type="button" onClick={() => select([])}>清空勾选</button>
            </div>}
            <Paging page={safePage} size={pageSize} total={filteredList.length} go={go} />
          </div>
          {previewEnabled && current && inspecting ? (
            <div className={'bcPanel' + (expanded ? ' bcFull' : '')}>
              <BlueprintDetail key={current.stableId} c={c} inspecting={inspecting} expanded={expanded}
                onExpand={setExpanded} onClose={() => { setPreviewEnabled(false); clearPreview() }}
                actions={inspecting.doc && <>
                  <button type="button" className="primary" onClick={() => useEntry(current, true)}>部署到画布</button>
                  <button type="button" onClick={() => void editEntry(current)}>{current.isDraft ? '编辑蓝图' : '编辑副本'}</button>
                  <button type="button" onClick={() => useEntry(current)}>打开独立调试</button>
                  <button type="button" onClick={() => void handleExport(current)}>导出 JSON</button>
                </>} />
            </div>
          ) : previewEnabled ? <div className="bcEmpty bcPlaceholder"><Scan />点击缩略图预览蓝图</div> : null}
        </div>
        {creating && <div className="bcVeil" onClick={() => setCreating(false)}>
          <div className="bcCreate" role="dialog" aria-label="新建蓝图" onClick={(event) => event.stopPropagation()}>
            <div className="row">
              <b>新建蓝图</b>
              <button type="button" className="ml-auto" aria-label="关闭新建蓝图" onClick={() => setCreating(false)}><X /></button>
            </div>
            <select value={base} aria-label="新建基地" onChange={(e) => setBase(e.target.value)}>
              {c.baseDefinitions.map((b) => <option value={b.id} key={b.id}>{humanBase(b.id)}</option>)}
            </select>
            <button type="button" className="primary" onClick={() => onEdit(empty('未命名蓝图', base), false)}>
              <FilePlus2 />新建空白蓝图
            </button>
            <button type="button" onClick={onCapture}>
              <Scan />{captureCount ? '保存当前选区 · ' + captureCount + ' 个实体' : '从当前画布框选'}
            </button>
            <button type="button" onClick={onDesign}><Shapes />按目标产物设计</button>
            <button type="button" onClick={() => onEdit(example(), false)}><Sparkles />三线示例</button>
            <button type="button" onClick={upload}><Upload />导入 JSON</button>
          </div>
        </div>}
      </div>
    </div>
  )
}
