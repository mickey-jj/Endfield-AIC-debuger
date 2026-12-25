package services.simulation.dense

import cats.syntax.all.*
import io.circe.Json

/**
 * portIndexes 是 routing group 内的局部下标。
 * connected 仅由 transferEdges 中实际出现的端口决定。
 */
final case class DenseNativeRoutingGroup(
    key: String,
    nodeIndex: Int,
    direction: String,
    portIds: Vector[String],
    connected: Vector[Boolean],
    priorityGroup: Int
)

final case class DenseNativeRoutingLocation(
    groupIndex: Int,
    portIndex: Int
)

final case class DenseNativeAcceptRule(
    kind: Int,
    value: Int,
    excluded: Vector[Int]
)

/**
 * 已完成索引化的静态边。
 * priorityGroup 保留端口原声明，不提前推断竞争优先级。
 */
final case class DenseNativeEdgePlan(
    id: String,
    physicalConnectionId: String,
    physical: Int,
    sourceNode: Int,
    targetNode: Int,
    sourcePortId: String,
    targetPortId: String,
    source: DenseNativeRoutingLocation,
    target: DenseNativeRoutingLocation,
    sourcePriorityGroup: Int,
    targetPriorityGroup: Int,
    accept: DenseNativeAcceptRule
)

final case class DenseNativeRoutingLayout(
    groups: Vector[DenseNativeRoutingGroup],
    edges: Vector[DenseNativeEdgePlan],
    edgeIndexesByPhysical: Vector[Vector[Int]],
    edgeIndexesByOutputPortId: Map[String, Vector[Int]],
    edgeIndexesByInputPortId: Map[String, Vector[Int]]
):
  val groupPorts: Vector[Vector[Boolean]] =
    groups.map(_.connected)

  val routingCursorKeys: Vector[String] =
    groups.map(_.key)

  val routingGroupPortOffsets: Vector[Int] =
    groups.scanLeft(0)((offset, group) => offset + group.portIds.size)

  val routingGroupConnectedFlags: Vector[Boolean] =
    groupPorts.flatten

  val edgeSourceNodeIndexes: Vector[Int] =
    edges.map(_.sourceNode)

  val edgeTargetNodeIndexes: Vector[Int] =
    edges.map(_.targetNode)

  val edgeSourceRoutingGroupIndexes: Vector[Int] =
    edges.map(_.source.groupIndex)

  val edgeSourceRoutingPortIndexes: Vector[Int] =
    edges.map(_.source.portIndex)

  val edgeTargetRoutingGroupIndexes: Vector[Int] =
    edges.map(_.target.groupIndex)

  val edgeTargetRoutingPortIndexes: Vector[Int] =
    edges.map(_.target.portIndex)

  val edgeAcceptKinds: Vector[Int] =
    edges.map(_.accept.kind)

  val edgeAcceptValues: Vector[Int] =
    edges.map(_.accept.value)

  val edgeExcludedItemOffsets: Vector[Int] =
    DenseNativeChecks.offsets(edges.map(_.accept.excluded))

  val edgeExcludedItemIndexes: Vector[Int] =
    edges.flatMap(_.accept.excluded)

  val physicalEdgeOffsets: Vector[Int] =
    DenseNativeChecks.offsets(edgeIndexesByPhysical)

  val physicalEdgeIndexes: Vector[Int] =
    edgeIndexesByPhysical.flatten

