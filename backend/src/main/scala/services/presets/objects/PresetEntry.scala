package services.presets.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec
import services.blueprint.objects.FactoryLayout
import services.simulation.objects.RunOptions

final case class PresetEntry(
  id: String,
  title: String,
  subtitle: String,
  footprintText: String,
  rateText: String,
  tags: List[String],
  principle: String,
  howItWorks: String,
  whatToObserve: String,
  useCases: String,
  risks: String,
  layout: FactoryLayout,
  options: RunOptions
)

object PresetEntry:
  given Codec.AsObject[PresetEntry] = deriveCodec
