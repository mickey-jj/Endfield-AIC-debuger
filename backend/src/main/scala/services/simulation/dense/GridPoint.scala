package services.simulation.dense

import io.circe.Codec

final case class GridPoint(x: Int, y: Int) derives Codec.AsObject:
  def key: String = s"$x,$y"

  def adjacent(edge: GridEdge): GridPoint =
    GridPoint(x + edge.dx, y + edge.dy)
