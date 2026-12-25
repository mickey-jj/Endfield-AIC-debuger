package services.simulation.dense

import cats.effect.{ExitCode, IO, IOApp, Resource}
import io.circe.parser.parse
import java.nio.file.{Files, Path}

object DenseBlueprintTraceMain extends IOApp:
  override def run(args: List[String]): IO[ExitCode] =
    val trace = args match
      case List(input, duration, output) =>
        for
          seconds <- DenseSimulation.checked(duration.toIntOption.filter(n => n >= 1)
            .toRight("秒数必须为正整数"))
          catalog <- DenseSimulation.catalog
          text <- IO.blocking(Files.readString(Path.of(input)))
          blueprint <- IO.fromEither(parse(text.stripPrefix("\uFEFF")))
          assembly <- DenseSimulation.checked(DenseNativeRunAssembly.assemble(catalog, blueprint))
          _ <- Resource.fromAutoCloseable(IO.blocking(Files.newBufferedWriter(Path.of(output)))).use { writer =>
            DenseSimulation.fold(assembly, catalog, seconds, ()) { (_, frame) =>
              IO.blocking(writer.write(frame.noSpaces + "\n"))
            }
          }
        yield ExitCode.Success
      case _ => IO.raiseError(new IllegalArgumentException("需要蓝图路径、仿真秒数和输出路径"))
    trace.handleErrorWith(error => IO.blocking(System.err.println(s"Dense 逐拍入口失败：${error.getMessage}")).as(ExitCode.Error))
