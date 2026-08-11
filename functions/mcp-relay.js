// ===== MCP 中转 =====
// 设计与理由见 PROMPT/26_终端页.md §4。
//
// 为什么要中转：MCP 服务器大多不给浏览器发 CORS 头，也不 expose Mcp-Session-Id，
// 直连时前端连失败原因都拿不到（浏览器把 CORS / DNS / 证书错误统一成一个 TypeError）。
// 走服务端就没有跨源这回事，会话头也能原样带回来。
//
// 协议：目标地址放 X-MCP-Target；要转发给 MCP 服务器的头统一加 X-MCP-H- 前缀。
// 不做「原样透传所有头」—— 那会把浏览器自己带的 Cookie / Referer 一起送出去。
//
// 这是一个会替调用方发请求的端点，等同于半个代理。三道闸门缺一不可：
// 1) Origin 白名单，2) 目标地址不能是内网 / 回环，3) 重定向逐跳重新校验。

const HEADER_PREFIX = 'x-mcp-h-'
const TARGET_HEADER = 'x-mcp-target'
const TIMEOUT_MS = 60000            // SSE 响应可能开着不动，比普通接口给得宽
const MAX_BODY = 256 * 1024
const MAX_REDIRECT = 3

// 转发给 MCP 服务器时永远不带的头：要么由 fetch 自己管，要么是浏览器身份，不该跟着出去
const HEADER_DENY = new Set([
  'host', 'cookie', 'cookie2', 'referer', 'origin', 'connection', 'keep-alive',
  'transfer-encoding', 'upgrade', 'te', 'trailer', 'proxy-authorization', 'content-length'
])

// 回给浏览器的响应头白名单。其余（Set-Cookie 尤其）一律丢掉
const RESPONSE_PASS = [
  'content-type', 'mcp-session-id', 'mcp-protocol-version', 'www-authenticate',
  'retry-after', 'cache-control', 'x-accel-buffering'
]

// 中转自己的错（不是 MCP 服务器的错）都带这个头。少了它，前端会把
// {"error":"upstream_failed"} 当成 MCP 服务器返回的 JSON-RPC 错误，把真正的原因吃掉
const ERROR_MARK = 'X-MCP-Relay-Error'

function json(status, body, origin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      [ERROR_MARK]: '1',
      ...corsHeaders(origin)
    }
  })
}

function corsHeaders(origin) {
  if (!origin) return {}
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept, X-MCP-Target, X-MCP-H-*',
    'Access-Control-Expose-Headers': RESPONSE_PASS.concat([ERROR_MARK]).join(', '),
    'Access-Control-Max-Age': '600',
    'Vary': 'Origin'
  }
}

// 允许哪些站点用这个中转。默认只有本站自己；要给别的前端用就配 MCP_RELAY_ORIGINS
function allowedOrigin(request, env) {
  const origin = request.headers.get('Origin')
  const self = new URL(request.url).origin
  if (!origin) return self                     // 非浏览器调用（curl）没有 Origin，回本站源即可
  const list = (env.MCP_RELAY_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean)
  if (origin === self) return origin
  if (list.includes(origin)) return origin
  return ''
}

// 内网 / 回环 / 云元数据地址一律拒绝。Worker 本来也路由不到这些地址，
// 但这段逻辑同时被本地 dev-server 复用，那边是真能打到 127.0.0.1 的
function isBlockedHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
      host.endsWith('.internal') || host === 'metadata.google.internal') return true

  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (v4) {
    const a = +v4[1], b = +v4[2]
    if (a === 10 || a === 127 || a === 0) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 169 && b === 254) return true            // 含 169.254.169.254 元数据端点
    if (a === 100 && b >= 64 && b <= 127) return true  // 运营商级 NAT
    if (a >= 224) return true                          // 组播 / 保留
    return false
  }
  if (host.includes(':')) {
    if (host === '::1' || host === '::') return true
    const head = host.slice(0, 4)
    if (head === 'fe80' || head === 'fc00' || head === 'fd00') return true
    if (/^f[cd]/.test(host)) return true                // fc00::/7 唯一本地地址
    return false
  }
  return false
}

