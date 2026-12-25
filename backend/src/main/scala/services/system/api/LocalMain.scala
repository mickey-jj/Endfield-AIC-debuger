package services.system.api

import cats.effect.{ExitCode, IO, IOApp}
import cats.effect.unsafe.{PollingSystem, SleepSystem}
import io.circe.{Decoder, Json}
import io.circe.parser.parse
import io.circe.syntax.*
import java.nio.charset.StandardCharsets
import java.nio.file.{Files, Path, StandardCopyOption}
import services.blueprint.api.DiagnoseBlueprintMessage
import services.blueprint.objects.apiTypes.DiagnoseRequest
import services.presets.api.GetPresetsMessage
import services.registry.api.{GetCatalogMessage, Registry}
import services.registry.objects.Catalog
import services.selection.api.{AnalyseSelectionMessage, SimulateSelectionMessage}
import services.selection.objects.SelectionRequest
import services.shoudun.api.SimulateShoudunMessage
import services.shoudun.objects.ShoudunRequest
import services.simulation.api.{NormalizeIndustrialBlueprintMessage, SimulateBlueprintMessage, SimulateIndustrialMessage}
import services.simulation.objects.apiTypes.{IndustrialRequest, NormalizeIndustrialBlueprintRequest, SimulateRequest}
import services.system.objects.ApiError
import services.workspace.api.{DiagnoseWorkspaceMessage, GetWorkspaceDefaultsMessage, SimulateWorkspaceMessage}
import services.workspace.objects.WorkspaceRequest

object LocalMain extends IOApp:
  override protected def pollingSystem: PollingSystem = SleepSystem

  override def run(args: List[String]): IO[ExitCode] = args match
    case operation :: request :: response :: Nil =>
      val result = for
        catalog <- Registry.load
        input <- IO.blocking {
          val path = Path.of(request)
          if Files.size(path) > 4 * 1024 * 1024 then
            Left(ApiError("请求体超过 4 MiB。"))
          else parse(Files.readString(path, StandardCharsets.UTF_8)).left.map(error => ApiError(error.message))
        }
        value <- input match
          case Left(error) => IO.pure(error.asJson)
          case Right(json) => execute(operation, json, catalog, Path.of(response))
      yield value

      result.handleError { failure =>
        ApiError(s"本地计算失败：${failure.getClass.getSimpleName}").asJson
      }.flatMap { value =>
        IO.blocking {
          val destination = Path.of(response)
          val staging = Files.writeString(destination.resolveSibling(destination.getFileName.toString + ".tmp"),
            value.noSpaces, StandardCharsets.UTF_8)
          Files.move(staging, destination, StandardCopyOption.ATOMIC_MOVE)
        }.as(ExitCode.Success)
      }
    case _ => IO.println("LocalMain OPERATION REQUEST_JSON RESPONSE_JSON").as(ExitCode.Error)

  private def execute(operation: String, input: Json, catalog: Catalog,
      responsePath: Path): IO[Json] = operation match
    case "GetCatalogMessage" => GetCatalogMessage(catalog).plan(None).map(_.asJson)
    case "GetPresetsMessage" => GetPresetsMessage(catalog).plan(None).map(_.asJson)
    case "DiagnoseBlueprintMessage" =>
      decode[DiagnoseRequest](input)(request => DiagnoseBlueprintMessage(request, catalog).plan(None).map(_.asJson))
    case "SimulateBlueprintMessage" =>
      decode[SimulateRequest](input)(request => SimulateBlueprintMessage(request, catalog).plan(None).map(_.asJson))
    case "SimulateBlueprintStreamMessage" =>
      val progress = responsePath.resolveSibling(responsePath.getFileName.toString + ".progress")
      decode[SimulateRequest](input) { request =>
        SimulateBlueprintMessage.planStreaming(request, catalog, progress).map(_.asJson)
      }
    case "SimulateIndustrialMessage" =>
      decode[IndustrialRequest](input)(request => SimulateIndustrialMessage(request).plan(None))
    case "NormalizeIndustrialBlueprintMessage" =>
      decode[NormalizeIndustrialBlueprintRequest](input)(request =>
        NormalizeIndustrialBlueprintMessage(request).plan(None)
      )
    case "AnalyseSelectionMessage" =>
      decode[SelectionRequest](input)(request => AnalyseSelectionMessage(request, catalog).plan(None).map(_.asJson))
    case "SimulateSelectionMessage" =>
      decode[SelectionRequest](input)(request => SimulateSelectionMessage(request, catalog).plan(None).map(_.asJson))
    case "SimulateShoudunMessage" =>
      decode[ShoudunRequest](input)(request => SimulateShoudunMessage(request, catalog).plan(None).map(_.asJson))
    case "GetWorkspaceDefaultsMessage" =>
      GetWorkspaceDefaultsMessage(catalog).plan(None).map(_.asJson)
    case "DiagnoseWorkspaceMessage" =>
      decode[WorkspaceRequest](input)(request => DiagnoseWorkspaceMessage(request, catalog).plan(None).map(_.asJson))
    case "SimulateWorkspaceMessage" =>
      decode[WorkspaceRequest](input)(request => SimulateWorkspaceMessage(request, catalog).plan(None).map(_.asJson))
    case _ => IO.pure(ApiError("未知消息类型。").asJson)

  private def decode[A: Decoder](input: Json)(send: A => IO[Json]): IO[Json] =
    input.as[A].fold(error => IO.pure(ApiError(error.getMessage).asJson), send)
