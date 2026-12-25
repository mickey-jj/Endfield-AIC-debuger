package services.presets.utils

import services.blueprint.objects.*
import services.registry.objects.*

private[presets] final class PresetGeometry(catalog: Catalog):
  private val definitions = catalog.facilities.map(definition => definition.id -> definition).toMap

  def device(id: String, definition: String, x: Int, y: Int, rotation: Int = 0,
      recipes: List[String] = Nil, capacity: Option[Int] = None,
      items: Map[String, String] = Map.empty): Device =
    Device(id, definition, Cell(x, y), rotation, true, recipes, capacity, Map.empty, Map.empty,
      false, false, None, true, None, items)

  def source(id: String, item: String, rate: Int, x: Int, y: Int, rotation: Int = 0,
      facility: String = "unloader_1"): Device =
    device(id, facility, x, y, rotation, items = Map("o0" -> item)).copy(supplyRatePerMin = Some(rate))

  def sink(id: String, x: Int, y: Int, rotation: Int = 0): Device =
    device(id, "loader_1", x, y, rotation)

  def wire(from: Device, output: String, to: Device, input: String,
      via: List[Cell] = Nil, phaseMs: Int = 0): Route =
    def world(device: Device, id: String): PortDef =
      val definition = definitions(device.definition)
      val port = definition.ports.find(_.id == id).get
      Grid.world(device, definition, port).get
    val start = world(from, output)
    val end = world(to, input)
    val first = Grid.shift(start.cell, start.side)
    val last = Grid.shift(end.cell, end.side)
    def segment(a: Cell, b: Cell): List[Cell] =
      val horizontal = List.range(a.x, b.x, if a.x <= b.x then 1 else -1).map(Cell(_, a.y))
      val vertical = List.range(a.y, b.y, if a.y <= b.y then 1 else -1).map(Cell(b.x, _))
      horizontal ++ vertical :+ b
    val cells = if first == end.cell && last == start.cell && via.isEmpty then Nil
      else (via :+ last).foldLeft(List(first))((path, goal) => path ++ segment(path.last, goal).tail)
    Route(s"wire-${from.id}-$output", start.medium, PortRef(from.id, output),
      Some(PortRef(to.id, input)), cells, 0, phaseMs)

  def layout(title: String, devices: List[Device], routes: List[Route],
      nodes: List[ResourceNode] = Nil): FactoryLayout =
    val cells = devices.flatMap(device => Grid.occupied(device, definitions(device.definition))) ++
      routes.flatMap(_.cells) ++ nodes.map(_.at)
    val xs = cells.map(_.x)
    val ys = cells.map(_.y)
    val (left, top) = (xs.min, ys.min)
    def shift(cell: Cell): Cell = Cell(cell.x - left, cell.y - top)
    FactoryLayout(1, catalog.version, title, xs.max - left + 1, ys.max - top + 1,
      devices.map(device => device.copy(at = shift(device.at))), routes.map(route => route.copy(cells = route.cells.map(shift))),
      Map.empty, nodes.map(node => node.copy(at = shift(node.at))))
