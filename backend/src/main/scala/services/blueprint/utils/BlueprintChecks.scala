package services.blueprint.utils

import services.blueprint.objects.*
import services.registry.objects.*

private[services] object BlueprintChecks:
  def diagnose(request: apiTypes.DiagnoseRequest, catalog: Catalog, virtualDefinitions: Set[String]): Diagnosis =
    val layout = request.layout
    val definitions = catalog.facilities.map(facility => facility.id -> facility).toMap
    val recipes = catalog.recipes.map(recipe => recipe.id -> recipe).toMap
    val materials = catalog.items.map(item => item.id -> item).toMap
    val items = materials.keySet
    val byId = layout.devices.map(device => device.id -> device).toMap
    val identifiers = layout.devices.map(_.id) ++ layout.routes.map(_.id) ++ layout.resourceNodes.map(_.id)
    def within(cell: Cell): Boolean =
      cell.x >= 0 && cell.y >= 0 && cell.x < layout.width && cell.y < layout.height
    val ring = math.max(10, layout.outerRing).min(24)
    def inMap(cell: Cell): Boolean =
      cell.x >= -ring && cell.y >= -ring && cell.x < layout.width + ring && cell.y < layout.height + ring
    def atDevice(device: Device, rule: String, severity: Severity, message: String): Issue =
      Issue(rule, severity, message, Some(device.at), Some(device.id))

    val occupied = layout.devices.filterNot(device => virtualDefinitions(device.definition)).flatMap { device =>
      definitions.get(device.definition).toList.flatMap(Grid.occupied(device, _)).map(_ -> device)
    }.groupMap(_._1)(_._2)
    val global = List(
      Option.when(layout.schema != 1 || layout.ruleVersion != catalog.version)(
        Issue("DATA-01", Severity.Reject, "布局格式或规则版本不受支持。", None, None)),
      Option.when(layout.width < 1 || layout.height < 1 || layout.width > 128 || layout.height > 128)(
        Issue("MAP-01", Severity.Reject, "调试区尺寸应在 1–128 格内。", None, None)),
      Option.when(layout.devices.count(device => !virtualDefinitions(device.definition)) > 512 || layout.routes.size > 1024)(
        Issue("MAP-01", Severity.Reject, "超过本版本的布局规模上限。", None, None)),
      Option.when(identifiers.distinct.size != identifiers.size)(
        Issue("DATA-01", Severity.Reject, "设备、线路或资源点 ID 重复。", None, None)),
      Option.when(layout.warehouses.valuesIterator.exists(warehouse => warehouse.capacityByItem <= 0 ||
        warehouse.capacityByItem > 1000000 || warehouse.stock.exists { case (id, count) =>
          !items(id) || count < 0 || count > warehouse.capacityByItem
        }))(Issue("DEPOT-01", Severity.Reject, "仓库初始库存、物品或单品容量无效。", None, None))
    ).flatten
    val nodeIssues = layout.resourceNodes.flatMap { node =>
      Option.when(node.id.trim.isEmpty ||
        (if node.kind == "GasVent" then !inMap(node.at) || within(node.at) ||
          !SourceSupply.gases(node.itemId) else !within(node.at)) ||
        node.ratePerMin < 0 || node.ratePerMin > SourceSupply.maxRatePerMin ||
        !ResourceKind.byName(node.kind).exists(kind => materials.get(node.itemId).exists(_.phase == kind.phase)))(
        Issue("SOURCE-01", Severity.Reject, "资源点的位置、物品类型或每分钟产速无效。", Some(node.at), Some(node.id)))
    }
    val deviceIssues = layout.devices.flatMap { device =>
      definitions.get(device.definition) match
        case None => List(atDevice(device, "DATA-01", Severity.Reject, "未知设备定义。"))
        case Some(definition) =>
          val selected = device.recipeIds.flatMap(recipes.get)
          val capacity = SourceSupply.capacity(device, definition)
          val stock = device.inputStock.toList ++ device.outputStock.toList
          val supply = SourceSupply.resolve(device, definition, layout.resourceNodes, materials)
          val role = SourceSupply.effectiveRole(device, definition, supply)
          val storagePhase = SourceSupply.storagePhase(definition)
          val boundStorage = role == FacilityRole.Storage && device.store.exists(layout.warehouses.contains)
          val filled = stock.filter(_._2 > 0)
          val invalidStorage = storagePhase.exists(phase =>
            filled.exists { case (item, _) => !materials.get(item).exists(_.phase == phase) } ||
              capacity.exists(limit => filled.iterator.map(_._2.toLong).sum > limit) ||
              (role == FacilityRole.Tank && filled.map(_._1).distinct.size > 1))
          val bounded = !Set(FacilityRole.Source, FacilityRole.Sink, FacilityRole.DepotIn, FacilityRole.DepotOut)(role)
          val exterior = definition.id == "gas_pump_1"
          val footprint = Grid.occupied(device, definition)
          val badLocation = if exterior then footprint.exists(cell => within(cell) || !inMap(cell))
            else !within(device.at) || footprint.exists(cell => !within(cell))
          List(
            Option.when(device.id.trim.isEmpty || device.rotation < 0 || device.rotation > 3 ||
              badLocation)(
              atDevice(device, "BUILD-01", Severity.Reject, if exterior then "气体收集泵必须整座位于 AIC 区外的采集带。" else "设备 ID、朝向或占格边界无效。")),
            Option.when(definition.size.isEmpty)(
              atDevice(device, "BUILD-01", Severity.Pending, "缺少该设备的可验证占格。")),
            Option.when(device.recipeIds.distinct.size != device.recipeIds.size || selected.size != device.recipeIds.size ||
              selected.exists(_.facility != device.definition))(
              atDevice(device, "PROD-01", Severity.Reject, "配方重复、未知或不属于这台设备。")),
            Option.when(stock.exists { case (id, count) =>
              !items(id) || count < 0 || count > 1000000 || (bounded && capacity.exists(count > _))
            } || invalidStorage || device.bufferCapacity.exists(value => value <= 0 || value > 1000000))(
              atDevice(device, "BUFFER-01", Severity.Reject, "初始库存、物品或缓存容量无效。")),
            Option.when(selected.nonEmpty && capacity.isEmpty)(
              atDevice(device, "BUFFER-01", Severity.Pending, "请提供实测或测试场景指定的缓存容量。")),
            Option.when(device.recipeGroup.exists(group =>
              !catalog.recipes.exists(r => r.facility == device.definition && r.group == group)))(
              atDevice(device, "PROD-01", Severity.Reject, "生产模式不属于该设备。")),
            Option.when(device.portItems.exists { case (port, item) =>
              !items(item) || !definition.ports.exists(_.id == port)
            })(atDevice(device, "FLOW-01", Severity.Reject, "端口或指定物品无效。")),
            Option.when(device.supplyRatePerMin.exists(rate =>
              !SourceSupply.supports(definition) || rate < 0 || rate > SourceSupply.maxRatePerMin))(
              atDevice(device, "SOURCE-01", Severity.Reject, s"供料产速仅用于源头设备，且须在 0–${SourceSupply.maxRatePerMin} 件/分之间。")),
            Option.when(device.enabled && (role == FacilityRole.Source || (storagePhase.nonEmpty && !boundStorage)) &&
              supply.exists(value => value.ratePerMin > 0 && value.items.isEmpty))(
              atDevice(device, "SOURCE-01", Severity.Pending, "请为自定义供料源指定出料物品、初始出料库存或适用的资源点。")),
            Option.when(selected.exists(_.probabilityUnverified))(
              atDevice(device, "C12", Severity.Pending, "概率产物的联合分布未核实。")),
            Option.when(selected.exists(_.environment != 0))(
              atDevice(device, "C13", Severity.Pending, "这条配方依赖气体环境，需输入有效环境和作用时序。")),
            Option.when(device.enabled && role == FacilityRole.Unsupported)(
              atDevice(device, "CAPABILITY", Severity.Pending, "该设施目前仅提供配置资料，运行规则未接入仿真。")),
            Option.when((Set(FacilityRole.DepotIn, FacilityRole.DepotOut)(role) &&
              !device.store.exists(layout.warehouses.contains)) ||
              (role == FacilityRole.Storage && device.store.exists(key => !layout.warehouses.contains(key))))(
              atDevice(device, "DEPOT-01", Severity.Pending, "仓库存取口缺少有效仓库绑定与基段上下文。")),
            Option.when(device.gate.exists(gate =>
              gate.quota.exists(limit => limit < 1 || limit > 5000) ||
                gate.allowedItem.exists(id => !items(id)) ||
                gate.observedPeriodMs.exists(period => period < 500 || period > 60000 || period % 500 != 0)))(
              atDevice(device, "CONDITIONER", Severity.Reject, "准入口物料、配额或测试服务间隔无效。"))
          ).flatten
    }
    val overlaps = occupied.toList.flatMap { case (cell, devices) =>
      val reported = if devices.size < 2 then Nil else if request.allowDraft then devices else devices.take(1)
      reported.map(device => Issue("BUILD-01", Severity.Reject, "设备占格重叠。", Some(cell), Some(device.id)))
    }
    val routeIssues = layout.routes.flatMap(route => checkRoute(route, byId, definitions, occupied, if route.medium == Medium.Pipe then inMap else within))
    val claims = layout.routes.flatMap(route => route.cells.map(cell => (cell, route.level) -> route))
      .groupMap(_._1)(_._2)
    val routeCollisions = claims.toList.collect { case ((cell, _), routes) if routes.size > 1 =>
      Issue("C11", Severity.Reject, "同层线路重叠。交叉须用独立通道的桥。", Some(cell), Some(routes.head.id))
    }
    val links = layout.routes.flatMap(route => route.from :: route.to.toList)
    val duplicatePorts = links.groupBy(identity).toList.collect { case (ref, attached) if attached.size > 1 =>
      Issue("FLOW-01", Severity.Reject, "同一物理端口重复接线。", byId.get(ref.device).map(_.at), Some(ref.device))
    }
    val busIssues = BusTopology.validate(layout, definitions)
    val issues = (global ++ nodeIssues ++ deviceIssues ++ overlaps ++ routeIssues ++ routeCollisions ++ duplicatePorts ++ busIssues)
      .distinct.sortBy(issue => (issue.severity.ordinal, issue.cell.map(_.y), issue.cell.map(_.x), issue.rule, issue.element))
    val verdict = if issues.exists(_.severity == Severity.Reject) then Verdict.Rejected
      else if issues.exists(_.severity == Severity.Pending) then Verdict.Pending
      else Verdict.Accepted
    Diagnosis(request.revision, catalog.version, verdict, issues)

  private def checkRoute(
      route: Route,
      devices: Map[String, Device],
      definitions: Map[String, FacilityDef],
      occupied: Map[Cell, List[Device]],
      within: Cell => Boolean
  ): List[Issue] =
    def endpoint(ref: PortRef): Option[PortDef] =
      for
        device <- devices.get(ref.device)
        definition <- definitions.get(device.definition)
        port <- definition.ports.find(_.id == ref.port)
        transformed <- Grid.world(device, definition, port)
      yield transformed

    val from = endpoint(route.from)
    val to = route.to.flatMap(endpoint)
    def issue(rule: String, severity: Severity, message: String, cell: Option[Cell]): Issue =
      Issue(rule, severity, message, cell, Some(route.id))
    val point = route.cells.headOption.orElse(from.map(_.cell))
    val period = if route.medium == Medium.Belt then 2000 else 500
    val lengthLimit = if route.medium == Medium.Belt then 110 else 80
    val aimed = from.exists { port =>
      val next = route.cells.headOption.orElse(to.map(_.cell))
      port.direction == PortType.Output && port.medium == route.medium && next.contains(Grid.shift(port.cell, port.side))
    }
    val landed = to.exists { port =>
      val previous = route.cells.lastOption.orElse(from.map(_.cell))
      port.direction == PortType.Input && port.medium == route.medium && previous.contains(Grid.shift(port.cell, port.side))
    }
    val geometricIssues = List(
      Option.when(route.id.trim.isEmpty || route.level < 0 || route.level > 1 ||
        route.phaseMs < 0 || route.phaseMs >= period || route.phaseMs % 500 != 0 ||
        route.cells.size > lengthLimit || route.cells.distinct.size != route.cells.size ||
        route.cells.exists(cell => !within(cell)) ||
        route.cells.zip(route.cells.drop(1)).exists { case (a, b) => !Grid.touches(a, b) })(
        issue("BUILD-01", Severity.Reject, "线路超界、重复、断续，或超过一次铺设规格。", point)),
      Option.when(!aimed)(
        issue("FLOW-01", Severity.Reject, "起点须为朝向线路的同介质输出口。", point)),
      Option.when(route.to.nonEmpty && !landed)(
        issue("FLOW-01", Severity.Reject, "终点须为朝向线路的同介质输入口。", route.cells.lastOption.orElse(point))),
      Option.when(route.to.isEmpty && route.cells.nonEmpty)(
        issue("FLOW-01", Severity.Warning, "线路末端悬空。", route.cells.lastOption)),
      Option.when(route.level == 0 && (from.toList ++ to.toList).exists { port =>
        if route.medium == Medium.Belt then port.level != 0 else !Set(0, 3)(port.level)
      })(
        issue("C01", Severity.Pending, "端口高度与地面线路的接驳需要坡段或支架数据。", point)),
      Option.when(route.level > 0 && route.medium == Medium.Belt)(
        issue("C01", Severity.Pending, "高架传送带几何缺同版依据。", point)),
      Option.when(route.level > 0 && route.cells.size >= 3 &&
        !(route.cells.map(_.x).distinct.size == 1 || route.cells.map(_.y).distinct.size == 1))(
        issue("C01", Severity.Pending, "高架弯管、坡段和支架的逐格净空未核实。", point))
    ).flatten
    val deviceCollisions = route.cells.flatMap { cell =>
      occupied.getOrElse(cell, Nil).flatMap { device =>
        val definition = definitions(device.definition)
        val groundPart = Set(FacilityRole.Bridge, FacilityRole.Splitter, FacilityRole.Merger)(definition.role)
        if route.level == 0 || groundPart || definition.id == "furnance_1" then
          Some(issue("C11", Severity.Reject, "线路经过不允许跨越的设施占格。", Some(cell)))
        else if Set("log_hongs_bus", "log_hongs_bus_source")(definition.id) then None
        else Some(issue("C01", Severity.Pending, "这台设施的高架直管净空没有实测。", Some(cell)))
      }
    }
    geometricIssues ++ deviceCollisions
