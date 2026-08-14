// ===== 聊天设置页 =====
// 详情参考 PROMPT/31_聊天设置页.md
// 本期只有 UI：每一行都不读也不写任何存储，点了只弹「功能开发中」横幅。
// 唯一有反馈的是「主动回复」那颗开关，它只在本次会话内翻面，退出即回到关。
// 「基础」「美化」两类各是一块面板，能来回切；「行为」「记忆」还没建面板。

var CS_TODO_SUFFIX = '功能开发中'

// 「基础」这一类的全部内容。kind 只有两种：
// go —— 一整行是按钮，右端箭头；switch —— 整行点不动，右端一颗开关
var CS_BASIC_GROUPS = [
  {
    label: 'Profile',
    rows: [
      { kind: 'go', icon: 'user', name: '角色基础', desc: '头像、备注、角色昵称、签名' },
      { kind: 'go', icon: 'cloud-sun', name: '环境信息', desc: '时间感知、地点、天气' }
    ]
  },
  {
    label: 'Session',
    rows: [
      { kind: 'go', icon: 'clock', name: '时区设置',
        desc: '角色和用户所在的时区设置' },
      { kind: 'switch', icon: 'chat-round-dots', name: '主动回复',
        desc: '角色自动回复信息，主动发送信息' }
    ]
  },
  {
    label: 'Library',
    rows: [
      { kind: 'go', icon: 'file-smile', name: '挂载表情包库',
        desc: '角色可以使用的表情类别' },
      { kind: 'go', icon: 'notebook2', name: '挂载局部世界设定',
        desc: '只在这条会话生效' }
    ]
  },
  {
    label: 'Voice',
    rows: [
      { kind: 'go', icon: 'headphones-sound', name: '语音克隆', act: 'cs-voice',
        desc: '角色配置专属声音' }
    ]
  },
  {
    label: 'Data',
    rows: [
      { kind: 'go', icon: 'archive-box', name: '聊天记录管理', desc: '导入、导出、删除' }
    ]
  }
]

// 「美化」这一类。行的写法与「基础」完全一样，六行也全是壳
var CS_SKIN_GROUPS = [
  {
    label: 'Canvas',
    rows: [
      { kind: 'go', icon: 'camera', name: '头像显示', act: 'cs-face',
        desc: '是否显示、大小、圆角、显示位置' },
      { kind: 'go', icon: 'wallpaper', name: '聊天背景', act: 'cs-wall',
        desc: '会话背景图与蒙版浓度' }
    ]
  },
  {
    label: 'Bubble',
    rows: [
      { kind: 'go', icon: 'chat-round-line', name: '气泡显示', act: 'cs-bubble',
        desc: '气泡底色、圆角、间距、字号' },
      { kind: 'go', icon: 'chat-round-video', name: '时间显示',
        desc: '时间戳格式与显示频率' },
      { kind: 'go', icon: 'chat-round-check', name: '已读显示',
        desc: '已读回执与送达状态' }
    ]
  },
  {
    label: 'Advanced',
    rows: [
      { kind: 'go', icon: 'code-file', name: '自定义 CSS',
        desc: '为这条会话单独写一段样式' }
    ]
  }
]

// 四类。没有 groups 的两类本期点不动，只弹横幅
var CS_TABS = [
  { id: 'basic',  name: '基础', groups: CS_BASIC_GROUPS },
  { id: 'skin',   name: '美化', groups: CS_SKIN_GROUPS },
  { id: 'act',    name: '行为' },
  { id: 'memory', name: '记忆' }
]

var CS_NOTE = '除「语音克隆」「头像显示」「聊天背景」「气泡显示」外，其余各项暂未接通'

// ===== 美化三个二级页的预览样例 =====
// 「头像显示」「聊天背景」「气泡显示」共用这一段对话：三处各写一份的话，
// 从一页跳到另一页会像换了条会话。
// 两侧各连发两条 —— 少一条就看不出首尾收角与组内间距的分别
var CS_PV_MSGS = [
  { me: true,  text: '不可置信' },
  { me: true,  text: '我们居然止步于此' },
  { me: false, text: '你知道吗' },
  { me: false, text: '我很喜欢缘分这个词' }
]

