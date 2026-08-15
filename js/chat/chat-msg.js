// ===== 聊天消息：数据层 =====
// 从 chat-room.js 抽出来的，设计与理由仍见 PROMPT/21_聊天会话页.md，
// 拆分的理由见 PROMPT/39_按需加载与开机准备.md §6.1。
//
// 判据只有一条：**这一份一行 DOM 都不碰**。归一化、读写、时间换算全在这里，
// 会话页那两千九百行纯 UI 留在 chat-room.js。
//
// 拆开是为了「点 Chat 只加载主页面」：聊天主页面的会话行要摘要与时间
//（cvLast / cvSummary），删好友要 cvDropMessages，注销要 cvClearAll ——
// 这四个原本都在会话页那个文件里，不拆就等于点一下 Chat 把会话页整个拖进来。
//
// 本文件进 chat-core 包，chat-room.js 在 chat-view 包，后者一定排在前者之后。

var CV_MSG_KEY = 'chat.messages'

// 一组最多跨这么久：拿本组第一条的时刻当锚，超出就另起一组。
// 拿相邻两条的间隔当口径的话，一直隔九分钟发能把一组拖到无限长
var CV_GROUP_MS = 10 * 60 * 1000

var CV_Q_MAX = 60                          // 引用预览截断长度，超出接省略号

// 转账金额一律以「分」的整数存与算，只有显示那一步才换成两位小数 ——
// 存元的小数会在归一化与比较上引出浮点误差
var CV_PAY_MAX = 2000000                   // 单笔上限，分
// 一笔转账的三种状态，存在 st 里。收下与退回都是终态，之后这条只能点开看
var CV_PAY_ST = { wait: 1, got: 1, back: 1 }
var CV_PAY_SIGN = '¥'

// 会话行摘要里各类消息的占位。语音与照片只显示占位 —— 那两种消息在页面上
// 本来就是听的 / 看的，把内容摊在列表上会露馅；
// 转账反过来要带上金额，那是它最该被一眼看到的东西
var CV_VOICE_SUM = '[语音]'
var CV_PAY_SUM = '[转账]'
var CV_LOC_SUM = '[位置]'
var CV_LINK_SUM = '[链接]'
var CV_PHOTO_SUM = '[照片]'
var CV_RC_SUM = '[消息已撤回]'             // 会话行摘要与引用预览共用这一句

// 译文标记（《28》§0.4）：认标记不认括号，中文正文里正常用的全角括号一律不动
var CV_TR_RE = /[（(]\s*译\s*[：:]\s*([^（）()]*)[）)]/g

var _cvAll = null                // 全部会话，null 表示还没从存储里读过；读过之后它就是唯一真相
var _cvSeq = 0
var _cvId = ''                   // 当前会话的好友 id。会话页打开时由它写，删 / 找都按它来
var _cvQuote = null              // 正在引用的那条的快照：{ id, me, text }，发出去就清空

// ===== 数据归一化 =====
// 只认这五个特例，其余（含没有这个字段的旧数据）一律当文字
function cvKind(k) {
  return k === 'voice' || k === 'transfer' || k === 'location' ||
         k === 'link' || k === 'photo' ? k : 'text'
}

// 存下来的金额换成合法的「分」。非法一律 0，调用方拿它当「这条转账不成立」
function cvPayCents(v) {
  if (typeof v !== 'number' || !isFinite(v)) return 0
  var n = Math.round(v)
  return n > 0 && n <= CV_PAY_MAX ? n : 0
}

// 存下来的转账状态。认不出的一律回到待收款；
// 只有布尔 got 的旧数据也走这里折成三态，不必迁移存储
function cvPaySt(src) {
  if (CV_PAY_ST[src.st] === 1) return src.st
  return src.got === true ? 'got' : 'wait'
}

// 存下来的图片像素尺寸。认不出一律 0，调用方拿它当「这张图不知道多大」
function cvPhotoSide(v) {
  if (typeof v !== 'number' || !isFinite(v) || v <= 0) return 0
  return Math.round(v)
}

// 存下来的引用快照。id 与预览缺哪一件都拼不出那一块，整份丢掉当没引用过 ——
// 丢的只是一块引用，这条消息本身照常显示
function cvNormalizeQuote(raw) {
  if (!raw || typeof raw !== 'object') return null
  var id = typeof raw.id === 'string' ? raw.id : ''
  var text = typeof raw.text === 'string' ? raw.text : ''
  if (!id || !text) return null
  return { id: id, me: raw.me === true, text: text.slice(0, CV_Q_MAX) }
}

