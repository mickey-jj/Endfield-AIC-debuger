package services.workspace.utils

import services.blueprint.objects.*
import services.registry.objects.{Catalog, Cell, Medium}
import services.workspace.objects.*

private[workspace] object WorkspaceDefaults:
  private val regionalKey = "regional"

  def northBus(width: Int): List[BusSegment] =
    val source = BusSegment("bus-src-nw", "source", "north", -4)
    val segs = (0 until (width / 8)).toList.map(i => BusSegment(s"bus-n-$i", "segment", "north", i * 8))
    source :: segs

  def northWestBus(width: Int, height: Int): List[BusSegment] =
    val westSegs = (0 until (height / 8)).toList.map(i => BusSegment(s"bus-w-$i", "segment", "west", i * 8))
    northBus(width) ++ westSegs

  def templates: List[BaseTemplate] = List(
    BaseTemplate("wuling_protocol_core", "武陵城 · 协议核心区", "wuling", 80, 80, 10, "sp_hub_1", 608, 200, Nil),
    BaseTemplate("wuling_tianwangping_aid", "天王坪援建点", "wuling", 50, 50, 10, "sp_sub_hub_1", 288, 200, Nil),
    BaseTemplate("wuling_old_dam_construction_site", "旧水坝建设点", "wuling", 65, 65, 10, "sp_sub_hub_1", 288, 200, Nil),
    BaseTemplate("wuling_heart_repair_station", "首墩 · 心脏修缮站", "wuling", 50, 50, 10, "sp_sub_hub_1", 288, 200, Nil),
    BaseTemplate("stm_hongs_3", "应龙关 · 盈天台建设站", "wuling", 50, 50, 10, "sp_sub_hub_1", 288, 200, Nil),
    BaseTemplate("wuling_agricultural_land", "武陵农牧用地", "wuling", 44, 44, 20, "", 608, 0, Nil),
    BaseTemplate("wuling_yuanyuan_zhuang", "农牧用地 · 缘缘庄", "wuling", 38, 38, 20, "", 608, 0, Nil),
    BaseTemplate("valley4_protocol_core", "四号谷地 · 枢纽区核心", "valley4", 70, 70, 5, "sp_hub_1", 512, 200, northWestBus(70, 70)),
    BaseTemplate("valley4_refugee_shelter", "谷地通道 · 难民暂居处", "valley4", 40, 40, 5, "sp_sub_hub_1", 192, 200, northBus(40)),
    BaseTemplate("valley4_infra_outpost", "源石研究园 · 基建前站", "valley4", 40, 40, 5, "sp_sub_hub_1", 288, 200, northBus(40)),
    BaseTemplate("valley4_rebuilt_command", "供能高地 · 重建指挥部", "valley4", 40, 40, 5, "sp_sub_hub_1", 288, 200, northBus(40))
  )

  def defaultWorkspace(catalog: Catalog): RegionWorkspace =
    val shared = Warehouse(
      capacityByItem = 100000,
      stock = Map(
        "item_iron_ore" -> 5000,
        "item_iron_powder" -> 300,
        "item_liquid_xiranite_poly" -> 1000
      )
    )
    RegionWorkspace(
      schema = 2,
      ruleVersion = catalog.version,
      id = "wuling-industrial-complex",
      name = "武陵集成工业群",
      region = "wuling",
      sharedWarehouse = shared,
      bases = List(
        wulingCoreBase(catalog, shared),
        tianwangpingBase(catalog, shared),
        oldDamBase(catalog, shared)
      ) ++ templates.filter(t => Set("wuling_heart_repair_station", "stm_hongs_3",
        "wuling_agricultural_land", "wuling_yuanyuan_zhuang")(t.id)).map { t =>
        val core = Option.when(t.coreDefinition.nonEmpty)(
          dev(s"core-${t.id}", t.coreDefinition, t.width / 2 - 4, t.height / 2 - 4, store = Some(regionalKey)))
        BaseInstance(t.id, t.name, t.id, t.region, t.powerBonusKw,
          FactoryLayout(1, catalog.version, t.name, t.width, t.height, core.toList, Nil,
            Map(regionalKey -> shared), outerRing = t.outerRing, region = Some(t.region)))
      }
    )

  private def tankCapacity(catalog: Catalog, id: String): Option[Int] =
    catalog.facilities.find(_.id == id).flatMap(_.buffer).orElse(Some(500))

  private def dev(
      id: String,
      definition: String,
      x: Int,
      y: Int,
      rotation: Int = 0,
      recipes: List[String] = Nil,
      capacity: Option[Int] = None,
      inStock: Map[String, Int] = Map.empty,
      outStock: Map[String, Int] = Map.empty,
      store: Option[String] = None,
      portItems: Map[String, String] = Map.empty,
      supplyRate: Option[Int] = None
  ): Device =
    Device(id, definition, Cell(x, y), rotation, true, recipes, capacity, inStock, outStock,
      false, false, None, true, store, portItems, supplyRate)

  private def shiftDown(cell: Cell): Cell = cell.copy(y = cell.y + 4)

  private def withInternalBus(prefix: String, devices: List[Device]): List[Device] =
    val source = dev(s"$prefix-bus-source", "log_hongs_bus_source", 4, 0)
    val segments = List(8, 16, 24).map(x => dev(s"$prefix-bus-$x", "log_hongs_bus", x, 0, rotation = 1))
    devices.map(device => device.copy(at = shiftDown(device.at))) ++ (source :: segments)

  private def shiftedRoutes(routes: List[Route]): List[Route] =
    routes.map(route => route.copy(cells = route.cells.map(shiftDown)))

  private def pathPoints(waypoints: List[Cell]): List[Cell] =
    def seg(a: Cell, b: Cell): List[Cell] =
      val h = List.range(a.x, b.x, if a.x <= b.x then 1 else -1).map(Cell(_, a.y))
      val v = List.range(a.y, b.y, if a.y <= b.y then 1 else -1).map(Cell(b.x, _))
      h ++ v :+ b
    waypoints match
      case head :: tail => tail.foldLeft(List(head))((acc, goal) => acc ++ seg(acc.last, goal).tail)
      case Nil => Nil

  private def wulingCoreBase(catalog: Catalog, shared: Warehouse): BaseInstance =
    val devices = List(
      dev("core-hub", "sp_hub_1", 36, 12, store = Some(regionalKey)),
      dev("unloader-powder", "unloader_1", 16, 0, rotation = 2, store = Some(regionalKey),
        portItems = Map("o0" -> "item_iron_powder")),
      dev("loader-crystal", "loader_1", 24, 0, rotation = 0, store = Some(regionalKey)),
      dev("unloader-ore", "unloader_1", 8, 0, rotation = 2, store = Some(regionalKey),
        portItems = Map("o0" -> "item_iron_ore")),
      dev("reactor-a", "mix_pool_1", 24, 10, rotation = 0, recipes = List("pool_xiranite_poly_1"),
        capacity = Some(50),
        portItems = Map("o0" -> "item_xiranite_poly", "o2" -> "item_liquid_sewage")),
      dev("slag-tank", "liquid_storager_1", 18, 10, rotation = 0, capacity = tankCapacity(catalog, "liquid_storager_1"),
        outStock = Map("item_liquid_xiranite_poly" -> 180), supplyRate = Some(60)),
      dev("waste-tank", "liquid_storager_1", 31, 10, rotation = 0, capacity = tankCapacity(catalog, "liquid_storager_1")),
      dev("refinery-a", "furnance_1", 8, 6, rotation = 2, recipes = List("furnance_iron_nugget_1"),
        capacity = Some(50)),
      dev("ingot-box", "storager_1", 8, 12, rotation = 2, capacity = Some(500)),
      dev("power-pylon-1", "power_diffuser_1", 11, 8),
      dev("power-pylon-2", "power_diffuser_1", 26, 6)
    )
    val routes = List(
      Route("w-powder-to-reactor", Medium.Belt, PortRef("unloader-powder", "o0"), Some(PortRef("reactor-a", "i0")),
        pathPoints(List(Cell(17, 1), Cell(17, 16), Cell(25, 16), Cell(25, 15))), 0, 0),
      Route("w-crystal-to-loader", Medium.Belt, PortRef("reactor-a", "o0"), Some(PortRef("loader-crystal", "i0")),
        pathPoints(List(Cell(25, 9), Cell(25, 1))), 0, 0),
      Route("w-slag-to-reactor", Medium.Pipe, PortRef("slag-tank", "o0"), Some(PortRef("reactor-a", "i2")),
        pathPoints(List(Cell(21, 11), Cell(23, 11))), 0, 0),
      Route("w-sewage-to-tank", Medium.Pipe, PortRef("reactor-a", "o2"), Some(PortRef("waste-tank", "i0")),
        pathPoints(List(Cell(29, 11), Cell(30, 11))), 0, 0),
      Route("w-ore-to-refinery", Medium.Belt, PortRef("unloader-ore", "o0"), Some(PortRef("refinery-a", "i1")),
        pathPoints(List(Cell(9, 1), Cell(9, 5))), 0, 0),
      Route("w-ingot-to-box", Medium.Belt, PortRef("refinery-a", "o1"), Some(PortRef("ingot-box", "i1")),
        pathPoints(List(Cell(9, 9), Cell(9, 11))), 0, 0)
    )
    BaseInstance(
      id = "wuling-core",
      name = "武陵城 · 协议核心区",
      templateId = "wuling_protocol_core",
      region = "wuling",
      powerBonusKw = 200,
      layout = FactoryLayout(
        schema = 1,
        ruleVersion = catalog.version,
        name = "武陵城 · 协议核心区",
        width = 80,
        height = 80,
        devices = withInternalBus("core", devices),
        routes = shiftedRoutes(routes),
        warehouses = Map(regionalKey -> shared),
        resourceNodes = Nil,
        runScenario = None,
        outerRing = 10,
        busSegments = Nil,
        region = Some("wuling")
      )
    )

  private def tianwangpingBase(catalog: Catalog, shared: Warehouse): BaseInstance =
    val devices = List(
      dev("sub-core-twp", "sp_sub_hub_1", 22, 12, store = Some(regionalKey)),
      dev("twp-unloader", "unloader_1", 8, 0, rotation = 2, store = Some(regionalKey),
        portItems = Map("o0" -> "item_iron_ore")),
      dev("twp-furnace", "furnance_1", 8, 4, rotation = 2, recipes = List("furnance_iron_nugget_1"),
        capacity = Some(50)),
      dev("twp-grinder", "grinder_1", 8, 10, rotation = 2, recipes = List("grinder_iron_powder_1"),
        capacity = Some(50)),
      dev("twp-loader", "loader_1", 16, 0, rotation = 0, store = Some(regionalKey)),
      dev("twp-pylon", "power_diffuser_1", 11, 8)
    )
    val routes = List(
      Route("twp-ore-to-furnace", Medium.Belt, PortRef("twp-unloader", "o0"), Some(PortRef("twp-furnace", "i1")),
        pathPoints(List(Cell(9, 1), Cell(9, 3))), 0, 0),
      Route("twp-ingot-to-grinder", Medium.Belt, PortRef("twp-furnace", "o1"), Some(PortRef("twp-grinder", "i1")),
        pathPoints(List(Cell(9, 7), Cell(9, 9))), 0, 0),
      Route("twp-powder-to-loader", Medium.Belt, PortRef("twp-grinder", "o1"), Some(PortRef("twp-loader", "i0")),
        pathPoints(List(Cell(9, 13), Cell(9, 15), Cell(17, 15), Cell(17, 1))), 0, 0)
    )
    BaseInstance(
      id = "wuling-tianwangping",
      name = "天王坪援建点",
      templateId = "wuling_tianwangping_aid",
      region = "wuling",
      powerBonusKw = 200,
      layout = FactoryLayout(
        schema = 1,
        ruleVersion = catalog.version,
        name = "天王坪援建点",
        width = 50,
        height = 50,
        devices = withInternalBus("twp", devices),
        routes = shiftedRoutes(routes),
        warehouses = Map(regionalKey -> shared),
        resourceNodes = Nil,
        runScenario = None,
        outerRing = 10,
        busSegments = Nil,
        region = Some("wuling")
      )
    )

  private def oldDamBase(catalog: Catalog, shared: Warehouse): BaseInstance =
    val devices = List(
      dev("sub-core-dam", "sp_sub_hub_1", 28, 12, store = Some(regionalKey)),
      dev("dam-gas-w", "gas_pump_1", 14, -3, rotation = 1),
      dev("dam-gas-e", "gas_pump_1", 23, -3, rotation = 1),
      dev("dam-merger", "log_pipe_converger", 17, 13, rotation = 0),
      dev("dam-tank", "gas_storager_1", 20, 6, rotation = 0, capacity = tankCapacity(catalog, "gas_storager_1"))
    )
    val routes = List(
      Route("dam-w-to-merge", Medium.Pipe, PortRef("dam-gas-w", "o0"), Some(PortRef("dam-merger", "i0")),
        pathPoints(List(Cell(15, 0), Cell(15, 13), Cell(16, 13))), 0, 0),
      Route("dam-e-to-merge", Medium.Pipe, PortRef("dam-gas-e", "o0"), Some(PortRef("dam-merger", "i2")),
        pathPoints(List(Cell(24, 0), Cell(24, 13), Cell(18, 13))), 0, 0),
      Route("dam-merge-to-tank", Medium.Pipe, PortRef("dam-merger", "o0"), Some(PortRef("dam-tank", "i0")),
        pathPoints(List(Cell(17, 12), Cell(17, 7), Cell(19, 7))), 0, 0)
    )
    BaseInstance(
      id = "wuling-old-dam",
      name = "旧水坝建设点",
      templateId = "wuling_old_dam_construction_site",
      region = "wuling",
      powerBonusKw = 200,
      layout = FactoryLayout(
        schema = 1,
        ruleVersion = catalog.version,
        name = "旧水坝建设点",
        width = 65,
        height = 65,
        devices = devices,
        routes = routes,
        warehouses = Map(regionalKey -> shared),
        runScenario = None,
        resourceNodes = List(
          ResourceNode("dam-vent-w", "GasVent", "item_gas_xiranite", Cell(15, -2), 20, "息壤气"),
          ResourceNode("dam-vent-e", "GasVent", "item_gas_xiranite", Cell(24, -2), 20, "息壤气")),
        outerRing = 10,
        busSegments = Nil,
        region = Some("wuling")
      )
    )
