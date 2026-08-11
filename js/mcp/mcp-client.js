// ===== MCP 协议层 =====
// 设计与理由见 PROMPT/26_终端页.md。本文件不碰 DOM，只做 JSON-RPC 收发与代次判定。
//
// 支持两代传输，共用同一个 HTTP 通道：
//   现代（2026-07-28）：无握手，每个请求自带 _meta 与 Mcp-* 请求头
//   传统（2025-03-26 / 2025-06-18 / 2025-11-25）：initialize 握手 + Mcp-Session-Id
// 2024-11-05 的 HTTP+SSE 双端点传输只识别、不实现，识别到就报错让用户知道原因。

var MCP_MODERN_VERSION = '2026-07-28'
var MCP_LEGACY_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26']   // 由新到旧，握手时报最新的
var MCP_DEAD_VERSION = '2024-11-05'

var MCP_CLIENT_INFO = { name: 'qu-phone-terminal', title: 'Qu Phone 终端', version: '1.0.0' }
var MCP_CLIENT_CAPS = {}         // 采样 / 抽取 / roots 都没实现，如实报空

var MCP_TIMEOUT = 30000
var MCP_PAGE_LIMIT = 10          // 分页游标最多翻这么多页，防服务端游标不收敛把页面卡死
var MCP_RELAY_DEFAULT = '/mcp-relay'

// 现代版 _meta 的三个键名，规范写死的字符串，不要改
var MCP_META_VERSION = 'io.modelcontextprotocol/protocolVersion'
var MCP_META_CLIENT = 'io.modelcontextprotocol/clientInfo'
var MCP_META_CAPS = 'io.modelcontextprotocol/clientCapabilities'
var MCP_META_SERVER = 'io.modelcontextprotocol/serverInfo'

// 规范给协议级错误预留的号段。落在这个区间 = 对面是现代服务器，不能回落到 initialize
var MCP_ERR_PROTO_MIN = -32029
var MCP_ERR_PROTO_MAX = -32020
var MCP_ERR_UNSUPPORTED_VERSION = -32022
var MCP_ERR_HEADER_MISMATCH = -32020

// 只有这三个方法要带 Mcp-Name 头
var MCP_NAMED_METHODS = { 'tools/call': 'name', 'resources/read': 'uri', 'prompts/get': 'name' }

var _mcpReqSeq = 0

// ===== 错误 =====
// kind 决定页面上给什么提示：network 让用户换中转，auth 让用户去授权，legacy-sse 是明确不支持
function mcpError(kind, message, extra) {
  var err = new Error(message)
  err.mcpKind = kind
  err.mcpMessage = message
  if (extra) for (var k in extra) if (extra.hasOwnProperty(k)) err[k] = extra[k]
  return err
}

function mcpIsProtocolError(code) {
  return typeof code === 'number' && code >= MCP_ERR_PROTO_MIN && code <= MCP_ERR_PROTO_MAX
}

// ===== 小工具 =====
function mcpNow() {
  return (window.performance && performance.now) ? performance.now() : Date.now()
}

function mcpB64Utf8(str) {
  // btoa 只认 latin1，先把 UTF-8 摊成单字节序列再编码
  return btoa(unescape(encodeURIComponent(str)))
}

// 头值只允许可见 ASCII 且首尾无空白，其余一律走规范的 base64 哨兵格式
function mcpHeaderValue(raw) {
  var s = String(raw)
  var plain = /^[\x21-\x7E]([\x20-\x7E]*[\x21-\x7E])?$/.test(s)
  var sentinel = s.indexOf('=?base64?') === 0 && s.slice(-2) === '?='
  if (plain && !sentinel) return s
  return '=?base64?' + mcpB64Utf8(s) + '?='
}

function mcpAssign(target, src) {
  if (src) for (var k in src) if (src.hasOwnProperty(k)) target[k] = src[k]
  return target
}

