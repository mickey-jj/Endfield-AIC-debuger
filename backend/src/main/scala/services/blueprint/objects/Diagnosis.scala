package services.blueprint.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec
import io.circe.syntax.*

final case class Diagnosis(
  revision: Int,
  ruleVersion: String,
  verdict: Verdict,
  issues: List[Issue]
):
  def blockers: List[Issue] = issues.filter(_.severity == Severity.Reject)

object Diagnosis:
  private val derived: Codec.AsObject[Diagnosis] = deriveCodec
  given Codec.AsObject[Diagnosis] = Codec.AsObject.from(derived,
    diagnosis => derived.encodeObject(diagnosis).add("blockers", diagnosis.blockers.asJson))
