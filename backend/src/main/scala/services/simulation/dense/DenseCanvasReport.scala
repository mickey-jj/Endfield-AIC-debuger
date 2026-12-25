package services.simulation.dense

import cats.effect.IO
import io.circe.{Json, JsonObject}
import io.circe.syntax.*
import scala.collection.immutable.{Map, Vector}
import io.circe.syntax.*
import services.registry.objects.Catalog
import services.simulation.objects.ConditionChange

/**
 * 旧主画布 dense 路径的逐拍采样报告。
 *
 * fold 的 consume 只在采样拍构造投影，其余拍只累计搬运行数：
 *   - sampleStride 控制 <=1440 个时间线样本；
 *   - detailStride 控制保留完整 dense 帧的数量（含首尾拍），
 *     供设备详情页展示槽位、通道配方、准入计数与供电状态。
 *
 * 样本是 dense 原生字段的紧凑投影，不再复刻旧 Trace 语义：
 *   devices[id] = {powerStatus, channels: {channelId: {recipeId, state,
 *     progressSeconds, desiredSeconds}}, inputs, outputs}
 *   routes[routeId] = {items: [itemId], occupied: [count]}
 *   warehouse = {stock: {itemId: count}, producedPerMinute, consumedPerMinute}
 *
 * 事件在样本粒度上差分：设备从可运行变为阻塞（存在 waiting-output
 * 通道）或断电时记录一条事件，恢复时同样记录。粒度为采样间隔。
 */
