package services.simulation.dense

import cats.effect.IO
import cats.effect.ExitCode
import cats.effect.IOApp
import io.circe.parser.parse
import io.circe.syntax.*
import services.blueprint.objects.FactoryLayout
import services.registry.objects.Catalog
import services.simulation.api.SimulateBlueprintMessage
import services.simulation.objects.{PhaseOrder, RunOptions}
import services.simulation.objects.apiTypes.SimulateRequest
import java.nio.file.{Files, Path}

/** 冒烟入口：godot/data/sample-wuling.json 走 dense 主画布路径。 */
object DenseCanvasSmokeMain extends IOApp:

  private def readText(path: String): String =
    String(Files.readAllBytes(Path.of(path)), java.nio.charset.StandardCharsets.UTF_8)

  def run(args: List[String]): IO[ExitCode] =
    for
      layout0 <- IO.fromEither(
        parse(readText(args.headOption.getOrElse("godot/data/sample-wuling.json"))).flatMap(_.as[FactoryLayout]))
        .adaptError(e => new RuntimeException(s"布局解码失败：${e.getMessage}"))
      // 旧样例按 legacy「供电恒真」口径摆放；dense 应用游戏供电范围，
      // 冒烟把供电桩移入覆盖位并补一座，验证真实生产链路。
      layout = layout0.copy(
        devices = layout0.devices.map { device =>
          if device.id == "power-pylon-a" then device.copy(at = services.registry.objects.Cell(14, 10))
          else device
        } :+ services.blueprint.objects.Device(
          "power-pylon-b", "power_diffuser_1", services.registry.objects.Cell(28, 6), 0,
          enabled = true, recipeIds = Nil, bufferCapacity = None,
          inputStock = Map.empty, outputStock = Map.empty, powerOff = false,
          activationRequired = false, gate = None, autoClear = false, store = None,
          portItems = Map.empty),
        warehouses = layout0.warehouses)
      catalog <- IO.fromEither(
        parse(readText("godot/data/catalog.json")).flatMap(_.as[Catalog]))
        .adaptError(e => new RuntimeException(s"目录解码失败：${e.getMessage}"))
      denseJson <- DenseSimulation.catalog
      mapping = DenseCanvasMapping.derive(catalog, denseJson)
      converted <- IO.fromEither(
        DenseCanvasDocument.convert(layout, catalog, denseJson, mapping)
          .left.map(error => new RuntimeException(error)))
      _ <- IO.println(s"mapping(recipe furnance_iron_nugget_1)=${mapping.recipes.get("furnance_iron_nugget_1")}")
      _ <- IO.println(s"refinery-a config=${converted.document.entities.get("refinery-a").map(_.config)}")
      _ <- IO.println(s"powder-feed config=${converted.document.entities.get("powder-feed").map(_.config)}")
      _ <- IO.println(s"slotLinks=${converted.document.slotLinks.map(l => s"${l.source.entityId}:${l.source.slotId}->${l.target.slotId}")}")
      _ <- IO.println(s"schedule=${converted.schedule}")
      assembly <- IO.fromEither(
        DenseNativeRunAssembly.assemble(denseJson, converted.document.asJson)
          .left.map(error => new RuntimeException(error)))
      _ <- IO.println(s"compiled channels=${assembly.recipe.channels.map(c => s"[${c.deviceIndex}]${c.channelId}:${c.candidates.map(_.recipeId)}")}")
      request = SimulateRequest(1, layout,
        RunOptions(30, PhaseOrder.DrainFirst, None, None, Nil))
      debug <- DenseCanvasReport.run(
        DenseCanvasReport.Request(request.revision, layout, 30), catalog, denseJson, mapping,
        Nil, Map("item_iron_powder" -> 300L, "item_iron_ore" -> 5000L,
          "item_liquid_xiranite_poly" -> 1000L))
      _ <- IO.println(s"DEBUG deposits=${debug.warehouseDeposits} draws=${debug.warehouseDraws}")
      _ <- IO.println(s"DEBUG poolFirst=${debug.poolTimeline.headOption.map(_.noSpaces.take(160))} poolLast=${debug.poolTimeline.lastOption.map(_.noSpaces.take(160))}")
      debugTransfers = debug.detailFrames
        .collectFirst { case (_, f) if f.hcursor.downField("transfers").focus.flatMap(_.asArray).getOrElse(Vector.empty).nonEmpty => f }
        .map { f =>
          f.hcursor.downField("transfers").focus.flatMap(_.asArray).getOrElse(Vector.empty)
            .take(2).map { t =>
              val src = t.hcursor.get[String]("sourceSlotId").getOrElse("")
              val dst = t.hcursor.get[String]("targetSlotId").getOrElse("")
              s"src=${src.take(70)} dst=${dst.take(70)}"
            }.mkString(" | ")
        }
      _ <- IO.println(s"DEBUG sampleTransfers=$debugTransfers")
      result <- SimulateBlueprintMessage(request, catalog).plan(None)
      _ <- IO.println(s"verdict=${result.verdict} base=${result.baseId} engine=${result.engine}")
      _ <- IO.println(s"issues=${result.issues.map(i => s"${i.rule}:${i.message}").take(12)}")
      _ <- IO.println(
        s"samples=${result.timeline.size} events=${result.events.size} " +
          s"detailFrames=${result.detailFrames.size} transfers=${result.transfers} " +
          s"routes=${result.routeCount} stride=${result.detailStride}")
      last = result.timeline.lastOption
      _ <- IO.delay {
        last.foreach(sample => Files.write(Path.of(".local/canvas-smoke-last.json"),
          sample.noSpaces.getBytes(java.nio.charset.StandardCharsets.UTF_8)))
      }
      _ <- IO.println(s"events(first6)=${result.events.take(6).map(_.noSpaces.take(160))}")
    yield ExitCode.Success
