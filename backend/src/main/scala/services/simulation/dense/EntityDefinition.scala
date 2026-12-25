package services.simulation.dense

import io.circe.{Decoder, Encoder, Json, JsonObject}
import io.circe.syntax.*

/**
 * 从静态 Registry 导出的 entity definitions JSON 数组解码。
 * 未参与此阶段的配方、行为、图像等字段保留在 extra 中。
 */
final case class EntityDefinition(
    id: String,
    footprint: GridRectSize,
    portGroups: Vector[PortGroupDefinition],
    storageSlotGroups: Vector[StorageSlotGroupDefinition],
    portStorageBindings: Vector[PortStorageBindingDefinition],
    tags: Vector[String],
    uiGroup: Option[String],
    extra: JsonObject = JsonObject.empty
)

object EntityDefinition:
  private val fields = Vector(
    "id",
    "footprint",
    "portGroups",
    "storageSlotGroups",
    "portStorageBindings",
    "tags",
    "uiGroup"
  )

  given Decoder[EntityDefinition] = Decoder.instance { cursor =>
    for
      raw <- DenseJson.objectFields(cursor)
      id <- DenseJson.nonEmptyId(cursor, "id")
      footprint <- cursor.get[GridRectSize]("footprint")
      portGroups <- DenseJson.fieldOr(
        cursor,
        "portGroups",
        Vector.empty[PortGroupDefinition]
      )
      storageSlotGroups <- DenseJson.fieldOr(
        cursor,
        "storageSlotGroups",
        Vector.empty[StorageSlotGroupDefinition]
      )
      bindings <- DenseJson.fieldOr(
        cursor,
        "portStorageBindings",
        Vector.empty[PortStorageBindingDefinition]
      )
      tags <- DenseJson.fieldOr(cursor, "tags", Vector.empty[String])
      uiGroup <- cursor.get[Option[String]]("uiGroup")
    yield EntityDefinition(
      id,
      footprint,
      portGroups,
      storageSlotGroups,
      bindings,
      tags,
      uiGroup,
      DenseJson.without(raw, fields)
    )
  }

  given Encoder.AsObject[EntityDefinition] = Encoder.AsObject.instance { definition =>
    val base = definition.extra
      .add("id", Json.fromString(definition.id))
      .add("footprint", definition.footprint.asJson)
      .add("portGroups", definition.portGroups.asJson)
      .add("storageSlotGroups", definition.storageSlotGroups.asJson)
      .add("portStorageBindings", definition.portStorageBindings.asJson)
      .add("tags", definition.tags.asJson)

    definition.uiGroup.fold(base)(group => base.add("uiGroup", Json.fromString(group)))
  }
