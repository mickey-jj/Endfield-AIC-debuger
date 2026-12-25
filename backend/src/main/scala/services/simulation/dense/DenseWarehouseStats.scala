package services.simulation.dense

/**
 * 上游 commitWarehouseStatsTick 的滑动窗口统计。
 *
 * 每拍把生产与消耗数量压入窗口桶，窗口长度为 standardTickRate * 60 拍，
 * 过期桶按 max(0, 总量 - 数量) 回退。窗口未就绪前每分钟产量与消耗对外为 0。
 */
private[dense] final case class DenseWarehouseStats(
    producedTotals: Vector[Long],
    consumedTotals: Vector[Long],
    lastChangedTicks: Vector[Int],
    buckets: Vector[DenseWarehouseStats.Bucket]
)

private[dense] object DenseWarehouseStats:

  final case class Bucket(
      tickNumber: Int,
      produced: Vector[(Int, Long)],
      consumed: Vector[(Int, Long)]
  )

  def initial(itemCount: Int): DenseWarehouseStats =
    DenseWarehouseStats(
      producedTotals = Vector.fill(itemCount)(0L),
      consumedTotals = Vector.fill(itemCount)(0L),
      lastChangedTicks = Vector.fill(itemCount)(0),
      buckets = Vector.empty
    )

  private def add(
      totals: Vector[Long],
      entries: Vector[(Int, Long)]
  ): Vector[Long] =
    entries.foldLeft(totals) { case (current, (item, amount)) =>
      current.updated(item, current(item) + amount)
    }

  private def subtract(
      totals: Vector[Long],
      entries: Vector[(Int, Long)]
  ): Vector[Long] =
    entries.foldLeft(totals) { case (current, (item, amount)) =>
      current.updated(item, math.max(0L, current(item) - amount))
    }

  def commit(
      state: DenseWarehouseStats,
      tickNumber: Int,
      produced: Vector[(Int, Long)],
      consumed: Vector[(Int, Long)],
      capacity: Int
  ): DenseWarehouseStats =
    val recorded =
      if produced.isEmpty && consumed.isEmpty then state
      else
        val changed = (produced.map(_._1) ++ consumed.map(_._1)).distinct

        state.copy(
          producedTotals = add(state.producedTotals, produced),
          consumedTotals = add(state.consumedTotals, consumed),
          lastChangedTicks = changed.foldLeft(state.lastChangedTicks) {
            (ticks, item) => ticks.updated(item, tickNumber)
          },
          buckets = state.buckets :+ Bucket(tickNumber, produced, consumed)
        )

    val cutoff = tickNumber - capacity
    val (expired, kept) = recorded.buckets.partition(_.tickNumber <= cutoff)

    expired
      .foldLeft(recorded) { (current, bucket) =>
        current.copy(
          producedTotals = subtract(current.producedTotals, bucket.produced),
          consumedTotals = subtract(current.consumedTotals, bucket.consumed)
        )
      }
      .copy(buckets = kept)
