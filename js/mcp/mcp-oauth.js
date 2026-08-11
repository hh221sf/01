// ===== MCP OAuth 2.1 =====
// 设计与理由见 PROMPT/26_终端页.md §5。全流程走真实规范，不做假授权：
//   401 的 WWW-Authenticate → 受保护资源元数据（RFC 9728）→ 授权服务器元数据（RFC 8414 / OIDC）
//   → 取客户端身份（预注册 / 客户端元数据文档 / 动态注册）→ PKCE + resource 参数跳转授权
//   → 回调页收码 → 校验 iss（RFC 9207）→ 换令牌 → 到期用 refresh_token 续
//
// 跳转是整页跳走再跳回来（PWA 里弹窗不可靠），所以中途状态只能放 localStorage：
// IndexedDB 是异步的，回调页落地那一瞬间来不及等它。

var MCP_OAUTH_PENDING = 'mcp.oauth.pending'
var MCP_OAUTH_RESULT = 'mcp.oauth.result'
var MCP_OAUTH_CLIENTS = 'mcp.oauth.clients'      // { issuer: { clientId, clientSecret } }
var MCP_OAUTH_TIMEOUT = 15000
var MCP_OAUTH_SKEW = 60000                        // 令牌到期前这么久就当它过期，避开时钟偏差

function mcpOauthRedirectUri() {
  return location.origin + '/auth/mcp-callback.html'
}

// 客户端元数据文档（CIMD）：把 client_id 做成一个 https 地址，授权服务器自己来抓。
// 静态站天生适合这种方式 —— 不用动态注册，也不用用户去后台建应用
function mcpOauthClientDocUrl() {
  return location.protocol === 'https:' ? location.origin + '/mcp-client.json' : ''
}

// ===== 存储：客户端凭据按 issuer 归档 =====
// 规范要求凭据必须绑在签发它的授权服务器上，换了授权服务器不能接着用旧的
function mcpOauthClientStore() {
  return storeGet(MCP_OAUTH_CLIENTS, {}) || {}
}

function mcpOauthSaveClient(issuer, rec) {
  var all = mcpOauthClientStore()
  all[issuer] = rec
  storeSet(MCP_OAUTH_CLIENTS, all)
}

// ===== 挑战头解析 =====
// WWW-Authenticate: Bearer resource_metadata="...", scope="a b", error="insufficient_scope"
function mcpOauthParseChallenge(header) {
  var out = {}
  if (!header) return out
  var re = /([A-Za-z_][A-Za-z0-9_-]*)\s*=\s*(?:"([^"]*)"|([^\s,]+))/g
  var m
  while ((m = re.exec(header)) !== null) out[m[1].toLowerCase()] = m[2] !== undefined ? m[2] : m[3]
  return out
}

