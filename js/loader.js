// ===== 按需加载器 =====
// 设计与理由见 PROMPT/39_按需加载与开机准备.md §3
//
// index.html 里现在只剩 base.css / boot.css / loader.js / boot.js 四件，
// 其余全部由这里在运行时注入。**所有业务文件的版本号只写在本文件的清单里**，
// 改了哪个文件就把清单里那一行的 ?v= 加一。
//
// 两条绝对不能破的规矩：
//   1. 动态插入的 <script> 必须显式 async = false，否则执行顺序不确定，
//      解析期依赖（setting-version 早于 settings 等）会随机断掉，且只在慢网复现。
//   2. <link> 必须按 QP_CSS_ORDER 定位插入，不能 append 了事 —— 注入顺序等于
//      用户的点击顺序，直接 append 会让后进的页把先进的页样式盖掉。

// ===== 层叠顺序表 =====
// 就是改造前 index.html 里那 29 条 link 的顺序，**注释里那些「必须排在 X 之后」
// 全部由这张表承载**。新增 css 一定要往这里加，忘了加会被排到最末尾，
// 多数时候看不出问题，个别时候盖掉别人。
var QP_CSS_ORDER = [
  'css/base.css',
  'css/boot.css',
  'css/home.css',
  'css/home-widgets.css',        // 复用 home.css 的玻璃材质选择器
  'css/home-widget-edit.css',
  'css/settings.css',
  'css/setting-api.css',
  'css/setting-version.css',
  'css/setting-privacy.css',     // 复用 setting-api.css 的页壳与顶栏
  'css/setting-data.css',        // 同上
  'css/avatar-picker.css',
  'css/profile.css',             // 复用 setting-api.css 的弹窗 / 卡槽 / 输入框
  'css/profile-export.css',      // 复用 setting-api.css 的按钮
  'css/world.css',               // 复用 setting-api.css 的公共部件
  'css/chat/chat-register.css',  // 复用 setting-api.css 的输入框 / 按钮
  'css/chat/chat-main.css',      // 复用上面两个
  'css/chat/chat-room.css',      // chat-main.css 的下一级
  'css/chat/chat-set.css',       // 复用 chat-main.css + setting-api.css
  'css/chat/chat-set-avatar.css',// 复用 chat-room.css + setting-api.css
  'css/chat/chat-set-wall.css',  // 同上
  'css/chat/chat-set-bubble.css',// 同上，色块借 beautify.css 的 .bt-sw
  'css/chat/chat-set-voice.css', // 复用 setting-api.css + chat-set.css
  'css/chat/chat-wallet.css',    // 复用 chat-main.css
  'css/chat/chat-fav.css',       // 同上
  'css/music.css',               // 复用 setting-api.css
  'css/terminal.css',            // 同上
  'css/preset.css',              // 同上
  'css/beautify.css',            // 复用 settings.css + setting-api.css
  'css/setting-theme.css'        // 要盖 home.css / home-widgets.css 的玻璃材质，必须最后
]

