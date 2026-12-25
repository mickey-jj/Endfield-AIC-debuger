package services.simulation.dense

import cats.syntax.all.*

/** higherPhysical 使用物理连接 ID，inputCompetitors 使用边索引。 */
final case class DenseNativeEdgePolicy(
    priority: Int,
    period: Int,
    higherPhysicalConnectionIds: Vector[String],
    inputCompetitors: Option[Vector[Int]] = None
)

/**
 * 供后续 compileSlot 和边竞争规则接入的纯静态参数。
 *
 * slotDomainsByViewId 使用最终槽位视图 ID。
 * edgePoliciesById 使用 runtime.edgeOrder 中的原始边 ID。
 *
 * 不包含库存、组件运行物品、游标、预留量或此前运行结果。
 */
final case class DenseNativeRoute0Bindings(
    slotDomainsByViewId: Map[String, Int] = Map.empty,
    edgePoliciesById: Map[String, DenseNativeEdgePolicy] = Map.empty
)

object DenseNativeRoute0Bindings:
  val empty: DenseNativeRoute0Bindings =
    DenseNativeRoute0Bindings()

final case class DenseNativeTransportPlan(
    schemaVersion: Int,
    blueprintId: String,
    baseId: String,
    names: DenseNativeTransportNames,
    devices: Vector[DenseNativeDeviceConfig],
    deviceNodeIndexes: Vector[Vector[Int]],
    nodeDeviceIndexes: Vector[Int],
    slotNodeIndexes: Vector[Int],
    nodes: Vector[DenseNode],
    slots: DenseNativeStorageLayout,
    itemDomains: Vector[Int],
    routing: DenseNativeRoutingLayout,
    topology: DenseTopology
):
  val deviceNodeOffsets: Vector[Int] =
    DenseNativeChecks.offsets(deviceNodeIndexes)

  val flatDeviceNodeIndexes: Vector[Int] =
    deviceNodeIndexes.flatten

  val nodeSlotOffsets: Vector[Int] =
    DenseNativeChecks.offsets(nodes.map(_.slots))

  val nodeSlotIndexes: Vector[Int] =
    nodes.flatMap(_.slots)

  val nodeWarehouseSinkFlags: Vector[Boolean] =
    nodes.map(_.warehouseSink)

  val routingCursorKeys: Vector[String] =
    names.routingCursorKeys

  def slotConfig(slotViewId: String): Option[DenseNativeSlotConfig] =
    names.slotIndexById.get(slotViewId).flatMap(slots.configs.lift)

  def storageIndex(slotViewId: String): Option[Int] =
    names.slotIndexById.get(slotViewId).flatMap(slots.slotStorage.lift)

  def initialStorage(slotViewId: String): Option[DenseStorage] =
    storageIndex(slotViewId).flatMap(slots.storage.lift)

  def itemIndex(itemId: String): Option[Int] =
    names.itemIndexById.get(itemId)

  def itemDomain(itemId: String): Option[Int] =
    itemIndex(itemId).flatMap(itemDomains.lift)

  def physicalEdges(id: String): Vector[DenseNativeEdgePlan] =
    names.physicalIndexById.get(id)
      .flatMap(routing.edgeIndexesByPhysical.lift)
      .getOrElse(Vector.empty)
      .map(routing.edges.apply)

  def route0: Either[String, DenseTransportInput] =
    route0With(DenseNativeRoute0Bindings.empty)

  /**
   * route.0 的确定初值：
   *
   * tick 为 0。
   * 选口组游标为 0，roundRobinSeed 已体现在局部端口顺序中。
   * 库存来自槽位声明和 share-all 初始转移。
   * reserved 为 0。
   *
   */
  def route0With(
      bindings: DenseNativeRoute0Bindings
  ): Either[String, DenseTransportInput] =
    for
      _ <- validateBindings(bindings)
      policies <- DenseNativeRouteCompiler.policies(this)
      components = DenseNativeRouteCompiler.pipeStorage(this)
      componentItems <- DenseNativeRouteCompiler.initialItems(components, slots.storage)
      componentByRoot = components.zipWithIndex.flatMap { case (roots, i) =>
        roots.map(root => root -> i)
      }.toMap
      warehouseSlots = DenseNativeRouteCompiler.warehouseSlots(this)
      _ <- DenseNativeChecks.ensure(
        !nodes.exists(_.warehouseSink) || warehouseSlots.exists(_ >= 0),
        "入仓设备缺少虚拟仓库库存"
      )
      _ <- validateInitialStorage()
      domains <- resolveSlotDomains(bindings)
      edges <- routing.edges.traverse { edge =>
        compileTransportEdge(edge, bindings.edgePoliciesById.getOrElse(edge.id, policies(edge.id)))
      }
      input = DenseTransportInput(
        tick = 0,
        edges = edges,
        groupPorts = routing.groupPorts,
        nodes = nodes,
        storage = slots.storage,
        slotStorage = slots.slotStorage,
        slotLocks = slots.slotLocks,
        slotDomains = domains,
        itemDomains = itemDomains,
        slotCapacityGroups = slots.slotCapacityGroups,
        capacityGroupStorage = slots.capacityGroupStorage,
        capacityGroupLimits = slots.capacityGroupLimits,
        warehouseSlots = warehouseSlots,
        cursors = Vector.fill(routing.groups.size)(0),
        components = components,
        storageComponent = slots.storage.indices.toVector.map(i => componentByRoot.getOrElse(i, -1)),
        componentItems = componentItems,
        slotIgnoreStock = slots.slotIgnoreStock,
        slotCapacities = Some(slots.slotCapacities)
      )
      _ <- DenseNativeTransportValidation.validate(input, names)
    yield input

  private def validateBindings(
      bindings: DenseNativeRoute0Bindings
  ): Either[String, Unit] =
    for
      _ <- bindings.slotDomainsByViewId.keysIterator.toVector.sorted
        .traverse_ { id =>
          DenseNativeChecks.ensure(
            names.slotIndexById.contains(id),
            s"""Resolved slot domain references unknown slot view "$id"."""
          )
        }
      _ <- bindings.edgePoliciesById.keysIterator.toVector.sorted
        .traverse_ { id =>
          DenseNativeChecks.ensure(
            names.edgeIndexById.contains(id),
            s"""Resolved edge policy references unknown edge "$id"."""
          )
        }
    yield ()

  /**
   * 参考代码按链接顺序转移初值。
   * 若逆序链使非根槽位残留库存，不能擅自再执行一次汇总。
   */
  private def validateInitialStorage(): Either[String, Unit] =
    slots.storage.indices.toVector.traverse_ { i =>
      val state = slots.storage(i)
      val root = slots.slotStorage(i)
      for
        _ <- DenseNativeChecks.ensure(
          root == i ||
            (state.item == -1 && state.count == 0 && state.reserved == 0),
          s"""Non-root slot "${names.slotIds(i)}" retains initial stock after ordered share-all transfers. The upstream link order is required."""
        )
        _ <- DenseNativeChecks.ensure(
          state.count >= 0 && state.reserved == 0,
          s"""Invalid route.0 inventory for slot "${names.slotIds(i)}"."""
        )
      yield ()
    }

  private def resolveSlotDomains(
      bindings: DenseNativeRoute0Bindings
  ): Either[String, Vector[Int]] =
    slots.configs.traverse { config =>
      val provided = bindings.slotDomainsByViewId.get(config.id)

      for
        _ <- DenseNativeChecks.ensure(
          config.domainOverride.forall(domain => provided.forall(_ == domain)),
          s"""Slot "${config.id}" has a domain binding inconsistent with its explicit override."""
        )
        domain <- config.domainOverride.orElse(provided).toRight(
          s"""Slot "${config.id}" has no compiled domain. Supply slotDomainsByViewId using the fixed compileSlot and inferStorageDomainFromPortGroups rules."""
        )
      yield domain
    }

  private def compileTransportEdge(
      edge: DenseNativeEdgePlan,
      policy: DenseNativeEdgePolicy
  ): Either[String, DenseEdge] =
    for
      _ <- DenseNativeChecks.ensure(
        policy.period > 0,
        s"""Edge "${edge.id}" has non-positive period ${policy.period}."""
      )
      _ <- DenseNativeChecks.index(
        policy.higherPhysicalConnectionIds,
        s"""higher-priority connection of edge "${edge.id}""""
      )
      higher <- policy.higherPhysicalConnectionIds.traverse { id =>
        for
          index <- DenseNativeChecks.resolve(
            names.physicalIndexById,
            id,
            s"""higher-priority connection of edge "${edge.id}""""
          )
          _ <- DenseNativeChecks.ensure(
            index != edge.physical,
            s"""Edge "${edge.id}" lists its own physical connection as higher priority."""
          )
        yield index
      }
    yield DenseEdge(
      id = edge.id,
      sourceNode = edge.sourceNode,
      targetNode = edge.targetNode,
      physical = edge.physical,
      sourceGroup = edge.source.groupIndex,
      sourcePort = edge.source.portIndex,
      targetGroup = edge.target.groupIndex,
      targetPort = edge.target.portIndex,
      priority = policy.priority,
      higherPhysical = higher,
      period = policy.period,
      acceptKind = edge.accept.kind,
      acceptValue = edge.accept.value,
      excluded = edge.accept.excluded,
      inputCompetitors = policy.inputCompetitors
    )
