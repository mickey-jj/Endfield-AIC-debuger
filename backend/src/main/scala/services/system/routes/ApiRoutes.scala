package services.system.routes

import cats.effect.IO
import fs2.Stream
import fs2.compression.Compression
import io.circe.{Decoder, Encoder}
import io.circe.syntax.*
import org.http4s.{HttpRoutes, Request, Response}
import org.http4s.circe.CirceEntityCodec.*
import org.http4s.dsl.io.*
import org.typelevel.ci.CIString
import services.system.api.APIMessage
import services.system.objects.ApiError

object ApiRoutes:
  private val BodyLimit: Int = 4 * 1024 * 1024
  private val GzipBodyLimit: Int = 32 * 1024 * 1024
  private val GzipBufferSize: Int = 64 * 1024

  def get[M: scala.reflect.ClassTag, A: Encoder](message: M & APIMessage[A]): HttpRoutes[IO] =
    val name = APIMessage.nameOf[M]
    HttpRoutes.of[IO] { case GET -> Root / "api" / `name` => respond(message) }

  def post[M: scala.reflect.ClassTag, Q: Decoder, A: Encoder](build: Q => M & APIMessage[A]): HttpRoutes[IO] =
    withBody[M, Q](input => respond(build(input)))

  def stream[M: scala.reflect.ClassTag, Q: Decoder](build: Q => M & APIMessage[Stream[IO, io.circe.Json]]): HttpRoutes[IO] =
    withBody[M, Q] { input =>
      build(input).plan(None).flatMap { records =>
        val bytes = records.map(record => record.noSpaces + "\n").through(fs2.text.utf8.encode)
        Ok(bytes).map(_.putHeaders(
          org.http4s.Header.Raw(CIString("Content-Type"), "application/x-ndjson"),
          org.http4s.Header.Raw(CIString("Cache-Control"), "no-store")))
      }
    }

  private def withBody[M: scala.reflect.ClassTag, Q: Decoder](handle: Q => IO[Response[IO]]): HttpRoutes[IO] =
    val name = APIMessage.nameOf[M]
    HttpRoutes.of[IO] {
      case request @ POST -> Root / "api" / `name` =>
        val host = request.headers.get(CIString("Host")).map(_.head.value)
        val local = host.exists(_.matches("127[.]0[.]0[.]1:[0-9]+"))
        val origin = request.headers.get(CIString("Origin"))
        if origin.exists(h => !local || !host.exists(v => h.head.value == "http://" + v)) then
          Forbidden(ApiError("仅接受本机同源请求。").asJson)
        else if !request.contentType.exists(_.mediaType == org.http4s.MediaType.application.json) then
          UnsupportedMediaType(ApiError("需要 application/json 请求体。").asJson)
        else decode[Q](request).flatMap {
          case Left(error)  => BadRequest(error.asJson)
          case Right(input) => handle(input)
        }
    }

  private def isGzip(request: Request[IO]): Boolean =
    request.headers.get(CIString("Content-Encoding")).exists { values =>
      values.toList.exists(_.value.split(",").exists(_.trim.equalsIgnoreCase("gzip")))
    }

  private def readGzipped(request: Request[IO]): IO[Either[ApiError, Vector[Byte]]] =
    request.body
      .through(Compression[IO].gunzip(bufferSize = GzipBufferSize))
      .flatMap(_.content)
      .take(GzipBodyLimit.toLong + 1L)
      .compile
      .toVector
      .attempt
      .map {
        case Left(err) => Left(ApiError(s"gzip 解压失败：${Option(err.getMessage).getOrElse(err.getClass.getSimpleName)}"))
        case Right(bytes) if bytes.size > GzipBodyLimit => Left(ApiError("gzip 解压后请求体超过 32 MiB。"))
        case Right(bytes) => Right(bytes)
      }

  private def readRaw(request: Request[IO]): IO[Either[ApiError, Vector[Byte]]] =
    request.body
      .take(BodyLimit.toLong + 1L)
      .compile
      .toVector
      .map { bytes =>
        if bytes.size > BodyLimit then Left(ApiError("请求体超过 4 MiB。"))
        else Right(bytes)
      }

  private def decode[A: Decoder](request: Request[IO]): IO[Either[ApiError, A]] =
    val read = if isGzip(request) then readGzipped(request) else readRaw(request)
    read.map {
      case Left(error) => Left(error)
      case Right(bytes) =>
        io.circe.parser.decode[A](new String(bytes.toArray, java.nio.charset.StandardCharsets.UTF_8))
          .left.map(error => ApiError(error.getMessage))
    }

  private def respond[A: Encoder](message: APIMessage[A]): IO[Response[IO]] =
    message.plan(None).attempt.flatMap {
      case Right(value) => Ok(value.asJson)
      case Left(error)  => IO.println(error.toString) *> InternalServerError(ApiError("服务计算失败。").asJson)
    }
