package services.simulation.dense

import cats.Monad
import cats.effect.{IO, IOApp}
import cats.effect.unsafe.{PollingSystem, SleepSystem}
import io.circe.{Decoder, DecodingFailure, HCursor, Json}
import io.circe.parser.parse
import io.circe.syntax.*

import java.io.{BufferedReader, InputStreamReader}
import java.nio.charset.StandardCharsets

/** 独立 JSONL 测试入口。
  *
  * 对应 MIT 上游固定提交 46b0491749740b232f9bc352a1990c6135a6c1b1。
  *
  * 支持三种输入形式：
  *   - 完整 DenseTransportInput，独立执行一次运输阶段。
  *   - setup 包装的完整 DenseTransportInput，替换不可变模板并返回 ready。
  *   - frame 包装的动态字段，基于当前模板创建快照并执行运输阶段。
  *
  * 完整输入和 setup 均通过 decodeOptional 解码四个准入附加字段。
  * frame 可通过 slotIgnoreStock 和 admissionCounters 覆盖模板中的对应值。
  * 未提供的可选动态字段沿用模板值，其他静态字段保持不变。
  *
  * 仅成功解码的 setup 可以替换模板。
  * 不缓存运输结果，不将执行后的库存、游标或准入计数写回模板。
  * 非法输入或执行异常输出单行 error 对象，并保留原有模板。
  * 标准输出不包含日志、提示符或其他测试文本。
  */
object DenseTransportJsonl extends IOApp.Simple:

  private type Snapshot = (
      DenseTransportInput,
      Option[DenseTransportAdmissionInput]
  )

  private type Template = Option[Snapshot]

  override protected def pollingSystem: PollingSystem = SleepSystem

  override def run: IO[Unit] =
    IO.blocking(
      new BufferedReader(
        new InputStreamReader(System.in, StandardCharsets.UTF_8)
      )
    ).flatMap(readLines)

  private def readLines(reader: BufferedReader): IO[Unit] =
    Monad[IO].tailRecM[Template, Unit](None) { template =>
      IO.blocking(Option(reader.readLine())).flatMap {
        case None =>
          IO.pure[Either[Template, Unit]](Right(()))

        case Some(line) =>
          processLine(line, template).flatMap { case (nextTemplate, output) =>
            writeLine(output)
              .map[Either[Template, Unit]](_ => Left(nextTemplate))
          }
      }
    }

  private def processLine(
      line: String,
      template: Template
  ): IO[(Template, String)] =
    IO.delay {
      parse(line).flatMap(json => processJson(json.hcursor, template)) match
        case Left(error) =>
          (template, errorJson(error.getMessage))

        case Right(response) =>
          response
    }.handleError { error =>
      (
        template,
        errorJson(
          Option(error.getMessage).getOrElse(error.getClass.getName)
        )
      )
    }

  private def processJson(
      cursor: HCursor,
      template: Template
  ): Decoder.Result[(Template, String)] =
    val setup = cursor.downField("setup")
    val frame = cursor.downField("frame")

    (setup.success, frame.success) match
      case (Some(_), Some(_)) =>
        Left(
          DecodingFailure(
            "setup and frame cannot appear in the same input",
            cursor.history
          )
        )

      case (Some(setupCursor), None) =>
        decodeSnapshot(setupCursor).map { snapshot =>
          (
            Some(snapshot),
            Json.obj("ready" -> Json.fromBoolean(true)).noSpaces
          )
        }

      case (None, Some(frameCursor)) =>
        for
          base <- template.toRight(
            DecodingFailure(
              "frame requires a successful setup",
              frameCursor.history
            )
          )
          snapshot <- decodeFrame(frameCursor, base)
        yield (template, execute(snapshot))

      case (None, None) =>
        decodeSnapshot(cursor).map { snapshot =>
          (template, execute(snapshot))
        }

  private def decodeSnapshot(
      cursor: HCursor
  ): Decoder.Result[Snapshot] =
    for
      input <- cursor.as[DenseTransportInput]
      admission <- DenseTransportAdmissionInput.decodeOptional(cursor)
    yield (input, admission)

  private def decodeFrame(
      cursor: HCursor,
      base: Snapshot
  ): Decoder.Result[Snapshot] =
    val (baseInput, baseAdmission) = base

    for
      tick <- cursor.get[Int]("tick")
      storage <- cursor.get[Vector[DenseStorage]]("storage")
      cursors <- cursor.get[Vector[Int]]("cursors")
      componentItems <- cursor.get[Vector[Int]]("componentItems")
      slotIgnoreStock <- decodeOverride(
        cursor,
        "slotIgnoreStock",
        baseInput.slotIgnoreStock
      )
      admissionCounters <-
        cursor.get[Option[Vector[DenseTransportAdmissionCounter]]](
          "admissionCounters"
        )
      input = baseInput.copy(
        tick = tick,
        storage = storage,
        cursors = cursors,
        componentItems = componentItems,
        slotIgnoreStock = slotIgnoreStock
      )
      admission = baseAdmission.map { current =>
        admissionCounters match
          case Some(counters) =>
            current.copy(counters = counters)

          case None =>
            current
      }
    yield (input, admission)

  private def decodeOverride[A: Decoder](
      cursor: HCursor,
      field: String,
      default: A
  ): Decoder.Result[A] =
    cursor.get[Option[A]](field).map(_.getOrElse(default))

  private def execute(snapshot: Snapshot): String =
    snapshot match
      case (input, None) =>
        DenseTransport.run(input).asJson.noSpaces

      case (input, Some(admission)) =>
        DenseTransport
          .run(input, DenseTransportAdmission.allow(admission))
          .asJson
          .noSpaces

  private def errorJson(message: String): String =
    Json.obj(
      "error" -> Json.fromString(message)
    ).noSpaces

  private def writeLine(line: String): IO[Unit] =
    IO.blocking {
      System.out.println(line)
      System.out.flush()
    }
