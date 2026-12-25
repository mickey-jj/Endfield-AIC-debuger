package services.simulation.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class FlowSample(
  atMs: Long,
  produced: Map[String, Long],
  consumed: Map[String, Long],
  delivered: Map[String, Long],
  stock: Map[String, Long],
  removed: Map[String, Long],
  progressMs: Map[String, Map[String, Int]] = Map.empty,
  statuses: Map[String, MachineState] = Map.empty,
  lineItems: Map[String, List[String]] = Map.empty,
  blockedLines: List[String] = Nil,
  deviceInputs: Map[String, Map[String, Int]] = Map.empty,
  deviceOutputs: Map[String, Map[String, Int]] = Map.empty
)

object FlowSample:
  given Codec.AsObject[FlowSample] = deriveCodec
