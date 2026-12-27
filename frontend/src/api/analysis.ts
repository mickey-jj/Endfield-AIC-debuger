import { z } from 'zod'
import { blueprintSchema } from './model.ts'

// Wire contracts for the independent analysis service. Never cast a replay summary to this report.
const version = z.literal(1)
const identity = {
  protocolVersion: version,
  runId: z.string().refine(id => id.trim().length > 0),
  revision: z.int().nonnegative(),
}

export const analysisCapabilitiesSchema = z.looseObject({
  protocolVersion: version,
  blueprintSchemaVersion: z.literal(7),
  source: z.literal('dense-replay'),
  sections: z.object({ run: version }).catchall(z.int().positive()),
})

export const analysisRequestSchema = z.strictObject({
  ...identity,
  blueprint: blueprintSchema,
  seconds: z.int().positive().max(2147483647),
  strictBase: z.boolean(),
  powerChanges: z.array(z.strictObject({
    device: z.string().min(1),
    atMs: z.int().nonnegative(),
    powered: z.boolean(),
  })),
  sections: z.tuple([z.literal('run')]),
})

const runManifest = z.looseObject({
  verdict: z.enum(['Accepted', 'Pending']),
  strictBase: z.boolean(),
  seconds: z.int().positive(),
  rate: z.int().positive(),
  firstTick: z.literal(0),
  lastTick: z.int().positive().max(2147483646),
  frameCount: z.int().positive(),
  totalTransfers: z.int().nonnegative(),
  entityCount: z.int().positive(),
}).refine(m => m.lastTick === m.rate * m.seconds && m.frameCount === m.lastTick + 1,
  '分析报告缺少完整拍序')

export const analysisResponseSchema = z.discriminatedUnion('status', [
  z.looseObject({
    ...identity,
    status: z.literal('complete'),
    issues: z.array(z.string()),
    sections: z.strictObject({ run: z.looseObject({ version, data: runManifest }) }),
  }),
  z.looseObject({
    ...identity,
    status: z.literal('rejected'),
    issues: z.array(z.string()).min(1),
    sections: z.strictObject({}),
  }),
])

export type AnalysisRequest = z.infer<typeof analysisRequestSchema>
export type AnalysisResponse = z.infer<typeof analysisResponseSchema>
export type AnalysisCapabilities = z.infer<typeof analysisCapabilitiesSchema>
