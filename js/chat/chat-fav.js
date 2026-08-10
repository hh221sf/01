// ===== 我的收藏页 =====
// 详情参考 PROMPT/23_我的收藏页.md
// 从「我的」页的 MY SPACE 点进来的二级页，再点一条进三级的收藏详情页。
// 两张页面首次打开才创建、之后常驻 DOM 复用，关闭时不 remove()。
//
// 依赖：store.js、home.js（escapeHtml / showToast）、avatar-picker.js（AVATAR_FALLBACK）、
//       profile.js（pfAvatar）、chat-main.js（ctFindContact / ctFace / ctMyAvatar / ctTime /
//       ctFillMeCard / ctShowModal 那一套页壳约定）、
//       chat-room.js（cvNormalizeMsg / cvSummary / cvRcRows / cvDayText / cvClock）。
//       因此本文件必须排在以上文件之后加载。
// 反过来 chat-room.js 会调本文件的 cfAdd()、chat-main.js 会调 cfCount() /
// openFavPage() / cfHideNow() / cfClearAll()，那两个文件排在本文件之前，
// 只在渲染与点击时才会用到，解析期不依赖。

var CF_KEY = 'chat.favorites'

var CF_ME = '我'
var CF_DONE = '已收藏'
var CF_DUP = '这条已经在收藏里了'
var CF_FAIL = '收藏失败，浏览器不允许本地存储'
var CF_DROPPED = '已取消收藏'
var CF_DROP_FAIL = '取消收藏失败，浏览器不允许本地存储'
var CF_GONE = '这条收藏已经不在了'
var CF_NOTE = '收藏存的是一份快照：原消息被撤回、删除，或好友被删掉，收藏都还在'
var CF_MIND_NONE = '心声还没有接入\n这一档先留着'

// 三档筛选同时也是三档计数，选中那一格转深底，见 .cf-tab.is-active。
// 从会话里收的一律是聊天记录 —— 收一条也是一串，只是这串里只有一条，
// 页面上不再分「单条」与「一串」两种形态。
// 心声本期没有任何来源，恒为 0：这一档先占着位，接上之后只要往 cat 里写 mind
var CF_TABS = [
  { id: 'all',  name: '全部',     en: 'ALL' },
  { id: 'chat', name: '聊天记录', en: 'THREADS' },
  { id: 'mind', name: '心声',     en: 'INNER VOICE' }
]

var CF_CAT = { chat: 1, mind: 1 }
var CF_LINE_MAX = 3              // 卡片上最多预览几行，多的收进「共 N 条」

var _cfList = null               // 全部收藏，null 表示还没从存储里读过；读过之后它就是唯一真相
var _cfSeq = 0

var _cfTab = 'all'
var _cfQuery = ''
var _cfViewId = ''               // 详情页正对着的那一条

var _cfEl = null
var _cfViewEl = null
var _cfBodyEl = null
var _cfListEl = null
var _cfEmptyEl = null
var _cfSearchEl = null
var _cfTabEls = []
var _cfViewBodyEl = null

// ===== 数据归一化 =====
// 存储是用户可以随手改的，读回来的一律不能信
function cfStr(v) {
  return typeof v === 'string' ? v : ''
}

// 好友的名字与头像只当兜底：人还在就跟着通讯录走，见 cfFace()
function cfNormalizeFrom(raw) {
  var src = raw && typeof raw === 'object' ? raw : {}
  return { id: cfStr(src.id), name: cfStr(src.name), avatar: pfAvatar(src.avatar) }
}

// 消息快照直接借会话页那套清洗：两处存的是同一种东西，不该各写一套
function cfNormalizeFav(raw) {
  if (!raw || typeof raw !== 'object') return null
  var list = raw.msgs
  if (Object.prototype.toString.call(list) !== '[object Array]') return null

  var rows = []
  for (var i = 0; i < list.length; i++) {
    var m = cvNormalizeMsg(list[i])
    if (m) rows.push(m)
  }
  if (!rows.length) return null            // 一条都读不出来，这份收藏在页面上没有意义

  _cfSeq++
  return {
    id: cfStr(raw.id) || 'v' + _cfSeq,
    at: typeof raw.at === 'number' && isFinite(raw.at) ? raw.at : rows[0].at,
    cat: CF_CAT[raw.cat] === 1 ? raw.cat : 'chat',   // 认不出的一律当聊天记录
    from: cfNormalizeFrom(raw.from),
    msgs: rows
  }
}

