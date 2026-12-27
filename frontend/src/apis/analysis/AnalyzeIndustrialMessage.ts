import {
  analysisRequestSchema, analysisResponseSchema, type AnalysisRequest, type AnalysisResponse,
} from '../../api/analysis.ts'
import { request } from '../../api/http.ts'

export class AnalyzeIndustrialMessage {
  readonly input: Readonly<AnalysisRequest>

  constructor(input: Readonly<AnalysisRequest>) {
    analysisRequestSchema.parse(input)
    // Preserve Schema 7 extension fields, including nested configuration unknown to Zod.
    this.input = structuredClone(input)
  }

  async send(signal?: AbortSignal): Promise<AnalysisResponse> {
    const { runId, revision, seconds, strictBase, blueprint } = this.input
    const count = blueprint.entityOrder.length
    const report = await request('AnalyzeIndustrialMessage', analysisResponseSchema, this.input, signal)
    signal?.throwIfAborted()
    if (report.runId !== runId || report.revision !== revision) throw Error('分析报告不属于本次运行')
    if (report.status === 'complete') {
      const run = report.sections.run.data
      if (run.seconds !== seconds || run.strictBase !== strictBase || run.entityCount !== count)
        throw Error('分析报告与输入范围不一致')
    }
    return report
  }
}
