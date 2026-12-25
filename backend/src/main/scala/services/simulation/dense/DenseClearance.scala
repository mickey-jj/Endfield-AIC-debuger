package services.simulation.dense

import io.circe.{Codec, Json}
import io.circe.generic.semiauto.deriveCodec

/** Upstream 46b04917, applyBlockageAutoClearance. Channel state survives the purge. */
final case class DenseClearance(channels: Vector[Int], slots: Vector[Int], threshold: Int)

object DenseClearance:
  given Codec.AsObject[DenseClearance] = deriveCodec

  def compile(document: BlueprintDocument, definitions: Json, topology: DenseTopology,
      plan: DenseNativeTransportPlan, recipe: DenseRecipeTickInput): Vector[DenseClearance] =
    val entries = definitions.asArray.getOrElse(definitions.asObject.toVector.flatMap(_.values))
    val rules = entries.flatMap { entry =>
      for
        id <- entry.hcursor.get[String]("id").toOption
        rule <- entry.hcursor.downField("blockageAutoClearance").focus
      yield id -> rule.hcursor
    }.toMap
    topology.deviceOrder.flatMap { id =>
      val device = topology.devices(id)
      for
        rule <- rules.get(device.definitionId)
        key <- rule.get[String]("enabledConfigKey").toOption
        if document.entities.get(device.sourceEntityId).flatMap(_.config(key)).flatMap(_.asBoolean)
          .getOrElse(rule.get[Boolean]("enabledByDefault").getOrElse(false))
        threshold <- rule.get[Int]("blockedChannelThreshold").toOption
        names <- rule.get[Set[String]]("channelIds").toOption
        refs <- rule.get[Vector[Json]]("slotRefs").toOption
      yield
        val channels = recipe.channels.collect {
          case channel if plan.devices(channel.deviceIndex).id == id && names(channel.channelId) => channel.index
        }
        val slots = plan.slots.configs.zipWithIndex.collect {
          case (config, index) if !recipe.slotIgnoreStock(index) &&
            config.compiledSlotId.flatMap(topology.slots.get).exists { slot =>
              slot.deviceId == id && refs.exists { ref =>
                ref.hcursor.get[String]("storageSlotGroupId").contains(slot.storageSlotGroupDefinitionId) &&
                  ref.hcursor.get[String]("slotId").toOption.forall(_ == slot.slotDefinitionId)
              }
            } => index
        }
        DenseClearance(channels, slots, threshold)
    }

  def settle(result: DenseKernelStepResult, rules: Vector[DenseClearance]): DenseKernelStepResult =
    if rules.isEmpty then result
    else
      val input = result.state.recipeTickInput
      val state = input.state
      val cleared = rules.flatMap { rule =>
        if rule.channels.count(i => state.channelStates(i).isWaitingOutput) >= rule.threshold then rule.slots
        else Vector.empty
      }.distinctBy(input.slotStorage)
      if cleared.isEmpty then result
      else
        val storage = cleared.foldLeft(state.storage)((values, index) =>
          values.updated(input.slotStorage(index), DenseStorage(-1, 0, 0)))
        val components = DenseRecipeInventory.refreshComponents(input, storage, state.componentItems, cleared)
        val next = state.copy(storage = storage, componentItems = components)
        val transport = result.state.transport.copy(storage = storage, componentItems = components)
        result.copy(state = result.state.copy(transport = transport, recipeTickInput = input.copy(state = next)),
          recipe = result.recipe.copy(state = next))
