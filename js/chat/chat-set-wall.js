// ===== 聊天背景页 =====
// 详情参考 PROMPT/33_聊天背景页.md
// 会话设置页「美化 → 聊天背景」点进来的二级页，前缀 csw。
// 每条会话各存一份，与「头像显示」同一条规矩：同一张背景在别人那条会话上不生效。
// 图本体走 asset-store.js 的 blob 仓库，这份记录里只留一个编号（见 PROMPT/27 §0）。
// 依赖：store.js、asset-store.js、home.js（escapeHtml / showToast）、
// chat-main.js（ctFindContact / ctFace / ctMyAvatar）、
// chat-room.js（cvListHtml / cvSkinStyle / cvWallPaint / cvWallSync）、
// chat-set-avatar.js（csaSides）

var CSW_KEY = 'chat.wall.skin'

var CSW_OPA_MIN = 10             // 再淡就等于没有背景，不如让用户直接移除
var CSW_OPA_DEF = 100
var CSW_DIM_MAX = 80             // 压到全黑的话背景没了、气泡也跟着糊，留两成亮
var CSW_DIM_DEF = 0
var CSW_BLUR_MAX = 24
var CSW_BLUR_DEF = 0

var CSW_SAVE_FAIL = '设置没能存下'
var CSW_PUT_FAIL = '图片没能存下'

// 三条滑块共用一份量程表
var CSW_SLIDERS = [
  { key: 'opa', label: '图片不透明度', min: CSW_OPA_MIN, max: 100,
    unit: '%', left: '淡', right: '实' },
  { key: 'dim', label: '压暗浓度', min: 0, max: CSW_DIM_MAX,
    unit: '%', left: '亮', right: '暗' },
  { key: 'blur', label: '模糊', min: 0, max: CSW_BLUR_MAX,
    unit: 'px', left: '清晰', right: '朦胧' }
]

// ===== 存储 =====
// 一张表存全部会话：{ [contactId]: { img, opa, dim, blur } }
var _cswAll = null

function cswAll() {
  if (_cswAll === null) _cswAll = cswNormalizeAll(storeGet(CSW_KEY, null))
  return _cswAll
}

function cswNormalizeAll(raw) {
  var out = {}
  if (!raw || typeof raw !== 'object') return out
  for (var k in raw) {
    if (!Object.prototype.hasOwnProperty.call(raw, k)) continue
    out[k] = cswNormalizeOne(raw[k])
  }
  return out
}

// 出厂值必须与 chat-room.css 里 .cv-wall 那三条兜底变量一致：
// 没进过本页的会话，看到的仍是原来那副样子
function cswDefault() {
  return { img: '', opa: CSW_OPA_DEF, dim: CSW_DIM_DEF, blur: CSW_BLUR_DEF }
}

function cswNormalizeOne(raw) {
  var s = cswDefault()
  if (!raw || typeof raw !== 'object') return s

  if (typeof raw.img === 'string') s.img = raw.img
  s.opa = cswClamp('opa', raw.opa)
  s.dim = cswClamp('dim', raw.dim)
  s.blur = cswClamp('blur', raw.blur)
  return s
}

function cswSlider(key) {
  for (var i = 0; i < CSW_SLIDERS.length; i++) {
    if (CSW_SLIDERS[i].key === key) return CSW_SLIDERS[i]
  }
  return null
}

function cswClamp(key, v) {
  var s = cswSlider(key)
  var def = cswDefault()
  if (!s) return def[key]

  var n = Math.round(Number(v))
  if (!isFinite(n)) return def[key]
  if (n < s.min) return s.min
  if (n > s.max) return s.max
  return n
}

// 会话页每次开都要读一次，取不到就是出厂值 —— 没设过背景的会话不该多存一条空记录
function cswOne(id) {
  var all = cswAll()
  return Object.prototype.hasOwnProperty.call(all, id)
    ? all[id]
    : cswDefault()
}

function cswClone(s) {
  return { img: s.img, opa: s.opa, dim: s.dim, blur: s.blur }
}

