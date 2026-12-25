package services.simulation.dense

import io.circe.{Decoder, Json, JsonObject}
import io.circe.generic.semiauto.deriveDecoder
import cats.syntax.all.*

/**
 * 上游固定版本中未随源码提供的静态常量及 Registry 查询关系。
 *
 * 所有 ID 均为原始静态定义 ID。这里不接受运行时库存、设备状态、
 * 内核导出的候选配方或已经编译的通道。
 *
 * transportByDefinitionId 对应 isBeltFamily / isPipeFamily 及其时长常量。
 * domainFlagsByPlaceholder 对应 resolveRecipeItemDomainFlags。
 * consumptionRecipeTag 对应 CONSUMPTION_RECIPE_TAG。
 *
 * extraMachineScopesByDefinitionId 提供 machineId 之外的静态机器作用域。
 * eligibleChannelIdsByMachineRecipe 只需声明受限制的配方。
 * activityIdsByRecipeId 只需声明受活动限制的配方。
 *
 * implicitChannelsByDefinitionId 用于原始实体定义之外由上游静态注册逻辑
 * 生成的通道，例如传动格、转运设备和合成存储组。
 *
 * 上游未附这些查询函数的实现及常量值，调用方应使用同一固定版本的静态表。
 */
final case class DenseRecipeStaticRules(
    standardTickRate: Int,
    consumptionRecipeTag: String,
    domainFlagsByPlaceholder: Map[String, Int],
    transportByDefinitionId: Map[String, DenseStaticTransportRecipe],
    activeActivityIds: Set[String] = Set.empty,
    activityIdsByRecipeId: Map[String, Set[String]] = Map.empty,
    extraMachineScopesByDefinitionId: Map[String, Set[String]] = Map.empty,
    eligibleChannelIdsByMachineRecipe: Map[(String, String), Set[String]] =
      Map.empty,
    implicitChannelsByDefinitionId: Map[String, Vector[DenseStaticRecipeChannel]] =
      Map.empty,
    defaultAutomaticModeByDefinitionId: Map[String, Boolean] = Map.empty,
    waterPurifier: Option[DenseStaticWaterPurifierRules] = None
)

/**
 * durationSeconds 为完整运输时长。
 * transportPeriodTicks 的一秒上限仅在编译通道时应用。
 *
 * implicitChannelId 仅适用于没有显式通道且只有一个存储组的传动格。
 * 多存储组转运设备应通过 implicitChannelsByDefinitionId 声明两侧存储组。
 */
final case class DenseStaticTransportRecipe(
    isBelt: Boolean,
    durationSeconds: BigDecimal,
    implicitChannelId: Option[String] = None
)

final case class DenseStaticWaterPurifierRules(
    definitionId: String,
    intakeChannelIds: Set[String],
    byproductChannelId: String,
    collectRecipeId: String,
    byproductRecipeId: String
)

/**
 * slotOrder 与 itemOrder 可直接使用调用方构造静态布局时采用的顺序。
 *
 * slotStorageIndexes 与最终 slotOrder 一一对应。
 * 提供时直接使用该布局的共享存储索引。
 * 省略时从 canonicalSlotId、slotAliases 和拆分视图链接推导。
 */
final case class DenseRecipeIndexLayout(
    slotOrder: Option[Vector[String]] = None,
    itemOrder: Option[Vector[String]] = None,
    slotStorageIndexes: Option[Vector[Int]] = None
)

final case class DenseStaticRecipeChannel(
    id: String,
    ingredientStorageGroupIds: Vector[String],
    productStorageGroupIds: Vector[String],
    `type`: Option[String] = None,
    startPolicy: Option[DenseStartPolicy] = None,
    manualRecipeOnly: Option[Boolean] = None,
    projectionRangeIds: Option[Vector[String]] = None
):
  def channelType: String =
    `type`.getOrElse("normal-channel")

  def consumption: Boolean =
    channelType == "consumption-channel"

  def policy: DenseStartPolicy =
    startPolicy.getOrElse(DenseRecipeChannel.Automatic)

object DenseStaticRecipeChannel:
  given Decoder[DenseStaticRecipeChannel] =
    deriveDecoder[DenseStaticRecipeChannel]

final case class DenseRecipeCompileError(
    code: String,
    path: String,
    message: String
):
  override def toString: String =
    s"[$code] $path $message"

object DenseRecipeCompileError:
  val Unsupported: String = "unsupported"
  val InvalidDefinition: String = "invalid-definition"
  val InvalidBlueprint: String = "invalid-blueprint"
  val InvalidTopology: String = "invalid-topology"
  val InvalidLayout: String = "invalid-layout"
  val UnresolvedReference: String = "unresolved-reference"
  val InexactDuration: String = "inexact-duration"
  val InvalidProbability: String = "invalid-probability"

