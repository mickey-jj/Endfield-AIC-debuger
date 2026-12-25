package services.simulation.dense

import cats.effect.IO
import io.circe.{Json, JsonObject}
import io.circe.syntax.*
import scala.collection.immutable.{Map, Set, Vector, VectorMap}
import services.blueprint.objects.{Device, FactoryLayout, PortRef, Route}
import services.registry.objects.FacilityDef

/**
 * FactoryLayout(schema = 1) 到 BlueprintDocument(schemaVersion = 7)
 * 的严格转换边界。
 *
 * 固定对照版本为 MIT 上游提交
 * 46b0491749740b232f9bc352a1990c6135a6c1b1。
 *
 * 支持范围：
 *   1. 经过显式核对的主画布、设备、端口和旋转。
 *   2. 已确认默认运行状态等价的普通设备。
 *   3. level = 0、phaseMs = 0、具有明确起终端口的旧物流路径。
 *   4. 经外部 CheckedConfig 双向验证的配方和端口优先级。
 *
 * 不支持的旧状态直接返回 Left，不输出部分蓝图。
 *
 * 附加的旧图快照用于保留原始 ID、placementOrder、路由边界、
 * 画布元数据和其他已接受字段，不作为跳过语义校验的依据。
 *
 * 这里的无损针对已经解码的 FactoryLayout 值。
 * 旧 JSON 在解码前存在的未知字段、原始空白和字段顺序不属于该值，
 * 因而不承诺原始 JSON 字节级往返。
 *
 * 本适配器不声明所有旧图均与上游兼容。
 */
