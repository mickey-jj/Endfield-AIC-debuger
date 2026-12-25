package services.simulation.dense

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class DenseRecipeReservation(
    slotIndex: Int,
    itemIndex: Int,
    amount: Int,
    ignoreStock: Boolean
)

object DenseRecipeReservation:
  given Codec.AsObject[DenseRecipeReservation] =
    deriveCodec[DenseRecipeReservation]
