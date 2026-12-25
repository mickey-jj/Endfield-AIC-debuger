package services.simulation.dense

import cats.effect.{IO, IOApp}
import io.circe.syntax.*
import scala.collection.immutable.{Map, Vector}
import services.blueprint.objects.FactoryLayout

/**
 * 独立编译与基础运行查验入口。
 *
 * 如果 backend 是 sbt 项目根目录，在 backend 下执行：
 *
 * sbt compile
 * sbt "runMain services.simulation.dense.DenseLegacyLayoutAdapterCheck"
 *
 * 如果 backend 是根项目中名为 backend 的 sbt 子项目，则在根目录执行：
 *
 * sbt "backend / Compile / compile"
 * sbt "backend / Compile / runMain services.simulation.dense.DenseLegacyLayoutAdapterCheck"
 *
 * 当前文件只使用人工构造的空画布和几何测试数据。
 * 它不会将测试设备 ID、端口 ID、配方 ID 或方向映射注册为生产映射。
 *
 * 真实 registry 集成查验使用 verifyMappedLayout，传入经过核对的
 * mapping、真实旧定义 lookup 和预期实体顺序。
 *
 * 本次未执行编译或运行。附带源码未包含完整上游 registry、
 * chainRules 实现及项目构建定义，不能据此宣称全量旧图兼容。
 */
