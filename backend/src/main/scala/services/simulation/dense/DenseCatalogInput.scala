package services.simulation.dense

import io.circe.{Decoder, Encoder}

/**
 * 原始静态目录交换格式。
 *
 * 新格式为包含 definitions 和 rules 的 JSON 对象。
 * 旧格式为实体定义数组，使用调用方提供的默认规则。
 */
final case class DenseCatalogInput(
    definitions: Vector[EntityDefinition],
    rules: DenseCatalogRules = DenseCatalogRules()
)

object DenseCatalogInput:
  private[dense] def decoderWithDefaults(
      defaults: DenseCatalogRules
  ): Decoder[DenseCatalogInput] =
    Decoder.instance { cursor =>
      if cursor.value.isArray then
        cursor.as[Vector[EntityDefinition]].map { definitions =>
          DenseCatalogInput(definitions, defaults)
        }
      else
        for
          definitions <- cursor.get[Vector[EntityDefinition]]("definitions")
          rules <- cursor.downField("rules").success match
            case Some(rulesCursor) =>
              DenseCatalogRules.decoderWithDefaults(defaults)(rulesCursor)
            case None =>
              Right(defaults)
        yield DenseCatalogInput(definitions, rules)
    }

  given Decoder[DenseCatalogInput] =
    decoderWithDefaults(DenseCatalogRules())

  given Encoder.AsObject[DenseCatalogInput] =
    Encoder.AsObject.derived[DenseCatalogInput]
