// 桌面与 Dock 共用的图标本体尺寸：只有这一处定义，改这里两边同步
var ICON_SIZE = 26

// ===== 应用清单 =====
// 这两个数组现在只是「注册表」（id → 名称/图标）。图标摆在哪一页哪一格由
// home-layout.js 的 homeLayout / homeDock 决定，跟这里的顺序无关。
var APPS = [
  { id: 'chat',    name: 'Chat',     icon: 'chat-round-line' },
  { id: 'profile', name: '档案',      icon: 'folder-files' },
  { id: 'world',   name: '世界设定',   icon: 'notebook2' },
  { id: 'memory',  name: '记忆',      icon: 'heart-unlock' },
  { id: 'tutorial', name: '教程',     icon: 'mortarboard-square' },
  { id: 'music',    name: '音乐',     icon: 'music-slider' },
  { id: 'romance',  name: '恋爱日常',  icon: 'hearts' },
  { id: 'shopping', name: '购物',     icon: 'cart-large4' },
  { id: 'food',     name: '美食',     icon: 'food-tray' },
  { id: 'forum',    name: '论坛',     icon: 'city' },
  { id: 'bank',     name: '曲曲银行',  icon: 'money-wave' },
  { id: 'douyin',   name: '抖音',     icon: 'vinyl' },
  { id: 'phone',    name: '手机',     icon: 'mobile' },
  { id: 'bookstore', name: '书城',    icon: 'palette' },
  { id: 'game',     name: '游戏',     icon: 'cup-star' },
  { id: 'terminal', name: '终端',     icon: 'server2' },
  { id: 'preset',    name: '预设',    icon: 'presentation-play' },
  { id: 'weibo',     name: '微博',    icon: 'panorama' },
  { id: 'companion', name: '陪伴',    icon: 'wineglass' },
  { id: 'track',     name: '轨迹',    icon: 'reel' }
]

var DOCK_APPS = [
  { id: 'settings', name: '设置', icon: 'settings' },
  { id: 'theme',    name: '美化', icon: 'wallpaper' },
  { id: 'sms',      name: '短信', icon: 'chat-minus' }
]

function escapeHtml(str) {
  return String(str == null ? '' : str).replace(/[&<>"']/g, function(ch) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]
  })
}

function homeAppById(id) {
  var all = APPS.concat(DOCK_APPS)
  for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i]
  return null
}

// ===== 渲染 =====
// 节点按 flipId 缓存并复用，不整片 innerHTML 重刷：重刷会毁掉 FLIP 的动画目标，
// 也会让时钟组件每帧重新挂载。homeRenderDesktop() 在拖拽中每帧都会被调用。
var homeElCache = {}
var homeClickBound = false

function homeItemEl(flipId) {
  var rec = homeElCache[flipId]
  return rec ? rec.el : null
}

function homeCreateIconEl(app) {
  var el = document.createElement('div')
  el.className = 'app-icon'
  el.setAttribute('data-app', app.id)
  el.setAttribute('data-flip-id', 'icon:' + app.id)
  el.innerHTML =
    '<div class="icon-bg"><re-icon icon="' + escapeHtml(app.icon) + '" size="' + ICON_SIZE + '"></re-icon></div>' +
    '<div class="icon-label">' + escapeHtml(app.name) + '</div>'
  // 图标皮肤「换图 / 换色 / 改文字」由 beautify.js 打上去。
  // 节点被重建时都会走到这里，所以图标在桌面与 Dock 之间来回也不会掉皮肤
  if (typeof beautyApplyIconSkin === 'function') beautyApplyIconSkin(el, app.id)
  return el
}

function homeCreateDockEl(app) {
  // 名称 span 被 CSS 隐藏，aria-label 保证读屏仍能读到应用名
  var el = document.createElement('div')
  el.className = 'dock-item'
  el.setAttribute('data-app', app.id)
  el.setAttribute('data-flip-id', 'icon:' + app.id)
  el.setAttribute('aria-label', app.name)
  el.innerHTML =
    '<div class="dock-icon-bg"><re-icon icon="' + escapeHtml(app.icon) + '" size="' + ICON_SIZE + '"></re-icon></div>' +
    '<span>' + escapeHtml(app.name) + '</span>'
  if (typeof beautyApplyIconSkin === 'function') beautyApplyIconSkin(el, app.id)
  return el
}

