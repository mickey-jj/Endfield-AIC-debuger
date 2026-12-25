import type { FactorioDenseSimulationKernel as Kernel } from "@/simulation/factorio-dense/factorio-dense-simulation-kernel";
type DenseInternals = Record<string,any>;

const layouts = new WeakMap<Kernel, ReturnType<typeof describeTopology>>();
const describeTopology = (kernel: Kernel & DenseInternals) => {
  const layout = kernel.layout;
  const groupPorts = Array.from(layout.dictionary.routingCursorKeys, (_, idx) =>
    Array.from(layout.routingGroupConnectedFlags.slice(layout.routingGroupPortOffsets[idx],layout.routingGroupPortOffsets[idx+1]), Boolean));
  const nodes = layout.dictionary.nodeIds.map((_, idx) => ({
    slots: Array.from(layout.nodeSlotIndexes.slice(layout.nodeSlotOffsets[idx],layout.nodeSlotOffsets[idx+1])),
    warehouseSink: Boolean(layout.nodeWarehouseSinkFlags[idx])
  }));
  const edges = layout.dictionary.edgeIds.map((id, idx) => {
    const sourceNode = layout.edgeSourceNodeIndexes[idx];
    const targetNode = layout.edgeTargetNodeIndexes[idx];
    const sourcePeriod = kernel.deviceTransportPeriods[layout.nodeDeviceIndexes[sourceNode]] || 1;
    const targetPeriod = kernel.deviceTransportPeriods[layout.nodeDeviceIndexes[targetNode]] || 1;
    const gcd = (left: number,right: number): number => right === 0 ? left : gcd(right,left % right);
    const targetGroup = layout.edgeTargetRoutingGroupIndexes[idx];
    return {
      id,sourceNode,targetNode,physical:kernel.edgePhysicalConnectionIndexes[idx],
      sourceGroup:layout.edgeSourceRoutingGroupIndexes[idx],
      sourcePort:layout.edgeSourceRoutingPortIndexes[idx],
      targetGroup,targetPort:layout.edgeTargetRoutingPortIndexes[idx],
      priority:kernel.inputRoutingPriorityByEdgeIndex[idx],
      higherPhysical:Array.from(kernel.higherPriorityPhysicalIndexesByEdgeIndex[idx]),
      inputCompetitors:Array.from(kernel.inputRoutingEdgeIndexesByGroupIndex.get(targetGroup) ?? []),
      period:sourcePeriod * targetPeriod / gcd(sourcePeriod,targetPeriod),
      acceptKind:layout.edgeAcceptKinds[idx],acceptValue:layout.edgeAcceptValues[idx],
      excluded:Array.from(layout.edgeExcludedItemIndexes.slice(layout.edgeExcludedItemOffsets[idx],layout.edgeExcludedItemOffsets[idx+1]))
    };
  });
  const n = layout.dictionary.slotIds.length;
  const slotCapacities = Array.from({length:n}, (_, idx) => {
    const capacity = kernel.resolveSlotCapacity(idx,layout.slotStorageIndexes[idx]);
    return Number.isFinite(capacity) ? Math.min(capacity,2147483647) : 2147483647;
  });
  const capacityGroupStorage = Array.from(layout.capacityGroupLimits, (_, idx) =>
    Array.from(layout.capacityGroupSlotIndexes.slice(layout.capacityGroupSlotOffsets[idx],layout.capacityGroupSlotOffsets[idx+1])));
  const capacityGroupLimits = Array.from(layout.capacityGroupLimits);
  const components = layout.dictionary.componentIds.map((_, idx) =>
    Array.from(layout.componentSlotIndexes.slice(layout.componentSlotOffsets[idx],layout.componentSlotOffsets[idx+1])));
  const slotCapacityGroups = Array.from(layout.slotCapacityGroupIndexes);
  const admission = kernel.admission;
  const admissionRules = Array.from(admission.deviceIndexes as Uint32Array,(device, index) => {
    const nodesForDevice = layout.deviceNodeIndexes.slice(layout.deviceNodeOffsets[device],layout.deviceNodeOffsets[device+1]);
    const storageIndexes = Array.from(new Set(Array.from(nodesForDevice).flatMap(node =>
      nodes[node].slots.map(slot => layout.slotStorageIndexes[slot]))));
    return {device,storageIndexes,item:admission.itemIndexes[index],limit:admission.limits[index],
      perWindowLimit:admission.perWindowLimits[index],windowSeconds:admission.windowSecondsByPortIndex[index],
      directDeposit:admission.directDepositFlags[index]===1};
  });
  return {
    admissionRules,admissionTargets:Array.from(admission.edgeTargetIndexes),
    admissionSources:Array.from(admission.edgeSourceIndexes),edges,groupPorts,nodes,
    slotStorage:Array.from(layout.slotStorageIndexes),slotLocks:Array.from(layout.slotLockItemIndexes),
    slotDomains:Array.from(layout.slotDomainFlags),itemDomains:Array.from(layout.itemDomainFlags),slotCapacityGroups,
    capacityGroupStorage,capacityGroupLimits,warehouseSlots:Array.from(kernel.warehouseSlotIndexesByItemIndex),
    components,storageComponent:Array.from(layout.slotTransportComponentIndexes),slotCapacities
  };
};

export const inputForTransport = (kernel: Kernel & DenseInternals) => {
  const topology = layouts.get(kernel) ?? describeTopology(kernel);
  layouts.set(kernel,topology);
  const state = kernel.state;
  const admission = kernel.admission;
  const admissionCounters = topology.admissionRules.map((_,index) => ({
    count:admission.counts[index],windowCount:admission.windowCounts[index],windowStart:admission.windowStartTicks[index],
    pastWindowCounts:[...admission.pastWindowCounts[index]],movedTicks:[...admission.moveTicks[index]]
  }));
  const slotIgnoreStock = topology.slotStorage.map((_,idx) => state.resolveEffectiveIgnoreStock(idx));
  return {
    ...topology, admissionCounters, slotIgnoreStock, tick:kernel.tickNumber - 1,storage:copyStorage(kernel),
    cursors:Array.from(state.routingCursors), componentItems:Array.from(state.componentItemIndexes)
  };
};

type TransportInput = ReturnType<typeof inputFor>;

export function copyStorage(kernel: Kernel) {
  return Array.from(kernel.state.slotCounts, (count, idx) => ({
    item:kernel.state.slotItemIndexes[idx],count,reserved:kernel.state.slotReserved[idx]
  }));
}

