package services.simulation.dense

import io.circe.Json

/**
 * 上游 compileAdmissionRuntime 的静态准入口编译。
 *
 * 只收集输入方向且声明了 admissionRule 的端口，按端口顺序编号。
 * 累计限额、每分钟限额和窗口时长缺失时分别使用 -1 与默认 10 秒。
 * 边的目标准入口按目标端口精确映射，来源准入口按来源设备的最后一个准入口映射。
 */
private[dense] object DenseAdmissionCompiler:

  final case class Port(
      portId: String,
      deviceId: String,
      deviceIndex: Int,
      portGroupId: String,
      portDefinitionId: String,
      itemId: Option[String],
      itemIndex: Int,
      limit: Option[Int],
      perMinuteLimit: Option[Int],
      windowSeconds: Int,
      perWindowLimit: Int,
      directDeposit: Boolean,
      storageIndexes: Vector[Int]
  )

  final case class Compiled(
      ports: Vector[Port],
      rules: Vector[DenseAdmissionRule],
      transportRules: Vector[DenseTransportAdmissionRule],
      targets: Vector[Int],
      sources: Vector[Int]
  )

  private def optionalInt(rule: Json, field: String): Option[Int] =
    rule.asObject
      .flatMap(_(field))
      .flatMap(_.asNumber)
      .flatMap(_.toBigDecimal)
      .map(_.toBigInt.toInt)

  private def optionalString(rule: Json, field: String): Option[String] =
    rule.asObject.flatMap(_(field)).flatMap(_.asString)

  def compile(
      topology: DenseTopology,
      plan: DenseNativeTransportPlan
  ): Compiled =
    val rebuildingDepot = topology.devices.contains(DenseRebuildingDepot.DeviceId)

    val declared = topology.portOrder
      .flatMap(topology.ports.get)
      .filter { port =>
        port.direction == PortDirection.Input &&
          port.admissionRule.exists(rule => !rule.isNull)
      }

    val ports = declared.map { port =>
      val rule = port.admissionRule.getOrElse(Json.Null)
      val deviceIndex = plan.names.deviceIndexById(port.deviceId)
      val device = topology.devices(port.deviceId)

      val itemId = optionalString(rule, "itemId")
      val itemIndex = itemId.flatMap(plan.names.itemIndexById.get).getOrElse(-1)
      val limit = optionalInt(rule, "limit")
      val perMinuteLimit = optionalInt(rule, "perMinuteLimit")
      val windowSeconds = optionalInt(rule, "rateWindowSeconds").getOrElse(
        DenseAdmission.DefaultWindowSeconds
      )
      val perWindowLimit = perMinuteLimit match
        case None => DenseAdmission.Unlimited
        case Some(value) =>
          DenseAdmission.resolvePerWindowLimit(value, windowSeconds)

      val storageIndexes = plan
        .deviceNodeIndexes(deviceIndex)
        .flatMap(node => plan.nodes(node).slots)
        .map(plan.slots.slotStorage.apply)
        .distinct

      val directDeposit =
        rebuildingDepot &&
          device.definitionId == DenseRebuildingDepot.SupplyPortDefinitionId

      Port(
        portId = port.id,
        deviceId = port.deviceId,
        deviceIndex = deviceIndex,
        portGroupId = port.portGroupId,
        portDefinitionId = port.portDefinitionId,
        itemId = itemId,
        itemIndex = itemIndex,
        limit = limit,
        perMinuteLimit = perMinuteLimit,
        windowSeconds = windowSeconds,
        perWindowLimit = perWindowLimit,
        directDeposit = directDeposit,
        storageIndexes = storageIndexes
      )
    }

    val rules = ports.map { port =>
      DenseAdmissionRule(
        device = port.deviceIndex,
        item = port.itemIndex,
        limit = port.limit.getOrElse(DenseAdmission.Unlimited),
        perWindowLimit = port.perWindowLimit,
        windowSeconds = port.windowSeconds,
        directDeposit = port.directDeposit,
        storageIndexes = port.storageIndexes
      )
    }

    val transportRules = ports.map { port =>
      DenseTransportAdmissionRule(
        itemIndex = port.itemIndex,
        limit = port.limit.getOrElse(DenseAdmission.Unlimited),
        perWindowLimit = port.perWindowLimit,
        directDeposit = port.directDeposit,
        storageIndexes = port.storageIndexes
      )
    }

    val portIndexById = ports.zipWithIndex.map { case (port, index) =>
      port.portId -> index
    }.toMap

    val admissionIndexByDeviceId = ports.zipWithIndex.foldLeft(
      Map.empty[String, Int]
    ) { case (result, (port, index)) =>
      result.updated(port.deviceId, index)
    }

    val targets = plan.routing.edges.map { edge =>
      portIndexById.getOrElse(edge.targetPortId, -1)
    }

    val sources = plan.routing.edges.map { edge =>
      topology.ports
        .get(edge.sourcePortId)
        .flatMap(port => admissionIndexByDeviceId.get(port.deviceId))
        .getOrElse(-1)
    }

    Compiled(
      ports = ports,
      rules = rules,
      transportRules = transportRules,
      targets = targets,
      sources = sources
    )