function cfNormalizeList(raw) {
  if (Object.prototype.toString.call(raw) !== '[object Array]') return []
  var out = []
  var seen = {}
  for (var i = 0; i < raw.length; i++) {
    var f = cfNormalizeFav(raw[i])
    if (!f || seen[f.id]) continue         // 重复 id 会删错条
    seen[f.id] = true
    out.push(f)
  }
  return out
}

// ===== 读写 =====
function cfAll() {
  if (_cfList === null) _cfList = cfNormalizeList(storeGet(CF_KEY, null))
  return _cfList
}

function cfCount() {
  return cfAll().length
}

// 分类只能存着，推不出来：从会话里收的都是聊天记录，条数说明不了它是不是心声。
// 归一化那一步已经把认不出的挡回 chat，这里不必再判一次
function cfCat(f) {
  return f.cat
}

function cfFind(id) {
  var list = cfAll()
  for (var i = 0; i < list.length; i++) {
    if (list[i].id === id) return list[i]
  }
  return null
}

// 只收了一条时同一条消息只收一次。多选出来的那种不参与判重：
// 每次框出来的都是不同的一串，按整串比对既慢又没有意义
function cfHasMsg(fromId, msgId) {
  var list = cfAll()
  for (var i = 0; i < list.length; i++) {
    var f = list[i]
    if (f.msgs.length === 1 && f.from.id === fromId && f.msgs[0].id === msgId) return true
  }
  return false
}

// 存进收藏的那一份。撤回标记与引用块都不带走 ——
// 收藏留的是内容本身，「这条被收起来了」「这句说给谁听」都是会话里的事
function cfSnap(m) {
  var row = { id: m.id, me: m.me === true, kind: m.kind, text: m.text, at: m.at }
  if (m.kind === 'transfer') {
    row.amt = m.amt
    row.st = m.st
  }
  if (m.kind === 'location') row.addr = m.addr
  if (m.kind === 'link') {
    row.url = m.url
    row.desc = m.desc
  }
  return row
}

// 会话页唯一的入口：长按一条与多选几条走同一条路，只差传进来几条 ——
// 收出来的都是一串聊天记录，收一条只是这串里只有一条。
// 提示在这里弹，调用方只拿返回值决定要不要退出多选
function cfAdd(contact, msgs) {
  if (!contact || !msgs || !msgs.length) return false

  var rows = []
  for (var i = 0; i < msgs.length; i++) rows.push(cfSnap(msgs[i]))

  cfAll()
  if (rows.length === 1 && cfHasMsg(contact.id, rows[0].id)) {
    showToast(CF_DUP)
    return false
  }

  var face = ctFace(contact)
  _cfSeq++
  var fav = {
    id: 'v' + Date.now() + '-' + _cfSeq,
    at: Date.now(),
    cat: 'chat',
    from: { id: contact.id, name: face.name, avatar: face.avatar },
    msgs: rows
  }

  var next = _cfList.concat([fav])
  if (!storeSet(CF_KEY, next)) {
    showToast(CF_FAIL)                     // 内存里保持干净，不能假装收藏成功
    return false
  }
  _cfList = next

  ctFillMeCard()                           // 「我的」页那档收藏计数在下面那层，返回时要已经是新的
  showToast(rows.length > 1 ? '已收藏 ' + rows.length + ' 条消息' : CF_DONE)
  return true
}

// 取消收藏不弹二次确认，点了就取消 —— 与会话页的删除是同一套规矩
function cfDrop(id) {
  var next = []
  var gone = false
  var list = cfAll()
  for (var i = 0; i < list.length; i++) {
    if (list[i].id === id) { gone = true; continue }
    next.push(list[i])
  }
  if (!gone) return false

  if (!storeSet(CF_KEY, next)) {
    showToast(CF_DROP_FAIL)
    return false
  }
  _cfList = next
  ctFillMeCard()
  showToast(CF_DROPPED)
  return true
}

