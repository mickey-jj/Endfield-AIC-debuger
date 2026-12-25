package services.simulation.dense

/** 单拍运输准入桥接。
  *
  * 对应 MIT 上游固定提交 46b0491749740b232f9bc352a1990c6135a6c1b1。
  *
  * 输入计数器为 normalize 后的拍初快照。
  * 本拍计数增量仅从已经完成的搬运重建，缓冲库存读取实时储藏状态。
  * 不处理配方、跨拍窗口推进及计数器持久化。
  */
object DenseTransportAdmission:

  private val IndexNone = -1

  def allow(
      input: DenseTransportAdmissionInput
  ): (DenseTransportResult, Int, Int) => Boolean =
    val rules = input.rules.map { rule =>
      rule.copy(storageIndexes = rule.storageIndexes.distinct)
    }

    def movementDelta(
        state: DenseTransportResult,
        admissionIndex: Int,
        rule: DenseTransportAdmissionRule
    ): Long =
      state.moves.foldLeft(0L) { (total, move) =>
        val sourceDelta =
          if input.sources(move.edge) == admissionIndex then 1L
          else 0L

        val targetDelta =
          if rule.directDeposit &&
              rule.itemIndex != IndexNone &&
              input.targets(move.edge) == admissionIndex
          then 1L
          else 0L

        total + sourceDelta + targetDelta
      }

    def bufferedCount(
        state: DenseTransportResult,
        rule: DenseTransportAdmissionRule,
        itemIndex: Int
    ): Long =
      rule.storageIndexes.foldLeft(0L) { (total, storageIndex) =>
        val storage = state.storage(storageIndex)

        if storage.item == itemIndex then
          total + math.max(0L, storage.count.toLong)
        else total
      }

    def permits(
        state: DenseTransportResult,
        admissionIndex: Int,
        itemIndex: Int,
        isTarget: Boolean
    ): Boolean =
      if admissionIndex == IndexNone then true
      else
        val rule = rules(admissionIndex)

        if rule.itemIndex == IndexNone then true
        else if rule.itemIndex != itemIndex then false
        else if rule.limit < 0 && rule.perWindowLimit < 0 then true
        else
          val counter = input.counters(admissionIndex)
          val delta = movementDelta(state, admissionIndex, rule)

          val buffered =
            if isTarget && !rule.directDeposit then
              bufferedCount(state, rule, itemIndex)
            else 0L

          val count = counter.count.toLong + delta
          val windowCount = counter.windowCount.toLong + delta

          val withinLimit =
            rule.limit < 0 ||
              count + buffered < rule.limit.toLong

          val withinWindow =
            rule.perWindowLimit < 0 ||
              buffered < math.max(
                0L,
                rule.perWindowLimit.toLong - windowCount
              )

          withinLimit && withinWindow

    (state, edgeIndex, itemIndex) =>
      permits(
        state,
        input.targets(edgeIndex),
        itemIndex,
        isTarget = true
      ) &&
        permits(
          state,
          input.sources(edgeIndex),
          itemIndex,
          isTarget = false
        )
