// ===== 语音条真播：合成、缓存、下载 =====
// 详情参考 PROMPT/39_语音条真播.md，上游是 PROMPT/38_角色语音克隆页.md §8
//
// 本文件只管三件事：**把一条语音条的文字换成 mp3、把它存住、把它交出去**。
// 什么时候该合成、合成完界面怎么变，全在 chat-room.js —— 那边才知道人在看哪条会话。
//
// 密钥与模型读全局 voice.config（设置页），音色与合成参数读 chat.voice.cast（语音克隆页）。
// 两页的耦合只有这一处，见《38》§1。
//
// 依赖：store.js、home.js（showToast）、
//       setting-api.js（VOICE_KEY_CONFIG / voiceNormalizeConfig / voiceEndpoint / VOICE_EL_BASE）、
//       chat-set-voice.js（csvCast）、setting-data-io.js（dsioSave）、
//       chat-main.js（ctFindContact / ctFace）、chat-room.js（cvVoiceMark）

var CVT_BLOB_PREFIX = 'voice.'     // blob 仓库全应用共用，键要自己带前缀
var CVT_INDEX_KEY = 'chat.voice.audio'
var CVT_MAX = 20                   // 全局只留最近这么多条，跨会话一起算
var CVT_MEM_MAX = 6                // 内存里留几条 data URL，见下面 cvtMem* 那一段
var CVT_TIMEOUT = 30000
var CVT_TEXT_MAX = 800             // 单条上限。超了直接判失败，**不截断** —— 截了就是听到的与写着的对不上

// 音频格式（《38》§5）。MiniMax 按那份文档；ElevenLabs 官方没有 32000 Hz 这一档
// （枚举只有 22050 / 24000 / 44100），只能单独取 44100/128，不是随手改的
var CVT_MM_RATE = 32000
var CVT_MM_BITRATE = 128000
var CVT_EL_FORMAT = 'mp3_44100_128'

var CVT_NO_KEY_MM = '先去设置里填好 MiniMax 的密钥'
var CVT_NO_KEY_EL = '先去设置里填好 ElevenLabs 的密钥'
var CVT_BAD_KEY = '密钥无效，去语音配置设置里检查'
var CVT_BAD_VOICE = '音色 ID 不存在或无权使用，去语音克隆页检查'
var CVT_NO_MONEY = '语音服务余额不足'
var CVT_BUSY = '语音请求太频繁，等一会儿再试'
var CVT_NET = '语音生成失败，网络没连上'
var CVT_FAIL = '语音生成失败'
var CVT_EMPTY = '语音生成失败，服务端没给音频'
var CVT_LONG = '这条太长了，生成不了语音'
var CVT_SAVE_FAIL = '语音存不下，浏览器不允许本地存储'
var CVT_DL_GONE = '这条语音已经不在缓存里了，点语音条重新生成'
var CVT_DL_AGAIN = '语音已取回，再点一次下载'

function cvtKey(msgId) {
  return CVT_BLOB_PREFIX + msgId
}

// ===== 索引 =====
// 音频本体在 blob 仓库里，但那边没有「按前缀列出来」这种能力，
// 淘汰又得在不读几百 KB 音频的前提下算 —— 所以另存一份轻量索引。
// 数组按加入先后排，最早的在最前面，超额时从头丢
var _cvtIndex = null

function cvtIndex() {
  if (_cvtIndex === null) _cvtIndex = cvtNormalizeIndex(storeGet(CVT_INDEX_KEY, null))
  return _cvtIndex
}

// 存储是用户能随手改的，读回来的一律不能信
function cvtNormalizeIndex(raw) {
  var out = []
  if (Object.prototype.toString.call(raw) !== '[object Array]') return out
  for (var i = 0; i < raw.length; i++) {
    var r = raw[i]
    if (!r || typeof r !== 'object') continue
    if (typeof r.id !== 'string' || !r.id) continue
    out.push({
      id: r.id,
      cid: typeof r.cid === 'string' ? r.cid : '',
      sig: typeof r.sig === 'string' ? r.sig : '',
      at: typeof r.at === 'number' && isFinite(r.at) ? r.at : 0
    })
  }
  return out
}

function cvtFind(msgId) {
  var idx = cvtIndex()
  for (var i = 0; i < idx.length; i++) {
    if (idx[i].id === msgId) return idx[i]
  }
  return null
}

