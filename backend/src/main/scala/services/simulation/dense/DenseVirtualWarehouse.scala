package services.simulation.dense

/**
 * MIT 上游固定提交 46b0491749740b232f9bc352a1990c6135a6c1b1。
 *
 * 对应 compileVirtualInventoryDevice 的虚拟仓库库存部分。
 *
 * 虚拟设备仅声明一个存储组及其槽位，不具有蓝图实体、物理占地、
 * 运输格或端口，因此不加入物理设备索引，也不参与几何匹配。
 */
private[dense] object DenseVirtualWarehouse:
  val DeviceId: String = "warehouse"
  val StorageGroupId: String = "warehouse"

  /** JavaScript Number.MAX_SAFE_INTEGER 的精确 Long 表示。 */
  val Capacity: Long = 9007199254740991L

  final case class Inventory(
      groups: Vector[CompiledStorageSlotGroup],
      slots: Vector[CompiledStorageSlot]
  )

  def validateItems(
      itemIds: Vector[String]
  ): Either[String, Unit] =
    for
      _ <- DenseValidation.traverse(itemIds.zipWithIndex) {
        case (itemId, index) =>
          Either.cond(
            !itemId.isBlank,
            (),
            s"virtualWarehouseItems[$index] 的物品 ID 不能为空"
          )
      }
      _ <- DenseValidation.unique(itemIds, "虚拟仓库静态物品目录")
    yield ()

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
   * 沿用物理拓扑已有的 DenseIds 编码及槽位声明顺序。
   *
   * 空物品目录保持旧版目录的拓扑结构。
   * 此时任何指向不存在的仓库槽位的链接仍会被拒绝。
   */
  def compile(
      itemIds: Vector[String]
  ): Either[String, Inventory] =
    validateItems(itemIds).map { _ =>
      if itemIds.isEmpty then
        Inventory(
          groups = Vector.empty,
          slots = Vector.empty
        )
      else
        val group = StorageSlotGroupDefinition(
          id = StorageGroupId,
          kind = 0,
          splitLinkType = "share-all",
          slots = itemIds.map(slotDefinition)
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
    }
