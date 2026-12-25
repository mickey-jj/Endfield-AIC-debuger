package services.registry.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class RuleEvidence(
  id: String,
  title: String,
  status: String,
  detail: String,
  source: String
)

object RuleEvidence:
  given Codec.AsObject[RuleEvidence] = deriveCodec