private[dense] object DenseNativeRoutingCompiler:

  /**
   * 附带的 Scala CompiledSimulationPort 没有上游 port.order 字段。
   * 使用物理拓扑显式 portOrder 的位置作为稳定声明次序。
   * 若 portOrder 与固定版 port.order 的相对顺序不同，需要先补齐上游字段。
   */
  def compile(
      topology: DenseTopology,
      runtime: DenseRuntimeNodeTopology,
      nodeIndex: Map[String, Int],
      edgeIndex: Map[String, Int],
      physicalIndex: Map[String, Int],
      portIndex: Map[String, Int],
      itemIndex: Map[String, Int]
  ): Either[String, DenseNativeRoutingLayout] =
    val orderedEdges = runtime.edgeOrder.map(runtime.transferEdges.apply)
    val connected = orderedEdges.flatMap { edge =>
      Vector(edge.sourcePortId, edge.targetPortId)
    }.toSet

    for
      _ <- validatePhysicalConnections(topology, runtime, orderedEdges)
      groupsByNode <- runtime.nodeOrder.traverse { nodeId =>
        val node = runtime.nodes(nodeId)
        for
          inputs <- collectGroups(
            topology,
            node,
            nodeIndex(nodeId),
            "input",
            node.inputPortIds,
            portIndex,
            connected
          )
          outputs <- collectGroups(
            topology,
            node,
            nodeIndex(nodeId),
            "output",
            node.outputPortIds,
            portIndex,
            connected
          )
        yield inputs ++ outputs
      }
      groups = groupsByNode.flatten
      _ <- DenseNativeChecks.index(groups.map(_.key), "routing group")
      locations = groups.zipWithIndex.foldLeft(
        Map.empty[String, DenseNativeRoutingLocation]
      ) { case (result, (group, groupIndex)) =>
        group.portIds.zipWithIndex.foldLeft(result) {
          case (positions, (portId, localIndex)) =>
            positions.updated(
              portId,
              DenseNativeRoutingLocation(groupIndex, localIndex)
            )
        }
      }
      edges <- orderedEdges.traverse { edge =>
        compileEdge(
          topology,
          runtime,
          edge,
          nodeIndex,
          physicalIndex,
          itemIndex,
          locations
        )
      }
      byPhysical = DenseNativeChecks.reverse(
        edges.map(_.physical),
        runtime.physicalConnectionOrder.size
      )
      byOutput = edges.indices.toVector.groupMap(
        i => edges(i).sourcePortId
      )(identity)
      byInput = edges.indices.toVector.groupMap(
        i => edges(i).targetPortId
      )(identity)
      _ <- validateEdgeBindings(
        runtime.edgeIdsByPhysicalConnectionId,
        runtime.physicalConnectionOrder.zip(byPhysical).toMap,
        edgeIndex,
        runtime.physicalConnectionOrder.toSet,
        "physical connection"
      )
      _ <- validateEdgeBindings(
        runtime.edgeIdsByOutputPortId,
        byOutput,
        edgeIndex,
        topology.ports.keySet,
        "output port"
      )
      _ <- validateEdgeBindings(
        runtime.edgeIdsByInputPortId,
        byInput,
        edgeIndex,
        topology.ports.keySet,
        "input port"
      )
    yield DenseNativeRoutingLayout(
      groups = groups,
      edges = edges,
      edgeIndexesByPhysical = byPhysical,
      edgeIndexesByOutputPortId = byOutput,
      edgeIndexesByInputPortId = byInput
    )

  private def collectGroups(
      topology: DenseTopology,
      node: DenseCompiledNode,
      nodeIndex: Int,
      direction: String,
      portIds: Vector[String],
      portIndex: Map[String, Int],
      connected: Set[String]
  ): Either[String, Vector[DenseNativeRoutingGroup]] =
    for
      _ <- DenseNativeChecks.index(
        portIds,
        s"""$direction port of node "${node.id}""""
      )
      ports <- portIds.traverse { id =>
        for
          port <- topology.ports.get(id).toRight(
            s"""Node "${node.id}" references missing $direction port "$id"."""
          )
          _ <- DenseNativeChecks.ensure(
            port.deviceId == node.deviceId,
            s"""Port "$id" and node "${node.id}" belong to different devices."""
          )
          _ <- DenseNativeChecks.resolve(portIndex, id, "ordered port")
        yield port
      }
    yield
      ports.groupBy { port =>
        val transportKind = if port.isPipe then "pipe" else "belt"
        s"${node.deviceId}:node:${node.id}:$direction:$transportKind:kind-${port.kind}:priority-${port.priorityGroup}"
      }.toVector.map { case (key, members) =>
        val ordered = members.sortBy { port =>
          (port.roundRobinSeed, portIndex(port.id), port.id)
        }
        val ids = ordered.map(_.id)
        DenseNativeRoutingGroup(
          key = key,
          nodeIndex = nodeIndex,
          direction = direction,
          portIds = ids,
          connected = ids.map(connected.contains),
          priorityGroup = ordered.head.priorityGroup
        )
      }.sortBy { group =>
        (
          group.priorityGroup,
          portIndex(group.portIds.head),
          group.key
        )
      }

  private def compileEdge(
      topology: DenseTopology,
      runtime: DenseRuntimeNodeTopology,
      edge: DenseCompiledEdge,
      nodeIndex: Map[String, Int],
      physicalIndex: Map[String, Int],
      itemIndex: Map[String, Int],
      locations: Map[String, DenseNativeRoutingLocation]
  ): Either[String, DenseNativeEdgePlan] =
    for
      sourceNode <- DenseNativeChecks.resolve(
        nodeIndex,
        edge.sourceNodeId,
        s"""source node of edge "${edge.id}""""
      )
      targetNode <- DenseNativeChecks.resolve(
        nodeIndex,
        edge.targetNodeId,
        s"""target node of edge "${edge.id}""""
      )
      physical <- DenseNativeChecks.resolve(
        physicalIndex,
        edge.physicalConnectionId,
        s"""physical connection of edge "${edge.id}""""
      )
      sourcePort <- topology.ports.get(edge.sourcePortId).toRight(
        s"""Edge "${edge.id}" references missing source port "${edge.sourcePortId}"."""
      )
      targetPort <- topology.ports.get(edge.targetPortId).toRight(
        s"""Edge "${edge.id}" references missing target port "${edge.targetPortId}"."""
      )
      _ <- DenseNativeChecks.ensure(
        runtime.nodes(edge.sourceNodeId).outputPortIds.contains(edge.sourcePortId),
        s"""Edge "${edge.id}" source port is not bound to its source node."""
      )
      _ <- DenseNativeChecks.ensure(
        runtime.nodes(edge.targetNodeId).inputPortIds.contains(edge.targetPortId),
        s"""Edge "${edge.id}" target port is not bound to its target node."""
      )
      source <- locations.get(edge.sourcePortId).toRight(
        s"""Dense routing cannot resolve source port of edge "${edge.id}"."""
      )
      target <- locations.get(edge.targetPortId).toRight(
        s"""Dense routing cannot resolve target port of edge "${edge.id}"."""
      )
      accept <- decodeAcceptRule(edge.id, edge.acceptRule, itemIndex)
    yield DenseNativeEdgePlan(
      id = edge.id,
      physicalConnectionId = edge.physicalConnectionId,
      physical = physical,
      sourceNode = sourceNode,
      targetNode = targetNode,
      sourcePortId = edge.sourcePortId,
      targetPortId = edge.targetPortId,
      source = source,
      target = target,
      sourcePriorityGroup = sourcePort.priorityGroup,
      targetPriorityGroup = targetPort.priorityGroup,
      accept = accept
    )

  private def decodeAcceptRule(
      edgeId: String,
      json: Json,
      itemIndex: Map[String, Int]
  ): Either[String, DenseNativeAcceptRule] =
    val cursor = json.hcursor
    val base = cursor.downField("base")

    def resolveItem(id: String): Either[String, Int] =
      DenseNativeChecks.resolve(
        itemIndex,
        id,
        s"""accepted or excluded item of edge "$edgeId""""
      )

    for
      kind <- base.get[String]("kind").leftMap(error =>
        s"""Cannot decode acceptRule.base.kind of edge "$edgeId": ${error.getMessage}"""
      )
      encoded <- kind match
        case "none" =>
          Right((0, DenseNativeTransportLayout.IndexNone))
        case "domain" =>
          base.get[Int]("flags").leftMap(error =>
            s"""Cannot decode acceptRule.base.flags of edge "$edgeId": ${error.getMessage}"""
          ).map(flags => (1, flags))
        case "item" =>
          base.get[String]("itemId").leftMap(error =>
            s"""Cannot decode acceptRule.base.itemId of edge "$edgeId": ${error.getMessage}"""
          ).flatMap(resolveItem).map(index => (2, index))
        case other =>
          Left(s"""Edge "$edgeId" has unsupported accept kind "$other".""")
      excludedIds <- cursor.get[Vector[String]]("exclude").leftMap(error =>
        s"""Cannot decode acceptRule.exclude of edge "$edgeId": ${error.getMessage}"""
      )
      excluded <- excludedIds.traverse(resolveItem)
    yield DenseNativeAcceptRule(
      kind = encoded._1,
      value = encoded._2,
      excluded = excluded
    )

  private def validatePhysicalConnections(
      topology: DenseTopology,
      runtime: DenseRuntimeNodeTopology,
      edges: Vector[DenseCompiledEdge]
  ): Either[String, Unit] =
    val pairs = topology.connections.map { connection =>
      connection.sourcePortId -> connection.targetPortId
    }

    val declared = pairs.toSet
    val grouped = edges.groupBy(_.physicalConnectionId)

    for
      _ <- DenseNativeChecks.ensure(
        topology.connections.size == runtime.physicalConnectionOrder.size,
        "Physical connection count differs between topology and runtime."
      )
      _ <- runtime.physicalConnectionOrder.traverse_ { id =>
        val members = grouped.getOrElse(id, Vector.empty)
        val endpoints = members.map { edge =>
          edge.sourcePortId -> edge.targetPortId
        }.distinct

        for
          _ <- DenseNativeChecks.ensure(
            endpoints.size <= 1,
            s"""Physical connection "$id" contains inconsistent port endpoints."""
          )
          _ <- endpoints.traverse_ { pair =>
            DenseNativeChecks.ensure(
              declared.contains(pair),
              s"""Physical connection "$id" references an undeclared port pair."""
            )
          }
        yield ()
      }
      usedPairs = runtime.physicalConnectionOrder.flatMap { id =>
        grouped.getOrElse(id, Vector.empty).headOption.map { edge =>
          edge.sourcePortId -> edge.targetPortId
        }
      }
      availableCounts = pairs.groupMapReduce(identity)(_ => 1)(_ + _)
      _ <- usedPairs.groupMapReduce(identity)(_ => 1)(_ + _)
        .toVector.sortBy(_._1).traverse_ { case (pair, count) =>
          DenseNativeChecks.ensure(
            count <= availableCounts.getOrElse(pair, 0),
            s"""Port pair "${pair._1}" -> "${pair._2}" is assigned to too many physical connections."""
          )
        }
    yield ()

  private def validateEdgeBindings(
      provided: Map[String, Vector[String]],
      actual: Map[String, Vector[Int]],
      edgeIndex: Map[String, Int],
      allowedKeys: Set[String],
      label: String
  ): Either[String, Unit] =
    val keys = (actual.keySet ++ provided.keySet).toVector.sorted

    keys.traverse_ { id =>
      val ids = provided.getOrElse(id, Vector.empty)
      for
        _ <- DenseNativeChecks.ensure(
          allowedKeys.contains(id),
          s"""Edge binding references unknown $label "$id"."""
        )
        _ <- DenseNativeChecks.index(ids, s"""edge of $label "$id"""")
        indexes <- ids.traverse { edgeId =>
          DenseNativeChecks.resolve(
            edgeIndex,
            edgeId,
            s"""edge of $label "$id""""
          )
        }
        _ <- DenseNativeChecks.ensure(
          indexes == actual.getOrElse(id, Vector.empty),
          s"""Edge ordering or membership differs for $label "$id"."""
        )
      yield ()
    }

