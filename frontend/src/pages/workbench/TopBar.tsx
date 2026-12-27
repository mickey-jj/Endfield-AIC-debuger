import { useEffect, useRef, useState, type RefObject } from 'react'
import {
  CircleHelp,
  Copy,
  Download,
  FlaskConical,
  FolderOpen,
  Hexagon,
  Layers,
  MoreHorizontal,
  Pencil,
  Play,
  RotateCcw,
  Save,
  SaveAll,
  TestTubeDiagonal,
  Square,
  Trash2,
} from 'lucide-react'
import { GridControl } from './GridControl'
import type { Blueprint, Catalog, Frame } from '../../api/model'
import { humanBase } from './catalog'
import { BlueprintProperties } from './BlueprintProperties'

export function TopBar({
  frame,
  c,
  doc,
  base,
  allBases,
  stackDepth,
  dirty,
  watch,
  report,
  busy,
  trialLocked,
  seconds,
  fileInputRef,
  onChangeName,
  onEdit,
  onSave,
  onSaveAs,
  onTestCopy,
  editing,
  onDownload,
  onSwitchBase,
  onRenameBase,
  onDuplicateBase,
  onResetBase,
  onDeleteBase,
  onResumeLayer,
  onSelectBuildMode,
  onSelectSimMode,
  onToggleReportMode,
  onChangeSeconds,
  onRunOrStop,
  onOpenLibrary,
  onOpenParallel,
  onOpenLabs,
  onOpenHelp,
  onFileSelected,
}: {
  frame?: Frame
  c: Catalog
  doc: Blueprint
  base: boolean
  allBases: Blueprint[]
  stackDepth: number
  dirty: boolean
  watch: boolean
  report: boolean
  busy: boolean
  trialLocked: boolean
  seconds: number
  fileInputRef: RefObject<HTMLInputElement | null>
  onChangeName: (name: string) => void
  onEdit: (doc: Blueprint) => void
  onSave: () => void
  onSaveAs: () => void
  onTestCopy: () => void
  editing: boolean
  onDownload: () => void
  onSwitchBase: (id: string) => void
  onRenameBase: () => void
  onDuplicateBase: () => void
  onResetBase: () => void
  onDeleteBase: () => void
  onResumeLayer: (stamp?: boolean) => void
  onSelectBuildMode: () => void
  onSelectSimMode: () => void
  onToggleReportMode: () => void
  onChangeSeconds: (seconds: number) => void
  onRunOrStop: () => void
  onOpenLibrary: () => void
  onOpenParallel: () => void
  onOpenLabs: () => void
  onOpenHelp: () => void
  onFileSelected: (file: File) => void
}) {
  const [baseMenuOpen, setBaseMenuOpen] = useState(false)
  const menuWrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!baseMenuOpen) return
    const onOutside = (ev: MouseEvent) => {
      if (menuWrapRef.current && !menuWrapRef.current.contains(ev.target as Node)) {
        setBaseMenuOpen(false)
      }
    }
    window.addEventListener('mousedown', onOutside)
    return () => window.removeEventListener('mousedown', onOutside)
  }, [baseMenuOpen])

  return (
    <header className="topbar">
      {/* 左锚点：Logo + 基地/工程切换菜单 + 蓝图名 + 保存状态点 */}
      <div className="topbarLeft row">
        {editing ? <BlueprintProperties c={c} doc={doc} apply={onEdit} /> : <div className="brand row">
          <Hexagon />
          <b>{base ? 'AIC' : '测试'}</b>
        </div>}

        {base ? (
          <div ref={menuWrapRef} className="relative flex shrink-0 items-center gap-1">
            <select
              aria-label="基地管理"
              className="baseSelect"
              value={doc.baseId}
              onChange={(e) => onSwitchBase(e.target.value)}
            >
              {allBases.map((b) => (
                <option key={b.baseId} value={b.baseId}>
                  {b.name && b.name !== humanBase(b.baseId)
                    ? `${humanBase(b.baseId)} · ${b.name}`
                    : humanBase(b.baseId)}
                </option>
              ))}
              <optgroup label="新建基地">
                {c.baseDefinitions
                  .filter((b) => !b.isDraft && !allBases.some((d) => d.baseId === b.id))
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      ＋ {humanBase(b.id)}
                    </option>
                  ))}
              </optgroup>
              {allBases.length > 1 && <option value="joint">全部联调 · {allBases.length} 基地</option>}
            </select>
            <button
              type="button"
              className="iconGhostBtn"
              title="基地重命名、备份、重置与删除"
              aria-label="基地操作菜单"
              aria-expanded={baseMenuOpen}
              onClick={() => setBaseMenuOpen((v) => !v)}
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
            {baseMenuOpen && (
              <div
                role="menu"
                aria-label="基地管理操作"
                className="absolute top-full left-0 z-30 mt-1 flex w-48 flex-col gap-0.5 rounded-sm border border-[#354655] bg-[#111821] p-1 shadow-[0_14px_34px_#000b]"
              >
                <button
                  type="button"
                  role="menuitem"
                  className="w-full !justify-start !px-2.5 !py-1.5 text-left text-[13px]"
                  onClick={() => {
                    setBaseMenuOpen(false)
                    onRenameBase()
                  }}
                >
                  <Pencil className="h-3.5 w-3.5 text-[#51dcf1]" />
                  重命名基地
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="w-full !justify-start !px-2.5 !py-1.5 text-left text-[13px]"
                  onClick={() => {
                    setBaseMenuOpen(false)
                    onDuplicateBase()
                  }}
                >
                  <Copy className="h-3.5 w-3.5 text-[#5ee0aa]" />
                  备份基地至草稿
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="w-full !justify-start !px-2.5 !py-1.5 text-left text-[13px]"
                  onClick={() => {
                    setBaseMenuOpen(false)
                    onResetBase()
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5 text-[#ffa847]" />
                  重置当前基地
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="w-full !justify-start !px-2.5 !py-1.5 text-left text-[13px] text-[#ff9d8f]"
                  title={allBases.length <= 1 ? '至少须保留一个基地' : '删除当前基地'}
                  onClick={() => {
                    setBaseMenuOpen(false)
                    onDeleteBase()
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5 text-[#ff7864]" />
                  删除当前基地{allBases.length <= 1 ? '（受保护）' : ''}
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="flex shrink-0 items-center gap-1">
            <button type="button" className="stackBackBtn" onClick={() => onResumeLayer(false)}>
              {editing ? '返回蓝图库' : '返回上层'} · {stackDepth}/8
            </button>
            <button type="button" className="ghostBtn !px-2 !py-1 text-[13px]" onClick={() => onResumeLayer(true)}>
              摆放到上层
            </button>
          </div>
        )}

        <div className="title row">
          <input
            aria-label="蓝图名称"
            value={doc.name}
            onChange={(e) => onChangeName(e.target.value)}
          />
          {dirty && <i title="存在未保存修改" />}
        </div>
        <button type="button" className="iconGhostBtn" title="保存草稿 Ctrl+S" onClick={onSave}>
          <Save />
        </button>
        <button type="button" className="iconGhostBtn" title="另存为蓝图 Ctrl+Shift+S" onClick={onSaveAs}>
          <SaveAll />
        </button>
        <button type="button" className="iconGhostBtn" title="导出蓝图" onClick={onDownload}>
          <Download />
        </button>
      </div>

      {/* 中锚点：搭建 | 仿真 | 分析 模式分段器 */}
      <div className="modeBar row">
        <button
          type="button"
          className={!watch && !report ? 'on' : ''}
          onClick={onSelectBuildMode}
        >
          搭建
        </button>
        <button
          type="button"
          className={watch && !report ? 'on' : ''}
          onClick={onSelectSimMode}
        >
          仿真
        </button>
        <button
          type="button"
          className={report ? 'on' : ''}
          title="分析工作台 F10"
          onClick={onToggleReportMode}
        >
          分析
        </button>
      </div>

      {/* 右锚点：时长输入 + 运行/停止主按钮 + 快捷入口（蓝图库 / 并行压测 / 实验室 / 帮助） */}
      <div className="topbarRight row">
        <GridControl doc={doc} base={base} frame={frame} locked={busy || trialLocked} apply={onEdit} />
        <div className="duration row">
          <input
            aria-label="仿真秒数"
            disabled={busy || trialLocked}
            type="number"
            value={seconds || ''}
            min={1}
            max={536870911}
            onChange={(e) => onChangeSeconds(+e.target.value)}
          />
          <span>秒</span>
        </div>
        {editing && <button type="button" className="ghostBtn" title="在独立副本中运行，返回时恢复编辑现场" disabled={busy} onClick={onTestCopy}>
          <TestTubeDiagonal />测试副本
        </button>}
        <button type="button" className="primary" onClick={onRunOrStop}>
          {busy ? (
            <>
              <Square />
              停止仿真
            </>
          ) : (
            <>
              <Play fill="currentColor" />
              运行仿真
            </>
          )}
        </button>
        <button
          type="button"
          className="ghostBtn"
          onClick={onOpenLibrary}
          aria-label="蓝图库"
          title="蓝图库与蓝图组 F1"
        >
          <FolderOpen />
          <span>蓝图库</span>
        </button>
        <button
          type="button"
          className="ghostBtn"
          onClick={onOpenParallel}
          aria-label="并行压测"
          title="多基地并行仿真与仓储余量分析"
        >
          <Layers />
          <span>并行压测</span>
        </button>
        <button
          type="button"
          className="ghostBtn"
          onClick={onOpenLabs}
          aria-label="实验室"
          title="基地与实验室 F9"
        >
          <FlaskConical className="topbarLabIcon" />
          <span>实验室</span>
        </button>
        <button
          type="button"
          className="iconGhostBtn"
          title="操作指南与快捷键 ?"
          aria-label="帮助"
          onClick={onOpenHelp}
        >
          <CircleHelp />
        </button>
        <input
          hidden
          type="file"
          accept=".json"
          ref={fileInputRef}
          onChange={(e) => {
            const src = e.target.files?.[0]
            if (src) onFileSelected(src)
            e.target.value = ''
          }}
        />
      </div>
    </header>
  )
}
