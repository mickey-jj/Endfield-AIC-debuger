package services.simulation.dense

import io.circe.Json
import scala.collection.immutable.{Map, Vector}
import services.registry.objects.{Catalog, FacilityDef, Heading, Medium, PortType, Recipe}

/**
 * 旧主画布（schema 1 数据集 catalog.json）到已核对 dense 静态目录的定义、
 * 端口与配方映射。
 *
 * 几何结论（2026-12-20 交叉核对，工具 .local/migration/crosswalk.py）：
 * 旧目录端口局部坐标相对游戏核实目录整体上下镜像（配置表 Z 轴与画布
 * Y 轴方向相反所致）。因此旧端口 -> dense 端口按「翻转后局部格 + 朝向
 * （南北互换）+ 介质 + 方向」唯一匹配；该映射在局部系中推导，与设备
 * 旋转无关。
 *
 * 模式变体：dense 将液体／气体模式拆分为独立定义
 * （furnance_1_liquid、shaper_1_gas 等），旧图通过 recipeGroup 表达。
 * 变体定义按 `<基础id>_` 前缀枚举，配方组名包含变体后缀即视为选中。
 * 端口映射按「目标定义」分别建立：同一设备不同模式的端口集合不同，
 * 跨模式合并会产生同格歧义（提纯机等）。
 *
 * 配方：id 相同直接复用；否则按（设施，输入多重集，输出多重集）
 * 语义匹配，要求唯一命中。未命中的旧配方保留原 id 并由调用方
 * 生成待核问题，不静默丢弃。
 *
 * 矿机（miner_1..4、dumper_1）在游戏蓝图中不可摆放、dense 目录
 * 无端口；转换按 dense 自带的 cheat_infinite_solid 供货源表达，
 * 速率来自旧资源点或默认值，属于调试器口径并在假设中注明。
 */
