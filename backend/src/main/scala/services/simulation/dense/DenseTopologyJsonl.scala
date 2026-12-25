package services.simulation.dense

import cats.Monad
import cats.effect.{ExitCode, IO, IOApp}
import io.circe.Json
import io.circe.parser.parse
import io.circe.syntax.*

import java.io.{BufferedReader, InputStreamReader, OutputStreamWriter}
import java.nio.charset.StandardCharsets
import java.nio.file.{Files, Path, Paths}

/**
 * 静态物理拓扑及可选运行节点拓扑编译器的 UTF-8 JSONL 入口。
 *
 * MIT 上游固定提交 46b0491749740b232f9bc352a1990c6135a6c1b1。
 *
 * 启动参数：
 *   catalogPath                  仅输出物理拓扑，兼容原有协议。
 *   catalogPath --runtime-nodes  同时输出物理拓扑和运行节点拓扑。
 *
 * 启动时仅加载并解码一次静态目录。
 * 物理模式支持包含 definitions 和 rules 的对象及旧版实体定义数组。
 * 运行节点模式要求静态目录对象额外包含 itemDomains 字段。
 *
 * itemDomains 来自固定版上游静态 item registry，
 * 使用与端口 acceptRule.flags 相同的物品域位掩码。
 *
 * 每行输入一个原始蓝图绝对路径，每行输出完整拓扑或错误对象。
 * 不读取上游动态结果，不执行仿真。
 */
