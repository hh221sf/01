// 桌面小组件的定义与渲染。尺寸表在 home-layout.js（WIDGET_SIZE_CELLS）。
// 加新组件只要往 HOME_WIDGET_TYPES 添一条并挑一个现成尺寸，拖拽算法不用动。

var HOME_WIDGET_TICK_MS = 1000
var homeWidgetTimer = null

var WEEKDAY_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

function pad2(n) { return (n < 10 ? '0' : '') + n }

// ===== 出厂内容 =====
// 必须定义在 HOME_WIDGET_TYPES 之前：下面 edit 表里的 def 是解析期就要取到的值，
// 写在后面拿到的是 undefined。
// 改这里即刻生效，不用清 home.widgets —— 组件只有被用户改过的字段才会写进 config
var POLAROID_PHOTO = 'icon/ava/00.jpg'

var DIARY_AVATAR = 'icon/ava/00.jpg'
var DIARY_DEFAULT_TITLE = '⁺°.Cookie Diary'
var DIARY_DEFAULT_HANDLE = '吃一口曲奇'

var CHATBOX_MSG_IN = '我說許願天使降臨'
var CHATBOX_MSG_OUT = '所以我出現了'
var CHATBOX_PLACEHOLDER = 'Love is always stronger than pain'
var CHATBOX_AVATAR = 'icon/ava/00.jpg'

