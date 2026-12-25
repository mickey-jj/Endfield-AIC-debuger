package services.simulation.dense

import io.circe.{Json, JsonObject}
import io.circe.syntax.*
import scala.collection.immutable.{Map, Vector, VectorMap}
import services.blueprint.objects.{BusSegment, Device, FactoryLayout, PortRef, ResourceNode, Route, RunScenario}
import services.blueprint.objects.Grid
import services.registry.objects.{Catalog, Cell, FacilityDef, Medium}
import services.simulation.objects.ConditionChange

/**
 * 旧主画布 schema 1 布局到 dense schema 7 蓝图文档的完整转换。
 *
 * 坐标系结论（见 DenseCanvasMapping）：旧目录端口相对游戏核实目录
 * 上下镜像。转换采用整板垂直镜像 y' = height-1-y：设备位置、线路格、
 * 资源点同步镜像，设备旋转取 (4-r)%4。镜像保持全部邻接关系，线路
 * 几何由镜像后的格子重新推导，无需端点修补。每个映射端口都校验
 * 「dense 世界格 == 旧端口世界格的镜像」，不一致作为问题报告。
 *
 * 语义映射：
 *   - recipeIds -> channelRecipes（按 dense 定义 recipeChannels 声明序）
 *   - portPriorities -> customPortPriorityGroups + portPriorityGroups
 *   - portItems -> 端口 acceptRule
 *   - gate -> 输入端口 admissionRule（itemId/limit/perMinuteLimit）
 *   - bufferCapacity -> 全部存储槽 capacity 覆盖
 *   - inputStock/outputStock -> 槽位 initialItemType/initialCount
 *   - autoClear -> blockageAutoClearanceEnabled 配置键
 *   - powerOff / runScenario.changes -> 定时供电计划 DenseTimedChange
 *   - store -> 与 dense 全局虚拟仓 `warehouse` 的 share-all slotLinks
 *   - 矿机（miner/dumper，dense 无端口） -> 1x1 cheat 供货源，
 *     位置取旧占地镜像中心，速率来自资源点、supplyRatePerMin 或默认 120
 *   - 气矿及泵速由 ResourcePlacement.fromLegacy 迁移，装配时按物理覆盖取气。
 */
