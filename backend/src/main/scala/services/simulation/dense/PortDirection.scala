package services.simulation.dense

import io.circe.{Codec, Decoder, Encoder}

enum PortDirection(val wireName: String):
  case Input extends PortDirection("input")
  case Output extends PortDirection("output")
  case Bidirectional extends PortDirection("bidirectional")

  def expanded: Vector[PortDirection] =
    this match
      case Input         => Vector(Input)
      case Output        => Vector(Output)
      case Bidirectional => Vector(Input, Output)

object PortDirection:
  def parse(value: String): Either[String, PortDirection] =
    value match
      case "input"         => Right(Input)
      case "output"        => Right(Output)
      case "bidirectional" => Right(Bidirectional)
      case other           => Left(s"未知端口方向 $other")

  given Codec[PortDirection] =
    Codec.from(
      Decoder.decodeString.emap(parse),
      Encoder.encodeString.contramap[PortDirection](_.wireName)
    )
