package services.simulation.dense

import cats.effect.{IO, Resource}
import io.circe.Json
import io.circe.parser.parse

import java.io.{FileNotFoundException, InputStream}
import java.nio.charset.StandardCharsets

/**
 * 从原始蓝图和静态目录编译物理拓扑及运行节点拓扑。
 *
 * 目录解码、蓝图归一化和拓扑编译均为纯函数。
 * classpath 资源读取由 Cats Effect IO 和 Resource 管理。
 *
 * 本编译器不执行配方、库存流转、仿真 tick 或吞吐计算。
 */
object DenseBlueprintCompiler:

  private val CatalogPath = "/dense-static-catalog.json"

  /** 可复用的不可变静态目录，保留实体定义、规则及物品域。 */
  final case class Catalog(
    catalog: DenseCatalogInput,
    itemDomains: Map[String, Int],
    routeRules: Option[DenseNativeRouteRules] = None
  )

  /** 同一次蓝图编译产生的归一化文档和两阶段拓扑。 */
  final case class Compilation(
    normalizedBlueprint: Json,
    physical: DenseTopology,
    runtime: DenseRuntimeNodeTopology,
    catalog: Catalog
  ):
    def entityCount: Int =
      physical.devices.size

    def physicalConnectionCount: Int =
      physical.connections.size

    def runtimeNodeCount: Int =
      runtime.nodes.size

    def transferEdgeCount: Int =
      runtime.transferEdges.size

    /** 单独扩展库存，不能改变面向编辑器的原始实体和端口统计。 */
    private[dense] def transportPlan: Either[String, (DenseNativeLayoutInventory.LayoutInput, DenseNativeTransportPlan)] =
      for
        rules <- catalog.routeRules.toRight("静态目录缺少 routeRules")
        input <- DenseNativeLayoutInventory.augment(this, catalog.itemDomains)
        periods = input.topology.devices.valuesIterator.flatMap { device =>
          rules.devicePeriods.get(device.definitionId).map(period => device.id -> period)
        }.toMap
        plan <- DenseNativeTransportLayout.prepare(
          topology = input.topology,
          runtime = input.runtime,
          itemDomainFlags = catalog.itemDomains,
          devicePeriods = periods,
          warehouseSinkDefinitionIds = rules.warehouseSinkDefinitionIds,
          strictLogisticsDefinitionIds = rules.strictLogisticsDefinitionIds,
          conditionalSinkGroups = rules.conditionalSinkGroups
        )
      yield (input, plan)

    def initialTransport: Either[String, DenseTransportInput] =
      transportPlan.flatMap { case (_, plan) => plan.route0 }

    private def routeSummary: Json =
      initialTransport.fold(
        message => Json.obj("error" -> Json.fromString(message)),
        input => Json.obj(
          "slotCount" -> Json.fromInt(input.storage.size),
          "pipeComponents" -> Json.fromInt(input.components.size),
          "warehouseSlots" -> Json.fromInt(input.warehouseSlots.count(_ >= 0)),
          "competingEdges" -> Json.fromInt(input.edges.count(_.inputCompetitors.exists(_.nonEmpty)))
        )
      )

    def summary: Json =
      Json.obj(
        "initialTransport" -> routeSummary,
        "entityCount" -> Json.fromInt(entityCount),
        "physicalConnectionCount" -> Json.fromInt(physicalConnectionCount),
        "runtimeNodeCount" -> Json.fromInt(runtimeNodeCount),
        "transferEdgeCount" -> Json.fromInt(transferEdgeCount)
      )

  private def errorMessage(error: Throwable): String =
    Option(error.getMessage)
      .filterNot(_.isBlank)
      .getOrElse(error.getClass.getSimpleName)

  /**
   * 从同一个静态目录对象解码 definitions、rules 和 itemDomains。
   * 复用现有目录编译入口执行实体定义及虚拟仓库物品校验。
   */
  def decodeCatalog(json: Json): Either[String, Catalog] =
    for
      fields <- json.asObject.toRight(
        "静态目录必须为包含 definitions、rules 和 itemDomains 的 JSON 对象。"
      )

      _ <- Either.cond(
        fields.contains("definitions"),
        (),
        "静态目录缺少 definitions 字段。"
      )

      _ <- Either.cond(
        fields("rules").exists(_.isObject),
        (),
        "静态目录 rules 必须为 JSON 对象。"
      )

      catalog <- DenseTopologyCompiler.decodeCatalogInput(json)

      itemDomains <- json.hcursor.get[Map[String, Int]]("itemDomains")
        .left.map { error =>
          s"静态物品域 itemDomains 解码失败，${errorMessage(error)}"
        }
      routeRules <- json.hcursor.get[Option[DenseNativeRouteRules]]("routeRules")
        .left.map(error => "运输规则解码失败 " + errorMessage(error))
    yield Catalog(
      catalog = catalog,
      itemDomains = itemDomains,
      routeRules = routeRules
    )

  /** 解码 UTF-8 静态目录文本，兼容文件开头的 BOM。 */
  def decodeCatalog(text: String): Either[String, Catalog] =
    parse(text.stripPrefix("\uFEFF"))
      .left.map { error =>
        s"静态目录 JSON 解析失败，${errorMessage(error)}"
      }
      .flatMap(json => decodeCatalog(json))

  /** 使用已解码的静态目录编译原始蓝图。 */
  def compile(
    blueprint: Json,
    catalog: Catalog
  ): Either[String, Compilation] =
    for
      document <- DenseTopologyCompiler.decodeBlueprint(blueprint)

      normalizedBlueprint <- DenseTopologyCompiler.encodeBlueprint(document)

      physical <- DenseTopologyCompiler.compile(
        document,
        catalog.catalog
      )

      runtime = DenseRuntimeNodeCompiler.compile(
        topology = physical,
        itemDomains = catalog.itemDomains
      )
    yield Compilation(
      normalizedBlueprint = normalizedBlueprint,
      physical = physical,
      runtime = runtime,
      catalog = catalog
    )

  /** 直接使用原始蓝图 JSON 和完整静态目录 JSON 编译。 */
  def compile(
    blueprint: Json,
    catalog: Json
  ): Either[String, Compilation] =
    decodeCatalog(catalog)
      .flatMap(input => compile(blueprint, input))

  /** 获取 classpath 资源，资源缺失时产生可由 IO 边界处理的错误。 */
  private def catalogStream: Resource[IO, InputStream] =
    Resource.fromAutoCloseable {
      IO.blocking {
        Option(getClass.getResourceAsStream(CatalogPath))
      }.flatMap {
        case Some(stream) =>
          IO.pure(stream)

        case None =>
          IO.raiseError[InputStream](
            new FileNotFoundException(
              s"classpath 中找不到静态目录 $CatalogPath。"
            )
          )
      }
    }

  /** 读取打包进 classpath 的静态目录，读取结束后自动关闭输入流。 */
  private[dense] def readCatalogText: IO[String] =
    catalogStream.use { stream =>
      IO.blocking {
        new String(
          stream.readAllBytes(),
          StandardCharsets.UTF_8
        )
      }
    }

  /** 加载完整静态目录，调用方可以复用成功解码的 Catalog。 */
  def loadCatalog: IO[Either[String, Catalog]] =
    readCatalogText
      .map(text => decodeCatalog(text))
      .handleError { error =>
        Left(s"静态目录加载失败，${errorMessage(error)}")
      }

  /**
   * 公开仿真接口使用的 IO 编译边界。
   * 静态目录加载失败及拓扑编译失败均作为 Left 返回。
   */
  def compileFromClasspath(
    blueprint: Json
  ): IO[Either[String, Compilation]] =
    loadCatalog
      .map { result =>
        result.flatMap(catalog => compile(blueprint, catalog))
      }
      .handleError { error =>
        Left(s"Scala 拓扑编译失败，${errorMessage(error)}")
      }

