package services.simulation.dense

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

/** 对应上游 createChannelRecipeSnapshot 的非空结果。 */
final case class DenseRecipeSnapshot(
    runId: String,
    recipeId: String,
    recipeType: String,
    progressTicks: Int,
    durationTicks: Int,
    isProgressing: Boolean,
    state: String
)

object DenseRecipeSnapshot:
  given Codec.AsObject[DenseRecipeSnapshot] =
    deriveCodec[DenseRecipeSnapshot]
