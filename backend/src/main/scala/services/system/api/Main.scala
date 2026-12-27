package services.system.api

import cats.effect.{IO, IOApp}
import cats.syntax.all.*
import com.comcast.ip4s.*
import org.http4s.HttpRoutes
import org.http4s.dsl.io.*
import org.http4s.ember.server.EmberServerBuilder
import org.http4s.implicits.*
import services.analysis.routes.AnalysisRoutes
import services.blueprint.routes.BlueprintRoutes
import services.presets.routes.PresetRoutes
import services.registry.api.Registry
import services.registry.routes.RegistryRoutes
import services.selection.routes.SelectionRoutes
import services.simulation.routes.SimulationRoutes
import services.workspace.routes.WorkspaceRoutes
import services.system.routes.WorkbenchRoutes
import services.shoudun.routes.ShoudunRoutes

object Main extends IOApp.Simple:
  def run: IO[Unit] =
    for
      configured <- IO.delay(sys.env.getOrElse("AIC_PORT", "8787"))
      port <- IO.fromOption(configured.toIntOption.flatMap(Port.fromInt))(
        new IllegalArgumentException("AIC_PORT must be a valid TCP port")
      )
      catalog <- Registry.load
      web <- IO.delay(sys.env.getOrElse("AIC_WEB_ROOT", "dist"))
      routes = HttpRoutes.of[IO] { case GET -> Root / "health" => Ok(catalog.version) } <+>
        RegistryRoutes(catalog) <+> BlueprintRoutes(catalog) <+> SimulationRoutes(catalog) <+>
        AnalysisRoutes() <+> SelectionRoutes(catalog) <+> PresetRoutes(catalog) <+> WorkspaceRoutes(catalog) <+>
        ShoudunRoutes(catalog) <+> WorkbenchRoutes(web)
      _ <- EmberServerBuilder.default[IO].withHost(ipv4"127.0.0.1").withPort(port)
        .withHttpApp(routes.orNotFound).build.use(_ => IO.never[Unit])
    yield ()
