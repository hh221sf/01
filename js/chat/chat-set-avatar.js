// ===== 头像显示页 =====
// 详情参考 PROMPT/32_头像显示页.md
// 会话设置页「美化 → 头像显示」点进来的二级页，前缀 csa。
// 每条会话各存一份：同一份设置在别人那条会话上不生效。
// 本页是会话设置里第一处真落库的设置，改完立刻回写、并让底下那条会话跟着变。
// 依赖：store.js、home.js（escapeHtml / showToast）、chat-main.js（ctFindContact / ctFace /
// ctMyAvatar）、chat-room.js（cvListHtml / cvSkinStyle / cvFaceVarsSync / cvFaceRelist）

var CSA_KEY = 'chat.face.skin'

var CSA_SIZE_MIN = 20
var CSA_SIZE_MAX = 56
var CSA_SIZE_DEF = 32
var CSA_ROUND_MAX = 50           // 圆角按百分比走：半径到边长的一半就是正圆，再大没有意义
var CSA_ROUND_DEF = 50
var CSA_POS_DEF = 'start'
var CSA_SHOW_DEF = 'all'

var CSA_SAVE_FAIL = '设置没能存下'

// 显示是四选一，不是两颗开关：两颗开关能摆出的四种状态就是这四行，
// 摊成一列反而一眼看得出「现在是哪一种」
var CSA_SHOWS = [
  { id: 'all',   name: '头像全部显示', desc: '角色与用户两侧都挂头像' },
  { id: 'no-ta', name: '隐藏角色头像', desc: '角色那侧的气泡贴左边缘' },
  { id: 'no-me', name: '隐藏用户头像', desc: '用户那侧的气泡贴右边缘' },
  { id: 'none',  name: '头像全部隐藏', desc: '两侧的气泡都贴边，只剩气泡' }
]

var CSA_POSES = [
  { id: 'start',  name: '消息开头显示', desc: '贴着连发那一组的第一条' },
  { id: 'top',    name: '消息上方显示', desc: '自成一行，压在一组上面' },
  { id: 'each',   name: '每条消息显示', desc: '一组里每一条各挂一颗' },
  { id: 'end',    name: '消息结尾显示', desc: '贴着连发那一组的最后一条' },
  { id: 'bottom', name: '消息下方显示', desc: '自成一行，垫在一组下面' }
]

// 两处滑块共用一份量程表，scope 只有 base / ta 两种
var CSA_SLIDERS = [
  { key: 'size',  label: '头像大小', min: CSA_SIZE_MIN, max: CSA_SIZE_MAX,
    unit: 'px', left: '小', right: '大' },
  { key: 'round', label: '头像圆角', min: 0, max: CSA_ROUND_MAX,
    unit: '%', left: '方', right: '圆' }
]

// ===== 存储 =====
// 一张表存全部会话：{ [contactId]: { show, size, round, pos, split, ta: { size, round, pos } } }
var _csaAll = null

function csaAll() {
  if (_csaAll === null) _csaAll = csaNormalizeAll(storeGet(CSA_KEY, null))
  return _csaAll
}

function csaNormalizeAll(raw) {
  var out = {}
  if (!raw || typeof raw !== 'object') return out
  for (var k in raw) {
    if (!Object.prototype.hasOwnProperty.call(raw, k)) continue
    out[k] = csaNormalizeOne(raw[k])
  }
  return out
}

function csaDefault() {
  // 出厂值必须与 chat-room.css 里 .cv-list 那四条兜底变量一致：
  // 没进过本页的会话，看到的仍是原来那副样子
  return {
    show: CSA_SHOW_DEF,
    size: CSA_SIZE_DEF,
    round: CSA_ROUND_DEF,
    pos: CSA_POS_DEF,
    split: false,
    ta: { size: CSA_SIZE_DEF, round: CSA_ROUND_DEF, pos: CSA_POS_DEF }
  }
}

function csaNormalizeOne(raw) {
  var s = csaDefault()
  if (!raw || typeof raw !== 'object') return s

  if (csaHasId(CSA_SHOWS, raw.show)) s.show = raw.show
  s.size = csaClampSize(raw.size)
  s.round = csaClampRound(raw.round)
  if (csaHasId(CSA_POSES, raw.pos)) s.pos = raw.pos
  s.split = raw.split === true

  var t = raw.ta && typeof raw.ta === 'object' ? raw.ta : null
  // 没单独设过角色时，角色那一份从通用值起步 —— 打开开关的第一眼不该是出厂值
  s.ta.size = t ? csaClampSize(t.size) : s.size
  s.ta.round = t ? csaClampRound(t.round) : s.round
  s.ta.pos = t && csaHasId(CSA_POSES, t.pos) ? t.pos : s.pos
  return s
}

function csaHasId(list, id) {
  for (var i = 0; i < list.length; i++) {
    if (list[i].id === id) return true
  }
  return false
}