// 注销账号时跟着一起走，与聊天记录同一个理由
function cfClearAll() {
  _cfList = []
  storeRemove(CF_KEY)
}

// 名字与头像优先跟着现在的好友走：改了备注、换了头像，旧的收藏也跟着改过来。
// 人被删掉了才退回收藏时存的那一份 —— 收藏本来就不该跟着好友一起消失
function cfFace(f) {
  var c = ctFindContact(f.from.id)
  if (c) return ctFace(c)
  return { name: f.from.name, avatar: f.from.avatar }
}

// 卡片与详情里那位发言人。我发的一律写「我」，不用账号昵称 ——
// 这里是「谁说的」，不是名片
function cfWho(m, face) {
  return m.me ? CF_ME : face.name
}

function cfWhoAvatar(m, face) {
  return m.me ? ctMyAvatar() : face.avatar
}

// ===== 收藏列表页 =====
function buildFavPage() {
  var app = document.getElementById('app')
  // 缺少元素报错 —— 静默 return 会变成「点了我的收藏什么都不发生且无从排查」
  if (!app) {
    console.error('buildFavPage: 缺少 #app，检查 index.html 骨架')
    return null
  }

  var el = document.createElement('div')
  el.className = 'ct-page cf-page'   // 借 .ct-page 的变量、底色与滑入，只把层级抬到主页面之上
  el.setAttribute('aria-hidden', 'true')
  el.innerHTML = cfPageHtml()
  app.appendChild(el)

  _cfBodyEl = el.querySelector('.ct-body')
  _cfListEl = el.querySelector('.cf-list')
  _cfEmptyEl = el.querySelector('.ct-empty')
  _cfSearchEl = el.querySelector('.ct-search input')
  _cfTabEls = cfNodeList(el.querySelectorAll('[data-cftab]'))

  el.querySelector('.api-back').addEventListener('click', closeFavPage)

  // 事件委托：卡片是现渲染的，不单独绑
  el.addEventListener('click', function(e) {
    var tab = e.target.closest('[data-cftab]')
    if (tab) { cfSelectTab(tab.getAttribute('data-cftab')); return }

    var card = e.target.closest('[data-fav]')
    if (card) { openFavViewPage(card.getAttribute('data-fav')); return }
  })

  // 收藏条数是个位数到几十，不加防抖 —— 防抖只会凭空增加输入延迟
  _cfSearchEl.addEventListener('input', function() {
    _cfQuery = this.value
    cfRenderList()
  })

  el.addEventListener('error', cfImgFallback, true)

  // 详情页跟着一起建：点卡片就要能开出来，晚建一步就得到处判空
  _cfViewEl = buildFavViewPage(app)
  return el
}

function cfPageHtml() {
  return '<div class="ct-header">' +
           '<div class="api-header">' +
             '<button class="api-back" type="button" aria-label="返回">' +
               '<re-icon icon="chevron-left" size="20"></re-icon>' +
             '</button>' +
             '<div class="api-heading">' +
               '<h1 class="api-title">我的收藏</h1>' +
               '<div class="api-subtitle">FAVORITES</div>' +
             '</div>' +
           '</div>' +
         '</div>' +

         '<div class="ct-body scroll-area">' +
           cfTabsHtml() +

           '<div class="ct-search">' +
             '<re-icon icon="search" size="14"></re-icon>' +
             '<input type="search" placeholder="搜索收藏" aria-label="搜索收藏"' +
                   ' autocomplete="off" autocorrect="off" autocapitalize="off"' +
                   ' spellcheck="false" enterkeyhint="search">' +
           '</div>' +

           '<div class="cf-list"></div>' +
           '<div class="ct-empty" hidden></div>' +
           '<div class="cf-note">' + escapeHtml(CF_NOTE) + '</div>' +
         '</div>'
}

// 三格既是筛选也是计数：数字每次渲染现填，不写死在结构里
function cfTabsHtml() {
  var html = '<div class="cf-tabs" role="tablist" aria-label="收藏筛选">'
  for (var i = 0; i < CF_TABS.length; i++) {
    var t = CF_TABS[i]
    html += '<button class="cf-tab" type="button" role="tab" data-cftab="' + t.id + '">' +
              '<span class="cf-tab-num">0</span>' +
              '<span class="cf-tab-key">' + escapeHtml(t.name) + '</span>' +
              '<span class="cf-tab-en">' + t.en + '</span>' +
            '</button>'
  }
  return html + '</div>'
}

