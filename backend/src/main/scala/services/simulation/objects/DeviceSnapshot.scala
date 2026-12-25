package services.simulation.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class DeviceSnapshot(
  id: String,
  status: MachineState,
  inputs: Map[String, Int],
  outputs: Map[String, Int],
  channels: Map[String, MachineState],
  progressMs: Map[String, Int],
  capacity: Int
)

object DeviceSnapshot:
  given Codec.AsObject[DeviceSnapshot] = deriveCodec
