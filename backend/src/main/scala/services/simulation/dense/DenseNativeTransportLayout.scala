package services.simulation.dense

import cats.syntax.all.*

/**
 * 固定版 MIT 上游 compileFactorioDenseTopologyLayout 的纯 Scala 移植。
 *
 * compile 返回能够直接交给 DenseTransportInput 消费者的 route.0 输入。
 * prepare 返回独立的静态索引和声明，即使后续运行规则尚未接入也可使用。
 *
 * 设备周期、专用物流类别及条件入仓组由固定版静态目录提供。
 * 全部计算使用不可变集合，不进行文件、网络或其他 IO。
 */
final case class DenseNativeTransportLayout(
    input: DenseTransportInput,
    plan: DenseNativeTransportPlan
):
  def names: DenseNativeTransportNames =
    plan.names

  def slotConfigs: Vector[DenseNativeSlotConfig] =
    plan.slots.configs

  def slotConfig(slotViewId: String): Option[DenseNativeSlotConfig] =
    names.slotIndexById.get(slotViewId).map(slotConfigs.apply)

  def storageIndex(slotViewId: String): Option[Int] =
    names.slotIndexById.get(slotViewId).map(input.slotStorage.apply)

  def storageName(slotViewId: String): Option[String] =
    storageIndex(slotViewId).map(names.slotIds.apply)

  def storageViews(storageIndex: Int): Vector[String] =
    plan.slots.storageSlotViews
      .lift(storageIndex)
      .getOrElse(Vector.empty)
      .map(names.slotIds.apply)

  def physicalEdgeIndexes(physicalConnectionId: String): Vector[Int] =
    names.physicalIndexById
      .get(physicalConnectionId)
      .map(plan.routing.edgeIndexesByPhysical.apply)
      .getOrElse(Vector.empty)

  def routingPortIds(cursorKey: String): Vector[String] =
    names.routingGroupIndexByKey
      .get(cursorKey)
      .map(plan.routing.groups.apply)
      .map(_.portIds)
      .getOrElse(Vector.empty)

