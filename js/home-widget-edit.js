// ===== 桌面组件编辑弹窗 =====
// 非编辑模式下点一下组件就开这张卡：按 HOME_WIDGET_TYPES[type].edit 生成表单，
// 图片走 avatar-picker.js 的单例（它是 z-index 15，一定盖在本弹窗之上）。
// 单例：首次调用才创建，之后三个组件共用同一个实例，挂在 #app 下。

var HWE_TEXT_MAX = 40            // 三个组件的文字都是单行省略号，再长也显示不出来

var _hweEl = null                // 弹窗根节点，建好后一直留在 DOM 里
var _hweBodyEl = null            // 表单区，每次打开重填
var _hweTitleEl = null
var _hweId = ''                  // 正在编辑的组件 id，关闭时清空
var _hweDraft = null             // 本次改动的草稿；点取消直接丢，不碰 widget.config

function hweWidgetById(id) {
  if (!id || typeof homeWidgets === 'undefined' || !homeWidgets) return null
  for (var i = 0; i < homeWidgets.length; i++) {
    if (homeWidgets[i].id === id) return homeWidgets[i]
  }
  return null
}

// ===== 建弹窗「只跑一次」=====
function buildWidgetEditModal() {
  var app = document.getElementById('app')
  // 缺少元素报错 —— 静默 return 会变成「点了组件什么都不发生且无从排查」
  if (!app) {
    console.error('buildWidgetEditModal: 缺少 #app，检查 index.html 骨架')
    return null
  }

  var el = document.createElement('div')
  el.className = 'hwe-modal'
  el.setAttribute('aria-hidden', 'true')
  el.hidden = true

  el.innerHTML =
    '<div class="hwe-scrim" data-hwe="close"></div>' +
    '<div class="hwe-card" role="dialog" aria-modal="true" aria-label="编辑组件">' +
      // 顺序与全站页面顶栏一致：中文标题在上、英文小标题在下
      '<h2 class="hwe-title">编辑组件</h2>' +
      '<div class="hwe-eyebrow">EDIT WIDGET</div>' +
      '<div class="hwe-body"></div>' +
      '<div class="hwe-actions">' +
        '<button class="hwe-btn" type="button" data-hwe="close">取消</button>' +
        '<button class="hwe-btn hwe-btn-primary" type="button" data-hwe="save">保存</button>' +
      '</div>' +
    '</div>'

  app.appendChild(el)

  _hweBodyEl = el.querySelector('.hwe-body')
  _hweTitleEl = el.querySelector('.hwe-title')

  // 事件委托，不给每个按钮单独绑
  el.addEventListener('click', function (e) {
    var act = e.target.closest('[data-hwe]')
    if (!act) return
    var name = act.getAttribute('data-hwe')
    if (name === 'close') { closeHomeWidgetEdit(); return }
    if (name === 'save') { hweSave(); return }
    if (name === 'pick') { hwePick(act.getAttribute('data-key')); return }
  })

  return el
}

// ===== 表单 =====
// 图片项先排成一行方图（最多两张），文字项跟在后面，一项一行
function hweFieldsHtml(fields, vals) {
  var imgs = '', texts = '', i, f
  for (i = 0; i < fields.length; i++) {
    f = fields[i]
    if (f.type === 'image') {
      imgs +=
        '<button class="hwe-thumb" type="button" data-hwe="pick" data-key="' + escapeHtml(f.key) + '">' +
          '<span class="hwe-thumb-img">' +
            '<img data-hwe-thumb="' + escapeHtml(f.key) + '" src="' + escapeHtml(vals[f.key]) + '" alt="">' +
          '</span>' +
          '<span class="hwe-thumb-label">' + escapeHtml(f.label) + '</span>' +
        '</button>'
    } else {
      texts +=
        '<label class="hwe-field">' +
          '<span class="hwe-label">' + escapeHtml(f.label) + '</span>' +
          '<span class="hwe-box">' +
            '<input class="hwe-input" type="text" data-hwe-text="' + escapeHtml(f.key) + '"' +
                  ' value="' + escapeHtml(vals[f.key]) + '" maxlength="' + HWE_TEXT_MAX + '"' +
                  ' placeholder="留空恢复默认" autocomplete="off" autocorrect="off"' +
                  ' autocapitalize="off" spellcheck="false">' +
          '</span>' +
        '</label>'
    }
  }
  return (imgs ? '<div class="hwe-imgs">' + imgs + '</div>' : '') + texts
}

// ===== 打开 / 关闭 =====
function openHomeWidgetEdit(id) {
  var w = hweWidgetById(id)
  if (!w) return
  var def = HOME_WIDGET_TYPES[w.type]
  if (!def || !def.edit || !def.edit.length) return   // 没有可改项的组件不开弹窗

  if (!_hweEl) {
    _hweEl = buildWidgetEditModal()
    if (!_hweEl) return
  }

  _hweId = id
  var vals = homeWidgetValues(w)
  // 图片只存在草稿里：选完立刻看到新图，但不点保存就不落盘
  _hweDraft = {}
  for (var i = 0; i < def.edit.length; i++) {
    if (def.edit[i].type === 'image') _hweDraft[def.edit[i].key] = vals[def.edit[i].key]
  }

  _hweTitleEl.textContent = def.name
  _hweBodyEl.innerHTML = hweFieldsHtml(def.edit, vals)

  _hweEl.hidden = false
  _hweEl.setAttribute('aria-hidden', 'false')
  // 强制同步重排，让关闭态先生效再加 show，否则没有淡入 / 缩放动画
  void _hweEl.offsetHeight
  _hweEl.classList.add('show')
}

function closeHomeWidgetEdit() {
  if (!_hweEl) return
  _hweId = ''
  _hweDraft = null
  _hweEl.classList.remove('show')
  _hweEl.hidden = true
  _hweEl.setAttribute('aria-hidden', 'true')
}

function hwePick(key) {
  if (!key || !_hweDraft) return
  openAvatarPicker(_hweDraft[key], function (url) {
    if (!_hweDraft) return                 // 选图期间弹窗被关掉了，丢弃这次结果
    _hweDraft[key] = url
    var img = _hweEl.querySelector('[data-hwe-thumb="' + key + '"]')
    if (img) img.src = url
  })
}

// ===== 保存 =====
// 与出厂值相同、或文字被清空的项一律从 config 里删掉，不写进存档：
// 这样以后改默认文案 / 默认图，没动过的组件会跟着变
function hweSave() {
  var w = hweWidgetById(_hweId)
  if (!w) { closeHomeWidgetEdit(); return }

  var fields = homeWidgetFields(w.type)
  var cfg = w.config || (w.config = {})
  for (var i = 0; i < fields.length; i++) {
    var f = fields[i]
    var val
    if (f.type === 'image') {
      val = _hweDraft ? _hweDraft[f.key] : ''
    } else {
      var input = _hweEl.querySelector('[data-hwe-text="' + f.key + '"]')
      val = input ? input.value.trim() : ''
    }
    if (!val || val === f.def) delete cfg[f.key]
    else cfg[f.key] = val
  }

  homeSaveLayout()

  // 只重挂这一个组件，不走 homeRenderDesktop() —— 整片重排会打断正在跑的 FLIP 动画
  var el = homeItemEl('widget:' + w.id)
  var body = el ? el.querySelector('.home-widget-body') : null
  if (body) homeWidgetMount(body, w)

  closeHomeWidgetEdit()
}
