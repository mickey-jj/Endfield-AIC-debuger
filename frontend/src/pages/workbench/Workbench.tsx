import { Activity, useEffect, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { Blueprint, Catalog } from '../../api/model'
import { useDialog } from '../../components/DialogHost'
import { diagnose, isCore } from './bases'
import type { BlueprintGroup } from './blueprints'
import { AnalysisWorkspace } from './analysis/AnalysisWorkspace'
import { AnalysisPreview } from './analysis/AnalysisPreview'
import { Board } from './Board'
import { BlueprintDesigner, QuickBlueprints } from './BlueprintTools'
import { BuildDock } from './BuildDock'
import { CanvasStatusFooter, CanvasUtilityBar } from './CanvasUtilityBar'
import { isWire } from './catalog'
import { compose } from './experiment'
import { Experiments } from './Experiments'
import { CatalogPanel, Library } from './Library'
import { GuidePanel, readGuideMode, ShortcutHelp, writeGuideMode, type GuideMode, type GuideSignals } from './Onboarding'
import { ParallelStudio } from './ParallelStudio'
import { Player } from './Player'
import { RightDrawer } from './RightDrawer'
import { TopBar } from './TopBar'
import { downloadBlueprint, useDebugStack } from './useDebugStack'
import { useHistory } from './useHistory'
import { useBlueprintActions } from './useBlueprintActions'
import { useShortcuts } from './useShortcuts'
import { useSimulation } from './useSimulation'
import { WarehouseEditor } from './WarehouseEditor'

const EMPTY_GUIDE: GuideSignals = {
  simulated: false, scrubbed: false, inspected: false, built: false, visualized: false, analyzed: false,
}

export function Workbench({ c }: { c: Catalog }) {
  const dialog = useDialog()
  const tell = (msg: string) => { if (msg) dialog.toast(msg, 'info') }

  const [catalog, showCatalog] = useState(false)
  const [layer, setLayer] = useState(0)
  const [yaw, setYaw] = useState(0)
  const [tool, setTool] = useState('select')
  const [turn, rotateTool] = useState(0)
  const [focus, center] = useState<{ id?: string }>({})
  const [power, togglePower] = useState(false)
  const [overlayIcons, setOverlayIcons] = useState(() => localStorage.getItem('aic.overlay') !== '0')
  const { blueprints, setBlueprints, library, showLibrary, captureNext, actions } = useBlueprintActions()
  const [report, showReport] = useState(false)
  const [analysis, setAnalysis] = useState<{machine?: string} | null>(null)
  const [heat, setHeat] = useState<{colors: Map<string,number>; title: string}>()
  const [checks, showChecks] = useState(false)
  const [warehouseOpen, showWarehouse] = useState(false)
  const [labs, showLabs] = useState(false)
  const [parallelOpen, setParallelOpen] = useState(false)
  const [parallelGroup, setParallelGroup] = useState<BlueprintGroup | undefined>()
  const [pendingSim, setPendingSim] = useState<{ targetTick?: number } | null>(null)
  const [helpOpen, setHelpOpen] = useState(false)
  const [guideMode, setGuideMode] = useState<GuideMode>(readGuideMode)
  const [guideStep, setGuideStep] = useState(0)
  const [guideSignals, setGuideSignals] = useState<GuideSignals>(EMPTY_GUIDE)
  const [interiorOpen, setInteriorOpen] = useState<{ id: string; seq: number }>({ id: '', seq: 0 })

  const hoveredIdRef = useRef<string | undefined>(undefined)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const clearOnEditRef = useRef<() => void>(() => {})
  const setWatchRef = useRef<(v: boolean) => void>(() => {})
  const playRef = useRef<(v: boolean) => void>(() => {})

  const markGuide = (k: keyof GuideSignals) =>
    setGuideSignals((prev) => (prev[k] ? prev : { ...prev, [k]: true }))

  const ds = useDebugStack({ c, dialog, tell })
  const baseRef = useRef(ds.base)
  baseRef.current = ds.base

  const pick = (ids: string[]) => {
    hist.setSelected(ids)
    showReport(false)
    showChecks(false)
    if (ids.length) markGuide('inspected')
  }

  const choose = (id: string) => {
    captureNext.current = false
    showCatalog(false)
    if (id !== 'select' && id !== 'move' && id !== 'paste') pick([])
    if (id !== 'select' && id !== 'box') setWatchRef.current(false)
    if (id === 'belt' || id === 'pipe') markGuide('visualized')
    else if (id !== 'select' && id !== 'box') markGuide('built')
    setTool(id)
    if (baseRef.current && c.defs[id]?.tags.includes('InnerRingNotAllowed')) center({ id: '@ring' })
    rotateTool(0)
  }

  const hist = useHistory({
    c, initialDoc: ds.initialDoc, isBaseLayer: () => baseRef.current,
    hasDirtyLayer: ds.stack.some((s) => s.dirty), tool, setTool, turn, rotateTool, choose, pick,
    setWatch: (v) => setWatchRef.current(v), play: (v) => playRef.current(v),
    closeModals: () => { showLibrary(false); showLabs(false) }, markGuide, dialog,
    onInvalidate: () => clearOnEditRef.current(), tell,
  })
  const { doc, past, future, selected, dirty, es, chosen, stamp } = hist

  const region = ds.base ? c.baseDefinitions.find((b) => b.id === doc.baseId) : undefined
  const allBases = useMemo(
    () => (ds.base ? ds.bases.map((d) => (d.baseId === doc.baseId ? doc : d)) : ds.bases),
    [doc, ds.bases, ds.base],
  )
  useEffect(() => { if (ds.base) ds.syncBaseStorage(allBases, doc.baseId) }, [ds.base, allBases, doc.baseId])

  const issues = useMemo(() => {
    if (!ds.trial) return diagnose(c, doc, ds.base)
    try { return diagnose(c, compose(c, ds.trial, doc), ds.trial.strict) }
    catch (err) { return [{ id: undefined, message: (err as Error).message }] }
  }, [c, doc, ds.base, ds.trial])

  const locate = (id: string, tick?: number) => {
    pick([id]); center({ id }); setTool('select'); rotateTool(0)
    if (tick !== undefined) { sim.follow.current = false; sim.play(false); sim.seek(tick) }
  }

  const sim = useSimulation({
    c, doc, base: ds.base, trial: ds.trial, issues, selected, dialog, tell,
    onMarkSimulated: () => markGuide('simulated'),
    onShowChecksFailure: () => { setAnalysis(null); showChecks(true); showReport(true) },
    onOpenReport: () => showReport(true),
    onCloseCatalog: () => showCatalog(false),
    onLocateEntity: locate,
  })

  setWatchRef.current = sim.setWatch
  playRef.current = sim.play
  clearOnEditRef.current = () => {
    sim.clearReplay(false); sim.setWatch(false); showReport(false); showChecks(false)
  }

  const nav = ds.bindNavigation({
    doc, past, future, dirty, selected, yaw, layer, seconds: sim.seconds, watch: sim.watch,
    run: sim.run, index: sim.index, hasOutside: Boolean(sim.outside),
    activeController: sim.active, revision: sim.revision, allBases,
    setDoc: hist.setDoc, setPast: hist.setPast, setFuture: hist.setFuture, setDirty: hist.setDirty,
    applyDoc: hist.apply, setYaw, setLayer, setSeconds: sim.setSeconds, setRun: sim.setRun,
    seek: sim.seek, play: sim.play, setWatch: sim.setWatch, clearReplay: sim.clearReplay,
    centerAll: () => center({}), pick, chooseSelect: () => { setTool('select'); rotateTool(0) },
    closeModals: () => { showLibrary(false); showLabs(false) }, showChecks,
    returnToLibrary: () => showLibrary(true),
    minimizeGuide: () => setGuideMode((m) => (m === 'open' ? 'minimized' : m)),
    deploy: hist.deploy,
    parseDebugSession: sim.parseImportedDebugSession,
    applyDebugSessionMeta: sim.applyImportedDebugSessionMeta,
    scheduleSim: (targetTick) => setPendingSim({ targetTick }),
  })

  useEffect(() => {
    if (!pendingSim) return
    const { targetTick } = pendingSim
    setPendingSim(null)
    void sim.simulate(false).then(() => {
      if (targetTick !== undefined) { sim.play(false); sim.seek(targetTick) }
    })
  }, [pendingSim])

  const toggleOverlay = () => {
    setOverlayIcons((prev) => {
      const next = !prev
      try { localStorage.setItem('aic.overlay', next ? '1' : '0') } catch {}
      tell(next ? '画布信息透视已开启（显示配方与物品图标）' : '画布信息透视已关闭')
      return next
    })
    markGuide('visualized')
  }

  const runDemo = (next: Blueprint, n: number, v: number, w: string[]) => {
    if (!nav.open(next)) return
    sim.setSpeed(v); sim.setSeconds(n); setPendingSim({})
    if (w.length) tell(w.join(' · '))
  }

  const canCompare = sim.run.kind === 'ready' && !sim.run.isolated && !ds.trial && !sim.outside
  const ready = sim.run.kind === 'ready' ? sim.run : undefined
  const summary = ready?.result.summary
  const [visitedAnalysis, setVisitedAnalysis] = useState(false)
  useEffect(() => {
    if (!summary) setVisitedAnalysis(false)
    setHeat(undefined)
  }, [summary])
  useEffect(() => { setAnalysis(null) }, [doc])
  function openOverview() {
    setAnalysis(null)
    showCatalog(false)
    showChecks(false)
    showReport(true)
  }
  function openAnalysis(machine?: string) {
    showChecks(false)
    markGuide('analyzed')
    showCatalog(false)
    showReport(false)
    if (!sim.busy) sim.play(false)
    setVisitedAnalysis(true)
    setAnalysis({machine})
  }
  const panel = report || (!catalog && chosen.length > 0 && !stamp)

  const { save, capture, selectOnBoard, testCopy } = actions(ds, hist, sim, tool, choose, pick, tell, runDemo)

  useShortcuts({
    c, doc, selected, chosen, tool, stamp, yaw, setYaw, layer, setLayer,
    hot: hist.hot, clipboard: hist.clipboard,
    warehouseOpen, closeWarehouse: () => showWarehouse(false),
    parallelOpen, closeParallel: () => setParallelOpen(false),
    helpOpen, setHelpOpen, library, showLibrary, labs, showLabs, catalog, showCatalog,
    report, openAnalysis, showReport, showChecks,
    outside: sim.outside, restoreIsolation: sim.restoreIsolation,
    result: sim.result, latestTick: sim.latest?.tickNumber,
    index: sim.index, seek: sim.seek, playing: sim.playing, play: sim.play,
    followRef: sim.follow, setWatch: sim.setWatch, hoveredIdRef,
    choose, pick, centerAll: () => center({}),
    save,
    undo: hist.undo, redo: hist.redo, copy: hist.copy, pasteFromClipboard: hist.pasteFromClipboard,
    pin: hist.pin, remove: hist.remove, mode: () => void hist.switchMode(),
    rotate: hist.rotate, eyedrop: hist.eyedrop, toggleOverlay,
    continueBreakpoint: sim.continueToNextBreakpoint, markGuide,
  })

  return (
    <div
      className={`app studio ${panel ? 'hasPanel ' : ''}${sim.watch ? 'watch' : 'build'}`}
      data-run={sim.run.kind}
      data-workspace={ds.base ? 'base' : ds.editing ? 'editor' : 'test'}
      data-frames={sim.latest ? sim.latest.tickNumber + 1 : 0}
      data-tick={sim.frame?.tickNumber ?? 0}
    >
      <TopBar frame={sim.frame}
        c={c} doc={doc} base={ds.base} allBases={allBases} stackDepth={ds.stack.length}
        dirty={dirty} watch={sim.watch} report={report} busy={sim.busy}
        trialLocked={Boolean(ds.trial)} seconds={sim.seconds} fileInputRef={fileInputRef}
        onChangeName={(name) => hist.edit({ ...doc, name })}
        editing={ds.editing} onEdit={hist.edit}
        onSave={() => save()} onSaveAs={() => save(false, true)}
        onTestCopy={testCopy}
        onDownload={() => downloadBlueprint(doc)}
        onSwitchBase={(id) => ds.switchBaseId(id, allBases, (m) => nav.open(m), (n) => nav.resetDoc(n))}
        onRenameBase={() => void ds.renameCurrentBase(doc, hist.edit)}
        onDuplicateBase={() => ds.duplicateCurrentBase(doc)}
        onResetBase={() => void ds.resetCurrentBase(doc, hist.edit)}
        onDeleteBase={() => void ds.deleteCurrentBase(doc, allBases, (n) => nav.resetDoc(n))}
        onResumeLayer={(s) => void nav.resume(Boolean(s))}
        onSelectBuildMode={() => { sim.setWatch(false); showReport(false); sim.play(false); choose('select'); pick([]) }}
        onSelectSimMode={() => { sim.setWatch(true); showReport(false); showCatalog(false) }}
        onToggleReportMode={() => openAnalysis()}
        onChangeSeconds={sim.setSeconds}
        onRunOrStop={() => (sim.busy ? sim.stopSimulation() : void sim.simulate(false))}
        onOpenLibrary={() => { markGuide('analyzed'); showLibrary(true) }}
        onOpenParallel={() => { markGuide('analyzed'); setParallelGroup(undefined); setParallelOpen(true) }}
        onOpenLabs={() => { markGuide('analyzed'); showLabs(true) }}
        onOpenHelp={() => setHelpOpen(true)}
        onFileSelected={(f) => void nav.load(f)}
      />

      {warehouseOpen && <WarehouseEditor c={c} doc={doc} close={() => showWarehouse(false)} apply={hist.edit} />}
      {catalog && (
        <div className="shade catalogShade" onClick={() => showCatalog(false)}>
          <aside role="dialog" aria-label="制造目录" className="left" onClick={(ev) => ev.stopPropagation()}>
            <button type="button" className="catalogClose" title="关闭目录" onClick={() => showCatalog(false)}><X /></button>
            <CatalogPanel c={c} tool={tool} choose={choose} pin={hist.pin} />
          </aside>
        </div>
      )}

      <section className="stage">
        <CanvasUtilityBar
          c={c} doc={doc} issues={issues} busy={sim.busy}
          hasTrial={Boolean(ds.trial)} hasOutside={Boolean(sim.outside)}
          canUndo={past.length > 0} canRedo={future.length > 0}
          power={power} overlayIcons={overlayIcons} layer={layer}
          watch={sim.watch} run={sim.run} result={sim.result} latest={sim.latest}
          frame={sim.frame} seconds={sim.seconds} selected={selected}
          breakpoints={sim.breakpoints} breakpointHit={sim.breakpointHit} breakpointsOpen={sim.breakpointsOpen}
          watchTargets={sim.watchTargets}
          hasActiveHighlight={Boolean(sim.highlightChain || sim.highlightSegment || heat || sim.ghostDiff)}
          onOpenOverview={openOverview}
          onOpenChecks={() => { showReport(true); showChecks(true); showCatalog(false) }}
          onOpenWarehouse={() => { sim.play(false); showWarehouse(true) }}
          onUndo={hist.undo} onRedo={hist.redo}
          onTogglePower={() => { togglePower(!power); markGuide('visualized') }}
          onToggleOverlay={toggleOverlay}
          onCycleLayer={() => { setLayer((layer + 1) % 3); markGuide('visualized') }}
          onRestoreIsolation={sim.restoreIsolation} onLocate={locate}
          onChangeBreakpoints={sim.setBreakpoints}
          onToggleBreakpointsOpen={() => sim.setBreakpointsOpen((v) => !v)}
          onContinueBreakpoint={sim.continueToNextBreakpoint}
          onClearBreakpointHit={() => sim.setBreakpointHit(null)}
          onPinWatch={sim.pinWatch} onRemoveWatch={sim.unpinWatch} onClearWatch={sim.clearWatch}
          onExportDebugSession={sim.exportCurrentDebugSession}
          onImportDebugSessionClick={() => fileInputRef.current?.click()}
          onClearHighlights={() => {
            setHeat(undefined); sim.setHighlightChain(null); sim.setHighlightSegment(null); sim.handleToggleGhostDiff(false, null)
          }}
        />

        {heat && <button className="absolute top-24 left-1/2 z-30 -translate-x-1/2 bg-slate-900 text-white"
          style={{fontSize:30,background:'#14202f'}} title="关闭分析图层" onClick={()=>setHeat(undefined)}>
          {heat.title}{!heat.title.includes('·') && <>　低 <span style={{color:'#4aa9d9'}}>■</span><span style={{color:'#40d59f'}}>■</span><span style={{color:'#ffc242'}}>■</span><span style={{color:'#ff704c'}}>■</span> 高</>}　<X/>
        </button>}
        <Board heat={heat?.colors}
          c={c} region={region} warnings={issues} playing={sim.playing} speed={sim.speed}
          yaw={yaw} layer={layer} stamp={stamp} es={es} links={doc.slotLinks}
          selected={selected} tool={tool} turn={turn} frame={sim.frame}
          power={power} overlayIcons={overlayIcons} focus={focus}
          setSelection={selectOnBoard} place={hist.place} cancel={() => choose('select')} notice={tell}
          inspect={(id) => {
            pick([id]); choose('select'); markGuide('inspected')
            setInteriorOpen((prev) => ({ id, seq: prev.seq + 1 }))
          }}
          eyedrop={hist.eyedrop} resetYaw={() => setYaw(0)}
          onHoverChange={(id) => { hoveredIdRef.current = id }}
          highlightChain={sim.highlightChain}
          highlightSegment={sim.highlightSegment}
          ghostDiff={sim.ghostDiff}
        />

        <GuidePanel
          mode={guideMode} setMode={setGuideMode} step={guideStep} setStep={setGuideStep} signals={guideSignals}
          suppressSpotlight={library || labs || catalog || warehouseOpen || helpOpen || parallelOpen}
          openHelp={() => setHelpOpen(true)}
          actions={{
            runSimulation: () => { if (!sim.busy) void sim.simulate(false) },
            focusSampleDevice: () => {
              const t = es.find((e) => e.definitionId === 'furnance_1') ??
                es.find((e) => !isWire(e.definitionId) && !isCore(e)) ?? es[0]
              if (!t) return
              if (selected.length === 1 && selected[0] === t.id) setInteriorOpen((p) => ({ id: t.id, seq: p.seq + 1 }))
              else locate(t.id)
            },
            openCatalog: () => { markGuide('built'); sim.setWatch(false); showCatalog(true) },
            toggleOverlay,
            openReport: () => openAnalysis(),
          }}
        />

        {!sim.watch && (
          <BuildDock
            c={c} tool={tool} hot={hist.hot}
            onCapture={capture} hasSelection={!!selected.length} onQuick={() => setBlueprints('quick')}
            onOpenCatalog={() => { markGuide('built'); showCatalog(true) }}
            onChooseTool={choose} onPinSlot={hist.pin}
          />
        )}

        <Player
          busy={sim.busy} speed={sim.speed} setSpeed={sim.setSpeed} result={sim.result} index={sim.index}
          seek={(n) => { sim.follow.current = false; sim.seek(n) }}
          playing={sim.playing} play={(v) => { sim.follow.current = false; sim.play(v) }}
          onUserControl={() => { if (sim.result) markGuide('scrubbed') }}
          onPlaybackAdvance={sim.checkPlaybackAdvance}
          onForkFromTick={sim.frame ? () => nav.forkTick(sim.frame!) : undefined}
          onClearReplay={() => sim.clearReplay(false)}
        />

        <CanvasStatusFooter
          c={c} doc={doc} entityCount={es.length} tool={tool} hasTrial={Boolean(ds.trial)}
          run={sim.run} latest={sim.latest} onLocate={locate}
          onFollowLive={() => { sim.follow.current = true; sim.play(false); sim.seek(sim.latest?.tickNumber ?? 0) }}
          onDismissError={() => sim.clearReplay(false)}
        />
      </section>

      {panel && (
        <RightDrawer
          c={c} doc={doc} es={es} base={ds.base} trial={ds.trial} issues={issues}
          selected={selected} chosen={chosen} report={report} checks={checks}
          canCompare={canCompare} busy={sim.busy} run={sim.run} result={sim.result}
          frame={sim.frame} frames={sim.frames} rate={sim.rate} portOverrides={sim.portOverrides}
          interiorOpen={interiorOpen} tracedEntityIds={sim.tracedEntityIds}
          ghostDiffEnabled={sim.ghostDiffEnabled}
          onSetRate={sim.setRate} onSetPortOverrides={sim.setPortOverrides}
          onOpenAnalysis={openAnalysis} onShowReport={showReport} onShowChecks={showChecks} onCloseDrawer={() => pick([])}
          onStartTrial={nav.startTrial} onLocate={locate} onEditDoc={hist.edit}
          onPlaceSingle={(e) => hist.place([e], true)} onRemove={hist.remove}
          onRotate={hist.rotate} onCopy={hist.copy}
          onSimulateIsolated={() => void sim.simulate(true)}
          onJumpTick={(n) => { sim.follow.current = false; sim.play(false); sim.seek(n) }}
          onMarkAnalyzed={() => markGuide('analyzed')} onMarkInspected={() => markGuide('inspected')}
          onPinWatch={sim.pinWatch} onToggleTraceEntity={sim.toggleTraceEntity}
          onHighlightChain={sim.setHighlightChain} onHighlightSegment={sim.setHighlightSegment}
          onToggleGhostDiff={sim.handleToggleGhostDiff}
        />
      )}

      {analysis && !summary?.ticks && (
        <AnalysisPreview c={c} doc={sim.run.kind === 'busy' ? sim.run.simulatedDoc : doc}
          run={sim.run} seconds={sim.seconds} close={()=>setAnalysis(null)}
          start={()=>void sim.simulate(false)} stop={sim.stopSimulation} report={openOverview}
          locate={id=>{setAnalysis(null); if (doc.entities[id]) locate(id)}}/>
      )}
      {(visitedAnalysis || analysis) && ready && !!summary?.ticks && (
        <Activity mode={analysis ? 'visible' : 'hidden'}>
          <AnalysisWorkspace
            c={c} doc={ready.simulatedDoc ?? doc} s={summary} links={ready.result.links}
            scenarioInput={ready.simulatedDoc && ready.result.latest?.tickNumber === summary.ticks
              ? {strictBase: !ready.isolated && (ds.trial?.strict ?? ds.base)} : undefined}
            entry={analysis ?? {}} tick={sim.index} frame={sim.frame} playing={sim.playing}
            play={v => { sim.follow.current = false; sim.play(v) }}
            seek={tick => { sim.follow.current = false; sim.play(false); sim.seek(tick) }}
            close={() => setAnalysis(null)}
            lab={() => { setAnalysis(null); showLabs(true) }}
            report={() => { setAnalysis(null); showChecks(false); showReport(true) }}
            compare={canCompare ? () => { setAnalysis(null); nav.startTrial(doc.entityOrder) } : undefined}
            overlay={(colors,title) => { setHeat({colors,title}); setAnalysis(null) }}
            locate={(id,tick,chain) => {
              if (!doc.entities[id]) { tell('该设备仅存在于仿真副本中'); return }
              setAnalysis(null)
              sim.setHighlightChain(chain ?? null)
              const segment = summary.segments.find(x=>x.cells.includes(id))
              sim.setHighlightSegment(segment ? {cells:segment.cells, bottleneckCellId: segment.stallTicks ? segment.bottleneckCellId : undefined} : null)
              locate(id,tick)
            }}
          />
        </Activity>
      )}
      {helpOpen && (
        <ShortcutHelp
          close={() => setHelpOpen(false)}
          restartGuide={() => { setGuideSignals(EMPTY_GUIDE); setGuideStep(0); setGuideMode('open'); writeGuideMode('open') }}
        />
      )}
      {blueprints === 'quick' && (
        <QuickBlueprints c={c} saved={ds.saved} deploy={hist.deploy} load={nav.load}
          browse={() => showLibrary(true)} close={() => showLibrary(false)} />
      )}
      {blueprints === 'design' && (
        <BlueprintDesigner c={c} load={nav.load} back={() => showLibrary(true)} close={() => showLibrary(false)} />
      )}
      {blueprints === 'library' && (
        <Library
          onEdit={nav.editBlueprint} onCapture={capture} captureCount={selected.length}
          onDesign={() => setBlueprints('design')}
          c={c} saved={ds.saved} deploy={hist.deploy} open={nav.open}
          close={() => showLibrary(false)} upload={() => fileInputRef.current?.click()} load={nav.load}
          onDeleteDraft={ds.deleteDraftEntry} onRenameDraft={ds.renameDraftEntry}
          onDuplicateDraft={ds.duplicateDraftEntry} onExportJson={downloadBlueprint}
          foldersState={ds.foldersState} onChangeFolders={ds.updateFolders}
          openParallelGroup={(g) => { setParallelGroup(g); setParallelOpen(true) }}
          runDemo={runDemo}
        />
      )}
      {parallelOpen && (
        <ParallelStudio
          c={c} bases={allBases} saved={ds.saved} initialGroup={parallelGroup}
          close={() => setParallelOpen(false)}
          openInCanvas={(merged, secs) => { if (nav.open(merged)) { sim.setSeconds(secs); setPendingSim({}) } }}
          onOpenScenario={(scenarioDoc, secs, title) => {
            setParallelOpen(false)
            if (nav.open(scenarioDoc)) { sim.setSeconds(secs); setPendingSim({}); if (title) tell(`已载入压测场景：${title}`) }
          }}
        />
      )}
      {labs && <Experiments c={c} close={() => showLabs(false)} open={nav.open} deploy={hist.deploy} demo={runDemo} />}
    </div>
  )
}
