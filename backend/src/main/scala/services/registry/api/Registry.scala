package services.registry.api

import cats.effect.{IO, Resource}
import io.circe.parser.decode
import scala.io.Source
import services.registry.objects.Catalog
import services.registry.utils.MachineModes

object Registry:
  private def read(name: String): IO[String] =
    Resource.fromAutoCloseable(IO.blocking(Source.fromResource(name)(using scala.io.Codec.UTF8)))
      .use(source => IO.blocking(source.mkString))
 
  def load: IO[Catalog] =
    read("catalog.json").flatMap(json => IO.fromEither(decode[Catalog](json)))
      .flatMap { catalog =>
        val ids = List(catalog.facilities.map(_.id), catalog.items.map(_.id), catalog.recipes.map(_.id))
        IO.raiseWhen(ids.exists(values => values.distinct.size != values.size))(
          new IllegalArgumentException("Duplicate catalog ID")
        ).flatMap { _ =>
          read("dense-static-catalog.json").flatMap(raw => IO.fromEither(io.circe.parser.parse(raw)))
            .map(raw => catalog.copy(machineModes = Some(MachineModes.resolve(catalog, raw))))
        }
      }