// ===== 模块清单 =====
// l1（开机必需）/ avatar（共享的取头像弹窗）/ idle（主屏出来后空闲加载）+ 一个应用一包。
var QP_MODULES = {

  // 开屏动画期间加载。**加载完并套用完，开屏层才允许淡出**
  'l1': {
    css: [
      'css/home.css?v=1.5.0',
      'css/home-widgets.css?v=1.7.0',
      'css/setting-theme.css?v=1.4.0'
    ],
    js: [
      // scroll-guard 排最前：只在 document 上挂一个捕获监听，越早注册越不漏掉开机途中的滚动
      'js/scroll-guard.js?v=1.0.0',
      // 图标库：图标数据内联，版本号锁死。开屏页不用图标，但主屏渲染前必须到位
      'https://unpkg.com/reicon@1/cdn/reicon.js',
      // api-base 必须排在 app-auth 之前：后者一加载就用 apiUrl() 发请求
      'js/api-base.js?v=1.1.0',
      'auth/app-auth.js?v=1.1.0',
      // store 一加载就开始装载 IndexedDB，其余模块的读写都要等它的 storeReady()
      'js/store.js?v=3.0.0',
      'js/asset-store.js?v=1.0.0',
      // setting-theme 一就绪就往 <html> 上打主题属性
      'js/setting-theme.js?v=1.1.0',
      'js/home-layout.js?v=1.5.0',
      'js/home-widgets.js?v=1.6.0',
      'js/home.js?v=1.14.0',
      // 两个开机恢复层：只管把上次选的字体 / 壁纸 / 图标皮肤套上，页面本体在各自的应用包里。
      // beautify-core 要用 home.js 的 homeAppById()，排在它之后
      'js/font-core.js?v=1.0.0',
      'js/beautify-core.js?v=1.0.0'
    ]
  },

  // 取头像的共享弹窗。档案 / 音乐 / 聊天 / 桌面组件编辑都调它的同一个单例，
  // 所以它是一个**真依赖**，单独成包；解析顺序上必须排在 profile.js 之前
  'avatar': {
    css: ['css/avatar-picker.css?v=1.2.0'],
    js: ['js/avatar-picker.js?v=1.1.0']
  },

  // 主屏出来之后偷偷加载：都是「用户第一次长按 / 第一次点组件」才用得上的，
  // 不属于任何一个应用。**别往这里塞应用要用的东西** —— 它是各应用包的间接依赖，
  // 塞进来的文件会跟着每个应用一起被拉走
  'idle': {
    deps: ['avatar'],           // 组件编辑那张卡要调 openAvatarPicker()
    css: ['css/home-widget-edit.css?v=1.0.0'],
    js: [
      // home-drag 必须排在 home.js 之后：每帧让位后要调 homeRenderDesktop()
      'js/home-drag.js?v=1.1.0',
      'js/home-widget-edit.js?v=1.0.0',
      'js/sw-register.js?v=1.0.0'
    ]
  },

  // ===== 一个应用一包（P1）=====
  // deps 里的跨包调用是实测出来的，不是拍脑袋写的：
  //   chat  → profile / world / settings / avatar / preset
  //   world → profile（pfNameOf / pfNormalizeList）
  //   music → profile（pfAvatar）/ avatar（openAvatarPicker）
  //   profile → settings（apiApplyRowCorners / apiBindEye）/ avatar
  //   terminal → settings（apiKeyFieldHtml / apiBindEye）
  // 加了新的跨包调用，deps 一定要跟着补 —— 不补的表现是「点开某个页，某个按钮一按就没反应」，
  // 而且只在「没先进过另一个应用」时复现

  'settings': {
    css: [
      'css/settings.css?v=1.2.0',
      'css/setting-api.css?v=1.4.2',
      'css/setting-version.css?v=1.1.0',
      'css/setting-privacy.css?v=1.0.0',
      'css/setting-data.css?v=1.3.0'
    ],
    js: [
      // setting-version 必须排在 settings 之前：SETTINGS_GROUPS 解析期就要读 VERSION_NO
      'js/setting-version.js?v=1.1.0',
      'js/setting-privacy.js?v=1.0.0',
      'js/setting-data.js?v=2.0.0',
      'js/setting-data-io.js?v=2.0.0',
      'js/settings.js?v=1.12.0',
      'js/setting-api.js?v=1.4.0',
      // setting-image 复用 setting-api 的公共件与 API_* 常量
      'js/setting-image.js?v=1.0.0'
    ]
  },

  'profile': {
    deps: ['settings', 'avatar'],
    css: ['css/profile.css?v=1.3.1', 'css/profile-export.css?v=1.0.0'],
    js: [
      'js/profile.js?v=1.4.0',
      // profile-export 要用 profile.js 的 pfNameOf() / pfTypeLabel()
      'js/profile-export.js?v=1.1.0'
    ]
  },

  'world': {
    deps: ['profile'],
    css: ['css/world.css?v=1.7.1'],
    js: ['js/world.js?v=1.2.2']
  },

  'theme': {
    // 美化页本体。数据与套用在 L1 的 beautify-core 里，这里只有页面
    css: ['css/beautify.css?v=1.6.0'],
    js: ['js/beautify.js?v=1.5.0']
  },

  'music': {
    deps: ['profile', 'avatar'],
    css: ['css/music.css?v=1.4.1'],
    js: [
      // music-net 不碰 DOM，必须排在 music.js 之前
      'js/music-net.js?v=1.0.0',
      'js/music.js?v=1.4.1'
    ]
  },

  'terminal': {
    deps: ['settings'],
    css: ['css/terminal.css?v=1.0.0'],
    js: [
      'js/mcp/mcp-client.js?v=1.0.0',
      // mcp-oauth 要用 mcp-client 的 mcpError() / mcpAssign() / MCP_CLIENT_INFO
      'js/mcp/mcp-oauth.js?v=1.0.0',
      'js/terminal.js?v=1.0.0'
    ]
  },

  // 预设页自己就是一个应用，同时也是聊天那一路拼提示词的来源（chat-ai 调 psAssemble），
  // 所以它是 chat 的依赖，会排在 chat 那几个文件**前面**加载 —— 与改造前的顺序正好相反。
  // 之所以不要紧：它反过来读账号 / 好友 / 消息的那三处全用 typeof 守着，
  // 顶层只有 PS_* 常量，解析期一个 chat 的符号都不碰
  'preset': {
    deps: ['profile', 'world'],
    css: ['css/preset.css?v=1.1.0'],
    js: [
      // preset-seed 只有常量与默认段落表，必须排在 preset.js 之前
      'js/preset-seed.js?v=1.3.2',
      'js/preset.js?v=1.4.0'
    ]
  },

  // ===== 聊天拆三段（P2）=====
  // 点 Chat 只加载 chat-core，点某条会话行才加载 chat-view，点钱包才加载 chat-wallet。
  // 拆得开的前提是 chat-msg.js：会话行要的摘要与时间原本在 chat-room.js 那三千行里

  'chat-core': {
    deps: ['settings', 'avatar', 'profile'],
    css: ['css/chat/chat-register.css?v=1.2.0', 'css/chat/chat-main.css?v=1.7.0'],
    js: [
      // chat-msg 必须排在 chat-main 之前：会话行渲染就要 cvLast() / cvSummary()
      'js/chat/chat-msg.js?v=2.0.0',
      'js/chat/chat-register.js?v=1.2.0',
      'js/chat/chat-main.js?v=1.12.0'
    ]
  },

  // 会话页那一整套：气泡、四个美化页、真语音、收藏、魔法棒。
  // world / preset 是魔法棒拼提示词要的，跟着这一半走 —— 没进过会话就不会被拉下来
  'chat-view': {
    deps: ['chat-core', 'world', 'preset'],
    css: [
      'css/chat/chat-room.css?v=2.16.0',
      'css/chat/chat-set.css?v=1.2.0',
      'css/chat/chat-set-avatar.css?v=1.0.0',
      'css/chat/chat-set-wall.css?v=1.0.0',
      'css/chat/chat-set-bubble.css?v=1.0.1',
      'css/chat/chat-set-voice.css?v=1.1.0',
      'css/chat/chat-fav.css?v=1.0.0'
    ],
    js: [
      // chat-room 要用 chat-main 的 ctFindContact() / ctFace() / ctRenderChats()
      'js/chat/chat-room.js?v=3.1.0',
      'js/chat/chat-set.js?v=1.6.0',
      'js/chat/chat-set-avatar.js?v=1.0.2',
      'js/chat/chat-set-wall.js?v=1.0.2',
      'js/chat/chat-set-bubble.js?v=1.0.2',
      'js/chat/chat-set-voice.js?v=1.1.0',
      'js/chat/chat-voice-tts.js?v=1.1.0',
      // chat-fav 要用 chat-room 的 cvRcRows() 与 chat-msg 的 cvNormalizeMsg() / cvSummary()
      'js/chat/chat-fav.js?v=1.0.0',
      // ai-inbox 与 service.js 共用同一份，改了它要同步改 service.js 里那句 importScripts
      'js/chat/ai-inbox.js?v=1.0.0',
      'js/chat/chat-ai.js?v=1.4.0'
    ]
  },

  'chat-wallet': {
    deps: ['chat-core'],
    css: ['css/chat/chat-wallet.css?v=1.2.0'],
    js: ['js/chat/chat-wallet.js?v=1.2.0']
  }
}

