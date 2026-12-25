package services.workspace.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec
import services.blueprint.objects.BusSegment

final case class BaseTemplate(
  id: String,
  name: String,
  region: String,
  width: Int,
  height: Int,
  outerRing: Int,
  coreDefinition: String,
  maxDevices: Int,
  powerBonusKw: Int,
  defaultBusSegments: List[BusSegment]
)

object BaseTemplate:
  given Codec.AsObject[BaseTemplate] = deriveCodec
