import { z } from 'zod'

export const GZIP_THRESHOLD_BYTES = 2 * 1024 * 1024

export type RequestCompressionOptions = {
  compress?: boolean
}

const endpoint = (name: string) =>
  name.startsWith('/') ? name : '/api/' + name.replace(/Message$/, '').toLowerCase()

export async function encodeJsonBody(
  payload: unknown,
  compress?: boolean,
): Promise<{ body: BodyInit; headers: Record<string, string> }> {
  const json = JSON.stringify(payload)
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  const shouldCompress =
    compress === true || (compress !== false && json.length > GZIP_THRESHOLD_BYTES)
  if (shouldCompress && typeof CompressionStream !== 'undefined') {
    const compressed = await new Response(
      new Blob([json]).stream().pipeThrough(new CompressionStream('gzip')),
    ).arrayBuffer()
    headers['Content-Encoding'] = 'gzip'
    return { body: new Uint8Array(compressed), headers }
  }
  return { body: json, headers }
}

export async function request<T>(
  name: string,
  schema: z.ZodType<T>,
  payload?: unknown,
  signal?: AbortSignal,
  options?: RequestCompressionOptions,
): Promise<T> {
  const url = endpoint(name)
  let init: RequestInit
  if (payload === undefined) {
    init = { signal }
  } else {
    const encoded = await encodeJsonBody(payload, options?.compress)
    init = {
      method: 'POST',
      signal,
      headers: encoded.headers,
      body: encoded.body,
    }
  }
  const response = await fetch(url, init)
  const data = await response.json().catch(() => null)
  if (!response.ok) throw Error(data?.message ?? '服务异常 HTTP ' + response.status)
  const parsed = schema.safeParse(data)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw Error(
      data?.error ??
        data?.message ??
        '数据格式错误 ' + issue.path.join('.') + ' ' + issue.message.slice(0, 150),
    )
  }
  return parsed.data
}

export async function* stream(
  name: string,
  payload: unknown,
  signal?: AbortSignal,
  options?: RequestCompressionOptions,
) {
  const encoded = await encodeJsonBody(payload, options?.compress)
  const r = await fetch(endpoint(name), {
    method: 'POST',
    headers: encoded.headers,
    body: encoded.body,
    signal,
  })
  if (!r.ok || !r.body) throw Error('无法启动仿真 · HTTP ' + r.status)
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      const lines = (pending + value).split('\n')
      pending = lines.pop()!
      for (const line of lines) if (line.trim()) yield JSON.parse(line) as unknown
    }
    if (pending.trim()) throw Error('回放数据异常截断')
  } finally {
    await reader.cancel()
  }
}
