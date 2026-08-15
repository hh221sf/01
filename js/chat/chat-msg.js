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

// ===== 消息怎么存（《39》§8）=====
// 一条会话一个 doc，**不进开机内存**；另有一份很小的索引留在 kv 里，
// 会话行要的「最后一条 + 条数」全从索引读，一行正文都不碰。
//
// 为什么不能像以前那样一个 kv 键装下所有会话：kv 是开机全量读进内存的，
// 20 个联系人 × 各 1000 条就是 4~6 MB 常驻，哪怕这次根本没点 Chat；
// 更糟的是写 —— 每发一条消息都要把那 4~6 MB 完整深拷贝两次。
var CV_DOC_PREFIX = 'chat.msg.'            // + 好友 id，doc 仓库
var CV_INDEX_KEY = 'chat.msg.index'        // kv：{ 好友id: { n: 条数, last: 最后一条 } }
var CV_VER_KEY = 'chat.msg.v'              // kv：迁移标记
var CV_VER = 2

// 老键。只在迁移与「导入老备份」两处还会读到它，其余地方一律当它不存在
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

var _cvSeq = 0
var _cvId = ''                   // 当前会话的好友 id。会话页打开时由它写，删 / 找都按它来
var _cvQuote = null              // 正在引用的那条的快照：{ id, me, text }，发出去就清空

// **内存里最多一条会话**，而且只在会话页开着的时候。退出会话就置空
var _cvDoc = null                // { id: 好友id, list: [消息…] }
var _cvIndex = null              // 索引的内存镜像，null 表示还没读过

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

// 一条会话那份数组
function cvNormalizeList(raw) {
  var rows = []
  if (Object.prototype.toString.call(raw) !== '[object Array]') return rows
  for (var i = 0; i < raw.length; i++) {
    var m = cvNormalizeMsg(raw[i])
    if (m) rows.push(m)
  }
  return rows
}

// 老结构 { 好友id: [消息…] }。迁移与导入老备份还会用到
function cvNormalizeAll(raw) {
  var out = {}
  if (!raw || typeof raw !== 'object') return out
  for (var id in raw) {
    if (!Object.prototype.hasOwnProperty.call(raw, id)) continue
    if (Object.prototype.toString.call(raw[id]) !== '[object Array]') continue
    out[id] = cvNormalizeList(raw[id])
  }
  return out
}

// ===== 索引 =====
// 会话行要的只有「最后一条 + 条数」，为这两样把上千条正文搬进内存不值得。
// 索引里存的是**整条**最后一条消息，不是预先算好的摘要串 —— cvSummary() 的规则会变
//（撤回、译文、新的消息类型），存字符串就会在库里留下一批按老规则算出来、
// 再也不会被刷新的摘要。存整条则 cvSummary() 照常跑，一行逻辑都不用改。
// 体量：一个联系人一条消息，20 个联系人约 5 KB
function cvIndex() {
  if (_cvIndex === null) _cvIndex = cvNormalizeIndex(storeGet(CV_INDEX_KEY, null))
  return _cvIndex
}

function cvNormalizeIndex(raw) {
  var out = {}
  if (!raw || typeof raw !== 'object') return out
  for (var id in raw) {
    if (!Object.prototype.hasOwnProperty.call(raw, id)) continue
    var rec = raw[id]
    if (!rec || typeof rec !== 'object') continue
    var n = typeof rec.n === 'number' && isFinite(rec.n) && rec.n > 0 ? Math.round(rec.n) : 0
    var last = rec.last ? cvNormalizeMsg(rec.last) : null
    if (!n || !last) continue          // 两样缺一件这条索引就没有意义
    out[id] = { n: n, last: last }
  }
  return out
}

// 一条会话写完之后同步索引。空了就把这一项整个删掉，不留空壳
function cvIndexApply(id, list) {
  var idx = cvIndex()
  if (!list || !list.length) delete idx[id]
  else idx[id] = { n: list.length, last: list[list.length - 1] }
}

function cvIndexSave() {
  return storeSet(CV_INDEX_KEY, cvIndex())
}

function cvDocKey(id) {
  return CV_DOC_PREFIX + id
}

// ===== 读写 =====
// **一次异步，之后同步**：进会话时把这一条读进 _cvDoc，之后 cvList() 照旧是同步的。
// 不这么做的话渲染、多选、引用、魔法棒、拼提示词全要改成异步，等于把会话页推倒重写。