// 这条消息有没有存下来的音频。语音条画不画那颗下载键读的就是它，所以必须是同步的
function cvtReady(msgId) {
  return !!msgId && !!cvtFind(msgId)
}

function cvtSaveIndex(next) {
  if (!storeSet(CVT_INDEX_KEY, next)) return false
  _cvtIndex = next
  return true
}

// ===== 内存缓存 =====
// 下载与播放都要求在**用户点击的同步路径**里拿到音频：异步读一趟 IndexedDB 回来，
// user activation 已经过期，iOS 上 a[download] 会把页面顶掉、audio.play() 会被拒。
// 所以刚生成的、刚读过的都在内存里留一份，常见的那一下点击就不必等 IO
var _cvtMem = {}
var _cvtMemOrder = []

function cvtMemGet(msgId) {
  return Object.prototype.hasOwnProperty.call(_cvtMem, msgId) ? _cvtMem[msgId] : ''
}

function cvtMemPut(msgId, data) {
  if (!Object.prototype.hasOwnProperty.call(_cvtMem, msgId)) _cvtMemOrder.push(msgId)
  _cvtMem[msgId] = data
  while (_cvtMemOrder.length > CVT_MEM_MAX) {
    var gone = _cvtMemOrder.shift()
    if (gone !== msgId) delete _cvtMem[gone]
  }
}

function cvtMemDrop(msgId) {
  if (!Object.prototype.hasOwnProperty.call(_cvtMem, msgId)) return
  delete _cvtMem[msgId]
  for (var i = 0; i < _cvtMemOrder.length; i++) {
    if (_cvtMemOrder[i] === msgId) { _cvtMemOrder.splice(i, 1); return }
  }
}

// ===== 存取 =====
// 取不到一律 done('')：音频没了不该把语音条整个拖垮，调用方回落模拟播放
function cvtGet(msgId, done) {
  if (!msgId) { done(''); return }

  var hit = cvtMemGet(msgId)
  if (hit) { done(hit); return }

  storeBlobGet(cvtKey(msgId), function(rec) {
    var data = rec && typeof rec.data === 'string' ? rec.data : ''
    if (data) cvtMemPut(msgId, data)
    done(data)
  }, function() { done('') })
}

// 先落本体再写索引。索引写不进去就把刚存的本体删掉 ——
// 留着的是一份谁也找不到、也永远轮不到被淘汰的音频，只会一直占配额
function cvtPut(msgId, contactId, sig, data, done) {
  var now = Date.now()

  storeBlobPut(cvtKey(msgId), { data: data, sig: sig, at: now }, function() {
    var idx = cvtIndex()
    var next = []
    for (var i = 0; i < idx.length; i++) {
      if (idx[i].id !== msgId) next.push(idx[i])   // 同一条重新生成：换掉旧的那一项，不占新名额
    }
    next.push({ id: msgId, cid: contactId, sig: sig, at: now })

    var gone = []
    while (next.length > CVT_MAX) gone.push(next.shift())

    if (!cvtSaveIndex(next)) {
      storeBlobDel(cvtKey(msgId))
      done(false)
      return
    }

    // 索引落定了才删被挤掉的那几条：反过来的话索引没写成，音频却已经没了
    for (var k = 0; k < gone.length; k++) {
      storeBlobDel(cvtKey(gone[k].id))
      cvtMemDrop(gone[k].id)
    }

    cvtMemPut(msgId, data)
    done(true)
  }, function() { done(false) })
}

// 消息没了，它那条音频跟着删。与 cvDropAssets() 删照片同一条规矩：
// 不主动删的话它既读不到也清不掉，只是一直占着名额与配额
function cvtDrop(msgId) {
  if (!msgId) return
  var idx = cvtIndex()
  var next = []
  var found = false
  for (var i = 0; i < idx.length; i++) {
    if (idx[i].id === msgId) { found = true; continue }
    next.push(idx[i])
  }
  if (!found) return

  cvtMemDrop(msgId)
  storeBlobDel(cvtKey(msgId))
  cvtSaveIndex(next)               // 删干净是尽力而为，失败不打扰用户
}

// ===== 配置 =====
function cvtCfg() {
  if (typeof voiceNormalizeConfig !== 'function' || typeof VOICE_KEY_CONFIG !== 'string') return null
  return voiceNormalizeConfig(storeGet(VOICE_KEY_CONFIG, null))
}

