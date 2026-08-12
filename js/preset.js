// ===== 预设页 =====
// 设计与理由见 PROMPT/30_预设页.md，提示词正文见 PROMPT/28_聊天回复提示词（正式）.md
// 列表页是一级页（同设置页 / 世界书页），编辑页是叠在它上面的二级页 —— 没有只读预览态，点开即编辑。
// 两个页面都首次打开才创建、之后常驻 DOM 复用，关闭时不 remove()。
//
// 依赖：store.js（读写）、home.js（escapeHtml / showToast）、
//       setting-api.js（.api-modal / .api-tabs / .api-row / .api-field-box 等公共样式）、
//       preset-seed.js（内置提示词与默认段落表）、
//       profile.js（PF_KEY / pfNormalizeList）、world.js（WB_KEY_BOOKS / wbNormalizeBooks）、
//       chat-main.js（CT_ACCOUNT_KEY / CT_CONTACTS_KEY / ctNormalizeAccount / ctNormalizeContacts）、
//       chat-room.js（CV_MSG_KEY / cvNormalizeAll）。
// 因此本文件必须排在以上文件之后加载。跨文件的读一律先 typeof 判在不在 —— 缺了只是预览里少一段，
// 不能让整页打不开。

var PS_SLIDE = 300               // 必须与 css/preset.css .ps-page 的 transition 一致
var PS_KEY_LIST = 'preset.list'
var PS_KEY_ACTIVE = 'preset.active'

var PS_NAME_DEFAULT = '未命名预设'
var PS_TITLE_DEFAULT = '预设详情'
var PS_TITLE_EYEBROW = 'MY PRESET'
var PS_SEED_NAME = '默认提示词'
var PS_SEED_DESC = '按《28_聊天回复提示词（正式）》拆成的十一段，顺序即优先级。'
var PS_BLOCK_DEFAULT = '未命名段落'
var PS_ICON_SIZE = 16
var PS_UNSET = '未填写'

// §4.8 / §4.9 的两个上限，改这里两处同步
var PS_WORLD_MAX = 24
var PS_HISTORY_MAX = 24

// 占位段：正文不归用户写，每次请求由 App 现拼。能开关、能挪位置，但不能删 ——
// 删掉之后这份预设就再也没法把世界书 / 历史 / 任务送进去了，而页面上看不出少了什么。
var PS_SLOTS = ['world', 'history', 'task']
var PS_SLOT_META = {
  world: {
    name: '世界书',
    note: '由 App 现拼：全局世界书，加上绑定到当前角色的局部世界书；条目没写关键词就常驻注入，写了就按最近对话命中。一条都没命中时写「无启用条目。」，不会整段省掉。'
  },
  history: {
    name: '最近对话',
    note: '由 App 现拼：当前会话最近 24 条消息，一条一行。行首方括号里是消息 id，撤回与引用都靠它定位。超出的就是忘了。'
  },
  task: {
    name: '本次生成任务',
    note: '由 App 现填：最后一条是用户发的就让角色接话，否则让角色自己找话说。这一段按身份发出去，通常挂在 user 上，位置压在最后。'
  }
}

var PS_ROLES = ['system', 'user']

var _psList = []                 // 已保存预设，页面里的唯一真相
var _psActive = ''               // 当前使用中的预设 id
var _psIdSeq = 0                 // 同一毫秒内连建两条也不会撞 id

// 纯 UI 状态
var _psQuery = ''
var _psSearchOpen = false
var _psMenuOpen = false

var _psEl = null                 // 列表页根节点
var _psScrollEl = null
var _psHeadEl = null
var _psSearchEl = null
var _psSearchInputEl = null
var _psSearchBtnEl = null
var _psMenuBtnEl = null
var _psMenuEl = null
var _psMenuScrimEl = null
var _psMenuBlurEl = null
var _psListSecEl = null
var _psListEl = null
var _psEmptyEl = null
var _psActionsEl = null
var _psTimer = null              // 全局唯一计时器，开 / 关互相抢占

var _psDetailEl = null           // 编辑页根节点
var _psDetailScrollEl = null
var _psMode = 'edit'             // create | edit
var _psDraft = null              // 当前页面上的预设副本，表单只改它
var _psClean = ''                // 打开那一刻的草稿快照，用来判断「有没有改过」
var _psPanel = 'overview'        // overview | blocks | preview
var _psOpenBlock = ''            // 手风琴里当前展开的段落 id，同一时刻只有一条
var _psPreviewChar = ''          // 预览用的角色档案 id，空串表示还没选
var _psDetailTitleEl = null
var _psNameInputEl = null
var _psPanelTabsEl = null
var _psPanelBtns = []
var _psPanelEls = {}
var _psDescEl = null
var _psUseRowEl = null
var _psUseValEl = null
var _psBlocksEl = null
var _psPvCharValEl = null
var _psPvStatEl = null
var _psPvSysEl = null
var _psPvUserEl = null
var _psPvUserSecEl = null
var _psCharModalEl = null
var _psCharListEl = null
var _psCharEmptyEl = null
var _psDelModalEl = null
var _psLeaveModalEl = null

// ===== 数据归一化 =====
// 存储是用户可以随手改的，读回来的东西一律不能信
function psStr(v) {
  return typeof v === 'string' ? v : ''
}

function psNum(v) {
  return typeof v === 'number' && isFinite(v) ? v : 0
}

function psNewId(prefix) {
  _psIdSeq++
  return prefix + Date.now() + '-' + _psIdSeq
}

// #app 永远不该滚动。focus() 会让浏览器把目标滚进视野 —— 目标所在的页面还在滑入途中时，
// 这一下会把整个 #app 横向拖走一屏，而且 overflow: hidden 挡不住程序性滚动
function psFocus(el) {
  if (!el) return
  el.focus()
  var app = document.getElementById('app')
  if (!app) return
  app.scrollLeft = 0
  app.scrollTop = 0
}

// 按属性值找节点。逐个比对而不是拼选择器 —— id 是从存储读回来的，
// 里面带个引号就会让 querySelector 当场抛错
function psByAttr(root, attr, value) {
  var els = root.querySelectorAll('[' + attr + ']')
  for (var i = 0; i < els.length; i++) {
    if (els[i].getAttribute(attr) === value) return els[i]
  }
  return null
}

function psIsSlot(slot) {
  for (var i = 0; i < PS_SLOTS.length; i++) {
    if (PS_SLOTS[i] === slot) return true
  }
  return false
}

function psNormalizeBlock(raw) {
  var src = raw && typeof raw === 'object' ? raw : {}
  var slot = psStr(src.slot)
  if (!psIsSlot(slot)) slot = ''
  return {
    id: psStr(src.id),
    slot: slot,
    name: psStr(src.name),
    role: src.role === 'user' ? 'user' : 'system',
    content: slot ? '' : psStr(src.content),   // 占位段的正文归 App，存下来只会误导人
    enabled: src.enabled !== false             // 缺失按启用处理，老数据升上来不会整批变灰
  }
}

// 三个占位段各只能有一份，缺的补在最后：少了哪一个，那份材料就再也进不去，
// 而页面上「有这段但没内容」和「压根没有这段」长得一模一样
function psNormalizeBlocks(raw) {
  var list = Object.prototype.toString.call(raw) === '[object Array]' ? raw : []
  var out = []
  var seen = {}
  var slotSeen = {}
  for (var i = 0; i < list.length; i++) {
    var b = psNormalizeBlock(list[i])
    // 没有 id 的段无法定位，重复 id 会让编辑打到错的那一段，直接丢弃
    if (!b.id || seen[b.id]) continue
    if (b.slot && slotSeen[b.slot]) continue
    seen[b.id] = true
    if (b.slot) slotSeen[b.slot] = true
    out.push(b)
  }
  for (var k = 0; k < PS_SLOTS.length; k++) {
    if (slotSeen[PS_SLOTS[k]]) continue
    out.push(psNewSlotBlock(PS_SLOTS[k]))
  }
  return out
}

function psNewSlotBlock(slot) {
  return {
    id: psNewId('b'),
    slot: slot,
    name: PS_SLOT_META[slot].name,
    role: slot === 'task' ? 'user' : 'system',
    content: '',
    enabled: true
  }
}

function psNormalizePreset(raw) {
  var src = raw && typeof raw === 'object' ? raw : {}
  return {
    id: psStr(src.id),
    name: psStr(src.name),
    description: psStr(src.description),
    blocks: psNormalizeBlocks(src.blocks),
    createdAt: psNum(src.createdAt),
    updatedAt: psNum(src.updatedAt)
  }
}

function psNormalizeList(raw) {
  if (!raw || Object.prototype.toString.call(raw) !== '[object Array]') return []
  var out = []
  var seen = {}
  for (var i = 0; i < raw.length; i++) {
    var p = psNormalizePreset(raw[i])
    if (!p.id || seen[p.id]) continue
    seen[p.id] = true
    out.push(p)
  }
  return out
}

