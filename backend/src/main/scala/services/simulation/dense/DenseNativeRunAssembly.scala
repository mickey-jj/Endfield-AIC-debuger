package services.simulation.dense

import cats.syntax.all.*
import io.circe.{Decoder, Json}

import scala.annotation.tailrec

/**
 * 从原始蓝图装配可直接交给 DenseKernel 的首拍运行状态。
 *
 * 输入只有原始蓝图和静态目录。执行文档、拓扑、物流布局、配方编译
 * 与第 0 拍运输输入均由本模块按上游固定版本规则生成。
 *
 * 运输与加工共用同一份库存和组件物品，索引空间沿用物流布局。
 */
object DenseNativeRunAssembly:

  final case class Assembly(
      transport: DenseTransportInput,
      recipe: DenseRecipeTickInput,
      devicePeriods: Vector[Int],
      sources: Vector[DenseBatchSource],
      admission: DenseAdmissionCompiler.Compiled,
      powerByDevice: Map[String, DensePower.DevicePower],
      totalPowerDemand: Double,
      topology: DenseTopology,
      runtime: DenseRuntimeNodeTopology,
      itemIds: Vector[String],
      warehouseSlots: Vector[Int],
      slotStorage: Vector[Int],
      ignoreStock: Vector[Boolean],
      vents: Vector[DenseBatchSource] = Vector.empty,
      purifiers: Vector[DensePurifier] = Vector.empty,
      clearances: Vector[DenseClearance] = Vector.empty
  )

  private final case class RecipeInputs(
      entityDefinitions: Json,
      itemDefinitions: Json,
      recipeDefinitions: Json,
      rules: DenseRecipeStaticRules
  )

  private given Decoder[DenseStaticTransportRecipe] =
    Decoder.instance { cursor =>
      for
        isBelt <- cursor.get[Boolean]("isBelt")
        durationSeconds <- cursor.get[BigDecimal]("durationSeconds")
      yield DenseStaticTransportRecipe(
        isBelt = isBelt,
        durationSeconds = durationSeconds
      )
    }

  private def required[A: Decoder](json: Json, field: String): Either[String, A] =
    json.hcursor.get[A](field).leftMap { error =>
      s"静态目录字段 $field 解码失败，${error.getMessage}"
    }

  private def requiredDefinitions(json: Json, field: String): Either[String, Json] =
    required[Json](json, field).flatMap { value =>
      Either.cond(
        value.isArray || value.isObject,
        value,
        s"静态目录字段 $field 必须为数组或 JSON 对象。"
      )
    }

  private def decodeRecipeInputs(json: Json): Either[String, RecipeInputs] =
    for
      entityDefinitions <- requiredDefinitions(json, "definitions")
      itemDefinitions <- requiredDefinitions(json, "itemDefinitions")
      recipeDefinitions <- requiredDefinitions(json, "recipeDefinitions")
      standardTickRate <- required[Int](json, "standardTickRate")
      consumptionRecipeTag <- required[String](json, "consumptionRecipeTag")
      domainFlagsByPlaceholder <- required[Map[String, Int]](
        json,
        "domainFlagsByPlaceholder"
      )
      transportByDefinitionId <- required[Map[String, DenseStaticTransportRecipe]](
        json,
        "transportByDefinitionId"
      )
    yield RecipeInputs(
      entityDefinitions = entityDefinitions,
      itemDefinitions = itemDefinitions,
      recipeDefinitions = recipeDefinitions,
      rules = DenseRecipeStaticRules(
        standardTickRate = standardTickRate,
        consumptionRecipeTag = consumptionRecipeTag,
        domainFlagsByPlaceholder = domainFlagsByPlaceholder,
        transportByDefinitionId = transportByDefinitionId,
        waterPurifier = Some(DensePurifier.rules)
      )
    )

  /**
   * 上游 resolveEffectiveIgnoreStock：沿有向 share-all 代理链查找，
   * 链上任意槽位为无限即生效。
   */
  private def effectiveIgnoreStock(slots: DenseNativeStorageLayout): Vector[Boolean] =
    val size = slots.configs.size

    @tailrec
    def resolve(current: Int, remaining: Int): Boolean =
      if remaining <= 0 then false
      else if slots.slotIgnoreStock(current) then true
      else
        val next = slots.slotCanonicalIndexes(current)
        if next == current then false else resolve(next, remaining - 1)

    Vector.tabulate(size)(index => resolve(index, size))

  private def clampCapacity(capacity: Long): Int =
    math.min(capacity, Int.MaxValue.toLong).toInt

  def assemble(
      catalogJson: Json,
      blueprint: Json,
      strictBase: Boolean = false
  ): Either[String, Assembly] =
    for
      baseDefinitions = catalogJson.hcursor
        .downField("baseDefinitions")
        .focus
        .getOrElse(Json.fromValues(Vector.empty[Json]))

      prepared <- ResourcePlacement.prepare(catalogJson,blueprint,strictBase)
      execution <- DenseExecutionDocument.prepare(prepared.document, baseDefinitions)

      compilation <- DenseBlueprintCompiler.compile(execution, catalogJson)

      layout <- compilation.transportPlan

      (input, plan) = layout

      recipeInputs <- decodeRecipeInputs(catalogJson)

      document <- DenseTopologyCompiler.decodeBlueprint(execution).map(DensePurifier.configured)

      recipes <- DenseRecipeCompiler
        .compile(
          blueprint = document,
          topology = input.topology,
          runtime = input.runtime,
          entityDefinitions = recipeInputs.entityDefinitions,
          recipeDefinitions = recipeInputs.recipeDefinitions,
          itemDefinitions = recipeInputs.itemDefinitions,
          rules = recipeInputs.rules,
          layout = DenseRecipeIndexLayout(
            slotOrder = Some(plan.names.slotIds),
            itemOrder = Some(plan.names.itemIds),
            slotStorageIndexes = Some(plan.slots.slotStorage)
          )
        )
        .leftMap(_.toString)

      raw <- plan.route0
      profiles = document.entities.valuesIterator.flatMap(_.config("aicWarehouse90000")).toVector.distinct
      _ <- Either.cond(profiles.size <= 1, (), "同一仓库不能配置不同期初库存")
      profile <- profiles.headOption match
        case None => Right(None)
        case Some(value) => value.as[Set[String]].left.map(_ => "仓库期初清单无效").map(Some(_))
      roots = raw.warehouseSlots.zipWithIndex.collect { case (slot, item) if slot >= 0 && !plan.slots.slotIgnoreStock(slot) =>
        plan.slots.slotStorage(slot) -> item
      }.toMap
      _ <- Either.cond(profile.forall(_.subsetOf(roots.valuesIterator.map(plan.names.itemIds).toSet + "*")), (), "仓库物品无效")
      warehouseConfig <- blueprint.hcursor.getOrElse[io.circe.JsonObject]("aicWarehouse")(io.circe.JsonObject.empty).leftMap(_ => "仓库配置无效")
      warehouse = Json.fromJsonObject(warehouseConfig).hcursor
      stock <- warehouse.getOrElse[Map[String, Int]]("stock")(Map.empty).leftMap(_ => "初始库存必须为整数")
      rates <- warehouse.getOrElse[Map[String, Int]]("rates")(Map.empty).leftMap(_ => "外部矿产量必须为整数")
      minerals = catalogJson.hcursor.downField("itemDefinitions").focus.flatMap(_.asArray).toVector.flatten
        .filter(_.hcursor.get[Set[String]]("tags").exists(_("矿石"))).flatMap(_.hcursor.get[String]("id").toOption).toSet
      finiteItems = roots.valuesIterator.map(plan.names.itemIds).toSet
      _ <- Either.cond(stock.forall((id,n) => finiteItems(id) && n>=0 && n<=90000), (), "初始库存限仓库物品，每种 0 至 90000")
      _ <- Either.cond(rates.forall((id,n) => finiteItems(id) && minerals(id) && n>=0 && n<=100000), (), "外部矿产量限矿石，每分钟 0 至 100000")
      mines = rates.toVector.sortBy(_._1).collect { case (id,n) if n > 0 =>
        val item = plan.names.itemIds.indexOf(id)
        DenseBatchSource(raw.warehouseSlots(item),item,n)
      }
      finite = profile.nonEmpty || stock.nonEmpty || rates.nonEmpty
      route0 = if !finite then raw else
        val items = profile.getOrElse(Set.empty[String])
        raw.copy(storage = raw.storage.zipWithIndex.map { case (entry, index) =>
          roots.get(index).fold(entry) { i =>
            val id = plan.names.itemIds(i)
            val full = Option.when(items("*") || items(id))(90000)
            stock.get(id).orElse(full).fold(entry)(n => entry.copy(item = i, count = n))
          }
        })

      vents <- prepared.sources.traverse { supply =>
        val physical = input.topology.slots.collectFirst {
          case (id,s) if s.storageSlotGroupDefinitionId=="gas_output_buffer" &&
            input.topology.devices.get(s.deviceId).exists(_.sourceEntityId==supply.id) => id
        }
        val slot = plan.slots.configs.indexWhere(cfg => physical.exists(cfg.compiledSlotId.contains))
        val item = plan.names.itemIds.indexOf(supply.item)
        Either.cond(slot>=0 && item>=0, DenseBatchSource(slot,item,supply.rate),
          s"气矿 ${supply.id} 输出槽或物品映射失败 ($slot,$item)")
      }
      assembly <- build(
        topology = input.topology,
        runtime = input.runtime,
        plan = plan,
        recipes = recipes,
        route0 = route0,
        itemDomains = compilation.catalog.itemDomains,
        definitions = compilation.catalog.catalog.definitions
          .map(definition => definition.id -> definition)
          .toMap,
        standardTickRate = recipeInputs.rules.standardTickRate
      )
      purifiers <- DensePurifier.compile(document, assembly, plan)
    yield
      val clearance = DenseClearance.compile(document, recipeInputs.entityDefinitions,
        input.topology, plan, assembly.recipe)
      if !finite then assembly.copy(vents = vents, purifiers = purifiers, clearances = clearance)
      else
        // Loader belts use transport capacities, whereas recipes and wireless boxes
        // consult warehouseCapacities. Resolve both through the same canonical storage.
        val views = plan.slots.slotStorage.map(roots.contains)
        val limits = assembly.transport.slotCapacities.map(_.zip(views).map {
          case (_, true) => 90000L
          case (n, false) => n
        })
        val capacities = assembly.recipe.warehouseCapacities.zip(views).map {
          case (_, true) => Some(90000)
          case (n, false) => n
        }
        assembly.copy(vents = vents ++ mines, purifiers = purifiers, clearances = clearance,
          transport = assembly.transport.copy(slotCapacities = limits),
          recipe = assembly.recipe.copy(warehouseCapacities = capacities))

  private def build(
      topology: DenseTopology,
      runtime: DenseRuntimeNodeTopology,
      plan: DenseNativeTransportPlan,
      recipes: DenseCompiledRecipeSet,
      route0: DenseTransportInput,
      itemDomains: Map[String, Int],
      definitions: Map[String, EntityDefinition],
      standardTickRate: Int
  ): Either[String, Assembly] =
    val slots = plan.slots
    val ignoreStock = effectiveIgnoreStock(slots)

    val warehouseItemByStorage = route0.warehouseSlots.zipWithIndex.flatMap {
      case (slot, item) =>
        if slot >= 0 then Vector(slots.slotStorage(slot) -> item)
        else Vector.empty[(Int, Int)]
    }.toMap

    def isUnlimitedWarehouseView(view: Int): Boolean =
      warehouseItemByStorage.get(slots.slotStorage(view)) match
        case None => false
        case Some(item) =>
          val warehouseSlot = route0.warehouseSlots(item)
          warehouseSlot >= 0 && warehouseSlot == view &&
            ignoreStock.lift(warehouseSlot).contains(true)

    val transportCapacities = slots.slotCapacities.indices.toVector.map { view =>
      if isUnlimitedWarehouseView(view) then Int.MaxValue
      else clampCapacity(slots.slotCapacities(view))
    }

    val recipeCapacities = slots.slotCapacities.indices.toVector.map { view =>
      clampCapacity(slots.slotCapacities(view))
    }

    val recipeWarehouseCapacities = slots.slotCapacities.indices.toVector.map { view =>
      if isUnlimitedWarehouseView(view) then Some(-1) else None
    }

    val deviceSlotIndexes = plan.deviceNodeIndexes.map { nodes =>
      nodes.flatMap(node => plan.nodes(node).slots)
    }

    val consumptionDevices = recipes.channels
      .filter(_.consumptionChannel)
      .map(_.deviceIndex)
      .toSet

    val (powerByDevice, totalPowerDemand) =
      DensePower.resolve(topology, definitions)

    val signals = DenseRecipeSignals(
      devices = plan.devices.indices.toVector.map { device =>
        val deviceId = plan.devices(device).id
        val definition = topology.devices
          .get(deviceId)
          .flatMap(device => definitions.get(device.definitionId))

        DenseRecipeDeviceSignals(
          hasPower = !powerByDevice
            .get(deviceId)
            .exists(_.status == DensePower.OutOfPowerRange),
          transferPhase = true,
          consumptionAuthorized = !consumptionDevices.contains(device),
          allowDuplicateRecipesAcrossChannels =
            definition.exists(DensePower.allowDuplicateRecipes)
        )
      },
      requestedRecipeIndexes = Vector.fill(recipes.channels.size)(-1),
      environmentSatisfied = Vector.empty,
      providerDemand = Vector.fill(recipes.environment.coverageByProvider.size)(0),
      wholeSecondTick = Some(true)
    )

    val recipe = DenseRecipeTickInput(
      tick = 1,
      standardTickRate = standardTickRate,
      channels = recipes.channels,
      startChannelIndexes = recipes.startChannelIndexes,
      state = DenseRecipeState.initial(
        storage = route0.storage,
        componentItems = route0.componentItems,
        channelCount = recipes.channels.size
      ),
      signals = signals,
      slotStorage = slots.slotStorage,
      slotNodeIndexes = plan.slotNodeIndexes,
      slotLocks = slots.slotLocks,
      slotDomains = route0.slotDomains,
      itemDomains = plan.itemDomains,
      slotCapacityGroups = route0.slotCapacityGroups,
      capacityGroupStorage = route0.capacityGroupStorage,
      capacityGroupLimits = route0.capacityGroupLimits,
      warehouseSlots = route0.warehouseSlots,
      components = route0.components,
      storageComponent = route0.storageComponent,
      slotIgnoreStock = ignoreStock,
      slotCapacities = recipeCapacities,
      warehouseCapacities = recipeWarehouseCapacities,
      randomValues = Vector.empty,
      signalsAfterTransitions = Vector.empty,
      regionalDepositsEnabled = false,
      deviceSlotIndexes = Some(deviceSlotIndexes),
      environment = Some(recipes.environment),
      deriveConsumptionAuthorization = true
    )

    val transport = route0.copy(
      slotIgnoreStock = ignoreStock,
      slotCapacities = Some(transportCapacities.map(_.toLong))
    )

    val sources = topology.deviceOrder.flatMap { deviceId =>
      topology.devices
        .get(deviceId)
        .flatMap(_.cheatSource)
        .flatMap { source =>
          val slotIndex =
            plan.slots.configs.indexWhere(_.compiledSlotId.contains(source.slotId))

          if slotIndex < 0 then None
          else
            val itemIndex = source.configuredItemId.flatMap(plan.names.itemIndexById.get)
            val itemDomain = source.configuredItemId
              .flatMap(itemDomains.get)
              .getOrElse(0)
            val slotDomain = route0.slotDomains.lift(slotIndex).getOrElse(0)
            val accepted = itemIndex.isDefined && (itemDomain & slotDomain) != 0

            Some(
              DenseBatchSource(
                slot = slotIndex,
                item = if accepted then itemIndex.getOrElse(-1) else -1,
                itemsPerMinute = source.itemsPerMinute
              )
            )
        }
    }

    val admission = DenseAdmissionCompiler.compile(topology, plan)

    Right(
      Assembly(
        transport = transport,
        recipe = recipe,
        devicePeriods = plan.devices.map(_.period.getOrElse(0)),
        sources = sources,
        admission = admission,
        powerByDevice = powerByDevice,
        totalPowerDemand = totalPowerDemand,
        topology = topology,
        runtime = runtime,
        itemIds = plan.names.itemIds,
        warehouseSlots = route0.warehouseSlots,
        slotStorage = slots.slotStorage,
        ignoreStock = ignoreStock
      )
    )
