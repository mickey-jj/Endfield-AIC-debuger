package services.simulation.dense

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

/** 普通输出逐件分配，仓库直接输出按输出规则批量分配。 */
final case class DenseRecipeOutputPlacement(
    slotIndex: Int,
    itemIndex: Int,
    amount: Int
)

object DenseRecipeOutputPlacement:
  given Codec.AsObject[DenseRecipeOutputPlacement] =
    deriveCodec[DenseRecipeOutputPlacement]
