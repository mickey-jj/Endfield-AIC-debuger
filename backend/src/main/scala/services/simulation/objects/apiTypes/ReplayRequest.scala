package services.simulation.objects.apiTypes

import io.circe.{Codec, Json}
import io.circe.generic.semiauto.deriveCodec
import services.simulation.objects.ConditionChange

final case class ReplayRequest(
    revision: Long,
    blueprint: Json,
    seconds: Int,
    powerChanges: Option[Vector[ConditionChange]] = None,
    compact: Option[Boolean] = None,
    strictBase: Option[Boolean] = None,
    diagnostics: Option[Boolean] = None,
    intern: Option[Boolean] = None,
    summaryOnly: Option[Boolean] = None,
    traceEntityIds: Option[Vector[String]] = None
)

object ReplayRequest:
  given Codec.AsObject[ReplayRequest] = deriveCodec
