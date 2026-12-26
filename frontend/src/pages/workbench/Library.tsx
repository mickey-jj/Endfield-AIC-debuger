import { useEffect, useMemo, useState } from 'react'
import {
  Activity,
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
import { Art } from './Inspector'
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

const FAVORITES_KEY = 'aic.favorites.v1'

type ThumbRect = { x: number; y: number; w: number; h: number; fill: string }

const RECT_RE = /<rect\b([^>]*?)\/?>/gi
const ATTR_RE = /(x|y|width|height|fill)="([^"]+)"/gi
const COLOR_RE = /^#[0-9a-fA-F]{3,8}$/

function parseThumbRects(svg?: string): ThumbRect[] {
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
  const step = Math.max(1, Math.ceil(es.length / 40))
  const rects: ThumbRect[] = []
  for (let i = 0; i < es.length && rects.length < 40; i += step) {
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
      w: Math.max(2, Math.round(r.w * scale * 10) / 10),
      h: Math.max(2, Math.round(r.h * scale * 10) / 10),
      fill,
    })
  }
  return rects
}

function ThumbPreview({ rects, emptyLabel }: { rects: ThumbRect[]; emptyLabel?: string }) {
  return (
    <span
      className="inline-flex h-[48px] w-[72px] shrink-0 items-center justify-center overflow-hidden rounded-[3px] border border-[#2a3947] bg-[#0a1016]"
      aria-hidden="true"
    >
      {rects.length > 0 ? (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 120 80"
          preserveAspectRatio="xMidYMid meet"
          style={{ width: 72, height: 48, display: 'block' }}
        >
          {rects.map((r, idx) => (
            <rect key={idx} x={r.x} y={r.y} width={r.w} height={r.h} fill={r.fill} />
          ))}
        </svg>
      ) : (
        <span className="text-[11px] text-[#6a7d8d]">{emptyLabel ?? '预览'}</span>
      )}
    </span>
  )
}

function readFavorites(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(FAVORITES_KEY) ?? '[]')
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
    <div className="row pages border-t border-[#202d38] px-3 py-1.5 text-[13.5px] text-[#b7c6d1]">
      <button type="button" disabled={!page} onClick={() => go(page - 1)} aria-label="上一页">
        <ChevronLeft />
      </button>
      <span className="tabular-nums">
        第 {page + 1} / {maxPage} 页 · 共 {total} 项
      </span>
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

type LibraryTab = 'all' | ManifestBlueprintCategory | 'drafts' | 'favorites'
type SortKey = 'default' | 'name' | 'count' | 'power' | 'area'

