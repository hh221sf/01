// ===== 气泡显示页 =====
// 详情参考 PROMPT/34_气泡显示页.md
// 会话设置页「美化 → 气泡显示」点进来的二级页，前缀 csb。
// 每条会话各存一份，与「头像显示」「聊天背景」同一条规矩。
// 本页改的全是 CSS 变量，一条都不动行结构，所以底下那条会话只换变量、从不重画。
// 依赖：store.js、home.js（escapeHtml / showToast）、beautify.js（BEAUTY_SWATCHES）、
// chat-main.js（ctFindContact / ctFace / ctMyAvatar）、
// chat-room.js（cvListHtml / cvFaceVarStyle / cvBubbleSync）、chat-set-avatar.js（csaSides）

var CSB_KEY = 'chat.bubble.skin'

var CSB_ROUND_OFF = -1           // 未设：外角 20 / 首尾收角 6，也就是没进过本页的样子
var CSB_SAVE_FAIL = '设置没能存下'

// 四组颜色。'' = 跟随主题，也是出厂值；夜间那一组覆盖在 .cv-page 上，
// 自定义色写在 .cv-list 上会把它压掉，见 PROMPT/34 §2
var CSB_COLORS = [
  { key: 'taBg', label: '角色气泡底色' },
  { key: 'taFg', label: '角色文字颜色' },
  { key: 'meBg', label: '用户气泡底色' },
  { key: 'meFg', label: '用户文字颜色' }
]

// 出厂值逐条等于 chat-room.css 里的原值：没进过本页的会话不能因为多了这套设置就变形
var CSB_SLIDERS = [
  { key: 'round', label: '气泡圆角', min: 0, max: 24, def: 20,
    unit: 'px', left: '方', right: '圆', group: 'shape' },
  { key: 'padV', label: '上下内边距', min: 2, max: 16, def: 6,
    unit: 'px', left: '窄', right: '宽', group: 'shape' },
  { key: 'padH', label: '左右内边距', min: 6, max: 24, def: 12,
    unit: 'px', left: '窄', right: '宽', group: 'shape' },
  { key: 'gapIn', label: '组内间距', min: 0, max: 16, def: 2,
    unit: 'px', left: '紧', right: '松', group: 'gap' },
  { key: 'gapOut', label: '组间间距', min: 4, max: 40, def: 14,
    unit: 'px', left: '紧', right: '松', group: 'gap' },
  { key: 'size', label: '气泡字号', min: 12, max: 20, def: 14,
    unit: 'px', left: '小', right: '大', group: 'text' }
]

// ===== 存储 =====
// 一张表存全部会话：{ [contactId]: { taBg, taFg, meBg, meFg, round, padV, padH, gapIn, gapOut, size } }
var _csbAll = null

function csbAll() {
  if (_csbAll === null) _csbAll = csbNormalizeAll(storeGet(CSB_KEY, null))
  return _csbAll
}

function csbNormalizeAll(raw) {
  var out = {}
  if (!raw || typeof raw !== 'object') return out
  for (var k in raw) {
    if (!Object.prototype.hasOwnProperty.call(raw, k)) continue
    out[k] = csbNormalizeOne(raw[k])
  }
  return out
}

function csbDefault() {
  var s = { taBg: '', taFg: '', meBg: '', meFg: '', round: CSB_ROUND_OFF }
  for (var i = 0; i < CSB_SLIDERS.length; i++) {
    if (CSB_SLIDERS[i].key !== 'round') s[CSB_SLIDERS[i].key] = CSB_SLIDERS[i].def
  }
  return s
}

function csbNormalizeOne(raw) {
  var s = csbDefault()
  if (!raw || typeof raw !== 'object') return s

  for (var i = 0; i < CSB_COLORS.length; i++) {
    s[CSB_COLORS[i].key] = csbHex(raw[CSB_COLORS[i].key])
  }
  // 圆角只有「未设」与一个具体值两种，负数一律当未设
  s.round = raw.round === undefined || raw.round === null || Number(raw.round) < 0
    ? CSB_ROUND_OFF
    : csbClamp('round', raw.round)

  for (var j = 0; j < CSB_SLIDERS.length; j++) {
    var key = CSB_SLIDERS[j].key
    if (key !== 'round') s[key] = csbClamp(key, raw[key])
  }
  return s
}

