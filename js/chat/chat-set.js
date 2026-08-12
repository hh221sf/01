// ===== 聊天设置页 =====
// 详情参考 PROMPT/31_聊天设置页.md
// 本期只有 UI：每一行都不读也不写任何存储，点了只弹「功能开发中」横幅。
// 唯一有反馈的是「主动回复」那颗开关，它只在本次会话内翻面，退出即回到关。

var CS_TODO_SUFFIX = '功能开发中'

// 四类。lock 的三类本期点不动，只弹横幅
var CS_TABS = [
  { id: 'basic',  name: '基础', lock: false },
  { id: 'skin',   name: '美化', lock: true },
  { id: 'act',    name: '行为', lock: true },
  { id: 'memory', name: '记忆', lock: true }
]

// 「基础」这一类的全部内容。kind 只有两种：
// go —— 一整行是按钮，右端箭头；switch —— 整行点不动，右端一颗开关
var CS_GROUPS = [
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
      { kind: 'go', icon: 'globe', name: '时区设置',
        desc: '角色此刻是几点，按这个时区算', value: '跟随系统' },
      { kind: 'switch', icon: 'chat-round-dots', name: '主动回复',
        desc: '你没说话时，角色自己找你' }
    ]
  },
  {
    label: 'Library',
    rows: [
      { kind: 'go', icon: 'sticker-smile', name: '挂载表情包库',
        desc: '角色能发哪些表情', value: '未挂载' },
      { kind: 'go', icon: 'notebook2', name: '挂载局部世界书',
        desc: '只在这条会话里生效的设定', value: '未挂载' }
    ]
  },
  {
    label: 'Voice',
    rows: [
      { kind: 'go', icon: 'soundwave', name: 'MINIMAX 语音克隆',
        desc: '给角色配一把声音，语音条按它读', value: '未配置' }
    ]
  },
  {
    label: 'Data',
    rows: [
      { kind: 'go', icon: 'archive-box', name: '聊天记录管理', desc: '导入、导出、删除' }
    ]
  }
]

var CS_NOTE = '本页只有界面，各项设置暂未接通'

var _csEl = null
var _csBodyEl = null
var _csCoverEl = null
var _csAvatarEl = null
var _csNameEl = null
var _csSubEl = null
var _csBarNameEl = null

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
  _csCoverEl = el.querySelector('.cs-cover-img')
  _csAvatarEl = el.querySelector('.cs-avatar img')
  _csNameEl = el.querySelector('.cs-name')
  _csSubEl = el.querySelector('.cs-sub')
  _csBarNameEl = el.querySelector('.cs-bar-name')

  el.querySelector('.cs-back').addEventListener('click', closeChatSetPage)
  el.addEventListener('click', csTap)
  _csBodyEl.addEventListener('scroll', csPaintStuck, { passive: true })
  return el
}

function csPageHtml() {
  return '<div class="cs-bar"><span class="cs-bar-name"></span></div>' +

         '<button class="cs-back" type="button" aria-label="返回">' +
           '<re-icon icon="chevron-left" size="20"></re-icon>' +
         '</button>' +

         '<div class="ct-body scroll-area">' +
           '<div class="cs-cover">' +
             '<img class="cs-cover-img" src="' + AVATAR_FALLBACK + '" alt="">' +
             '<span class="cs-cover-mask" aria-hidden="true"></span>' +
           '</div>' +

           '<div class="cs-id">' +
             '<span class="cs-avatar"><img src="' + AVATAR_FALLBACK + '" alt=""></span>' +
             '<div class="cs-name"></div>' +
             '<div class="cs-sub"></div>' +
           '</div>' +

           csTabsHtml() +
           csGroupsHtml() +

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
                  (t.lock ? ' is-lock' : '') + '" type="button" role="tab"' +
                  ' aria-selected="' + (i === 0 ? 'true' : 'false') + '"' +
                  ' data-act="cs-tab" data-tab="' + escapeHtml(t.name) + '">' +
              escapeHtml(t.name) +
            '</button>'
  }
  return html + '</div>'
}

function csGroupsHtml() {
  var html = ''
  for (var i = 0; i < CS_GROUPS.length; i++) {
    var g = CS_GROUPS[i]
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
    html += (sw ? '<div class="cs-row is-static">'
                : '<button class="cs-row" type="button" data-act="cs-todo"' +
                  ' data-name="' + escapeHtml(r.name) + '">') +

              '<span class="cs-row-ico"><re-icon icon="' + r.icon + '" size="20"></re-icon></span>' +
              '<span class="cs-row-text">' +
                '<span class="cs-row-name">' + escapeHtml(r.name) + '</span>' +
                '<span class="cs-row-desc">' + escapeHtml(r.desc) + '</span>' +
              '</span>' +

              (sw
                ? '<button class="img-switch" type="button" data-act="cs-switch"' +
                  ' aria-pressed="false" aria-label="' + escapeHtml(r.name) + '"></button>'
                : (r.value
                    ? '<span class="cs-row-value is-empty">' + escapeHtml(r.value) + '</span>'
                    : '') +
                  '<span class="cs-row-go"><re-icon icon="chevron-right" size="16"></re-icon></span>') +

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
  if (name === 'cs-todo') { showToast(act.getAttribute('data-name') + CS_TODO_SUFFIX); return }
}

// 「基础」已经是选中的那一格，点它不做任何事；其余三格只报开发中，滑块不动
function csTapTab(btn) {
  if (btn.classList.contains('is-active')) return
  showToast(btn.getAttribute('data-tab') + CS_TODO_SUFFIX)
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

  // 每次打开都重填。此时页面还在屏幕外，看不到重填的过程
  csPaint(ctFace(c))
  csResetSwitches()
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

// 封面与头像是同一张图：本期还没有「会话封面」这份数据，见 PROMPT/31 §3
function csPaint(face) {
  _csCoverEl.src = face.avatar
  _csAvatarEl.src = face.avatar
  _csNameEl.textContent = face.name
  _csBarNameEl.textContent = face.name
  _csSubEl.textContent = face.chatId ? face.chatId + ' · ' + face.group : face.group
}

// 开关不落库，换一个人打开时不能还留着上一个人的样子
function csResetSwitches() {
  var list = _csEl.querySelectorAll('.cs-row .img-switch')
  for (var i = 0; i < list.length; i++) list[i].setAttribute('aria-pressed', 'false')
}

// 会话页整页关闭时用：本页直接消失，不播滑出动画
function csHideNow() {
  if (!_csEl) return
  _csEl.classList.add('is-swap')
  _csEl.classList.remove('show')
  void _csEl.offsetHeight
  _csEl.classList.remove('is-swap')
  _csEl.setAttribute('aria-hidden', 'true')
}
