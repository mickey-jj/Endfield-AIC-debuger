package services.simulation.dense

import io.circe.{Json, JsonObject}

/**
 * 固定版 MIT 上游蓝图历史迁移。
 *
 * 对应 blueprint-device-id-migration.ts 中的
 * migrateBlueprintDocumentState 和 migrateFurnaceProjections。
 *
 * 支持范围：
 *   - schemaVersion 7：仍处理已弃用的炉体相位配置。
 *   - schemaVersion 6：执行 6 → 7 迁移及炉体相位投影迁移。
 *   - schemaVersion 1–5：明确拒绝，避免跳过历史设备及配置重写。
 *   - 未来版本：明确拒绝，不启用上游调试降级开关。
 *
 * 仅处理上游蓝图的 schemaVersion，不将主画布的 schema 字段视为版本。
 * 不依赖 DenseBlueprintFormat，不执行任何 IO。
 */
object DenseHistoricalBlueprint:

  private val CurrentSchemaVersion = 7
  private val PreviousSchemaVersion = 6

  private val LegacyPhaseKey = "custom_periodic_phase"

  private final case class FurnaceProjection(
      recipePrefix: String,
      ports: Vector[String]
  )

  private val FurnaceProjections: Map[String, FurnaceProjection] =
    Map(
      "magic_spawner_1" -> FurnaceProjection(
        recipePrefix = "r_magic_spawner_",
        ports = Vector("east")
      ),
      "magic_spawner_2" -> FurnaceProjection(
        recipePrefix = "r_bipolar_magic_spawner_",
        ports = Vector("east", "south")
      )
    )

  /**
   * 将上游历史蓝图升级至 schemaVersion 7。
   *
   * 已经是 schemaVersion 7 的输入直接返回，保留全部原始字段。
   * 成功升级后的结果再次调用 upgrade 时保持不变。
   */
  def upgrade(input: Json): Either[String, Json] =
    for
      document <- input.asObject.toRight(
        "Invalid blueprint: expected a JSON object"
      )
      version <- readSchemaVersion(document)
      result <- version match
        case CurrentSchemaVersion =>
          document("entities").flatMap(_.asObject)
            .toRight("Invalid blueprint schemaVersion 7: entities must be an object")
            .flatMap(migrateFurnaceProjections)
            .map(entities => Json.fromJsonObject(document.add("entities", Json.fromJsonObject(entities))))

        case PreviousSchemaVersion =>
          migrateSchema6To7(document)

        case historical if historical >= 1 && historical <= 5 =>
          Left(
            s"Unsupported historical blueprint schemaVersion $historical: " +
              "schema versions 1–5 require earlier device, rotation, " +
              "configuration and document migrations"
          )

        case future if future > CurrentSchemaVersion =>
          Left(
            s"Unsupported future blueprint schemaVersion $future: " +
              s"maximum supported version is $CurrentSchemaVersion"
          )

        case invalid =>
          Left(
            s"Invalid blueprint schemaVersion $invalid: " +
              "expected a positive integer"
          )
    yield result

  private def readSchemaVersion(
      document: JsonObject
  ): Either[String, Int] =
    document("schemaVersion") match
      case None if document.contains("schema") =>
        Left(
          "Missing blueprint schemaVersion: the main-canvas schema " +
            "field is not an upstream blueprint schemaVersion"
        )

      case None =>
        Left("Missing blueprint schemaVersion")

      case Some(value) =>
        value.asNumber
          .flatMap(_.toInt)
          .toRight(
            "Invalid blueprint schemaVersion: expected an integer number"
          )

  /**
   * 上游 6 → 7 的 deviceRules 为空，也没有 documentMigrations。
   *
   * schema 6 已完成旧设备 ID、液体变体、端口旋转、准入口配置、
   * 资源泵和暗管链接等历史迁移，不能再次执行这些规则。
   *
   * 上游迁移循环结束后仍会执行 migrateFurnaceProjections。
   *
   * normalizeBlueprintDocument 调用迁移入口时没有传入 baseId。
   * 此处遵循蓝图调用路径，保留文档中的 baseId 元数据，不将其作为
   * 基地专用协议核心清理的依据。
   */
  private def migrateSchema6To7(
      document: JsonObject
  ): Either[String, Json] =
    for
      entities <- document("entities")
        .flatMap(_.asObject)
        .toRight(
          "Invalid blueprint schemaVersion 6: entities must be an object"
        )

      _ <- validateEntityOrder(document)

      _ <- validateSlotLinks(document)

      regions <- normalizeRegions(document("regions"))

      migratedEntities <- migrateFurnaceProjections(entities)
    yield
      Json.fromJsonObject(
        document
          .add("entities", Json.fromJsonObject(migratedEntities))
          .add("regions", regions)
          .add("schemaVersion", Json.fromInt(CurrentSchemaVersion))
      )

  /**
   * entityOrder 在 migrateBlueprintDocumentState 的 6 → 7
   * 步骤中保持原有顺序和内容。
   *
   * 删除失效 ID 属于上游 normalizeBlueprintDocument 的后续处理，
   * 不在此迁移入口中额外执行。
   */
  private def validateEntityOrder(
      document: JsonObject
  ): Either[String, Unit] =
    document("entityOrder").flatMap(_.asArray) match
      case Some(order) if order.forall(_.isString) =>
        Right(())

      case _ =>
        Left(
          "Invalid blueprint schemaVersion 6: " +
            "entityOrder must be an array of strings"
        )

  private def validateSlotLinks(
      document: JsonObject
  ): Either[String, Unit] =
    document("slotLinks") match
      case Some(links) if links.isArray =>
        Right(())

      case _ =>
        Left(
          "Invalid blueprint schemaVersion 6: slotLinks must be an array"
        )

  /**
   * 上游对 schemaVersion >= 6 直接传递 state.regions，
   * 不使用低版本的缺失值回退规则。
   *
   * 附带源码没有包含 normalizeRegionAnnotations 的具体实现。
   * 此处仅校验区域数组及对象结构，原样保留区域字段和排列顺序。
   * 不推测区域字段默认值、坐标修正、去重或其他归一化规则。
   */
  private def normalizeRegions(
      value: Option[Json]
  ): Either[String, Json] =
    value match
      case None =>
        Left(
          "Invalid blueprint schemaVersion 6: missing regions"
        )

      case Some(regions) =>
        regions.asArray match
          case None =>
            Left(
              "Invalid blueprint schemaVersion 6: regions must be an array"
            )

          case Some(entries) =>
            entries.indexWhere(entry => !entry.isObject) match
              case -1 =>
                Right(regions)

              case index =>
                Left(
                  s"Invalid blueprint schemaVersion 6: " +
                    s"regions[$index] must be an object"
                )

  /**
   * 移植上游 migrateFurnaceProjections。
   *
   * 保留 entities 的原始映射键、实体 ID、设备定义 ID、位置、
   * 旋转、标签及未涉及的配置字段。
   */
  private def migrateFurnaceProjections(
      entities: JsonObject
  ): Either[String, JsonObject] =
    entities.toIterable.foldLeft[Either[String, JsonObject]](
      Right(entities)
    ) { case (accumulator, (entityId, value)) =>
      accumulator.flatMap { result =>
        value.asObject match
          case None =>
            Left(
              s"Invalid blueprint schemaVersion 6: " +
                s"entity '$entityId' must be an object"
            )

          case Some(entity) =>
            migrateFurnaceProjection(entity) match
              case None =>
                Right(result)

              case Some(migrated) =>
                Right(
                  result.add(entityId, Json.fromJsonObject(migrated))
                )
      }
    }

  /**
   * 仅在上游认可的设备和相位组合下迁移。
   *
   * magic_spawner_1:
   *   r_magic_spawner_ming / r_magic_spawner_hui → east
   *
   * magic_spawner_2:
   *   r_bipolar_magic_spawner_ming /
   *   r_bipolar_magic_spawner_hui → east、south
   *
   * 已独立设置的端口具有优先权，包括值为 JSON null 的已有字段。
   * 未识别的相位必须保留 custom_periodic_phase。
   */
  private def migrateFurnaceProjection(
      entity: JsonObject
  ): Option[JsonObject] =
    for
      definitionId <- entity("definitionId").flatMap(_.asString)
      projection <- FurnaceProjections.get(definitionId)
      config <- entity("config").flatMap(_.asObject)
      channels <- config("channelRecipes").flatMap(_.asObject)
      phase <- channels(LegacyPhaseKey).flatMap(_.asString)
      if isRecognizedPhase(phase, projection)
    yield
      val ports = channels.remove(LegacyPhaseKey)

      val migratedPorts =
        projection.ports.foldLeft(ports) { (current, port) =>
          if current.contains(port) then current
          else current.add(port, Json.fromString(phase))
        }

      val migratedConfig =
        config.add(
          "channelRecipes",
          Json.fromJsonObject(migratedPorts)
        )

      entity.add("config", Json.fromJsonObject(migratedConfig))

  private def isRecognizedPhase(
      phase: String,
      projection: FurnaceProjection
  ): Boolean =
    phase == projection.recipePrefix + "ming" ||
      phase == projection.recipePrefix + "hui"

end DenseHistoricalBlueprint
