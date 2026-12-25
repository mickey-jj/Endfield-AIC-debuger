package services.blueprint.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class Warehouse(
  capacityByItem: Int,
  stock: Map[String, Int]
)

object Warehouse:
  given Codec.AsObject[Warehouse] = deriveCodec
