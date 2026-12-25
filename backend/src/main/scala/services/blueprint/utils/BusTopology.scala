package services.blueprint.utils

import scala.annotation.tailrec
import scala.collection.immutable.Queue
import services.blueprint.objects.*
import services.registry.objects.{Cell, FacilityDef, Heading}

private[blueprint] object BusTopology:
  private val validEdges: Set[String] = Set("north", "south", "west", "east")
  private val validKinds: Set[String] = Set("source", "segment")
  private val busDefinitions: Set[String] = Set("log_hongs_bus", "log_hongs_bus_source")
  private val portDefinitions: Set[String] = Set("unloader_1", "loader_1")

  private type Bounds = (Long, Long, Long, Long)

  private def rectangle(at: Cell, size: Cell): Bounds =
    (at.x.toLong, at.y.toLong, at.x.toLong + size.x, at.y.toLong + size.y)

  private def intersection(a: Bounds, b: Bounds): (Long, Long) =
    (math.min(a._3, b._3) - math.max(a._1, b._1),
      math.min(a._4, b._4) - math.max(a._2, b._2))

  private def connected(a: Bounds, b: Bounds): Boolean =
    val (width, height) = intersection(a, b)
    (width == 0 && height >= 1) || (height == 0 && width >= 1)

  private def contains(bounds: Bounds, cell: Cell): Boolean =
    cell.x >= bounds._1 && cell.x < bounds._3 && cell.y >= bounds._2 && cell.y < bounds._4

  private def sourcePaths[A](nodes: List[A], source: A => Boolean, bounds: A => Bounds): Map[A, List[A]] =
    val rectangles = nodes.map(node => node -> bounds(node)).toMap
    val (sources, segments) = nodes.partition(source)
    @tailrec
    def visit(queue: Queue[A], remaining: List[A], paths: Map[A, List[A]]): Map[A, List[A]] =
      queue.dequeueOption match
        case None => paths
        case Some((current, tail)) =>
          val (next, rest) = remaining.partition(node => connected(rectangles(current), rectangles(node)))
          val additions = next.map(node => node -> (node :: paths(current)))
          visit(tail.enqueueAll(next), rest, paths ++ additions)
    visit(Queue.from(sources), segments, sources.map(node => node -> List(node)).toMap)

  private def internalBounds(device: Device): Bounds =
    val size = if device.definition == "log_hongs_bus_source" then Cell(4, 4) else Cell(4, 8)
    rectangle(device.at, Grid.dimensions(size, device.rotation))

  private def internalPaths(layout: FactoryLayout): Map[Device, List[Device]] =
    val nodes = layout.devices.filter { device =>
      val bounds = internalBounds(device)
      busDefinitions(device.definition) && device.enabled && !device.powerOff &&
        bounds._1 >= 0 && bounds._2 >= 0 && bounds._3 <= layout.width && bounds._4 <= layout.height
    }
    sourcePaths[Device](nodes, _.definition == "log_hongs_bus_source", internalBounds)

  private def backingCells(device: Device, definitions: Map[String, FacilityDef]): List[Cell] =
    definitions.get(device.definition).toList.flatMap { definition =>
      val occupied = Grid.occupied(device, definition)
      definition.ports.headOption.flatMap(Grid.world(device, definition, _)).toList.flatMap { port =>
        val aligned = port.side match
          case Heading.North | Heading.South => occupied.map(_.y).distinct.size == 1
          case Heading.East | Heading.West => occupied.map(_.x).distinct.size == 1
        if occupied.distinct.size == 3 && aligned then
          occupied.map(cell => Grid.shift(cell, Grid.rotate(port.side, 2)))
        else Nil
      }
    }

  def selectionContext(layout: FactoryLayout, definitions: Map[String, FacilityDef],
      selected: Set[String]): List[Device] =
    val chosen = layout.devices.filter(device => selected(device.id))
    val needsBus = chosen.exists(device => portDefinitions(device.definition) || device.definition == "log_hongs_bus")
    if !layout.region.contains("wuling") || !needsBus then Nil
    else
      val paths = internalPaths(layout)
      val backing = chosen.filter(device => portDefinitions(device.definition)).flatMap(backingCells(_, definitions)).toSet
      val required = paths.iterator.collect {
        case (device, path) if device.definition == "log_hongs_bus" &&
          (selected(device.id) || backing.exists(cell => contains(internalBounds(device), cell))) => path
      }.flatten.toSet
      layout.devices.filter(device => required(device) && !selected(device.id))

  private def validateWuling(layout: FactoryLayout, definitions: Map[String, FacilityDef]): List[Issue] =
    val outerIssues = layout.busSegments.map(segment =>
      Issue("BUS-01", Severity.Reject, "武陵不能使用外环仓库存取线，请在厂区内铺设源桩和基段。",
        None, Some(segment.id)))
    val paths = internalPaths(layout)
    val active = paths.keysIterator.filter(_.definition == "log_hongs_bus").map(internalBounds).toList
    val continuityIssues = layout.devices.collect {
      case device if device.definition == "log_hongs_bus" && device.enabled && !device.powerOff && !paths.contains(device) =>
        Issue("BUS-01", Severity.Reject, "武陵仓库存取线基段必须通过至少一格共边联通启用的源桩。",
          Some(device.at), Some(device.id))
    }
    val attachmentIssues = layout.devices.filter(device => portDefinitions(device.definition)).flatMap { device =>
      val backing = backingCells(device, definitions)
      Option.when(backing.size != 3 || !backing.exists(cell => active.exists(bounds => contains(bounds, cell))))(
        Issue("BUS-02", Severity.Reject, "武陵仓库取货口/存货口背面至少一格须贴合已联通源桩的有效基段。",
          Some(device.at), Some(device.id)))
    }
    outerIssues ++ continuityIssues ++ attachmentIssues

  private def outerBounds(layout: FactoryLayout, segment: BusSegment): Bounds =
    val span = if segment.kind == "source" then 4 else 8
    segment.edge match
      case "north" => rectangle(Cell(segment.offset, -4), Cell(span, 4))
      case "south" => rectangle(Cell(segment.offset, layout.height), Cell(span, 4))
      case "west" => rectangle(Cell(-4, segment.offset), Cell(4, span))
      case _ => rectangle(Cell(layout.width, segment.offset), Cell(4, span))

  private def validSegment(layout: FactoryLayout, segment: BusSegment): Boolean =
    val limit = if segment.edge == "north" || segment.edge == "south" then layout.width else layout.height
    val length = if segment.kind == "source" then 4 else 8
    segment.id.trim.nonEmpty && validKinds(segment.kind) && validEdges(segment.edge) &&
      segment.offset >= -4 && segment.offset.toLong + length <= limit.toLong + 4

  private def validateValley(layout: FactoryLayout, definitions: Map[String, FacilityDef]): List[Issue] =
    val ringIssues = Option.when(layout.outerRing == 0 && layout.busSegments.nonEmpty)(
      Issue("BUS-01", Severity.Reject, "外环宽度为零时不能铺设仓库存取线。", None, None)).toList
    val valid = layout.busSegments.filter(validSegment(layout, _))
    val rectangles = valid.map(segment => segment -> outerBounds(layout, segment)).toMap
    val cornerOverlaps = valid.filter { segment =>
      valid.exists { other =>
        val (width, height) = intersection(rectangles(segment), rectangles(other))
        segment.edge != other.edge && width > 0 && height > 0
      }
    }.toSet
    val cornerIssues = valid.filter(cornerOverlaps.contains).map(segment =>
      Issue("BUS-01", Severity.Reject, s"外环存取线段 ${segment.id} 在角部与其他边的线段重叠。",
        None, Some(segment.id)))
    val usable = if layout.outerRing > 0 then valid.filterNot(cornerOverlaps.contains) else Nil
    val paths = sourcePaths[BusSegment](usable, _.kind == "source", segment => rectangles(segment))
    val active = paths.keySet.filter(_.kind == "segment")
    val effective = layout.copy(busSegments = layout.busSegments.filter(active.contains))
    ringIssues ++ cornerIssues ++ validateSegments(layout, Some(active)) ++ validateAttachments(effective, definitions)

  def validate(layout: FactoryLayout, definitions: Map[String, FacilityDef]): List[Issue] =
    def internalBusIssues: List[Issue] = layout.devices.collect {
      case device if busDefinitions(device.definition) =>
        Issue(
          "BUS-01",
          Severity.Reject,
          "仓库存取线及源桩必须铺设在基地外环边界，不能摆放在可建区内部。",
          Some(device.at),
          Some(device.id)
        )
    }

    val ringIssues = Option.when(layout.outerRing < 0 || layout.outerRing > 24)(
      Issue("BUS-01", Severity.Reject, "外环存取线区域宽度应在 0–24 格内。", None, None)
    ).toList

    layout.region match
      case Some("wuling") => ringIssues ++ validateWuling(layout, definitions)
      case Some("valley4") => internalBusIssues ++ ringIssues ++ validateValley(layout, definitions)
      case Some(region) =>
        ringIssues ++ List(Issue("REGION-01", Severity.Reject, s"未知布局地区：$region。", None, None))
      case None =>
        val attachmentIssues = if layout.busSegments.isEmpty then Nil else validateAttachments(layout, definitions)
        internalBusIssues ++ ringIssues ++ validateSegments(layout) ++ attachmentIssues

  private def validateSegments(layout: FactoryLayout, active: Option[Set[BusSegment]] = None): List[Issue] =
    val segments = layout.busSegments
    if segments.isEmpty then Nil
    else
      val duplicateIds =
        if segments.map(_.id).distinct.size != segments.size then
          List(Issue("BUS-01", Severity.Reject, "外环存取线基段 ID 重复。", None, None))
        else Nil

      val formatIssues = segments.flatMap { seg =>
        Option.when(!validSegment(layout, seg))(
          Issue("BUS-01", Severity.Reject, s"外环存取线段 ${seg.id} 朝向、类型或边界偏移无效。", None, Some(seg.id))
        )
      }

      val overlapIssues = segments.groupBy(_.edge).toList.flatMap { case (edge, group) =>
        val cells = group.flatMap { seg =>
          val span = if seg.kind == "source" then 4 else 8
          (seg.offset until (seg.offset + span)).map(pos => pos -> seg)
        }.groupBy(_._1)
        cells.toList.collect {
          case (pos, entries) if entries.size > 1 =>
            Issue("BUS-01", Severity.Reject, s"外环 $edge 边第 $pos 格存取线基段重叠。", None, Some(entries.head._2.id))
        }
      }

      lazy val coverageByEdge: Map[String, Set[Int]] = segments.groupBy(_.edge).view.mapValues { group =>
        group.flatMap { seg =>
          val span = if seg.kind == "source" then 4 else 8
          seg.offset until (seg.offset + span)
        }.toSet
      }.toMap

      def legacyConnected(seg: BusSegment): Boolean =
        val edgeSet = coverageByEdge.getOrElse(seg.edge, Set.empty)
        val cornerSource = segments.exists(s => s.kind == "source" && s.offset == -4)
        segments.exists(src => src.kind == "source" && src.edge == seg.edge && isConnected(src.offset, seg.offset, edgeSet)) ||
          (cornerSource && Set("north", "west")(seg.edge) && edgeSet.contains(0) && isConnected(0, seg.offset, edgeSet))

      val continuityIssues = segments.filter(_.kind == "segment").flatMap { seg =>
        val reachesSource = active.fold(legacyConnected(seg))(_.contains(seg))
        Option.when(!reachesSource)(
          Issue("BUS-01", Severity.Reject, s"外环存取线基段 ${seg.id} 未与同边或角部源桩连续联通。", None, Some(seg.id))
        )
      }

      duplicateIds ++ formatIssues ++ overlapIssues ++ continuityIssues

  private def isConnected(start: Int, target: Int, covered: Set[Int]): Boolean =
    val low = math.min(start, target)
    val high = math.max(start, target)
    (low to high).forall(covered.contains)

  private def validateAttachments(layout: FactoryLayout, definitions: Map[String, FacilityDef]): List[Issue] =
    val activeRanges: Map[String, Set[Int]] =
      layout.busSegments.filter(_.kind == "segment").groupBy(_.edge).view.mapValues { group =>
        group.flatMap(seg => seg.offset until (seg.offset + 8)).toSet
      }.toMap

    layout.devices.filter(d => portDefinitions(d.definition)).flatMap { device =>
      definitions.get(device.definition).toList.flatMap { definition =>
        val occupied = Grid.occupied(device, definition)
        val xs = occupied.map(_.x)
        val ys = occupied.map(_.y)
        val portSide: Option[Heading] = definition.ports.headOption.flatMap(Grid.world(device, definition, _)).map(_.side)
        val attachedEdge: Option[String] =
          if ys.forall(_ == 0) && xs.exists(activeRanges.getOrElse("north", Set.empty).contains) && portSide.contains(Heading.South) then Some("north")
          else if ys.forall(_ == layout.height - 1) && xs.exists(activeRanges.getOrElse("south", Set.empty).contains) && portSide.contains(Heading.North) then Some("south")
          else if xs.forall(_ == 0) && ys.exists(activeRanges.getOrElse("west", Set.empty).contains) && portSide.contains(Heading.East) then Some("west")
          else if xs.forall(_ == layout.width - 1) && ys.exists(activeRanges.getOrElse("east", Set.empty).contains) && portSide.contains(Heading.West) then Some("east")
          else None

        Option.when(attachedEdge.isEmpty || (layout.region.contains("valley4") && occupied.distinct.size != 3))(
          Issue(
            "BUS-02",
            Severity.Reject,
            "仓库取货口/存货口必须紧贴外环有效仓库存取线边缘放置，且传送带口朝向厂区内部。",
            Some(device.at),
            Some(device.id)
          )
        )
      }
    }
