package services.simulation.dense

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

private[dense] final case class DenseGrowthDefinition(stateMachine: DenseStateMachine, cultivation: Option[DenseCropDefinition])

private[dense] object DenseGrowthDefinition:
  given Codec.AsObject[DenseGrowthDefinition] = deriveCodec[DenseGrowthDefinition]