// 只认六位十六进制：拼进 style 属性的字符串必须自己把关，
// escapeHtml() 拦不住 `red;background:url(...)` 这种
function csbHex(v) {
  if (typeof v !== 'string') return ''
  var t = v.trim().toLowerCase()
  return /^#[0-9a-f]{6}$/.test(t) ? t : ''
}

function csbSlider(key) {
  for (var i = 0; i < CSB_SLIDERS.length; i++) {
    if (CSB_SLIDERS[i].key === key) return CSB_SLIDERS[i]
  }
  return null
}

function csbClamp(key, v) {
  var s = csbSlider(key)
  if (!s) return 0

  var n = Math.round(Number(v))
  if (!isFinite(n)) return s.def
  if (n < s.min) return s.min
  if (n > s.max) return s.max
  return n
}

// 会话页每次开都要读一次，取不到就是出厂值 —— 没设过气泡的会话不该多存一条空记录
function csbOne(id) {
  var all = csbAll()
  return Object.prototype.hasOwnProperty.call(all, id)
    ? all[id]
    : csbDefault()
}

function csbClone(s) {
  var out = {}
  for (var k in s) {
    if (Object.prototype.hasOwnProperty.call(s, k)) out[k] = s[k]
  }
  return out
}

// 挂在 .cv-list 上的那串变量。会话页与本页预览共用这一份 ——
// 两处各拼一套，改一处另一处就悄悄走形。
// 颜色空着时整条不出：不出才落回 .cv-page 上那一组（含夜间覆盖）
function csbVarStyle(s) {
  var css = ''
  if (s.taBg) css += '--cv-ta-bg:' + s.taBg + ';'
  if (s.taFg) css += '--cv-ta-fg:' + s.taFg + ';'
  if (s.meBg) css += '--cv-me-bg:' + s.meBg + ';'
  if (s.meFg) css += '--cv-me-fg:' + s.meFg + ';'

  // 统一圆角就是把「首尾收角」那一条也调成同一个值，不必另加规则
  if (s.round >= 0) css += '--cv-radius:' + s.round + 'px;--cv-radius-in:' + s.round + 'px;'

  return css +
    '--cv-pad-v:' + s.padV + 'px;--cv-pad-h:' + s.padH + 'px;' +
    '--cv-gap-in:' + s.gapIn + 'px;--cv-gap-out:' + s.gapOut + 'px;' +
    '--cv-text-size:' + s.size + 'px;'
}

// ===== 页面状态 =====
var _csbEl = null
var _csbBodyEl = null
var _csbPvEl = null
var _csbId = ''
var _csbSkin = null

// ===== 建页面「只跑一次」=====
function buildChatSetBubblePage() {
  var app = document.getElementById('app')
  if (!app) {
    console.error('buildChatSetBubblePage: 缺少 #app，检查 index.html 骨架')
    return null
  }

  var el = document.createElement('div')
  el.className = 'ct-page csb-page'      // 借 .ct-page 的变量、底色与滑入，只把层级再抬一层
  el.setAttribute('aria-hidden', 'true')
  el.innerHTML = csbPageHtml()
  app.appendChild(el)

  _csbBodyEl = el.querySelector('.ct-body')
  _csbPvEl = el.querySelector('.csb-pv-list')

  el.querySelector('.api-back').addEventListener('click', closeChatSetBubblePage)
  el.addEventListener('click', csbTap)

  // 滑块与取色器都走 input 事件，不能挂在那个 click 委托上：
  // 拖动与调色盘里选色时 click 一次都不发
  var ranges = el.querySelectorAll('.csb-range')
  for (var i = 0; i < ranges.length; i++) ranges[i].addEventListener('input', csbSlide)

  var pickers = el.querySelectorAll('.csb-pick')
  for (var p = 0; p < pickers.length; p++) pickers[p].addEventListener('input', csbPickColor)

  return el
}

