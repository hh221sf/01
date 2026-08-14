// ===== 魔法棒：让对方现在回一轮 =====
// 设计与理由见 PROMPT/28_聊天回复提示词（正式）.md，提示词本身住在预设里，见 PROMPT/30_预设页.md
//
// 本文件管四件事：**拦在前面的检查（§1）、把这一轮发出去（§2~§4）、
// 把回来的 JSON 解析成一份计划（§5、§6）、以及这一轮的存亡记账（§12）**。
// 落库不在这里 —— 那一步要动 chat-room.js 的内存与落盘，写在它自己那边（cvAiApply()）。
//
// 请求有两条通路（§12）：有 Service Worker 就交给它跑，页面死了那一轮还在；
// 没有就照旧页内直发。**两条通路回来之后走同一个解析出口 cvAiHandle()**。
// 结果的唯一落点是 chat-room.js 的 cvAiLand()：SW 送回来的、页内直发的、
// 开机从信箱里捞出来的，全都从那一个口子进去。
//
// 提示词一个字都不在这里拼：全文由 preset.js 的 psAssemble() 按当前使用中的预设拼出来。
// 想改角色读到什么，去预设页改，不要在这里加段落 —— 加了就会有两套走形的实现。
//
// 依赖：store.js、home.js（showToast）、
//       setting-api.js（apiNormalizeConfig / API_KEY_CONFIG / API_BUILTIN_BASE / apiQuotaLeft / apiQuotaUse）、
//       preset.js（psAssemble）、ai-inbox.js（aiInboxTakeAll）、
//       chat-main.js（ctFindContact / ctLoad / ctRefreshChars）、chat-room.js（cvList / cvAiLand）。
// 除了开机清信箱那一路，其余全部在**点下去那一刻**才用到。

var AI_TIMEOUT = 60000           // §6：一轮最多等 60 秒
var AI_STALE_MS = 180000         // §12：交给 SW 的那一轮超过 3 分钟没有回执，就判它死了
var AI_MSG_MAX = 8               // §4.2 第 1 条：一轮最多 8 条消息

// 失败一律说清楚，绝不塞一条兜底文字冒充回复
var AI_NO_MODEL = '先去设置里配好模型'
var AI_NO_QUOTA = '内置额度今天用完了，北京时间 00:00 重置'
var AI_NO_PRESET = '先去预设里留一份能用的预设'
var AI_NET_FAIL = '回复失败，网络没连上'
var AI_HTTP_FAIL = '回复失败'
var AI_BAD_JSON = '回复失败，模型没有按格式输出'
var AI_ALL_DROPPED = '回复失败，这一轮没有能用的内容'
var AI_GONE = '上一轮回复没能完成'    // 页面或 SW 被系统收走了，不是网络的错，也不自动重发

var AI_JOBS_KEY = 'chat.ai.jobs'

// 贴在附图前面的那句说明。历史里对应的行标着「[照片｜原图见本轮附图]」，两处措辞要对得上
var AI_SHOT_INTRO = '下面是最近对话里那几条照片消息的原图，每张图前面一行写着它属于哪条消息。' +
                    '这些图你是真的看得见的：按图上实际有的东西说话，随消息附的文字描述只是补充，' +
                    '两者对不上时以图为准。'

// ===== 这一轮的存亡记账（§12）=====
// 正在等回复的那些，{ 好友 id: { jobId, at, via } }。**落盘**，所以刷新、重开都还认得。
// via 是这一轮走的哪条通路：'sw' 交给了 Service Worker，'page' 是页内直发。
// null 表示还没从存储里读过；读过之后它就是唯一真相
var _cvAiJobs = null
var _cvAiNo = 0
var _cvAiLive = {}               // 本条命里亲手发出去的那些 jobId，判「上一条命的遗留」用
var _cvAiSweepTimer = null

function cvAiJobs() {
  if (_cvAiJobs === null) _cvAiJobs = cvAiNormalizeJobs(storeGet(AI_JOBS_KEY, null))
  return _cvAiJobs
}

