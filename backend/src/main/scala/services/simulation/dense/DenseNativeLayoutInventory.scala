package services.simulation.dense

import cats.syntax.all.*

/**
 * 仅用于原生静态布局检查的虚拟库存展开。
 *
 * 原始物理拓扑、运行拓扑、蓝图实体和物理连接保持不变。
 * 虚拟库存不具有端口、占地、运输格或物理连接。
 *
 * 原始虚拟组的 synthetic 标记用于物理拓扑归属校验。
 * 在布局副本中必须将其作为普通多槽存储组展开，避免
 * DenseStorageViewCompiler.addSyntheticNode 只保留一个容量为 1 的槽位。
 */
private[dense] object DenseNativeLayoutInventory:

  private type Result[A] = Either[String, A]

  final case class LayoutInput(
      topology: DenseTopology,
      runtime: DenseRuntimeNodeTopology
  )

  private final case class Owner(
      deviceId: String,
      definitionId: String,
      groupDefinitionId: String,
      capacity: Long
  ):
    val groupId: String =
      DenseIds.storageGroup(deviceId, groupDefinitionId)

  private final case class Inventory(
      owner: Owner,
      group: CompiledStorageSlotGroup,
      slots: Vector[CompiledStorageSlot]
  )

  /** 固定追加顺序，不依赖 Map 遍历顺序或链接出现次数。 */
  private val owners: Vector[Owner] =
    Vector(
      Owner(
        deviceId = DenseVirtualWarehouse.DeviceId,
        definitionId = DenseVirtualWarehouse.DeviceId,
        groupDefinitionId = DenseVirtualWarehouse.StorageGroupId,
        capacity = DenseVirtualWarehouse.Capacity
      ),
      Owner(
        deviceId = DenseRebuildingDepot.DeviceId,
        definitionId = DenseRebuildingDepot.DefinitionId,
        groupDefinitionId = DenseRebuildingDepot.StorageGroupId,
        capacity = DenseRebuildingDepot.Capacity
      )
    )

  /**
   * 普通仓库还接收未显式连接的入仓口。已声明的虚拟库存按目录顺序展开。
   * 同一组被多个来源引用时，仅按静态声明顺序追加一次全部根槽位。
   */
  def augment(
      compilation: DenseBlueprintCompiler.Compilation,
      itemDomains: Map[String, Int]
  ): Result[LayoutInput] =
    val topology = compilation.physical
    val runtime = compilation.runtime

    val endpointIds = topology.slotLinks
      .flatMap(link => Vector(link.sourceSlotId, link.targetSlotId))
      .distinct

    for
      endpoints <- endpointIds.traverse { id =>
        topology.slots.get(id).toRight(
          s"""Static layout link references missing compiled slot "$id"."""
        )
      }
      requiredOwners = owners.filter { owner =>
        topology.storageSlotGroups.contains(owner.groupId) &&
          !topology.devices.contains(owner.deviceId)
      }
      _ <- endpoints.traverse_ { slot =>
        DenseNativeChecks.ensure(
          topology.devices.contains(slot.deviceId) ||
            requiredOwners.exists(_.deviceId == slot.deviceId),
          s"""Slot "${slot.id}" has unsupported inventory owner "${slot.deviceId}"."""
        )
      }
      inventories <- requiredOwners.traverse { owner =>
        readInventory(topology, runtime, owner)
      }
      result <-
        if inventories.isEmpty then
          Right(LayoutInput(topology, runtime))
        else
          compileLayoutCopy(
            topology,
            runtime,
            inventories,
            itemDomains,
            compilation.catalog.routeRules.fold(Set.empty[String])(_.infiniteItems)
          )
    yield result

  private def readInventory(
      topology: DenseTopology,
      runtime: DenseRuntimeNodeTopology,
      owner: Owner
  ): Result[Inventory] =
    val groupId = owner.groupId

    val declaredGroupIds = topology.storageSlotGroupOrder.filter { id =>
      topology.storageSlotGroups.get(id).exists(
        _.deviceId == owner.deviceId
      )
    }

    val ownedSlotIds = topology.slots.valuesIterator
      .filter(_.deviceId == owner.deviceId)
      .map(_.id)
      .toSet

    for
      _ <- DenseNativeChecks.ensure(
        !topology.devices.contains(owner.deviceId) &&
          !topology.deviceOrder.contains(owner.deviceId) &&
          !runtime.deviceOrder.contains(owner.deviceId),
        s"""Virtual inventory "${owner.deviceId}" collides with a physical device."""
      )
      _ <- DenseNativeChecks.ensure(
        declaredGroupIds == Vector(groupId) &&
          topology.storageSlotGroups.valuesIterator
            .count(_.deviceId == owner.deviceId) == 1,
        s"""Virtual inventory "${owner.deviceId}" has inconsistent storage groups."""
      )
      group <- topology.storageSlotGroups.get(groupId).toRight(
        s"""Missing virtual inventory group "$groupId"."""
      )
      _ <- DenseNativeChecks.ensure(
        group.id == groupId &&
          group.deviceId == owner.deviceId &&
          group.definitionId == owner.groupDefinitionId &&
          group.synthetic &&
          group.slotIds.nonEmpty,
        s"""Invalid virtual inventory group "$groupId"."""
      )
      _ <- DenseNativeChecks.ensure(
        group.inputPortIds.isEmpty &&
          group.outputPortIds.isEmpty &&
          !topology.ports.valuesIterator.exists { port =>
            port.deviceId == owner.deviceId ||
              port.storageSlotGroupIds.contains(groupId)
          },
        s"""Virtual inventory "$groupId" cannot own or bind physical ports."""
      )
      _ <- DenseNativeChecks.index(
        group.slotIds,
        s"""virtual inventory slot of "$groupId""""
      )
      _ <- DenseNativeChecks.coverage(
        group.slotIds,
        ownedSlotIds,
        s"""virtual inventory slot of "$groupId""""
      )
      _ <- DenseNativeChecks.ensure(
        topology.slotOrder.filter(ownedSlotIds.contains) == group.slotIds,
        s"""Virtual inventory "$groupId" has inconsistent slot declaration order."""
      )
      slots <- group.slotIds.traverse { id =>
        for
          slot <- topology.slots.get(id).toRight(
            s"""Virtual inventory "$groupId" references missing slot "$id"."""
          )
          _ <- DenseNativeChecks.ensure(
            slot.id == id &&
              slot.deviceId == owner.deviceId &&
              slot.storageSlotGroupId == groupId &&
              slot.storageSlotGroupDefinitionId == owner.groupDefinitionId &&
              slot.slotDefinitionId == slot.definition.id &&
              id == DenseIds.slot(
                owner.deviceId,
                owner.groupDefinitionId,
                slot.slotDefinitionId
              ),
            s"""Virtual inventory slot "$id" has inconsistent ownership or identity."""
          )
          _ <- DenseNativeChecks.ensure(
            slot.canonicalSlotId == id &&
              topology.slotAliases.get(id).forall(_ == id),
            s"""Virtual inventory slot "$id" is not an independent canonical root."""
          )
          _ <- DenseNativeChecks.ensure(
            slot.definition.capacity == owner.capacity,
            s"""Virtual inventory slot "$id" has capacity ${slot.definition.capacity}, expected ${owner.capacity}."""
          )
          _ <- DenseNativeChecks.ensure(
            runtime.slotViewIdsByCompiledSlotId
              .getOrElse(id, Vector.empty)
              .isEmpty,
            s"""Virtual inventory slot "$id" already has a runtime view."""
          )
        yield slot
      }
    yield Inventory(
      owner = owner,
      group = group,
      slots = slots
    )

  /**
   * CompiledSimulationDevice 的几何字段为必填值。
   * 布局副本仅复用已有设备的几何值作为未使用的结构字段，
   * 不复制其实体身份、占地、端口、路由、标签或运输属性。
   * 不调用物理拓扑编译器，也不将虚拟库存加入任何物理空间索引。
   */
  private def compileLayoutCopy(
      topology: DenseTopology,
      runtime: DenseRuntimeNodeTopology,
      inventories: Vector[Inventory],
      itemDomains: Map[String, Int],
      infiniteItems: Set[String]
  ): Result[LayoutInput] =
    for
      geometry <- topology.deviceOrder
        .flatMap(topology.devices.get)
        .headOption
        .toRight(
          "Cannot construct the static inventory layout without an existing physical geometry record."
        )
      virtualDevices = inventories.zipWithIndex.map {
        case (inventory, index) =>
          val owner = inventory.owner

          CompiledSimulationDevice(
            id = owner.deviceId,
            sourceEntityId = "",
            definitionId = owner.definitionId,
            placementOrder = topology.deviceOrder.size + index,
            position = geometry.position,
            rotation = geometry.rotation,
            footprint = geometry.footprint,
            tags = Vector.empty,
            occupiedCells = Vector.empty,
            storageSlotGroupIds = Vector(inventory.group.id),
            portIds = Vector.empty,
            routing = Map.empty,
            isTransport = false
          )
      }
      layoutGroups = inventories.map { inventory =>
        inventory.group.id -> inventory.group.copy(
          synthetic = false
        )
      }
      inventorySlots <- inventories.flatMap(_.slots).traverse { slot =>
        val itemId = slot.slotDefinitionId
        itemDomains.get(itemId).toRight("库存物品缺少物品域 " + itemId).map { flags =>
          val definition = slot.definition.copy(
            itemFilterType = Some(flags),
            ignoreStock = slot.deviceId == DenseVirtualWarehouse.DeviceId && infiniteItems(itemId)
          )
          slot.id -> slot.copy(definition = definition)
        }
      }
      layoutTopology = topology.copy(
        slots = topology.slots ++ inventorySlots,
        deviceOrder = virtualDevices.map(_.id) ++ topology.deviceOrder,
        devices = topology.devices ++ virtualDevices.map { device =>
          device.id -> device
        },
        storageSlotGroups = topology.storageSlotGroups ++ layoutGroups
      )
      layoutRuntime = DenseRuntimeNodeCompiler.compile(
        topology = layoutTopology,
        itemDomains = itemDomains
      )
      _ <- validateExpansion(
        runtime,
        layoutRuntime,
        inventories
      )
    yield LayoutInput(
      topology = layoutTopology,
      runtime = layoutRuntime
    )

  private def validateExpansion(
      original: DenseRuntimeNodeTopology,
      expanded: DenseRuntimeNodeTopology,
      inventories: Vector[Inventory]
  ): Result[Unit] =
    val expectedSlots = inventories.flatMap(_.slots)
    val prependedSlotIds =
      expanded.slotOrder.take(expanded.slotOrder.size - original.slotOrder.size)
    val prependedNodeIds =
      expanded.nodeOrder.take(expanded.nodeOrder.size - original.nodeOrder.size)

    for
      _ <- DenseNativeChecks.ensure(
        expanded.deviceOrder ==
          (inventories.map(_.owner.deviceId) ++ original.deviceOrder),
        "Static inventory expansion changed the original device order."
      )
      _ <- DenseNativeChecks.ensure(
        expanded.nodeOrder.endsWith(original.nodeOrder) &&
          expanded.slotOrder.endsWith(original.slotOrder) &&
          original.nodes.forall { case (id, node) =>
            expanded.nodes.get(id).contains(node)
          } &&
          original.slots.forall { case (id, slot) =>
            expanded.slots.get(id).contains(slot)
          },
        "Static inventory expansion changed existing nodes or slot views."
      )
      _ <- DenseNativeChecks.ensure(
        expanded.edgeOrder == original.edgeOrder &&
          expanded.transferEdges == original.transferEdges &&
          expanded.physicalConnectionOrder ==
            original.physicalConnectionOrder &&
          expanded.boundNodeIdsByPortId ==
            original.boundNodeIdsByPortId &&
          expanded.splitLinks == original.splitLinks,
        "Static inventory expansion changed physical routing or split links."
      )
      _ <- DenseNativeChecks.ensure(
        prependedNodeIds.size == inventories.size &&
          prependedSlotIds.size == expectedSlots.size,
        s"Static inventory expansion produced ${prependedNodeIds.size} nodes and ${prependedSlotIds.size} slots, expected ${inventories.size} nodes and ${expectedSlots.size} slots."
      )
      _ <- DenseNativeChecks.index(
        expanded.nodeOrder,
        "static layout node"
      )
      _ <- DenseNativeChecks.index(
        expanded.slotOrder,
        "static layout slot"
      )
      _ <- prependedNodeIds.zip(inventories).traverse_ {
        case (nodeId, inventory) =>
          for
            node <- expanded.nodes.get(nodeId).toRight(
              s"""Missing virtual inventory node "$nodeId"."""
            )
            _ <- DenseNativeChecks.ensure(
              node.deviceId == inventory.owner.deviceId &&
                node.storageSlotGroupId == inventory.group.id &&
                node.sourceStorageSlotGroupId ==
                  inventory.group.definitionId &&
                node.inputPortIds.isEmpty &&
                node.outputPortIds.isEmpty &&
                !node.synthetic &&
                !node.isSplit &&
                node.slotIds.size == inventory.slots.size,
              s"""Invalid virtual inventory node "$nodeId"."""
            )
          yield ()
      }
      _ <- prependedSlotIds.zip(expectedSlots).traverse_ {
        case (viewId, slot) =>
          for
            view <- expanded.slots.get(viewId).toRight(
              s"""Missing virtual inventory view "$viewId"."""
            )
            _ <- DenseNativeChecks.ensure(
              expanded.slotViewIdsByCompiledSlotId
                .getOrElse(slot.id, Vector.empty) == Vector(viewId) &&
                view.compiledSlotId.contains(slot.id) &&
                view.canonicalSlotId.contains(slot.id) &&
                view.initialStateFromSlotId.contains(slot.id) &&
                view.storageSlotGroupId == slot.storageSlotGroupId &&
                view.sourceSlotId == slot.slotDefinitionId &&
                view.capacityOverride.isEmpty &&
                view.domainOverride.isEmpty &&
                !view.synthetic,
              s"""Virtual inventory view "$viewId" does not preserve compiled slot "${slot.id}"."""
            )
          yield ()
      }
    yield ()
