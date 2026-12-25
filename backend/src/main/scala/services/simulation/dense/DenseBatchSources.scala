package services.simulation.dense

import scala.collection.immutable.VectorMap

/** 批量供货阶段。
  *
  * 对齐 MIT 上游 46b0491749740b232f9bc352a1990c6135a6c1b1
  * 的 applyCheatSourceBatches。
  *
  * transport.tick 为从 0 开始的物流物理相位。
  * 首次供货发生在物理相位 0，此后每 60 秒供货一次。
  *
  * 所有槽位视图通过 slotStorage 访问同一份实际库存。
  * 供货源描述符保持不变，库存及组件物品由运行状态持有。
  */
object DenseBatchSources:

  private val IndexNone = -1
  private val BatchSeconds = 60L

  /** 在运行加工推进之后、外部传送之前执行批量供货。
    *
    * 同一拍内按编译顺序依次处理供货源。
    * 后续供货源能够读取前序供货源已经写入的库存和共享容量。
    */
  def run(
      transport: DenseTransportInput,
      sources: Vector[DenseBatchSource],
      ticksPerSecond: Int
  ): DenseTransportInput =
    if sources.isEmpty || ticksPerSecond <= 0 || transport.tick < 0 then
      transport
    else
      val periodTicks = BatchSeconds * ticksPerSecond.toLong

      if transport.tick.toLong % periodTicks != 0L then
        transport
      else
        // 对齐上游按槽位索引组织的 Map。
        // 重复槽位保留首次插入顺序，并采用最后一次定义。
        val sourcesBySlot = VectorMap.from(
          sources.iterator.map(source => source.slot -> source)
        )

        sourcesBySlot.valuesIterator.foldLeft(transport) {
          (current, source) =>
            applyBatch(current, source)
        }

  /** Explicit, already scheduled deliveries use the same bounded physical storage. */
  private[dense] def deliver(input: DenseTransportInput, due: Vector[DenseBatchSource]): DenseTransportInput =
    due.foldLeft(input)(applyBatch)

  private def applyBatch(
      transport: DenseTransportInput,
      source: DenseBatchSource
  ): DenseTransportInput =
    val slot = source.slot
    val item = source.item

    if item == IndexNone || source.itemsPerMinute <= 0 then
      transport
    else if !transport.slotStorage.indices.contains(slot) then
      transport
    else
      val storageIndex = transport.slotStorage(slot)

      if !transport.storage.indices.contains(storageIndex) then
        transport
      else
        val current = transport.storage(storageIndex)
        val lock = transport.slotLocks(slot)

        if lock != IndexNone && lock != item then
          transport
        else if current.item != IndexNone && current.item != item then
          transport
        else
          val remaining = remainingCapacity(
            transport,
            slot,
            storageIndex
          )

          val amount = math.min(
            source.itemsPerMinute.toLong,
            math.min(
              remaining,
              Int.MaxValue.toLong - current.count.toLong
            )
          )

          if amount <= 0L then
            transport
          else
            // 直接生产写入实际储藏，保留已有预留数量。
            // 不消耗外部传送额度，也不推进路由游标。
            val produced = current.copy(
              item = item,
              count = (current.count.toLong + amount).toInt
            )

            val updated = transport.copy(
              storage = transport.storage.updated(
                storageIndex,
                produced
              )
            )

            refreshTransportComponent(updated, storageIndex)

  /** 按实际储藏解析共享容量，按槽位视图解析独立容量。
    *
    * 已解析的无限收货标志仅对普通仓库根槽生效。
    * 代理到同一实际库存的设备视图仍按自身容量规则写入。
    *
    * 未提供 slotCapacities 时沿用无独立容量上限的兼容行为。
    */
  private def remainingCapacity(
      transport: DenseTransportInput,
      slot: Int,
      storageIndex: Int
  ): Long =
    val groupIndex = transport.slotCapacityGroups(storageIndex)

    val unlimitedWarehouseRoot =
      transport.slotIgnoreStock.lift(slot).contains(true) &&
        transport.warehouseSlots.contains(slot)

    if unlimitedWarehouseRoot then
      Long.MaxValue
    else if groupIndex == IndexNone then
      val capacity = transport.slotCapacities
        .flatMap(_.lift(slot))
        .getOrElse(Int.MaxValue.toLong)

      val count = transport.storage(storageIndex).count.toLong

      if capacity <= count then
        0L
      else
        capacity - count
    else
      val occupied = transport.capacityGroupStorage(groupIndex)
        .foldLeft(0L) { (total, memberStorageIndex) =>
          total + transport.storage(memberStorageIndex).count.toLong
        }

      math.max(
        0L,
        transport.capacityGroupLimits(groupIndex).toLong - occupied
      )

  /** 直接生产完成后，根据实际库存重新解析所属传送组件。
    *
    * 组件成员采用预编译储藏顺序。
    * 空储藏及仅有物品锁的储藏不占用组件物品类型。
    */
  private def refreshTransportComponent(
      transport: DenseTransportInput,
      storageIndex: Int
  ): DenseTransportInput =
    val componentIndex = transport.storageComponent(storageIndex)

    if componentIndex == IndexNone then
      transport
    else
      val componentItem = transport.components(componentIndex)
        .iterator
        .map(index => transport.storage(index))
        .collectFirst {
          case storage
              if storage.count > 0 && storage.item != IndexNone =>
            storage.item
        }
        .getOrElse(IndexNone)

      if transport.componentItems(componentIndex) == componentItem then
        transport
      else
        transport.copy(
          componentItems = transport.componentItems.updated(
            componentIndex,
            componentItem
          )
        )
