package services.simulation.objects

import io.circe.{Codec, HCursor, Json}
import io.circe.generic.semiauto.deriveCodec
import services.blueprint.objects.Warehouse

final case class Trace(
  order: PhaseOrder,
  clockMs: Long,
  samples: List[FlowSample],
  devices: List[DeviceSnapshot],
  lines: List[LineSnapshot],
  events: List[SimulationEvent],
  warehouses: Map[String, Warehouse],
  eventCount: Long,
  eventsTruncated: Boolean,
  sampleIntervalMs: Int
)

object Trace:
  private val derived: Codec.AsObject[Trace] = deriveCodec
  given Codec.AsObject[Trace] = Codec.AsObject.from(
    (cursor: HCursor) =>
      val normalized = cursor.withFocus(_.mapObject { obj =>
        val counted = if obj.contains("eventCount") then obj else
          obj.add("eventCount", Json.fromInt(obj("events").flatMap(_.asArray).fold(0)(_.size)))
        val flagged = if counted.contains("eventsTruncated") then counted else
          counted.add("eventsTruncated", Json.False)
        if flagged.contains("sampleIntervalMs") then flagged else flagged.add("sampleIntervalMs", Json.fromInt(1000))
      })
      derived.tryDecode(normalized),
    derived
  )