// 查询串鉴权：把键值拼到目标地址上。已有同名参数直接覆盖
function mcpTargetUrl(conn) {
  var list = conn.query || []
  if (!list.length) return conn.url
  var url = conn.url
  var parts = []
  for (var i = 0; i < list.length; i++) {
    if (!list[i] || !list[i].k) continue
    parts.push(encodeURIComponent(list[i].k) + '=' + encodeURIComponent(list[i].v == null ? '' : list[i].v))
  }
  if (!parts.length) return url
  var hash = url.indexOf('#')
  if (hash >= 0) url = url.slice(0, hash)
  return url + (url.indexOf('?') >= 0 ? '&' : '?') + parts.join('&')
}

// ===== HTTP 通道 =====
// 直连：浏览器直接打 MCP 服务器，成败取决于对方的 CORS
// 中转：所有要转发的头加 X-MCP-H- 前缀，中转端剥前缀再发出去。见 functions/mcp-relay.js
function mcpHttp(conn, opt) {
  var target = mcpTargetUrl(conn)
  var url, headers = {}

  if (conn.route === 'relay') {
    url = conn.relayUrl || MCP_RELAY_DEFAULT
    headers['X-MCP-Target'] = target
    for (var k in opt.headers) {
      if (!opt.headers.hasOwnProperty(k)) continue
      // Content-Type / Accept 中转端原样透传，不必加前缀，加了反而要中转端还原
      if (k === 'Content-Type' || k === 'Accept') headers[k] = opt.headers[k]
      else headers['X-MCP-H-' + k] = opt.headers[k]
    }
  } else {
    url = target
    mcpAssign(headers, opt.headers)
  }

  var init = { method: opt.method || 'POST', headers: headers, mode: 'cors', credentials: 'omit', cache: 'no-store' }
  if (opt.body != null) init.body = opt.body

  var ctrl = null
  var timer = null
  if (typeof AbortController !== 'undefined') {
    ctrl = new AbortController()
    init.signal = ctrl.signal
  }

  return new Promise(function (resolve, reject) {
    timer = setTimeout(function () {
      timer = null
      if (ctrl) ctrl.abort()
      reject(mcpError('timeout', '请求超时（' + Math.round(opt.timeout || MCP_TIMEOUT) + 'ms 无响应）'))
    }, opt.timeout || MCP_TIMEOUT)

    fetch(url, init).then(function (res) {
      if (timer !== null) { clearTimeout(timer); timer = null }
      resolve(res)
    }, function (err) {
      if (timer === null) return          // 超时已经 reject 过，abort 触发的这次忽略
      clearTimeout(timer); timer = null
      // 浏览器不会告诉脚本失败的真实原因（CORS / DNS / 证书都是同一个 TypeError），
      // 所以这里只能按连接方式给出可操作的猜测
      reject(mcpError('network', conn.route === 'relay'
        ? '连不上中转（' + url + '）'
        : '直连失败：可能是对方没放行跨源，改用中转再试', { cause: String(err && err.message || err) }))
    })
  })
}

// ===== SSE / JSON 响应解析 =====
// 服务器对同一个 POST 可以回 application/json，也可以回 text/event-stream，客户端两种都必须认。
function mcpParseSseBlock(block) {
  var lines = block.split(/\r?\n/)
  var data = []
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i]
    if (!line || line.charAt(0) === ':') continue      // 空行与注释（心跳）
    var colon = line.indexOf(':')
    var field = colon < 0 ? line : line.slice(0, colon)
    var value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '')
    if (field === 'data') data.push(value)
  }
  if (!data.length) return null
  try { return JSON.parse(data.join('\n')) } catch (e) { return null }
}

