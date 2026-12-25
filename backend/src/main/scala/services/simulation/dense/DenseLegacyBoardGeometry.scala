package services.simulation.dense

import io.circe.syntax.*
import scala.collection.immutable.{Map, Vector}
import services.blueprint.objects.Device
import services.registry.objects.{Cell, FacilityDef, PortDef}

/**
 * 旧主画布 BoardGeometry 的不可变几何实现。
 *
 * 坐标以旋转后占地矩形左上角为原点。
 * 设备端口使用旧 FacilityDef.ports 中的真实端口格计算。
 *
 * 对于尺寸缺失或非法的定义，旧编辑器可以使用临时显示尺寸，
 * 但无损转换无法据此确定真实端口几何，因此明确拒绝。
 */
private[dense] object DenseLegacyBoardGeometry:

  import DenseLegacyAdapterMapping.*

  final case class Rect(
      origin: GridPoint,
      size: GridPoint
  ):
    private def right: Long =
      origin.x.toLong + size.x.toLong

    private def bottom: Long =
      origin.y.toLong + size.y.toLong

    def contains(point: GridPoint): Boolean =
      point.x >= origin.x &&
        point.y >= origin.y &&
        point.x.toLong < right &&
        point.y.toLong < bottom

    def enclosedBy(width: Int, height: Int): Boolean =
      origin.x >= 0 &&
        origin.y >= 0 &&
        size.x > 0 &&
        size.y > 0 &&
        right <= width.toLong &&
        bottom <= height.toLong

    def intersects(other: Rect): Boolean =
      origin.x.toLong < other.right &&
        other.origin.x.toLong < right &&
        origin.y.toLong < other.bottom &&
        other.origin.y.toLong < bottom

  final case class LocatedPort(
      legacyPortId: String,
      portId: String,
      cell: GridPoint,
      side: Side,
      transport: Transport,
      flow: Flow,
      level: Int,
      definition: PortDef
  ):
    def faces(point: GridPoint): Boolean =
      point.x.toLong - cell.x.toLong == side.dx.toLong &&
        point.y.toLong - cell.y.toLong == side.dy.toLong

  final case class Placed(
      device: Device,
      facility: Facility,
      rotation: Rotation,
      rect: Rect,
      ports: Map[String, LocatedPort]
  )

  def point(cell: Cell): GridPoint =
    GridPoint(cell.x, cell.y)

  def inside(
      point: GridPoint,
      width: Int,
      height: Int
  ): Boolean =
    point.x >= 0 &&
      point.y >= 0 &&
      point.x < width &&
      point.y < height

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

  /**
   * 对应旧 BoardGeometry.device_rect 中的奇偶旋转规则。
   */
  def rotatedSize(
      footprint: GridPoint,
      rotation: Int
  ): Either[String, GridPoint] =
    for
      _ <- check(
        footprint.x > 0 && footprint.y > 0,
        s"旧设备占地尺寸非法 (${footprint.x},${footprint.y})"
      )
      _ <- check(
        rotation >= 0 && rotation <= 3,
        s"旧设备 rotation=$rotation 未定义，不能自动取模"
      )
    yield
      if rotation % 2 == 0 then footprint
      else GridPoint(footprint.y, footprint.x)

  /**
   * 对应旧 BoardGeometry.ports 中的四种局部坐标变换。
   *
   * 先验证局部格范围，防止非法坐标参与减法造成溢出。
   */
  def rotateLocal(
      local: GridPoint,
      footprint: GridPoint,
      rotation: Int
  ): Either[String, GridPoint] =
    for
      _ <- rotatedSize(footprint, rotation)
      _ <- check(
        inside(local, footprint.x, footprint.y),
        s"旧端口局部格 ${local.key} 超出设备占地 " +
          s"(${footprint.x},${footprint.y})"
      )
      result <- rotation match
        case 0 =>
          Right(local)
        case 1 =>
          Right(GridPoint(footprint.y - 1 - local.y, local.x))
        case 2 =>
          Right(
            GridPoint(
              footprint.x - 1 - local.x,
              footprint.y - 1 - local.y
            )
          )
        case 3 =>
          Right(GridPoint(local.y, footprint.x - 1 - local.x))
        case other =>
          Left(s"旧设备 rotation=$other 未定义")
    yield result

  /**
   * 使用旧 PortDef 的 Circe 表示读取方向。
   * 方向名称严格对应已提供的 BoardGeometry.HEADINGS。
   */
  private def legacySide(
      port: PortDef
  ): Either[String, Side] =
    port.asJson.hcursor
      .get[String]("side")
      .left
      .map(error => s"旧端口 ${port.id} 的 side 无法读取，${error.message}")
      .flatMap {
        case "North" => Right(Side.North)
        case "East"  => Right(Side.East)
        case "South" => Right(Side.South)
        case "West"  => Right(Side.West)
        case other =>
          Left(s"旧端口 ${port.id} 的 side=$other 未定义")
      }

  private def absolutePoint(
      origin: GridPoint,
      local: GridPoint
  ): Either[String, GridPoint] =
    val x = origin.x.toLong + local.x.toLong
    val y = origin.y.toLong + local.y.toLong

    Either.cond(
      x.isValidInt && y.isValidInt,
      GridPoint(x.toInt, y.toInt),
      s"端口坐标溢出，设备原点 ${origin.key}，局部格 ${local.key}"
    )

  private def locatePort(
      device: Device,
      footprint: GridPoint,
      rect: Rect,
      legacy: PortDef,
      target: Port,
      mapping: DenseLegacyAdapterMapping
  ): Either[String, LocatedPort] =
    val label = s"设备 ${device.id} 的端口 ${legacy.id}"

    for
      _ <- nonEmpty(legacy.id, s"$label 的旧端口 ID")
      _ <- nonEmpty(target.portId, s"$label 的上游端口 ID")

      _ <- check(
        legacy.level == 0 && target.level == 0,
        s"$label 存在未支持的端口层，" +
          s"旧 level=${legacy.level}，上游 level=${target.level}"
      )

      local <- rotateLocal(
        point(legacy.cell),
        footprint,
        device.rotation
      ).left.map(error => s"$label，$error")

      originalSide <- legacySide(legacy)
      side = originalSide.rotated(device.rotation)

      transport <- mapping.media
        .get(legacy.medium)
        .toRight(s"$label 缺少 medium=${legacy.medium} 的明确映射")

      flow <- mapping.directions
        .get(legacy.direction)
        .toRight(s"$label 缺少 direction=${legacy.direction} 的明确映射")

      _ <- check(
        target.cell == local,
        s"$label 的旋转后端口格不一致，" +
          s"旧格 ${local.key}，上游格 ${target.cell.key}"
      )

      _ <- check(
        target.side == side,
        s"$label 的朝向不一致，旧朝向 $side，上游朝向 ${target.side}"
      )

      _ <- check(
        target.transport == transport,
        s"$label 的物流种类与上游端口 ${target.portId} 不一致"
      )

      _ <- check(
        target.flow == flow,
        s"$label 的输入输出方向与上游端口 ${target.portId} 不一致"
      )

      absolute <- absolutePoint(rect.origin, local)

      _ <- check(
        rect.contains(absolute),
        s"$label 的实际端口格 ${absolute.key} 超出设备占地"
      )

      _ <- check(
        side match
          case Side.North => local.y == 0
          case Side.East  => local.x == rect.size.x - 1
          case Side.South => local.y == rect.size.y - 1
          case Side.West  => local.x == 0,
        s"$label 位于 ${absolute.key}，朝向 $side 未指向设备外部"
      )
    yield LocatedPort(
      legacyPortId = legacy.id,
      portId = target.portId,
      cell = absolute,
      side = side,
      transport = transport,
      flow = flow,
      level = legacy.level,
      definition = legacy
    )

  private def locatePorts(
      device: Device,
      definition: FacilityDef,
      footprint: GridPoint,
      rect: Rect,
      rotation: Rotation,
      mapping: DenseLegacyAdapterMapping
  ): Either[String, Map[String, LocatedPort]] =
    val label = s"设备 ${device.id}"
    val oldPorts = definition.ports.toVector
    val targetPorts = rotation.ports

    val oldIds = oldPorts.map(_.id)
    val mappedIds = targetPorts.map(_.legacyPortId)

    for
      _ <- unique(oldIds, s"$label 的旧定义端口 ID")
      _ <- unique(mappedIds, s"$label 的旧端口映射键")
      _ <- unique(targetPorts.map(_.portId), s"$label 的上游端口 ID")

      _ <- check(
        oldIds.toSet == mappedIds.toSet,
        s"$label 的端口映射不完整，" +
          s"缺少 ${(oldIds.toSet -- mappedIds.toSet).toVector.sorted.mkString(",")}，" +
          s"多余 ${(mappedIds.toSet -- oldIds.toSet).toVector.sorted.mkString(",")}"
      )

      targets = targetPorts.map(port => port.legacyPortId -> port).toMap

      located <- traverse(oldPorts) { legacy =>
        for
          target <- targets
            .get(legacy.id)
            .toRight(s"$label 缺少端口 ${legacy.id} 的上游映射")

          port <- locatePort(
            device,
            footprint,
            rect,
            legacy,
            target,
            mapping
          )
        yield port
      }

      _ <- unique(
        located.map(port =>
          (port.cell, port.side, port.transport, port.level)
        ),
        s"$label 的同格同边端口，无法从物流节几何唯一确定端口"
      )
    yield located.map(port => port.legacyPortId -> port).toMap

  /**
   * definition 必须来自调用方提供的实际旧定义 lookup。
   */
  def place(
      device: Device,
      definition: FacilityDef,
      facility: Facility,
      mapping: DenseLegacyAdapterMapping
  ): Either[String, Placed] =
    val label = s"设备 ${device.id}"

    for
      _ <- check(
        definition.id == device.definition,
        s"$label 的 lookup 返回了错误定义 ${definition.id}，" +
          s"需要 ${device.definition}"
      )

      _ <- check(
        definition == facility.legacyDefinition,
        s"$label 使用的旧定义 ${definition.id} 与映射快照不一致，" +
          "需要重新核对 registry"
      )

      _ <- nonEmpty(facility.definitionId, s"$label 的上游 definitionId")

      _ <- unique(
        facility.rotations.map(_.legacyRotation),
        s"$label 的旧旋转映射"
      )

      _ <- unique(
        facility.rotations.map(_.rotation),
        s"$label 的目标旋转映射"
      )

      rotation <- facility.rotations
        .find(_.legacyRotation == device.rotation)
        .toRight(
          s"$label 缺少 rotation=${device.rotation} 的已核对映射"
        )

      rawSize <- definition.size
        .toRight(s"$label 的旧定义缺少 size，无法确定真实占地和端口格")

      footprint = point(rawSize)

      size <- rotatedSize(footprint, device.rotation)
        .left.map(error => s"$label，$error")

      _ <- check(
        rotation.size == size,
        s"$label 的旋转后占地不一致，" +
          s"旧尺寸 (${size.x},${size.y})，" +
          s"上游尺寸 (${rotation.size.x},${rotation.size.y})"
      )

      rect = Rect(point(device.at), size)

      _ <- check(
        rect.enclosedBy(mapping.board.width, mapping.board.height),
        s"$label 的占地超出旧主画布，左上格 ${rect.origin.key}"
      )

      ports <- locatePorts(
        device,
        definition,
        footprint,
        rect,
        rotation,
        mapping
      )
    yield Placed(
      device = device,
      facility = facility,
      rotation = rotation,
      rect = rect,
      ports = ports
    )