object DenseLegacyLayoutAdapterCheck extends IOApp.Simple:

  import DenseLegacyAdapterMapping.*

  private val board = Board(
    ruleVersion = "adapter-check",
    width = 12,
    height = 8,
    outerRing = 5,
    baseId = "adapter-check-base",
    initialGridPoint = GridPoint(3, 2)
  )

  private val mapping = DenseLegacyAdapterMapping(
    board = board,
    facilities = Vector.empty,
    media = Map.empty,
    directions = Map.empty
  )

  private val metadata = Metadata(
    blueprintId = "adapter-check-blueprint",
    version = "adapter-check",
    description = "旧主画布转换边界基础查验",
    createdAt = "2026-01-01T00:00:00Z",
    updatedAt = "2026-01-01T00:00:00Z"
  )

  private val layout = FactoryLayout(
    schema = 1,
    ruleVersion = board.ruleVersion,
    name = "空主画布",
    width = board.width,
    height = board.height,
    devices = Nil,
    routes = Nil,
    warehouses = Map.empty,
    resourceNodes = Nil,
    runScenario = None,
    outerRing = board.outerRing,
    busSegments = Nil,
    region = None
  )

  private val emptyLookup: DenseLegacyLayoutAdapter.DefinitionLookup =
    _ => None

  private def requireResult(
      condition: Boolean,
      message: => String
  ): Either[String, Unit] =
    Either.cond(condition, (), message)

  private def expectFailure[A](
      result: Either[String, A],
      expectedField: String
  ): Either[String, Unit] =
    result match
      case Left(error) if error.contains(expectedField) =>
        Right(())

      case Left(error) =>
        Left(
          s"预期错误包含 $expectedField，实际为 $error"
        )

      case Right(_) =>
        Left(s"预期拒绝 $expectedField，实际转换成功")

  private def checkRotations: Either[String, Unit] =
    val footprint = GridPoint(4, 3)
    val local = GridPoint(1, 0)

    val expected = Vector(
      (0, GridPoint(1, 0), GridPoint(4, 3), Side.North),
      (1, GridPoint(2, 1), GridPoint(3, 4), Side.East),
      (2, GridPoint(2, 2), GridPoint(4, 3), Side.South),
      (3, GridPoint(0, 2), GridPoint(3, 4), Side.West)
    )

    val rotations = expected.foldLeft[Either[String, Unit]](Right(())) {
      case (result, (rotation, expectedCell, expectedSize, expectedSide)) =>
        for
          _ <- result

          actualCell <- DenseLegacyBoardGeometry.rotateLocal(
            local,
            footprint,
            rotation
          )

          actualSize <- DenseLegacyBoardGeometry.rotatedSize(
            footprint,
            rotation
          )

          _ <- requireResult(
            actualCell == expectedCell,
            s"旧旋转 $rotation 的端口格计算错误"
          )

          _ <- requireResult(
            actualSize == expectedSize,
            s"旧旋转 $rotation 的占地尺寸计算错误"
          )

          _ <- requireResult(
            Side.North.rotated(rotation) == expectedSide,
            s"旧旋转 $rotation 的端口朝向计算错误"
          )
        yield ()
    }

    for
      _ <- rotations

      _ <- expectFailure(
        DenseLegacyBoardGeometry.rotateLocal(local, footprint, 4),
        "rotation"
      )

      _ <- expectFailure(
        DenseLegacyBoardGeometry.rotateLocal(
          GridPoint(4, 0),
          footprint,
          0
        ),
        "局部格"
      )

      _ <- expectFailure(
        DenseLegacyBoardGeometry.rotatedSize(GridPoint(0, 3), 0),
        "占地尺寸"
      )
    yield ()

  private def checkRouteGeometry: Either[String, Unit] =
    val first = DenseLegacyRouteCells(
      routeId = "check-first",
      pipe = false,
      origin = GridPoint(0, 1),
      destination = GridPoint(3, 1),
      cells = Vector(GridPoint(1, 1), GridPoint(2, 1))
    )

    val second = DenseLegacyRouteCells(
      routeId = "check-second",
      pipe = true,
      origin = GridPoint(5, 1),
      destination = GridPoint(6, 2),
      cells = Vector(GridPoint(6, 1))
    )

    val direct = DenseLegacyRouteCells(
      routeId = "check-direct",
      pipe = false,
      origin = GridPoint(8, 1),
      destination = GridPoint(9, 1),
      cells = Vector.empty
    )

    val conflicting = first.copy(routeId = "check-conflict")

    for
      entities <- DenseLegacyRouteGeometry.convert(
        Vector(first, second, direct)
      )

      _ <- requireResult(
        entities.map(_.id) == Vector(
          Some("check-first:0"),
          Some("check-first:1"),
          Some("check-second:0")
        ),
        "物流节未保留线路插入顺序或零格直连产生了额外实体"
      )

      _ <- requireResult(
        entities.map(_.position) == first.cells ++ second.cells,
        "物流节位置与原始 cells 不一致"
      )

      _ <- requireResult(
        entities.take(2).forall(_.definitionId == "belt_straight_1x1"),
        "直线物品传送节定义错误"
      )

      _ <- requireResult(
        entities.drop(2).forall(_.definitionId.startsWith("pipe_turn_")),
        "转弯管路节定义错误"
      )

      _ <- expectFailure(
        DenseLegacyRouteGeometry.convert(Vector(first, first)),
        "重复"
      )

      _ <- expectFailure(
        DenseLegacyRouteGeometry.convert(Vector(first, conflicting)),
        "冲突"
      )

      _ <- expectFailure(
        DenseLegacyRouteGeometry.convert(
          first.copy(cells = Vector(GridPoint(2, 1)))
        ),
        "正交相邻"
      )

      _ <- expectFailure(
        DenseLegacyRouteGeometry.convert(
          direct.copy(destination = GridPoint(10, 1))
        ),
        "正交相邻"
      )
    yield ()

  private def checkEmptyLayout: Either[String, Unit] =
    for
      document <- DenseLegacyLayoutAdapter.convert(
        layout,
        mapping,
        metadata,
        emptyLookup
      )

      _ <- requireResult(
        document.schemaVersion == 7,
        "目标 schemaVersion 不为 7"
      )

      _ <- requireResult(
        document.entities.isEmpty && document.entityOrder.isEmpty,
        "空画布产生了额外实体"
      )

      _ <- requireResult(
        document.name == layout.name &&
          document.baseId == board.baseId &&
          document.initialGridPoint == board.initialGridPoint,
        "画布名称、基地或初始视点映射错误"
      )

      decoded <- document.asJson
        .as[BlueprintDocument]
        .left
        .map(error => s"BlueprintDocument 解码失败，${error.message}")

      _ <- requireResult(
        decoded == document,
        "BlueprintDocument 序列化往返结果不一致"
      )

      restored <- DenseLegacyLayoutAdapter.restoreVerified(
        decoded,
        mapping,
        emptyLookup
      )

      _ <- requireResult(
        restored == layout,
        "FactoryLayout 恢复结果不一致"
      )

      _ <- expectFailure(
        DenseLegacyLayoutAdapter.restoreVerified(
          document.copy(name = "已修改画布"),
          mapping,
          emptyLookup
        ),
        "不一致"
      )

      _ <- expectFailure(
        DenseLegacyLayoutAdapter.restoreVerified(
          document.copy(
            extra = document.extra.remove(
              DenseLegacyLayoutAdapter.SourceField
            )
          ),
          mapping,
          emptyLookup
        ),
        DenseLegacyLayoutAdapter.SourceField
      )
    yield ()

  private def checkUnsupportedLayouts: Either[String, Unit] =
    for
      _ <- expectFailure(
        DenseLegacyLayoutAdapter.convert(
          layout.copy(schema = 2),
          mapping,
          metadata,
          emptyLookup
        ),
        "schema=1"
      )

      _ <- expectFailure(
        DenseLegacyLayoutAdapter.convert(
          layout.copy(ruleVersion = "unknown"),
          mapping,
          metadata,
          emptyLookup
        ),
        "ruleVersion"
      )

      _ <- expectFailure(
        DenseLegacyLayoutAdapter.convert(
          layout.copy(width = layout.width + 1),
          mapping,
          metadata,
          emptyLookup
        ),
        "画布规格"
      )

      _ <- expectFailure(
        DenseLegacyLayoutAdapter.convert(
          layout.copy(outerRing = layout.outerRing + 1),
          mapping,
          metadata,
          emptyLookup
        ),
        "画布规格"
      )

      _ <- expectFailure(
        DenseLegacyLayoutAdapter.convert(
          layout.copy(region = Some("unknown-region")),
          mapping,
          metadata,
          emptyLookup
        ),
        "region"
      )
    yield ()

  /**
   * 提供真实旧 registry 和经过核对的固定版映射后调用。
   *
   * expectedEntityOrder 应独立给出，不能从转换结果反向生成。
   * 该入口同时验证设备顺位、线路插入顺位、实体唯一性和旧图恢复。
   */
  def verifyMappedLayout(
      source: FactoryLayout,
      checkedMapping: DenseLegacyAdapterMapping,
      documentMetadata: Metadata,
      lookup: DenseLegacyLayoutAdapter.DefinitionLookup,
      expectedEntityOrder: Vector[String]
  ): Either[String, BlueprintDocument] =
    for
      document <- DenseLegacyLayoutAdapter.convert(
        source,
        checkedMapping,
        documentMetadata,
        lookup
      )

      _ <- requireResult(
        document.entityOrder == expectedEntityOrder,
        s"实体顺位不一致，预期 ${expectedEntityOrder.mkString(",")}，" +
          s"实际 ${document.entityOrder.mkString(",")}"
      )

      _ <- requireResult(
        document.entityOrder.distinct == document.entityOrder,
        "entityOrder 存在重复 ID"
      )

      _ <- requireResult(
        document.entities.keySet == document.entityOrder.toSet,
        "entities 与 entityOrder 的 ID 集合不一致"
      )

      _ <- requireResult(
        document.entities.forall { case (id, entity) =>
          entity.id.contains(id)
        },
        "实体内部 ID 与 entities 键不一致"
      )

      decoded <- document.asJson
        .as[BlueprintDocument]
        .left
        .map(error => s"真实蓝图回读失败，${error.message}")

      _ <- requireResult(
        decoded == document,
        "真实蓝图未通过 schema 7 编解码往返校验"
      )

      restored <- DenseLegacyLayoutAdapter.restoreVerified(
        decoded,
        checkedMapping,
        lookup
      )

      _ <- requireResult(
        restored == source,
        "真实旧布局未通过恢复校验"
      )
    yield document

  private def runPureChecks: Either[String, Unit] =
    for
      _ <- checkRotations
      _ <- checkRouteGeometry
      _ <- checkEmptyLayout
      _ <- checkUnsupportedLayouts
    yield ()

  private def liftCheck(
      result: Either[String, Unit]
  ): IO[Unit] =
    result match
      case Right(_) =>
        IO.unit
      case Left(error) =>
        IO.raiseError(new IllegalStateException(error))

  override def run: IO[Unit] =
    for
      _ <- IO.defer(liftCheck(runPureChecks))

      effectful <- DenseLegacyLayoutAdapter.convertIO(
        layout,
        mapping,
        metadata,
        _ => IO.pure(None)
      )

      _ <- liftCheck(
        requireResult(
          effectful == DenseLegacyLayoutAdapter.convert(
            layout,
            mapping,
            metadata,
            emptyLookup
          ),
          "Cats Effect 入口与纯函数入口结果不一致"
        )
      )

      _ <- IO.println(
        "DenseLegacyLayoutAdapter 基础查验通过。" +
          "真实设备、端口、配方和运行状态仍须使用已核对映射验证。"
      )
    yield ()