// 这个角色配了语音没有。返回 null 时调用方一律回落模拟播放，且**不提示** ——
// 没开语音是正常状态，不是错误
function cvtCast(contactId) {
  if (typeof csvCast !== 'function') return null
  return csvCast(contactId)
}

// 密钥没填是「去设置页填一下」，与合成失败不是一回事，必须单独成句（《38》§8.6）
function cvtKeyErr(cfg, provider) {
  if (!cfg) return CVT_FAIL
  if (provider === 'elevenlabs') return cfg.elevenlabs.apiKey ? '' : CVT_NO_KEY_EL
  return cfg.minimax.apiKey ? '' : CVT_NO_KEY_MM
}

// 「这份缓存是按现在的配置生成的吗」。音色、参数、模型任意一项改了指纹就变，
// 下次点播自动重新生成 —— 用户在语音克隆页调完语速回来还听到老声音，会以为设置没生效
function cvtSig(cfg, cast) {
  var p = cast.params
  if (cast.provider === 'elevenlabs') {
    return 'el|' + cfg.elevenlabs.model + '|' + cast.voiceId + '|' +
           p.stability + '|' + p.similarityBoost + '|' + p.style + '|' +
           (p.speakerBoost ? 1 : 0) + '|' + p.speed
  }
  return 'mm|' + cfg.minimax.model + '|' + cfg.minimax.endpointId + '|' + cast.voiceId + '|' +
         p.speed + '|' + p.vol + '|' + p.pitch + '|' + p.emotion + '|' + p.language
}

// ===== 唯一入口 =====
// done(err, data)：err 是能直接弹给用户的一句话。
// **两者可以都是空** —— 那是「这个角色没开语音」，调用方回落模拟播放，什么都不必说
//
// 正在跑的那些，msgId → [回调]。自动那一路已经把这条发出去了，人又点了同一条语音条 ——
// 不认这张表的话会发第二次请求，也就是第二次扣费
var _cvtLive = {}

function cvtLive(msgId) {
  return Object.prototype.hasOwnProperty.call(_cvtLive, msgId)
}

function cvtRun(contactId, msgId, text, done) {
  if (cvtLive(msgId)) { _cvtLive[msgId].push(done); return }

  var cast = cvtCast(contactId)
  if (!cast) { done('', ''); return }

  var cfg = cvtCfg()
  var err = cvtKeyErr(cfg, cast.provider)
  if (err) { done(err, ''); return }

  var sig = cvtSig(cfg, cast)
  var hit = cvtFind(msgId)

  // 指纹对不上就当没有缓存：配置改过了，那份音频已经不是现在这个角色的声音
  if (hit && hit.sig === sig) {
    cvtGet(msgId, function(data) {
      if (data) { done('', data); return }
      cvtStart(contactId, msgId, text, cfg, cast, sig, done)   // 索引在、本体没了，重来一次
    })
    return
  }
  cvtStart(contactId, msgId, text, cfg, cast, sig, done)
}

// 真发请求的那一段都从这里进，进出各挂一次 _cvtLive
function cvtStart(contactId, msgId, text, cfg, cast, sig, done) {
  _cvtLive[msgId] = [done]

  cvtMake(contactId, msgId, text, cfg, cast, sig, function(err, data) {
    var waiting = _cvtLive[msgId] || [done]
    delete _cvtLive[msgId]
    for (var i = 0; i < waiting.length; i++) waiting[i](err, data)
  })
}

function cvtMake(contactId, msgId, text, cfg, cast, sig, done) {
  var t = String(text == null ? '' : text).trim()
  if (!t) { done(CVT_FAIL, ''); return }
  if (t.length > CVT_TEXT_MAX) { done(CVT_LONG, ''); return }

  cvtSynth(cfg, cast, t, function(err, data) {
    if (!data) { done(err || CVT_FAIL, ''); return }
    cvtPut(msgId, contactId, sig, data, function(ok) {
      // 存不下也把音频交出去：这一次已经付过费了，起码让人听见。
      // 内存里那份还在，下载也走得通，只是刷新之后就没了
      if (!ok) { showToast(CVT_SAVE_FAIL); cvtMemPut(msgId, data) }
      done('', data)
    })
  })
}

