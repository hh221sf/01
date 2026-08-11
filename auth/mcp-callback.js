// ===== MCP 授权回调 =====
// 设计与理由见 PROMPT/26_终端页.md §5。
//
// 这一页只做一件事：把授权服务器带回来的参数原样存进 localStorage，然后跳回主站。
// 换令牌不在这里做 —— 那需要 code_verifier、issuer 校验和服务器记录，全在主站的
// js/mcp/mcp-oauth.js 里；这页多做一步就要多一份重复实现。

var MCP_CB_RESULT = 'mcp.oauth.result'
var MCP_CB_DELAY = 600            // 让用户看清结果再跳，纯观感

function mcpCbParams() {
  var out = {}
  var query = location.search.charAt(0) === '?' ? location.search.slice(1) : location.search
  var parts = query ? query.split('&') : []
  for (var i = 0; i < parts.length; i++) {
    if (!parts[i]) continue
    var eq = parts[i].indexOf('=')
    var key = eq < 0 ? parts[i] : parts[i].slice(0, eq)
    var value = eq < 0 ? '' : parts[i].slice(eq + 1)
    // iss 是要拿去做严格字符串比对的（RFC 9207），只能解百分号编码，不能再做任何归一化
    out[decodeURIComponent(key.replace(/\+/g, ' '))] = decodeURIComponent(value.replace(/\+/g, ' '))
  }
  return out
}

function mcpCbDone() {
  var params = mcpCbParams()
  var text = document.getElementById('mcp-cb-text')

  var payload = {
    code: params.code || '',
    state: params.state || '',
    iss: params.iss || '',
    error: params.error || '',
    error_description: params.error_description || '',
    at: Date.now()
  }

  var stored = false
  try {
    localStorage.setItem(MCP_CB_RESULT, JSON.stringify(payload))
    stored = true
  } catch (e) {}

  if (!stored) {
    text.textContent = '浏览器不让写本地存储（无痕模式？），授权无法完成。'
    return
  }
  if (payload.error) {
    text.textContent = '授权被拒绝：' + payload.error + '，正在返回…'
  } else if (!payload.code) {
    text.textContent = '回调里没有授权码，正在返回…'
  } else {
    text.textContent = '授权完成，正在返回终端…'
  }

  // 用 replace 而不是 assign：回调地址留在历史里，用户一按返回就会重放一次已作废的 code
  setTimeout(function () { location.replace('/') }, MCP_CB_DELAY)
}

mcpCbDone()
