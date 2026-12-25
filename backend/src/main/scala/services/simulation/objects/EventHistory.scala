package services.simulation.objects

import scala.collection.immutable.Queue

private[services] final case class EventHistory(
  count: Long = 0L,
  bottleneckCount: Long = 0L,
  prefixReversed: List[SimulationEvent] = Nil,
  recent: Queue[(Long, SimulationEvent)] = Queue.empty,
  firstByStatus: Map[MachineState, (Long, SimulationEvent)] = Map.empty,
  lastByStatus: Map[MachineState, (Long, SimulationEvent)] = Map.empty
)
