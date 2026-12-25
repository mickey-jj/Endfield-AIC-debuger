package services.simulation.dense

import io.circe.{Json, JsonObject}

/**
 * 上游 appendSimulationBaseBuiltinEntities 的文档准备。
 *
 * 基地内置实体按声明顺序前置到 entityOrder，实体 ID 使用
 * base-builtin:<baseId>:<builtinEntityId>，其余文档内容保持不变。
 *
 * 帧使用展示拓扑的原始 ID，单基地执行文档与展示文档结构一致，
 * 因此本模块不改写实体 ID 和槽位连接。
 */
object DenseExecutionDocument:

  private val BuiltinPrefix: String = "base-builtin:"

  private def builtinEntities(
      baseDefinitions: Json,
      baseId: String
  ): Vector[(String, Json)] =
    baseDefinitions.asArray
      .getOrElse(Vector.empty)
      .flatMap(_.asObject)
      .find(_.apply("id").flatMap(_.asString).contains(baseId))
      .flatMap(_.apply("builtinEntities"))
      .flatMap(_.asArray)
      .getOrElse(Vector.empty)
      .flatMap(_.asObject)
      .flatMap { entity =>
        entity("id").flatMap(_.asString).map { localId =>
          val id = s"$BuiltinPrefix$baseId:$localId"
          val fields = entity
            .remove("id")
            .add("id", Json.fromString(id))
            .add("tags", Json.fromValues(Vector.empty[Json]))

          id -> Json.fromJsonObject(fields)
        }
      }

  def prepare(blueprint: Json, baseDefinitions: Json): Either[String, Json] =
    for
      root <- blueprint.asObject.toRight("蓝图必须是 JSON 对象")
      baseId <- root("baseId")
        .flatMap(_.asString)
        .toRight("蓝图缺少 baseId")
      entities <- root("entities")
        .flatMap(_.asObject)
        .toRight("蓝图缺少 entities")
      entityOrder <- root("entityOrder")
        .flatMap(_.asArray)
        .map(_.flatMap(_.asString))
        .toRight("蓝图缺少 entityOrder")

      builtins = builtinEntities(baseDefinitions, baseId)
      builtinIds = builtins.map(_._1).toSet
      declaredIds = entityOrder.filterNot(builtinIds.contains)

      merged = builtins ++ declaredIds.flatMap { id =>
        entities(id).map(json => id -> json)
      }

      result = root
        .add("entities", Json.fromJsonObject(JsonObject.fromIterable(merged)))
        .add(
          "entityOrder",
          Json.fromValues((builtins.map(_._1) ++ declaredIds).map(Json.fromString))
        )
    yield Json.fromJsonObject(result)
