package services.blueprint.objects.apiTypes

import io.circe.{Codec, HCursor, Json}
import io.circe.generic.semiauto.deriveCodec
import services.blueprint.objects.FactoryLayout

final case class DiagnoseRequest(
  revision: Int,
  layout: FactoryLayout,
  allowDraft: Boolean = false
)

object DiagnoseRequest:
  private val derived: Codec.AsObject[DiagnoseRequest] = deriveCodec
  given Codec.AsObject[DiagnoseRequest] = Codec.AsObject.from(
    (cursor: HCursor) =>
      if cursor.downField("allowDraft").focus.exists(!_.isNull) then derived(cursor)
      else derived.tryDecode(cursor.withFocus(_.mapObject(_.add("allowDraft", Json.False)))),
    derived
  )