/**
 * 记录上游允许的空候选情形，便于区分手选未配置、活动未开启及特殊设备限制。
 * channelIndex 对应最终 channels 的下标。
 */
final case class DenseRecipeSelectionInfo(
    channelIndex: Int,
    manualRecipeOnly: Boolean,
    selectedRecipeId: Option[String],
    defaultRecipeId: Option[String],
    inactiveRecipeIds: Vector[String],
    excludedBySelection: Vector[String],
    excludedByDevicePolicy: Vector[String]
)

/**
 * 与 DenseRecipeChannel / DenseRecipeProgram 共用的静态编译结果。
 *
 * 所有索引均为零基索引。
 * 普通环境条件与周期投影分别保存，投影单元格引用共享库存根。
 */
final case class DenseCompiledRecipeSet(
    deviceOrder: Vector[String],
    slotOrder: Vector[String],
    itemOrder: Vector[String],
    slotStorageIndexes: Vector[Int],
    channels: Vector[DenseRecipeChannel],
    startChannelIndexes: Vector[Int],
    providerChannelIndexes: Vector[Int],
    deviceChannelOffsets: Vector[Int],
    deviceChannelIndexes: Vector[Int],
    selections: Vector[DenseRecipeSelectionInfo],
    environment: DenseRecipeEnvironment,
    projections: Vector[DenseRangeProjection]
):
  lazy val slotIndexById: Map[String, Int] =
    slotOrder.zipWithIndex.toMap

  lazy val itemIndexById: Map[String, Int] =
    itemOrder.zipWithIndex.toMap

  lazy val deviceIndexById: Map[String, Int] =
    deviceOrder.zipWithIndex.toMap

  def channelsForDevice(deviceId: String): Vector[DenseRecipeChannel] =
    deviceIndexById.get(deviceId).fold(Vector.empty[DenseRecipeChannel]) {
      deviceIndex =>
        deviceChannelIndexes
          .slice(
            deviceChannelOffsets(deviceIndex),
            deviceChannelOffsets(deviceIndex + 1)
          )
          .map(index => channels(index))
    }

