package services.workspace.objects

import io.circe.{Codec, Json}
import io.circe.generic.semiauto.deriveCodec
import services.blueprint.objects.Diagnosis
import services.simulation.objects.TheoreticalRate

final case class BaseSimulationReport(
  baseId: String,
  baseName: String,
  width: Int,
  height: Int,
  deviceCount: Int,
  routeCount: Int,
  powerLoadKw: Int,
  powerGenKw: Int,
  blockedCount: Int,
  diagnosis: Diagnosis,
  trace: Option[Json],
  theoretical: List[TheoreticalRate],
  actualProducedPerMin: Map[String, Double],
  actualConsumedPerMin: Map[String, Double]
)

object BaseSimulationReport:
  given Codec.AsObject[BaseSimulationReport] = deriveCodec
