import { z } from 'zod'
import { request } from '../../api/http'
const entries = z.array(
  z.object({
    title: z.string(),
    id: z.string(),
    subtitle: z.string(),
    footprintText: z.string(),
    rateText: z.string(),
    howItWorks: z.string(),
    useCases: z.string(),
    risks: z.string(),
    options: z.looseObject({
      seconds: z.number(),
      changes: z.array(z.object({ atMs: z.number(), device: z.string(), powered: z.boolean().nullish() })),
    }),
    principle: z.string(),
    whatToObserve: z.string(),
    layout: z.unknown(),
  }),
)
export class GetPresetsMessage {
  send() {
    return request('GetPresetsMessage', z.object({ modularLines: entries, techLab: entries }))
  }
}
export type Preset = Awaited<ReturnType<GetPresetsMessage['send']>>['modularLines'][number]