function homeCreateWidgetEl(w) {
  var el = document.createElement('div')
  el.className = 'home-widget'
  el.setAttribute('data-widget-id', w.id)
  el.setAttribute('data-flip-id', 'widget:' + w.id)
  var body = document.createElement('div')
  // is-bare：不要外层玻璃底，给「纸片贴桌面」这类组件用
  body.className = homeWidgetIsBare(w.type) ? 'home-widget-body is-bare' : 'home-widget-body'
  body.setAttribute('data-widget-type', w.type)
  el.appendChild(body)
  homeWidgetMount(body, w)
  return el
}

// variant 变了（图标在桌面/Dock 之间来回）必须重建：两边的 DOM 结构和 class 不一样
function homeAcquireEl(flipId, variant, factory) {
  var rec = homeElCache[flipId]
  if (rec && rec.variant === variant) return rec.el
  if (rec && rec.el.parentNode) rec.el.parentNode.removeChild(rec.el)
  var el = factory()
  homeElCache[flipId] = { el: el, variant: variant }
  return el
}

function homePlaceInGrid(el, parent, row, col, rows, cols) {
  if (el.parentNode !== parent) parent.appendChild(el)
  el.style.gridRow = rows > 1 ? (row + ' / span ' + rows) : String(row)
  el.style.gridColumn = cols > 1 ? (col + ' / span ' + cols) : String(col)
}

function homeEnsurePageSections(strip, count) {
  while (strip.children.length < count) {
    var sec = document.createElement('div')
    sec.className = 'desktop-page'
    strip.appendChild(sec)
  }
}

function homeRenderDesktop() {
  var strip = document.getElementById('desktop-strip')
  var dockEl = document.getElementById('dock-glass')
  if (!strip || !dockEl) return

  var keys = homePageKeys(homeLayout, homeWidgets)
  homeEnsurePageSections(strip, keys.length)

  var alive = {}, i, j, sec, app, el

  for (i = 0; i < keys.length; i++) {
    sec = strip.children[i]
    sec.setAttribute('data-page', keys[i])
    var icons = homeLayout[keys[i]] || []
    for (j = 0; j < icons.length; j++) {
      app = homeAppById(icons[j].id)
      if (!app) continue
      el = homeAcquireEl('icon:' + app.id, 'grid', function () { return homeCreateIconEl(app) })
      homePlaceInGrid(el, sec, icons[j].row, icons[j].col, 1, 1)
      alive['icon:' + app.id] = true
    }
  }

  for (i = 0; i < homeWidgets.length; i++) {
    var w = homeWidgets[i]
    var pageIdx = w.page - 1
    if (pageIdx < 0 || pageIdx >= strip.children.length) continue
    var cells = WIDGET_SIZE_CELLS[w.size]
    if (!cells) continue
    el = homeAcquireEl('widget:' + w.id, 'widget', function () { return homeCreateWidgetEl(w) })
    homePlaceInGrid(el, strip.children[pageIdx], w.row, w.col, cells[0], cells[1])
    el.style.setProperty('--w-rows', cells[0])   // 高度公式要用，见 home-widgets.css
    alive['widget:' + w.id] = true
  }

  for (i = 0; i < homeDock.length; i++) {
    app = homeAppById(homeDock[i])
    if (!app) continue
    el = homeAcquireEl('icon:' + app.id, 'dock', function () { return homeCreateDockEl(app) })
    el.style.gridRow = ''
    el.style.gridColumn = ''
    // Dock 是 flex，顺序即 DOM 顺序，所以每次都按数据顺序重新 append
    dockEl.appendChild(el)
    alive['icon:' + app.id] = true
  }

  for (var k in homeElCache) {
    if (!homeElCache.hasOwnProperty(k) || alive[k]) continue
    if (homeElCache[k].el.parentNode) homeElCache[k].el.parentNode.removeChild(homeElCache[k].el)
    delete homeElCache[k]
  }

  // 先摆完再收空页，否则正在被搬走的节点会跟着页一起被删掉
  while (strip.children.length > keys.length) {
    strip.removeChild(strip.children[strip.children.length - 1])
  }

  homeMeasureMetrics(strip)
  homeRenderPageDots(keys.length)
}