function cfNodeList(nodes) {
  var out = []
  for (var i = 0; i < nodes.length; i++) out.push(nodes[i])
  return out
}

function cfImgFallback(e) {
  var img = e.target
  if (!img || img.tagName !== 'IMG') return
  if (img.getAttribute('data-fallback') === '1') return   // 默认图也挂了，不能再换，否则死循环
  img.setAttribute('data-fallback', '1')
  img.src = AVATAR_FALLBACK
}

function cfSelectTab(id) {
  _cfTab = id
  cfRenderTabs()
  cfRenderList()
}

function cfRenderTabs() {
  var list = cfAll()
  var n = { all: list.length, chat: 0, mind: 0 }
  for (var i = 0; i < list.length; i++) n[cfCat(list[i])]++

  for (var t = 0; t < _cfTabEls.length; t++) {
    var el = _cfTabEls[t]
    var id = el.getAttribute('data-cftab')
    var active = id === _cfTab
    el.querySelector('.cf-tab-num').textContent = String(n[id])
    if (active) el.classList.add('is-active')
    else el.classList.remove('is-active')
    el.setAttribute('aria-selected', active ? 'true' : 'false')
  }
}

// 搜索认三样：发言人、每条消息的摘要、收藏来自谁
function cfMatch(f, q) {
  var hay = f.from.name + ' ' + cfFace(f).name
  for (var i = 0; i < f.msgs.length; i++) hay += ' ' + cvSummary(f.msgs[i])
  return hay.toLowerCase().indexOf(q) !== -1
}

// 新收的排在最前：收藏是「刚才想留下的东西」，倒着排才找得到
function cfVisible() {
  var q = _cfQuery.trim().toLowerCase()
  var list = cfAll()
  var out = []
  for (var i = list.length - 1; i >= 0; i--) {
    var f = list[i]
    if (_cfTab !== 'all' && cfCat(f) !== _cfTab) continue
    if (q && !cfMatch(f, q)) continue
    out.push(f)
  }
  return out
}

function cfRenderList() {
  var list = cfVisible()

  // 按 cvDayKey() 比，不能比 cvDayText()：隔年的同一天两者的文案是一样的
  var html = ''
  var day = ''
  for (var i = 0; i < list.length; i++) {
    var key = cvDayKey(list[i].at)
    if (key !== day) {
      html += '<div class="cf-day">' + escapeHtml(cvDayText(list[i].at)) + '</div>'
      day = key
    }
    html += cfCardHtml(list[i])
  }

  _cfListEl.innerHTML = html
  var empty = list.length ? '' : cfEmptyText()
  _cfEmptyEl.textContent = empty
  _cfEmptyEl.hidden = !empty                 // 文案为空时连占位高度也不留
}

// 一条收藏都没有时什么都不摆：三格与搜索已经说清这是哪儿，
// 再补一句「还没有收藏」是把眼前就看得见的事又说一遍
function cfEmptyText() {
  if (_cfQuery.trim()) return '没有匹配的收藏'
  if (_cfTab === 'mind') return CF_MIND_NONE     // 这一档还没有来源，与「收过没有」是两回事
  if (cfCount()) return '这一档还没有收藏'
  return ''
}

