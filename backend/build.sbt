ThisBuild / scalaVersion := "3.9.0"
ThisBuild / organization := "aic"
ThisBuild / version := "0.1.0"

lazy val root = project.in(file(".")).settings(
  name := "aic-debugger",
  Compile / unmanagedResourceDirectories += baseDirectory.value.getParentFile / "godot" / "data",
  libraryDependencies ++= Seq(
    "org.typelevel" %% "cats-effect" % "3.7.1",
    "org.http4s" %% "http4s-ember-server" % "0.23.38",
    "org.http4s" %% "http4s-dsl" % "0.23.38",
    "org.http4s" %% "http4s-circe" % "0.23.38",
    "io.circe" %% "circe-generic" % "0.14.15",
    "io.circe" %% "circe-parser" % "0.14.15",
    "org.slf4j" % "slf4j-simple" % "2.0.17"
  )
)
