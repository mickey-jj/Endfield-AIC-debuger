package services.blueprint.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec
import services.simulation.objects.ConditionChange

final case class RunScenario(portCursor: Option[Int], changes: List[ConditionChange])

object RunScenario:
  given Codec.AsObject[RunScenario] = deriveCodec