// 存储是用户可以随手改的，读回来的一律不能信
function cvNormalizeMsg(raw) {
  var src = raw && typeof raw === 'object' ? raw : {}
  var text = typeof src.text === 'string' ? src.text : ''
  var kind = cvKind(src.kind)
  // 转账认金额、照片认图、其余认文字：各自缺了那一件，这条消息在页面上就没有意义
  // （转账的 text 是选填的留言、照片的 text 是选填的描述，空着照样是一条完整的消息）
  var amt = kind === 'transfer' ? cvPayCents(src.amt) : 0
  // 老的「文字照片」没有图、只有描述，那批也算数 —— 不能因为改了实现就把用户的历史消息判废
  var pic = kind === 'photo' && typeof src.src === 'string' ? src.src : ''
  if (kind === 'transfer' && !amt) return null
  if (kind === 'photo' && !pic && !text) return null
  if (kind !== 'transfer' && kind !== 'photo' && !text) return null

  // 链接还要多认一件地址：站名与地址缺了哪一个，这张卡都画不出来
  var url = kind === 'link' && typeof src.url === 'string' ? src.url.trim() : ''
  if (kind === 'link' && !url) return null

  _cvSeq++
  var m = {
    id: typeof src.id === 'string' && src.id ? src.id : 'm' + _cvSeq,
    me: src.me === true,
    kind: kind,
    text: text,
    at: typeof src.at === 'number' && isFinite(src.at) ? src.at : 0
  }
  if (kind === 'transfer') {
    m.amt = amt
    m.st = cvPaySt(src)
  }
  // 详细地址是选填的，缺了照样是一张完整的卡，所以不参与上面那道丢弃判定
  if (kind === 'location') m.addr = typeof src.addr === 'string' ? src.addr : ''
  // 正文同样是选填的，理由与上面那条一样
  if (kind === 'link') {
    m.url = url
    m.desc = typeof src.desc === 'string' ? src.desc : ''
  }
  // 图不在这里，src 只是它在资产仓库里的编号。w/h 认不出就当 0，气泡退回 1:1 占位
  if (kind === 'photo') {
    m.src = pic
    m.w = cvPhotoSide(src.w)
    m.h = cvPhotoSide(src.h)
  }
  // 撤回同样是五种消息都可能有的，所以这一件也不跟着 kind 走。
  // 认不出撤回时刻就退回发送时刻 —— 缺它只影响详情里那一行小字，不该把整条消息丢掉
  if (src.rc === true) {
    m.rc = true
    m.rcAt = typeof src.rcAt === 'number' && isFinite(src.rcAt) ? src.rcAt : m.at
  }
  // 四种消息都可能是回复出来的，所以这一件不跟着 kind 走
  var q = cvNormalizeQuote(src.q)
  if (q) m.q = q
  return m
}

function cvNormalizeAll(raw) {
  var out = {}
  if (!raw || typeof raw !== 'object') return out
  for (var id in raw) {
    if (!Object.prototype.hasOwnProperty.call(raw, id)) continue
    var list = raw[id]
    if (Object.prototype.toString.call(list) !== '[object Array]') continue
    var rows = []
    for (var i = 0; i < list.length; i++) {
      var m = cvNormalizeMsg(list[i])
      if (m) rows.push(m)
    }
    out[id] = rows
  }
  return out
}

// ===== 读写 =====
function cvAll() {
  if (_cvAll === null) _cvAll = cvNormalizeAll(storeGet(CV_MSG_KEY, null))
  return _cvAll
}

function cvSave() {
  return storeSet(CV_MSG_KEY, cvAll())
}

function cvList(id) {
  var all = cvAll()
  return Object.prototype.hasOwnProperty.call(all, id) ? all[id] : []
}

// 聊天主页面的会话行用它取摘要与时间。没有消息时返回 null
function cvLast(id) {
  var list = cvList(id)
  return list.length ? list[list.length - 1] : null
}

// 会话行的摘要文案
function cvSummary(m) {
  // 撤回压在最前面：列表行与引用块都不该再摊出被收起来的那句话，
  // 想看原文只有点开那条提示这一条路
  if (m.rc) return CV_RC_SUM
  if (m.kind === 'voice') return CV_VOICE_SUM
  if (m.kind === 'transfer') return CV_PAY_SUM + ' ' + CV_PAY_SIGN + cvPayText(m.amt)
  if (m.kind === 'location') return CV_LOC_SUM + ' ' + m.text
  if (m.kind === 'link') return CV_LINK_SUM + ' ' + m.text
  if (m.kind === 'photo') return CV_PHOTO_SUM
  // 摘要与引用预览不带译文（§17）：这两处本来就短还要截断
  return cvTransStrip(m.text)
}

// 「分」换成带千分位的两位小数。会话行摘要与转账卡共用这一份
function cvPayText(cents) {
  var s = (cents / 100).toFixed(2)
  var dot = s.indexOf('.')
  return s.slice(0, dot).replace(/\B(?=(\d{3})+$)/g, ',') + s.slice(dot)
}

// 把译文标记连同括号一起摘掉，只留正文
function cvTransStrip(text) {
  return text.replace(CV_TR_RE, '')
}