// 空白预设也带三个占位段：没有它们的预设发出去只有规则、没有材料，等于坏的
function psNewPreset(seeded) {
  var blocks = seeded && typeof psSeedBlocks === 'function' ? psSeedBlocks() : psNormalizeBlocks(null)
  return {
    id: psNewId('p'),
    name: seeded ? PS_SEED_NAME : '',
    description: seeded ? PS_SEED_DESC : '',
    blocks: blocks,
    createdAt: 0,
    updatedAt: 0
  }
}

function psFind(id) {
  for (var i = 0; i < _psList.length; i++) {
    if (_psList[i].id === id) return _psList[i]
  }
  return null
}

function psPersistList(list) {
  return storeSet(PS_KEY_LIST, list)
}

// ===== 取值 =====
function psNameOf(p) {
  return p.name.trim() || PS_NAME_DEFAULT
}

function psBlockName(b, i) {
  var t = b.name.trim()
  if (t) return t
  if (b.slot) return PS_SLOT_META[b.slot].name
  var n = i + 1
  return PS_BLOCK_DEFAULT + (n < 10 ? '0' + n : n)
}

function psEnabledCount(p) {
  var n = 0
  for (var i = 0; i < p.blocks.length; i++) {
    if (p.blocks[i].enabled) n++
  }
  return n
}

function psSearchText(p) {
  var out = p.name + ' ' + p.description
  for (var i = 0; i < p.blocks.length; i++) {
    out += ' ' + p.blocks[i].name + ' ' + p.blocks[i].content
  }
  return out.toLowerCase()
}

// 当前使用中的那份。存的 id 找不到时退回第一份 —— 预设被删掉之后不能变成「谁都不用」
function psActivePreset() {
  var hit = psFind(_psActive)
  if (hit) return hit
  return _psList.length ? _psList[0] : null
}

function psSetActive(id) {
  if (!psFind(id)) return
  var old = _psActive
  _psActive = id
  if (!storeSet(PS_KEY_ACTIVE, id)) {
    _psActive = old
    showToast('保存失败，浏览器不允许本地存储')
    return
  }
  psRenderList()
  psPaintUseRow()
}

// ===== 提示词拼装 =====
// 这一段是《28》§2 ~ §4 的实现，chat-ai.js 接上之后直接调 psAssemble()，不要再抄一份。
// opts: { preset, charId, contactId, msgs, now }
function psAssemble(opts) {
  var o = opts || {}
  var preset = o.preset || psActivePreset()
  if (!preset) return { segs: [], system: '', user: '' }

  var char = psCharById(o.charId)
  var acc = psAccount()
  var msgs = o.msgs || psMsgsOf(o.contactId)
  var tokens = psTokens(char, acc, o.now || new Date())

  var segs = []
  for (var i = 0; i < preset.blocks.length; i++) {
    var b = preset.blocks[i]
    if (!b.enabled) continue
    var text = b.slot ? psSlotText(b.slot, o.charId, msgs, tokens) : b.content
    text = psFill(text, tokens)
    if (!text) continue                 // 空段不占位置，也不留一行空标题给模型数
    segs.push({ name: psBlockName(b, i), role: b.role, slot: b.slot, text: text })
  }

  return {
    segs: segs,
    system: psJoinRole(segs, 'system'),
    user: psJoinRole(segs, 'user')
  }
}

// 段与段之间空一行，顺序就是预设里的顺序
function psJoinRole(segs, role) {
  var out = []
  for (var i = 0; i < segs.length; i++) {
    if (segs[i].role === role) out.push(segs[i].text)
  }
  return out.join('\n\n')
}

// ===== token 替换 =====
// 模板里的 token 在发请求前一次性换掉，模型看到的永远是真名。
// 密码、账号、手机号一律不进提示词：角色不需要知道，带进去只是把它们送出机器。
function psTokens(char, acc, now) {
  var charName = char ? (char.name.trim() || char.nickname.trim() || 'Untitled') : '{{char}}'
  var userName = acc ? (acc.name.trim() || acc.nickname.trim() || acc.chatId) : '{{user}}'
  return {
    'char': charName,
    'char_nickname': char ? (char.nickname.trim() || charName) : charName,
    'char_signature': char ? (char.signature.trim() || PS_UNSET) : PS_UNSET,
    'char_description': psCharDesc(char),
    'user': userName,
    'user_nickname': acc ? (acc.nickname.trim() || userName) : userName,
    'user_signature': acc ? (acc.sign.trim() || PS_UNSET) : PS_UNSET,
    'user_description': acc ? (acc.mask.trim() || PS_UNSET) : PS_UNSET,
    'now': psNowText(now),
    'weekday': psWeekdayText(now)
  }
}

// 身份与详细描述拼成一段，前面带上性别。两样都空就写「未填写」，不许自己补
function psCharDesc(char) {
  if (!char) return PS_UNSET
  var parts = []
  if (char.identity.trim()) parts.push(char.identity.trim())
  if (char.profileDescription.trim()) parts.push(char.profileDescription.trim())
  if (!parts.length) return PS_UNSET
  return '性别：' + char.gender + '\n' + parts.join('\n\n')
}

function psPad2(n) {
  return n < 10 ? '0' + n : String(n)
}

function psNowText(d) {
  return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日 ' +
         psPad2(d.getHours()) + ':' + psPad2(d.getMinutes())
}

function psWeekdayText(d) {
  return '周' + ['日', '一', '二', '三', '四', '五', '六'][d.getDay()]
}

// 只认已知 token，别的 {{...}} 原样留着 —— 换成空串会让「写错了」和「本来就没填」长得一样
function psFill(text, tokens) {
  return String(text).replace(/\{\{([a-z_]+)\}\}/g, function(all, key) {
    return Object.prototype.hasOwnProperty.call(tokens, key) ? tokens[key] : all
  })
}

// ===== 占位段的正文 =====
function psSlotText(slot, charId, msgs, tokens) {
  if (slot === 'world') return psWorldText(charId, msgs)
  if (slot === 'history') return psHistoryText(msgs, tokens)
  if (slot === 'task') return psTaskText(msgs)
  return ''
}

// ===== 数据源：全部只读，取不到就当没有 =====
function psCharById(id) {
  if (!id) return null
  if (typeof pfNormalizeList !== 'function' || typeof PF_KEY !== 'string') return null
  var list = pfNormalizeList(storeGet(PF_KEY, null))
  for (var i = 0; i < list.length; i++) {
    if (list[i].id === id) return list[i]
  }
  return null
}

function psChars() {
  if (typeof pfNormalizeList !== 'function' || typeof PF_KEY !== 'string') return []
  return pfNormalizeList(storeGet(PF_KEY, null))
}

function psAccount() {
  if (typeof ctNormalizeAccount !== 'function' || typeof CT_ACCOUNT_KEY !== 'string') return null
  return ctNormalizeAccount(storeGet(CT_ACCOUNT_KEY, null))
}

// 预览时只有角色档案 id，会话是挂在好友行上的 —— 用 charId 反查那位好友
function psContactIdOfChar(charId) {
  if (!charId) return ''
  if (typeof ctNormalizeContacts !== 'function' || typeof CT_CONTACTS_KEY !== 'string') return ''
  var list = ctNormalizeContacts(storeGet(CT_CONTACTS_KEY, null))
  for (var i = 0; i < list.length; i++) {
    if (list[i].charId === charId) return list[i].id
  }
  return ''
}

function psMsgsOf(contactId) {
  if (!contactId) return []
  if (typeof cvNormalizeAll !== 'function' || typeof CV_MSG_KEY !== 'string') return []
  var all = cvNormalizeAll(storeGet(CV_MSG_KEY, null))
  var list = all[contactId]
  return Object.prototype.toString.call(list) === '[object Array]' ? list : []
}

function psRecent(msgs) {
  if (msgs.length <= PS_HISTORY_MAX) return msgs
  return msgs.slice(msgs.length - PS_HISTORY_MAX)
}

// ===== 世界书（《28》§4.8）=====
function psWorldText(charId, msgs) {
  var head = '世界书：'
  if (typeof wbNormalizeBooks !== 'function' || typeof WB_KEY_BOOKS !== 'string') {
    return head + '\n无启用条目。'
  }

  var books = wbNormalizeBooks(storeGet(WB_KEY_BOOKS, null))
  var hit = psHitText(msgs)

  // 置顶的书先取，剩下的按存储顺序补齐 —— 世界书吃满上下文之后，最近对话就该被挤掉了
  var ordered = []
  var j
  for (j = 0; j < books.length; j++) {
    if (books[j].pinned) ordered.push(books[j])
  }
  for (j = 0; j < books.length; j++) {
    if (!books[j].pinned) ordered.push(books[j])
  }

  var out = []
  for (var i = 0; i < ordered.length && out.length < PS_WORLD_MAX; i++) {
    var b = ordered[i]
    if (!b.enabled) continue
    if (b.scope === 'local' && !psBoundTo(b, charId)) continue
    for (var k = 0; k < b.entries.length && out.length < PS_WORLD_MAX; k++) {
      var e = b.entries[k]
      if (!e.enabled) continue
      if (!psEntryHit(e, hit)) continue
      out.push('【' + psBookName(b) + ' / ' + psEntryTitle(e, k) + '】\n' + e.content)
    }
  }

  // 一条都没命中也要留着这一段：省掉会让「没有世界书」和「忘了拼世界书」长得一模一样
  if (!out.length) return head + '\n无启用条目。'
  return head + '\n' + out.join('\n\n')
}

