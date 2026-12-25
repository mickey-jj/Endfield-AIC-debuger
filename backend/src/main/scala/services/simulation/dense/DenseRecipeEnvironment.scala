package services.simulation.dense

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

/** 已编译的环境需求与覆盖关系。
  *
  * 上游参考提交
  * 46b0491749740b232f9bc352a1990c6135a6c1b1
  *
  * conditionsByChannel 按 channelIndex、recipeIndex 两级索引。
  * 空条件列表表示无环境限制，非空列表采用 requiredEnvironmentAnyOf 语义。
  *
  * coverageByProvider 按 environmentProviderIndex 索引。
  * conditionIndex 已包含接收设备和环境物品的绑定关系。
  * 几何、旋转、覆盖范围和条件编号均由拓扑编译阶段解析。
  *
  * 本模块只计算运行状态对应的环境覆盖。
  * providerDemand 由外部状态机维护，不从覆盖关系反推。
  *
  * Runtime 是单次 kernel 调用内的不可变派生缓存，
  * 不进入 DenseRecipeState，也不需要跨阶段调用持久化。
  */
final case class DenseRecipeEnvironment(
    conditionsByChannel: Vector[Vector[Vector[Int]]],
    coverageByProvider: Vector[Vector[Int]]
):
  private[dense] def compile(
      channels: Vector[DenseRecipeChannel]
  ): Either[String, DenseRecipeEnvironment.Runtime] =
    DenseRecipeEnvironment.compile(this, channels)

