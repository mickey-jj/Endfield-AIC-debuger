package services.simulation.dense

import io.circe.{Decoder, Encoder, Json, JsonObject}

/**
 * 旧式蓝图端点可以省略 baseId，此时引用蓝图内部实体。
 * 显式基地引用仅在确认属于当前基地后才能转换为相对引用。
 */
final case class SlotEndpoint(
    entityId: String,
    storageSlotGroupId: String,
    slotId: String,
    baseId: Option[String] = None,
    extra: JsonObject = JsonObject.empty
):
  def isLocalTo(base: String): Boolean =
    baseId.forall(_ == base)

  def relative: SlotEndpoint =
    copy(baseId = None)

  def compiledId: String =
    DenseIds.slot(entityId, storageSlotGroupId, slotId)

object SlotEndpoint:
  private val knownFields = Vector(
    "entityId",
    "storageSlotGroupId",
    "slotId",
    "baseId"
  )

  given Decoder[SlotEndpoint] = Decoder.instance { cursor =>
    for
      fields <- DenseJson.objectFields(cursor)
      entityId <- DenseJson.nonEmptyId(cursor, "entityId")
      groupId <- DenseJson.nonEmptyId(cursor, "storageSlotGroupId")
      slotId <- DenseJson.nonEmptyId(cursor, "slotId")
      baseId <-
        if fields.contains("baseId") then
          DenseJson.nonEmptyId(cursor, "baseId").map(Option(_))
        else
          Right(Option.empty[String])
    yield SlotEndpoint(
      entityId = entityId,
      storageSlotGroupId = groupId,
      slotId = slotId,
      baseId = baseId,
      extra = DenseJson.without(fields, knownFields)
    )
  }

  given Encoder.AsObject[SlotEndpoint] = Encoder.AsObject.instance { endpoint =>
    val fields = endpoint.extra
      .remove("baseId")
      .add("entityId", Json.fromString(endpoint.entityId))
      .add("storageSlotGroupId", Json.fromString(endpoint.storageSlotGroupId))
      .add("slotId", Json.fromString(endpoint.slotId))

    endpoint.baseId.fold(fields)(base => fields.add("baseId", Json.fromString(base)))
  }