function csbPageHtml() {
  return '<div class="ct-header">' +
           '<div class="api-header">' +
             '<button class="api-back" type="button" aria-label="返回">' +
               '<re-icon icon="chevron-left" size="20"></re-icon>' +
             '</button>' +
             '<div class="api-heading">' +
               '<h1 class="api-title">气泡显示</h1>' +
               '<div class="api-subtitle">BUBBLE</div>' +
             '</div>' +
           '</div>' +
         '</div>' +

         '<div class="ct-body scroll-area">' +
           // 预览用的是会话页那份真行元素，不是照着画的仿品，见 PROMPT/34 §4
           '<div class="csb-pv"><div class="cv-list csb-pv-list"></div></div>' +

           '<div class="api-section-label">COLOR</div>' +
           csbColorsHtml() +

           '<div class="api-section-label">SHAPE</div>' +
           csbSlidersHtml('shape') +

           '<div class="api-section-label">SPACING</div>' +
           csbSlidersHtml('gap') +

           '<div class="api-section-label">TEXT</div>' +
           csbSlidersHtml('text') +

           '<div class="csb-note">这一页只作用于当前这条会话。<br>' +
             '自定义颜色日间夜间共用一份，留在「默认」的那几项才跟着主题换。</div>' +
         '</div>'
}

function csbColorsHtml() {
  var html = '<div class="csb-colors">'
  for (var i = 0; i < CSB_COLORS.length; i++) {
    var c = CSB_COLORS[i]
    html += '<div class="csb-color">' +
              '<div class="csb-color-head">' +
                '<span class="csb-color-label">' + escapeHtml(c.label) + '</span>' +
                '<span class="csb-color-value" data-csbhex="' + c.key + '"></span>' +
              '</div>' +
              csbSwatchesHtml(c) +
            '</div>'
  }
  return html + '</div>'
}

// 一排 = 一颗「默认」+ 美化页那六档灰 + 一颗取色器。
// 灰阶直接借 BEAUTY_SWATCHES：同一份色板不写第二遍，想要别的颜色走取色器
function csbSwatchesHtml(c) {
  var html = '<div class="csb-sws">' +
               '<button class="bt-sw bt-sw-default csb-sw" type="button" data-act="csb-sw"' +
                 ' data-csbfield="' + c.key + '" data-csbval=""' +
                 ' aria-label="' + escapeHtml(c.label) + '默认">' +
                 '<re-icon icon="refresh" size="12"></re-icon>' +
               '</button>'

  for (var i = 0; i < BEAUTY_SWATCHES.length; i++) {
    var hex = csbHex(BEAUTY_SWATCHES[i])
    if (!hex) continue
    html += '<button class="bt-sw csb-sw" type="button" data-act="csb-sw"' +
              ' data-csbfield="' + c.key + '" data-csbval="' + hex + '"' +
              ' style="--sw: ' + hex + '" aria-label="' + hex + '"></button>'
  }

  // 取色器那一颗连壳带 input 都借美化页的 .bt-sw-pick / .bt-cpick，
  // 本页只多挂两个自己的钩子（data-csbpick / .csb-pick）
  return html +
           '<label class="bt-sw csb-sw bt-sw-pick" data-csbpick="' + c.key + '">' +
             '<re-icon icon="bucket" size="12"></re-icon>' +
             '<input class="bt-cpick csb-pick" type="color" data-csbfield="' + c.key + '"' +
               ' aria-label="' + escapeHtml(c.label) + '自定义">' +
           '</label>' +
         '</div>'
}