object DenseCanvasDocument:

  final case class TimedChange(tick: Int, entityId: String, hasPower: Option[Boolean])

  final case class RouteInfo(routeId: String, segmentIds: Vector[String], pipe: Boolean)

  final case class Converted(
      document: BlueprintDocument,
      issues: Vector[CanvasIssue],
      schedule: Vector[TimedChange],
      routes: Vector[RouteInfo],
      supplyRates: Map[String, Int],
      baseId: String
  )

  /** 转换期问题；severity 对齐 blueprint 服务的 Issue 语义。 */
  final case class CanvasIssue(
      rule: String,
      severity: String,
      message: String,
      device: Option[String] = None
  )

  final case class Ctx(
      layout: FactoryLayout,
      catalog: Catalog,
      mapping: DenseCanvasMapping.Mapping,
      denseDefs: Map[String, Json],
      denseRecipes: Map[String, Json],
      legacyById: Map[String, FacilityDef]
  ):
    def mirrorY(y: Int): Int = layout.height - 1 - y
    def issue(rule: String, severity: String, message: String, device: Option[String]): CanvasIssue =
      CanvasIssue(rule, severity, message, device)

  private val WireSolid = "cheat_infinite_solid"
  private val WireLiquid = "cheat_infinite_liquid"
  private val WireGas = "cheat_infinite_gas"
  private val WarehouseEntity = "warehouse"
  private val AutoClearKey = "blockageAutoClearanceEnabled"
  private val RateConfigKey = "cheatSource.itemsPerMinute"
  private val DefaultWireRate = 120

  def convert(
      layout: FactoryLayout,
      catalog: Catalog,
      denseCatalog: Json,
      mapping: DenseCanvasMapping.Mapping
  ): Either[String, Converted] =
    if layout.schema != 1 then Left(s"只接受 schema=1 布局，实际为 ${layout.schema}")
    else if layout.height <= 0 then Left("布局 height 必须为正数")
    else
      val ctx = Ctx(layout, catalog, mapping, definitionIds(denseCatalog),
        recipeIds(denseCatalog), catalog.facilities.map(f => f.id -> f).toMap)
      val baseId = regionBase(layout.region)
      for
        devices <- convertDevices(ctx, baseId)
        routes <- convertRoutes(ctx, devices)
        entities = devices.values.toVector.map(_.entity) ++ routes.flatMap(_.entities)
        document = buildDocument(layout, baseId, entities,
          slotLinks(ctx, devices.values.toVector, routes))
      yield
        val issues = devices.values.toVector.flatMap(_.issues) ++ routes.flatMap(_.issues) ++
          busIssues(ctx)
        Converted(
          document = document,
          issues = issues,
          schedule = timedSchedule(ctx, devices),
          routes = routes.map(info => RouteInfo(info.routeId, info.segmentIds, info.pipe)),
          supplyRates = devices.collect {
            case (id, dev) if dev.supplyRate.nonEmpty => id -> dev.supplyRate.get
          }.toMap,
          baseId = baseId
        )

  // ---- 基础工具 ----

  private def regionBase(region: Option[String]): String =
    region match
      case Some("wuling")  => "wuling_protocol_core"
      case Some("valley4") => "valley4_protocol_core"
      case _               => "wuling_protocol_core"

  private def definitionIds(denseCatalog: Json): Map[String, Json] =
    denseCatalog.hcursor.downField("definitions").focus.flatMap(_.asArray)
      .getOrElse(Vector.empty).flatMap { entry =>
        entry.hcursor.get[String]("id").toOption.map(id => id -> entry)
      }.toMap

  private def recipeIds(denseCatalog: Json): Map[String, Json] =
    denseCatalog.hcursor.downField("recipeDefinitions").focus.flatMap(_.asArray)
      .getOrElse(Vector.empty).flatMap { entry =>
        entry.hcursor.get[String]("id").toOption.map(id => id -> entry)
      }.toMap

  private def rotatedSize(size: Cell, rotation: Int): Cell =
    Grid.dimensions(size, rotation)

  private def rotateCellLocal(cell: Cell, width: Int, height: Int, degrees: Int): Cell =
    degrees match
      case 90  => Cell(height - 1 - cell.y, cell.x)
      case 180 => Cell(width - 1 - cell.x, height - 1 - cell.y)
      case 270 => Cell(cell.y, width - 1 - cell.x)
      case _   => cell

  private def degreesOf(rotation: GridRotation): Int = rotation.degrees

  /** dense 定义端口在镜像世界中的格与边。 */
  private def densePortWorld(
      ctx: Ctx,
      denseDefId: String,
      densePortId: String,
      at: GridPoint,
      rotation: Int
  ): Option[((Int, Int), String)] =
    for
      defJson <- ctx.denseDefs.get(denseDefId)
      width <- defJson.hcursor.downField("footprint").get[Int]("width").toOption
      height <- defJson.hcursor.downField("footprint").get[Int]("height").toOption
      port <- densePorts(defJson).find(_._5 == densePortId)
    yield
      val local = rotateCellLocal(Cell(port._3._1, port._3._2), width, height, rotation)
      ((at.x + local.x, at.y + local.y), port._4)

  /** (kind, isInput, localCell, edge, portId) */
  private def densePorts(defJson: Json): Vector[(String, Boolean, (Int, Int), String, String)] =
    defJson.hcursor.downField("portGroups").focus.flatMap(_.asArray)
      .getOrElse(Vector.empty).flatMap { group =>
        val info = for
          groupId <- group.hcursor.get[String]("id").toOption
          lower = groupId.toLowerCase
          medium =
            if lower.contains("fluid") || lower.contains("liquid") || lower.contains("gas") then "fluid"
            else "item"
          input = lower.contains("input") || lower.startsWith("consume")
        yield (medium, input)
        val ports = group.hcursor.downField("ports").focus.flatMap(_.asArray)
          .getOrElse(Vector.empty)
        info.toList.flatMap { case (medium, input) =>
          ports.flatMap { port =>
            (for
              id <- port.hcursor.get[String]("id").toOption
              x <- port.hcursor.get[Int]("localCellX").toOption
              y <- port.hcursor.get[Int]("localCellY").toOption
              edge <- port.hcursor.get[String]("edge").toOption
            yield (medium, input, (x, y), edge.toUpperCase, id)).toList
          }
        }
      }

  private def portIndex(denseDefId: String, densePortId: String, denseDefs: Map[String, Json])
      : Option[(Int, Int)] =
    for
      defJson <- denseDefs.get(denseDefId)
      groups = defJson.hcursor.downField("portGroups").focus.flatMap(_.asArray).getOrElse(Vector.empty)
      hit <- groups.zipWithIndex.flatMap { case (group, groupIndex) =>
        group.hcursor.downField("ports").focus.flatMap(_.asArray).getOrElse(Vector.empty)
          .zipWithIndex.collect {
            case (port, portIndex) if port.hcursor.get[String]("id").toOption.contains(densePortId) =>
              (groupIndex, portIndex)
          }
      }.headOption
    yield hit

  // ---- 设备转换 ----

  private final case class DeviceOut(
      id: String,
      entity: WorldEntity,
      issues: Vector[CanvasIssue],
      schedule: Vector[TimedChange],
      supplyRate: Option[Int],
      denseDefId: String,
      legacyDefId: String,
      wireless: Boolean
  )

  private def convertDevices(ctx: Ctx, baseId: String): Either[String, Map[String, DeviceOut]] =
    orderedDevices(ctx.layout).foldLeft[Either[String, Vector[DeviceOut]]](Right(Vector.empty)) {
      (acc, device) =>
        for
          done <- acc
          out <- convertDevice(ctx, device)
        yield done :+ out
    }.flatMap { outs =>
      val pairs = outs.map(out => out.id -> out)
      val byId = pairs.toMap
      if byId.size != pairs.size then Left("设备 id 重复，应先经诊断拒绝")
      else Right(byId)
    }

  private def orderedDevices(layout: FactoryLayout): Vector[Device] =
    layout.devices.toVector.zipWithIndex
      .sortBy { case (device, index) =>
        device.placementOrder match
          case Some(order) => (0, order, index)
          case None        => (1, 0L, index)
      }
      .map(_._1)

  private def convertDevice(ctx: Ctx, device: Device): Either[String, DeviceOut] =
    ctx.legacyById.get(device.definition) match
      case None =>
        Left(s"设备 ${device.id} 缺少旧定义 ${device.definition}")
      case Some(definition) =>
        val denseDefId = ctx.mapping.denseDefId(device.definition, device.recipeGroup)
        val wireless = ctx.mapping.defMap(device.definition).exists(_.wireless)

        val issues = Vector.newBuilder[CanvasIssue]
        val schedule = Vector.newBuilder[TimedChange]

        val wire = coveringNode(ctx, device)
        val (at, rotation) =
          if wireless then
            val size = definition.size.getOrElse(Cell(3, 3))
            // 供货源取旧占地镜像后的中心：中列、镜像底行上一行，
            // 使旧中列端口的镜像首格恰为 out_s 邻格。
            val sizeRot = rotatedSize(size, device.rotation)
            val centerX = device.at.x + sizeRot.x / 2
            (Cell(centerX, ctx.mirrorY(device.at.y + sizeRot.y - 1) - 1), 0)
          else
            val sizeRot = rotatedSize(definition.size.getOrElse(Cell(1, 1)), device.rotation)
            (Cell(device.at.x, ctx.mirrorY(device.at.y + sizeRot.y - 1)), (4 - device.rotation) % 4)

        if wireless then
          issues += ctx.issue("SOURCE-01", "Pending",
            s"矿机 ${device.id} 在 dense 中按 1x1 供货源（${wireDef(wire)}）表达，速率与物品来自资源点或覆盖输入",
            Some(device.id))

        ctx.mapping.defMap(device.definition).foreach { defMap =>
          val unmapped = defMap.unmappedFor(denseDefId)
          if unmapped.nonEmpty && !wireless then
            issues += ctx.issue("PORT-MAP", "Pending",
              s"设备 ${device.id} 的旧端口 ${unmapped.mkString("、")} 在 $denseDefId 中没有映射",
              Some(device.id))
        }

        val config1 = channelRecipesConfig(ctx, denseDefId, device, wire) match
          case Right(config) => config
          case Left(error) =>
            issues += ctx.issue("RECIPE-MAP", "Pending", error, Some(device.id))
            JsonObject.empty

        val config2 = device.portPriorities match
          case Some(priorities) if priorities.nonEmpty =>
            val entries = priorities.toVector.sortBy(_._1).flatMap { case (legacyPort, group) =>
              densePortOfDevice(ctx, device, denseDefId, legacyPort).map(port => port -> Json.fromInt(group))
            }
            if entries.isEmpty then config1
            else config1.add("customPortPriorityGroups", Json.fromBoolean(true))
              .add("portPriorityGroups", Json.fromFields(entries))
          case _ => config1

        val config3 = device.bufferCapacity match
          case Some(capacity) if capacity > 0 =>
            slotCapacityKeys(ctx, denseDefId, capacity).foldLeft(config2)((acc, kv) => acc.add(kv._1, kv._2))
          case _ => config2

        val (config4, stockIssues) = stockConfig(ctx, denseDefId, device, config3)
        stockIssues.foreach(issue => issues += issue)

        val config5 = device.portItems.toList.foldLeft(config4) { case (acc, (legacyPort, itemId)) =>
          densePortOfDevice(ctx, device, denseDefId, legacyPort) match
            case Some(densePort) =>
              portIndex(denseDefId, densePort, ctx.denseDefs) match
                case Some((g, p)) =>
                  val key = s"portGroups[$g].ports[$p].acceptRule"
                  acc.add(key, Json.obj(
                    "base" -> Json.obj("kind" -> Json.fromString("item"), "itemId" -> Json.fromString(itemId)),
                    "exclude" -> Json.arr()))
                case None => acc
            case None => acc
        }

        val config6 = device.gate match
          case Some(gate) =>
            inputPortKeys(ctx, denseDefId).foldLeft(config5) { (acc, key) =>
              acc.add(s"$key.admissionRule", Json.obj(
                "itemId" -> gate.allowedItem.map(Json.fromString).getOrElse(Json.Null),
                "limit" -> gate.quota.map(Json.fromInt).getOrElse(Json.Null),
                "perMinuteLimit" -> Json.Null))
            }
          case None => config5

        if device.powerOff then schedule += TimedChange(0, device.id, Some(false))
        if !device.enabled then
          issues += ctx.issue("STATE-01", "Pending",
            s"设备 ${device.id} 的 enabled=false 需要 dense 状态开关，当前保留为常开", Some(device.id))
        if device.activationRequired then
          issues += ctx.issue("STATE-02", "Pending",
            s"设备 ${device.id} 的激活条件在 dense 内核中以供电与配方表达，转换不携带激活标记",
            Some(device.id))

        val supplyRate = device.supplyRatePerMin
        if supplyRate.nonEmpty && !wireless && denseDefId != ResourcePlacement.Pump then
          issues += ctx.issue("SOURCE-02", "Pending",
            s"设备 ${device.id} 的自定义产速仅供货源设备支持，dense 按配方原生速率运行",
            Some(device.id))

        // 仓库初始库存：dense 虚拟仓从零开始；游戏口径是把初始物品放在
        // 实体槽位上（share-all 链接让整池共享）。绑定仓库且指定了取货物料的
        // 设备，用旧仓库存量播种其首个槽位；槽位容量同步抬到存量，避免
        // 初始数量超过容量的非法配置。
        val seededConfig: JsonObject = device.store.flatMap(storeName =>
          ctx.layout.warehouses.get(storeName).flatMap { warehouse =>
            device.portItems.values.headOption.flatMap(item =>
              warehouse.stock.get(item).map(count => (item, count.toLong)))
          }) match
          case Some((item, count)) =>
            config6
              .add("storageSlotGroups[0].slots[0].capacity", Json.fromLong(math.max(count, 1L)))
              .add("storageSlotGroups[0].slots[0].initialItemType", Json.fromString(item))
              .add("storageSlotGroups[0].slots[0].initialCount", Json.fromLong(count))
          case None => config6

        val entityDefinitionId = if wireless then wireDef(wire) else denseDefId
        val finalConfig =
          if wireless then
            val rate = supplyRate.orElse(wire.map(_.ratePerMin)).getOrElse(DefaultWireRate)
            val item = wire.map(_.itemId).getOrElse("item_ore")
            seededConfig.add(RateConfigKey, Json.fromInt(rate))
              .add("storageSlotGroups[0].slots[0].initialItemType", Json.fromString(item))
          else seededConfig

        val entity = WorldEntity(
          id = Some(device.id),
          definitionId = entityDefinitionId,
          position = GridPoint(at.x, at.y),
          rotation = GridRotation.fromDegrees(rotation * 90).getOrElse(GridRotation.R0),
          config = finalConfig
        )

        Right(DeviceOut(device.id, entity, issues.result(), schedule.result(), supplyRate,
          entityDefinitionId, device.definition, wireless))

  private def wireDef(node: Option[ResourceNode]): String =
    node.map(_.itemId) match
      case Some(item) if item.contains("liquid") => WireLiquid
      case Some(item) if item.contains("gas")    => WireGas
      case _                                     => WireSolid

  private def coveringNode(ctx: Ctx, device: Device): Option[ResourceNode] =
    ctx.legacyById.get(device.definition).flatMap { definition =>
      val size = definition.size.getOrElse(Cell(1, 1))
      val sizeRot = rotatedSize(size, device.rotation)
      ctx.layout.resourceNodes.find { node =>
        node.at.x >= device.at.x && node.at.x < device.at.x + sizeRot.x &&
          node.at.y >= device.at.y && node.at.y < device.at.y + sizeRot.y
      }
    }

  private def densePortOfDevice(ctx: Ctx, device: Device, denseDefId: String, legacyPort: String)
      : Option[String] =
    ctx.mapping.defMap(device.definition)
      .map(defMap => defMap.portsFor(denseDefId).get(legacyPort))
      .flatten

  private def channelRecipesConfig(
      ctx: Ctx,
      denseDefId: String,
      device: Device,
      node: Option[ResourceNode]
  ): Either[String, JsonObject] =
    for
      defJson <- ctx.denseDefs.get(denseDefId).toRight(s"缺少 dense 定义 $denseDefId")
      channels = defJson.hcursor.downField("recipeChannels").focus.flatMap(_.asArray)
        .getOrElse(Vector.empty).flatMap(_.hcursor.get[String]("id").toOption)
      pinned = pinnedRecipes(ctx, device, node, channels)
      mapped = pinned.map(id => id -> ctx.mapping.denseRecipeId(id))
      failures = mapped.collect { case (legacy, None) => legacy }
      _ <- Either.cond(failures.isEmpty, (),
        s"设备 ${device.id} 的配方 ${failures.mkString("、")} 在游戏目录中没有对应项")
      usable = mapped.collect { case (_, Some(dense)) => dense }
    yield
      if usable.isEmpty then JsonObject.empty
      else
        val entries = usable.zip(channels).collect { case (recipe, channel) =>
          channel -> Json.fromString(recipe)
        }
        val autoKey = defJson.hcursor.downField("recipeChannelBehavior")
          .get[String]("automaticModeConfigKey").toOption
        val base = if entries.isEmpty then JsonObject.empty
        else JsonObject.singleton("channelRecipes", Json.fromFields(entries))
        // 多通道设备：旧画布按材料自动开工，dense 以自动模式配置键表达。
        autoKey.fold(base)(key =>
          if base.contains("channelRecipes") then base.add(key, Json.fromBoolean(true)) else base)

  /** 气泵/水源按覆盖资源点钉选采集配方；显式 recipeIds 优先；
    * 未指定时按「初始投入材料可满足」推断（旧画布的按材料选配方口径）。 */
  private def pinnedRecipes(ctx: Ctx, device: Device, node: Option[ResourceNode], channels: Vector[String])
      : Vector[String] =
    if device.recipeIds.nonEmpty then device.recipeIds.toVector
    else if node.isEmpty then inferByMaterials(ctx, device, channels)
    else
      val itemId = node.get.itemId
      val pinned =
        if itemId.contains("gas") then
          if itemId.contains("xiranite") then Vector("r_gas_collector_xiranite_basic")
          else Vector("r_gas_collector_inert_basic")
        else Vector.empty[String]
      pinned.take(channels.size)

  /** 按初始投入推断配方：machineId 匹配、非隐藏、输入物品 ⊆ 初始库存。 */
  private def inferByMaterials(ctx: Ctx, device: Device, channels: Vector[String]): Vector[String] =
    if device.inputStock.isEmpty then Vector.empty
    else
      val available: Set[String] = device.inputStock.keySet
      val machine = ctx.denseDefs.get(
        ctx.mapping.denseDefId(device.definition, device.recipeGroup)).toVector
      val hit = machine.flatMap { defJson =>
        val wanted = defJson.hcursor.get[String]("id").toOption.getOrElse("")
        ctx.denseRecipes.values.toVector
          .filter { recipe =>
            recipe.hcursor.get[String]("machineId").toOption.contains(wanted)
          }
          .filter { recipe =>
            val tags = recipe.hcursor.downField("tags").focus.flatMap(_.asArray)
              .getOrElse(Vector.empty).flatMap(_.asString)
            !tags.exists(tag => tag == "ToolboxHidden" || tag == "StateControlled")
          }
          .filter { recipe =>
            val inputs = recipe.hcursor.downField("inputs").focus.flatMap(_.asArray)
              .getOrElse(Vector.empty).flatMap(_.hcursor.get[String]("itemId").toOption)
            inputs.nonEmpty && inputs.forall(available.contains)
          }
          .flatMap(_.hcursor.get[String]("id").toOption)
          .headOption
      }
      hit.take(channels.size).toVector

  private def slotCapacityKeys(ctx: Ctx, denseDefId: String, capacity: Int): Vector[(String, Json)] =
    ctx.denseDefs.get(denseDefId).toVector.flatMap { defJson =>
      defJson.hcursor.downField("storageSlotGroups").focus
        .flatMap(_.asArray).getOrElse(Vector.empty).zipWithIndex.flatMap { case (group, groupIndex) =>
        val slots = group.hcursor.downField("slots").focus.flatMap(_.asArray).getOrElse(Vector.empty)
        slots.indices.map { slotIndex =>
          (s"storageSlotGroups[$groupIndex].slots[$slotIndex].capacity", Json.fromInt(capacity))
        }
      }
    }

  /** 槽位初始库存：组名含 input 的组放 inputStock，含 output 的放 outputStock。 */
  private def stockConfig(
      ctx: Ctx,
      denseDefId: String,
      device: Device,
      base: JsonObject
  ): (JsonObject, Vector[CanvasIssue]) =
    val groups = ctx.denseDefs.get(denseDefId).toVector.flatMap { defJson =>
      defJson.hcursor.downField("storageSlotGroups").focus.flatMap(_.asArray).getOrElse(Vector.empty)
        .zipWithIndex.map { case (group, index) =>
          val id = group.hcursor.get[String]("id").toOption.getOrElse("")
          val slots = group.hcursor.downField("slots").focus.flatMap(_.asArray).getOrElse(Vector.empty).size
          (index, id, slots)
        }
    }
    def apply(stock: Map[String, Int], keyword: String, neutral: Boolean = false)
        : (Vector[(String, Json)], Option[CanvasIssue]) =
      val named = groups.filter(g => g._2.toLowerCase.contains(keyword))
      val targets =
        if named.isEmpty && neutral then
          // 中性组（如储罐 liquid_storage，组名无 input/output）：整组供一种物料。
          groups
        else named
      if stock.isEmpty || targets.isEmpty then (Vector.empty, None)
      else
        val slots: Vector[(Int, Int)] = targets.flatMap { case (groupIndex, _, slotCount) =>
          (0 until slotCount).toVector.map(slotIndex => (groupIndex, slotIndex))
        }
        val ordered = stock.toList.sortBy(_._1)
        val keys = slots.zip(ordered).flatMap { case ((groupIndex, slotIndex), (item, count)) =>
          Vector(
            (s"storageSlotGroups[$groupIndex].slots[$slotIndex].initialItemType",
              Json.fromString(item)),
            (s"storageSlotGroups[$groupIndex].slots[$slotIndex].initialCount",
              Json.fromLong(count.toLong))
          )
        }
        val leftover =
          if ordered.size <= slots.size then None
          else
            val overflow = ordered.drop(slots.size).map(_._1)
            Some(CanvasIssue("BUFFER-01", "Pending",
              s"设备 ${device.id} 的库存物品 ${overflow.mkString("、")} 在 $denseDefId 槽位中放不下，未写入初始库存",
              Some(device.id)))
        (keys, leftover)

    val (inKeys, inIssue) = apply(device.inputStock, "input")
    // 中性组兜底给 outputStock（储罐是输出储库，单一物料）。
    val (outKeys, outIssue) = apply(device.outputStock, "output", neutral = device.inputStock.isEmpty)
    val config = (inKeys ++ outKeys).foldLeft(base)((acc, kv) => acc.add(kv._1, kv._2))
    (config, inIssue.toVector ++ outIssue.toVector)

  private def inputPortKeys(ctx: Ctx, denseDefId: String): Vector[String] =
    ctx.denseDefs.get(denseDefId).toVector.flatMap { defJson =>
      defJson.hcursor.downField("portGroups").focus
        .flatMap(_.asArray).getOrElse(Vector.empty).zipWithIndex.flatMap { case (group, groupIndex) =>
        val groupId = group.hcursor.get[String]("id").toOption.getOrElse("")
        val portCount = group.hcursor.downField("ports").focus
          .flatMap(_.asArray).getOrElse(Vector.empty).size
        if groupId.toLowerCase.contains("input") then
          (0 until portCount).toVector.map(portIndex => s"portGroups[$groupIndex].ports[$portIndex]")
        else Vector.empty
      }
    }

  // ---- 线路转换 ----

  private final case class RouteOut(
      routeId: String,
      pipe: Boolean,
      entities: Vector[WorldEntity],
      issues: Vector[CanvasIssue]
  ):
    def segmentIds: Vector[String] =
      entities.map(_.id.getOrElse("")).filter(_.nonEmpty)

  private def convertRoutes(ctx: Ctx, devices: Map[String, DeviceOut])
      : Either[String, Vector[RouteOut]] =
    ctx.layout.routes.toVector.foldLeft[Either[String, Vector[RouteOut]]](Right(Vector.empty)) {
      (acc, route) =>
        for
          done <- acc
          out <- convertRoute(ctx, route, devices)
        yield done :+ out
    }

  private def convertRoute(ctx: Ctx, route: Route, devices: Map[String, DeviceOut])
      : Either[String, RouteOut] =
    val pipe = route.medium == Medium.Pipe
    for
      toRef <- route.to.toRight(s"线路 ${route.id} 缺少终点")
      from <- endpointCell(ctx, route.from, devices, route)
      dest <- endpointCell(ctx, toRef, devices, route)
      mirrored = route.cells.map(c => GridPoint(c.x, ctx.mirrorY(c.y))).toVector
      geometry <- Right(DenseLegacyRouteCells(route.id, pipe, from, dest, mirrored))
      entities <- DenseLegacyRouteGeometry.convert(Vector(geometry)).left.map { error =>
        s"线路 ${route.id} 无法转换为 dense 物流节，$error"
      }
    yield RouteOut(route.id, pipe, entities,
      Vector(
        Option.when(route.level != 0)(ctx.issue("ROUTE-01", "Pending",
          s"线路 ${route.id} 的 level=${route.level} 按地面层转换", Some(route.id))),
        Option.when(route.phaseMs != 0)(ctx.issue("ROUTE-02", "Pending",
          s"线路 ${route.id} 的 phaseMs=${route.phaseMs} 由 dense 逐拍相位接管", Some(route.id)))
      ).flatten)

  private def endpointCell(ctx: Ctx, ref: PortRef, devices: Map[String, DeviceOut], route: Route)
      : Either[String, GridPoint] =
    for
      out <- devices.get(ref.device).toRight(s"线路 ${route.id} 引用了不存在设备 ${ref.device}")
      cell <-
        if out.wireless then
          // 供货源 1x1：端口格即实体格，按旧端口镜像后的边选取出口。
          Right(out.entity.position)
        else
          for
            defMap <- ctx.mapping.defMap(out.legacyDefId)
              .toRight(s"设备 ${ref.device} 缺少映射")
            densePort <- defMap.portsFor(out.denseDefId).get(ref.port)
              .toRight(s"线路 ${route.id} 端口 ${ref.device}/${ref.port} 没有 dense 映射")
            world <- densePortWorld(ctx, out.denseDefId, densePort, out.entity.position,
              degreesOf(out.entity.rotation)).toRight(
              s"线路 ${route.id} 端口 ${ref.device}/${ref.port} 无法定位 dense 世界格")
          yield GridPoint(world._1._1, world._1._2)
    yield cell

  // ---- 其他语义 ----

  /** 总线段按镜像换边；旧 offset 口径未经实机标定，保留为 Pending。 */
  private def busIssues(ctx: Ctx): Vector[CanvasIssue] =
    if ctx.layout.busSegments.isEmpty then Vector.empty
    else Vector(ctx.issue("BUS-03", "Pending",
      "总线段按整板镜像换边转换，offset 口径未实机标定，dense 以 slotLinks 仓库存取为准", None))

  private def slotLinks(
      ctx: Ctx,
      devices: Vector[DeviceOut],
      routes: Vector[RouteOut]
  ): Vector[SlotLinkDefinition] =
    devices.flatMap { out =>
      ctx.layout.devices.find(_.id == out.id).flatMap(_.store).toList.flatMap { _ =>
        storeLinks(ctx, out, routes).map { case (groupId, slotId, itemId) =>
          SlotLinkDefinition(
            source = SlotEndpoint(out.id, groupId, slotId),
            target = SlotEndpoint(WarehouseEntity, "warehouse", itemId),
            extra = JsonObject.singleton("linkType", Json.fromString("share-all"))
              .add("id", Json.fromString(s"${out.id}:$groupId:$slotId"))
          )
        }
      }
    }

  /** 仓库绑定槽位：物品取端口指定物料；取货口按上游设备配方产物推断。 */
  private def storeLinks(ctx: Ctx, out: DeviceOut, routes: Vector[RouteOut])
      : Vector[(String, String, String)] =
    val legacy = ctx.layout.devices.find(_.id == out.id)
    val inferred: Option[String] =
      if legacy.exists(_.portItems.nonEmpty) then None
      else
        // 找到以本设备为终点的线路，其起点设备已选配方的产物按介质过滤
        // （primaryOutputs 是游戏的旗标产物，但可能与入库介质不一致）。
        ctx.layout.routes.toVector.find(_.to.exists(_.device == out.id)).flatMap { route =>
          val pipe = route.medium == Medium.Pipe
          def matches(item: String): Boolean =
            val fluid = item.contains("liquid") || item.contains("gas")
            if pipe then fluid else !fluid
          ctx.layout.devices.find(_.id == route.from.device).flatMap { source =>
            source.recipeIds.flatMap { recipeId =>
              ctx.mapping.denseRecipeId(recipeId).flatMap(ctx.denseRecipes.get).flatMap { recipe =>
                val primary = recipe.hcursor.downField("primaryOutputs").focus.flatMap(_.asArray)
                  .getOrElse(Vector.empty).flatMap(_.asString)
                val outputs = recipe.hcursor.downField("outputs").focus.flatMap(_.asArray)
                  .getOrElse(Vector.empty).flatMap(_.hcursor.get[String]("itemId").toOption)
                primary.find(matches).orElse(outputs.find(matches)).orElse(primary.headOption)
              }
            }.headOption
          }
        }
    val portItem: Option[String] = legacy.flatMap(_.portItems.values.headOption).orElse(inferred)
    ctx.denseDefs.get(out.denseDefId).toVector.flatMap { defJson =>
      defJson.hcursor.downField("storageSlotGroups").focus.flatMap(_.asArray)
        .getOrElse(Vector.empty).flatMap { group =>
          val groupId = group.hcursor.get[String]("id").toOption.getOrElse("")
          group.hcursor.downField("slots").focus.flatMap(_.asArray).getOrElse(Vector.empty)
            .flatMap { slot =>
              for
                slotId <- slot.hcursor.get[String]("id").toOption
                item <- portItem.orElse(slot.hcursor.get[String]("initialItemType").toOption)
              yield (groupId, slotId, item)
            }
        }
    }

  private def timedSchedule(ctx: Ctx, devices: Map[String, DeviceOut]): Vector[TimedChange] =
    val fromDevices = devices.values.toVector.flatMap(_.schedule)
    val fromScenario = ctx.layout.runScenario.toList.flatMap(_.changes).flatMap { change =>
      devices.get(change.device).toVector.map(out =>
        TimedChange(msToTick(change.atMs), out.id, change.powered))
    }
    (fromDevices ++ fromScenario).sortBy(change => (change.tick, change.entityId))

  private def msToTick(atMs: Long): Int =
    // dense standardTickRate = 4，250ms 一拍。
    math.max(0, ((atMs + 249L) / 250L)).toInt

  // ---- 文档组装 ----

  private def buildDocument(
      layout: FactoryLayout,
      baseId: String,
      entities: Vector[WorldEntity],
      links: Vector[SlotLinkDefinition]
  ): BlueprintDocument =
    val entries = entities.collect { case entity if entity.id.nonEmpty =>
      entity.id.get -> entity
    }
    BlueprintDocument(
      blueprintId = s"canvas-${fnv1a32(layout.asJson.noSpaces)}",
      version = "canvas-dense-1",
      name = layout.name,
      description = "旧主画布整板镜像转换",
      baseId = baseId,
      initialGridPoint = GridPoint(0, 0),
      entities = VectorMap.from(entries),
      entityOrder = entries.map(_._1),
      slotLinks = links,
      regions = Vector.empty,
      createdAt = "1970-01-01T00:00:00.000Z",
      updatedAt = "1970-01-01T00:00:00.000Z",
      extra = JsonObject.singleton("aicLegacyFactoryLayoutV1", layout.asJson)
    )

  private def fnv1a32(text: String): String =
    val hash = text.foldLeft(0x811c9dc5) { (acc, ch) =>
      (acc ^ ch) * 0x01000193
    }
    f"${hash & 0x7fffffff}%08x"
