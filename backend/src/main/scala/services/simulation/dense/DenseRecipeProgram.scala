package services.simulation.dense

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

/** 已编译的加工配方。
  *
  * environmentProviderIndex 对应上游 environmentBinding.providerIndex。
  * 环境条件的实际判定由 DenseRecipeSignals.environmentSatisfied 注入。
  *
  * warehouseOutputAmounts 可注入上游 cultivation.outputAmount 的结果，
  * 按 outputs 的顺序排列。None 表示使用原始产量。
  *
  * powerOutput 保留上游元数据，电网计算由调用方完成。
  */
final case class DenseRecipeProgram(
    recipeId: String,
    recipeType: String,
    durationTicks: Int,
    inputs: Vector[DenseRecipeItemRule],
    outputs: Vector[DenseRecipeItemRule],
    probability: Option[Double] = None,
    environmentProviderIndex: Int = -1,
    warehouseOutput: Boolean = false,
    warehouseSubmit: Boolean = false,
    powerOutput: Double = 0.0,
    warehouseOutputAmounts: Option[Vector[Int]] = None
)

object DenseRecipeProgram:
  val ReservedItem: String = "reserved-item"
  val ImmediateConsume: String = "immediate-consume"

  given Codec.AsObject[DenseRecipeProgram] =
    deriveCodec[DenseRecipeProgram]

  /** 对应上游 compareRecipeEfficiency。
    * 已经从 kernel 导出的 candidates 应直接保留原顺序，
    * 避免改变运行时 recipeIndex 和状态机请求索引。
    */
  def sortByEfficiency(
      candidates: Vector[DenseRecipeProgram]
  ): Vector[DenseRecipeProgram] =
    candidates.sortBy { recipe =>
      val outputAmount =
        recipe.outputs.foldLeft(0L)((sum, rule) => sum + rule.amount.toLong)
      val inputAmount =
        recipe.inputs.foldLeft(0L)((sum, rule) => sum + rule.amount.toLong)

      (-outputAmount, inputAmount, recipe.recipeId)
    }

  /** 构造上游动态传送带或管道候选。
    * durationTicks 应由拓扑编译阶段完成精确的时间换算。
    */
  def dynamicTransport(
      definitionId: String,
      isBelt: Boolean,
      durationTicks: Int
  ): DenseRecipeProgram =
    val suffix =
      if isBelt then "dynamic-belt-transfer"
      else "dynamic-pipe-transfer"

    DenseRecipeProgram(
      recipeId = s"$definitionId:$suffix",
      recipeType = ReservedItem,
      durationTicks = durationTicks,
      inputs = Vector(
        DenseRecipeItemRule(DenseRecipeItemRule.AnyItem, -1, 1)
      ),
      outputs = Vector(
        DenseRecipeItemRule(DenseRecipeItemRule.SameAsInput, -1, 1)
      )
    )
