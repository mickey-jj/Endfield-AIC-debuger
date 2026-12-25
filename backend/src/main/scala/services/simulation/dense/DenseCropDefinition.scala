package services.simulation.dense

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

private[dense] final case class DenseCropDefinition(cropId: String, growingStateIds: Set[String], refinedStateIds: Set[String],
    neighborDurationSeconds: Double, neighborBonusPerPlot: Double)

private[dense] object DenseCropDefinition:
  given Codec.AsObject[DenseCropDefinition] = deriveCodec[DenseCropDefinition]
