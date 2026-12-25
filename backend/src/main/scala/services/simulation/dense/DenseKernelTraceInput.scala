package services.simulation.dense

import io.circe.{Codec, Decoder}
import io.circe.generic.semiauto.deriveEncoder

/** 连续仿真的初始快照。
  *
  * sources 保存已编译的批量供货源描述符。
  * admission 保存初始准入口规则、计数器及原始运输边映射。
  *
  * admission 使用独立嵌套对象，复用 DenseTransportAdmissionInput
  * 的 admissionRules、admissionCounters、admissionTargets、
  * admissionSources 四个字段。
  *
  * 旧版快照缺少 sources 或 admission 时沿用原有执行行为。
  */
final case class DenseKernelTraceInput(
    state: DenseKernelState,
    devicePeriods: Vector[Int],
    ticks: Int,
    sources: Vector[DenseBatchSource] = Vector.empty,
    admission: Option[DenseTransportAdmissionInput] = None
)

object DenseKernelTraceInput:

  private val decoder: Decoder[DenseKernelTraceInput] =
    Decoder.instance { cursor =>
      for
        state <- cursor.get[DenseKernelState]("state")
        devicePeriods <- cursor.get[Vector[Int]]("devicePeriods")
        ticks <- cursor.get[Int]("ticks")
        sources <- cursor.getOrElse[Vector[DenseBatchSource]](
          "sources"
        )(Vector.empty[DenseBatchSource])
        admission <- cursor.get[Option[DenseTransportAdmissionInput]](
          "admission"
        )
      yield DenseKernelTraceInput(
        state = state,
        devicePeriods = devicePeriods,
        ticks = ticks,
        sources = sources,
        admission = admission
      )
    }

  given Codec.AsObject[DenseKernelTraceInput] =
    Codec.AsObject.from(
      decoder,
      deriveEncoder[DenseKernelTraceInput]
    )