object DenseNativeTransportLayout:

  val ProtocolVersion: Int = 3
  val IndexNone: Int = -1

  def compile(
      topology: DenseTopology,
      runtime: DenseRuntimeNodeTopology,
      itemDomainFlags: Map[String, Int],
      devicePeriods: Map[String, Int],
      warehouseSinkDefinitionIds: Set[String],
      strictLogisticsDefinitionIds: Set[String]
  ): Either[String, DenseNativeTransportLayout] =
    prepare(
      topology,
      runtime,
      itemDomainFlags,
      devicePeriods,
      warehouseSinkDefinitionIds,
      strictLogisticsDefinitionIds
    ).flatMap { plan =>
      plan.route0.map(input => DenseNativeTransportLayout(input, plan))
    }

  /**
   * 允许独立接入固定版上游其余静态编译规则。
   * bindings 不接受 tick、库存、预留量或运行游标。
   */
  def compileWithBindings(
      topology: DenseTopology,
      runtime: DenseRuntimeNodeTopology,
      itemDomainFlags: Map[String, Int],
      devicePeriods: Map[String, Int],
      warehouseSinkDefinitionIds: Set[String],
      strictLogisticsDefinitionIds: Set[String],
      bindings: DenseNativeRoute0Bindings
  ): Either[String, DenseNativeTransportLayout] =
    prepare(
      topology,
      runtime,
      itemDomainFlags,
      devicePeriods,
      warehouseSinkDefinitionIds,
      strictLogisticsDefinitionIds
    ).flatMap { plan =>
      plan.route0With(bindings)
        .map(input => DenseNativeTransportLayout(input, plan))
    }

  def prepare(
      topology: DenseTopology,
      runtime: DenseRuntimeNodeTopology,
      itemDomainFlags: Map[String, Int],
      devicePeriods: Map[String, Int],
      warehouseSinkDefinitionIds: Set[String],
      strictLogisticsDefinitionIds: Set[String],
      conditionalSinkGroups: Map[String, Set[String]] = Map.empty
  ): Either[String, DenseNativeTransportPlan] =

    for
      _ <- validateIdentity(topology, runtime)
      deviceIndex <- DenseNativeChecks.index(
        runtime.deviceOrder,
        "device"
      )
      nodeIndex <- DenseNativeChecks.index(
        runtime.nodeOrder,
        "node"
      )
      slotIndex <- DenseNativeChecks.index(
        runtime.slotOrder,
        "slot view"
      )
      edgeIndex <- DenseNativeChecks.index(
        runtime.edgeOrder,
        "edge"
      )
      physicalIndex <- DenseNativeChecks.index(
        runtime.physicalConnectionOrder,
        "physical connection"
      )
      portIndex <- DenseNativeChecks.index(
        topology.portOrder,
        "port"
      )
      _ <- DenseNativeChecks.index(
        topology.slotOrder,
        "compiled slot"
      )
      _ <- DenseNativeChecks.coverage(
        runtime.deviceOrder,
        topology.devices.keySet,
        "device"
      )
      _ <- DenseNativeChecks.coverage(
        runtime.nodeOrder,
        runtime.nodes.keySet,
        "node"
      )
      _ <- DenseNativeChecks.coverage(
        runtime.slotOrder,
        runtime.slots.keySet,
        "slot view"
      )
      _ <- DenseNativeChecks.coverage(
        runtime.edgeOrder,
        runtime.transferEdges.keySet,
        "edge"
      )
      _ <- DenseNativeChecks.coverage(
        topology.portOrder,
        topology.ports.keySet,
        "port"
      )
      _ <- DenseNativeChecks.coverage(
        topology.slotOrder,
        topology.slots.keySet,
        "compiled slot"
      )
      _ <- validateRecords(topology, runtime)
      _ <- validatePeriods(devicePeriods)
      itemIds = itemDomainFlags.keysIterator.toVector.sorted
      itemIndex <- DenseNativeChecks.index(itemIds, "item")
      itemDomains <- itemIds.traverse { id =>
        val flags = itemDomainFlags(id)
        Either.cond(
          flags >= 0 && flags <= 255,
          flags,
          s"""Item "$id" has domain flags outside Uint8 range: $flags."""
        )
      }
      devices = runtime.deviceOrder.map { id =>
        val device = topology.devices(id)
        DenseNativeDeviceConfig(
          id = id,
          definitionId = device.definitionId,
          period = devicePeriods.get(id),
          warehouseSink = warehouseSinkDefinitionIds.contains(device.definitionId),
          strictLogistics = strictLogisticsDefinitionIds.contains(device.definitionId)
        )
      }
      orderedNodes = runtime.nodeOrder.map(runtime.nodes.apply)
      deviceNodeIndexes <- compileDeviceNodes(runtime, nodeIndex)
      nodeDeviceIndexes <- orderedNodes.traverse { node =>
        DenseNativeChecks.resolve(
          deviceIndex,
          node.deviceId,
          s"""device of node "${node.id}""""
        )
      }
      nodeSlotIndexes <- compileNodeSlots(runtime, slotIndex)
      slotNodeIndexes <- runtime.slotOrder.traverse { id =>
        DenseNativeChecks.resolve(
          nodeIndex,
          runtime.slots(id).nodeId,
          s"""node of slot "$id""""
        )
      }
      slots <- DenseNativeStorageCompiler.compile(topology, runtime, slotIndex, itemIndex)
      nodes = orderedNodes.indices.toVector.map { i =>
        val node = orderedNodes(i)
        val device = devices(nodeDeviceIndexes(i))
        val group = node.sourceStorageSlotGroupId
        val unlinkedSink =
          conditionalSinkGroups.get(device.definitionId).exists(_.contains(group)) &&
            !slots.documentLinkedStorageGroups.contains(device.id -> group)
        DenseNode(
          slots = nodeSlotIndexes(i),
          warehouseSink = node.isInputView && (device.warehouseSink || unlinkedSink)
        )
      }
      routing <- DenseNativeRoutingCompiler.compile(
        topology,
        runtime,
        nodeIndex,
        edgeIndex,
        physicalIndex,
        portIndex,
        itemIndex
      )
      cursorKeys = routing.groups.map(_.key)
      _ <- DenseNativeChecks.index(cursorKeys, "routing cursor")
      names = DenseNativeTransportNames(
        deviceIds = runtime.deviceOrder,
        nodeIds = runtime.nodeOrder,
        slotIds = runtime.slotOrder,
        edgeIds = runtime.edgeOrder,
        itemIds = itemIds,
        physicalConnectionIds = runtime.physicalConnectionOrder,
        routingCursorKeys = cursorKeys,
        capacityGroupIds = slots.capacityGroupIds
      )
    yield DenseNativeTransportPlan(
      schemaVersion = topology.schemaVersion,
      blueprintId = topology.blueprintId,
      baseId = topology.baseId,
      names = names,
      devices = devices,
      deviceNodeIndexes = deviceNodeIndexes,
      nodeDeviceIndexes = nodeDeviceIndexes,
      slotNodeIndexes = slotNodeIndexes,
      nodes = nodes,
      slots = slots,
      itemDomains = itemDomains,
      routing = routing,
      topology = topology
    )

  private def validateIdentity(
      topology: DenseTopology,
      runtime: DenseRuntimeNodeTopology
  ): Either[String, Unit] =
    for
      _ <- DenseNativeChecks.ensure(
        topology.schemaVersion == runtime.schemaVersion,
        s"Topology schema ${topology.schemaVersion} differs from runtime schema ${runtime.schemaVersion}."
      )
      _ <- DenseNativeChecks.ensure(
        topology.blueprintId == runtime.blueprintId,
        "Topology and runtime reference different blueprints."
      )
      _ <- DenseNativeChecks.ensure(
        topology.baseId == runtime.baseId,
        "Topology and runtime reference different bases."
      )
      _ <- DenseNativeChecks.ensure(
        topology.deviceOrder == runtime.deviceOrder,
        "Topology and runtime have different device orders."
      )
    yield ()

  private def validatePeriods(
      periods: Map[String, Int]
  ): Either[String, Unit] =
    periods.keysIterator.toVector.sorted.traverse_ { id =>
      DenseNativeChecks.ensure(
        periods(id) > 0,
        s"""Device "$id" has a non-positive period ${periods(id)}."""
      )
    }

  private def validateRecords(
      topology: DenseTopology,
      runtime: DenseRuntimeNodeTopology
  ): Either[String, Unit] =
    for
      _ <- topology.portOrder.traverse_ { id =>
        val port = topology.ports(id)
        for
          _ <- DenseNativeChecks.ensure(
            port.id == id,
            s"""Port record "$id" contains id "${port.id}"."""
          )
          _ <- DenseNativeChecks.ensure(
            topology.devices.contains(port.deviceId),
            s"""Port "$id" references missing device "${port.deviceId}"."""
          )
        yield ()
      }
      _ <- topology.slotOrder.traverse_ { id =>
        val slot = topology.slots(id)
        for
          _ <- DenseNativeChecks.ensure(
            slot.id == id,
            s"""Compiled slot record "$id" contains id "${slot.id}"."""
          )
          _ <- DenseNativeChecks.ensure(
            topology.devices.contains(slot.deviceId) || {
              val virtualGroup = slot.deviceId match
                case DenseVirtualWarehouse.DeviceId =>
                  Some(DenseVirtualWarehouse.StorageGroupId)
                case DenseRebuildingDepot.DeviceId =>
                  Some(DenseRebuildingDepot.StorageGroupId)
                case _ =>
                  None

              virtualGroup.exists { definitionId =>
                val groupId = DenseIds.storageGroup(slot.deviceId, definitionId)
                slot.storageSlotGroupDefinitionId == definitionId &&
                  slot.storageSlotGroupId == groupId &&
                  id == DenseIds.slot(slot.deviceId, definitionId, slot.slotDefinitionId) &&
                  topology.storageSlotGroups.get(groupId).exists { group =>
                    group.id == groupId &&
                      group.deviceId == slot.deviceId &&
                      group.definitionId == definitionId &&
                      group.synthetic &&
                      group.slotIds.contains(id)
                  }
              }
            },
            s"""Compiled slot "$id" references missing device "${slot.deviceId}"."""
          )
          _ <- DenseNativeChecks.ensure(
            topology.slots.contains(slot.canonicalSlotId),
            s"""Compiled slot "$id" has missing canonical slot "${slot.canonicalSlotId}"."""
          )
          _ <- topology.slotAliases.get(id).traverse_ { target =>
            DenseNativeChecks.ensure(
              target == slot.canonicalSlotId,
              s"""Compiled slot "$id" disagrees with slotAliases."""
            )
          }
        yield ()
      }
      _ <- runtime.nodeOrder.traverse_ { id =>
        val node = runtime.nodes(id)
        for
          _ <- DenseNativeChecks.ensure(
            node.id == id,
            s"""Node record "$id" contains id "${node.id}"."""
          )
          _ <- DenseNativeChecks.ensure(
            topology.devices.contains(node.deviceId),
            s"""Node "$id" references missing device "${node.deviceId}"."""
          )
          _ <- DenseNativeChecks.ensure(
            node.isInputView || node.isOutputView,
            s"""Node "$id" has unsupported viewRole "${node.viewRole}"."""
          )
        yield ()
      }
      _ <- runtime.slotOrder.traverse_ { id =>
        val slot = runtime.slots(id)
        for
          _ <- DenseNativeChecks.ensure(
            slot.id == id,
            s"""Slot view record "$id" contains id "${slot.id}"."""
          )
          _ <- DenseNativeChecks.ensure(
            runtime.nodes.contains(slot.nodeId),
            s"""Slot view "$id" references missing node "${slot.nodeId}"."""
          )
          _ <- DenseNativeChecks.ensure(
            runtime.nodes(slot.nodeId).storageSlotGroupId ==
              slot.storageSlotGroupId,
            s"""Slot view "$id" belongs to a different storage group than its node."""
          )
        yield ()
      }
      _ <- runtime.edgeOrder.traverse_ { id =>
        DenseNativeChecks.ensure(
          runtime.transferEdges(id).id == id,
          s"""Edge record "$id" contains a different id."""
        )
      }
    yield ()

  private def compileDeviceNodes(
      runtime: DenseRuntimeNodeTopology,
      nodeIndex: Map[String, Int]
  ): Either[String, Vector[Vector[Int]]] =
    for
      _ <- runtime.nodeIdsByDeviceId.keysIterator.toVector.sorted
        .traverse_ { id =>
          DenseNativeChecks.ensure(
            runtime.deviceOrder.contains(id),
            s"""Node binding references unknown device "$id"."""
          )
        }
      indexes <- runtime.deviceOrder.traverse { deviceId =>
        val ids = runtime.nodeIdsByDeviceId.getOrElse(
          deviceId,
          Vector.empty
        )
        ids.traverse { id =>
          for
            index <- DenseNativeChecks.resolve(nodeIndex, id, "device node")
            _ <- DenseNativeChecks.ensure(
              runtime.nodes(id).deviceId == deviceId,
              s"""Node "$id" is bound to the wrong device "$deviceId"."""
            )
          yield index
        }
      }
      _ <- DenseNativeChecks.partition(
        indexes.flatten,
        runtime.nodeOrder,
        "device node"
      )
    yield indexes

  private def compileNodeSlots(
      runtime: DenseRuntimeNodeTopology,
      slotIndex: Map[String, Int]
  ): Either[String, Vector[Vector[Int]]] =
    for
      indexes <- runtime.nodeOrder.traverse { nodeId =>
        runtime.nodes(nodeId).slotIds.traverse { slotId =>
          for
            index <- DenseNativeChecks.resolve(
              slotIndex,
              slotId,
              s"""slot of node "$nodeId""""
            )
            _ <- DenseNativeChecks.ensure(
              runtime.slots(slotId).nodeId == nodeId,
              s"""Slot "$slotId" is listed under the wrong node "$nodeId"."""
            )
          yield index
        }
      }
      _ <- DenseNativeChecks.partition(
        indexes.flatten,
        runtime.slotOrder,
        "node slot"
      )
    yield indexes

