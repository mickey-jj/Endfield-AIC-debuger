package services.blueprint.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec
import services.registry.objects.Cell

final case class Device(
  id: String,
  definition: String,
  at: Cell,
  rotation: Int,
  enabled: Boolean,
  recipeIds: List[String],
  bufferCapacity: Option[Int],
  inputStock: Map[String, Int],
  outputStock: Map[String, Int],
  powerOff: Boolean,
  activationRequired: Boolean,
  gate: Option[GateSettings],
  autoClear: Boolean,
  store: Option[String],
  portItems: Map[String, String],
  supplyRatePerMin: Option[Int] = None,
  portPriorities: Option[Map[String, Int]] = None,
  placementOrder: Option[Long] = None,
  recipeGroup: Option[String] = None
)

object Device:
  given Codec.AsObject[Device] = deriveCodec