// ===== 页面状态 =====
var _cswEl = null
var _cswBodyEl = null
var _cswPvWallEl = null
var _cswPvListEl = null
var _cswShotEl = null
var _cswShotImgEl = null
var _cswFileEl = null
var _cswDropEl = null
var _cswMaskEl = null
var _cswId = ''
var _cswSkin = null
var _cswBusy = false             // 落图这一小会儿不许再点，两张图同时进来会各写一次记录

// ===== 建页面「只跑一次」=====
function buildChatSetWallPage() {
  var app = document.getElementById('app')
  if (!app) {
    console.error('buildChatSetWallPage: 缺少 #app，检查 index.html 骨架')
    return null
  }

  var el = document.createElement('div')
  el.className = 'ct-page csw-page'      // 借 .ct-page 的变量、底色与滑入，只把层级再抬一层
  el.setAttribute('aria-hidden', 'true')
  el.innerHTML = cswPageHtml()
  app.appendChild(el)

  _cswBodyEl = el.querySelector('.ct-body')
  _cswPvWallEl = el.querySelector('.csw-pv .cv-wall')
  _cswPvListEl = el.querySelector('.csw-pv-list')
  _cswShotEl = el.querySelector('.csw-shot')
  _cswShotImgEl = el.querySelector('.csw-shot-img')
  _cswFileEl = el.querySelector('.csw-file')
  _cswDropEl = el.querySelector('[data-act="csw-drop"]')
  _cswMaskEl = el.querySelector('[data-cswblock="mask"]')

  el.querySelector('.api-back').addEventListener('click', closeChatSetWallPage)
  el.addEventListener('click', cswTap)
  _cswFileEl.addEventListener('change', cswFile)

  // 滑块走 input 事件，不能挂在那个 click 委托上：拖动时 click 一次都不发
  var ranges = el.querySelectorAll('.csw-range')
  for (var i = 0; i < ranges.length; i++) {
    ranges[i].addEventListener('input', cswSlide)
  }
  return el
}

function cswPageHtml() {
  return '<div class="ct-header">' +
           '<div class="api-header">' +
             '<button class="api-back" type="button" aria-label="返回">' +
               '<re-icon icon="chevron-left" size="20"></re-icon>' +
             '</button>' +
             '<div class="api-heading">' +
               '<h1 class="api-title">聊天背景</h1>' +
               '<div class="api-subtitle">WALLPAPER</div>' +
             '</div>' +
           '</div>' +
         '</div>' +

         '<div class="ct-body scroll-area">' +
           // 预览里的三层与气泡都是会话页那份真元素，不是照着画的仿品
           '<div class="csw-pv">' +
             '<div class="cv-wall" aria-hidden="true" hidden>' +
               '<div class="cv-wall-img"></div>' +
               '<div class="cv-wall-dim"></div>' +
             '</div>' +
             '<div class="cv-list csw-pv-list"></div>' +
           '</div>' +

           '<div class="api-section-label">IMAGE</div>' +
           '<div class="csw-pick">' +
             '<div class="csw-shot">' +
               '<img class="csw-shot-img" alt="" hidden>' +
               '<span class="csw-shot-tip">还没有背景图</span>' +
             '</div>' +
             '<div class="csw-pick-side">' +
               '<button class="api-btn api-btn-primary" type="button" data-act="csw-pick">' +
                 '<re-icon icon="gallery3" size="18"></re-icon><span>选择图片</span>' +
               '</button>' +
               '<button class="api-btn" type="button" data-act="csw-drop">' +
                 '<re-icon icon="trash6" size="18"></re-icon><span>移除背景</span>' +
               '</button>' +
               '<div class="csw-pick-hint">图片等比缩到 ' + ASSET_MAX_SIDE + 'px 内保存，铺满时长边会被裁掉。</div>' +
             '</div>' +
             '<input class="csw-file" type="file" accept="image/*" hidden>' +
           '</div>' +

           // 没图时整块收起来：三条滑块调的都是这张图，没图时它们一条也看不出效果
           '<div data-cswblock="mask" hidden>' +
             '<div class="api-section-label">MASK</div>' +
             cswSlidersHtml() +
           '</div>' +

           '<div class="csw-note">这一页只作用于当前这条会话</div>' +
         '</div>'
}