// ===== 取数：中转模式下 OAuth 的每一跳也走中转 =====
// 授权服务器不一定放行跨源。既然用户已经选了中转，这些请求一起走才不会走一半断掉
function mcpOauthFetch(server, url, init) {
  init = init || {}
  var headers = init.headers || {}
  var target = url
  var send = { method: init.method || 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store' }

  if (server.route === 'relay') {
    var out = { 'X-MCP-Target': target }
    for (var k in headers) {
      if (!headers.hasOwnProperty(k)) continue
      if (k === 'Content-Type' || k === 'Accept') out[k] = headers[k]
      else out['X-MCP-H-' + k] = headers[k]
    }
    send.headers = out
    target = server.relayUrl || MCP_RELAY_DEFAULT
  } else {
    send.headers = headers
  }
  if (init.body != null) send.body = init.body

  var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null
  if (ctrl) send.signal = ctrl.signal

  return new Promise(function (resolve, reject) {
    var timer = setTimeout(function () {
      timer = null
      if (ctrl) ctrl.abort()
      reject(mcpError('timeout', '授权请求超时：' + url))
    }, MCP_OAUTH_TIMEOUT)
    fetch(target, send).then(function (res) {
      if (timer !== null) { clearTimeout(timer); timer = null }
      resolve(res)
    }, function (err) {
      if (timer === null) return
      clearTimeout(timer); timer = null
      reject(mcpError('network', '授权请求发不出去：' + url, { cause: String(err && err.message || err) }))
    })
  })
}

function mcpOauthJson(server, url, init) {
  return mcpOauthFetch(server, url, init).then(function (res) {
    return res.text().then(function (text) {
      var body = null
      try { body = JSON.parse(text) } catch (e) {}
      return { status: res.status, body: body, text: text }
    })
  })
}

// ===== 元数据发现 =====
// RFC 9728 的地址构造：well-known 段插在主机名和路径之间，带路径的和不带路径的都要试
function mcpOauthPrmUrls(resourceUrl, fromChallenge) {
  var list = []
  if (fromChallenge) list.push(fromChallenge)
  var u = mcpOauthParseUrl(resourceUrl)
  if (!u) return list
  var path = u.path.replace(/\/+$/, '')
  if (path) list.push(u.origin + '/.well-known/oauth-protected-resource' + path)
  list.push(u.origin + '/.well-known/oauth-protected-resource')
  return list
}

// 授权服务器元数据：OAuth 的插路径式优先，其次 OIDC 的插路径式，最后 OIDC 的追加式
function mcpOauthAsUrls(issuer) {
  var u = mcpOauthParseUrl(issuer)
  if (!u) return []
  var path = u.path.replace(/\/+$/, '')
  if (!path) return [u.origin + '/.well-known/oauth-authorization-server', u.origin + '/.well-known/openid-configuration']
  return [
    u.origin + '/.well-known/oauth-authorization-server' + path,
    u.origin + '/.well-known/openid-configuration' + path,
    u.origin + path + '/.well-known/openid-configuration'
  ]
}

function mcpOauthParseUrl(raw) {
  var m = /^(https?:\/\/[^/?#]+)([^?#]*)/.exec(String(raw || ''))
  if (!m) return null
  return { origin: m[1], path: m[2] || '' }
}

// 规范定义的 canonical URI：去掉片段与多余的尾斜杠，authorization / token 两处都要发一模一样的值
function mcpOauthResourceId(url) {
  var s = String(url || '')
  var hash = s.indexOf('#')
  if (hash >= 0) s = s.slice(0, hash)
  var u = mcpOauthParseUrl(s)
  if (!u) return s
  var path = u.path.replace(/\/+$/, '')
  return u.origin + path
}

function mcpOauthTryEach(server, urls, index) {
  index = index || 0
  if (index >= urls.length) return Promise.resolve(null)
  return mcpOauthJson(server, urls[index], { headers: { 'Accept': 'application/json' } }).then(function (out) {
    if (out.status === 200 && out.body) return { url: urls[index], body: out.body }
    return mcpOauthTryEach(server, urls, index + 1)
  }, function () {
    return mcpOauthTryEach(server, urls, index + 1)
  })
}

// 拿齐两份元数据 + 该请求哪些 scope
function mcpOauthDiscover(server, challenge) {
  var ch = mcpOauthParseChallenge(challenge)
  var prmUrls = mcpOauthPrmUrls(server.url, ch.resource_metadata)

  return mcpOauthTryEach(server, prmUrls).then(function (prm) {
    if (!prm) {
      throw mcpError('auth', '这台服务器没有提供受保护资源元数据（.well-known/oauth-protected-resource），无法自动发现授权服务器')
    }
    var meta = prm.body
    var servers = meta.authorization_servers || []
    if (!servers.length) throw mcpError('auth', '资源元数据里没有列出授权服务器（authorization_servers）')

    var issuer = servers[0]
    return mcpOauthTryEach(server, mcpOauthAsUrls(issuer)).then(function (as) {
      if (!as) throw mcpError('auth', '拿不到授权服务器元数据：' + issuer)
      var asMeta = as.body
      if (!asMeta.authorization_endpoint || !asMeta.token_endpoint) {
        throw mcpError('auth', '授权服务器元数据缺少 authorization_endpoint 或 token_endpoint')
      }
      // scope 的优先级：挑战头里的最权威，其次资源元数据声明的，都没有就不带
      var scope = ch.scope || (meta.scopes_supported || []).join(' ') || ''
      return {
        issuer: asMeta.issuer || issuer,
        prm: meta,
        as: asMeta,
        scope: scope,
        resource: meta.resource || mcpOauthResourceId(server.url)
      }
    })
  })
}

// ===== 客户端身份 =====
// 优先级按规范：手填的预注册 > 客户端元数据文档 > 动态注册 > 让用户手填
function mcpOauthEnsureClient(server, disc) {
  var cfg = (server.auth && server.auth.oauth) || {}
  if (cfg.clientId) return Promise.resolve({ clientId: cfg.clientId, clientSecret: cfg.clientSecret || '', source: 'manual' })

  var saved = mcpOauthClientStore()[disc.issuer]
  if (saved && saved.clientId) return Promise.resolve({ clientId: saved.clientId, clientSecret: saved.clientSecret || '', source: saved.source || 'saved' })

  var docUrl = mcpOauthClientDocUrl()
  if (disc.as.client_id_metadata_document_supported && docUrl) {
    // CIMD 的 client_id 就是文档地址本身，不用注册也不用存
    return Promise.resolve({ clientId: docUrl, clientSecret: '', source: 'cimd' })
  }

  if (!disc.as.registration_endpoint) {
    throw mcpError('auth', '授权服务器既不支持客户端元数据文档，也没有动态注册端点。请在服务器后台自建一个 OAuth 客户端，把 Client ID 手工填进来')
  }

  var body = {
    client_name: MCP_CLIENT_INFO.title,
    client_uri: location.origin,
    redirect_uris: [mcpOauthRedirectUri()],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    application_type: 'web'          // 我们是远程站点上的网页，漏填会被 OIDC 服务器按 web 之外的规则卡
  }
  if (disc.scope) body.scope = disc.scope

  return mcpOauthJson(server, disc.as.registration_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify(body)
  }).then(function (out) {
    if (out.status !== 200 && out.status !== 201) {
      throw mcpError('auth', '动态注册被拒绝（HTTP ' + out.status + '）：' + ((out.body && (out.body.error_description || out.body.error)) || out.text.slice(0, 120)))
    }
    var rec = {
      clientId: out.body && out.body.client_id,
      clientSecret: (out.body && out.body.client_secret) || '',
      source: 'dcr'
    }
    if (!rec.clientId) throw mcpError('auth', '动态注册返回里没有 client_id')
    mcpOauthSaveClient(disc.issuer, rec)
    return rec
  })
}

// ===== PKCE =====
function mcpOauthRandom(bytes) {
  var buf = new Uint8Array(bytes)
  crypto.getRandomValues(buf)
  var s = ''
  for (var i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i])
  return mcpOauthB64Url(s)
}

function mcpOauthB64Url(binary) {
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function mcpOauthChallenge(verifier) {
  var data = new Uint8Array(verifier.length)
  for (var i = 0; i < verifier.length; i++) data[i] = verifier.charCodeAt(i)
  return crypto.subtle.digest('SHA-256', data).then(function (buf) {
    var view = new Uint8Array(buf)
    var s = ''
    for (var j = 0; j < view.length; j++) s += String.fromCharCode(view[j])
    return mcpOauthB64Url(s)
  })
}

function mcpOauthForm(obj) {
  var parts = []
  for (var k in obj) {
    if (!obj.hasOwnProperty(k) || obj[k] == null || obj[k] === '') continue
    parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(obj[k]))
  }
  return parts.join('&')
}

// ===== 发起授权 =====
// 走到最后是整页跳走，所以调用方在这之后不会再拿到控制权
function mcpOauthAuthorize(server, challenge, extraScope) {
  if (!window.crypto || !crypto.subtle) {
    return Promise.reject(mcpError('auth', '当前环境没有 Web Crypto，无法生成 PKCE。请用 https 打开本站'))
  }
  var disc, client, verifier

  return mcpOauthDiscover(server, challenge).then(function (d) {
    disc = d
    // 补授权（403 insufficient_scope）时要把老的 scope 一起带上，否则会把已授的权限换掉
    if (extraScope) disc.scope = mcpOauthUnionScope(disc.scope, extraScope)
    return mcpOauthEnsureClient(server, disc)
  }).then(function (c) {
    client = c
    verifier = mcpOauthRandom(48)
    return mcpOauthChallenge(verifier)
  }).then(function (codeChallenge) {
    var state = mcpOauthRandom(16)
    var pending = {
      serverId: server.id,
      verifier: verifier,
      state: state,
      issuer: disc.issuer,
      issParamSupported: !!disc.as.authorization_response_iss_parameter_supported,
      tokenEndpoint: disc.as.token_endpoint,
      clientId: client.clientId,
      clientSecret: client.clientSecret,
      clientSource: client.source,
      resource: disc.resource,
      scope: disc.scope,
      redirectUri: mcpOauthRedirectUri(),
      at: Date.now()
    }
    try { localStorage.setItem(MCP_OAUTH_PENDING, JSON.stringify(pending)) } catch (e) {
      throw mcpError('auth', '写不进 localStorage，无痕模式下无法完成授权跳转')
    }

    var url = disc.as.authorization_endpoint +
      (disc.as.authorization_endpoint.indexOf('?') >= 0 ? '&' : '?') +
      mcpOauthForm({
        response_type: 'code',
        client_id: client.clientId,
        redirect_uri: pending.redirectUri,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        state: state,
        scope: disc.scope,
        resource: disc.resource            // RFC 8707，规范要求两处都发，服务器认不认都要发
      })
    location.assign(url)
    return pending
  })
}

function mcpOauthUnionScope(a, b) {
  var seen = {}, out = []
  var all = String(a || '').split(/\s+/).concat(String(b || '').split(/\s+/))
  for (var i = 0; i < all.length; i++) {
    if (!all[i] || seen[all[i]]) continue
    seen[all[i]] = true
    out.push(all[i])
  }
  return out.join(' ')
}

// ===== 回调落地 =====
// 回调页只负责把参数塞进 localStorage 再跳回主站，真正的换令牌在这里做
function mcpOauthTakeResult() {
  var raw, pending
  try {
    raw = localStorage.getItem(MCP_OAUTH_RESULT)
    pending = localStorage.getItem(MCP_OAUTH_PENDING)
  } catch (e) { return null }
  if (!raw) return null
  try { localStorage.removeItem(MCP_OAUTH_RESULT) } catch (e) {}
  var result, pend
  try { result = JSON.parse(raw) } catch (e) { return null }
  try { pend = pending ? JSON.parse(pending) : null } catch (e) { pend = null }
  return { result: result, pending: pend }
}

function mcpOauthClearPending() {
  try { localStorage.removeItem(MCP_OAUTH_PENDING) } catch (e) {}
}

// 换令牌。iss 校验必须在把 code 发出去之前做完（RFC 9207），不然混淆攻击就防不住
function mcpOauthExchange(server, result, pending) {
  if (!pending) return Promise.reject(mcpError('auth', '找不到本次授权的中途状态，请重新发起授权'))
  if (result.state !== pending.state) return Promise.reject(mcpError('auth', 'state 对不上，本次回调被丢弃'))

  if (result.iss) {
    if (result.iss !== pending.issuer) {
      return Promise.reject(mcpError('auth', '授权服务器身份（iss）与发起时记录的不一致，已中止'))
    }
  } else if (pending.issParamSupported) {
    return Promise.reject(mcpError('auth', '授权服务器声明会回传 iss 却没有回传，已中止'))
  }

  if (result.error) {
    return Promise.reject(mcpError('auth', '授权被拒绝：' + result.error + (result.error_description ? '（' + result.error_description + '）' : '')))
  }
  if (!result.code) return Promise.reject(mcpError('auth', '回调里没有授权码'))

  return mcpOauthToken(server, pending, {
    grant_type: 'authorization_code',
    code: result.code,
    redirect_uri: pending.redirectUri,
    code_verifier: pending.verifier
  })
}

function mcpOauthRefresh(server) {
  var cfg = (server.auth && server.auth.oauth) || {}
  if (!cfg.refreshToken || !cfg.tokenEndpoint) return Promise.reject(mcpError('auth', '没有可用的 refresh_token，需要重新授权'))
  return mcpOauthToken(server, {
    tokenEndpoint: cfg.tokenEndpoint,
    clientId: cfg.clientId,
    clientSecret: cfg.clientSecret,
    resource: cfg.resource,
    scope: cfg.scope,
    issuer: cfg.issuer
  }, {
    grant_type: 'refresh_token',
    refresh_token: cfg.refreshToken
  })
}

function mcpOauthToken(server, pending, grant) {
  var form = mcpAssign({
    client_id: pending.clientId,
    resource: pending.resource
  }, grant)
  if (pending.clientSecret) form.client_secret = pending.clientSecret
  if (grant.grant_type === 'refresh_token' && pending.scope) form.scope = pending.scope

  return mcpOauthJson(server, pending.tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json' },
    body: mcpOauthForm(form)
  }).then(function (out) {
    if (out.status !== 200 || !out.body || !out.body.access_token) {
      var why = (out.body && (out.body.error_description || out.body.error)) || out.text.slice(0, 120)
      throw mcpError('auth', '换令牌失败（HTTP ' + out.status + '）：' + why)
    }
    var b = out.body
    return {
      accessToken: b.access_token,
      tokenType: b.token_type || 'Bearer',
      refreshToken: b.refresh_token || ((server.auth && server.auth.oauth && server.auth.oauth.refreshToken) || ''),
      scope: b.scope || pending.scope || '',
      expiresAt: b.expires_in ? Date.now() + b.expires_in * 1000 : 0,
      issuer: pending.issuer,
      tokenEndpoint: pending.tokenEndpoint,
      clientId: pending.clientId,
      clientSecret: pending.clientSecret || '',
      resource: pending.resource
    }
  })
}

function mcpOauthExpired(oauth) {
  if (!oauth || !oauth.accessToken) return true
  if (!oauth.expiresAt) return false            // 服务器没给有效期就只能用到被拒为止
  return Date.now() > oauth.expiresAt - MCP_OAUTH_SKEW
}
