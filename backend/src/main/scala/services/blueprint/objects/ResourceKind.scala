package services.blueprint.objects

enum ResourceKind(val defaultRatePerMin: Int, val phase: String):
  case OreVein extends ResourceKind(30, "固态")
  case WaterSource extends ResourceKind(60, "液态")
  case GasVent extends ResourceKind(20, "气态")

object ResourceKind:
  def byName(name: String): Option[ResourceKind] = values.find(_.toString == name)