// mount 只在结构变化时跑；tick 每秒只改文本，不动 DOM 结构（重排会打断拖拽动画）
//
// edit 是「点组件弹出的编辑表单」的字段表，home-widget-edit.js 照它生成控件：
//   type: 'image' 走头像弹窗，'text' 是单行输入框；def 是留空时回落的出厂值。
// 加字段只要往 edit 里添一条、再在 mount 里用 v.<key>，弹窗那边不用改。
var HOME_WIDGET_TYPES = {
  // 拍立得 2x2：别针 + 双层相纸，纯装饰。
  // bare 表示不要外层那块玻璃底 —— 它要的就是「纸直接贴在桌面上」
  polaroid: {
    name: '拍立得',
    size: '2x2',
    bare: true,
    edit: [
      { key: 'photo', type: 'image', label: '照片', def: POLAROID_PHOTO }
    ],
    mount: function (el, widget) {
      var v = homeWidgetValues(widget)
      el.innerHTML =
        '<div class="wg-pola">' +
          '<div class="wg-pola-stack">' +
            '<div class="wg-pola-back"></div>' +
            '<div class="wg-pola-card">' +
              '<div class="wg-pola-photo">' +
                '<img src="' + escapeHtml(v.photo) + '" alt="">' +
              '</div>' +
            '</div>' +
            // 别针压在相纸之上，探出顶边
            // 三段回折的一笔画；viewBox 的宽高比 30:64 就是别针的胖瘦，改它会走形
            '<svg class="wg-pola-clip" viewBox="0 0 30 64" fill="none" stroke="currentColor"' +
                ' stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">' +
              // 一路向内收的螺旋，三段半圆同向（sweep=1），任何两笔都不相交：
              // 起点(6,48)往上 → 顶部大弧 → 下来 → 底部弧 → 上去 → 顶部小弧 → 收到最里面的端点(18,46)。
              // 四条竖线 6/12/18/24 必须等距，靠太近会糊成一条粗线
              '<path d="M6 48 L6 14 A9 9 0 0 1 24 14 L24 54 A6 6 0 0 1 12 54 L12 24 A3 3 0 0 1 18 24 L18 46"/>' +
            '</svg>' +
          '</div>' +
        '</div>'
    }
  },

  // 日记卡片 2x4：左上时间 + 右上日期，中间圆形头像，下面标题与昵称。
  // 时间和日期每秒自刷，不进 edit 表。
  calendar: {
    name: '日记卡片',
    size: '2x4',
    live: true,
    edit: [
      { key: 'avatar', type: 'image', label: '头像', def: DIARY_AVATAR },
      { key: 'title', type: 'text', label: '标题', def: DIARY_DEFAULT_TITLE },
      { key: 'handle', type: 'text', label: '昵称', def: DIARY_DEFAULT_HANDLE }
    ],
    mount: function (el, widget) {
      var v = homeWidgetValues(widget)
      el.innerHTML =
        '<div class="wg-diary">' +
          '<div class="wg-diary-top">' +
            '<span class="wg-diary-left">' +
              '<b class="wg-diary-time" data-diary-time>--:--</b>' +
              '<i class="wg-diary-sec" data-diary-sec>--</i>' +
            '</span>' +
            '<b class="wg-diary-date" data-diary-date>--</b>' +
          '</div>' +
          '<div class="wg-diary-avatar">' +
            '<img class="wg-diary-img" src="' + escapeHtml(v.avatar) + '" alt="">' +
          '</div>' +
          '<div class="wg-diary-title">' + escapeHtml(v.title) + '</div>' +
          '<div class="wg-diary-handle">@' + escapeHtml(v.handle) + '</div>' +
        '</div>'
    },
    tick: function (el) {
      var d = new Date()
      var t = el.querySelector('[data-diary-time]')
      var s = el.querySelector('[data-diary-sec]')
      var dt = el.querySelector('[data-diary-date]')
      if (t) t.textContent = pad2(d.getHours()) + ':' + pad2(d.getMinutes())
      if (s) s.textContent = pad2(d.getSeconds())
      if (dt) dt.textContent = pad2(d.getMonth() + 1) + '.' + pad2(d.getDate())
    }
  },

  // 韩系对话 2x4：来信气泡 / 去信气泡 / 小菜单 / 输入栏，四层平铺。
  // 纯装饰，不接聊天数据；菜单的 Paste / Share 和三颗爱心是版式的一部分，不做成可改。
  // 同样是 bare —— 四层元素各自带白底，再套一块玻璃会糊成一坨
  chatbox: {
    name: '韩系对话',
    size: '2x4',
    bare: true,
    edit: [
      { key: 'avatarIn', type: 'image', label: '对方头像', def: CHATBOX_AVATAR },
      { key: 'avatarOut', type: 'image', label: '我方头像', def: CHATBOX_AVATAR },
      { key: 'msgIn', type: 'text', label: '对方气泡', def: CHATBOX_MSG_IN },
      { key: 'msgOut', type: 'text', label: '我方气泡', def: CHATBOX_MSG_OUT },
      { key: 'placeholder', type: 'text', label: '输入栏', def: CHATBOX_PLACEHOLDER }
    ],
    mount: function (el, widget) {
      var v = homeWidgetValues(widget)
      el.innerHTML =
        '<div class="wg-chat">' +
          '<div class="wg-chat-row">' +
            chatboxAvatarHtml(v.avatarIn) +
            '<span class="wg-chat-bubble">' + escapeHtml(v.msgIn) + '</span>' +
          '</div>' +
          '<div class="wg-chat-row is-out">' +
            '<span class="wg-chat-bubble">' + escapeHtml(v.msgOut) + '</span>' +
            chatboxAvatarHtml(v.avatarOut) +
          '</div>' +
          '<div class="wg-chat-row">' +
            '<span class="wg-chat-menu">' +
              '<span class="wg-chat-menu-item">Paste</span>' +
              '<span class="wg-chat-menu-sep"></span>' +
              '<span class="wg-chat-menu-ico">' +
                '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"' +
                    ' stroke-linecap="round" stroke-linejoin="round">' +
                  '<path d="M2 7 V4.5 A2.5 2.5 0 0 1 4.5 2 H7"/>' +
                  '<path d="M13 2 H15.5 A2.5 2.5 0 0 1 18 4.5 V7"/>' +
                  '<path d="M18 13 V15.5 A2.5 2.5 0 0 1 15.5 18 H13"/>' +
                  '<path d="M7 18 H4.5 A2.5 2.5 0 0 1 2 15.5 V13"/>' +
                  '<path d="M6.6 10 H13.4"/>' +
                '</svg>' +
              '</span>' +
              '<span class="wg-chat-menu-sep"></span>' +
              '<span class="wg-chat-menu-item">Share</span>' +
              '<span class="wg-chat-menu-sep"></span>' +
              '<span class="wg-chat-menu-ico">' +
                '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8"' +
                    ' stroke-linecap="round" stroke-linejoin="round">' +
                  '<path d="M7.5 4 L13.5 10 L7.5 16"/>' +
                '</svg>' +
              '</span>' +
            '</span>' +
          '</div>' +
          '<div class="wg-chat-input">' +
            chatboxHeartHtml(false) +
            '<span class="wg-chat-field">' + escapeHtml(v.placeholder) + '</span>' +
            chatboxHeartHtml(true) +
            chatboxHeartHtml(false) +
          '</div>' +
        '</div>'
    }
  }
}

