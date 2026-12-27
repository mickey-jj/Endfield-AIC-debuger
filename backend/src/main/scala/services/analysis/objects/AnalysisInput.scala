package services.analysis.objects

// Internal events. The engine never reads NDJSON, deltas or the Dense runtime.
private[analysis] enum AnalysisInput:
  case Prepared(header: AnalysisHeader)
  case Frame(value: AnalysisFrame)
  case Complete(totalTransfers: Long)
  case Rejected(issues: Vector[String])
