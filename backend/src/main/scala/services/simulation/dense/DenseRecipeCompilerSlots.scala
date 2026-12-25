package services.simulation.dense

import cats.syntax.all.*
import scala.annotation.tailrec

/**
 * 配方专用的静态槽位布局。
 *
 * 配方端点始终来自 DenseStorageGroupNodeBinding 的配方角色。
 * 不使用物流端口方向替代 ingredientNodeIds / productNodeIds。
 */
private[dense] final case class DenseRecipeCompilerSlots(
    runtime: DenseRuntimeNodeTopology,
    slotOrder: Vector[String],
    slotIndexById: Map[String, Int],
    slotStorageIndexes: Vector[Int],
    groupsByDeviceAndSourceId: Map[(String, String), Vector[String]],
    groupsByDeviceId: Map[String, Vector[String]]
):
  import DenseRecipeStatic.*

  private def resolveGroup(
      deviceId: String,
      sourceGroupId: String,
      path: String
  ): Result[String] =
    val local = groupsByDeviceAndSourceId
      .getOrElse((deviceId, sourceGroupId), Vector.empty)

    val compiled = groupsByDeviceId
      .getOrElse(deviceId, Vector.empty)
      .filter(_ == sourceGroupId)

    (local ++ compiled).distinct match
      case Vector(groupId) =>
        Right(groupId)

      case Vector() =>
        fail(
          DenseRecipeCompileError.UnresolvedReference,
          path,
          s"设备 $deviceId 无法解析存储组 $sourceGroupId。"
        )

      case candidates =>
        fail(
          DenseRecipeCompileError.InvalidTopology,
          path,
          s"存储组 $sourceGroupId 存在多个绑定 ${candidates.mkString(", ")}。"
        )

  private def binding(
      deviceId: String,
      groupId: String,
      path: String
  ): Result[DenseStorageGroupNodeBinding] =
    runtime.nodeBindingsByStorageGroupId.get(groupId) match
      case Some(value) =>
        Right(value)

      case None =>
        val nodes = runtime.deviceNodes(deviceId)
          .filter(_.storageSlotGroupId == groupId)

        nodes match
          case Vector(node) if node.synthetic && !node.isSplit =>
            Right(
              DenseStorageGroupNodeBinding.single(
                node.id,
                node.inputPortIds.nonEmpty,
                node.outputPortIds.nonEmpty
              )
            )

          case _ =>
            fail(
              DenseRecipeCompileError.UnresolvedReference,
              path,
              s"存储组 $groupId 缺少配方节点绑定。"
            )

  private def resolveNodeIds(
      deviceId: String,
      groupIds: Vector[String],
      ingredient: Boolean,
      path: String
  ): Result[Vector[String]] =
    groupIds.traverse { sourceGroupId =>
      for
        groupId <- resolveGroup(deviceId, sourceGroupId, path)
        groupBinding <- binding(deviceId, groupId, path)
        nodeIds =
          if ingredient then groupBinding.ingredientNodeIds
          else groupBinding.productNodeIds
        _ <- check(
          nodeIds.nonEmpty,
          DenseRecipeCompileError.InvalidTopology,
          path,
          s"存储组 $sourceGroupId 的配方角色未绑定节点。"
        )
        _ <- nodeIds.traverse_ { nodeId =>
          runtime.nodes.get(nodeId) match
            case None =>
              fail(
                DenseRecipeCompileError.UnresolvedReference,
                path,
                s"无法解析配方节点 $nodeId。"
              )

            case Some(node) =>
              check(
                node.deviceId == deviceId &&
                  node.storageSlotGroupId == groupId,
                DenseRecipeCompileError.InvalidTopology,
                path,
                s"节点 $nodeId 不属于设备 $deviceId 的存储组 $groupId。"
              )
        }
      yield nodeIds
    }.map(_.flatten.distinct)

  def collect(
      deviceId: String,
      groupIds: Vector[String],
      ingredient: Boolean,
      path: String
  ): Result[Vector[Int]] =
    for
      nodeIds <- resolveNodeIds(deviceId, groupIds, ingredient, path)
      indexes <- nodeIds.traverse { nodeId =>
        runtime.nodes.get(nodeId).toRight(
          DenseRecipeCompileError(
            DenseRecipeCompileError.UnresolvedReference,
            path,
            s"无法解析节点 $nodeId。"
          )
        ).flatMap { node =>
          node.slotIds.traverse { slotId =>
            for
              view <- runtime.slots.get(slotId).toRight(
                DenseRecipeCompileError(
                  DenseRecipeCompileError.UnresolvedReference,
                  path,
                  s"无法解析槽位视图 $slotId。"
                )
              )
              _ <- check(
                view.nodeId == nodeId,
                DenseRecipeCompileError.InvalidTopology,
                path,
                s"槽位视图 $slotId 不属于节点 $nodeId。"
              )
              index <- slotIndexById.get(slotId).toRight(
                DenseRecipeCompileError(
                  DenseRecipeCompileError.UnresolvedReference,
                  path,
                  s"槽位 $slotId 不在统一索引布局中。"
                )
              )
            yield index
          }
        }
      }
    yield DenseRecipeChannel.distinctStorageSlots(
      indexes.flatten,
      slotStorageIndexes
    )

  def singleSourceGroup(
      deviceId: String,
      path: String
  ): Result[String] =
    val groups = runtime.deviceNodes(deviceId)
      .map(_.sourceStorageSlotGroupId)
      .distinct

    groups match
      case Vector(groupId) =>
        Right(groupId)

      case _ =>
        unsupported(
          path,
          s"设备 $deviceId 具有 ${groups.size} 个存储组，" +
            "隐式转运通道需要明确的输入、输出存储组声明。"
        )

