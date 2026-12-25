package services.simulation.dense

import io.circe.{CursorOp, DecodingFailure, Json, JsonObject}

/**
 * 固定版上游蓝图文件的输入兼容层。
 *
 * schema 7 直接解码，schema 6 经由 DenseHistoricalBlueprint 升级。
 * 更早版本依赖未提供的设备 ID、配方及端口迁移规则，拒绝猜测转换。
 * 主画布 schema 1 使用独立的文件格式。
 *
 * 本层只处理不可变 JSON 值，文件读取由调用方通过 Cats Effect 完成。
 */
object DenseBlueprintFormat:
  private val requiredFields = Vector(
    "blueprintId",
    "version",
    "name",
    "description",
    "baseId",
    "initialGridPoint",
    "entities",
    "entityOrder",
    "slotLinks",
    "createdAt",
    "updatedAt"
  )

  private val nonEmptyStringFields = Vector(
    "blueprintId",
    "name",
    "baseId",
    "createdAt",
    "updatedAt"
  )

  private val stringFields = Vector("version", "description")

  /**
   * 解码上游蓝图文件，保留原始名称、描述、扩展字段和有效放置顺序。
   *
   * 跨基地连接不能表示为蓝图内部连接，因此在文件边界显式报错。
   */
  def decodeBlueprint(value: Json): Either[String, BlueprintDocument] =
    val result =
      for
        upgraded <- DenseHistoricalBlueprint.upgrade(value)
        migrated <- upgraded.asObject.toRight("根节点必须是 JSON 对象")
        _ <- validateEnvelope(migrated)
        document <- Json
          .fromJsonObject(migrated)
          .as[BlueprintDocument]
          .left
          .map(decodingError)
        _ <- validateRegions(document.regions)
        _ <- validateSlotLinks(document)
      yield document.copy(
        entityOrder = document.entityOrder.filter(document.entities.contains),
        entities = document.entities.map { case (id, entity) =>
          id -> entity.copy(id = entity.id.orElse(Some(id)), positionField = "position")
        }
      )

    result.left.map(reason => s"蓝图文件规范化失败：$reason")

  private def validateEnvelope(
      fields: JsonObject
  ): Either[String, Unit] =
    for
      _ <- requiredFields.find(key => !fields.contains(key)) match
        case Some(key) => Left(s"缺少必填字段 $key")
        case None      => Right(())
      _ <- nonEmptyStringFields.find { key =>
        !fields(key).flatMap(_.asString).exists(hasNonWhitespace)
      } match
        case Some(key) => Left(s"$key 必须是非空字符串")
        case None      => Right(())
      _ <- stringFields.find { key =>
        !fields(key).exists(_.isString)
      } match
        case Some(key) => Left(s"$key 必须是字符串")
        case None      => Right(())
      _ <- Either.cond(
        fields("initialGridPoint").exists(_.isObject),
        (),
        "initialGridPoint 必须是包含 x 和 y 的对象"
      )
      _ <- Either.cond(
        fields("entities").exists(_.isObject),
        (),
        "entities 必须是以实体 ID 为键的对象"
      )
      _ <- Either.cond(
        fields("entityOrder")
          .flatMap(_.asArray)
          .exists(_.forall(_.isString)),
        (),
        "entityOrder 必须是字符串数组"
      )
      _ <- Either.cond(
        fields("slotLinks").exists(_.isArray),
        (),
        "slotLinks 必须是数组"
      )
      _ <- Either.cond(
        fields("regions").forall(_.isArray),
        (),
        "regions 存在时必须是数组"
      )
    yield ()

  // 对齐 JavaScript String.trim() 使用的空白字符集合，仅用于判空。
  private def hasNonWhitespace(value: String): Boolean =
    value.exists { character =>
      !(
        Character.isSpaceChar(character) ||
          (character >= '\t' && character <= '\r') ||
          character == '\uFEFF'
      )
    }

  private def validateRegions(
      regions: Vector[JsonObject]
  ): Either[String, Unit] =
    regions.zipWithIndex.collectFirst {
      case (region, index)
          if !region("rects")
            .flatMap(_.asArray)
            .exists(_.forall(_.isObject)) =>
        s"regions[$index].rects 必须是矩形对象数组"
    } match
      case Some(error) => Left(error)
      case None        => Right(())

  private def validateSlotLinks(
      document: BlueprintDocument
  ): Either[String, Unit] =
    document.slotLinks.zipWithIndex.collectFirst {
      case (link, index) if !link.source.isLocalTo(document.baseId) =>
        crossBaseError(index, "source", link.source, document.baseId)
      case (link, index) if !link.target.isLocalTo(document.baseId) =>
        crossBaseError(index, "target", link.target, document.baseId)
    } match
      case Some(error) => Left(error)
      case None        => Right(())

  private def crossBaseError(
      index: Int,
      side: String,
      endpoint: SlotEndpoint,
      currentBaseId: String
  ): String =
    val referencedBaseId = endpoint.baseId.getOrElse(currentBaseId)

    s"slotLinks[$index].$side.baseId 引用了其他基地 $referencedBaseId，" +
      s"当前蓝图基地为 $currentBaseId，蓝图仅允许基地内部连接"

  private def decodingError(error: DecodingFailure): String =
    val path = CursorOp.opsToPath(error.history).stripPrefix(".")

    if path.isEmpty then error.message
    else s"$path 解码失败：${error.message}"
