package services.simulation.dense

import io.circe.{Codec, Decoder, Encoder}

enum GridEdge(val dx: Int, val dy: Int, val wireName: String):
  case North extends GridEdge(0, -1, "north")
  case East extends GridEdge(1, 0, "east")
  case South extends GridEdge(0, 1, "south")
  case West extends GridEdge(-1, 0, "west")

  def clockwise: GridEdge =
    this match
      case North => East
      case East  => South
      case South => West
      case West  => North

  def opposite: GridEdge =
    this match
      case North => South
      case East  => West
      case South => North
      case West  => East

object GridEdge:
  // 所附源码没有 GridEdge 的字面量定义。内部统一使用四个世界方向。
  def parse(value: String): Either[String, GridEdge] =
    value.trim.toLowerCase(java.util.Locale.ROOT) match
      case "north" | "n" | "up" | "top"     => Right(North)
      case "east" | "e" | "right"           => Right(East)
      case "south" | "s" | "down" | "bottom" => Right(South)
      case "west" | "w" | "left"            => Right(West)
      case other                             => Left(s"未知网格边方向 $other")

  given Codec[GridEdge] =
    Codec.from(
      Decoder.decodeString.emap(parse),
      Encoder.encodeString.contramap[GridEdge](_.wireName)
    )
