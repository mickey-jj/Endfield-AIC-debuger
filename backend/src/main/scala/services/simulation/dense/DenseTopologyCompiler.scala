package services.simulation.dense

import io.circe.Json
import io.circe.parser
import io.circe.syntax.*

/**
 * schemaVersion 7 初始物理拓扑编译入口。
 *
 * MIT 上游固定提交 46b0491749740b232f9bc352a1990c6135a6c1b1。
 *
 * 输入仅包含原始蓝图、静态实体定义和静态 Registry 规则。
 * 普通虚拟仓库的槽位来自 virtualWarehouseItems。
 * 武陵重建仓的基地准入来自 wulingRebuildingBaseIds。
 * 通用物流设备的定义集合由 generalLogisticsDefinitionIds 提供。
 *
 * 本阶段不执行配方、库存流转、仿真 tick、吞吐计算或求解图压缩。
 *
 * 编译过程为纯函数，文件读取及写入由外层 Cats Effect IO 负责。
 */
object DenseTopologyCompiler:
  def decodeBlueprint(text: String): Either[String, BlueprintDocument] =
    parser.parse(text)
      .left.map(error => s"蓝图 JSON 解析失败，${error.getMessage}")
      .flatMap(json => decodeBlueprint(json))

  def decodeBlueprint(json: Json): Either[String, BlueprintDocument] =
    DenseBlueprintFormat.decodeBlueprint(json)
      .flatMap { document =>
        DenseValidation.validateDocument(document).map(_ => document)
      }

  def encodeBlueprint(document: BlueprintDocument): Either[String, Json] =
    DenseValidation.validateDocument(document)
      .map(_ => document.normalized.asJson)

  def encodeBlueprintString(
      document: BlueprintDocument
  ): Either[String, String] =
    encodeBlueprint(document).map(_.noSpaces)

  /**
   * 保留原有仅提取实体定义的接口。
   * 完整拓扑编译使用 decodeCatalogInput，以保留静态规则。
   */
  def decodeCatalog(
      text: String
  ): Either[String, Vector[EntityDefinition]] =
    decodeCatalogInput(text).map(_.definitions)

  def decodeCatalog(
      json: Json
  ): Either[String, Vector[EntityDefinition]] =
    decodeCatalogInput(json).map(_.definitions)

  def decodeCatalogInput(
      text: String
  ): Either[String, DenseCatalogInput] =
    decodeCatalogInput(text, DenseCatalogRules())

  def decodeCatalogInput(
      text: String,
      defaults: DenseCatalogRules
  ): Either[String, DenseCatalogInput] =
    parser.parse(text.stripPrefix("\uFEFF"))
      .left.map(error => s"目录 JSON 解析失败，${error.getMessage}")
      .flatMap(json => decodeCatalogInput(json, defaults))

  def decodeCatalogInput(
      json: Json
  ): Either[String, DenseCatalogInput] =
    decodeCatalogInput(json, DenseCatalogRules())

  def decodeCatalogInput(
      json: Json,
      defaults: DenseCatalogRules
  ): Either[String, DenseCatalogInput] =
    for
      catalog <- DenseCatalogInput.decoderWithDefaults(defaults)
        .decodeJson(json)
        .left.map(error => s"静态目录解码失败，${error.getMessage}")

      _ <- DenseValidation.unique(
        catalog.definitions.map(_.id),
        "静态实体目录"
      )

      _ <- DenseVirtualWarehouse.validateItems(
        catalog.rules.virtualWarehouseItems
      )
    yield catalog

  def compileText(
      blueprintText: String,
      catalogText: String,
      rules: DenseCatalogRules = DenseCatalogRules()
  ): Either[String, DenseTopology] =
    for
      document <- decodeBlueprint(blueprintText)
      catalog <- decodeCatalogInput(catalogText, rules)
      topology <- compile(document, catalog)
    yield topology

  def compileJson(
      blueprint: Json,
      catalog: Json,
      rules: DenseCatalogRules = DenseCatalogRules()
  ): Either[String, DenseTopology] =
    for
      document <- decodeBlueprint(blueprint)
      input <- decodeCatalogInput(catalog, rules)
      topology <- compile(document, input)
    yield topology

  def compileToJson(
      blueprint: Json,
      catalog: Json,
      rules: DenseCatalogRules = DenseCatalogRules()
  ): Either[String, Json] =
    compileJson(blueprint, catalog, rules).map(_.asJson)

  def compile(
      document: BlueprintDocument,
      catalog: DenseCatalogInput
  ): Either[String, DenseTopology] =
    compile(
      document,
      catalog.definitions,
      catalog.rules
    )

  def compile(
      document: BlueprintDocument,
      catalog: Vector[EntityDefinition],
      rules: DenseCatalogRules = DenseCatalogRules()
  ): Either[String, DenseTopology] =
    val blueprint = document.normalized

    val rebuildingEnabled = rules.isWulingRebuildingBase(blueprint.baseId)

    for
      _ <- DenseValidation.validateDocument(blueprint)

      definitions <- DenseValidation.indexById(
        catalog,
        "静态实体目录"
      )(_.id)

      _ <- Either.cond(
        rules.virtualWarehouseItems.isEmpty ||
          !blueprint.entities.contains(DenseVirtualWarehouse.DeviceId),
        (),
        s"蓝图实体 ID ${DenseVirtualWarehouse.DeviceId} 与虚拟仓库冲突"
      )

      _ <- Either.cond(
        !rebuildingEnabled ||
          !blueprint.entityOrder.exists { entityId =>
            DenseIds.device(entityId) == DenseRebuildingDepot.DeviceId
          },
        (),
        s"蓝图设备 ID ${DenseRebuildingDepot.DeviceId} 与武陵重建仓冲突"
      )

      warehouse <- DenseVirtualWarehouse.compile(
        rules.virtualWarehouseItems
      )

      rebuildingDepot = Option.when(rebuildingEnabled)(
        DenseRebuildingDepot.compile()
      )

      placed <- DenseValidation.traverse(blueprint.entityOrder.zipWithIndex) {
        case (entityId, order) =>
          for
            entity <- blueprint.entities.get(entityId)
              .toRight(s"找不到实体 $entityId")

            definition <- definitions.get(entity.definitionId)
              .toRight(s"实体 $entityId 引用了未知定义 ${entity.definitionId}")

            compiled <- DensePlacement.compile(
              entityId,
              order,
              entity,
              definition,
              rules,
              rebuildingDepot
            )
          yield compiled
      }

      initialPorts = placed.flatMap(_.ports)

      _ <- DenseValidation.unique(
        initialPorts.map(_.id),
        "物理端口"
      )

      connections = DenseGeometry.physicalConnections(
        initialPorts,
        rules.generalLogisticsDefinitionIds.map { definitionIds =>
          placed.collect {
            case placement
                if definitionIds.contains(placement.device.definitionId) =>
              placement.device.id
          }.toSet
        }
      )

      _ <- DenseValidation.unique(
        connections.map(_.id),
        "物理连接"
      )

      prioritized = DensePortPriorities.applyDefaults(
        placed,
        connections,
        rules
      )

      devices = prioritized.map(_.device)
      physicalGroups = prioritized.flatMap(_.storageGroups)
      physicalSlots = prioritized.flatMap(_.slots)

      rebuildingGroups = rebuildingDepot.toVector.flatMap(_.groups)
      rebuildingSlots = rebuildingDepot.toVector.flatMap(_.slots)

      groups = physicalGroups ++ warehouse.groups ++ rebuildingGroups
      slots = physicalSlots ++ warehouse.slots ++ rebuildingSlots

      ports = prioritized.flatMap(_.ports)
      transportCells = prioritized.flatMap(_.transportCells)

      rebuildingLinks <- DenseRebuildingDepot.linksFor(
        prioritized,
        rebuildingDepot
      )

      resolved <- DenseTopologyStorage.resolve(
        slots,
        blueprint.slotLinks ++ rebuildingLinks,
        rules
      )

      deviceIndex <- DenseValidation.indexById(
        devices,
        "设备"
      )(_.id)

      groupIndex <- DenseValidation.indexById(
        groups,
        "存储组"
      )(_.id)

      slotIndex <- DenseValidation.indexById(
        resolved.slots,
        "槽位"
      )(_.id)

      portIndex <- DenseValidation.indexById(
        ports,
        "端口"
      )(_.id)

      _ <- DenseValidation.unique(
        transportCells.map(_.id),
        "运输格"
      )

      occupancy = DenseGeometry.occupancy(devices)

      topology = DenseTopology(
        schemaVersion = BlueprintDocument.SchemaVersion,
        blueprintId = blueprint.blueprintId,
        baseId = blueprint.baseId,
        deviceOrder = devices.map(_.id),
        devices = deviceIndex,
        storageSlotGroupOrder = groups.map(_.id),
        storageSlotGroups = groupIndex,
        slotOrder = resolved.slots.map(_.id),
        slots = slotIndex,
        slotAliases = resolved.aliases,
        slotLinks = resolved.links,
        occupancy = occupancy,
        transportCells = transportCells,
        portOrder = ports.map(_.id),
        ports = portIndex,
        connections = connections
      )

      _ <- validateCompiled(
        topology,
        warehouse,
        rebuildingDepot
      )

      _ <- DenseRebuildingDepot.validateResolved(
        topology,
        rebuildingDepot
      )
    yield topology

  /**
   * 检查本次编译产生的引用、槽位终点及几何关系。
   *
   * 普通虚拟仓库与武陵重建仓均无对应的物理设备。
   * 虚拟存储组必须与本次编译生成的声明完全一致。
   */
  private def validateCompiled(
      topology: DenseTopology,
      warehouse: DenseVirtualWarehouse.Inventory,
      rebuildingDepot: Option[DenseRebuildingDepot.Inventory]
  ): Either[String, Unit] =
    val virtualGroups = (
      warehouse.groups ++ rebuildingDepot.toVector.flatMap(_.groups)
    ).map(group => group.id -> group).toMap

    val groupSlotIds = topology.storageSlotGroups.map {
      case (id, group) =>
        id -> group.slotIds.toSet
    }

    for
      _ <- DenseValidation.traverse(topology.deviceOrder) { id =>
        for
          device <- topology.devices.get(id).toRight(s"设备索引缺失 $id")

          _ <- Either.cond(
            device.portIds.forall(portId =>
              topology.ports.get(portId).exists(_.deviceId == id)
            ),
            (),
            s"设备 $id 的端口归属不一致"
          )

          _ <- Either.cond(
            device.storageSlotGroupIds.forall(groupId =>
              topology.storageSlotGroups.get(groupId)
                .exists(_.deviceId == id)
            ),
            (),
            s"设备 $id 的存储组归属不一致"
          )
        yield ()
      }

      _ <- DenseValidation.traverse(topology.storageSlotGroupOrder) { id =>
        for
          group <- topology.storageSlotGroups.get(id)
            .toRight(s"存储组索引缺失 $id")

          validOwner = virtualGroups.get(id) match
            case Some(expected) =>
              group == expected &&
                group.synthetic &&
                group.inputPortIds.isEmpty &&
                group.outputPortIds.isEmpty

            case None =>
              topology.devices.get(group.deviceId).exists { device =>
                device.storageSlotGroupIds.contains(id)
              }

          _ <- Either.cond(
            validOwner,
            (),
            s"存储组 $id 的设备归属不一致"
          )

          _ <- Either.cond(
            group.slotIds.forall { slotId =>
              topology.slots.get(slotId).exists { slot =>
                slot.storageSlotGroupId == id &&
                  slot.deviceId == group.deviceId
              }
            },
            (),
            s"存储组 $id 的槽位归属不一致"
          )
        yield ()
      }

      _ <- DenseValidation.traverse(topology.slotOrder) { id =>
        for
          slot <- topology.slots.get(id)
            .toRight(s"槽位索引缺失 $id")

          representative <- topology.slotAliases.get(id)
            .toRight(s"槽位 $id 缺少别名记录")

          _ <- Either.cond(
            representative == slot.canonicalSlotId &&
              topology.slots.contains(representative) &&
              topology.slotAliases.get(representative)
                .contains(representative),
            (),
            s"槽位 $id 的规范引用不一致"
          )

          _ <- Either.cond(
            groupSlotIds.get(slot.storageSlotGroupId)
              .exists(_.contains(id)),
            (),
            s"槽位 $id 缺少所属存储组"
          )
        yield ()
      }

      _ <- DenseValidation.traverse(topology.slotLinks.zipWithIndex) {
        case (link, index) =>
          for
            source <- topology.slots.get(link.sourceSlotId)
              .toRight(
                s"slotLinks[$index] 的来源槽位不存在 ${link.sourceSlotId}"
              )

            target <- topology.slots.get(link.targetSlotId)
              .toRight(
                s"slotLinks[$index] 的目标槽位不存在 ${link.targetSlotId}"
              )

            _ <- Either.cond(
              !link.isAlias ||
                source.canonicalSlotId == target.canonicalSlotId,
              (),
              s"slotLinks[$index] 的有向别名终点不一致"
            )
          yield ()
      }

      _ <- DenseValidation.traverse(topology.portOrder) { id =>
        for
          port <- topology.ports.get(id).toRight(s"端口索引缺失 $id")

          _ <- Either.cond(
            port.direction != PortDirection.Bidirectional &&
              port.neighborCell == port.cell.adjacent(port.edge),
            (),
            s"端口 $id 的方向或相邻格不一致"
          )

          _ <- Either.cond(
            topology.deviceAt(port.cell).contains(port.deviceId),
            (),
            s"端口 $id 不在所属设备的占地内"
          )

          _ <- Either.cond(
            port.storageSlotGroupIds.forall { groupId =>
              topology.storageSlotGroups.get(groupId).exists { group =>
                group.deviceId == port.deviceId &&
                  (port.direction match
                    case PortDirection.Input =>
                      group.inputPortIds.contains(id)
                    case PortDirection.Output =>
                      group.outputPortIds.contains(id)
                    case PortDirection.Bidirectional =>
                      false)
              }
            },
            (),
            s"端口 $id 的存储绑定不一致"
          )
        yield ()
      }

      _ <- DenseValidation.traverse(topology.connections) { connection =>
        for
          source <- topology.ports.get(connection.sourcePortId)
            .toRight(s"连接 ${connection.id} 的来源端口不存在")

          target <- topology.ports.get(connection.targetPortId)
            .toRight(s"连接 ${connection.id} 的目标端口不存在")

          _ <- Either.cond(
            DenseGeometry.canConnect(source, target) &&
              connection.sourceDeviceId == source.deviceId &&
              connection.targetDeviceId == target.deviceId &&
              connection.sourceCell == source.cell &&
              connection.targetCell == target.cell &&
              connection.isPipe == source.isPipe &&
              connection.direction == source.flowEdge,
            (),
            s"连接 ${connection.id} 的几何或介质不一致"
          )
        yield ()
      }
    yield ()
