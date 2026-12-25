package services.system.routes

import cats.effect.IO
import fs2.io.file.Path
import org.http4s.{HttpRoutes, StaticFile}
import org.http4s.dsl.io.*

/** Vite output only. Paths are validated after URL decoding. */
object WorkbenchRoutes:
  def apply(root: String): HttpRoutes[IO] = HttpRoutes.of[IO] {
    case req @ GET -> _ =>
      val parts = req.uri.path.segments.map(_.decoded())
      val relative = if parts.isEmpty then Vector("index.html") else parts
      if relative.exists(s => s.isEmpty || s == "." || s == ".." ||
          s.exists(c => c == '/' || c == '\\' || c == ':' || c.isControl)) then NotFound()
      else StaticFile.fromPath(Path(root) / relative.mkString("/"), Some(req)).getOrElseF(NotFound())
  }