object DenseRecipeEnvironment:

  given Codec.AsObject[DenseRecipeEnvironment] =
    deriveCodec[DenseRecipeEnvironment]

  private[dense] final case class Runtime(
      definition: DenseRecipeEnvironment,
      sourceIndices: Vector[Int],
      candidatesByCondition: Map[Int, Vector[(Int, Int)]],
      activeProviders: Map[Int, Int],
      providerCounts: Map[Int, Int],
      coverageCounts: Map[Int, Int],
      satisfied: Vector[Vector[Boolean]]
  ):

    /** 对应上游 refreshEnvironmentChannels。
      *
      * 仅遍历具有环境输出候选的通道。
      * 消耗通道提供环境时不受设备电力限制。
      * 消耗许可、传输相位和自身环境需求不参与提供者活跃判定。
      */
    def refreshAll(
        channels: Vector[DenseRecipeChannel],
        state: DenseRecipeState,
        signals: DenseRecipeSignals
    ): Runtime =
      sourceIndices.foldLeft(this) { (current, channelIndex) =>
        current.refreshChannel(
          channels(channelIndex),
          state,
          signals
        )
      }

    /** 普通通道成功转换时无需调用。
      * 提供者发生变化时只更新对应覆盖边及受影响的候选。
      */
    def refreshChannel(
        channel: DenseRecipeChannel,
        state: DenseRecipeState,
        signals: DenseRecipeSignals
    ): Runtime =
      val channelIndex = channel.index
      val runtime = state.channelStates(channelIndex)

      val previous =
        activeProviders.getOrElse(channelIndex, -1)

      val next =
        if runtime.isRunning &&
            (channel.consumptionChannel ||
              signals.devices(channel.deviceIndex).hasPower)
        then
          channel.candidates(runtime.recipeIndex).environmentProviderIndex
        else -1

      if previous == next then this
      else
        val removed =
          if previous >= 0 then changeProvider(previous, -1)
          else this

        val added =
          if next >= 0 then removed.changeProvider(next, 1)
          else removed

        val nextProviders =
          if next >= 0 then
            added.activeProviders.updated(channelIndex, next)
          else
            added.activeProviders.removed(channelIndex)

        added.copy(activeProviders = nextProviders)

    /** provider 的覆盖只在首次激活和最后一次解除时改变。
      * 允许多个通道引用同一个已编译的 provider。
      */
    private def changeProvider(
        providerIndex: Int,
        delta: Int
    ): Runtime =
      val previous =
        providerCounts.getOrElse(providerIndex, 0)

      val next = previous + delta

      val nextCounts =
        if next == 0 then providerCounts.removed(providerIndex)
        else providerCounts.updated(providerIndex, next)

      val counted = copy(providerCounts = nextCounts)

      if previous == 0 || next == 0 then
        definition.coverageByProvider(providerIndex).foldLeft(counted) {
          (current, conditionIndex) =>
            current.changeCoverage(conditionIndex, delta)
        }
      else counted

    /** 多个 provider 可以覆盖同一个条件。
      * 只有覆盖计数穿越零点时才需要更新候选判定。
      */
    private def changeCoverage(
        conditionIndex: Int,
        delta: Int
    ): Runtime =
      val previous =
        coverageCounts.getOrElse(conditionIndex, 0)

      val next = previous + delta

      val nextCounts =
        if next == 0 then coverageCounts.removed(conditionIndex)
        else coverageCounts.updated(conditionIndex, next)

      if previous > 0 && next > 0 then
        copy(coverageCounts = nextCounts)
      else
        val affected =
          candidatesByCondition.getOrElse(
            conditionIndex,
            Vector.empty
          )

        val nextSatisfied =
          affected.foldLeft(satisfied) {
            case (matrix, (channelIndex, recipeIndex)) =>
              val row = matrix(channelIndex)

              val value =
                next > 0 ||
                  definition.conditionsByChannel(channelIndex)(
                    recipeIndex
                  ).exists(condition => nextCounts.contains(condition))

              if row(recipeIndex) == value then matrix
              else
                matrix.updated(
                  channelIndex,
                  row.updated(recipeIndex, value)
                )
          }

        copy(
          coverageCounts = nextCounts,
          satisfied = nextSatisfied
        )

  private def compile(
      definition: DenseRecipeEnvironment,
      channels: Vector[DenseRecipeChannel]
  ): Either[String, Runtime] =
    validate(definition, channels).map { _ =>
      val sourceIndices =
        channels.indices.iterator
          .filter(index => channels(index).providesEnvironment)
          .toVector

      val candidatesByCondition =
        definition.conditionsByChannel.zipWithIndex.iterator
          .flatMap { case (candidates, channelIndex) =>
            candidates.zipWithIndex.iterator.flatMap {
              case (conditions, recipeIndex) =>
                conditions.distinct.iterator.map { conditionIndex =>
                  conditionIndex -> (channelIndex, recipeIndex)
                }
            }
          }
          .toVector
          .groupMap(_._1)(_._2)

      val initialSatisfied =
        definition.conditionsByChannel.map { candidates =>
          candidates.map(_.isEmpty)
        }

      Runtime(
        definition = definition.copy(
          coverageByProvider =
            definition.coverageByProvider.map(_.distinct)
        ),
        sourceIndices = sourceIndices,
        candidatesByCondition = candidatesByCondition,
        activeProviders = Map.empty,
        providerCounts = Map.empty,
        coverageCounts = Map.empty,
        satisfied = initialSatisfied
      )
    }

  private def validate(
      definition: DenseRecipeEnvironment,
      channels: Vector[DenseRecipeChannel]
  ): Either[String, Unit] =
    val conditions = definition.conditionsByChannel
    val coverage = definition.coverageByProvider

    if conditions.size != channels.size then
      Left(
        s"Dense recipe environment has ${conditions.size} channel rows, " +
          s"expected ${channels.size}."
      )
    else
      val invalidRow =
        channels.indices.find { channelIndex =>
          conditions(channelIndex).size !=
            channels(channelIndex).candidates.size
        }

      val invalidCondition =
        conditions.indices.iterator
          .flatMap { channelIndex =>
            conditions(channelIndex).indices.iterator.flatMap {
              recipeIndex =>
                conditions(channelIndex)(recipeIndex).iterator
                  .filter(_ < 0)
                  .map { conditionIndex =>
                    (channelIndex, recipeIndex, conditionIndex)
                  }
            }
          }
          .nextOption()

      val invalidCoverage =
        coverage.indices.iterator
          .flatMap { providerIndex =>
            coverage(providerIndex).iterator
              .filter(_ < 0)
              .map(conditionIndex => (providerIndex, conditionIndex))
          }
          .nextOption()

      val invalidProvider =
        channels.indices.iterator
          .flatMap { channelIndex =>
            channels(channelIndex).candidates.zipWithIndex.iterator
              .map { case (recipe, recipeIndex) =>
                (
                  channelIndex,
                  recipeIndex,
                  recipe.environmentProviderIndex
                )
              }
              .filter { case (_, _, providerIndex) =>
                providerIndex < -1 || providerIndex >= coverage.size
              }
          }
          .nextOption()

      invalidRow match
        case Some(channelIndex) =>
          Left(
            s"Dense recipe environment channel $channelIndex has " +
              s"${conditions(channelIndex).size} candidate rows, " +
              s"expected ${channels(channelIndex).candidates.size}."
          )

        case None =>
          invalidCondition match
            case Some((channelIndex, recipeIndex, conditionIndex)) =>
              Left(
                s"Invalid Dense environment condition $conditionIndex " +
                  s"at channel $channelIndex recipe $recipeIndex."
              )

            case None =>
              invalidCoverage match
                case Some((providerIndex, conditionIndex)) =>
                  Left(
                    s"Invalid Dense environment coverage condition " +
                      s"$conditionIndex at provider $providerIndex."
                  )

                case None =>
                  invalidProvider match
                    case Some((channelIndex, recipeIndex, providerIndex)) =>
                      Left(
                        s"Invalid Dense environment provider $providerIndex " +
                          s"at channel $channelIndex recipe $recipeIndex."
                      )

                    case None =>
                      Right(())