function psBoundTo(book, charId) {
  if (!charId) return false
  for (var i = 0; i < book.bindIds.length; i++) {
    if (book.bindIds[i] === charId) return true
  }
  return false
}

// 关键词为空 = 常驻注入；有值就按最近对话命中，不区分大小写、不做分词
function psEntryHit(entry, hitText) {
  var raw = entry.keys.split(/[,，\n]/)
  var keys = []
  for (var i = 0; i < raw.length; i++) {
    var k = raw[i].trim()
    if (k) keys.push(k.toLowerCase())
  }
  if (!keys.length) return true
  for (var j = 0; j < keys.length; j++) {
    if (hitText.indexOf(keys[j]) !== -1) return true
  }
  return false
}

// 命中文本 = 最近 24 条消息的正文，照历史那一套取
function psHitText(msgs) {
  var list = psRecent(msgs || [])
  var out = ''
  for (var i = 0; i < list.length; i++) out += ' ' + psMsgBody(list[i])
  return out.toLowerCase()
}

function psBookName(b) {
  return b.name.trim() || (typeof WB_NAME_DEFAULT === 'string' ? WB_NAME_DEFAULT : '未命名世界书')
}

function psEntryTitle(e, i) {
  if (typeof wbEntryTitle === 'function') return wbEntryTitle(e, i)
  var t = e.title.trim()
  if (t) return t
  var n = i + 1
  return '条目' + (n < 10 ? '0' + n : n)
}

// ===== 最近对话（《28》§4.9）=====
function psHistoryText(msgs, tokens) {
  var head = '最近对话：'
  var list = psRecent(msgs || [])
  if (!list.length) return head + '\n暂无。'

  var rows = []
  for (var i = 0; i < list.length; i++) {
    var m = list[i]
    var who = m.me ? tokens['user'] : tokens['char']
    var body = m.rc ? '[已撤回]' : psQuotePrefix(m, tokens) + psMsgBody(m)
    // 一行 = 一条消息：正文里换一次行，第二行就变成一条没有 id 的消息，撤回和引用会挂错
    rows.push('[' + m.id + '] ' + who + '（' + psStamp(m.at) + '）: ' + psFlat(body))
  }
  return head + '\n' + rows.join('\n')
}

function psFlat(text) {
  return String(text).replace(/\s*\n\s*/g, ' ')
}

function psStamp(at) {
  var d = new Date(psNum(at))
  return d.getFullYear() + '-' + psPad2(d.getMonth() + 1) + '-' + psPad2(d.getDate()) + ' ' +
         psPad2(d.getHours()) + ':' + psPad2(d.getMinutes()) + ':' + psPad2(d.getSeconds())
}

// 引用不另起一行，接在正文前面
function psQuotePrefix(m, tokens) {
  if (!m.q) return ''
  var who = m.q.me ? tokens['user'] : tokens['char']
  return '引用「' + who + ': ' + m.q.text + '」'
}

function psMsgBody(m) {
  if (m.rc) return '[已撤回]'
  if (m.kind === 'voice') return '[语音] ' + m.text
  if (m.kind === 'photo') return '[照片] ' + (m.text || '（对方没有写描述）')
  if (m.kind === 'location') return '[位置] ' + m.text + (m.addr ? '，详细地址"' + m.addr + '"' : '')
  if (m.kind === 'transfer') {
    return '[转账] ¥' + psMoney(m.amt) +
           (m.text ? '，留言"' + m.text + '"' : '') +
           '，当前状态：' + psPaySt(m)
  }
  if (m.kind === 'link') return '[链接] ' + m.text + '（' + m.url + '）' + (m.desc ? ' ' + m.desc : '')
  return m.text
}

function psMoney(cents) {
  var n = psNum(cents)
  return (n / 100).toFixed(2)
}

// 状态站在角色那一侧说话：谁发的决定措辞
function psPaySt(m) {
  if (m.me) {
    if (m.st === 'got') return '你已收下'
    if (m.st === 'back') return '你已退回'
    return '等你收下或退回'
  }
  if (m.st === 'got') return '{{user}}已收下'
  if (m.st === 'back') return '{{user}}已退回'
  return '等{{user}}收下或退回'
}

// ===== 本次生成任务（《28》§4.10）=====
// 会话一条消息都没有时走「主动开口」那一支 —— 那就是加了好友之后第一次开口
function psTaskText(msgs) {
  var list = msgs || []
  var last = list.length ? list[list.length - 1] : null
  if (last && last.me) return typeof AI_TASK_REPLY === 'string' ? AI_TASK_REPLY : ''
  return typeof AI_TASK_OPENER === 'string' ? AI_TASK_OPENER : ''
}

// ===== 建列表页「只跑一次」=====
function buildPresetPage() {
  var app = document.getElementById('app')
  // 缺少元素报错 —— 静默 return 会变成「点了预设什么都不发生且无从排查」
  if (!app) {
    console.error('buildPresetPage: 缺少 #app，检查 index.html 骨架')
    return null
  }

  var el = document.createElement('div')
  el.className = 'ps-page'
  el.setAttribute('aria-hidden', 'true')

  el.innerHTML =
    '<div class="ps-scroll scroll-area">' +
      '<div class="ps-head">' +
        '<button class="ps-back" type="button" aria-label="返回">' +
          '<re-icon icon="chevron-left" size="20"></re-icon>' +
        '</button>' +
        '<div class="ps-heading">' +
          '<div class="ps-eyebrow">PROMPT PRESET</div>' +
          '<h1 class="ps-title">预设</h1>' +
        '</div>' +
        '<div class="ps-head-btns">' +
          '<button class="ps-round" type="button" data-act="search" aria-label="搜索预设" aria-expanded="false">' +
            '<re-icon icon="search" size="18"></re-icon>' +
          '</button>' +
          '<button class="ps-round" type="button" data-act="menu" aria-label="新建" aria-expanded="false">' +
            '<re-icon icon="plus" size="18"></re-icon>' +
          '</button>' +
        '</div>' +
      '</div>' +

      // 页面流内的可折叠行，不是覆盖层；收起时高度为 0
      '<div class="ps-search">' +
        '<div class="ps-search-box">' +
          '<re-icon icon="search" size="18"></re-icon>' +
          '<input type="search" placeholder="搜索预设名称或段落正文" aria-label="搜索预设"' +
                ' autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="search">' +
        '</div>' +
      '</div>' +

      '<div class="ps-list-sec" hidden>' +
        '<div class="ps-sec">预设集</div>' +
        '<div class="ps-list"></div>' +
        '<div class="ps-tip">左边那枚圆点是「这次对话用哪份」，同一时刻只有一份在用。</div>' +
      '</div>' +

      '<div class="ps-empty" hidden></div>' +

      '<div class="ps-actions" hidden>' +
        '<button class="api-btn" type="button" data-act="new-blank">' +
          '<re-icon icon="plus" size="' + PS_ICON_SIZE + '"></re-icon>空白预设' +
        '</button>' +
        '<button class="api-btn api-btn-primary" type="button" data-act="new-seed">' +
          '<re-icon icon="magic-stick" size="' + PS_ICON_SIZE + '"></re-icon>' + PS_SEED_NAME +
        '</button>' +
      '</div>' +
    '</div>' +

    // 菜单、遮罩与弹窗都与 .ps-scroll 平级：放进滚动区里会跟着页面一起滚
    '<div class="ps-menu-scrim" hidden data-act="menu-close"></div>' +
    '<div class="ps-menu-blur" hidden></div>' +
    '<div class="ps-menu" hidden role="menu">' +
      '<button class="ps-menu-item" type="button" role="menuitem" data-act="new-seed">' +
        '<span class="ps-menu-text">新建' + PS_SEED_NAME + '</span>' +
        '<span class="ps-menu-ico"><re-icon icon="magic-stick" size="18"></re-icon></span>' +
      '</button>' +
      '<button class="ps-menu-item" type="button" role="menuitem" data-act="new-blank">' +
        '<span class="ps-menu-text">新建空白预设</span>' +
        '<span class="ps-menu-ico"><re-icon icon="clipboard-add" size="18"></re-icon></span>' +
      '</button>' +
      // 本期只显示，不绑任何事件：不开文件框、不导入导出、也不弹「开发中」
      '<div class="ps-menu-item is-idle">' +
        '<span class="ps-menu-text">导入 JSON</span>' +
        '<span class="ps-menu-ico"><re-icon icon="file-download" size="18"></re-icon></span>' +
      '</div>' +
      '<div class="ps-menu-item is-idle">' +
        '<span class="ps-menu-text">导出 JSON</span>' +
        '<span class="ps-menu-ico"><re-icon icon="file-send" size="18"></re-icon></span>' +
      '</div>' +
    '</div>'

  app.appendChild(el)

  _psScrollEl = el.querySelector('.ps-scroll')
  _psHeadEl = el.querySelector('.ps-head')
  _psSearchEl = el.querySelector('.ps-search')
  _psSearchInputEl = el.querySelector('.ps-search input')
  _psSearchBtnEl = el.querySelector('[data-act="search"]')
  _psMenuBtnEl = el.querySelector('[data-act="menu"]')
  _psMenuEl = el.querySelector('.ps-menu')
  _psMenuScrimEl = el.querySelector('.ps-menu-scrim')
  _psMenuBlurEl = el.querySelector('.ps-menu-blur')
  _psListSecEl = el.querySelector('.ps-list-sec')
  _psListEl = el.querySelector('.ps-list')
  _psEmptyEl = el.querySelector('.ps-scroll > .ps-empty')
  _psActionsEl = el.querySelector('.ps-actions')

  psBindPageEvents(el)
  return el
}

