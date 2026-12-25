package services.blueprint.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec
import services.registry.objects.{Cell, Medium}

final case class Route(
  id: String,
  medium: Medium,
  from: PortRef,
  to: Option[PortRef],
  cells: List[Cell],
  level: Int,
  phaseMs: Int
)

object Route:
  given Codec.AsObject[Route] = deriveCodec
