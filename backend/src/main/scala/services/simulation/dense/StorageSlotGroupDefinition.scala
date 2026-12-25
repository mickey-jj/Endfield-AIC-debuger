package services.simulation.dense

import io.circe.{Decoder, DecodingFailure, Encoder}

final case class StorageSlotGroupDefinition(
    id: String,
    kind: Int,
    splitLinkType: String,
    slots: Vector[StorageSlotDefinition]
)

object StorageSlotGroupDefinition:
  given Decoder[StorageSlotGroupDefinition] = Decoder.instance { cursor =>
    for
      id <- DenseJson.nonEmptyId(cursor, "id")
      kind <- cursor.get[Int]("kind")
      split <- DenseJson.fieldOr(cursor, "splitLinkType", "share-all")
      _ <- Either.cond(
        split == "share-all" || split == "share-cap",
        (),
        DecodingFailure(
          s"未知存储组 splitLinkType $split",
          cursor.downField("splitLinkType").history
        )
      )
      slots <- cursor.get[Vector[StorageSlotDefinition]]("slots")
    yield StorageSlotGroupDefinition(id, kind, split, slots)
  }

  given Encoder.AsObject[StorageSlotGroupDefinition] =
    Encoder.AsObject.derived[StorageSlotGroupDefinition]
