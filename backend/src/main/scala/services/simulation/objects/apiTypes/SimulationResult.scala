package services.simulation.objects.apiTypes

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec
import services.blueprint.objects.Diagnosis
import services.simulation.objects.{TheoreticalRate, Trace}

final case class SimulationResult(
  revision: Int,
  diagnosis: Diagnosis,
  trace: Option[Trace],
  alternative: Option[Trace],
  theoretical: List[TheoreticalRate],
  assumptions: List[String]
)

object SimulationResult:
  given Codec.AsObject[SimulationResult] = deriveCodec
