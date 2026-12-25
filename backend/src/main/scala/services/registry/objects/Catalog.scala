package services.registry.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class Catalog(
  version: String,
  facilities: List[FacilityDef],
  items: List[Material],
  recipes: List[Recipe],
  rules: List[RuleEvidence],
  machineModes: Option[Map[String, MachineMode]] = None
)

object Catalog:
  given Codec.AsObject[Catalog] = deriveCodec
