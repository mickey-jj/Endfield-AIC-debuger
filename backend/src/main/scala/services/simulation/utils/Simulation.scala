package services.simulation.utils

import services.blueprint.objects.{FactoryLayout, Route, SourceSupply}
import services.registry.objects.{Catalog, FacilityRole, Medium, PortType}
import services.simulation.objects.*
import services.simulation.utils.Inventory.*

private[services] object Simulation:
  def prepare(layout: FactoryLayout, catalog: Catalog, options: RunOptions): RunNetwork =
    val facilities = catalog.facilities.map(facility => facility.id -> facility).toMap
    val recipes = catalog.recipes.filter(r => r.environment == 0 && !r.probabilityUnverified).groupBy(_.facility)
    val materials = catalog.items.map(item => item.id -> item).toMap
    val placement = layout.devices.zipWithIndex.map { case (device, index) =>
      device.id -> device.placementOrder.getOrElse(index.toLong)
    }.toMap
    val incoming = layout.routes.flatMap { route =>
      route.to.map(ref => (ref.device, ref.port) -> route)
    }.groupMap(_._1)(_._2)
    val outgoing = layout.routes.filter(_.to.nonEmpty).groupBy(route => (route.from.device, route.from.port))
    val prepared = layout.devices.sortBy(device => placement(device.id)).map { device =>
      val definition = facilities(device.definition)
      def connected(direction: PortType, routes: Map[(String, String), List[Route]]): List[Route] =
        definition.ports.filter(_.direction == direction).flatMap { port =>
          routes.getOrElse((device.id, port.id), Nil).filter(_.medium == port.medium)
        }
      val inputs = connected(PortType.Input, incoming)
      val outputs = connected(PortType.Output, outgoing)
      val supply = SourceSupply.resolve(device, definition, layout.resourceNodes, materials)
      val role = SourceSupply.effectiveRole(device, definition, supply)
      val processor = Set(FacilityRole.Machine, FacilityRole.Reactor, FacilityRole.ExpandedReactor)(role)
      val candidates = if processor then recipes.getOrElse(device.definition, Nil)
        .filter(r => device.recipeGroup.forall(_ == r.group)) else Nil
      val modes = candidates.map(_.group).distinct.flatMap(group => catalog.machineModes.flatMap(_.get(group)))
      val priority = modes.flatMap(_.order).zipWithIndex.toMap
      val selected = candidates.sortBy(r => priority.getOrElse(r.id, Int.MaxValue))
      val runtimeDevice = if definition.id == "gas_pump_1" || role == FacilityRole.Machine then
        device.copy(portItems = Map.empty) else device
      RunDevice(runtimeDevice, definition.copy(role = role), selected,
        SourceSupply.capacity(device, definition).getOrElse(0), inputs, outputs, supply,
        selected.map(recipe => recipe.id -> recipe.inputs.map(quantities)).toMap,
        selected.map(recipe => recipe.id -> quantities(recipe.outputs)).toMap,
        modes)
    }
    val roles = prepared.map(node => node.device.id -> node.definition.role).toMap
    val devices = prepared.map { node =>
      if node.device.portPriorities.isDefined then node
      else node.copy(defaultPortPriorities = defaultPriorities(node, roles, placement))
    }
    val byId = devices.map(node => node.device.id -> node).toMap
    val routes = layout.routes
    val (depotTargets, otherTargets) = devices.filter(_.inputs.nonEmpty)
      .partition(_.definition.role == FacilityRole.DepotIn)
    val (depotSources, others) = devices.filter(_.outputs.nonEmpty)
      .partition(_.definition.role == FacilityRole.DepotOut)
    val arrivals = otherTargets.flatMap(_.inputs)
    RunNetwork(devices, byId, routes, materials, options, options.changes.groupBy(_.atMs),
      devices.filter(_.recipes.nonEmpty), devices.filter(_.supply.nonEmpty),
      devices.filter(_.definition.role == FacilityRole.Merger),
      arrivals ++ depotTargets.flatMap(_.inputs), arrivals ++ depotTargets.reverse.flatMap(_.inputs),
      others ++ depotSources, others ++ depotSources.reverse)

  private def defaultPriorities(
      node: RunDevice, roles: Map[String, FacilityRole], placement: Map[String, Long]
  ): Map[String, Int] =
    val role = node.definition.role
    def splitterInput(medium: Medium): Boolean = role match
      case FacilityRole.Merger => true
      case FacilityRole.Storage => medium == Medium.Belt
      case FacilityRole.DepotIn => medium != Medium.Belt
      case _ => false
    def mergerOutput(medium: Medium): Boolean = role match
      case FacilityRole.Storage => medium == Medium.Belt
      case FacilityRole.DepotOut => medium != Medium.Belt
      case _ => false

    val upstream = node.inputs.filter(route => route.cells.isEmpty && splitterInput(route.medium))
      .groupBy(_.medium)
    val inputs = upstream.iterator.flatMap { case (medium, connections) =>
      val splitters = connections.filter(route => roles.get(route.from.device).contains(FacilityRole.Splitter))
        .flatMap(_.to.map(_.port)).toSet
      if splitters.isEmpty then List.empty[(String, Int)]
      else
        val last = connections.reduceLeft { (latest, route) =>
          if placement(route.from.device) > placement(latest.from.device) then route else latest
        }
        val priority = if roles.get(last.from.device).contains(FacilityRole.Splitter) then 9 else 1
        node.definition.ports.filter(port => port.direction == PortType.Input && port.medium == medium)
          .map(port => port.id -> (if splitters.contains(port.id) then priority else 10 - priority))
    }.toMap
    val outputs = node.outputs.collect {
      case route if route.cells.isEmpty && mergerOutput(route.medium) &&
        route.to.exists(ref => roles.get(ref.device).contains(FacilityRole.Merger)) =>
        route.from.port -> 9
    }.toMap
    inputs ++ outputs

  def initialState(layout: FactoryLayout, network: RunNetwork): RunState =
    val slots = network.devices.map { node =>
      val device = node.device
      val initialStatus = if device.enabled then MachineState.Idle else MachineState.Disabled
      val inputs = device.inputStock.filter(_._2 > 0)
      val outputs = device.outputStock.filter(_._2 > 0)
      val storage = SourceSupply.storagePhase(node.definition).nonEmpty
      val cursor = network.options.portCursor.getOrElse(0)
      val portCursors = (node.inputGroups ++ node.outputGroups).map(group => group.key -> cursor).toMap
      device.id -> Slot(if storage then Map.empty else inputs, if storage then total(outputs, inputs) else outputs,
        Map.empty, Map.empty, initialStatus, powered = !device.powerOff, active = !device.activationRequired,
        cursor = cursor, outputCursor = cursor, portCursors = portCursors)
    }.toMap
    RunState(slots, Map.empty, Map.empty, Map.empty, layout.warehouses)

  def stepTick(network: RunNetwork, before: RunState, now: Long, order: PhaseOrder): RunState =
    val elapsed = if now == 0 then before else
      SourceProduction.progress(network, BatchProcessing.progress(network, before))
    def applyConditions(state: RunState): RunState =
      network.changesAt.getOrElse(now, Nil).foldLeft(state) { (result, change) =>
        val slot = result.slots(change.device)
        val updated = slot.copy(powered = change.powered.getOrElse(slot.powered), active = change.active.getOrElse(slot.active))
        result.copy(slots = result.slots.updated(change.device, updated))
      }
    order match
      case PhaseOrder.CommitFirst =>
        val ready = if now == 0 then applyConditions(elapsed) else elapsed
        val completed = BatchProcessing.run(network, ready, now)
        Transport.run(network, applyConditions(completed), now, oppositeWarehouseOrder = true)
      case _ =>
        val flow = Transport.run(network, applyConditions(elapsed), now, oppositeWarehouseOrder = false)
        BatchProcessing.run(network, flow, now)

  def record(state: RunState, now: Long): RunState =
    state.copy(samples = sample(state, now) :: state.samples)

  def timersExpired(state: RunState, since: Long): Boolean =
    state.enteredAt.valuesIterator.forall(_ <= since - 2000) &&
      state.slots.valuesIterator.forall(_.nextGateAt <= since) &&
      state.packets.valuesIterator.forall(_.headOption.forall(_.readyAt <= since))

  def finalizeTrace(network: RunNetwork, end: RunState, order: PhaseOrder): Trace =
    val finalTime = network.options.seconds * 1000L
    val events = EventLog.retained(end.events)
    Trace(order, finalTime, end.samples.reverse,
      network.devices.map { node =>
        val slot = end.slots(node.device.id)
        DeviceSnapshot(node.device.id, slot.status, slot.inputs, slot.outputs, slot.channels,
          slot.batches.view.mapValues(_.progressMs).toMap, node.capacity)
      },
      network.routes.map { route =>
        LineSnapshot(route.id, count(end.movements, route.id), end.packets.get(route.id).fold(0)(_.size),
          60000 / Transport.period(route.medium), end.packets.get(route.id).toList.flatMap(_.map(_.item)),
          end.packets.get(route.id).flatMap(_.headOption).exists(_.readyAt <= finalTime))
      },
      events, end.warehouses, end.events.count, end.events.count > events.size,
      RunPolicy.sampleIntervalMs(network.options.seconds))

  def run(layout: FactoryLayout, network: RunNetwork, order: PhaseOrder): Trace =
    val initial = initialState(layout, network)
    val end = RunPolicy.advance(network.options.seconds, network.changesAt.keysIterator.maxOption.getOrElse(0L), initial)(
      (before, now) => stepTick(network, before, now, order), record, timersExpired)
    finalizeTrace(network, end, order)

  def theoretical(network: RunNetwork, trace: Trace): List[TheoreticalRate] =
    val enabled = network.devices.filter(_.device.enabled)
    val observed = trace.samples.reverseIterator.flatMap(_.progressMs).toList.groupMap(_._1)(_._2)
    val production = enabled.flatMap { node =>
      val latest = observed.get(node.device.id).flatMap(_.headOption)
      node.recipes.filter(recipe => latest.exists(_.contains(recipe.id)))
    }.flatMap { recipe =>
      val produced = recipe.outputs.map(quantity => (quantity.item, quantity.count * 60000.0 / recipe.durationMs, 0.0))
      val consumed = if recipe.inputs.size == 1 then
        recipe.inputs.flatten.map(quantity => (quantity.item, 0.0, quantity.count * 60000.0 / recipe.durationMs))
      else Nil
      produced ++ consumed
    }
    val sources = enabled.filterNot(node => node.definition.role == FacilityRole.DepotOut ||
      (node.definition.role == FacilityRole.Storage && node.device.store.nonEmpty)).flatMap(_.supply).flatMap { source =>
      source.items.map(item => (item, source.ratePerMin.toDouble / source.items.size, 0.0))
    }
    val terms = production ++ sources
    terms.groupBy(_._1).toList.sortBy(_._1).map { case (item, entries) =>
      TheoreticalRate(item, entries.map(_._2).sum, entries.map(_._3).sum)
    }

  private def sample(state: RunState, now: Long): FlowSample =
    val buffers = state.slots.valuesIterator.flatMap(slot => List(slot.inputs, slot.outputs))
    val stored = (buffers ++ state.warehouses.valuesIterator.map(_.stock))
      .foldLeft(Map.empty[String, Long])(accumulateAll)
    val inventory = state.packets.valuesIterator.flatten.foldLeft(stored)((stock, packet) => accumulate(stock, packet.item, 1L))
    FlowSample(now, state.produced, state.consumed, state.delivered, inventory, state.removed,
      state.slots.collect { case (id, slot) if slot.batches.nonEmpty =>
        id -> slot.batches.view.mapValues(_.progressMs).toMap
      },
      state.slots.view.mapValues(_.status).toMap,
      state.packets.view.mapValues(_.iterator.map(_.item).toList).toMap,
      state.packets.iterator.collect { case (id, packets) if packets.headOption.exists(_.readyAt <= now) => id }.toList.sorted,
      state.slots.collect { case (id, slot) if slot.inputs.nonEmpty => id -> slot.inputs },
      state.slots.collect { case (id, slot) if slot.outputs.nonEmpty => id -> slot.outputs })
