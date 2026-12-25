package services.simulation.dense

import cats.syntax.all.*
import scala.annotation.tailrec
import scala.collection.immutable.Queue

/** IndustrialPlanner 46b0491 (MIT), topology/compiler.ts 和 factorio-dense-simulation-kernel.ts。
  * 输入竞争用边索引，输出等待用物理连接索引。
  */
private[dense] object DenseNativeRouteCompiler:
  private type Lane = (Int, Int, Boolean)

  def policies(plan: DenseNativeTransportPlan): Either[String, Map[String, DenseNativeEdgePolicy]] =
    val edges = plan.routing.edges
    def lane(node: Int, portId: String): Lane =
      val port = plan.topology.ports(portId)
      (node, port.kind, port.isPipe)
    def source(e: DenseNativeEdgePlan): Lane = lane(e.sourceNode, e.sourcePortId)
    def target(e: DenseNativeEdgePlan): Lane = lane(e.targetNode, e.targetPortId)
    val outputs = edges.groupBy(source)
    val inputs = edges.indices.toVector.groupBy(i => target(edges(i)))
    // 同一物理端口可投影到多个仓储节点。上游按边顺序写入组归属，最后一次生效。
    val laneByGroup = edges.iterator.map(e => e.target.groupIndex -> target(e)).toMap
    def period(node: Int): Int =
      plan.devices(plan.nodeDeviceIndexes(node)).period.getOrElse(1)

    edges.traverse { edge =>
      val contenders = inputs(laneByGroup(edge.target.groupIndex)).filter { i =>
        edges(i).targetPriorityGroup <= edge.targetPriorityGroup
      }
      val candidates = outputs(source(edge))
      val higher = candidates.map(_.sourcePriorityGroup).distinct
        .filter(_ < edge.sourcePriorityGroup)
        .flatMap(priority => candidates.filter(_.sourcePriorityGroup == priority))
        .map(_.physicalConnectionId).distinct
      val a = period(edge.sourceNode)
      val b = period(edge.targetNode)
      val merged = a.toLong / BigInt(a).gcd(BigInt(b)).toLong * b
      Either.cond(
        merged > 0 && merged <= Int.MaxValue,
        edge.id -> DenseNativeEdgePolicy(
          priority = edge.targetPriorityGroup,
          period = merged.toInt,
          higherPhysicalConnectionIds = higher,
          inputCompetitors = Some(if contenders.size > 1 then contenders else Vector.empty)
        ),
        "运输周期超出范围 " + edge.id
      )
    }.map(_.toMap)

  def warehouseSlots(plan: DenseNativeTransportPlan): Vector[Int] =
    val byItem = plan.slots.configs.indices.iterator.flatMap { i =>
      val device = plan.devices(plan.nodeDeviceIndexes(plan.slotNodeIndexes(i)))
      val item = plan.slots.slotLocks(i)
      Option.when(device.definitionId == DenseVirtualWarehouse.DeviceId && item >= 0)(item -> i)
    }.toMap
    plan.names.itemIds.indices.toVector.map(i => byItem.getOrElse(i, -1))

  /** 仅专用管道格共享流体锁，分流器、汇流器和准入口均断开连通分量。 */
  def pipeStorage(plan: DenseNativeTransportPlan): Vector[Vector[Int]] =
    val topology = plan.topology
    val pipeCells = topology.transportCells.filter(_.isPipe).map(_.deviceId).toSet
    val ids = plan.devices.filter(d => d.strictLogistics && pipeCells(d.id)).map(_.id)
    val allowed = ids.toSet
    val neighbors = topology.connections.flatMap { connection =>
      val a = topology.ports(connection.sourcePortId).deviceId
      val b = topology.ports(connection.targetPortId).deviceId
      if allowed(a) && allowed(b) then Vector(a -> b, b -> a) else Vector.empty
    }.groupMap(_._1)(_._2)

    @tailrec
    def visit(queue: Queue[String], seen: Set[String]): Set[String] =
      queue.dequeueOption match
        case None => seen
        case Some((id, tail)) =>
          val next = neighbors.getOrElse(id, Vector.empty).filterNot(seen).distinct
          visit(tail.enqueueAll(next), seen ++ next)

    val groups = ids.foldLeft((Set.empty[String], Vector.empty[Vector[Int]])) {
      case (state @ (seen, components), id) =>
        if seen(id) then state
        else
          val members = visit(Queue(id), Set(id))
          val roots = members.toVector.sorted
            .flatMap(device => plan.deviceNodeIndexes(plan.names.deviceIndexById(device)))
            .flatMap(node => plan.nodes(node).slots)
            .sortBy(i => plan.names.slotIds(i))
            .map(i => plan.slots.slotStorage(i)).distinct
          (seen ++ members, components :+ roots)
    }._2
    groups.zipWithIndex.sortBy(pair => "transport-component:" + pair._2).map(_._1)

  def initialItems(
      components: Vector[Vector[Int]],
      storage: Vector[DenseStorage]
  ): Either[String, Vector[Int]] =
    components.zipWithIndex.traverse { case (roots, index) =>
      val items = roots.map(i => storage(i)).filter(_.count > 0).map(_.item).distinct
      Either.cond(items.size <= 1, items.headOption.getOrElse(-1),
        s"管道连通分量 $index 含有多种初始物品")
    }
