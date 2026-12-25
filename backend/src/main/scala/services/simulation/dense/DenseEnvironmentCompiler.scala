package services.simulation.dense

import cats.syntax.all.*

/** 固定版 IndustrialPlanner (MIT) environment/index.ts。
  * 条件按接收设备与物品去重，提供者按最终候选顺序编号。
  */
private[dense] object DenseEnvironmentCompiler:
  import DenseRecipeStatic.*

  private type Condition = (Int, String)

  private def covers(rect: LocalRect, receiver: CompiledSimulationDevice, contains: Boolean): Boolean =
    val x = receiver.position.x
    val y = receiver.position.y
    val right = x + receiver.footprint.width
    val bottom = y + receiver.footprint.height
    if contains then
      rect.x <= x && rect.y <= y &&
        rect.x + rect.width >= right && rect.y + rect.height >= bottom
    else
      rect.x < right && x < rect.x + rect.width &&
        rect.y < bottom && y < rect.y + rect.height

  // 物理拓扑里的 footprint 已经旋转。局部范围相对旋转后的左上角平移。
  private def world(device: CompiledSimulationDevice, r: LocalRect): LocalRect =
    val w = device.footprint.width
    val h = device.footprint.height
    val rotated = device.rotation match
      case GridRotation.R0 => r
      case GridRotation.R90 => LocalRect(w - r.y - r.height, r.x, r.height, r.width)
      case GridRotation.R180 => LocalRect(w - r.x - r.width, h - r.y - r.height, r.width, r.height)
      case GridRotation.R270 => LocalRect(r.y, h - r.x - r.width, r.height, r.width)
    rotated.copy(x = rotated.x + device.position.x, y = rotated.y + device.position.y)

  def bind(
      topology: DenseTopology,
      registry: Registry,
      channels: Vector[DenseRecipeChannel]
  ): Result[(Vector[DenseRecipeChannel], DenseRecipeEnvironment)] =
    val devices = topology.deviceOrder.map(topology.devices.apply)
    val conditions = channels.map { channel =>
      channel.candidates.map { program =>
        registry.recipesById.get(program.recipeId)
          .flatMap(_.requiredEnvironmentAnyOf).getOrElse(Vector.empty)
          .map(item => channel.deviceIndex -> item)
      }
    }
    val keys: Vector[Condition] = conditions.flatten.flatten.distinct
    val index = keys.zipWithIndex.toMap
    val rows = conditions.map(_.map(_.map(index.apply)))
    val outputs = channels.flatMap { channel =>
      channel.candidates.zipWithIndex.flatMap { case (program, candidate) =>
        registry.recipesById.get(program.recipeId).flatMap(_.environmentOutput)
          .map(output => ((channel.index, candidate), devices(channel.deviceIndex), output))
      }
    }
    val providerIndex = outputs.map(_._1).zipWithIndex.toMap
    val bound = channels.map { channel =>
      channel.copy(candidates = channel.candidates.zipWithIndex.map { case (program, i) =>
        program.copy(environmentProviderIndex = providerIndex.getOrElse((channel.index, i), -1))
      })
    }
    for
      coverage <- outputs.traverse { case (_, device, output) =>
        val ranges = registry.entities.get(device.definitionId).flatMap(_.ranges).getOrElse(Vector.empty)
        for
          range <- ranges.find(_.id == output.rangeId).toRight(DenseRecipeCompileError(
            DenseRecipeCompileError.UnresolvedReference, device.id, "缺少环境范围 " + output.rangeId
          ))
          _ <- check(
            Set("contains", "intersects")(range.coverage) &&
              range.localRect.width > 0 && range.localRect.height > 0,
            DenseRecipeCompileError.InvalidDefinition, device.id, "无效环境范围 " + range.id
          )
          rect = world(device, range.localRect)
        yield keys.zipWithIndex.collect {
          case ((receiver, item), condition)
              if item == output.itemId && covers(rect, devices(receiver), range.coverage == "contains") =>
            condition
        }
      }
      environment = DenseRecipeEnvironment(rows, coverage)
      _ <- environment.compile(bound).leftMap(message =>
        DenseRecipeCompileError(DenseRecipeCompileError.InvalidLayout, "environment", message)
      )
    yield (bound, environment)

  /** 投影覆盖的是传送带格，不能把管道、分流器或虚拟库存纳入转换区域。 */
  def projections(
      topology: DenseTopology,
      registry: Registry,
      channels: Vector[DenseRecipeChannel],
      slots: DenseRecipeCompilerSlots
  ): Result[Vector[DenseRangeProjection]] =
    val belts = topology.transportCells.filterNot(_.isPipe).map(_.deviceId).distinct
      .map(topology.devices.apply).sortBy(d => (d.position.y, d.position.x, d.id))
    val projected = channels.filter(_.projectionChannel)
    projected.traverse { channel =>
      val device = topology.devices(topology.deviceOrder(channel.deviceIndex))
      val entity = registry.entities(device.definitionId)
      val rangeIds = entity.recipeChannels.getOrElse(Vector.empty)
        .find(_.id == channel.channelId).flatMap(_.projectionRangeIds).getOrElse(Vector.empty)
      val ranges = entity.ranges.getOrElse(Vector.empty)
      channel.candidates.zipWithIndex.traverse { case (candidate, i) =>
        for
          source <- registry.recipesById.get(candidate.recipeId).flatMap(_.periodicRangeConversion)
            .toRight(DenseRecipeCompileError(DenseRecipeCompileError.InvalidDefinition,
              candidate.recipeId, "缺少周期转换定义"))
          projections <- rangeIds.traverse { id =>
            for
              range <- ranges.find(_.id == id).toRight(DenseRecipeCompileError(
                DenseRecipeCompileError.UnresolvedReference, device.id, "缺少投影范围 " + id
              ))
              rect = world(device, range.localRect)
              cells <- belts.filter(belt => covers(rect, belt, false)).traverse { belt =>
                val views = slots.runtime.nodeIdsByDeviceId.getOrElse(belt.id, Vector.empty)
                  .flatMap(node => slots.runtime.nodes(node).slotIds)
                val roots = views.map(id => slots.slotStorageIndexes(slots.slotIndexById(id))).distinct
                val single = views.forall { id =>
                  val slot = slots.runtime.slots(id)
                  slot.capacityOverride.map(_.toLong).orElse(
                    slot.compiledSlotId.flatMap(topology.slots.get).map(_.definition.capacity)
                  ).contains(1L)
                }
                check(single && roots.nonEmpty, DenseRecipeCompileError.InvalidLayout,
                  belt.id, "投影需要单件传送带槽位").as(roots)
              }
            yield DenseRangeProjection(channel.index, i, source.programId, source.side,
              GridPoint(rect.x, rect.y), GridRectSize(rect.width, rect.height), cells)
          }
        yield projections
      }.map(_.flatten)
    }.map(_.flatten)
