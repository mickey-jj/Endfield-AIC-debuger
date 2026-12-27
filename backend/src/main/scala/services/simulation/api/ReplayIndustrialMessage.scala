package services.simulation.api

import cats.effect.IO
import cats.effect.std.Queue
import fs2.Stream
import io.circe.Json
import io.circe.syntax.*
import java.sql.Connection
import services.simulation.dense.{DenseGrid, DenseNativeRunAssembly, DenseSimulation}
import services.simulation.objects.apiTypes.ReplayRequest
import services.system.api.APIMessage

/** One assembly per run. Keep complete snapshots at declared ticks, never interpolate inventory. */
final case class ReplayIndustrialMessage(request: ReplayRequest) extends APIMessage[Stream[IO, Json]]:
  private def reject(message: String): Json =
    Json.obj("type" -> "rejected".asJson, "revision" -> request.revision.asJson, "verdict" -> "Rejected".asJson,
      "issues" -> Vector(message).asJson)

  def plan(connection: Option[Connection]): IO[Stream[IO, Json]] =
    IO.pure(Stream.eval(Queue.bounded[IO, Option[Json]](4)).flatMap { queue =>
      def emit(record: Json): IO[Unit] = queue.offer(Some(record))
      val producer = produce(emit).handleErrorWith { failure =>
        IO.println(failure.toString) *> emit(reject("仿真中断，请检查设备与蓝图配置。"))
      }.flatMap(_ => queue.offer(None))
      Stream.fromQueueNoneTerminated(queue, 1).concurrently(Stream.eval(producer))
    })

  private def checkStorage(assembly: DenseNativeRunAssembly.Assembly, catalog: Json): Either[String, DenseNativeRunAssembly.Assembly] =
    val domains = catalog.hcursor.get[Map[String, Int]]("itemDomains").getOrElse(Map.empty)
    val topology = assembly.topology
    val failures = for
      slot <- topology.slots.valuesIterator
      device <- topology.devices.get(slot.deviceId).iterator
      if Set("storager_1", "gas_storager_1", "liquid_storager_1", "unloader_1", "loader_1").contains(device.definitionId)
      item <- slot.definition.initialItemType.iterator
      mask <- slot.definition.itemFilterType.iterator
      if (domains.getOrElse(item, 0) & mask) == 0
    yield s"设备 ${device.sourceEntityId} 的 ${slot.storageSlotGroupDefinitionId} 无法存放 $item，请检查物料类型。"
    failures.nextOption().toLeft(assembly)

  // The device set is fixed for one assembly. Only omit snapshots identical to the previous tick.
  private final case class Cursor(total: Long, devices: Map[String, Json])
  // A frame-local dictionary. Never compare serialized strings or carry aliases across deltas.
  private def pack(devices: Map[String, Json], previous: Map[String, Json], frame: Json): Json =
    val distinct = devices.iterator.filterNot((id, value) => previous.get(id).contains(value))
      .toVector.groupMap(_._2)(_._1)
    val representatives = distinct.iterator.map((value, names) => names.head -> value).toVector
    val refs = distinct.iterator.flatMap((_, names) => names.tail.map(_ -> names.head.asJson)).toVector
    frame.mapObject(_.add("devices", Json.fromFields(representatives)).add("aliases", Json.fromFields(refs)))

  private def produce(emit: Json => IO[Unit]): IO[Unit] =
    DenseSimulation.catalog.flatMap { catalog =>
      val order = request.blueprint.hcursor.get[Vector[String]]("entityOrder").getOrElse(Vector.empty)
      val ids = request.blueprint.hcursor.downField("entities").keys.fold(Set.empty[String])(_.toSet)
      val count = order.size
      val changes = request.powerChanges.getOrElse(Vector.empty)
      if !request.blueprint.hcursor.get[Int]("schemaVersion").contains(7) then emit(reject("请先将蓝图转换为版本 7。"))
      else if count == 0 then emit(reject("请先放置设备。"))
      else if count != ids.size || order.toSet != ids then emit(reject("蓝图实体和放置顺序不一致。"))
      else if request.seconds < 1 || request.seconds.toLong * catalog.hcursor.get[Int]("standardTickRate").getOrElse(4) >= Int.MaxValue then emit(reject("时长须为正整数，且总拍数须小于 2147483647。"))
      else if changes.exists(c => !ids.contains(c.device) || c.powered.isEmpty || c.active.nonEmpty ||
          c.atMs < 0 || c.atMs > request.seconds.toLong * 1000L) then emit(reject("供电计划包含无效设备、时刻或状态。"))
      else DenseNativeRunAssembly.assemble(catalog, request.blueprint, request.strictBase.contains(true)).flatMap(checkStorage(_, catalog))
          .flatMap(a => DenseGrid.settings(request.blueprint, request.strictBase.contains(true)).map(a -> _)) match
        case Left(problem) => emit(reject(problem))
        case Right((assembly, gridSettings)) =>
          val rate = assembly.recipe.standardTickRate
          val ticks = request.seconds * rate
          val schedule = changes.sortBy(_.atMs).flatMap(c => c.powered.map(on =>
            (((c.atMs * rate + 999L) / 1000L).toInt, c.device, on)))
          val compact = request.compact.contains(true)
          val summaryOnly = request.summaryOnly.contains(true)
          val traceIds = request.traceEntityIds.getOrElse(Vector.empty).filter(_.nonEmpty).toSet
          val issues = assembly.runtime.diagnostics.map(_.message)
          val topology = assembly.topology
          val links = topology.connections.map { edge =>
            Json.arr(topology.devices(edge.sourceDeviceId).sourceEntityId.asJson,
              topology.devices(edge.targetDeviceId).sourceEntityId.asJson,
              edge.isPipe.asJson)
          }
          val priorities = if !request.diagnostics.contains(true) then Json.obj() else
            Json.fromFields(topology.ports.values.toVector.groupBy(_.deviceId).toVector.map { (id, ps) =>
              topology.devices(id).sourceEntityId -> Json.fromFields(ps.map { p =>
                (p.portGroupId + ":" + p.portDefinitionId) -> p.priorityGroup.asJson
              })
            })
          val header = Json.obj("type" -> "prepared".asJson, "revision" -> request.revision.asJson,
            "verdict" -> (if issues.isEmpty then "Accepted" else "Pending").asJson,
            "issues" -> issues.asJson, "rate" -> rate.asJson, "stride" -> 1.asJson,
            "priorities" -> priorities, "lastTick" -> ticks.asJson, "links" -> links.asJson)
          if summaryOnly then
            for
              _ <- emit(header)
              result <- DenseSimulation.foldSummary(assembly, catalog, request.blueprint, request.seconds, schedule, gridSettings) {
                (tickNumber, lastTick, totalTransfers) =>
                  emit(Json.obj(
                    "type" -> "progress".asJson,
                    "revision" -> request.revision.asJson,
                    "tickNumber" -> tickNumber.asJson,
                    "lastTick" -> lastTick.asJson,
                    "transfers" -> totalTransfers.asJson
                  ))
              }
              (totalTransfers, summary) = result
              _ <- emit(Json.obj(
                "type" -> "complete".asJson,
                "revision" -> request.revision.asJson,
                "transfers" -> totalTransfers.asJson,
                "summary" -> summary.toJson
              ))
            yield ()
          else
            for
              _ <- emit(header)
              cursor <- DenseSimulation.fold(
                assembly, catalog, request.seconds, Cursor(0L, Map.empty),
                schedule, request.diagnostics.contains(true), traceIds, gridSettings
              ) { (prev, frame) =>
                val updated = prev.total + frame.hcursor.get[Int]("transferCount").getOrElse(0)
                val delta = compact && prev.devices.nonEmpty
                val devices = if compact then frame.hcursor.downField("devices").focus.flatMap(_.asObject)
                  .fold(Map.empty[String, Json])(_.toMap) else Map.empty[String, Json]
                val body = if compact && request.intern.contains(true) then pack(devices, prev.devices, frame)
                  else if !delta then frame else frame.mapObject(_.add("devices",
                  Json.fromFields(devices.iterator.filterNot((id, value) => prev.devices.get(id).contains(value)).toVector)))
                emit(Json.obj("type" -> (if delta then "delta" else "frame").asJson,
                  "revision" -> request.revision.asJson,
                  "frame" -> body.mapObject(_.add("totalTransfers", updated.asJson)))).as(Cursor(updated, devices))
              }
              _ <- emit(Json.obj("type" -> "complete".asJson, "revision" -> request.revision.asJson,
                "transfers" -> cursor.total.asJson))
            yield ()
    }
