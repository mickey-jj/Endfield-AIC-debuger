package services.blueprint.objects

import io.circe.{Codec, HCursor, Json}
import io.circe.generic.semiauto.deriveCodec

final case class FactoryLayout(
  schema: Int,
  ruleVersion: String,
  name: String,
  width: Int,
  height: Int,
  devices: List[Device],
  routes: List[Route],
  warehouses: Map[String, Warehouse],
  resourceNodes: List[ResourceNode] = Nil,
  runScenario: Option[RunScenario] = None,
  outerRing: Int = 5,
  busSegments: List[BusSegment] = Nil,
  region: Option[String] = None
)

object FactoryLayout:
  private val derived: Codec.AsObject[FactoryLayout] = deriveCodec
  given Codec.AsObject[FactoryLayout] = Codec.AsObject.from(
    (cursor: HCursor) =>
      val normalized = cursor.withFocus(_.mapObject { obj =>
        val withNodes = if obj("resourceNodes").exists(!_.isNull) then obj else obj.add("resourceNodes", Json.arr())
        val withRing = if withNodes("outerRing").exists(!_.isNull) then withNodes else withNodes.add("outerRing", Json.fromInt(5))
        if withRing("busSegments").exists(!_.isNull) then withRing else withRing.add("busSegments", Json.arr())
      })
      derived.tryDecode(normalized),
    layout =>
      val encoded = derived.encodeObject(layout)
      if layout.region.isEmpty then encoded.remove("region") else encoded
  )