function checkTarget(raw) {
  let url
  try { url = new URL(raw) } catch { return { error: '目标地址不是合法 URL' } }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { error: '只支持 http / https 目标' }
  if (isBlockedHost(url.hostname)) return { error: '目标地址指向内网或回环，已拒绝' }
  return { url }
}

// 手动跟随重定向：交给 fetch 自动跟会绕过上面的地址校验，
// 一个「公网地址 302 到 169.254.169.254」就能把这里变成内网探针
async function fetchFollow(target, init) {
  let url = target
  for (let hop = 0; hop <= MAX_REDIRECT; hop++) {
    const res = await fetch(url, { ...init, redirect: 'manual' })
    if (res.status < 300 || res.status >= 400) return res
    const location = res.headers.get('location')
    if (!location) return res
    const next = checkTarget(new URL(location, url).toString())
    if (next.error) throw new Error('重定向目标不合法：' + next.error)
    url = next.url.toString()
    // 303 与「POST 收到 301/302」按 HTTP 语义转成 GET，不能把请求体再发一遍
    if (res.status === 303 || (init.method === 'POST' && (res.status === 301 || res.status === 302))) {
      init = { ...init, method: 'GET', body: undefined }
    }
  }
  throw new Error('重定向次数过多')
}

export async function onRequest(context) {
  const { request, env } = context
  const origin = allowedOrigin(request, env)

  if (request.method === 'OPTIONS') {
    if (!origin) return new Response('来源不被允许', { status: 403 })
    return new Response(null, { status: 204, headers: corsHeaders(origin) })
  }
  if (!origin) return json(403, { error: 'origin_not_allowed', message: '这个中转不接受该来源。' }, '')

  const method = request.method.toUpperCase()
  if (method !== 'POST' && method !== 'GET' && method !== 'DELETE') {
    return json(405, { error: 'method_not_allowed', message: '只支持 GET / POST / DELETE。' }, origin)
  }

  const rawTarget = request.headers.get(TARGET_HEADER)
  if (!rawTarget) return json(400, { error: 'no_target', message: '缺少 X-MCP-Target 头。' }, origin)

  const checked = checkTarget(rawTarget)
  if (checked.error) return json(400, { error: 'bad_target', message: checked.error }, origin)

  const headers = new Headers()
  for (const [name, value] of request.headers) {
    const lower = name.toLowerCase()
    if (lower === 'content-type' || lower === 'accept') {
      headers.set(name, value)
    } else if (lower.startsWith(HEADER_PREFIX)) {
      const real = lower.slice(HEADER_PREFIX.length)
      if (!real || HEADER_DENY.has(real)) continue
      headers.set(real, value)
    }
  }

  const init = { method, headers, signal: AbortSignal.timeout(TIMEOUT_MS) }
  if (method === 'POST') {
    const body = await request.text()
    if (body.length > MAX_BODY) {
      return json(413, { error: 'body_too_large', message: '请求体超过 ' + MAX_BODY + ' 字节。' }, origin)
    }
    init.body = body
  }

  let upstream
  try {
    upstream = await fetchFollow(checked.url.toString(), init)
  } catch (err) {
    const reason = err && err.name === 'TimeoutError' ? '上游超时未响应' : String((err && err.message) || err)
    return json(502, { error: 'upstream_failed', message: '连不上目标服务器：' + reason }, origin)
  }

  const out = new Headers(corsHeaders(origin))
  for (const name of RESPONSE_PASS) {
    const value = upstream.headers.get(name)
    if (value) out.set(name, value)
  }
  out.set('Cache-Control', 'no-store')
  // SSE 直接把上游的流接过来，不缓冲：缓冲会让进度通知等到最后才一起到
  return new Response(upstream.body, { status: upstream.status, headers: out })
}
