package services.selection.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec
import services.blueprint.objects.Issue

final case class SelectionAnalysis(
  revision: Int,
  deviceCount: Int,
  routeCount: Int,
  boundingWidth: Int,
  boundingHeight: Int,
  boundingArea: Int,
  occupiedCells: Int,
  compactnessRatio: Double,
  totalPowerKw: Int,
  boundaryInputs: List[String],
  boundaryOutputs: List[String],
  netInputsPerMin: Map[String, Double],
  netOutputsPerMin: Map[String, Double],
  summary: String,
  issues: List[Issue]
)

object SelectionAnalysis:
  given Codec.AsObject[SelectionAnalysis] = deriveCodec
