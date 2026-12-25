package services.simulation.dense

import cats.syntax.all.*
import io.circe.{Json, JsonObject}
import io.circe.syntax.*

/**
 * schema 7 静态配方编译器。
 *
 * 输入边界只有原始蓝图、物理拓扑、节点拓扑、原始静态字典及静态规则。
 * 不执行文件读取、网络请求、随机选择、库存查询或运行时状态投影。
 *
 * 所有函数均为纯函数。外部文件读取及 JSON 文本解析可由 Cats Effect
 * 调用层完成，编译阶段不需要 IO。
 *
 * 环境覆盖在最终候选排序后绑定。独立的周期转换与状态机仍需要专门的执行器。
 */
object DenseRecipeCompiler:
  import DenseRecipeStatic.*

  private final case class Context(
      blueprint: BlueprintDocument,
      topology: DenseTopology,
      runtime: DenseRuntimeNodeTopology,
      registry: Registry,
      rules: DenseRecipeStaticRules,
      slots: DenseRecipeCompilerSlots,
      blueprintEntities: JsonObject,
      compiledDevices: JsonObject
  )

  private final case class DeviceSource(
      deviceId: String,
      definitionId: String,
      definition: Entity,
      config: JsonObject,
      purifierOutputMode: Option[String],
      syntheticSource: Boolean
  )

  private final case class ChannelSource(
      definition: DenseStaticRecipeChannel,
      manualRecipeOnly: Boolean,
      selectedRecipeId: Option[String],
      defaultRecipeId: Option[String]
  )

  private final case class Transport(
      isBelt: Boolean,
      durationTicks: Int,
      periodTicks: Int
  )

  private final case class CompiledChannel(
      channel: DenseRecipeChannel,
      selection: DenseRecipeSelectionInfo
  )

  private final case class DevicePrograms(
      channels: Vector[CompiledChannel]
  )

  private final case class CandidateSelection(
      recipes: Vector[Recipe],
      inactiveRecipeIds: Vector[String],
      excludedBySelection: Vector[String],
      excludedByDevicePolicy: Vector[String]
  )

  /**
   * entityDefinitions、recipeDefinitions 和 itemDefinitions 可以是：
   *
   *   - 原始静态定义数组
   *   - 以原始 ID 为键的 JSON 对象
   *   - 含有相应命名字段的 Registry JSON 对象
   *
   * itemDefinitions 还支持按顺序排列的物品 ID 数组或连续索引字典。
   */
  def compile(
      blueprint: BlueprintDocument,
      topology: DenseTopology,
      runtime: DenseRuntimeNodeTopology,
      entityDefinitions: Json,
      recipeDefinitions: Json,
      itemDefinitions: Json,
      rules: DenseRecipeStaticRules,
      layout: DenseRecipeIndexLayout = DenseRecipeIndexLayout()
  ): Either[DenseRecipeCompileError, DenseCompiledRecipeSet] =
    for
      _ <- validateTopology(blueprint, topology, runtime)
      _ <- validateRules(rules)
      registry <- load(
        entityDefinitions,
        recipeDefinitions,
        itemDefinitions,
        layout
      )
      _ <- validateStaticReferences(registry, rules)
      slots <- DenseRecipeCompilerSlots.build(topology, runtime, layout)
      blueprintEntities <- objectField(
        blueprint.asJson,
        "entities",
        "blueprint"
      )
      compiledDevices <- objectField(
        topology.asJson,
        "devices",
        "topology"
      )
      context = Context(
        blueprint,
        topology,
        runtime,
        registry,
        rules,
        slots,
        blueprintEntities,
        compiledDevices
      )
      devices <- runtime.deviceOrder.zipWithIndex
        .foldLeftM(Vector.empty[DevicePrograms] -> 0) {
          case ((compiled, nextIndex), (deviceId, deviceIndex)) =>
            val device = topology.devices(deviceId)
            val inventory = device.sourceEntityId.isEmpty &&
              (deviceId == DenseVirtualWarehouse.DeviceId || deviceId == DenseRebuildingDepot.DeviceId)
            val result =
              if inventory then Right(DevicePrograms(Vector.empty))
              else compileDevice(context, deviceId, deviceIndex, nextIndex)
            result.map { programs =>
              (compiled :+ programs, nextIndex + programs.channels.size)
            }
        }
        .map(_._1)
      compiledChannels = devices.flatMap(_.channels)
      binding <- DenseEnvironmentCompiler.bind(topology, registry, compiledChannels.map(_.channel))
      channels = binding._1
      projections <- DenseEnvironmentCompiler.projections(topology, registry, channels, slots)
      offsets = devices.scanLeft(0) { (offset, device) =>
        offset + device.channels.size
      }
      _ <- check(
        channels.zipWithIndex.forall { case (channel, index) =>
          channel.index == index
        },
        DenseRecipeCompileError.InvalidLayout,
        "channels",
        "通道索引与编译顺序不一致。"
      )
    yield DenseCompiledRecipeSet(
      deviceOrder = runtime.deviceOrder,
      slotOrder = slots.slotOrder,
      itemOrder = registry.itemOrder,
      slotStorageIndexes = slots.slotStorageIndexes,
      channels = channels,
      startChannelIndexes = DenseRecipeChannel.startOrder(channels),
      providerChannelIndexes = channels
        .filter(_.providesEnvironment)
        .map(_.index),
      deviceChannelOffsets = offsets,
      deviceChannelIndexes = channels.map(_.index),
      selections = compiledChannels.map(_.selection),
      environment = binding._2,
      projections = projections
    )

  /**
   * 使用十进制精确乘法。
   * 不允许四舍五入、向上取整、最少一 tick 补偿或 Int 溢出。
   */
  def exactDurationTicks(
      durationSeconds: BigDecimal,
      standardTickRate: Int,
      recipeId: String
  ): Either[DenseRecipeCompileError, Int] =
    val path = s"recipes.$recipeId.durationSeconds"

    if standardTickRate <= 0 then
      fail(
        DenseRecipeCompileError.InvalidDefinition,
        "standardTickRate",
        "标准 tick 频率必须为正整数。"
      )
    else if durationSeconds.signum <= 0 then
      fail(
        DenseRecipeCompileError.InexactDuration,
        path,
        "时长必须为正数。"
      )
    else
      val ticks = durationSeconds.bigDecimal.multiply(
        java.math.BigDecimal.valueOf(standardTickRate.toLong)
      )

      val normalized = ticks.stripTrailingZeros()

      if normalized.scale() > 0 ||
          normalized.compareTo(
            java.math.BigDecimal.valueOf(Int.MaxValue.toLong)
          ) > 0
      then
        fail(
          DenseRecipeCompileError.InexactDuration,
          path,
          s"${durationSeconds}s 在 $standardTickRate TPS 下无法精确表示为正 Int tick。"
        )
      else Right(normalized.intValueExact())

  def resolveDeviceTransportPeriodTicks(
      definitionId: String,
      rules: DenseRecipeStaticRules
  ): Either[DenseRecipeCompileError, Int] =
    for
      _ <- check(
        rules.standardTickRate > 0,
        DenseRecipeCompileError.InvalidDefinition,
        "standardTickRate",
        "标准 tick 频率必须为正整数。"
      )
      transport <- resolveTransport(definitionId, rules)
    yield transport.fold(0)(_.periodTicks)

  private def validateTopology(
      blueprint: BlueprintDocument,
      topology: DenseTopology,
      runtime: DenseRuntimeNodeTopology
  ): Result[Unit] =
    for
      _ <- check(
        topology.schemaVersion == BlueprintDocument.SchemaVersion &&
          runtime.schemaVersion == BlueprintDocument.SchemaVersion,
        DenseRecipeCompileError.InvalidTopology,
        "schemaVersion",
        s"只支持 schema ${BlueprintDocument.SchemaVersion}。"
      )
      _ <- check(
        topology.blueprintId == blueprint.blueprintId &&
          runtime.blueprintId == blueprint.blueprintId &&
          topology.baseId == blueprint.baseId &&
          runtime.baseId == blueprint.baseId,
        DenseRecipeCompileError.InvalidTopology,
        "blueprintId",
        "原始蓝图、物理拓扑和节点拓扑不属于同一蓝图及基地。"
      )
      _ <- validateOrder(
        blueprint.entityOrder,
        blueprint.entities.keySet,
        "blueprint.entityOrder"
      )
      _ <- validateOrder(
        topology.deviceOrder,
        topology.devices.keySet,
        "topology.deviceOrder"
      )
      _ <- validateOrder(
        runtime.deviceOrder,
        topology.devices.keySet,
        "runtime.deviceOrder"
      )
      _ <- check(
        runtime.deviceOrder == topology.deviceOrder,
        DenseRecipeCompileError.InvalidTopology,
        "runtime.deviceOrder",
        "设备顺序与物理拓扑不一致。"
      )
    yield ()

  private def validateRules(
      rules: DenseRecipeStaticRules
  ): Result[Unit] =
    for
      _ <- check(
        rules.standardTickRate > 0,
        DenseRecipeCompileError.InvalidDefinition,
        "standardTickRate",
        "标准 tick 频率必须为正整数。"
      )
      _ <- check(
        rules.consumptionRecipeTag.trim.nonEmpty,
        DenseRecipeCompileError.InvalidDefinition,
        "consumptionRecipeTag",
        "必须提供固定版本的消耗配方标签。"
      )
      _ <- rules.domainFlagsByPlaceholder.toVector.sortBy(_._1).traverse_ {
        case (id, flags) =>
          check(
            id.trim.nonEmpty &&
              id != "any" &&
              id != "same-as-input" &&
              flags > 0,
            DenseRecipeCompileError.InvalidDefinition,
            s"domainFlagsByPlaceholder.$id",
            "物品域占位符必须具有非零正位掩码，且不得覆盖保留占位符。"
          )
      }
      _ <- rules.transportByDefinitionId.toVector.sortBy(_._1).traverse_ {
        case (id, transport) =>
          check(
            id.trim.nonEmpty &&
              transport.durationSeconds.signum > 0 &&
              transport.implicitChannelId.forall(_.trim.nonEmpty),
            DenseRecipeCompileError.InvalidDefinition,
            s"transportByDefinitionId.$id",
            "运输设备 ID、运输时长或隐式通道 ID 无效。"
          )
      }
      _ <- rules.waterPurifier.traverse_ { purifier =>
        check(
          purifier.definitionId.trim.nonEmpty &&
            purifier.intakeChannelIds.nonEmpty &&
            purifier.intakeChannelIds.forall(_.trim.nonEmpty) &&
            purifier.byproductChannelId.trim.nonEmpty &&
            !purifier.intakeChannelIds.contains(purifier.byproductChannelId) &&
            purifier.collectRecipeId.trim.nonEmpty &&
            purifier.byproductRecipeId.trim.nonEmpty &&
            purifier.collectRecipeId != purifier.byproductRecipeId,
          DenseRecipeCompileError.InvalidDefinition,
          "waterPurifier",
          "净水设备的通道或配方常量无效。"
        )
      }
    yield ()

  private def validateStaticReferences(
      registry: Registry,
      rules: DenseRecipeStaticRules
  ): Result[Unit] =
    val knownRecipes = registry.recipesById.keySet

    for
      _ <- rules.activityIdsByRecipeId.toVector.sortBy(_._1).traverse_ {
        case (recipeId, activities) =>
          check(
            knownRecipes.contains(recipeId) &&
              activities.nonEmpty &&
              activities.forall(_.trim.nonEmpty),
            DenseRecipeCompileError.InvalidDefinition,
            s"activityIdsByRecipeId.$recipeId",
            "活动限制引用了未知配方或空活动 ID。"
          )
      }
      _ <- rules.eligibleChannelIdsByMachineRecipe.toVector
        .sortBy(_._1)
        .traverse_ { case ((definitionId, recipeId), channels) =>
          check(
            registry.entities.contains(definitionId) &&
              knownRecipes.contains(recipeId) &&
              channels.nonEmpty &&
              channels.forall(_.trim.nonEmpty),
            DenseRecipeCompileError.InvalidDefinition,
            s"eligibleChannelIdsByMachineRecipe.$definitionId.$recipeId",
            "通道限制引用了未知设备、未知配方或空通道集合。"
          )
        }
      _ <- rules.waterPurifier.traverse_ { purifier =>
        if !registry.entities.contains(purifier.definitionId) then Right(())
        else
          check(
            knownRecipes.contains(purifier.collectRecipeId) &&
              knownRecipes.contains(purifier.byproductRecipeId),
            DenseRecipeCompileError.UnresolvedReference,
            "waterPurifier",
            "净水设备缺少采集配方或副产物配方。"
          )
      }
    yield ()

  private def objectField(
      value: Json,
      field: String,
      path: String
  ): Result[JsonObject] =
    value.asObject.flatMap(_(field)).flatMap(_.asObject).toRight(
      DenseRecipeCompileError(
        DenseRecipeCompileError.InvalidTopology,
        s"$path.$field",
        "缺少对象字段。"
      )
    )

  private def resolveDeviceSource(
      context: Context,
      deviceId: String
  ): Result[DeviceSource] =
    val path = s"devices.$deviceId"

    for
      device <- context.compiledDevices(deviceId)
        .flatMap(_.asObject)
        .toRight(
          DenseRecipeCompileError(
            DenseRecipeCompileError.UnresolvedReference,
            path,
            "无法读取物理设备声明。"
          )
        )
      compiledDefinitionId <- optional[String](device, "definitionId", path)
      sourceEntityId <- optional[String](device, "sourceEntityId", path)
      entityId <- optional[String](device, "entityId", path)
      sourceCandidates = (
        sourceEntityId.toVector ++
          entityId.toVector ++
          Vector(deviceId)
      ).distinct
      sources = sourceCandidates.flatMap { id =>
        context.blueprintEntities(id).flatMap(_.asObject).map(fields => id -> fields)
      }
      _ <- check(
        sources.size <= 1,
        DenseRecipeCompileError.InvalidTopology,
        path,
        s"设备对应多个原始蓝图实体 ${sources.map(_._1).mkString(", ")}。"
      )
      raw = sources.headOption.map(_._2).getOrElse(JsonObject.empty)
      rawDefinitionId <- optional[String](raw, "definitionId", path)
      definitionId <- compiledDefinitionId.orElse(rawDefinitionId).toRight(
        DenseRecipeCompileError(
          DenseRecipeCompileError.UnresolvedReference,
          path,
          "无法确定设备的原始静态定义 ID。"
        )
      )
      transport = context.rules.transportByDefinitionId.contains(definitionId)
      _ <- check(
        sources.nonEmpty || transport,
        DenseRecipeCompileError.UnresolvedReference,
        path,
        "普通设备没有对应的原始蓝图实体，无法恢复配方配置。"
      )
      _ <- check(
        transport || rawDefinitionId.forall(_ == definitionId),
        DenseRecipeCompileError.InvalidTopology,
        path,
        "原始实体和编译设备的定义 ID 不一致。"
      )
      definition <- context.registry.entities.get(definitionId).toRight(
        DenseRecipeCompileError(
          DenseRecipeCompileError.UnresolvedReference,
          path,
          s"静态实体字典中不存在 $definitionId。"
        )
      )
      config <- optional[JsonObject](raw, "config", path)
        .map(_.getOrElse(JsonObject.empty))
      rawPurifier <- optional[JsonObject](raw, "waterPurifierNode", path)
      configPurifier <- optional[JsonObject](
        config,
        "waterPurifierNode",
        s"$path.config"
      )
      compiledPurifier <- optional[JsonObject](
        device,
        "waterPurifierNode",
        path
      )
      purifierRules = context.rules.waterPurifier
        .filter(_.definitionId == definitionId)
      _ <-
        if rawPurifier.nonEmpty ||
            configPurifier.nonEmpty ||
            compiledPurifier.nonEmpty
        then
          if purifierRules.nonEmpty then Right(())
          else unsupported(
            path,
            "检测到净水设备专用配置，缺少固定版本的净水设备静态规则。"
          )
        else Right(())
      purifierMode <-
        if purifierRules.isEmpty then Right(Option.empty[String])
        else
          for
            rawMode <- optional[String](
              rawPurifier.getOrElse(JsonObject.empty),
              "outputMode",
              path
            )
            nestedMode <- optional[String](
              configPurifier.getOrElse(JsonObject.empty),
              "outputMode",
              s"$path.config.waterPurifierNode"
            )
            directMode <- optional[String](
              config,
              "outputMode",
              s"$path.config"
            )
            staticMode <- optional[String](
              compiledPurifier.getOrElse(JsonObject.empty),
              "outputMode",
              s"$path.waterPurifierNode"
            )
            modes = Vector(rawMode, nestedMode, directMode, staticMode)
              .flatten
              .distinct
            _ <- check(
              modes.size <= 1,
              DenseRecipeCompileError.InvalidBlueprint,
              path,
              "净水设备的静态输出模式相互冲突。"
            )
          yield modes.headOption
    yield DeviceSource(
      deviceId = deviceId,
      definitionId = definitionId,
      definition = definition,
      config = config,
      purifierOutputMode = purifierMode,
      syntheticSource = sources.isEmpty
    )

  private def resolveTransport(
      definitionId: String,
      rules: DenseRecipeStaticRules
  ): Result[Option[Transport]] =
    rules.transportByDefinitionId.get(definitionId).traverse { transport =>
      val suffix =
        if transport.isBelt then "belt-transport"
        else "pipe-transport"

      exactDurationTicks(
        transport.durationSeconds,
        rules.standardTickRate,
        s"$definitionId:$suffix"
      ).map { ticks =>
        Transport(
          isBelt = transport.isBelt,
          durationTicks = ticks,
          periodTicks = math.min(ticks, rules.standardTickRate)
        )
      }
    }

  private def resolveChannelDefinitions(
      context: Context,
      device: DeviceSource,
      machineRecipes: Vector[Recipe]
  ): Result[Vector[DenseStaticRecipeChannel]] =
    val path = s"devices.${device.deviceId}.recipeChannels"
    val declared = device.definition.recipeChannels.getOrElse(Vector.empty)
    val implicitDefinitions = context.rules.implicitChannelsByDefinitionId
      .getOrElse(device.definitionId, Vector.empty)
    val transport = context.rules.transportByDefinitionId.get(device.definitionId)

    val resolved =
      if declared.nonEmpty && implicitDefinitions.nonEmpty then
        fail[Vector[DenseStaticRecipeChannel]](
          DenseRecipeCompileError.InvalidDefinition,
          path,
          "同一设备同时提供显式通道及隐式通道，无法确定唯一声明来源。"
        )
      else if declared.nonEmpty then Right(declared)
      else if implicitDefinitions.nonEmpty then Right(implicitDefinitions)
      else
        transport.flatMap(_.implicitChannelId) match
          case Some(channelId) =>
            context.slots.singleSourceGroup(device.deviceId, path).map { group =>
              Vector(
                DenseStaticRecipeChannel(
                  id = channelId,
                  ingredientStorageGroupIds = Vector(group),
                  productStorageGroupIds = Vector(group)
                )
              )
            }

          case None if transport.nonEmpty =>
            unsupported(
              path,
              "运输设备缺少静态通道声明，无法确定隐式运输通道的 ID 和存储组。"
            )

          case None if machineRecipes.nonEmpty =>
            unsupported(
              path,
              "设备存在静态配方但没有可解析的通道声明，" +
                s"涉及配方 ${machineRecipes.map(_.id).mkString(", ")}。"
            )

          case None =>
            Right(Vector.empty[DenseStaticRecipeChannel])

    for
      definitions <- resolved
      _ <- uniqueIds(definitions.map(_.id), path)
      _ <- definitions.traverse_ { channel =>
        val channelPath = s"$path.${channel.id}"

        for
          _ <- check(
            channel.ingredientStorageGroupIds.forall(_.trim.nonEmpty) &&
              channel.productStorageGroupIds.forall(_.trim.nonEmpty),
            DenseRecipeCompileError.InvalidDefinition,
            channelPath,
            "通道存储组 ID 不能为空。"
          )
          _ <- channel.channelType match
            case "normal-channel" | "consumption-channel" =>
              Right(())

            case other =>
              unsupported(
                channelPath,
                s"未支持的配方通道类型 $other。"
              )
          _ <- channel.projectionRangeIds.traverse_ { ids =>
            val ranges = device.definition.ranges.getOrElse(Vector.empty).map(_.id).toSet
            check(ids.nonEmpty && ids.forall(ranges.contains),
              DenseRecipeCompileError.InvalidDefinition, channelPath, "未定义的投影范围")
          }
        yield ()
      }
    yield definitions.zipWithIndex
      .sortBy { case (channel, originalIndex) =>
        (if channel.consumption then 0 else 1, originalIndex)
      }
      .map(_._1)

  private def automaticMode(
      device: DeviceSource
  ): Result[Option[Boolean]] =
    val key = device.definition.recipeChannelBehavior
      .flatMap(_.automaticModeConfigKey)
    val path = s"devices.${device.deviceId}.config"

    key match
      case None =>
        Right(None)

      case Some(configKey) if configKey.trim.isEmpty =>
        fail(
          DenseRecipeCompileError.InvalidDefinition,
          path,
          "automaticModeConfigKey 不能为空。"
        )

      case Some(configKey) =>
        Right(Some(device.config(configKey).flatMap(_.asBoolean).contains(true)))

  private def readSelections(
      device: DeviceSource,
      channels: Vector[DenseStaticRecipeChannel]
  ): Result[Map[String, String]] =
    val path = s"devices.${device.deviceId}.config"
    val known = channels.map(_.id).toSet

    for
      channelRecipes <- optional[JsonObject](
        device.config,
        "channelRecipes",
        path
      ).map(_.getOrElse(JsonObject.empty))
      entries <- channelRecipes.toVector.traverse { case (channelId, value) =>
        for
          _ <- check(
            known.contains(channelId),
            DenseRecipeCompileError.InvalidBlueprint,
            s"$path.channelRecipes.$channelId",
            "选配方引用了不存在的通道。"
          )
          selected <-
            if value.isNull then Right(Option.empty[String])
            else
              decode[String](value, s"$path.channelRecipes.$channelId")
                .flatMap { id =>
                  check(
                    id.trim.nonEmpty,
                    DenseRecipeCompileError.InvalidBlueprint,
                    s"$path.channelRecipes.$channelId",
                    "选配方 ID 不能为空。"
                  ).map(_ => Option(id))
                }
        yield selected.map(id => channelId -> id)
      }
      channelMap = entries.flatten.toMap
      single <- optional[String](device.config, "recipeId", path)
      result <- single match
        case None =>
          Right(channelMap)

        case Some(recipeId) =>
          channels match
            case Vector(channel) =>
              for
                _ <- check(
                  recipeId.trim.nonEmpty,
                  DenseRecipeCompileError.InvalidBlueprint,
                  s"$path.recipeId",
                  "选配方 ID 不能为空。"
                )
                _ <- check(
                  channelMap.get(channel.id).forall(_ == recipeId),
                  DenseRecipeCompileError.InvalidBlueprint,
                  s"$path.recipeId",
                  "单通道选配方与 channelRecipes 声明相互冲突。"
                )
              yield channelMap.updated(channel.id, recipeId)

            case _ =>
              unsupported(
                s"$path.recipeId",
                "单一 recipeId 无法唯一映射到当前设备的多个通道或空通道集合。"
              )
    yield result

  private def active(
      recipe: Recipe,
      rules: DenseRecipeStaticRules
  ): Boolean =
    val activities =
      rules.activityIdsByRecipeId.getOrElse(
        recipe.id,
        recipe.activityIds.getOrElse(Vector.empty).toSet ++
          recipe.activityId.toSet ++
          recipe.tags.filter(_.startsWith("activity:")).map(_.stripPrefix("activity:"))
      )

    activities.isEmpty || activities.exists(rules.activeActivityIds.contains)

  private def eligible(
      recipe: Recipe,
      device: DeviceSource,
      channel: DenseStaticRecipeChannel,
      rules: DenseRecipeStaticRules
  ): Boolean =
    val explicitIds = recipe.channelIds.map(_.toSet)
      .orElse(recipe.channelId.map(id => Set(id)))

    val channelRestriction = rules.eligibleChannelIdsByMachineRecipe
      .get((device.definitionId, recipe.id))
      .orElse(explicitIds)

    val consumption = recipe.tags.contains(rules.consumptionRecipeTag)

    val compatible = channel.projectionRangeIds match
      case Some(ids) => recipe.periodicRangeConversion.exists(p => ids.forall(p.rangeIds.contains))
      case None => recipe.periodicRangeConversion.isEmpty
    compatible && channelRestriction.forall(_.contains(channel.id)) &&
      consumption == channel.consumption

  private def validateMachineChannels(
      context: Context,
      device: DeviceSource,
      channels: Vector[DenseStaticRecipeChannel],
      recipes: Vector[Recipe]
  ): Result[Unit] =
    val channelIds = channels.map(_.id).toSet
    val path = s"devices.${device.deviceId}.recipeChannels"

    recipes.traverse_ { recipe =>
      val explicit = context.rules.eligibleChannelIdsByMachineRecipe
        .get((device.definitionId, recipe.id))
        .orElse(recipe.channelIds.map(_.toSet))
        .orElse(recipe.channelId.map(id => Set(id)))

      for
        _ <- explicit.traverse_ { ids =>
          check(
            ids.nonEmpty && ids.subsetOf(channelIds),
            DenseRecipeCompileError.InvalidDefinition,
            path,
            s"配方 ${recipe.id} 的通道限制无法解析，" +
              s"未知通道 ${(ids -- channelIds).toVector.sorted.mkString(", ")}。"
          )
        }
        _ <-
          if channels.exists(channel =>
              eligible(recipe, device, channel, context.rules)
            )
          then Right(())
          else unsupported(
            path,
            s"机器作用域内的配方 ${recipe.id} 没有匹配的通道，" +
              "请检查固定版本的通道资格关系和 consumption 标签。"
          )
      yield ()
    }

  private def compileChannelSources(
      context: Context,
      device: DeviceSource,
      definitions: Vector[DenseStaticRecipeChannel],
      machineRecipes: Vector[Recipe]
  ): Result[Vector[ChannelSource]] =
    val path = s"devices.${device.deviceId}.config"
    val machineRecipeIds = machineRecipes.map(_.id).toSet
    val purifier = context.rules.waterPurifier
      .exists(_.definitionId == device.definitionId)

    for
      selections <- readSelections(device, definitions)
      mode <-
        if definitions.isEmpty then Right(Option.empty[Boolean])
        else automaticMode(device)
      sources <- definitions.traverse { channel =>
        // 上游只把当前活动目录中仍然存在的配方设为默认值。保留原始选择供诊断。
        val requested = selections.get(channel.id)
        val selected = requested.filter(id => context.registry.recipesById.get(id)
          .exists(recipe => active(recipe, context.rules)))
        val manual = channel.projectionRangeIds.isDefined ||
          mode.fold(channel.manualRecipeOnly.getOrElse(false))(automatic => !automatic)

        for
          _ <- selected.traverse_ { id =>
            for
              recipe <- context.registry.recipesById.get(id).toRight(
                DenseRecipeCompileError(
                  DenseRecipeCompileError.UnresolvedReference,
                  s"$path.channelRecipes.${channel.id}",
                  s"选中的静态配方 $id 不存在。"
                )
              )
              _ <- check(
                machineRecipeIds.contains(id),
                DenseRecipeCompileError.InvalidBlueprint,
                s"$path.channelRecipes.${channel.id}",
                s"配方 $id 不属于设备 ${device.definitionId} 的机器作用域。"
              )
              _ <- check(
                eligible(recipe, device, channel, context.rules),
                DenseRecipeCompileError.InvalidBlueprint,
                s"$path.channelRecipes.${channel.id}",
                s"配方 $id 不允许在通道 ${channel.id} 中执行。"
              )
            yield ()
          }
          _ <-
            if device.syntheticSource && manual && !purifier then
              unsupported(
                s"$path.channelRecipes.${channel.id}",
                "合成设备需要手动选配方，但没有可追溯的原始蓝图实体。"
              )
            else Right(())
        yield ChannelSource(
          definition = channel,
          manualRecipeOnly = manual,
          selectedRecipeId = requested,
          defaultRecipeId = selected
        )
      }
    yield sources

  private def selectCandidates(
      context: Context,
      device: DeviceSource,
      channel: ChannelSource,
      machineRecipes: Vector[Recipe]
  ): CandidateSelection =
    val matched = machineRecipes.filter { recipe =>
      eligible(recipe, device, channel.definition, context.rules)
    }

    val (available, inactive) = matched.partition { recipe =>
      active(recipe, context.rules)
    }

    val purifier = context.rules.waterPurifier
      .filter(_.definitionId == device.definitionId)

    purifier match
      case Some(static) =>
        val channelId = channel.definition.id

        val allowed =
          if static.intakeChannelIds.contains(channelId) then
            Some(static.collectRecipeId)
          else if channelId == static.byproductChannelId &&
              !device.purifierOutputMode.contains("manual-rate")
          then Some(static.byproductRecipeId)
          else None

        val (selected, excluded) = available.partition { recipe =>
          allowed.contains(recipe.id)
        }

        CandidateSelection(
          recipes = selected,
          inactiveRecipeIds = inactive.map(_.id),
          excludedBySelection = Vector.empty,
          excludedByDevicePolicy = excluded.map(_.id)
        )

      case None if channel.manualRecipeOnly =>
        val (selected, excluded) = available.partition { recipe =>
          channel.defaultRecipeId.contains(recipe.id)
        }

        CandidateSelection(
          recipes = selected,
          inactiveRecipeIds = inactive.map(_.id),
          excludedBySelection = excluded.map(_.id),
          excludedByDevicePolicy = Vector.empty
        )

      case None =>
        CandidateSelection(
          recipes = available,
          inactiveRecipeIds = inactive.map(_.id),
          excludedBySelection = Vector.empty,
          excludedByDevicePolicy = Vector.empty
        )

  private def compileDevice(
      context: Context,
      deviceId: String,
      deviceIndex: Int,
      firstChannelIndex: Int
  ): Result[DevicePrograms] =
    for
      device <- resolveDeviceSource(context, deviceId)
      machineRecipes = context.registry.machineRecipes(
        device.definitionId,
        context.rules
      )
      transport <- resolveTransport(device.definitionId, context.rules)
      definitions <- resolveChannelDefinitions(context, device, machineRecipes)
      _ <- validateMachineChannels(
        context,
        device,
        definitions,
        machineRecipes
      )
      sources <- compileChannelSources(
        context,
        device,
        definitions,
        machineRecipes
      )
      channels <- sources.zipWithIndex.traverse { case (source, localIndex) =>
        compileChannel(
          context = context,
          device = device,
          deviceIndex = deviceIndex,
          channelIndex = firstChannelIndex + localIndex,
          source = source,
          machineRecipes = machineRecipes,
          transport = transport
        )
      }
    yield DevicePrograms(channels)

  private def compileChannel(
      context: Context,
      device: DeviceSource,
      deviceIndex: Int,
      channelIndex: Int,
      source: ChannelSource,
      machineRecipes: Vector[Recipe],
      transport: Option[Transport]
  ): Result[CompiledChannel] =
    val definition = source.definition
    val path = s"devices.${device.deviceId}.recipeChannels.${definition.id}"
    val selection = selectCandidates(context, device, source, machineRecipes)

    val dynamic =
      transport.filter(_ =>
        !source.manualRecipeOnly && !definition.consumption
      ).map { definitionTransport =>
        DenseRecipeProgram.dynamicTransport(
          definitionId = device.definitionId,
          isBelt = definitionTransport.isBelt,
          durationTicks = definitionTransport.durationTicks
        )
      }

    for
      ingredientSlots <- context.slots.collect(
        deviceId = device.deviceId,
        groupIds = definition.ingredientStorageGroupIds,
        ingredient = true,
        path = s"$path.ingredientStorageGroupIds"
      )
      productSlots <- context.slots.collect(
        deviceId = device.deviceId,
        groupIds = definition.productStorageGroupIds,
        ingredient = false,
        path = s"$path.productStorageGroupIds"
      )
      registryPrograms <- selection.recipes.traverse { recipe =>
        compileProgram(
          recipe,
          context.registry.itemIndexById,
          context.rules,
          path
        )
      }
      combined = dynamic.toVector ++ registryPrograms
      _ <- uniqueIds(
        combined.map(_.recipeId),
        s"$path.candidates"
      )
      candidates = DenseRecipeProgram.sortByEfficiency(combined)
      _ <- candidates.traverse_ { recipe =>
        for
          _ <- check(
            recipe.inputs.isEmpty || ingredientSlots.nonEmpty,
            DenseRecipeCompileError.InvalidTopology,
            path,
            s"配方 ${recipe.recipeId} 有输入物品但没有原料槽位。"
          )
          _ <- check(
            recipe.outputs.isEmpty ||
              recipe.warehouseOutput ||
              productSlots.nonEmpty,
            DenseRecipeCompileError.InvalidTopology,
            path,
            s"配方 ${recipe.recipeId} 有设备产物但没有产物槽位。"
          )
        yield ()
      }
    yield CompiledChannel(
      channel = DenseRecipeChannel(
        index = channelIndex,
        deviceIndex = deviceIndex,
        channelId = definition.id,
        startPolicy = definition.policy,
        ingredientSlotIndexes = ingredientSlots,
        productSlotIndexes = productSlots,
        candidates = candidates,
        producer = device.definition.producer,
        consumptionChannel = definition.consumption,
        projectionChannel = definition.projectionRangeIds.isDefined,
        transportPeriodTicks = transport.fold(0)(_.periodTicks)
      ),
      selection = DenseRecipeSelectionInfo(
        channelIndex = channelIndex,
        manualRecipeOnly = source.manualRecipeOnly,
        selectedRecipeId = source.selectedRecipeId,
        defaultRecipeId = source.defaultRecipeId,
        inactiveRecipeIds = selection.inactiveRecipeIds,
        excludedBySelection = selection.excludedBySelection,
        excludedByDevicePolicy = selection.excludedByDevicePolicy
      )
    )

  private def compileProgram(
      recipe: Recipe,
      itemIndexById: Map[String, Int],
      rules: DenseRecipeStaticRules,
      channelPath: String
  ): Result[DenseRecipeProgram] =
    val path = s"$channelPath.candidates.${recipe.id}"
    val requiredEnvironment = recipe.requiredEnvironmentAnyOf
      .getOrElse(Vector.empty)

    for
      _ <- recipe.recipeType match
        case DenseRecipeProgram.ReservedItem |
            DenseRecipeProgram.ImmediateConsume =>
          Right(())

        case other =>
          unsupported(
            s"$path.recipeType",
            s"未支持的配方执行类型 $other。"
          )
      _ <- recipe.outputTarget match
        case None | Some("device") | Some("warehouse") =>
          Right(())

        case Some(other) =>
          unsupported(
            s"$path.outputTarget",
            s"未支持的产物提交目标 $other。"
          )
      _ <- recipe.periodicRangeConversion.traverse_ { projection =>
        check(
          projection.programId.nonEmpty && Set(0, 1)(projection.side) &&
            projection.rangeIds.nonEmpty && recipe.inputs.isEmpty && recipe.outputs.isEmpty,
          DenseRecipeCompileError.InvalidDefinition, path, "无效投影配方"
        )
      }
      _ <- requiredEnvironment.zipWithIndex.traverse_ {
        case (itemId, index) =>
          requireItemIndex(
            itemIndexById,
            itemId,
            s"$path.requiredEnvironmentAnyOf[$index]"
          ).void
      }
      _ <- recipe.environmentOutput.traverse_ { output =>
        for
          _ <- requireItemIndex(
            itemIndexById,
            output.itemId,
            s"$path.environmentOutput.itemId"
          )
          _ <- check(
            output.rangeId.trim.nonEmpty,
            DenseRecipeCompileError.InvalidDefinition,
            s"$path.environmentOutput.rangeId",
            "环境输出范围 ID 不能为空。"
          )
        yield ()
      }
      ticks <- exactDurationTicks(
        recipe.durationSeconds,
        rules.standardTickRate,
        recipe.id
      )
      inputs <- recipe.inputs.zipWithIndex.traverse {
        case (item, index) =>
          compileItemRule(
            item = item,
            output = false,
            itemIndexById = itemIndexById,
            domainFlags = rules.domainFlagsByPlaceholder,
            path = s"$path.inputs[$index]"
          )
      }
      outputs <- recipe.outputs.zipWithIndex.traverse {
        case (item, index) =>
          compileItemRule(
            item = item,
            output = true,
            itemIndexById = itemIndexById,
            domainFlags = rules.domainFlagsByPlaceholder,
            path = s"$path.outputs[$index]"
          )
      }
      _ <- check(
        !outputs.exists(_.kind == DenseRecipeItemRule.SameAsInput) ||
          inputs.nonEmpty,
        DenseRecipeCompileError.InvalidDefinition,
        path,
        "same-as-input 产物缺少对应的输入物品。"
      )
    yield DenseRecipeProgram(
      recipeId = recipe.id,
      recipeType = recipe.recipeType,
      durationTicks = ticks,
      inputs = inputs,
      outputs = outputs,
      probability = recipe.probability,
      environmentProviderIndex = -1,
      warehouseOutput = recipe.outputTarget.contains("warehouse"),
      warehouseSubmit = recipe.id == "r_warehouse_submit",
      powerOutput = recipe.powerOutput.getOrElse(0.0),
      warehouseOutputAmounts = None
    )

  private def requireItemIndex(
      itemIndexById: Map[String, Int],
      itemId: String,
      path: String
  ): Result[Int] =
    itemIndexById.get(itemId).toRight(
      DenseRecipeCompileError(
        DenseRecipeCompileError.UnresolvedReference,
        path,
        s"无法解析静态物品 $itemId。"
      )
    )

  private def compileItemRule(
      item: ItemAmount,
      output: Boolean,
      itemIndexById: Map[String, Int],
      domainFlags: Map[String, Int],
      path: String
  ): Result[DenseRecipeItemRule] =
    if item.amount <= 0 then
      fail(
        DenseRecipeCompileError.InvalidDefinition,
        s"$path.amount",
        "物品数量必须为正整数。"
      )
    else if item.itemId == "any" then
      val kind =
        if output then DenseRecipeItemRule.SameAsInput
        else DenseRecipeItemRule.AnyItem

      Right(DenseRecipeItemRule(kind, -1, item.amount))
    else if output && item.itemId == "same-as-input" then
      Right(
        DenseRecipeItemRule(
          DenseRecipeItemRule.SameAsInput,
          -1,
          item.amount
        )
      )
    else
      domainFlags.get(item.itemId) match
        case Some(_) if output =>
          fail(
            DenseRecipeCompileError.InvalidDefinition,
            s"$path.itemId",
            s"产物不能使用物品域占位符 ${item.itemId}。"
          )

        case Some(flags) =>
          Right(
            DenseRecipeItemRule(
              DenseRecipeItemRule.Domain,
              flags,
              item.amount
            )
          )

        case None =>
          requireItemIndex(
            itemIndexById,
            item.itemId,
            s"$path.itemId"
          ).map { index =>
            DenseRecipeItemRule(
              DenseRecipeItemRule.Exact,
              index,
              item.amount
            )
          }