// 好友没了，会话跟着走 —— 留着只会变成永远读不到的垃圾
function cvDropMessages(id) {
  var all = cvAll()
  if (!Object.prototype.hasOwnProperty.call(all, id)) return
  var gone = all[id]
  delete all[id]
  if (cvSave()) cvDropAssets(gone)
}

function cvClearAll() {
  var all = cvAll()
  for (var id in all) {
    if (Object.prototype.hasOwnProperty.call(all, id)) cvDropAssets(all[id])
  }
  _cvAll = {}
  storeRemove(CV_MSG_KEY)
}

// 消息没了，它那张图跟着删。图在 blob 仓库里，不在消息这份 kv 数据里 ——
// 不主动删的话它既不会被读到、也不会被清掉，只是一直占着配额。
// **一定要等消息那边落盘成功再调**：先删图后落盘失败的话，剩下的是一条指向空处的照片
function cvDropAssets(list) {
  if (!list) return
  for (var i = 0; i < list.length; i++) {
    if (list[i].kind === 'photo' && list[i].src) assetDel(list[i].src)
    // 语音那条真播的 mp3 同理（《38》§8.7）：不删就是一份谁也读不到、
    // 还占着那 20 个名额之一的音频。cvtDrop 在 chat-view 包里，没进会话页时不存在
    if (list[i].kind === 'voice' && typeof cvtDrop === 'function') cvtDrop(list[i].id)
  }
}

// 落盘失败保持内存干净并弹提示，绝不假装发送成功。
// ex 是各类消息自己那几个字段：转账要 amt「分」，位置要 addr，链接要 url 与 desc。
// 走对象不走位置参数 —— 只用得上其中一件的调用方不必再拿 0 去占前面的空位
function cvPush(id, me, text, kind, ex) {
  var all = cvAll()
  var had = Object.prototype.hasOwnProperty.call(all, id)
  var before = had ? all[id] : null
  var more = ex || {}

  _cvSeq++
  var row = {
    id: 'm' + Date.now() + '-' + _cvSeq,
    me: me,
    kind: cvKind(kind),
    text: text,
    at: Date.now()
  }
  if (row.kind === 'transfer') {
    row.amt = more.amt
    row.st = 'wait'                          // 刚发出去的转账一定是待收款
  }
  if (row.kind === 'location') row.addr = more.addr || ''
  if (row.kind === 'link') {
    row.url = more.url
    row.desc = more.desc || ''
  }
  // 图已经先落进资产仓库了，这里存的是它的编号与尺寸
  if (row.kind === 'photo') {
    row.src = more.src || ''
    row.w = more.w || 0
    row.h = more.h || 0
  }
  // 引用在这一处统一挂上：底栏挂着引用条时发出去的**任何一种**消息都是回复，
  // 五个发送口不必各自记得带上它
  if (_cvQuote) row.q = _cvQuote
  all[id] = (before || []).concat([row])

  if (cvSave()) {
    // 引用条是会话页那边的东西，没打开会话页时它不存在
    if (typeof cvSetQuote === 'function') cvSetQuote(null)
    else _cvQuote = null
    return true
  }

  if (had) all[id] = before
  else delete all[id]
  return false
}

// 按 id 从当前会话里删掉若干条，ids 是 { id: true }。
// 返回真正删掉的条数；落盘失败返回 -1 并把内存还原，绝不假装删掉了
function cvRemove(ids) {
  var all = cvAll()
  if (!Object.prototype.hasOwnProperty.call(all, _cvId)) return 0

  var before = all[_cvId]
  var kept = []
  var dropped = []
  for (var i = 0; i < before.length; i++) {
    if (ids[before[i].id] !== true) kept.push(before[i])
    else dropped.push(before[i])
  }

  var gone = dropped.length
  if (!gone) return 0

  all[_cvId] = kept
  if (cvSave()) {
    cvDropAssets(dropped)
    return gone
  }

  all[_cvId] = before
  return -1
}

function cvFind(id) {
  var list = cvList(_cvId)
  for (var i = 0; i < list.length; i++) {
    if (list[i].id === id) return list[i]
  }
  return null
}

// ===== 时间 =====
function cvClock(ts) {
  if (!ts) return ''
  var d = new Date(ts)
  return ctPad(d.getHours()) + ':' + ctPad(d.getMinutes())
}

// 同一天的消息算一组，分隔线按它切
function cvDayKey(ts) {
  var d = new Date(ts)
  return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate()
}

// 时刻缺了就当没隔开：算出 NaN 会把每条都判成新组，整份列表全散开
function cvFar(ts, from) {
  if (!isFinite(ts) || !isFinite(from)) return false
  return ts - from > CV_GROUP_MS
}

function cvDayText(ts) {
  var d = new Date(ts)
  var now = new Date()
  if (cvDayKey(ts) === cvDayKey(now.getTime())) return '今天'
  if (cvDayKey(ts) === cvDayKey(now.getTime() - 86400000)) return '昨天'
  return (d.getMonth() + 1) + '月' + d.getDate() + '日'
}