// 把 SSE 流摊成消息数组。能流式读就流式读，读不到 body（老 Safari）就整段读完再解析
function mcpReadSse(res, onMessage) {
  function drain(buf, tail) {
    var blocks = buf.split(/\r?\n\r?\n/)
    var rest = tail ? '' : blocks.pop()
    for (var i = 0; i < blocks.length; i++) {
      var msg = mcpParseSseBlock(blocks[i])
      if (msg) onMessage(msg)
    }
    return rest
  }

  if (!res.body || !res.body.getReader) {
    return res.text().then(function (text) { drain(text, true) })
  }

  var reader = res.body.getReader()
  var decoder = new TextDecoder()
  var buf = ''
  function pump() {
    return reader.read().then(function (chunk) {
      if (chunk.done) { drain(buf + decoder.decode(), true); return }
      buf = drain(buf + decoder.decode(chunk.value, { stream: true }), false)
      return pump()
    })
  }
  return pump()
}

// 发一条 JSON-RPC 请求，拿到它的响应。中途的通知交给 onNotify
function mcpSend(conn, headers, body, id, onNotify) {
  var started = mcpNow()
  return mcpHttp(conn, { method: 'POST', headers: headers, body: JSON.stringify(body) }).then(function (res) {
    var ctype = (res.headers.get('content-type') || '').toLowerCase()
    var sessionId = res.headers.get('mcp-session-id')
    var meta = { status: res.status, sessionId: sessionId, ms: Math.round(mcpNow() - started), res: res }

    // 中转自己报的错（目标不合法 / 连不上 / 来源被拒）。它的响应体长得也像 {"error":...}，
    // 不靠这个标记头区分就会被当成 MCP 服务器返回的 JSON-RPC 错误，真正的原因就丢了
    if (res.headers.get('x-mcp-relay-error')) {
      return res.text().then(function (text) {
        var body = null
        try { body = JSON.parse(text) } catch (e) {}
        throw mcpError('relay', '中转拒绝了这次请求：' + ((body && body.message) || text.slice(0, 120) || 'HTTP ' + res.status),
          { httpStatus: res.status })
      })
    }

    if (res.status === 202) return { meta: meta, message: null }       // 通知被接受，没有响应体

    if (ctype.indexOf('text/event-stream') >= 0) {
      var answer = null
      return mcpReadSse(res, function (msg) {
        if (msg && msg.id === id && (msg.result !== undefined || msg.error !== undefined)) answer = msg
        else if (onNotify) onNotify(msg)
      }).then(function () {
        return { meta: meta, message: answer }
      })
    }

    return res.text().then(function (text) {
      meta.raw = text
      if (!text) return { meta: meta, message: null }
      var parsed
      try { parsed = JSON.parse(text) } catch (e) {
        throw mcpError('protocol', 'HTTP ' + res.status + '：响应不是 JSON（' + (ctype || '无 Content-Type') + '）',
          { httpStatus: res.status, snippet: text.slice(0, 200) })
      }
      if (Object.prototype.toString.call(parsed) === '[object Array]') {
        for (var i = 0; i < parsed.length; i++) {
          if (parsed[i] && parsed[i].id === id) return { meta: meta, message: parsed[i] }
          if (onNotify) onNotify(parsed[i])
        }
        return { meta: meta, message: null }
      }
      return { meta: meta, message: parsed }
    })
  })
}

// ===== 现代版（2026-07-28）=====
// 无会话、无握手。每个请求都要自带 _meta 与三个 Mcp-* 头，头值和体内的值对不上服务器会打回来
function mcpModernBody(id, method, params) {
  var p = mcpAssign({}, params || {})
  var meta = mcpAssign({}, p._meta || {})
  meta[MCP_META_VERSION] = MCP_MODERN_VERSION
  meta[MCP_META_CLIENT] = MCP_CLIENT_INFO
  meta[MCP_META_CAPS] = MCP_CLIENT_CAPS
  p._meta = meta
  return { jsonrpc: '2.0', id: id, method: method, params: p }
}

