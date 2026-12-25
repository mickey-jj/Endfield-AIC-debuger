package services.simulation.dense

import cats.syntax.all.*

/**
 * 对已物化的 DenseTransportInput 执行纯函数索引校验。
 *
 * 校验使用实际根储藏索引，不要求根索引连续。
 * 共享容量组允许重叠，slotCapacityGroups 采用参考实现的后写覆盖规则。
 * 仓库映射为物品到槽位视图，输入竞争向量保存边索引。
 */
object DenseNativeTransportValidation:

  def validate(
      input: DenseTransportInput,
      names: DenseNativeTransportNames
  ): Either[String, Unit] =
    val slotCount = names.slotIds.size
    val nodeCount = names.nodeIds.size
    val itemCount = names.itemIds.size
    val groupCount = names.routingCursorKeys.size
    val physicalCount = names.physicalConnectionIds.size
    val capacityCount = names.capacityGroupIds.size

    for
      _ <- validateNames(names)
      _ <- length("warehouseSlots", input.warehouseSlots.size, itemCount)
      _ <- input.warehouseSlots.zipWithIndex.traverse_ { case (slot, item) =>
        optionalIndex(slot, slotCount, "Warehouse slot").flatMap { _ =>
          DenseNativeChecks.ensure(
            slot == -1 || input.slotLocks.lift(slot).contains(item),
            s"Warehouse lock mismatch for item $item"
          )
        }
      }
      _ <- DenseNativeChecks.ensure(
        input.tick >= 0,
        s"Negative transport tick ${input.tick}."
      )
      _ <- length("edges", input.edges.size, names.edgeIds.size)
      _ <- length("nodes", input.nodes.size, nodeCount)
      _ <- length("storage", input.storage.size, slotCount)
      _ <- length("slotStorage", input.slotStorage.size, slotCount)
      _ <- length("slotLocks", input.slotLocks.size, slotCount)
      _ <- length("slotDomains", input.slotDomains.size, slotCount)
      _ <- length("itemDomains", input.itemDomains.size, itemCount)
      _ <- length(
        "slotCapacityGroups",
        input.slotCapacityGroups.size,
        slotCount
      )
      _ <- length(
        "capacityGroupStorage",
        input.capacityGroupStorage.size,
        capacityCount
      )
      _ <- length(
        "capacityGroupLimits",
        input.capacityGroupLimits.size,
        capacityCount
      )
      _ <- length("groupPorts", input.groupPorts.size, groupCount)
      _ <- length("cursors", input.cursors.size, groupCount)
      _ <- length(
        "storageComponent",
        input.storageComponent.size,
        slotCount
      )
      _ <- length(
        "componentItems",
        input.componentItems.size,
        input.components.size
      )
      _ <- length(
        "slotIgnoreStock",
        input.slotIgnoreStock.size,
        slotCount
      )
      _ <- input.slotCapacities.traverse_ { values =>
        for
          _ <- length("slotCapacities", values.size, slotCount)
          _ <- values.zipWithIndex.traverse_ { case (value, i) =>
            DenseNativeChecks.ensure(
              value >= 0L,
              s"""Slot "${names.slotIds(i)}" has negative capacity $value."""
            )
          }
        yield ()
      }
      _ <- DenseNativeChecks.partition(
        input.nodes.flatMap(_.slots),
        names.slotIds,
        "node slot"
      )
      _ <- input.itemDomains.zipWithIndex.traverse_ { case (flags, i) =>
        DenseNativeChecks.ensure(
          flags >= 0 && flags <= 255,
          s"""Item "${names.itemIds(i)}" has invalid domain flags $flags."""
        )
      }
      _ <- input.slotStorage.indices.toVector.traverse_ { i =>
        val root = input.slotStorage(i)
        val state = input.storage(i)
        val label = s"""slot "${names.slotIds(i)}""""

        for
          _ <- inRange(root, slotCount, s"Storage root of $label")
          _ <- DenseNativeChecks.ensure(
            input.slotStorage(root) == root,
            s"Storage root $root of $label is not flattened."
          )
          _ <- optionalIndex(
            input.slotLocks(i),
            itemCount,
            s"Lock of $label"
          )
          _ <- optionalIndex(
            state.item,
            itemCount,
            s"Stored item of $label"
          )
          _ <- DenseNativeChecks.ensure(
            state.count >= 0 && state.reserved >= 0,
            s"Negative count or reservation in $label."
          )
          _ <- DenseNativeChecks.ensure(
            state.count == 0 || state.item != -1,
            s"Positive count without an item in $label."
          )
          _ <- optionalIndex(
            input.slotCapacityGroups(i),
            capacityCount,
            s"Capacity group of $label"
          )
          _ <- optionalIndex(
            input.storageComponent(i),
            input.components.size,
            s"Transport component of $label"
          )
          _ <- DenseNativeChecks.ensure(
            root == i || input.slotCapacityGroups(i) == -1,
            s"Non-root $label directly owns a capacity group."
          )
        yield ()
      }
      _ <- validateCapacityGroups(input, names)
      _ <- validateComponents(input, names)
      _ <- input.groupPorts.indices.toVector.traverse_ { i =>
        val ports = input.groupPorts(i)
        val cursor = input.cursors(i)
        for
          _ <- DenseNativeChecks.ensure(
            ports.nonEmpty,
            s"""Routing group "${names.routingCursorKeys(i)}" is empty."""
          )
          _ <- inRange(
            cursor,
            ports.size,
            s"""Cursor of routing group "${names.routingCursorKeys(i)}""""
          )
        yield ()
      }
      _ <- input.edges.zipWithIndex.traverse_ { case (edge, i) =>
        val label = s"""edge "${names.edgeIds(i)}""""

        for
          _ <- DenseNativeChecks.ensure(
            edge.id == names.edgeIds(i),
            s"Incorrect ordering for $label."
          )
          _ <- inRange(edge.sourceNode, nodeCount, s"Source node of $label")
          _ <- inRange(edge.targetNode, nodeCount, s"Target node of $label")
          _ <- inRange(edge.physical, physicalCount, s"Physical index of $label")
          _ <- validatePort(
            input,
            edge.sourceGroup,
            edge.sourcePort,
            s"Source of $label"
          )
          _ <- validatePort(
            input,
            edge.targetGroup,
            edge.targetPort,
            s"Target of $label"
          )
          _ <- DenseNativeChecks.ensure(
            edge.period > 0,
            s"Non-positive period ${edge.period} for $label."
          )
          _ <- edge.inputCompetitors.traverse_ { indexes =>
            indexes.traverse_ { index =>
              inRange(index, input.edges.size, "Input competitor").flatMap { _ =>
                val other = input.edges(index)
                DenseNativeChecks.ensure(
                  input.groupPorts.indices.contains(other.targetGroup) && other.priority <= edge.priority,
                  s"Invalid input competitor $index for $label"
                )
              }
            }
          }
          _ <- edge.higherPhysical.traverse_ { index =>
            for
              _ <- inRange(
                index,
                physicalCount,
                s"Higher-priority physical index of $label"
              )
              _ <- DenseNativeChecks.ensure(
                index != edge.physical,
                s"Self-referencing higherPhysical in $label."
              )
            yield ()
          }
          _ <- DenseNativeChecks.ensure(
            edge.higherPhysical.distinct.size == edge.higherPhysical.size,
            s"Duplicate higherPhysical indexes in $label."
          )
          _ <- edge.acceptKind match
            case 0 =>
              DenseNativeChecks.ensure(
                edge.acceptValue == -1,
                s"Accept kind none requires value -1 in $label."
              )
            case 1 =>
              Right(())
            case 2 =>
              inRange(
                edge.acceptValue,
                itemCount,
                s"Accepted item of $label"
              )
            case other =>
              Left(s"Unsupported acceptKind $other in $label.")
          _ <- edge.excluded.traverse_ { item =>
            inRange(item, itemCount, s"Excluded item of $label")
          }
        yield ()
      }
    yield ()

  private def validateNames(
      names: DenseNativeTransportNames
  ): Either[String, Unit] =
    for
      _ <- DenseNativeChecks.index(names.deviceIds, "device")
      _ <- DenseNativeChecks.index(names.nodeIds, "node")
      _ <- DenseNativeChecks.index(names.slotIds, "slot")
      _ <- DenseNativeChecks.index(names.edgeIds, "edge")
      _ <- DenseNativeChecks.index(names.itemIds, "item")
      _ <- DenseNativeChecks.index(
        names.physicalConnectionIds,
        "physical connection"
      )
      _ <- DenseNativeChecks.index(
        names.routingCursorKeys,
        "routing cursor"
      )
      _ <- DenseNativeChecks.index(
        names.capacityGroupIds,
        "capacity group"
      )
      _ <- DenseNativeChecks.ensure(
        names.itemIds == names.itemIds.sorted,
        "Dense item dictionary is not in stable ID order."
      )
    yield ()

  private def validateCapacityGroups(
      input: DenseTransportInput,
      names: DenseNativeTransportNames
  ): Either[String, Unit] =
    val indexes = input.capacityGroupStorage.indices.toVector

    for
      _ <- indexes.traverse_ { group =>
        val members = input.capacityGroupStorage(group)
        val id = names.capacityGroupIds(group)

        for
          _ <- DenseNativeChecks.ensure(
            members.nonEmpty,
            s"""Capacity group "$id" contains no storage roots."""
          )
          _ <- DenseNativeChecks.ensure(
            members == members.distinct.sorted,
            s"""Capacity group "$id" is not sorted and unique."""
          )
          _ <- DenseNativeChecks.ensure(
            input.capacityGroupLimits(group) >= 0,
            s"""Capacity group "$id" has a negative limit."""
          )
          _ <- members.traverse_ { member =>
            for
              _ <- inRange(
                member,
                input.storage.size,
                s"""Member of capacity group "$id""""
              )
              _ <- DenseNativeChecks.ensure(
                input.slotStorage(member) == member,
                s"""Capacity group "$id" contains non-root storage $member."""
              )
            yield ()
          }
        yield ()
      }
      expected = indexes.foldLeft(
        Vector.fill(input.storage.size)(-1)
      ) { (current, group) =>
        input.capacityGroupStorage(group).foldLeft(current) {
          (values, member) => values.updated(member, group)
        }
      }
      _ <- DenseNativeChecks.ensure(
        expected == input.slotCapacityGroups,
        "slotCapacityGroups disagrees with the ordered capacity groups."
      )
    yield ()

  private def validateComponents(
      input: DenseTransportInput,
      names: DenseNativeTransportNames
  ): Either[String, Unit] =
    for
      _ <- input.components.indices.toVector.traverse_ { component =>
        for
          _ <- optionalIndex(
            input.componentItems(component),
            names.itemIds.size,
            s"Item of transport component $component"
          )
          _ <- input.components(component).traverse_ { member =>
            for
              _ <- inRange(
                member,
                input.storage.size,
                s"Member of transport component $component"
              )
              _ <- DenseNativeChecks.ensure(
                input.slotStorage(member) == member,
                s"Transport component $component contains non-root storage $member."
              )
              _ <- DenseNativeChecks.ensure(
                input.storageComponent(member) == component,
                s"Storage $member disagrees with transport component $component."
              )
            yield ()
          }
        yield ()
      }
      _ <- input.storageComponent.zipWithIndex.traverse_ {
        case (component, member) =>
          if component == -1 then Right(())
          else
            DenseNativeChecks.ensure(
              input.components(component).contains(member),
              s"Transport component $component does not contain storage $member."
            )
      }
    yield ()

  private def validatePort(
      input: DenseTransportInput,
      group: Int,
      port: Int,
      label: String
  ): Either[String, Unit] =
    for
      _ <- inRange(group, input.groupPorts.size, s"$label routing group")
      _ <- inRange(port, input.groupPorts(group).size, s"$label routing port")
      _ <- DenseNativeChecks.ensure(
        input.groupPorts(group)(port),
        s"$label references a disconnected routing port."
      )
    yield ()

  private def length(
      field: String,
      actual: Int,
      expected: Int
  ): Either[String, Unit] =
    DenseNativeChecks.ensure(
      actual == expected,
      s"$field has length $actual, expected $expected."
    )

  private def inRange(
      index: Int,
      size: Int,
      label: String
  ): Either[String, Unit] =
    DenseNativeChecks.ensure(
      index >= 0 && index < size,
      s"$label has index $index outside [0, $size)."
    )

  private def optionalIndex(
      index: Int,
      size: Int,
      label: String
  ): Either[String, Unit] =
    if index == -1 then Right(())
    else inRange(index, size, label)