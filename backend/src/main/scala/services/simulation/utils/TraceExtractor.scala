package services.simulation.utils

import io.circe.{Json, JsonObject}
import io.circe.syntax.*

/**
 * Pure per-tick arbitration trace extractor scoped strictly to requested entity IDs.
 * Emits zero overhead and no JSON key when targetEntityIds is empty.
 */
object TraceExtractor:
  final case class PortMeta(
      portKey: String,
      deviceEntityId: String,
      priorityGroup: Option[Int]
  )

  final case class EdgeMeta(
      edgeIndex: Int,
      sourceEntityId: String,
      targetEntityId: String,
      sourcePortKey: String,
      targetPortKey: String,
      sourceSlotIndex: Int,
      targetSlotIndex: Int,
      sourceStorageIndex: Int,
      targetStorageIndex: Int,
      targetSlotDomain: Int,
      targetSlotCapacity: Long,
      targetCapacityGroup: Int,
      targetCapacityGroupLimit: Int,
      targetCapacityGroupStorages: Vector[Int],
      targetPriorityGroup: Option[Int],
      sourcePriorityGroup: Option[Int],
      admissionTargetIndex: Int,
      admissionLimit: Int,
      admissionPerWindowLimit: Int
  )

  final case class ChannelMeta(
      channelIndex: Int,
      deviceEntityId: String,
      channelId: String,
      producer: Boolean,
      consumptionChannel: Boolean,
      transportPeriodTicks: Int,
      ingredientSlotIndexes: Vector[Int],
      candidates: Vector[RecipeMeta]
  )

  final case class RecipeMeta(
      recipeId: String,
      inputs: Vector[(Int, Int)] // (itemIndex, requiredAmount)
  )

  final case class StorageCell(item: Int, count: Int, reserved: Int)

  final case class MoveInfo(
      edgeIndex: Int,
      itemIndex: Int
  )

  final case class RecipeEventInfo(
      kind: String,
      deviceEntityId: String,
      channelId: String,
      recipeId: String,
      blockedReason: Option[String]
  )

  final case class ChannelStatusInfo(
      channelIndex: Int,
      state: String
  )

  final case class AdmissionInfo(
      count: Int,
      windowCount: Int
  )

  final case class Context(
      targetEntityIds: Set[String],
      itemIds: Vector[String],
      itemDomains: Vector[Int],
      slotStorage: Vector[Int],
      slotIgnoreStock: Vector[Boolean],
      slotLocks: Vector[Int],
      edgesByTargetEntity: Map[String, Vector[EdgeMeta]],
      edgesBySourceEntity: Map[String, Vector[EdgeMeta]],
      edgeByIndex: Map[Int, EdgeMeta],
      competingTargetEdges: Map[String, Int],
      competingSourceEdges: Map[String, Int],
      channelsByEntity: Map[String, Vector[ChannelMeta]]
  )

  private def eventObj(
      kind: String,
      reason: String,
      portId: Option[String] = None,
      channelId: Option[String] = None,
      recipeId: Option[String] = None,
      itemId: Option[String] = None,
      amount: Option[Int] = None,
      priorityGroup: Option[Int] = None
  ): Json =
    val base = Vector(
      "kind" -> kind.asJson,
      "reason" -> reason.asJson
    )
    val extras = Vector(
      portId.map("portId" -> _.asJson),
      channelId.map("channelId" -> _.asJson),
      recipeId.map("recipeId" -> _.asJson),
      itemId.map("itemId" -> _.asJson),
      amount.map("amount" -> _.asJson),
      priorityGroup.map("priorityGroup" -> _.asJson)
    ).flatten
    Json.fromFields(base ++ extras)

  private def itemName(ctx: Context, itemIndex: Int): String =
    if itemIndex >= 0 && itemIndex < ctx.itemIds.size then ctx.itemIds(itemIndex)
    else s"item:$itemIndex"

  private def rejectReason(
      ctx: Context,
      edge: EdgeMeta,
      sourceCell: StorageCell,
      targetCell: StorageCell,
      storage: Vector[StorageCell],
      admissions: Vector[AdmissionInfo]
  ): String =
    val itemDomain = ctx.itemDomains.lift(sourceCell.item).getOrElse(0)
    val targetIgnore = ctx.slotIgnoreStock.lift(edge.targetSlotIndex).getOrElse(false)
    val lockedItem = ctx.slotLocks.lift(edge.targetSlotIndex).getOrElse(-1)
    val admissionBlocked =
      if edge.admissionTargetIndex < 0 then false
      else
        admissions.lift(edge.admissionTargetIndex).exists { info =>
          (edge.admissionLimit >= 0 && info.count >= edge.admissionLimit) ||
          (edge.admissionPerWindowLimit >= 0 && info.windowCount >= edge.admissionPerWindowLimit)
        }
    val groupFull =
      if edge.targetCapacityGroup < 0 || edge.targetCapacityGroupLimit <= 0 then false
      else
        val used = edge.targetCapacityGroupStorages.foldLeft(0L) { (sum, idx) =>
          sum + storage.lift(idx).map(_.count.toLong).getOrElse(0L)
        }
        used >= edge.targetCapacityGroupLimit.toLong

    if (itemDomain & edge.targetSlotDomain) == 0 then
      "物料相态或类型与目标端口不符"
    else if lockedItem >= 0 && lockedItem != sourceCell.item then
      s"目标槽位已锁定其他物料 (${itemName(ctx, lockedItem)})"
    else if !targetIgnore && targetCell.item >= 0 && targetCell.item != sourceCell.item then
      s"目标槽位已被 ${itemName(ctx, targetCell.item)} 占用"
    else if !targetIgnore && edge.targetSlotCapacity > 0 && targetCell.count.toLong >= edge.targetSlotCapacity then
      "目标槽位已满"
    else if !targetIgnore && groupFull then
      "目标共享容量组已满"
    else if admissionBlocked then
      "准入口配额或限流窗口已满"
    else
      "本拍未获搬运仲裁（优先级或上游让行）"

  def buildContext(
      targetEntityIds: Set[String],
      itemIds: Vector[String],
      itemDomains: Vector[Int],
      slotStorage: Vector[Int],
      slotIgnoreStock: Vector[Boolean],
      slotLocks: Vector[Int],
      edges: Vector[EdgeMeta],
      channels: Vector[ChannelMeta]
  ): Context =
    val relevantEdges = edges.filter(e =>
      targetEntityIds.contains(e.targetEntityId) || targetEntityIds.contains(e.sourceEntityId)
    )
    val byTarget = edges.filter(e => targetEntityIds.contains(e.targetEntityId)).groupBy(_.targetEntityId)
    val bySource = edges.filter(e => targetEntityIds.contains(e.sourceEntityId)).groupBy(_.sourceEntityId)
    val edgeMap = relevantEdges.map(e => e.edgeIndex -> e).toMap
    val competingIn = edges.groupMapReduce(e => s"${e.targetEntityId}|${e.targetPortKey}")(_ => 1)(_ + _)
    val competingOut = edges.groupMapReduce(e => s"${e.sourceEntityId}|${e.sourcePortKey}")(_ => 1)(_ + _)
    val relevantChannels = channels.filter(c => targetEntityIds.contains(c.deviceEntityId)).groupBy(_.deviceEntityId)
    Context(
      targetEntityIds = targetEntityIds,
      itemIds = itemIds,
      itemDomains = itemDomains,
      slotStorage = slotStorage,
      slotIgnoreStock = slotIgnoreStock,
      slotLocks = slotLocks,
      edgesByTargetEntity = byTarget,
      edgesBySourceEntity = bySource,
      edgeByIndex = edgeMap,
      competingTargetEdges = competingIn,
      competingSourceEdges = competingOut,
      channelsByEntity = relevantChannels
    )

  def extract(
      ctx: Context,
      storage: Vector[StorageCell],
      moves: Vector[MoveInfo],
      recipeEvents: Vector[RecipeEventInfo],
      channelStatuses: Map[Int, String],
      poweredByEntity: Map[String, Boolean],
      admissions: Vector[AdmissionInfo]
  ): JsonObject =
    val movedEdges = moves.map(_.edgeIndex).toSet

    val moveEvents: Vector[(String, Json)] = moves.flatMap { move =>
      ctx.edgeByIndex.get(move.edgeIndex).toVector.flatMap { edge =>
        val item = itemName(ctx, move.itemIndex)
        val accept =
          if ctx.targetEntityIds.contains(edge.targetEntityId) then
            val acceptEv = edge.targetEntityId -> eventObj(
              kind = "port-accept",
              reason = s"接收 $item",
              portId = Some(edge.targetPortKey),
              itemId = Some(item),
              amount = Some(1),
              priorityGroup = edge.targetPriorityGroup
            )
            val priorityEv = edge.targetPriorityGroup.toVector.collect {
              case pg if ctx.competingTargetEdges.getOrElse(s"${edge.targetEntityId}|${edge.targetPortKey}", 0) > 1 =>
                edge.targetEntityId -> eventObj(
                  kind = "priority-hit",
                  reason = s"入港命中优先组 $pg",
                  portId = Some(edge.targetPortKey),
                  itemId = Some(item),
                  amount = Some(1),
                  priorityGroup = Some(pg)
                )
            }
            Vector(acceptEv) ++ priorityEv
          else Vector.empty

        val sourcePriority =
          if ctx.targetEntityIds.contains(edge.sourceEntityId) then
            edge.sourcePriorityGroup.toVector.collect {
              case pg if ctx.competingSourceEdges.getOrElse(s"${edge.sourceEntityId}|${edge.sourcePortKey}", 0) > 1 =>
                edge.sourceEntityId -> eventObj(
                  kind = "priority-hit",
                  reason = s"出港命中优先组 $pg",
                  portId = Some(edge.sourcePortKey),
                  itemId = Some(item),
                  amount = Some(1),
                  priorityGroup = Some(pg)
                )
            }
          else Vector.empty

        accept ++ sourcePriority
      }
    }

    val rejectEvents: Vector[(String, Json)] = ctx.edgesByTargetEntity.toVector.flatMap { (entityId, edges) =>
      edges.flatMap { edge =>
        if movedEdges.contains(edge.edgeIndex) then None
        else
          val src = storage.lift(edge.sourceStorageIndex).getOrElse(StorageCell(-1, 0, 0))
          val dst = storage.lift(edge.targetStorageIndex).getOrElse(StorageCell(-1, 0, 0))
          if src.item >= 0 && src.count > 0 then
            val item = itemName(ctx, src.item)
            Some(entityId -> eventObj(
              kind = "port-reject",
              reason = rejectReason(ctx, edge, src, dst, storage, admissions),
              portId = Some(edge.targetPortKey),
              itemId = Some(item),
              amount = Some(1),
              priorityGroup = edge.targetPriorityGroup
            ))
          else None
      }
    }

    val recipeTraceEvents: Vector[(String, Json)] = recipeEvents.flatMap { ev =>
      if !ctx.targetEntityIds.contains(ev.deviceEntityId) then None
      else ev.kind match
        case "started" =>
          Some(ev.deviceEntityId -> eventObj(
            kind = "recipe-start",
            reason = s"满足原料条件，开批加工 ${ev.recipeId}",
            channelId = Some(ev.channelId),
            recipeId = Some(ev.recipeId)
          ))
        case "blocked" =>
          val reason = ev.blockedReason match
            case Some("transfer-phase")     => "等待传送相位"
            case Some("output-unavailable") => "输出槽位已满或无可用输出位"
            case Some(other)                => s"输出阻塞：$other"
            case None                       => "输出阻塞"
          Some(ev.deviceEntityId -> eventObj(
            kind = "output-blocked",
            reason = reason,
            channelId = Some(ev.channelId),
            recipeId = Some(ev.recipeId)
          ))
        case _ => None
    }

    val starvedEvents: Vector[(String, Json)] = ctx.channelsByEntity.toVector.flatMap { (entityId, channels) =>
      if !poweredByEntity.getOrElse(entityId, true) then Vector.empty
      else
        channels.flatMap { ch =>
          if ch.consumptionChannel || ch.transportPeriodTicks > 0 || !ch.producer || ch.candidates.isEmpty then None
          else if channelStatuses.getOrElse(ch.channelIndex, "idle") != "idle" then None
          else
            val availableByItem = ch.ingredientSlotIndexes.foldLeft(Map.empty[Int, Long]) { (acc, slotIdx) =>
              val stIdx = ctx.slotStorage.lift(slotIdx).getOrElse(-1)
              val cell = if stIdx >= 0 then storage.lift(stIdx) else None
              val ignore = ctx.slotIgnoreStock.lift(slotIdx).getOrElse(false)
              cell match
                case Some(c) if c.item >= 0 =>
                  val avail = if ignore then Long.MaxValue / 4 else math.max(0L, c.count.toLong - c.reserved.toLong)
                  val current = acc.getOrElse(c.item, 0L)
                  acc.updated(c.item, math.min(Long.MaxValue / 4, current + avail))
                case _ => acc
            }
            val anySatisfied = ch.candidates.exists { r =>
              r.inputs.forall { (itemIdx, req) =>
                availableByItem.getOrElse(itemIdx, 0L) >= req.toLong
              }
            }
            if anySatisfied then None
            else
              val sample = ch.candidates.head
              val missing = sample.inputs.find { (itemIdx, req) =>
                availableByItem.getOrElse(itemIdx, 0L) < req.toLong
              }
              missing.map { (itemIdx, req) =>
                val avail = availableByItem.getOrElse(itemIdx, 0L)
                val item = itemName(ctx, itemIdx)
                entityId -> eventObj(
                  kind = "recipe-starved",
                  reason = s"缺料：需要 $item ×$req，可用 $avail",
                  channelId = Some(ch.channelId),
                  recipeId = Some(sample.recipeId),
                  itemId = Some(item),
                  amount = Some(math.max(0, req - avail.toInt))
                )
              }
        }
    }

    val grouped = (moveEvents ++ rejectEvents ++ recipeTraceEvents ++ starvedEvents).groupMap(_._1)(_._2)
    JsonObject.fromIterable(grouped.toVector.sortBy(_._1).map { (id, items) =>
      id -> Json.fromValues(items)
    })
