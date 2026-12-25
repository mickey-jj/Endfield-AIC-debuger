package services.registry.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class MachineMode(
  inputDomains: List[Int],
  outputDomains: List[Int],
  shared: Boolean,
  channels: Int,
  clearThreshold: Option[Int],
  order: List[String]
)

object MachineMode:
  given Codec.AsObject[MachineMode] = deriveCodec
