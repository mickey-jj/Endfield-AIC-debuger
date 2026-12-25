package services.selection.utils

import scala.annotation.tailrec
import services.blueprint.objects.*
import services.registry.objects.*
import services.selection.objects.*
import services.simulation.objects.{PhaseOrder, RunOptions}

private[selection] object SelectionGraph:
  final case class Projection(
    layout: FactoryLayout,
    catalog: Catalog,
    virtualDefinitions: Set[String],
    analysis: SelectionAnalysis,
    options: RunOptions
  )

  def project(request: SelectionRequest, catalog: Catalog, busContext: List[Device]): Projection =
    val layout = request.layout
    val definitions = catalog.facilities.map(definition => definition.id -> definition).toMap
    val byId = layout.devices.map(device => device.id -> device).toMap
    val selected = request.deviceIds.toSet
    val explicitRoutes = request.routeIds.toSet
    val devices = layout.devices.filter(device => selected(device.id))
    val routes = layout.routes.filter(route => explicitRoutes(route.id) || selected(route.from.device) ||
      route.to.exists(ref => selected(ref.device)))
    val boundaryInputs = routes.filterNot(route => selected(route.from.device))
    val boundaryOutputs = routes.filterNot(route => route.to.exists(ref => selected(ref.device)))
    val boundaries = (boundaryInputs ++ boundaryOutputs).distinct
    val rates = BoundaryRates.resolve(layout, catalog, boundaries)
    def occupied(device: Device): List[Cell] =
      definitions.get(device.definition).toList.flatMap(Grid.occupied(device, _))
    val deviceCells = devices.flatMap(occupied).toSet
    val projectedCells = deviceCells ++ busContext.flatMap(occupied)
    val measured = routes.filter(route => explicitRoutes(route.id) ||
      (selected(route.from.device) && route.to.exists(ref => selected(ref.device))))
    val cells = deviceCells ++ measured.flatMap(_.cells)
    def span(coordinates: Set[Int]): Int =
      if coordinates.isEmpty then 0 else (coordinates.max.toLong - coordinates.min + 1).min(Int.MaxValue).toInt
    val width = span(cells.map(_.x))
    val height = span(cells.map(_.y))
    val area = (width.toLong * height).min(Int.MaxValue).toInt
    val power = devices.filter(_.enabled).flatMap { device =>
      definitions.get(device.definition).flatMap(_.power)
    }.sum
    val warehouses = devices.flatMap(_.store).distinct.flatMap(name => layout.warehouses.get(name).map(name -> _)).toMap
    val used = (byId.keySet ++ layout.routes.map(_.id) ++ layout.resourceNodes.map(_.id)).toList
    @tailrec
    def freePrefix(candidate: String): String =
      if used.exists(_.startsWith(candidate)) then freePrefix("_" + candidate) else candidate
    val prefix = freePrefix("selection-")
    val labSource = definitions("lab_source")
    val labSink = definitions("lab_sink")
    def endpoint(ref: PortRef): Option[PortDef] =
      for
        device <- byId.get(ref.device)
        definition <- definitions.get(device.definition)
        port <- definition.ports.find(_.id == ref.port)
        world <- Grid.world(device, definition, port)
      yield world
    def openEnd(route: Route): Option[PortDef] =
      val tail = endpoint(route.from).map(_.cell).toList ++ route.cells
      tail.takeRight(2) match
        case previous :: last :: Nil =>
          Heading.values.find(heading => Grid.shift(previous, heading) == last).flatMap { direction =>
            val next = Grid.shift(last, direction)
            Option.when(next.x >= 0 && next.y >= 0 && next.x < layout.width && next.y < layout.height &&
              !projectedCells(next) && !routes.exists(_.cells.contains(next)))(
              PortDef("i0", route.medium, PortType.Input, next, Grid.rotate(direction, 2),
                if route.medium == Medium.Belt then 0 else 3))
          }
        case _ => None
    def virtual(route: Route, input: Boolean, world: PortDef): (Device, FacilityDef) =
      val (base, id) = if input then (labSource, prefix + "in-" + route.id) else (labSink, prefix + "out-" + route.id)
      val items = if input then rates(route.id).collect { case (item, rate) if rate > 0 => item -> 0 } else Map.empty
      val rate = Option.when(items.nonEmpty)(rates(route.id).toList.sortBy(_._1).map(_._2).sum.round.toInt.max(1))
      val ports = List(world.copy(cell = Cell(0, 0)))
      val definition = base.copy(id = base.id + "@" + id, size = Some(Cell(1, 1)), ports = ports)
      val filter = if input then None else route.to.flatMap { ref =>
        byId.get(ref.device).flatMap(device =>
          device.portItems.get(ref.port).orElse(device.gate.flatMap(_.allowedItem)))
      }
      val device = Device(id, definition.id, world.cell, 0, true, Nil, Some(1000000),
        Map.empty, items, false, false, None, true, None, filter.map(world.id -> _).toMap, rate)
      (device, definition)
    val projected = routes.map { route =>
      val inlet = Option.when(!selected(route.from.device))(endpoint(route.from)).flatten.map(virtual(route, true, _))
      val outlet = if route.to.exists(ref => selected(ref.device)) then None else
        route.to.fold(openEnd(route))(endpoint).map(virtual(route, false, _))
      val from = inlet.fold(route.from) { case (device, definition) => PortRef(device.id, definition.ports.head.id) }
      val to = outlet.map { case (device, definition) => PortRef(device.id, definition.ports.head.id) }.orElse(route.to)
      (route.copy(from = from, to = to), inlet.toList ++ outlet.toList)
    }
    val virtualDevices = projected.flatMap(_._2)
    val virtualIds = virtualDevices.map(_._2.id).toSet
    val isolated = layout.copy(devices = devices ++ busContext ++ virtualDevices.map(_._1), routes = projected.map(_._1),
      warehouses = warehouses, resourceNodes = layout.resourceNodes.filter(node => deviceCells(node.at)))
    val missingDevices = (selected -- byId.keySet).toList.sorted
    val missingRoutes = (explicitRoutes -- layout.routes.map(_.id)).toList.sorted
    val unknown = (missingDevices ++ missingRoutes).distinct.map(id =>
      Issue("SELECTION-01", Severity.Reject, "框选引用的设备或线路已经不存在。", None, Some(id)))
    val unconfigured = boundaryInputs.filter(route => !rates(route.id).valuesIterator.exists(_ > 0)).map(route =>
      Issue("SELECTION-FLOW", Severity.Warning, "无法推断跨框入口的物品或正供给速率，虚拟入口保持空载。",
        route.cells.headOption, Some(route.id)))
    val mixed = boundaryInputs.filter(route => rates(route.id).valuesIterator.count(_ > 0) > 1).map(route =>
      Issue("SELECTION-FLOW", Severity.Warning, "跨框入口包含多种物品，虚拟入口以总速率轮流补给。",
        route.cells.headOption, Some(route.id)))
    val issues = unknown ++ unconfigured ++ mixed
    def sum(edges: List[Route]): Map[String, Double] =
      edges.flatMap(edge => rates(edge.id).toList.sortBy(_._1)).groupMapReduce(_._1)(_._2)(_ + _)
    val inputs = sum(boundaryInputs)
    val outputs = sum(boundaryOutputs)
    val crossingItems = inputs.keySet ++ outputs.keySet
    val recipeIndex = catalog.recipes.map(recipe => recipe.id -> recipe).toMap
    val balance = devices.filter(_.enabled).flatMap(_.recipeIds.flatMap(recipeIndex.get)).flatMap { recipe =>
      val made = recipe.outputs.map(q => q.item -> (q.count * 60000.0 / recipe.durationMs))
      val used = recipe.inputs match
        case only :: Nil => only.map(q => q.item -> (-q.count * 60000.0 / recipe.durationMs))
        case _ => Nil
      made ++ used
    }.filterNot { case (item, _) => crossingItems(item) }.groupMapReduce(_._1)(_._2)(_ + _)
    val netInputs = inputs ++ balance.collect { case (item, amount) if amount < 0 => item -> -amount }
    val netOutputs = outputs ++ balance.collect { case (item, amount) if amount > 0 => item -> amount }
    val summary = s"框选 ${devices.size} 台设备、${routes.size} 条线路，跨框入口 ${boundaryInputs.size} 条、出口 ${boundaryOutputs.size} 条。"
    val analysis = SelectionAnalysis(request.revision, devices.size, routes.size, width, height, area, cells.size,
      if area == 0 then 0.0 else cells.size.toDouble / area, power, boundaryInputs.map(_.id),
      boundaryOutputs.map(_.id), netInputs, netOutputs, summary, issues)
    val cursor = layout.runScenario.flatMap(_.portCursor).orElse(Some(0))
    val options = request.options.getOrElse(RunOptions(60, PhaseOrder.DrainFirst, cursor, None, Nil))
    val isolatedOptions = options.copy(portCursor = options.portCursor.orElse(cursor),
      changes = options.changes.filter(change => selected(change.device) || !byId.contains(change.device)))
    Projection(isolated, catalog.copy(facilities = catalog.facilities ++ virtualDevices.map(_._2)),
      virtualIds, analysis, isolatedOptions)