// 空闲预取的顺序：常用的排前面。断网 / 省流量时整个跳过（见 qpPrefetch）
var QP_PREFETCH = ['chat-core', 'settings', 'chat-view', 'profile', 'theme', 'world', 'music', 'terminal']

var QP_CSS_TIMEOUT = 3000        // 个别浏览器在 304 时不触发 link.onload，超时按成功处理

// 每个文件一条记录：{ state: 'loading' | 'ready', waiters: [] }。
// 以文件为单位而不是以模块为单位，重复依赖天然去重
var _qpFiles = {}
var _qpPrefetched = {}           // 已经发过 prefetch 的，多个包共用同一个文件时不重复发

function qpHas(obj, k) {
  return Object.prototype.hasOwnProperty.call(obj, k)
}

// ===== 清单展开 =====
// 深度优先，依赖排在自己前面；同一个模块只展开一次
function qpExpand(names, seen, out) {
  for (var i = 0; i < names.length; i++) {
    var name = names[i]
    if (seen[name]) continue
    seen[name] = true

    var mod = qpHas(QP_MODULES, name) ? QP_MODULES[name] : null
    if (!mod) {
      // 名字打错了要当失败处理，绝不能当成「零个文件、加载成功」——
      // 那样调用方会接着去调一个根本不存在的 openXxxPage()，当场炸在用户脸上
      console.error('qpLoad: 清单里没有「' + name + '」')
      out.missing = true
      continue
    }
    if (mod.deps) qpExpand(mod.deps, seen, out)
    if (mod.css) out.css = out.css.concat(mod.css)
    if (mod.js) out.js = out.js.concat(mod.js)
  }
  return out
}

