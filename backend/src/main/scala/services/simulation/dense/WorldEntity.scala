package services.simulation.dense

import io.circe.{Decoder, Encoder, Json, JsonObject}
import io.circe.syntax.*

/**
 * position 表示旋转后占地矩形的左上角。
 *
 * 保留既有 position 和 gridPoint 坐标字段兼容行为。
 * tags 和其他扩展字段按原始 JSON 保存，坐标对象的扩展字段随实体保留。
 */
final case class WorldEntity(
    id: Option[String],
    definitionId: String,
    position: GridPoint,
    rotation: GridRotation,
    config: JsonObject,
    extra: JsonObject = JsonObject.empty,
    positionField: String = "position",
    positionExtra: JsonObject = JsonObject.empty
)

object WorldEntity:
  given Decoder[WorldEntity] = Decoder.instance { cursor =>
    for
      raw <- DenseJson.objectFields(cursor)
      id <- cursor.get[Option[String]]("id")
      definitionId <- DenseJson.nonEmptyId(cursor, "definitionId")
      positionField =
        if raw.contains("position") then "position"
        else "gridPoint"
      position <- cursor.get[GridPoint](positionField)
      positionExtra = raw(positionField)
        .flatMap(_.asObject)
        .map(point => DenseJson.without(point, Vector("x", "y")))
        .getOrElse(JsonObject.empty)
      rotation <- DenseJson.fieldOr(cursor, "rotation", GridRotation.R0: GridRotation)
      config <- DenseJson.fieldOr(cursor, "config", JsonObject.empty)
      _ <- DenseJson.fieldOr(cursor, "tags", Vector.empty[String])
    yield WorldEntity(
      id = id,
      definitionId = definitionId,
      position = position,
      rotation = rotation,
      config = config,
      extra = DenseJson.without(
        raw,
        Vector("id", "definitionId", positionField, "rotation", "config")
      ),
      positionField = positionField,
      positionExtra = positionExtra
    )
  }

  given Encoder.AsObject[WorldEntity] = Encoder.AsObject.instance { entity =>
    val positionKey =
      if entity.positionField == "gridPoint" then "gridPoint"
      else "position"

    val position = Json
      .fromJsonObject(entity.positionExtra)
      .deepMerge(entity.position.asJson)

    val fields = entity.extra
      .add("definitionId", Json.fromString(entity.definitionId))
      .add(positionKey, position)
      .add("rotation", entity.rotation.asJson)
      .add("config", Json.fromJsonObject(entity.config))

    entity.id.fold(fields)(id => fields.add("id", Json.fromString(id)))
  }
