package services.simulation.dense

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

/** 聚合数量使用 Long，避免多个槽位的数量相加时发生 Int 溢出。 */
final case class DenseRecipeItemAmount(
    itemIndex: Int,
    amount: Long
)

object DenseRecipeItemAmount:
  given Codec.AsObject[DenseRecipeItemAmount] =
    deriveCodec[DenseRecipeItemAmount]

  /** 保留物品第一次出现的顺序。
    * SameAsInput 必须使用聚合后第一项的物品索引。
    */
  def aggregate(
      entries: Vector[(Int, Int)]
  ): Vector[DenseRecipeItemAmount] =
    val (order, amounts) =
      entries.foldLeft(
        (Vector.empty[Int], Map.empty[Int, Long])
      ) { case ((indexes, totals), (itemIndex, amount)) =>
        val nextIndexes =
          if totals.contains(itemIndex) then indexes
          else indexes :+ itemIndex

        val nextTotals =
          totals.updated(
            itemIndex,
            totals.getOrElse(itemIndex, 0L) + amount.toLong
          )

        (nextIndexes, nextTotals)
      }

    order.map(itemIndex =>
      DenseRecipeItemAmount(itemIndex, amounts(itemIndex))
    )

  def fromReservations(
      reservations: Vector[DenseRecipeReservation]
  ): Vector[DenseRecipeItemAmount] =
    aggregate(
      reservations.map(reservation =>
        (reservation.itemIndex, reservation.amount)
      )
    )

  def fromPlacements(
      placements: Vector[DenseRecipeOutputPlacement]
  ): Vector[DenseRecipeItemAmount] =
    aggregate(
      placements.map(placement =>
        (placement.itemIndex, placement.amount)
      )
    )
