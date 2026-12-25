package services.simulation.utils

import io.circe.Json
import io.circe.syntax.*

/**
 * Pure immutable Scala accumulator for summaryOnly replays.
 * Computes the complete BackendSummary directly from typed DenseKernel outputs
 * without serializing per-tick device JSON snapshots.
 */
object SummaryAccumulator:
  final case class DeviceMeta(
      index: Int,
      entityId: String,
      definitionId: String,
      powerDemand: Double,
      producer: Boolean,
      isTransport: Boolean,
      transportCapacityPerMin: Option[Double],
      isStorager: Boolean,
      ingredientSlotIndexes: Vector[Int],
      storageSlotIndexes: Vector[Int],
      recipes: Vector[Vector[(Int, Int)]] // candidate recipe inputs: (itemIndex, requiredAmount)
  )

  final case class AreaMeta(
      name: String,
      entityIds: Set[String]
  )

  final case class Config(
      rate: Int,
      finiteWarehouse: Boolean,
      warehouseCap: Int,
      itemIds: Vector[String],
      devices: Vector[DeviceMeta],
      deviceIndexByEntity: Map[String, Int],
      supply: Map[String, Vector[String]],
      demand: Map[String, Vector[String]],
      areas: Vector[AreaMeta]
  )

  final case class Fault(tick: Int, path: Vector[String])

  final case class MajorEvent(
      tick: Int,
      kind: String,
      entityId: Option[String] = None,
      itemId: Option[String] = None,
      count: Option[Int] = None,
      mixed: Option[Boolean] = None
  )

  final case class WarehouseSample(tick: Int, stock: Map[String, Int])

  final case class WarehouseEntry(
      start: Int,
      count: Int,
      infinite: Boolean,
      cap: Option[Int]
  )

  final case class MachineState(
      active: Int = 0,
      powered: Int = 0,
      power: Int = 0,
      starved: Int = 0,
      blocked: Int = 0,
      faults: Map[String, Fault] = Map.empty,
      produced: Map[String, Long] = Map.empty,
      consumed: Map[String, Long] = Map.empty,
      recipes: Map[String, Long] = Map.empty,
      transport: Long = 0L,
      energy: Double = 0.0
  )

  final case class AreaState(
      name: String,
      entityCount: Int,
      produced: Map[String, Long] = Map.empty,
      consumed: Map[String, Long] = Map.empty,
      energy: Double = 0.0,
      powerFaultTicks: Long = 0L,
      blockedTicks: Long = 0L,
      starvedTicks: Long = 0L,
      activeTicks: Long = 0L
  )

  final case class SlotSnapshot(
      itemIndex: Int,
      count: Int,
      reserved: Int,
      ignoreStock: Boolean
  )

  final case class WarehouseItemSnapshot(
      itemId: String,
      count: Int,
      infinite: Boolean
  )

  final case class CommitInfo(
      entityId: String,
      recipeId: String,
      completed: Boolean,
      output: Vector[(String, Long)],
      input: Vector[(String, Long)]
  )

  final case class DeviceTickInput(
      powered: Boolean,
      hasChannel: Boolean,
      running: Boolean,
      waitingOutput: Boolean,
      slots: Vector[SlotSnapshot],
      ingredientSlots: Vector[SlotSnapshot]
  )

  final case class TickSnapshot(
      tick: Int,
      totalTransfersAdded: Int,
      movesBySourceEntity: Vector[(String, Long)],
      commits: Vector[CommitInfo],
      devices: Vector[DeviceTickInput],
      warehouseItems: Vector[WarehouseItemSnapshot]
  )

  private val MaxEvents = 80
  private val MaxBlockEvents = 12
  private val MaxWarehouseSamples = 96

  def initial(config: Config): State =
    State(
      config = config,
      ticks = 0,
      produced = Map.empty,
      consumed = Map.empty,
      energy = 0.0,
      machines = Vector.fill(config.devices.size)(MachineState()),
      warehouse = Map.empty,
      events = Vector.empty,
      warehouseHistory = Vector.empty,
      sampleStride = 4,
      firstOutputRecorded = false,
      warehouseFullSeen = Set.empty,
      warehouseEmptySeen = Set.empty,
      warehousePositiveSeen = Set.empty,
      storageFullSeen = Set.empty,
      prevPowerOff = Set.empty,
      blockEventsCount = 0,
      areas = config.areas.map(a => AreaState(a.name, a.entityIds.size))
    )

  final case class State(
      config: Config,
      ticks: Int,
      produced: Map[String, Long],
      consumed: Map[String, Long],
      energy: Double,
      machines: Vector[MachineState],
      warehouse: Map[String, WarehouseEntry],
      events: Vector[MajorEvent],
      warehouseHistory: Vector[WarehouseSample],
      sampleStride: Int,
      firstOutputRecorded: Boolean,
      warehouseFullSeen: Set[String],
      warehouseEmptySeen: Set[String],
      warehousePositiveSeen: Set[String],
      storageFullSeen: Set[String],
      prevPowerOff: Set[String],
      blockEventsCount: Int,
      areas: Vector[AreaState]
  ):
    private def addCount(m: Map[String, Long], k: String, n: Long): Map[String, Long] =
      if n == 0L then m else m.updated(k, m.getOrElse(k, 0L) + n)

    private def recordEvent(evs: Vector[MajorEvent], ev: MajorEvent): Vector[MajorEvent] =
      if evs.size < MaxEvents then evs :+ ev else evs

    private def tracePath(
        startId: String,
        kind: String,
        inputs: Vector[DeviceTickInput]
    ): Vector[String] =
      if kind == "power" then Vector(startId)
      else
        val edges = if kind == "blocked" then config.demand else config.supply
        def bfs(queue: Vector[Vector[String]], seen: Set[String], best: Vector[String], visited: Int): Vector[String] =
          if queue.isEmpty || visited >= 2048 then best
          else
            val branch = queue.head
            val tail = queue.tail
            val nextNodes = edges.getOrElse(branch.last, Vector.empty)
            val (nextSeen, nextQueue, nextBest, found) = nextNodes.foldLeft((seen, tail, best, Option.empty[Vector[String]])) {
              case (done @ (_, _, _, Some(_)), _) => done
              case ((s, q, b, None), nxt) =>
                if s.contains(nxt) then (s, q, b, None)
                else
                  val s2 = s + nxt
                  config.deviceIndexByEntity.get(nxt) match
                    case None => (s2, q, b, None)
                    case Some(idx) =>
                      val d = inputs(idx)
                      val step = branch :+ nxt
                      if !d.powered || d.waitingOutput then (s2, q, b, Some(step))
                      else
                        val hasStock = d.slots.exists(_.count > 0)
                        if (kind == "blocked") == hasStock || step.size == 2 then
                          val b2 = if step.size > b.size then step else b
                          val q2 = if step.size < 128 then q :+ step else q
                          (s2, q2, b2, None)
                        else (s2, q, b, None)
            }
            found match
              case Some(path) => path
              case None => bfs(nextQueue, nextSeen, nextBest, visited + 1)
        bfs(Vector(Vector(startId)), Set(startId), Vector(startId), 0)

    private def isMissingIngredients(meta: DeviceMeta, input: DeviceTickInput): Boolean =
      if !meta.producer || input.ingredientSlots.isEmpty || meta.recipes.isEmpty then false
      else
        val avail = input.ingredientSlots.foldLeft(Map.empty[Int, Long]) { (acc, slot) =>
          if slot.itemIndex < 0 then acc
          else
            val amount = if slot.ignoreStock then Long.MaxValue / 4 else math.max(0L, slot.count.toLong - slot.reserved.toLong)
            acc.updated(slot.itemIndex, math.min(Long.MaxValue / 4, acc.getOrElse(slot.itemIndex, 0L) + amount))
        }
        meta.recipes.forall { reqs =>
          reqs.exists { (itemIdx, needed) =>
            avail.getOrElse(itemIdx, 0L) < needed.toLong
          }
        }

    def step(snap: TickSnapshot): State =
      val t = snap.tick
      // 1. Update warehouse map (depleted items omitted by emitter fall to 0)
      val seenThisTick = snap.warehouseItems.iterator.map(_.itemId).toSet
      val zeroedWarehouse = warehouse.map { (id, w) =>
        if seenThisTick.contains(id) then id -> w else id -> w.copy(count = 0)
      }
      val (wh1, pos1, full1, empty1, evs1) = snap.warehouseItems.foldLeft(
        (zeroedWarehouse, warehousePositiveSeen, warehouseFullSeen, warehouseEmptySeen, events)
      ) { case ((wh, pos, full, empty, evs), item) =>
        val prev = wh.getOrElse(
          item.itemId,
          WarehouseEntry(
            start = if t == 0 then item.count else 0,
            count = 0,
            infinite = false,
            cap = Option.when(config.finiteWarehouse)(config.warehouseCap)
          )
        )
        val updated = prev.copy(count = item.count, infinite = item.infinite)
        val whNext = wh.updated(item.itemId, updated)
        val posNext = if !updated.infinite && updated.count > 0 then pos + item.itemId else pos
        val (fullNext, evsA) =
          if !updated.infinite && updated.cap.exists(updated.count >= _) && !full.contains(item.itemId) then
            val evs2 = if t > 0 then recordEvent(evs, MajorEvent(t, "warehouse-full", itemId = Some(item.itemId), count = Some(updated.count))) else evs
            (full + item.itemId, evs2)
          else (full, evs)
        val (emptyNext, evsB) =
          if !updated.infinite && t > 0 && updated.count == 0 && posNext.contains(item.itemId) && !empty.contains(item.itemId) then
            (empty + item.itemId, recordEvent(evsA, MajorEvent(t, "warehouse-empty", itemId = Some(item.itemId), count = Some(0))))
          else (empty, evsA)
        (whNext, posNext, fullNext, emptyNext, evsB)
      }

      // 2. Sample warehouse history (downsampled to <= 96 points)
      val (hist1, stride1) =
        if t == 0 || t % sampleStride == 0 then
          val stock = wh1.collect { case (id, w) if !w.infinite => id -> w.count }
          if stock.nonEmpty then
            val appended = warehouseHistory :+ WarehouseSample(t, stock)
            if appended.size > MaxWarehouseSamples then
              val shrunk = appended.zipWithIndex.collect {
                case (sample, i) if i % 2 == 0 || i == appended.size - 1 => sample
              }
              (shrunk, sampleStride * 2)
            else (appended, sampleStride)
          else (warehouseHistory, sampleStride)
        else (warehouseHistory, sampleStride)

      if t == 0 then
        val initialOff = config.devices.iterator
          .filter(d => !d.isTransport && !snap.devices(d.index).powered)
          .map(_.entityId)
          .toVector
        val evs0 =
          if initialOff.nonEmpty then
            recordEvent(evs1, MajorEvent(0, "power-loss", entityId = Some(initialOff.head), count = Some(initialOff.size)))
          else evs1
        copy(
          ticks = 0,
          warehouse = wh1,
          warehousePositiveSeen = pos1,
          warehouseFullSeen = full1,
          warehouseEmptySeen = empty1,
          warehouseHistory = hist1,
          sampleStride = stride1,
          events = evs0,
          prevPowerOff = initialOff.toSet
        )
      else
        // 3. Apply transport counts
        val machines1 = snap.movesBySourceEntity.foldLeft(machines) { case (ms, (entityId, amount)) =>
          config.deviceIndexByEntity.get(entityId) match
            case None => ms
            case Some(idx) =>
              val prev = ms(idx)
              ms.updated(idx, prev.copy(transport = prev.transport + amount))
        }

        // 4. Apply commits (produced/consumed/recipes/first-output)
        val (machines2, prod1, cons1, firstOut1, evs2, areaProdCons) = snap.commits.foldLeft(
          (machines1, produced, consumed, firstOutputRecorded, evs1, Vector.empty[(String, Vector[(String, Long)], Vector[(String, Long)])])
        ) { case ((ms, prod, cons, firstOut, evs, areaAcc), commit) =>
          config.deviceIndexByEntity.get(commit.entityId) match
            case None => (ms, prod, cons, firstOut, evs, areaAcc)
            case Some(idx) =>
              val prev = ms(idx)
              val recipesNext = if commit.completed then addCount(prev.recipes, commit.recipeId, 1L) else prev.recipes
              val (mProd, gProd, fo, evsA) = commit.output.foldLeft((prev.produced, prod, firstOut, evs)) {
                case ((mp, gp, f, es), (itemId, n)) =>
                  val es2 = if !f && n > 0L then recordEvent(es, MajorEvent(t, "first-output", entityId = Some(commit.entityId), itemId = Some(itemId), count = Some(n.toInt))) else es
                  (addCount(mp, itemId, n), addCount(gp, itemId, n), f || n > 0L, es2)
              }
              val (mCons, gCons) = commit.input.foldLeft((prev.consumed, cons)) {
                case ((mc, gc), (itemId, n)) =>
                  (addCount(mc, itemId, n), addCount(gc, itemId, n))
              }
              val mUpdated = prev.copy(recipes = recipesNext, produced = mProd, consumed = mCons)
              val nextAreaAcc = if commit.output.nonEmpty || commit.input.nonEmpty then
                areaAcc :+ (commit.entityId, commit.output, commit.input)
              else areaAcc
              (ms.updated(idx, mUpdated), gProd, gCons, fo, evsA, nextAreaAcc)
        }

        // 5. Device power, active, fault state machine & storager_1 full check
        val rateD = config.rate.toDouble
        val (machines3, energy1, prevOff1, sFull1, bCount1, evs3, lostNow, lostCnt, resNow, resCnt, deviceAreaDelta) =
          config.devices.foldLeft(
            (machines2, energy, prevPowerOff, storageFullSeen, blockEventsCount, evs2, Option.empty[String], 0, Option.empty[String], 0, Map.empty[String, (Double, Boolean, Boolean, Boolean, Boolean)])
          ) { case (acc @ (ms, en, offSet, sf, bc, es, lNow, lCnt, rNow, rCnt, areaDelta), meta) =>
            if meta.isTransport then acc
            else
              val d = snap.devices(meta.index)
              val prev = ms(meta.index)
              val off = !d.powered
              val (offSet1, lNow1, lCnt1, rNow1, rCnt1) =
                if off && !offSet.contains(meta.entityId) then
                  (offSet + meta.entityId, lNow.orElse(Some(meta.entityId)), lCnt + 1, rNow, rCnt)
                else if !off && offSet.contains(meta.entityId) then
                  (offSet - meta.entityId, lNow, lCnt, rNow.orElse(Some(meta.entityId)), rCnt + 1)
                else (offSet, lNow, lCnt, rNow, rCnt)
              val devEnergy = if !off then meta.powerDemand / rateD / 3600.0 else 0.0
              val activeNow = d.running && !off
              val faultKind: Option[String] =
                if off then Some("power")
                else if d.waitingOutput then Some("blocked")
                else if !d.running && meta.producer && !d.hasChannel && isMissingIngredients(meta, d) then Some("starved")
                else None
              val (faults1, bc1, es1) = faultKind match
                case None => (prev.faults, bc, es)
                case Some(fk) =>
                  val isFirst = !prev.faults.contains(fk)
                  val fMap = if isFirst then prev.faults.updated(fk, Fault(t, tracePath(meta.entityId, fk, snap.devices))) else prev.faults
                  if isFirst && fk == "blocked" && bc < MaxBlockEvents then
                    val mainItem = d.slots.find(sl => sl.count > 0 && sl.itemIndex >= 0).flatMap(sl => config.itemIds.lift(sl.itemIndex))
                    (fMap, bc + 1, recordEvent(es, MajorEvent(t, "block-start", entityId = Some(meta.entityId), itemId = mainItem)))
                  else (fMap, bc, es)
              val (sf1, es2) =
                if meta.isStorager && !sf.contains(meta.entityId) && d.slots.size >= 6 then
                  val filled = d.slots.filter(_.count >= 50)
                  if filled.size >= 6 then
                    val distinct = filled.iterator.map(_.itemIndex).filter(_ >= 0).toSet
                    val firstItem = distinct.headOption.flatMap(config.itemIds.lift)
                    (sf + meta.entityId, recordEvent(es1, MajorEvent(t, "storage-full", entityId = Some(meta.entityId), itemId = firstItem, mixed = Some(distinct.size > 1))))
                  else (sf, es1)
                else (sf, es1)
              val mNext = prev.copy(
                active = if activeNow then prev.active + 1 else prev.active,
                powered = if !off then prev.powered + 1 else prev.powered,
                power = if faultKind.contains("power") then prev.power + 1 else prev.power,
                starved = if faultKind.contains("starved") then prev.starved + 1 else prev.starved,
                blocked = if faultKind.contains("blocked") then prev.blocked + 1 else prev.blocked,
                faults = faults1,
                energy = prev.energy + devEnergy
              )
              val nextAreaDelta =
                if areas.isEmpty then areaDelta
                else areaDelta.updated(meta.entityId, (devEnergy, faultKind.contains("power"), faultKind.contains("blocked"), faultKind.contains("starved"), activeNow))
              (ms.updated(meta.index, mNext), en + devEnergy, offSet1, sf1, bc1, es2, lNow1, lCnt1, rNow1, rCnt1, nextAreaDelta)
          }

        val evs4 = if lostCnt > 0 then recordEvent(evs3, MajorEvent(t, "power-loss", entityId = lostNow, count = Some(lostCnt))) else evs3
        val evs5 = if resCnt > 0 then recordEvent(evs4, MajorEvent(t, "power-restore", entityId = resNow, count = Some(resCnt))) else evs4

        // 6. Update per-area attributions if present
        val nextAreas =
          if areas.isEmpty then areas
          else
            areas.zipWithIndex.map { (area, i) =>
              val ids = config.areas(i).entityIds
              val a1 = areaProdCons.foldLeft(area) { case (st, (entityId, out, in)) =>
                if !ids.contains(entityId) then st
                else
                  val p = out.foldLeft(st.produced) { case (m, (k, n)) => addCount(m, k, n) }
                  val c = in.foldLeft(st.consumed) { case (m, (k, n)) => addCount(m, k, n) }
                  st.copy(produced = p, consumed = c)
              }
              ids.foldLeft(a1) { (st, entityId) =>
                deviceAreaDelta.get(entityId) match
                  case None => st
                  case Some((en, pwr, blk, stv, act)) =>
                    st.copy(
                      energy = st.energy + en,
                      powerFaultTicks = if pwr then st.powerFaultTicks + 1L else st.powerFaultTicks,
                      blockedTicks = if blk then st.blockedTicks + 1L else st.blockedTicks,
                      starvedTicks = if stv then st.starvedTicks + 1L else st.starvedTicks,
                      activeTicks = if act then st.activeTicks + 1L else st.activeTicks
                    )
              }
            }

        copy(
          ticks = t,
          produced = prod1,
          consumed = cons1,
          energy = energy1,
          machines = machines3,
          warehouse = wh1,
          events = evs5,
          warehouseHistory = hist1,
          sampleStride = stride1,
          firstOutputRecorded = firstOut1,
          warehouseFullSeen = full1,
          warehouseEmptySeen = empty1,
          warehousePositiveSeen = pos1,
          storageFullSeen = sFull1,
          prevPowerOff = prevOff1,
          blockEventsCount = bCount1,
          areas = nextAreas
        )

    def toJson: Json =
      val machinesJson = Json.fromFields(config.devices.map { meta =>
        val m = machines(meta.index)
        val faultsJson = Json.fromFields(m.faults.toVector.sortBy(_._1).map { (k, f) =>
          k -> Json.obj("tick" -> f.tick.asJson, "path" -> f.path.asJson)
        })
        val base = Vector(
          "active" -> m.active.asJson,
          "powered" -> m.powered.asJson,
          "power" -> m.power.asJson,
          "starved" -> m.starved.asJson,
          "blocked" -> m.blocked.asJson,
          "faults" -> faultsJson,
          "produced" -> m.produced.asJson,
          "consumed" -> m.consumed.asJson,
          "recipes" -> m.recipes.asJson,
          "transport" -> m.transport.asJson,
          "energy" -> m.energy.asJson,
          "producer" -> meta.producer.asJson
        )
        val fields = meta.transportCapacityPerMin.fold(base)(cap => base :+ ("capacity" -> cap.asJson))
        meta.entityId -> Json.fromFields(fields)
      })
      val warehouseJson = Json.fromFields(warehouse.toVector.sortBy(_._1).map { (id, w) =>
        val base = Vector(
          "start" -> w.start.asJson,
          "count" -> w.count.asJson,
          "infinite" -> w.infinite.asJson
        )
        val fields = w.cap.fold(base)(cap => base :+ ("cap" -> cap.asJson))
        id -> Json.fromFields(fields)
      })
      val eventsJson = Json.fromValues(events.map { ev =>
        val base = Vector("tick" -> ev.tick.asJson, "kind" -> ev.kind.asJson)
        val extras = Vector(
          ev.entityId.map("entityId" -> _.asJson),
          ev.itemId.map("itemId" -> _.asJson),
          ev.count.map("count" -> _.asJson),
          ev.mixed.map("mixed" -> _.asJson)
        ).flatten
        Json.fromFields(base ++ extras)
      })
      val historyJson = Json.fromValues(warehouseHistory.map { sample =>
        Json.obj("tick" -> sample.tick.asJson, "stock" -> sample.stock.asJson)
      })
      val byAreaJson = Json.fromFields(areas.map { area =>
        area.name -> Json.obj(
          "name" -> area.name.asJson,
          "entityCount" -> area.entityCount.asJson,
          "produced" -> area.produced.asJson,
          "consumed" -> area.consumed.asJson,
          "energy" -> area.energy.asJson,
          "powerFaultTicks" -> area.powerFaultTicks.asJson,
          "blockedTicks" -> area.blockedTicks.asJson,
          "starvedTicks" -> area.starvedTicks.asJson,
          "activeTicks" -> area.activeTicks.asJson
        )
      })
      Json.obj(
        "ticks" -> ticks.asJson,
        "rate" -> config.rate.asJson,
        "produced" -> produced.asJson,
        "consumed" -> consumed.asJson,
        "energy" -> energy.asJson,
        "machines" -> machinesJson,
        "warehouse" -> warehouseJson,
        "events" -> eventsJson,
        "warehouseHistory" -> historyJson,
        "byArea" -> byAreaJson
      )
