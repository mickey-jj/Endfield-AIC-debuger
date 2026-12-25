package services.simulation.dense

/** 已有独立物流及加工算法的纯函数绑定。
  *
  * 运行时注入实际阶段函数，算法绑定不进入 JSON 运行状态。
  * 每个函数只处理本阶段，物理相位和模拟拍号由 DenseKernel 推进。
  *
  * advanceRunning 接收拍开始时的外部条件。
  * beforeTransport 接收推进生产进度后的实际库存，可执行批量供货。
  * transport 接收完成传送前处理后的实际库存。
  * settleWaiting 接收完成外部传送后的实际库存。
  * startIdle 接收等待输出结算后的通道状态及剩余随机样本。
  *
  * 状态机、许可、环境刷新可通过 signalsAfterTransitions 接入。
  * 需要更细粒度的同步时可以在绑定阶段函数时组合对应实现。
  * 区域存入事件由调用方消费，kernel 不模拟区域调度或仓库结算。
  */
final class DenseKernelStages(
    val advanceRunning: DenseRecipeTickInput => DenseRecipeTickResult,
    val transport: DenseTransportInput => DenseTransportResult,
    val settleWaiting: DenseRecipeTickInput => DenseRecipeTickResult,
    val startIdle: DenseRecipeTickInput => DenseRecipeTickResult,
    val beforeTransport: DenseTransportInput => DenseTransportInput =
      identity[DenseTransportInput]
)
