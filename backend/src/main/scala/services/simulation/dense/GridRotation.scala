package services.simulation.dense

import io.circe.{Codec, Decoder, Encoder}

enum GridRotation(val degrees: Int):
  case R0 extends GridRotation(0)
  case R90 extends GridRotation(90)
  case R180 extends GridRotation(180)
  case R270 extends GridRotation(270)

  def clockwise: GridRotation =
    this match
      case R0   => R90
      case R90  => R180
      case R180 => R270
      case R270 => R0

  def rotate(edge: GridEdge): GridEdge =
    this match
      case R0   => edge
      case R90  => edge.clockwise
      case R180 => edge.opposite
      case R270 => edge.opposite.clockwise

object GridRotation:
  def fromDegrees(degrees: Int): Either[String, GridRotation] =
    degrees match
      case 0   => Right(R0)
      case 90  => Right(R90)
      case 180 => Right(R180)
      case 270 => Right(R270)
      case n   => Left(s"不支持的网格旋转角度 $n，要求 0、90、180 或 270")

  given Codec[GridRotation] =
    Codec.from(
      Decoder.decodeInt.emap(fromDegrees),
      Encoder.encodeInt.contramap[GridRotation](_.degrees)
    )