function cswSlidersHtml() {
  var html = '<div class="csw-sliders">'
  for (var i = 0; i < CSW_SLIDERS.length; i++) {
    var s = CSW_SLIDERS[i]
    html += '<div class="api-slider csw-slider">' +
              '<div class="api-slider-head">' +
                '<span class="api-slider-label">' + escapeHtml(s.label) + '</span>' +
                '<span class="api-slider-value" data-cswval="' + s.key + '"></span>' +
              '</div>' +
              '<input class="api-range csw-range" type="range" data-cswkey="' + s.key + '"' +
                ' min="' + s.min + '" max="' + s.max + '" step="1"' +
                ' aria-label="' + escapeHtml(s.label) + '">' +
              '<div class="api-slider-scale">' +
                '<span>' + escapeHtml(s.left) + '</span>' +
                '<span>' + escapeHtml(s.right) + '</span>' +
              '</div>' +
            '</div>'
  }
  return html + '</div>'
}

// ===== 事件 =====
function cswTap(e) {
  var act = e.target.closest('[data-act]')
  if (!act) return

  var name = act.getAttribute('data-act')
  if (name === 'csw-pick') { if (!_cswBusy) _cswFileEl.click(); return }
  if (name === 'csw-drop') { cswDrop(); return }
}

// 选图。压缩与读取都在 assetRead() 里，落图成功才写记录 ——
// 反过来的话图没存住，记录里就留下一个指向空处的编号（PROMPT/27 §2）
function cswFile() {
  var file = _cswFileEl.files && _cswFileEl.files[0]
  _cswFileEl.value = ''                      // 清空只是为了下次还能选同一张，File 引用已经拿到了
  if (!file || _cswBusy || !_cswSkin) return

  var cid = _cswId
  _cswBusy = true

  assetRead(file, function(rec) {
    assetPut(rec, function(id) {
      _cswBusy = false
      // 读图这一小会儿人可能已经退出去、或换了一条会话，这一张作废
      if (cid !== _cswId || !_cswSkin) { assetDel(id); return }

      var old = _cswSkin.img
      _cswSkin.img = id
      if (!cswCommit()) { _cswSkin.img = old; assetDel(id); return }
      assetDel(old)                          // 换掉的那张没人再认领了
    }, function() {
      _cswBusy = false
      showToast(CSW_PUT_FAIL)
    })
  }, function(msg) {
    _cswBusy = false
    showToast(msg)
  })
}

// 先写记录再删图：反过来删成功、记录没写成的话，留下的是一个指向空处的编号
function cswDrop() {
  if (_cswBusy || !_cswSkin || !_cswSkin.img) return

  var old = _cswSkin.img
  _cswSkin.img = ''
  if (!cswCommit()) { _cswSkin.img = old; return }
  assetDel(old)
}

function cswSlide(e) {
  if (!_cswSkin) return
  var key = e.target.getAttribute('data-cswkey')
  var v = cswClamp(key, e.target.value)
  if (_cswSkin[key] === v) return

  _cswSkin[key] = v
  cswCommit()
}

// 落库 + 三处跟着变：本页控件、预览、底下那条会话。
// 存不下时回退由调用方做 —— 只有它知道这一次改的是哪一件
function cswCommit() {
  var all = cswAll()
  var next = {}
  for (var k in all) {
    if (Object.prototype.hasOwnProperty.call(all, k)) next[k] = all[k]
  }
  // 存进去的是副本：与手上这份共用一个对象的话，下一次拖滑块会在写盘之前就把内存里那份改掉
  next[_cswId] = cswClone(_cswSkin)

  if (!storeSet(CSW_KEY, next)) {
    showToast(CSW_SAVE_FAIL)
    return false
  }
  _cswAll = next

  cswPaint()
  cvWallSync(_cswId)
  return true
}