// 实测一个图标的外框，供组件高度/内缩公式使用。
// 必须用 offsetWidth/offsetHeight 而不是 getBoundingClientRect —— 编辑模式下图标在旋转抖动，
// 后者返回的是旋转后的外接矩形，会把尺寸一帧比一帧量大。
function homeMeasureMetrics(strip) {
  var probe = strip.querySelector('.app-icon')
  if (!probe) return
  var bg = probe.querySelector('.icon-bg')
  if (!bg) return
  var h = probe.offsetHeight
  var inset = (probe.offsetWidth - bg.offsetWidth) / 2
  if (h > 0) strip.style.setProperty('--icon-block-h', h + 'px')
  if (inset >= 0) strip.style.setProperty('--icon-inset-x', inset + 'px')
}

function homeRenderPageDots(count) {
  var box = document.getElementById('page-dots')
  if (!box) return
  var current = (typeof homeCurrentPage === 'number') ? homeCurrentPage : 0
  var html = ''
  for (var i = 0; i < count; i++) {
    html += '<span class="page-dot' + (i === current ? ' is-on' : '') + '" data-page-index="' + i + '"></span>'
  }
  box.innerHTML = html
}

function renderHome() {
  var strip = document.getElementById('desktop-strip')
  var dock = document.getElementById('dock-glass')
  // 容器由 HTML 静态提供，这里只填内容。
  // 缺少元素报错 —— 静默 return 会变成"点击后一片空白且无任何提示"。
  if (!strip || !dock) {
    console.error('renderHome: 缺少 #desktop-strip 或 #dock-glass，检查 index.html 的 #app 骨架')
    return
  }

  homeLoadLayout()
  homeRenderDesktop()
  homeWidgetsStartTicking()
  if (typeof homeDragInit === 'function') homeDragInit()

  if (homeClickBound) return
  homeClickBound = true
  // 事件委托，不要给每个图标单独绑
  document.getElementById('home-page').addEventListener('click', function(e) {
    // 编辑模式下点图标不开 app —— 否则拖完松手会顺手打开一个
    if (typeof homeIsEditMode === 'function' && homeIsEditMode()) return
    // 手指挪过的这一下不算点击：组件占地大，在它身上起手翻页很容易顺带开出编辑弹窗
    if (typeof homeTapWasMoved === 'function' && homeTapWasMoved()) return
    var widgetEl = e.target.closest('[data-widget-id]')
    if (widgetEl) {
      openHomeWidgetEdit(widgetEl.getAttribute('data-widget-id'))   // home-widget-edit.js 提供
      return
    }
    var el = e.target.closest('[data-app]')
    if (el) openApp(el.getAttribute('data-app'))
  })
}

// ===== 全局提示横幅 =====
// 节点挂在 #app 下而不是 #home-page —— 全屏页打开时主屏是 visibility: hidden，挂里面就跟着被藏掉
var BANNER_DURATION = 2000
var bannerTimer = null            // 全局唯一计时器，连点时只会有一个在跑

function showToast(text, duration) {
  var banner = document.getElementById('dev-banner')
  // 缺少元素报错 —— 静默 return 会变成"点了什么都不发生且无从排查"
  if (!banner) {
    console.error('showToast: 缺少 #dev-banner，检查 index.html 的 #app 骨架')
    return
  }

  banner.textContent = text

  // 复用同一个横幅：先清掉上一次的隐藏计时器，时间从本次点击重新起算
  if (bannerTimer !== null) clearTimeout(bannerTimer)
  banner.classList.add('show')

  // 隐藏只认计时器，不依赖 transitionend / animationend —— 动画被跳过时那些事件不一定触发
  bannerTimer = setTimeout(function() {
    banner.classList.remove('show')
    bannerTimer = null
  }, duration || BANNER_DURATION)
}