// 存储是用户能随手改的，与消息同一条规矩：读进来先洗一遍
function cvAiNormalizeJobs(raw) {
  var out = {}
  if (!raw || typeof raw !== 'object') return out
  for (var id in raw) {
    if (!Object.prototype.hasOwnProperty.call(raw, id)) continue
    var j = raw[id]
    if (!j || typeof j !== 'object' || typeof j.jobId !== 'string' || !j.jobId) continue
    out[id] = {
      jobId: j.jobId,
      at: typeof j.at === 'number' ? j.at : 0,
      via: j.via === 'sw' ? 'sw' : 'page',
      builtin: j.builtin === true      // 走内置渠道的那一轮，成了才扣额度
    }
  }
  return out
}

function cvAiJobAdd(contactId, via, builtin) {
  var jobs = cvAiJobs()
  _cvAiNo++
  var jobId = 'j' + Date.now() + '-' + _cvAiNo
  jobs[contactId] = { jobId: jobId, at: Date.now(), via: via, builtin: builtin === true }
  _cvAiLive[jobId] = true
  storeSet(AI_JOBS_KEY, jobs)
  return jobId
}

function cvAiJobDel(contactId) {
  var jobs = cvAiJobs()
  if (!Object.prototype.hasOwnProperty.call(jobs, contactId)) return
  delete jobs[contactId]
  storeSet(AI_JOBS_KEY, jobs)
}

// 这条会话在不在等回复。魔法棒的明暗读的就是它
function cvAiBusy(contactId) {
  return Object.prototype.hasOwnProperty.call(cvAiJobs(), contactId)
}

// ===== 拦在前面的检查（§1）=====
// 返回 { err } 或 { url, key, model, temperature, builtin }
function cvAiEndpoint() {
  if (typeof apiNormalizeConfig !== 'function' || typeof API_KEY_CONFIG !== 'string') {
    return { err: AI_NO_MODEL }
  }
  var cfg = apiNormalizeConfig(storeGet(API_KEY_CONFIG, null))

  // 内置渠道：地址写死、密钥在服务端，这边只带模型。额度在本机记账，见 PROMPT/06
  if (cfg.tab !== 'custom') {
    var b = cfg.builtin
    if (!b.model) return { err: AI_NO_MODEL }
    if (apiQuotaLeft() <= 0) return { err: AI_NO_QUOTA }
    return {
      url: cvAiChatUrl(API_BUILTIN_BASE),
      key: '',
      model: b.model,
      temperature: b.temperature,
      builtin: true
    }
  }

  var c = cfg.custom
  if (!c.baseUrl || !c.apiKey || !c.model) return { err: AI_NO_MODEL }
  return {
    url: cvAiChatUrl(c.baseUrl),
    key: c.apiKey,
    model: c.model,
    temperature: c.temperature,
    builtin: false
  }
}

// 与 apiModelsUrl() 同一条规矩：填到 /v1 就直接接，没填就补上
function cvAiChatUrl(base) {
  var b = String(base || '').trim().replace(/\/+$/, '')
  return /\/v1$/.test(b) ? b + '/chat/completions' : b + '/v1/chat/completions'
}