function cvtSynth(cfg, cast, text, done) {
  if (cast.provider === 'elevenlabs') cvtElevenlabs(cfg, cast, text, done)
  else cvtMinimax(cfg, cast, text, done)
}

// ===== MiniMax =====
// POST {baseUrl}/v1/t2a_v2，同步接口，音频在 data.audio 里，是一串 **hex**，不是 base64。
// GroupId：官方当前文档只把 Bearer 列为必填，没要求它。填了就带上，没填就不带 ——
// 《38》§6 待核对第 2 条，真伪要等有账号的人跑一次才知道
function cvtMinimax(cfg, cast, text, done) {
  var ep = typeof voiceEndpoint === 'function' ? voiceEndpoint(cfg.minimax.endpointId) : null
  if (!ep) { done(CVT_FAIL, ''); return }

  var url = ep.baseUrl + '/v1/t2a_v2'
  if (cfg.minimax.groupId) url += '?GroupId=' + encodeURIComponent(cfg.minimax.groupId)

  var p = cast.params
  var setting = { voice_id: cast.voiceId, speed: p.speed, vol: p.vol, pitch: p.pitch }
  // 留空的可选项整条不进请求体，不补一个自己猜的默认值（《38》§2.4）
  if (p.emotion) setting.emotion = p.emotion

  var body = {
    model: cfg.minimax.model,
    text: text,
    stream: false,
    voice_setting: setting,
    audio_setting: {
      sample_rate: CVT_MM_RATE,
      bitrate: CVT_MM_BITRATE,
      format: 'mp3',
      channel: 1
    }
  }
  if (p.language) body.language_boost = p.language

  cvtFetch(url, {
    Authorization: 'Bearer ' + cfg.minimax.apiKey,
    'Content-Type': 'application/json',
    Accept: 'application/json'
  }, JSON.stringify(body), 'text', function(res) {
    if (!res.ok) { done(cvtHttpErr(res.status), ''); return }

    var json = null
    try {
      json = JSON.parse(res.text)
    } catch (e) {
      json = null
    }
    if (!json) { done(CVT_FAIL, ''); return }

    // HTTP 200 也可能是失败：MiniMax 把错误码放在 base_resp 里
    var code = json.base_resp && typeof json.base_resp.status_code === 'number'
      ? json.base_resp.status_code : 0
    if (code) { done(cvtMmErr(code), ''); return }

    var hex = json.data && typeof json.data.audio === 'string' ? json.data.audio : ''
    if (!hex) { done(CVT_EMPTY, ''); return }

    var b64 = cvtHexToBase64(hex)
    if (!b64) { done(CVT_EMPTY, ''); return }
    done('', 'data:audio/mpeg;base64,' + b64)
  })
}

// 官方错误码。认不出的挂上号码原样报出去 —— 报错要能查，但正文一个字都不抄，
// 那里面可能带着 key（与 chat-ai.js 同一条规矩）
function cvtMmErr(code) {
  if (code === 1004 || code === 1001) return CVT_BAD_KEY
  if (code === 1008) return CVT_NO_MONEY
  if (code === 1002 || code === 1039) return CVT_BUSY
  // 2013 是「参数非法」，手填的 voice_id 打错时走的就是这一条
  if (code === 2013 || code === 2039) return CVT_BAD_VOICE
  return CVT_FAIL + '（' + code + '）'
}

// ===== ElevenLabs =====
// POST /v1/text-to-speech/{voice_id}，回来的就是 audio/mpeg 二进制本体，不是 JSON
function cvtElevenlabs(cfg, cast, text, done) {
  var url = VOICE_EL_BASE + '/v1/text-to-speech/' + encodeURIComponent(cast.voiceId) +
            '?output_format=' + CVT_EL_FORMAT

  var p = cast.params
  var body = {
    text: text,
    model_id: cfg.elevenlabs.model,
    voice_settings: {
      stability: p.stability,
      similarity_boost: p.similarityBoost,
      style: p.style,
      use_speaker_boost: p.speakerBoost === true,
      speed: p.speed
    }
  }

  cvtFetch(url, {
    'xi-api-key': cfg.elevenlabs.apiKey,
    'Content-Type': 'application/json',
    Accept: 'audio/mpeg'
  }, JSON.stringify(body), 'blob', function(res) {
    if (!res.ok) { done(cvtHttpErr(res.status), ''); return }
    if (!res.blob || !res.blob.size) { done(CVT_EMPTY, ''); return }

    var reader = new FileReader()
    reader.onload = function() {
      var data = String(reader.result)
      if (data.indexOf('data:') !== 0) { done(CVT_EMPTY, ''); return }
      done('', data)
    }
    reader.onerror = function() { done(CVT_EMPTY, '') }
    try {
      reader.readAsDataURL(res.blob)
    } catch (e) {
      done(CVT_EMPTY, '')
    }
  })
}