object DenseCanvasReport:

  final case class Request(
      revision: Long,
      layout: services.blueprint.objects.FactoryLayout,
      seconds: Int
  )

  final case class Outcome(
      revision: Long,
      baseId: String,
      seconds: Int,
      issues: Vector[DenseCanvasDocument.CanvasIssue],
      schedule: Vector[(Int, String, Boolean)],
      routes: Vector[DenseCanvasDocument.RouteInfo],
      supplyRates: Map[String, Int],
      timeline: Vector[Json],
      events: Vector[Json],
      detailFrames: Vector[(Int, Json)],
      detailStride: Int,
      sampleIntervalMs: Long,
      clockMs: Long,
      transferCount: Long,
      finalFrame: Option[Json],
      nativeTopology: Json,
      document: BlueprintDocument,
      warehouseDeposits: Map[String, Long] = Map.empty,
      warehouseDraws: Map[String, Long] = Map.empty,
      totalPowerDemandKw: Double = 0.0,
      poolTimeline: Vector[Json] = Vector.empty
  )

  private val MaxSamples = 1440
  private val MaxDetailFrames = 120

  /** dense 静态目录（classpath 资源）。 */
  def catalog: IO[Json] = DenseSimulation.catalog

  /** 把 dense 采样投影为回放结构（与前端 workbench 的投影一致，供工作区用）。
    * statuses 由 powerStatus 与通道状态推导；lineItems 来自路由槽位内容；
    * blockedLines 为满载堵塞判定。 */
  def adapterTrace(outcome: Outcome): Json =
    val samples = outcome.timeline.map { sample =>
      val devices = sample.hcursor.downField("devices").focus.flatMap(_.asObject)
        .getOrElse(JsonObject.empty)
      val statuses = devices.toVector.map { case (id, device) =>
        id -> Json.fromString(deviceStatus(device))
      }.toMap
      val progress = devices.toVector.flatMap { case (id, device) =>
        val channels = device.hcursor.downField("channels").focus.flatMap(_.asObject)
          .getOrElse(JsonObject.empty).toVector
        val perRecipe = channels.flatMap { case (_, channel) =>
          for
            recipe <- channel.hcursor.get[String]("recipeId").toOption if recipe.nonEmpty
            progress <- channel.hcursor.get[Long]("progressSeconds").toOption
          yield recipe -> Json.fromLong(progress * 1000L)
        }
        if perRecipe.isEmpty then Vector.empty
        else Vector(id -> Json.fromFields(perRecipe))
      }.toMap
      val inputs = devices.toVector.collect { case (id, device) if buffer(device, "input").nonEmpty =>
        id -> fieldsJson(buffer(device, "input"))
      }.toMap
      val outputs = devices.toVector.collect { case (id, device) if buffer(device, "output").nonEmpty =>
        id -> fieldsJson(buffer(device, "output"))
      }.toMap
      val routes = sample.hcursor.downField("routes").focus.flatMap(_.asObject)
        .getOrElse(JsonObject.empty)
      val lineItems = routes.toVector.flatMap { case (routeId, route) =>
        val items = route.hcursor.downField("items").focus.flatMap(_.asArray).getOrElse(Vector.empty)
        if items.isEmpty then Vector.empty
        else Vector(routeId -> Json.fromValues(items))
      }.toMap
      val blocked = routes.toVector.collect {
        case (routeId, route) if routeJam(route) => routeId
      }
      Json.obj(
        "atMs" -> sample.hcursor.get[Long]("atMs").getOrElse(0L).asJson,
        "statuses" -> Json.fromFields(statuses),
        "progressMs" -> Json.fromFields(progress),
        "deviceInputs" -> Json.fromFields(inputs),
        "deviceOutputs" -> Json.fromFields(outputs),
        "lineItems" -> Json.fromFields(lineItems),
        "blockedLines" -> Json.fromValues(blocked.map(Json.fromString)),
        "stock" -> sample.hcursor.downField("warehouse").downField("stock").focus
          .getOrElse(Json.Null),
        "warehouse" -> sample.hcursor.downField("warehouse").focus.getOrElse(Json.Null)
      )
    }
    val last = outcome.timeline.lastOption
    val endState = last.map { sample =>
      val devices = sample.hcursor.downField("devices").focus.flatMap(_.asObject)
        .getOrElse(JsonObject.empty)
      devices.toVector.map { case (id, device) =>
        Json.obj(
          "id" -> Json.fromString(id),
          "status" -> Json.fromString(deviceStatus(device)),
          "inputs" -> fieldsJson(buffer(device, "input")),
          "outputs" -> fieldsJson(buffer(device, "output"))
        )
      }
    }.getOrElse(Vector.empty)
    val events = outcome.events
    Json.obj(
      "order" -> Json.fromString("Dense"),
      "clockMs" -> Json.fromLong(outcome.clockMs),
      "samples" -> Json.fromValues(samples),
      "devices" -> Json.fromValues(endState),
      "lines" -> Json.arr(),
      "events" -> Json.fromValues(events),
      "warehouses" -> Json.obj("regional" -> (last.map(sample =>
        sample.hcursor.downField("warehouse").focus.getOrElse(Json.Null)).getOrElse(Json.Null)))
    )

  private def deviceStatus(device: Json): String =
    if device.hcursor.get[String]("powerStatus").toOption.contains("out-of-power-range") then
      "PausedPower"
    else
      val channels = device.hcursor.downField("channels").focus.flatMap(_.asObject)
        .getOrElse(JsonObject.empty).toVector
      val waiting = channels.exists { case (_, channel) =>
        channel.hcursor.get[String]("state").toOption.contains("waiting-output")
      }
      val running = channels.exists { case (_, channel) =>
        (channel.hcursor.get[Long]("progressSeconds").toOption.getOrElse(0L)) > 0L
      }
      if waiting then "OutputBlocked" else if running then "Running" else "Idle"

  private def buffer(device: Json, keyword: String): Map[String, Long] =
    device.hcursor.downField("slotItems").focus.flatMap(_.asArray).getOrElse(Vector.empty)
      .foldLeft(Map.empty[String, Long]) { (acc, slot) =>
        val group = slot.hcursor.get[String]("storageGroupId").toOption.getOrElse("")
        val item = slot.hcursor.get[String]("itemType").toOption.getOrElse("")
        val count = slot.hcursor.get[Long]("count").toOption.getOrElse(0L)
        if group.toLowerCase.contains(keyword) && item.nonEmpty && count > 0 then
          acc.updated(item, acc.getOrElse(item, 0L) + count)
        else acc
      }

  private def fieldsJson(items: Map[String, Long]): Json =
    Json.fromFields(items.toVector.sortBy(_._1).map { case (item, count) =>
      item -> Json.fromLong(count)
    })

  private def routeJam(route: Json): Boolean =
    val items = route.hcursor.downField("items").focus.flatMap(_.asArray).getOrElse(Vector.empty)
    val occupied = route.hcursor.downField("occupied").focus.flatMap(_.asArray).getOrElse(Vector.empty)
    items.nonEmpty && items.size == occupied.size &&
      occupied.forall(count => count.hcursor.get[Long]("count").toOption.getOrElse(0L) > 0L)

  def run(
      request: Request,
      catalog: Catalog,
      denseCatalog: Json,
      mapping: DenseCanvasMapping.Mapping,
      extraChanges: List[ConditionChange] = Nil,
      seedStock: Map[String, Long] = Map.empty,
      onSample: Option[Json => Unit] = None,
      onFrame: Option[((Int, Json)) => Unit] = None
  ): IO[Outcome] =
    val poolSlots: Vector[(String, String, Boolean)] =
      // 共享池槽位：(实体, 存储组, 是否出货侧)。出货侧 = 取货口指定了物品的
      // 仓库绑定设备；入货侧 = 产物入库的存货口。
      DenseCanvasDocument.convert(request.layout, catalog, denseCatalog, mapping) match
        case Right(converted) =>
          converted.document.slotLinks.flatMap { link =>
            val draw = request.layout.devices
              .find(_.id == link.source.entityId).exists(_.portItems.nonEmpty)
            Vector((link.source.entityId, link.source.storageSlotGroupId, draw))
          }
        case Left(_) => Vector.empty
    for
      converted <- DenseSimulation.checked(
        DenseCanvasDocument.convert(request.layout, catalog, denseCatalog, mapping))
      assembly <- DenseSimulation.checked(
        DenseNativeRunAssembly.assemble(denseCatalog, ResourcePlacement.fromLegacy(converted.document.asJson, request.layout)))
      rate = assembly.recipe.standardTickRate
      totalTicks = request.seconds * rate
      sampleStride = math.max(1, totalTicks / MaxSamples)
      detailStride = math.max(sampleStride, math.max(1, totalTicks / MaxDetailFrames))
      deviceIndexes = assembly.runtime.deviceOrder.zipWithIndex.toMap
      schedule = (converted.schedule.map(change =>
        (change.tick, change.entityId, change.hasPower)) ++
        extraChanges.map(change =>
          (msToTick(change.atMs, rate), change.device, change.powered))).collect {
        case (tick, entityId, Some(hasPower)) => (tick, entityId, hasPower)
      }
      state <- DenseSimulation.fold(
        assembly, denseCatalog, request.seconds, State.empty,
        schedule
      ) { (acc, frame) =>
        IO {
          val tick = frame.hcursor.get[Int]("tickNumber").getOrElse(0)
          val next = acc.record(frame, sampleStride, detailStride, rate, converted.routes, seedStock, poolSlots)
          if tick % sampleStride == 0 then onSample.foreach(callback =>
            callback(next.samples.last))
          if next.detailCount != acc.detailCount then onFrame.foreach(callback =>
            callback(next.details.last._1, next.details.last._2))
          next
        }
      }
    yield
      Outcome(
        revision = request.revision,
        baseId = converted.baseId,
        seconds = request.seconds,
        issues = converted.issues,
        schedule = schedule,
        routes = converted.routes.map(info => DenseCanvasDocument.RouteInfo(info.routeId, info.segmentIds, info.pipe)),
        supplyRates = converted.supplyRates,
        timeline = state.samples,
        events = state.events,
        detailFrames = state.details,
        detailStride = detailStride,
        sampleIntervalMs = sampleStride * 1000L / rate,
        clockMs = request.seconds * 1000L,
        transferCount = state.transfers,
        finalFrame = state.lastFrame,
        nativeTopology = Json.obj(
          "deviceCount" -> Json.fromInt(assembly.runtime.deviceOrder.size),
          "routeCount" -> Json.fromInt(converted.routes.size),
          "transferCount" -> Json.fromLong(state.transfers)
        ),
        document = converted.document,
        warehouseDeposits = state.deposits,
        warehouseDraws = state.draws,
        totalPowerDemandKw = assembly.powerByDevice.values.map(_.demand).sum,
        poolTimeline = state.poolTimeline
      )

  private final case class State(
      samples: Vector[Json],
      events: Vector[Json],
      details: Vector[(Int, Json)],
      transfers: Long,
      lastFrame: Option[Json],
      previousSample: Option[Json],
      detailCount: Int,
      deposits: Map[String, Long] = Map.empty,
      draws: Map[String, Long] = Map.empty,
      poolTimeline: Vector[Json] = Vector.empty,
      routeJamCounts: Map[String, Int] = Map.empty
  ):
    def record(frame: Json, sampleStride: Int, detailStride: Int, rate: Int,
        routes: Vector[DenseCanvasDocument.RouteInfo],
        seedStock: Map[String, Long],
        poolSlots: Vector[(String, String, Boolean)]): State =
      val tick = frame.hcursor.get[Int]("tickNumber").getOrElse(0)
      val transferItems = frame.hcursor.downField("transfers").focus.flatMap(_.asArray)
        .getOrElse(Vector.empty)
      val moved = transferItems.size.toLong
      // 共享池记账：出货侧槽位移出 = draw；入货侧槽位移入 = deposit。
      // 槽位显示 id 形如 device:<实体>/node:<存储组>/slot:<槽>。
      val updated = transferItems.foldLeft(this) { (current, transfer) =>
        val source = transfer.hcursor.get[String]("sourceSlotId").getOrElse("")
        val target = transfer.hcursor.get[String]("targetSlotId").getOrElse("")
        val item = transfer.hcursor.get[String]("itemType").getOrElse("")
        if item.isEmpty then current
        else
          val hit = poolSlots.find { case (entityId, groupId, draw) =>
            val prefix = s"device:$entityId/node:$groupId/"
            if draw then source.startsWith(prefix) else target.startsWith(prefix)
          }
          hit match
            case Some((_, _, true)) =>
              current.copy(draws = current.draws.updated(item,
                current.draws.getOrElse(item, 0L) + 1))
            case Some((_, _, false)) =>
              current.copy(deposits = current.deposits.updated(item,
                current.deposits.getOrElse(item, 0L) + 1))
            case None => current
      }
      val withPool =
        if tick % sampleStride == 0 then
          val items = seedStock.keySet ++ updated.deposits.keySet ++ updated.draws.keySet
          val stock = items.map { item =>
            item -> (seedStock.getOrElse(item, 0L) + updated.deposits.getOrElse(item, 0L) -
              updated.draws.getOrElse(item, 0L))
          }.toMap
          val atMs = tick * 1000L / rate
          updated.copy(poolTimeline = updated.poolTimeline :+ Json.obj(
            "atMs" -> Json.fromLong(atMs),
            "stock" -> Json.fromFields(stock.toVector.sortBy(_._1).map { case (item, count) =>
              item -> Json.fromLong(count)
            })
          ))
        else updated
      val next = withPool.copy(
        transfers = withPool.transfers + moved,
        lastFrame = Some(frame)
      )
      val withDetail =
        if next.detailCount < MaxDetailFrames && (tick % detailStride == 0 || tick == 0) then
          next.copy(details = next.details :+ ((tick, frame)), detailCount = next.detailCount + 1)
        else next
      if tick % sampleStride == 0 then
        val sample = project(frame, routes)
        val atMs = tick * 1000L / rate
        val (jamEvents, jamCounts) = routeJamEvents(sample, withDetail.routeJamCounts, tick, atMs)
        val withEvents = withDetail.previousSample.fold(
          withDetail.copy(events = withDetail.events ++ jamEvents, routeJamCounts = jamCounts)) { previous =>
          withDetail.copy(
            events = withDetail.events ++ diffEvents(tick, atMs, previous, sample) ++ jamEvents,
            routeJamCounts = jamCounts)
        }
        withEvents.copy(samples = withEvents.samples :+ sample, previousSample = Some(sample))
      else withDetail

  private object State:
    val empty: State = State(Vector.empty, Vector.empty, Vector.empty, 0L, None, None, 0)

  private def msToTick(atMs: Long, rate: Int): Int =
    val perTickMs = 1000L / rate.toLong
    math.max(0L, (atMs + perTickMs - 1L) / perTickMs).toInt

  /** 样本：dense 原生字段的紧凑投影。 */
  private def project(frame: Json, routes: Vector[DenseCanvasDocument.RouteInfo]): Json =
    val devices = frame.hcursor.downField("devices").focus.flatMap(_.asObject)
      .getOrElse(JsonObject.empty)
    val projected = devices.toVector.map { case (id, device) =>
      val power = device.hcursor.get[String]("powerStatus").toOption
      val channels = device.hcursor.downField("channelRecipes").focus.flatMap(_.asObject)
        .getOrElse(JsonObject.empty).toVector.map { case (channelId, channel) =>
        val recipe = channel.hcursor.get[String]("recipeId").toOption.getOrElse("")
        val state = channel.hcursor.get[String]("state").toOption.getOrElse("")
        val progress = channel.hcursor.get[Long]("progressSeconds").toOption.getOrElse(0L)
        val desired = channel.hcursor.get[Long]("desiredSeconds").toOption.getOrElse(0L)
        channelId -> Json.obj(
          "recipeId" -> Json.fromString(recipe),
          "state" -> Json.fromString(state),
          "progressSeconds" -> Json.fromLong(progress),
          "desiredSeconds" -> Json.fromLong(desired)
        )
      }
      val (inputs, outputs) = bufferSums(device)
      id -> Json.obj(
        "powerStatus" -> power.map(Json.fromString).getOrElse(Json.Null),
        "channels" -> Json.fromFields(channels),
        "inputs" -> itemsJson(inputs),
        "outputs" -> itemsJson(outputs)
      )
    }
    val routeJson = routes.map { info =>
      val items = Vector.newBuilder[Json]
      val occupied = Vector.newBuilder[Json]
      info.segmentIds.foreach { segmentId =>
        devices(segmentId).foreach { segment =>
          segment.hcursor.downField("slotItems").focus.flatMap(_.asArray).getOrElse(Vector.empty)
            .foreach { slot =>
              slot.hcursor.get[String]("itemType").toOption.foreach(item =>
                if item.nonEmpty then items += Json.fromString(item))
              slot.hcursor.get[Long]("count").toOption.foreach(count =>
                occupied += Json.fromLong(count))
            }
        }
      }
      info.routeId -> Json.obj(
        "items" -> Json.fromValues(items.result()),
        "occupied" -> Json.fromValues(occupied.result())
      )
    }
    val warehouse = frame.hcursor.downField("warehouseStats").downField("items").focus
      .flatMap(_.asObject).getOrElse(JsonObject.empty)
    val stock = warehouse.toVector.flatMap { case (itemId, entry) =>
      entry.hcursor.get[Long]("warehouseCount").toOption.collect {
        case count if count > 0 => itemId -> Json.fromLong(count)
      }
    }
    val throughput = warehouse.toVector.flatMap { case (itemId, entry) =>
      for
        produced <- entry.hcursor.get[Long]("producedPerMinute").toOption
        consumed <- entry.hcursor.get[Long]("consumedPerMinute").toOption
        if produced > 0 || consumed > 0
      yield itemId -> Json.obj(
        "producedPerMinute" -> Json.fromLong(produced),
        "consumedPerMinute" -> Json.fromLong(consumed)
      )
    }
    val elapsedSeconds = frame.hcursor.get[Double]("elapsedSimulationSeconds").toOption.getOrElse(0.0)
    Json.obj(
      "atMs" -> Json.fromLong((elapsedSeconds * 1000.0).toLong),
      "devices" -> Json.fromFields(projected),
      "routes" -> Json.fromFields(routeJson),
      "warehouse" -> Json.obj(
        "stock" -> Json.fromFields(stock),
        "throughput" -> Json.fromFields(throughput)
      )
    )

  private def bufferSums(device: Json): (Map[String, Long], Map[String, Long]) =
    device.hcursor.downField("slotItems").focus.flatMap(_.asArray).getOrElse(Vector.empty)
      .foldLeft((Map.empty[String, Long], Map.empty[String, Long])) { case ((inputs, outputs), slot) =>
        val count = slot.hcursor.get[Long]("count").toOption.getOrElse(0L)
        val item = slot.hcursor.get[String]("itemType").toOption.getOrElse("")
        if item.isEmpty || count <= 0 then (inputs, outputs)
        else slot.hcursor.get[String]("storageGroupId").toOption.getOrElse("") match
          case group if group.toLowerCase.contains("input") =>
            (inputs.updated(item, inputs.getOrElse(item, 0L) + count), outputs)
          case group if group.toLowerCase.contains("output") =>
            (inputs, outputs.updated(item, outputs.getOrElse(item, 0L) + count))
          case _ => (inputs, outputs)
      }

  private def itemsJson(items: Map[String, Long]): Json =
    Json.fromFields(items.toVector.sortBy(_._1).map { case (item, count) =>
      item -> Json.fromLong(count)
    })

  /** 样本粒度事件：供电与阻塞状态变化。 */
  private val JamThreshold = 8

  /** 管线满载持续满 JamThreshold 个采样才计堵塞；恢复时计解除。 */
  private def routeJamEvents(sample: Json, previousCounts: Map[String, Int], tick: Int,
      atMs: Long): (Vector[Json], Map[String, Int]) =
    val routes = sample.hcursor.downField("routes").focus.flatMap(_.asObject)
      .getOrElse(JsonObject.empty)
    val events = Vector.newBuilder[Json]
    val keys = previousCounts.keySet ++ routes.keys
    val next = keys.toVector.sorted.flatMap { routeId =>
      val route = routes(routeId).getOrElse(Json.Null)
      val jammed = routeJam(route)
      val count = previousCounts.getOrElse(routeId, 0)
      if jammed then
        if count + 1 == JamThreshold then
          events += event(tick, atMs, routeId, "OutputBlocked", "线路满载，下游拒绝流动")
        Some(routeId -> (count + 1))
      else
        if count >= JamThreshold then
          events += event(tick, atMs, routeId, "Resolved", "线路恢复流动")
        None
    }.toMap
    (events.result(), next)

  private def diffEvents(tick: Int, atMs: Long, previous: Json, current: Json): Vector[Json] =
    val prevDevices = deviceStates(previous)
    val currDevices = deviceStates(current)
    val events = Vector.newBuilder[Json]
    (prevDevices.keySet ++ currDevices.keySet).toVector.sorted.foreach { id =>
      val before = prevDevices.get(id)
      val after = currDevices.get(id)
      if before != after then
        val blockedBefore = before.exists(_._1)
        val blockedAfter = after.exists(_._1)
        val powerBefore = before.map(_._2).getOrElse("")
        val powerAfter = after.map(_._2).getOrElse("")
        if blockedAfter && !blockedBefore then
          events += event(tick, atMs, id, "OutputBlocked", "通道等待输出，输出被下游拒绝")
        if !blockedAfter && blockedBefore then
          events += event(tick, atMs, id, "Resolved", "输出恢复")
        if powerAfter == "out-of-power-range" && powerBefore != "out-of-power-range" then
          events += event(tick, atMs, id, "PausedPower", "设备离开供电范围")
        if powerAfter != "out-of-power-range" && powerBefore == "out-of-power-range" then
          events += event(tick, atMs, id, "PowerRestored", "供电恢复")
    }
    events.result()

  private def event(tick: Int, atMs: Long, device: String, status: String, details: String): Json =
    Json.obj(
      "tick" -> Json.fromInt(tick),
      "atMs" -> Json.fromLong(atMs),
      "device" -> Json.fromString(device),
      "status" -> Json.fromString(status),
      "details" -> Json.fromString(details)
    )

  /** (blocked, powerStatus) */
  private def deviceStates(sample: Json): Map[String, (Boolean, String)] =
    sample.hcursor.downField("devices").focus.flatMap(_.asObject)
      .getOrElse(JsonObject.empty).toVector.map { case (id, device) =>
        val blocked = device.hcursor.downField("channels").focus.flatMap(_.asObject)
          .getOrElse(JsonObject.empty).toVector.exists { case (_, channel) =>
            channel.hcursor.get[String]("state").toOption.contains("waiting-output")
          }
        val power = device.hcursor.get[String]("powerStatus").toOption.getOrElse("")
        id -> ((blocked, power))
      }.toMap
