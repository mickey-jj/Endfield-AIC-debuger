package services.simulation.dense

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

private[dense] final case class DenseDevicePhase(id: String, enterRecipeId: Option[String], visualKey: Option[String],
    timerDurationSeconds: Option[Double], transitions: Vector[DenseStateTransition])

private[dense] object DenseDevicePhase:
  given Codec.AsObject[DenseDevicePhase] = deriveCodec[DenseDevicePhase]
