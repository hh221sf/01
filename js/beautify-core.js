// ===== 美化：开机恢复层 =====
// 从 beautify.js 抽出来的，设计与理由仍见 PROMPT/19_美化页.md，
// 拆分的理由见 PROMPT/39_按需加载与开机准备.md §2.1。
//
// 这一份进 L1（开屏动画期间加载）：壁纸与图标皮肤要在开屏层淡出之前贴好，
// 否则用户会先看到一片默认灰、图再铺上去。美化**页面**留在 beautify.js 里。
//
// 要用 home.js 的 homeAppById()，清单里排在它之后。
//
// ⚠️ 本文件里的 var 是唯一定义处。beautify.js 里绝不能再写一遍 —— 它是后加载的，
// 重新 var 一次会把开机时读好的壁纸与图标皮肤抹掉。

// 壁纸的 Data URL 有几百 KB，不能进 kv：kv 是开机全量读进内存的
var BEAUTY_KEY_WALL = 'beauty.wallpaper'        // { kind: 'default' | 'image' }
var BEAUTY_BLOB_WALL = 'beauty.wallpaper.img'   // Data URL，走二进制仓库

// 图标皮肤：只存改过的字段，没改过的应用连键都不留
var BEAUTY_KEY_ICONS = 'beauty.icons'           // { [appId]: { name, color, img } }
var BEAUTY_BLOB_ICON = 'beauty.icon.'           // + appId，每个自定义图标一份
var BEAUTY_NAME_MAX = 6                         // 再长 .icon-label 就要省略号了

var _btWallUrl = ''              // 当前壁纸 Data URL，空串表示默认灰阶

// 图标：皮肤只存文字与颜色，图片本体单独放在 _btIconImgs 里，不进 kv
var _btIcons = {}                // { [appId]: { name, color, img } }
var _btIconImgs = {}             // { [appId]: Data URL }

// 只认六位十六进制。色块给的本来就合规，取色器进来的这一串则要自己把关：
// 它最后会拼进 btChipHtml() 的 style 属性里，escapeHtml() 拦不住
// `red;background:url(...)` 这种
function btHex(v) {
  if (typeof v !== 'string') return ''
  var t = v.trim().toLowerCase()
  return /^#[0-9a-f]{6}$/.test(t) ? t : ''
}

// ===== 壁纸 =====
function btApplyWallpaper(url) {
  var home = document.getElementById('home-page')
  if (!home) return
  home.style.backgroundImage = url ? 'url("' + url + '")' : ''
}

// ===== 图标皮肤 =====
function beautyApplyIconSkin(el, appId) {
  if (!el) return
  var app = homeAppById(appId)
  if (!app) return
  var skin = _btIcons[appId] || {}

  var labelEl = el.querySelector('.icon-label') || el.querySelector('span')
  var name = skin.name || app.name
  if (labelEl) {
    labelEl.textContent = name
    // Dock 的名字被 CSS 藏了，这里照样写，拖回主屏时不必再补一次
    if (skin.text) labelEl.style.color = skin.text
    else labelEl.style.removeProperty('color')
  }
  // Dock 的名字被 CSS 藏了，读屏只能读 aria-label，两处要一起改
  if (el.getAttribute('aria-label') !== null) el.setAttribute('aria-label', name)

  var bg = el.querySelector('.icon-bg') || el.querySelector('.dock-icon-bg')
  if (!bg) return

  if (skin.color) bg.style.setProperty('--icon-color', skin.color)
  else bg.style.removeProperty('--icon-color')

  // 只是把值挂上去，玻璃态没人读它；纯色态由 setting-theme.css 取用
  if (skin.bg) bg.style.setProperty('--icon-fill', skin.bg)
  else bg.style.removeProperty('--icon-fill')

  var img = bg.querySelector('.icon-img')
  var src = _btIconImgs[appId]
  if (src) {
    if (!img) {
      img = document.createElement('img')
      img.className = 'icon-img'
      img.alt = ''
      bg.appendChild(img)        // 排在玻璃描边的 ::before / ::after 之下
    }
    if (img.getAttribute('src') !== src) img.src = src
    bg.classList.add('has-img')
  } else {
    if (img) bg.removeChild(img)
    bg.classList.remove('has-img')
  }
}

function beautyRefreshIcons() {
  var home = document.getElementById('home-page')
  if (!home) return
  var els = home.querySelectorAll('[data-app]')
  for (var i = 0; i < els.length; i++) {
    beautyApplyIconSkin(els[i], els[i].getAttribute('data-app'))
  }
}

// 美化页还没加载时这两个函数根本不存在 —— typeof 判断不是保险，是常态：
// 开机恢复必然发生在美化页加载之前
function btSyncPage() {
  if (typeof btSyncWallUI === 'function') btSyncWallUI()
  if (typeof btRenderIconRows === 'function') btRenderIconRows()
}

function btLoadIconImage(appId, done) {
  storeBlobGet(BEAUTY_BLOB_ICON + appId, function(v) {
    if (typeof v === 'string' && v) {
      _btIconImgs[appId] = v
      beautyRefreshIcons()
      btSyncPage()               // 页面还没建时是空引用，建页时会再渲染一次
    }
    if (done) done()
  }, function() { if (done) done() })
}

// ===== 开机恢复 =====
// 由 boot.js 在 storeReady() 之后、renderHome() 之前调，全部读回来（或判失败）才回调。
// 不在这里自己挂 storeReady —— 开屏页要等它，得由开屏页决定时序与超时。
//
// 图标皮肤必须赶在 renderHome() 之前落进 _btIcons / _btIconImgs：
// homeCreateIconEl() 建每个图标时就会调 beautyApplyIconSkin()，晚一步就是「先出默认图标、再换成自定义的」
function beautyBoot(done) {
  var pending = 1               // 先占一个名额，等同步那段走完再放，避免中途归零提前回调
  function step() {
    pending--
    if (pending === 0 && done) done()
  }

  var cfg = storeGet(BEAUTY_KEY_WALL, null)
  if (cfg && cfg.kind === 'image') {
    pending++
    storeBlobGet(BEAUTY_BLOB_WALL, function(v) {
      if (typeof v === 'string' && v) {
        _btWallUrl = v
        btApplyWallpaper(v)
        btSyncPage()
      }
      step()
    }, step)
  }

  var saved = storeGet(BEAUTY_KEY_ICONS, null)
  if (saved && typeof saved === 'object') {
    for (var id in saved) {
      if (!Object.prototype.hasOwnProperty.call(saved, id)) continue
      if (!homeAppById(id)) continue          // 应用清单改过之后，认不出的键直接丢掉
      var s = saved[id] || {}
      _btIcons[id] = {}
      if (s.name) _btIcons[id].name = String(s.name).slice(0, BEAUTY_NAME_MAX)
      // 三个颜色过一遍 btHex()：存里那份可能是手改的，不合规的当没设过
      if (btHex(s.color)) _btIcons[id].color = btHex(s.color)
      if (btHex(s.bg)) _btIcons[id].bg = btHex(s.bg)
      if (btHex(s.text)) _btIcons[id].text = btHex(s.text)
      if (s.img) {
        _btIcons[id].img = 1
        pending++
        btLoadIconImage(id, step)
      }
    }
  }

  step()                        // 放掉开头占的那一个
}
