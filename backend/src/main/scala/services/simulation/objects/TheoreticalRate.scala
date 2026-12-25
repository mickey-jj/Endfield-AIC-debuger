package services.simulation.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class TheoreticalRate(
  item: String,
  productionPerMinute: Double,
  consumptionPerMinute: Double
)

object TheoreticalRate:
  given Codec.AsObject[TheoreticalRate] = deriveCodec
