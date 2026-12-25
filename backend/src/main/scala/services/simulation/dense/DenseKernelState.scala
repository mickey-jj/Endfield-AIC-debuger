package services.simulation.dense

import io.circe.{Decoder, Encoder}

/** 下一拍开始前的完整运行状态。
  *
  * transport.tick 为从 0 开始的物理相位。
  * recipeTickInput.tick 为从 1 开始的模拟拍号。
  *
  * transport 保留显式物流拓扑、路由游标及物理库存。
  * recipeTickInput 保留预编译生产规则、通道顺序及运行状态。
  * 两份库存和组件物品必须在拍边界保持一致。
  *
  * randomSeed 为当前运行会话的无符号 xorshift32 状态。
  * randomDrawLimit 为预编译规则允许的单拍随机调用次数上界。
  * None 适用于每次通道访问至多执行一次随机选择的规则。
  * 存在多个独立随机选择组时，由规则编译端提供明确上界。
  *
  * randomValues 是单拍临时样本，下一拍由 kernel 重新生成。
  */
final case class DenseKernelState(
    transport: DenseTransportInput,
    recipeTickInput: DenseRecipeTickInput,
    randomSeed: Long = DenseKernelRandom.InitialSeed,
    randomDrawLimit: Option[Int] = None
):
  /** 在拍边界接入库存转化、作物、区域结算等外部结果。
    * 同时更新物流和加工库存，保持生产规则及路由游标不变。
    */
  def withRecipeState(updated: DenseRecipeState): DenseKernelState =
    copy(
      transport = transport.copy(
        storage = updated.storage,
        componentItems = updated.componentItems
      ),
      recipeTickInput = recipeTickInput.copy(state = updated)
    )

  /** 替换已经解析完成的库存及组件物品。 */
  def withInventory(
      storage: Vector[DenseStorage],
      componentItems: Vector[Int]
  ): DenseKernelState =
    withRecipeState(
      recipeTickInput.state.copy(
        storage = storage,
        componentItems = componentItems
      )
    )

object DenseKernelState:
  given Decoder[DenseKernelState] =
    Decoder.forProduct4(
      "transport",
      "recipeTickInput",
      "randomSeed",
      "randomDrawLimit"
    )(DenseKernelState.apply)

  given Encoder.AsObject[DenseKernelState] =
    Encoder.forProduct4(
      "transport",
      "recipeTickInput",
      "randomSeed",
      "randomDrawLimit"
    )((state: DenseKernelState) =>
      (
        state.transport,
        state.recipeTickInput,
        state.randomSeed,
        state.randomDrawLimit
      )
    )

  /** 创建新运行。首次加工拍号为 1，对应物流物理相位 0。
    *
    * 以传入的加工运行状态作为初始库存来源。
    * 继续既有运行时直接使用上次返回的 DenseKernelState。
    */
  def initial(
      transport: DenseTransportInput,
      recipeTickInput: DenseRecipeTickInput,
      randomDrawLimit: Option[Int] = None
  ): DenseKernelState =
    val initialRecipe = recipeTickInput.copy(
      tick = 1,
      randomValues = Vector.empty
    )

    DenseKernelState(
      transport = transport.copy(
        tick = 0,
        storage = initialRecipe.state.storage,
        componentItems = initialRecipe.state.componentItems
      ),
      recipeTickInput = initialRecipe,
      randomSeed = DenseKernelRandom.InitialSeed,
      randomDrawLimit = randomDrawLimit
    )
