package services.simulation.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec
import services.blueprint.objects.Route
import services.registry.objects.{Medium, PortType}

private[simulation] final case class PortGroup(
  direction: PortType,
  medium: Medium,
  priority: Int,
  ports: List[List[Route]]
):
  val key: (PortType, Medium, Int) = (direction, medium, priority)

private[simulation] object PortGroup:
  given Codec.AsObject[PortGroup] = deriveCodec[PortGroup]
