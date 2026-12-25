package services.simulation.dense

import io.circe.{Decoder, DecodingFailure, HCursor, Json, JsonObject}

private[dense] object DenseJson:
  def fieldOr[A: Decoder](
      cursor: HCursor,
      key: String,
      default: => A
  ): Decoder.Result[A] =
    if cursor.downField(key).succeeded then cursor.get[A](key)
    else Right(default)

  def objectFields(cursor: HCursor): Decoder.Result[JsonObject] =
    cursor.value.asObject.toRight(
      DecodingFailure("要求 JSON 对象", cursor.history)
    )

  def without(
      fields: JsonObject,
      names: Vector[String]
  ): JsonObject =
    names.foldLeft(fields)((result, name) => result.remove(name))

  def nonEmptyId(
      cursor: HCursor,
      key: String
  ): Decoder.Result[String] =
    cursor.get[String](key).flatMap { value =>
      Either.cond(
        value.trim.nonEmpty,
        value,
        DecodingFailure(s"$key 不能为空", cursor.downField(key).history)
      )
    }

  def indexedObject(
      fields: JsonObject,
      key: String,
      index: Int
  ): JsonObject =
    fields(key)
      .flatMap(_.asArray)
      .flatMap(_.lift(index))
      .flatMap(_.asObject)
      .getOrElse(JsonObject.empty)

  def mergeObjects(
      left: JsonObject,
      right: JsonObject
  ): JsonObject =
    Json.fromJsonObject(left)
      .deepMerge(Json.fromJsonObject(right))
      .asObject
      .getOrElse(left)
