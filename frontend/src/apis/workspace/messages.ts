import { z } from 'zod'
import { request } from '../../api/http'
const str = z.string(),
  num = z.number()
const warehouse = z.looseObject({ stock: z.record(str, num) })
const workspace = z.looseObject({
  name: str,
  sharedWarehouse: warehouse,
  bases: z.array(z.looseObject({ name: str, id: str, layout: z.unknown() })),
})
export type Workspace = z.infer<typeof workspace>
const issues = z.array(z.object({ message: str, severity: str }))
const diagnosis = z.object({
  verdict: str,
  globalIssues: issues,
  baseDiagnoses: z.record(str, z.object({ issues })),
})
const result = z.object({
  verdict: str,
  globalIssues: issues,
  bottleneckCount: num,
  totalPowerLoadKw: num,
  finalWarehouse: warehouse,
  seconds: num,
  warehouseTimeline: z.array(z.object({ atMs: num, stock: z.record(str, num) })),
  bottlenecks: z.array(z.object({ baseId: str, baseName: str, deviceId: str, atMs: num, details: str })),
  bottlenecksTruncated: z.boolean(),
  globalProducedPerMin: z.record(str, num),
  globalConsumedPerMin: z.record(str, num),
  globalNetPerMin: z.record(str, num),
  bases: z.array(
    z.object({
      baseId: str,
      baseName: str,
      trace: z
        .object({
          samples: z.array(z.object({ atMs: num, statuses: z.record(str, str), blockedLines: z.array(str) })),
        })
        .nullish(),
      powerLoadKw: num,
      blockedCount: num,
      diagnosis: z.object({ issues }),
    }),
  ),
})
export class GetWorkspaceDefaultsMessage {
  send() {
    return request('GetWorkspaceDefaultsMessage', z.object({ workspace }))
  }
}
export class DiagnoseWorkspaceMessage {
  constructor(
    readonly workspace: Workspace,
    readonly revision: number,
  ) {}
  send() {
    return request('DiagnoseWorkspaceMessage', diagnosis, {
      workspace: this.workspace,
      revision: this.revision,
    })
  }
}
export class SimulateWorkspaceMessage {
  constructor(
    readonly workspace: Workspace,
    readonly seconds: number,
    readonly revision: number,
  ) {}
  send() {
    return request('SimulateWorkspaceMessage', result, {
      workspace: this.workspace,
      revision: this.revision,
      options: { seconds: this.seconds, order: 'VerifyBoth', changes: [] },
    })
  }
}
