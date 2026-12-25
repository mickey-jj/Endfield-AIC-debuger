package services.simulation.dense

/** 在阶段执行前检查索引和库存不变量。
  * 无效运行状态使用 Left 返回，不把拓扑错误解释为加工阻塞。
  */
private[dense] object DenseRecipeValidation:

  private val NoIndex = -1

  def validate(
      input: DenseRecipeTickInput
  ): Either[String, Unit] =
    val slotCount = input.slotStorage.size
    val storageCount = input.state.storage.size
    val channelCount = input.channels.size
    val itemCount = input.itemDomains.size
    val componentCount = input.components.size
    val groupCount = input.capacityGroupStorage.size

    def validIndex(index: Int, size: Int): Boolean =
      index >= 0 && index < size

    def optionalIndex(index: Int, size: Int): Boolean =
      index == NoIndex || validIndex(index, size)

    val slotLengths = Vector(
      input.slotNodeIndexes.size,
      input.slotLocks.size,
      input.slotDomains.size,
      input.slotIgnoreStock.size,
      input.slotCapacities.size
    )

    val shapeProblem =
      if input.standardTickRate <= 0 then
        Some("standardTickRate must be positive.")
      else if slotLengths.exists(_ != slotCount) then
        Some("Dense recipe slot vectors have inconsistent lengths.")
      else if input.warehouseCapacities.nonEmpty &&
          input.warehouseCapacities.size != slotCount
      then
        Some("warehouseCapacities must be empty or indexed by slot.")
      else if input.slotCapacityGroups.size != storageCount ||
          input.storageComponent.size != storageCount
      then
        Some("Dense recipe storage-indexed vectors have inconsistent lengths.")
      else if input.capacityGroupLimits.size != groupCount then
        Some("Dense recipe capacity group vectors have inconsistent lengths.")
      else if input.state.componentItems.size != componentCount then
        Some("componentItems and components have inconsistent lengths.")
      else if input.state.channelStates.size != channelCount then
        Some("channelStates and channels have inconsistent lengths.")
      else if input.state.nextRecipeRunId < 0L then
        Some("nextRecipeRunId must be non-negative.")
      else None

    val layoutProblem =
      shapeProblem.orElse {
        if input.slotStorage.exists(index =>
            !validIndex(index, storageCount)
          )
        then Some("slotStorage contains an invalid storage index.")
        else if input.slotLocks.exists(index =>
            !optionalIndex(index, itemCount)
          )
        then Some("slotLocks contains an invalid item index.")
        else if input.slotCapacities.exists(_ < -1) then
          Some("slotCapacities contains an invalid capacity.")
        else if input.warehouseCapacities.exists(_.exists(_ < -1)) then
          Some("warehouseCapacities contains an invalid capacity.")
        else if input.slotCapacityGroups.exists(index =>
            !optionalIndex(index, groupCount)
          )
        then Some("slotCapacityGroups contains an invalid group index.")
        else if input.capacityGroupLimits.exists(_ < 0) then
          Some("capacityGroupLimits contains a negative limit.")
        else if input.capacityGroupStorage.exists(members =>
            members.exists(index => !validIndex(index, storageCount)) ||
              members.distinct.size != members.size
          )
        then Some("A capacity group contains invalid or repeated storage indexes.")
        else if input.warehouseSlots.exists(index =>
            !optionalIndex(index, slotCount)
          )
        then Some("warehouseSlots contains an invalid slot index.")
        else if input.storageComponent.exists(index =>
            !optionalIndex(index, componentCount)
          )
        then Some("storageComponent contains an invalid component index.")
        else if input.components.exists(members =>
            members.exists(index => !validIndex(index, storageCount))
          )
        then Some("A transport component contains an invalid storage index.")
        else if input.state.componentItems.exists(index =>
            !optionalIndex(index, itemCount)
          )
        then Some("componentItems contains an invalid item index.")
        else if input.startChannelIndexes.exists(index =>
            !validIndex(index, channelCount)
          )
        then Some("startChannelIndexes contains an invalid channel index.")
        else None
      }

    val storageProblem =
      layoutProblem.orElse {
        input.state.storage.zipWithIndex.collectFirst {
          case (storage, index)
              if !optionalIndex(storage.item, itemCount) ||
                storage.count < 0 ||
                storage.reserved < 0 ||
                storage.reserved > storage.count ||
                (storage.count > 0 && storage.item == NoIndex) =>
            s"Dense storage $index has an invalid item, count or reservation."
        }
      }

    val channelProblem =
      storageProblem.orElse {
        input.channels.zipWithIndex.foldLeft(Option.empty[String]) {
          case (problem, (channel, index)) =>
            problem.orElse {
              if channel.index != index then
                Some(s"Dense channel $index has a mismatched index.")
              else if channel.deviceIndex < 0 then
                Some(s"Dense channel $index has a negative device index.")
              else if channel.ingredientSlotIndexes.exists(slot =>
                  !validIndex(slot, slotCount)
                ) ||
                  channel.productSlotIndexes.exists(slot =>
                    !validIndex(slot, slotCount)
                  )
              then
                Some(s"Dense channel $index contains an invalid slot index.")
              else
                channel.candidates.zipWithIndex.foldLeft(
                  Option.empty[String]
                ) { case (candidateProblem, (recipe, recipeIndex)) =>
                  candidateProblem.orElse {
                    validateProgram(
                      recipe,
                      index,
                      recipeIndex,
                      itemCount
                    )
                  }
                }
            }
        }
      }

    val signalProblem =
      channelProblem
        .orElse(validateSignals(input, input.signals))
        .orElse {
          input.signalsAfterTransitions.zipWithIndex.foldLeft(
            Option.empty[String]
          ) { case (problem, (signals, offset)) =>
            problem.orElse {
              validateSignals(input, signals).map(message =>
                s"signalsAfterTransitions[$offset] $message"
              )
            }
          }
        }

    val runtimeProblem =
      signalProblem.orElse {
        input.channels.foldLeft(Option.empty[String]) {
          (problem, channel) =>
            problem.orElse {
              validateRuntime(
                input,
                channel,
                input.state.channelStates(channel.index)
              )
            }
        }
      }

    val reservationProblem =
      runtimeProblem.orElse {
        val held =
          input.state.channelStates.foldLeft(Map.empty[Int, Long]) {
            (totals, runtime) =>
              runtime.reservations.getOrElse(Vector.empty)
                .foldLeft(totals) { (current, reservation) =>
                  if reservation.ignoreStock then current
                  else
                    val storageIndex =
                      input.slotStorage(reservation.slotIndex)

                    current.updated(
                      storageIndex,
                      current.getOrElse(storageIndex, 0L) +
                        reservation.amount.toLong
                    )
                }
          }

        input.state.storage.indices.collectFirst {
          case index
              if held.getOrElse(index, 0L) >
                input.state.storage(index).reserved.toLong =>
            s"Dense storage $index has fewer reserved units than its active recipes require."
        }
      }

    reservationProblem match
      case Some(message) => Left(message)
      case None          => Right(())

  private def validateProgram(
      recipe: DenseRecipeProgram,
      channelIndex: Int,
      recipeIndex: Int,
      itemCount: Int
  ): Option[String] =
    val prefix =
      s"Dense channel $channelIndex candidate $recipeIndex (${recipe.recipeId})"

    def validItem(item: Int): Boolean =
      item >= 0 && item < itemCount

    if recipe.recipeType != DenseRecipeProgram.ReservedItem &&
        recipe.recipeType != DenseRecipeProgram.ImmediateConsume
    then
      Some(s"$prefix has unsupported recipe type ${recipe.recipeType}.")
    else if recipe.durationTicks <= 0 then
      Some(s"$prefix requires a positive durationTicks.")
    else if recipe.environmentProviderIndex < NoIndex then
      Some(s"$prefix has an invalid environment provider index.")
    else if recipe.probability.exists(probability =>
        !probability.isFinite || probability < 0.0
      )
    then
      Some(s"$prefix has an invalid probability.")
    else if recipe.inputs.exists { rule =>
        rule.amount < 0 ||
        (rule.kind match
          case DenseRecipeItemRule.Exact =>
            !validItem(rule.value)
          case DenseRecipeItemRule.AnyItem =>
            false
          case DenseRecipeItemRule.Domain =>
            false
          case _ =>
            true
        )
      }
    then
      Some(s"$prefix has an invalid input rule.")
    else if recipe.outputs.exists { rule =>
        rule.amount < 0 ||
        (rule.kind match
          case DenseRecipeItemRule.Exact =>
            !validItem(rule.value)
          case DenseRecipeItemRule.SameAsInput =>
            recipe.warehouseOutput
          case _ =>
            true
        )
      }
    then
      Some(s"$prefix has an invalid output rule.")
    else if recipe.warehouseOutputAmounts.exists(amounts =>
        !recipe.warehouseOutput ||
          amounts.size != recipe.outputs.size ||
          amounts.exists(_ < 0)
      )
    then
      Some(s"$prefix has invalid warehouse output amounts.")
    else None

  private def validateSignals(
      input: DenseRecipeTickInput,
      signals: DenseRecipeSignals
  ): Option[String] =
    if signals.requestedRecipeIndexes.size != input.channels.size then
      Some("requestedRecipeIndexes must be indexed by channel.")
    else if signals.environmentSatisfied.size != input.channels.size then
      Some("environmentSatisfied must be indexed by channel.")
    else
      input.channels.foldLeft(Option.empty[String]) {
        (problem, channel) =>
          problem.orElse {
            val index = channel.index
            val requested = signals.requestedRecipeIndexes(index)

            if channel.deviceIndex >= signals.devices.size then
              Some(s"Missing device signals for channel $index.")
            else if signals.environmentSatisfied(index).size !=
                channel.candidates.size
            then
              Some(s"Missing environment conditions for channel $index.")
            else if channel.startPolicy == DenseRecipeChannel.State &&
                (requested < NoIndex || requested >= channel.candidates.size)
            then
              Some(s"Invalid state recipe request for channel $index.")
            else if channel.startPolicy ==
                DenseRecipeChannel.EnvironmentDemand &&
                channel.candidates.exists(recipe =>
                  recipe.environmentProviderIndex >=
                    signals.providerDemand.size
                )
            then
              Some(s"Missing environment provider demand for channel $index.")
            else None
          }
      }

  private def validateRuntime(
      input: DenseRecipeTickInput,
      channel: DenseRecipeChannel,
      runtime: DenseRecipeChannelState
  ): Option[String] =
    val prefix =
      s"""Dense channel "${channel.channelId}" """

    if runtime.runId < 0L then
      Some(prefix + "has a negative runId.")
    else if runtime.isIdle then
      if runtime.recipeIndex != NoIndex ||
          runtime.progressTicks != 0 ||
          runtime.reservations.exists(_.nonEmpty) ||
          runtime.inputItems.exists(_.nonEmpty)
      then Some(prefix + "has inconsistent idle state.")
      else None
    else if !runtime.isRunning && !runtime.isWaitingOutput then
      Some(prefix + s"has unsupported runtime state ${runtime.state}.")
    else
      channel.candidates.lift(runtime.recipeIndex) match
        case None =>
          Some(prefix + "has invalid runtime recipe state.")

        case Some(recipe) =>
          val reservations =
            runtime.reservations.getOrElse(Vector.empty)

          val inputItems =
            runtime.inputItems.getOrElse(Vector.empty)

          if runtime.progressTicks < 0 ||
              runtime.progressTicks > recipe.durationTicks ||
              (runtime.isWaitingOutput &&
                runtime.progressTicks != recipe.durationTicks)
          then
            Some(prefix + "has invalid progressTicks.")
          else if runtime.reservations.isEmpty ||
              runtime.inputItems.isEmpty
          then
            Some(prefix + "is missing active recipe bookkeeping.")
          else if recipe.recipeType ==
              DenseRecipeProgram.ImmediateConsume &&
              reservations.nonEmpty
          then
            Some(prefix + "retains reservations after immediate consumption.")
          else if inputItems.exists(item =>
              item.itemIndex < 0 ||
                item.itemIndex >= input.itemDomains.size ||
                item.amount <= 0L
            )
          then
            Some(prefix + "contains an invalid aggregated input item.")
          else if reservations.exists { reservation =>
              val slot = reservation.slotIndex

              slot < 0 ||
              slot >= input.slotStorage.size ||
              reservation.itemIndex < 0 ||
              reservation.itemIndex >= input.itemDomains.size ||
              reservation.amount <= 0 ||
              (!reservation.ignoreStock &&
                input.state.storage(input.slotStorage(slot)).item !=
                  reservation.itemIndex)
            }
          then
            Some(prefix + "contains an invalid input reservation.")
          else if recipe.recipeType == DenseRecipeProgram.ReservedItem &&
              DenseRecipeItemAmount.fromReservations(reservations) != inputItems
          then
            Some(prefix + "has inconsistent aggregated reserved inputs.")
          else None
