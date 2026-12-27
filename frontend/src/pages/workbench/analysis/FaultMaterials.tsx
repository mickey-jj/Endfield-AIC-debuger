import type { Fault, FaultKind } from '../../../apis/simulation/analysis'
import { label } from '../catalog'
import type { PageProps } from './types'

const role = { required: '输入不足', candidate: '候选输入', 'waiting-output': '待提交', occupant: '输出槽已有' }

export function FaultMaterials({p,id,kind,fault}: {p:PageProps; id:string; kind:FaultKind; fault:Fault}) {
  const evidence = fault.materials ?? []
  const direction = kind === 'starved' ? 'upstream' : 'downstream'
  const rows = evidence.map((m, i) => <div className="aw-row" key={i}>
    <button title={[m.channelId,...m.slotIds].filter(Boolean).join(' · ')}
      onClick={()=>p.investigate({itemId:m.itemId, entityId:id, direction, tab:'flow',
        evidence:{tick:fault.tick,role:role[m.basis],slots:m.slotIds}})}>
      {role[m.basis]} · {label(p.c,m.itemId)}
      {m.required !== undefined && ' '+m.available+' / '+m.required}
      {direction === 'upstream' ? '　追踪来料' : '　追踪去向'}
    </button>
    {!!m.slotIds.length && <details><summary>槽位</summary>
      <div className="aw-muted break-all">{m.channelId} · {m.slotIds.join('、')}</div>
    </details>}
  </div>)
  return <div className="aw-stack">
    {rows.slice(0,2)}
    {rows.length>2 && <details><summary>更多首发物料（{rows.length-2}）</summary>
      <div className="aw-stack">{rows.slice(2)}</div></details>}
  </div>
}
