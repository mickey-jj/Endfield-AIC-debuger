package services.presets.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class PresetCatalog(modularLines: List[PresetEntry], techLab: List[PresetEntry])

object PresetCatalog:
  given Codec.AsObject[PresetCatalog] = deriveCodec
