package services.simulation.dense

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

private[dense] final case class DenseStateTransition(kind: DenseTransitionKind, recipeId: Option[String], nextStateId: String,
    inheritTimer: Option[Boolean])

private[dense] object DenseStateTransition:
  given Codec.AsObject[DenseStateTransition] = deriveCodec[DenseStateTransition]
