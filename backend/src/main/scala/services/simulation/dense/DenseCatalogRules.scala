package services.simulation.dense

import io.circe.{Codec, Decoder, HCursor, Json, JsonObject}

/**
 * MIT 上游固定提交 46b0491749740b232f9bc352a1990c6135a6c1b1。
 *
 * virtualWarehouseItems 来自静态 Registry 中活动可用的物品定义。
 * 物品顺序由目录提供，编译器不从蓝图链接或运行结果推导物品集合。
 *
 * generalLogisticsDefinitionIds 来自静态 Registry 中的通用物流设备定义。
 * 给定集合时，物理直连的来源和目标至少一端必须属于通用物流设备。
 * None 保留原有几何连接行为，Some(Set.empty) 禁止所有直接连接。
 *
 * wulingRebuildingBaseIds 由静态 Registry 中属于武陵地区的合法基地
 * ID 集合提供。仅进行完整 ID 匹配，不根据实体、物品或名称子串推断地区。
 * 未提供合法基地目录时保持原有拓扑，避免在其他地区创建重建仓。
 */
final case class DenseCatalogRules(
    beltSplitterId: Option[String] = Some("log_splitter"),
    beltConvergerId: Option[String] = Some("log_converger"),
    pipeSplitterId: Option[String] = Some("pipe_splitter"),
    pipeConvergerId: Option[String] = Some("pipe_converger"),
    transportDefinitionIds: Option[Set[String]] = None,
    inputEdgeFollowsFlow: Boolean = false,
    customPriorityConfigKey: String = "customPortPriorityGroups",
    aliasLinkTypes: Set[String] = Set("share-all", "alias"),
    virtualWarehouseItems: Vector[String] = Vector.empty,
    generalLogisticsDefinitionIds: Option[Set[String]] = None,
    wulingRebuildingBaseIds: Set[String] = Set.empty
):
  def isTransport(definition: EntityDefinition): Boolean =
    transportDefinitionIds match
      case Some(ids) =>
        ids.contains(definition.id)
      case None =>
        definition.uiGroup.contains("hidden") &&
          definition.footprint == GridRectSize(1, 1) &&
          definition.portGroups.exists(_.ports.nonEmpty)

  def isAlias(link: SlotLinkDefinition): Boolean =
    link.linkType.exists {
      case "share-all" => true
      case "share-cap" => false
      case kind => aliasLinkTypes.contains(kind)
    }

  def isWulingRebuildingBase(
      baseId: String | Option[String]
  ): Boolean =
    baseId match
      case id: String =>
        !id.isBlank && wulingRebuildingBaseIds.contains(id)
      case Some(id: String) =>
        !id.isBlank && wulingRebuildingBaseIds.contains(id)
      case None =>
        false

object DenseCatalogRules:
  private val fieldsCodec: Codec.AsObject[DenseCatalogRules] =
    Codec.AsObject.derived[DenseCatalogRules]

  /**
   * 缺失字段继承默认值。
   * 显式提供的空数组及 Option 字段的 null 保留其原有语义。
   */
  private[dense] def decoderWithDefaults(
      defaults: DenseCatalogRules
  ): Decoder[DenseCatalogRules] =
    Decoder.instance { cursor =>
      val defaultJson = Json.fromJsonObject(
        fieldsCodec.encodeObject(defaults)
      )

      fieldsCodec.decodeJson(
        defaultJson.deepMerge(cursor.value)
      )
    }

  given Codec.AsObject[DenseCatalogRules] =
    new Codec.AsObject[DenseCatalogRules]:
      private val decoder = decoderWithDefaults(DenseCatalogRules())

      override def apply(
          cursor: HCursor
      ): Decoder.Result[DenseCatalogRules] =
        decoder(cursor)

      override def encodeObject(
          rules: DenseCatalogRules
      ): JsonObject =
        fieldsCodec.encodeObject(rules)

