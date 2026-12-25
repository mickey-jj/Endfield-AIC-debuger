package services.simulation.dense

import io.circe.{Decoder, Encoder, JsonObject}
import io.circe.syntax.*

/**
 * 保留链接自身的 id、类型以及未公开的扩展字段。
 * 只有明确声明共享库存的链接才参与槽位别名合并。
 */
final case class SlotLinkDefinition(
    source: SlotEndpoint,
    target: SlotEndpoint,
    extra: JsonObject = JsonObject.empty
):
  def linkType: Option[String] =
    extra("type").flatMap(_.asString)
      .orElse(extra("linkType").flatMap(_.asString))
      .orElse(extra("kind").flatMap(_.asString))

  def localTo(baseId: String): Option[SlotLinkDefinition] =
    Option.when(source.isLocalTo(baseId) && target.isLocalTo(baseId))(
      copy(source = source.relative, target = target.relative)
    )

object SlotLinkDefinition:
  given Decoder[SlotLinkDefinition] = Decoder.instance { cursor =>
    for
      fields <- DenseJson.objectFields(cursor)
      source <- cursor.get[SlotEndpoint]("source")
      target <- cursor.get[SlotEndpoint]("target")
    yield SlotLinkDefinition(
      source,
      target,
      DenseJson.without(fields, Vector("source", "target"))
    )
  }

  given Encoder.AsObject[SlotLinkDefinition] = Encoder.AsObject.instance { link =>
    link.extra
      .add("source", link.source.asJson)
      .add("target", link.target.asJson)
  }
