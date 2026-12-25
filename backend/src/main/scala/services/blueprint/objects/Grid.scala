package services.blueprint.objects

import services.registry.objects.{Cell, FacilityDef, Heading, PortDef}

object Grid:
  def dimensions(size: Cell, rotation: Int): Cell =
    if rotation % 2 == 0 then size else Cell(size.y, size.x)

  def transformed(cell: Cell, size: Cell, rotation: Int): Cell = rotation match
    case 1 => Cell(size.y - 1 - cell.y, cell.x)
    case 2 => Cell(size.x - 1 - cell.x, size.y - 1 - cell.y)
    case 3 => Cell(cell.y, size.x - 1 - cell.x)
    case _ => cell

  def rotate(side: Heading, rotation: Int): Heading =
    Heading.fromOrdinal(Math.floorMod(side.ordinal + rotation, 4))

  def shift(cell: Cell, side: Heading): Cell = side match
    case Heading.North => cell.copy(y = cell.y - 1)
    case Heading.East  => cell.copy(x = cell.x + 1)
    case Heading.South => cell.copy(y = cell.y + 1)
    case Heading.West  => cell.copy(x = cell.x - 1)

  def world(device: Device, definition: FacilityDef, port: PortDef): Option[PortDef] =
    definition.size.map { size =>
      val local = transformed(port.cell, size, device.rotation)
      port.copy(cell = Cell(device.at.x + local.x, device.at.y + local.y),
        side = rotate(port.side, device.rotation))
    }

  def occupied(device: Device, definition: FacilityDef): List[Cell] =
    definition.size.toList.flatMap { size =>
      val actual = dimensions(size, device.rotation)
      (0 until actual.y).toList.flatMap(y => (0 until actual.x).map(x => Cell(device.at.x + x, device.at.y + y)))
    }

  def touches(a: Cell, b: Cell): Boolean = (a.x - b.x).abs + (a.y - b.y).abs == 1