function csaClampSize(v) {
  var n = Math.round(Number(v))
  if (!isFinite(n)) return CSA_SIZE_DEF
  if (n < CSA_SIZE_MIN) return CSA_SIZE_MIN
  if (n > CSA_SIZE_MAX) return CSA_SIZE_MAX
  return n
}

function csaClampRound(v) {
  var n = Math.round(Number(v))
  if (!isFinite(n)) return CSA_ROUND_DEF
  if (n < 0) return 0
  if (n > CSA_ROUND_MAX) return CSA_ROUND_MAX
  return n
}

function csaOne(id) {
  var all = csaAll()
  return Object.prototype.hasOwnProperty.call(all, id)
    ? all[id]
    : csaDefault()
}

// 会话页要的是「这一侧最终长什么样」，不是原始那份。
// split 关着时角色跟着通用值走 —— 两处各判一次 split，迟早会判歪
function csaSides(id) {
  var s = csaOne(id)
  var t = s.split ? s.ta : s
  return {
    ta: { on: s.show === 'all' || s.show === 'no-me',
          size: t.size, round: t.round, pos: t.pos },
    me: { on: s.show === 'all' || s.show === 'no-ta',
          size: s.size, round: s.round, pos: s.pos }
  }
}

// ===== 页面状态 =====
var _csaEl = null
var _csaBodyEl = null
var _csaPvEl = null
var _csaBaseLabelEl = null
var _csaTaBlockEl = null
var _csaSplitEl = null
var _csaId = ''
var _csaSkin = null

// ===== 建页面「只跑一次」=====
function buildChatSetAvatarPage() {
  var app = document.getElementById('app')
  if (!app) {
    console.error('buildChatSetAvatarPage: 缺少 #app，检查 index.html 骨架')
    return null
  }

  var el = document.createElement('div')
  el.className = 'ct-page csa-page'      // 借 .ct-page 的变量、底色与滑入，只把层级再抬一层
  el.setAttribute('aria-hidden', 'true')
  el.innerHTML = csaPageHtml()
  app.appendChild(el)

  _csaBodyEl = el.querySelector('.ct-body')
  _csaPvEl = el.querySelector('.csa-pv-list')
  _csaBaseLabelEl = el.querySelector('[data-csalabel="base"]')
  _csaTaBlockEl = el.querySelector('[data-csablock="ta"]')
  _csaSplitEl = el.querySelector('[data-act="csa-split"]')

  el.querySelector('.api-back').addEventListener('click', closeChatSetAvatarPage)
  el.addEventListener('click', csaTap)

  // 滑块走 input 事件，不能挂在那个 click 委托上：拖动时 click 一次都不发
  var ranges = el.querySelectorAll('.csa-range')
  for (var i = 0; i < ranges.length; i++) {
    ranges[i].addEventListener('input', csaSlide)
  }
  return el
}

function csaPageHtml() {
  return '<div class="ct-header">' +
           '<div class="api-header">' +
             '<button class="api-back" type="button" aria-label="返回">' +
               '<re-icon icon="chevron-left" size="20"></re-icon>' +
             '</button>' +
             '<div class="api-heading">' +
               '<h1 class="api-title">头像显示</h1>' +
               '<div class="api-subtitle">AVATAR</div>' +
             '</div>' +
           '</div>' +
         '</div>' +

         '<div class="ct-body scroll-area">' +
           // 预览用的是会话页那份真行元素，不是照着画的仿品，见 PROMPT/32 §4
           '<div class="csa-pv"><div class="cv-list csa-pv-list"></div></div>' +

           '<div class="api-section-label">DISPLAY</div>' +
           csaOptsHtml(CSA_SHOWS, 'show', '') +

           '<div class="api-section-label" data-csalabel="base">AVATAR</div>' +
           csaSlidersHtml('base') +
           csaOptsHtml(CSA_POSES, 'pos', 'base') +

           // 开关是 CHARACTER 这一组的第一行，角色那几件跟在它下面：
           // 单开一组只放一颗开关，会看着像与下面那组无关
           '<div class="api-section-label">CHARACTER</div>' +
           '<div class="csa-list">' +
             '<div class="csa-row is-static">' +
               '<span class="csa-row-text">' +
                 '<span class="csa-row-name">单独设置角色头像</span>' +
                 '<span class="csa-row-desc">关着时角色与用户共用上面那一份</span>' +
               '</span>' +
               '<button class="img-switch" type="button" data-act="csa-split"' +
                 ' aria-pressed="false" aria-label="单独设置角色头像"></button>' +
             '</div>' +
           '</div>' +

           '<div class="csa-ta" data-csablock="ta" hidden>' +
             csaSlidersHtml('ta') +
             csaOptsHtml(CSA_POSES, 'pos', 'ta') +
           '</div>' +

           '<div class="csa-note">这一页只作用于当前这条会话</div>' +
         '</div>'
}

