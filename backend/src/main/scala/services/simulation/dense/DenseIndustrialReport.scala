package services.simulation.dense

import cats.effect.IO
import io.circe.Json
import io.circe.syntax.*
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import services.simulation.objects.apiTypes.IndustrialRequest

/** 兼容 Godot 已有摘要与终帧协议。每拍释放上一帧，仅累积摘要、运输次数。 */
private[simulation] object DenseIndustrialReport:
  private val Commit = "46b0491749740b232f9bc352a1990c6135a6c1b1"
  private final case class Progress(hashes: Vector[String], transfers: Long, frame: Json)

  private def digest(frame: Json, ids: Vector[String]): String =
    val fields = frame.asObject.getOrElse(io.circe.JsonObject.empty)
    def field(key: String): Json = fields(key).getOrElse(Json.Null)
    val warehouse = field("warehouseStats").hcursor
    val devices = field("devices").asObject.getOrElse(io.circe.JsonObject.empty)
    val rows = ids.map { id =>
      val device = devices(id).flatMap(_.asObject).getOrElse(io.circe.JsonObject.empty)
      def get(key: String): Json = device(key).getOrElse(Json.Null)
      Json.arr(id.asJson, get("slotItems"), get("channelRecipes"), get("deviceState"),
        get("cultivation"), get("admissionCounters"), get("powerStatus"))
    }
    val payload = Json.arr(field("tickNumber"), field("status"), field("totalPowerDemand"),
      field("transfers"), field("diagnostics"),
      Json.arr(warehouse.downField("statsWindowReady").focus.getOrElse(Json.Null),
        warehouse.downField("items").focus.getOrElse(Json.Null)), Json.fromValues(rows))
    val bytes = payload.noSpaces.getBytes(StandardCharsets.UTF_8)
    java.util.HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes))

  private def documentHash(blueprint: Json): String =
    val keys = Set("baseId", "entities", "entityOrder", "slotLinks")
    val text = blueprint.mapObject(_.filter((key, _) => keys(key))).noSpacesSortKeys
    val hash = text.foldLeft(0x811c9dc5)((h, ch) => (h ^ ch.toInt) * 0x01000193)
    f"fnv1a32:$hash%08x"

  private def diagnostics(compiled: DenseBlueprintCompiler.Compilation): Vector[Json] =
    val ids = DensePresentationIds.build(compiled.physical, compiled.runtime)
    val connections = compiled.physical.connections.map(c => c.id ->
      s"connection:${ids.ports(c.sourcePortId)}->${ids.ports(c.targetPortId)}").toMap
    compiled.runtime.diagnostics.map { issue =>
      val message = issue.physicalConnectionId.fold(issue.message)(id =>
        issue.message.replace(id, connections.getOrElse(id, id)))
      Json.obj("severity" -> issue.severity.asJson, "code" -> issue.code.asJson, "message" -> message.asJson)
    }

  def run(request: IndustrialRequest, catalog: Json,
      compiled: DenseBlueprintCompiler.Compilation): IO[Json] =
    for
      assembly <- DenseSimulation.checked(DenseNativeRunAssembly.assemble(catalog, request.blueprint, request.strictBase.contains(true)))
      ids = assembly.topology.devices.valuesIterator.map(_.sourceEntityId).filter(_.nonEmpty).toVector.sorted
      issues = diagnostics(compiled)
      frameCount = request.seconds.toLong * assembly.recipe.standardTickRate + 1L
      stride = ((frameCount + 399999L) / 400000L).toInt
      result <- DenseSimulation.fold(assembly, catalog, request.seconds, Progress(Vector.empty, 0L, Json.Null)) {
        (acc, frame) => IO.delay {
          val tick = frame.hcursor.get[Int]("tickNumber").getOrElse(0)
          val hashes = if tick % stride == 0 || tick == frameCount - 1 then acc.hashes :+ digest(frame, ids)
            else acc.hashes
          Progress(hashes,
            acc.transfers + frame.hcursor.get[Int]("transferCount").getOrElse(0), frame)
        }
      }
    yield Json.obj(
      "revision" -> request.revision.asJson, "commit" -> Commit.asJson,
      "engine" -> "factorio-dense".asJson, "implementation" -> "scala".asJson,
      "frameCount" -> frameCount.asJson, "hashStride" -> stride.asJson,
      "hashes" -> result.hashes.asJson, "transfers" -> result.transfers.asJson, "frame" -> result.frame,
      "issues" -> issues.asJson, "runtimeIssues" -> 0.asJson, "topologyIssues" -> issues.size.asJson,
      "standardTickRate" -> assembly.recipe.standardTickRate.asJson, "runtimeCount" -> ids.size.asJson,
      "entityCount" -> compiled.entityCount.asJson, "documentHash" -> documentHash(request.blueprint).asJson,
      "nativeTopology" -> compiled.summary
    )