// ===== 列表页事件 =====
function psBindPageEvents(el) {
  var back = el.querySelector('.ps-back')
  if (back) back.addEventListener('click', closePresetPage)

  // 事件委托，动态列表与菜单都不单独绑
  el.addEventListener('click', function(e) {
    // 使用中那枚圆点必须先判：点它不能顺带打开编辑页
    var use = e.target.closest('[data-use]')
    if (use) { psSetActive(use.getAttribute('data-use')); return }

    var act = e.target.closest('[data-act]')
    if (act) { psHandleAction(act.getAttribute('data-act')); return }

    var card = e.target.closest('[data-id]')
    if (card) psOpenDetail('edit', card.getAttribute('data-id'))
  })

  // 卡片是 div[role=button]（里面套着圆点按钮，不能用 button 嵌 button），键盘要能进编辑页
  el.addEventListener('keydown', function(e) {
    if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return
    var card = e.target.closest('[data-id]')
    if (!card) return
    e.preventDefault()
    psOpenDetail('edit', card.getAttribute('data-id'))
  })

  _psSearchInputEl.addEventListener('input', function() {
    // 预设数量是个位数，不加防抖 —— 防抖只会凭空增加输入延迟
    _psQuery = this.value
    psRenderList()
  })
}

function psHandleAction(act) {
  if (act === 'search') { psToggleSearch(); return }
  if (act === 'menu') { psToggleMenu(); return }
  if (act === 'menu-close') { psCloseMenu(); return }
  if (act === 'new-blank') { psCloseMenu(); psOpenDetail('create'); return }
  if (act === 'new-seed') { psCloseMenu(); psOpenDetail('create-seed'); return }
}

// ===== 可折叠搜索行 =====
function psToggleSearch() {
  _psSearchOpen = !_psSearchOpen
  _psSearchBtnEl.setAttribute('aria-expanded', _psSearchOpen ? 'true' : 'false')

  if (_psSearchOpen) {
    _psSearchEl.classList.add('is-open')
    psFocus(_psSearchInputEl)
    return
  }

  // 收起时必须清空搜索词，否则页面会被一个看不见的条件继续筛着
  _psSearchEl.classList.remove('is-open')
  _psSearchInputEl.value = ''
  _psSearchInputEl.blur()
  _psQuery = ''
  psRenderList()
}

// ===== 加号菜单 =====
function psToggleMenu() {
  if (_psMenuOpen) { psCloseMenu(); return }
  psOpenMenu()
}

function psOpenMenu() {
  // 按钮跟着页面滚，菜单位置只能在打开这一刻按实际坐标算
  var btn = _psMenuBtnEl.getBoundingClientRect()
  var page = _psEl.getBoundingClientRect()
  _psMenuEl.style.top = (btn.bottom - page.top + 18) + 'px'
  _psMenuEl.style.right = (page.right - btn.right) + 'px'

  var head = _psHeadEl.getBoundingClientRect()
  _psMenuBlurEl.style.top = Math.max(head.bottom - page.top, 0) + 'px'

  _psMenuOpen = true
  _psMenuScrimEl.hidden = false
  _psMenuBlurEl.hidden = false
  _psMenuEl.hidden = false
  void _psMenuEl.offsetHeight
  _psMenuEl.classList.add('show')
  _psMenuBlurEl.classList.add('show')
  _psMenuBtnEl.setAttribute('aria-expanded', 'true')
}

function psCloseMenu() {
  if (!_psMenuEl) return
  _psMenuOpen = false
  _psMenuEl.classList.remove('show')
  _psMenuEl.hidden = true
  _psMenuBlurEl.classList.remove('show')
  _psMenuBlurEl.hidden = true
  _psMenuScrimEl.hidden = true
  _psMenuBtnEl.setAttribute('aria-expanded', 'false')
}

// ===== 列表渲染 =====
function psRenderList() {
  var q = _psQuery.trim().toLowerCase()
  var list = []
  for (var i = 0; i < _psList.length; i++) {
    if (q && psSearchText(_psList[i]).indexOf(q) === -1) continue
    list.push(_psList[i])
  }

  _psListEl.innerHTML = list.length ? psRowsHtml(list) : ''
  _psListSecEl.hidden = !list.length

  var empty = psEmptyText(list)
  _psEmptyEl.textContent = empty
  _psEmptyEl.hidden = !empty || list.length > 0

  // 底部按钮只在整页空空如也时露面：筛空了不算，那时页面上有文案在解释
  _psActionsEl.hidden = list.length > 0 || !!empty
}

function psRowsHtml(list) {
  var html = ''
  for (var i = 0; i < list.length; i++) html += psRowHtml(list[i])
  return '<div class="ps-rows">' + html + '</div>'
}

function psRowHtml(p) {
  var name = psNameOf(p)
  var on = psActivePreset() === p
  return '<div class="ps-row' + (on ? ' is-on' : '') + '" role="button" tabindex="0"' +
           ' data-id="' + escapeHtml(p.id) + '" aria-label="' + escapeHtml(name) + '">' +
           '<button class="ps-use" type="button" data-use="' + escapeHtml(p.id) + '"' +
                  ' aria-pressed="' + (on ? 'true' : 'false') +
                  '" aria-label="用' + escapeHtml(name) + '生成回复"></button>' +
           '<div class="ps-row-body">' +
             '<div class="ps-row-name">' + escapeHtml(name) + '</div>' +
             '<span class="ps-meta">' +
               '<re-icon icon="layers" size="13"></re-icon>' +
               '<span>' + psEnabledCount(p) + ' / ' + p.blocks.length + ' 段启用' +
                 '<span class="ps-meta-en">' + (on ? 'IN USE' : 'IDLE') + '</span>' +
               '</span>' +
             '</span>' +
             (p.description.trim()
               ? '<span class="ps-meta"><re-icon icon="doc-text" size="13"></re-icon>' +
                 '<span>' + escapeHtml(p.description.trim()) + '</span></span>'
               : '') +
           '</div>' +
           '<span class="ps-row-chevron"><re-icon icon="chevron-right" size="14"></re-icon></span>' +
         '</div>'
}

function psEmptyText(list) {
  if (_psQuery.trim() && !list.length) return '没有匹配的预设'
  return ''                            // 一份都没有时不留提示，底部两个按钮已经说明了下一步
}

