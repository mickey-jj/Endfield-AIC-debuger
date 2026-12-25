package services.simulation.dense

import scala.annotation.tailrec
import scala.collection.immutable.BitSet

/** 不可变库存操作。
  *
  * 上游参考提交
  * 46b0491749740b232f9bc352a1990c6135a6c1b1
  *
  * 输出分配在独立的虚拟库存上执行，全部成功后才发布新库存。
  * 判定期间使用提交前的 componentItems，保持上游组件锁定时序。
  *
  * warehouseSubmit 在配方输入和输出结算后执行，
  * 按上游设备布局顺序逐个处理首次访问的 storage。
  */
private[dense] object DenseRecipeInventory:

  private val NoIndex = -1

  final case class OutputPlan(
      storage: Vector[DenseStorage],
      placements: Vector[DenseRecipeOutputPlacement]
  )

  final case class WarehouseSubmission(
      state: DenseRecipeState,
      regionalDeposits: Vector[DenseRecipeOutputPlacement]
  )

  private final case class InputPlan(
      reservations: Vector[DenseRecipeReservation],
      locallyTaken: Map[Int, Long]
  )

  private final case class NodeScan(
      nextOffset: Int,
      existingSlot: Int,
      firstEmptySlot: Int
  )

  def selectInputs(
      input: DenseRecipeTickInput,
      state: DenseRecipeState,
      channel: DenseRecipeChannel,
      recipe: DenseRecipeProgram
  ): Option[Vector[DenseRecipeReservation]] =
    val initial = InputPlan(Vector.empty, Map.empty)

    recipe.inputs
      .foldLeft(Option(initial)) { (accumulator, rule) =>
        accumulator.flatMap { plan =>
          selectInputRule(
            input = input,
            storage = state.storage,
            slots = channel.ingredientSlotIndexes,
            rule = rule,
            initial = plan
          )
        }
      }
      .map(_.reservations)

  private def selectInputRule(
      input: DenseRecipeTickInput,
      storage: Vector[DenseStorage],
      slots: Vector[Int],
      rule: DenseRecipeItemRule,
      initial: InputPlan
  ): Option[InputPlan] =
    @tailrec
    def loop(
        offset: Int,
        remaining: Int,
        plan: InputPlan
    ): Option[InputPlan] =
      if remaining <= 0 then Some(plan)
      else if offset >= slots.size then None
      else
        val slotIndex = slots(offset)
        val storageIndex = input.slotStorage(slotIndex)
        val current = storage(storageIndex)
        val itemIndex = current.item

        if itemIndex == NoIndex ||
            !matches(input, rule, itemIndex)
        then loop(offset + 1, remaining, plan)
        else
          val ignoreStock = input.slotIgnoreStock(slotIndex)
          val locallyTaken =
            plan.locallyTaken.getOrElse(storageIndex, 0L)

          val available =
            if ignoreStock then remaining.toLong
            else
              current.count.toLong -
                current.reserved.toLong -
                locallyTaken

          if available <= 0L then
            loop(offset + 1, remaining, plan)
          else
            val amount =
              math.min(available, remaining.toLong).toInt

            val reservation = DenseRecipeReservation(
              slotIndex = slotIndex,
              itemIndex = itemIndex,
              amount = amount,
              ignoreStock = ignoreStock
            )

            val nextPlan = InputPlan(
              reservations = plan.reservations :+ reservation,
              locallyTaken = plan.locallyTaken.updated(
                storageIndex,
                locallyTaken + amount.toLong
              )
            )

            loop(offset + 1, remaining - amount, nextPlan)

    loop(0, rule.amount, initial)

  private def matches(
      input: DenseRecipeTickInput,
      rule: DenseRecipeItemRule,
      itemIndex: Int
  ): Boolean =
    rule.kind match
      case DenseRecipeItemRule.AnyItem =>
        true

      case DenseRecipeItemRule.Domain =>
        (input.itemDomains(itemIndex) & rule.value) != 0

      case DenseRecipeItemRule.Exact =>
        rule.value == itemIndex

      case _ =>
        false

  def reserve(
      input: DenseRecipeTickInput,
      storage: Vector[DenseStorage],
      reservations: Vector[DenseRecipeReservation]
  ): Vector[DenseStorage] =
    reservations.foldLeft(storage) { (current, reservation) =>
      if reservation.ignoreStock then current
      else
        val storageIndex =
          input.slotStorage(reservation.slotIndex)
        val previous = current(storageIndex)

        current.updated(
          storageIndex,
          previous.copy(
            reserved = previous.reserved + reservation.amount
          )
        )
    }

  /** releaseReserved 为 true 时，同时释放本次加工持有的预留。 */
  def consume(
      input: DenseRecipeTickInput,
      storage: Vector[DenseStorage],
      reservations: Vector[DenseRecipeReservation],
      releaseReserved: Boolean
  ): Vector[DenseStorage] =
    reservations.foldLeft(storage) { (current, reservation) =>
      if reservation.ignoreStock then current
      else
        val storageIndex =
          input.slotStorage(reservation.slotIndex)
        val previous = current(storageIndex)
        val nextCount = previous.count - reservation.amount

        val nextReserved =
          if releaseReserved then
            previous.reserved - reservation.amount
          else previous.reserved

        current.updated(
          storageIndex,
          previous.copy(
            item =
              if nextCount == 0 then NoIndex
              else previous.item,
            count = nextCount,
            reserved = nextReserved
          )
        )
    }

  /** 先在虚拟库存中扣除延期消耗的输入。
    * 同一存储中的输入可以为本次输出释放物品类型和容量。
    */
  def selectOutputs(
      input: DenseRecipeTickInput,
      state: DenseRecipeState,
      channel: DenseRecipeChannel,
      recipe: DenseRecipeProgram,
      reservations: Vector[DenseRecipeReservation],
      inputItems: Vector[DenseRecipeItemAmount]
  ): Option[OutputPlan] =
    val afterInputs =
      if recipe.recipeType == DenseRecipeProgram.ReservedItem then
        consume(
          input,
          state.storage,
          reservations,
          releaseReserved = true
        )
      else state.storage

    val initial =
      OutputPlan(afterInputs, Vector.empty)

    if recipe.warehouseOutput then
      selectWarehouseOutputs(input, recipe, initial).map { plan =>
        if input.regionalDepositsEnabled then
          plan.copy(storage = afterInputs)
        else plan
      }
    else
      val firstInputItem =
        inputItems.headOption.map(_.itemIndex).getOrElse(NoIndex)

      recipe.outputs.foldLeft(Option(initial)) {
        (accumulator, output) =>
          accumulator.flatMap { plan =>
            val itemIndex =
              if output.kind == DenseRecipeItemRule.SameAsInput then
                firstInputItem
              else output.value

            if itemIndex == NoIndex then None
            else
              allocateUnits(
                input = input,
                componentItems = state.componentItems,
                slots = channel.productSlotIndexes,
                itemIndex = itemIndex,
                amount = output.amount,
                initial = plan
              )
          }
      }

  private def selectWarehouseOutputs(
      input: DenseRecipeTickInput,
      recipe: DenseRecipeProgram,
      initial: OutputPlan
  ): Option[OutputPlan] =
    recipe.outputs.indices.foldLeft(Option(initial)) {
      (accumulator, outputIndex) =>
        accumulator.flatMap { plan =>
          val output = recipe.outputs(outputIndex)
          val itemIndex = output.value
          val slotIndex =
            input.warehouseSlots.lift(itemIndex).getOrElse(NoIndex)

          if slotIndex == NoIndex then None
          else
            val storageIndex = input.slotStorage(slotIndex)
            val current = plan.storage(storageIndex)

            val amount =
              recipe.warehouseOutputAmounts
                .flatMap(_.lift(outputIndex))
                .getOrElse(output.amount)

            val nextCount = current.count.toLong + amount.toLong
            val capacity = resolveSlotCapacity(input, slotIndex)

            if nextCount > capacity ||
                nextCount > Int.MaxValue.toLong
            then None
            else
              val nextStorage =
                if amount == 0 then plan.storage
                else
                  plan.storage.updated(
                    storageIndex,
                    current.copy(
                      item = itemIndex,
                      count = nextCount.toInt
                    )
                  )

              val placement = DenseRecipeOutputPlacement(
                slotIndex = slotIndex,
                itemIndex = itemIndex,
                amount = amount
              )

              Some(
                OutputPlan(
                  nextStorage,
                  plan.placements :+ placement
                )
              )
        }
    }

  /** 对应上游 submitDeviceInventoryToWarehouse。
    *
    * deviceSlotIndexes 保存设备节点和槽的原始遍历顺序。
    * 首次访问 storage 时立即标记，即使该槽随后被跳过，
    * 其余共享同一 storage 的槽也不会再次参与提交。
    *
    * 每次提交均读取前一次提交后的库存。
    * 普通仓库立即增加目标库存，区域仓库仅追加有序存入请求。
    * 两种路径均只刷新源槽对应的运输组件。
    *
    * 仓库容量不足允许部分提交，不阻塞配方完成。
    * 预留库存保持不变，设备中未提交的物品继续保留。
    */
  def submitDeviceInventoryToWarehouse(
      input: DenseRecipeTickInput,
      state: DenseRecipeState,
      deviceIndex: Int
  ): Either[String, WarehouseSubmission] =
    val initial = WarehouseSubmission(
      state = state,
      regionalDeposits = Vector.empty
    )

    @tailrec
    def loop(
        slots: Vector[Int],
        offset: Int,
        visitedStorageIndexes: BitSet,
        submission: WarehouseSubmission
    ): Either[String, WarehouseSubmission] =
      if offset >= slots.size then Right(submission)
      else
        val slotIndex = slots(offset)

        input.slotStorage.lift(slotIndex) match
          case None =>
            Left(
              s"Dense warehouseSubmit device $deviceIndex has invalid slotIndex $slotIndex at offset $offset."
            )

          case Some(storageIndex)
              if storageIndex < 0 ||
                storageIndex >= submission.state.storage.size =>
            Left(
              s"Dense warehouseSubmit slot $slotIndex has invalid storageIndex $storageIndex."
            )

          case Some(storageIndex)
              if visitedStorageIndexes.contains(storageIndex) =>
            loop(
              slots,
              offset + 1,
              visitedStorageIndexes,
              submission
            )

          case Some(storageIndex) =>
            val visited = visitedStorageIndexes + storageIndex

            submitStorage(
              input = input,
              submission = submission,
              slotIndex = slotIndex,
              storageIndex = storageIndex
            ) match
              case Left(message) =>
                Left(message)

              case Right(next) =>
                loop(slots, offset + 1, visited, next)

    input.deviceSlotIndexes match
      case None =>
        Left(
          s"Dense warehouseSubmit requires deviceSlotIndexes from the upstream layout for device $deviceIndex."
        )

      case Some(devices) =>
        devices.lift(deviceIndex) match
          case None =>
            Left(
              s"Dense warehouseSubmit is missing deviceSlotIndexes for device $deviceIndex."
            )

          case Some(slots) =>
            loop(slots, 0, BitSet.empty, initial)

  private def submitStorage(
      input: DenseRecipeTickInput,
      submission: WarehouseSubmission,
      slotIndex: Int,
      storageIndex: Int
  ): Either[String, WarehouseSubmission] =
    val source = submission.state.storage(storageIndex)
    val itemIndex = source.item

    if itemIndex == NoIndex || source.count <= 0 then
      Right(submission)
    else
      input.warehouseSlots.lift(itemIndex) match
        case None =>
          Left(
            s"Dense warehouseSubmit is missing warehouseSlots for item $itemIndex."
          )

        case Some(NoIndex) =>
          Right(submission)

        case Some(warehouseSlotIndex) =>
          input.slotStorage.lift(warehouseSlotIndex) match
            case None =>
              Left(
                s"Dense warehouseSubmit item $itemIndex has invalid warehouse slot $warehouseSlotIndex."
              )

            case Some(warehouseStorageIndex)
                if warehouseStorageIndex == storageIndex =>
              Right(submission)

            case Some(warehouseStorageIndex)
                if warehouseStorageIndex < 0 ||
                  warehouseStorageIndex >= submission.state.storage.size =>
              Left(
                s"Dense warehouseSubmit warehouse slot $warehouseSlotIndex has invalid storageIndex $warehouseStorageIndex."
              )

            case Some(warehouseStorageIndex) =>
              input.slotIgnoreStock.lift(slotIndex) match
                case None =>
                  Left(
                    s"Dense warehouseSubmit is missing effective ignoreStock for slot $slotIndex."
                  )

                case Some(true) =>
                  Right(submission)

                case Some(false) =>
                  val available =
                    source.count.toLong - source.reserved.toLong

                  if available <= 0L then Right(submission)
                  else
                    val remaining =
                      remainingStorageCapacity(
                        input,
                        submission.state.storage,
                        warehouseSlotIndex
                      )

                    val submittedCount =
                      math.min(available, remaining)

                    if submittedCount <= 0L then Right(submission)
                    else
                      commitWarehouseSubmission(
                        input = input,
                        submission = submission,
                        slotIndex = slotIndex,
                        itemIndex = itemIndex,
                        warehouseSlotIndex = warehouseSlotIndex,
                        warehouseStorageIndex = warehouseStorageIndex,
                        amount = submittedCount.toInt
                      )

  private def commitWarehouseSubmission(
      input: DenseRecipeTickInput,
      submission: WarehouseSubmission,
      slotIndex: Int,
      itemIndex: Int,
      warehouseSlotIndex: Int,
      warehouseStorageIndex: Int,
      amount: Int
  ): Either[String, WarehouseSubmission] =
    val state = submission.state

    val reservation = DenseRecipeReservation(
      slotIndex = slotIndex,
      itemIndex = itemIndex,
      amount = amount,
      ignoreStock = false
    )

    val afterConsumption =
      consume(
        input,
        state.storage,
        Vector(reservation),
        releaseReserved = false
      )

    val nextInventory
        : Either[
          String,
          (
              Vector[DenseStorage],
              Vector[DenseRecipeOutputPlacement]
          )
        ] =
      if input.regionalDepositsEnabled then
        val deposit = DenseRecipeOutputPlacement(
          slotIndex = warehouseSlotIndex,
          itemIndex = itemIndex,
          amount = amount
        )

        Right(
          (
            afterConsumption,
            submission.regionalDeposits :+ deposit
          )
        )
      else
        val destination =
          afterConsumption(warehouseStorageIndex)

        val nextCount =
          destination.count.toLong + amount.toLong

        if nextCount > Int.MaxValue.toLong then
          Left(
            s"Dense warehouseSubmit exceeds the supported Int count for warehouse slot $warehouseSlotIndex."
          )
        else
          val afterProduction =
            afterConsumption.updated(
              warehouseStorageIndex,
              destination.copy(
                item = itemIndex,
                count = nextCount.toInt
              )
            )

          Right(
            (
              afterProduction,
              submission.regionalDeposits
            )
          )

    nextInventory.map { case (storage, deposits) =>
      val componentItems =
        refreshComponents(
          input,
          storage,
          state.componentItems,
          Vector(slotIndex)
        )

      WarehouseSubmission(
        state = state.copy(
          storage = storage,
          componentItems = componentItems
        ),
        regionalDeposits = deposits
      )
    }

  private def allocateUnits(
      input: DenseRecipeTickInput,
      componentItems: Vector[Int],
      slots: Vector[Int],
      itemIndex: Int,
      amount: Int,
      initial: OutputPlan
  ): Option[OutputPlan] =
    @tailrec
    def loop(
        remaining: Int,
        plan: OutputPlan
    ): Option[OutputPlan] =
      if remaining <= 0 then Some(plan)
      else
        val slotIndex = selectVirtualOutputSlot(
          input = input,
          storage = plan.storage,
          componentItems = componentItems,
          slots = slots,
          itemIndex = itemIndex
        )

        if slotIndex == NoIndex then None
        else
          val storageIndex = input.slotStorage(slotIndex)
          val current = plan.storage(storageIndex)

          val nextStorage =
            plan.storage.updated(
              storageIndex,
              current.copy(
                item = itemIndex,
                count = current.count + 1
              )
            )

          val placement = DenseRecipeOutputPlacement(
            slotIndex = slotIndex,
            itemIndex = itemIndex,
            amount = 1
          )

          loop(
            remaining - 1,
            OutputPlan(
              storage = nextStorage,
              placements = plan.placements :+ placement
            )
          )

    loop(amount, initial)

  /** 每个连续节点区间内优先选择最后一个同物品槽。
    * 如果同物品槽已满，直接检查下一节点。
    * 即使当前节点还有空槽，也不能在该节点重复开同物品槽。
    */
  private def selectVirtualOutputSlot(
      input: DenseRecipeTickInput,
      storage: Vector[DenseStorage],
      componentItems: Vector[Int],
      slots: Vector[Int],
      itemIndex: Int
  ): Int =
    def hasCapacity(slotIndex: Int): Boolean =
      remainingCapacity(
        input,
        storage,
        componentItems,
        slotIndex,
        itemIndex
      ) > 0L

    @tailrec
    def scanNode(
        offset: Int,
        nodeIndex: Int,
        existingSlot: Int,
        firstEmptySlot: Int
    ): NodeScan =
      if offset >= slots.size ||
          input.slotNodeIndexes(slots(offset)) != nodeIndex
      then
        NodeScan(offset, existingSlot, firstEmptySlot)
      else
        val slotIndex = slots(offset)
        val storageIndex = input.slotStorage(slotIndex)
        val currentItem = storage(storageIndex).item

        if currentItem == itemIndex then
          scanNode(
            offset + 1,
            nodeIndex,
            slotIndex,
            firstEmptySlot
          )
        else if firstEmptySlot == NoIndex &&
            currentItem == NoIndex &&
            hasCapacity(slotIndex)
        then
          scanNode(
            offset + 1,
            nodeIndex,
            existingSlot,
            slotIndex
          )
        else
          scanNode(
            offset + 1,
            nodeIndex,
            existingSlot,
            firstEmptySlot
          )

    @tailrec
    def scanGroups(offset: Int): Int =
      if offset >= slots.size then NoIndex
      else
        val nodeIndex =
          input.slotNodeIndexes(slots(offset))

        val group =
          scanNode(offset, nodeIndex, NoIndex, NoIndex)

        if group.existingSlot != NoIndex then
          if hasCapacity(group.existingSlot) then
            group.existingSlot
          else scanGroups(group.nextOffset)
        else if group.firstEmptySlot != NoIndex then
          group.firstEmptySlot
        else scanGroups(group.nextOffset)

    scanGroups(0)

  /** 普通配方输出同时检查物品兼容性、槽锁、物品域和组件锁。 */
  private def remainingCapacity(
      input: DenseRecipeTickInput,
      storage: Vector[DenseStorage],
      componentItems: Vector[Int],
      slotIndex: Int,
      itemIndex: Int
  ): Long =
    val storageIndex = input.slotStorage(slotIndex)
    val current = storage(storageIndex)
    val lock = input.slotLocks(slotIndex)
    val componentIndex = input.storageComponent(storageIndex)

    val incompatibleItem =
      current.item != NoIndex && current.item != itemIndex

    val incompatibleLock =
      lock != NoIndex && lock != itemIndex

    val incompatibleDomain =
      (input.slotDomains(slotIndex) & input.itemDomains(itemIndex)) == 0

    val incompatibleComponent =
      componentIndex != NoIndex &&
        componentItems(componentIndex) != NoIndex &&
        componentItems(componentIndex) != itemIndex

    if incompatibleItem ||
        incompatibleLock ||
        incompatibleDomain ||
        incompatibleComponent ||
        current.count == Int.MaxValue
    then 0L
    else remainingStorageCapacity(input, storage, slotIndex)

  /** 计算槽的数值剩余容量。
    *
    * 仓库提交已经通过 warehouseSlots 确定目标，
    * 使用与普通输出共享的容量计算，不重新执行输出槽选择。
    *
    * 有共享容量组时，沿用已有容量组和仓库覆盖限制。
    * 仓库专属容量 -1 表示无限容量。
    * 每次调用均读取当前库存，保留同一帧内的提交顺序。
    */
  private def remainingStorageCapacity(
      input: DenseRecipeTickInput,
      storage: Vector[DenseStorage],
      slotIndex: Int
  ): Long =
    val storageIndex = input.slotStorage(slotIndex)
    val current = storage(storageIndex)
    val groupIndex = input.slotCapacityGroups(storageIndex)

    if groupIndex == NoIndex then
      math.max(
        0L,
        resolveSlotCapacity(input, slotIndex) - current.count.toLong
      )
    else
      val warehouseCapacity =
        input.warehouseCapacities.lift(slotIndex).flatten

      warehouseCapacity match
        case Some(-1) =>
          Long.MaxValue

        case finiteCapacity =>
          val occupied =
            input.capacityGroupStorage(groupIndex)
              .foldLeft(0L) { (sum, member) =>
                sum + storage(member).count.toLong
              }

          val groupRemaining =
            input.capacityGroupLimits(groupIndex).toLong - occupied

          val effectiveRemaining =
            finiteCapacity match
              case None =>
                groupRemaining

              case Some(capacity) =>
                math.min(
                  groupRemaining,
                  capacity.toLong - current.count.toLong
                )

          math.max(0L, effectiveRemaining)

  private def resolveSlotCapacity(
      input: DenseRecipeTickInput,
      slotIndex: Int
  ): Long =
    val capacity =
      input.warehouseCapacities
        .lift(slotIndex)
        .flatten
        .getOrElse(input.slotCapacities(slotIndex))

    if capacity == -1 then Long.MaxValue
    else capacity.toLong

  /** 根据实际提交后的库存刷新受影响组件。
    * components 的成员顺序应与上游拓扑一致。
    * 空组件使用 -1，有物品时采用第一个非空存储的物品。
    */
  def refreshComponents(
      input: DenseRecipeTickInput,
      storage: Vector[DenseStorage],
      componentItems: Vector[Int],
      touchedSlots: Vector[Int]
  ): Vector[Int] =
    val touchedComponents =
      touchedSlots.foldLeft(BitSet.empty) { (indexes, slotIndex) =>
        val storageIndex = input.slotStorage(slotIndex)
        val componentIndex = input.storageComponent(storageIndex)

        if componentIndex == NoIndex then indexes
        else indexes + componentIndex
      }

    touchedComponents.foldLeft(componentItems) {
      (items, componentIndex) =>
        val itemIndex =
          input.components(componentIndex)
            .find(storageIndex => storage(storageIndex).item != NoIndex)
            .map(storageIndex => storage(storageIndex).item)
            .getOrElse(NoIndex)

        items.updated(componentIndex, itemIndex)
    }
