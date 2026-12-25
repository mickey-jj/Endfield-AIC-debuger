package services.simulation.objects.apiTypes

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec
import services.blueprint.objects.FactoryLayout
import services.simulation.objects.RunOptions

final case class SimulateRequest(
  revision: Int,
  layout: FactoryLayout,
  options: RunOptions
)

object SimulateRequest:
  given Codec.AsObject[SimulateRequest] = deriveCodec