// 一张收藏卡：顶上是这串对话的另一头与收藏时刻，中间是一叠「名字 + 内容」的短行，
// 底下一行小标写共几条。收一条与收一串是同一张卡 —— 前者只是这叠里只有一行
function cfCardHtml(f) {
  var face = cfFace(f)

  var lines = ''
  var n = Math.min(f.msgs.length, CF_LINE_MAX)
  for (var i = 0; i < n; i++) {
    var m = f.msgs[i]
    lines += '<span class="cf-line">' +
               '<b>' + escapeHtml(cfWho(m, face)) + '</b>' +
               escapeHtml(cfOneLine(cvSummary(m))) +
             '</span>'
  }

  return '<button class="cf-card" type="button" data-fav="' + escapeHtml(f.id) + '">' +
           '<span class="cf-card-head">' +
             '<span class="cf-card-avatar"><img src="' + escapeHtml(face.avatar) + '" alt=""></span>' +
             '<span class="cf-card-name">' + escapeHtml(face.name) + '</span>' +
             '<span class="cf-card-time">' + escapeHtml(ctTime(f.at)) + '</span>' +
           '</span>' +
           '<span class="cf-lines">' + lines + '</span>' +
           // 卡底只留一行字，不摆图标：整页只有这一种收藏，那枚图标一张卡一枚地重复，
           // 说不出任何这张卡独有的事
           '<span class="cf-card-foot">聊天记录 · 共 ' + f.msgs.length + ' 条</span>' +
         '</button>'
}

// 卡片上的预览是单行省略，带着换行会把行高顶起来，一律压成一行
function cfOneLine(text) {
  return text.replace(/\s+/g, ' ').trim()
}

// ===== 收藏详情页 =====
function buildFavViewPage(app) {
  var el = document.createElement('div')
  el.className = 'ct-page cf-view-page'
  el.setAttribute('aria-hidden', 'true')
  el.innerHTML =
    '<div class="ct-header">' +
      '<div class="api-header">' +
        '<button class="api-back" type="button" aria-label="返回">' +
          '<re-icon icon="chevron-left" size="20"></re-icon>' +
        '</button>' +
        '<div class="api-heading">' +
          '<h1 class="api-title">收藏详情</h1>' +
          '<div class="api-subtitle">FAVORITE</div>' +
        '</div>' +
      '</div>' +
    '</div>' +

    // 内容每次打开由 cfFillView() 现填：条数与每条的形态都不定，写不死在结构里
    '<div class="ct-body scroll-area"></div>'

  app.appendChild(el)

  _cfViewBodyEl = el.querySelector('.ct-body')

  el.querySelector('.api-back').addEventListener('click', closeFavViewPage)
  el.addEventListener('click', function(e) {
    var act = e.target.closest('[data-act]')
    if (act && act.getAttribute('data-act') === 'fav-drop') cfDropCurrent()
  })
  el.addEventListener('error', cfImgFallback, true)
  return el
}

function cfFillView(f) {
  var face = cfFace(f)

  // 分类与条数收在头卡右上那枚小标里：分组小标题一律是拉丁大写字母，塞不下中文
  var tag = '聊天记录 · ' + f.msgs.length + ' 条'

  var head = '<div class="cf-view-top">' +
               '<div class="cf-view-avatar"><img src="' + escapeHtml(face.avatar) + '" alt=""></div>' +
               '<div class="cf-view-main">' +
                 '<div class="cf-view-name">来自与「' + escapeHtml(face.name) + '」的聊天</div>' +
                 '<div class="cf-view-sub">收藏于 ' +
                   escapeHtml(cvDayText(f.at) + ' ' + cvClock(f.at)) + '</div>' +
               '</div>' +
               '<div class="cf-view-tag">' + escapeHtml(tag) + '</div>' +
             '</div>'

  _cfViewBodyEl.innerHTML =
    head +
    '<div class="api-section-label">Messages</div>' +
    cfMsgsHtml(f, face) +
    '<button class="api-btn cf-drop" type="button" data-act="fav-drop">取消收藏</button>' +
    '<div class="cf-note">' + escapeHtml(CF_NOTE) + '</div>'
  _cfViewBodyEl.scrollTop = 0                // 上一条看到一半的位置不能留给下一条
}

// 收一条与收一串摊开的是同一列：条数不同，形态不该跟着变。
// 换天切一块：一串对话可能跨着几天，行上只有时分，不切开就看不出隔了多久 ——
// 与会话页的分隔线是同一个理由。按 cvDayKey() 比，不能比 cvDayText()：
// 隔年的同一天两者的文案是一样的
function cfMsgsHtml(f, face) {
  var html = ''
  var day = ''
  var open = false

  for (var i = 0; i < f.msgs.length; i++) {
    var m = f.msgs[i]
    var key = cvDayKey(m.at)
    if (key !== day) {
      if (open) html += '</div>'
      html += '<div class="cf-day">' + escapeHtml(cvDayText(m.at)) + '</div><div class="cf-msgs">'
      day = key
      open = true
    }
    html += cfMsgHtml(m, face)
  }

  return open ? html + '</div>' : html
}