// 两条气泡各自一张头像，出厂时是同一张
function chatboxAvatarHtml(src) {
  return '<span class="wg-chat-ava"><img src="' + escapeHtml(src) + '" alt=""></span>'
}

// deep 是输入栏右侧靠里那颗：三颗一样大，只有它的颜色深一档
function chatboxHeartHtml(deep) {
  return '<span class="wg-chat-heart' + (deep ? ' is-deep' : '') + '">' +
    '<svg viewBox="0 0 24 22" fill="currentColor">' +
      '<path d="M12 20.6 C12 20.6 2 14.2 2 8 A5.6 5.6 0 0 1 12 4.4 A5.6 5.6 0 0 1 22 8' +
        ' C22 14.2 12 20.6 12 20.6 Z"/>' +
    '</svg>' +
  '</span>'
}

// 2x2 原本是时钟，改成拍立得后类型名跟着换。
// 不做这层映射，老存档里的 type:'clock' 会过不了归一化，那个组件会被静默丢掉。
var HOME_WIDGET_TYPE_ALIAS = { clock: 'polaroid' }

function homeWidgetResolveType(type) {
  return HOME_WIDGET_TYPE_ALIAS[type] || type
}

function homeWidgetIsBare(type) {
  var def = HOME_WIDGET_TYPES[type]
  return !!(def && def.bare)
}

function homeWidgetTypeExists(type) {
  return !!HOME_WIDGET_TYPES[type]
}

function homeWidgetDefaultSize(type) {
  var def = HOME_WIDGET_TYPES[type]
  return def ? def.size : '2x2'
}

function homeWidgetFields(type) {
  var def = HOME_WIDGET_TYPES[type]
  return (def && def.edit) || []
}

// mount 取值的唯一入口：config 里有就用它，空字符串 / 没这一项都回落到出厂值。
// 「留空 = 恢复默认」这条约定就是靠这里成立的，编辑弹窗那边不另做处理。
function homeWidgetValues(widget) {
  var fields = homeWidgetFields(widget && widget.type)
  var cfg = (widget && widget.config) || {}
  var out = {}
  for (var i = 0; i < fields.length; i++) {
    var f = fields[i]
    var v = cfg[f.key]
    out[f.key] = (typeof v === 'string' && v !== '') ? v : f.def
  }
  return out
}

// 渲染层调用：把一个组件实例的内容填进壳里
function homeWidgetMount(el, widget) {
  var def = HOME_WIDGET_TYPES[widget.type]
  if (!def) { el.innerHTML = ''; return }
  def.mount(el, widget)
  if (def.tick) def.tick(el, widget)
}

// 全局一个计时器刷所有活组件，不要每个组件各起一个
function homeWidgetsStartTicking() {
  if (homeWidgetTimer !== null) return
  homeWidgetTimer = setInterval(function () {
    var nodes = document.querySelectorAll('.home-widget-body[data-widget-type]')
    for (var i = 0; i < nodes.length; i++) {
      var def = HOME_WIDGET_TYPES[nodes[i].getAttribute('data-widget-type')]
      if (def && def.live && def.tick) def.tick(nodes[i])
    }
  }, HOME_WIDGET_TICK_MS)
}