object DenseCanvasMapping:

  enum PortKind:
    case Item, Fluid

  /** 单个目标定义（基础或变体）下的旧端口 -> dense 端口映射。 */
  final case class TargetPorts(
      denseDefId: String,
      ports: Map[String, String],
      unmapped: Vector[String]
  )

  final case class DefMap(
      baseDefId: String,
      targets: Vector[TargetPorts],
      variants: Map[String, String],
      wireless: Boolean = false
  ):
    def portsFor(denseDefId: String): Map[String, String] =
      targets.find(_.denseDefId == denseDefId)
        .map(_.ports)
        .getOrElse(targets.headOption.map(_.ports).getOrElse(Map.empty))

    def unmappedFor(denseDefId: String): Vector[String] =
      targets.find(_.denseDefId == denseDefId).map(_.unmapped).getOrElse(Vector.empty)

  final case class RecipeMap(
      denseId: Option[String],
      reason: String
  )

  final case class Mapping(
      defs: Map[String, DefMap],
      recipes: Map[String, RecipeMap],
      denseDefinitionIds: Set[String],
      denseRecipeIds: Set[String] = Set.empty
  ):
    def defMap(legacyId: String): Option[DefMap] =
      defs.get(legacyId)

    /** 设备转换后的 dense 定义 id；recipeGroup 命中变体时改用变体 id。 */
    def denseDefId(legacyId: String, recipeGroup: Option[String]): String =
      defs.get(legacyId) match
        case Some(entry) =>
          recipeGroup.flatMap(selectVariant(entry)).getOrElse(entry.baseDefId)
        case None =>
          legacyId

    /** 配方组名 -> 变体定义 id。 */
    def selectVariant(entry: DefMap)(group: String): Option[String] =
      entry.variants.collectFirst {
        case (candidate, denseId) if group.endsWith(s"_$candidate") ||
          group.endsWith(s"$candidate") || group.contains(s"_$candidate") => denseId
      }

    def densePortId(denseDefId: String, legacyPortId: String): Option[String] =
      defs.values.flatMap(_.targets).collectFirst {
        case target if target.denseDefId == denseDefId => target.ports.get(legacyPortId)
      }.flatten

    /** 旧配方 id -> dense 配方 id。已是 dense 原生 id 的直接放行；无映射返回 None。 */
    def denseRecipeId(legacyId: String): Option[String] =
      recipes.get(legacyId) match
        case Some(entry) => entry.denseId
        case None =>
          if denseRecipeIds.contains(legacyId) then Some(legacyId) else None

    def recipeReason(legacyId: String): String =
      recipes.get(legacyId).map(_.reason).getOrElse("unknown")

  private def groupKind(groupId: String): Option[(PortKind, Boolean)] =
    val lower = groupId.toLowerCase
    val medium =
      if lower.contains("fluid") || lower.contains("liquid") || lower.contains("gas") then PortKind.Fluid
      else PortKind.Item
    if lower.contains("input") || lower.startsWith("consume") then Some((medium, true))
    else if lower.contains("output") then Some((medium, false))
    else None

  private def legacyKind(medium: Medium, direction: PortType): (PortKind, Boolean) =
    val kind = medium match
      case Medium.Belt => PortKind.Item
      case Medium.Pipe => PortKind.Fluid
    (kind, direction == PortType.Input)

  /** 旧目录中在 dense 目录无端口对应的「无线／不可摆放」设备族。 */
  private val WirelessFamilies: Set[String] =
    Set("miner_1", "miner_2", "miner_3", "miner_4", "dumper_1")

  /** 旧定义 id 与 dense 定义 id 不同名的物流配件。 */
  private val DefAliases: Map[String, String] = Map(
    "log_pipe_splitter" -> "pipe_splitter",
    "log_pipe_converger" -> "pipe_converger",
    "log_pipe_connector" -> "pipe_connector"
  )

  /** 上下镜像后的朝向：南北互换，东西不变。 */
  private def flipSide(side: Heading): Heading =
    side match
      case Heading.North => Heading.South
      case Heading.South => Heading.North
      case other         => other

  def derive(legacy: Catalog, dense: Json): Mapping =
    val denseDefs = dense.hcursor.downField("definitions").focus.flatMap(_.asArray)
      .getOrElse(Vector.empty)
    val denseById = denseDefs.flatMap(entry =>
      entry.hcursor.get[String]("id").toOption.map(id => id -> entry)).toMap

    val denseRecipeEntries = dense.hcursor.downField("recipeDefinitions").focus.flatMap(_.asArray)
      .getOrElse(Vector.empty)
    val denseRecipes = denseRecipeEntries.flatMap { entry =>
      for
        id <- entry.hcursor.get[String]("id").toOption
        machine <- entry.hcursor.get[String]("machineId").toOption
        inputs <- entry.hcursor.downField("inputs").focus
        outputs <- entry.hcursor.downField("outputs").focus
      yield (id, machine, signature(inputs), signature(outputs))
    }

    val byMachine = denseRecipes.groupMap(_._2) { case (id, _, ins, outs) => (id, ins, outs) }

    val defs = legacy.facilities.flatMap { facility =>
      mapDefinition(facility, denseById).map(facility.id -> _)
    }.toMap

    val recipes = legacy.recipes.map { recipe =>
      val denseId =
        if denseRecipes.exists(_._1 == recipe.id) then Some(recipe.id)
        else
          val inputs = recipe.inputs.flatten.map(q => (q.item, q.count.toLong)).sorted
          val outputs = recipe.outputs.map(q => (q.item, q.count.toLong)).sorted
          val hits = byMachine.getOrElse(recipe.facility, Vector.empty).collect {
            case (id, ins, outs) if ins == inputs && outs == outputs => id
          }
          if hits.size == 1 then Some(hits.head) else None
      val reason = denseId match
        case Some(id) if id == recipe.id => "identity"
        case Some(_) => "semantic"
        case None =>
          if recipe.inputs.isEmpty && recipe.outputs.isEmpty then "empty"
          else "unmatched"
      recipe.id -> RecipeMap(denseId, reason)
    }.toMap

    Mapping(defs, recipes, denseById.keySet, denseRecipes.map(dense => dense._1).toSet)

  private def signature(json: Json): Vector[(String, Long)] =
    json.asArray.getOrElse(Vector.empty).flatMap { entry =>
      for
        item <- entry.hcursor.get[String]("itemId").toOption.orElse(
          entry.hcursor.get[String]("item").toOption)
        amount <- entry.hcursor.get[Long]("amount").toOption.orElse(
          entry.hcursor.get[Long]("count").toOption)
      yield (item, amount)
    }.sortBy(identity)

  private def densePortsOf(defJson: Json): Vector[(PortKind, Boolean, (Int, Int), String, String)] =
    defJson.hcursor.downField("portGroups").focus.flatMap(_.asArray)
      .getOrElse(Vector.empty).flatMap { group =>
        val groupInfo = for
          groupId <- group.hcursor.get[String]("id").toOption
          kind <- groupKind(groupId)
        yield kind
        val ports = group.hcursor.downField("ports").focus.flatMap(_.asArray)
          .getOrElse(Vector.empty)
        groupInfo.toList.flatMap { kind =>
          ports.flatMap { port =>
            (for
              id <- port.hcursor.get[String]("id").toOption
              x <- port.hcursor.get[Int]("localCellX").toOption
              y <- port.hcursor.get[Int]("localCellY").toOption
              edge <- port.hcursor.get[String]("edge").toOption
            yield (kind._1, kind._2, (x, y), edge.toUpperCase, id)).toList
          }
        }
      }

  private def mapDefinition(
      facility: FacilityDef,
      denseById: Map[String, Json]
  ): Option[DefMap] =
    val baseId = DefAliases.getOrElse(facility.id, facility.id)
    denseById.get(baseId).map { baseDef =>
      val variants = denseById.keys.collect {
        case id: String if id.startsWith(s"${baseId}_") && denseById.contains(id) => id
      }.toVector.sorted
      val variantBySuffix = variants.map { id =>
        id.stripPrefix(s"${baseId}_") -> id
      }.toMap

      val wireless = WirelessFamilies.contains(facility.id)
      val targets = (Vector(baseId) ++ variants).map { targetId =>
        val defJson = if targetId == baseId then baseDef else denseById(targetId)
        val densePorts = densePortsOf(defJson)
        val ports = facility.size match
          case Some(size) if size.x > 0 && size.y > 0 =>
            facility.ports.flatMap { port =>
              val (kind, isInput) = legacyKind(port.medium, port.direction)
              val flippedCell = (port.cell.x, size.y - 1 - port.cell.y)
              val flippedSide = flipSide(port.side).toString.toUpperCase
              val exact = densePorts.collect {
                case (dkind, dinput, cell, edge, id)
                    if dkind == kind && dinput == isInput && cell == flippedCell &&
                      edge == flippedSide => id
              }.distinct
              val hits =
                if exact.size == 1 then exact
                else densePorts.collect {
                  case (dkind, dinput, cell, _, id)
                      if dkind == kind && dinput == isInput && cell == flippedCell => id
                }.distinct
              if hits.size == 1 then Some(port.id -> hits.head) else None
            }.toMap
          case _ =>
            Map.empty[String, String]
        val unmapped = facility.ports.map(_.id).filterNot(ports.contains).toVector
        TargetPorts(targetId, ports, unmapped)
      }

      DefMap(
        baseDefId = baseId,
        targets = targets,
        variants = variantBySuffix,
        wireless = wireless
      )
    }
