package services.simulation.utils

import services.registry.objects.{FacilityRole, Recipe}
import services.simulation.objects.*
import services.simulation.utils.Inventory.*

private[simulation] object BatchProcessing:
  def progress(network: RunNetwork, state: RunState): RunState =
    network.processors.foldLeft(state) { (before, node) =>
      val id = node.device.id
      val slot = before.slots(id)
      if canRun(node, slot) && slot.batches.nonEmpty then
        val advanced = slot.batches.map { case (key, batch) =>
          key -> batch.copy(progressMs = (batch.progressMs + RunPolicy.tickMs).min(node.byRecipe(key).durationMs))
        }
        if advanced == slot.batches then before
        else before.copy(slots = before.slots.updated(id, slot.copy(batches = advanced)))
      else before
    }

  def run(network: RunNetwork, state: RunState, now: Long): RunState =
    network.processors.foldLeft(state) { (before, node) =>
      advance(network, before, node, now)
    }

  def canRun(node: RunDevice, slot: Slot): Boolean =
    node.device.enabled && slot.powered && slot.active

  private def advance(network: RunNetwork, state: RunState, node: RunDevice, now: Long): RunState =
    val id = node.device.id
    val slot = state.slots(id)
    val interrupted =
      if !node.device.enabled then Some(MachineState.Disabled)
      else if !slot.powered then Some(MachineState.PausedPower)
      else if !slot.active then Some(MachineState.PausedActivation)
      else None
    interrupted match
      case Some(status) =>
        val text = status match
          case MachineState.PausedPower => "供电中断，批次保留。"
          case MachineState.PausedActivation => "激活中断，批次保留。"
          case _ => "设备已停用。"
        setStatus(state, node, status, now, text)
      case None =>
        val completed = slot.batches.keys.toList.sortBy(key => slot.batches(key).channel)
          .map(node.byRecipe).foldLeft(state)((before, recipe) => commit(network, before, node, recipe, now))
        @scala.annotation.tailrec
        def fill(current: RunState, remaining: List[Recipe]): RunState =
          val currentSlot = current.slots(id)
          if currentSlot.batches.size >= node.channelCount ||
            (currentSlot.inputs.isEmpty && (!node.shared || currentSlot.outputs.isEmpty)) then current
          else remaining match
            case Nil => current
            case recipe :: rest => fill(start(current, node, recipe), rest)
        val started = fill(completed, node.recipes)
        val active = started.slots(id)
        val blocked = active.channels.valuesIterator.count(_ == MachineState.OutputBlocked)
        if node.device.autoClear && node.clearThreshold.exists(blocked >= _) then
          val discarded = total(active.inputs, active.outputs)
          val text = discarded.toList.sortBy(_._1).map { case (item, n) =>
            s"${network.items.get(item).fold(item)(_.name)} ×$n"
          }.mkString("、")
          val cleared = active.copy(inputs = Map.empty, outputs = Map.empty, status = MachineState.Cleared)
          started.copy(slots = started.slots.updated(id, cleared),
            removed = accumulateAll(started.removed, discarded),
            events = EventLog.append(started.events,
              SimulationEvent(now, id, MachineState.Cleared, s"扩容池有 $blocked 个通道堵塞，清空共用缓存。$text", None)))
        else
          val channels = started.slots(id).channels.values
          val status = if channels.exists(_ == MachineState.OutputBlocked) then MachineState.OutputBlocked
            else if channels.exists(_ == MachineState.Running) then MachineState.Running else MachineState.MissingInput
          setStatus(started, node, status, now, if status == MachineState.MissingInput then "等待当前配方的投入物料。" else "")

  private def commit(network: RunNetwork, state: RunState, node: RunDevice, recipe: Recipe, now: Long): RunState =
    val id = node.device.id
    val slot = state.slots(id)
    if !slot.batches.get(recipe.id).exists(_.progressMs >= recipe.durationMs) then state
    else
      val output = node.recipeOutputs(recipe.id)
      val stock = if node.shared then total(slot.inputs, slot.outputs) else slot.outputs
      if node.fits(stock, output, network, input = false) && output.forall { case (item, value) => count(stock, item) + value <= node.capacity } then
        val ready = slot.copy(outputs = total(slot.outputs, output), batches = slot.batches.removed(recipe.id),
          channels = slot.channels.removed(recipe.id))
        state.copy(slots = state.slots.updated(id, ready), produced = accumulateAll(state.produced, output))
      else if slot.channels.get(recipe.id).contains(MachineState.OutputBlocked) then state
      else
        val refused = output.toList.sortBy(_._1).collect { case (item, value) if count(stock, item) + value > node.capacity =>
          val name = network.items.get(item).fold(item)(_.name)
          s"$name ${count(stock, item)}+$value/${node.capacity}"
        }
        val updated = slot.copy(channels = slot.channels.updated(recipe.id, MachineState.OutputBlocked))
        val downstream = blockedDownstream(network, state, node)
        val event = SimulationEvent(now, id, MachineState.OutputBlocked,
          if refused.isEmpty then s"${recipe.name}的输出槽已被其他物品占用。"
          else s"${recipe.name}输出堵塞：${refused.mkString("、")}。", downstream)
        state.copy(slots = state.slots.updated(id, updated), events = EventLog.append(state.events, event))

  private def start(state: RunState, node: RunDevice, recipe: Recipe): RunState =
    val id = node.device.id
    val slot = state.slots(id)
    if slot.batches.contains(recipe.id) then state
    else
      val stock = if node.shared then total(slot.inputs, slot.outputs) else slot.inputs
      val available = node.recipeInputs(recipe.id).iterator
        .find(_.forall { case (item, amount) => count(stock, item) >= amount })
      available match
        case None => state
        case Some(inputs) =>
          val fromInput = inputs.map { case (item, amount) => item -> count(slot.inputs, item).min(amount) }
          val fromOutput = total(inputs, fromInput, -1)
          val busy = slot.batches.valuesIterator.map(_.channel).toSet
          val channel = (0 until node.channelCount).find(i => !busy(i)).getOrElse(0)
          val started = slot.copy(inputs = total(slot.inputs, fromInput, -1),
            outputs = total(slot.outputs, fromOutput, -1),
            batches = slot.batches.updated(recipe.id, Batch(0, channel)),
            channels = slot.channels.updated(recipe.id, MachineState.Running))
          state.copy(slots = state.slots.updated(id, started), consumed = accumulateAll(state.consumed, inputs))

  private def setStatus(state: RunState, node: RunDevice, status: MachineState, now: Long, message: String): RunState =
    val id = node.device.id
    val slot = state.slots(id)
    if slot.status == status then state
    else
      val events = if message.nonEmpty && status != MachineState.MissingInput then
        EventLog.append(state.events, SimulationEvent(now, id, status, message, None)) else state.events
      state.copy(slots = state.slots.updated(id, slot.copy(status = status)), events = events)

  private def blockedDownstream(network: RunNetwork, state: RunState, node: RunDevice): Option[String] =
    @scala.annotation.tailrec
    def visit(pending: List[String], seen: Set[String]): Option[String] = pending match
      case Nil => None
      case id :: remaining if seen(id) => visit(remaining, seen)
      case id :: remaining =>
        val next = network.byId(id)
        val slot = state.slots(id)
        val fullSink = next.definition.role == FacilityRole.Sink &&
          slot.inputs.valuesIterator.sum >= next.capacity
        val fullStorage = Set(FacilityRole.Storage, FacilityRole.Tank)(next.definition.role) &&
          slot.outputs.valuesIterator.sum >= next.capacity
        val fullWarehouse = next.device.store.flatMap(state.warehouses.get).exists(warehouse =>
          warehouse.stock.valuesIterator.exists(_ >= warehouse.capacityByItem))
        if fullSink || fullStorage || fullWarehouse then Some(id)
        else visit(remaining ++ next.outputs.flatMap(_.to.map(_.device)), seen + id)
    visit(node.outputs.flatMap(_.to.map(_.device)), Set(node.device.id))
