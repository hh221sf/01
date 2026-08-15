// ===== 终端（MCP 客户端）=====
// 设计与理由见 PROMPT/26_终端页.md。协议在 js/mcp/ 下，这里只管界面与数据。
//
// 四张页：列表 → 详情 → 编辑 / 工具调试台。页壳复用 setting-api.css 的 .api-page，
// 只有终端自己的部件写在 css/terminal.css。

var TM_KEY_SERVERS = 'mcp.servers'
var TM_SLIDE = 300               // 必须与 css/setting-api.css .api-page 的 transition 一致
var TM_ICON = 16
var TM_LOG_SHOW = 60             // 日志面板最多渲染这么多条，再多页面会卡

var TM_AUTH_MODES = [
  { id: 'none',   name: '无鉴权',      sub: '公开服务器，不带任何凭证' },
  { id: 'bearer', name: 'Bearer 令牌', sub: '发 Authorization: Bearer <令牌>' },
  { id: 'header', name: '自定义请求头', sub: '自己指定头名与值，可加多条' },
  { id: 'query',  name: 'URL 参数',    sub: '把密钥拼在地址的查询串上' },
  { id: 'oauth',  name: 'OAuth 2.1',   sub: '按 MCP 规范自动发现并跳转授权' }
]

var TM_TABS = [
  { id: 'tools',     name: '工具',   icon: 'bolt' },
  { id: 'resources', name: '资源',   icon: 'folder-files' },
  { id: 'prompts',   name: '提示词', icon: 'notebook2' },
  { id: 'log',       name: '日志',   icon: 'server2' }
]

var _tmEl = null                 // 一级页
var _tmDetailEl = null
var _tmEditEl = null
var _tmConsoleEl = null
var _tmHomeTimer = null

var _tmServers = []
var _tmSessions = {}             // { serverId: session }，只活在内存里
var _tmStatus = {}               // { serverId: 'idle'|'busy'|'ok'|'bad' }
var _tmDetailId = ''
var _tmEditId = ''               // 空串 = 新建
var _tmEditDraft = null
var _tmTab = 'tools'
var _tmTool = null
var _tmJsonMode = false
var _tmConfirmDelete = false

// ===== 数据 =====
function tmUid() {
  return 'mcp_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
}

function tmStr(v) {
  return typeof v === 'string' ? v : ''
}

function tmNormalizeKv(list) {
  var out = []
  if (Object.prototype.toString.call(list) !== '[object Array]') return out
  for (var i = 0; i < list.length; i++) {
    var row = list[i] || {}
    if (!tmStr(row.k)) continue
    out.push({ k: tmStr(row.k), v: tmStr(row.v) })
  }
  return out
}

function tmNormalizeServer(raw) {
  raw = raw || {}
  var auth = raw.auth || {}
  var oauth = auth.oauth || {}
  var mode = 'none'
  for (var i = 0; i < TM_AUTH_MODES.length; i++) if (TM_AUTH_MODES[i].id === auth.mode) mode = auth.mode
  return {
    id: tmStr(raw.id) || tmUid(),
    name: tmStr(raw.name) || '未命名服务器',
    url: tmStr(raw.url),
    route: raw.route === 'direct' ? 'direct' : 'relay',
    relayUrl: tmStr(raw.relayUrl),
    auth: {
      mode: mode,
      token: tmStr(auth.token),
      headers: tmNormalizeKv(auth.headers),
      query: tmNormalizeKv(auth.query),
      oauth: {
        clientId: tmStr(oauth.clientId),
        clientSecret: tmStr(oauth.clientSecret),
        accessToken: tmStr(oauth.accessToken),
        refreshToken: tmStr(oauth.refreshToken),
        tokenType: tmStr(oauth.tokenType) || 'Bearer',
        scope: tmStr(oauth.scope),
        issuer: tmStr(oauth.issuer),
        tokenEndpoint: tmStr(oauth.tokenEndpoint),
        resource: tmStr(oauth.resource),
        expiresAt: typeof oauth.expiresAt === 'number' ? oauth.expiresAt : 0
      }
    },
    lastEra: tmStr(raw.lastEra),
    lastVersion: tmStr(raw.lastVersion),
    lastOkAt: typeof raw.lastOkAt === 'number' ? raw.lastOkAt : 0,
    lastError: tmStr(raw.lastError)
  }
}

function tmLoad() {
  var raw = storeGet(TM_KEY_SERVERS, null)
  var list = Object.prototype.toString.call(raw) === '[object Array]' ? raw : []
  _tmServers = []
  for (var i = 0; i < list.length; i++) _tmServers.push(tmNormalizeServer(list[i]))
}

function tmSave() {
  storeSet(TM_KEY_SERVERS, _tmServers)
}

function tmFind(id) {
  for (var i = 0; i < _tmServers.length; i++) if (_tmServers[i].id === id) return _tmServers[i]
  return null
}

// ===== 连接描述 =====
// 把用户填的鉴权配置翻译成协议层要的请求头 / 查询参数
function tmBuildConn(server) {
  var headers = {}
  var query = []
  var auth = server.auth

  if (auth.mode === 'bearer' && auth.token) headers['Authorization'] = 'Bearer ' + auth.token
  if (auth.mode === 'header') {
    for (var i = 0; i < auth.headers.length; i++) headers[auth.headers[i].k] = auth.headers[i].v
  }
  if (auth.mode === 'query') query = auth.query.slice()
  if (auth.mode === 'oauth' && auth.oauth.accessToken) {
    headers['Authorization'] = (auth.oauth.tokenType || 'Bearer') + ' ' + auth.oauth.accessToken
  }

  return {
    url: server.url,
    route: server.route,
    relayUrl: server.relayUrl,
    headers: headers,
    query: query
  }
}

