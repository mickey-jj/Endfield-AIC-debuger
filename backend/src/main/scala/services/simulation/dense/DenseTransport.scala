// SPDX-License-Identifier: MIT
// Upstream revision: 46b0491749740b232f9bc352a1990c6135a6c1b1

package services.simulation.dense

import scala.annotation.tailrec
import scala.collection.immutable.{BitSet, Map, Set, Vector}

/** 单个物理 tick 的外部运输阶段。
  *
  * 每次调用仅使用传入的阶段前快照。所有搬运依次提交到新的不可变状态，
  * 后续选路和输入竞争检查立即观察到此前的搬运结果。
  *
  * 覆盖范围包括路由顺位、物理连接互斥、输出优先级回退、输入优先级、
  * 槽位选择、共享储藏、预占、容量组、独立槽容量、仓库根槽及线路物料身份刷新。
  *
  * 当前交换契约存在以下边界。
  *
  * 1. period 视为两个端点合并后的物理周期，按 tick % period == 0
  *    判断相位。period <= 1 表示每个 tick 均可搬运。
  * 2. priority 为目标端口优先级。higherPhysical 为已编译的输出端
  *    高优先级物理连接集合。输入竞争优先使用上游导出的 inputCompetitors，
  *    未提供时按目标节点近似划分输入物流通道。
  * 3. slotIgnoreStock 为已经解析代理链后的有效视图属性。
  * 4. 共享容量组按实际储藏索引查询，独立容量按槽位视图索引查询。
  *    slotCapacities 已包含调用方解析后的仓库有效容量。
  * 5. 未提供区域出口、区域存款、配方状态、设备活跃标志及脏索引数据。
  *    默认不执行这些子系统。allow 可补充逐边逐物料准入和放行判断。
  * 6. 未设置的路由组不参与游标旋转，顺位为 0。
  *    未设置物理连接索引的边各自拥有独立的单次搬运额度。
  *
  * 根据给定源码片段实现，未在本地执行编译或上游差分测试。
  */
