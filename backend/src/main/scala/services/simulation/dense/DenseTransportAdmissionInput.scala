package services.simulation.dense

import io.circe.{Decoder, Encoder, HCursor}

/** 与 DenseTransportInput 共享同一 JSON 对象的可选准入数据。
  *
  * rules 和 counters 共用准入索引。
  * targets 和 sources 按输入 edges 的原始索引排列。
  * 边对应的准入索引为 -1 时表示该方向未设置准入规则。
  */
final case class DenseTransportAdmissionInput(
    rules: Vector[DenseTransportAdmissionRule],
    counters: Vector[DenseTransportAdmissionCounter],
    targets: Vector[Int],
    sources: Vector[Int]
)

object DenseTransportAdmissionInput:

  private val fieldNames = Vector(
    "admissionRules",
    "admissionCounters",
    "admissionTargets",
    "admissionSources"
  )

  given Decoder[DenseTransportAdmissionInput] =
    Decoder.forProduct4(
      "admissionRules",
      "admissionCounters",
      "admissionTargets",
      "admissionSources"
    )(DenseTransportAdmissionInput.apply)

  given Encoder.AsObject[DenseTransportAdmissionInput] =
    Encoder.forProduct4(
      "admissionRules",
      "admissionCounters",
      "admissionTargets",
      "admissionSources"
    )((input: DenseTransportAdmissionInput) =>
      (
        input.rules,
        input.counters,
        input.targets,
        input.sources
      )
    )

  /** 四个附加字段均存在且非 null 时启用准入桥接。 */
  def decodeOptional(
      cursor: HCursor
  ): Decoder.Result[Option[DenseTransportAdmissionInput]] =
    val complete = fieldNames.forall { name =>
      cursor.downField(name).focus.exists(json => !json.isNull)
    }

    if complete then
      cursor.as[DenseTransportAdmissionInput].map(Some(_))
    else Right(None)
