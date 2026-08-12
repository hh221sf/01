// ===== 魔法棒：让对方现在回一轮 =====
// 设计与理由见 PROMPT/28_聊天回复提示词（正式）.md，提示词本身住在预设里，见 PROMPT/30_预设页.md
//
// 本文件只管三件事：**拦在前面的检查（§1）、发请求（§2~§4）、把回来的 JSON 解析成一份计划（§5、§6）**。
// 落库不在这里 —— 那一步要动 chat-room.js 的内存与落盘，写在它自己那边（cvAiApply()）。
//
// 提示词一个字都不在这里拼：全文由 preset.js 的 psAssemble() 按当前使用中的预设拼出来。
// 想改角色读到什么，去预设页改，不要在这里加段落 —— 加了就会有两套走形的实现。
//
// 依赖：store.js、home.js（showToast）、setting-api.js（apiNormalizeConfig / API_KEY_CONFIG）、
//       preset.js（psAssemble）、chat-main.js（ctFindContact）、chat-room.js（cvList）。
// 以上全部在**点下去那一刻**才用到，解析期不依赖任何一个。

var AI_TIMEOUT = 60000           // §6：一轮最多等 60 秒
var AI_MSG_MAX = 8               // §4.3 第 1 条：一轮最多 8 条消息

// 失败一律说清楚，绝不塞一条兜底文字冒充回复
var AI_NO_MODEL = '先去设置里配好模型'
var AI_NO_BUILTIN = '内置渠道还没接通，先在 API 设置里换成自定义'
var AI_NO_PRESET = '先去预设里留一份能用的预设'
var AI_NET_FAIL = '回复失败，网络没连上'
var AI_HTTP_FAIL = '回复失败'
var AI_BAD_JSON = '回复失败，模型没有按格式输出'
var AI_ALL_DROPPED = '回复失败，这一轮没有能用的内容'

// 贴在附图前面的那句说明。历史里对应的行标着「[照片｜原图见本轮附图]」，两处措辞要对得上
var AI_SHOT_INTRO = '下面是最近对话里那几条照片消息的原图，每张图前面一行写着它属于哪条消息。' +
                    '这些图你是真的看得见的：按图上实际有的东西说话，随消息附的文字描述只是补充，' +
                    '两者对不上时以图为准。'

var _cvAiSeq = 0                 // 序号判废：超时、竞态、切会话共用同一套判断，不引 AbortController

// ===== 拦在前面的检查（§1）=====
// 返回 { err } 或 { url, key, model, temperature }
function cvAiEndpoint() {
  if (typeof apiNormalizeConfig !== 'function' || typeof API_KEY_CONFIG !== 'string') {
    return { err: AI_NO_MODEL }
  }
  var cfg = apiNormalizeConfig(storeGet(API_KEY_CONFIG, null))

  // 内置渠道现在只有一份本地模型清单，没有真实地址（setting-api.js 的 API_BUILTIN_MODELS）。
  // 接通之前这里必须说清楚，不能假装发得出去
  if (cfg.tab !== 'custom') {
    return { err: cfg.builtin.model ? AI_NO_BUILTIN : AI_NO_MODEL }
  }

  var c = cfg.custom
  if (!c.baseUrl || !c.apiKey || !c.model) return { err: AI_NO_MODEL }
  return {
    url: cvAiChatUrl(c.baseUrl),
    key: c.apiKey,
    model: c.model,
    temperature: c.temperature
  }
}

// 与 apiModelsUrl() 同一条规矩：填到 /v1 就直接接，没填就补上
function cvAiChatUrl(base) {
  var b = String(base || '').trim().replace(/\/+$/, '')
  return /\/v1$/.test(b) ? b + '/chat/completions' : b + '/v1/chat/completions'
}

// ===== 唯一入口 =====
// 给一条会话生成一轮回复。done(err, plan)：
//   err 是要弹给用户的那句话；err 为空串表示「静默失败」（好友没了这类），什么都不弹。
//   plan 是一份还没落库的计划，结构见 cvAiPlan()。
function cvAiReply(contactId, done) {
  var c = typeof ctFindContact === 'function' ? ctFindContact(contactId) : null
  // 好友在别处被删了：与发送失败同一套 —— 什么都不做，也不弹提示
  if (!c) { done('', null); return }

  var ep = cvAiEndpoint()
  if (ep.err) { done(ep.err, null); return }

  var msgs = cvList(contactId)
  var built = psAssemble({ charId: c.charId, contactId: contactId, msgs: msgs })

  _cvAiSeq++
  var seq = _cvAiSeq
  var settled = false

  function finish(err, plan) {
    if (settled || seq !== _cvAiSeq) return    // 超时先到、或者这一路已经被作废
    settled = true
    done(err, plan)
  }

  // fetch 自己没有超时，地址不通时魔法棒会一直压着。
  // 计时器压在取图之前起算：图在 IndexedDB 里，这一段同样可能卡住
  setTimeout(function() { finish(AI_NET_FAIL, null) }, AI_TIMEOUT)

  // 原图是异步取的，取回来才知道请求体长什么样 —— 所以整条链路从这里往后都在回调里
  cvAiLoadShots(built.shots, function(shots) {
    if (settled || seq !== _cvAiSeq) return
    cvAiSend(ep, cvAiMessages(built, shots), finish)
  })
}