const CATEGORY_TABS: [LibraryTab, string][] = [
  ['all', '全部产线'],
  ['complete', '完整产线'],
  ['unit', '标准单元'],
  ['variant', '工程变体'],
  ['mechanism', '机制演示'],
  ['fixture', '回归夹具'],
  ['drafts', '本机草稿'],
  ['favorites', '我的收藏'],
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
  thumbRects: ThumbRect[]
  searchText: string
  draftId?: string
  docIndex?: number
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
  onDeleteDraft?: (blueprintId: string) => void
  onRenameDraft?: (blueprintId: string, name: string) => void
  onDuplicateDraft?: (doc: Blueprint) => void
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
  const [areas, select] = useState<number[]>([])
  const [folder, setFolder] = useState('*')
  const [localFolders, setLocalFolders] = useState<FoldersState>({ names: [], byId: {} })
  const [favorites, setFavorites] = useState<string[]>(() => readFavorites())
  const [userGroups, setUserGroups] = useState<BlueprintGroup[]>(() => readBlueprintGroups())
  const [presets, setPresets] = useState<{ variant: Preset[]; mechanism: Preset[] }>({
    variant: [],
    mechanism: [],
  })
  const [inspecting, setInspecting] = useState<{
    stableId: string
    name: string
    summary?: string
    loading?: boolean
    error?: string
    stats?: QuickAnalysis
    ambiguousMachines?: InferredMachineRecipe[]
    doc?: Blueprint
    preset?: Preset
  }>()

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
      const summary = '本机保存草稿'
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
        mainInputs: [],
        mainOutputs: [],
        summary,
        thumbRects: buildDocThumbRects(c, doc),
        searchText: `${doc.name} ${humanBase(doc.baseId)} ${doc.baseId} ${summary} 本机草稿`.toLowerCase(),
        draftId: stableId,
        docIndex: i,
      }
    })

    const sampleRows: RowItem[] = samples.map((s, idx) => {
      const doc = s.doc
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
        mainInputs: [],
        mainOutputs: [],
        summary: s.desc,
        thumbRects: buildDocThumbRects(c, doc),
        searchText: `${doc.name} ${humanBase(doc.baseId)} ${doc.baseId} ${s.desc} ${s.author} ${s.tags.join(' ')}`.toLowerCase(),
        docIndex: saved.length + idx,
      }
    })

    const manifestRows: RowItem[] = c.library.map((rawEntry) => {
      const e = rawEntry as BlueprintIndexEntry
      const entryCat = resolveEntryCategory(e)
      const fallbackMeta = describeLibraryEntry(e.name)
      const author = e.author || fallbackMeta.author || ''
      const tags = e.tags ?? []
      const mainInputs = e.mainInputs ?? []
      const mainOutputs = e.mainOutputs ?? []
      const count = e.entityCount ?? e.count ?? 0
      const width = e.width ?? 0
      const height = e.height ?? 0
      const machineCount = e.machineCount ?? Math.max(0, count - (e.wireCount ?? 0))
      const wireCount = e.wireCount ?? 0
      const powerDemandKw = e.powerDemandKw ?? 0
      const productText = [...mainInputs, ...mainOutputs]
        .map((id) => `${label(c, id)} ${id}`)
        .join(' ')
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
        thumbRects: parseThumbRects(e.thumbSvg),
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

    return [...draftRows, ...sampleRows, ...manifestRows, ...presetRows].sort((a, b) => {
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
    return { baseOptions, tagOptions, productOptions }
  }, [allRows, c])

  const tabCounts = useMemo(() => {
    const counts: Record<LibraryTab, number> = {
      all: 0,
      complete: 0,
      unit: 0,
      variant: 0,
      mechanism: 0,
      fixture: 0,
      drafts: 0,
      favorites: 0,
    }
    for (const r of allRows) {
      if (r.category !== 'fixture') counts.all++
      counts[r.category]++
      if (r.isDraft) counts.drafts++
      if (favoriteSet.has(r.stableId)) counts.favorites++
    }
    return counts
  }, [allRows, favoriteSet])

  const filteredList = useMemo(() => {
    const q = query.trim().toLowerCase()
    const filtered = allRows.filter((e) => {
      if (tab === 'all') {
        if (e.category === 'fixture') return false
      } else if (tab === 'drafts') {
        if (!e.isDraft) return false
      } else if (tab === 'favorites') {
        if (!favoriteSet.has(e.stableId)) return false
      } else if (e.category !== tab) {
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
      if (q && !e.searchText.includes(q)) return false
      return true
    })

    if (sortBy === 'default') return filtered
    const dir = sortAsc ? 1 : -1
    return [...filtered].sort((a, b) => {
      if (sortBy === 'name') return a.name.localeCompare(b.name, 'zh-CN') * dir
      if (sortBy === 'count') return (a.count - b.count) * dir
      if (sortBy === 'power') return (a.powerDemandKw - b.powerDemandKw) * dir
      return (a.area - b.area) * dir
    })
  }, [allRows, tab, folder, folders.byId, baseFilter, tagFilter, productFilter, query, favoriteSet, sortBy, sortAsc])

  async function resolveEntryBlueprint(e: RowItem): Promise<Blueprint> {
    if (e.docIndex !== undefined) return docs[e.docIndex]
    if (e.preset) {
      const res = await new ImportLayoutMessage(e.preset.layout).send()
      return res.blueprint
    }
    const raw = await (await fetch('/' + e.url)).json()
    const res = await new NormalizeIndustrialBlueprintMessage(raw, 1).send()
    return res.blueprint
  }

  async function inspectEntry(e: RowItem) {
    setInspecting({ stableId: e.stableId, name: e.name, summary: e.summary, loading: true, preset: e.preset })
    try {
      const doc = await resolveEntryBlueprint(e)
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
      const copy: Blueprint = {
        ...structuredClone(doc),
        blueprintId:
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `bp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
        name: `${doc.name}（副本）`,
        updatedAt: new Date().toISOString(),
      }
      if (onDuplicateDraft) {
        onDuplicateDraft(copy)
        dialog.toast(`已复制副本「${copy.name}」`, 'success')
      } else {
        open(copy)
        dialog.toast(`已打开副本「${copy.name}」，可按 Ctrl+S 保存`, 'info')
      }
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
      confirmText: '保存',
      required: true,
    })
    const trimmed = next?.trim()
    if (!trimmed || trimmed === e.name) return
    onRenameDraft(e.draftId, trimmed)
    dialog.toast(`已重命名为「${trimmed}」，文件夹归属已保留`, 'success')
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
    onDeleteDraft(e.draftId)
    dialog.toast(`已删除草稿「${e.name}」`, 'success')
  }

  const hasSecondaryFilter =
    baseFilter !== '*' || tagFilter !== '*' || productFilter !== '*' || folder !== '*' || Boolean(query.trim())

  const visibleGroups =
    tab === 'drafts'
      ? userGroups
      : tab === 'complete' || tab === 'all'
        ? [...userGroups, ...builtinGroups]
        : []

  const pageSize = 20
  const maxPage = Math.max(0, Math.ceil(filteredList.length / pageSize) - 1)
  const safePage = Math.min(page, maxPage)
  const pageItems = filteredList.slice(safePage * pageSize, safePage * pageSize + pageSize)

  return (
    <div className="shade" onClick={close}>
      <div
        className="dialog library flex max-h-[calc(100dvh-32px)] w-[min(1660px,96vw)] flex-col gap-2 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="蓝图库与蓝图组"
      >
        <div className="head row shrink-0 gap-2">
          <FolderOpen />
          <span className="font-semibold">蓝图库与蓝图组</span>
          <span className="text-[#879ba9]">/ {filteredList.length}</span>
          <div className="search row librarySearch ml-auto">
            <Search />
            <input
              placeholder="搜索产线或基地"
              value={query}
              onChange={(e) => {
                search(e.target.value)
                go(0)
              }}
            />
          </div>
          <button type="button" onClick={close} title="关闭" aria-label="关闭蓝图库">
            <X />
          </button>
        </div>

        <div className="row libraryToolbar shrink-0 flex-wrap gap-1.5">
          <div className="row libraryCats flex-wrap gap-1" role="tablist" aria-label="蓝图分类">
            {CATEGORY_TABS.map(([k, title]) => (
              <button
                type="button"
                role="tab"
                aria-selected={tab === k}
                key={k}
                className={tab === k ? 'activeChip' : 'chipBtn'}
                onClick={() => {
                  setTab(k)
                  go(0)
                }}
              >
                {title}
                <span className="ml-1 text-[12px] opacity-75 tabular-nums">{tabCounts[k]}</span>
              </button>
            ))}
          </div>
          <div className="row ml-auto flex-wrap gap-1.5">
            <select value={base} aria-label="新建基地" onChange={(e) => setBase(e.target.value)}>
              {c.baseDefinitions.map((b) => (
                <option value={b.id} key={b.id}>
                  {humanBase(b.id)}
                </option>
              ))}
            </select>
            <button type="button" onClick={() => open(empty('未命名蓝图', base))}>
              <FilePlus2 />
              新建
            </button>
            <button type="button" onClick={() => open(example())}>
              三线示例
            </button>
            <button type="button" onClick={upload}>
              <Upload />
              导入 JSON
            </button>
            <select
              aria-label="文件夹"
              value={folder}
              onChange={(e) => {
                setFolder(e.target.value)
                go(0)
              }}
            >
              <option value="*">全部文件夹</option>
              <option value="">未分类</option>
              {folders.names.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            <button type="button" onClick={() => void manageFolder('add')}>
              新建文件夹
            </button>
            {!!folder && folder !== '*' && (
              <>
                <button type="button" onClick={() => void manageFolder('rename')}>
                  重命名文件夹
                </button>
                <button type="button" onClick={() => void manageFolder('remove')}>
                  删除文件夹
                </button>
              </>
            )}
          </div>
        </div>

        <div className="row shrink-0 flex-wrap items-center gap-1.5 rounded-[3px] border border-[#22303c] bg-[#0e151d] px-2.5 py-1.5 text-[13px]">
          <select
            aria-label="筛选基地"
            className="w-[152px] px-2 py-1 text-[13px]"
            value={baseFilter}
            onChange={(e) => {
              setBaseFilter(e.target.value)
              go(0)
            }}
          >
            <option value="*">全部基地</option>
            {filterFacets.baseOptions.map((bid) => (
              <option key={bid} value={bid}>
                {humanBase(bid)}
              </option>
            ))}
          </select>
          <select
            aria-label="筛选标签"
            className="w-[136px] px-2 py-1 text-[13px]"
            value={tagFilter}
            onChange={(e) => {
              setTagFilter(e.target.value)
              go(0)
            }}
          >
            <option value="*">全部标签</option>
            {filterFacets.tagOptions.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <select
            aria-label="筛选产物"
            className="w-[164px] px-2 py-1 text-[13px]"
            value={productFilter}
            onChange={(e) => {
              setProductFilter(e.target.value)
              go(0)
            }}
          >
            <option value="*">全部物品与产物</option>
            {filterFacets.productOptions.map((pid) => (
              <option key={pid} value={pid}>
                {label(c, pid)}
              </option>
            ))}
          </select>
          <div className="row ml-auto gap-1.5">
            <span className="text-[#879ba9]">排序</span>
            <select
              aria-label="排序方式"
              className="w-[132px] px-2 py-1 text-[13px]"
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
              className="px-2 py-1 text-[13px]"
            >
              {sortAsc ? <ArrowUp className="h-4 w-4" /> : <ArrowDown className="h-4 w-4" />}
              {sortAsc ? '升序' : '降序'}
            </button>
            {hasSecondaryFilter && (
              <button
                type="button"
                onClick={() => {
                  search('')
                  setFolder('*')
                  setBaseFilter('*')
                  setTagFilter('*')
                  setProductFilter('*')
                  go(0)
                }}
                className="px-2 py-1 text-[13px]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                重置筛选
              </button>
            )}
          </div>
        </div>

        {visibleGroups.length > 0 && !query && folder === '*' && baseFilter === '*' && tagFilter === '*' && productFilter === '*' && safePage === 0 && (
          <div className="groupStrip shrink-0">
            {visibleGroups.map((g) => (
              <div key={g.id} className="groupStripCard row">
                <Layers />
                <div className="min-w-0 truncate">
                  <b>{g.name}</b>
                  <small> · {g.sources.length} 座基地</small>
                </div>
                {openParallelGroup && (
                  <button
                    type="button"
                    className="primary ml-auto shrink-0"
                    onClick={() => {
                      close()
                      openParallelGroup(g)
                    }}
                  >
                    并行分析
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        <div className={'libraryBody min-h-0 flex-1 ' + (inspecting ? 'hasDetail' : '')}>
          <div className="libraryMaster min-h-0 min-w-0 flex-1">
            <div className="scroll min-h-0 flex-1 overflow-y-auto">
              {pageItems.map((e) => {
                const badgeKey = e.isDraft ? 'draft' : e.category
                const isFav = favoriteSet.has(e.stableId)
                return (
                  <div
                    className={
                      'row flex-wrap items-center gap-1.5 border-b border-[#1e2a35] px-2 py-1 ' +
                      (inspecting?.stableId === e.stableId ? 'activeRow' : '')
                    }
                    key={e.stableId}
                  >
                    {e.isDraft && e.docIndex !== undefined && (
                      <input
                        type="checkbox"
                        aria-label={'联调 ' + e.name}
                        checked={areas.includes(e.docIndex)}
                        onChange={(ev) => {
                          const i = e.docIndex!
                          select(ev.target.checked ? [...areas, i] : areas.filter((k) => k !== i))
                        }}
                      />
                    )}
                    <button
                      type="button"
                      className="libraryRow flex min-w-[260px] flex-1 items-center gap-2.5 text-left"
                      onClick={() =>
                        e.preset
                          ? void openPreset(e.preset, false)
                          : e.docIndex !== undefined
                            ? open(docs[e.docIndex])
                            : load(e.url)
                      }
                    >
                      <ThumbPreview rects={e.thumbRects} emptyLabel={e.preset ? '模块' : '空图'} />
                      <span
                        className={`catTag inline-flex shrink-0 items-center justify-center rounded-[3px] px-1.5 py-0.5 text-[12px] font-semibold ${CATEGORY_BADGE_CLASS[badgeKey]}`}
                      >
                        {CATEGORY_LABELS[badgeKey]}
                      </span>
                      <div className="libMeta min-w-0 flex-1 truncate">
                        <b className="block truncate text-[14.5px] text-[#eef4f8]">{e.name}</b>
                        <small className="block truncate text-[12.5px] text-[#879ba9]">
                          {e.summary || humanBase(e.baseId)}
                        </small>
                      </div>
                      <span className="shrink-0 text-right text-[13px] text-[#c7d6e1] tabular-nums">
                        {e.count ? `${e.count} 实体` : '模块'}
                      </span>
                    </button>

                    <div className="row shrink-0 flex-wrap items-center gap-1">
                      <button
                        type="button"
                        title={isFav ? '取消收藏' : '加入收藏'}
                        aria-label={isFav ? `取消收藏 ${e.name}` : `收藏 ${e.name}`}
                        aria-pressed={isFav}
                        onClick={() => toggleFavorite(e.stableId)}
                        className={isFav ? 'text-[#ffe43b]' : 'text-[#7f93a3]'}
                      >
                        <Star className="h-4 w-4" fill={isFav ? 'currentColor' : 'none'} />
                      </button>
                      <button
                        type="button"
                        title="快速分析此蓝图"
                        className={inspecting?.stableId === e.stableId ? 'activeChip' : ''}
                        onClick={() => void inspectEntry(e)}
                      >
                        <Activity />
                        快速分析
                      </button>
                      {e.preset && runDemo && (
                        <button
                          type="button"
                          title="补充供电供料 10× 演示"
                          onClick={() => void openPreset(e.preset!, false, true)}
                        >
                          <Sparkles />
                          演示
                        </button>
                      )}
                      {e.draftId && onRenameDraft && (
                        <button
                          type="button"
                          title="重命名草稿"
                          aria-label={`重命名 ${e.name}`}
                          onClick={() => void handleRenameDraft(e)}
                        >
                          <Pencil />
                        </button>
                      )}
                      {e.draftId && onDeleteDraft && (
                        <button
                          type="button"
                          title="删除草稿"
                          aria-label={`删除 ${e.name}`}
                          onClick={() => void handleDeleteDraft(e)}
                        >
                          <Trash2 />
                        </button>
                      )}
                      <button
                        type="button"
                        title="复制副本"
                        aria-label={`复制副本 ${e.name}`}
                        onClick={() => void handleDuplicate(e)}
                      >
                        <Copy className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        title="导出 JSON"
                        aria-label={`导出 JSON ${e.name}`}
                        onClick={() => void handleExport(e)}
                      >
                        <Download className="h-4 w-4" />
                      </button>
                      {!e.preset && (
                        <select
                          className="moveFolder"
                          aria-label={'移动 ' + e.name}
                          value={folders.byId[e.stableId] ?? ''}
                          onChange={(ev) =>
                            persistFolders(
                              setFolderForBlueprint(folders, e.stableId, ev.target.value || null),
                            )
                          }
                        >
                          <option value="">未分类</option>
                          {folders.names.map((n) => (
                            <option key={n} value={n}>
                              {n}
                            </option>
                          ))}
                        </select>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          e.preset
                            ? void openPreset(e.preset, false)
                            : e.docIndex !== undefined
                              ? open(docs[e.docIndex])
                              : load(e.url)
                        }
                      >
                        独立调试
                      </button>
                      <button
                        type="button"
                        className="primary"
                        onClick={() =>
                          e.preset
                            ? void openPreset(e.preset, true)
                            : e.docIndex !== undefined
                              ? deploy(docs[e.docIndex])
                              : load(e.url, true)
                        }
                      >
                        摆放
                      </button>
                    </div>
                  </div>
                )
              })}
              {!filteredList.length && (
                <p className="p-4 text-[#8fa2b2]">当前筛选下没有匹配的蓝图</p>
              )}
            </div>
            <Paging page={safePage} size={pageSize} total={filteredList.length} go={go} />
          </div>

          {inspecting && (
            <aside className="libraryDetail min-h-0 overflow-hidden" aria-label="蓝图快速分析">
              <div className="row libraryDetailHead shrink-0">
                <Activity />
                <b className="truncate">{inspecting.name}</b>
                <button
                  type="button"
                  className="ml-auto"
                  title="关闭快速分析"
                  aria-label="关闭快速分析"
                  onClick={() => setInspecting(undefined)}
                >
                  <X />
                </button>
              </div>
              {inspecting.summary && (
                <small className="shrink-0 text-[12.5px] text-[#90a3b2]">{inspecting.summary}</small>
              )}
              <div className="scroll min-h-0 flex-1 overflow-y-auto">
                {inspecting.loading && <p className="text-[#b7c6d1]">正在分析蓝图拓扑与理论产速…</p>}
                {inspecting.error && <p className="warn">{inspecting.error}</p>}
                {inspecting.stats && (
                  <div className="quickStatsGrid">
                    <div className="quickStatCard">
                      <small>占地与紧凑度</small>
                      <b>
                        {inspecting.stats.width} × {inspecting.stats.height} 格（
                        {inspecting.stats.compactPct}%）
                      </b>
                    </div>
                    <div className="quickStatCard">
                      <small>设备规模与功耗</small>
                      <b>
                        {inspecting.stats.machineCount} 台 · {inspecting.stats.powerDemandKw} kW
                      </b>
                    </div>
                    <div className="quickStatCard">
                      <small>物流格数</small>
                      <b>{inspecting.stats.wireCount} 格</b>
                    </div>
                    <div className="quickStatCard">
                      <small>合规问题数</small>
                      <b
                        className={
                          inspecting.stats.issueCount > 0 ? 'text-[#ffa847]' : 'text-[#5ee0aa]'
                        }
                      >
                        {inspecting.stats.issueCount === 0
                          ? '0 项（合规）'
                          : `${inspecting.stats.issueCount} 项存在告警`}
                      </b>
                    </div>
                    <div className="quickStatCard fullSpan">
                      <small>设备构成</small>
                      <b>
                        {inspecting.stats.topMachines.length
                          ? inspecting.stats.topMachines
                              .map((m) => `${label(c, m.defId)} ×${m.count}`)
                              .join(' · ')
                          : '无生产或仓储设备'}
                      </b>
                    </div>
                    <div className="quickStatCard fullSpan">
                      <small>主要输入原料</small>
                      <b>
                        {inspecting.stats.inputs.length
                          ? inspecting.stats.inputs.slice(0, 10).map((x) => label(c, x)).join('、')
                          : '无取货口 / 自循环'}
                      </b>
                    </div>
                    <div className="quickStatCard fullSpan">
                      <small className="flex flex-wrap items-center gap-1.5">
                        <span>理论产出 / 分</span>
                        {inspecting.stats.inferred && (
                          <span className="rounded-[2px] border border-[#245366] bg-[#15313d] px-1.5 py-0.5 text-[11px] font-medium text-[#6ce3f8]">
                            拓扑推导理论值
                          </span>
                        )}
                      </small>
                      <div className="flex flex-col gap-1 text-[14px] font-semibold text-[#eef4f8]">
                        {inspecting.stats.outputs.length ? (
                          inspecting.stats.outputs.slice(0, 8).map((o) => (
                            <div key={o.itemId} className="flex items-center justify-between gap-2">
                              <span className="truncate">
                                {label(c, o.itemId)}
                                {o.inferred && (
                                  <span className="ml-1.5 text-[11.5px] font-normal text-[#6ce3f8]">
                                    拓扑推导理论值
                                  </span>
                                )}
                              </span>
                              <span className="shrink-0 tabular-nums">{o.perMin} / 分</span>
                            </div>
                          ))
                        ) : (
                          <span>运行时随来料自动匹配</span>
                        )}
                      </div>
                    </div>
                    {(inspecting.stats.ambiguousCount ?? 0) > 0 && (
                      <div className="quickStatCard fullSpan border-[#615221] bg-[#211d11]">
                        <small className="text-[#ffe43b]">
                          多配方候选设备（{inspecting.stats.ambiguousCount} 台）
                        </small>
                        <div className="flex flex-col gap-1 text-[13px] text-[#f3e6b0]">
                          {(inspecting.ambiguousMachines ?? []).slice(0, 6).map((m) => (
                            <div key={`${m.entityId}:${m.channelId}`}>
                              {label(c, m.definitionId)}（{m.entityId}）· 多配方候选（
                              {m.candidateCount ?? 0} 种）
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
              {inspecting.doc && (
                <div className="row libraryDetailActions shrink-0 flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      inspecting.preset
                        ? void openPreset(inspecting.preset, false)
                        : open(inspecting.doc!)
                    }
                  >
                    打开独立调试
                  </button>
                  <button
                    type="button"
                    className="primary"
                    onClick={() =>
                      inspecting.preset
                        ? void openPreset(inspecting.preset, true)
                        : deploy(inspecting.doc!)
                    }
                  >
                    部署到画布
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (onExportJson) onExportJson(inspecting.doc!)
                      else {
                        downloadJson(inspecting.doc!)
                        dialog.toast(`已导出「${inspecting.doc!.name}」JSON`, 'success')
                      }
                    }}
                  >
                    导出 JSON
                  </button>
                </div>
              )}
            </aside>
          )}
        </div>

        {saved.length > 0 && (
          <div className="row shrink-0 flex-wrap gap-2 border-t border-[#22303c] pt-1.5">
            <button
              type="button"
              className="primary"
              disabled={areas.length < 2}
              onClick={() =>
                open(
                  combine(
                    c,
                    areas.map((i) => saved[i]).filter(Boolean),
                  ),
                )
              }
            >
              多基地联调 · {areas.length}
            </button>
            <small className="text-[#879ba9]">
              勾选本机草稿，在同一时钟共享仓库；或点顶栏「并行压测」自定义库存与外产速。
            </small>
          </div>
        )}
      </div>
    </div>
  )
}
