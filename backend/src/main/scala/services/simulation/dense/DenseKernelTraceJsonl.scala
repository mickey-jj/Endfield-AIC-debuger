package services.simulation.dense

import cats.Monad
import cats.effect.{ExitCode, IO, IOApp}
import cats.effect.unsafe.{PollingSystem, SleepSystem}
import cats.syntax.all.*
import io.circe.Json
import io.circe.parser.decode
import io.circe.syntax.*
import scala.util.boundary
import scala.util.boundary.break

/** 使用原生 DenseKernel 阶段连续执行独立场景。
  *
  * 相位顺序对齐 MIT 上游
  * 46b0491749740b232f9bc352a1990c6135a6c1b1。
  *
  * 标准输入仅接收一行初始快照。
  * 每拍使用上一拍返回的 DenseKernelState 和准入口计数器。
  * 设备传送相位、整秒判定及批量供货使用物流物理相位。
  * 准入口窗口使用从 1 开始的连续模拟拍号。
  *
  * 每拍先推进准入口窗口，再执行生产、供货及运输仲裁，
  * 最后按实际提交移动的顺序结算准入口计数器。
  *
  * 准入口状态仅在 Trace 内部持有，保持原有输出行结构。
  * 不接收外部逐拍信号、计数器或运输事件。
  */
