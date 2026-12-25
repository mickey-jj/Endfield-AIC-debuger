package services.selection.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec
import services.blueprint.objects.FactoryLayout
import services.simulation.objects.RunOptions

final case class SelectionRequest(
  revision: Int,
  layout: FactoryLayout,
  deviceIds: List[String],
  routeIds: List[String],
  options: Option[RunOptions] = None
)

object SelectionRequest:
  given Codec.AsObject[SelectionRequest] = deriveCodec
