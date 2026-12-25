package services.shoudun.utils

import scala.annotation.tailrec
import services.registry.objects.{Catalog, Quantity, Recipe}
import services.shoudun.objects.{ShoudunRequest, ShoudunResult}

object ShoudunSimulation:
  private type Counts = Map[String, Int]
  // 仓库、设备缓存及计时、原料用量、配方批数
  private type Plant = (Counts, Counts, Counts, Counts)
  // 配方、外部原料、管道原料、设备产物、返仓产物、独立计时键
  private type Job = (Recipe, List[Quantity], List[Quantity], List[Quantity], List[Quantity], String)
  // 协议箱、无线箱、扩容池成品、累计销毁
  private type Boxes = (Set[String], Counts, Counts, Counts)
  private val Warehouse = 90000
  private val Capacity = 50
  private val WirelessCapacity = 6 * Capacity
  private val TickMs = 2000
  private val positions = 0 until 3
  private val groupIndices = 0 until 9

  private def count(m: Counts, id: String): Int = m.getOrElse(id, 0)
  private def add(m: Counts, id: String, n: Int): Counts =
    if n == 0 then m else m.updated(id, count(m, id) + n)

  private def inputs(r: Recipe): List[Quantity] =
    if r.inputs.forall(_.size == 1) then r.inputs.flatten else r.inputs.headOption.getOrElse(Nil)

  private def ids(qs: List[Quantity]): Set[String] = qs.iterator.map(_.item).toSet

  def run(request: ShoudunRequest, catalog: Catalog): ShoudunResult =
    require(request.seconds >= 2, "仿真时长至少为 2 秒。")
    val materials = catalog.items.iterator.map(_.id).toSet
    require(request.stock.forall((id, n) => materials(id) && n >= 0 && n <= Warehouse), "库存物品或数量无效。")
    require(request.infinite.forall(materials.contains), "无限供应物品无效。")
    val infinite = request.infinite.toSet
    val recipes = catalog.recipes.iterator.map(r => r.id -> r).toMap
    def recipe(id: String): Recipe = recipes.getOrElse(id, throw new IllegalArgumentException(s"缺少配方 $id"))
    val grass1 = recipe("pool_liquid_plant_grass_1_1")
    val grass2 = recipe("pool_liquid_plant_grass_2_1")
    val grinder = recipe("grinder_copper_powder_1")
    val copper = recipe("pool_liquid_copper_1")
    val xiran = recipe("pool_liquid_liquid_xiranite_1")
    val dismantler = recipe("dismantler_iron_sewage_1")
    val poly = recipe("pool_liquid_xiranite_poly_1")
    val purifier = recipe("liquid_purifier_copper_enr_1")
    def single(items: Set[String]): String =
      require(items.size == 1, "目录中的原料或产物关系不唯一。")
      items.head
    val water = single(ids(inputs(grass1)) intersect ids(inputs(grass2)))
    val powder = single(ids(grinder.outputs) intersect ids(inputs(copper)))
    val acid = single(ids(inputs(copper)) - powder)
    val sewage = single(ids(dismantler.outputs) intersect ids(inputs(poly)))
    val copperLiquid = single(ids(copper.outputs) intersect ids(inputs(purifier)))
    val xiranLiquid = single(ids(xiran.outputs) intersect ids(inputs(poly)))
    val liquids = (water :: List(grass1, grass2, copper, xiran, poly, purifier)
      .flatMap(_.outputs.map(_.item))).distinct.toVector
    require(liquids.size == 9 && !liquids.contains(sewage), "目录中的灌装液体不完整。")
    val liquidSet = liquids.toSet

    def job(r: Recipe, pipes: Set[String] = Set.empty, suffix: String = ""): Job =
      val (internal, external) = inputs(r).partition(q => pipes(q.item))
      val (returned, produced) = r.outputs.partition(q => r.id == dismantler.id && q.item != sewage)
      val outputs = if suffix.isEmpty then produced else produced.map(q => q.copy(item = q.item + suffix))
      (r, external, internal, outputs, returned, "@" + r.id + suffix)

    val main = List(job(grass1), job(grass2), job(grinder), job(copper, Set(powder)),
      job(xiran), job(dismantler), job(poly, Set(sewage, xiranLiquid)), job(purifier, Set(copperLiquid)))
    val pools = Vector.tabulate(9)(i => (job(grass1, suffix = s"#$i"), job(grass2, suffix = s"#$i")))
    val forms = catalog.recipes.iterator.filter(_.facility == "filling_powder_mc_1").flatMap { r =>
      val alternatives = if r.inputs.forall(_.size == 1) then List(r.inputs.flatten) else r.inputs
      alternatives.flatMap { qs =>
        val (fluid, bottle) = qs.partition(q => liquidSet(q.item))
        (fluid, bottle, r.outputs) match
          case (l :: Nil, b :: Nil, out :: Nil) if out.count == 1 && b.count == 1 && l.count == 1 && r.durationMs == TickMs =>
            val external = if l.item == water then List(b, l) else List(b)
            val internal = if l.item == water then Nil else List(l)
            val machine: Job = (r, external, internal, List(out), Nil, "@fill")
            Some((l.item, b.item) -> machine)
          case _ => None
      }
    }.toMap
    val bottles = forms.keysIterator.map(_._2).toSet.toVector.sorted
    require(bottles.size == 6 && forms.size == 54, "目录中的六种空瓶与九种液体组合不完整。")
    val products = forms.valuesIterator.map(_._4.head.item).toSet
    val selected = request.groups.flatten
    require(request.groups.size == 9 && request.groups.forall(_.size == 3) &&
      selected.distinct.size == 27 && selected.forall(products.contains), "须选择九组互不重复的三种灌装成品。")
    val groups = request.groups.map(_.toVector).toVector
    // 每走完九种液体，空瓶相位再偏移一格，完整轮次覆盖所有组合。
    val order = Vector.tabulate(forms.size) { i =>
      forms((liquids(i % liquids.size), bottles((i % liquids.size + i / liquids.size) % bottles.size)))
    }

    def supplied(stock: Counts, q: Quantity): Boolean =
      if q.item == water then request.water
      else if q.item == acid then request.acid
      else infinite(q.item) || count(stock, q.item) >= q.count

    def available(p: Plant, j: Job): Boolean =
      j._2.forall(q => supplied(p._1, q)) && j._3.forall { q =>
        val reserve = if (j._1.id == purifier.id && q.item == copperLiquid) ||
          (j._1.id == poly.id && q.item == xiranLiquid) then 1 else 0
        count(p._2, q.item) >= q.count + reserve
      }

    def advance(p: Plant, j: Job): Plant =
      val (stock, tanks, used, cycles) = p
      val (r, raw, pipes, outputs, returned, clock) = j
      if !outputs.forall(q => count(tanks, q.item) + q.count <= Capacity) ||
        !returned.forall(q => count(stock, q.item) + q.count <= Warehouse) || !available(p, j) then p
      else
        val elapsed = count(tanks, clock) + TickMs
        if elapsed < r.durationMs then (stock, tanks.updated(clock, elapsed), used, cycles)
        else
          val debited = raw.foldLeft(stock) { (s, q) =>
            if q.item == water || q.item == acid || infinite(q.item) then s else add(s, q.item, -q.count)
          }
          val stored = returned.foldLeft(debited)((s, q) => add(s, q.item, q.count))
          val consumed = pipes.foldLeft(tanks - clock)((t, q) => add(t, q.item, -q.count))
          val made = outputs.foldLeft(consumed)((t, q) => add(t, q.item, q.count))
          val usage = raw.foldLeft(used)((u, q) => add(u, q.item, q.count))
          (stored, made, usage, add(cycles, r.id, 1))

    // 第一箱每种物品一个转运位，第二箱每种最多六组，每十秒整批返仓。
    def transfer(stock: Counts, boxes: Boxes, items: Vector[String], tick: Int): (Counts, Boxes) =
      val (first, second, pool, lost) = boxes
      val wireless = tick % 5 == 0
      val (s, a, b, contents, _) = positions.foldLeft((stock, first, second, pool, true)) {
        case ((store, from, to, overflow, free), k) =>
          val id = items((tick + k) % 3)
          val n = count(store, id)
          val queued = count(to, id)
          val back = if wireless then math.min(queued, Warehouse - n) else 0
          val forward = from(id) && queued - back < WirelessCapacity
          val spill = free && from(id) && !forward && items.iterator.map(x => count(overflow, x)).sum < Capacity
          val take = n > 0 && (!from(id) || forward || spill)
          val nextStock = add(store, id, back - (if take then 1 else 0))
          val nextFrom = if take then from + id else if forward || spill then from - id else from
          val nextTo = add(to, id, (if forward then 1 else 0) - back)
          (nextStock, nextFrom, nextTo, if spill then add(overflow, id, 1) else overflow, free && !spill)
      }
      (s, (a, b, contents, lost))

    def peripheral(p: Plant, boxes: Boxes, clears: Vector[Int], tick: Int): (Plant, Boxes, Vector[Int]) =
      groupIndices.foldLeft((p, boxes, clears)) { case ((plant, transit, totals), k) =>
        val i = (tick + k) % 9
        val items = groups(i)
        val (stock, moved) = transfer(plant._1, transit, items, tick)
        val (a, b) = pools(i)
        val suppliedPlant: Plant = (stock, plant._2, plant._3, plant._4)
        val next = if k == 0 then advance(advance(suppliedPlant, a), b) else suppliedPlant
        val left = a._4.head.item
        val right = b._4.head.item
        if request.autoClear && count(next._2, left) == Capacity && count(next._2, right) == Capacity &&
          available(next, a) && available(next, b) then
          val lost = items.foldLeft(moved._4)((m, id) => add(m, id, count(moved._3, id)))
          val empty: Boxes = (moved._1, moved._2, moved._3 -- items, lost)
          val reset: Plant = (next._1, next._2 - left - right - a._6 - b._6, next._3, next._4)
          (reset, empty, totals.updated(i, totals(i) + 1))
        else (next, moved, totals)
      }

    @tailrec
    def choose(p: Plant, cursor: Int, remaining: Int): Int =
      if remaining == 0 then -1
      else if available(p, order(cursor)) then cursor
      else choose(p, (cursor + 1) % order.size, remaining - 1)

    @tailrec
    def loop(tick: Int, plant: Plant, boxes: Boxes, clears: Vector[Int], filled: Counts,
             cursor: Int, pending: Option[String], blocked: Int): ShoudunResult =
      if tick > request.seconds / 2 then
        val buffered = boxes._2.foldLeft(boxes._3) { case (m, (id, n)) => add(m, id, n) }
        val outside = (boxes._1.toList ++ pending.toList)
          .foldLeft(buffered)((m, id) => add(m, id, 1))
        ShoudunResult(request.seconds, filled, plant._1, plant._3, plant._4,
          clears.toList, boxes._4, outside, blocked)
      else
        val upstream = main.foldLeft(plant)(advance)
        val (p, moved, totals) = peripheral(upstream, boxes, clears, tick)
        val waiting = pending.filter(id => count(p._1, id) >= Warehouse)
        if waiting.nonEmpty then
          loop(tick + 1, p, moved, totals, filled, cursor, waiting, blocked + 2)
        else
          val stored = pending.fold(p._1)(id => add(p._1, id, 1))
          val ready: Plant = (stored, p._2, p._3, p._4)
          val index = if bottles.exists(id => infinite(id) || count(stored, id) > 0) then
            choose(ready, cursor, order.size) else -1
          if index < 0 then loop(tick + 1, ready, moved, totals, filled, cursor, None, blocked)
          else
            val machine = order(index)
            val id = machine._4.head.item
            val made = advance(ready, machine)
            if count(made._2, id) == 0 then
              loop(tick + 1, made, moved, totals, filled, index, None, blocked)
            else
              val full = count(made._1, id) >= Warehouse
              val warehouse = if full then made._1 else add(made._1, id, 1)
              val next: Plant = (warehouse, made._2 - id, made._3, made._4)
              loop(tick + 1, next, moved, totals, add(filled, id, 1),
                (index + 1) % order.size, Option.when(full)(id), blocked)

    val initial: Plant = (request.stock, Map.empty, Map.empty, Map.empty)
    val empty: Boxes = (Set.empty, Map.empty, Map.empty, Map.empty)
    loop(1, initial, empty, Vector.fill(9)(0), Map.empty, 0, None, 0)