function qpPlan(names) {
  return qpExpand(names, {}, { css: [], js: [], missing: false })
}

// ===== css：按顺序表定位插入 =====
function qpCssIndex(href) {
  var path = href.split('?')[0]
  for (var i = 0; i < QP_CSS_ORDER.length; i++) {
    if (QP_CSS_ORDER[i] === path) return i
  }
  // 没登记的排到最末尾。报出来 —— 静默 append 的后果是「样式偶尔被盖掉」，最难查
  console.error('qpCssIndex: 「' + path + '」没登记在 QP_CSS_ORDER 里，已排到最后')
  return QP_CSS_ORDER.length
}

// 找到第一个序号比自己大的已注入节点，插在它前面。
// base.css / boot.css 是 index.html 里的静态节点，不带 data-qp-css，
// 注入的一律排在它们之后 —— 它们本来就是顺序表的头两位
function qpInsertCss(link, idx) {
  var all = document.head.querySelectorAll('link[data-qp-css]')
  for (var i = 0; i < all.length; i++) {
    if (parseInt(all[i].getAttribute('data-qp-css'), 10) > idx) {
      document.head.insertBefore(link, all[i])
      return
    }
  }
  document.head.appendChild(link)
}

// 等浏览器画完一帧。**这一步不能省**：<head> 里的 <link rel=stylesheet> 一律阻塞渲染，
// 动态插进去的也一样 —— 在首帧之前插，等于把开屏页又挡在 L1 的那几张 css 后面，
// 整个 P0 就白做了。双 rAF 之后再插，开屏页已经画出来了，怎么挡都挡不到它。
//
// 计时器兜底不是保险：页面在后台标签页里时 rAF 根本不触发，只靠它会永远不加载
function qpAfterPaint(cb) {
  var called = false
  function go() {
    if (called) return
    called = true
    cb()
  }
  setTimeout(go, 50)
  if (window.requestAnimationFrame) {
    requestAnimationFrame(function() { requestAnimationFrame(go) })
  }
}

function qpStartCss(href, settle) {
  var idx = qpCssIndex(href)
  var link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = href
  link.setAttribute('data-qp-css', String(idx))

  var timer = setTimeout(function() { settle(true) }, QP_CSS_TIMEOUT)
  function once(ok) {
    clearTimeout(timer)
    settle(ok)
  }
  link.onload = function() { once(true) }
  link.onerror = function() { once(false) }

  qpAfterPaint(function() { qpInsertCss(link, idx) })
  return link
}

// ===== js：async = false 保执行顺序 =====
function qpStartJs(src, settle) {
  var s = document.createElement('script')
  // ⚠️ 这一行是整个加载器最要紧的一行。动态插入的 script 默认 async = true，
  // 执行顺序不确定；写成 false 才会按插入顺序执行
  s.async = false
  s.src = src
  s.onload = function() { settle(true) }
  s.onerror = function() { settle(false) }
  document.body.appendChild(s)
  return s
}

