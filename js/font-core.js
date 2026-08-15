// ===== 字体：开机套用层 =====
// 从 settings.js 抽出来的，设计与理由仍见 PROMPT/11_字体样式页.md，
// 拆分的理由见 PROMPT/39_按需加载与开机准备.md §2.1。
//
// 这一份进 L1（开屏动画期间加载）：开屏层淡出之前字体就得套上，
// 等到进了主屏再换，用户会看到整屏文字跳一下。
// 字体**页面**（列表 / 导入 / 删除）留在 settings.js 里，它调这里的 fontApply()。
//
// ⚠️ 本文件里的 var 是唯一定义处。settings.js 里绝不能再写一遍 —— 它是后加载的，
// 重新 var 一次会把开机时读好的 _fontCfg 抹成 null。

var FONT_KEY_CONFIG = 'font.config'      // { activeId, fonts: [{ id, name, kind, label, url }] }
var FONT_BLOB_PREFIX = 'font.'           // 二进制仓库是全应用共用的，键要带前缀
var FONT_STYLE_ID = 'qp-font-face'
var FONT_NAME_MAX = 24

// 与 base.css :root 的 --font-ui 尾部保持一致：自定义字体缺字时靠它兜底
var FONT_FALLBACK = "-apple-system, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif"

var _fontCfg = null              // 清单 + 当前选中，全应用唯一真相；开机装载
var _fontApplySeq = 0            // 请求序号，管的是「读字模 → 套用」这条异步链
var _fontFace = null             // 当前挂在 document.fonts 里的那一张，换字体时要摘掉
var _fontFailId = ''             // 套用失败的字体 id，字体页那一行要显示出来

// ===== 数据归一化 =====
// 存储是用户可以随手改的，读回来的东西一律不能信
function fontStr(v) {
  return typeof v === 'string' ? v : ''
}

function fontNormalizeConfig(raw) {
  var src = raw && typeof raw === 'object' ? raw : {}
  var arr = src.fonts
  var list = []

  if (Object.prototype.toString.call(arr) === '[object Array]') {
    for (var i = 0; i < arr.length; i++) {
      var f = arr[i] && typeof arr[i] === 'object' ? arr[i] : null
      if (!f) continue
      var id = fontStr(f.id)
      var name = fontStr(f.name).trim()
      // id 会原样拼进 CSS 的 font-family 和存储键，只认自己生成的那种纯字母数字；
      // 没名字的条目在列表里既显示不了也删不掉，一起丢
      if (!/^[a-z0-9]+$/.test(id) || !name) continue

      var kind = f.kind === 'url' ? 'url' : 'file'
      var url = fontStr(f.url).trim()
      // 链接字体的地址不合法就整条丢掉：留着它只会在列表里躺一行永远选不出效果的死条目。
      // 这里只认 http(s)，不认 blob: —— 上次会话的 blob 地址这次已经失效了
      if (kind === 'url' && !fontSafeUrl(url)) continue

      list.push({
        id: id,
        name: name.slice(0, FONT_NAME_MAX),
        kind: kind,
        label: fontStr(f.label).trim().slice(0, 64),
        url: kind === 'url' ? url : ''
      })
    }
  }

  var active = fontStr(src.activeId)
  var hit = false
  for (var j = 0; j < list.length; j++) {
    if (list[j].id === active) hit = true
  }

  return { activeId: hit ? active : '', fonts: list }
}

function fontFind(id) {
  if (!_fontCfg) return null
  for (var i = 0; i < _fontCfg.fonts.length; i++) {
    if (_fontCfg.fonts[i].id === id) return _fontCfg.fonts[i]
  }
  return null
}

function fontFamily(id) {
  return 'qpfont-' + id
}

// 字模一个 id 一条 { buf: ArrayBuffer, mime }。链接字体不进来，它只有一个地址。
// 存 ArrayBuffer 而不是 Blob：老 Safari 存 Blob 有坑，ArrayBuffer 到处都稳。
function fontBlobKey(id) {
  return FONT_BLOB_PREFIX + id
}

