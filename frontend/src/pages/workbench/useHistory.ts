import { useEffect, useState } from 'react'
import type { Blueprint, Catalog } from '../../api/model'
import { diagnose, isCore } from './bases'

export type DesktopBridge = {
  postMessage: (msg: string) => void
}

export function getDesktopBridge(): DesktopBridge | undefined {
  return (window as Window & { chrome?: { webview?: DesktopBridge } }).chrome?.webview
}

export function useHistory({
  c,
  initialDoc,
  isBaseLayer,
  hasDirtyLayer,
  onInvalidate,
  tell,
}: {
  c: Catalog
  initialDoc: Blueprint
  isBaseLayer: () => boolean
  hasDirtyLayer: boolean
  onInvalidate: () => void
  tell: (msg: string) => void
}) {
  const [doc, setDoc] = useState<Blueprint>(initialDoc)
  const [past, setPast] = useState<Blueprint[]>([])
  const [future, setFuture] = useState<Blueprint[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [dirty, setDirty] = useState(false)

  useEffect(() => {
    const desktop = getDesktopBridge()
    desktop?.postMessage(dirty || hasDirtyLayer ? 'dirty' : 'clean')
  }, [dirty, hasDirtyLayer])

  useEffect(() => {
    if (!dirty && !hasDirtyLayer) return
    const leave = (ev: BeforeUnloadEvent) => ev.preventDefault()
    window.addEventListener('beforeunload', leave)
    return () => window.removeEventListener('beforeunload', leave)
  }, [dirty, hasDirtyLayer])

  function apply(next: Blueprint, ids = selected) {
    onInvalidate()
    setDoc(next)
    if (isBaseLayer()) {
      const changed = diagnose(c, next, true).find((p) => p.id && ids.includes(p.id))
      if (changed) tell(changed.message)
    }
    setDirty(true)
    setSelected(ids.filter((id) => Object.hasOwn(next.entities, id)))
  }

  function edit(next: Blueprint, ids = selected) {
    if (isBaseLayer() && Object.values(next.entities).filter(isCore).length !== 1) {
      tell('每个基地只能且必须有一个协议核心，可移动或旋转')
      return
    }
    setPast((prev) => [...prev.slice(-49), doc])
    setFuture([])
    apply({ ...next, updatedAt: new Date().toISOString() }, ids)
  }

  function undo() {
    if (!past.length) return
    const prev = past.at(-1)!
    setFuture([doc, ...future])
    setPast(past.slice(0, -1))
    apply(prev)
  }

  function redo() {
    if (!future.length) return
    const next = future[0]
    setPast([...past, doc])
    setFuture(future.slice(1))
    apply(next)
  }

  return {
    doc,
    setDoc,
    past,
    setPast,
    future,
    setFuture,
    selected,
    setSelected,
    dirty,
    setDirty,
    apply,
    edit,
    undo,
    redo,
  }
}