// prefix 只进 id：三页的预览同时留在 DOM 里，行 id 不能撞
function csPvList(prefix) {
  var now = Date.now()
  var out = []
  for (var i = 0; i < CS_PV_MSGS.length; i++) {
    out.push({
      id: prefix + '-pv-' + (i + 1),
      me: CS_PV_MSGS[i].me,
      kind: 'text',
      text: CS_PV_MSGS[i].text,
      // 一分钟一条往回排：同一天才算一组，跨天会被分组规则断开
      at: now - (CS_PV_MSGS.length - 1 - i) * 60000
    })
  }
  return out
}

var _csEl = null
var _csId = ''            // 当前这条会话的好友 id，二级页要拿它去存自己那一份
var _csBodyEl = null
var _csAvatarEl = null
var _csNameEl = null
var _csTabsEl = null
var _csTabBtns = []
var _csPanelEls = {}   // 只有带 groups 的那几类有面板

// ===== 建页面「只跑一次」=====
function buildChatSetPage() {
  var app = document.getElementById('app')
  // 缺少元素报错 —— 静默 return 会变成「点了会话页那颗 info 什么都不发生且无从排查」
  if (!app) {
    console.error('buildChatSetPage: 缺少 #app，检查 index.html 骨架')
    return null
  }

  var el = document.createElement('div')
  el.className = 'ct-page cs-page'   // 借 .ct-page 的变量、底色与滑入，只把层级抬到会话页之上
  el.setAttribute('aria-hidden', 'true')
  el.innerHTML = csPageHtml()
  app.appendChild(el)

  _csBodyEl = el.querySelector('.ct-body')
  _csAvatarEl = el.querySelector('.cs-avatar img')
  _csNameEl = el.querySelector('.cs-name')
  _csTabsEl = el.querySelector('.cs-tabs')
  _csTabBtns = el.querySelectorAll('.cs-tabs .api-tab')
  for (var i = 0; i < CS_TABS.length; i++) {
    if (!CS_TABS[i].groups) continue
    _csPanelEls[CS_TABS[i].id] = el.querySelector('[data-cspanel="' + CS_TABS[i].id + '"]')
  }

  el.querySelector('.cs-back').addEventListener('click', closeChatSetPage)
  el.addEventListener('click', csTap)
  _csBodyEl.addEventListener('scroll', csPaintStuck, { passive: true })
  return el
}

function csPageHtml() {
  // 顶栏是整页的固定标题，不跟着角色换名字
  return '<div class="cs-bar">' +
           '<div class="cs-bar-title">聊天设置</div>' +
           '<div class="cs-bar-sub">CHAT SETTING</div>' +
         '</div>' +

         '<button class="cs-back" type="button" aria-label="返回">' +
           '<re-icon icon="chevron-left" size="20"></re-icon>' +
         '</button>' +

         '<div class="ct-body scroll-area">' +
           '<div class="cs-cover" aria-hidden="true"></div>' +

           '<div class="cs-id">' +
             '<span class="cs-avatar"><img src="' + AVATAR_FALLBACK + '" alt=""></span>' +
             '<div class="cs-name"></div>' +
           '</div>' +

           csTabsHtml() +
           csPanelsHtml() +

           '<div class="cs-note">' + escapeHtml(CS_NOTE) + '</div>' +
         '</div>'
}

function csTabsHtml() {
  var html = '<div class="api-tabs cs-tabs" role="tablist"' +
             ' style="--api-tab-n: ' + CS_TABS.length + '; --api-tab-i: 0">' +
             '<div class="api-tab-ind" aria-hidden="true"></div>'

  for (var i = 0; i < CS_TABS.length; i++) {
    var t = CS_TABS[i]
    html += '<button class="api-tab' + (i === 0 ? ' is-active' : '') +
                  (t.groups ? '' : ' is-lock') + '" type="button" role="tab"' +
                  ' aria-selected="' + (i === 0 ? 'true' : 'false') + '"' +
                  ' data-act="cs-tab" data-tab="' + escapeHtml(t.id) + '">' +
              escapeHtml(t.name) +
            '</button>'
  }
  return html + '</div>'
}

