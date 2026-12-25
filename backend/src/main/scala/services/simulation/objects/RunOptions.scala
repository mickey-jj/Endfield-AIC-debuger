package services.simulation.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class RunOptions(
  seconds: Int,
  order: PhaseOrder,
  portCursor: Option[Int],
  cellDelayMs: Option[Int],
  changes: List[ConditionChange]
)

object RunOptions:
  given Codec.AsObject[RunOptions] = deriveCodec
