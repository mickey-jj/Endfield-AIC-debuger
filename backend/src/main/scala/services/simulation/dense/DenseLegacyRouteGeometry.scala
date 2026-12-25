package services.simulation.dense

import io.circe.JsonObject
import scala.annotation.tailrec
import scala.collection.immutable.{Map, Set, Vector}

/**
 * 将旧主画布上的连续单格路径转换为 schema7 物流节。
 *
 * 几何定义依据 MIT 上游提交
 * 46b0491749740b232f9bc352a1990c6135a6c1b1。
 *
 * 坐标系中 x 向右增大，y 向下增大。
 * 入口边指向前一格，出口边指向后一格。
 *
 * 输入仅提供二维主画布坐标和物流种类，因此跨层检查覆盖
 * 同一路径混用物流种类及不同物流种类占用同一传送格。
 * 不推断设备配置、桥接关系或未提供的画布层信息。
 */
object DenseLegacyRouteGeometry:

  /**
   * 使用 Long 计算坐标差，避免 Int 边界溢出导致错误的相邻判断。
   */
  private final case class Offset(dx: Long, dy: Long):

    def clockwise: Offset =
      Offset(-dy, dx)

    def isUnit: Boolean =
      math.abs(dx) + math.abs(dy) == 1L

  private val West: Offset = Offset(-1L, 0L)
  private val East: Offset = Offset(1L, 0L)
  private val North: Offset = Offset(0L, -1L)

  /**
   * 一种确定入口边、出口边和旋转角度的单格物流节。
   */
  private final case class Segment(
      entry: Offset,
      exit: Offset,
      beltDefinitionId: String,
      pipeDefinitionId: String,
      rotation: GridRotation
  ):

    def clockwise: Segment =
      copy(
        entry = entry.clockwise,
        exit = exit.clockwise,
        rotation = rotation.clockwise
      )

    def definitionId(pipe: Boolean): String =
      if pipe then pipeDefinitionId
      else beltDefinitionId

  /**
   * 上游 registry 中六种物流节的原始定义。
   * 物品和管路共享相同的入口、出口及旋转规则。
   */
  private val baseSegments: Vector[Segment] =
    Vector(
      Segment(
        entry = West,
        exit = East,
        beltDefinitionId = "belt_straight_1x1",
        pipeDefinitionId = "pipe_straight_1x1",
        rotation = GridRotation.R0
      ),
      Segment(
        entry = East,
        exit = North,
        beltDefinitionId = "belt_turn_cw_1x1",
        pipeDefinitionId = "pipe_turn_cw_1x1",
        rotation = GridRotation.R0
      ),
      Segment(
        entry = North,
        exit = East,
        beltDefinitionId = "belt_turn_ccw_1x1",
        pipeDefinitionId = "pipe_turn_ccw_1x1",
        rotation = GridRotation.R0
      )
    )

  /**
   * 三种原始形状分别旋转四次，得到十二种合法有向连接。
   * 同边进入和离开的折返连接不在此表中。
   */
  private val segmentsByEdges: Map[(Offset, Offset), Segment] =
    baseSegments
      .flatMap { base =>
        Vector.iterate(base, 4)(_.clockwise)
      }
      .map { segment =>
        (segment.entry, segment.exit) -> segment
      }
      .toMap

  private final case class Occupation(
      routeId: String,
      pipe: Boolean,
      index: Int,
      segment: Segment
  )

  private final case class ConversionState(
      entities: Vector[WorldEntity],
      occupied: Map[GridPoint, Occupation],
      routeKinds: Map[String, Boolean]
  )

  private val emptyState: ConversionState =
    ConversionState(
      entities = Vector.empty,
      occupied = Map.empty,
      routeKinds = Map.empty
    )

  /**
   * 转换单条路径。
   *
   * 首格使用 origin 计算入口边，末格使用 destination 计算出口边。
   * 单格路径同时使用两个设备端口计算形状。
   */
  def convert(
      route: DenseLegacyRouteCells
  ): Either[String, Vector[WorldEntity]] =
    convert(Vector(route))

  /**
   * 批量转换并检查全部路径之间的占地冲突。
   *
   * 输出顺序保持输入路径顺序和各路径内部的物流方向。
   * 任意路径非法时返回 Left，不返回部分转换结果。
   */
  def convert(
      routes: Vector[DenseLegacyRouteCells]
  ): Either[String, Vector[WorldEntity]] =
    val portCells =
      routes.foldLeft(Set.empty[GridPoint]) { (points, route) =>
        points + route.origin + route.destination
      }

    @tailrec
    def loop(
        routeIndex: Int,
        state: ConversionState
    ): Either[String, Vector[WorldEntity]] =
      if routeIndex >= routes.length then
        Right(state.entities)
      else
        val route = routes(routeIndex)

        appendRoute(route, portCells, state) match
          case Left(error) =>
            Left(error)
          case Right(nextState) =>
            loop(routeIndex + 1, nextState)

    loop(0, emptyState)

  private def offset(
      from: GridPoint,
      to: GridPoint
  ): Offset =
    Offset(
      dx = to.x.toLong - from.x.toLong,
      dy = to.y.toLong - from.y.toLong
    )

  private def kindName(pipe: Boolean): String =
    if pipe then "管路" else "物品传送带"

  private def appendRoute(
      route: DenseLegacyRouteCells,
      portCells: Set[GridPoint],
      state: ConversionState
  ): Either[String, ConversionState] =
    if route.routeId.trim.isEmpty then
      Left("旧物流路径的 routeId 不能为空")
    else
      state.routeKinds.get(route.routeId) match
        case Some(previousPipe) if previousPipe != route.pipe =>
          Left(
            s"路径 ${route.routeId} 存在跨层连接，" +
              s"同时使用${kindName(previousPipe)}和${kindName(route.pipe)}"
          )

        case Some(_) =>
          Left(s"重复的物流路径标识 ${route.routeId}")

        case None =>
          val registered =
            state.copy(
              routeKinds =
                state.routeKinds.updated(route.routeId, route.pipe)
            )

          if route.cells.isEmpty then
            validateDirectConnection(route).map(_ => registered)
          else
            appendCells(route, portCells, registered)

  /**
   * 没有中间传送格时，仅允许两个不同端口正交相邻。
   * 直接相邻的端口无需生成物流节。
   */
  private def validateDirectConnection(
      route: DenseLegacyRouteCells
  ): Either[String, Unit] =
    if offset(route.origin, route.destination).isUnit then
      Right(())
    else
      Left(
        s"路径 ${route.routeId} 没有传送格，" +
          s"且起点 ${route.origin.key} 与终点 ${route.destination.key} " +
          "不是正交相邻的设备端口"
      )

  private def appendCells(
      route: DenseLegacyRouteCells,
      portCells: Set[GridPoint],
      initial: ConversionState
  ): Either[String, ConversionState] =
    val cells = route.cells

    @tailrec
    def loop(
        index: Int,
        previous: GridPoint,
        state: ConversionState
    ): Either[String, ConversionState] =
      if index >= cells.length then
        Right(state)
      else
        val current = cells(index)

        val next =
          if index + 1 < cells.length then cells(index + 1)
          else route.destination

        resolveSegment(route, index, previous, current, next) match
          case Left(error) =>
            Left(error)

          case Right(segment) =>
            placeSegment(
              route = route,
              index = index,
              position = current,
              segment = segment,
              portCells = portCells,
              state = state
            ) match
              case Left(error) =>
                Left(error)
              case Right(nextState) =>
                loop(index + 1, current, nextState)

    loop(0, route.origin, initial)

  /**
   * 使用完整路径中当前格的前后邻居计算入口边和出口边。
   * 两端设备端口只参与方向计算，不会成为物流节。
   */
  private def resolveSegment(
      route: DenseLegacyRouteCells,
      index: Int,
      previous: GridPoint,
      current: GridPoint,
      next: GridPoint
  ): Either[String, Segment] =
    val entry = offset(current, previous)
    val exit = offset(current, next)
    val location =
      s"路径 ${route.routeId} 的第 ${index + 1} 个传送格 ${current.key}"

    if previous == current then
      Left(s"$location 与前一格重合，存在零长度或重复段")
    else if current == next then
      Left(s"$location 与后一格重合，存在零长度或重复段")
    else if !entry.isUnit then
      Left(
        s"$location 的入口非法，" +
          s"前一格 ${previous.key} 与当前格不是正交相邻格"
      )
    else if !exit.isUnit then
      Left(
        s"$location 的出口非法，" +
          s"后一格 ${next.key} 与当前格不是正交相邻格"
      )
    else if entry == exit then
      Left(
        s"$location 存在同格反向折返，" +
          s"入口和出口均连接 ${previous.key}"
      )
    else
      segmentsByEdges
        .get((entry, exit))
        .toRight(
          s"$location 无法匹配合法的 schema7 物流节，" +
            s"前一格为 ${previous.key}，后一格为 ${next.key}"
        )

  private def placeSegment(
      route: DenseLegacyRouteCells,
      index: Int,
      position: GridPoint,
      segment: Segment,
      portCells: Set[GridPoint],
      state: ConversionState
  ): Either[String, ConversionState] =
    if portCells.contains(position) then
      Left(
        s"路径 ${route.routeId} 的第 ${index + 1} 个传送格 " +
          s"${position.key} 与设备端口格重叠"
      )
    else
      state.occupied.get(position) match
        case Some(existing) =>
          Left(
            conflictMessage(
              route = route,
              index = index,
              position = position,
              segment = segment,
              existing = existing
            )
          )

        case None =>
          val entity =
            WorldEntity(
              id = Some(s"${route.routeId}:$index"),
              definitionId = segment.definitionId(route.pipe),
              position = position,
              rotation = segment.rotation,
              config = JsonObject.empty
            )

          val occupation =
            Occupation(
              routeId = route.routeId,
              pipe = route.pipe,
              index = index,
              segment = segment
            )

          Right(
            state.copy(
              entities = state.entities :+ entity,
              occupied = state.occupied.updated(position, occupation)
            )
          )

  private def conflictMessage(
      route: DenseLegacyRouteCells,
      index: Int,
      position: GridPoint,
      segment: Segment,
      existing: Occupation
  ): String =
    val incoming =
      s"路径 ${route.routeId} 的第 ${index + 1} 个传送格"

    val occupied =
      s"路径 ${existing.routeId} 的第 ${existing.index + 1} 个传送格"

    val reason =
      if existing.pipe != route.pipe then
        s"跨层重叠，${kindName(existing.pipe)}与${kindName(route.pipe)}不能共用传送格"
      else if
        existing.segment.entry == segment.exit &&
        existing.segment.exit == segment.entry
      then
        "同格反向，两个物流节的入口和出口相互颠倒"
      else if
        existing.segment.entry == segment.entry &&
        existing.segment.exit == segment.exit
      then
        "重复段，两个物流节的入口和出口完全相同"
      else
        "物流节重叠，同一格不能放置多个物流节"

    s"$incoming 与$occupied 在 ${position.key} 发生冲突，$reason"
