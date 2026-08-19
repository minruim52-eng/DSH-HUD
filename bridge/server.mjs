#!/usr/bin/env node
/**
 * DeepSeek Usage Bridge — local proxy that lets the DSH web GUI widget read
 * the DeepSeek platform account state (recharge balance + cumulative
 * consumption) without tripping browser CORS rules.
 *
 * DeepSeek's public API (`api.deepseek.com`) does not answer browser CORS
 * preflights, and the platform summary endpoint (`platform.deepseek.com`)
 * needs a Bearer token plus x-client-* headers — neither is reachable from a
 * page served at http://127.0.0.1:3080. This tiny server runs on loopback,
 * holds the credentials in a local config file, performs the DeepSeek calls
 * server-side, and answers the widget with CORS headers.
 *
 * Zero dependencies (Node >= 18, built-in `http` + `fetch`).
 *
 * Endpoints:
 *   GET  /api/status              -> { configured: { apiKey, platformToken }, ... }
 *   POST /api/config              -> save { apiKey?, platformToken?, allowedOrigins? }
 *   GET  /api/balance             -> normalized balance from the platform summary
 *   GET  /api/usage               -> normalized cumulative consumption from the platform summary
 *   GET  /api/raw?kind=usage      -> raw DeepSeek JSON passthrough (debugging)
 *
 * Config file: config.json next to this script (override with DSU_CONFIG).
 * Env overrides: DSU_PORT (default 3777), DSU_CONFIG, DSU_ALLOW_ALL (1 = allow any origin).
 */

import { createServer } from 'node:http'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = dirname(fileURLToPath(import.meta.url))
const CONFIG_PATH = process.env.DSU_CONFIG || join(DIR, 'config.json')
const PORT = Number(process.env.DSU_PORT || 3777)
const HOST = '127.0.0.1'
const VERSION = 1

const DEFAULT_ALLOWED_ORIGINS = ['http://127.0.0.1:3080', 'http://localhost:3080']

/** In-memory cache of the last raw platform response, for /api/raw debugging. */
const rawCache = new Map()

async function loadConfig() {
  try {
    return JSON.parse(await readFile(CONFIG_PATH, 'utf8'))
  } catch {
    return {}
  }
}

async function saveConfig(patch) {
  const current = await loadConfig()
  const next = { ...current, ...patch }
  await mkdir(dirname(CONFIG_PATH), { recursive: true })
  await writeFile(CONFIG_PATH, JSON.stringify(next, null, 2), 'utf8')
  return next
}

/** CORS headers for one request; OPTIONS preflight answers with the allowed set. */
function corsHeaders(config, request) {
  const allowAll = process.env.DSU_ALLOW_ALL === '1' || config.allowAllOrigins === true
  const allowed = allowAll
    ? ['*']
    : (config.allowedOrigins && config.allowedOrigins.length > 0
        ? config.allowedOrigins
        : DEFAULT_ALLOWED_ORIGINS)
  const origin = request.headers.origin
  const allow = allowAll || origin === undefined || allowed.includes(origin) ? origin ?? '*' : null
  return {
    'Access-Control-Allow-Origin': allow ?? 'null',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    'Cache-Control': 'no-store',
  }
}

function json(res, status, body, cors) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...cors })
  res.end(JSON.stringify(body))
}

async function readBody(request) {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  const text = Buffer.concat(chunks).toString('utf8')
  if (text === '') return {}
  try {
    return JSON.parse(text)
  } catch {
    return {}
  }
}

/** GET https://api.deepseek.com/user/balance with the configured API key (fallback source). */
async function fetchBalance(apiKey) {
  const res = await fetch('https://api.deepseek.com/user/balance', {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(15000),
  })
  const raw = await res.text()
  if (!res.ok) {
    return { ok: false, status: res.status, error: `balance endpoint HTTP ${res.status}`, raw }
  }
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { ok: false, status: res.status, error: 'balance endpoint returned non-JSON', raw }
  }
  const info = (Array.isArray(parsed.balance_infos) ? parsed.balance_infos[0] : undefined) ?? {}
  return {
    ok: true,
    status: res.status,
    isAvailable: parsed.is_available === true,
    currency: typeof info.currency === 'string' ? info.currency : 'CNY',
    total: Number(info.total_balance ?? 0),
    granted: Number(info.granted_balance ?? 0),
    toppedUp: Number(info.topped_up_balance ?? 0),
    raw: parsed,
  }
}

