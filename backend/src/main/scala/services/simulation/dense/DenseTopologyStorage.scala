package services.simulation.dense

import scala.annotation.tailrec
import scala.collection.immutable.VectorMap

private[dense] object DenseTopologyStorage:
  final case class GroupPlan(
      groups: Vector[StorageSlotGroupDefinition],
      syntheticIds: Set[String],
      bindings: Map[(String, PortDirection), Vector[String]]
  )

  final case class ResolvedSlots(
      slots: Vector[CompiledStorageSlot],
      aliases: Map[String, String],
      links: Vector[CompiledSlotLink]
  )

  /**
   * 无显式绑定的端口组按方向补入 synthetic-input 或 synthetic-output。
   * 同一方向同时存在管道和非管道时，分别建立两个组。
   */
  def plan(definition: EntityDefinition): Either[String, GroupPlan] =
    val explicit = definition.portStorageBindings
      .groupMap(_.portGroupId)(_.storageSlotGroupId)
      .map { case (group, storage) => group -> storage.distinct }

    val unbound = definition.portGroups.flatMap { group =>
      if explicit.contains(group.id) then Vector.empty
      else
        group.direction.expanded.map { direction =>
          (group, direction)
        }
    }

    val media = unbound.groupMap(_._2)(_._1.isPipe)
      .map { case (direction, values) => direction -> values.toSet }

    def syntheticId(direction: PortDirection, isPipe: Boolean): String =
      val base = s"synthetic-${direction.wireName}"
      if media.get(direction).exists(_.size > 1) then
        if isPipe then s"$base-pipe" else s"$base-belt"
      else base

    val syntheticKeys = unbound
      .map { case (group, direction) => (direction, group.isPipe) }
      .distinct

    val syntheticGroups = syntheticKeys.map { case (direction, isPipe) =>
      val kind = unbound.collect {
        case (group, current)
            if current == direction && group.isPipe == isPipe =>
          group.kind
      }.foldLeft(0)(_ | _)

      StorageSlotGroupDefinition(
        id = syntheticId(direction, isPipe),
        kind = kind,
        splitLinkType = "share-all",
        slots = Vector.empty
      )
    }

    val bindings = definition.portGroups.flatMap { group =>
      group.direction.expanded.map { direction =>
        val ids = explicit.getOrElse(
          group.id,
          Vector(syntheticId(direction, group.isPipe))
        )

        (group.id, direction) -> ids
      }
    }

    val groups = definition.storageSlotGroups ++ syntheticGroups

    DenseValidation.unique(
      groups.map(_.id),
      s"定义 ${definition.id} 的实际及合成存储组"
    ).map { _ =>
      GroupPlan(
        groups,
        syntheticGroups.map(_.id).toSet,
        VectorMap.from(bindings)
      )
    }

  def compileSlots(
      deviceId: String,
      plan: GroupPlan
  ): Vector[CompiledStorageSlot] =
    plan.groups.flatMap { group =>
      group.slots.map(slot => (group, slot))
    }.zipWithIndex.map { case ((group, slot), index) =>
      val id = DenseIds.slot(deviceId, group.id, slot.id)

      CompiledStorageSlot(
        id = id,
        deviceId = deviceId,
        storageSlotGroupId = DenseIds.storageGroup(deviceId, group.id),
        storageSlotGroupDefinitionId = group.id,
        slotDefinitionId = slot.id,
        declarationOrder = index,
        definition = slot,
        canonicalSlotId = id
      )
    }

  def compileGroups(
      deviceId: String,
      plan: GroupPlan,
      ports: Vector[CompiledSimulationPort]
  ): Vector[CompiledStorageSlotGroup] =
    plan.groups.map { group =>
      val id = DenseIds.storageGroup(deviceId, group.id)
      val bound = ports.filter(_.storageSlotGroupIds.contains(id))

      CompiledStorageSlotGroup(
        id = id,
        deviceId = deviceId,
        definitionId = group.id,
        kind = group.kind,
        splitLinkType = group.splitLinkType,
        slotIds = group.slots.map { slot =>
          DenseIds.slot(deviceId, group.id, slot.id)
        },
        inputPortIds = bound
          .filter(_.direction == PortDirection.Input)
          .map(_.id),
        outputPortIds = bound
          .filter(_.direction == PortDirection.Output)
          .map(_.id),
        synthetic = plan.syntheticIds.contains(group.id)
      )
    }

  /**
   * 所有链接类型均须校验两个端点。
   * 仓库端点与普通设备端点共用同一个已声明槽位索引。
   */
  private def validateEndpoint(
      endpoint: SlotEndpoint,
      slots: Map[String, CompiledStorageSlot],
      index: Int,
      role: String
  ): Either[String, String] =
    val id = endpoint.compiledId

    for
      slot <- slots.get(id).toRight(
        s"slotLinks[$index] 的${role}槽位不存在 $id"
      )
      _ <- Either.cond(
        slot.deviceId == endpoint.entityId &&
          slot.storageSlotGroupDefinitionId == endpoint.storageSlotGroupId &&
          slot.storageSlotGroupId == DenseIds.storageGroup(
            endpoint.entityId,
            endpoint.storageSlotGroupId
          ) &&
          slot.slotDefinitionId == endpoint.slotId,
        (),
        s"slotLinks[$index] 的${role}端点与已声明槽位不一致 $id"
      )
    yield id

  private def resolveLinks(
      links: Vector[SlotLinkDefinition],
      slots: Map[String, CompiledStorageSlot],
      rules: DenseCatalogRules
  ): Either[String, Vector[CompiledSlotLink]] =
    DenseValidation.traverse(links.zipWithIndex) { case (link, index) =>
      for
        source <- validateEndpoint(
          link.source,
          slots,
          index,
          "来源"
        )
        target <- validateEndpoint(
          link.target,
          slots,
          index,
          "目标"
        )
      yield CompiledSlotLink(
        sourceSlotId = source,
        targetSlotId = target,
        isAlias = rules.isAlias(link),
        definition = link
      )
    }

  /**
   * share-all 的方向为 source -> target。
   *
   * 使用显式不可变遍历栈执行有向图的后序遍历。
   * 已解析的终点可供后续路径复用。
   *
   * 同一来源的多条路径必须汇合到唯一终点。
   * 自环、有向环及指向不同终点的分支均返回 Left。
   *
   * share-cap 不进入别名图，原始链接仍按声明顺序完整保留。
   */
  private def aliasesFor(
      slotOrder: Vector[String],
      links: Vector[CompiledSlotLink]
  ): Either[String, Map[String, String]] =
    val outgoing = links
      .filter(_.isAlias)
      .groupMap(_.sourceSlotId)(_.targetSlotId)
      .map { case (source, targets) =>
        source -> targets.distinct
      }

    final case class Visit(
        id: String,
        finishing: Boolean
    )

    @tailrec
    def visit(
        pending: Vector[Visit],
        active: Set[String],
        resolved: Map[String, String]
    ): Either[String, Map[String, String]] =
      pending.lastOption match
        case None =>
          Right(resolved)

        case Some(frame) if resolved.contains(frame.id) =>
          visit(
            pending.dropRight(1),
            active,
            resolved
          )

        case Some(Visit(id, true)) =>
          val targets = outgoing.getOrElse(id, Vector.empty[String])
          val roots = targets.flatMap(target => resolved.get(target))

          if roots.size != targets.size then
            Left(s"槽位 $id 的别名目标未完整解析")
          else
            roots.distinct match
              case Vector(root) =>
                visit(
                  pending.dropRight(1),
                  active - id,
                  resolved.updated(id, root)
                )

              case Vector() =>
                visit(
                  pending.dropRight(1),
                  active - id,
                  resolved.updated(id, id)
                )

              case conflicting =>
                Left(
                  s"槽位 $id 的 share-all 链接存在多个终点 " +
                    conflicting.mkString(", ")
                )

        case Some(Visit(id, false)) if active.contains(id) =>
          Left(s"share-all 链接存在有向环，涉及槽位 $id")

        case Some(Visit(id, false)) =>
          val remaining = pending.dropRight(1)
          val targets = outgoing.getOrElse(id, Vector.empty[String])

          if targets.isEmpty then
            visit(
              remaining,
              active,
              resolved.updated(id, id)
            )
          else
            val children = targets.reverse.map { target =>
              Visit(target, finishing = false)
            }

            visit(
              (remaining :+ Visit(id, finishing = true)) ++ children,
              active + id,
              resolved
            )

    val initial = slotOrder.reverse.map { id =>
      Visit(id, finishing = false)
    }

    for
      resolved <- visit(
        initial,
        Set.empty[String],
        Map.empty[String, String]
      )
      ordered <- DenseValidation.traverse(slotOrder) { id =>
        resolved.get(id)
          .toRight(s"槽位 $id 缺少别名解析结果")
          .map(root => id -> root)
      }
    yield VectorMap.from(ordered)

  def resolve(
      slots: Vector[CompiledStorageSlot],
      links: Vector[SlotLinkDefinition],
      rules: DenseCatalogRules
  ): Either[String, ResolvedSlots] =
    val order = slots.map(_.id)

    for
      slotIndex <- DenseValidation.indexById(
        slots,
        "编译槽位"
      )(_.id)

      compiledLinks <- resolveLinks(
        links,
        slotIndex,
        rules
      )

      aliases <- aliasesFor(order, compiledLinks)

      updated <- DenseValidation.traverse(slots) { slot =>
        aliases.get(slot.id)
          .toRight(s"槽位 ${slot.id} 缺少规范槽位")
          .map { canonical =>
            slot.copy(canonicalSlotId = canonical)
          }
      }
    yield ResolvedSlots(
      slots = updated,
      aliases = aliases,
      links = compiledLinks
    )