object DenseLegacyLayoutAdapter:

  import DenseLegacyAdapterMapping.*
  import DenseLegacyBoardGeometry.{LocatedPort, Placed}

  type DefinitionLookup = String => Option[FacilityDef]

  type EffectfulDefinitionLookup = String => IO[Option[FacilityDef]]

  val SourceField: String =
    "aicLegacyFactoryLayoutV1"

  private final case class Endpoint(
      reference: PortRef,
      port: LocatedPort
  )

  private final case class ResolvedRoute(
      source: Route,
      from: Endpoint,
      to: Endpoint,
      geometry: DenseLegacyRouteCells
  )

  private final case class Binding(
      deviceId: String,
      portId: String
  )

  private def check(
      condition: Boolean,
      message: => String
  ): Either[String, Unit] =
    Either.cond(condition, (), message)

  private def nonEmpty(
      value: String,
      field: String
  ): Either[String, Unit] =
    check(value.trim.nonEmpty, s"$field 不能为空")

  private def unique[A](
      values: Vector[A],
      field: String
  ): Either[String, Unit] =
    val counts = values.groupMapReduce(identity)(_ => 1)(_ + _)

    values.find(value => counts(value) > 1) match
      case Some(value) =>
        Left(s"$field 重复，值为 $value")
      case None =>
        Right(())

  private def traverse[A, B](
      values: Vector[A]
  )(
      f: A => Either[String, B]
  ): Either[String, Vector[B]] =
    values.foldLeft[Either[String, Vector[B]]](Right(Vector.empty)) {
      (result, value) =>
        for
          accumulated <- result
          next <- f(value)
        yield accumulated :+ next
    }

  private def validateLayout(
      layout: FactoryLayout,
      mapping: DenseLegacyAdapterMapping,
      metadata: Metadata
  ): Either[String, Unit] =
    val board = mapping.board
    val devices = layout.devices.toVector
    val routes = layout.routes.toVector

    val unsupported = Vector(
      Option.when(layout.warehouses.nonEmpty)(
        "warehouses 需要独立的仓库状态映射"
      ),
      Option.when(layout.resourceNodes.nonEmpty)(
        "resourceNodes 需要资源节点和进料状态映射"
      ),
      Option.when(layout.runScenario.nonEmpty)(
        "runScenario 需要场景和初始运行状态映射"
      ),
      Option.when(layout.busSegments.nonEmpty)(
        "busSegments 需要总线连接及运行语义映射"
      ),
      Option.when(layout.region.nonEmpty)(
        "region 需要明确的区域和基地映射"
      )
    ).flatten

    for
      _ <- check(
        layout.schema == 1,
        s"只接受 FactoryLayout schema=1，实际为 ${layout.schema}"
      )

      _ <- check(
        BlueprintDocument.SchemaVersion == 7,
        s"当前 BlueprintDocument schemaVersion=" +
          s"${BlueprintDocument.SchemaVersion}，需要固定版本 7"
      )

      _ <- nonEmpty(layout.ruleVersion, "FactoryLayout.ruleVersion")
      _ <- nonEmpty(board.baseId, "目标 baseId")
      _ <- nonEmpty(metadata.blueprintId, "目标 blueprintId")

      _ <- check(
        layout.width > 0 && layout.height > 0 && layout.outerRing >= 0,
        "旧主画布 width、height 必须为正且 outerRing 不能为负"
      )

      _ <- check(
        layout.ruleVersion == board.ruleVersion,
        s"旧 ruleVersion=${layout.ruleVersion} 与已核对版本 " +
          s"${board.ruleVersion} 不一致"
      )

      _ <- check(
        layout.width == board.width &&
          layout.height == board.height &&
          layout.outerRing == board.outerRing,
        s"旧画布规格 (${layout.width},${layout.height},${layout.outerRing}) " +
          s"与已核对规格 (${board.width},${board.height},${board.outerRing}) 不一致"
      )

      _ <- check(
        unsupported.isEmpty,
        unsupported.mkString("旧图包含未映射状态：", "；", "")
      )

      _ <- unique(
        mapping.facilities.map(_.legacyDefinition.id),
        "旧设备定义映射键"
      )

      _ <- traverse(devices) { device =>
        for
          _ <- nonEmpty(device.id, "旧设备 ID")
          _ <- nonEmpty(device.definition, s"设备 ${device.id} 的 definition")
        yield ()
      }

      _ <- traverse(routes) { route =>
        nonEmpty(route.id, "旧线路 ID")
      }

      _ <- unique(devices.map(_.id), "旧设备 ID")
      _ <- unique(routes.map(_.id), "旧线路 ID")

      _ <- unique(
        devices.map(_.id) ++ routes.map(_.id),
        "旧设备与线路的标识"
      )

      _ <- unique(
        devices.flatMap(_.placementOrder),
        "显式 placementOrder，无法确定唯一设备插入顺位"
      )

      _ <- mapping.checkedConfig match
        case Some(codec) =>
          check(
            codec.upstreamCommit == UpstreamCommit,
            s"CheckedConfig 对照版本 ${codec.upstreamCommit} " +
              s"与固定版本 $UpstreamCommit 不一致"
          )
        case None =>
          Right(())
    yield ()

  /**
   * 所有具有额外运行语义的字段均逐项检查。
   *
   * Option 的显式值即使为 0 也不等同于 None。
   * 非空库存 Map 即使所有数量为 0 也不自动删除。
   */
  private def validateDeviceState(
      device: Device,
      facility: Facility
  ): Either[String, Unit] =
    val unsupported = Vector(
      Option.when(!device.enabled)(
        "enabled=false 需要设备启停状态"
      ),
      Option.when(device.bufferCapacity.nonEmpty)(
        "bufferCapacity 需要显式缓冲容量映射"
      ),
      Option.when(device.inputStock.nonEmpty)(
        "inputStock 需要输入库存及物品 ID 映射"
      ),
      Option.when(device.outputStock.nonEmpty)(
        "outputStock 需要输出库存及物品 ID 映射"
      ),
      Option.when(device.powerOff)(
        "powerOff=true 需要供电状态"
      ),
      Option.when(device.activationRequired)(
        "activationRequired=true 需要激活状态"
      ),
      Option.when(device.gate.nonEmpty)(
        "gate 需要闸门配置及运行状态"
      ),
      Option.when(device.autoClear)(
        "autoClear=true 需要自动清理语义"
      ),
      Option.when(device.store.nonEmpty)(
        "store 需要仓库引用映射"
      ),
      Option.when(device.portItems.nonEmpty)(
        "portItems 需要指定端口、物品及进料语义映射"
      ),
      Option.when(device.supplyRatePerMin.nonEmpty)(
        "supplyRatePerMin 需要进料来源和速率状态"
      )
    ).flatten

    val policyError = facility.statePolicy match
      case StatePolicy.VerifiedPlain =>
        None

      case StatePolicy.RequiresRecipe =>
        Option.when(device.recipeIds.isEmpty)(
          "设备需要明确配方，不能根据设备类型推导 recipeIds"
        )

      case StatePolicy.RequiresAdditionalState(detail) =>
        Some(s"设备需要额外运行状态，$detail")

      case StatePolicy.Unverified =>
        Some("尚未核对默认进料、供电、库存和配方语义")

    val errors = unsupported ++ policyError.toVector

    check(
      errors.isEmpty,
      errors.mkString(s"设备 ${device.id} 无法无损转换：", "；", "")
    )

  /**
   * 显式 placementOrder 升序排列。
   * 没有 placementOrder 的设备排在显式顺位之后，保持 devices 原顺序。
   *
   * 不使用 Long.MaxValue 作为缺省顺位，避免与真实顺位冲突。
   */
  private def orderedDevices(
      layout: FactoryLayout
  ): Vector[Device] =
    layout.devices.toVector.zipWithIndex
      .sortBy { case (device, index) =>
        device.placementOrder match
          case Some(order) => (0, order, index)
          case None        => (1, 0L, index)
      }
      .map(_._1)

  private def placeDevices(
      layout: FactoryLayout,
      mapping: DenseLegacyAdapterMapping,
      lookup: DefinitionLookup
  ): Either[String, Vector[Placed]] =
    val facilities = mapping.facilities
      .map(facility => facility.legacyDefinition.id -> facility)
      .toMap

    orderedDevices(layout)
      .foldLeft[Either[String, Vector[Placed]]](Right(Vector.empty)) {
        (result, device) =>
          for
            placed <- result

            definition <- lookup(device.definition)
              .toRight(
                s"设备 ${device.id} 找不到旧定义 ${device.definition}"
              )

            facility <- facilities
              .get(device.definition)
              .toRight(
                s"设备 ${device.id} 缺少旧定义 ${device.definition} " +
                  "到上游设备的已核对映射"
              )

            _ <- validateDeviceState(device, facility)

            current <- DenseLegacyBoardGeometry.place(
              device,
              definition,
              facility,
              mapping
            )

            _ <- placed.find(_.rect.intersects(current.rect)) match
              case Some(previous) =>
                Left(
                  s"设备 ${device.id} 与设备 ${previous.device.id} 占地重叠"
                )
              case None =>
                Right(())
          yield placed :+ current
      }

  private def recipeSelections(
      placed: Placed
  ): Either[String, Vector[RecipeSelection]] =
    val device = placed.device
    val recipes = placed.facility.recipes
    val ids = device.recipeIds.toVector
    val label = s"设备 ${device.id}"

    for
      _ <- unique(ids, s"$label 的 recipeIds")

      _ <- unique(
        recipes.map(_.legacyRecipeId),
        s"$label 的旧配方映射键"
      )

      _ <- unique(
        recipes.map(recipe => (recipe.recipeId, recipe.channel)),
        s"$label 的上游配方与通道映射"
      )

      byId = recipes.map(recipe => recipe.legacyRecipeId -> recipe).toMap

      selections <- traverse(ids) { id =>
        for
          _ <- nonEmpty(id, s"$label 的旧配方 ID")

          recipe <- byId
            .get(id)
            .toRight(s"$label 的 recipeIds=$id 缺少明确的上游配方映射")

          _ <- nonEmpty(recipe.recipeId, s"$label 的上游配方 ID")
          _ <- nonEmpty(recipe.channel, s"$label 的上游配方通道")
        yield RecipeSelection(
          recipeId = recipe.recipeId,
          channel = recipe.channel
        )
      }

      _ <- unique(
        selections.map(_.channel),
        s"$label 的目标配方通道，不能自动合并多个配方"
      )
    yield selections

  private def mappedPriorities(
      placed: Placed
  ): Either[String, Option[Map[String, Int]]] =
    placed.device.portPriorities match
      case None =>
        Right(None)

      case Some(priorities) =>
        val label = s"设备 ${placed.device.id}"

        for
          entries <- traverse(priorities.toVector.sortBy(_._1)) {
            case (legacyId, priority) =>
              for
                port <- placed.ports
                  .get(legacyId)
                  .toRight(
                    s"$label 的 portPriorities 引用了未映射端口 $legacyId"
                  )
              yield port.portId -> priority
          }

          _ <- unique(
            entries.map(_._1),
            s"$label 的 portPriorities 目标端口"
          )
        yield Some(VectorMap.from(entries): Map[String, Int])

  private def deviceConfig(
      placed: Placed,
      mapping: DenseLegacyAdapterMapping
  ): Either[String, JsonObject] =
    val label = s"设备 ${placed.device.id}"
    val definitionId = placed.facility.definitionId
    val rotation = placed.rotation.rotation

    for
      recipes <- recipeSelections(placed)
      priorities <- mappedPriorities(placed)

      selection = Selection(
        recipes = recipes,
        portPriorities = priorities
      )

      config <-
        if selection.isEmpty then
          Right(JsonObject.empty)
        else
          val fields = Vector(
            Option.when(recipes.nonEmpty)("recipeIds"),
            Option.when(priorities.nonEmpty)("portPriorities")
          ).flatten.mkString(",")

          for
            codec <- mapping.checkedConfig.toRight(
              s"$label 已完成 $fields 的标识映射，" +
                "但缺少固定版本 schema 7 的已核对配置编解码器"
            )

            encoded <- codec
              .encode(definitionId, rotation, selection)
              .left.map(error => s"$label 配置编码失败，$error")

            _ <- check(
              encoded.nonEmpty,
              s"$label 的 $fields 被编码为空配置，拒绝丢弃旧字段"
            )

            decoded <- codec
              .decode(definitionId, rotation, encoded)
              .left.map(error => s"$label 配置回读失败，$error")

            _ <- check(
              decoded == selection,
              s"$label 的 $fields 无法通过配置往返校验"
            )
          yield encoded
    yield config

  private def deviceEntity(
      placed: Placed,
      mapping: DenseLegacyAdapterMapping
  ): Either[String, WorldEntity] =
    deviceConfig(placed, mapping).map { config =>
      WorldEntity(
        id = Some(placed.device.id),
        definitionId = placed.facility.definitionId,
        position = placed.rect.origin,
        rotation = placed.rotation.rotation,
        config = config
      )
    }

  private def endpoint(
      route: Route,
      reference: PortRef,
      expectedFlow: Flow,
      transport: Transport,
      devices: Map[String, Placed]
  ): Either[String, Endpoint] =
    val label =
      s"线路 ${route.id} 的端口 ${reference.device}/${reference.port}"

    for
      _ <- nonEmpty(reference.device, s"$label 的设备 ID")
      _ <- nonEmpty(reference.port, s"$label 的旧端口 ID")

      device <- devices
        .get(reference.device)
        .toRight(s"$label 引用了不存在的设备")

      port <- device.ports
        .get(reference.port)
        .toRight(s"$label 在旧定义或已核对端口映射中不存在")

      _ <- check(
        port.definition.medium == route.medium,
        s"$label 的旧 medium 与线路 medium 不一致"
      )

      _ <- check(
        port.transport == transport,
        s"$label 的目标物流种类与线路不一致"
      )

      _ <- check(
        port.flow == expectedFlow,
        s"$label 的方向为 ${port.flow}，需要 $expectedFlow"
      )

      _ <- check(
        port.level == route.level,
        s"$label 的 level=${port.level} 与线路 level=${route.level} 不一致"
      )
    yield Endpoint(reference, port)

  private def resolveRoute(
      route: Route,
      devices: Map[String, Placed],
      placed: Vector[Placed],
      mapping: DenseLegacyAdapterMapping
  ): Either[String, ResolvedRoute] =
    val label = s"线路 ${route.id}"
    val cells = route.cells.toVector.map(DenseLegacyBoardGeometry.point)

    for
      _ <- check(
        route.level == 0,
        s"$label 的 level=${route.level} 需要额外的层或桥接映射"
      )

      _ <- check(
        route.phaseMs == 0,
        s"$label 的 phaseMs=${route.phaseMs} 需要物流初始相位状态"
      )

      destination <- route.to.toRight(
        s"$label 缺少 to，不能推导开放线路的终点或进料状态"
      )

      _ <- check(
        route.from != destination,
        s"$label 的起终端口相同"
      )

      transport <- mapping.media
        .get(route.medium)
        .toRight(s"$label 缺少 medium=${route.medium} 的明确映射")

      from <- endpoint(
        route,
        route.from,
        Flow.Output,
        transport,
        devices
      )

      to <- endpoint(
        route,
        destination,
        Flow.Input,
        transport,
        devices
      )

      _ <- unique(cells, s"$label 的 cells 传送格")

      _ <- traverse(cells.zipWithIndex) { case (cell, index) =>
        for
          _ <- check(
            DenseLegacyBoardGeometry.inside(
              cell,
              mapping.board.width,
              mapping.board.height
            ),
            s"$label 的第 ${index + 1} 个传送格 ${cell.key} 超出主画布"
          )

          _ <- placed.find(_.rect.contains(cell)) match
            case Some(device) =>
              Left(
                s"$label 的第 ${index + 1} 个传送格 ${cell.key} " +
                  s"与设备 ${device.device.id} 占地重叠"
              )
            case None =>
              Right(())
        yield ()
      }

      firstNeighbour = cells.headOption.getOrElse(to.port.cell)
      lastNeighbour = cells.lastOption.getOrElse(from.port.cell)

      _ <- check(
        from.port.faces(firstNeighbour),
        s"$label 的起点端口格 ${from.port.cell.key} 朝向 ${from.port.side}，" +
          s"无法连接 ${firstNeighbour.key}"
      )

      _ <- check(
        to.port.faces(lastNeighbour),
        s"$label 的终点端口格 ${to.port.cell.key} 朝向 ${to.port.side}，" +
          s"无法连接 ${lastNeighbour.key}"
      )
    yield ResolvedRoute(
      source = route,
      from = from,
      to = to,
      geometry = DenseLegacyRouteCells(
        routeId = route.id,
        pipe = transport.isPipe,
        origin = from.port.cell,
        destination = to.port.cell,
        cells = cells
      )
    )

  private def binding(endpoint: Endpoint): Binding =
    Binding(
      deviceId = endpoint.reference.device,
      portId = endpoint.port.portId
    )

  /**
   * 拒绝同一目标端口被多条线路复用。
   * 分支、汇流和共享端口需要经过核对的独立连接语义。
   */
  private def validateBindings(
      routes: Vector[ResolvedRoute]
  ): Either[String, Unit] =
    val bindings = routes.flatMap { route =>
      Vector(binding(route.from), binding(route.to))
    }

    unique(bindings, "线路使用的上游设备端口")

  /**
   * 相邻且相向的设备端口可能在上游形成直接连接。
   * 如果旧图没有对应的零格线路，则无法保证连接关系保持不变。
   *
   * 当前边界保守拒绝这种情况。
   */
  private def validateDirectConnections(
      placed: Vector[Placed],
      routes: Vector[ResolvedRoute]
  ): Either[String, Unit] =
    val ports = placed.flatMap { device =>
      device.ports.values.toVector
        .sortBy(_.legacyPortId)
        .map { port =>
          Binding(device.device.id, port.portId) -> port
        }
    }

    val inputs = ports.filter(_._2.flow == Flow.Input)
    val outputs = ports.filter(_._2.flow == Flow.Output)

    val declared = routes
      .filter(_.geometry.cells.isEmpty)
      .map(route => binding(route.from) -> binding(route.to))
      .toSet

    traverse(outputs) { case (outputId, output) =>
      val adjacent = inputs.filter { case (inputId, input) =>
        outputId.deviceId != inputId.deviceId &&
          output.transport == input.transport &&
          output.level == input.level &&
          output.faces(input.cell) &&
          input.faces(output.cell)
      }

      adjacent.find { case (inputId, _) =>
        !declared.contains(outputId -> inputId)
      } match
        case Some((inputId, _)) =>
          Left(
            s"设备端口 ${outputId.deviceId}/${outputId.portId} 与 " +
              s"${inputId.deviceId}/${inputId.portId} 相向相邻，" +
              "旧图未声明直接线路，无法保证连接语义不变"
          )

        case None =>
          Right(())
    }.map(_ => ())

  private def resolveRoutes(
      layout: FactoryLayout,
      placed: Vector[Placed],
      mapping: DenseLegacyAdapterMapping
  ): Either[String, Vector[ResolvedRoute]] =
    val devices = placed.map(item => item.device.id -> item).toMap

    for
      routes <- traverse(layout.routes.toVector) { route =>
        resolveRoute(route, devices, placed, mapping)
      }

      _ <- validateBindings(routes)
      _ <- validateDirectConnections(placed, routes)
    yield routes

  private def entityEntries(
      entities: Vector[WorldEntity]
  ): Either[String, Vector[(String, WorldEntity)]] =
    for
      entries <- traverse(entities.zipWithIndex) { case (entity, index) =>
        for
          id <- entity.id.toRight(
            s"第 ${index + 1} 个生成实体缺少 ID"
          )
          _ <- nonEmpty(id, s"第 ${index + 1} 个生成实体的 ID")
          _ <- nonEmpty(entity.definitionId, s"实体 $id 的 definitionId")
        yield id -> entity
      }

      _ <- unique(
        entries.map(_._1),
        "生成实体 ID，设备 ID 与物流节 ID 不能冲突"
      )
    yield entries

  /**
   * 保留旧图的结构化来源信息。
   *
   * 尤其是零格直连没有对应的物流节实体，必须单独保留线路 ID、
   * 线路顺序以及映射后的端口关系。
   */
  private def sourceJson(
      layout: FactoryLayout,
      routes: Vector[ResolvedRoute]
  ): Json =
    val bindings = routes.map { route =>
      Json.obj(
        "routeId" -> Json.fromString(route.source.id),
        "fromDevice" -> Json.fromString(route.from.reference.device),
        "fromPort" -> Json.fromString(route.from.port.portId),
        "toDevice" -> Json.fromString(route.to.reference.device),
        "toPort" -> Json.fromString(route.to.port.portId),
        "segmentIds" -> Json.fromValues(
          route.geometry.cells.indices.map { index =>
            Json.fromString(s"${route.source.id}:$index")
          }
        )
      )
    }

    Json.obj(
      "upstreamCommit" -> Json.fromString(UpstreamCommit),
      "layout" -> layout.asJson,
      "routeBindings" -> Json.fromValues(bindings)
    )

  private def buildDocument(
      layout: FactoryLayout,
      mapping: DenseLegacyAdapterMapping,
      metadata: Metadata,
      devices: Vector[WorldEntity],
      routes: Vector[ResolvedRoute],
      segments: Vector[WorldEntity]
  ): Either[String, BlueprintDocument] =
    val expectedSegmentIds = routes.flatMap { route =>
      route.geometry.cells.indices.map { index =>
        s"${route.source.id}:$index"
      }
    }

    for
      _ <- check(
        segments.map(_.id) == expectedSegmentIds.map(id => Some(id)),
        "物流节数量、ID 或插入顺序与旧线路不一致"
      )

      entries <- entityEntries(devices ++ segments)

      order = entries.map(_._1)
      entities = VectorMap.from(entries)

      _ <- check(
        entities.size == entries.size &&
          order.size == entities.size &&
          order.toSet == entities.keySet,
        "生成实体集合与 entityOrder 不一致"
      )

      source = sourceJson(layout, routes)

      recovered <- source.hcursor
        .get[FactoryLayout]("layout")
        .left
        .map(error => s"旧图来源快照无法回读，${error.message}")

      _ <- check(
        recovered == layout,
        "旧图来源快照未通过 FactoryLayout 往返校验"
      )

      document = BlueprintDocument(
        blueprintId = metadata.blueprintId,
        version = metadata.version,
        name = layout.name,
        description = metadata.description,
        baseId = mapping.board.baseId,
        initialGridPoint = mapping.board.initialGridPoint,
        entities = entities,
        entityOrder = order,
        slotLinks = Vector.empty,
        regions = Vector.empty,
        createdAt = metadata.createdAt,
        updatedAt = metadata.updatedAt,
        extra = JsonObject.singleton(SourceField, source)
      )

      decoded <- document.asJson
        .as[BlueprintDocument]
        .left
        .map(error => s"schema 7 蓝图无法回读，${error.message}")

      _ <- check(
        decoded == document,
        "生成蓝图未通过 BlueprintDocument 的 Circe 往返校验"
      )
    yield document

  private def convertValidated(
      layout: FactoryLayout,
      mapping: DenseLegacyAdapterMapping,
      metadata: Metadata,
      lookup: DefinitionLookup
  ): Either[String, BlueprintDocument] =
    for
      placed <- placeDevices(layout, mapping, lookup)

      devices <- traverse(placed) { device =>
        deviceEntity(device, mapping)
      }

      routes <- resolveRoutes(layout, placed, mapping)

      segments <- DenseLegacyRouteGeometry.convert(
        routes.map(_.geometry)
      )

      document <- buildDocument(
        layout,
        mapping,
        metadata,
        devices,
        routes,
        segments
      )
    yield document

  /**
   * 纯函数入口。
   *
   * lookup 应当是同一份不可变旧 registry 快照的查询函数。
   * 每个旧定义只查询一次，避免同一次转换读取不同版本的定义。
   *
   * 使用方式：
   *
   * DenseLegacyLayoutAdapter.convert(
   *   layout,
   *   checkedMapping,
   *   metadata,
   *   oldDefinitions.get
   * )
   */
  def convert(
      layout: FactoryLayout,
      mapping: DenseLegacyAdapterMapping,
      metadata: Metadata,
      lookup: DefinitionLookup
  ): Either[String, BlueprintDocument] =
    for
      _ <- validateLayout(layout, mapping, metadata)

      definitions <- traverse(
        layout.devices.toVector.map(_.definition).distinct
      ) { id =>
        lookup(id)
          .toRight(s"找不到旧设备定义 $id")
          .map(definition => id -> definition)
      }

      snapshot = definitions.toMap

      document <- convertValidated(
        layout,
        mapping,
        metadata,
        snapshot.get
      )
    yield document

  /**
   * Cats Effect 入口。
   *
   * 数据库、文件或其他外部 registry 查询由调用方提供 IO。
   * 查询失败保留在 IO 的错误通道中。
   * 格式不兼容和缺少映射通过 Either.Left 返回。
   *
   * 纯转换逻辑不直接执行 IO。
   */
  def convertIO(
      layout: FactoryLayout,
      mapping: DenseLegacyAdapterMapping,
      metadata: Metadata,
      lookup: EffectfulDefinitionLookup
  ): IO[Either[String, BlueprintDocument]] =
    IO.defer {
      validateLayout(layout, mapping, metadata) match
        case Left(error) =>
          IO.pure(Left(error))

        case Right(_) =>
          val ids = layout.devices.toVector.map(_.definition).distinct

          val initial: IO[Either[String, Map[String, FacilityDef]]] =
            IO.pure(Right(Map.empty[String, FacilityDef]))

          val loaded = ids.foldLeft(initial) { (result, id) =>
            result.flatMap {
              case Left(error) =>
                IO.pure(Left(error))

              case Right(snapshot) =>
                lookup(id).map {
                  case Some(definition) =>
                    Right(snapshot.updated(id, definition))

                  case None =>
                    Left(s"找不到旧设备定义 $id")
                }
            }
          }

          loaded.map {
            case Left(error) =>
              Left(error)

            case Right(snapshot) =>
              convertValidated(
                layout,
                mapping,
                metadata,
                snapshot.get
              )
          }
    }

  /**
   * 校验并恢复由本适配器产生的旧布局。
   *
   * 仅从 extra 读取来源快照不足以证明蓝图仍与旧图一致。
   * 本方法重新转换快照，并逐项比较完整 BlueprintDocument。
   *
   * 如果外部编辑器删除了来源字段、修改了实体或改变了连接配置，
   * 则返回 Left，不返回过期的旧布局。
   */
  def restoreVerified(
      document: BlueprintDocument,
      mapping: DenseLegacyAdapterMapping,
      lookup: DefinitionLookup
  ): Either[String, FactoryLayout] =
    val metadata = Metadata(
      blueprintId = document.blueprintId,
      version = document.version,
      description = document.description,
      createdAt = document.createdAt,
      updatedAt = document.updatedAt
    )

    for
      source <- document.extra(SourceField)
        .toRight(s"蓝图缺少 $SourceField，无法无损恢复旧布局")

      commit <- source.hcursor
        .get[String]("upstreamCommit")
        .left
        .map(error => s"旧图来源缺少上游版本，${error.message}")

      _ <- check(
        commit == UpstreamCommit,
        s"旧图来源版本 $commit 与固定版本 $UpstreamCommit 不一致"
      )

      layout <- source.hcursor
        .get[FactoryLayout]("layout")
        .left
        .map(error => s"旧图来源数据无效，${error.message}")

      rebuilt <- convert(layout, mapping, metadata, lookup)

      _ <- check(
        rebuilt == document,
        "当前蓝图与旧图来源重新转换的结果不一致，不能返回过期布局"
      )
    yield layout
