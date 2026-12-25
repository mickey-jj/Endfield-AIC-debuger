package services.simulation.objects

import scala.collection.immutable.Queue
import services.blueprint.objects.Warehouse

private[services] final case class RunState(
  slots: Map[String, Slot],
  packets: Map[String, Queue[Packet]],
  enteredAt: Map[String, Long],
  movements: Map[String, Int],
  warehouses: Map[String, Warehouse],
  produced: Map[String, Long] = Map.empty,
  consumed: Map[String, Long] = Map.empty,
  delivered: Map[String, Long] = Map.empty,
  removed: Map[String, Long] = Map.empty,
  events: EventHistory = EventHistory(),
  samples: List[FlowSample] = Nil
)