// 两家共用。404 在 ElevenLabs 是「没有这个音色」，在 MiniMax 是地址不对，
// 但 MiniMax 的地址是内置的、不可能填错，所以这一条归给音色是安全的
function cvtHttpErr(status) {
  if (!status) return CVT_NET
  if (status === 401 || status === 403) return CVT_BAD_KEY
  if (status === 404 || status === 422) return CVT_BAD_VOICE
  if (status === 429) return CVT_BUSY
  return CVT_FAIL + '（' + status + '）'
}

// fetch 自己没有超时，地址不通时语音条会一直转 —— 与 chat-ai.js 同一套：
// 计时器与真结果抢同一个出口，先到的算数
function cvtFetch(url, headers, body, kind, done) {
  var settled = false
  function finish(res) {
    if (settled) return
    settled = true
    done(res)
  }

  setTimeout(function() { finish({ ok: false, status: 0 }) }, CVT_TIMEOUT)

  fetch(url, { method: 'POST', headers: headers, body: body }).then(function(r) {
    if (!r.ok) { finish({ ok: false, status: r.status }); return }
    if (kind === 'blob') {
      r.blob().then(function(b) { finish({ ok: true, status: r.status, blob: b }) },
                    function() { finish({ ok: false, status: r.status }) })
      return
    }
    r.text().then(function(t) { finish({ ok: true, status: r.status, text: t }) },
                  function() { finish({ ok: false, status: r.status }) })
  })['catch'](function() {
    // 浏览器直连拿不到区分度：跨域被拦与网络不通都是同一个不带状态码的 TypeError
    finish({ ok: false, status: 0 })
  })
}

// ===== 编码 =====
// hex → base64。一次 fromCharCode.apply 塞进几十万个参数会爆栈，按段拼
function cvtHexToBase64(hex) {
  var s = String(hex).replace(/[^0-9a-fA-F]/g, '')
  if (!s || s.length % 2) return ''

  var parts = []
  var chunk = []
  for (var i = 0; i + 1 < s.length; i += 2) {
    chunk.push(parseInt(s.substr(i, 2), 16))
    if (chunk.length === 8192) {
      parts.push(String.fromCharCode.apply(null, chunk))
      chunk = []
    }
  }
  if (chunk.length) parts.push(String.fromCharCode.apply(null, chunk))

  try {
    return btoa(parts.join(''))
  } catch (e) {
    return ''
  }
}

// 播放这一下要的地址。**不能直接把 data URL 喂给 <audio>** ——
// _headers 那份 CSP 的 media-src 是 'self' blob: https:，data: 不在里面，浏览器直接拦下，
// 表现是「音频解不开」，很难看出是策略挡的。存的那一份仍是 data URL：
// 它要能进 IndexedDB 长期躺着，blob: 地址活不过一次刷新。
// 用完由 cvStopPlay() 撤掉，不撤就是一直挂着的内存
function cvtPlayUrl(data) {
  var blob = cvtDataToBlob(data)
  if (!blob || !window.URL || !URL.createObjectURL) return ''
  return URL.createObjectURL(blob)
}

function cvtDataToBlob(data) {
  var comma = data.indexOf(',')
  if (comma === -1) return null
  var bin
  try {
    bin = atob(data.slice(comma + 1))
  } catch (e) {
    return null
  }
  var bytes = new Uint8Array(bin.length)
  for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  try {
    return new Blob([bytes], { type: 'audio/mpeg' })
  } catch (e2) {
    return null
  }
}

// 退出 Chat 回主屏时由 home.js 的 appUnloadNow() 叫（《39》§5.3）。
// 摘 DOM 那一路只认得出节点，认不出这份音频缓存 —— 它装的是一条条 mp3 的 data URL，
// 全站最大的一块常驻内存，不在这里清就等于没卸。
// 记账（_cvtIndex）与正在跑的那几条（_cvtLive / _cvtQueue）不动：
// 那是「哪条消息有语音」的真相与还没落地的活，跟着退出一起丢才是真的丢东西
function chatUnloadClean() {
  _cvtMem = {}
  _cvtMemOrder = []
}