function showDevBanner(appName) {
  showToast(appName + '功能开发中')
}

// ===== 应用登记表 =====
// 一个应用一行，装着「代码在哪一包、入口叫什么、卸载时摘哪些节点清哪些引用」。
// 页面代码是点下去才加载的、返回主屏就卸的（《39》§5）。
//
//   mod    loader.js 清单里的包名
//   open   入口函数名。解析期它多半还不存在，所以只能存名字不能存引用
//   pages  这个应用往 #app 下建过的所有根节点，卸载时按这些选择器摘
//   refs   这个应用缓着节点引用的全局变量前缀，卸载时按前缀置空
//   keep   可选，返回 true 就这一次不卸（音乐在放歌）
//   clean  可选，模块自己那点额外的收尾（撤 blob 地址、清内存缓存）
var APP_ENTRY = {
  chat: {
    mod: 'chat-core', open: 'openChatApp',
    // .ct-page 是个共用外壳：主页面、编辑资料、会话设置、四个美化页、钱包、收藏都带着它。
    // 聊天拆成三包之后，卸载仍然按「应用」整体来 —— 回到主屏就把三包建过的页一起摘掉
    pages: ['.ct-page', '.cr-page', '.cv-page'],
    refs: ['_ct', '_cv', '_cr', '_cs', '_cw', '_cf'],
    clean: 'chatUnloadClean'
  },
  settings: {
    mod: 'settings', open: 'openSettings',
    // ⚠️ 不能写 '.api-page' —— 那是好几个页共用的外壳类，会把 L1 的主题样式页
    // 和别的应用的页一起摘掉。setting-api.js 的那张页专门加了 .api-set-page 认它
    pages: ['.settings-page', '.api-set-page', '.voice-page', '.image-page',
            '.ds-page', '.pv-page', '.ver-page', '.font-page'],
    refs: ['_settings', '_api', '_voice', '_img', '_ds', '_pv', '_ver', '_font']
  },
  profile:  { mod: 'profile',  open: 'openProfilePage',
    pages: ['.pf-page', '.pf-detail', '.px-modal'], refs: ['_pf', '_px'] },
  world:    { mod: 'world',    open: 'openWorldPage',
    pages: ['.wb-page', '.wb-detail'], refs: ['_wb'] },
  theme:    { mod: 'theme',    open: 'openBeautyPage',
    pages: ['.beauty-page'], refs: ['_bt'] },
  music:    {
    mod: 'music', open: 'openMusicPage',
    pages: ['.mu-page', '.mu-list-page', '.mu-search-page', '.mu-player-page', '.mu-bar', '.mu-layer'],
    refs: ['_mu'], keep: 'muHoldPage'
  },
  terminal: { mod: 'terminal', open: 'openTerminalPage',
    pages: ['.tm-page'], refs: ['_tm', '_mcp'] },
  preset:   { mod: 'preset',   open: 'openPresetPage',
    pages: ['.ps-page', '.ps-detail'], refs: ['_ps'] }
}

// ===== 打开应用 =====
// **必须先加载完再打开**：openXxxPage() 会建 DOM、填数据、强制回流一次之后才播滑入，
// 所以滑入动画的第一帧就是最终的样子。抢在加载完之前打开就会闪
var _openAppBusy = ''            // 正在等哪个应用的包，空串表示没有

function openApp(appId) {
  var app = homeAppById(appId)
  if (!app) return                // 找不到就静默忽略，不能显示错误的名称

  var entry = APP_ENTRY[appId]
  if (!entry) { showDevBanner(app.name); return }    // 还没做的应用走「功能开发中」横幅

  // 线上只留图标不给进，本地调试照常打开（IS_LOCAL 见 api-base.js）
  if (appId === 'preset' && !IS_LOCAL) return

  appUnloadCancel(appId)          // 刚退出又点回来：把还没执行的卸载撤掉，省一次重建

  if (qpReady(entry.mod)) { window[entry.open](); return }

  if (_openAppBusy) return        // 正在等另一个包，这一下忽略：不排队，也不重复发请求
  _openAppBusy = appId
  qpLoad(entry.mod, function() {
    _openAppBusy = ''
    window[entry.open]()
  }, function() {
    _openAppBusy = ''
    showToast('打开失败，请检查网络')
  })
}

