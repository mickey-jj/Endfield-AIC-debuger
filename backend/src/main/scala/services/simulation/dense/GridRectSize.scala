package services.simulation.dense

import io.circe.Codec

final case class GridRectSize(width: Int, height: Int) derives Codec.AsObject:
  def isValid: Boolean =
    width > 0 && height > 0 &&
      width.toLong * height.toLong <= Int.MaxValue.toLong

  def contains(point: GridPoint): Boolean =
    point.x >= 0 && point.x < width &&
      point.y >= 0 && point.y < height

  def rotated(rotation: GridRotation): GridRectSize =
    rotation match
      case GridRotation.R90 | GridRotation.R270 =>
        GridRectSize(height, width)
      case _ =>
        this

  def rotateCell(point: GridPoint, rotation: GridRotation): GridPoint =
    rotation match
      case GridRotation.R0 =>
        point
      case GridRotation.R90 =>
        GridPoint(height - 1 - point.y, point.x)
      case GridRotation.R180 =>
        GridPoint(width - 1 - point.x, height - 1 - point.y)
      case GridRotation.R270 =>
        GridPoint(point.y, width - 1 - point.x)

  def fitsAt(position: GridPoint): Boolean =
    isValid &&
      position.x > Int.MinValue &&
      position.y > Int.MinValue &&
      position.x.toLong + width.toLong <= Int.MaxValue.toLong &&
      position.y.toLong + height.toLong <= Int.MaxValue.toLong

  def cellsAt(position: GridPoint): Vector[GridPoint] =
    Vector.tabulate(height, width) { (y, x) =>
      GridPoint(position.x + x, position.y + y)
    }.flatten