function mcpModernHeaders(method, params, tool) {
  var h = {
    'Content-Type': 'application/json',
    'Accept': 'application/json, text/event-stream',
    'MCP-Protocol-Version': MCP_MODERN_VERSION,
    'Mcp-Method': method
  }
  var nameKey = MCP_NAMED_METHODS[method]
  if (nameKey && params && params[nameKey] != null) h['Mcp-Name'] = mcpHeaderValue(params[nameKey])
  if (method === 'tools/call' && tool) {
    var mirrors = mcpHeaderParams(tool)
    for (var i = 0; i < mirrors.length; i++) {
      var v = mcpReadPath(params && params.arguments, mirrors[i].path)
      if (v === undefined || v === null) continue       // 没传值就不发头，服务器也不会等它
      h['Mcp-Param-' + mirrors[i].header] = mcpHeaderValue(typeof v === 'boolean' ? (v ? 'true' : 'false') : v)
    }
  }
  return h
}

function mcpReadPath(obj, path) {
  var cur = obj
  for (var i = 0; i < path.length; i++) {
    if (cur == null || typeof cur !== 'object') return undefined
    cur = cur[path[i]]
  }
  return cur
}

// x-mcp-header：服务器指定某些工具参数要镜像成 HTTP 头，规范要求客户端必须支持。
// 只认由 properties 一路走下来的属性，穿过 items / oneOf / $ref 的标注一律作废
var MCP_TOKEN_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/

function mcpCollectHeaderParams(schema, path, out, seen) {
  if (!schema || typeof schema !== 'object') return true
  var props = schema.properties
  if (!props) return true
  for (var key in props) {
    if (!props.hasOwnProperty(key)) continue
    var prop = props[key]
    if (!prop || typeof prop !== 'object') continue
    var here = path.concat([key])
    if (prop['x-mcp-header'] !== undefined) {
      var name = prop['x-mcp-header']
      var type = prop.type
      var lower = String(name).toLowerCase()
      if (!name || !MCP_TOKEN_RE.test(String(name))) return false
      if (type !== 'string' && type !== 'integer' && type !== 'boolean') return false
      if (seen[lower]) return false
      seen[lower] = true
      out.push({ path: here, header: String(name) })
    }
    if (!mcpCollectHeaderParams(prop, here, out, seen)) return false
  }
  return true
}

// 返回镜像清单；标注非法时返回 null —— 调用方要把这个工具整个剔掉
function mcpHeaderParams(tool) {
  if (tool && tool._mcpHeaderParams !== undefined) return tool._mcpHeaderParams
  var out = []
  var ok = mcpCollectHeaderParams(tool && tool.inputSchema, [], out, {})
  var result = ok ? out : null
  if (tool) tool._mcpHeaderParams = result
  return result
}

// ===== 传统版（2025-03-26 ~ 2025-11-25）=====
function mcpLegacyHeaders(session, method) {
  var h = {
    'Content-Type': 'application/json',
    'Accept': 'application/json, text/event-stream'
  }
  // initialize 自己不带版本头：版本还没协商出来。协商完的所有请求都要带
  if (method !== 'initialize' && session.version) h['MCP-Protocol-Version'] = session.version
  if (session.sessionId) h['Mcp-Session-Id'] = session.sessionId
  return h
}

// 通知没有 id，也没有响应，服务器只回 202。传统版握手的第二步就是它
function mcpNotify(session, method, params) {
  var body = { jsonrpc: '2.0', method: method }
  if (params) body.params = params
  var headers = mcpAssign(mcpLegacyHeaders(session, method), session.conn.headers)
  return mcpSend(session.conn, headers, body, null, null).then(function (out) {
    mcpLog(session, { at: Date.now(), method: method, dir: 'notify-out', ms: out.meta.ms, status: out.meta.status, request: body })
    if (out.meta.status >= 400) throw mcpHttpError(session, out.meta, out.message)
  })
}