// ===== 返回主屏后卸载 =====
// 卸的是 DOM、blob 地址与计时器，**不是 js** —— 已经执行过的脚本浏览器没有接口卸载。
// 省下的是手机上真正占大头的那部分（《39》§5.2）。
var APP_UNLOAD_DELAY = 400       // 滑出动画 300ms + 100ms 余量，播完再摘，否则页面当场消失
var _appUnloadTimers = {}

// 各应用的顶层 closeXxxPage() 末尾调它。回到主屏才算退出，二级页返回一级页不算
function appUnload(appId) {
  var entry = APP_ENTRY[appId]
  if (!entry) return
  appUnloadCancel(appId)
  _appUnloadTimers[appId] = setTimeout(function() {
    delete _appUnloadTimers[appId]
    appUnloadNow(appId)
  }, APP_UNLOAD_DELAY)
}

function appUnloadCancel(appId) {
  if (!_appUnloadTimers[appId]) return
  clearTimeout(_appUnloadTimers[appId])
  delete _appUnloadTimers[appId]
}

function appUnloadNow(appId) {
  var entry = APP_ENTRY[appId]
  if (!entry) return
  // 音乐在放歌时整页留着：把 <audio> 连同页面一起摘掉，歌就断了
  if (entry.keep && typeof window[entry.keep] === 'function' && window[entry.keep]()) return
  if (entry.clean && typeof window[entry.clean] === 'function') window[entry.clean]()
  appDropPages(entry.pages)
  appDropRefs(entry.refs)
}

function appDropPages(list) {
  var app = document.getElementById('app')
  if (!app || !list) return
  for (var i = 0; i < list.length; i++) {
    var els = app.querySelectorAll(list[i])
    for (var j = 0; j < els.length; j++) {
      if (els[j].parentNode) els[j].parentNode.removeChild(els[j])
    }
  }
}

// 按前缀把缓着节点的全局变量置空。
// **不置空等于白摘**：那棵被摘掉的树只要还有一个 _xxxEl 拽着，就一直留在内存里，
// 而各页缓的引用有几十上百个（world.js 一个文件就有 49 个）。
//
// 只认「值是元素节点」的那些，所以 _ctAccount / _cvAll / _btIconImgs 这类数据缓存碰不到 ——
// 它们该留着，下次打开还要用。数组与对象里装的是节点时整个清空。
// 这样写而不是逐个列名：逐个列的那份，谁加一个新引用忘了补，就会静默漏掉一整棵树
function appDropRefs(prefixes) {
  if (!prefixes) return
  var keys = Object.keys(window)
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i]
    if (k.charAt(0) !== '_') continue
    var hit = false
    for (var p = 0; p < prefixes.length; p++) {
      if (k.indexOf(prefixes[p]) === 0) { hit = true; break }
    }
    if (!hit) continue

    var v = window[k]
    if (appIsEl(v)) { window[k] = null; continue }
    if (!appHoldsEl(v, 0)) continue
    window[k] = Object.prototype.toString.call(v) === '[object Array]' ? [] : {}
  }
}

function appIsEl(v) {
  return !!v && typeof v === 'object' && v.nodeType === 1
}

// 这一坨里有没有藏着节点。要往下走两层：
// 一层是 _ctPanelEls 那种 { 名字: 节点 }，两层是 _settingsGroupEls 那种
// [{ el: 节点, rows: [节点…] }] —— 只查一层的话后者一个都认不出来，
// 那四棵被摘下来的组还被它拽在内存里
function appHoldsEl(v, depth) {
  if (appIsEl(v)) return true
  if (depth > 1 || !v || typeof v !== 'object') return false
  for (var k in v) {
    if (!Object.prototype.hasOwnProperty.call(v, k)) continue
    if (appHoldsEl(v[k], depth + 1)) return true
  }
  return false
}
