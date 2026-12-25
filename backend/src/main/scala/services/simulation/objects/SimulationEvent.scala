package services.simulation.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class SimulationEvent(
  atMs: Long,
  device: String,
  status: MachineState,
  details: String,
  cause: Option[String]
)

object SimulationEvent:
  given Codec.AsObject[SimulationEvent] = deriveCodec