// ===== 建编辑页「只跑一次」=====
// 一个页面壳同时负责 create 和 edit：两者只差「保存时是新增还是替换」，DOM 完全一样
function buildPresetDetail() {
  var app = document.getElementById('app')
  if (!app) {
    console.error('buildPresetDetail: 缺少 #app，检查 index.html 骨架')
    return null
  }

  var el = document.createElement('div')
  el.className = 'ps-detail'
  el.setAttribute('aria-hidden', 'true')

  el.innerHTML =
    '<div class="ps-detail-scroll scroll-area">' +
      '<div class="ps-detail-top">' +
        '<button class="ps-back" type="button" aria-label="返回">' +
          '<re-icon icon="chevron-left" size="20"></re-icon>' +
        '</button>' +
        '<div class="ps-detail-heading">' +
          '<h1 class="ps-detail-title">' + PS_TITLE_DEFAULT + '</h1>' +
          '<div class="ps-detail-eyebrow">' + PS_TITLE_EYEBROW + '</div>' +
        '</div>' +
        '<button class="ps-done" type="button" data-act="done">DONE</button>' +
      '</div>' +

      // 左小右大：左边跳去完整预览，右边直接就是名称输入框
      '<div class="ps-quick">' +
        '<button class="ps-quick-left" type="button" data-act="go-preview" aria-label="查看完整提示词">' +
          '<re-icon icon="eye" size="18"></re-icon>' +
          '<span>预览</span>' +
        '</button>' +
        '<div class="ps-quick-right">' +
          '<input class="ps-quick-input" type="text" placeholder="' + PS_NAME_DEFAULT + '"' +
                ' aria-label="预设名称" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">' +
        '</div>' +
      '</div>' +

      '<div class="api-tabs ps-panel-tabs" role="tablist" style="--api-tab-n: 3; --api-tab-i: 0">' +
        '<div class="api-tab-ind" aria-hidden="true"></div>' +
        psPanelTabHtml('overview', 'Overview', true) +
        psPanelTabHtml('blocks', 'Prompts', false) +
        psPanelTabHtml('preview', 'Preview', false) +
      '</div>' +

      '<section class="ps-panel is-active" data-pspanel="overview" role="tabpanel" aria-label="Overview">' +
        '<div class="ps-label">Basics</div>' +
        '<div class="ps-field">' +
          '<div class="ps-field-label">描述</div>' +
          '<textarea class="ps-area" data-field="description" rows="3"' +
                   ' aria-label="描述" placeholder="一句话说明这份预设用在什么场景……"></textarea>' +
        '</div>' +

        '<div class="ps-label">Status</div>' +
        '<button class="api-row ps-use-row" type="button" data-act="use">' +
          '<span class="api-row-label">生成回复时用这份</span>' +
          '<span class="api-row-value is-empty">未使用</span>' +
          '<span class="api-row-chevron"><re-icon icon="chevron-right" size="12"></re-icon></span>' +
        '</button>' +

        '<div class="ps-delete-sec">' +
          '<div class="ps-label">Manage</div>' +
          '<button class="ps-danger" type="button" data-act="del-open">' +
            '<re-icon icon="trash6" size="' + PS_ICON_SIZE + '"></re-icon>删除这份预设' +
          '</button>' +
        '</div>' +
      '</section>' +

      '<section class="ps-panel" data-pspanel="blocks" role="tabpanel" aria-label="Prompts">' +
        '<div class="ps-label">Order</div>' +
        '<div class="ps-hint">从上到下就是角色读到的顺序。世界书、最近对话、本次任务这三段的正文由 App 现拼，' +
          '能开关、能上下挪，但删不掉。</div>' +
        '<div class="ps-blocks"></div>' +
        '<button class="ps-add-block" type="button" data-act="add-block">' +
          '<re-icon icon="plus" size="' + PS_ICON_SIZE + '"></re-icon>新增段落' +
        '</button>' +
      '</section>' +

      '<section class="ps-panel" data-pspanel="preview" role="tabpanel" aria-label="Preview">' +
        '<div class="ps-label">Character</div>' +
        '<button class="api-row" type="button" data-act="char-pick">' +
          '<span class="api-row-label">预览角色</span>' +
          '<span class="api-row-value is-empty">未选择</span>' +
          '<span class="api-row-chevron"><re-icon icon="chevron-right" size="12"></re-icon></span>' +
        '</button>' +
        '<div class="ps-hint">按这个角色的档案、你的账号资料、它绑定的世界书和它在 Chat 里的真实会话拼一遍，' +
          '拼出来的就是这一轮角色读到的全文。</div>' +

        '<div class="ps-label">Full Prompt</div>' +
        '<div class="ps-pv-stat"></div>' +
        '<div class="ps-pv-sec">' +
          '<div class="ps-pv-head">SYSTEM<button class="ps-copy" type="button" data-act="copy-sys">复制</button></div>' +
          '<pre class="ps-pv-body"></pre>' +
        '</div>' +
        '<div class="ps-pv-sec ps-pv-user">' +
          '<div class="ps-pv-head">USER<button class="ps-copy" type="button" data-act="copy-user">复制</button></div>' +
          '<pre class="ps-pv-body"></pre>' +
        '</div>' +
      '</section>' +
    '</div>' +

    psCharModalHtml() +
    psDelModalHtml() +
    psLeaveModalHtml()

  app.appendChild(el)

  _psDetailScrollEl = el.querySelector('.ps-detail-scroll')
  _psDetailTitleEl = el.querySelector('.ps-detail-title')
  _psNameInputEl = el.querySelector('.ps-quick-input')
  _psPanelTabsEl = el.querySelector('.ps-panel-tabs')
  _psDescEl = el.querySelector('[data-field="description"]')
  _psUseRowEl = el.querySelector('.ps-use-row')
  _psUseValEl = el.querySelector('.ps-use-row .api-row-value')
  _psBlocksEl = el.querySelector('.ps-blocks')
  _psPvCharValEl = el.querySelector('[data-act="char-pick"] .api-row-value')
  _psPvStatEl = el.querySelector('.ps-pv-stat')
  _psPvSysEl = el.querySelector('.ps-pv-sec:not(.ps-pv-user) .ps-pv-body')
  _psPvUserSecEl = el.querySelector('.ps-pv-user')
  _psPvUserEl = el.querySelector('.ps-pv-user .ps-pv-body')
  _psCharModalEl = el.querySelector('.ps-char-modal')
  _psCharListEl = el.querySelector('.ps-char-modal .api-modal-list')
  _psCharEmptyEl = el.querySelector('.ps-char-modal .api-modal-empty')
  _psDelModalEl = el.querySelector('.ps-del-modal')
  _psLeaveModalEl = el.querySelector('.ps-leave-modal')

  _psPanelEls = {
    overview: el.querySelector('[data-pspanel="overview"]'),
    blocks: el.querySelector('[data-pspanel="blocks"]'),
    preview: el.querySelector('[data-pspanel="preview"]')
  }

  _psPanelBtns = []
  var btns = el.querySelectorAll('.ps-panel-tabs .api-tab')
  for (var b = 0; b < btns.length; b++) _psPanelBtns.push(btns[b])

  psBindDetailEvents(el)
  return el
}

function psPanelTabHtml(id, name, active) {
  return '<button class="api-tab' + (active ? ' is-active' : '') + '" type="button" role="tab"' +
           ' aria-selected="' + (active ? 'true' : 'false') + '" data-pstab="' + id + '">' +
           '<span>' + name + '</span>' +
         '</button>'
}

function psCharModalHtml() {
  return '<div class="api-modal ps-char-modal" hidden>' +
           '<div class="api-modal-scrim" data-act="char-close"></div>' +
           '<div class="api-modal-card" role="dialog" aria-modal="true" aria-label="选择预览角色">' +
             '<div class="api-modal-head">' +
               '<h2 class="api-modal-title">预览角色</h2>' +
               '<div class="api-modal-eyebrow">SELECT CHARACTER</div>' +
             '</div>' +
             '<div class="api-modal-list scroll-area"></div>' +
             '<div class="api-modal-empty" hidden>暂无角色，前往档案创建</div>' +
             '<div class="api-modal-foot">' +
               '<button class="api-btn" type="button" data-act="char-close">取消</button>' +
             '</div>' +
           '</div>' +
         '</div>'
}

// 删除与返回确认都放页内弹窗，不用原生 confirm()：它会当场戳破整个手机模拟的壳
function psDelModalHtml() {
  return '<div class="api-modal ps-del-modal" hidden>' +
           '<div class="api-modal-scrim" data-act="del-cancel"></div>' +
           '<div class="api-modal-card ps-confirm-card" role="dialog" aria-modal="true" aria-label="删除预设">' +
             '<div class="api-modal-head">' +
               '<h2 class="api-modal-title">删除预设？</h2>' +
               '<div class="api-modal-eyebrow">DELETE</div>' +
             '</div>' +
             '<div class="ps-confirm-text">这份预设和它的全部段落都会被删除，且无法恢复。</div>' +
             '<div class="ps-confirm-btns">' +
               '<button class="api-btn api-btn-primary" type="button" data-act="del-confirm">删除</button>' +
               '<button class="api-btn" type="button" data-act="del-cancel">取消</button>' +
             '</div>' +
           '</div>' +
         '</div>'
}

function psLeaveModalHtml() {
  return '<div class="api-modal ps-leave-modal" hidden>' +
           '<div class="api-modal-scrim" data-act="leave-cancel"></div>' +
           '<div class="api-modal-card ps-confirm-card" role="dialog" aria-modal="true" aria-label="未保存修改">' +
             '<div class="api-modal-head">' +
               '<h2 class="api-modal-title">未保存修改</h2>' +
               '<div class="api-modal-eyebrow">UNSAVED CHANGES</div>' +
             '</div>' +
             '<div class="ps-confirm-text">直接返回会丢失这些修改。</div>' +
             '<div class="ps-confirm-btns ps-leave-btns">' +
               '<button class="api-btn api-btn-primary" type="button" data-act="leave-save">保存</button>' +
               '<button class="api-btn" type="button" data-act="leave-discard">不保存</button>' +
               '<button class="api-btn" type="button" data-act="leave-cancel">取消</button>' +
             '</div>' +
           '</div>' +
         '</div>'
}