object DenseTransport:

  private val NoneIndex: Int = -1

  /** 使用默认准入规则执行一次运输阶段。 */
  def run(input: DenseTransportInput): DenseTransportResult =
    run(input, (_, _, _) => true)

  /** allow 的参数依次为当前快照、原始边索引、物料索引。
    *
    * 竞争候选检查也会调用 allow，因此回调应为纯函数。
    * 当前快照的 moves 已包含本 tick 前面完成的所有搬运。
    * 游标在整个搬运阶段保持不变，直到所有扫描结束才统一旋转。
    */
  def run(
      input: DenseTransportInput,
      allow: (DenseTransportResult, Int, Int) => Boolean
  ): DenseTransportResult =
    new Tick(input, allow).execute()

  private final case class Route(
      index: Int,
      edge: DenseEdge,
      sourceRank: Int,
      targetRank: Int
  ):
    val physicalKey: Int =
      if edge.physical == NoneIndex then -index - 1
      else edge.physical

  private final case class State(
      result: DenseTransportResult,
      usedPhysical: Set[Int],
      movedPorts: Map[Int, BitSet]
  )

  private final class Tick(
      input: DenseTransportInput,
      allow: (DenseTransportResult, Int, Int) => Boolean
  ):

    /** 仅用于兼容未提供逐视图容量的旧快照。 */
    private lazy val infiniteWarehouseRoots: Set[Int] =
      input.warehouseSlots
        .filter(slot => slot >= 0 && ignoreStock(slot))
        .toSet

    /** 保持原始边索引，所有顺位均使用 tick 开始时的游标计算。 */
    private val routes: Vector[Route] =
      input.edges.zipWithIndex.map { case (edge, index) =>
        Route(
          index = index,
          edge = edge,
          sourceRank = routingRank(edge.sourceGroup, edge.sourcePort),
          targetRank = routingRank(edge.targetGroup, edge.targetPort)
        )
      }

    /** 等价于先遍历 sourceRank，再遍历 targetRank，桶内保持原始顺序。 */
    private val scanOrder: Vector[Route] =
      routes.sortBy(route =>
        (route.sourceRank, route.targetRank, route.index)
      )

    /** 未导出竞争 lane 时，按目标节点近似构建候选表。 */
    private lazy val inputLanes: Map[Int, Vector[Route]] =
      routes
        .filter(_.edge.targetGroup != NoneIndex)
        .groupBy(_.edge.targetNode)

    /** 只预编译静态竞争关系，库存、相位和物理额度在每次检查时重新读取。
      *
      * 上游导出的竞争索引直接引用原始 edges，允许跨优先组竞争。
      * 显式空向量表示没有竞争候选，仅 None 使用节点近似。
      */
    private val earlierInputs: Vector[Vector[Route]] =
      routes.map { current =>
        val edge = current.edge

        val candidates =
          edge.inputCompetitors match
            case Some(indexes) =>
              indexes.map(index => routes(index))

            case None if edge.targetGroup == NoneIndex =>
              Vector.empty[Route]

            case None =>
              inputLanes.getOrElse(edge.targetNode, Vector.empty[Route])

        candidates.filter { candidate =>
          val other = candidate.edge

          if other.priority < edge.priority then true
          else if other.priority > edge.priority then false
          else
            val earlierTarget =
              other.targetGroup != edge.targetGroup ||
                candidate.targetRank < current.targetRank

            earlierTarget &&
              candidate.sourceRank <= current.sourceRank
        }
      }

    def execute(): DenseTransportResult =
      val initial = State(
        result = DenseTransportResult(
          storage = input.storage,
          cursors = input.cursors,
          moves = Vector.empty,
          componentItems = input.componentItems
        ),
        usedPhysical = Set.empty[Int],
        movedPorts = Map.empty[Int, BitSet]
      )

      val completed = runPasses(initial, fallback = false)

      completed.result.copy(
        cursors = rotateCursors(completed.movedPorts)
      )

    private def ignoreStock(slot: Int): Boolean =
      input.slotIgnoreStock(slot)

    private def normalizedCursor(group: Int, count: Int): Int =
      val cursor = input.cursors(group)

      if cursor == NoneIndex || count == 0 then 0
      else Math.floorMod(cursor, count)

    private def routingRank(group: Int, port: Int): Int =
      if group == NoneIndex || port == NoneIndex then 0
      else
        val count = input.groupPorts(group).length

        if count == 0 then 0
        else
          val cursor = normalizedCursor(group, count)
          Math.floorMod(port - cursor, count)

    /** 有进展就重新启动正常优先级扫描。
      * 正常扫描无进展后执行一次回退扫描。
      * 回退扫描也无进展时结束。
      */
    @tailrec
    private def runPasses(
        state: State,
        fallback: Boolean
    ): State =
      val next = scanOrder.foldLeft(state) { (current, route) =>
        attempt(current, route, fallback)
      }

      if next.result.moves.length > state.result.moves.length then
        runPasses(next, fallback = false)
      else if !fallback then
        runPasses(next, fallback = true)
      else next

    private def attempt(
        state: State,
        route: Route,
        fallback: Boolean
    ): State =
      availableTransfer(state, route, fallback) match
        case None => state

        case Some(movement) =>
          if hasAvailableEarlierInput(state, route, fallback) then
            state
          else
            commit(state, route, movement)

    /** 当前边和竞争边共用同一套物理额度、优先级、相位及选槽检查。 */
    private def availableTransfer(
        state: State,
        route: Route,
        fallback: Boolean
    ): Option[DenseMovement] =
      val edge = route.edge

      if state.usedPhysical.contains(route.physicalKey) then None
      else if !fallback && hasUnspentHigherPriority(state, edge) then
        None
      else if !atCurrentPhase(edge) then None
      else selectTransfer(state.result, route)

    private def hasUnspentHigherPriority(
        state: State,
        edge: DenseEdge
    ): Boolean =
      edge.higherPhysical.exists { physical =>
        physical != NoneIndex &&
          !state.usedPhysical.contains(physical)
      }

    private def atCurrentPhase(edge: DenseEdge): Boolean =
      edge.period <= 1 || input.tick % edge.period == 0

    /** 高优先级输入不受不同来源设备输出顺位的限制。
      *
      * 同级候选同时受目标组内顺位及来源输出顺位限制。
      * 此处仅检查候选能否实际搬运，不递归执行候选的输入仲裁。
      */
    private def hasAvailableEarlierInput(
        state: State,
        route: Route,
        fallback: Boolean
    ): Boolean =
      earlierInputs(route.index).exists { candidate =>
        availableTransfer(state, candidate, fallback).nonEmpty
      }

    private def edgeAcceptsItem(
        edge: DenseEdge,
        item: Int
    ): Boolean =
      if edge.excluded.contains(item) then false
      else
        edge.acceptKind match
          case 1 =>
            (input.itemDomains(item) & edge.acceptValue) != 0
          case 2 =>
            edge.acceptValue == item
          case _ =>
            false

    /** 按节点原始槽位顺序寻找第一组可完成搬运的源槽和目标槽。 */
    private def selectTransfer(
        result: DenseTransportResult,
        route: Route
    ): Option[DenseMovement] =
      val edge = route.edge
      val sourceSlots = input.nodes(edge.sourceNode).slots
      val targetNode = input.nodes(edge.targetNode)

      @tailrec
      def search(offset: Int): Option[DenseMovement] =
        if offset >= sourceSlots.length then None
        else
          val sourceSlot = sourceSlots(offset)
          val sourceStorage = input.slotStorage(sourceSlot)
          val source = result.storage(sourceStorage)
          val item = source.item

          val sourceAvailable =
            item != NoneIndex &&
              (ignoreStock(sourceSlot) ||
                source.count > source.reserved) &&
              edgeAcceptsItem(edge, item) &&
              allow(result, route.index, item)

          if !sourceAvailable then
            search(offset + 1)
          else
            val targetSlot =
              if targetNode.warehouseSink then
                selectWarehouseSlot(result, item)
              else
                selectTargetSlot(result, targetNode.slots, item)

            if targetSlot == NoneIndex then
              search(offset + 1)
            else
              Some(
                DenseMovement(
                  edge = route.index,
                  source = sourceSlot,
                  target = targetSlot,
                  item = item
                )
              )

      search(0)

    /** 仓库入口使用物料到仓库根槽的直接映射。 */
    private def selectWarehouseSlot(
        result: DenseTransportResult,
        item: Int
    ): Int =
      val slot =
        input.warehouseSlots.lift(item).getOrElse(NoneIndex)

      if slot != NoneIndex && canTargetReceive(result, slot, item) then
        slot
      else NoneIndex

    /** 同一节点内，已有同物料槽位具有绝对选择优先权。
      *
      * 即使前面存在可用空槽，一旦遇到已有同物料槽位且该槽不可接收，
      * 当前物料也必须立即失败，避免同一物料占据多个输入槽。
      */
    private def selectTargetSlot(
        result: DenseTransportResult,
        slots: Vector[Int],
        item: Int
    ): Int =
      @tailrec
      def search(offset: Int, firstEmpty: Int): Int =
        if offset >= slots.length then firstEmpty
        else
          val slot = slots(offset)
          val storageIndex = input.slotStorage(slot)
          val currentItem = result.storage(storageIndex).item

          if currentItem == item then
            if canTargetReceive(result, slot, item) then slot
            else NoneIndex
          else
            val nextEmpty =
              if firstEmpty == NoneIndex &&
                  currentItem == NoneIndex &&
                  canTargetReceive(result, slot, item)
              then slot
              else firstEmpty

            search(offset + 1, nextEmpty)

      search(0, NoneIndex)

    private def canTargetReceive(
        result: DenseTransportResult,
        slot: Int,
        item: Int
    ): Boolean =
      val storageIndex = input.slotStorage(slot)
      val currentItem = result.storage(storageIndex).item
      val lock = input.slotLocks(slot)

      (lock == NoneIndex || lock == item) &&
        (input.slotDomains(slot) & input.itemDomains(item)) != 0 &&
        (currentItem == NoneIndex || currentItem == item) &&
        hasRemainingCapacity(result.storage, slot, storageIndex) &&
        componentAccepts(result.componentItems, storageIndex, item)

    private def componentAccepts(
        componentItems: Vector[Int],
        storageIndex: Int,
        item: Int
    ): Boolean =
      val component = input.storageComponent(storageIndex)

      if component == NoneIndex then true
      else
        val current = componentItems(component)
        current == NoneIndex || current == item

    /** 容量检查发生在源槽消费之前。
      *
      * 共享容量组按实际储藏索引读取，组内占用量包括预占库存。
      * 未分组的储藏使用目标槽位视图的有效容量。
      * 使用 Long 比较容量并累加库存，避免 Int 溢出。
      */
    private def hasRemainingCapacity(
        storage: Vector[DenseStorage],
        slot: Int,
        storageIndex: Int
    ): Boolean =
      if input.slotCapacities.isEmpty &&
          infiniteWarehouseRoots.contains(slot)
      then true
      else
        val group = input.slotCapacityGroups(storageIndex)

        if group == NoneIndex then
          input.slotCapacities.forall { capacities =>
            storage(storageIndex).count.toLong < capacities(slot)
          }
        else
          val occupied =
            input.capacityGroupStorage(group).foldLeft(0L) {
              (total, member) =>
                total + storage(member).count.toLong
            }

          occupied < input.capacityGroupLimits(group).toLong

    /** 按上游外部运输的顺序消费、生产、刷新线路并记录物理额度。
      *
      * 源和目标可能映射到同一储藏。生产步骤必须读取消费后的储藏，
      * 不能分别从旧快照计算两个更新，也不能额外禁止共享储藏搬运。
      */
    private def commit(
        state: State,
        route: Route,
        movement: DenseMovement
    ): State =
      val sourceIndex = input.slotStorage(movement.source)
      val targetIndex = input.slotStorage(movement.target)
      val unlimited = ignoreStock(movement.source)

      val consumed =
        if unlimited then state.result.storage
        else
          consume(
            state.result.storage,
            sourceIndex,
            movement.item
          )

      val produced =
        produce(consumed, targetIndex, movement.item)

      val sourceRefreshed =
        refreshComponent(
          produced,
          state.result.componentItems,
          sourceIndex
        )

      val targetRefreshed =
        refreshComponent(
          produced,
          sourceRefreshed,
          targetIndex
        )

      require(
        unlimited ||
          produced(sourceIndex).count >= produced(sourceIndex).reserved,
        "Dense transfer consumed reserved recipe input."
      )

      val edge = route.edge

      val sourceMarked =
        markPort(
          state.movedPorts,
          edge.sourceGroup,
          edge.sourcePort
        )

      val targetMarked =
        markPort(
          sourceMarked,
          edge.targetGroup,
          edge.targetPort
        )

      State(
        result = state.result.copy(
          storage = produced,
          moves = state.result.moves :+ movement,
          componentItems = targetRefreshed
        ),
        usedPhysical = state.usedPhysical + route.physicalKey,
        movedPorts = targetMarked
      )

    private def consume(
        storage: Vector[DenseStorage],
        storageIndex: Int,
        item: Int
    ): Vector[DenseStorage] =
      val current = storage(storageIndex)

      require(
        current.item == item &&
          current.count >= 1 &&
          current.count > current.reserved,
        s"Dense storage $storageIndex cannot consume item $item."
      )

      val remaining = current.count - 1

      storage.updated(
        storageIndex,
        current.copy(
          item = if remaining == 0 then NoneIndex else item,
          count = remaining
        )
      )

    private def produce(
        storage: Vector[DenseStorage],
        storageIndex: Int,
        item: Int
    ): Vector[DenseStorage] =
      val current = storage(storageIndex)

      require(
        current.item == NoneIndex || current.item == item,
        s"Dense storage $storageIndex cannot mix item $item."
      )

      storage.updated(
        storageIndex,
        current.copy(
          item = item,
          count = Math.addExact(current.count, 1)
        )
      )

    /** 线路身份只由正库存成员决定，空线路解除物料绑定。 */
    private def refreshComponent(
        storage: Vector[DenseStorage],
        componentItems: Vector[Int],
        storageIndex: Int
    ): Vector[Int] =
      val component = input.storageComponent(storageIndex)

      if component == NoneIndex then componentItems
      else
        val item =
          input.components(component).foldLeft(NoneIndex) {
            (selected, member) =>
              val candidate = storage(member)

              if candidate.count <= 0 then selected
              else
                require(
                  selected == NoneIndex || selected == candidate.item,
                  s"Dense transport component $component contains mixed items."
                )

                candidate.item
          }

        if componentItems(component) == item then componentItems
        else componentItems.updated(component, item)

    /** 已搬运端口仅用于最终旋转游标，不构成节点级或端口级互斥。 */
    private def markPort(
        moved: Map[Int, BitSet],
        group: Int,
        port: Int
    ): Map[Int, BitSet] =
      if group == NoneIndex || port == NoneIndex then moved
      else
        val ports = moved.getOrElse(group, BitSet.empty)
        moved.updated(group, ports + port)

    /** 从旧游标开始跳过断开端口和本 tick 已搬运端口。
      *
      * 未发生搬运的组保持原值。
      * 全部端口均被跳过时，归一化顺位绕回原点，保留原始游标值。
      */
    private def rotateCursors(
        moved: Map[Int, BitSet]
    ): Vector[Int] =
      input.cursors.zipWithIndex.map { case (original, group) =>
        moved.get(group) match
          case None => original

          case Some(portsMoved) =>
            val connected = input.groupPorts(group)
            val count = connected.length

            if count == 0 || portsMoved.isEmpty then original
            else
              val cursor = normalizedCursor(group, count)

              @tailrec
              def seek(rank: Int, port: Int): Int =
                if rank >= count then cursor
                else if connected(port) && !portsMoved.contains(port) then
                  port
                else
                  val nextPort =
                    if port + 1 == count then 0
                    else port + 1

                  seek(rank + 1, nextPort)

              val next = seek(0, cursor)

              if next == cursor then original
              else next
      }
