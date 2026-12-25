package services.simulation.dense

import cats.effect.{ExitCode, IO, IOApp, Resource}
import cats.syntax.all.*
import io.circe.{Decoder, Json}
import io.circe.parser.parse

import java.io.InputStream
import java.nio.ByteBuffer
import java.nio.charset.StandardCharsets
import java.nio.file.{Files, Path}

/**
 * 从静态目录和原始蓝图检查 Dense 原生静态编译链。
 *
 * 参数依次为 catalog.json 和一个或多个原始蓝图文件路径。
 * 静态目录仅读取一次，各蓝图按参数顺序处理，每张蓝图输出一行 JSON。
 *
 * 仅检查物理拓扑、节点拓扑、运输布局、route.0 输入及配方编译。
 * 不读取上游编译产物或运行快照，不执行仿真 tick。
 *
 * 使用与公开蓝图一致的静态运输编译器。缺失阶段必须显式失败。
 */
object DenseNativePlanCheck extends IOApp:

  private type Result[A] = Either[String, A]

  private final case class RecipeInputs(
      entityDefinitions: Json,
      itemDefinitions: Json,
      recipeDefinitions: Json,
      rules: DenseRecipeStaticRules
  )

  /**
   * 分别保留布局规则与配方规则的解码结果。
   * 某一阶段的静态字段无效时，其他独立阶段仍可继续检查。
   */
  private final case class StaticCatalog(
      blueprintCatalog: DenseBlueprintCompiler.Catalog,
      recipeInputs: Result[RecipeInputs]
  )

  private final case class CheckResult(
      file: String,
      physicalConnections: Option[Int] = None,
      nodes: Option[Int] = None,
      edges: Option[Int] = None,
      layoutSlots: Option[Int] = None,
      recipeChannels: Option[Int] = None,
      recipeIndexMode: Option[String] = None,
      compileError: Option[String] = None,
      layoutError: Option[String] = None,
      recipeError: Option[String] = None,
      route0Error: Option[String] = None,
      routeStats: Map[String, Int] = Map.empty,
      route0Succeeded: Boolean = false
  ):
    def passed: Boolean =
      physicalConnections.isDefined &&
        nodes.isDefined &&
        edges.isDefined &&
        layoutSlots.isDefined &&
        recipeChannels.isDefined &&
        route0Succeeded &&
        compileError.isEmpty &&
        layoutError.isEmpty &&
        recipeError.isEmpty &&
        route0Error.isEmpty

    def toJson: Json =
      val counts = Vector(
        "file" -> Json.fromString(file),
        "physicalConnections" -> physicalConnections.fold(Json.Null)(Json.fromInt),
        "nodes" -> nodes.fold(Json.Null)(Json.fromInt),
        "edges" -> edges.fold(Json.Null)(Json.fromInt),
        "layoutSlots" -> layoutSlots.fold(Json.Null)(Json.fromInt),
        "recipeChannels" -> recipeChannels.fold(Json.Null)(Json.fromInt),
        "recipeIndexMode" -> recipeIndexMode.fold(Json.Null)(Json.fromString)
      )

      val errors = Vector(
        "compileError" -> compileError,
        "layoutError" -> layoutError,
        "recipeError" -> recipeError,
        "route0Error" -> route0Error
      ).collect {
        case (key, Some(message)) =>
          key -> Json.fromString(message)
      }

      Json.fromFields(counts ++ errors ++ routeStats.toVector.map { case (key, value) => key -> Json.fromInt(value) } :+ ("route0Succeeded" -> Json.fromBoolean(route0Succeeded)))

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

  private def errorMessage(error: Throwable): String =
    Option(error.getMessage)
      .filterNot(_.isBlank)
      .getOrElse(error.getClass.getSimpleName)

  /**
   * 将非预期异常限制在发生异常的阶段。
   * 已有编译器返回的 Left 保留原始错误信息。
   */
  private def evaluate[A](operation: => Result[A]): IO[Result[A]] =
    IO.delay(operation).handleError { error =>
      Left(errorMessage(error))
    }

  private def openFile(file: String): Resource[IO, InputStream] =
    Resource.fromAutoCloseable {
      IO.blocking {
        Files.newInputStream(Path.of(file))
      }
    }

  private def readText(file: String): IO[String] =
    openFile(file).use { stream =>
      IO.blocking {
        StandardCharsets.UTF_8
          .newDecoder()
          .decode(ByteBuffer.wrap(stream.readAllBytes()))
          .toString
          .stripPrefix("\uFEFF")
      }
    }

  private def readJson(file: String): IO[Result[Json]] =
    readText(file)
      .map { text =>
        parse(text).leftMap { error =>
          s"JSON 解析失败，${errorMessage(error)}"
        }
      }
      .handleError { error =>
        Left(s"文件读取失败，${errorMessage(error)}")
      }

  private def required[A: Decoder](
      json: Json,
      field: String
  ): Result[A] =
    json.hcursor.get[A](field).leftMap { error =>
      s"静态目录字段 $field 解码失败，${errorMessage(error)}"
    }

  private def requiredDefinitions(
      json: Json,
      field: String
  ): Result[Json] =
    required[Json](json, field).flatMap { value =>
      Either.cond(
        value.isArray || value.isObject,
        value,
        s"静态目录字段 $field 必须为数组或 JSON 对象。"
      )
    }

  private def decodeRecipeInputs(json: Json): Result[RecipeInputs] =
    for
      entityDefinitions <- requiredDefinitions(json, "definitions")
      itemDefinitions <- requiredDefinitions(json, "itemDefinitions")
      recipeDefinitions <- requiredDefinitions(json, "recipeDefinitions")
      standardTickRate <- required[Int](json, "standardTickRate")
      consumptionRecipeTag <- required[String](json, "consumptionRecipeTag")
      domainFlagsByPlaceholder <-
        required[Map[String, Int]](json, "domainFlagsByPlaceholder")
      transportByDefinitionId <-
        required[Map[String, DenseStaticTransportRecipe]](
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
        transportByDefinitionId = transportByDefinitionId
      )
    )

  private def loadCatalog(file: String): IO[Result[StaticCatalog]] =
    readJson(file).flatMap {
      case Left(message) =>
        IO.pure(Left(s"静态目录 $file 加载失败，$message"))

      case Right(json) =>
        evaluate(DenseBlueprintCompiler.decodeCatalog(json)).flatMap {
          case Left(message) =>
            IO.pure(Left(s"静态目录 $file 解码失败，$message"))

          case Right(blueprintCatalog) =>
            for
              recipeInputs <- evaluate(decodeRecipeInputs(json))
            yield Right(
              StaticCatalog(
                blueprintCatalog = blueprintCatalog,
                recipeInputs = recipeInputs
              )
            )
        }
    }

  /**
   * 虚拟库存只进入静态布局副本。
   * 原始 Compilation 始终用于实体计数、运行节点计数和真实设备配方。
   */
  private type Layout = (DenseNativeLayoutInventory.LayoutInput, DenseNativeTransportPlan)

  private def prepareLayout(compilation: DenseBlueprintCompiler.Compilation): Result[Layout] =
    compilation.transportPlan.flatMap { case (input, plan) =>
      validateInventoryLayout(compilation, input, plan).as((input, plan))
    }

  /**
   * 检查每个追加库存根均具有独立索引，并保留完整静态声明。
   * 对所有真实来源逐一检查最终根，允许多个来源共享同一目标。
   */
  private def validateInventoryLayout(
      compilation: DenseBlueprintCompiler.Compilation,
      input: DenseNativeLayoutInventory.LayoutInput,
      plan: DenseNativeTransportPlan
  ): Result[Unit] =
    val original = compilation.runtime
    val runtime = input.runtime
    val topology = input.topology
    val layout = plan.slots
    val originalSize = original.slotOrder.size
    val size = runtime.slotOrder.size
    val prependedCount = size - originalSize
    val prepended = runtime.slotOrder.take(prependedCount)

    for
      _ <- DenseNativeChecks.ensure(
        plan.names.slotIds == runtime.slotOrder &&
          layout.configs.size == size &&
          layout.slotCanonicalIndexes.size == size &&
          layout.slotStorage.size == size &&
          layout.storage.size == size &&
          layout.storageSlotViews.size == size,
        "Static layout has inconsistent slot and storage index spaces."
      )
      _ <- prepended.zipWithIndex.traverse_ {
        case (viewId, offset) =>
          val index = offset
          val config = layout.configs(index)

          for
            compiledId <- config.compiledSlotId.toRight(
              s"""Virtual inventory view "$viewId" has no compiled slot."""
            )
            slot <- topology.slots.get(compiledId).toRight(
              s"""Virtual inventory view "$viewId" references missing slot "$compiledId"."""
            )
            _ <- DenseNativeChecks.ensure(
              config.id == viewId &&
                config.definition.contains(slot.definition) &&
                config.capacity == slot.definition.capacity &&
                config.canonicalSlotId.contains(compiledId) &&
                config.initialStateFromSlotId.contains(compiledId) &&
                config.initialCount.toLong == slot.definition.initialCount &&
                config.ignoreStock == slot.definition.ignoreStock &&
                layout.slotCanonicalIndexes(index) == index &&
                layout.slotStorage(index) == index &&
                layout.storageSlotViews(index).contains(index),
              s"""Virtual inventory slot "$compiledId" has no independent storage root or lost its static declaration."""
            )
            expectedLock <- slot.definition.lock.traverse { itemId =>
              DenseNativeChecks.resolve(
                plan.names.itemIndexById,
                itemId,
                s"""lock of virtual inventory slot "$compiledId""""
              )
            }
            expectedItem <- slot.definition.initialItemType
              .orElse(slot.definition.lock)
              .traverse { itemId =>
                DenseNativeChecks.resolve(
                  plan.names.itemIndexById,
                  itemId,
                  s"""initial item of virtual inventory slot "$compiledId""""
                )
              }
            _ <- DenseNativeChecks.ensure(
              config.lockItem ==
                expectedLock.getOrElse(DenseNativeTransportLayout.IndexNone) &&
                config.initialItem ==
                  expectedItem.getOrElse(DenseNativeTransportLayout.IndexNone),
              s"""Virtual inventory slot "$compiledId" lost its lock or initial item."""
            )
          yield ()
      }
      _ <- original.slotOrder.zipWithIndex.traverse_ {
        case (viewId, originalIndex) =>
          val index = originalIndex + prependedCount
          val view = original.slots(viewId)

          view.compiledSlotId.traverse_ { compiledId =>
            for
              slot <- topology.slots.get(compiledId).toRight(
                s"""Missing source slot "$compiledId" of view "$viewId"."""
              )
              canonical <- topology.slots.get(slot.canonicalSlotId).toRight(
                s"""Missing canonical slot "${slot.canonicalSlotId}" of view "$viewId"."""
              )
              _ <-
                if compilation.physical.devices.contains(canonical.deviceId) then
                  Right(())
                else
                  for
                    root <- layout.slotStorage.lift(index).toRight(
                      s"""Missing storage index of view "$viewId"."""
                    )
                    rootConfig <- layout.configs.lift(root).toRight(
                      s"""Invalid storage root $root of view "$viewId"."""
                    )
                    _ <- DenseNativeChecks.ensure(
                      root < prependedCount &&
                        layout.isStorageRoot(root) &&
                        rootConfig.compiledSlotId.contains(canonical.id) &&
                        layout.storageSlotViews(root).contains(index) &&
                        layout.storage(index).count == 0,
                      s"""View "$viewId" does not share its declared virtual inventory root "${canonical.id}"."""
                    )
                  yield ()
            yield ()
          }
      }
    yield ()

  private def compileRecipes(
      blueprint: Json,
      catalog: StaticCatalog,
      layout: Layout
  ): Result[DenseCompiledRecipeSet] =
    val (input, plan) = layout
    for
      inputs <- catalog.recipeInputs
      document <- DenseTopologyCompiler.decodeBlueprint(blueprint)
      recipes <- DenseRecipeCompiler.compile(
        blueprint = document,
        topology = input.topology,
        runtime = input.runtime,
        entityDefinitions = inputs.entityDefinitions,
        recipeDefinitions = inputs.recipeDefinitions,
        itemDefinitions = inputs.itemDefinitions,
        rules = inputs.rules,
        layout = DenseRecipeIndexLayout(
          slotOrder = Some(plan.names.slotIds),
          itemOrder = Some(plan.names.itemIds),
          slotStorageIndexes = Some(plan.slots.slotStorage)
        )
      ).leftMap(_.toString)
      _ <- checkIndexes(recipes, plan)
    yield recipes

  private def checkIndexes(recipes: DenseCompiledRecipeSet, plan: DenseNativeTransportPlan): Result[Unit] =
    Either.cond(
      recipes.slotOrder == plan.names.slotIds &&
        recipes.itemOrder == plan.names.itemIds &&
        recipes.deviceOrder == plan.names.deviceIds &&
        recipes.slotStorageIndexes == plan.slots.slotStorage,
      (), "配方与物流索引不一致"
    )

  private def checkCompilation(
      file: String,
      blueprint: Json,
      compilation: DenseBlueprintCompiler.Compilation,
      catalog: StaticCatalog
  ): IO[CheckResult] =
    for
      layout <- evaluate(prepareLayout(compilation))
      route0 <- evaluate(layout.flatMap { case (_, plan) => plan.route0 })
      recipes <- evaluate(layout.flatMap(value => compileRecipes(blueprint, catalog, value)))
    yield CheckResult(
      file = file,
      physicalConnections = Some(compilation.physicalConnectionCount),
      nodes = Some(compilation.runtimeNodeCount),
      edges = Some(compilation.transferEdgeCount),
      layoutSlots = layout.toOption.map(_._2.names.slotIds.size),
      recipeChannels = recipes.toOption.map(_.channels.size),
      recipeIndexMode = layout.toOption.map(_ => "shared-layout"),
      layoutError = layout.swap.toOption,
      recipeError = recipes.swap.toOption,
      route0Error = route0.swap.toOption,
      route0Succeeded = route0.isRight,
      routeStats = route0.toOption.map { input =>
        Map(
          "slotCount" -> input.storage.size,
          "pipeComponents" -> input.components.size,
          "warehouseSlots" -> input.warehouseSlots.count(_ >= 0),
          "competingEdges" -> input.edges.count(_.inputCompetitors.exists(_.nonEmpty)),
          "waitingEdges" -> input.edges.count(_.higherPhysical.nonEmpty)
        )
      }.getOrElse(Map.empty[String, Int]) ++ recipes.toOption.map { set =>
        Map(
          "providers" -> set.environment.coverageByProvider.size,
          "coverage" -> set.environment.coverageByProvider.map(_.size).sum
        )
      }.getOrElse(Map.empty[String, Int])
    )

  private def compileFailure(
      file: String,
      message: String
  ): CheckResult =
    CheckResult(
      file = file,
      compileError = Some(message)
    )

  private def checkBlueprint(
      file: String,
      catalog: StaticCatalog
  ): IO[CheckResult] =
    readJson(file).flatMap {
      case Left(message) =>
        IO.pure(compileFailure(file, message))

      case Right(blueprint) =>
        evaluate(
          DenseBlueprintCompiler.compile(
            blueprint,
            catalog.blueprintCatalog
          )
        ).flatMap {
          case Left(message) =>
            IO.pure(compileFailure(file, message))

          case Right(compilation) =>
            checkCompilation(
              file = file,
              blueprint = blueprint,
              compilation = compilation,
              catalog = catalog
            )
        }
    }

  private def checkFile(
      file: String,
      catalog: Result[StaticCatalog]
  ): IO[CheckResult] =
    catalog match
      case Left(message) =>
        IO.pure(compileFailure(file, message))

      case Right(value) =>
        checkBlueprint(file, value).handleError { error =>
          compileFailure(file, errorMessage(error))
        }

  /**
   * 顺序执行并立即输出，每次只保留累计通过状态。
   * 任一文件失败均不会短路后续文件的检查。
   */
  private def checkFiles(
      files: List[String],
      catalog: Result[StaticCatalog]
  ): IO[ExitCode] =
    files.foldLeftM(true) { (allPassed, file) =>
      checkFile(file, catalog).flatMap { result =>
        IO.println(result.toJson.noSpaces)
          .as(allPassed && result.passed)
      }
    }.map { allPassed =>
      if allPassed then ExitCode.Success
      else ExitCode.Error
    }

  override def run(args: List[String]): IO[ExitCode] =
    args match
      case catalogFile :: firstBlueprint :: remainingBlueprints =>
        loadCatalog(catalogFile).flatMap { catalog =>
          checkFiles(firstBlueprint :: remainingBlueprints, catalog)
        }

      case _ =>
        val usage = Json.obj(
          "compileError" -> Json.fromString(
            "用法：DenseNativePlanCheck <catalog.json> <blueprint.json> [blueprint.json ...]"
          )
        )

        IO.println(usage.noSpaces).as(ExitCode.Error)