// ===== 编辑页事件 =====
function psBindDetailEvents(el) {
  var back = el.querySelector('.ps-back')
  if (back) back.addEventListener('click', psBackFromDetail)

  el.addEventListener('click', function(e) {
    // 段落开关嵌在折叠头里面，必须先判：点它不能顺带展开段落
    var sw = e.target.closest('[data-btoggle]')
    if (sw) { psToggleBlockEnabled(sw.getAttribute('data-btoggle')); return }

    var mv = e.target.closest('[data-bmove]')
    if (mv) { psMoveBlock(mv.getAttribute('data-bmove'), mv.getAttribute('data-dir')); return }

    var role = e.target.closest('[data-brole]')
    if (role) { psSetBlockRole(role.getAttribute('data-bid'), role.getAttribute('data-brole')); return }

    var del = e.target.closest('[data-bdel]')
    if (del) { psDeleteBlock(del.getAttribute('data-bdel')); return }

    var open = e.target.closest('[data-bopen]')
    if (open) { psToggleBlockOpen(open.getAttribute('data-bopen')); return }

    var pick = e.target.closest('[data-charpick]')
    if (pick) { psPickChar(pick.getAttribute('data-charpick')); return }

    var tab = e.target.closest('[data-pstab]')
    if (tab) { psSelectPanel(tab.getAttribute('data-pstab')); return }

    var act = e.target.closest('[data-act]')
    if (act) psHandleDetailAction(act.getAttribute('data-act'))
  })

  // 折叠头是 div[role=button]（里面套着开关按钮），键盘要能展开
  el.addEventListener('keydown', function(e) {
    if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return
    var head = e.target.closest('[data-bopen]')
    if (!head) return
    e.preventDefault()
    psToggleBlockOpen(head.getAttribute('data-bopen'))
  })

  _psNameInputEl.addEventListener('input', function() {
    _psDraft.name = this.value
    psPaintDetailTitle()
  })

  _psDescEl.addEventListener('input', function() {
    _psDraft.description = this.value
  })

  // 段落输入走委托并且只定点更新折叠头 —— 重渲染整列表会丢焦点
  _psBlocksEl.addEventListener('input', function(e) {
    var t = e.target
    var nid = t.getAttribute('data-bname')
    if (nid) {
      var nb = psFindBlock(nid)
      if (nb) { nb.name = t.value; psPaintBlockHead(nid) }
      return
    }
    var cid = t.getAttribute('data-bcontent')
    if (cid) {
      var cb = psFindBlock(cid)
      if (cb) { cb.content = t.value; psPaintBlockHead(cid) }
    }
  })
}

function psHandleDetailAction(act) {
  if (act === 'done') { psSaveDraft(); return }
  if (act === 'go-preview') { psSelectPanel('preview'); return }
  if (act === 'add-block') { psAddBlock(); return }
  if (act === 'use') { psUseDraft(); return }
  if (act === 'char-pick') { psOpenCharModal(); return }
  if (act === 'char-close') { psCloseCharModal(); return }
  if (act === 'copy-sys') { psCopyPreview('system'); return }
  if (act === 'copy-user') { psCopyPreview('user'); return }
  if (act === 'del-open') { psOpenDelModal(); return }
  if (act === 'del-cancel') { psCloseDelModal(); return }
  if (act === 'del-confirm') { psCloseDelModal(); psDeletePreset(); return }
  if (act === 'leave-save') { psCloseLeaveModal(); psSaveDraft(); return }
  if (act === 'leave-discard') { psCloseLeaveModal(); psCloseDetail(); return }
  if (act === 'leave-cancel') { psCloseLeaveModal(); return }
}

// ===== 段落手风琴 =====
function psFindBlock(id) {
  if (!_psDraft) return null
  for (var i = 0; i < _psDraft.blocks.length; i++) {
    if (_psDraft.blocks[i].id === id) return _psDraft.blocks[i]
  }
  return null
}

function psBlockIndex(id) {
  if (!_psDraft) return -1
  for (var i = 0; i < _psDraft.blocks.length; i++) {
    if (_psDraft.blocks[i].id === id) return i
  }
  return -1
}

function psRenderBlocks() {
  // innerHTML 赋值那一瞬间容器高度归零，浏览器会把滚动位置夹回顶部，渲染完必须还原 ——
  // 否则展开 / 收起一段就跳回页首
  var top = _psDetailScrollEl ? _psDetailScrollEl.scrollTop : 0
  var list = _psDraft.blocks
  var html = ''
  for (var i = 0; i < list.length; i++) {
    var b = list[i]
    var id = escapeHtml(b.id)
    html +=
      '<div class="ps-block' + (b.id === _psOpenBlock ? ' is-open' : '') +
           (b.enabled ? '' : ' is-off') + '" data-block="' + id + '">' +
        '<div class="ps-block-head" role="button" tabindex="0" data-bopen="' + id + '"' +
             ' aria-expanded="' + (b.id === _psOpenBlock ? 'true' : 'false') + '">' +
          '<span class="ps-block-no">' + (i + 1) + '</span>' +
          '<span class="ps-block-text">' +
            '<span class="ps-block-title' + (b.name.trim() ? '' : ' is-empty') + '">' +
              escapeHtml(psBlockName(b, i)) +
              (b.slot ? '<span class="ps-block-tag">SLOT</span>' : '') +
            '</span>' +
            '<span class="ps-block-sub">' + psBlockSub(b) + '</span>' +
          '</span>' +
          '<button class="ps-switch" type="button" data-btoggle="' + id + '"' +
                 ' aria-pressed="' + (b.enabled ? 'true' : 'false') + '" aria-label="启用这一段"></button>' +
          '<span class="ps-block-chevron"><re-icon icon="angle-down" size="14"></re-icon></span>' +
        '</div>' +
        '<div class="ps-block-body">' +
          (b.slot ? psSlotBodyHtml(b) : psTextBodyHtml(id)) +
          psBlockToolsHtml(b, id, i, list.length) +
        '</div>' +
      '</div>'
  }
  _psBlocksEl.innerHTML = html

  // 名称与正文用 DOM 赋值，不拼进 HTML 属性：正文很长、带换行
  var nameEls = _psBlocksEl.querySelectorAll('[data-bname]')
  for (var n = 0; n < nameEls.length; n++) {
    var nb = psFindBlock(nameEls[n].getAttribute('data-bname'))
    if (nb) nameEls[n].value = nb.name
  }
  var textEls = _psBlocksEl.querySelectorAll('[data-bcontent]')
  for (var t = 0; t < textEls.length; t++) {
    var tb = psFindBlock(textEls[t].getAttribute('data-bcontent'))
    if (tb) textEls[t].value = tb.content
  }

  if (_psDetailScrollEl) _psDetailScrollEl.scrollTop = top
}

function psTextBodyHtml(id) {
  return '<div class="ps-field">' +
           '<div class="ps-field-label">段落名</div>' +
           '<div class="api-field-box">' +
             '<input class="api-input" type="text" data-bname="' + id + '" aria-label="段落名"' +
                   ' placeholder="给这一段起个名字，方便自己找"' +
                   ' autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">' +
           '</div>' +
         '</div>' +
         '<div class="ps-field">' +
           '<div class="ps-field-label">正文</div>' +
           '<textarea class="ps-area ps-area-lg" data-bcontent="' + id + '" rows="8" aria-label="正文"' +
                    ' placeholder="这一段要写给角色看的话……可以用 {{char}} / {{user}} 这类占位符"></textarea>' +
         '</div>'
}

function psSlotBodyHtml(b) {
  return '<div class="ps-note">' + escapeHtml(PS_SLOT_META[b.slot].note) + '</div>'
}

// 身份、挪位置与删除收在一行：占位段不给删钮，删了这份预设就再也送不出那份材料
function psBlockToolsHtml(b, id, i, total) {
  var first = i === 0
  var last = i === total - 1
  return '<div class="ps-block-tools">' +
           '<div class="ps-role" role="group" aria-label="这一段挂在哪条消息上">' +
             psRoleBtnHtml(id, 'system', b.role === 'system') +
             psRoleBtnHtml(id, 'user', b.role === 'user') +
           '</div>' +
           '<div class="ps-block-btns">' +
             '<button class="ps-tool" type="button" data-bmove="' + id + '" data-dir="up"' +
                    (first ? ' disabled' : '') + ' aria-label="上移">' +
               '<re-icon icon="arrow-up" size="15"></re-icon>' +
             '</button>' +
             '<button class="ps-tool" type="button" data-bmove="' + id + '" data-dir="down"' +
                    (last ? ' disabled' : '') + ' aria-label="下移">' +
               '<re-icon icon="arrow-down" size="15"></re-icon>' +
             '</button>' +
             (b.slot ? '' :
               '<button class="ps-tool" type="button" data-bdel="' + id + '" aria-label="删除这一段">' +
                 '<re-icon icon="trash6" size="15"></re-icon>' +
               '</button>') +
           '</div>' +
         '</div>'
}

function psRoleBtnHtml(id, role, on) {
  return '<button class="ps-role-btn' + (on ? ' is-on' : '') + '" type="button"' +
           ' data-bid="' + id + '" data-brole="' + role + '" aria-pressed="' + (on ? 'true' : 'false') + '">' +
           role +
         '</button>'
}

function psBlockSub(b) {
  var head = b.enabled ? b.role : '已停用'
  if (b.slot) return head + ' · 由 App 现拼'
  return head + ' · ' + b.content.length + ' 字'
}

