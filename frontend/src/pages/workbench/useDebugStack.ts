import { useEffect, useMemo, useRef, useState } from 'react'
import { blueprintSchema, type Blueprint, type Catalog, type Frame, type Replay } from '../../api/model'
import {
  ImportLayoutMessage,
  NormalizeIndustrialBlueprintMessage,
} from '../../apis/simulation/messages'
import {
  clearDebugStack,
  commitDraftEdit,
  ensureBlueprintId,
  LEGACY_KEYS,
  loadAllWorkbenchData,
  readLegacyDrafts,
  saveBases,
  saveDebugStack,
  saveFolders,
  setFolderForBlueprint,
  type DebugStackEntry,
  type DraftEdit,
  type FoldersState,
} from '../../api/storage'
import type { DialogContextValue } from '../../components/DialogHost'
import { baseDoc, basesKey, diagnose, isCore, readBases } from './bases'
import { combine } from './cases'
import { humanBase, label } from './catalog'
import { forkFromTick, type DebugSession } from './debug'
import { availableDraftName, draftNameTaken, replaceDraft, selectionDraft } from './drafts'
import type { Trial } from './experiment'
import { subgraph } from './geometry'

export type Run =
  | { kind: 'idle' }
  | { kind: 'busy'; result?: Replay; isolated: boolean; seconds: number; simulatedDoc: Blueprint }
  | { kind: 'error'; issues: string[] }
  | { kind: 'ready'; result: Replay; isolated: boolean; simulatedDoc?: Blueprint }

export type Session = {
  childMode?: 'edit' | 'test' | 'import'
  trial?: Trial
  doc: Blueprint
  past: Blueprint[]
  future: Blueprint[]
  run: Run
  index: number
  controller: AbortController | null
  seconds: number
  selected: string[]
  dirty: boolean
  yaw: number
  layer: number
  watch: boolean
}

export function createSession(doc: Blueprint): Session {
  return {
    childMode: 'edit',
    doc,
    past: [],
    future: [],
    run: { kind: 'idle' },
    index: 0,
    controller: null,
    seconds: 30,
    selected: [],
    dirty: false,
    yaw: 0,
    layer: 0,
    watch: false,
  }
}

export function readLegacyDraftsSync(): Blueprint[] {
  try {
    return readLegacyDrafts()
  } catch {
    return []
  }
}