// ===== 画 =====
function cswPaint() {
  for (var i = 0; i < CSW_SLIDERS.length; i++) {
    cswPaintSlider(CSW_SLIDERS[i], _cswSkin[CSW_SLIDERS[i].key])
  }

  var has = !!_cswSkin.img
  _cswMaskEl.hidden = !has
  _cswDropEl.disabled = !has
  _cswShotEl.classList[has ? 'add' : 'remove']('is-set')

  // 取景框里的图与预览里的背景是同一张，都走异步取
  _cswShotImgEl.hidden = !has
  if (!has) _cswShotImgEl.removeAttribute('src')
  else {
    _cswShotImgEl.setAttribute('data-asset', _cswSkin.img)
    assetPaint(_cswShotImgEl, _cswSkin.img, '')
  }

  cswPaintPreview()
}

function cswPaintSlider(s, v) {
  var input = _cswEl.querySelector('.csw-range[data-cswkey="' + s.key + '"]')
  var val = _cswEl.querySelector('[data-cswval="' + s.key + '"]')
  if (!input || !val) return

  input.value = String(v)
  val.textContent = v + s.unit
  // webkit 没有 ::-webkit-slider-progress，已填充那一段只能靠这条比例
  input.style.setProperty('--api-fill', ((v - s.min) / (s.max - s.min) * 100) + '%')
}

// 背景三层走会话页那份 cvWallPaint()，气泡走那份 cvListHtml()：
// 两处各写一套就一定会走形。气泡还跟着这条会话自己的头像设置，预览才是它真实的样子
function cswPaintPreview() {
  var c = ctFindContact(_cswId)
  var face = c ? ctFace(c) : { avatar: AVATAR_FALLBACK }
  var sides = csaSides(_cswId)

  cvWallPaint(_cswPvWallEl, _cswSkin)
  // 走 cvSkinStyle()：预览里的气泡也该是这条会话真实的样子，与「头像显示」页同一个理由
  _cswPvListEl.setAttribute('style', cvSkinStyle(_cswId, sides))
  _cswPvListEl.innerHTML = cvListHtml(cswPvList(), face.avatar, ctMyAvatar(), sides, false)
}

// 两侧各一条：背景要紧的是两种气泡底色压在图上还看不看得清，不必演连发分组
function cswPvList() {
  var now = Date.now()
  return [
    { id: 'csw-pv-1', me: false, kind: 'text', text: '今天天气不错', at: now - 60000 },
    { id: 'csw-pv-2', me: true, kind: 'text', text: '出去走走吧', at: now }
  ]
}

// ===== 开 / 关 =====
function openChatSetWallPage(contactId) {
  if (!ctFindContact(contactId)) return

  if (!_cswEl) {
    _cswEl = buildChatSetWallPage()
    if (!_cswEl) return
  }

  _cswId = contactId
  _cswBusy = false
  // 深拷一份来改：直接改存储里那一份的话，写盘失败时内存已经是新的了
  _cswSkin = cswNormalizeOne(cswOne(contactId))
  cswPaint()
  _cswBodyEl.scrollTop = 0

  _cswEl.setAttribute('aria-hidden', 'false')

  // 强制同步重排，让关闭态先生效再加 show，否则没有滑入动画
  void _cswEl.offsetHeight
  _cswEl.classList.add('show')
}

function closeChatSetWallPage() {
  if (!_cswEl) return
  _cswEl.classList.remove('show')
  _cswEl.setAttribute('aria-hidden', 'true')
}

// 会话页整页关闭时用：本页直接消失，不播滑出动画，与 csHideNow() 同一个理由
function cswHideNow() {
  if (!_cswEl) return
  _cswEl.classList.add('is-swap')
  _cswEl.classList.remove('show')
  void _cswEl.offsetHeight
  _cswEl.classList.remove('is-swap')
  _cswEl.setAttribute('aria-hidden', 'true')
}