// 这条会话的消息现在读得到吗
function cvLoaded(id) {
  return !!_cvDoc && _cvDoc.id === id
}

function cvList(id) {
  if (cvLoaded(id)) return _cvDoc.list
  // 属于调用顺序写错了，必须报出来 —— 与 storeGet 未就绪时同一个风格。
  // 静默返回空数组的后果是「会话看着是空的」，然后一发消息就把空的写回去
  console.error('cvList: 「' + id + '」还没装载就读，先走 cvLoadDoc()')
  return []
}

// 进会话前把这一条读进内存。done(ok)；ok 为假表示读盘失败，**这时绝不能开页面** ——
// 当空的开进去，用户一发消息就会把空的写回去，那才是真的丢数据
function cvLoadDoc(id, done) {
  if (cvLoaded(id)) { done(true); return }
  storeDocGet(cvDocKey(id), function(raw) {
    _cvDoc = { id: id, list: cvNormalizeList(raw) }
    done(true)
  }, function() {
    done(false)
  })
}

// 退出会话时调。内存里最多一条会话，靠的就是这一句
function cvDropDoc() {
  _cvDoc = null
}

// 读一条会话但**不接管 _cvDoc**：预设页的预览要看某个角色的最近对话，
// 而那条会话多半没开着。读完交给回调，这边不留引用
function cvReadDoc(id, done) {
  if (cvLoaded(id)) { done(_cvDoc.list); return }
  storeDocGet(cvDocKey(id), function(raw) { done(cvNormalizeList(raw)) }, function() { done([]) })
}

// 把当前这条会话落库：正文写 doc、索引写 kv。
// 两件事在 store.js 里合成同一个事务，不会出现「索引说 101 条、正文只有 100 条」
function cvSave() {
  if (!_cvDoc) return false
  if (!storeDocSet(cvDocKey(_cvDoc.id), _cvDoc.list)) return false
  cvIndexApply(_cvDoc.id, _cvDoc.list)
  return cvIndexSave()
}

// 聊天主页面的会话行用它取摘要与时间。**读索引，一行正文都不碰**
function cvLast(id) {
  var rec = cvIndex()[id]
  return rec ? rec.last : null
}

function cvCount(id) {
  var rec = cvIndex()[id]
  return rec ? rec.n : 0
}

