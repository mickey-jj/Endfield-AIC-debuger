package services.simulation.dense

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

/** 与上游 FACTORIO_DENSE_RECIPE_ITEM_* 数值一致。
  * Exact 的 value 是物品索引，Domain 的 value 是域位掩码。
  * Any 和 SameAsInput 的 value 通常为 -1。
  */
final case class DenseRecipeItemRule(
    kind: Int,
    value: Int,
    amount: Int
)

object DenseRecipeItemRule:
  val Exact: Int = 0
  val AnyItem: Int = 1
  val Domain: Int = 2
  val SameAsInput: Int = 3

  given Codec.AsObject[DenseRecipeItemRule] =
    deriveCodec[DenseRecipeItemRule]