// ===== 统一调用入口 =====
// session 由 mcpConnect 建出来，带着代次、版本与会话 ID
function mcpCall(session, method, params, opt) {
  opt = opt || {}
  var conn = session.conn
  var id = ++_mcpReqSeq
  var body, headers

  if (session.era === 'modern') {
    body = mcpModernBody(id, method, params)
    headers = mcpModernHeaders(method, params, opt.tool)
  } else {
    body = { jsonrpc: '2.0', id: id, method: method }
    if (params) body.params = params
    headers = mcpLegacyHeaders(session, method)
  }
  mcpAssign(headers, conn.headers)

  var entry = { at: Date.now(), method: method, dir: 'call', request: body }
  return mcpSend(conn, headers, body, id, function (note) {
    mcpLog(session, { at: Date.now(), method: note && note.method, dir: 'notify', response: note })
  }).then(function (out) {
    entry.ms = out.meta.ms
    entry.status = out.meta.status
    entry.response = out.message
    mcpLog(session, entry)

    if (out.meta.sessionId && session.era === 'legacy') session.sessionId = out.meta.sessionId

    var msg = out.message
    if (!msg) {
      if (out.meta.status >= 200 && out.meta.status < 300) return null
      throw mcpHttpError(session, out.meta, null)
    }
    if (msg.error) {
      if (out.meta.status === 401 || out.meta.status === 403) throw mcpAuthError(session, out.meta, msg.error)
      throw mcpError('rpc', mcpErrText(msg.error), {
        rpcCode: msg.error.code, rpcData: msg.error.data, httpStatus: out.meta.status
      })
    }
    if (out.meta.status >= 400) throw mcpHttpError(session, out.meta, msg)
    // 现代版的多轮请求（MRTR）：服务器要采样 / 抽取 / roots。本终端没实现这三样，明说
    if (msg.result && msg.result.inputRequests) {
      throw mcpError('input-required', '服务器要求交互输入（' + mcpInputKinds(msg.result.inputRequests) + '），本终端未实现这类回合',
        { inputRequests: msg.result.inputRequests })
    }
    return msg.result
  }).catch(function (err) {
    if (!entry.ms) { entry.ms = 0; entry.error = err.mcpMessage || String(err); mcpLog(session, entry) }
    throw err
  })
}

function mcpInputKinds(list) {
  var names = []
  for (var i = 0; i < list.length; i++) if (list[i] && list[i].method) names.push(list[i].method)
  return names.length ? names.join(' / ') : '未知类型'
}

// error 按规范是对象，但真实世界里见过直接塞字符串的，两种都要能读出人话
function mcpErrText(e) {
  if (typeof e === 'string') return e
  var text = (e && e.message) || '服务器返回错误'
  if (e && e.code != null) text += '（code ' + e.code + '）'
  return text
}

function mcpAuthError(session, meta, rpcErr) {
  var challenge = meta.res ? meta.res.headers.get('www-authenticate') : ''
  return mcpError('auth', meta.status === 403 ? '权限不足，需要更大的授权范围' : '未授权，需要先完成授权',
    { httpStatus: meta.status, challenge: challenge || '', rpcData: rpcErr && rpcErr.data })
}

function mcpHttpError(session, meta, msg) {
  // 传统版最典型的坑：服务器要会话，但直连时浏览器读不到 Mcp-Session-Id 响应头
  if ((meta.status === 400 || meta.status === 404) && session.era === 'legacy' &&
      session.sessionBlind && !session.sessionId) {
    return mcpError('session', '服务器要求会话，但直连模式下浏览器读不到 Mcp-Session-Id 响应头，请改用中转',
      { httpStatus: meta.status })
  }
  return mcpError('http', 'HTTP ' + meta.status + (msg && msg.error ? '：' + mcpErrText(msg.error) : ''),
    { httpStatus: meta.status })
}

function mcpLog(session, entry) {
  if (!session.log) session.log = []
  session.log.push(entry)
  if (session.log.length > 200) session.log.shift()
  if (session.onLog) session.onLog(entry)
}