object DenseTopologyJsonl extends IOApp:
  private val Utf8 = StandardCharsets.UTF_8

  /**
   * JSONL 入口持有的不可变编译输入。
   *
   * 保留已有 DenseCatalogInput 及其解码规则。
   * None 表示仅编译物理拓扑。
   * Some 表示使用静态物品域目录继续编译运行节点拓扑。
   */
  private final case class CompilationInput(
      catalog: DenseCatalogInput,
      itemDomains: Option[Map[String, Int]]
  )

  private def errorJson(message: String): Json =
    Json.obj("error" -> Json.fromString(message))

  private def errorMessage(error: Throwable): String =
    Option(error.getMessage)
      .filter(_.nonEmpty)
      .getOrElse(error.getClass.getName)

  private def readUtf8(path: Path): IO[String] =
    IO.blocking {
      Files.readString(path, Utf8)
    }

  private def writeUtf8(
      writer: OutputStreamWriter,
      line: String
  ): IO[Unit] =
    IO.blocking {
      writer.write(line)
      writer.write("\n")
      writer.flush()
    }

  /** 从同一个静态目录 JSON 对象解码实体目录及静态物品域。 */
  private def decodeRuntimeCatalog(
      text: String
  ): Either[String, CompilationInput] =
    for
      json <- parse(text.stripPrefix("\uFEFF"))
        .left.map { error =>
          s"静态目录 JSON 解析失败，${errorMessage(error)}"
        }

      _ <- Either.cond(
        json.isObject,
        (),
        "运行节点模式要求静态目录为包含 definitions 和 itemDomains 的 JSON 对象"
      )

      catalog <- json.as[DenseCatalogInput]
        .left.map { error =>
          s"静态实体目录解码失败，${errorMessage(error)}"
        }

      itemDomains <- json.hcursor.get[Map[String, Int]]("itemDomains")
        .left.map { error =>
          s"静态物品域 itemDomains 解码失败，${errorMessage(error)}"
        }
    yield CompilationInput(
      catalog = catalog,
      itemDomains = Some(itemDomains)
    )

  /** 启动时读取一次静态目录，按所选模式构造不可变编译输入。 */
  private def loadCompilationInput(
      catalogPath: String,
      runtimeNodes: Boolean,
      readFile: Path => IO[String]
  ): IO[Either[String, CompilationInput]] =
    IO.defer {
      val path = Paths.get(catalogPath)

      readFile(path).map { text =>
        if runtimeNodes then
          decodeRuntimeCatalog(text)
        else
          DenseTopologyCompiler
            .decodeCatalogInput(text)
            .map { catalog =>
              CompilationInput(
                catalog = catalog,
                itemDomains = None
              )
            }
      }
    }.handleError { error =>
      Left(s"静态实体目录加载失败，${errorMessage(error)}")
    }

  /** 保留原有静态实体目录加载入口。 */
  private[dense] def loadCatalog(
      catalogPath: String,
      readFile: Path => IO[String]
  ): IO[Either[String, DenseCatalogInput]] =
    loadCompilationInput(
      catalogPath = catalogPath,
      runtimeNodes = false,
      readFile = readFile
    ).map(_.map(_.catalog))

  /**
   * 每个原始蓝图仅解析一次并编译一次物理拓扑。
   *
   * 运行节点模式直接复用物理拓扑，调用两参数编译入口，
   * 将静态物品目录中的全部物品视为活跃物品。
   */
  private def compileBlueprint(
      text: String,
      input: CompilationInput
  ): Either[String, Json] =
    for
      document <- DenseTopologyCompiler.decodeBlueprint(
        text.stripPrefix("\uFEFF")
      )

      topology <- DenseTopologyCompiler.compile(
        document,
        input.catalog
      )
    yield
      input.itemDomains match
        case None =>
          topology.asJson

        case Some(itemDomains) =>
          val runtime = DenseRuntimeNodeCompiler.compile(
            topology = topology,
            itemDomains = itemDomains
          )

          Json.obj(
            "physical" -> topology.asJson,
            "runtime" -> runtime.asJson
          )

  /** 使用完整静态目录及其规则编译单个原始蓝图。 */
  private[dense] def compileBlueprint(
      text: String,
      catalog: DenseCatalogInput
  ): Either[String, Json] =
    compileBlueprint(
      text,
      CompilationInput(
        catalog = catalog,
        itemDomains = None
      )
    )

  /** 使用静态物品域目录同时编译物理拓扑和运行节点拓扑。 */
  private[dense] def compileBlueprint(
      text: String,
      catalog: DenseCatalogInput,
      itemDomains: Map[String, Int]
  ): Either[String, Json] =
    compileBlueprint(
      text,
      CompilationInput(
        catalog = catalog,
        itemDomains = Some(itemDomains)
      )
    )

  /** 兼容原有传入实体定义数组的调用方。 */
  private[dense] def compileBlueprint(
      text: String,
      catalog: Vector[EntityDefinition]
  ): Either[String, Json] =
    compileBlueprint(
      text,
      DenseCatalogInput(catalog)
    )

  /** 每个请求独立处理，文件读取及编译失败不会中断后续请求。 */
  private def processLine(
      line: String,
      input: CompilationInput,
      readFile: Path => IO[String]
  ): IO[String] =
    IO.defer {
      if line.isBlank then
        IO.pure(errorJson("蓝图路径不能为空").noSpaces)
      else
        val path = Paths.get(line)

        if !path.isAbsolute then
          IO.pure(errorJson("蓝图路径必须为绝对路径").noSpaces)
        else
          readFile(path).map { text =>
            compileBlueprint(text, input)
              .fold(errorJson, json => json)
              .noSpaces
          }
    }.handleError { error =>
      errorJson(
        s"蓝图处理失败，${errorMessage(error)}"
      ).noSpaces
    }

  private[dense] def processLine(
      line: String,
      catalog: DenseCatalogInput,
      readFile: Path => IO[String]
  ): IO[String] =
    processLine(
      line,
      CompilationInput(
        catalog = catalog,
        itemDomains = None
      ),
      readFile
    )

  private[dense] def processLine(
      line: String,
      catalog: Vector[EntityDefinition],
      readFile: Path => IO[String]
  ): IO[String] =
    processLine(
      line,
      DenseCatalogInput(catalog),
      readFile
    )

  /** 通过 IO 的 tailRecM 顺序消费请求，直到标准输入结束。 */
  private def serve(
      input: CompilationInput,
      readLine: IO[Option[String]],
      writeLine: String => IO[Unit],
      readFile: Path => IO[String]
  ): IO[Unit] =
    Monad[IO].tailRecM[Unit, Unit](()) { _ =>
      readLine.flatMap {
        case None =>
          IO.pure(Right(()))

        case Some(line) =>
          processLine(line, input, readFile)
            .flatMap(writeLine)
            .map(_ => Left(()))
      }
    }

  private[dense] def serve(
      catalog: DenseCatalogInput,
      readLine: IO[Option[String]],
      writeLine: String => IO[Unit],
      readFile: Path => IO[String]
  ): IO[Unit] =
    serve(
      CompilationInput(
        catalog = catalog,
        itemDomains = None
      ),
      readLine,
      writeLine,
      readFile
    )

  private[dense] def serve(
      catalog: Vector[EntityDefinition],
      readLine: IO[Option[String]],
      writeLine: String => IO[Unit],
      readFile: Path => IO[String]
  ): IO[Unit] =
    serve(
      DenseCatalogInput(catalog),
      readLine,
      writeLine,
      readFile
    )

  /** 仅接受静态目录路径及可选的运行节点编译开关。 */
  private def parseArgs(
      args: List[String]
  ): Either[String, (String, Boolean)] =
    args match
      case catalogPath :: Nil
          if !catalogPath.isBlank && catalogPath != "--runtime-nodes" =>
        Right((catalogPath, false))

      case catalogPath :: "--runtime-nodes" :: Nil
          if !catalogPath.isBlank && catalogPath != "--runtime-nodes" =>
        Right((catalogPath, true))

      case _ =>
        Left("启动参数必须为静态目录 JSON 文件路径，可选追加 --runtime-nodes")

  /** 可注入文件读取和标准输入输出，便于独立测试 JSONL 协议。 */
  private[dense] def program(
      args: List[String],
      readLine: IO[Option[String]],
      writeLine: String => IO[Unit],
      readFile: Path => IO[String]
  ): IO[ExitCode] =
    parseArgs(args) match
      case Left(message) =>
        writeLine(errorJson(message).noSpaces)
          .map(_ => ExitCode.Error)

      case Right((catalogPath, runtimeNodes)) =>
        loadCompilationInput(
          catalogPath = catalogPath,
          runtimeNodes = runtimeNodes,
          readFile = readFile
        ).flatMap {
          case Left(message) =>
            writeLine(errorJson(message).noSpaces)
              .map(_ => ExitCode.Error)

          case Right(input) =>
            serve(input, readLine, writeLine, readFile)
              .map(_ => ExitCode.Success)
        }

  override def run(args: List[String]): IO[ExitCode] =
    IO.defer {
      val reader = new BufferedReader(
        new InputStreamReader(System.in, Utf8)
      )

      val writer = new OutputStreamWriter(System.out, Utf8)

      program(
        args = args,
        readLine = IO.blocking(Option(reader.readLine())),
        writeLine = line => writeUtf8(writer, line),
        readFile = readUtf8
      )
    }