// ===== 自动合成 =====
// 一轮回复落库之后由 chat-room.js 叫。**串行**：一轮里三条语音同时打过去，
// 服务商那边先给你一个 429，三条一起失败
var _cvtQueue = []
var _cvtBusy = false

function cvtAuto(contactId, rows) {
  if (!cvtCast(contactId)) return                 // 这个角色没开语音，一条都不发

  for (var i = 0; i < rows.length; i++) {
    var m = rows[i]
    // 只给对方的语音条合成：音色是这个角色的，自己发的语音条继续走模拟播放
    if (!m || m.kind !== 'voice' || m.me) continue
    if (cvtQueued(m.id)) continue
    _cvtQueue.push({ cid: contactId, id: m.id, text: m.text })
  }
  cvtPump()
}

function cvtQueued(msgId) {
  if (cvtLive(msgId)) return true
  for (var i = 0; i < _cvtQueue.length; i++) {
    if (_cvtQueue[i].id === msgId) return true
  }
  return false
}

function cvtPump() {
  if (_cvtBusy || !_cvtQueue.length) return

  var job = _cvtQueue.shift()
  _cvtBusy = true
  cvVoiceMark(job.id, 'gen')

  cvtRun(job.cid, job.id, job.text, function(err, data) {
    _cvtBusy = false
    cvVoiceMark(job.id, data ? 'ready' : 'idle')
    // 自动那一路失败**不弹提示**：人可能正在别的页面，一句没头没尾的「语音生成失败」
    // 只会让人不知道该做什么。点那条语音条时会再试一次，那时候才报得清楚
    cvtPump()
  })
}

// ===== 预热 =====
// 列表画完把看得见的那几条音频先读进内存：点下去那一刻才读 IndexedDB 的话，
// 回来时 user activation 已经过期，iOS 上播不出来也存不下去
function cvtWarm(list) {
  var n = 0
  for (var i = list.length - 1; i >= 0 && n < CVT_MEM_MAX; i--) {
    var m = list[i]
    if (!m || m.kind !== 'voice' || m.me) continue
    if (!cvtReady(m.id) || cvtMemGet(m.id)) continue
    n++
    cvtGet(m.id, function() {})   // 读进来就进了内存缓存，结果本身不用管
  }
}

// ===== 下载 =====
// ⚠️ dsioSave() 必须在用户点击的**同步路径**里调，见 setting-data-io.js 那句注释。
// 内存里有就直接存；没有就先读一趟，读完这一下的 activation 已经过期 ——
// 桌面与安卓的 a[download] 不吃这一套，照存；iOS 只能请用户再点一次，那时候是同步路径
function cvtDownload(msgId, contactId) {
  var hit = cvtMemGet(msgId)
  if (hit) { cvtSaveNow(hit, contactId); return }

  cvtGet(msgId, function(data) {
    if (!data) { showToast(CVT_DL_GONE); return }
    if (typeof dsioIsIOS === 'function' && dsioIsIOS()) { showToast(CVT_DL_AGAIN); return }
    cvtSaveNow(data, contactId)
  })
}

function cvtSaveNow(data, contactId) {
  var blob = cvtDataToBlob(data)
  if (!blob || typeof dsioSave !== 'function') { showToast(CVT_FAIL); return }

  dsioSave(blob, cvtFileName(contactId), function(msg) {
    if (msg) showToast(msg)
  }, function(msg) {
    showToast(msg)
  }, '语音')
}

// 角色名里可能有斜杠、冒号这类文件系统不收的字符，逐个换成短横（与 pxFileName() 同规矩）。
// 同一天的多条会重名，交给系统自己加 (1) —— 名字里再塞时分秒就不是用户要的那个格式了
function cvtFileName(contactId) {
  var c = typeof ctFindContact === 'function' ? ctFindContact(contactId) : null
  var name = c ? ctFace(c).name : '角色'
  name = name.replace(/[\\/:*?"<>|]+/g, '-').slice(0, 40)

  var d = new Date()
  function p(n) { return n < 10 ? '0' + n : String(n) }
  return name + '_曲曲_' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '.mp3'
}
