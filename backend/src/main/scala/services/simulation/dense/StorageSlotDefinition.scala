package services.simulation.dense

import io.circe.{Decoder, Encoder}

final case class StorageSlotDefinition(
    id: String,
    capacity: Long,
    lock: Option[String],
    initialItemType: Option[String],
    initialCount: Long,
    ignoreStock: Boolean,
    itemFilter: String,
    itemFilterIds: Vector[String],
    itemFilterType: Option[Int],
    itemFilterTag: Vector[String]
)

object StorageSlotDefinition:
  given Decoder[StorageSlotDefinition] = Decoder.instance { cursor =>
    for
      id <- DenseJson.nonEmptyId(cursor, "id")
      capacity <- cursor.get[Long]("capacity")
      lock <- cursor.get[Option[String]]("lock")
      initialItemType <- cursor.get[Option[String]]("initialItemType")
      initialCount <- DenseJson.fieldOr(cursor, "initialCount", 0L)
      ignoreStock <- DenseJson.fieldOr(cursor, "ignoreStock", false)
      itemFilter <- DenseJson.fieldOr(cursor, "itemFilter", "type")
      itemFilterIds <- DenseJson.fieldOr(
        cursor,
        "itemFilterIds",
        Vector.empty[String]
      )
      itemFilterType <- cursor.get[Option[Int]]("itemFilterType")
      itemFilterTag <- DenseJson.fieldOr(
        cursor,
        "itemFilterTag",
        Vector.empty[String]
      )
    yield StorageSlotDefinition(
      id,
      capacity,
      lock,
      initialItemType,
      initialCount,
      ignoreStock,
      itemFilter,
      itemFilterIds,
      itemFilterType,
      itemFilterTag
    )
  }

  given Encoder.AsObject[StorageSlotDefinition] =
    Encoder.AsObject.derived[StorageSlotDefinition]
