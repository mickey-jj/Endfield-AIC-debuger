package services.simulation.dense

import io.circe.{Decoder, Encoder}

/** 单个物理 tick 开始时的独立运输阶段快照。
  *
  * edges 按上游 topology edgeOrder 排列，向量下标即原始边索引。
  * groupPorts 保存各路由组的局部端口连接标志。
  * slotStorage 将槽位视图映射到实际储藏索引。
  * slotCapacityGroups 和 storageComponent 按实际储藏索引读取。
  * capacityGroupStorage 和 components 的成员均为实际储藏索引。
  * slotIgnoreStock 由调用方提供各槽位视图已经解析的有效标志。
  * slotCapacities 按槽位视图索引读取，仅用于未加入共享容量组的储藏。
  * 未提供 slotCapacities 时保留原有容量判断行为。
  */
final case class DenseTransportInput(
    tick: Int,
    edges: Vector[DenseEdge],
    groupPorts: Vector[Vector[Boolean]],
    nodes: Vector[DenseNode],
    storage: Vector[DenseStorage],
    slotStorage: Vector[Int],
    slotLocks: Vector[Int],
    slotDomains: Vector[Int],
    itemDomains: Vector[Int],
    slotCapacityGroups: Vector[Int],
    capacityGroupStorage: Vector[Vector[Int]],
    capacityGroupLimits: Vector[Int],
    warehouseSlots: Vector[Int],
    cursors: Vector[Int],
    components: Vector[Vector[Int]],
    storageComponent: Vector[Int],
    componentItems: Vector[Int],
    slotIgnoreStock: Vector[Boolean],
    slotCapacities: Option[Vector[Long]] = None
)

object DenseTransportInput:
  given Decoder[DenseTransportInput] =
    Decoder.forProduct19(
      "tick",
      "edges",
      "groupPorts",
      "nodes",
      "storage",
      "slotStorage",
      "slotLocks",
      "slotDomains",
      "itemDomains",
      "slotCapacityGroups",
      "capacityGroupStorage",
      "capacityGroupLimits",
      "warehouseSlots",
      "cursors",
      "components",
      "storageComponent",
      "componentItems",
      "slotIgnoreStock",
      "slotCapacities"
    )(DenseTransportInput.apply)

  given Encoder.AsObject[DenseTransportInput] =
    Encoder.forProduct19(
      "tick",
      "edges",
      "groupPorts",
      "nodes",
      "storage",
      "slotStorage",
      "slotLocks",
      "slotDomains",
      "itemDomains",
      "slotCapacityGroups",
      "capacityGroupStorage",
      "capacityGroupLimits",
      "warehouseSlots",
      "cursors",
      "components",
      "storageComponent",
      "componentItems",
      "slotIgnoreStock",
      "slotCapacities"
    )((in: DenseTransportInput) =>
      (
        in.tick,
        in.edges,
        in.groupPorts,
        in.nodes,
        in.storage,
        in.slotStorage,
        in.slotLocks,
        in.slotDomains,
        in.itemDomains,
        in.slotCapacityGroups,
        in.capacityGroupStorage,
        in.capacityGroupLimits,
        in.warehouseSlots,
        in.cursors,
        in.components,
        in.storageComponent,
        in.componentItems,
        in.slotIgnoreStock,
        in.slotCapacities
      )
    )