// ===== 代次探测 =====
// 规范给的顺序：先按现代版发一个 server/discover；400 时先看响应体
//   体里是协议号段内的 JSON-RPC 错误 → 对面是现代服务器，按它给的版本重试
//   其余情况（含 404 / 405 / 空体）→ 回落到 initialize 握手
function mcpProbe(conn) {
  var id = ++_mcpReqSeq
  var body = mcpModernBody(id, 'server/discover', {})
  var headers = mcpModernHeaders('server/discover', {})
  mcpAssign(headers, conn.headers)

  return mcpSend(conn, headers, body, id, null).then(function (out) {
    var msg = out.message
    var status = out.meta.status

    if (status === 401 || status === 403) throw mcpAuthError({ era: 'modern' }, out.meta, msg && msg.error)

    if (msg && msg.result && status < 400) return { era: 'modern', discover: msg.result }

    if (msg && msg.error) {
      if (mcpIsProtocolError(msg.error.code)) {
        // 现代服务器，但不支持我们报的版本。我们现代版只会 2026-07-28，谈不拢就走传统版
        var supported = (msg.error.data && msg.error.data.supported) || []
        for (var i = 0; i < supported.length; i++) {
          if (supported[i] === MCP_MODERN_VERSION) {
            throw mcpError('protocol', '服务器声称支持 ' + MCP_MODERN_VERSION + ' 却又拒绝了它', { rpcData: msg.error.data })
          }
        }
        return { era: 'legacy', hint: supported }
      }
      // 404 + -32601 = 现代服务器但没实现 server/discover，仍按现代版走
      if (status === 404 && msg.error.code === -32601) return { era: 'modern', discover: null }
    }

    return { era: 'legacy' }
  })
}

// 传统版握手：initialize → 确认版本 → notifications/initialized
function mcpHandshake(session) {
  var conn = session.conn
  session.version = MCP_LEGACY_VERSIONS[0]
  return mcpCall(session, 'initialize', {
    protocolVersion: MCP_LEGACY_VERSIONS[0],
    capabilities: MCP_CLIENT_CAPS,
    clientInfo: MCP_CLIENT_INFO
  }).then(function (result) {
    var got = result && result.protocolVersion
    if (got === MCP_DEAD_VERSION) {
      throw mcpError('legacy-sse', '服务器只支持已废弃的 ' + MCP_DEAD_VERSION + ' 传输，本终端不支持这一代')
    }
    var ok = false
    for (var i = 0; i < MCP_LEGACY_VERSIONS.length; i++) if (MCP_LEGACY_VERSIONS[i] === got) ok = true
    if (!ok) {
      throw mcpError('protocol', '协商到的协议版本本终端不支持：' + (got || '（服务器没报版本）'))
    }
    session.version = got
    session.serverInfo = result.serverInfo || null
    session.capabilities = result.capabilities || {}
    session.instructions = result.instructions || ''
    // 直连且服务器没 expose 这个响应头时，会话 ID 我们根本读不到，先记下来供后面报错用
    session.sessionBlind = conn.route === 'direct' && !session.sessionId
    return mcpNotify(session, 'notifications/initialized')
  }).then(function () { return session })
}

// 兜底诊断：POST 走不通时看看是不是 2024-11-05 的双端点老传输。只识别，不实现
function mcpSniffDeadTransport(conn) {
  return mcpHttp(conn, {
    method: 'GET',
    headers: { 'Accept': 'text/event-stream' },
    timeout: 6000
  }).then(function (res) {
    var ctype = (res.headers.get('content-type') || '').toLowerCase()
    if (res.body && res.body.cancel) try { res.body.cancel() } catch (e) {}
    return res.status < 400 && ctype.indexOf('text/event-stream') >= 0
  }, function () { return false })
}

