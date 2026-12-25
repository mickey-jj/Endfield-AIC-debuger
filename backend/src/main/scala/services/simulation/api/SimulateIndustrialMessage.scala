package services.simulation.api

import cats.effect.IO
import io.circe.{Codec, Json}
import io.circe.generic.semiauto.deriveCodec
import java.sql.Connection
import services.simulation.dense.{DenseBlueprintCompiler, DenseIndustrialReport, DenseSimulation}
import services.simulation.objects.apiTypes.IndustrialRequest
import services.system.api.APIMessage

final case class SimulateIndustrialMessage(
  request: IndustrialRequest
) extends APIMessage[Json]:

  override def plan(connection: Option[Connection]): IO[Json] =
    SimulateIndustrialMessage.simulate(request)

object SimulateIndustrialMessage:

  given Codec.AsObject[SimulateIndustrialMessage] =
    deriveCodec[SimulateIndustrialMessage]

  private def errorJson(message: String): Json =
    Json.obj("message" -> Json.fromString(message))

  private def validate(request: IndustrialRequest): Either[String, Unit] =
    val cursor = request.blueprint.hcursor

    for
      _ <- Either.cond(
        request.seconds >= 1,
        (),
        "seconds 必须为正整数。"
      )

      schemaVersion <- cursor.get[Int]("schemaVersion")
        .left.map(_ => "blueprint.schemaVersion 必须为整数 7。")

      _ <- Either.cond(
        schemaVersion == 7,
        (),
        "blueprint.schemaVersion 必须为 7。"
      )

      entityOrder <- cursor.get[Vector[String]]("entityOrder")
        .left.map(_ => "blueprint.entityOrder 必须为字符串数组。")

      _ <- Either.cond(
        entityOrder.nonEmpty,
        (),
        "blueprint.entityOrder 不能为空。"
      )

      entityIds = entityOrder.toSet

      _ <- Either.cond(
        entityIds.size == entityOrder.size,
        (),
        "blueprint.entityOrder 中存在重复的实体 ID。"
      )

      entities <- cursor.downField("entities").focus
        .flatMap(_.asObject)
        .toRight("blueprint.entities 必须为 JSON 对象。")

      _ <- Either.cond(
        entityIds == entities.keys.toSet,
        (),
        "blueprint.entityOrder 必须与 entities 的键完全一致。"
      )

      _ <- Either.cond(
        cursor.downField("slotLinks").focus.exists(value => !value.isNull),
        (),
        "blueprint.slotLinks 必须存在且不能为 null。"
      )
    yield ()

  private def simulate(request: IndustrialRequest): IO[Json] =
    (for
      _ <- DenseSimulation.checked(validate(request))
      catalog <- DenseSimulation.catalog
      compiled <- DenseSimulation.checked(DenseBlueprintCompiler.compile(request.blueprint, catalog))
      response <- DenseIndustrialReport.run(request, catalog, compiled)
    yield response).handleError { failure =>
      val detail = Option(failure.getMessage).filterNot(_.isBlank).getOrElse(failure.getClass.getSimpleName)
      errorJson(s"工业仿真失败：$detail")
    }
