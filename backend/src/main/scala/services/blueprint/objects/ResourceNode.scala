package services.blueprint.objects

import io.circe.{Codec, HCursor}
import io.circe.generic.semiauto.deriveCodec
import services.registry.objects.Cell

final case class ResourceNode(
  id: String,
  kind: String,
  itemId: String,
  at: Cell,
  ratePerMin: Int,
  label: String
)

object ResourceNode:
  private val derived: Codec.AsObject[ResourceNode] = deriveCodec
  given Codec.AsObject[ResourceNode] = Codec.AsObject.from(
    (cursor: HCursor) =>
      for
        id <- cursor.get[String]("id")
        kind <- cursor.get[String]("kind")
        item <- cursor.get[String]("itemId")
        at <- cursor.get[Cell]("at")
        rate <- cursor.getOrElse[Int]("ratePerMin")(ResourceKind.byName(kind).fold(0)(_.defaultRatePerMin))
        label <- cursor.get[String]("label")
      yield ResourceNode(id, kind, item, at, rate, label),
    derived
  )
