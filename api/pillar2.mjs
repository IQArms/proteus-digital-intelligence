import { handler } from '../functions/api/index.mjs'

export default async function pillar2(req, res) {
  const chunks = []
  for await (const chunk of req) chunks.push(Buffer.from(chunk))
  const body = Buffer.concat(chunks).toString('utf8')
  const result = await handler({
    requestContext: { http: { method: req.method || 'GET' } },
    headers: req.headers,
    body,
    isBase64Encoded: false,
  })
  res.status(result.statusCode || 500)
  for (const [key, value] of Object.entries(result.headers || {})) res.setHeader(key, value)
  res.send(result.body || '')
}