// 没做的两类不建面板：面板是空的也占着一次遍历，切换时还得多判一次有没有内容
function csPanelsHtml() {
  var html = ''
  var first = true                     // 摊开的是排在最前的那块面板，不一定是 CS_TABS[0]
  for (var i = 0; i < CS_TABS.length; i++) {
    var t = CS_TABS[i]
    if (!t.groups) continue
    html += '<section class="api-panel cs-panel' + (first ? ' is-active' : '') + '"' +
              ' data-cspanel="' + escapeHtml(t.id) + '" role="tabpanel">' +
              csGroupsHtml(t.groups) +
            '</section>'
    first = false
  }
  return html
}

function csGroupsHtml(groups) {
  var html = ''
  for (var i = 0; i < groups.length; i++) {
    var g = groups[i]
    html += '<div class="api-section-label">' + escapeHtml(g.label) + '</div>' +
            '<div class="cs-list">' + csRowsHtml(g.rows) + '</div>'
  }
  return html
}

function csRowsHtml(rows) {
  var html = ''
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i]
    var sw = r.kind === 'switch'

    // 开关行是 div：整行不是按钮，能按的只有右端那颗，套在 button 里会成为嵌套按钮
    // 已经接通的那几行自带 act，其余仍旧只弹横幅
    html += (sw ? '<div class="cs-row is-static">'
                : '<button class="cs-row" type="button"' +
                  ' data-act="' + (r.act || 'cs-todo') + '"' +
                  ' data-name="' + escapeHtml(r.name) + '">') +

              '<span class="cs-row-ico"><re-icon icon="' + r.icon + '" size="20"></re-icon></span>' +
              '<span class="cs-row-text">' +
                '<span class="cs-row-name">' + escapeHtml(r.name) + '</span>' +
                '<span class="cs-row-desc">' + escapeHtml(r.desc) + '</span>' +
              '</span>' +

              (sw
                ? '<button class="img-switch" type="button" data-act="cs-switch"' +
                  ' aria-pressed="false" aria-label="' + escapeHtml(r.name) + '"></button>'
                : '<span class="cs-row-go"><re-icon icon="angle-right" size="16"></re-icon></span>') +

            (sw ? '</div>' : '</button>')
  }
  return html
}

// ===== 事件 =====
function csTap(e) {
  var act = e.target.closest('[data-act]')
  if (!act) return

  var name = act.getAttribute('data-act')
  if (name === 'cs-switch') { csToggleSwitch(act); return }
  if (name === 'cs-tab') { csTapTab(act); return }
  if (name === 'cs-face') { openChatSetAvatarPage(_csId); return }
  if (name === 'cs-wall') { openChatSetWallPage(_csId); return }
  if (name === 'cs-bubble') { openChatSetBubblePage(_csId); return }
  if (name === 'cs-voice') { openChatSetVoicePage(_csId); return }
  if (name === 'cs-todo') { showToast(act.getAttribute('data-name') + CS_TODO_SUFFIX); return }
}

// 没建面板的两格只报开发中，滑块不动 —— 滑块动了就等于在说那一格已经能进去了
function csTapTab(btn) {
  if (btn.classList.contains('is-active')) return

  var tab = csFindTab(btn.getAttribute('data-tab'))
  if (!tab) return
  if (!tab.groups) { showToast(tab.name + CS_TODO_SUFFIX); return }
  csSelectTab(tab.id)
}

// 排在最前、且建了面板的那一类：进页面默认停在这里
function csFirstTabId() {
  for (var i = 0; i < CS_TABS.length; i++) {
    if (CS_TABS[i].groups) return CS_TABS[i].id
  }
  return ''
}

function csFindTab(id) {
  for (var i = 0; i < CS_TABS.length; i++) {
    if (CS_TABS[i].id === id) return CS_TABS[i]
  }
  return null
}