/** 所有 ID 向量的下标均为相应的 dense 索引。 */
final case class DenseNativeTransportNames(
    deviceIds: Vector[String],
    nodeIds: Vector[String],
    slotIds: Vector[String],
    edgeIds: Vector[String],
    itemIds: Vector[String],
    physicalConnectionIds: Vector[String],
    routingCursorKeys: Vector[String],
    capacityGroupIds: Vector[String]
):
  val protocolVersion: Int =
    DenseNativeTransportLayout.ProtocolVersion

  val deviceIndexById: Map[String, Int] =
    deviceIds.zipWithIndex.toMap

  val nodeIndexById: Map[String, Int] =
    nodeIds.zipWithIndex.toMap

  val slotIndexById: Map[String, Int] =
    slotIds.zipWithIndex.toMap

  val edgeIndexById: Map[String, Int] =
    edgeIds.zipWithIndex.toMap

  val itemIndexById: Map[String, Int] =
    itemIds.zipWithIndex.toMap

  val physicalIndexById: Map[String, Int] =
    physicalConnectionIds.zipWithIndex.toMap

  val routingGroupIndexByKey: Map[String, Int] =
    routingCursorKeys.zipWithIndex.toMap

  val capacityGroupIndexById: Map[String, Int] =
    capacityGroupIds.zipWithIndex.toMap