private[dense] object DenseRecipeCompilerSlots:
  import DenseRecipeStatic.*

  /**
   * physical 区分物理槽位与没有 compiledSlotId 的合成槽位。
   * side 保留 share-cap 拆分的两份独立库存。
   */
  private final case class StorageKey(
      physical: Boolean,
      id: String,
      side: String
  )

  /**
   * 不可变并查集。按集合大小合并，避免长链递归。
   */
  private final case class StoragePartition(
      parent: Vector[Int],
      sizes: Vector[Int]
  ):
    @tailrec
    final def root(index: Int): Int =
      val next = parent(index)
      if next == index then index
      else root(next)

    def union(left: Int, right: Int): StoragePartition =
      val a = root(left)
      val b = root(right)

      if a == b then this
      else
        val (large, small) =
          if sizes(a) > sizes(b) ||
              (sizes(a) == sizes(b) && a < b)
          then (a, b)
          else (b, a)

        StoragePartition(
          parent.updated(small, large),
          sizes.updated(large, sizes(large) + sizes(small))
        )

  private object StoragePartition:
    def empty(size: Int): StoragePartition =
      StoragePartition(
        Vector.tabulate(size)(identity),
        Vector.fill(size)(1)
      )

  private def storageKeys(
      topology: DenseTopology,
      runtime: DenseRuntimeNodeTopology,
      order: Vector[String]
  ): Result[Vector[StorageKey]] =
    val sharedViews = runtime.splitLinks
      .filter(_.sharesAll)
      .flatMap(link => link.sourceSlotIds ++ link.targetSlotIds)
      .toSet

    order.traverse { slotId =>
      val path = s"runtime.slots.$slotId"

      for
        slot <- runtime.slots.get(slotId).toRight(
          DenseRecipeCompileError(
            DenseRecipeCompileError.UnresolvedReference,
            path,
            "槽位视图不存在。"
          )
        )
        node <- runtime.nodes.get(slot.nodeId).toRight(
          DenseRecipeCompileError(
            DenseRecipeCompileError.UnresolvedReference,
            path,
            s"槽位所属节点 ${slot.nodeId} 不存在。"
          )
        )
        _ <- check(
          slot.id == slotId &&
            node.slotIds.contains(slotId) &&
            slot.storageSlotGroupId == node.storageSlotGroupId,
          DenseRecipeCompileError.InvalidTopology,
          path,
          "槽位视图与节点的反向引用不一致。"
        )
        alias = slot.compiledSlotId.flatMap(topology.slotAliases.get)
        _ <- check(
          slot.canonicalSlotId.forall(id => alias.forall(_ == id)),
          DenseRecipeCompileError.InvalidTopology,
          path,
          "canonicalSlotId 与物理槽位别名不一致。"
        )
        physicalId = slot.canonicalSlotId.orElse(alias).orElse(slot.compiledSlotId)
        _ <- check(
          slot.synthetic || physicalId.nonEmpty,
          DenseRecipeCompileError.InvalidTopology,
          path,
          "普通槽位缺少物理槽位引用。"
        )
        _ <- physicalId.traverse_ { id =>
          check(
            topology.slots.contains(id),
            DenseRecipeCompileError.UnresolvedReference,
            path,
            s"物理槽位 $id 不存在。"
          )
        }
        side =
          if node.isSplit && !sharedViews.contains(slotId) then node.viewRole
          else ""
      yield StorageKey(
        physical = physicalId.nonEmpty,
        id = physicalId.getOrElse(slotId),
        side = side
      )
    }

  private def splitPairs(
      runtime: DenseRuntimeNodeTopology,
      indexById: Map[String, Int]
  ): Result[Vector[(Int, Int)]] =
    runtime.splitLinks.traverse { link =>
      val path = s"runtime.splitLinks.${link.id}"

      for
        _ <-
          if link.sharesAll || link.sharesCapacity then Right(())
          else unsupported(
            path,
            s"未支持的拆分槽位链接类型 ${link.linkType}。"
          )
        _ <- uniqueIds(
          link.sourceSlotIds,
          s"$path.sourceSlotIds",
          DenseRecipeCompileError.InvalidTopology
        )
        _ <- uniqueIds(
          link.targetSlotIds,
          s"$path.targetSlotIds",
          DenseRecipeCompileError.InvalidTopology
        )
        _ <- check(
          link.targetSlotIdBySourceSlotId.keySet == link.sourceSlotIds.toSet &&
            link.targetSlotIdBySourceSlotId.values.toSet ==
              link.targetSlotIds.toSet,
          DenseRecipeCompileError.InvalidTopology,
          path,
          "拆分槽位链接的端点列表与映射不一致。"
        )
        pairs <- link.sourceSlotIds.traverse { sourceId =>
          for
            targetId <- link.targetOf(sourceId).toRight(
              DenseRecipeCompileError(
                DenseRecipeCompileError.UnresolvedReference,
                path,
                s"源槽位 $sourceId 缺少目标槽位。"
              )
            )
            source <- indexById.get(sourceId).toRight(
              DenseRecipeCompileError(
                DenseRecipeCompileError.UnresolvedReference,
                path,
                s"无法解析源槽位 $sourceId。"
              )
            )
            target <- indexById.get(targetId).toRight(
              DenseRecipeCompileError(
                DenseRecipeCompileError.UnresolvedReference,
                path,
                s"无法解析目标槽位 $targetId。"
              )
            )
          yield source -> target
        }
      yield if link.sharesAll then pairs else Vector.empty[(Int, Int)]
    }.map(_.flatten)

  private def inferStorageIndexes(
      topology: DenseTopology,
      runtime: DenseRuntimeNodeTopology,
      order: Vector[String],
      indexById: Map[String, Int]
  ): Result[Vector[Int]] =
    for
      keys <- storageKeys(topology, runtime, order)
      pairs <- splitPairs(runtime, indexById)
      physicalGroups = keys.filter(_.physical).groupBy(_.id)
      ambiguous = physicalGroups.iterator.collect {
        case (id, group)
            if group.exists(_.side.isEmpty) &&
              group.exists(_.side.nonEmpty) =>
          id
      }.toVector.sorted
      _ <-
        if ambiguous.isEmpty then Right(())
        else unsupported(
          "slotStorageIndexes",
          "规范槽位同时具有独立拆分视图和未拆分视图，" +
            s"需要提供静态布局中的共享存储索引 ${ambiguous.mkString(", ")}。"
        )
      initial = StoragePartition.empty(order.size)
      grouped = keys.zipWithIndex.foldLeft(
        (initial, Map.empty[StorageKey, Int])
      ) { case ((partition, first), (key, index)) =>
        first.get(key) match
          case Some(previous) =>
            (partition.union(previous, index), first)

          case None =>
            (partition, first.updated(key, index))
      }._1
      linked = pairs.foldLeft(grouped) { case (partition, (left, right)) =>
        partition.union(left, right)
      }
      roots = order.indices.toVector.map(index => linked.root(index))
      compact = roots.distinct.zipWithIndex.toMap
    yield roots.map(root => compact(root))

  private def validateExplicitStorage(
      indexes: Vector[Int],
      runtime: DenseRuntimeNodeTopology,
      order: Vector[String],
      indexById: Map[String, Int]
  ): Result[Vector[Int]] =
    for
      _ <- check(
        indexes.size == order.size && indexes.forall(_ >= 0),
        DenseRecipeCompileError.InvalidLayout,
        "slotStorageIndexes",
        "共享存储索引数量必须与槽位数量一致，且所有索引必须非负。"
      )
      pairs <- splitPairs(runtime, indexById)
      _ <- pairs.traverse_ { case (left, right) =>
        check(
          indexes(left) == indexes(right),
          DenseRecipeCompileError.InvalidLayout,
          "slotStorageIndexes",
          s"share-all 端点 ${order(left)} 和 ${order(right)} 未共享同一存储。"
        )
      }
    yield indexes

  def build(
      topology: DenseTopology,
      runtime: DenseRuntimeNodeTopology,
      layout: DenseRecipeIndexLayout
  ): Result[DenseRecipeCompilerSlots] =
    val order = layout.slotOrder.getOrElse(runtime.slotOrder)
    val indexById = order.zipWithIndex.toMap

    for
      _ <- validateOrder(
        runtime.slotOrder,
        runtime.slots.keySet,
        "runtime.slotOrder"
      )
      _ <- validateOrder(order, runtime.slots.keySet, "slotOrder")
      _ <- validateOrder(
        runtime.nodeOrder,
        runtime.nodes.keySet,
        "runtime.nodeOrder"
      )
      nodes <- runtime.nodeOrder.traverse { id =>
        runtime.nodes.get(id).toRight(
          DenseRecipeCompileError(
            DenseRecipeCompileError.UnresolvedReference,
            s"runtime.nodes.$id",
            "节点不存在。"
          )
        )
      }
      _ <- nodes.traverse_ { node =>
        for
          _ <- check(
            topology.devices.contains(node.deviceId),
            DenseRecipeCompileError.InvalidTopology,
            s"runtime.nodes.${node.id}",
            s"所属设备 ${node.deviceId} 不存在。"
          )
          _ <- check(
            runtime.nodeIdsByDeviceId
              .getOrElse(node.deviceId, Vector.empty)
              .contains(node.id),
            DenseRecipeCompileError.InvalidTopology,
            s"runtime.nodes.${node.id}",
            "设备到节点的反向索引不一致。"
          )
          _ <- uniqueIds(
            node.slotIds,
            s"runtime.nodes.${node.id}.slotIds",
            DenseRecipeCompileError.InvalidTopology
          )
          _ <- node.slotIds.traverse_ { slotId =>
            check(
              runtime.slots.get(slotId).exists(_.nodeId == node.id),
              DenseRecipeCompileError.InvalidTopology,
              s"runtime.nodes.${node.id}.slotIds",
              s"槽位 $slotId 不存在或所属节点不一致。"
            )
          }
        yield ()
      }
      _ <- check(
        nodes.flatMap(_.slotIds).toSet == runtime.slots.keySet,
        DenseRecipeCompileError.InvalidTopology,
        "runtime.slots",
        "存在未归属节点的槽位视图。"
      )
      storage <- layout.slotStorageIndexes match
        case Some(indexes) =>
          validateExplicitStorage(indexes, runtime, order, indexById)

        case None =>
          inferStorageIndexes(topology, runtime, order, indexById)
      bySource = nodes
        .groupMap(node => (node.deviceId, node.sourceStorageSlotGroupId))(
          _.storageSlotGroupId
        )
        .view
        .mapValues(_.distinct)
        .toMap
      byDevice = nodes
        .groupMap(_.deviceId)(_.storageSlotGroupId)
        .view
        .mapValues(_.distinct)
        .toMap
    yield DenseRecipeCompilerSlots(
      runtime = runtime,
      slotOrder = order,
      slotIndexById = indexById,
      slotStorageIndexes = storage,
      groupsByDeviceAndSourceId = bySource,
      groupsByDeviceId = byDevice
    )

