import { useRef, useState } from 'react'
import type { Blueprint } from '../../api/model'
import type { useDebugStack } from './useDebugStack'
import type { useHistory } from './useHistory'
import type { useSimulation } from './useSimulation'

type Page = 'closed' | 'library' | 'design' | 'quick'

export function useBlueprintActions() {
  const [blueprints, setBlueprints] = useState<Page>('closed')
  const captureNext = useRef(false)
  const showLibrary = (open: boolean) => setBlueprints(open ? 'library' : 'closed')

  function actions(ds: ReturnType<typeof useDebugStack>, hist: ReturnType<typeof useHistory>,
    sim: ReturnType<typeof useSimulation>, tool: string, choose: (tool: string) => void,
    pick: (ids: string[]) => void, tell: (msg: string) => void,
    runDemo: (doc: Blueprint, seconds: number, speed: number, warnings: string[]) => void) {
    const save = (part = false, saveAs = false, ids = hist.selected) =>
      void ds.saveDraftEntry(hist.doc, ids, part, hist.setDirty, hist.setDoc, saveAs)

    function capture() {
      showLibrary(false)
      if (hist.selected.length) return save(true)
      sim.setWatch(false)
      sim.play(false)
      choose('box')
      captureNext.current = true
      tell('拖框选取设备并命名蓝图 · Esc 取消')
    }

    function selectOnBoard(ids: string[]) {
      pick(ids)
      if (captureNext.current && tool === 'box' && ids.length) {
        choose('select')
        save(true, false, ids)
      }
    }
    function testCopy() {
      if (!hist.doc.entityOrder.length) return tell('请先放置设备')
      runDemo(hist.doc, sim.seconds, sim.speed, [])
    }
    return { capture, save, selectOnBoard, testCopy }
  }

  return { blueprints, setBlueprints, showLibrary, captureNext, actions, library: blueprints !== 'closed' }
}