// ===== 建立连接 =====
// conn: { url, route:'direct'|'relay', relayUrl, headers:{}, query:[{k,v}] }
function mcpConnect(conn, onLog) {
  var session = { conn: conn, era: '', version: '', sessionId: '', log: [], onLog: onLog || null }
  var started = mcpNow()

  return mcpProbe(conn).then(function (probe) {
    if (probe.era === 'modern') {
      session.era = 'modern'
      session.version = MCP_MODERN_VERSION
      var d = probe.discover
      if (d) {
        session.capabilities = d.capabilities || {}
        session.instructions = d.instructions || ''
        session.serverInfo = (d._meta && d._meta[MCP_META_SERVER]) || null
        session.supportedVersions = d.supportedVersions || [MCP_MODERN_VERSION]
      } else {
        // 现代服务器但没实现 server/discover（规范说 MUST，现实里可能没有）。
        // 三样能力都乐观地试一遍，拉不动的会被 mcpLoadCatalog() 收进 errors 显示出来
        session.capabilities = { tools: {}, resources: {}, prompts: {} }
        session.supportedVersions = [MCP_MODERN_VERSION]
      }
      return session
    }
    session.era = 'legacy'
    return mcpHandshake(session)
  }).then(function () {
    session.handshakeMs = Math.round(mcpNow() - started)
    return session
  }).catch(function (err) {
    // 握手彻底失败时补一次老传输探测，把「连不上」变成「知道为什么连不上」
    if (err.mcpKind === 'auth' || err.mcpKind === 'legacy-sse') throw err
    return mcpSniffDeadTransport(conn).then(function (isDead) {
      if (isDead) {
        throw mcpError('legacy-sse', '这是 ' + MCP_DEAD_VERSION + ' 的 HTTP+SSE 老传输（GET 拿 endpoint 事件），本终端不支持这一代')
      }
      throw err
    })
  })
}

// 传统版才有会话可断。现代版无状态，断开只是本地丢掉 session
function mcpDisconnect(session) {
  if (!session || session.era !== 'legacy' || !session.sessionId) return Promise.resolve()
  return mcpHttp(session.conn, {
    method: 'DELETE',
    headers: mcpAssign(mcpLegacyHeaders(session, 'delete'), session.conn.headers),
    timeout: 6000
  }).then(function () {}, function () {})     // 服务器可以拒绝销毁会话，失败不算错
}

// ===== 清单拉取 =====
function mcpListAll(session, method, key) {
  var items = []
  var pages = 0
  function step(cursor) {
    pages++
    return mcpCall(session, method, cursor ? { cursor: cursor } : {}).then(function (result) {
      var got = (result && result[key]) || []
      for (var i = 0; i < got.length; i++) items.push(got[i])
      var next = result && result.nextCursor
      if (next && pages < MCP_PAGE_LIMIT) return step(next)
      return items
    })
  }
  return step('')
}

// 按服务器声明的能力拉清单。没声明的能力不发请求 —— 发了多半是 -32601
function mcpLoadCatalog(session) {
  var caps = session.capabilities || {}
  var jobs = []
  var out = { tools: [], resources: [], resourceTemplates: [], prompts: [], errors: [] }

  function guard(name, promise, sink) {
    return promise.then(function (list) { out[sink] = list }, function (err) {
      out.errors.push(name + '：' + (err.mcpMessage || String(err)))
    })
  }

  if (caps.tools) jobs.push(guard('工具', mcpListAll(session, 'tools/list', 'tools'), 'tools'))
  if (caps.resources) {
    jobs.push(guard('资源', mcpListAll(session, 'resources/list', 'resources'), 'resources'))
    jobs.push(guard('资源模板', mcpListAll(session, 'resources/templates/list', 'resourceTemplates'), 'resourceTemplates'))
  }
  if (caps.prompts) jobs.push(guard('提示词', mcpListAll(session, 'prompts/list', 'prompts'), 'prompts'))

  return Promise.all(jobs).then(function () {
    // x-mcp-header 标注非法的工具必须整个剔掉，规范要求，且不能连累别的工具
    var kept = []
    for (var i = 0; i < out.tools.length; i++) {
      if (mcpHeaderParams(out.tools[i]) === null) {
        console.warn('MCP：工具 ' + out.tools[i].name + ' 的 x-mcp-header 标注非法，已跳过')
        continue
      }
      kept.push(out.tools[i])
    }
    out.tools = kept
    session.catalog = out
    return out
  })
}

// 调用工具。现代版要把 x-mcp-header 标注的参数镜像进请求头，所以要把工具定义一起传进去
function mcpCallTool(session, tool, args) {
  return mcpCall(session, 'tools/call', { name: tool.name, arguments: args || {} }, { tool: tool })
}
