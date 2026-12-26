import { useEffect, useRef, useState } from 'react'
import { NotebookPen, X } from 'lucide-react'
import type { Blueprint, Catalog } from '../../api/model'
import { humanBase } from './catalog'
import { bounds } from './geometry'

export function BlueprintProperties({ c, doc, apply }: {
  c: Catalog
  doc: Blueprint
  apply: (doc: Blueprint) => void
}) {
  const [editing, setEditing] = useState(false)
  return <>
    <button type="button" title="编辑蓝图名称和说明" className="brand row" onClick={() => setEditing(true)}>
      <NotebookPen /><b>编辑</b>
    </button>
    {editing && <PropertiesForm c={c} doc={doc} apply={apply} close={() => setEditing(false)} />}
  </>
}

function PropertiesForm({ c, doc, apply, close }: {
  c: Catalog
  doc: Blueprint
  apply: (doc: Blueprint) => void
  close: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [name, setName] = useState(doc.name)
  const [description, setDescription] = useState(typeof doc.description === 'string' ? doc.description : '')
  const box = bounds(c, Object.values(doc.entities))
  useEffect(() => {
    const element = ref.current!
    element.showModal()
    return () => element.close()
  }, [])

  return (
    <dialog ref={ref} className="bpProperties" role="dialog" aria-modal="true" aria-label="蓝图属性"
      onCancel={close} onKeyDown={event => event.stopPropagation()}>
      <form className="grid gap-5" onSubmit={event => {
        event.preventDefault()
        if (!name.trim()) return
        if (name.trim() !== doc.name || description !== (doc.description ?? '')) {
          apply({ ...doc, name: name.trim(), description })
        }
        close()
      }}>
        <div className="flex items-center justify-between">
          <strong>蓝图属性</strong>
          <button type="button" aria-label="关闭属性" onClick={close}><X /></button>
        </div>
        <p className="text-slate-400">{humanBase(doc.baseId)} · {doc.entityOrder.length} 个实体
          {doc.entityOrder.length > 0 && <> · {box.w} × {box.h} 格</>}</p>
        <label className="grid gap-2">蓝图名称
          <input autoFocus required value={name} onChange={e => setName(e.target.value)} />
        </label>
        <label className="grid gap-2">蓝图说明
          <textarea rows={4} value={description} onChange={e => setDescription(e.target.value)}
            placeholder="填写用途、原料需求或接线说明，方便在蓝图库中搜索" />
        </label>
        <div className="flex items-center justify-end gap-5">
          <button type="button" onClick={close}>取消</button>
          <button className="primary" disabled={!name.trim()}>应用到画布</button>
        </div>
      </form>
    </dialog>
  )
}