/**
 * Platform account summary: ONE GET returns everything the widget needs —
 * the normal (recharge) wallet balance, the bonus wallet balance, and the
 * lifetime total costs (cumulative consumption). The platform web app
 * authenticates with a Bearer token (localStorage `userToken`) plus a set of
 * x-client-* headers; the old cookie-based endpoints are gone.
 */
async function fetchSummary(platformToken) {
  const tz = -new Date().getTimezoneOffset() * 60
  const url = 'https://platform.deepseek.com/api/v0/users/get_user_summary'
  const headers = {
    authorization: `Bearer ${platformToken}`,
    accept: '*/*',
    'x-client-bundle-id': 'com.deepseek.chat',
    'x-client-locale': 'zh_CN',
    'x-client-platform': 'web',
    'x-client-timezone-offset': String(tz),
    'x-client-version': '1.0.0',
  }
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) })
    const raw = await res.text()
    let parsed = null
    try {
      parsed = JSON.parse(raw)
    } catch {
      // non-JSON body; reported below
    }
    if (!res.ok) {
      return { ok: false, error: `summary endpoint HTTP ${res.status}`, raw: parsed ?? raw }
    }
    if (parsed === null) {
      return { ok: false, error: 'summary endpoint returned non-JSON', raw }
    }
    if (typeof parsed.code === 'number' && parsed.code !== 0) {
      return { ok: false, error: `platform error ${parsed.code}: ${parsed.msg ?? 'unknown'}`, raw: parsed }
    }
    const biz = parsed?.data?.biz_data
    if (biz === null || typeof biz !== 'object') {
      const bizCode = parsed?.data?.biz_code ?? '?'
      return { ok: false, error: `summary biz error ${bizCode}: ${parsed?.data?.biz_msg ?? 'unknown'}`, raw: parsed }
    }
    const wallets = Array.isArray(biz.normal_wallets) ? biz.normal_wallets : []
    const bonus = Array.isArray(biz.bonus_wallets) ? biz.bonus_wallets : []
    const costs = Array.isArray(biz.total_costs) ? biz.total_costs : []
    const toNum = (v) => {
      const n = Number(v)
      return Number.isFinite(n) ? n : 0
    }
    const normal = wallets.reduce((sum, w) => sum + toNum(w.balance), 0)
    const granted = bonus.reduce((sum, w) => sum + toNum(w.balance), 0)
    const consumed = costs.reduce((sum, c) => sum + toNum(c.amount), 0)
    const currency = wallets[0]?.currency ?? costs[0]?.currency ?? 'CNY'
    rawCache.set('summary', parsed)
    return {
      ok: true,
      currency,
      total: normal + granted,
      toppedUp: normal,
      granted,
      consumed,
      source: url,
      raw: parsed,
    }
  } catch (error) {
    return { ok: false, error: String(error), raw: null }
  }
}

/** Short-lived summary cache so one refresh's balance+usage calls share a fetch. */
let summaryCache = null
async function getSummary(platformToken) {
  const now = Date.now()
  if (summaryCache !== null && summaryCache.token === platformToken && now - summaryCache.at < 15000) {
    return summaryCache.data
  }
  const data = await fetchSummary(platformToken)
  if (data.ok) summaryCache = { at: now, token: platformToken, data }
  return data
}

/** The configured platform token (new field or migrated legacy name). */
function platformTokenOf(cfg) {
  return typeof cfg.platformToken === 'string' && cfg.platformToken.length > 0
    ? cfg.platformToken
    : (typeof cfg.userToken === 'string' && cfg.userToken.length > 0 ? cfg.userToken : '')
}

