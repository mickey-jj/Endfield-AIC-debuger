package services.simulation.dense

import scala.annotation.tailrec

/** 对应上游共享 selectProbabilisticRecipe 的选择规则。
  * 随机状态由调用方持有，单候选和确定性路径不消耗随机样本。
  */
private[dense] object DenseRecipeSelection:

  final case class Candidate(
      recipeIndex: Int,
      recipe: DenseRecipeProgram,
      reservations: Vector[DenseRecipeReservation]
  )

  final case class Selected(
      candidate: Candidate,
      randomValuesConsumed: Int
  )

  def select(
      candidates: Vector[Candidate],
      randomValues: Vector[Double],
      randomOffset: Int
  ): Either[String, Selected] =
    candidates.headOption match
      case None =>
        Left("Dense recipe selection requires an executable candidate.")

      case Some(first) if candidates.size == 1 =>
        Right(Selected(first, 0))

      case Some(_) =>
        val firstOrdinary =
          candidates.find(_.recipe.probability.isEmpty)

        val weighted =
          candidates.flatMap { candidate =>
            candidate.recipe.probability.map(probability =>
              (candidate, probability)
            )
          }

        val (maximum, total) =
          weighted.foldLeft((0.0, 0.0)) {
            case ((maximum, total), (_, probability)) =>
              (math.max(maximum, probability), total + probability)
          }

        if maximum == 0.0 then
          firstOrdinary
            .map(candidate => Selected(candidate, 0))
            .toRight(
              "Dense recipe selection has no positive weight or ordinary candidate."
            )
        else
          randomValues.lift(randomOffset) match
            case None =>
              Left(
                s"Dense recipe random sample missing at offset $randomOffset."
              )

            case Some(sample)
                if !sample.isFinite || sample < 0.0 || sample >= 1.0 =>
              Left(
                s"Dense recipe random sample at offset $randomOffset must be in [0, 1)."
              )

            case Some(sample) =>
              firstOrdinary match
                case Some(ordinary) if total <= 1.0 =>
                  val selected =
                    chooseWeighted(
                      weighted = weighted,
                      target = sample,
                      divisor = 1.0,
                      fallback = ordinary
                    )

                  Right(Selected(selected, 1))

                case _ =>
                  val scaledTotal =
                    weighted.foldLeft(0.0) {
                      case (sum, (_, probability)) =>
                        sum + probability / maximum
                    }

                  weighted.lastOption match
                    case None =>
                      Left(
                        "Dense recipe weighted selection has no weighted candidate."
                      )

                    case Some((last, _)) =>
                      val selected =
                        chooseWeighted(
                          weighted = weighted,
                          target = sample * scaledTotal,
                          divisor = maximum,
                          fallback = last
                        )

                      Right(Selected(selected, 1))

  /** 半开区间边界归下一候选。
    * 归一化选择的浮点尾差只允许回退到最后一个概率候选。
    */
  private def chooseWeighted(
      weighted: Vector[(Candidate, Double)],
      target: Double,
      divisor: Double,
      fallback: Candidate
  ): Candidate =
    @tailrec
    def loop(index: Int, cumulative: Double): Candidate =
      if index >= weighted.size then fallback
      else
        val (candidate, probability) = weighted(index)
        val next = cumulative + probability / divisor

        if target < next then candidate
        else loop(index + 1, next)

    loop(0, 0.0)
