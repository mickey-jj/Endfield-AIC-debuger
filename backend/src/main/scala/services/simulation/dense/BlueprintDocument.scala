package services.simulation.dense

import io.circe.{Decoder, DecodingFailure, Encoder, Json, JsonObject}
import io.circe.syntax.*
import scala.collection.immutable.VectorMap

/**
 * schemaVersion 7 的强类型蓝图。
 *
 * initialGridPoint 是蓝图元数据。编译已有实体时直接使用实体坐标，
 * 不重复叠加初始视点。
 *
 * 上游文件的版本迁移和输入校验由 DenseBlueprintFormat 负责。
 */
final case class BlueprintDocument(
    blueprintId: String,
    version: String,
    name: String,
    description: String,
    baseId: String,
    initialGridPoint: GridPoint,
    entities: Map[String, WorldEntity],
    entityOrder: Vector[String],
    slotLinks: Vector[SlotLinkDefinition],
    regions: Vector[JsonObject],
    createdAt: String,
    updatedAt: String,
    extra: JsonObject = JsonObject.empty,
    initialGridPointExtra: JsonObject = JsonObject.empty
):
  def schemaVersion: Int = BlueprintDocument.SchemaVersion

  /**
   * 将明确属于当前基地的连接转换为相对端点。
   *
   * 保留原始文本及跨基地连接，避免在解码、复制或重新编码时静默丢失数据。
   * 文件输入层负责拒绝无法作为蓝图内部连接使用的跨基地引用。
   */
  def normalized: BlueprintDocument =
    copy(
      slotLinks = slotLinks.map(link => link.localTo(baseId).getOrElse(link))
    )

object BlueprintDocument:
  val SchemaVersion: Int = 7

  private val knownFields = Vector(
    "schemaVersion",
    "blueprintId",
    "version",
    "name",
    "description",
    "baseId",
    "initialGridPoint",
    "entities",
    "entityOrder",
    "slotLinks",
    "regions",
    "createdAt",
    "updatedAt"
  )

  given Decoder[BlueprintDocument] = Decoder.instance { cursor =>
    for
      raw <- DenseJson.objectFields(cursor)
      schemaVersion <- cursor.get[Int]("schemaVersion")
      _ <- Either.cond(
        schemaVersion == SchemaVersion,
        (),
        DecodingFailure(
          s"只接受 schemaVersion $SchemaVersion，实际为 $schemaVersion",
          cursor.downField("schemaVersion").history
        )
      )
      blueprintId <- DenseJson.fieldOr(cursor, "blueprintId", "")
      version <- DenseJson.fieldOr(cursor, "version", "")
      name <- DenseJson.fieldOr(cursor, "name", "")
      description <- DenseJson.fieldOr(cursor, "description", "")
      baseId <- DenseJson.nonEmptyId(cursor, "baseId")
      initialGridPoint <- DenseJson.fieldOr(
        cursor,
        "initialGridPoint",
        GridPoint(0, 0)
      )
      initialGridPointExtra = raw("initialGridPoint")
        .flatMap(_.asObject)
        .map(point => DenseJson.without(point, Vector("x", "y")))
        .getOrElse(JsonObject.empty)
      entities <- cursor.get[Map[String, WorldEntity]]("entities")
      entityOrder <- cursor.get[Vector[String]]("entityOrder")
      slotLinks <- DenseJson.fieldOr(
        cursor,
        "slotLinks",
        Vector.empty[SlotLinkDefinition]
      )
      regions <- DenseJson.fieldOr(cursor, "regions", Vector.empty[JsonObject])
      createdAt <- DenseJson.fieldOr(cursor, "createdAt", "")
      updatedAt <- DenseJson.fieldOr(cursor, "updatedAt", createdAt)
    yield BlueprintDocument(
      blueprintId = blueprintId,
      version = version,
      name = name,
      description = description,
      baseId = baseId,
      initialGridPoint = initialGridPoint,
      entities = entities,
      entityOrder = entityOrder,
      slotLinks = slotLinks,
      regions = regions,
      createdAt = createdAt,
      updatedAt = updatedAt,
      extra = DenseJson.without(raw, knownFields),
      initialGridPointExtra = initialGridPointExtra
    ).normalized
  }

  given Encoder.AsObject[BlueprintDocument] = Encoder.AsObject.instance { original =>
    val document = original.normalized

    val orderedIds =
      document.entityOrder.distinct ++
        (document.entities.keySet -- document.entityOrder.toSet).toVector.sorted

    val entities = VectorMap.from(
      orderedIds.flatMap { id =>
        document.entities.get(id).map(entity => id -> entity.asJson)
      }
    )

    val initialGridPoint = Json
      .fromJsonObject(document.initialGridPointExtra)
      .deepMerge(document.initialGridPoint.asJson)

    document.extra
      .add("schemaVersion", Json.fromInt(SchemaVersion))
      .add("blueprintId", Json.fromString(document.blueprintId))
      .add("version", Json.fromString(document.version))
      .add("name", Json.fromString(document.name))
      .add("description", Json.fromString(document.description))
      .add("baseId", Json.fromString(document.baseId))
      .add("initialGridPoint", initialGridPoint)
      .add("entities", Json.fromFields(entities))
      .add("entityOrder", document.entityOrder.asJson)
      .add("slotLinks", document.slotLinks.asJson)
      .add("regions", document.regions.asJson)
      .add("createdAt", Json.fromString(document.createdAt))
      .add("updatedAt", Json.fromString(document.updatedAt))
  }