function csaSlidersHtml(scope) {
  var html = '<div class="csa-sliders">'
  for (var i = 0; i < CSA_SLIDERS.length; i++) {
    var s = CSA_SLIDERS[i]
    html += '<div class="api-slider csa-slider">' +
              '<div class="api-slider-head">' +
                '<span class="api-slider-label">' + escapeHtml(s.label) + '</span>' +
                '<span class="api-slider-value" data-csaval="' + scope + '.' + s.key + '"></span>' +
              '</div>' +
              '<input class="api-range csa-range" type="range"' +
                ' data-csakey="' + s.key + '" data-csascope="' + scope + '"' +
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

// 一组单选：整行是按钮，选中的那行右端亮一枚勾。
// 勾平时也占着位置，选中与否行宽不跳
function csaOptsHtml(list, kind, scope) {
  var html = '<div class="csa-list" data-csaopts="' + kind + (scope ? '.' + scope : '') + '">'
  for (var i = 0; i < list.length; i++) {
    var o = list[i]
    html += '<button class="csa-row csa-opt" type="button"' +
              ' data-act="csa-' + kind + '" data-csascope="' + scope + '"' +
              ' data-id="' + escapeHtml(o.id) + '" aria-pressed="false">' +
              '<span class="csa-row-text">' +
                '<span class="csa-row-name">' + escapeHtml(o.name) + '</span>' +
                '<span class="csa-row-desc">' + escapeHtml(o.desc) + '</span>' +
              '</span>' +
              '<span class="csa-opt-check"><re-icon icon="check" size="16"></re-icon></span>' +
            '</button>'
  }
  return html + '</div>'
}

// ===== 事件 =====
function csaTap(e) {
  var act = e.target.closest('[data-act]')
  if (!act) return

  var name = act.getAttribute('data-act')
  if (name === 'csa-show') { csaPickShow(act.getAttribute('data-id')); return }
  if (name === 'csa-pos') {
    csaPickPos(act.getAttribute('data-csascope'), act.getAttribute('data-id'))
    return
  }
  if (name === 'csa-split') { csaToggleSplit(); return }
}

function csaPickShow(id) {
  if (!_csaSkin || _csaSkin.show === id || !csaHasId(CSA_SHOWS, id)) return
  _csaSkin.show = id
  csaCommit(true)
}

function csaPickPos(scope, id) {
  if (!_csaSkin || !csaHasId(CSA_POSES, id)) return
  var host = scope === 'ta' ? _csaSkin.ta : _csaSkin
  if (host.pos === id) return
  host.pos = id
  csaCommit(true)
}

// 打开的这一刻把通用值抄进角色那一份：不抄的话，角色会突然跳成上一次单独设过的样子
function csaToggleSplit() {
  if (!_csaSkin) return
  if (!_csaSkin.split) {
    _csaSkin.ta = { size: _csaSkin.size, round: _csaSkin.round, pos: _csaSkin.pos }
  }
  _csaSkin.split = !_csaSkin.split
  csaCommit(true)
}

function csaSlide(e) {
  if (!_csaSkin) return
  var input = e.target
  var scope = input.getAttribute('data-csascope')
  var key = input.getAttribute('data-csakey')
  var host = scope === 'ta' ? _csaSkin.ta : _csaSkin
  var v = key === 'size' ? csaClampSize(input.value) : csaClampRound(input.value)
  if (host[key] === v) return

  host[key] = v
  // 拖滑块只改尺寸，不改结构：底下那条会话只更新变量，重画会把它的 scrollTop 夹一次
  csaCommit(false)
}

function csaClone(s) {
  return {
    show: s.show, size: s.size, round: s.round, pos: s.pos, split: s.split,
    ta: { size: s.ta.size, round: s.ta.round, pos: s.ta.pos }
  }
}

// 落库 + 三处跟着变：本页控件、预览、底下那条会话。
// structural = 显示 / 位置这种要重排行元素的改动
function csaCommit(structural) {
  var all = csaAll()
  var next = {}
  for (var k in all) {
    if (Object.prototype.hasOwnProperty.call(all, k)) next[k] = all[k]
  }
  // 存进去的是副本：存的与手上这份共用一个对象的话，
  // 下一次拖滑块会在写盘之前就把内存里那份改掉
  next[_csaId] = csaClone(_csaSkin)

  if (!storeSet(CSA_KEY, next)) {
    // 写不进去就把手上这份退回存储里的样子，控件不能停在一个没存下的状态上
    _csaSkin = csaNormalizeOne(csaOne(_csaId))
    csaPaint()
    showToast(CSA_SAVE_FAIL)
    return
  }
  _csaAll = next

  csaPaint()
  if (structural) cvFaceRelist(_csaId)
  else cvFaceVarsSync(_csaId)
}

// ===== 画 =====
function csaPaint() {
  csaPaintOpts('show', '', _csaSkin.show)
  csaPaintOpts('pos', 'base', _csaSkin.pos)
  csaPaintOpts('pos', 'ta', _csaSkin.ta.pos)

  csaPaintSlider('base', 'size', _csaSkin.size)
  csaPaintSlider('base', 'round', _csaSkin.round)
  csaPaintSlider('ta', 'size', _csaSkin.ta.size)
  csaPaintSlider('ta', 'round', _csaSkin.ta.round)

  _csaSplitEl.setAttribute('aria-pressed', _csaSkin.split ? 'true' : 'false')
  _csaTaBlockEl.hidden = !_csaSkin.split
  // 分开设置之后，上面那一组只管用户那侧了，小标题得说清楚
  _csaBaseLabelEl.textContent = _csaSkin.split ? 'MY AVATAR' : 'AVATAR'

  csaPaintPreview()
}

function csaPaintOpts(kind, scope, id) {
  var box = _csaEl.querySelector('[data-csaopts="' + kind + (scope ? '.' + scope : '') + '"]')
  if (!box) return
  var rows = box.querySelectorAll('.csa-opt')
  for (var i = 0; i < rows.length; i++) {
    var on = rows[i].getAttribute('data-id') === id
    rows[i].classList[on ? 'add' : 'remove']('is-on')
    rows[i].setAttribute('aria-pressed', on ? 'true' : 'false')
  }
}

function csaPaintSlider(scope, key, v) {
  var input = _csaEl.querySelector('.csa-range[data-csascope="' + scope + '"][data-csakey="' + key + '"]')
  var val = _csaEl.querySelector('[data-csaval="' + scope + '.' + key + '"]')
  if (!input || !val) return

  var s = key === 'size' ? CSA_SLIDERS[0] : CSA_SLIDERS[1]
  input.value = String(v)
  val.textContent = v + s.unit
  // webkit 没有 ::-webkit-slider-progress，已填充那一段只能靠这条比例
  input.style.setProperty('--api-fill', ((v - s.min) / (s.max - s.min) * 100) + '%')
}

// 预览拿的是会话页那份 cvListHtml()，不是照着画一遍：
// 分组、头像落在哪一条这套规则只该有一份
function csaPaintPreview() {
  var c = ctFindContact(_csaId)
  var face = c ? ctFace(c) : { avatar: AVATAR_FALLBACK }
  var sides = csaSides(_csaId)

  // 走 cvSkinStyle()：预览里的气泡也该是这条会话真实的样子，
  // 只拼头像那几条的话，设过气泡的会话在这里会看到另一副模样
  _csaPvEl.setAttribute('style', cvSkinStyle(_csaId, sides))
  _csaPvEl.innerHTML = cvListHtml(csaPvList(), face.avatar, ctMyAvatar(), sides, false)
}

// 用户一条 + 角色连发两条：只有这样才看得出「开头 / 结尾 / 每条」的分别，
// 两侧各只有一条的话五种位置里有三种长得一样
function csaPvList() {
  var now = Date.now()
  return [
    { id: 'csa-pv-1', me: true, kind: 'text', text: '我想养一只小狗', at: now - 120000 },
    { id: 'csa-pv-2', me: false, kind: 'text', text: '你不是有了吗', at: now - 60000 },
    { id: 'csa-pv-3', me: false, kind: 'text', text: '汪', at: now }
  ]
}

// ===== 开 / 关 =====
function openChatSetAvatarPage(contactId) {
  if (!ctFindContact(contactId)) return

  if (!_csaEl) {
    _csaEl = buildChatSetAvatarPage()
    if (!_csaEl) return
  }

  _csaId = contactId
  // 深拷一份来改：直接改存储里那一份的话，写盘失败时内存已经是新的了
  _csaSkin = csaNormalizeOne(csaOne(contactId))
  csaPaint()
  _csaBodyEl.scrollTop = 0

  _csaEl.setAttribute('aria-hidden', 'false')

  // 强制同步重排，让关闭态先生效再加 show，否则没有滑入动画
  void _csaEl.offsetHeight
  _csaEl.classList.add('show')
}

function closeChatSetAvatarPage() {
  if (!_csaEl) return
  _csaEl.classList.remove('show')
  _csaEl.setAttribute('aria-hidden', 'true')
}

// 会话页整页关闭时用：本页直接消失，不播滑出动画，与 csHideNow() 同一个理由
function csaHideNow() {
  if (!_csaEl) return
  _csaEl.classList.add('is-swap')
  _csaEl.classList.remove('show')
  void _csaEl.offsetHeight
  _csaEl.classList.remove('is-swap')
  _csaEl.setAttribute('aria-hidden', 'true')
}