const server = createServer(async (request, response) => {
  const config = await loadConfig()
  const cors = corsHeaders(config, request)
  const url = new URL(request.url ?? '/', `http://${HOST}:${PORT}`)
  const path = url.pathname

  try {
    if (request.method === 'OPTIONS') {
      response.writeHead(204, cors)
      response.end()
      return
    }

    if (request.method === 'GET' && path === '/api/status') {
      const cfg = await loadConfig()
      json(response, 200, {
        ok: true,
        bridge: 'deepseek-usage-bridge',
        version: VERSION,
        configured: {
          apiKey: typeof cfg.apiKey === 'string' && cfg.apiKey.length > 0,
          platformToken: typeof cfg.platformToken === 'string' && cfg.platformToken.length > 0,
        },
      }, cors)
      return
    }

    if (request.method === 'POST' && path === '/api/config') {
      const body = await readBody(request)
      const patch = {}
      if (typeof body.apiKey === 'string') patch.apiKey = body.apiKey.trim()
      if (typeof body.platformToken === 'string' && body.platformToken.trim() !== '') {
        patch.platformToken = body.platformToken.trim()
        patch.userToken = undefined // legacy cookie field: superseded by the Bearer token
      } else if (typeof body.userToken === 'string' && body.userToken.trim() !== '') {
        patch.platformToken = body.userToken.trim() // migrate the old field name
        patch.userToken = undefined
      }
      if (Array.isArray(body.allowedOrigins)) patch.allowedOrigins = body.allowedOrigins
      if (Object.keys(patch).length === 0) {
        json(response, 400, { ok: false, error: 'nothing to configure (apiKey / platformToken / allowedOrigins)' }, cors)
        return
      }
      const next = await saveConfig(patch)
      json(response, 200, {
        ok: true,
        configured: {
          apiKey: typeof next.apiKey === 'string' && next.apiKey.length > 0,
          platformToken: typeof next.platformToken === 'string' && next.platformToken.length > 0,
        },
      }, cors)
      return
    }

    if (request.method === 'GET' && path === '/api/balance') {
      const cfg = await loadConfig()
      const token = platformTokenOf(cfg)
      if (token !== '') {
        // Preferred source: the platform summary (works with the session
        // token; matches the numbers the platform page shows).
        const summary = await getSummary(token)
        if (!summary.ok) {
          json(response, 200, { ok: false, error: summary.error, raw: summary.raw ?? null }, cors)
          return
        }
        json(response, 200, {
          ok: true,
          total: summary.total,
          toppedUp: summary.toppedUp,
          granted: summary.granted,
          currency: summary.currency,
          isAvailable: true,
          raw: summary.raw,
        }, cors)
        return
      }
      // Fallback: the official API-key balance endpoint.
      if (typeof cfg.apiKey !== 'string' || cfg.apiKey.length === 0) {
        json(response, 200, { ok: false, error: 'neither platform token nor API key configured — open the widget and paste the userToken' }, cors)
        return
      }
      const result = await fetchBalance(cfg.apiKey)
      if (!result.ok) {
        json(response, 200, { ok: false, error: result.error, raw: result.raw ?? null }, cors)
        return
      }
      json(response, 200, result, cors)
      return
    }

    if (request.method === 'GET' && path === '/api/usage') {
      const cfg = await loadConfig()
      const token = platformTokenOf(cfg)
      if (token === '') {
        json(response, 200, { ok: false, error: 'platform token not configured — open the widget and paste the userToken from platform.deepseek.com localStorage' }, cors)
        return
      }
      const summary = await getSummary(token)
      if (!summary.ok) {
        json(response, 200, { ok: false, error: summary.error, raw: summary.raw ?? null }, cors)
        return
      }
      json(response, 200, {
        ok: true,
        consumed: summary.consumed,
        currency: summary.currency,
        source: summary.source,
        raw: summary.raw,
      }, cors)
      return
    }

    if (request.method === 'GET' && path === '/api/raw') {
      const kind = url.searchParams.get('kind') ?? 'usage'
      const cfg = await loadConfig()
      const token = platformTokenOf(cfg)
      if (token !== '') {
        const summary = await fetchSummary(token)
        json(response, 200, summary.ok ? summary.raw : { ok: false, error: summary.error, raw: summary.raw ?? null }, cors)
        return
      }
      if (kind === 'balance') {
        if (typeof cfg.apiKey !== 'string' || cfg.apiKey.length === 0) {
          json(response, 200, { ok: false, error: 'api key not configured' }, cors)
          return
        }
        const result = await fetchBalance(cfg.apiKey)
        json(response, 200, result.ok ? result.raw : { ok: false, error: result.error }, cors)
        return
      }
      json(response, 200, { ok: false, error: 'platform token not configured' }, cors)
      return
    }

    json(response, 404, { ok: false, error: `no such route: ${path}` }, cors)
  } catch (error) {
    json(response, 500, { ok: false, error: String(error) }, cors)
  }
})

server.listen(PORT, HOST, () => {
  console.log(`[deepseek-usage-bridge] listening on http://${HOST}:${PORT}`)
  console.log(`[deepseek-usage-bridge] config file: ${CONFIG_PATH}`)
  console.log(`[deepseek-usage-bridge] status: http://${HOST}:${PORT}/api/status`)
})