// ===== 一个文件 =====
function qpFile(href, kind, done) {
  var rec = qpHas(_qpFiles, href) ? _qpFiles[href] : null

  if (rec && rec.state === 'ready') { done(true); return }
  if (rec && rec.state === 'loading') { rec.waiters.push(done); return }

  rec = { state: 'loading', waiters: [done], node: null }
  _qpFiles[href] = rec

  var settled = false
  function settle(ok) {
    if (settled) return
    settled = true

    var list = rec.waiters
    rec.waiters = []
    if (ok) {
      rec.state = 'ready'
    } else {
      // 失败要能重试：把记录抹掉、节点摘掉，下次 qpLoad 从头再来一遍
      if (rec.node && rec.node.parentNode) rec.node.parentNode.removeChild(rec.node)
      delete _qpFiles[href]
      console.error('qpLoad: 加载失败 ' + href)
    }
    for (var i = 0; i < list.length; i++) list[i](ok)
  }

  rec.node = kind === 'css' ? qpStartCss(href, settle) : qpStartJs(href, settle)
}

// ===== 对外 =====
// qpLoad(name | [name…], done, fail, onFile)
//   done()   全部就位（css 已生效、js 已按序执行完）
//   fail()   任一文件失败；已经进来的不回滚，但失败的那个允许重试
//   onFile(已完成数, 总数) 可选，开屏进度条用它
//
// css 与 js 同时发出，最大化并发；js 之间的执行顺序由 async = false 保证
function qpLoad(name, done, fail, onFile) {
  var names = Object.prototype.toString.call(name) === '[object Array]' ? name : [name]
  var plan = qpPlan(names)
  var all = []
  var i

  for (i = 0; i < plan.css.length; i++) all.push({ href: plan.css[i], kind: 'css' })
  for (i = 0; i < plan.js.length; i++) all.push({ href: plan.js[i], kind: 'js' })

  var total = all.length
  var got = 0
  var bad = false

  if (plan.missing) { if (fail) fail(); return }
  if (!total) { if (done) done(); return }

  function step(ok) {
    if (!ok) bad = true
    got++
    if (onFile) onFile(got, total)
    if (got < total) return
    if (bad) { if (fail) fail(); return }
    if (done) done()
  }

  for (i = 0; i < all.length; i++) qpFile(all[i].href, all[i].kind, step)
}

// 这一包是不是已经全部就位。用来在点击时走「零延迟直接开」那条分支
function qpReady(name) {
  var plan = qpPlan(Object.prototype.toString.call(name) === '[object Array]' ? name : [name])
  if (plan.missing) return false
  var all = plan.css.concat(plan.js)
  for (var i = 0; i < all.length; i++) {
    if (!qpHas(_qpFiles, all[i]) || _qpFiles[all[i]].state !== 'ready') return false
  }
  return true
}

// ===== 空闲预取 =====
// prefetch 只下载进 HTTP 缓存，**不解析不执行**：既不占内存也不建全局变量，
// 点开时才是真加载，那时是从缓存读。省流量模式与 2G 下跳过
function qpPrefetch(name) {
  var conn = navigator.connection
  if (conn) {
    if (conn.saveData) return
    var t = conn.effectiveType || ''
    if (t === '2g' || t === 'slow-2g') return
  }

  var plan = qpPlan(Object.prototype.toString.call(name) === '[object Array]' ? name : [name])
  var all = plan.css.concat(plan.js)
  for (var i = 0; i < all.length; i++) {
    if (qpHas(_qpFiles, all[i])) continue          // 已经真加载过了，不必再预取
    if (_qpPrefetched[all[i]]) continue
    _qpPrefetched[all[i]] = true
    var link = document.createElement('link')
    link.rel = 'prefetch'
    link.href = all[i]
    document.head.appendChild(link)
  }
}

// 空闲时机：没有 requestIdleCallback 的走定时器
function qpWhenIdle(cb, delay) {
  if (window.requestIdleCallback) {
    window.requestIdleCallback(cb, { timeout: delay || 2000 })
    return
  }
  setTimeout(cb, delay || 1500)
}
