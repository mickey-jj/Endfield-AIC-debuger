package services.simulation.dense

/**
 * 物理连接至传输边的纯函数展开。
 *
 * 展开顺序严格保持：
 *
 *   physical connection
 *     source bound node
 *       target bound node
 *
 * 同一物理连接的所有传输边共享 physicalConnectionId。
 * 不按设备对、端口对、槽位别名或 canonicalSlotId 合并边。
 */
private[dense] object DenseTransferEdgeCompiler:

  final case class Result(
      edges: Vector[DenseCompiledEdge],
      diagnostics: Vector[DenseRuntimeNodeDiagnostic]
  )

  private val emptyResult =
    Result(
      edges = Vector.empty,
      diagnostics = Vector.empty
    )

  def compile(
      topology: DenseTopology,
      boundNodeIdsByPortId: Map[String, Vector[String]],
      catalog: DenseAcceptRules.Catalog
  ): Result =
    val rulesByPortId =
      topology.portOrder
        .flatMap(topology.ports.get)
        .map { port =>
          port.id -> DenseAcceptRules.decode(port.acceptRule)
        }
        .toMap

    val expansions =
      topology.connections.map { connection =>
        compileConnection(
          topology = topology,
          connection = connection,
          boundNodeIdsByPortId = boundNodeIdsByPortId,
          rulesByPortId = rulesByPortId,
          catalog = catalog
        )
      }

    Result(
      edges = expansions.flatMap(_.edges),
      diagnostics = expansions.flatMap(_.diagnostics)
    )

  private def compileConnection(
      topology: DenseTopology,
      connection: CompiledSimulationPhysicalConnection,
      boundNodeIdsByPortId: Map[String, Vector[String]],
      rulesByPortId: Map[String, Either[String, DenseAcceptRules.Rule]],
      catalog: DenseAcceptRules.Catalog
  ): Result =
    val endpoints =
      for
        sourcePort <- topology.ports.get(connection.sourcePortId)
        targetPort <- topology.ports.get(connection.targetPortId)
      yield (sourcePort, targetPort)

    endpoints match
      case None =>
        emptyResult

      case Some((sourcePort, targetPort)) =>
        val sourceNodeIds =
          boundNodeIdsByPortId.getOrElse(sourcePort.id, Vector.empty)

        val targetNodeIds =
          boundNodeIdsByPortId.getOrElse(targetPort.id, Vector.empty)

        if sourceNodeIds.isEmpty || targetNodeIds.isEmpty then
          emptyResult
        else
          val intersection =
            for
              sourceRule <- rulesByPortId.getOrElse(
                sourcePort.id,
                Left(s"""Missing accept rule for port "${sourcePort.id}".""")
              )
              targetRule <- rulesByPortId.getOrElse(
                targetPort.id,
                Left(s"""Missing accept rule for port "${targetPort.id}".""")
              )
            yield catalog.intersectForTransfer(sourceRule, targetRule)

          intersection match
            case Left(reason) =>
              Result(
                edges = Vector.empty,
                diagnostics = Vector(
                  DenseRuntimeNodeDiagnostic(
                    severity = "error",
                    code = "invalid-port-accept-rule",
                    message =
                      s"""Connection "${connection.id}" has an invalid accept rule. $reason""",
                    physicalConnectionId = Some(connection.id),
                    sourceNodeId = None,
                    targetNodeId = None
                  )
                )
              )

            case Right(None) =>
              val diagnostics =
                for
                  sourceNodeId <- sourceNodeIds
                  targetNodeId <- targetNodeIds
                yield DenseRuntimeNodeDiagnostic(
                  severity = "info",
                  code = "empty-edge-accept-rule",
                  message =
                    s"""Connection "${connection.id}" has no accepted item domain overlap.""",
                  physicalConnectionId = Some(connection.id),
                  sourceNodeId = Some(sourceNodeId),
                  targetNodeId = Some(targetNodeId)
                )

              Result(
                edges = Vector.empty,
                diagnostics = diagnostics
              )

            case Right(Some(rule)) =>
              // 两端口的静态规则与所选节点无关，同一连接只需求交一次。
              val acceptRule = rule.toJson

              val edges =
                for
                  sourceNodeId <- sourceNodeIds
                  targetNodeId <- targetNodeIds
                yield DenseCompiledEdge(
                  id = DenseRuntimeIds.edge(
                    sourceNodeId,
                    targetNodeId,
                    connection.id
                  ),
                  physicalConnectionId = connection.id,
                  sourcePortId = sourcePort.id,
                  targetPortId = targetPort.id,
                  sourceNodeId = sourceNodeId,
                  targetNodeId = targetNodeId,
                  acceptRule = acceptRule
                )

              Result(
                edges = edges,
                diagnostics = Vector.empty
              )