// 输入时只更新这一段的折叠头，不重渲染整列表（会丢焦点）
function psPaintBlockHead(id) {
  var b = psFindBlock(id)
  if (!b) return
  var row = psByAttr(_psBlocksEl, 'data-block', id)
  if (!row) return

  var titleEl = row.querySelector('.ps-block-title')
  if (titleEl) {
    titleEl.textContent = psBlockName(b, psBlockIndex(id))
    if (b.name.trim()) titleEl.classList.remove('is-empty')
    else titleEl.classList.add('is-empty')
  }

  var subEl = row.querySelector('.ps-block-sub')
  if (subEl) subEl.textContent = psBlockSub(b)
}

// 同一时刻只展开一段：正文很长，展开多段会把页面拉到找不着北
function psToggleBlockOpen(id) {
  _psOpenBlock = _psOpenBlock === id ? '' : id
  psRenderBlocks()
}

function psToggleBlockEnabled(id) {
  var b = psFindBlock(id)
  if (!b) return
  b.enabled = !b.enabled

  var row = psByAttr(_psBlocksEl, 'data-block', id)
  if (row) {
    var sw = row.querySelector('[data-btoggle]')
    if (sw) sw.setAttribute('aria-pressed', b.enabled ? 'true' : 'false')
    if (b.enabled) row.classList.remove('is-off')
    else row.classList.add('is-off')
  }
  psPaintBlockHead(id)
}

function psSetBlockRole(id, role) {
  var b = psFindBlock(id)
  if (!b) return
  if (PS_ROLES.indexOf(role) === -1) return
  b.role = role
  psRenderBlocks()
}

// 上下挪一格。挪的是顺序，顺序就是优先级，所以整列表重画（序号全变了）
function psMoveBlock(id, dir) {
  var i = psBlockIndex(id)
  if (i === -1) return
  var j = dir === 'up' ? i - 1 : i + 1
  if (j < 0 || j >= _psDraft.blocks.length) return

  var tmp = _psDraft.blocks[i]
  _psDraft.blocks[i] = _psDraft.blocks[j]
  _psDraft.blocks[j] = tmp
  // 挪完保持展开、并按原滚动位置重画（psRenderBlocks 自己还原）：连点两下才好用。
  // 不要在这里调 scrollIntoView —— 它会把整个 #app 横向拖走一屏，理由同 psFocus()
  _psOpenBlock = id
  psRenderBlocks()
}

// 新段落插在第一个占位段前面：占位段是「材料 + 任务」，规则段该排在它们上面
function psAddBlock() {
  var b = { id: psNewId('b'), slot: '', name: '', role: 'system', content: '', enabled: true }
  var at = _psDraft.blocks.length
  for (var i = 0; i < _psDraft.blocks.length; i++) {
    if (_psDraft.blocks[i].slot) { at = i; break }
  }
  _psDraft.blocks.splice(at, 0, b)
  _psOpenBlock = b.id                 // 新增的直接展开，用户不用再点一次
  psRenderBlocks()

  var input = psByAttr(_psBlocksEl, 'data-bname', b.id)
  psFocus(input)
}

function psDeleteBlock(id) {
  var b = psFindBlock(id)
  if (!b || b.slot) return            // 占位段没有删钮，这里再挡一次
  var next = []
  for (var i = 0; i < _psDraft.blocks.length; i++) {
    if (_psDraft.blocks[i].id !== id) next.push(_psDraft.blocks[i])
  }
  _psDraft.blocks = next
  if (_psOpenBlock === id) _psOpenBlock = ''
  psRenderBlocks()
}

// ===== 分页切换：只切内容面板，不重建页面、不丢草稿 =====
function psSelectPanel(id) {
  var order = ['overview', 'blocks', 'preview']
  var idx = order.indexOf(id)
  if (idx === -1) { id = 'overview'; idx = 0 }
  _psPanel = id

  _psPanelTabsEl.style.setProperty('--api-tab-i', idx)

  for (var i = 0; i < _psPanelBtns.length; i++) {
    var active = _psPanelBtns[i].getAttribute('data-pstab') === id
    if (active) _psPanelBtns[i].classList.add('is-active')
    else _psPanelBtns[i].classList.remove('is-active')
    _psPanelBtns[i].setAttribute('aria-selected', active ? 'true' : 'false')
  }

  for (var k = 0; k < order.length; k++) {
    var panel = _psPanelEls[order[k]]
    if (!panel) continue
    if (order[k] === id) panel.classList.add('is-active')
    else panel.classList.remove('is-active')
  }

  // 预览按当前草稿现算：切进来才算一次，边打字边重拼没有意义还很卡
  if (id === 'preview') psRenderPreview()
}

// ===== 完整预览 =====
function psRenderPreview() {
  if (!_psDraft) return

  var chars = psChars()
  if (_psPreviewChar && !psCharById(_psPreviewChar)) _psPreviewChar = ''
  if (!_psPreviewChar && chars.length) _psPreviewChar = chars[0].id

  var char = psCharById(_psPreviewChar)
  _psPvCharValEl.textContent = char ? psCharName(char) : '未选择'
  if (char) _psPvCharValEl.classList.remove('is-empty')
  else _psPvCharValEl.classList.add('is-empty')

  var contactId = psContactIdOfChar(_psPreviewChar)
  var msgs = psMsgsOf(contactId)
  var built = psAssemble({
    preset: _psDraft,
    charId: _psPreviewChar,
    contactId: contactId,
    msgs: msgs
  })

  var total = built.system.length + built.user.length
  _psPvStatEl.textContent = built.segs.length + ' 段 · ' + total + ' 字 · 历史 ' +
                            psRecent(msgs).length + ' 条'

  _psPvSysEl.textContent = built.system || '（这份预设没有任何 system 段落）'
  _psPvUserEl.textContent = built.user
  _psPvUserSecEl.hidden = !built.user
}

function psCharName(c) {
  return c.name.trim() || c.nickname.trim() || (typeof PF_NAME_DEFAULT === 'string' ? PF_NAME_DEFAULT : 'Untitled')
}

function psOpenCharModal() {
  var chars = psChars()
  var html = ''
  for (var i = 0; i < chars.length; i++) {
    var c = chars[i]
    html += '<button class="api-model' + (c.id === _psPreviewChar ? ' is-selected' : '') + '" type="button"' +
              ' data-charpick="' + escapeHtml(c.id) + '">' +
              '<span class="api-model-name">' + escapeHtml(psCharName(c)) + '</span>' +
              '<span class="api-model-check"><re-icon icon="check" size="' + PS_ICON_SIZE + '"></re-icon></span>' +
            '</button>'
  }
  _psCharListEl.innerHTML = html

  // 外角圆角靠 is-first / is-last 打上去，走 setting-api.js 的公共实现
  var rows = []
  var rowEls = _psCharListEl.querySelectorAll('.api-model')
  for (var r = 0; r < rowEls.length; r++) rows.push(rowEls[r])
  if (typeof apiApplyRowCorners === 'function') apiApplyRowCorners(rows)

  _psCharListEl.hidden = !chars.length
  _psCharEmptyEl.hidden = !!chars.length
  _psCharListEl.scrollTop = 0

  _psCharModalEl.hidden = false
  void _psCharModalEl.offsetHeight
  _psCharModalEl.classList.add('show')
}

function psCloseCharModal() {
  if (!_psCharModalEl) return
  _psCharModalEl.classList.remove('show')
  _psCharModalEl.hidden = true
}

function psPickChar(id) {
  _psPreviewChar = psStr(id)
  psCloseCharModal()
  psRenderPreview()
}

// 复制走异步剪贴板 API，失败就说清楚 —— 不做隐藏的 execCommand 兜底，那条路在新 Safari 上
// 会静默失败，用户以为复制成功了，粘出来是空的
function psCopyPreview(which) {
  var text = which === 'user' ? _psPvUserEl.textContent : _psPvSysEl.textContent
  if (!text) return
  if (!navigator.clipboard || !navigator.clipboard.writeText) {
    showToast('复制失败，浏览器不允许写剪贴板')
    return
  }
  navigator.clipboard.writeText(text).then(function() {
    showToast('已复制')
  }, function() {
    showToast('复制失败，浏览器不允许写剪贴板')
  })
}

// ===== 弹窗：删除 / 未保存确认 =====
function psOpenDelModal() {
  if (!_psDelModalEl) return
  _psDelModalEl.hidden = false
  void _psDelModalEl.offsetHeight
  _psDelModalEl.classList.add('show')
}

function psCloseDelModal() {
  if (!_psDelModalEl) return
  _psDelModalEl.classList.remove('show')
  _psDelModalEl.hidden = true
}

function psOpenLeaveModal() {
  if (!_psLeaveModalEl) return
  _psLeaveModalEl.hidden = false
  void _psLeaveModalEl.offsetHeight
  _psLeaveModalEl.classList.add('show')
}