// ===== 唯一入口 =====
// 让一条会话跑一轮回复。**没有回调**：结果一律从 cvAiLand() 那个口子回去 ——
// 交给 SW 的那一路可能在本页已经不在的时候才回来，回调这时候早就随页面一起没了。
// 拦在前面的三种情况会当场落地（同步走一遍 cvAiLand），此时连这一轮的记账都还没起。
function cvAiReply(contactId) {
  var c = typeof ctFindContact === 'function' ? ctFindContact(contactId) : null
  // 好友在别处被删了：与发送失败同一套 —— 什么都不做，也不弹提示
  if (!c) { cvAiLand(contactId, '', null); return }

  var ep = cvAiEndpoint()
  if (ep.err) { cvAiLand(contactId, ep.err, null); return }

  var msgs = cvList(contactId)
  var built = psAssemble({ charId: c.charId, contactId: contactId, msgs: msgs })

  var sw = cvAiSw()
  var jobId = cvAiJobAdd(contactId, sw ? 'sw' : 'page', ep.builtin)

  // 页内那一路：fetch 自己没有超时，地址不通时魔法棒会一直压着。
  // 计时器压在取图之前起算：图在 IndexedDB 里，这一段同样可能卡住。
  // 交给 SW 的那一路不在这里计时 —— 页面可能根本活不到那个时候，由过期清扫兜底
  if (!sw) {
    setTimeout(function() { cvAiSettle(contactId, jobId, { err: AI_NET_FAIL }) }, AI_TIMEOUT)
  }

  // 原图是异步取的，取回来才知道请求体长什么样 —— 所以整条链路从这里往后都在回调里
  cvAiLoadShots(built.shots, function(shots) {
    var payload = cvAiMessages(built, shots)
    if (!payload.length) { cvAiSettle(contactId, jobId, { err: AI_NO_PRESET }); return }

    // 不发 response_format：两条渠道对面都可能是任何一家 OpenAI 兼容实现，
    // 不认这个字段的会直接 400。JSON 由提示词要求，解析那一步再兜一次底
    var body = JSON.stringify({
      model: ep.model,
      temperature: ep.temperature,
      messages: payload
    })

    // 取图这一段可能跨过好几秒，SW 期间可能换代 —— 走之前再问一次
    var now = cvAiSw()
    if (sw && now) { cvAiPost(now, jobId, contactId, ep, body); return }
    cvAiFetch(jobId, contactId, ep, body)
  })
}

// 有它就把这一轮交出去。首次访问在被 claim 之前拿不到 controller，那就走页内直发
function cvAiSw() {
  if (!navigator.serviceWorker) return null
  return navigator.serviceWorker.controller || null
}

// 交给 SW：请求体已经拼好，它只负责发出去并把回来的原样投进信箱。
// key 只在这条消息与 SW 的内存里过一道，绝不进信箱
function cvAiPost(sw, jobId, contactId, ep, body) {
  sw.postMessage({
    type: 'ai-run',
    jobId: jobId,
    contactId: contactId,
    url: ep.url,
    key: ep.key,
    body: body,
    timeout: AI_TIMEOUT
  })
}

// 页内直发。与 SW 那一路存进信箱的是同一个形状，好让 cvAiHandle() 只有一份
function cvAiFetch(jobId, contactId, ep, body) {
  var headers = { 'Content-Type': 'application/json', Accept: 'application/json' }
  // 内置渠道没有 key，空着也别发这个头 —— 有的网关见到 'Bearer ' 会当成无效凭证
  if (ep.key) headers.Authorization = 'Bearer ' + ep.key

  fetch(ep.url, {
    method: 'POST',
    headers: headers,
    body: body
  }).then(function(res) {
    return res.text().then(function(text) {
      // 非 2xx 的正文一个字都不留：那里面可能带着 key
      cvAiSettle(contactId, jobId, { ok: !!res.ok, status: res.status, text: res.ok ? text : '' })
    })
  })['catch'](function() {
    // 浏览器直连拿不到区分度：跨域被拦和网络不通都是同一个不带状态码的 TypeError
    cvAiSettle(contactId, jobId, { ok: false, status: 0, text: '' })
  })
}

// ===== 这一轮的结账口 =====
// 超时、页内直发、SW 的信、过期清扫全走这里。jobId 对不上就说明这一轮早结过账了，
// 迟到的那个一律不算数 —— 不然一轮会落两次库
function cvAiSettle(contactId, jobId, res) {
  var job = cvAiJobs()[contactId]
  if (!job || job.jobId !== jobId) return

  cvAiJobDel(contactId)
  delete _cvAiLive[jobId]

  // 扣额度只认真的发出去并回了 2xx 的那一轮：超时、断网、判死一律不扣
  if (job.builtin && res.ok) apiQuotaUse()

  if (typeof res.err === 'string') { cvAiLand(contactId, res.err, null); return }
  cvAiHandle(contactId, res)
}

