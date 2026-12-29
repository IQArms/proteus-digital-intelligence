import { recoverQueuedJobs } from '../functions/api/worker-runtime.mjs'
import { getJson, keys } from '../functions/api/lib/store.mjs'
import { DEFAULT_SETTINGS } from '../functions/api/lib/categories.mjs'
import { defaultProvider } from '../functions/api/lib/provider.mjs'

export default async function worker(req, res) {
  const expected = process.env.CRON_SECRET
  const supplied = req.headers.authorization?.replace(/^Bearer\s+/i, '')
  if (!expected || supplied !== expected) return res.status(401).json({ ok: false, code: 'CRON_UNAUTHORIZED' })
  const settings = await getJson(keys.settings(), {})
  const result = await recoverQueuedJobs({ settings: { ...DEFAULT_SETTINGS, ...settings }, provider: defaultProvider })
  return res.status(200).json({ ok: true, processed: result.length })
}