// 改一条**可能不是当前开着**的会话：读出来交给 fn 改，改完落库。
// 魔法棒那一路会用到 —— 信箱唤醒时落的那一轮可能属于别的会话。
// fn(list) 返回新数组；返回 null 表示放弃这一次。done(ok)
function cvEditDoc(id, fn, done) {
  function apply(list) {
    var next = fn(list)
    if (!next) { if (done) done(false); return }

    if (cvLoaded(id)) {
      _cvDoc.list = next
      if (done) done(cvSave())
      return
    }
    // 不是当前这条：写完就丢，不留在内存里
    var ok = storeDocSet(cvDocKey(id), next)
    cvIndexApply(id, next)
    if (done) done(ok && cvIndexSave())
  }

  if (cvLoaded(id)) { apply(_cvDoc.list); return }
  storeDocGet(cvDocKey(id), function(raw) { apply(cvNormalizeList(raw)) },
              function() { if (done) done(false) })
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

// 好友没了，会话跟着走 —— 留着只会变成永远读不到的垃圾。
// 正文要先读出来才知道该删哪些图与音频，所以这一件成了异步的。
// 删好友本来就是「确认弹窗 → 落盘」的流程，多这一步读盘不影响手感
function cvDropMessages(id, done) {
  cvReadDoc(id, function(list) {
    if (cvLoaded(id)) cvDropDoc()          // 正被打开的那条也删了，内存里那份跟着走
    storeDocDel(cvDocKey(id))
    delete cvIndex()[id]
    cvIndexSave()
    cvDropAssets(list)                     // doc 已经标记删除，图与音频跟着清
    if (done) done()
  })
}

// 注销账号：把所有会话连同它们的图与音频一起清干净。
// 走 storeDocKeys 而不是只走索引 —— 索引万一掉了一条，那条 doc 就成了谁也读不到的垃圾
function cvClearAll(done) {
  cvDropDoc()
  storeDocKeys(CV_DOC_PREFIX, function(keys) {
    cvClearNext(keys, 0, done)
  }, function() {
    // 列不出键就只能按索引清，尽力而为
    var idx = cvIndex()
    var keys = []
    for (var id in idx) {
      if (Object.prototype.hasOwnProperty.call(idx, id)) keys.push(cvDocKey(id))
    }
    cvClearNext(keys, 0, done)
  })
}

// 一条一条来，不一次性全读进内存 —— 那正是这次改造要避免的事
function cvClearNext(keys, i, done) {
  if (i >= keys.length) {
    _cvIndex = {}
    storeRemove(CV_INDEX_KEY)
    if (done) done()
    return
  }
  var key = keys[i]
  storeDocGet(key, function(raw) {
    cvDropAssets(cvNormalizeList(raw))
    storeDocDel(key)
    cvClearNext(keys, i + 1, done)
  }, function() {
    storeDocDel(key)
    cvClearNext(keys, i + 1, done)
  })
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
  // 发消息只可能从开着的那条会话发起。别的情况走 cvEditDoc()
  if (!cvLoaded(id)) {
    console.error('cvPush: 「' + id + '」不是当前装载的那条会话')
    return false
  }
  var before = _cvDoc.list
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
  _cvDoc.list = before.concat([row])

  if (cvSave()) {
    // 引用条是会话页那边的东西，没打开会话页时它不存在
    if (typeof cvSetQuote === 'function') cvSetQuote(null)
    else _cvQuote = null
    return true
  }

  _cvDoc.list = before
  return false
}

// 按 id 从当前会话里删掉若干条，ids 是 { id: true }。
// 返回真正删掉的条数；落盘失败返回 -1 并把内存还原，绝不假装删掉了
function cvRemove(ids) {
  if (!cvLoaded(_cvId)) return 0

  var before = _cvDoc.list
  var kept = []
  var dropped = []
  for (var i = 0; i < before.length; i++) {
    if (ids[before[i].id] !== true) kept.push(before[i])
    else dropped.push(before[i])
  }

  var gone = dropped.length
  if (!gone) return 0

  _cvDoc.list = kept
  if (cvSave()) {
    cvDropAssets(dropped)
    return gone
  }

  _cvDoc.list = before
  return -1
}

function cvFind(id) {
  if (!cvLoaded(_cvId)) return null
  var list = _cvDoc.list
  for (var i = 0; i < list.length; i++) {
    if (list[i].id === id) return list[i]
  }
  return null
}

// ===== 老结构 → doc + 索引 =====
// **迁移与「导入老备份」共用这一份**。写两份必然慢慢走形，而走形的代价是聊天记录。
// all 是老的 { 好友id: [消息…] }。只写内存待写表，落盘由调用方 storeFlush() 确认
function cvSplitLegacy(all) {
  var n = 0
  for (var id in all) {
    if (!Object.prototype.hasOwnProperty.call(all, id)) continue
    var list = all[id]
    if (!list || !list.length) continue
    storeDocSet(cvDocKey(id), list)
    cvIndexApply(id, list)
    n++
  }
  cvIndexSave()
  return n
}

// ===== 迁移「只跑一次」=====
// 跑在用户**第一次点 Chat** 的时候，不占开机。
//
// 顺序绝不能反：拆 → 建索引 → **确认真的落盘** → 才删老键。
// 先删后写、或者不等 flush 就删，中途失败就是整份聊天记录全丢。
// 失败则原样保留老键，退回老路径读，下次进 Chat 再试一遍
function cvMigrate(done) {
  if (storeGet(CV_VER_KEY, 0) === CV_VER) { done(); return }

  var legacy = storeGet(CV_MSG_KEY, null)
  if (!legacy || typeof legacy !== 'object') {
    storeSet(CV_VER_KEY, CV_VER)             // 本来就没有老数据，打个标记别再查
    done()
    return
  }

  cvSplitLegacy(cvNormalizeAll(legacy))

  storeFlush(function() {
    // 走到这里 doc 与索引已经在库里了，现在才敢动老键
    storeRemove(CV_MSG_KEY)
    storeSet(CV_VER_KEY, CV_VER)
    storeFlush(function() { done() })
  })
}

// 导入老备份那条路要用（《39》§8.9 ⑤）：备份里的聊天记录是一条
// {"t":"kv","k":"chat.messages",…}，照着迁移那套拆开写进去，**不碰老键本身**
function cvImportLegacy(raw) {
  if (!raw || typeof raw !== 'object') return 0
  var n = cvSplitLegacy(cvNormalizeAll(raw))
  if (n) storeSet(CV_VER_KEY, CV_VER)
  return n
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
