package services.analysis.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec
import io.circe.{Json, JsonObject}

final case class AnalysisFrame(
    tickNumber: Int,
    elapsedSimulationSeconds: Double,
    transferCount: Int,
    totalTransfers: Long,
    devices: JsonObject,
    transfers: Vector[Json],
    commits: Vector[Json],
    warehouseStats: Option[JsonObject]
)

object AnalysisFrame:
  given Codec.AsObject[AnalysisFrame] = deriveCodec
