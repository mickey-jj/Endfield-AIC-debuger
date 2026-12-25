package services.simulation.dense

import cats.effect.{IO, IOApp}
import cats.effect.unsafe.{PollingSystem, SleepSystem}

/** 独立模块断言入口。
  *
  * 执行已有的运输准入断言。
  * 断言失败时由 Cats Effect 传播错误并以非零退出码结束。
  */
object DenseModuleAssertionsMain extends IOApp.Simple:

  override protected def pollingSystem: PollingSystem =
    SleepSystem

  override def run: IO[Unit] =
    IO.blocking {
      DenseAdmissionAssertions.run()
    }