// 把图片本体取回来。取不到的那张直接跳过：图没了不该把整轮回复拖垮，
// 历史里那一行照旧写着「原图见本轮附图」也无妨 —— 顶多是模型问一句「图没显示出来」
function cvAiLoadShots(shots, done) {
  var list = shots || []
  if (!list.length || typeof assetGet !== 'function') { done([]); return }

  var got = new Array(list.length)
  var left = list.length

  function load(i) {
    assetGet(list[i].assetId, function(data) {
      got[i] = data ? { label: list[i].label, data: data } : null
      left--
      if (left) return
      var out = []
      for (var k = 0; k < got.length; k++) {
        if (got[k]) out.push(got[k])
      }
      done(out)
    })
  }

  for (var i = 0; i < list.length; i++) load(i)
}

function cvAiSend(ep, payload, finish) {
  if (!payload.length) { finish(AI_NO_PRESET, null); return }

  var body = {
    model: ep.model,
    temperature: ep.temperature,
    messages: payload
  }
  // 不发 response_format：这是自定义渠道，对面可能是任何一家 OpenAI 兼容实现，
  // 不认这个字段的会直接 400。JSON 由提示词要求，解析那一步再兜一次底

  fetch(ep.url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: 'Bearer ' + ep.key
    },
    body: JSON.stringify(body)
  }).then(function(res) {
    if (!res.ok) {
      // 正文里的错误信息不往界面上抄 —— 那里面可能带着 key
      finish(AI_HTTP_FAIL + '（' + res.status + '）', null)
      return null
    }
    return res.json()
  }).then(function(json) {
    if (!json) return
    var text = cvAiContent(json)
    if (!text) { finish(AI_BAD_JSON, null); return }

    var data = cvAiJson(text)
    if (!data || Object.prototype.toString.call(data.messages) !== '[object Array]') {
      finish(AI_BAD_JSON, null)
      return
    }

    var plan = cvAiPlan(data)
    // 全部被校验丢完 = 整轮失败。绝不塞一条「……」冒充回复：
    // 那等于往聊天记录里掺假数据，下一轮还会把这条假消息读进上下文
    if (!plan.rows.length) { finish(AI_ALL_DROPPED, null); return }
    finish(null, plan)
  })['catch'](function() {
    // 浏览器直连拿不到区分度：跨域被拦和网络不通都是同一个不带状态码的 TypeError
    finish(AI_NET_FAIL, null)
  })
}

// 预设里段落的身份决定它进哪条消息。两条都空、又没有图的预设发不出去。
//
// 有原图要带时，user 那条从字符串换成 OpenAI 兼容的分块数组：任务正文、一句说明、
// 然后每张图前面贴一行「这是哪条消息的图」。**没有图时保持纯字符串** ——
// 不读图的模型收到分块数组不一定认，没必要为了一致性把所有请求都改形
function cvAiMessages(built, shots) {
  var out = []
  if (built.system) out.push({ role: 'system', content: built.system })

  var list = shots || []
  if (!list.length) {
    if (built.user) out.push({ role: 'user', content: built.user })
    return out
  }

  var parts = []
  if (built.user) parts.push({ type: 'text', text: built.user })
  parts.push({ type: 'text', text: AI_SHOT_INTRO })
  for (var i = 0; i < list.length; i++) {
    parts.push({ type: 'text', text: list[i].label })
    parts.push({ type: 'image_url', image_url: { url: list[i].data } })
  }
  out.push({ role: 'user', content: parts })
  return out
}

function cvAiContent(json) {
  var choices = json.choices
  if (Object.prototype.toString.call(choices) !== '[object Array]' || !choices.length) return ''
  var msg = choices[0] && choices[0].message
  var text = msg && typeof msg.content === 'string' ? msg.content : ''
  return text.trim()
}

// 先直接解析；不成就截首个 { 到末个 }（模型爱在前后加一句话或者套代码块）再试一次
function cvAiJson(text) {
  try {
    return JSON.parse(text)
  } catch (e) {}

  var a = text.indexOf('{')
  var b = text.lastIndexOf('}')
  if (a === -1 || b <= a) return null
  try {
    return JSON.parse(text.slice(a, b + 1))
  } catch (e2) {}
  return null
}

