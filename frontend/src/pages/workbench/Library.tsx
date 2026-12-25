import { useEffect, useMemo, useState } from 'react'
import {
  Activity,
  Box,
  ChevronLeft,
  ChevronRight,
  FilePlus2,
  FolderOpen,
  Layers,
  Pencil,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import type { Catalog, Blueprint } from '../../api/model'
import { GetPresetsMessage, type Preset } from '../../apis/presets/GetPresetsMessage'
import { ImportLayoutMessage, NormalizeIndustrialBlueprintMessage } from '../../apis/simulation/messages'
import { completeShoudun } from './completeShoudun.ts'
import { category, groups, humanBase, label } from './catalog'
import { combine, demonstration } from './cases'
import { Art } from './Inspector'
import { empty, example } from './demo.ts'
import {
  builtinBlueprintGroups,
  classifyLibraryEntry,
  createRedstoneMarquee,
  describeLibraryEntry,
  quickAnalyze,
  readBlueprintGroups,
  type BlueprintCategory,
  type BlueprintGroup,
  type QuickAnalysis,
} from './blueprints'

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
  return (
    <div className="row pages">
      <button disabled={!page} onClick={() => go(page - 1)}>
        <ChevronLeft />
      </button>
      {page + 1} / {Math.max(1, Math.ceil(total / size))}
      <button disabled={(page + 1) * size >= total} onClick={() => go(page + 1)}>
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

type CategoryFilter = 'all' | BlueprintCategory

const CATEGORY_TABS: [CategoryFilter, string][] = [
  ['all', '全部'],
  ['mine', '我的蓝图'],
  ['graduation', '主播毕业'],
  ['official', '官方蓝图'],
  ['advanced', '高级功能'],
  ['redstone', '赤石科技'],
  ['fixtures', '测试夹具'],
]

const CATEGORY_LABELS: Record<BlueprintCategory, string> = {
  mine: '我的草稿',
  graduation: '主播毕业',
  official: '官方蓝图',
  advanced: '高级功能',
  redstone: '赤石科技',
  fixtures: '物流测试',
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
  openParallelGroup,
  runDemo,
}: {
  c: Catalog
  close: () => void
  open: (d: Blueprint, w?: string[]) => void
  load: (s: string, placeIt?: boolean) => void
  upload: () => void
  saved: Blueprint[]
  deploy: (doc: Blueprint) => void
  onDeleteDraft?: (blueprintId: string) => void
  onRenameDraft?: (blueprintId: string, name: string) => void
  openParallelGroup?: (group: BlueprintGroup) => void
  runDemo?: (doc: Blueprint, seconds: number, speed: number, warnings: string[]) => void
}) {
  const [cat, setCat] = useState<CategoryFilter>('all')
  const [query, search] = useState(''),
    [page, go] = useState(0),
    [base, setBase] = useState('draft_box')
  const [areas, select] = useState<number[]>([])
  const [folder, setFolder] = useState('*')
  const [folders, setFolders] = useState<{ names: string[]; byId: Record<string, string> }>(() => {
    try {
      return JSON.parse(localStorage.getItem('aic.folders') ?? 'null') ?? { names: [], byId: {} }
    } catch {
      return { names: [], byId: {} }
    }
  })
  const [presets, setPresets] = useState<{ advanced: Preset[]; redstone: Preset[] }>({
    advanced: [],
    redstone: [],
  })
  const [inspecting, setInspecting] = useState<{
    url: string
    name: string
    summary?: string
    loading?: boolean
    error?: string
    stats?: QuickAnalysis
    doc?: Blueprint
    preset?: Preset
  }>()

  useEffect(() => {
    let alive = true
    void new GetPresetsMessage()
      .send()
      .then((p) => {
        if (!alive) return
        const isPureDecor = (entry: Preset) =>
          entry.id === 'tech-pipe-pixel-art' || entry.title.includes('画画') || entry.title.includes('画板')
        setPresets({
          advanced: [...p.modularLines, ...p.techLab.filter((x) => !isPureDecor(x))],
          redstone: p.techLab.filter(isPureDecor),
        })
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  const builtinGroups = useMemo(() => builtinBlueprintGroups(c), [c])
  const userGroups = useMemo(() => readBlueprintGroups(), [])

  const samples = useMemo(
    () => [
      { doc: completeShoudun(), cat: 'graduation' as BlueprintCategory, desc: '首墩 773 实体全流程合成与灌装产线' },
      { doc: completeShoudun('full'), cat: 'graduation' as BlueprintCategory, desc: '首墩完整产线 · 全仓 90,000 满载压测工况' },
      { doc: completeShoudun('blocked'), cat: 'graduation' as BlueprintCategory, desc: '首墩完整产线 · 下游反堵压测工况' },
      { doc: completeShoudun('recovery'), cat: 'graduation' as BlueprintCategory, desc: '首墩完整产线 · 自动清空恢复工况' },
      { doc: example(), cat: 'official' as BlueprintCategory, desc: '官方默认教学产线 · 三路精炼与粉碎联产' },
      {
        doc: createRedstoneMarquee(),
        cat: 'redstone' as BlueprintCategory,
        desc: '纯美观观赏装置 · 传送带与管道双环流光跑马灯（无生产作用）',
      },
    ],
    [],
  )
  const docs = [...saved, ...samples.map((s) => s.doc)]

  function change(next: typeof folders) {
    try {
      localStorage.setItem('aic.folders', JSON.stringify(next))
      setFolders(next)
      go(0)
    } catch {
      alert('无法保存文件夹')
    }
  }
  function manage(action: 'add' | 'rename' | 'remove') {
    const name = action === 'remove' ? '' : prompt('文件夹名称', action === 'rename' ? folder : '')?.trim()
    if (action !== 'remove' && (!name || name === '*' || folders.names.includes(name))) return
    if (action === 'remove' && !confirm('文件夹中的蓝图将移至未分类，继续？')) return
    const byId = { ...folders.byId }
    if (action !== 'add') for (const k in byId) if (byId[k] === folder) byId[k] = name!
    const names =
      action === 'add'
        ? [...folders.names, name!]
        : folders.names.flatMap((n) => (n !== folder ? [n] : name ? [name] : []))
    change({ names, byId })
    setFolder(name || '*')
  }

  const id = (url: string) =>
    url.startsWith('#')
      ? (+url.slice(1) < saved.length ? 'draft:' : 'sample:') + docs[+url.slice(1)].name
      : url

  type RowItem = {
    name: string
    baseId: string
    count: number
    fixture: boolean
    url: string
    category: BlueprintCategory
    summary: string
    draftId?: string
    preset?: Preset
  }

  const allRows: RowItem[] = useMemo(() => {
    const rows: RowItem[] = [
      ...saved.map((doc, i) => ({
        name: doc.name,
        baseId: doc.baseId,
        count: doc.entityOrder.length,
        fixture: false,
        url: '#' + i,
        category: 'mine' as BlueprintCategory,
        summary: '本机保存草稿',
        draftId: String(doc.blueprintId ?? doc.name),
      })),
      ...samples.map((s, idx) => ({
        name: s.doc.name,
        baseId: s.doc.baseId,
        count: s.doc.entityOrder.length,
        fixture: false,
        url: '#' + (saved.length + idx),
        category: s.cat,
        summary: s.desc,
      })),
      ...c.library.map((e) => {
        const entryCat = classifyLibraryEntry(e)
        const meta = describeLibraryEntry(e.name)
        return {
          name: e.name,
          baseId: e.baseId,
          count: e.count,
          fixture: e.fixture,
          url: e.url,
          category: entryCat,
          summary: meta.author ? `${meta.author} · ${meta.summary}` : meta.summary,
        }
      }),
      ...presets.advanced.map((p) => ({
        name: p.title,
        baseId: 'draft_box',
        count: 0,
        fixture: false,
        url: 'preset:' + p.id,
        category: 'advanced' as BlueprintCategory,
        summary: `${p.footprintText} · ${p.subtitle}`,
        preset: p,
      })),
      ...presets.redstone.map((p) => ({
        name: p.title,
        baseId: 'draft_box',
        count: 0,
        fixture: false,
        url: 'preset:' + p.id,
        category: 'redstone' as BlueprintCategory,
        summary: `纯观赏整活 · ${p.subtitle}`,
        preset: p,
      })),
    ]
    const orderRank: Record<BlueprintCategory, number> = {
      mine: 0,
      graduation: 1,
      official: 2,
      advanced: 3,
      redstone: 4,
      fixtures: 5,
    }
    return rows.sort((a, b) => orderRank[a.category] - orderRank[b.category])
  }, [saved, samples, c.library, presets])

  const list = allRows
    .filter((e) => cat === 'all' || e.category === cat)
    .filter((e) => folder === '*' || (folders.byId[id(e.url)] ?? '') === folder)
    .filter((e) => (e.name + humanBase(e.baseId) + e.summary).toLowerCase().includes(query.trim().toLowerCase()))

  async function inspectEntry(e: RowItem) {
    setInspecting({ url: e.url, name: e.name, summary: e.summary, loading: true, preset: e.preset })
    try {
      let doc: Blueprint
      if (e.url.startsWith('#')) {
        doc = docs[Number(e.url.slice(1))]
      } else if (e.preset) {
        const res = await new ImportLayoutMessage(e.preset.layout).send()
        doc = res.blueprint
      } else {
        const raw = await (await fetch('/' + e.url)).json()
        const res = await new NormalizeIndustrialBlueprintMessage(raw, 1).send()
        doc = res.blueprint
      }
      setInspecting({ url: e.url, name: e.name, summary: e.summary, stats: quickAnalyze(c, doc), doc, preset: e.preset })
    } catch (err) {
      setInspecting({ url: e.url, name: e.name, summary: e.summary, error: (err as Error).message, preset: e.preset })
    }
  }

  async function openPreset(p: Preset, placeIt: boolean, demoMode = false) {
    try {
      const res = await new ImportLayoutMessage(p.layout).send()
      if (placeIt) deploy(res.blueprint)
      else if (demoMode && runDemo) runDemo(demonstration(c, res.blueprint, p), p.options.seconds, 10, res.warnings)
      else open(res.blueprint, res.warnings)
    } catch {}
  }

  const visibleGroups =
    cat === 'mine' ? userGroups : cat === 'graduation' || cat === 'all' ? [...userGroups, ...builtinGroups] : []

  const pageSize = 10
  return (
    <div className="shade" onClick={close}>
      <div className="dialog library" onClick={(e) => e.stopPropagation()} role="dialog">
        <div className="head row">
          <FolderOpen /> 蓝图库与蓝图组 <span> / {list.length}</span>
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
          <button onClick={close} title="关闭">
            <X />
          </button>
        </div>

        <div className="row libraryToolbar">
          <div className="row libraryCats flex-wrap">
            {CATEGORY_TABS.map(([k, title]) => (
              <button
                key={k}
                className={cat === k ? 'activeChip' : 'chipBtn'}
                onClick={() => {
                  setCat(k)
                  go(0)
                }}
              >
                {title}
              </button>
            ))}
          </div>
          <div className="row ml-auto flex-wrap">
            <select value={base} aria-label="新建基地" onChange={(e) => setBase(e.target.value)}>
              {c.baseDefinitions.map((b) => (
                <option value={b.id} key={b.id}>
                  {humanBase(b.id)}
                </option>
              ))}
            </select>
            <button onClick={() => open(empty('未命名蓝图', base))}>
              <FilePlus2 />
              新建
            </button>
            <button onClick={() => open(example())}>三线示例</button>
            <button onClick={upload}>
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
                <option key={n}>{n}</option>
              ))}
            </select>
            <button onClick={() => manage('add')}>新建文件夹</button>
            {!!folder && folder !== '*' && (
              <>
                <button onClick={() => manage('rename')}>重命名</button>
                <button onClick={() => manage('remove')}>删除文件夹</button>
              </>
            )}
          </div>
        </div>

        {visibleGroups.length > 0 && !query && folder === '*' && page === 0 && (
          <div className="groupStrip">
            {visibleGroups.map((g) => (
              <div key={g.id} className="groupStripCard row">
                <Layers />
                <div className="truncate">
                  <b>{g.name}</b>
                  <small> · {g.sources.length} 座基地</small>
                </div>
                {openParallelGroup && (
                  <button
                    className="primary ml-auto"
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

        <div className={'libraryBody ' + (inspecting ? 'hasDetail' : '')}>
          <div className="libraryMaster">
            <div className="scroll">
              {list.slice(page * pageSize, page * pageSize + pageSize).map((e) => (
                <div className={'row ' + (inspecting?.url === e.url ? 'activeRow' : '')} key={e.url}>
                  {e.url.startsWith('#') && +e.url.slice(1) < saved.length && (
                    <input
                      type="checkbox"
                      aria-label={'联调 ' + e.name}
                      checked={areas.includes(Number(e.url.slice(1)))}
                      onChange={(ev) => {
                        const i = Number(e.url.slice(1))
                        select(ev.target.checked ? [...areas, i] : areas.filter((k) => k !== i))
                      }}
                    />
                  )}
                  <button
                    className="libraryRow flex-1"
                    onClick={() =>
                      e.preset
                        ? void openPreset(e.preset, false)
                        : e.url.startsWith('#')
                          ? open(docs[Number(e.url.slice(1))])
                          : load(e.url)
                    }
                  >
                    <span className={'catTag ' + e.category}>{CATEGORY_LABELS[e.category]}</span>
                    <div className="libMeta truncate">
                      <b>{e.name}</b>
                      <small className="truncate">{e.summary}</small>
                    </div>
                    <span>{e.count ? `${e.count} 实体` : '模块'}</span>
                  </button>
                  <button
                    title="快速分析此蓝图"
                    className={inspecting?.url === e.url ? 'activeChip' : ''}
                    onClick={() => void inspectEntry(e)}
                  >
                    <Activity />
                    快析
                  </button>
                  {e.preset && runDemo && (
                    <button title="补充供电供料 10× 演示" onClick={() => void openPreset(e.preset!, false, true)}>
                      <Sparkles />
                      演示
                    </button>
                  )}
                  {e.draftId && onRenameDraft && (
                    <button
                      title="重命名草稿"
                      onClick={() => {
                        const next = prompt('新草稿名称', e.name)?.trim()
                        if (next) onRenameDraft(e.draftId!, next)
                      }}
                    >
                      <Pencil />
                    </button>
                  )}
                  {e.draftId && onDeleteDraft && (
                    <button
                      title="删除草稿"
                      onClick={() => {
                        if (confirm(`确认删除草稿「${e.name}」？`)) onDeleteDraft(e.draftId!)
                      }}
                    >
                      <Trash2 />
                    </button>
                  )}
                  {!e.preset && (
                    <select
                      className="moveFolder"
                      aria-label={'移动 ' + e.name}
                      value={folders.byId[id(e.url)] ?? ''}
                      onChange={(ev) =>
                        change({ ...folders, byId: { ...folders.byId, [id(e.url)]: ev.target.value } })
                      }
                    >
                      <option value="">未分类</option>
                      {folders.names.map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </select>
                  )}
                  <button
                    onClick={() =>
                      e.preset
                        ? void openPreset(e.preset, false)
                        : e.url.startsWith('#')
                          ? open(docs[+e.url.slice(1)])
                          : load(e.url)
                    }
                  >
                    独立调试
                  </button>
                  <button
                    className="primary"
                    onClick={() =>
                      e.preset
                        ? void openPreset(e.preset, true)
                        : e.url.startsWith('#')
                          ? deploy(docs[+e.url.slice(1)])
                          : load(e.url, true)
                    }
                  >
                    摆放
                  </button>
                </div>
              ))}
              {!list.length && <p className="p-4">当前筛选下没有匹配的蓝图</p>}
            </div>
            <Paging page={page} size={pageSize} total={list.length} go={go} />
          </div>

          {inspecting && (
            <aside className="libraryDetail" aria-label="蓝图快速分析">
              <div className="row libraryDetailHead">
                <Activity />
                <b className="truncate">{inspecting.name}</b>
                <button className="ml-auto" title="关闭快速分析" onClick={() => setInspecting(undefined)}>
                  <X />
                </button>
              </div>
              {inspecting.summary && <small>{inspecting.summary}</small>}
              <div className="scroll">
                {inspecting.loading && <p>正在分析蓝图拓扑与产速…</p>}
                {inspecting.error && <p className="warn">{inspecting.error}</p>}
                {inspecting.stats && (
                  <div className="quickStatsGrid">
                    <div className="quickStatCard">
                      <small>占地与紧凑度</small>
                      <b>
                        {inspecting.stats.width} × {inspecting.stats.height} 格（{inspecting.stats.compactPct}%）
                      </b>
                    </div>
                    <div className="quickStatCard">
                      <small>设备规模与功耗</small>
                      <b>
                        {inspecting.stats.machineCount} 台 · {inspecting.stats.powerDemandKw} kW
                      </b>
                    </div>
                    <div className="quickStatCard fullSpan">
                      <small>主要输入原料</small>
                      <b>
                        {inspecting.stats.inputs.length
                          ? inspecting.stats.inputs.slice(0, 8).map((x) => label(c, x)).join('、')
                          : '无取货口 / 自循环'}
                      </b>
                    </div>
                    <div className="quickStatCard fullSpan">
                      <small>配置理论产出 / 分</small>
                      <b>
                        {inspecting.stats.outputs.length
                          ? inspecting.stats.outputs
                              .slice(0, 6)
                              .map((o) => `${label(c, o.itemId)} ${o.perMin}`)
                              .join(' · ')
                          : '运行时随来料自动匹配'}
                      </b>
                    </div>
                  </div>
                )}
              </div>
              {inspecting.doc && (
                <div className="row libraryDetailActions">
                  <button
                    onClick={() =>
                      inspecting.preset ? void openPreset(inspecting.preset, false) : open(inspecting.doc!)
                    }
                  >
                    打开独立调试
                  </button>
                  <button
                    className="primary"
                    onClick={() =>
                      inspecting.preset ? void openPreset(inspecting.preset, true) : deploy(inspecting.doc!)
                    }
                  >
                    部署到画布
                  </button>
                </div>
              )}
            </aside>
          )}
        </div>

        {saved.length > 0 && (
          <div className="row">
            <button
              className="primary"
              disabled={areas.length < 2}
              onClick={() =>
                open(
                  combine(
                    c,
                    areas.map((i) => saved[i]),
                  ),
                )
              }
            >
              多基地联调 · {areas.length}
            </button>
            <small>勾选本机草稿，在同一时钟共享仓库；或点顶栏「并行」自定义库存与外产速。</small>
          </div>
        )}
      </div>
    </div>
  )
}
