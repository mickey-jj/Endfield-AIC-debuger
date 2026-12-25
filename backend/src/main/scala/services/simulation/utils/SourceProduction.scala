package services.simulation.utils

import services.registry.objects.FacilityRole
import services.simulation.objects.*
import services.simulation.utils.Inventory.*

private[simulation] object SourceProduction:
  private val ticksPerMinute = 120

  def progress(network: RunNetwork, state: RunState): RunState =
    network.suppliers.foldLeft(state) { (before, node) =>
      val id = node.device.id
      val slot = before.slots(id)
      node.supply.filter(_ => BatchProcessing.canRun(node, slot)).fold(before) { supply =>
        val credit = slot.supplyRemainder + supply.ratePerMin
        val units = credit / ticksPerMinute
        val burst = (supply.ratePerMin + ticksPerMinute - 1) / ticksPerMinute
        val available = (slot.supplyTokens + units).min(burst.max(node.outputs.size))
        val elapsed = slot.copy(supplyRemainder = credit % ticksPerMinute, supplyTokens = available)
        val role = node.definition.role
        val warehouseSupply = role == FacilityRole.DepotOut || (role == FacilityRole.Storage && node.device.store.nonEmpty)
        if warehouseSupply || units == 0 || supply.items.isEmpty then
          if elapsed == slot then before else before.copy(slots = before.slots.updated(id, elapsed))
        else
          val size = supply.items.size
          val storage = role == FacilityRole.Storage || role == FacilityRole.Tank
          val capacity = if storage then node.capacity else
            node.device.bufferCapacity.orElse(node.definition.buffer).getOrElse(100)
          val (outputs, produced) = supply.items.iterator.zipWithIndex.foldLeft((slot.outputs, before.produced)) {
            case (prior @ (stock, counts), (item, index)) =>
              val offset = Math.floorMod(index - slot.supplyCursor, size)
              val offered = units / size + (if offset < units % size then 1 else 0)
              val used = if storage then stock.valuesIterator.sum else count(stock, item)
              val accepted = if role == FacilityRole.Tank && stock.keysIterator.exists(_ != item) then 0
                else offered.min((capacity - used).max(0))
              if accepted == 0 then prior
              else (change(stock, item, accepted), accumulate(counts, item, accepted.toLong))
          }
          val updated = elapsed.copy(outputs = outputs,
            supplyCursor = (slot.supplyCursor + units % size) % size)
          if updated == slot then before
          else before.copy(slots = before.slots.updated(id, updated), produced = produced)
      }
    }