// 原文按 kind 摊成若干条「小标题 + 内容」，行的来源直接借撤回详情那一份 ——
// 两处要的是同一件事「把这条消息完整摊开」，不该各写一套
function cfItemsHtml(m) {
  var rows = cvRcRows(m)
  var html = ''
  for (var i = 0; i < rows.length; i++) {
    if (!rows[i][1]) continue                // 选填的那几件空着就不占位，留一条空槽比没有更难看
    html += '<div class="cf-item">' +
              (rows[i][0] ? '<div class="cf-label">' + escapeHtml(rows[i][0]) + '</div>' : '') +
              '<div class="cf-value">' + escapeHtml(rows[i][1]) + '</div>' +
            '</div>'
  }
  return html
}

// 聊天记录里的一条：头像 + 名字 + 时刻 + 内容。不摆气泡 ——
// 收藏里看的是「这串对话说了什么」，把左右分边那一套搬过来只会把行宽切掉一半
function cfMsgHtml(m, face) {
  return '<div class="cf-msg">' +
           '<span class="cf-msg-avatar"><img src="' + escapeHtml(cfWhoAvatar(m, face)) + '" alt=""></span>' +
           '<span class="cf-msg-main">' +
             '<span class="cf-msg-head">' +
               '<span class="cf-msg-name">' + escapeHtml(cfWho(m, face)) + '</span>' +
               '<span class="cf-msg-time">' + escapeHtml(cvClock(m.at)) + '</span>' +
             '</span>' +
             '<span class="cf-msg-body">' + cfItemsHtml(m) + '</span>' +
           '</span>' +
         '</div>'
}

function cfDropCurrent() {
  if (!cfDrop(_cfViewId)) return
  closeFavViewPage()
  cfRenderTabs()                             // 列表在下面那层，返回时要已经是新的
  cfRenderList()
}

// ===== 打开 / 关闭 =====
function cfShowPage(el) {
  el.setAttribute('aria-hidden', 'false')
  // 强制同步重排，让关闭态先生效再加 show，否则没有滑入动画。
  // 不要换成 requestAnimationFrame —— 页面不绘制时不触发
  void el.offsetHeight
  el.classList.add('show')
}

function openFavPage() {
  if (!_cfEl) {
    _cfEl = buildFavPage()
    if (!_cfEl) return
  }

  // 每次打开都回到干净的初始态。此时页面还在屏幕外，看不到重置过程
  _cfTab = 'all'
  _cfQuery = ''
  _cfSearchEl.value = ''
  cfRenderTabs()
  cfRenderList()
  _cfBodyEl.scrollTop = 0

  cfShowPage(_cfEl)
}

function closeFavPage() {
  if (!_cfEl) return
  cfViewHideNow()                            // 详情页盖在本页之上，跟着一起撤
  _cfEl.classList.remove('show')
  _cfEl.setAttribute('aria-hidden', 'true')
}

function openFavViewPage(id) {
  var f = cfFind(id)
  if (!f) { showToast(CF_GONE); return }
  if (!_cfViewEl) return

  _cfViewId = id
  cfFillView(f)
  cfShowPage(_cfViewEl)
}

function closeFavViewPage() {
  if (!_cfViewEl) return
  _cfViewId = ''
  _cfViewEl.classList.remove('show')
  _cfViewEl.setAttribute('aria-hidden', 'true')
}

// 聊天主页面整页关闭时用：两张页面一起直接消失，不播滑出动画
function cfHideNow() {
  cfHideOne(_cfEl)
  cfHideOne(_cfViewEl)
}

function cfViewHideNow() {
  _cfViewId = ''
  cfHideOne(_cfViewEl)
}

function cfHideOne(el) {
  if (!el) return
  el.classList.add('is-swap')
  el.classList.remove('show')
  void el.offsetHeight
  el.classList.remove('is-swap')
  el.setAttribute('aria-hidden', 'true')
}
