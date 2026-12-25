package services.simulation.dense

import cats.Monad
import cats.effect.{IO, IOApp}
import cats.effect.unsafe.{PollingSystem, SleepSystem}
import io.circe.Json
import io.circe.parser.parse
import io.circe.syntax.*

import java.io.{
  BufferedReader,
  BufferedWriter,
  InputStreamReader,
  OutputStreamWriter
}
import java.nio.charset.StandardCharsets

/** 独立配方阶段 JSONL 测试入口。
  *
  * 每行读取一个包含 phase 和 input 的 JSON 对象，
  * 执行一次独立配方阶段，按输入顺序输出一行紧凑的状态 JSON。
  *
  * 不跨行保存模拟状态。
  * 非法输入或执行失败时输出单行 error 对象，随后继续处理下一行。
  * 标准输出不包含日志、提示符或其他测试文本。
  */
object DenseRecipeJsonl extends IOApp.Simple:

  override protected def pollingSystem: PollingSystem =
    SleepSystem

  override def run: IO[Unit] =
    IO.blocking {
      val reader = new BufferedReader(
        new InputStreamReader(System.in, StandardCharsets.UTF_8)
      )
      val writer = new BufferedWriter(
        new OutputStreamWriter(System.out, StandardCharsets.UTF_8)
      )
      (reader, writer)
    }.flatMap { case (reader, writer) =>
      readLines(reader, writer)
    }

  private def readLines(
      reader: BufferedReader,
      writer: BufferedWriter
  ): IO[Unit] =
    Monad[IO].tailRecM[Unit, Unit](()) { _ =>
      IO.blocking(Option(reader.readLine())).flatMap {
        case None =>
          IO.pure[Either[Unit, Unit]](Right(()))

        case Some(line) =>
          processLine(line)
            .flatMap(output => writeLine(writer, output))
            .map[Either[Unit, Unit]](_ => Left(()))
      }
    }

  private def processLine(line: String): IO[String] =
    IO.delay {
      val decoded =
        for
          json <- parse(line)
          phase <- json.hcursor.get[String]("phase")
          input <- json.hcursor.get[DenseRecipeTickInput]("input")
        yield (phase, input)

      decoded match
        case Left(error) =>
          errorJson(error)

        case Right((phase, input)) =>
          DenseRecipeKernel.run(input, Vector(phase)).fold(
            message => Json.obj("error" -> Json.fromString(message)).noSpaces,
            result => result.state.asJson.noSpaces
          )
    }.handleError(error => errorJson(error))

  private def errorJson(error: Throwable): String =
    val message =
      Option(error.getMessage).getOrElse(error.getClass.getName)

    Json.obj(
      "error" -> Json.fromString(message)
    ).noSpaces

  private def writeLine(
      writer: BufferedWriter,
      line: String
  ): IO[Unit] =
    IO.blocking {
      writer.write(line)
      writer.newLine()
      writer.flush()
    }
