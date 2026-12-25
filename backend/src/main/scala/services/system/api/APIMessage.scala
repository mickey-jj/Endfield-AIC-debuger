package services.system.api

import cats.effect.IO
import java.sql.Connection

trait APIMessage[A]:
  def plan(connection: Option[Connection]): IO[A]

object APIMessage:
  inline def nameOf[M](using tag: scala.reflect.ClassTag[M]): String =
    tag.runtimeClass.getSimpleName.stripSuffix("Message").toLowerCase(java.util.Locale.ROOT)
