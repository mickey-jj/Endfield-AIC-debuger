package services.simulation.objects

import services.registry.objects.{Medium, PortType}

private[simulation] final case class Slot(
  inputs: Map[String, Int],
  outputs: Map[String, Int],
  batches: Map[String, Batch],
  channels: Map[String, MachineState],
  status: MachineState,
  powered: Boolean,
  active: Boolean,
  cursor: Int,
  passed: Int = 0,
  nextGateAt: Long = 0,
  supplyRemainder: Int = 0,
  supplyCursor: Int = 0,
  supplyTokens: Int = 0,
  outputCursor: Int = 0,
  portCursors: Map[(PortType, Medium, Int), Int] = Map.empty
)
