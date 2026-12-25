// SDK boundary only. All topology, tick and recipe semantics come from IndustrialPlanner (MIT).
import { readFileSync, writeFileSync } from "node:fs"
import { pathToFileURL } from "node:url"
import { createHash } from "node:crypto"
import { createRegistryContract } from "@/registry"
import { createSimulationHost } from "@/simulation/simulation-host"
import { readSimulationSnapshot } from "@/simulation/testkit"
import { createWorldDocumentFromBlueprint } from "@/tests/simulation/blueprint-test-helpers"
import { createHeadlessWorkspace } from "@/tests/simulation/blueprint-runner"
import { normalizeBlueprintDocument } from "@/shared/blueprints/blueprint-document-codec"
import type { BlueprintSimulationTickReport as Frame } from "@/tests/simulation/blueprint-runner"

export const registry = createRegistryContract()
export const commit = "46b0491749740b232f9bc352a1990c6135a6c1b1"
export function digest(frame: Frame, ids: string[]) {
  return createHash("sha256").update(JSON.stringify([
    frame.tickNumber, frame.status, frame.totalPowerDemand, frame.transfers, frame.diagnostics,
    frame.warehouseStats && [frame.warehouseStats.statsWindowReady, frame.warehouseStats.items],
    ids.map(id => {
      const d = frame.devices[id]
      if (!d) throw Error("缺少设备状态 " + id)
      return [id, d.slotItems, d.channelRecipes, d.deviceState, d.cultivation, d.admissionCounters ?? {}, d.powerStatus]
    })
  ])).digest("hex")
}

export async function simulate(request: {blueprint: unknown, seconds: number, revision: number}, inspect?: (frame:Frame)=>void) {
  const bp = normalizeBlueprintDocument(request.blueprint)
  if (!bp || !bp.entityOrder.length || !Number.isInteger(request.seconds) || request.seconds < 1 || request.seconds > 86400)
    throw Error("无效蓝图或运行时间")
  const workspace = createHeadlessWorkspace(createWorldDocumentFromBlueprint(bp), registry)
  const host = createSimulationHost(workspace, { engineKind: "factorio-dense", workerMode: "runtime" })
  try {
    const start = await host.internalActions.refreshFromCurrentDocument()
    const topology = host.topology.getSnapshot()
    if (start.status !== "started" || !topology) throw Error(start.error ?? "拓扑编译失败")
    const ids = Array.from(new Set([...bp.entityOrder, ...topology.ordering.deviceOrder
      .map(key => topology.devices[key]?.sourceEntityId).filter((id): id is string => !!id)])).sort()
    const hashes: string[] = []
    const issues = [...topology.diagnostics]
    let transfers = 0, tick = 0, runtimeIssues = 0
    for (;;) {
      const status = await host.internalActions.syncToTick(tick)
      const s = readSimulationSnapshot(host)
      if (status.status !== "ready" || !s || s.tickNumber !== tick) throw Error("无法读取时刻 " + tick)
      const devices = Object.create(null)
      for (const id of ids) devices[id] = host.queries.getDeviceRuntimeStatus(id)
      const frame = { tickNumber: tick, elapsedSimulationSeconds: tick/s.standardTickRate, devices,
        status: s.status, totalPowerDemand: s.totalPowerDemand, transfers: s.transfers, transferCount: s.transfers.length,
        diagnostics: s.diagnostics, diagnosticCount: s.diagnostics.length, warehouseStats: s.warehouseStats }
      inspect?.(frame)
      hashes.push(digest(frame, ids))
      transfers += frame.transferCount
      runtimeIssues += s.diagnostics.length
      if (issues.length < 50) issues.push(...s.diagnostics.slice(0,50-issues.length))
      if (frame.elapsedSimulationSeconds >= request.seconds) return {
        revision:request.revision, commit, engine:"factorio-dense", hashes, transfers, frame, issues,
        runtimeIssues, topologyIssues:topology.diagnostics.length, standardTickRate:s.standardTickRate,
        runtimeCount:ids.length, entityCount:bp.entityOrder.length, documentHash:topology.documentHash
      }
      const step = tick === 0 ? 1 : s.standardTickRate / s.tickRate
      if (!Number.isSafeInteger(step) || step < 1) throw Error("无效时间间隔")
      tick += step
    }
  } finally { host.dispose() }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , input, output] = process.argv
  const result = await simulate(JSON.parse(readFileSync(input, "utf8"))).catch(e => ({message: String(e.message ?? e)}))
  writeFileSync(output, JSON.stringify(result))
}