export function downloadJsonFile(filename: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export function downloadBlueprint(doc: Blueprint) {
  downloadJsonFile(`${doc.name || 'blueprint'}.json`, JSON.stringify(doc, null, 2))
}

export type LayerBridge = {
  doc: Blueprint
  past: Blueprint[]
  future: Blueprint[]
  dirty: boolean
  selected: string[]
  yaw: number
  layer: number
  seconds: number
  watch: boolean
  run: Run
  index: number
  hasOutside: boolean
  activeController: { current: AbortController | null }
  revision: { current: number }
  allBases: Blueprint[]
  setDoc: (d: Blueprint) => void
  setPast: (list: Blueprint[]) => void
  setFuture: (list: Blueprint[]) => void
  setDirty: (v: boolean) => void
  applyDoc: (d: Blueprint, ids?: string[]) => void
  setYaw: (n: number) => void
  setLayer: (n: number) => void
  setSeconds: (n: number) => void
  setRun: (r: Run) => void
  seek: (n: number) => void
  play: (v: boolean) => void
  setWatch: (v: boolean) => void
  clearReplay: (keepOutside?: boolean) => void
  centerAll: () => void
  pick: (ids: string[]) => void
  chooseSelect: () => void
  closeModals: () => void
  returnToLibrary: () => void
  showChecks: (v: boolean) => void
  minimizeGuide: () => void
  deploy: (part: Blueprint, targetBase?: boolean) => void
  parseDebugSession: (raw: unknown) => DebugSession | null
  applyDebugSessionMeta: (s: DebugSession) => void
  scheduleSim: (targetTick?: number) => void
}

export function useDebugStack({
  c,
  dialog,
  tell,
}: {
  c: Catalog
  dialog: DialogContextValue
  tell: (msg: string) => void
}) {
  const [saved, setSaved] = useState<Blueprint[]>(readLegacyDraftsSync)
  const [bases, setBases] = useState<Blueprint[]>(() => readBases(c).map(ensureBlueprintId))
  const [foldersState, setFoldersState] = useState<FoldersState>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(LEGACY_KEYS.folders) ?? 'null')
      if (raw && Array.isArray(raw.names)) return { names: raw.names, byId: raw.byId ?? {} }
    } catch {}
    return { names: [], byId: {} }
  })

  const initialRoot = useMemo(() => {
    const preferred = localStorage.getItem('aic.base')
    return bases.find((d) => d.baseId === preferred) ?? bases[0]
  }, [])

  const lastDraft = useMemo(() => {
    const id = localStorage.getItem('aic.lastDraftId')
    return id ? saved.find((d) => d.blueprintId === id) : saved[0]
  }, [])
  const startInDraft = Boolean(lastDraft && localStorage.getItem('aic.last') !== 'base')
  const [stack, setStack] = useState<Session[]>(() => (startInDraft ? [createSession(initialRoot)] : []))
  const initialDoc = startInDraft ? lastDraft! : initialRoot
  const hydratedRef = useRef(false)
  const userTouchedRef = useRef(false)
  const draftWriteRef = useRef(false)
  const activeDocRef = useRef(initialDoc)

  const base = stack.length === 0
  const trial = stack.at(-1)?.trial
  const editing = stack.at(-1)?.childMode === 'edit' || stack.at(-1)?.childMode === 'import'

  useEffect(() => {
    let alive = true
    void loadAllWorkbenchData().then((data) => {
      if (!alive) return
      hydratedRef.current = true
      setSaved(data.drafts)
      if (
        data.bases.length &&
        data.bases.every(
          (d) =>
            Object.values(d.entities).filter(isCore).length === 1 &&
            d.entityOrder.every((k) => Boolean(c.defs[d.entities[k]?.definitionId])),
        )
      ) {
        setBases((prev) => (userTouchedRef.current ? prev : data.bases.map(ensureBlueprintId)))
      }
      if (data.folders.names.length || Object.keys(data.folders.byId).length) {
        setFoldersState(data.folders)
      }
      if (!userTouchedRef.current && data.debugStack.length > 0 && stack.length === 0 && !startInDraft) {
        const restored: Session[] = data.debugStack
          .filter((entry) => blueprintSchema.safeParse(entry.doc).success)
          .slice(-8)
          .map((entry) => ({
            doc: entry.doc,
            past: Array.isArray(entry.past) ? entry.past : [],
            future: Array.isArray(entry.future) ? entry.future : [],
            run: { kind: 'idle' },
            index: 0,
            controller: null,
            seconds: 30,
            selected: Array.isArray(entry.selected) ? entry.selected : [],
            dirty: Boolean(entry.dirty),
            yaw: Number(entry.yaw ?? 0),
            layer: Number(entry.layer ?? 0),
            watch: false,
          }))
        if (restored.length) setStack(restored)
      }
    }).catch(() => {
      if (alive) dialog.toast('蓝图库读取失败，暂时无法写入。可先导出当前蓝图。', 'error')
    })
    return () => {
      alive = false
    }
  }, [c])

  useEffect(() => {
    if (!hydratedRef.current && !userTouchedRef.current) return
    if (stack.length === 0) {
      void clearDebugStack()
      return
    }
    const entries: DebugStackEntry[] = stack.slice(-8).map((s) => ({
      doc: s.doc,
      past: s.past.slice(-10),
      future: s.future.slice(0, 10),
      selected: s.selected,
      dirty: s.dirty,
      yaw: s.yaw,
      layer: s.layer,
      watch: s.watch,
    }))
    void saveDebugStack(entries)
  }, [stack])

  function markTouched() {
    userTouchedRef.current = true
  }

  function syncBaseStorage(allBases: Blueprint[], activeBaseId: string) {
    try {
      localStorage.setItem(basesKey, JSON.stringify(allBases))
      localStorage.setItem('aic.base', activeBaseId)
      localStorage.setItem('aic.last', 'base')
    } catch {}
    void saveBases(allBases)
  }

  function updateFolders(next: FoldersState) {
    markTouched()
    setFoldersState(next)
    try {
      localStorage.setItem(LEGACY_KEYS.folders, JSON.stringify(next))
    } catch {}
    void saveFolders(next, saved).catch(() => dialog.toast('文件夹同步失败，请重新保存分类', 'error'))
  }

  async function writeDraft(edit: DraftEdit, feedback: string): Promise<boolean> {
    if (!hydratedRef.current || draftWriteRef.current) {
      dialog.toast('蓝图库正在读写，请稍后再试', 'warn')
      return false
    }
    markTouched()
    draftWriteRef.current = true
    const next = edit.kind === 'save'
      ? replaceDraft(saved, edit.doc)
      : saved.filter((d) => d.blueprintId !== edit.previous.blueprintId)
    try {
      await commitDraftEdit(edit, next)
      setSaved(next)
      dialog.toast(feedback, 'success')
      return true
    } catch (error) {
      const reason = error instanceof Error ? error.message : '本地存储不可用'
      dialog.toast(`蓝图库未更新 · ${reason}`, 'error')
      return false
    } finally {
      draftWriteRef.current = false
    }
  }

  async function saveDraftEntry(
    doc: Blueprint,
    selected: string[],
    part: boolean,
    setDirty: (v: boolean) => void,
    setDoc: (d: Blueprint) => void,
    saveAs = false,
  ): Promise<boolean> {
    const selection = part && selected.length > 0
    const source = selection ? selectionDraft(doc, selected) : doc
    if (selection && !source.entityOrder.length) {
      dialog.toast('选区没有可保存的实体', 'warn')
      return false
    }
    const target = ensureBlueprintId(selection || saveAs ? { ...source, blueprintId: undefined } : source)
    const previous = saved.find((d) => d.blueprintId === target.blueprintId)
    if (base && previous && JSON.stringify({ ...previous, updatedAt: null }) !== JSON.stringify({ ...target, updatedAt: null })) {
      const overwrite = await dialog.confirm({
        title: '更新已保存的基地蓝图',
        message: `「${previous.name}」与当前基地布局不同。覆盖会替换蓝图库中这张图的内容。要保留两个版本，请取消后选择“另存为”。`,
        confirmText: '覆盖保存',
        danger: true,
      })
      if (!overwrite) return false
    }
    const name = doc.name.trim() || '未命名蓝图'
    const conflict = draftNameTaken(saved, name, target.blueprintId)
    const proposed = selection ? `${name} · 选区` : saveAs ? `${name} · 副本` : name
    const answer = selection || saveAs || conflict || !doc.name.trim()
      ? await dialog.prompt({
          title: selection ? '将选区保存为蓝图' : saveAs ? '蓝图另存为' : '保存蓝图',
          label: '蓝图名称',
          message: selection
            ? `选中 ${source.entityOrder.length} 个实体，保留选区内部连接。当前工程保持不变。`
            : conflict && !saveAs ? '已有同名蓝图，请为当前蓝图选择其他名称。' : '保存到本机蓝图库。',
          defaultValue: availableDraftName(saved, proposed, target.blueprintId),
          required: true,
          validate: (value) => draftNameTaken(saved, value, target.blueprintId) ? '已有同名蓝图，请换个名称' : null,
          confirmText: '保存蓝图',
        })
      : proposed
    if (!answer?.trim()) return false
    const entry: Blueprint = { ...target, name: answer.trim(), updatedAt: new Date().toISOString() }
    if (!await writeDraft({ kind: 'save', doc: entry, previous }, `已保存蓝图「${entry.name}」`)) return false
    // A slow database write may finish after the user edited or switched documents.
    if (selection || activeDocRef.current !== doc) return true
    if (!base) {
      setDoc(entry)
      try {
        localStorage.setItem('aic.last', 'draft')
        localStorage.setItem('aic.lastDraftId', String(entry.blueprintId))
      } catch {}
    } else if (!saveAs && doc.blueprintId !== entry.blueprintId) {
      setDoc({ ...doc, blueprintId: entry.blueprintId })
    }
    if (!base || !saveAs) setDirty(false)
    return true
  }

  function isDraftOpen(blueprintId: string) {
    const opened = !base && (
      activeDocRef.current.blueprintId === blueprintId ||
      stack.slice(1).some((s) => s.doc.blueprintId === blueprintId)
    )
    if (opened) dialog.toast('这张蓝图正在画布中打开，请先返回上层再重命名或删除', 'warn')
    return opened
  }

  async function deleteDraftEntry(blueprintId: string) {
    if (isDraftOpen(blueprintId)) return false
    const previous = saved.find((d) => d.blueprintId === blueprintId)
    if (!previous) return false
    const ok = await writeDraft({ kind: 'delete', previous }, `已删除蓝图「${previous.name}」`)
    if (ok && foldersState.byId[blueprintId]) updateFolders(setFolderForBlueprint(foldersState, blueprintId, null))
    return ok
  }

  async function renameDraftEntry(blueprintId: string, name: string) {
    if (isDraftOpen(blueprintId)) return false
    const previous = saved.find((d) => d.blueprintId === blueprintId)
    if (!previous || !name.trim()) return false
    if (draftNameTaken(saved, name, blueprintId)) {
      dialog.toast('已有同名蓝图，请换个名称', 'warn')
      return false
    }
    const doc = { ...previous, name: name.trim(), updatedAt: new Date().toISOString() }
    return writeDraft({ kind: 'save', previous, doc }, `已重命名为「${doc.name}」`)
  }

  function copyToDrafts(source: Blueprint, suffix: string) {
    const copy = ensureBlueprintId({
      ...structuredClone(source),
      blueprintId: undefined,
      name: availableDraftName(saved, `${source.name} · ${suffix}`),
      updatedAt: new Date().toISOString(),
    })
    return writeDraft({ kind: 'save', doc: copy }, `已创建蓝图「${copy.name}」`)
  }

  function duplicateDraftEntry(source: Blueprint) {
    return copyToDrafts(source, '副本')
  }

  async function renameCurrentBase(doc: Blueprint, edit: (next: Blueprint) => void) {
    if (!base) return
    const nextName = await dialog.prompt({
      title: '重命名当前基地',
      label: '基地显示名称',
      defaultValue: doc.name || humanBase(doc.baseId),
      required: true,
    })
    if (!nextName?.trim()) return
    markTouched()
    edit({ ...doc, name: nextName.trim() })
    tell(`基地名称已更新为「${nextName.trim()}」`)
  }

  function duplicateCurrentBase(doc: Blueprint) {
    return copyToDrafts({ ...doc, name: doc.name || humanBase(doc.baseId) }, '基地备份')
  }

  async function resetCurrentBase(doc: Blueprint, edit: (next: Blueprint, ids?: string[]) => void) {
    if (!base) return
    const ok = await dialog.confirm({
      title: '重置当前基地',
      message: `确定将「${humanBase(doc.baseId)}」恢复为初始默认布局吗？（可通过撤销恢复）`,
      confirmText: '确认重置',
      danger: true,
    })
    if (!ok) return
    markTouched()
    const fresh = ensureBlueprintId(baseDoc(doc.baseId))
    edit({ ...fresh, blueprintId: doc.blueprintId ?? fresh.blueprintId }, [])
    tell(`已重置基地「${humanBase(doc.baseId)}」`)
  }

  async function deleteCurrentBase(
    doc: Blueprint,
    allBases: Blueprint[],
    onResetDoc: (next: Blueprint) => void,
  ) {
    if (!base) return
    if (allBases.length <= 1) {
      dialog.toast('至少须保留一个基地，无法删除最后一个基地', 'warn')
      return
    }
    const ok = await dialog.confirm({
      title: '删除基地',
      message: `确定移除基地「${doc.name || humanBase(doc.baseId)}」吗？此操作无法撤销。`,
      confirmText: '删除基地',
      danger: true,
    })
    if (!ok) return
    markTouched()
    const remaining = allBases.filter((b) => b.baseId !== doc.baseId)
    setBases(remaining)
    syncBaseStorage(remaining, remaining[0].baseId)
    onResetDoc(remaining[0])
    tell(`已移除基地「${humanBase(doc.baseId)}」`)
  }

  function switchBaseId(
    id: string,
    allBases: Blueprint[],
    onOpenCombined: (combined: Blueprint) => void,
    onResetDoc: (next: Blueprint) => void,
  ) {
    if (!base || !id) return
    markTouched()
    if (id === 'joint') {
      if (allBases.some((b) => diagnose(c, b, true).length)) return tell('请先处理各基地的合规问题')
      onOpenCombined(combine(c, allBases))
      return
    }
    const next = allBases.find((d) => d.baseId === id) ?? ensureBlueprintId(baseDoc(id))
    const nextList = allBases.some((d) => d.baseId === id) ? allBases : [...allBases, next]
    setBases(nextList)
    syncBaseStorage(nextList, next.baseId)
    onResetDoc(next)
  }

  function bindNavigation(br: LayerBridge) {
    activeDocRef.current = br.doc
    function resetDoc(next: Blueprint, keepHistory = false) {
      if (typeof next.aicRunSeconds === 'number' && [150, 240, 360, 630].includes(next.aicRunSeconds)) {
        br.setSeconds(next.aicRunSeconds)
      }
      br.showChecks(false)
      br.applyDoc(next, [])
      if (!keepHistory) {
        br.setPast([])
        br.setFuture([])
        br.setDirty(false)
      }
      br.centerAll()
      br.setYaw(0)
      br.setLayer(0)
      br.chooseSelect()
      br.closeModals()
      br.minimizeGuide()
    }

    function open(next: Blueprint, warnings: string[] = [], nested = true, experiment?: Trial, mode: Session['childMode'] = 'test'): boolean {
      const unknown = next.entityOrder.find((k) => !Object.hasOwn(c.defs, next.entities[k].definitionId))
      if (unknown) {
        tell('未知设备 ' + next.entities[unknown].definitionId)
        br.closeModals()
        return false
      }
      // Saving a test copy must never update its source draft.
      const target = mode === 'edit' ? next : { ...next, blueprintId: crypto.randomUUID() }
      markTouched()
      if (base || nested || trial) {
        if (stack.length >= 8) {
          br.closeModals()
          tell('独立调试最多 8 层，请先返回上层')
          return false
        }
        const retain = br.run.kind === 'ready' && !br.hasOutside
        setStack([
          ...stack,
          {
            childMode: mode,
            trial: experiment,
            doc: br.doc,
            past: br.past,
            future: br.future,
            run: retain ? br.run : { kind: 'idle' },
            controller: retain ? br.activeController.current : null,
            index: retain ? br.index : 0,
            dirty: br.dirty,
            selected: br.selected,
            yaw: br.yaw,
            layer: br.layer,
            seconds: br.seconds,
            watch: retain && br.watch,
          },
        ])
        if (retain) br.activeController.current = null
        if (base) setBases(br.allBases)
        resetDoc(target, false)
      } else {
        if (br.dirty) br.setPast([...br.past.slice(-49), br.doc])
        resetDoc(target, br.dirty)
      }
      if (warnings.length) dialog.toast(warnings.join(' · '), 'warn')
      return true
    }

    function editBlueprint(next: Blueprint, original: boolean, warnings: string[] = []) {
      if (original && [...stack.map(s => s.doc), br.doc].slice(1).some(d => d.blueprintId === next.blueprintId)) {
        tell('这张蓝图已在画布中打开，请返回对应层继续编辑')
        return false
      }
      const target = original ? next : { ...next, blueprintId: crypto.randomUUID(), createdAt: new Date().toISOString() }
      return open(target, warnings, true, undefined, 'edit')
    }

    async function resume(stampIt = false) {
      const parent = stack.at(-1)
      if (!parent) return
      if ((!stampIt || editing) && br.dirty && !trial) {
        const ok = await dialog.confirm({
          title: '返回上层',
          message: stampIt ? '摆放只复制设备与连接，不会保存当前蓝图。继续摆放？' : '返回上层会丢弃本层未保存的编辑，是否继续？',
          confirmText: '继续返回',
          danger: true,
        })
        if (!ok) return
      }
      const childDoc = br.doc
      const willReturnToBase = stack.length === 1
      br.clearReplay(false)
      br.activeController.current = parent.controller
      setStack(stack.slice(0, -1))
      br.setDoc(parent.doc)
      br.setPast(parent.past)
      br.setFuture(parent.future)
      br.setDirty(parent.dirty)
      br.setYaw(parent.yaw)
      br.setLayer(parent.layer)
      br.setSeconds(parent.seconds)
      br.setRun(parent.run)
      br.seek(parent.index)
      br.setWatch(parent.watch)
      br.centerAll()
      br.pick(parent.selected)
      br.chooseSelect()
      br.showChecks(false)
      if (stampIt) br.deploy(childDoc, willReturnToBase)
      else if (editing) br.returnToLibrary()
    }

    async function load(source: File | string, placeIt = false, fullOutput?: string, edit = false) {
      const version = br.revision.current
      try {
        const data =
          typeof source === 'string'
            ? await (await fetch('/' + source)).json()
            : JSON.parse((await source.text()).replace(/^\uFEFF/, ''))
        const debugSession = typeof source !== 'string' ? br.parseDebugSession(data) : null
        if (debugSession) {
          const bp = debugSession.warehouse
            ? { ...debugSession.blueprint, aicWarehouse: debugSession.warehouse }
            : debugSession.blueprint
          const reply = await new NormalizeIndustrialBlueprintMessage(bp, version).send()
          if (version === br.revision.current && open(reply.blueprint, reply.warnings, true)) {
            br.applyDebugSessionMeta(debugSession)
            if (debugSession.tick > 0) {
              br.setSeconds(Math.max(br.seconds, Math.ceil(debugSession.tick / c.standardTickRate) + 2))
              br.scheduleSim(debugSession.tick)
            }
            tell(`已导入调试现场（第 ${debugSession.tick} 拍）`)
          }
          return
        }
        const reply = await (
          data.schema === 1
            ? new ImportLayoutMessage(data)
            : new NormalizeIndustrialBlueprintMessage(data, version)
        ).send()
        if (version === br.revision.current) {
          if (fullOutput) {
            const entry = c.library.find((e) => e.url === source && e.mainOutputs[0] === fullOutput) as
              | { terminal?: { branch?: { itemId: string; seconds: number } } }
              | undefined
            const branch = entry?.terminal?.branch
            if (!branch) throw new Error('蓝图缺少满仓转产配置')
            const copy = reply.blueprint
            const { stock, rates } = copy.aicWarehouse ?? { stock: {}, rates: {} }
            const opened = open(
              {
                ...copy,
                name: `${copy.name} · 满仓转产${label(c, branch.itemId)}`,
                aicRunSeconds: branch.seconds,
                aicWarehouse: { ...copy.aicWarehouse, rates, stock: { ...stock, [fullOutput]: 90000 } },
              },
              reply.warnings,
            )
            if (opened) {
              br.setSeconds(branch.seconds)
              br.scheduleSim()
            }
          } else if (placeIt) br.deploy(reply.blueprint)
          else if (typeof source !== 'string') {
            const reuse = stack.at(-1)?.childMode === 'import' && !br.dirty && !saved.some(d => d.blueprintId === br.doc.blueprintId)
            open(reply.blueprint, reply.warnings, !reuse, undefined, 'import')
          } else if (edit) editBlueprint(reply.blueprint, false, reply.warnings)
          else open(reply.blueprint, reply.warnings)
        }
      } catch (err) {
        br.closeModals()
        tell('导入失败 · ' + (err as Error).message)
      }
    }

    function startTrial(ids: string[]) {
      if (br.run.kind !== 'ready' || br.run.isolated || trial || br.hasOutside || !br.run.result.latest) return
      const reference = br.run.result
      const part = subgraph(br.doc, ids)
      if (
        open(
          { ...part, name: `${br.doc.name} · 方案 B`, blueprintId: crypto.randomUUID(), aicAreas: undefined },
          [],
          true,
          { reference, original: br.doc, members: part.entityOrder, strict: base },
        )
      ) {
        br.setSeconds(br.run.result.latest.elapsedSimulationSeconds)
        br.scheduleSim()
      }
    }

    function forkTick(frame: Frame) {
      const forked = forkFromTick(c, br.doc, frame)
      if (open(forked, [], true)) tell(`已从第 ${frame.tickNumber} 拍派生热续跑子层`)
    }

    return { resetDoc, open, editBlueprint, resume, load, startTrial, forkTick }
  }

  return {
    initialDoc,
    editing,
    saved,
    bases,
    setBases,
    foldersState,
    updateFolders,
    stack,
    base,
    trial,
    syncBaseStorage,
    saveDraftEntry,
    deleteDraftEntry,
    renameDraftEntry,
    duplicateDraftEntry,
    renameCurrentBase,
    duplicateCurrentBase,
    resetCurrentBase,
    deleteCurrentBase,
    switchBaseId,
    bindNavigation,
  }
}
