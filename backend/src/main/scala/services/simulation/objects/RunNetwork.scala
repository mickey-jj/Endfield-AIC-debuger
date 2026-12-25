package services.simulation.objects

import services.blueprint.objects.Route
import services.registry.objects.Material

private[services] final case class RunNetwork(
  devices: List[RunDevice],
  byId: Map[String, RunDevice],
  routes: List[Route],
  items: Map[String, Material],
  options: RunOptions,
  changesAt: Map[Long, List[ConditionChange]],
  processors: List[RunDevice],
  suppliers: List[RunDevice],
  mergers: List[RunDevice],
  arrivals: List[Route],
  reverseArrivals: List[Route],
  emitters: List[RunDevice],
  reverseEmitters: List[RunDevice]
)