// ===== 套用 =====
// 地址会原样拼进 <style> 的 url()，放行引号 / 括号就等于放开 CSS 注入
function fontSafeUrl(url) {
  return /^https?:\/\/[^"'()\\\s<>]+$/i.test(String(url || ''))
}

function fontStyleEl() {
  var el = document.getElementById(FONT_STYLE_ID)
  if (!el) {
    el = document.createElement('style')
    el.id = FONT_STYLE_ID
    document.head.appendChild(el)
  }
  return el
}

// 退回系统字体：清空注入的 @font-face，并把挂上去的那张 FontFace 摘掉
function fontClearFace() {
  fontStyleEl().textContent = ''
  // 移除内联值，--font-ui 落回 base.css :root 的系统字体栈
  document.documentElement.style.removeProperty('--font-ui')
  if (_fontFace) {
    try { document.fonts['delete'](_fontFace) } catch (e) {}
    _fontFace = null
  }
}

function fontUseFamily(id) {
  document.documentElement.style.setProperty('--font-ui', fontFamily(id) + ', ' + FONT_FALLBACK)
}

function fontWriteFace(id, src) {
  if (!fontSafeUrl(src)) { fontClearFace(); return }
  fontStyleEl().textContent =
    '@font-face{font-family:' + fontFamily(id) + ';src:url(' + src + ');font-display:swap}'
  fontUseFamily(id)
}

// 只套用当前选中的那一个：把清单里的字体全 @font-face 出去，等于开机就下载 / 解析所有字体。
// notify 只在用户自己点了切换 / 刚导入完时为真 —— 开机套用失败不弹提示，改在列表那一行显示。
// done 可选：套上、或判定失败之后调一次，**任何一条出口都会调到**。
// 开屏页拿它决定什么时候可以淡出（《39》§4.1），漏一条出口就是永远停在开屏页
function fontApply(id, notify, done) {
  _fontApplySeq++
  var seq = _fontApplySeq

  var called = false
  function settle() {
    if (called) return
    called = true
    if (typeof done === 'function') done()
  }

  var f = id ? fontFind(id) : null
  if (!f) { fontClearFace(); settle(); return }

  // 链接字体只能走 <style> + url()，它要的就是浏览器自己的网络缓存
  if (f.kind === 'url') {
    fontClearFace()
    fontWriteFace(id, f.url)
    fontVerify(id, seq, notify, settle)
    return
  }

  storeBlobGet(fontBlobKey(id), function(rec) {
    // 读回来之前用户可能已经又切了一次，晚到的结果一律判废
    if (seq !== _fontApplySeq) { settle(); return }
    if (!rec || !rec.buf) { fontApplyFail(id, notify, '字体数据丢失了，请重新导入'); settle(); return }
    fontLoadBuf(id, rec.buf, seq, notify, settle)
  }, function() {
    if (seq !== _fontApplySeq) { settle(); return }
    fontApplyFail(id, notify, '读取字体失败，已退回系统字体')
    settle()
  })
}

// 文件字体直接拿内存里的字模建 FontFace 挂进 document.fonts，不生成 blob: 地址。
// 不这么做的话字模要经过网络层，就会受 CSP 的 font-src 管 —— 之前 font-src 没写 blob:，
// Chromium 静默拦掉整个字模，而导入时的校验走的是 ArrayBuffer 这条不过网络的路，照样通过，
// 表现就是「导入提示成功、选了没反应」，且只在装了 CSP 的线上复现。
// 现在校验和套用是同一条路径，能导进来就一定能套上。
function fontLoadBuf(id, buf, seq, notify, done) {
  function settle() { if (typeof done === 'function') done() }

  if (!window.FontFace || !document.fonts) {
    fontApplyFail(id, notify, '当前浏览器不支持自定义字体')
    settle()
    return
  }

  var ff
  try {
    ff = new FontFace(fontFamily(id), buf, { display: 'swap' })
  } catch (e) {
    fontApplyFail(id, notify, '浏览器无法解析这个字体文件')
    settle()
    return
  }

  ff.load().then(function() {
    if (seq !== _fontApplySeq) { settle(); return }
    fontClearFace()              // 等新的加载成功再摘旧的，中途不会闪回系统字体
    _fontFace = ff
    document.fonts.add(ff)
    fontUseFamily(id)
    fontMarkOk(id)
    settle()
  }, function() {
    if (seq !== _fontApplySeq) { settle(); return }
    fontApplyFail(id, notify, '浏览器无法解析这个字体文件')
    settle()
  })
}

// 链接字体的字模是浏览器自己去取的，取不到时 CSS 不报错，只是安静地不生效。
// 这里逼它当场加载一次，把「选了没反应」变成一条看得见的失败。
function fontVerify(id, seq, notify, done) {
  function settle() { if (typeof done === 'function') done() }

  if (!document.fonts || !document.fonts.load) { settle(); return }

  // 注入的 @font-face 没写 unicode-range，任意字符都能命中它，用默认探测文本即可
  document.fonts.load('16px ' + fontFamily(id)).then(function(faces) {
    if (seq !== _fontApplySeq) { settle(); return }
    if (faces && faces.length) { fontMarkOk(id); settle(); return }
    fontApplyFail(id, notify, '字体链接加载失败，已退回系统字体')
    settle()
  }, function() {
    if (seq !== _fontApplySeq) { settle(); return }
    fontApplyFail(id, notify, '字体链接加载失败，已退回系统字体')
    settle()
  })
}

// 失败那一行要在字体页里显示出来。字体页还没加载时 fontRenderList 根本不存在 ——
// 这两处的 typeof 判断不是保险，是常态：开机套用发生在字体页加载之前
function fontApplyFail(id, notify, msg) {
  fontClearFace()
  if (_fontFailId !== id) {
    _fontFailId = id
    if (typeof fontRenderList === 'function' && _fontListEl) fontRenderList()
  }
  if (notify && typeof showToast === 'function') showToast(msg || '字体加载失败，已退回系统字体', 2600)
}

function fontMarkOk(id) {
  if (_fontFailId !== id) return
  _fontFailId = ''
  if (typeof fontRenderList === 'function' && _fontListEl) fontRenderList()
}

// ===== 开机套用 =====
// 由 boot.js 在 storeReady() 之后调，套完（或判失败）才回调。
// 不在这里自己挂 storeReady —— 开屏页要等它，得由开屏页决定时序与超时
function fontBoot(done) {
  _fontCfg = fontNormalizeConfig(storeGet(FONT_KEY_CONFIG, null))
  fontApply(_fontCfg.activeId, false, done)
}
