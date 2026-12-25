package services.simulation.utils

import services.registry.objects.Quantity

private[simulation] object Inventory:
  def change(stock: Map[String, Int], item: String, delta: Int): Map[String, Int] =
    val after = count(stock, item) + delta
    if after == 0 then stock.removed(item) else stock.updated(item, after)

  def count(stock: Map[String, Int], item: String): Int = stock.getOrElse(item, 0)

  def quantities(values: List[Quantity]): Map[String, Int] =
    values.groupMapReduce(_.item)(_.count)(_ + _)

  def total(stock: Map[String, Int], delta: Map[String, Int], factor: Int = 1): Map[String, Int] =
    delta.foldLeft(stock) { case (before, (item, amount)) => change(before, item, factor * amount) }

  def accumulate(counts: Map[String, Long], item: String, amount: Long): Map[String, Long] =
    val after = counts.getOrElse(item, 0L) + amount
    if after == 0L then counts.removed(item) else counts.updated(item, after)

  def accumulateAll(counts: Map[String, Long], delta: Map[String, Int]): Map[String, Long] =
    delta.foldLeft(counts) { case (before, (item, amount)) => accumulate(before, item, amount.toLong) }
