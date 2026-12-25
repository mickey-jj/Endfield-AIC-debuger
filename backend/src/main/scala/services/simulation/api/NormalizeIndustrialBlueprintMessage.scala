package services.simulation.api

import cats.effect.IO
import io.circe.{Codec, Json}
import io.circe.generic.semiauto.deriveCodec
import io.circe.syntax.*
import java.sql.Connection
import services.simulation.dense.DenseTopologyCompiler
import services.simulation.objects.apiTypes.NormalizeIndustrialBlueprintRequest
import services.system.api.APIMessage
import services.system.objects.ApiError

final case class NormalizeIndustrialBlueprintMessage(
  request: NormalizeIndustrialBlueprintRequest
) extends APIMessage[Json]:

  override def plan(connection: Option[Connection]): IO[Json] =
    IO.delay(NormalizeIndustrialBlueprintMessage.normalize(request))
      .handleError { failure =>
        val detail = Option(failure.getMessage)
          .filterNot(_.isBlank)
          .getOrElse(failure.getClass.getSimpleName)
        ApiError(s"工业蓝图归一化失败：$detail").asJson
      }

object NormalizeIndustrialBlueprintMessage:
  given Codec.AsObject[NormalizeIndustrialBlueprintMessage] =
    deriveCodec[NormalizeIndustrialBlueprintMessage]

  private def normalize(request: NormalizeIndustrialBlueprintRequest): Json =
    DenseTopologyCompiler.decodeBlueprint(request.blueprint).fold(
      message => ApiError(message).asJson,
      document => Json.obj(
        "revision" -> Json.fromLong(request.revision),
        "blueprint" -> document.asJson
      )
    )
