package services.simulation.utils

import scala.collection.immutable.Queue
import services.blueprint.objects.{Route, SourceSupply}
import services.registry.objects.{FacilityRole, Medium, PortType}
import services.simulation.objects.*
import services.simulation.utils.Inventory.*

private[simulation] object Transport:
  def period(medium: Medium): Int = if medium == Medium.Belt then 2000 else 500

  def run(network: RunNetwork, state: RunState, now: Long, oppositeWarehouseOrder: Boolean): RunState =
    val routes = if oppositeWarehouseOrder then network.reverseArrivals else network.arrivals
    val emitters = if oppositeWarehouseOrder then network.reverseEmitters else network.emitters
    val arrivals = if state.packets.isEmpty then state else
      routes.iterator.filter(route => front(state, route, now).nonEmpty)
        .flatMap(_.to.map(_.device)).distinct.foldLeft(state) { (before, id) =>
          val node = network.byId(id)
          if node.definition.role == FacilityRole.Merger || !BatchProcessing.canRun(node, before.slots(id)) then before
          else arbitrate(network, before, node, node.inputGroups, now, single = false) { (current, route) =>
            deliver(network, current, route, now)
          }.getOrElse(before)
        }
    val mergers = if arrivals.packets.isEmpty then arrivals else
      network.mergers.foldLeft(arrivals)((before, node) => merge(network, before, node, now))
    emitters.foldLeft(mergers)((before, node) => emit(network, before, node, now))

  private def arbitrate(
      network: RunNetwork, state: RunState, node: RunDevice, groups: List[PortGroup], now: Long, single: Boolean
  )(attempt: (RunState, Route) => Option[RunState]): Option[RunState] =
    val id = node.device.id
    val initial = state.slots(id)
    def move(before: RunState, group: PortGroup, wires: List[Route]): Option[RunState] =
      val busy = group.direction == PortType.Output && wires.exists(route => before.enteredAt.get(route.id).contains(now))
      if busy then None
      else first(wires)(route => attempt(before, route))
    def processGroup(before: RunState, group: PortGroup): Option[RunState] =
      val size = group.ports.size
      if size == 0 then None
      else
        val start = Math.floorMod(
          initial.portCursors.getOrElse(group.key, network.options.portCursor.getOrElse(0)), size)
        val ordered = rotate(group.ports.zipWithIndex, start)
        val (result, cursor) = ordered.foldLeft((Option.empty[RunState], start)) {
          case ((previous, current), (wires, index)) =>
            if single && previous.nonEmpty then (previous, current)
            else
              move(previous.getOrElse(before), group, wires) match
                case Some(next) =>
                  val advanced = if index == current then (current + 1) % size else current
                  (Some(next), advanced)
                case None => (previous, current)
        }
        result.map { next =>
          val slot = next.slots(id)
          val cursors = slot.portCursors.updated(group.key, cursor)
          next.copy(slots = next.slots.updated(id, slot.copy(portCursors = cursors)))
        }
    if single then
      first(groups)(group => processGroup(state, group))
    else
      groups.foldLeft(Option.empty[RunState]) { (result, group) =>
        processGroup(result.getOrElse(state), group).orElse(result)
      }

  private def deliver(network: RunNetwork, state: RunState, route: Route, now: Long): Option[RunState] =
    for
      ref <- route.to
      packet <- front(state, route, now)
      node = network.byId(ref.device)
      if BatchProcessing.canRun(node, state.slots(ref.device))
      if node.device.portItems.get(ref.port).forall(_ == packet.item)
      next <- accept(network, state, node, ref.port, packet.item, now)
    yield withdraw(next, route)

  private def accept(
      network: RunNetwork, state: RunState, node: RunDevice, port: String, item: String, now: Long
  ): Option[RunState] =
    val id = node.device.id
    val slot = state.slots(id)
    def store(next: Slot): RunState = state.copy(slots = state.slots.updated(id, next))
    def forward(matches: Route => Boolean): Option[RunState] =
      val groups = node.outputGroups.filter(group => network.items(item).medium.contains(group.medium))
      arbitrate(network, state, node, groups, now, single = true) { (before, out) =>
        if matches(out) then launch(network, before, out, item, now) else None
      }
    node.definition.role match
      case FacilityRole.Sink if slot.inputs.valuesIterator.sum < node.capacity =>
        Some(store(slot.copy(inputs = change(slot.inputs, item, 1)))
          .copy(delivered = accumulate(state.delivered, item, 1L)))
      case FacilityRole.DepotIn =>
        for
          key <- node.device.store
          warehouse <- state.warehouses.get(key)
          if count(warehouse.stock, item) < warehouse.capacityByItem
        yield state.copy(warehouses = state.warehouses.updated(key, warehouse.copy(stock = change(warehouse.stock, item, 1))),
          delivered = accumulate(state.delivered, item, 1L))
      case FacilityRole.Machine | FacilityRole.Reactor | FacilityRole.ExpandedReactor =>
        val stock = if node.shared then total(slot.inputs, slot.outputs) else slot.inputs
        Option.when(node.acceptedItems(item) && count(stock, item) < node.capacity &&
          node.fits(stock, Map(item -> 1), network, input = true))(
          store(slot.copy(inputs = change(slot.inputs, item, 1))))
      case FacilityRole.Storage | FacilityRole.Tank =>
        val role = node.definition.role
        val warehouse = Option.when(role == FacilityRole.Storage)(node.device.store).flatten
        val delivered = if node.outputs.isEmpty || SourceSupply.isCore(node.definition) then
          accumulate(state.delivered, item, 1L) else state.delivered
        if !SourceSupply.storagePhase(node.definition).contains(network.items(item).phase) then None
        else warehouse match
          case Some(key) =>
            for
              target <- state.warehouses.get(key)
              if count(target.stock, item) < target.capacityByItem
            yield state.copy(warehouses = state.warehouses.updated(key, target.copy(stock = change(target.stock, item, 1))),
              delivered = delivered)
          case None =>
            Option.when(slot.outputs.valuesIterator.sum < node.capacity &&
              (role != FacilityRole.Tank || slot.outputs.keySet.forall(_ == item)))(
              store(slot.copy(outputs = change(slot.outputs, item, 1))).copy(delivered = delivered))
      case FacilityRole.Splitter | FacilityRole.Merger =>
        forward(_ => true)
      case FacilityRole.Bridge =>
        for
          entry <- node.definition.ports.find(_.id == port)
          face = (entry.side.ordinal + 2) % 4
          out <- node.definition.ports.find(p => p.side.ordinal == face &&
            p.medium == entry.medium && p.direction == PortType.Output)
          next <- forward(_.from.port == out.id)
        yield next
      case FacilityRole.Gate =>
        if !gateAllows(node, slot, item, now) then None
        else
          val groups = node.outputGroups.filter(group => network.items(item).medium.contains(group.medium))
          arbitrate(network, state, node, groups, now, single = true) { (before, out) =>
            launch(network, before, out, item, now).map { next =>
              val current = next.slots(id)
              val delay = node.device.gate.flatMap(_.observedPeriodMs).getOrElse(period(out.medium))
              next.copy(slots = next.slots.updated(id,
                current.copy(passed = current.passed + 1, nextGateAt = now + delay)))
            }
          }
      case _ => None

  private def gateAllows(node: RunDevice, slot: Slot, item: String, now: Long): Boolean =
    now >= slot.nextGateAt && node.device.gate.forall(gate =>
      gate.allowedItem.forall(_ == item) && gate.quota.forall(slot.passed < _))

  private def merge(network: RunNetwork, state: RunState, node: RunDevice, now: Long): RunState =
    val slot = state.slots(node.device.id)
    if !BatchProcessing.canRun(node, slot) then state
    else arbitrate(network, state, node, node.inputGroups, now, single = true) { (before, route) =>
      deliver(network, before, route, now)
    }.getOrElse(state)

  private def emit(network: RunNetwork, state: RunState, node: RunDevice, now: Long): RunState =
    val id = node.device.id
    val role = node.definition.role
    if !BatchProcessing.canRun(node, state.slots(id)) then state
    else role match
      case FacilityRole.DepotOut | FacilityRole.Storage | FacilityRole.Tank |
          FacilityRole.Source | FacilityRole.Machine | FacilityRole.Reactor | FacilityRole.ExpandedReactor =>
        val depot = role == FacilityRole.DepotOut
        val storage = role == FacilityRole.Storage || role == FacilityRole.Tank
        val metered = node.supply.nonEmpty && (depot || storage || role == FacilityRole.Source)
        arbitrate(network, state, node, node.outputGroups, now, single = false) { (before, route) =>
          val slot = before.slots(id)
          if now % period(route.medium) != route.phaseMs || (metered && slot.supplyTokens <= 0) then None
          else
            val binding = for
              key <- node.device.store if depot || role == FacilityRole.Storage
              warehouse <- before.warehouses.get(key)
            yield key -> warehouse
            val selected = node.device.portItems.get(route.from.port)
            def compatible(item: String): Boolean =
              network.items(item).medium.contains(route.medium) && selected.forall(_ == item)
            val candidates = if depot then
              binding.toList.flatMap { case (_, warehouse) =>
                val chosen = selected.orElse {
                  node.supply.flatMap { supply =>
                    val available = if supply.items.nonEmpty then supply.items
                      else warehouse.stock.iterator.collect {
                        case (item, stock) if stock > 0 && compatible(item) => item
                      }.take(2).toList
                    available match
                      case single :: Nil => Some(single)
                      case _ => None
                  }
                }
                chosen.filter(item => compatible(item) && count(warehouse.stock, item) > 0).toList
              }
            else if storage then
              val available = slot.outputs.keySet ++ binding.toList.flatMap(_._2.stock.keys)
              available.iterator.filter { item =>
                compatible(item) && SourceSupply.storagePhase(node.definition).contains(network.items(item).phase) &&
                  (count(slot.outputs, item) > 0 || binding.exists { case (_, warehouse) =>
                    count(warehouse.stock, item) > 0
                  })
              }.toList.sorted
            else
              val sendable = if node.shared && selected.isDefined then total(slot.inputs, slot.outputs) else slot.outputs
              val available = sendable.iterator.collect {
                case (item, stock) if stock > 0 && compatible(item) => item
              }.toList.sorted
              if metered then available.filter(item => node.supply.forall(_.items.contains(item)))
              else if role == FacilityRole.Source && available.size != 1 then Nil
              else available
            first(rotate(candidates, slot.cursor)) { item =>
              launch(network, before, route, item, now).map { next =>
                val current = next.slots(id)
                val fromBuffer = !depot && count(current.outputs, item) > 0
                val warehouses = binding.filterNot(_ => fromBuffer).fold(next.warehouses) { case (key, warehouse) =>
                  next.warehouses.updated(key, warehouse.copy(stock = change(warehouse.stock, item, -1)))
                }
                val cursor = if depot then current.cursor else following(candidates, item)
                val updated = current.copy(
                  outputs = if fromBuffer then change(current.outputs, item, -1) else current.outputs,
                  inputs = if node.shared && !fromBuffer then change(current.inputs, item, -1) else current.inputs,
                  cursor = cursor,
                  outputCursor = following(node.outputs, route),
                  supplyTokens = if metered then current.supplyTokens - 1 else current.supplyTokens)
                next.copy(slots = next.slots.updated(id, updated), warehouses = warehouses)
              }
            }
        }.getOrElse(state)
      case _ => state

  private def launch(network: RunNetwork, state: RunState, route: Route, item: String, now: Long): Option[RunState] =
    val queue = state.packets.getOrElse(route.id, Queue.empty[Packet])
    val interval = period(route.medium)
    val fits = queue.size < route.cells.size.max(1)
    val open = now % interval == route.phaseMs && state.enteredAt.get(route.id).forall(_ <= now - interval)
    val sourceOk = network.byId(route.from.device).device.portItems.get(route.from.port).forall(_ == item)
    val terminalOk = route.to.exists { ref =>
      val node = network.byId(ref.device)
      node.device.portItems.get(ref.port).forall(_ == item) &&
        (route.cells.nonEmpty || node.definition.role != FacilityRole.Gate ||
          gateAllows(node, state.slots(node.device.id), item, now))
    }
    Option.when(fits && open && sourceOk && terminalOk && network.items(item).medium.contains(route.medium)) {
      val delay = network.options.cellDelayMs.fold(interval)(perCell => perCell * route.cells.size.max(1)).max(500)
      state.copy(packets = state.packets.updated(route.id, queue.enqueue(Packet(item, now + delay))),
        enteredAt = state.enteredAt.updated(route.id, now))
    }

  private def front(state: RunState, route: Route, now: Long): Option[Packet] =
    state.packets.get(route.id).flatMap(_.headOption).filter(_.readyAt <= now)

  private def withdraw(state: RunState, route: Route): RunState =
    val remaining = state.packets(route.id).tail
    state.copy(packets = if remaining.isEmpty then state.packets.removed(route.id)
      else state.packets.updated(route.id, remaining),
      movements = change(state.movements, route.id, 1))

  private def rotate[A](values: List[A], cursor: Int): List[A] =
    if values.isEmpty then Nil
    else
      val offset = Math.floorMod(cursor, values.size)
      values.drop(offset) ++ values.take(offset)

  private def following[A](values: List[A], current: A): Int =
    Math.floorMod(values.indexOf(current) + 1, values.size)

  private def first[A, B](values: List[A])(attempt: A => Option[B]): Option[B] =
    values.iterator.map(attempt).collectFirst { case Some(value) => value }