function csSelectTab(id) {
  var idx = -1
  for (var i = 0; i < CS_TABS.length; i++) {
    if (CS_TABS[i].id === id) { idx = i; break }
  }
  if (idx < 0 || !CS_TABS[idx].groups) return

  for (var t = 0; t < _csTabBtns.length; t++) {
    var on = _csTabBtns[t].getAttribute('data-tab') === id
    _csTabBtns[t].classList[on ? 'add' : 'remove']('is-active')
    _csTabBtns[t].setAttribute('aria-selected', on ? 'true' : 'false')
  }
  for (var k in _csPanelEls) {
    if (!Object.prototype.hasOwnProperty.call(_csPanelEls, k)) continue
    if (!_csPanelEls[k]) continue
    _csPanelEls[k].classList[k === id ? 'add' : 'remove']('is-active')
  }
  _csTabsEl.style.setProperty('--api-tab-i', idx)

  // 两类的行数不一样：换过去之后页面可能变矮，浏览器会自己夹住 scrollTop
  // 但不补 scroll 事件，顶栏的淡入状态只能手动跟一次
  csPaintStuck()
}

function csToggleSwitch(btn) {
  var on = btn.getAttribute('aria-pressed') === 'true'
  btn.setAttribute('aria-pressed', on ? 'false' : 'true')
}

// 封面只剩顶栏那一条高时，顶栏浮出来接住返回键。
// 阈值按两个元素的实际高度算，改 CSS 里的高度这里不用跟着改
function csPaintStuck() {
  var bar = _csEl.querySelector('.cs-bar')
  var cover = _csEl.querySelector('.cs-cover')
  var line = cover.offsetHeight - bar.offsetHeight

  if (_csBodyEl.scrollTop > line) _csEl.classList.add('is-stuck')
  else _csEl.classList.remove('is-stuck')
}

// ===== 开 / 关 =====
function openChatSetPage(contactId) {
  var c = ctFindContact(contactId)
  if (!c) return

  if (!_csEl) {
    _csEl = buildChatSetPage()
    if (!_csEl) return
  }
  _csId = contactId

  // 每次打开都重填。此时页面还在屏幕外，看不到重填的过程
  csPaint(ctFace(c))
  csResetSwitches()
  csSelectTab(csFirstTabId())  // 换一个人打开时不能还停在上一个人翻到的那一类
  _csBodyEl.scrollTop = 0
  _csEl.classList.remove('is-stuck')   // scroll 事件不会为「归零」补一次，只能手动跟上

  _csEl.setAttribute('aria-hidden', 'false')

  // 强制同步重排，让关闭态先生效再加 show，否则没有滑入动画。
  // 不要换成 requestAnimationFrame —— 页面不绘制时不触发
  void _csEl.offsetHeight
  _csEl.classList.add('show')
}

function closeChatSetPage() {
  if (!_csEl) return
  _csEl.classList.remove('show')
  _csEl.setAttribute('aria-hidden', 'true')
}

// 封面是一块纯色，没有要填的内容，见 PROMPT/31 §3
function csPaint(face) {
  _csAvatarEl.src = face.avatar
  _csNameEl.textContent = face.name
}

// 开关不落库，换一个人打开时不能还留着上一个人的样子
function csResetSwitches() {
  var list = _csEl.querySelectorAll('.cs-row .img-switch')
  for (var i = 0; i < list.length; i++) list[i].setAttribute('aria-pressed', 'false')
}

// 会话页整页关闭时用：本页直接消失，不播滑出动画。
// 压在本页上面的二级页要一起撤，否则它会孤零零留在通讯录页上
function csHideNow() {
  csaHideNow()
  cswHideNow()
  csbHideNow()
  csvHideNow()
  if (!_csEl) return
  _csEl.classList.add('is-swap')
  _csEl.classList.remove('show')
  void _csEl.offsetHeight
  _csEl.classList.remove('is-swap')
  _csEl.setAttribute('aria-hidden', 'true')
}
