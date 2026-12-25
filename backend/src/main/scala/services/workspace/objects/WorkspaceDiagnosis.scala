package services.workspace.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec
import services.blueprint.objects.{Diagnosis, Issue, Verdict}

final case class WorkspaceDiagnosis(
  revision: Int,
  ruleVersion: String,
  verdict: Verdict,
  baseDiagnoses: Map[String, Diagnosis],
  globalIssues: List[Issue]
)

object WorkspaceDiagnosis:
  given Codec.AsObject[WorkspaceDiagnosis] = deriveCodec
