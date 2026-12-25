package services.simulation.dense

import io.circe.{Json, JsonObject}

/**
 * MIT 上游固定提交 46b0491749740b232f9bc352a1990c6135a6c1b1。
 *
 * 对应 compileRebuildingDepot、configureRebuildingSupplyPort 和
 * linkRebuildingSupplyPortToDepot 的初始库存拓扑。
 *
 * 每个编译结果最多具有一个武陵重建仓。供料器持有各自的槽位视图，
 * 每个视图通过有向 share-all 链接引用同一组地区仓根槽位。
 *
 * 地区仓不具有物理占地、运输格和端口，不加入物理设备索引。
 * 此处只编译库存声明及别名关系。周期消耗由后续调度层负责。
 */
private[dense] object DenseRebuildingDepot:
  val SupplyPortDefinitionId: String = "wonder_supply_port_1"
  val SupplyStorageGroupId: String = "item_storage"

  val DefinitionId: String = "rebuilding-depot"
  val DeviceId: String = s"$DefinitionId:wuling"
  val StorageGroupId: String = "inventory"

  val Capacity: Long = 8000L

  /**
   * 顺序与固定版 WULING_REBUILDING_DEPOT.recipe.inputs 一致。
   * 槽位声明顺序同时决定每个供料器视图与根库存的配对顺序。
   */
  val ItemIds: Vector[String] = Vector(
    "item_copper_xiranite_ming",
    "item_copper_xiranite_hui",
    "item_copper_bright_cube"
  )

  final case class Inventory(
      groups: Vector[CompiledStorageSlotGroup],
      slots: Vector[CompiledStorageSlot]
  )

  def isSupplyPort(definitionId: String): Boolean =
    definitionId == SupplyPortDefinitionId

  private def slotDefinition(
      itemId: String
  ): StorageSlotDefinition =
    StorageSlotDefinition(
      id = itemId,
      capacity = Capacity,
      lock = Some(itemId),
      initialItemType = Some(itemId),
      initialCount = 0L,
      ignoreStock = false,
      itemFilter = "type",
      itemFilterIds = Vector.empty,
      itemFilterType = None,
      itemFilterTag = Vector.empty
    )

  /**
   * 地区仓与普通虚拟仓库共用槽位及存储组的 ID 编码。
   * 两者具有独立的设备身份、容量和物品目录。
   */
  def compile(): Inventory =
    val group = StorageSlotGroupDefinition(
      id = StorageGroupId,
      kind = 0,
      splitLinkType = "share-all",
      slots = ItemIds.map(slotDefinition)
    )

    val plan = DenseTopologyStorage.GroupPlan(
      groups = Vector(group),
      syntheticIds = Set(StorageGroupId),
      bindings = Map.empty
    )

    Inventory(
      groups = DenseTopologyStorage.compileGroups(
        DeviceId,
        plan,
        Vector.empty
      ),
      slots = DenseTopologyStorage.compileSlots(
        DeviceId,
        plan
      )
    )

  /**
   * 供料器沿用静态定义的端口几何、存储组和绑定。
   * DenseConfig 已解析的端口准入与调度配置继续参与端口编译。
   *
   * 不采用 configured.storageSlotGroups，避免旧蓝图的本地存储配置
   * 改写地区仓的锁料、容量、初始库存或物品筛选条件。
   * 原始 WorldEntity 及其配置保持不变。
   */
  def configureSupplyPort(
      entityId: String,
      definition: EntityDefinition,
      configured: EntityDefinition,
      depot: Inventory
  ): Either[String, EntityDefinition] =
    val storageGroups = definition.storageSlotGroups

    for
      _ <- Either.cond(
        isSupplyPort(definition.id),
        (),
        s"实体 $entityId 的定义 ${definition.id} 不是重建供料器"
      )

      _ <- Either.cond(
        storageGroups.count(_.id == SupplyStorageGroupId) == 1,
        (),
        s"重建供料器 $entityId 缺少唯一的 $SupplyStorageGroupId 存储组"
      )

      _ <- Either.cond(
        configured.portGroups.size == definition.portGroups.size &&
          definition.portGroups.zip(configured.portGroups).forall {
            case (original, effective) =>
              original.id == effective.id &&
                original.direction == effective.direction &&
                original.kind == effective.kind &&
                original.isPipe == effective.isPipe &&
                original.ports.size == effective.ports.size
          },
        (),
        s"重建供料器 $entityId 的配置改变了静态端口组结构"
      )

      groups = storageGroups.map { group =>
        if group.id == SupplyStorageGroupId then
          group.copy(
            splitLinkType = "share-all",
            slots = depot.slots.map(_.definition)
          )
        else
          group
      }

      portGroups = definition.portGroups.zip(configured.portGroups).map {
        case (original, effective) =>
          original.copy(ports = effective.ports)
      }
    yield definition.copy(
      portGroups = portGroups,
      storageSlotGroups = groups
    )

  /**
   * 上游的一条多槽位 share-all 链接在当前 schema 中展开为逐槽链接。
   * 每个来源端点属于供料器，每个目标端点属于地区仓。
   *
   * 使用已编译的设备 ID 构造端点，确保与 DenseIds.slot 的编码一致。
   */
  def linkSupplyPort(
      placement: DensePlacement.Placed,
      depot: Inventory
  ): Either[String, Vector[SlotLinkDefinition]] =
    val deviceId = placement.device.id
    val groupId = DenseIds.storageGroup(deviceId, SupplyStorageGroupId)

    val viewSlots = placement.slots.filter(
      _.storageSlotGroupId == groupId
    )

    for
      group <- placement.storageGroups.find(_.id == groupId)
        .toRight(
          s"重建供料器 $deviceId 缺少输入存储组 $SupplyStorageGroupId"
        )

      _ <- Either.cond(
        group.definitionId == SupplyStorageGroupId &&
          group.deviceId == deviceId &&
          group.slotIds == viewSlots.map(_.id),
        (),
        s"重建供料器 $deviceId 的输入存储组与槽位声明不一致"
      )

      _ <- Either.cond(
        viewSlots.size == depot.slots.size &&
          viewSlots.map(_.slotDefinitionId) == ItemIds &&
          depot.slots.map(_.slotDefinitionId) == ItemIds,
        (),
        s"重建供料器 $deviceId 的槽位顺序与武陵重建仓不一致"
      )

      links <- DenseValidation.traverse(viewSlots.zip(depot.slots)) {
        case (source, target) =>
          val sourceEndpoint = SlotEndpoint(
            entityId = deviceId,
            storageSlotGroupId = SupplyStorageGroupId,
            slotId = source.slotDefinitionId
          )

          val targetEndpoint = SlotEndpoint(
            entityId = DeviceId,
            storageSlotGroupId = StorageGroupId,
            slotId = target.slotDefinitionId
          )

          for
            _ <- Either.cond(
              source.definition == target.definition &&
                source.slotDefinitionId == target.slotDefinitionId &&
                sourceEndpoint.compiledId == source.id &&
                targetEndpoint.compiledId == target.id,
              (),
              s"重建供料器 $deviceId 的槽位 ${source.id} 与地区仓槽位不匹配"
            )
          yield SlotLinkDefinition(
            source = sourceEndpoint,
            target = targetEndpoint,
            extra = JsonObject(
              "id" -> Json.fromString(
                s"link:$deviceId:rebuilding-depot:${source.slotDefinitionId}"
              ),
              "type" -> Json.fromString("share-all")
            )
          )
      }
    yield links

  /**
   * 按物理设备声明顺序及地区仓物品声明顺序生成链接。
   * 不修改蓝图原始 slotLinks。
   */
  def linksFor(
      placements: Vector[DensePlacement.Placed],
      depot: Option[Inventory]
  ): Either[String, Vector[SlotLinkDefinition]] =
    depot match
      case None =>
        Right(Vector.empty)

      case Some(inventory) =>
        val supplyPorts = placements.filter { placement =>
          isSupplyPort(placement.device.definitionId)
        }

        DenseValidation.traverse(supplyPorts) { placement =>
          linkSupplyPort(placement, inventory)
        }.map(_.flatten)

  /**
   * 地区仓根槽位必须始终是自身的规范槽位。
   * 检查原始链接与自动生成链接合并后是否改变了地区仓的库存归属。
   */
  def validateResolved(
      topology: DenseTopology,
      depot: Option[Inventory]
  ): Either[String, Unit] =
    depot match
      case None =>
        Right(())

      case Some(inventory) =>
        val supplyDeviceIds = topology.deviceOrder.filter { deviceId =>
          topology.devices.get(deviceId).exists { device =>
            isSupplyPort(device.definitionId)
          }
        }

        for
          _ <- Either.cond(
            !topology.devices.contains(DeviceId),
            (),
            s"武陵重建仓 $DeviceId 不应出现在物理设备索引中"
          )

          _ <- Either.cond(
            inventory.slots.map(_.slotDefinitionId) == ItemIds,
            (),
            "武陵重建仓的静态物品目录不一致"
          )

          _ <- DenseValidation.traverse(inventory.slots) { root =>
            for
              actual <- topology.slots.get(root.id)
                .toRight(s"武陵重建仓缺少根槽位 ${root.id}")

              _ <- Either.cond(
                actual.deviceId == DeviceId &&
                  actual.storageSlotGroupDefinitionId == StorageGroupId &&
                  actual.definition == root.definition &&
                  actual.definition.capacity == Capacity &&
                  actual.definition.lock.contains(root.slotDefinitionId) &&
                  actual.definition.initialItemType.contains(
                    root.slotDefinitionId
                  ) &&
                  actual.definition.initialCount == 0L &&
                  actual.canonicalSlotId == root.id &&
                  topology.slotAliases.get(root.id).contains(root.id),
                (),
                s"武陵重建仓根槽位 ${root.id} 的库存声明或规范引用不一致"
              )
            yield ()
          }

          _ <- DenseValidation.traverse(supplyDeviceIds) { deviceId =>
            val groupId = DenseIds.storageGroup(
              deviceId,
              SupplyStorageGroupId
            )

            val expectedSlotIds = inventory.slots.map { root =>
              DenseIds.slot(
                deviceId,
                SupplyStorageGroupId,
                root.slotDefinitionId
              )
            }

            for
              group <- topology.storageSlotGroups.get(groupId)
                .toRight(s"重建供料器 $deviceId 缺少存储组 $groupId")

              _ <- Either.cond(
                group.slotIds == expectedSlotIds &&
                  group.splitLinkType == "share-all",
                (),
                s"重建供料器 $deviceId 的共享槽位视图不一致"
              )

              _ <- DenseValidation.traverse(
                expectedSlotIds.zip(inventory.slots)
              ) {
                case (viewId, root) =>
                  for
                    view <- topology.slots.get(viewId)
                      .toRight(s"重建供料器 $deviceId 缺少视图槽位 $viewId")

                    _ <- Either.cond(
                      view.deviceId == deviceId &&
                        view.storageSlotGroupId == groupId &&
                        view.definition == root.definition &&
                        view.canonicalSlotId == root.id &&
                        topology.slotAliases.get(viewId).contains(root.id),
                      (),
                      s"重建供料器槽位 $viewId 未正确引用地区仓 ${root.id}"
                    )
                  yield ()
              }
            yield ()
          }
        yield ()