function tmHost(url) {
  var m = /^https?:\/\/([^/?#]+)([^?#]*)/.exec(url || '')
  if (!m) return url || '未填地址'
  return m[1] + (m[2] && m[2] !== '/' ? m[2] : '')
}

function tmEraLabel(session) {
  if (!session) return ''
  return session.era === 'modern' ? '现代' : '中生代'
}

function tmToolCount() {
  var n = 0
  for (var id in _tmSessions) {
    if (!_tmSessions.hasOwnProperty(id)) continue
    var cat = _tmSessions[id].catalog
    if (cat) n += cat.tools.length
  }
  return n
}

function tmOkCount() {
  var n = 0
  for (var id in _tmSessions) if (_tmSessions.hasOwnProperty(id) && _tmSessions[id]) n++
  return n
}

// ===== 页壳 =====
function tmShowPage(el) {
  el.setAttribute('aria-hidden', 'false')
  // 强制同步重排，让关闭态先生效再加 show，否则没有滑入动画
  void el.offsetHeight
  el.classList.add('show')
}

function tmHidePage(el) {
  el.classList.remove('show')
  el.setAttribute('aria-hidden', 'true')
}

function tmPageHtml(cls, title, eyebrow, body, extra) {
  return '<div class="api-page ' + cls + '" aria-hidden="true">' +
           '<div class="api-scroll scroll-area">' +
             '<div class="api-header">' +
               '<button class="api-back" type="button" aria-label="返回">' +
                 '<re-icon icon="chevron-left" size="20"></re-icon>' +
               '</button>' +
               '<div class="api-heading">' +
                 '<h1 class="api-title">' + title + '</h1>' +
                 '<div class="api-subtitle">' + eyebrow + '</div>' +
               '</div>' +
               (extra || '') +
             '</div>' +
             body +
           '</div>' +
         '</div>'
}

function tmMount(html) {
  var app = document.getElementById('app')
  if (!app) {
    console.error('terminal: 缺少 #app，检查 index.html 骨架')
    return null
  }
  var box = document.createElement('div')
  box.innerHTML = html
  var el = box.firstChild
  app.appendChild(el)
  return el
}

// ===== 一级页：服务器列表 =====
function tmBuildList() {
  var el = tmMount(tmPageHtml('tm-page', '终端', 'MCP TERMINAL',
    '<div class="tm-stat">' +
      '<div class="tm-stat-cell"><span class="tm-stat-num" data-stat="total">0</span><span class="tm-stat-name">服务器</span></div>' +
      '<div class="tm-stat-cell"><span class="tm-stat-num" data-stat="live">0</span><span class="tm-stat-name">已连接</span></div>' +
      '<div class="tm-stat-cell"><span class="tm-stat-num" data-stat="tools">0</span><span class="tm-stat-name">可用工具</span></div>' +
    '</div>' +
    '<div class="api-section-label">Servers</div>' +
    '<div class="tm-list"></div>' +
    '<div class="tm-empty" hidden>暂未添加 MCP 服务器</div>' +
    '<div class="api-btn-row">' +
      '<button class="api-btn api-btn-primary" type="button" data-act="add">添加服务器</button>' +
    '</div>' +
    '<div class="tm-note">终端只做连接管理与工具调试，不会自动把工具接进聊天。</div>'))

  if (!el) return null
  el.querySelector('.api-back').addEventListener('click', closeTerminalPage)
  el.addEventListener('click', function (e) {
    var act = e.target.closest('[data-act]')
    if (!act) return
    var name = act.getAttribute('data-act')
    if (name === 'add') tmOpenEdit('')
    else if (name === 'open') tmOpenDetail(act.getAttribute('data-id'))
  })
  return el
}

function tmDot(id) {
  var state = _tmStatus[id] || 'idle'
  return '<span class="tm-dot is-' + state + '"></span>'
}

function tmRenderList() {
  if (!_tmEl) return
  var box = _tmEl.querySelector('.tm-list')
  var empty = _tmEl.querySelector('.tm-empty')
  var html = ''

  for (var i = 0; i < _tmServers.length; i++) {
    var s = _tmServers[i]
    var session = _tmSessions[s.id]
    var tags = ''
    if (session) tags += '<span class="tm-tag">' + escapeHtml(session.version) + '</span>'
    else if (s.lastVersion) tags += '<span class="tm-tag is-dim">' + escapeHtml(s.lastVersion) + '</span>'
    tags += '<span class="tm-tag">' + (s.route === 'relay' ? '中转' : '直连') + '</span>'

    html += '<button class="tm-srv" type="button" data-act="open" data-id="' + escapeHtml(s.id) + '">' +
              tmDot(s.id) +
              '<span class="tm-srv-main">' +
                '<span class="tm-srv-name">' + escapeHtml(s.name) + '</span>' +
                '<span class="tm-srv-host">' + escapeHtml(tmHost(s.url)) + '</span>' +
              '</span>' +
              '<span class="tm-tags">' + tags + '</span>' +
              '<span class="api-row-chevron"><re-icon icon="chevron-right" size="12"></re-icon></span>' +
            '</button>'
  }

  box.innerHTML = html
  empty.hidden = _tmServers.length > 0
  tmPaintStats()
}

function tmPaintStats() {
  if (!_tmEl) return
  var map = { total: _tmServers.length, live: tmOkCount(), tools: tmToolCount() }
  var cells = _tmEl.querySelectorAll('[data-stat]')
  for (var i = 0; i < cells.length; i++) {
    cells[i].textContent = String(map[cells[i].getAttribute('data-stat')])
  }
}

// ===== 二级页：服务器详情 =====
function tmBuildDetail() {
  var tabs = '<div class="api-tabs" role="tablist" style="--api-tab-n: 4; --api-tab-i: 0">' +
               '<div class="api-tab-ind" aria-hidden="true"></div>'
  for (var i = 0; i < TM_TABS.length; i++) {
    tabs += '<button class="api-tab' + (i === 0 ? ' is-active' : '') + '" type="button" role="tab"' +
              ' aria-selected="' + (i === 0) + '" data-tab="' + TM_TABS[i].id + '">' +
              '<re-icon icon="' + TM_TABS[i].icon + '" size="15"></re-icon><span>' + TM_TABS[i].name + '</span>' +
            '</button>'
  }
  tabs += '</div>'

  var el = tmMount(tmPageHtml('tm-detail', '<span class="tm-detail-name">服务器</span>', 'MCP SERVER',
    '<div class="tm-state">' +
      '<div class="tm-state-head">' +
        '<span class="tm-state-word">未连接</span>' +
        '<span class="tm-state-ms"></span>' +
      '</div>' +
      '<div class="tm-state-rows"></div>' +
    '</div>' +
    '<div class="api-btn-row">' +
      '<button class="api-btn api-btn-primary" type="button" data-act="connect">连接</button>' +
      '<button class="api-btn" type="button" data-act="edit">编辑</button>' +
    '</div>' +
    tabs +
    '<div class="tm-panel" data-panel="tools"></div>' +
    '<div class="tm-panel" data-panel="resources" hidden></div>' +
    '<div class="tm-panel" data-panel="prompts" hidden></div>' +
    '<div class="tm-panel" data-panel="log" hidden></div>'))

  if (!el) return null
  el.querySelector('.api-back').addEventListener('click', tmCloseDetail)
  el.addEventListener('click', function (e) {
    var tab = e.target.closest('[data-tab]')
    if (tab) { tmSelectTab(tab.getAttribute('data-tab')); return }
    var act = e.target.closest('[data-act]')
    if (!act) return
    var name = act.getAttribute('data-act')
    if (name === 'connect') tmToggleConnect()
    else if (name === 'edit') tmOpenEdit(_tmDetailId)
    else if (name === 'tool') tmOpenConsole(act.getAttribute('data-name'))
    else if (name === 'log-toggle') act.parentNode.classList.toggle('is-open')
    else if (name === 'read-resource') tmReadResource(act.getAttribute('data-uri'))
    else if (name === 'get-prompt') tmGetPrompt(act.getAttribute('data-name'))
  })
  return el
}

function tmSelectTab(id) {
  _tmTab = id
  var idx = 0
  for (var i = 0; i < TM_TABS.length; i++) if (TM_TABS[i].id === id) idx = i
  var tabs = _tmDetailEl.querySelector('.api-tabs')
  tabs.style.setProperty('--api-tab-i', idx)
  var btns = _tmDetailEl.querySelectorAll('.api-tab')
  for (var j = 0; j < btns.length; j++) {
    var on = btns[j].getAttribute('data-tab') === id
    btns[j].classList.toggle('is-active', on)
    btns[j].setAttribute('aria-selected', on ? 'true' : 'false')
  }
  var panels = _tmDetailEl.querySelectorAll('.tm-panel')
  for (var k = 0; k < panels.length; k++) {
    panels[k].hidden = panels[k].getAttribute('data-panel') !== id
  }
  tmRenderPanels()
}

function tmStateRow(label, value) {
  return '<div class="tm-state-row"><span>' + escapeHtml(label) + '</span><b>' + escapeHtml(value) + '</b></div>'
}

function tmRenderDetail() {
  if (!_tmDetailEl) return
  var server = tmFind(_tmDetailId)
  if (!server) return
  var session = _tmSessions[server.id]
  var status = _tmStatus[server.id] || 'idle'

  _tmDetailEl.querySelector('.tm-detail-name').textContent = server.name

  var word = { idle: '未连接', busy: '连接中…', ok: '已连接', bad: '连接失败' }[status] || '未连接'
  _tmDetailEl.querySelector('.tm-state-word').textContent = word
  _tmDetailEl.querySelector('.tm-state').setAttribute('data-state', status)
  _tmDetailEl.querySelector('.tm-state-ms').textContent =
    session && session.handshakeMs ? session.handshakeMs + ' ms' : ''

  var rows = tmStateRow('地址', tmHost(server.url)) +
             tmStateRow('连接方式', server.route === 'relay' ? '中转（' + (server.relayUrl || MCP_RELAY_DEFAULT) + '）' : '浏览器直连') +
             tmStateRow('鉴权', tmAuthLabel(server))
  if (session) {
    rows += tmStateRow('协议版本', session.version) +
            tmStateRow('传输代次', tmEraLabel(session) +
              (session.era === 'modern' ? '（无会话，每请求自带元数据）' : '（initialize 握手）'))
    if (session.serverInfo) {
      rows += tmStateRow('服务端', (session.serverInfo.name || '未署名') +
        (session.serverInfo.version ? ' ' + session.serverInfo.version : ''))
    }
    if (session.sessionId) rows += tmStateRow('会话 ID', session.sessionId)
    if (session.era === 'legacy' && session.sessionBlind) {
      rows += tmStateRow('会话 ID', '直连读不到（服务器未 expose）')
    }
    var caps = []
    if (session.capabilities.tools) caps.push('tools')
    if (session.capabilities.resources) caps.push('resources')
    if (session.capabilities.prompts) caps.push('prompts')
    if (session.capabilities.logging) caps.push('logging')
    if (session.capabilities.completions) caps.push('completions')
    rows += tmStateRow('服务端能力', caps.length ? caps.join(' · ') : '未声明')
  } else if (server.lastError) {
    rows += '<div class="tm-state-err">' + escapeHtml(server.lastError) + '</div>'
  }
  _tmDetailEl.querySelector('.tm-state-rows').innerHTML = rows

  var btn = _tmDetailEl.querySelector('[data-act="connect"]')
  btn.textContent = status === 'busy' ? '连接中…' : (session ? '断开' : '连接')
  btn.disabled = status === 'busy'
  btn.classList.toggle('api-btn-primary', !session)

  tmRenderPanels()
}

function tmAuthLabel(server) {
  for (var i = 0; i < TM_AUTH_MODES.length; i++) {
    if (TM_AUTH_MODES[i].id !== server.auth.mode) continue
    if (server.auth.mode !== 'oauth') return TM_AUTH_MODES[i].name
    var o = server.auth.oauth
    if (!o.accessToken) return 'OAuth 2.1（未授权）'
    return 'OAuth 2.1（' + (mcpOauthExpired(o) ? '令牌已过期' : '已授权') + '）'
  }
  return '无鉴权'
}

function tmEmptyBox(text) {
  return '<div class="tm-empty">' + escapeHtml(text) + '</div>'
}

function tmRenderPanels() {
  if (!_tmDetailEl) return
  var session = _tmSessions[_tmDetailId]
  var panel = _tmDetailEl.querySelector('[data-panel="' + _tmTab + '"]')
  if (!panel) return

  if (_tmTab === 'log') { panel.innerHTML = tmLogHtml(session); return }
  if (!session) { panel.innerHTML = tmEmptyBox('先连接服务器'); return }

  var cat = session.catalog || { tools: [], resources: [], resourceTemplates: [], prompts: [], errors: [] }
  var html = ''
  var i

  if (_tmTab === 'tools') {
    if (!cat.tools.length) { panel.innerHTML = tmEmptyBox('这台服务器没有提供工具'); return }
    for (i = 0; i < cat.tools.length; i++) {
      var t = cat.tools[i]
      var title = (t.annotations && t.annotations.title) || t.title || t.name
      html += '<button class="tm-item" type="button" data-act="tool" data-name="' + escapeHtml(t.name) + '">' +
                '<span class="tm-item-main">' +
                  '<span class="tm-item-name">' + escapeHtml(title) + '</span>' +
                  '<span class="tm-item-sub">' + escapeHtml(tmShort(t.description || t.name, 80)) + '</span>' +
                '</span>' +
                (t.annotations && t.annotations.readOnlyHint ? '<span class="tm-tag">只读</span>' : '') +
                '<span class="api-row-chevron"><re-icon icon="chevron-right" size="12"></re-icon></span>' +
              '</button>'
    }
  } else if (_tmTab === 'resources') {
    var all = cat.resources.concat(cat.resourceTemplates)
    if (!all.length) { panel.innerHTML = tmEmptyBox('这台服务器没有提供资源'); return }
    for (i = 0; i < cat.resources.length; i++) {
      html += '<button class="tm-item" type="button" data-act="read-resource" data-uri="' + escapeHtml(cat.resources[i].uri) + '">' +
                '<span class="tm-item-main">' +
                  '<span class="tm-item-name">' + escapeHtml(cat.resources[i].name || cat.resources[i].uri) + '</span>' +
                  '<span class="tm-item-sub">' + escapeHtml(cat.resources[i].uri) + '</span>' +
                '</span>' +
                '<span class="api-row-chevron"><re-icon icon="chevron-right" size="12"></re-icon></span>' +
              '</button>'
    }
    for (i = 0; i < cat.resourceTemplates.length; i++) {
      // 模板要填占位符，调试台没做参数表单，这里只列出来
      html += '<div class="tm-item is-flat">' +
                '<span class="tm-item-main">' +
                  '<span class="tm-item-name">' + escapeHtml(cat.resourceTemplates[i].name || '模板') + '</span>' +
                  '<span class="tm-item-sub">' + escapeHtml(cat.resourceTemplates[i].uriTemplate || '') + '</span>' +
                '</span>' +
                '<span class="tm-tag is-dim">模板</span>' +
              '</div>'
    }
  } else if (_tmTab === 'prompts') {
    if (!cat.prompts.length) { panel.innerHTML = tmEmptyBox('这台服务器没有提供提示词'); return }
    for (i = 0; i < cat.prompts.length; i++) {
      html += '<button class="tm-item" type="button" data-act="get-prompt" data-name="' + escapeHtml(cat.prompts[i].name) + '">' +
                '<span class="tm-item-main">' +
                  '<span class="tm-item-name">' + escapeHtml(cat.prompts[i].title || cat.prompts[i].name) + '</span>' +
                  '<span class="tm-item-sub">' + escapeHtml(tmShort(cat.prompts[i].description || '', 80)) + '</span>' +
                '</span>' +
                '<span class="api-row-chevron"><re-icon icon="chevron-right" size="12"></re-icon></span>' +
              '</button>'
    }
  }

  if (cat.errors && cat.errors.length) {
    html += '<div class="tm-state-err">' + escapeHtml(cat.errors.join('；')) + '</div>'
  }
  panel.innerHTML = html
}

function tmShort(text, n) {
  var s = String(text || '').replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '')
  return s.length > n ? s.slice(0, n) + '…' : s
}

function tmLogHtml(session) {
  if (!session || !session.log || !session.log.length) return tmEmptyBox('还没有收发记录')
  var html = ''
  var start = Math.max(0, session.log.length - TM_LOG_SHOW)
  for (var i = session.log.length - 1; i >= start; i--) {
    var e = session.log[i]
    var badge = e.error ? '失败' : (e.status ? 'HTTP ' + e.status : '')
    html += '<div class="tm-log">' +
              '<button class="tm-log-head" type="button" data-act="log-toggle">' +
                '<span class="tm-log-method">' + escapeHtml(e.method || '(通知)') + '</span>' +
                '<span class="tm-log-meta">' + escapeHtml(badge) + (e.ms ? ' · ' + e.ms + 'ms' : '') + '</span>' +
              '</button>' +
              '<pre class="tm-log-body">' + escapeHtml(tmJson({ request: e.request, response: e.response, error: e.error })) + '</pre>' +
            '</div>'
  }
  return html
}

function tmJson(v) {
  try { return JSON.stringify(v, null, 2) } catch (e) { return String(v) }
}

// ===== 连接 =====
function tmToggleConnect() {
  var server = tmFind(_tmDetailId)
  if (!server) return
  if (_tmSessions[server.id]) {
    mcpDisconnect(_tmSessions[server.id])
    delete _tmSessions[server.id]
    _tmStatus[server.id] = 'idle'
    tmRenderDetail()
    tmRenderList()
    showToast('已断开')
    return
  }
  tmConnect(server)
}

function tmConnect(server) {
  if (!server.url) { showToast('先填服务器地址'); return }
  _tmStatus[server.id] = 'busy'
  server.lastError = ''
  tmRenderDetail()
  tmRenderList()

  tmWithToken(server).then(function () {
    return mcpConnect(tmBuildConn(server), function () {
      if (_tmTab === 'log' && _tmDetailId === server.id) tmRenderPanels()
    })
  }).then(function (session) {
    _tmSessions[server.id] = session
    return mcpLoadCatalog(session).then(function () { return session })
  }).then(function (session) {
    _tmStatus[server.id] = 'ok'
    server.lastEra = session.era
    server.lastVersion = session.version
    server.lastOkAt = Date.now()
    server.lastError = ''
    tmSave()
    tmRenderDetail()
    tmRenderList()
    showToast('已连接 · ' + session.version)
  }).catch(function (err) {
    delete _tmSessions[server.id]
    _tmStatus[server.id] = 'bad'
    server.lastError = err.mcpMessage || String(err && err.message || err)
    tmSave()
    tmRenderDetail()
    tmRenderList()
    // 401 且配的是 OAuth，就直接把挑战头带进授权流程，省掉用户再点一次
    if (err.mcpKind === 'auth' && server.auth.mode === 'oauth') {
      showToast('需要授权，正在跳转…')
      mcpOauthAuthorize(server, err.challenge, '').catch(function (e2) {
        showToast(e2.mcpMessage || '授权发起失败')
      })
      return
    }
    showToast(server.lastError, 3200)
  })
}

// 连接前先确保令牌可用：过期就用 refresh_token 续，续不动就让用户重新授权
function tmWithToken(server) {
  var o = server.auth.oauth
  if (server.auth.mode !== 'oauth' || !o.accessToken || !mcpOauthExpired(o)) return Promise.resolve()
  if (!o.refreshToken) return Promise.resolve()
  return mcpOauthRefresh(server).then(function (token) {
    tmApplyToken(server, token)
  }, function () {
    // 续不动不算致命：照常连过去，服务器回 401 时再走完整授权
  })
}

function tmApplyToken(server, token) {
  var o = server.auth.oauth
  o.accessToken = token.accessToken
  o.tokenType = token.tokenType
  if (token.refreshToken) o.refreshToken = token.refreshToken
  o.scope = token.scope
  o.expiresAt = token.expiresAt
  o.issuer = token.issuer
  o.tokenEndpoint = token.tokenEndpoint
  o.clientId = token.clientId
  o.clientSecret = token.clientSecret
  o.resource = token.resource
  tmSave()
}

function tmOpenDetail(id) {
  var server = tmFind(id)
  if (!server) return
  _tmDetailId = id
  _tmTab = 'tools'
  if (!_tmDetailEl) _tmDetailEl = tmBuildDetail()
  if (!_tmDetailEl) return
  tmSelectTab('tools')
  tmRenderDetail()
  _tmDetailEl.querySelector('.api-scroll').scrollTop = 0
  tmShowPage(_tmDetailEl)
}

function tmCloseDetail() {
  if (_tmDetailEl) tmHidePage(_tmDetailEl)
  tmRenderList()
}

// ===== 编辑页 =====
function tmBuildEdit() {
  var modes = ''
  for (var i = 0; i < TM_AUTH_MODES.length; i++) {
    modes += '<button class="tm-opt" type="button" data-act="auth-mode" data-mode="' + TM_AUTH_MODES[i].id + '">' +
               '<span class="tm-item-main">' +
                 '<span class="tm-item-name">' + TM_AUTH_MODES[i].name + '</span>' +
                 '<span class="tm-item-sub">' + TM_AUTH_MODES[i].sub + '</span>' +
               '</span>' +
               '<span class="tm-opt-check"><re-icon icon="check" size="14"></re-icon></span>' +
             '</button>'
  }

  var el = tmMount(tmPageHtml('tm-edit', '服务器', 'SERVER SETUP',
    '<div class="api-section-label">Endpoint</div>' +
    '<div class="api-field">' +
      '<label class="api-field-label" for="tm-name">名称</label>' +
      '<div class="api-field-box">' +
        '<input id="tm-name" class="api-input" type="text" maxlength="24" placeholder="给它起个名字"' +
              ' autocomplete="off" autocorrect="off" spellcheck="false">' +
      '</div>' +
    '</div>' +
    '<div class="api-field">' +
      '<label class="api-field-label" for="tm-url">服务器地址</label>' +
      '<div class="api-field-box">' +
        '<input id="tm-url" class="api-input" type="url" inputmode="url" placeholder="https://example.com/mcp"' +
              ' autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">' +
      '</div>' +
    '</div>' +
    '<div class="tm-hint">填 Streamable HTTP 地址。协议版本由终端探测。</div>' +

    '<div class="api-section-label">Route</div>' +
    '<div class="api-tabs" role="tablist" style="--api-tab-n: 2; --api-tab-i: 0">' +
      '<div class="api-tab-ind" aria-hidden="true"></div>' +
      '<button class="api-tab is-active" type="button" role="tab" data-route="relay">' +
        '<re-icon icon="server2" size="15"></re-icon><span>中转</span>' +
      '</button>' +
      '<button class="api-tab" type="button" role="tab" data-route="direct">' +
        '<re-icon icon="bolt" size="15"></re-icon><span>直连</span>' +
      '</button>' +
    '</div>' +
    '<div class="tm-hint" data-hint="route"></div>' +
    '<div class="api-field" data-when="relay">' +
      '<label class="api-field-label" for="tm-relay">中转地址「留空使用本站自带，无法保证稳定性」</label>' +
      '<div class="api-field-box">' +
        '<input id="tm-relay" class="api-input" type="url" inputmode="url" placeholder="' + MCP_RELAY_DEFAULT + '"' +
              ' autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">' +
      '</div>' +
    '</div>' +

    '<div class="api-section-label">Auth</div>' +
    '<div class="tm-opts">' + modes + '</div>' +

    '<div class="tm-auth" data-auth="bearer" hidden>' +
      apiKeyFieldHtml('tm-token', '令牌', '粘贴 Access Token') +
    '</div>' +
    '<div class="tm-auth" data-auth="header" hidden>' +
      '<div class="tm-kvs" data-kv="header"></div>' +
      '<button class="api-action" type="button" data-act="kv-add" data-kv="header">' +
        '<re-icon icon="plus" size="' + TM_ICON + '"></re-icon><span>添加一条请求头</span>' +
      '</button>' +
    '</div>' +
    '<div class="tm-auth" data-auth="query" hidden>' +
      '<div class="tm-kvs" data-kv="query"></div>' +
      '<button class="api-action" type="button" data-act="kv-add" data-kv="query">' +
        '<re-icon icon="plus" size="' + TM_ICON + '"></re-icon><span>添加一个参数</span>' +
      '</button>' +
      '<div class="tm-hint">按 OAuth 规范，访问令牌不该放查询串。这一档是给只认 ?key= 的老服务用的。</div>' +
    '</div>' +
    '<div class="tm-auth" data-auth="oauth" hidden>' +
      '<div class="tm-oauth-state"></div>' +
      '<div class="api-btn-row">' +
        '<button class="api-btn api-btn-primary" type="button" data-act="oauth-start">开始授权</button>' +
        '<button class="api-btn" type="button" data-act="oauth-clear">清除令牌</button>' +
      '</div>' +
      '<div class="api-field">' +
        '<label class="api-field-label" for="tm-client-id">Client ID（留空自动获取）</label>' +
        '<div class="api-field-box">' +
          '<input id="tm-client-id" class="api-input" type="text" placeholder="授权服务器给的客户端 ID"' +
                ' autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">' +
        '</div>' +
      '</div>' +
      apiKeyFieldHtml('tm-client-secret', 'Client Secret（公共客户端留空）', '一般不需要') +
      '<div class="tm-hint">自动获取的顺序：客户端元数据文档 → 动态注册。回调地址是 ' +
        escapeHtml(mcpOauthRedirectUri()) + '，自建客户端时要把它填进白名单。</div>' +
    '</div>' +

    '<div class="api-btn-row">' +
      '<button class="api-btn api-btn-primary" type="button" data-act="save">保存</button>' +
      '<button class="api-btn tm-btn-danger" type="button" data-act="delete">删除</button>' +
    '</div>'))

  if (!el) return null
  el.querySelector('.api-back').addEventListener('click', tmCloseEdit)
  el.addEventListener('click', function (e) {
    var route = e.target.closest('[data-route]')
    if (route) { tmSetRoute(route.getAttribute('data-route')); return }
    var act = e.target.closest('[data-act]')
    if (!act) return
    var name = act.getAttribute('data-act')
    if (name === 'auth-mode') tmSetAuthMode(act.getAttribute('data-mode'))
    else if (name === 'kv-add') tmKvAdd(act.getAttribute('data-kv'))
    else if (name === 'kv-del') tmKvDel(act.getAttribute('data-kv'), +act.getAttribute('data-i'))
    else if (name === 'save') tmSaveEdit()
    else if (name === 'delete') tmDeleteServer(act)
    else if (name === 'oauth-start') tmStartOauth()
    else if (name === 'oauth-clear') tmClearOauth()
  })
  apiBindEye(el.querySelector('#tm-token').parentNode.querySelector('.api-eye'), el.querySelector('#tm-token'))
  apiBindEye(el.querySelector('#tm-client-secret').parentNode.querySelector('.api-eye'), el.querySelector('#tm-client-secret'))
  return el
}

function tmOpenEdit(id) {
  if (!_tmEditEl) _tmEditEl = tmBuildEdit()
  if (!_tmEditEl) return
  _tmEditId = id
  _tmConfirmDelete = false
  var server = id ? tmFind(id) : null
  _tmEditDraft = server ? tmNormalizeServer(JSON.parse(JSON.stringify(server))) : tmNormalizeServer({ name: '新服务器' })

  _tmEditEl.querySelector('#tm-name').value = _tmEditDraft.name
  _tmEditEl.querySelector('#tm-url').value = _tmEditDraft.url
  _tmEditEl.querySelector('#tm-relay').value = _tmEditDraft.relayUrl
  _tmEditEl.querySelector('#tm-token').value = _tmEditDraft.auth.token
  _tmEditEl.querySelector('#tm-client-id').value = _tmEditDraft.auth.oauth.clientId
  _tmEditEl.querySelector('#tm-client-secret').value = _tmEditDraft.auth.oauth.clientSecret
  _tmEditEl.querySelector('[data-act="delete"]').hidden = !id
  _tmEditEl.querySelector('[data-act="delete"]').textContent = '删除'

  tmSetRoute(_tmEditDraft.route)
  tmSetAuthMode(_tmEditDraft.auth.mode)
  tmKvRender('header')
  tmKvRender('query')
  _tmEditEl.querySelector('.api-scroll').scrollTop = 0
  tmShowPage(_tmEditEl)
}

function tmCloseEdit() {
  if (_tmEditEl) tmHidePage(_tmEditEl)
}

function tmSetRoute(route) {
  _tmEditDraft.route = route === 'direct' ? 'direct' : 'relay'
  var tabs = _tmEditEl.querySelector('.api-tabs')
  tabs.style.setProperty('--api-tab-i', _tmEditDraft.route === 'relay' ? 0 : 1)
  var btns = _tmEditEl.querySelectorAll('[data-route]')
  for (var i = 0; i < btns.length; i++) {
    btns[i].classList.toggle('is-active', btns[i].getAttribute('data-route') === _tmEditDraft.route)
  }
  _tmEditEl.querySelector('[data-when="relay"]').hidden = _tmEditDraft.route !== 'relay'
  _tmEditEl.querySelector('[data-hint="route"]').textContent = _tmEditDraft.route === 'relay'
    ? '请求经本站服务端转发。'
    : '只有服务器主动放行跨源时才可使用直连。'
}

function tmSetAuthMode(mode) {
  _tmEditDraft.auth.mode = mode
  var opts = _tmEditEl.querySelectorAll('[data-act="auth-mode"]')
  for (var i = 0; i < opts.length; i++) {
    opts[i].classList.toggle('is-on', opts[i].getAttribute('data-mode') === mode)
  }
  var blocks = _tmEditEl.querySelectorAll('[data-auth]')
  for (var j = 0; j < blocks.length; j++) {
    blocks[j].hidden = blocks[j].getAttribute('data-auth') !== mode
  }
  if (mode === 'oauth') tmRenderOauthState()
}

function tmKvList(kind) {
  return kind === 'header' ? _tmEditDraft.auth.headers : _tmEditDraft.auth.query
}

function tmKvRender(kind) {
  var box = _tmEditEl.querySelector('[data-kv="' + kind + '"].tm-kvs')
  var list = tmKvList(kind)
  var html = ''
  for (var i = 0; i < list.length; i++) {
    html += '<div class="tm-kv">' +
              '<div class="api-field-box tm-kv-key">' +
                '<input class="api-input" type="text" value="' + escapeHtml(list[i].k) + '" data-kv-k="' + kind + '" data-i="' + i + '"' +
                      ' placeholder="' + (kind === 'header' ? '头名' : '参数名') + '"' +
                      ' autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">' +
              '</div>' +
              '<div class="api-field-box tm-kv-val">' +
                '<input class="api-input" type="text" value="' + escapeHtml(list[i].v) + '" data-kv-v="' + kind + '" data-i="' + i + '"' +
                      ' placeholder="值" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">' +
              '</div>' +
              '<button class="tm-kv-del" type="button" data-act="kv-del" data-kv="' + kind + '" data-i="' + i + '" aria-label="删除">' +
                '<re-icon icon="trash" size="15"></re-icon>' +
              '</button>' +
            '</div>'
  }
  box.innerHTML = html
  var keys = box.querySelectorAll('[data-kv-k]')
  for (var a = 0; a < keys.length; a++) tmBindKv(keys[a], kind, 'k')
  var vals = box.querySelectorAll('[data-kv-v]')
  for (var b = 0; b < vals.length; b++) tmBindKv(vals[b], kind, 'v')
}

function tmBindKv(input, kind, field) {
  input.addEventListener('input', function () {
    var i = +input.getAttribute('data-i')
    var list = tmKvList(kind)
    if (list[i]) list[i][field] = input.value
  })
}

function tmKvAdd(kind) {
  tmKvList(kind).push({ k: '', v: '' })
  tmKvRender(kind)
}

function tmKvDel(kind, index) {
  tmKvList(kind).splice(index, 1)
  tmKvRender(kind)
}

function tmSaveEdit() {
  var draft = _tmEditDraft
  draft.name = _tmEditEl.querySelector('#tm-name').value.replace(/^\s+|\s+$/g, '') || '未命名服务器'
  draft.url = _tmEditEl.querySelector('#tm-url').value.replace(/^\s+|\s+$/g, '')
  draft.relayUrl = _tmEditEl.querySelector('#tm-relay').value.replace(/^\s+|\s+$/g, '')
  draft.auth.token = _tmEditEl.querySelector('#tm-token').value.replace(/^\s+|\s+$/g, '')
  draft.auth.oauth.clientId = _tmEditEl.querySelector('#tm-client-id').value.replace(/^\s+|\s+$/g, '')
  draft.auth.oauth.clientSecret = _tmEditEl.querySelector('#tm-client-secret').value.replace(/^\s+|\s+$/g, '')

  if (!/^https?:\/\//i.test(draft.url)) { showToast('地址要以 http:// 或 https:// 开头'); return false }
  draft.auth.headers = tmNormalizeKv(draft.auth.headers)
  draft.auth.query = tmNormalizeKv(draft.auth.query)

  var saved = tmNormalizeServer(draft)
  if (_tmEditId) {
    for (var i = 0; i < _tmServers.length; i++) if (_tmServers[i].id === _tmEditId) _tmServers[i] = saved
    // 配置变了就把旧连接作废，否则详情页显示的还是上一套地址握出来的会话
    if (_tmSessions[saved.id]) { mcpDisconnect(_tmSessions[saved.id]); delete _tmSessions[saved.id] }
    _tmStatus[saved.id] = 'idle'
  } else {
    saved.id = tmUid()
    _tmServers.push(saved)
    _tmDetailId = saved.id
  }
  tmSave()
  tmRenderList()
  tmCloseEdit()
  if (_tmDetailEl && _tmDetailEl.classList.contains('show')) tmRenderDetail()
  else if (!_tmEditId) tmOpenDetail(saved.id)
  showToast('已保存')
  return true
}

function tmDeleteServer(btn) {
  if (!_tmConfirmDelete) {
    _tmConfirmDelete = true
    btn.textContent = '再点一次删除'
    return
  }
  var id = _tmEditId
  if (_tmSessions[id]) { mcpDisconnect(_tmSessions[id]); delete _tmSessions[id] }
  delete _tmStatus[id]
  for (var i = 0; i < _tmServers.length; i++) {
    if (_tmServers[i].id === id) { _tmServers.splice(i, 1); break }
  }
  tmSave()
  _tmConfirmDelete = false
  tmCloseEdit()
  if (_tmDetailEl) tmHidePage(_tmDetailEl)
  tmRenderList()
  showToast('已删除')
}

// ===== OAuth =====
function tmRenderOauthState() {
  var box = _tmEditEl.querySelector('.tm-oauth-state')
  var o = _tmEditDraft.auth.oauth
  if (!o.accessToken) {
    box.innerHTML = '<div class="tm-state-row"><span>状态</span><b>未授权</b></div>'
    return
  }
  var rows = '<div class="tm-state-row"><span>状态</span><b>' + (mcpOauthExpired(o) ? '令牌已过期' : '已授权') + '</b></div>'
  if (o.expiresAt) rows += '<div class="tm-state-row"><span>有效期至</span><b>' + tmTime(o.expiresAt) + '</b></div>'
  if (o.scope) rows += '<div class="tm-state-row"><span>授权范围</span><b>' + escapeHtml(o.scope) + '</b></div>'
  if (o.issuer) rows += '<div class="tm-state-row"><span>授权服务器</span><b>' + escapeHtml(o.issuer) + '</b></div>'
  box.innerHTML = rows
}

function tmTime(ts) {
  var d = new Date(ts)
  function pad(n) { return n < 10 ? '0' + n : String(n) }
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
}

// 授权要整页跳走，所以必须先把草稿落盘 —— 跳回来时内存里的草稿早没了
function tmStartOauth() {
  if (!tmSaveEdit()) return                  // 地址没填对，存盘就没发生，不能接着跳走
  var server = tmFind(_tmEditId || _tmDetailId)
  if (!server) { showToast('先保存服务器'); return }
  showToast('正在发现授权服务器…')
  mcpOauthAuthorize(server, '', '').catch(function (err) {
    showToast(err.mcpMessage || '授权发起失败', 3200)
  })
}

function tmClearOauth() {
  _tmEditDraft.auth.oauth = tmNormalizeServer({}).auth.oauth
  tmRenderOauthState()
  showToast('令牌已清除，记得保存')
}

// 回调页把结果留在 localStorage，下次打开终端时在这里收尾
function tmResumeOauth() {
  var taken = mcpOauthTakeResult()
  if (!taken) return
  var pending = taken.pending
  var server = pending ? tmFind(pending.serverId) : null
  mcpOauthClearPending()
  if (!server) { showToast('授权回调找不到对应的服务器'); return }

  mcpOauthExchange(server, taken.result, pending).then(function (token) {
    tmApplyToken(server, token)
    tmRenderList()
    showToast('授权成功：' + server.name)
    tmOpenDetail(server.id)
    tmConnect(server)
  }, function (err) {
    server.lastError = err.mcpMessage || String(err)
    tmSave()
    tmRenderList()
    showToast(server.lastError, 3200)
  })
}

// ===== 工具调试台 =====
function tmBuildConsole() {
  var el = tmMount(tmPageHtml('tm-console', '<span class="tm-tool-name">工具</span>', 'TOOL CONSOLE',
    '<div class="tm-tool-desc"></div>' +
    '<div class="api-section-label">Arguments</div>' +
    '<div class="tm-switch-row">' +
      '<span class="tm-switch-text">直接编辑 JSON</span>' +
      '<button class="tm-switch" type="button" role="switch" aria-pressed="false" data-act="json-mode" aria-label="直接编辑 JSON"></button>' +
    '</div>' +
    '<div class="tm-form"></div>' +
    '<div class="tm-json" hidden>' +
      '<textarea class="api-input tm-textarea" rows="8" spellcheck="false" autocapitalize="off" autocorrect="off"></textarea>' +
    '</div>' +
    '<div class="api-btn-row">' +
      '<button class="api-btn api-btn-primary" type="button" data-act="call">调用</button>' +
    '</div>' +
    '<div class="api-section-label">Result</div>' +
    '<div class="tm-result"></div>'))

  if (!el) return null
  el.querySelector('.api-back').addEventListener('click', function () { tmHidePage(_tmConsoleEl) })
  el.addEventListener('click', function (e) {
    var act = e.target.closest('[data-act]')
    if (!act) return
    var name = act.getAttribute('data-act')
    if (name === 'call') tmCallTool()
    else if (name === 'json-mode') tmToggleJsonMode()
  })
  return el
}

function tmOpenConsole(toolName) {
  var session = _tmSessions[_tmDetailId]
  if (!session || !session.catalog) return
  var tool = null
  for (var i = 0; i < session.catalog.tools.length; i++) {
    if (session.catalog.tools[i].name === toolName) tool = session.catalog.tools[i]
  }
  if (!tool) return

  _tmTool = tool
  _tmJsonMode = false
  if (!_tmConsoleEl) _tmConsoleEl = tmBuildConsole()
  if (!_tmConsoleEl) return

  _tmConsoleEl.querySelector('.tm-tool-name').textContent = (tool.annotations && tool.annotations.title) || tool.title || tool.name
  _tmConsoleEl.querySelector('.tm-tool-desc').textContent = tool.description || ''
  _tmConsoleEl.querySelector('.tm-result').innerHTML = ''
  _tmConsoleEl.querySelector('.tm-switch').setAttribute('aria-pressed', 'false')
  _tmConsoleEl.querySelector('.tm-json').hidden = true
  _tmConsoleEl.querySelector('.tm-form').hidden = false
  _tmConsoleEl.querySelector('.tm-textarea').value = '{}'
  tmRenderForm(tool)
  _tmConsoleEl.querySelector('.api-scroll').scrollTop = 0
  tmShowPage(_tmConsoleEl)
}

// 按 inputSchema 生成表单。只认顶层属性，嵌套结构一律交给 JSON 模式
function tmRenderForm(tool) {
  var schema = tool.inputSchema || {}
  var props = schema.properties || {}
  var required = schema.required || []
  var box = _tmConsoleEl.querySelector('.tm-form')
  var html = ''
  var count = 0

  for (var key in props) {
    if (!props.hasOwnProperty(key)) continue
    count++
    var p = props[key] || {}
    var must = false
    for (var r = 0; r < required.length; r++) if (required[r] === key) must = true
    var label = escapeHtml((p.title || key) + (must ? ' *' : ''))
    var desc = p.description ? '<div class="tm-hint">' + escapeHtml(tmShort(p.description, 120)) + '</div>' : ''
    var mirror = p['x-mcp-header'] ? '<div class="tm-hint">这个参数会同时镜像成 Mcp-Param-' + escapeHtml(p['x-mcp-header']) + ' 请求头</div>' : ''

    html += '<div class="api-field">' +
              '<label class="api-field-label" for="tm-arg-' + escapeHtml(key) + '">' + label + '</label>'

    if (p.enum && p.enum.length) {
      html += '<div class="api-field-box"><select id="tm-arg-' + escapeHtml(key) + '" class="api-input tm-select" data-arg="' + escapeHtml(key) + '" data-type="enum">'
      if (!must) html += '<option value="">（不传）</option>'
      for (var e = 0; e < p.enum.length; e++) {
        html += '<option value="' + escapeHtml(p.enum[e]) + '">' + escapeHtml(p.enum[e]) + '</option>'
      }
      html += '</select></div>'
    } else if (p.type === 'boolean') {
      html += '<div class="tm-switch-row is-bare">' +
                '<span class="tm-switch-text">' + escapeHtml(p.title || key) + '</span>' +
                '<button class="tm-switch" type="button" role="switch" aria-pressed="false" data-arg="' + escapeHtml(key) + '" data-type="boolean"></button>' +
              '</div>'
    } else if (p.type === 'object' || p.type === 'array') {
      html += '<div class="api-field-box"><textarea id="tm-arg-' + escapeHtml(key) + '" class="api-input tm-textarea" rows="4" ' +
                'data-arg="' + escapeHtml(key) + '" data-type="json" spellcheck="false" placeholder="' + (p.type === 'array' ? '[]' : '{}') + '"></textarea></div>'
    } else {
      var numeric = p.type === 'number' || p.type === 'integer'
      html += '<div class="api-field-box">' +
                '<input id="tm-arg-' + escapeHtml(key) + '" class="api-input" type="text"' +
                  (numeric ? ' inputmode="decimal"' : '') +
                  ' data-arg="' + escapeHtml(key) + '" data-type="' + (numeric ? 'number' : 'string') + '"' +
                  ' placeholder="' + escapeHtml(p.default != null ? String(p.default) : '') + '"' +
                  ' autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">' +
              '</div>'
    }
    html += desc + mirror + '</div>'
  }

  box.innerHTML = count ? html : '<div class="tm-empty">这个工具不需要参数</div>'
  var switches = box.querySelectorAll('.tm-switch')
  for (var s = 0; s < switches.length; s++) tmBindSwitch(switches[s])
}

function tmBindSwitch(btn) {
  btn.addEventListener('click', function () {
    btn.setAttribute('aria-pressed', btn.getAttribute('aria-pressed') === 'true' ? 'false' : 'true')
  })
}

function tmToggleJsonMode() {
  var btn = _tmConsoleEl.querySelector('[data-act="json-mode"]')
  _tmJsonMode = btn.getAttribute('aria-pressed') !== 'true'
  btn.setAttribute('aria-pressed', _tmJsonMode ? 'true' : 'false')
  _tmConsoleEl.querySelector('.tm-json').hidden = !_tmJsonMode
  _tmConsoleEl.querySelector('.tm-form').hidden = _tmJsonMode
  // 切进 JSON 模式时把表单里已经填好的值带过去，省得重填
  if (_tmJsonMode) {
    var args = tmReadForm()
    if (args) _tmConsoleEl.querySelector('.tm-textarea').value = tmJson(args)
  }
}

function tmReadForm() {
  var out = {}
  var fields = _tmConsoleEl.querySelectorAll('[data-arg]')
  for (var i = 0; i < fields.length; i++) {
    var el = fields[i]
    var key = el.getAttribute('data-arg')
    var type = el.getAttribute('data-type')
    if (type === 'boolean') {
      if (el.getAttribute('aria-pressed') === 'true') out[key] = true
      continue
    }
    var raw = el.value == null ? '' : String(el.value)
    if (!raw.replace(/^\s+|\s+$/g, '')) continue      // 空值一律不传，交给服务端的默认值
    if (type === 'number') {
      var n = Number(raw)
      if (isNaN(n)) { showToast('参数 ' + key + ' 不是数字'); return null }
      out[key] = n
    } else if (type === 'json') {
      try { out[key] = JSON.parse(raw) } catch (e) { showToast('参数 ' + key + ' 不是合法 JSON'); return null }
    } else {
      out[key] = raw
    }
  }
  return out
}

function tmCallTool() {
  var session = _tmSessions[_tmDetailId]
  if (!session || !_tmTool) { showToast('连接已断开'); return }

  var args
  if (_tmJsonMode) {
    var raw = _tmConsoleEl.querySelector('.tm-textarea').value.replace(/^\s+|\s+$/g, '') || '{}'
    try { args = JSON.parse(raw) } catch (e) { showToast('参数不是合法 JSON'); return }
  } else {
    args = tmReadForm()
    if (!args) return
  }

  var required = (_tmTool.inputSchema && _tmTool.inputSchema.required) || []
  for (var i = 0; i < required.length; i++) {
    if (args[required[i]] === undefined) { showToast('缺少必填参数：' + required[i]); return }
  }

  var box = _tmConsoleEl.querySelector('.tm-result')
  var btn = _tmConsoleEl.querySelector('[data-act="call"]')
  box.innerHTML = '<div class="tm-empty">调用中…</div>'
  btn.disabled = true

  var started = Date.now()
  mcpCallTool(session, _tmTool, args).then(function (result) {
    btn.disabled = false
    box.innerHTML = tmResultHtml(result, Date.now() - started)
  }, function (err) {
    btn.disabled = false
    box.innerHTML = '<div class="tm-state-err">' + escapeHtml(err.mcpMessage || String(err)) + '</div>'
  })
}

function tmResultHtml(result, ms) {
  var html = '<div class="tm-result-head">' +
               '<span>' + (result && result.isError ? '工具报错' : '成功') + '</span>' +
               '<span>' + ms + ' ms</span>' +
             '</div>'
  var content = (result && result.content) || []
  for (var i = 0; i < content.length; i++) {
    var c = content[i] || {}
    if (c.type === 'text') {
      html += '<pre class="tm-block">' + escapeHtml(c.text || '') + '</pre>'
    } else if (c.type === 'image') {
      html += '<img class="tm-img" alt="工具返回的图片" src="data:' + escapeHtml(c.mimeType || 'image/png') + ';base64,' + escapeHtml(c.data || '') + '">'
    } else if (c.type === 'resource_link') {
      html += '<div class="tm-block">资源链接：' + escapeHtml(c.uri || '') + '</div>'
    } else if (c.type === 'resource') {
      var r = c.resource || {}
      html += '<pre class="tm-block">' + escapeHtml(r.uri || '') + '\n' + escapeHtml(r.text || '（二进制内容）') + '</pre>'
    } else {
      html += '<pre class="tm-block">' + escapeHtml(tmJson(c)) + '</pre>'
    }
  }
  if (result && result.structuredContent) {
    html += '<div class="api-section-label">Structured</div>' +
            '<pre class="tm-block">' + escapeHtml(tmJson(result.structuredContent)) + '</pre>'
  }
  if (!content.length && !(result && result.structuredContent)) {
    html += '<pre class="tm-block">' + escapeHtml(tmJson(result)) + '</pre>'
  }
  return html
}

// 资源与提示词没有单独的调试台，直接读出来丢进日志面板看原始返回
function tmReadResource(uri) {
  var session = _tmSessions[_tmDetailId]
  if (!session) return
  showToast('读取中…')
  mcpCall(session, 'resources/read', { uri: uri }).then(function () {
    tmSelectTab('log')
    showToast('已读取，看日志面板')
  }, function (err) {
    showToast(err.mcpMessage || String(err), 3200)
  })
}

function tmGetPrompt(name) {
  var session = _tmSessions[_tmDetailId]
  if (!session) return
  showToast('获取中…')
  mcpCall(session, 'prompts/get', { name: name, arguments: {} }).then(function () {
    tmSelectTab('log')
    showToast('已获取，看日志面板')
  }, function (err) {
    showToast(err.mcpMessage || String(err), 3200)
  })
}

// ===== 打开 / 关闭 =====
// home.js 的 openApp() 唯一入口
function openTerminalPage() {
  tmLoad()
  if (!_tmEl) _tmEl = tmBuildList()
  if (!_tmEl) return

  if (_tmHomeTimer !== null) { clearTimeout(_tmHomeTimer); _tmHomeTimer = null }

  tmRenderList()
  _tmEl.querySelector('.api-scroll').scrollTop = 0
  tmShowPage(_tmEl)

  // 滑入结束后藏掉主屏，省掉主屏毛玻璃的持续合成
  _tmHomeTimer = setTimeout(function () {
    var home = document.getElementById('home-page')
    if (home) home.style.visibility = 'hidden'
    _tmHomeTimer = null
  }, TM_SLIDE + 50)

  tmResumeOauth()
}

function closeTerminalPage() {
  if (!_tmEl) return
  if (_tmHomeTimer !== null) { clearTimeout(_tmHomeTimer); _tmHomeTimer = null }
  if (_tmConsoleEl) tmHidePage(_tmConsoleEl)
  if (_tmEditEl) tmHidePage(_tmEditEl)
  if (_tmDetailEl) tmHidePage(_tmDetailEl)

  // 先把主屏恢复出来再滑出，否则滑出过程中背后是空的
  var home = document.getElementById('home-page')
  if (home) home.style.visibility = ''
  tmHidePage(_tmEl)

  // 回到主屏了，滑出动画播完就把本应用的 DOM 摘掉（《39》§5.3）
  appUnload('terminal')
}
