package services.registry.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class Cell(
  x: Int,
  y: Int
)

object Cell:
  given Codec.AsObject[Cell] = deriveCodec
