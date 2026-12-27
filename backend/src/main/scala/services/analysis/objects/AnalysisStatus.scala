package services.analysis.objects

import io.circe.Codec

enum AnalysisStatus:
  case Complete, Rejected

object AnalysisStatus:
  given Codec[AnalysisStatus] = Codec.from(
    io.circe.Decoder.decodeString.emap {
      case "complete" => Right(Complete)
      case "rejected" => Right(Rejected)
      case _ => Left("未知分析状态")
    },
    io.circe.Encoder.encodeString.contramap {
      case Complete => "complete"
      case Rejected => "rejected"
    }
  )
