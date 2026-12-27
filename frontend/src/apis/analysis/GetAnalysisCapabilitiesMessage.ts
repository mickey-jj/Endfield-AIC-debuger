import { analysisCapabilitiesSchema, type AnalysisCapabilities } from '../../api/analysis.ts'
import { request } from '../../api/http.ts'

export class GetAnalysisCapabilitiesMessage {
  send(signal?: AbortSignal): Promise<AnalysisCapabilities> {
    return request('GetAnalysisCapabilitiesMessage', analysisCapabilitiesSchema, undefined, signal)
  }
}