final case class DenseNativeDeviceConfig(
    id: String,
    definitionId: String,
    period: Option[Int],
    warehouseSink: Boolean,
    strictLogistics: Boolean
)

private[dense] object DenseNativeChecks:

  def ensure(
      condition: Boolean,
      message: => String
  ): Either[String, Unit] =
    Either.cond(condition, (), message)

  def index(
      ids: Vector[String],
      kind: String
  ): Either[String, Map[String, Int]] =
    ids.zipWithIndex.foldLeft[Either[String, Map[String, Int]]](
      Right(Map.empty)
    ) { case (result, (id, position)) =>
      result.flatMap { indexes =>
        if id.isEmpty then
          Left(s"Dense topology contains an empty $kind id at $position.")
        else if indexes.contains(id) then
          Left(s"""Dense topology contains duplicate $kind id "$id".""")
        else
          Right(indexes.updated(id, position))
      }
    }

  def resolve(
      indexes: Map[String, Int],
      id: String,
      kind: String
  ): Either[String, Int] =
    indexes.get(id).toRight(
      s"""Dense topology cannot resolve $kind id "$id"."""
    )

  def coverage(
      orderedIds: Vector[String],
      recordIds: Set[String],
      kind: String
  ): Either[String, Unit] =
    val ordered = orderedIds.toSet
    orderedIds.find(id => !recordIds.contains(id)) match
      case Some(id) =>
        Left(s"""Dense topology ordering references missing $kind "$id".""")
      case None =>
        (recordIds -- ordered).toVector.sorted.headOption match
          case Some(id) =>
            Left(s"""Dense topology has unordered $kind "$id".""")
          case None =>
            Right(())

  def partition(
      indexes: Vector[Int],
      ids: Vector[String],
      kind: String
  ): Either[String, Unit] =
    val counts = indexes.groupMapReduce(identity)(_ => 1)(_ + _)
    indexes.find(i => i < 0 || i >= ids.size) match
      case Some(i) =>
        Left(s"Dense $kind index $i is out of bounds.")
      case None =>
        ids.indices.find(i => counts.getOrElse(i, 0) != 1) match
          case Some(i) =>
            val count = counts.getOrElse(i, 0)
            Left(
              s"""Dense $kind "${ids(i)}" has $count owners, expected exactly one."""
            )
          case None =>
            Right(())

  def reverse(
      values: Vector[Int],
      size: Int
  ): Vector[Vector[Int]] =
    val grouped = values.indices.toVector.groupMap(values.apply)(identity)
    Vector.tabulate(size)(i => grouped.getOrElse(i, Vector.empty))

  def offsets(
      groups: Vector[Vector[Int]]
  ): Vector[Int] =
    groups.scanLeft(0)((offset, group) => offset + group.size)

  def nonNegativeInt(
      value: Long,
      label: String
  ): Either[String, Int] =
    Either.cond(
      value >= 0L && value <= Int.MaxValue.toLong,
      value.toInt,
      s"$label cannot be represented as a non-negative Int: $value."
    )