// 两条通路共用的解析出口：{ ok, status, text } → 一句提示，或者一份计划
function cvAiHandle(contactId, res) {
  if (!res.ok) {
    // 正文里的错误信息不往界面上抄 —— 那里面可能带着 key
    var err = res.status ? AI_HTTP_FAIL + '（' + res.status + '）' : AI_NET_FAIL
    cvAiLand(contactId, err, null)
    return
  }

  var json = null
  try {
    json = JSON.parse(res.text)
  } catch (e) {
    json = null
  }
  if (!json) { cvAiLand(contactId, AI_BAD_JSON, null); return }

  var text = cvAiContent(json)
  if (!text) { cvAiLand(contactId, AI_BAD_JSON, null); return }

  var data = cvAiJson(text)
  if (!data || Object.prototype.toString.call(data.messages) !== '[object Array]') {
    cvAiLand(contactId, AI_BAD_JSON, null)
    return
  }

  var plan = cvAiPlan(data)
  // 全部被校验丢完 = 整轮失败。绝不塞一条「……」冒充回复：
  // 那等于往聊天记录里掺假数据，下一轮还会把这条假消息读进上下文
  if (!plan.rows.length) { cvAiLand(contactId, AI_ALL_DROPPED, null); return }
  cvAiLand(contactId, null, plan)
}

// ===== 信箱：把上一条命里没落地的那些收回来（§12）=====
// 三个来叫的地方都走这一道：切回前台可能发生在开机装载完成之前，
// 那时候读记账会读到一片空，还会把空的缓成「唯一真相」，正在跑的那些就此丢失
function cvAiWake() {
  storeReady(cvAiDrain)
}

// 落库、判死、弹提示都要读好友表与角色档案。开机这一路谁都还没装载过它们 ——
// 不补这一句的话，捞回来的每一封信、清扫判死的每一条，都会被当成「好友已经没了」静默丢掉
function cvAiPrep() {
  if (_ctAccount) return
  ctLoad()
  ctRefreshChars()
}

// 开机、切回前台、SW 按门铃都来清一次。信取走了才落库，取和删在同一个事务里
function cvAiDrain() {
  if (typeof aiInboxTakeAll !== 'function') { cvAiSweep(); return }

  aiInboxTakeAll(function(rows) {
    cvAiPrep()
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i]
      cvAiSettle(r.contactId, r.jobId, { ok: !!r.ok, status: r.status || 0, text: r.text || '' })
    }
    cvAiSweep()
  })
}

// 页面被回收、SW 被杀、SW 换代，都会留下一条永远等不到回执的记账。
// 不清的话那条会话的魔法棒**永久卡在暗色**。
// 判死了就说没跑完，不自动重发 —— 那一次可能已经打到服务端并计过费，重发就是第二次扣费
function cvAiSweep() {
  cvAiPrep()                     // 定时器那一路可能是本页第一次要落东西，同样得先把好友表读进来

  var jobs = cvAiJobs()
  var now = Date.now()
  var soon = 0

  for (var id in jobs) {
    if (!Object.prototype.hasOwnProperty.call(jobs, id)) continue
    var job = jobs[id]
    // 页内直发那一路的 fetch 跟着上一条命一起没了，重开之后一秒都不用等
    var orphan = !_cvAiLive[job.jobId] && job.via !== 'sw'
    var left = job.at + AI_STALE_MS - now
    if (orphan || left <= 0) { cvAiSettle(id, job.jobId, { err: AI_GONE }); continue }
    if (!soon || left < soon) soon = left
  }

  if (_cvAiSweepTimer !== null) {
    clearTimeout(_cvAiSweepTimer)
    _cvAiSweepTimer = null
  }
  // 还有没到期的就掐着最早那条的点回来看一眼：SW 死透了的话没有任何事件会叫醒我们
  if (soon) _cvAiSweepTimer = setTimeout(cvAiSweep, soon + 200)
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

// ===== 接线（§12）=====
// 开机清一次信箱那一下由 boot.js 的 dismissBoot() 来叫：判死了要弹提示，
// 而启动页盖在提示横幅之上，在它撤掉之前弹等于没弹

// SW 按门铃。它只说「有信了」，正文一律自己去信箱取
if (navigator.serviceWorker) {
  navigator.serviceWorker.addEventListener('message', function(e) {
    if (e.data && e.data.type === 'ai-done') cvAiWake()
  })
}

// 被冻结过的页面收不到门铃，回到前台补一次
document.addEventListener('visibilitychange', function() {
  if (document.visibilityState === 'visible') cvAiWake()
})