private[dense] object DenseRecipeStatic:

  type Result[A] = Either[DenseRecipeCompileError, A]

  def fail[A](
      code: String,
      path: String,
      message: String
  ): Result[A] =
    Left(DenseRecipeCompileError(code, path, message))

  def unsupported[A](path: String, message: String): Result[A] =
    fail(DenseRecipeCompileError.Unsupported, path, message)

  def check(
      condition: Boolean,
      code: String,
      path: String,
      message: => String
  ): Result[Unit] =
    Either.cond(condition, (), DenseRecipeCompileError(code, path, message))

  def decode[A: Decoder](value: Json, path: String): Result[A] =
    value.as[A].leftMap { error =>
      DenseRecipeCompileError(
        DenseRecipeCompileError.InvalidDefinition,
        path,
        error.getMessage
      )
    }

  def optional[A: Decoder](
      fields: JsonObject,
      key: String,
      path: String
  ): Result[Option[A]] =
    fields(key).filterNot(_.isNull).traverse { value =>
      decode[A](value, s"$path.$key")
    }

  def uniqueIds(
      ids: Vector[String],
      path: String,
      errorCode: String = DenseRecipeCompileError.InvalidDefinition
  ): Result[Unit] =
    val duplicate = ids
      .groupMapReduce(identity)(_ => 1)(_ + _)
      .iterator
      .collect { case (id, count) if count > 1 => id }
      .toVector
      .sorted
      .headOption

    for
      _ <- check(
        ids.forall(_.trim.nonEmpty),
        errorCode,
        path,
        "包含空 ID。"
      )
      _ <- check(
        duplicate.isEmpty,
        errorCode,
        path,
        s"重复 ID ${duplicate.getOrElse("")}。"
      )
    yield ()

  def validateOrder(
      order: Vector[String],
      expected: Set[String],
      path: String
  ): Result[Unit] =
    val actual = order.toSet
    val missing = (expected -- actual).toVector.sorted
    val unknown = (actual -- expected).toVector.sorted

    for
      _ <- uniqueIds(order, path, DenseRecipeCompileError.InvalidLayout)
      _ <- check(
        missing.isEmpty && unknown.isEmpty,
        DenseRecipeCompileError.InvalidLayout,
        path,
        s"索引集合不一致，缺少 ${missing.mkString("[", ",", "]")}，" +
          s"未知 ${unknown.mkString("[", ",", "]")}。"
      )
    yield ()

  final case class Behavior(
      automaticModeConfigKey: Option[String],
      defaultAutomaticMode: Option[Boolean]
  )

  object Behavior:
    given Decoder[Behavior] = deriveDecoder[Behavior]

  final case class LocalRect(x: Int, y: Int, width: Int, height: Int)
  object LocalRect:
    given Decoder[LocalRect] = deriveDecoder[LocalRect]

  final case class EntityRange(id: String, localRect: LocalRect, coverage: String)
  object EntityRange:
    given Decoder[EntityRange] = deriveDecoder[EntityRange]

  final case class Entity(
      ranges: Option[Vector[EntityRange]],
      id: String,
      tags: Option[Vector[String]],
      recipeChannels: Option[Vector[DenseStaticRecipeChannel]],
      recipeChannelBehavior: Option[Behavior]
  ):
    def producer: Boolean =
      tags.exists(_.contains("Producer"))

  object Entity:
    given Decoder[Entity] = deriveDecoder[Entity]

  final case class ItemAmount(
      itemId: String,
      amount: Int
  )

  object ItemAmount:
    given Decoder[ItemAmount] = deriveDecoder[ItemAmount]

  final case class EnvironmentOutput(
      itemId: String,
      rangeId: String
  )

  object EnvironmentOutput:
    given Decoder[EnvironmentOutput] = deriveDecoder[EnvironmentOutput]

  final case class PeriodicRange(rangeIds: Vector[String], side: Int, programId: String)
  object PeriodicRange:
    given Decoder[PeriodicRange] = deriveDecoder[PeriodicRange]

  final case class Recipe(
      ownerDeviceId: Option[String],
      id: String,
      machineId: String,
      durationSeconds: BigDecimal,
      inputs: Vector[ItemAmount],
      outputs: Vector[ItemAmount],
      recipeType: String,
      tags: Vector[String],
      probability: Option[Double],
      powerOutput: Option[Double],
      requiredEnvironmentAnyOf: Option[Vector[String]],
      environmentOutput: Option[EnvironmentOutput],
      outputTarget: Option[String],
      periodicRangeConversion: Option[PeriodicRange],
      activityId: Option[String],
      activityIds: Option[Vector[String]],
      channelId: Option[String],
      channelIds: Option[Vector[String]]
  )

  object Recipe:
    given Decoder[Recipe] = deriveDecoder[Recipe]

  final case class Registry(
      entities: Map[String, Entity],
      recipes: Vector[Recipe],
      recipesById: Map[String, Recipe],
      recipesByMachineId: Map[String, Vector[Recipe]],
      itemOrder: Vector[String],
      itemIndexById: Map[String, Int]
  ):
    def machineRecipes(
        definitionId: String,
        rules: DenseRecipeStaticRules
    ): Vector[Recipe] =
      val additional = rules.extraMachineScopesByDefinitionId
        .getOrElse(definitionId, Set.empty)
        .excl(definitionId)
        .toVector
        .sorted

      (definitionId +: additional)
        .flatMap(id => recipesByMachineId.getOrElse(id, Vector.empty))

  /**
   * 接受原始数组、ID 到定义的对象以及 registry 的命名字段。
   * 对象字典保留 JsonObject 的插入顺序。
   */
  private def entries(
      source: Json,
      field: String,
      allowStringItems: Boolean
  ): Result[Vector[(String, Json)]] =
    val body = source.asObject.flatMap(_(field)).getOrElse(source)

    def readEntry(
        raw: Json,
        dictionaryId: Option[String],
        path: String
    ): Result[(String, Json)] =
      raw.asObject match
        case Some(fields) =>
          for
            declared <- optional[String](fields, "id", path)
            id <- declared.orElse(dictionaryId).toRight(
              DenseRecipeCompileError(
                DenseRecipeCompileError.InvalidDefinition,
                path,
                "定义缺少 id。"
              )
            )
            _ <- check(
              dictionaryId.forall(_ == id),
              DenseRecipeCompileError.InvalidDefinition,
              path,
              s"字典键与定义 ID $id 不一致。"
            )
          yield id -> Json.fromJsonObject(
            fields.add("id", Json.fromString(id))
          )

        case None if allowStringItems && raw.isString =>
          raw.asString match
            case Some(id) =>
              check(
                dictionaryId.forall(_ == id),
                DenseRecipeCompileError.InvalidDefinition,
                path,
                "物品字典键与物品 ID 不一致。"
              ).map(_ => id -> Json.obj("id" -> Json.fromString(id)))

            case None =>
              fail(
                DenseRecipeCompileError.InvalidDefinition,
                path,
                "无法读取物品 ID。"
              )

        case None =>
          fail(
            DenseRecipeCompileError.InvalidDefinition,
            path,
            "需要静态定义对象。"
          )

    val decoded = body.asArray match
      case Some(values) =>
        values.zipWithIndex.traverse { case (value, index) =>
          readEntry(value, None, s"$field[$index]")
        }

      case None =>
        body.asObject match
          case Some(fields) =>
            fields.toVector.traverse { case (id, value) =>
              readEntry(value, Some(id), s"$field.$id")
            }

          case None =>
            fail[Vector[(String, Json)]](
              DenseRecipeCompileError.InvalidDefinition,
              field,
              "需要数组或按 ID 索引的静态字典。"
            )

    decoded.flatMap { values =>
      uniqueIds(values.map(_._1), field).map(_ => values)
    }

  private def itemIds(source: Json): Result[Vector[String]] =
    val body = source.asObject.flatMap(_("itemDefinitions")).getOrElse(source)

    body.asObject match
      case Some(fields)
          if fields.nonEmpty &&
            fields.toVector.forall(_._2.isNumber) =>
        for
          pairs <- fields.toVector.traverse { case (id, value) =>
            decode[Int](value, s"itemDefinitions.$id").map(index => id -> index)
          }
          sorted = pairs.sortBy(_._2)
          _ <- check(
            sorted.map(_._2) == sorted.indices.toVector,
            DenseRecipeCompileError.InvalidLayout,
            "itemDefinitions",
            "物品索引必须从零开始连续且唯一。"
          )
          ids = sorted.map(_._1)
          _ <- uniqueIds(ids, "itemDefinitions")
        yield ids

      case _ =>
        entries(source, "itemDefinitions", allowStringItems = true)
          .map(_.map(_._1))

  private def validateRecipe(recipe: Recipe): Result[Unit] =
    val path = s"recipeDefinitions.${recipe.id}"

    for
      _ <- check(
        recipe.machineId.trim.nonEmpty,
        DenseRecipeCompileError.InvalidDefinition,
        s"$path.machineId",
        "机器 ID 不能为空。"
      )
      _ <- check(
        recipe.probability.forall(value =>
          java.lang.Double.isFinite(value) && value > 0.0
        ),
        DenseRecipeCompileError.InvalidProbability,
        s"$path.probability",
        "概率必须为有限正数，允许大于 1。"
      )
      _ <- check(
        recipe.powerOutput.forall(value => java.lang.Double.isFinite(value)),
        DenseRecipeCompileError.InvalidDefinition,
        s"$path.powerOutput",
        "发电量必须为有限数值。"
      )
      _ <- check(
        recipe.durationSeconds.signum > 0,
        DenseRecipeCompileError.InvalidDefinition,
        s"$path.durationSeconds",
        "配方时长必须为正数。"
      )
      _ <- (recipe.inputs ++ recipe.outputs).zipWithIndex.traverse_ {
        case (item, index) =>
          check(
            item.itemId.trim.nonEmpty && item.amount > 0,
            DenseRecipeCompileError.InvalidDefinition,
            s"$path.items[$index]",
            "物品 ID 不能为空，数量必须为正整数。"
          )
      }
      _ <- check(
        recipe.activityId.forall(_.trim.nonEmpty) &&
          recipe.activityIds.forall(_.forall(_.trim.nonEmpty)),
        DenseRecipeCompileError.InvalidDefinition,
        path,
        "活动 ID 不能为空。"
      )
      _ <- check(
        recipe.channelId.forall(_.trim.nonEmpty) &&
          recipe.channelIds.forall(_.forall(_.trim.nonEmpty)),
        DenseRecipeCompileError.InvalidDefinition,
        path,
        "通道 ID 不能为空。"
      )
    yield ()

  def load(
      entityDefinitions: Json,
      recipeDefinitions: Json,
      itemDefinitions: Json,
      layout: DenseRecipeIndexLayout
  ): Result[Registry] =
    for
      rawEntities <- entries(
        entityDefinitions,
        "entityDefinitions",
        allowStringItems = false
      )
      entities <- rawEntities.traverse { case (id, value) =>
        decode[Entity](value, s"entityDefinitions.$id")
      }
      rawRecipes <- entries(
        recipeDefinitions,
        "recipeDefinitions",
        allowStringItems = false
      )
      recipes <- rawRecipes.traverse { case (id, value) =>
        decode[Recipe](value, s"recipeDefinitions.$id")
      }
      _ <- recipes.traverse_(validateRecipe)
      originalItemOrder <- itemIds(itemDefinitions)
      order = layout.itemOrder.getOrElse(originalItemOrder)
      _ <- validateOrder(order, originalItemOrder.toSet, "itemOrder")
    yield Registry(
      entities = entities.map(entity => entity.id -> entity).toMap,
      recipes = recipes,
      recipesById = recipes.map(recipe => recipe.id -> recipe).toMap,
      recipesByMachineId = recipes.groupBy(recipe => recipe.ownerDeviceId.getOrElse(recipe.machineId)),
      itemOrder = order,
      itemIndexById = order.zipWithIndex.toMap
    )

