package services.simulation.dense

import cats.syntax.all.*
import io.circe.Json

/** 稀疏状态机。只为声明了 state 通道的设备分配状态。 */
private[dense] object DenseCultivation:
  type Plots = Vector[DenseGrowthPlot]

  private def adjacent(a: CompiledSimulationDevice, b: CompiledSimulationDevice): Boolean =
    val dx = b.position.x - a.position.x
    val dy = b.position.y - a.position.y
    val x = a.footprint.rotated(a.rotation)
    val y = b.footprint.rotated(b.rotation)
    ((dx == x.width || dx == -y.width) && dy < x.height && dy > -y.height) ||
      ((dy == x.height || dy == -y.height) && dx < x.width && dx > -y.width)

  def compile(assembly: DenseNativeRunAssembly.Assembly, catalog: Json): Either[String, Plots] =
    val definitions = catalog.hcursor.downField("definitions").focus.flatMap(_.asArray)
      .getOrElse(Vector.empty).flatMap(d => d.hcursor.get[String]("id").toOption.map(_ -> d)).toMap
    assembly.recipe.channels.filter(_.startPolicy == DenseStartPolicy.State).traverse { channel =>
      val device = assembly.topology.devices(assembly.runtime.deviceOrder(channel.deviceIndex))
      for
        raw <- definitions.get(device.definitionId).toRight(s"缺少设备 ${device.definitionId}")
        definition <- raw.as[DenseGrowthDefinition].leftMap(_.getMessage)
        machine = definition.stateMachine
        _ <- Either.cond(machine.channelId == channel.channelId &&
          machine.states.flatMap(_.enterRecipeId).forall(id => channel.candidates.exists(_.recipeId == id)),
          (), s"状态机配方不完整 ${device.id}")
      yield DenseGrowthPlot(device, channel.index, definition)
    }.map { plots =>
      plots.map { plot =>
        val neighbors = plots.indices.filter { i =>
          val other = plots(i)
          plot.definition.cultivation.exists(c => other.definition.cultivation.exists(_.cropId == c.cropId)) &&
            adjacent(plot.device, other.device)
        }.toVector
        plot.copy(neighbors = neighbors)
      }
    }

  def withYield(input: DenseRecipeTickInput, plots: Plots): DenseRecipeTickInput =
    plots.foldLeft(input) { (current, plot) =>
      val channel = current.channels(plot.channel)
      val recipes = channel.candidates.map { r =>
        if !r.warehouseOutput then r
        else r.copy(warehouseOutputAmounts = Some(r.outputs.map(o =>
          math.round(o.amount * (1 + plot.bonus)).toInt)))
      }
      current.copy(channels = current.channels.updated(plot.channel, channel.copy(candidates = recipes)))
    }

  def settle(input: DenseRecipeTickInput, events: Vector[DenseRecipeEvent], plots: Plots,
      now: Double): Either[String, (DenseRecipeTickInput, Plots)] =
    if plots.isEmpty then Right((input, plots))
    else
      val completed = events.filter(_.kind == DenseRecipeEvent.Completed)
        .map(e => e.channelIndex -> e.recipeId).toMap
      plots.traverse(p => p.update(now, completed.get(p.channel))).map { changed =>
        val next = changed.map { p =>
          if !p.growing then p
          else p.copy(effective = p.neighbors.count(i =>
            changed(i).growing && (p.refined || changed(i).refined)))
        }
        val requests = next.foldLeft(input.signals.requestedRecipeIndexes) { (acc, p) =>
          val id = p.phase.flatMap(_.enterRecipeId)
          acc.updated(p.channel, input.channels(p.channel).candidates.indexWhere(r => id.contains(r.recipeId)))
        }
        val demand = input.environment.fold(input.signals.providerDemand) { env =>
          val conditions = next.flatMap { p =>
            env.conditionsByChannel(p.channel).lift(requests(p.channel)).toVector.flatten
          }.toSet
          env.coverageByProvider.map(_.count(conditions.contains))
        }
        val state = plots.zip(next).foldLeft(input.state) { case (acc, (old, p)) =>
          if old.phase == p.phase then acc
          else
            val reserved = acc.channelStates(p.channel).reservations.getOrElse(Vector.empty)
            val storage = reserved.filterNot(_.ignoreStock).foldLeft(acc.storage) { (slots, entry) =>
              val index = input.slotStorage(entry.slotIndex)
              val slot = slots(index)
              slots.updated(index, slot.copy(reserved = slot.reserved - entry.amount))
            }
            acc.copy(storage = storage,
              channelStates = acc.channelStates.updated(p.channel, DenseRecipeChannelState.idle()))
        }
        (input.copy(state = state,
          signals = input.signals.copy(requestedRecipeIndexes = requests, providerDemand = demand)), next)
      }