// ===== 解析成一份计划（§5）=====
// plan = {
//   rows:      [{ kind, text, ex }]     待压进会话的新消息，已经裁过、丢过
//   quotes:    [{ i, id }]              第 i 条 text 气泡引用哪条历史消息，i 只数 text
//   recalls:   [id]                     要撤回的消息 id
//   decisions: [{ id, st }]             要处理的转账，st 是 'got' / 'back'
// }
function cvAiPlan(data) {
  var rows = []
  var textMap = {}                 // 模型数的第 n 条 text → 落库后的第 m 条 text
  var srcText = 0
  var keptText = 0

  var list = data.messages
  for (var i = 0; i < list.length && rows.length < AI_MSG_MAX; i++) {
    var raw = list[i] && typeof list[i] === 'object' ? list[i] : {}
    var isText = raw.type === 'text'
    var row = cvAiRow(raw)
    if (isText) {
      // 被丢掉的那条不占号，否则它后面每一条引用都会挂错一位
      if (row) { textMap[srcText] = keptText; keptText++ }
      srcText++
    }
    if (row) rows.push(row)
  }

  return {
    rows: rows,
    quotes: cvAiQuotes(data, textMap),
    recalls: cvAiRecalls(data),
    decisions: cvAiDecisions(data)
  }
}

// 超长一律截断不丢弃，缺了必填件才整条丢掉 —— 上限与用户手写那几张弹窗同值
function cvAiRow(raw) {
  var type = typeof raw.type === 'string' ? raw.type : ''

  if (type === 'text' || type === 'voice') {
    var t = cvAiStr(raw.content)
    return t ? { kind: type, text: t, ex: null } : null
  }

  if (type === 'photo') {
    // 没有图又没有描述，页面上是一片空白 —— 这是一条「文字照片」，描述是它唯一的一件
    var d = cvAiCut(raw.description, CV_PHOTO_TEXT_MAX)
    return d ? { kind: 'photo', text: d, ex: null } : null
  }

  if (type === 'location') {
    var name = cvAiCut(raw.name, CV_LOC_NAME_MAX)
    if (!name) return null
    return { kind: 'location', text: name, ex: { addr: cvAiCut(raw.address, CV_LOC_ADDR_MAX) } }
  }

  if (type === 'transfer') {
    var amt = cvAiCents(raw.amount)
    // 落在 1 ~ CV_PAY_MAX 之外的整条丢掉，与归一化同规矩
    if (!amt) return null
    return { kind: 'transfer', text: cvAiCut(raw.note, CV_PAY_MEMO_MAX), ex: { amt: amt } }
  }

  if (type === 'link') {
    var url = cvAiCut(raw.url, CV_LINK_URL_MAX)
    if (!url) return null
    return {
      kind: 'link',
      text: cvAiCut(raw.site, CV_LINK_NAME_MAX),
      ex: { url: url, desc: cvAiCut(raw.content, CV_LINK_TEXT_MAX) }
    }
  }

  return null                      // 没列出来的 type 一个都不认
}

function cvAiStr(v) {
  return typeof v === 'string' ? v.trim() : ''
}

function cvAiCut(v, max) {
  var t = cvAiStr(v)
  return t.length > max ? t.slice(0, max) : t
}

// 元转分，四舍五入。认不出或超界返回 0，调用方按「整条丢掉」处理
function cvAiCents(v) {
  var n = typeof v === 'number' ? v : parseFloat(cvAiStr(v))
  if (!isFinite(n)) return 0
  var cents = Math.round(n * 100)
  if (cents < 1 || cents > CV_PAY_MAX) return 0
  return cents
}

function cvAiActions(data) {
  var a = data.messageActions
  return a && typeof a === 'object' ? a : {}
}

function cvAiList(v) {
  return Object.prototype.toString.call(v) === '[object Array]' ? v : []
}

function cvAiQuotes(data, textMap) {
  var list = cvAiList(cvAiActions(data).quotes)
  var out = []
  for (var i = 0; i < list.length; i++) {
    var q = list[i] && typeof list[i] === 'object' ? list[i] : {}
    var id = cvAiStr(q.messageId)
    var n = typeof q.replyIndex === 'number' ? q.replyIndex : -1
    if (!id || n < 0) continue
    if (!Object.prototype.hasOwnProperty.call(textMap, n)) continue
    out.push({ i: textMap[n], id: id })
  }
  return out
}

function cvAiRecalls(data) {
  var list = cvAiList(cvAiActions(data).recallMessageIds)
  var out = []
  for (var i = 0; i < list.length; i++) {
    var id = cvAiStr(list[i])
    if (id) out.push(id)
  }
  return out
}

function cvAiDecisions(data) {
  var list = cvAiList(cvAiActions(data).transferDecisions)
  var out = []
  for (var i = 0; i < list.length; i++) {
    var d = list[i] && typeof list[i] === 'object' ? list[i] : {}
    var id = cvAiStr(d.messageId)
    var st = cvAiStr(d.status)
    if (!id) continue
    if (st !== 'accepted' && st !== 'rejected') continue
    out.push({ id: id, st: st === 'accepted' ? 'got' : 'back' })
  }
  return out
}
