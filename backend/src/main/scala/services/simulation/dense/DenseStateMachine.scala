package services.simulation.dense

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

private[dense] final case class DenseStateMachine(initialStateId: String, channelId: String, states: Vector[DenseDevicePhase])

private[dense] object DenseStateMachine:
  given Codec.AsObject[DenseStateMachine] = deriveCodec[DenseStateMachine]