object DenseKernelTraceJsonl extends IOApp:

  override protected def pollingSystem: PollingSystem =
    SleepSystem

  /** 跨拍保持不变的初始条件。 */
  private final case class Configuration(
      seed: DenseRecipeSignals,
      devicePeriods: Vector[Int],
      sources: Vector[DenseBatchSource],
      ticksPerSecond: Int
  )

  /** 每次成功执行一拍后整体替换的不可变状态。 */
  private final case class TraceState(
      kernel: DenseKernelState,
      admission: Option[DenseKernelTraceAdmission],
      completedTicks: Long,
      remaining: Int
  )

  private final case class TraceStep(
      next: TraceState,
      row: Json
  )

  override def run(args: List[String]): IO[ExitCode] =
    IO.readLine
      .flatMap { line =>
        val initialized =
          for
            input <- decode[DenseKernelTraceInput](line)
              .leftMap(_.getMessage)
            _ <- validate(input)
            initial <- initialize(input)
          yield initial

        initialized match
          case Left(message) =>
            fail(message)

          case Right((configuration, initial)) =>
            trace(configuration, initial)
      }
      .handleErrorWith { error =>
        fail(
          Option(error.getMessage)
            .filter(_.nonEmpty)
            .getOrElse(error.getClass.getSimpleName)
        )
      }

  private def validate(
      input: DenseKernelTraceInput
  ): Either[String, Unit] =
    val recipe = input.state.recipeTickInput

    if input.ticks < 0 then
      Left("ticks 不能为负数")
    else if recipe.standardTickRate <= 0 then
      Left("standardTickRate 必须大于 0")
    else if input.devicePeriods.size != recipe.signals.devices.size then
      Left(
        s"devicePeriods 数量 ${input.devicePeriods.size} 与设备数量 ${recipe.signals.devices.size} 不一致"
      )
    else if recipe.signalsAfterTransitions.nonEmpty then
      Left("隔离场景不支持 signalsAfterTransitions 动态条件更新")
    else
      Right(())

  private def initialize(
      input: DenseKernelTraceInput
  ): Either[String, (Configuration, TraceState)] =
    val recipe = input.state.recipeTickInput
    val transport = input.state.transport

    val configuration = Configuration(
      seed = recipe.signals,
      devicePeriods = input.devicePeriods,
      sources = input.sources,
      ticksPerSecond = recipe.standardTickRate
    )

    val completedTicks = transport.tick.toLong

    val admission =
      input.admission.traverse { snapshot =>
        if completedTicks < 0L ||
            completedTicks > Int.MaxValue.toLong - input.ticks.toLong
        then
          Left("准入口模拟拍号超出 Int 范围")
        else
          DenseKernelTraceAdmission.initialize(
            input = snapshot,
            edgeCount = transport.edges.size,
            storageCount = transport.storage.size,
            completedTicks = completedTicks.toInt,
            ticksPerSecond = configuration.ticksPerSecond
          )
      }

    admission.map { initialAdmission =>
      val initial = TraceState(
        kernel = input.state,
        admission = initialAdmission,
        completedTicks = completedTicks,
        remaining = input.ticks
      )

      (configuration, initial)
    }

  /** 固定初始外部条件，仅重新计算与物理相位有关的字段。 */
  private def signalsAt(
      seed: DenseRecipeSignals,
      devicePeriods: Vector[Int],
      physicalTick: Int,
      rate: Int
  ): DenseRecipeSignals =
    val devices = seed.devices.zip(devicePeriods).map {
      case (device, period) =>
        device.copy(
          transferPhase =
            period <= 1 || physicalTick % period == 0
        )
    }

    seed.copy(
      devices = devices,
      wholeSecondTick = Some(physicalTick % rate == 0)
    )

  /** 纯函数单拍结算。
    *
    * 阶段接口直接返回 DenseRecipeTickResult，
    * 使用局部 boundary 将配方阶段的失败恢复为 Either。
    * 任一阶段失败时不产生新的 TraceState。
    */
  private def step(
      configuration: Configuration,
      current: TraceState
  ): Either[String, TraceStep] =
    boundary[Either[String, TraceStep]] {
      val kernel = current.kernel
      val nextTick = current.completedTicks + 1L

      val prepared =
        current.admission
          .traverse { admission =>
            admission.prepare(
              tick = nextTick.toInt,
              ticksPerSecond = configuration.ticksPerSecond
            )
          }
          .fold(
            message => break(Left(message)),
            identity
          )

      val signals = signalsAt(
        seed = configuration.seed,
        devicePeriods = configuration.devicePeriods,
        physicalTick = kernel.transport.tick,
        rate = configuration.ticksPerSecond
      )

      def recipeResult(
          result: Either[String, DenseRecipeTickResult]
      ): DenseRecipeTickResult =
        result match
          case Left(message) => break(Left(message))
          case Right(value)  => value

      given phases: DenseKernelStages =
        new DenseKernelStages(
          advanceRunning = recipe =>
            recipeResult(
              DenseRecipeKernel.advanceRunning(recipe)
            ),
          transport = transportInput =>
            prepared match
              case None =>
                DenseTransport.run(transportInput)

              case Some(admission) =>
                DenseTransport.run(
                  transportInput,
                  admission.allow
                ),
          settleWaiting = recipe =>
            recipeResult(
              DenseRecipeKernel.settleWaiting(recipe)
            ),
          startIdle = recipe =>
            recipeResult(
              DenseRecipeKernel.startIdle(recipe)
            ),
          beforeTransport = transportInput =>
            DenseBatchSources.run(
              transport = transportInput,
              sources = configuration.sources,
              ticksPerSecond = configuration.ticksPerSecond
            )
        )

      val result =
        DenseKernel
          .step(
            kernel,
            signals,
            Vector.empty[DenseRecipeSignals]
          )
          .fold(
            message => break(Left(message)),
            identity
          )

      val settledAdmission =
        prepared.traverse { admission =>
          val edges = result.transport.moves.map(_.edge)

          admission.recordEdges(edges)
        }

      settledAdmission.map { admission =>
        val next = TraceState(
          kernel = result.state,
          admission = admission,
          completedTicks = nextTick,
          remaining = current.remaining - 1
        )

        TraceStep(
          next = next,
          row = DenseKernelTraceRow.fromResult(result).asJson
        )
      }
    }

  /** 逐拍输出，不累积历史快照。 */
  private def trace(
      configuration: Configuration,
      initial: TraceState
  ): IO[ExitCode] =
    Monad[IO].tailRecM[TraceState, ExitCode](initial) { current =>
      if current.remaining == 0 then
        IO.pure(Right(ExitCode.Success))
      else
        IO.delay(step(configuration, current)).flatMap {
          case Left(message) =>
            fail(message).map(code => Right(code))

          case Right(result) =>
            IO.println(result.row.noSpaces)
              .map(_ => Left(result.next))
        }
    }

  private def fail(message: String): IO[ExitCode] =
    IO.println(
      Json.obj("error" -> Json.fromString(message)).noSpaces
    ).map(_ => ExitCode.Error)
