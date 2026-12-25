package services.simulation.dense

import io.circe.{Decoder, Encoder, Json, JsonObject}
import io.circe.syntax.*

/**
 * 只覆盖本阶段使用的端口及槽位配置。
 *
 * 同时支持嵌套 JSON、portGroups[g].ports[p].field、
 * storageSlotGroups[g].slots[s].field 和 slots[n].field。
 * slots[n] 按目录中存储组及组内槽位的声明顺序展开。
 *
 * 结构身份、端口类型及占地由静态目录决定。
 * 不在编译阶段再次应用 placementDefaults，避免重放放置行为。
 */
private[dense] object DenseConfig:
  private val portFields = Set(
    "localCellX",
    "localCellY",
    "edge",
    "acceptRule",
    "admissionRule",
    "priorityGroup",
    "roundRobinSeed"
  )

  private val slotFields = Set(
    "capacity",
    "lock",
    "initialItemType",
    "initialCount",
    "ignoreStock",
    "itemFilter",
    "itemFilterIds",
    "itemFilterType",
    "itemFilterTag"
  )

  private def select(
      fields: JsonObject,
      allowed: Set[String]
  ): JsonObject =
    JsonObject.fromIterable(
      fields.toVector.filter { case (key, _) => allowed.contains(key) }
    )

  private def nestedField(path: String, value: Json): JsonObject =
    val parts = path.split('.').toVector.filter(_.nonEmpty)

    parts.reverse.foldLeft(value) { (child, key) =>
      Json.obj(key -> child)
    }.asObject.getOrElse(JsonObject.empty)

  private def flatPatch(
      config: JsonObject,
      prefix: String,
      allowed: Set[String]
  ): JsonObject =
    val start = s"$prefix."

    val direct = config(prefix)
      .flatMap(_.asObject)
      .map(fields => select(fields, allowed))
      .getOrElse(JsonObject.empty)

    val fields = config.toVector.collect {
      case (key, value) if key.startsWith(start) =>
        key.drop(start.length) -> value
    }.sortBy { case (path, _) =>
      (path.count(_ == '.'), path)
    }

    fields.foldLeft(direct) { case (result, (path, value)) =>
      val first = path.takeWhile(_ != '.')
      if allowed.contains(first) then
        DenseJson.mergeObjects(result, nestedField(path, value))
      else result
    }

  def portPatch(
      config: JsonObject,
      groupIndex: Int,
      portIndex: Int
  ): JsonObject =
    val group = DenseJson.indexedObject(config, "portGroups", groupIndex)
    val nested = select(
      DenseJson.indexedObject(group, "ports", portIndex),
      portFields
    )
    val flat = flatPatch(
      config,
      s"portGroups[$groupIndex].ports[$portIndex]",
      portFields
    )

    DenseJson.mergeObjects(nested, flat)

  /**
   * 上游 applyPortPriorityGroupConfig 的端口优先级规则。
   *
   * 自定义开启时只使用 config.portPriorityGroups 的 groupId:portId 覆盖值，
   * 未命中或值非法时归一化为 5，不回退到端口自身的值。
   * 自定义关闭时保留并归一化合并后的端口 priorityGroup。
   */
  def applyPortPriorityGroupConfig(
      definition: EntityDefinition,
      config: JsonObject
  ): EntityDefinition =
    val raw = Json.fromJsonObject(config)
    val customEnabled =
      DenseDefinitionConfig.isCustomPortPriorityGroupsEnabled(raw)
    val overrides = DenseDefinitionConfig.collectPortPriorityGroupOverrides(raw)

    definition.copy(
      portGroups = definition.portGroups.map { group =>
        group.copy(
          ports = group.ports.map { port =>
            val priority =
              if customEnabled then
                overrides.getOrElse(
                  DenseDefinitionConfig.resolvePortPriorityGroupOverrideKey(
                    group.id,
                    port.id
                  ),
                  DenseDefinitionConfig.DefaultPortPriorityGroup
                )
              else
                DenseDefinitionConfig.normalizePortPriorityGroup(
                  Json.fromInt(port.priorityGroup)
                )

            port.copy(priorityGroup = priority)
          }
        )
      }
    )

  /**
   * 上游 applyDefaultPortPriorities 的显式覆盖判定只读取扁平配置键，
   * 嵌套 JSON 端口配置不算显式覆盖。
   */
  def hasFlatPortField(
      config: JsonObject,
      groupIndex: Int,
      portIndex: Int,
      field: String
  ): Boolean =
    config.contains(s"portGroups[$groupIndex].ports[$portIndex].$field")

  private def slotPatch(
      config: JsonObject,
      groupIndex: Int,
      slotIndex: Int,
      flatIndex: Int
  ): JsonObject =
    val group = DenseJson.indexedObject(config, "storageSlotGroups", groupIndex)

    val patches = Vector(
      select(DenseJson.indexedObject(config, "slots", flatIndex), slotFields),
      flatPatch(config, s"slots[$flatIndex]", slotFields),
      select(DenseJson.indexedObject(group, "slots", slotIndex), slotFields),
      flatPatch(
        config,
        s"storageSlotGroups[$groupIndex].slots[$slotIndex]",
        slotFields
      )
    )

    patches.foldLeft(JsonObject.empty)(DenseJson.mergeObjects)

  private def patchValue[A: Encoder: Decoder](
      default: A,
      patch: JsonObject,
      context: String
  ): Either[String, A] =
    if patch.isEmpty then Right(default)
    else
      default.asJson
        .deepMerge(Json.fromJsonObject(patch))
        .as[A]
        .left.map(error => s"$context 配置无效，${error.getMessage}")

  def effectiveDefinition(
      entityId: String,
      entity: WorldEntity,
      definition: EntityDefinition
  ): Either[String, EntityDefinition] =
    val slotOffsets = definition.storageSlotGroups
      .map(_.slots.size)
      .scanLeft(0)(_ + _)

    for
      ports <- DenseValidation.traverse(definition.portGroups.zipWithIndex) {
        case (group, groupIndex) =>
          DenseValidation.traverse(group.ports.zipWithIndex) {
            case (port, portIndex) =>
              patchValue(
                port,
                portPatch(entity.config, groupIndex, portIndex),
                s"实体 $entityId 端口 ${group.id}.${port.id}"
              )
          }.map(values => group.copy(ports = values))
      }
      storage <- DenseValidation.traverse(
        definition.storageSlotGroups.zipWithIndex.zip(slotOffsets)
      ) {
        case ((group, groupIndex), offset) =>
          DenseValidation.traverse(group.slots.zipWithIndex) {
            case (slot, slotIndex) =>
              patchValue(
                slot,
                slotPatch(entity.config, groupIndex, slotIndex, offset + slotIndex),
                s"实体 $entityId 槽位 ${group.id}.${slot.id}"
              )
          }.map(values => group.copy(slots = values))
      }
      effective = definition.copy(
        portGroups = ports,
        storageSlotGroups = storage
      )
      _ <- DenseValidation.validateDefinition(effective)
        .left.map(error => s"实体 $entityId，$error")
    yield effective
