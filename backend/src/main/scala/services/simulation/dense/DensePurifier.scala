package services.simulation.dense

import cats.syntax.all.*
import io.circe.Json

/** Manual production follows the powered tick accumulator of the registry's water-purifier-node. */
final case class DensePurifier(device: Int, slot: Int, item: Int, perMinute: Double, credit: Double = 0):
  def advance(power: Boolean, rate: Int): (DensePurifier, DenseBatchSource) =
    val total = credit + (if power then perMinute / (rate * 60) else 0.0)
    val count = math.floor(total)
    copy(credit = total - count) -> DenseBatchSource(slot, item, count.toInt)

  def production(a: DenseNativeRunAssembly.Assembly, before: DenseKernelState,
      step: DenseKernelStepResult): Option[DenseRecipeEvent] =
    val index = a.slotStorage(slot)
    val increase = step.state.transport.storage(index).count.toLong - before.transport.storage(index).count
    val delivered = step.transport.moves.count(m => a.slotStorage(m.source) == index)
    val amount = increase + delivered
    Option.when(amount > 0)(DenseRecipeEvent(DenseRecipeEvent.Completed, step.tick, device,
      -1, "byproduct", -1, "manual-rate", 0L, 0, warehouseProduced = Vector(DenseRecipeItemAmount(item, amount))))

object DensePurifier:
  val rules = DenseStaticWaterPurifierRules("water_purifier_node_1", Set("intake_1","intake_2","intake_3"),
    "byproduct", "r_water_purifier_node_collect_sewage_basic", "r_water_purifier_node_xiranite_waste_from_sewage_basic")

  def configured(doc: BlueprintDocument): BlueprintDocument =
    doc.copy(entities = doc.entities.map { (id, e) =>
      val adjusted = if e.definitionId != rules.definitionId then e else
        e.config("waterPurifierOutputMode").fold(e)(mode => e.copy(config = e.config.add("outputMode", mode)))
      id -> adjusted
    })

  def compile(doc: BlueprintDocument, a: DenseNativeRunAssembly.Assembly, plan: DenseNativeTransportPlan)
      : Either[String, Vector[DensePurifier]] =
    a.runtime.deviceOrder.zipWithIndex.flatMap { (id, index) =>
      a.topology.devices.get(id).filter(_.definitionId == rules.definitionId).flatMap { d =>
        doc.entities.get(d.sourceEntityId).filter(_.config("outputMode").flatMap(_.asString).contains("manual-rate"))
          .map(e => (index, id, e))
      }
    }.traverse { (index, id, e) =>
      val raw = e.config("waterPurifierManualOutputPerMinute").getOrElse(Json.fromInt(0))
      val n = raw.asNumber.fold(-1.0)(_.toDouble)
      val physical = a.topology.slots.collectFirst {
        case (k,s) if s.deviceId == id && s.storageSlotGroupDefinitionId == "xiranite_waste_buffer" => k
      }
      val slot = plan.slots.configs.indexWhere(cfg => physical.exists(cfg.compiledSlotId.contains))
      val item = a.itemIds.indexOf("item_liquid_xiranite_poly")
      Either.cond(n >= 0 && n.isFinite && slot >= 0 && item >= 0,
        DensePurifier(index, slot, item, n), "净水节点的手动产速或输出槽无效")
    }