function csbSlidersHtml(group) {
  var html = '<div class="csb-sliders">'
  for (var i = 0; i < CSB_SLIDERS.length; i++) {
    var s = CSB_SLIDERS[i]
    if (s.group !== group) continue

    // 圆角是唯一有「未设」态的一项，只有它带那颗回退按钮
    var reset = s.key === 'round'
      ? '<button class="csb-reset" type="button" data-act="csb-reset">默认</button>'
      : ''

    html += '<div class="api-slider csb-slider">' +
              '<div class="api-slider-head">' +
                '<span class="api-slider-label">' + escapeHtml(s.label) + '</span>' +
                '<span class="csb-head-side">' +
                  '<span class="api-slider-value" data-csbval="' + s.key + '"></span>' +
                  reset +
                '</span>' +
              '</div>' +
              '<input class="api-range csb-range" type="range" data-csbkey="' + s.key + '"' +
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
function csbTap(e) {
  var act = e.target.closest('[data-act]')
  if (!act) return

  var name = act.getAttribute('data-act')
  if (name === 'csb-sw') {
    csbSetColor(act.getAttribute('data-csbfield'), act.getAttribute('data-csbval'))
    return
  }
  if (name === 'csb-reset') { csbResetRound(); return }
}

function csbSetColor(field, hex) {
  if (!_csbSkin || !Object.prototype.hasOwnProperty.call(_csbSkin, field)) return
  var v = csbHex(hex)
  if (_csbSkin[field] === v) return

  _csbSkin[field] = v
  csbCommit()
}

function csbPickColor(e) {
  csbSetColor(e.target.getAttribute('data-csbfield'), e.target.value)
}

// 拖过圆角就再也回不到「首尾特殊」那一套，所以这一项单给一颗回退
function csbResetRound() {
  if (!_csbSkin || _csbSkin.round === CSB_ROUND_OFF) return
  _csbSkin.round = CSB_ROUND_OFF
  csbCommit()
}

function csbSlide(e) {
  if (!_csbSkin) return
  var key = e.target.getAttribute('data-csbkey')
  var v = csbClamp(key, e.target.value)
  if (_csbSkin[key] === v) return

  _csbSkin[key] = v
  csbCommit()
}

// 落库 + 三处跟着变：本页控件、预览、底下那条会话
function csbCommit() {
  var all = csbAll()
  var next = {}
  for (var k in all) {
    if (Object.prototype.hasOwnProperty.call(all, k)) next[k] = all[k]
  }
  // 存进去的是副本：与手上这份共用一个对象的话，下一次拖滑块会在写盘之前就把内存里那份改掉
  next[_csbId] = csbClone(_csbSkin)

  if (!storeSet(CSB_KEY, next)) {
    // 写不进去就把手上这份退回存储里的样子，控件不能停在一个没存下的状态上
    _csbSkin = csbNormalizeOne(csbOne(_csbId))
    csbPaint()
    showToast(CSB_SAVE_FAIL)
    return
  }
  _csbAll = next

  csbPaint()
  // 改的全是变量，行结构一条没动：重画会把会话页的 scrollTop 夹一次
  cvBubbleSync(_csbId)
}

// ===== 画 =====
function csbPaint() {
  for (var i = 0; i < CSB_COLORS.length; i++) csbPaintColor(CSB_COLORS[i])
  for (var j = 0; j < CSB_SLIDERS.length; j++) csbPaintSlider(CSB_SLIDERS[j])
  csbPaintPreview()
}

function csbPaintColor(c) {
  var cur = _csbSkin[c.key]

  var sws = _csbEl.querySelectorAll('.csb-sw[data-csbfield="' + c.key + '"]')
  var known = false
  for (var i = 0; i < sws.length; i++) {
    var on = sws[i].getAttribute('data-csbval') === cur
    if (on) known = true
    sws[i].classList[on ? 'add' : 'remove']('is-on')
  }

  // 取色器那一颗顶着当前颜色：色板里没有这一档时，亮的就是它
  var pick = _csbEl.querySelector('[data-csbpick="' + c.key + '"]')
  var input = _csbEl.querySelector('.csb-pick[data-csbfield="' + c.key + '"]')
  var val = _csbEl.querySelector('[data-csbhex="' + c.key + '"]')

  var own = cur && !known
  pick.classList[own ? 'add' : 'remove']('is-on')
  // 空着时把 --sw 摘掉，让 .bt-sw 自己的兜底底色接手
  if (own) pick.style.setProperty('--sw', cur)
  else pick.style.removeProperty('--sw')
  // 空着时给调色盘一个中性起点：type=color 不接受空串
  input.value = cur || '#888888'
  val.textContent = cur ? cur.toUpperCase() : '默认'
}

function csbPaintSlider(s) {
  var input = _csbEl.querySelector('.csb-range[data-csbkey="' + s.key + '"]')
  var val = _csbEl.querySelector('[data-csbval="' + s.key + '"]')
  if (!input || !val) return

  var off = s.key === 'round' && _csbSkin.round === CSB_ROUND_OFF
  var v = off ? s.def : _csbSkin[s.key]

  input.value = String(v)
  // 未设时报的是原来那两档：20 是外角、6 是首尾贴着的那个收角
  val.textContent = off ? '20 / 6' + s.unit : v + s.unit
  // webkit 没有 ::-webkit-slider-progress，已填充那一段只能靠这条比例
  input.style.setProperty('--api-fill', ((v - s.min) / (s.max - s.min) * 100) + '%')

  if (s.key !== 'round') return
  var reset = _csbEl.querySelector('[data-act="csb-reset"]')
  reset.disabled = off                    // 本来就是默认时按不动，省得让人以为点了没反应
}

// 预览拿的是会话页那份 cvListHtml()，头像也跟着这条会话自己的设置：
// 照着画一遍的话，往后改会话页那一份，预览会在无人察觉的情况下先走形
function csbPaintPreview() {
  var c = ctFindContact(_csbId)
  var face = c ? ctFace(c) : { avatar: AVATAR_FALLBACK }
  var sides = csaSides(_csbId)

  _csbPvEl.setAttribute('style', cvFaceVarStyle(sides) + csbVarStyle(_csbSkin))
  _csbPvEl.innerHTML = cvListHtml(csbPvList(), face.avatar, ctMyAvatar(), sides, false)
}

// 两侧各连发两条：一条的话首尾收角、组内间距这两项都看不出分别
function csbPvList() {
  var now = Date.now()
  return [
    { id: 'csb-pv-1', me: false, kind: 'text', text: '这两条是角色发的', at: now - 180000 },
    { id: 'csb-pv-2', me: false, kind: 'text', text: '收角在挨着的那一侧', at: now - 120000 },
    { id: 'csb-pv-3', me: true, kind: 'text', text: '这两条是我发的', at: now - 60000 },
    { id: 'csb-pv-4', me: true, kind: 'text', text: '底色、圆角、间距、字号都在这儿看', at: now }
  ]
}

// ===== 开 / 关 =====
function openChatSetBubblePage(contactId) {
  if (!ctFindContact(contactId)) return

  if (!_csbEl) {
    _csbEl = buildChatSetBubblePage()
    if (!_csbEl) return
  }

  _csbId = contactId
  // 深拷一份来改：直接改存储里那一份的话，写盘失败时内存已经是新的了
  _csbSkin = csbNormalizeOne(csbOne(contactId))
  csbPaint()
  _csbBodyEl.scrollTop = 0

  _csbEl.setAttribute('aria-hidden', 'false')

  // 强制同步重排，让关闭态先生效再加 show，否则没有滑入动画
  void _csbEl.offsetHeight
  _csbEl.classList.add('show')
}

function closeChatSetBubblePage() {
  if (!_csbEl) return
  _csbEl.classList.remove('show')
  _csbEl.setAttribute('aria-hidden', 'true')
}

// 会话页整页关闭时用：本页直接消失，不播滑出动画，与 csHideNow() 同一个理由
function csbHideNow() {
  if (!_csbEl) return
  _csbEl.classList.add('is-swap')
  _csbEl.classList.remove('show')
  void _csbEl.offsetHeight
  _csbEl.classList.remove('is-swap')
  _csbEl.setAttribute('aria-hidden', 'true')
}