function psCloseLeaveModal() {
  if (!_psLeaveModalEl) return
  _psLeaveModalEl.classList.remove('show')
  _psLeaveModalEl.hidden = true
}

// ===== 设为使用中 =====
// 「用哪一份」是全局状态，不属于草稿：点下去当场生效，不等 DONE。
// 还没保存过的新预设不能设 —— 那个 id 还不在库里
function psUseDraft() {
  if (_psMode !== 'edit') {
    showToast('先保存这份预设，再设为使用中')
    return
  }
  var cur = psActivePreset()
  if (cur && cur.id === _psDraft.id) return
  psSetActive(_psDraft.id)
  showToast('已设为使用中')
}

function psPaintUseRow() {
  if (!_psUseValEl || !_psDraft) return
  var on = _psMode === 'edit' && psActivePreset() && psActivePreset().id === _psDraft.id
  _psUseValEl.textContent = on ? '使用中' : '未使用'
  if (on) _psUseValEl.classList.remove('is-empty')
  else _psUseValEl.classList.add('is-empty')
  if (on) _psUseRowEl.classList.add('is-on')
  else _psUseRowEl.classList.remove('is-on')
}

// ===== DONE 保存 =====
function psSaveDraft() {
  var now = Date.now()
  var saved = psNormalizePreset(_psDraft)
  saved.updatedAt = now

  // 先在副本上改完再落盘，写失败时内存里的数据还是干净的
  var next = []
  var replaced = false
  for (var i = 0; i < _psList.length; i++) {
    if (_psList[i].id === saved.id) {
      saved.createdAt = _psList[i].createdAt || now
      next.push(saved)
      replaced = true
    } else {
      next.push(_psList[i])
    }
  }
  if (!replaced) {
    saved.createdAt = now
    next.push(saved)
  }

  if (!psPersistList(next)) {
    showToast('保存失败，浏览器不允许本地存储')
    return false                     // 留在编辑页、保留草稿，不能假装成功
  }

  _psList = next
  // 第一份预设自动成为使用中：库里有预设却谁都没在用，会让「魔法棒不出声」变成一桩悬案
  if (!psFind(_psActive)) {
    _psActive = saved.id
    storeSet(PS_KEY_ACTIVE, _psActive)
  }

  _psDraft = psNormalizePreset(saved)
  _psMode = 'edit'                   // 新建的这份已经落地，之后再保存就是替换
  _psClean = psSnapshot(_psDraft)
  psRenderList()
  psCloseDetail()
  return true
}

function psDeletePreset() {
  var next = []
  for (var i = 0; i < _psList.length; i++) {
    if (_psList[i].id !== _psDraft.id) next.push(_psList[i])
  }

  if (!psPersistList(next)) {
    showToast('删除失败，浏览器不允许本地存储')
    return
  }

  _psList = next
  // 删掉的正好是使用中的那份：让位给列表里的第一份，不留一个指向空气的 id
  if (_psActive === _psDraft.id) {
    _psActive = _psList.length ? _psList[0].id : ''
    storeSet(PS_KEY_ACTIVE, _psActive)
  }

  _psClean = psSnapshot(_psDraft)    // 已经删掉了，返回时不该再问「保存修改」
  psRenderList()
  psCloseDetail()
  showToast('已删除')
}

// 草稿快照：只比字段值，updatedAt 这种保存时才写的字段不参与
function psSnapshot(p) {
  return JSON.stringify([p.name, p.description, p.blocks])
}

function psDirty() {
  if (!_psDraft) return false
  return psSnapshot(_psDraft) !== _psClean
}

// 返回键：改过就先问一次，没改过直接走
function psBackFromDetail() {
  if (psDirty()) { psOpenLeaveModal(); return }
  psCloseDetail()
}

// ===== 打开 / 关闭编辑页 =====
// mode = 'edit' 时 arg 是预设 id；'create' 建空白、'create-seed' 建内置提示词那一份
function psOpenDetail(mode, arg) {
  if (!_psDetailEl) {
    _psDetailEl = buildPresetDetail()
    if (!_psDetailEl) return
  }

  if (mode === 'create' || mode === 'create-seed') {
    _psMode = 'create'
    _psDraft = psNewPreset(mode === 'create-seed')
  } else {
    var p = psFind(arg)
    if (!p) return
    _psMode = 'edit'
    _psDraft = psNormalizePreset(p)   // 副本：表单改的只是它，已保存数据要等 DONE
  }

  _psOpenBlock = ''
  psCloseCharModal()                  // 上次留下的弹窗不能带进新一次打开
  psCloseDelModal()
  psCloseLeaveModal()
  psFillDetail()
  psSelectPanel('overview')           // 默认进 Overview
  if (_psDetailScrollEl) _psDetailScrollEl.scrollTop = 0

  _psDetailEl.setAttribute('aria-hidden', 'false')
  // 强制同步重排，让关闭态先生效再加 show，否则没有滑入动画。
  // 不要换成 requestAnimationFrame —— 页面不绘制时不触发
  void _psDetailEl.offsetHeight
  _psDetailEl.classList.add('show')

  // 二级页不碰 #home-page 的 visibility，后方父页仍由列表页管理
}

// 关闭 = 丢弃本次草稿：新建的不落地，编辑的不覆盖已保存数据
function psCloseDetail() {
  if (!_psDetailEl) return
  psCloseCharModal()
  psCloseDelModal()
  psCloseLeaveModal()
  _psDraft = null
  _psClean = ''
  _psDetailEl.classList.remove('show')
  _psDetailEl.setAttribute('aria-hidden', 'true')
}

// ===== 回填页面 =====
function psFillDetail() {
  _psNameInputEl.value = _psDraft.name
  _psDescEl.value = _psDraft.description

  psPaintDetailTitle()
  psPaintUseRow()
  psRenderBlocks()

  // 还没保存过的草稿没什么可删，删除入口整块收起
  var delSec = _psDetailEl.querySelector('.ps-delete-sec')
  if (delSec) delSec.hidden = _psMode === 'create'

  _psClean = psSnapshot(_psDraft)     // 从这一刻起才算「改过」
}

// 名称实时同步顶栏标题，清空回到默认文案；英文那行固定不变
function psPaintDetailTitle() {
  _psDetailTitleEl.textContent = _psDraft.name.trim() || PS_TITLE_DEFAULT
}

// ===== 打开列表页 =====
function openPresetPage() {
  if (!_psEl) {
    _psList = psNormalizeList(storeGet(PS_KEY_LIST, null))
    _psActive = psStr(storeGet(PS_KEY_ACTIVE, ''))
    // 第一次进来先把内置提示词那一份铺进去：空列表让人以为这个应用还没做完，
    // 而这份预设正是《28》那套提示词的落地形态，不该让每个人自己抄一遍
    if (!_psList.length) psSeedFirstRun()
    _psEl = buildPresetPage()
    if (!_psEl) return
  }

  if (_psTimer !== null) {
    clearTimeout(_psTimer)
    _psTimer = null
  }

  // 每次打开都回到干净的初始态。此时页面还在屏幕外，不会看到重置的过程。
  psCloseMenu()
  _psSearchOpen = false
  _psSearchEl.classList.remove('is-open')
  _psSearchInputEl.value = ''
  _psSearchBtnEl.setAttribute('aria-expanded', 'false')
  _psQuery = ''
  psRenderList()
  if (_psScrollEl) _psScrollEl.scrollTop = 0

  _psEl.setAttribute('aria-hidden', 'false')

  // 强制同步重排，让关闭态先生效再加 show，否则没有滑入动画。
  // 不要换成 requestAnimationFrame —— 页面不绘制时不触发，会卡在「主屏已藏、预设页没显示」。
  void _psEl.offsetHeight
  _psEl.classList.add('show')

  // 滑入结束后藏掉主屏，省掉主屏毛玻璃的持续合成。
  // 用计时器而不是只听 transitionend —— 动画事件可能丢失，不能作为唯一依据。
  _psTimer = setTimeout(function() {
    var home = document.getElementById('home-page')
    if (home) home.style.visibility = 'hidden'
    _psTimer = null
  }, PS_SLIDE + 50)
}

// 存不下也照常把这份预设摆在页面上：这一趟能用，只是关掉页面就没了
function psSeedFirstRun() {
  var p = psNewPreset(true)
  var now = Date.now()
  p.createdAt = now
  p.updatedAt = now
  _psList = [p]
  _psActive = p.id
  psPersistList(_psList)
  storeSet(PS_KEY_ACTIVE, _psActive)
}

// ===== 关闭列表页 =====
function closePresetPage() {
  if (!_psEl) return

  if (_psTimer !== null) {
    clearTimeout(_psTimer)
    _psTimer = null
  }

  psCloseMenu()
  psCloseDetail()                    // 编辑页在它上面，不能留在屏幕上

  // 先把主屏恢复出来再滑出，否则滑出过程中背后是空的
  var home = document.getElementById('home-page')
  if (home) home.style.visibility = ''

  _psEl.classList.remove('show')
  _psEl.setAttribute('aria-hidden', 'true')
}
