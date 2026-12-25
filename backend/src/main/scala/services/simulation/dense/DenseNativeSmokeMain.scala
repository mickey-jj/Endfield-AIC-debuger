package services.simulation.dense

/** Scala Native 独立冒烟测试入口。
  *
  * 直接调用现有 DenseKernelSmokeTest.main，保留全部断言及失败行为。
  */
object DenseNativeSmokeMain:

  def main(args: Array[String]): Unit =
    DenseKernelSmokeTest.main(args)
