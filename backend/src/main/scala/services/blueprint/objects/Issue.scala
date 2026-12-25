package services.blueprint.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec
import services.registry.objects.Cell

final case class Issue(
  rule: String,
  severity: Severity,
  message: String,
  cell: Option[Cell],
  element: Option[String]
)

object Issue:
  given Codec.AsObject[Issue] = deriveCodec
