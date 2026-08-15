// ===== 音乐 =====
// 设计与理由见 PROMPT/25_音乐页.md
// 四张页面（主页 / 歌单详情 / 搜索 / 播放器）+ 一条迷你播放条 + 一层弹窗，
// 首次打开时一次全建出来，之后常驻 DOM 复用，关闭时不 remove()。
// 主页自己分「首页 / 我的」两个面板，底栏切换，两个面板同在一张 .mu-page 里。
//
// 依赖：store.js（存储）、home.js（escapeHtml / showToast）、profile.js（pfAvatar 洗头像）、
// avatar-picker.js（openAvatarPicker）、music-net.js（网易云 / meting 两个接口）。
// 因此本文件必须排在这五个之后加载。反过来 home.js 的 openApp() 会调本文件的
// openMusicPage()，那是点击期才发生的调用，解析期不依赖。
//
// 播放分两条路，由曲目有没有 nid（网易云 id）决定：
//   有 nid  →  <audio> 放 meting 的真实音频，进度来自 timeupdate
//   没有    →  250ms 的心跳推进进度，到时长自动切下一首
// 内置四首带 nid，走前一条；后一条留给没有音源的曲目（例如以后上传的 MP3）。
// 歌词也认 nid，播放器页点封面翻到歌词面 —— 见 muToggleLyric()。

var MU_KEY_LISTS = 'music.playlists'
var MU_KEY_LIKES = 'music.likes'
var MU_KEY_RECENT = 'music.recent'
var MU_KEY_ME = 'music.profile'
var MU_KEY_TRACKS = 'music.tracks'    // 网络来的曲目快照，歌单与最近播放靠它认人
var MU_KEY_SESS = 'music.session'     // 登录态：无 cookie 登录换回来的那串凭据

var MU_SLIDE = 300            // 与 css/music.css 里页面滑入的 0.3s 对齐
var MU_TICK = 250             // 播放心跳，与 .mu-bar-prog 的 width 过渡同步
var MU_RECENT_MAX = 5
var MU_NAME_MAX = 24
var MU_DESC_MAX = 40
var MU_NICK_MAX = 16
var MU_SIGN_MAX = 40
var MU_PREV_BACK = 3          // 上一首：播过这么多秒之后先退回本曲开头

var MU_LIKED_ID = 'liked'     // 「我喜欢」是虚拟歌单，存在 MU_KEY_LIKES 里，不进歌单表
var MU_LIKED_NAME = '我喜欢'

var MU_NICK_EMPTY = '曲奇ovo'
var MU_SIGN_EMPTY = '音乐日记☆'
var MU_SEARCH_NOTE = '搜索结果来自网易云音乐'
var MU_PLAY_NOTE = '内置歌曲为固定曲目，登录即可获取实时推荐'
var MU_UPLOAD_NOTE = '上传 MP3 还没接入，本期只有入口'
var MU_RADIO_EMPTY = '电台还没有内容\n以后从这里进电台节目'
// 歌词面上那句话，键是这首歌词的状态
var MU_LYRIC_NOTE = {
  load: '歌词加载中',
  none: '这首没有歌词',
  fail: '歌词没拉到\n检查网络后重新打开'
}
var MU_LIST_EMPTY = '这张歌单还是空的\n从首页的推荐里加，或者上传自己的 MP3'

// 扫码登录那张卡上的状态文案，键是中转透传的网易云状态码
var MU_QR_TEXT = {}
MU_QR_TEXT[MU_QR_WAIT] = '使用网易云音乐 App 扫码'
MU_QR_TEXT[MU_QR_SCANNED] = '等待手机确认登录'
MU_QR_TEXT[MU_QR_EXPIRED] = '二维码过期了，请点击刷新'

// ===== 主页两个面板 =====
// 底栏两项，与聊天页的 .ct-nav 同一套做法
var MU_PANELS = ['home', 'me']
var MU_PANEL_META = {
  home: { title: '音乐', eyebrow: 'MUSIC' },
  me:   { title: '我的', eyebrow: 'ME' }
}
var MU_NAV = [
  { id: 'home', label: 'home', icon: 'music-slider' },
  { id: 'me',   label: 'me',   icon: 'user' }
]
var MU_ME_TABS = ['lists', 'radio']

// 每日推荐大卡上那个日期，只取月份缩写
var MU_MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN',
                 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

// ===== 内置曲目 =====
// 未登录时首页推荐摆的就是这四首。dur 是秒。
// id 沿用全站的 'n' + 网易云 id：搜索或歌单里撞上同一首时按 id 就认成一首，不会重复出现。
// nid 是音源与歌词的凭据，两者都走 meting
var MU_SONGS = [
  { id: 'n460112012', nid: '460112012', name: '太阳', artist: '邱振哲',
    album: '太阳', dur: 262,
    pic: 'https://p4.music.126.net/L19gE52KZ7KIUGM5HMJ_EA==/109951173481075259.jpg' },
  { id: 'n3333988321', nid: '3333988321', name: '一半一半', artist: 'Top Barry',
    album: '一半一半', dur: 235,
    pic: 'https://p4.music.126.net/EgbPD3CwVQojZ4OWse4YrA==/109951172511748152.jpg' },
  { id: 'n82532', nid: '82532', name: '最好的我', artist: '房祖名 / 龚芝怡',
    album: '乱', dur: 313,
    pic: 'https://p4.music.126.net/5iM3nVTJHpAPJetxLiIdig==/109951169664174099.jpg' },
  { id: 'n551400874', nid: '551400874', name: 'April Encounter', artist: '很美味',
    album: '四月邂逅', dur: 209,
    pic: 'https://p4.music.126.net/dHea1IM0_f0t23Woicehxw==/109951163243188849.jpg' }
]

// ===== 封面图标 =====
// 只有这三枚，没有图标池：封面一律纯色底 + 一枚固定图标，不按 id 派生
var MU_ICON_SONG = 'upload-track2'    // 曲目
var MU_ICON_LIST = 'music-lib2'       // 歌单
var MU_ICON_LIKED = 'heart'           // 「我喜欢」

// ===== 数据 =====
var _muLists = null           // 用户歌单，null 表示还没从存储里读过
var _muLikes = null           // 「我喜欢」的曲目 id
var _muRecent = null          // 最近播放，最新的排最前
var _muMe = null              // 「我的」资料：头像 / 昵称 / 签名
var _muSess = null            // 登录态 {cookie, uid, nick, avatar}，空对象表示没登录
var _muTracks = null          // 曲目表 id -> song，内置两首打底，网络来的往里塞
var _muSeq = 0

// ===== 播放 =====
var _muQueue = []             // 当前队列，元素是曲目 id
var _muFrom = ''              // 队列来自哪儿，队列弹窗上要写
var _muIndex = -1
var _muPos = 0                // 已播秒数，可能带小数
var _muPlaying = false
var _muShuffle = false
var _muRepeat = 'off'         // off | all | one
var _muTimer = null
var _muLastTs = 0
var _muAudio = null           // 唯一那个 <audio>，懒建。只有带 nid 的曲目用得上
var _muSeeking = false        // 拖进度条期间心跳不许回写滑块

// ===== 歌词 =====
var _muLyrics = {}            // 缓存：曲目 id -> {state, lines}，「没有歌词」也缓存，不重复请求
var _muLyricOn = false        // 播放器页翻到歌词面了
var _muLyricAt = -1           // 当前高亮的行号，没变就不动 DOM

// ===== 页面状态 =====
var _muPanel = 'home'         // 主页当前面板，home | me
var _muMeTab = 'lists'        // 「我的」里的分段，lists | radio
var _muReco = []              // 首页推荐的曲目 id，「换一批」重新洗一次
var _muListId = ''            // 歌单详情页正对着的那个
var _muSongId = ''            // 单曲弹窗正对着的那首
var _muNameMode = ''          // new | rename，两用同一张弹窗
var _muNameForSong = false    // 这次新建是从「加入歌单」那条路来的，建完要顺手把歌放进去
var _muMeAvatar = ''          // 编辑资料弹窗里的头像草稿，点保存才落盘
var _muQuery = ''
var _muHomeTimer = null

// 扫码登录
var _muQrKey = ''
var _muQrTimer = null
var _muQrBornAt = 0
var _muQrSeq = 0              // 每开一次弹窗 +1，上一轮飞在路上的轮询全部判废

// 搜索：远端结果是异步回来的，回来时用户可能已经改词了，用序号判废
var _muSearchSeq = 0
var _muSearchHits = []        // 上一次远端搜到的曲目，渲染与播放都读它

var _muEl = null
var _muListEl = null
var _muSearchEl = null
var _muPlayerEl = null
var _muBarEl = null
var _muLayerEl = null
var _muPages = []             // 三张平铺页，迷你条的留白类打在它们身上
var _muEls = {}               // 所有需要反复改写的节点，建页时缓存一次

// ===== 归一化 =====
// 存储是用户可以随手改的，读回来的一律不能信
function muStr(v) {
  return typeof v === 'string' ? v : ''
}

function muIsArray(v) {
  return Object.prototype.toString.call(v) === '[object Array]'
}

// 曲目 id 列表：认不出的曲目直接丢掉，重复的只留第一次
function muNormalizeIds(raw) {
  if (!muIsArray(raw)) return []
  var out = []
  var seen = {}
  for (var i = 0; i < raw.length; i++) {
    var id = muStr(raw[i])
    if (!id || seen[id] || !muSongById(id)) continue
    seen[id] = true
    out.push(id)
  }
  return out
}

function muNormalizeList(raw) {
  if (!raw || typeof raw !== 'object') return null
  var name = muStr(raw.name).trim()
  if (!name) return null                   // 没有名字的歌单在列表上认不出来，等于不存在
  _muSeq++
  return {
    id: muStr(raw.id) || 'p' + _muSeq,
    name: name.slice(0, MU_NAME_MAX),
    desc: muStr(raw.desc).trim().slice(0, MU_DESC_MAX),
    songs: muNormalizeIds(raw.songs),
    pic: muNetHttps(raw.pic),                // 从网易云导入的歌单带封面图，本地建的没有
    at: typeof raw.at === 'number' && isFinite(raw.at) ? raw.at : Date.now()
  }
}

function muNormalizeLists(raw) {
  if (!muIsArray(raw)) return []
  var out = []
  var seen = {}
  for (var i = 0; i < raw.length; i++) {
    var p = muNormalizeList(raw[i])
    if (!p || seen[p.id] || p.id === MU_LIKED_ID) continue   // 重复 id 会删错歌单
    seen[p.id] = true
    out.push(p)
  }
  return out
}

// 曲目：从存储里读回来的一律不能信，字段缺了就补默认值。
// 没有 nid 的一律丢掉 —— 内置那两首由 MU_SONGS 打底，存储里不该再有第三种来源
function muNormalizeTrack(raw) {
  if (!raw || typeof raw !== 'object') return null
  var nid = muStr(raw.nid)
  var id = muStr(raw.id)
  if (!nid || !id) return null
  return {
    id: id,
    nid: nid,
    name: muStr(raw.name) || '未命名',
    artist: muStr(raw.artist) || '未知歌手',
    album: muStr(raw.album),
    dur: typeof raw.dur === 'number' && isFinite(raw.dur) && raw.dur > 0 ? Math.round(raw.dur) : 0,
    pic: muNetHttps(raw.pic)
  }
}

// 内置两首先打底，再盖上存储里的网络曲目
function muNormalizeTracks(raw) {
  var map = {}
  for (var i = 0; i < MU_SONGS.length; i++) map[MU_SONGS[i].id] = MU_SONGS[i]
  if (muIsArray(raw)) {
    for (var j = 0; j < raw.length; j++) {
      var t = muNormalizeTrack(raw[j])
      if (t) map[t.id] = t
    }
  }
  return map
}

// 登录态。cookie 是无 cookie 登录换回来的凭据串，缺了就等于没登录
function muNormalizeSess(raw) {
  var src = raw && typeof raw === 'object' ? raw : {}
  var cookie = muStr(src.cookie)
  if (!cookie || !muStr(src.uid)) return {}
  return {
    cookie: cookie,
    uid: muStr(src.uid),
    nick: muStr(src.nick),
    avatar: muNetHttps(src.avatar)
  }
}

// 头像洗一遍复用角色档案页那一套：只认普通地址和图片 Data URL
function muNormalizeMe(raw) {
  var src = raw && typeof raw === 'object' ? raw : {}
  return {
    avatar: pfAvatar(src.avatar),
    nick: muStr(src.nick).trim().slice(0, MU_NICK_MAX),
    sign: muStr(src.sign).trim().slice(0, MU_SIGN_MAX)
  }
}

// ===== 读写 =====
// 曲目表必须最先读：muNormalizeIds() 会把认不出的曲目 id 丢掉，
// 曲目还没装载时读歌单，整份歌单会被清空
function muLoad() {
  if (_muTracks === null) _muTracks = muNormalizeTracks(storeGet(MU_KEY_TRACKS, null))
  if (_muSess === null) _muSess = muNormalizeSess(storeGet(MU_KEY_SESS, null))
  if (_muLists === null) _muLists = muNormalizeLists(storeGet(MU_KEY_LISTS, null))
  if (_muLikes === null) _muLikes = muNormalizeIds(storeGet(MU_KEY_LIKES, null))
  if (_muRecent === null) _muRecent = muNormalizeIds(storeGet(MU_KEY_RECENT, null))
  if (_muMe === null) _muMe = muNormalizeMe(storeGet(MU_KEY_ME, null))
}

function muLoggedIn() {
  return !!(_muSess && _muSess.cookie)
}

function muIsBuiltin(id) {
  for (var i = 0; i < MU_SONGS.length; i++) if (MU_SONGS[i].id === id) return true
  return false
}

// 曲目表只存网络来的：内置那几首每次由 MU_SONGS 打底，存进去只是白占地方。
// 内置的现在也带 nid，光看 nid 已经分不出来了，得按 id 挡一道 ——
// 否则快照会盖住 MU_SONGS，以后改内置曲目对老用户不生效
function muSaveTracks() {
  var out = []
  for (var id in _muTracks) {
    if (!_muTracks.hasOwnProperty(id)) continue
    if (_muTracks[id].nid && !muIsBuiltin(id)) out.push(_muTracks[id])
  }
  storeSet(MU_KEY_TRACKS, out)
}

// 注册一批曲目并落盘。歌单 / 最近播放存的都只是 id，认人全靠这张表 ——
// 漏了这一步的表现是：刷新页面后导入的歌单变成空的
function muPutTracks(songs) {
  for (var i = 0; i < songs.length; i++) {
    var s = songs[i]
    if (!s || !s.id) continue
    // 时长后补：meting 搜出来的曲目 dur 是 0，播过一次拿到真实时长后不能被覆盖回去
    var old = _muTracks[s.id]
    if (old && old.dur && !s.dur) s.dur = old.dur
    _muTracks[s.id] = s
  }
  muSaveTracks()
}

function muSaveSess(next) {
  if (!storeSet(MU_KEY_SESS, next)) {
    showToast('保存失败，浏览器不允许本地存储')
    return false
  }
  _muSess = next
  return true
}

// 写失败就把内存改回去：内存里保持干净，不能假装存下了
function muSaveLists(next) {
  if (!storeSet(MU_KEY_LISTS, next)) {
    showToast('保存失败，浏览器不允许本地存储')
    return false
  }
  _muLists = next
  return true
}

function muSaveLikes(next) {
  if (!storeSet(MU_KEY_LIKES, next)) {
    showToast('保存失败，浏览器不允许本地存储')
    return false
  }
  _muLikes = next
  return true
}

// 最近播放存不下不提示：它是副产物，为它弹一句话会打断正在听歌的人
function muSaveRecent(next) {
  _muRecent = next
  storeSet(MU_KEY_RECENT, next)
}

function muSaveMe(next) {
  if (!storeSet(MU_KEY_ME, next)) {
    showToast('保存失败，浏览器不允许本地存储')
    return false
  }
  _muMe = next
  return true
}

function muSongById(id) {
  if (!id || !_muTracks) return null
  return _muTracks[id] || null
}

// 「我喜欢」在这里被拼成一个和用户歌单同形的对象，页面上下游都不用再判它是不是虚拟的。
// fixed 的歌单不能改名、不能删
function muListById(id) {
  if (id === MU_LIKED_ID) {
    return { id: MU_LIKED_ID, name: MU_LIKED_NAME, desc: '', songs: _muLikes || [],
             pic: '', at: 0, fixed: true }
  }
  var list = _muLists || []
  for (var i = 0; i < list.length; i++) {
    if (list[i].id === id) return list[i]
  }
  return null
}

// 「我喜欢」恒定排在最前：它是唯一一个不用建就存在的歌单
function muAllLists() {
  return [muListById(MU_LIKED_ID)].concat(_muLists || [])
}

function muListSongs(p) {
  var out = []
  for (var i = 0; i < p.songs.length; i++) {
    var s = muSongById(p.songs[i])
    if (s) out.push(s)
  }
  return out
}

function muIsLiked(id) {
  var list = _muLikes || []
  for (var i = 0; i < list.length; i++) if (list[i] === id) return true
  return false
}

// ===== 小工具 =====
// 封面两种形态：有真实封面图就摆图，没有就退回纯色底 + 一枚固定图标。
// 图标不按 id 派生：曲目一律 MU_ICON_SONG，歌单走 muListIcon()。
// inner 用来叠「正在播放」的均衡器
function muCoverHtml(sizeCls, iconSize, inner, icon, pic) {
  var face = pic
    ? '<img class="mu-cover-img" src="' + escapeHtml(pic) + '" alt="" loading="lazy">'
    : '<re-icon icon="' + (icon || MU_ICON_SONG) + '" size="' + iconSize + '"></re-icon>'
  return '<span class="mu-cover ' + sizeCls + '">' +
           face +
           (inner || '') +
         '</span>'
}

// 曲目封面：内置那两首没有 pic，仍然是图标
function muSongCoverHtml(sizeCls, iconSize, s, inner) {
  return muCoverHtml(sizeCls, iconSize, inner, MU_ICON_SONG, s && s.pic)
}

function muListCoverHtml(sizeCls, iconSize, p, inner) {
  return muCoverHtml(sizeCls, iconSize, inner, muListIcon(p), p && p.pic)
}

function muListIcon(p) {
  return p.fixed ? MU_ICON_LIKED : MU_ICON_LIST
}

// 播放 / 暂停 / 前后一首 / 更多一律实心：空心的三角、双竖条和三个圈在灰阶里太轻，
// 看不出是可按的控件。项目规范 §8.2 的「统一 outline」在这几枚上按需求让位
function muIconHtml(name, size, cls) {
  return '<re-icon' + (cls ? ' class="' + cls + '"' : '') +
         ' icon="' + name + '" weight="filled" size="' + size + '"></re-icon>'
}

function muMoreHtml(size) {
  return muIconHtml('more-h', size)
}

// 当前曲目在封面上盖的三根竖条。暂停时停住而不是撤掉 —— 它标的是「这首是当前曲目」
function muNowMarkHtml(songId) {
  if (!songId || muCurrentId() !== songId) return ''
  return '<span class="mu-cover-now' + (_muPlaying ? '' : ' is-paused') + '" aria-hidden="true">' +
           '<i></i><i></i><i></i>' +
         '</span>'
}

function muClock(sec) {
  sec = Math.max(0, Math.floor(sec))
  var m = Math.floor(sec / 60)
  var s = sec % 60
  return m + ':' + (s < 10 ? '0' : '') + s
}

// 歌单副标题上的总时长：几十分钟到几小时，写成「1 小时 12 分」比 72:04 好读
function muTotalText(sec) {
  var min = Math.round(sec / 60)
  if (min < 60) return min + ' 分钟'
  return Math.floor(min / 60) + ' 小时 ' + (min % 60) + ' 分'
}

function muListSub(p) {
  if (!p.songs.length) return '暂未接入歌曲'
  var total = 0
  var songs = muListSongs(p)
  for (var i = 0; i < songs.length; i++) total += songs[i].dur
  return songs.length + ' 首 · ' + muTotalText(total)
}

function muNodeList(nodes) {
  var out = []
  for (var i = 0; i < nodes.length; i++) out.push(nodes[i])
  return out
}

function muElFromHtml(html) {
  var box = document.createElement('div')
  box.innerHTML = html
  return box.firstElementChild
}

function muToggleClass(el, cls, on) {
  if (!el) return
  if (on) el.classList.add(cls)
  else el.classList.remove(cls)
}

// ===== 建页 =====
function buildMusicApp() {
  var app = document.getElementById('app')
  // 缺少元素报错 —— 静默 return 会变成「点了音乐什么都不发生且无从排查」
  if (!app) {
    console.error('buildMusicApp: 缺少 #app，检查 index.html 骨架')
    return false
  }

  _muEl = muMakePage(app, 'mu-page', muHomeHtml())
  _muListEl = muMakePage(app, 'mu-list-page', muListPageHtml())
  _muSearchEl = muMakePage(app, 'mu-search-page', muSearchPageHtml())
  _muPlayerEl = muMakePage(app, 'mu-player-page', muPlayerHtml())
  _muPages = [_muEl, _muListEl, _muSearchEl]

  _muBarEl = document.createElement('div')
  _muBarEl.className = 'mu-bar'
  _muBarEl.setAttribute('aria-hidden', 'true')
  _muBarEl.innerHTML = muBarHtml()
  app.appendChild(_muBarEl)

  // 弹窗统一挂在这一层：单曲弹窗要能盖住四张页面，挂在其中任何一张里都会被别的压住
  _muLayerEl = document.createElement('div')
  _muLayerEl.className = 'mu-layer'
  _muLayerEl.innerHTML =
    muSongModalHtml() +
    muAddModalHtml() +
    muNameModalHtml() +
    muDelModalHtml() +
    muMeModalHtml() +
    muQrModalHtml() +
    muImportModalHtml() +
    muQueueModalHtml()
  app.appendChild(_muLayerEl)

  muCacheEls()
  muBindEvents()
  return true
}

function muMakePage(app, cls, html) {
  var el = document.createElement('div')
  el.className = cls
  el.setAttribute('aria-hidden', 'true')
  el.innerHTML = html
  app.appendChild(el)
  return el
}

// 需要反复改写的节点只查一次，之后不再进 DOM 找
function muCacheEls() {
  _muEls = {
    homeBody: _muEl.querySelector('.mu-body'),
    title: _muEl.querySelector('.api-title'),
    eyebrow: _muEl.querySelector('.api-subtitle'),
    searchBtn: _muEl.querySelector('[data-act="go-search"]'),
    menuBtn: _muEl.querySelector('.mu-header [data-act="me-menu"]'),
    recentSec: _muEl.querySelector('[data-sec="recent"]'),
    rail: _muEl.querySelector('.mu-rail'),
    reco: _muEl.querySelector('[data-box="reco"]'),
    recoEmpty: _muEl.querySelector('[data-box="reco-empty"]'),
    homeNote: _muEl.querySelector('[data-box="home-note"]'),
    dailyDay: _muEl.querySelector('.mu-daily-day'),
    dailyMon: _muEl.querySelector('.mu-daily-mon'),
    dailySub: _muEl.querySelector('.mu-daily-sub'),
    lists: _muEl.querySelector('[data-box="lists"]'),
    meFace: _muEl.querySelector('.mu-me-face img'),
    meNick: _muEl.querySelector('.mu-me-nick'),
    meSign: _muEl.querySelector('.mu-me-sign'),
    meTabs: _muEl.querySelector('.mu-me-tabs'),
    panels: muNodeList(_muEl.querySelectorAll('.mu-panel')),
    mePanels: muNodeList(_muEl.querySelectorAll('.mu-me-panel')),
    meTabBtns: muNodeList(_muEl.querySelectorAll('.api-tab[data-metab]')),
    navItems: muNodeList(_muEl.querySelectorAll('[data-go]')),

    listBody: _muListEl.querySelector('.mu-body'),
    listHero: _muListEl.querySelector('[data-box="hero"]'),
    listSongs: _muListEl.querySelector('[data-box="list-songs"]'),
    listEmpty: _muListEl.querySelector('.mu-empty'),

    searchInput: _muSearchEl.querySelector('.mu-search-box input'),
    searchClear: _muSearchEl.querySelector('.mu-search-clear'),
    searchResult: _muSearchEl.querySelector('[data-box="result"]'),
    searchEmpty: _muSearchEl.querySelector('.mu-empty'),

    stage: _muPlayerEl.querySelector('.mu-player-art'),
    art: _muPlayerEl.querySelector('.mu-player-cover'),
    lyric: _muPlayerEl.querySelector('.mu-lyric'),
    lyricList: _muPlayerEl.querySelector('.mu-lyric-list'),
    pName: _muPlayerEl.querySelector('.mu-player-name'),
    pSub: _muPlayerEl.querySelector('.mu-player-sub'),
    range: _muPlayerEl.querySelector('.mu-range'),
    tNow: _muPlayerEl.querySelector('[data-time="now"]'),
    tEnd: _muPlayerEl.querySelector('[data-time="end"]'),
    pPlay: _muPlayerEl.querySelector('[data-act="toggle"]'),
    pShuffle: _muPlayerEl.querySelector('[data-act="shuffle"]'),
    pRepeat: _muPlayerEl.querySelector('[data-act="repeat"]'),
    pLike: _muPlayerEl.querySelector('[data-act="like"]'),

    barName: _muBarEl.querySelector('.mu-bar-name'),
    barSub: _muBarEl.querySelector('.mu-bar-sub'),
    barArt: _muBarEl.querySelector('[data-box="bar-art"]'),
    barPlay: _muBarEl.querySelector('[data-act="toggle"]'),
    barProg: _muBarEl.querySelector('.mu-bar-prog'),

    songModal: _muLayerEl.querySelector('.mu-song-modal'),
    songModalEyebrow: _muLayerEl.querySelector('.mu-song-modal .api-modal-eyebrow'),
    songModalTitle: _muLayerEl.querySelector('.mu-song-modal .api-modal-title'),
    songModalHead: _muLayerEl.querySelector('.mu-song-modal .mu-modal-song'),
    songModalOpts: _muLayerEl.querySelector('.mu-song-modal .mu-opts'),
    addModal: _muLayerEl.querySelector('.mu-add-modal'),
    addModalList: _muLayerEl.querySelector('.mu-add-modal .mu-modal-list'),
    nameModal: _muLayerEl.querySelector('.mu-name-modal'),
    nameTitle: _muLayerEl.querySelector('.mu-name-modal .api-modal-title'),
    nameEyebrow: _muLayerEl.querySelector('.mu-name-modal .api-modal-eyebrow'),
    nameInput: _muLayerEl.querySelector('[data-field="name"]'),
    descInput: _muLayerEl.querySelector('[data-field="desc"]'),
    delModal: _muLayerEl.querySelector('.mu-del-modal'),
    delText: _muLayerEl.querySelector('.mu-del-modal .mu-modal-text'),
    meModal: _muLayerEl.querySelector('.mu-me-modal'),
    meAvatarImg: _muLayerEl.querySelector('.mu-me-avatar img'),
    nickInput: _muLayerEl.querySelector('[data-field="nick"]'),
    signInput: _muLayerEl.querySelector('[data-field="sign"]'),
    qrModal: _muLayerEl.querySelector('.mu-qr-modal'),
    qrImg: _muLayerEl.querySelector('.mu-qr-img'),
    qrLoad: _muLayerEl.querySelector('.mu-qr-load'),
    qrTip: _muLayerEl.querySelector('.mu-qr-tip'),
    importModal: _muLayerEl.querySelector('.mu-import-modal'),
    importList: _muLayerEl.querySelector('.mu-import-modal .mu-modal-list'),
    importTip: _muLayerEl.querySelector('.mu-import-modal .mu-modal-tip'),
    queueModal: _muLayerEl.querySelector('.mu-queue-modal'),
    queueList: _muLayerEl.querySelector('.mu-queue-modal .mu-modal-list'),
    queueFrom: _muLayerEl.querySelector('.mu-queue-modal .api-modal-eyebrow')
  }
}

// ===== 页面骨架 =====
// round 收的是整段按钮 HTML 而不是图标名：主页右上要摆两颗（首页面板是搜索、
// 我的面板是笔），靠 hidden 互换，传名字表达不了这件事
function muHeaderHtml(title, eyebrow, round) {
  return '<div class="mu-header">' +
           '<div class="api-header">' +
             '<button class="api-back" type="button" aria-label="返回">' +
               '<re-icon icon="chevron-left" size="20"></re-icon>' +
             '</button>' +
             '<div class="api-heading">' +
               '<h1 class="api-title">' + escapeHtml(title) + '</h1>' +
               '<div class="api-subtitle">' + eyebrow + '</div>' +
             '</div>' +
             (round || '') +
           '</div>' +
         '</div>'
}

function muRoundHtml(act, label, inner, hidden) {
  return '<button class="mu-round" type="button" data-act="' + act + '"' +
                 ' aria-label="' + escapeHtml(label) + '"' + (hidden ? ' hidden' : '') + '>' +
           inner +
         '</button>'
}

// 主页：一条顶栏 + 两个面板 + 一条底栏。标题与右上圆钮跟着面板换，见 muSelectPanel()
function muHomeHtml() {
  // 我的那颗是竖着的三点：没有现成的 more-v 图标，用 filled 的 more-h 转 90° 得到，
  // 转角写在 .mu-more-v 上（见 css/music.css）
  var round =
    muRoundHtml('go-search', '搜索', '<re-icon icon="search" size="18"></re-icon>', false) +
    muRoundHtml('me-menu', '更多', '<span class="mu-more-v">' + muMoreHtml(18) + '</span>', true)

  return muHeaderHtml('音乐', 'MUSIC', round) +
         '<div class="mu-body scroll-area">' +
           muHomePanelHtml() +
           muMePanelHtml() +
         '</div>' +
         muNavHtml()
}

// 首页面板：每日推荐大卡 → 最近播放 → 推荐曲目。没有「全部曲目」那一节 ——
// 曲库不再作为一份可浏览的清单露面，只作推荐的来源
function muHomePanelHtml() {
  return '<section class="mu-panel is-active" data-panel="home" aria-label="首页">' +
           '<button class="mu-daily" type="button" data-act="daily-play">' +
             '<span class="mu-daily-date">' +
               '<span class="mu-daily-day"></span>' +
               '<span class="mu-daily-mon"></span>' +
             '</span>' +
             '<span class="mu-daily-text">' +
               '<span class="mu-daily-name">每日推荐</span>' +
               '<span class="mu-daily-sub"></span>' +
             '</span>' +
             '<span class="mu-daily-go" aria-hidden="true">' + muIconHtml('play', 18) + '</span>' +
           '</button>' +

           '<section data-sec="recent" hidden aria-label="最近播放">' +
             '<div class="api-section-label">Recently Played</div>' +
             '<div class="mu-rail"></div>' +
           '</section>' +

           '<div class="api-section-label">Recommended</div>' +
           '<div class="mu-rows" data-box="reco"></div>' +
           '<div class="mu-empty" data-box="reco-empty" hidden></div>' +

           '<div class="mu-note" data-box="home-note"></div>' +
         '</section>'
}

// 我的面板：一张名片 + 一排分段。歌单与电台切同一块位置，电台本期是空的
function muMePanelHtml() {
  return '<section class="mu-panel" data-panel="me" aria-label="我的">' +
           '<div class="mu-me-card">' +
             '<button class="mu-me-face" type="button" data-act="me-edit" aria-label="编辑资料">' +
               '<img src="' + PF_AVATAR_DEFAULT + '" alt="">' +
             '</button>' +
             '<div class="mu-me-text">' +
               '<div class="mu-me-nick"></div>' +
               '<div class="mu-me-sign"></div>' +
             '</div>' +
           '</div>' +

           '<div class="api-tabs mu-me-tabs" role="tablist" style="--api-tab-n: 2; --api-tab-i: 0">' +
             '<div class="api-tab-ind" aria-hidden="true"></div>' +
             '<button class="api-tab is-active" type="button" role="tab" aria-selected="true"' +
                     ' data-metab="lists">' +
               '<re-icon icon="playlist" size="15"></re-icon><span>歌单</span>' +
             '</button>' +
             '<button class="api-tab" type="button" role="tab" aria-selected="false"' +
                     ' data-metab="radio">' +
               '<re-icon icon="soundwave" size="15"></re-icon><span>电台</span>' +
             '</button>' +
           '</div>' +

           '<div class="mu-me-panel is-active" data-metab="lists">' +
             '<div class="mu-rows" data-box="lists"></div>' +
             '<button class="mu-act mu-me-add" type="button" data-act="list-new">' +
               '<re-icon icon="plus" size="16"></re-icon>新建歌单' +
             '</button>' +
           '</div>' +
           '<div class="mu-me-panel" data-metab="radio">' +
             '<div class="mu-empty">' + escapeHtml(MU_RADIO_EMPTY) + '</div>' +
           '</div>' +
         '</section>'
}

function muNavHtml() {
  var html = '<nav class="mu-nav" aria-label="音乐导航">'
  for (var i = 0; i < MU_NAV.length; i++) {
    var item = MU_NAV[i]
    html += '<button class="mu-nav-item" type="button" data-go="' + item.id + '"' +
                   ' aria-label="' + escapeHtml(MU_PANEL_META[item.id].title) + '">' +
              '<re-icon icon="' + item.icon + '" size="22"></re-icon>' +
              '<span class="mu-nav-label">' + item.label + '</span>' +
            '</button>'
  }
  return html + '</nav>'
}

function muListPageHtml() {
  // 标题、头块与曲目都由 muFillList() 现填：歌单是用户建的，写不死在结构里
  return muHeaderHtml('歌单', 'PLAYLIST',
                      muRoundHtml('list-menu', '歌单操作', muMoreHtml(18), false)) +
         '<div class="mu-body scroll-area">' +
           '<div data-box="hero"></div>' +
           '<div class="api-section-label">Tracks</div>' +
           '<div class="mu-rows" data-box="list-songs"></div>' +
           '<div class="mu-empty" hidden></div>' +
         '</div>'
}

function muSearchPageHtml() {
  return muHeaderHtml('搜索', 'SEARCH', '') +              // 搜索页右上不放圆钮
         '<div class="mu-body scroll-area">' +
           '<div class="mu-search-box">' +
             '<re-icon icon="search" size="16"></re-icon>' +
             '<input type="search" placeholder="搜歌曲、歌手、专辑" aria-label="搜索音乐"' +
                   ' autocomplete="off" autocorrect="off" autocapitalize="off"' +
                   ' spellcheck="false" enterkeyhint="search">' +
             '<button class="mu-search-clear" type="button" data-act="search-clear"' +
                     ' aria-label="清空" hidden>' +
               '<re-icon icon="x" size="12"></re-icon>' +
             '</button>' +
           '</div>' +
           '<div class="mu-note">' + escapeHtml(MU_SEARCH_NOTE) + '</div>' +

           '<div data-box="result"></div>' +
           '<div class="mu-empty" hidden></div>' +
         '</div>'
}

function muPlayerHtml() {
  return '<div class="mu-header">' +
           '<div class="api-header">' +
             '<button class="api-back" type="button" aria-label="收起">' +
               '<re-icon icon="chevron-down" size="20"></re-icon>' +
             '</button>' +
             '<div class="api-heading">' +
               '<h1 class="api-title">正在播放</h1>' +
               '<div class="api-subtitle">NOW PLAYING</div>' +
             '</div>' +
             '<button class="mu-round" type="button" data-act="song-menu" aria-label="当前曲目操作">' +
               muMoreHtml(18) +
             '</button>' +
           '</div>' +
         '</div>' +

         '<div class="mu-player-body">' +
           // 封面与歌词占同一块地，点一下翻面。歌词那面自己滚，所以不是 <button>：
           // 按钮里再套一个可滚动区，iOS 上滚动会被按压态吃掉
           '<div class="mu-player-art" data-act="lyric" role="button" tabindex="0"' +
                ' aria-label="显示歌词">' +
             '<div class="mu-player-cover"></div>' +
             '<div class="mu-lyric" hidden><div class="mu-lyric-list"></div></div>' +
           '</div>' +

           '<div class="mu-player-meta">' +
             '<div class="mu-player-name"></div>' +
             '<div class="mu-player-sub"></div>' +
           '</div>' +

           '<div class="mu-seek">' +
             '<input class="api-range mu-range" type="range" min="0" max="1" step="1" value="0"' +
                   ' aria-label="播放进度">' +
             '<div class="mu-seek-time">' +
               '<span data-time="now">0:00</span>' +
               '<span data-time="end">0:00</span>' +
             '</div>' +
           '</div>' +

           '<div class="mu-ctrl">' +
             '<button class="mu-ctrl-btn is-toggle" type="button" data-act="shuffle"' +
                     ' aria-label="随机播放" aria-pressed="false">' +
               '<re-icon icon="shuffle" size="20"></re-icon>' +
             '</button>' +
             '<button class="mu-ctrl-btn" type="button" data-act="prev" aria-label="上一首">' +
               muIconHtml('skip-prev', 24) +
             '</button>' +
             // 两个图标都渲染出来靠 class 切换：改 re-icon 的 icon 属性是否重渲染不由本项目控制
             '<button class="mu-ctrl-btn mu-ctrl-play" type="button" data-act="toggle" aria-label="播放">' +
               muIconHtml('play', 26, 'mu-icon-play') +
               muIconHtml('pause', 26, 'mu-icon-pause') +
             '</button>' +
             '<button class="mu-ctrl-btn" type="button" data-act="next" aria-label="下一首">' +
               muIconHtml('skip-next', 24) +
             '</button>' +
             '<button class="mu-ctrl-btn is-toggle mu-ctrl-repeat" type="button" data-act="repeat"' +
                     ' aria-label="循环方式">' +
               '<re-icon class="mu-icon-all" icon="repeat" size="20"></re-icon>' +
               '<re-icon class="mu-icon-one" icon="repeat-one" size="20"></re-icon>' +
             '</button>' +
           '</div>' +

           '<div class="mu-player-foot">' +
             '<button class="mu-foot-btn" type="button" data-act="like" aria-label="喜欢" aria-pressed="false">' +
               '<re-icon icon="heart" size="20"></re-icon>' +
             '</button>' +
             '<button class="mu-foot-btn" type="button" data-act="song-add" aria-label="加入歌单">' +
               '<re-icon icon="plus" size="20"></re-icon>' +
             '</button>' +
             '<button class="mu-foot-btn" type="button" data-act="queue" aria-label="播放队列">' +
               '<re-icon icon="playlist" size="20"></re-icon>' +
             '</button>' +
           '</div>' +
         '</div>'
}

function muBarHtml() {
  return '<div class="mu-bar-inner">' +
           '<div class="mu-bar-prog" aria-hidden="true"></div>' +
           // 封面单独占一格，不裹进那颗按钮里：<button> 里再套按钮是非法结构，
           // 而右边两颗控制键必须是真正的按钮
           '<div class="mu-bar-art" data-box="bar-art" data-act="go-player" aria-hidden="true"></div>' +
           '<button class="mu-bar-text" type="button" data-act="go-player" aria-label="打开播放器">' +
             '<span class="mu-bar-name"></span>' +
             '<span class="mu-bar-sub"></span>' +
           '</button>' +
           '<button class="mu-bar-btn" type="button" data-act="toggle" aria-label="播放">' +
             muIconHtml('play', 18, 'mu-icon-play') +
             muIconHtml('pause', 18, 'mu-icon-pause') +
           '</button>' +
           '<button class="mu-bar-btn" type="button" data-act="next" aria-label="下一首">' +
             muIconHtml('skip-next', 18) +
           '</button>' +
         '</div>'
}

// 封面在 .mu-bar-inner 的最前面，与文字块分开写：整块的点击靶区是文字那颗按钮，
// 封面只是图，跟着一起点没有意义
function muBarArtHtml(song) {
  return muSongCoverHtml('is-xs', 18, song, muNowMarkHtml(song.id))
}

// ===== 弹窗骨架 =====
// 标题条统一走 .api-modal-head.is-bar：上英文小标、下中文标题一起靠左，右边一颗圆底的叉
function muModalHeadHtml(eyebrow, title, closeAct) {
  return '<div class="api-modal-head is-bar">' +
           '<div class="api-modal-heads">' +
             '<div class="api-modal-eyebrow">' + eyebrow + '</div>' +
             '<h2 class="api-modal-title">' + escapeHtml(title) + '</h2>' +
           '</div>' +
           '<button class="api-modal-x" type="button" data-act="' + closeAct + '" aria-label="关闭">' +
             '<re-icon icon="x" size="15"></re-icon>' +
           '</button>' +
         '</div>'
}

function muSongModalHtml() {
  return '<div class="api-modal mu-song-modal" hidden>' +
           '<div class="api-modal-scrim" data-act="song-close"></div>' +
           '<div class="api-modal-card" role="dialog" aria-modal="true" aria-label="曲目操作">' +
             muModalHeadHtml('TRACK', '曲目', 'song-close') +
             '<div class="mu-modal-song"></div>' +
             '<div class="mu-opts scroll-area"></div>' +
           '</div>' +
         '</div>'
}

function muAddModalHtml() {
  return '<div class="api-modal mu-add-modal" hidden>' +
           '<div class="api-modal-scrim" data-act="add-close"></div>' +
           '<div class="api-modal-card" role="dialog" aria-modal="true" aria-label="加入歌单">' +
             muModalHeadHtml('ADD TO PLAYLIST', '加入歌单', 'add-close') +
             '<div class="mu-modal-list scroll-area"></div>' +
             '<div class="api-modal-foot">' +
               '<div class="api-modal-acts">' +
                 '<button class="api-modal-btn" type="button" data-act="add-close">取消</button>' +
                 '<button class="api-modal-btn is-solid" type="button" data-act="add-new">新建歌单</button>' +
               '</div>' +
             '</div>' +
           '</div>' +
         '</div>'
}

// 新建与重命名共用这一张：只有标题和确认后做什么不一样
function muNameModalHtml() {
  return '<div class="api-modal mu-name-modal" hidden>' +
           '<div class="api-modal-scrim" data-act="name-close"></div>' +
           '<div class="api-modal-card" role="dialog" aria-modal="true" aria-label="歌单信息">' +
             muModalHeadHtml('NEW PLAYLIST', '新建歌单', 'name-close') +
             '<div class="mu-name-field">' +
               '<div class="mu-name-label">歌单名</div>' +
               '<div class="api-field-box">' +
                 '<input class="api-input" type="text" data-field="name" aria-label="歌单名"' +
                       ' placeholder="给它起个名字" maxlength="' + MU_NAME_MAX + '"' +
                       ' autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">' +
               '</div>' +
             '</div>' +
             '<div class="mu-name-field">' +
               '<div class="mu-name-label">简介（选填）</div>' +
               '<div class="api-field-box">' +
                 '<input class="api-input" type="text" data-field="desc" aria-label="歌单简介"' +
                       ' placeholder="一句话说明这是什么歌单" maxlength="' + MU_DESC_MAX + '"' +
                       ' autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">' +
               '</div>' +
             '</div>' +
             '<div class="api-modal-foot">' +
               '<div class="api-modal-acts">' +
                 '<button class="api-modal-btn" type="button" data-act="name-close">取消</button>' +
                 '<button class="api-modal-btn is-solid" type="button" data-act="name-save">保存</button>' +
               '</div>' +
             '</div>' +
           '</div>' +
         '</div>'
}

// 删歌单是唯一一件撤不回来的事，单给一张确认卡。全站严格灰阶，不给红色
function muDelModalHtml() {
  return '<div class="api-modal mu-del-modal" hidden>' +
           '<div class="api-modal-scrim" data-act="del-close"></div>' +
           '<div class="api-modal-card" role="dialog" aria-modal="true" aria-label="删除歌单">' +
             muModalHeadHtml('DELETE', '删除歌单', 'del-close') +
             '<div class="mu-modal-text"></div>' +
             '<div class="api-modal-foot">' +
               '<div class="api-modal-acts">' +
                 '<button class="api-modal-btn" type="button" data-act="del-close">取消</button>' +
                 '<button class="api-modal-btn is-solid" type="button" data-act="del-ok">删除</button>' +
               '</div>' +
             '</div>' +
           '</div>' +
         '</div>'
}

// 编辑资料：头像走公用的 avatar-picker，昵称与签名两个字段与新建歌单那张同形。
// 三样都是草稿，点保存才落盘
function muMeModalHtml() {
  return '<div class="api-modal mu-me-modal" hidden>' +
           '<div class="api-modal-scrim" data-act="me-close"></div>' +
           '<div class="api-modal-card" role="dialog" aria-modal="true" aria-label="编辑资料">' +
             muModalHeadHtml('PROFILE', '编辑资料', 'me-close') +
             '<div class="mu-me-hero">' +
               '<button class="mu-me-avatar" type="button" data-act="me-avatar" aria-label="更换头像">' +
                 '<img src="' + PF_AVATAR_DEFAULT + '" alt="">' +
               '</button>' +
             '</div>' +
             '<div class="mu-name-field">' +
               '<div class="mu-name-label">昵称</div>' +
               '<div class="api-field-box">' +
                 '<input class="api-input" type="text" data-field="nick" aria-label="昵称"' +
                       ' placeholder="音乐软件昵称" maxlength="' + MU_NICK_MAX + '"' +
                       ' autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">' +
               '</div>' +
             '</div>' +
             '<div class="mu-name-field">' +
               '<div class="mu-name-label">签名</div>' +
               '<div class="api-field-box">' +
                 '<input class="api-input" type="text" data-field="sign" aria-label="签名"' +
                       ' placeholder="一句文案，显示在昵称下方" maxlength="' + MU_SIGN_MAX + '"' +
                       ' autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">' +
               '</div>' +
             '</div>' +
             '<div class="api-modal-foot">' +
               '<div class="api-modal-acts">' +
                 '<button class="api-modal-btn" type="button" data-act="me-close">取消</button>' +
                 '<button class="api-modal-btn is-solid" type="button" data-act="me-save">保存</button>' +
               '</div>' +
             '</div>' +
           '</div>' +
         '</div>'
}

// 扫码登录。二维码图由中转直接回 base64（qrimg=true），不引二维码库、不外链图片
function muQrModalHtml() {
  return '<div class="api-modal mu-qr-modal" hidden>' +
           '<div class="api-modal-scrim" data-act="qr-close"></div>' +
           '<div class="api-modal-card" role="dialog" aria-modal="true" aria-label="扫码登录">' +
             muModalHeadHtml('LOGIN', '扫码登录', 'qr-close') +
             '<div class="mu-qr-box">' +
               '<img class="mu-qr-img" alt="登录二维码" hidden>' +
               '<div class="mu-qr-load">正在取二维码…</div>' +
             '</div>' +
             '<div class="mu-qr-tip"></div>' +
             '<div class="api-modal-foot">' +
               '<div class="api-modal-acts">' +
                 '<button class="api-modal-btn" type="button" data-act="qr-close">取消</button>' +
                 '<button class="api-modal-btn is-solid" type="button" data-act="qr-new">换一张</button>' +
               '</div>' +
             '</div>' +
           '</div>' +
         '</div>'
}

// 导入歌单：列出网易云账号里的歌单，点一行整张抓下来存成本地歌单
function muImportModalHtml() {
  return '<div class="api-modal mu-import-modal" hidden>' +
           '<div class="api-modal-scrim" data-act="import-close"></div>' +
           '<div class="api-modal-card" role="dialog" aria-modal="true" aria-label="导入歌单">' +
             muModalHeadHtml('IMPORT', '导入歌单', 'import-close') +
             '<div class="mu-modal-list scroll-area"></div>' +
             '<div class="mu-modal-tip" hidden></div>' +
           '</div>' +
         '</div>'
}

function muQueueModalHtml() {
  return '<div class="api-modal mu-queue-modal" hidden>' +
           '<div class="api-modal-scrim" data-act="queue-close"></div>' +
           '<div class="api-modal-card" role="dialog" aria-modal="true" aria-label="播放队列">' +
             muModalHeadHtml('QUEUE', '播放队列', 'queue-close') +
             '<div class="mu-modal-list scroll-area"></div>' +
           '</div>' +
         '</div>'
}

// ===== 事件 =====
// 全部走委托：行与弹窗里的内容都是现渲染的，不单独绑
function muBindEvents() {
  var all = _muPages.concat([_muPlayerEl, _muBarEl, _muLayerEl])
  for (var i = 0; i < all.length; i++) {
    all[i].addEventListener('click', muOnClick)
    // 歌曲行不能是 <button>（里面还套着一颗「更多」），它是 role="button" 的 div，
    // 键盘激活得自己补上，否则 tabindex 只是把焦点停在一个按不动的东西上
    all[i].addEventListener('keydown', muOnKeydown)
  }

  _muEl.querySelector('.api-back').addEventListener('click', closeMusicPage)
  _muListEl.querySelector('.api-back').addEventListener('click', muCloseListPage)
  _muSearchEl.querySelector('.api-back').addEventListener('click', muCloseSearchPage)
  _muPlayerEl.querySelector('.api-back').addEventListener('click', muClosePlayer)

  _muEls.searchInput.addEventListener('input', muOnSearchInput)

  // 头像挂了退回默认图；error 不冒泡，只能用捕获
  _muEl.addEventListener('error', muImgFallback, true)
  _muLayerEl.addEventListener('error', muImgFallback, true)

  // 拖动中只更新读数，松手才真的跳 —— 拖的过程里心跳还在推进，两边会打架
  _muEls.range.addEventListener('input', function() {
    _muSeeking = true
    muPaintSeek(Number(this.value))
  })
  _muEls.range.addEventListener('change', function() {
    _muSeeking = false
    muSeekTo(Number(this.value))
  })

  // 回车即确认，与点「保存」等价
  _muEls.nameInput.addEventListener('keydown', function(e) {
    if (e.key === 'Enter') muSaveName()
  })
  _muEls.nickInput.addEventListener('keydown', function(e) {
    if (e.key === 'Enter') muSaveMeProfile()
  })
  _muEls.signInput.addEventListener('keydown', function(e) {
    if (e.key === 'Enter') muSaveMeProfile()
  })
}

function muImgFallback(e) {
  var img = e.target
  if (!img || img.tagName !== 'IMG') return
  if (img.getAttribute('data-fallback') === '1') return   // 默认图也挂了，不能再换，否则死循环
  img.setAttribute('data-fallback', '1')
  img.src = PF_AVATAR_DEFAULT
}

function muOnKeydown(e) {
  if (e.key !== 'Enter' && e.key !== ' ') return

  var row = e.target.closest('[data-musong][role="button"]')
  if (row) {
    e.preventDefault()                    // 空格默认是滚动一屏
    muPlaySongFrom(row.getAttribute('data-musong'), row.getAttribute('data-scope'))
    return
  }

  var act = e.target.closest('[data-act][role="button"]')
  if (!act) return
  e.preventDefault()
  muHandleAction(act.getAttribute('data-act'))
}

function muOnClick(e) {
  var act = e.target.closest('[data-act]')
  if (act) { muHandleAction(act.getAttribute('data-act')); return }

  var go = e.target.closest('[data-go]')
  if (go) { muSelectPanel(go.getAttribute('data-go')); return }

  var metab = e.target.closest('.api-tab[data-metab]')
  if (metab) { muSelectMeTab(metab.getAttribute('data-metab')); return }

  var more = e.target.closest('[data-more]')
  if (more) { muOpenSongModal(more.getAttribute('data-more')); return }

  var song = e.target.closest('[data-musong]')
  if (song) { muPlaySongFrom(song.getAttribute('data-musong'), song.getAttribute('data-scope')); return }

  var list = e.target.closest('[data-mulist]')
  if (list) { muOpenListPage(list.getAttribute('data-mulist')); return }

  var into = e.target.closest('[data-into]')
  if (into) { muAddToList(into.getAttribute('data-into'), _muSongId, false); return }

  var grab = e.target.closest('[data-grab]')
  if (grab) { muImportList(grab.getAttribute('data-grab')); return }

  var jump = e.target.closest('[data-jump]')
  if (jump) { muJumpQueue(Number(jump.getAttribute('data-jump'))); return }
}

function muHandleAction(act) {
  if (act === 'go-search') { muOpenSearchPage(); return }
  if (act === 'go-player') { muOpenPlayer(); return }
  if (act === 'search-clear') { muClearSearch(); return }

  if (act === 'toggle') { muToggle(); return }
  if (act === 'next') { muNext(false); return }
  if (act === 'prev') { muPrev(); return }
  if (act === 'shuffle') { muToggleShuffle(); return }
  if (act === 'repeat') { muCycleRepeat(); return }
  if (act === 'like') { muToggleLike(muCurrentId()); return }
  if (act === 'lyric') { muToggleLyric(); return }
  if (act === 'queue') { muOpenQueueModal(); return }
  if (act === 'queue-close') { muHideModal(_muEls.queueModal); return }

  if (act === 'daily-play') { muPlayReco(); return }

  if (act === 'me-menu') { muOpenMeMenu(); return }
  if (act === 'me-edit') { muOpenMeModal(); return }
  if (act === 'me-login') { muOpenQrModal(); return }
  if (act === 'me-logout') { muLogout(); return }
  if (act === 'me-import') { muOpenImportModal(); return }

  if (act === 'qr-close') { muCloseQrModal(); return }
  if (act === 'qr-new') { muQrStart(); return }
  if (act === 'import-close') { muHideModal(_muEls.importModal); return }

  if (act === 'me-close') { muHideModal(_muEls.meModal); return }
  if (act === 'me-avatar') { muPickAvatar(); return }
  if (act === 'me-save') { muSaveMeProfile(); return }

  if (act === 'play-all') { muPlayList(_muListId, false); return }
  if (act === 'play-shuffle') { muPlayList(_muListId, true); return }

  if (act === 'list-new') { muOpenNameModal('new', false); return }
  if (act === 'list-menu') { muOpenListMenu(); return }
  if (act === 'list-rename') { muOpenNameModal('rename', false); return }
  if (act === 'list-del') { muOpenDelModal(); return }
  // 上传 MP3 本期只有入口，选文件与真实播放都还没接
  if (act === 'list-upload') { showToast(MU_UPLOAD_NOTE); return }

  if (act === 'song-menu') { muOpenSongModal(muCurrentId()); return }
  if (act === 'song-close') { muHideModal(_muEls.songModal); return }
  if (act === 'song-play') { muPlaySongFrom(_muSongId, 'reco'); muHideModal(_muEls.songModal); return }
  if (act === 'song-like') { muToggleLike(_muSongId); muFillSongModal(); return }
  // 播放器底部那颗加号没有经过单曲弹窗，先把「哪一首」补上
  if (act === 'song-add') {
    if (_muEls.songModal.hidden) _muSongId = muCurrentId()
    muOpenAddModal()
    return
  }
  if (act === 'song-drop') { muDropFromList(); return }

  if (act === 'add-close') { muHideModal(_muEls.addModal); return }
  if (act === 'add-new') { muOpenNameModal('new', true); return }

  if (act === 'name-close') { muHideModal(_muEls.nameModal); return }
  if (act === 'name-save') { muSaveName(); return }

  if (act === 'del-close') { muHideModal(_muEls.delModal); return }
  if (act === 'del-ok') { muDeleteList(); return }
}

// ===== 面板切换 =====
// 两个面板同在一张 .mu-page 里，靠 is-active 换显示，顶栏标题与右上圆钮跟着换
function muSelectPanel(id) {
  if (MU_PANELS.indexOf(id) === -1) return
  _muPanel = id

  var meta = MU_PANEL_META[id]
  _muEls.title.textContent = meta.title
  _muEls.eyebrow.textContent = meta.eyebrow
  _muEls.searchBtn.hidden = id !== 'home'
  _muEls.menuBtn.hidden = id !== 'me'

  for (var i = 0; i < _muEls.panels.length; i++) {
    var panel = _muEls.panels[i]
    muToggleClass(panel, 'is-active', panel.getAttribute('data-panel') === id)
  }

  for (var n = 0; n < _muEls.navItems.length; n++) {
    var item = _muEls.navItems[n]
    var on = item.getAttribute('data-go') === id
    muToggleClass(item, 'is-active', on)
    item.setAttribute('aria-current', on ? 'page' : 'false')
  }

  _muEls.homeBody.scrollTop = 0
}

// 「我的」里的歌单 / 电台。滑块位置走 .api-tabs 的 --api-tab-i，与设置页那几处同一个做法
function muSelectMeTab(id) {
  if (MU_ME_TABS.indexOf(id) === -1) return
  _muMeTab = id

  for (var i = 0; i < _muEls.meTabBtns.length; i++) {
    var btn = _muEls.meTabBtns[i]
    var on = btn.getAttribute('data-metab') === id
    muToggleClass(btn, 'is-active', on)
    btn.setAttribute('aria-selected', on ? 'true' : 'false')
  }
  for (var j = 0; j < _muEls.mePanels.length; j++) {
    var panel = _muEls.mePanels[j]
    muToggleClass(panel, 'is-active', panel.getAttribute('data-metab') === id)
  }
  _muEls.meTabs.style.setProperty('--api-tab-i', MU_ME_TABS.indexOf(id))
}

// ===== 主页渲染 =====
function muRenderHome() {
  muRenderDaily()
  muRenderRecent()
  muRenderReco()
  muRenderLists()
  muFillMeCard()
}

// 大卡上的日期就是今天：它是这张卡唯一「今天的推荐」的凭据
function muRenderDaily() {
  var now = new Date()
  _muEls.dailyDay.textContent = String(now.getDate())
  _muEls.dailyMon.textContent = MU_MONTHS[now.getMonth()]
  _muEls.dailySub.textContent = _muReco.length + ' 首 · 今日歌单'
}

function muRailItemHtml(s) {
  return '<button class="mu-rail-item" type="button" data-musong="' + s.id + '" data-scope="recent">' +
           muSongCoverHtml('is-rail', 30, s, muNowMarkHtml(s.id)) +
           '<span class="mu-rail-name">' + escapeHtml(s.name) + '</span>' +
           '<span class="mu-rail-sub">' + escapeHtml(s.artist) + '</span>' +
         '</button>'
}

// 换歌只是把这首挪到队首，所以按 id 认领已有节点、只挪位置，不整片重写：
// 重写会重建每张封面的 <img>，缓存命中也要重新解码一帧，看上去就是全排一起闪
function muRenderRecent() {
  var ids = _muRecent || []
  var box = _muEls.rail
  var old = {}
  var kids = muNodeList(box.children)
  for (var k = 0; k < kids.length; k++) old[kids[k].getAttribute('data-musong')] = kids[k]

  var count = 0
  for (var i = 0; i < ids.length; i++) {
    var s = muSongById(ids[i])
    if (!s) continue
    var el = old[s.id]
    if (el) delete old[s.id]
    else el = muElFromHtml(muRailItemHtml(s))
    box.appendChild(el)                  // 已在轨道里的节点是移位，不是重建
    count++
  }
  for (var id in old) if (old.hasOwnProperty(id)) box.removeChild(old[id])

  // 一首都没听过时整节收掉：留一个空轨道只是在说「这里以后会有东西」
  _muEls.recentSec.hidden = !count
}

function muRenderLists() {
  var lists = muAllLists()
  var html = ''
  for (var i = 0; i < lists.length; i++) {
    var p = lists[i]
    html += '<button class="mu-row" type="button" data-mulist="' + escapeHtml(p.id) + '">' +
              muListCoverHtml('is-sm', 22, p) +
              '<span class="mu-row-main">' +
                '<span class="mu-row-name">' + escapeHtml(p.name) + '</span>' +
                '<span class="mu-row-sub">' + escapeHtml(muListSub(p)) + '</span>' +
              '</span>' +
              '<span class="mu-row-more" aria-hidden="true"><re-icon icon="angle-right" size="16"></re-icon></span>' +
            '</button>'
  }
  _muEls.lists.innerHTML = html
}

// ===== 推荐 =====
// 没登录时摆内置那两首，登录后换成网易云的每日推荐（截 MU_RECO_MAX 首）
function muRecoInit() {
  if (_muReco.length) return
  var ids = []
  for (var i = 0; i < MU_SONGS.length; i++) ids.push(MU_SONGS[i].id)
  _muReco = ids
}

// 每次打开音乐应用拉一次。失败不清空已有的那批 —— 断网时留着上次的比留一片空白有用
function muLoadReco() {
  if (!muLoggedIn()) {
    _muReco = []
    muRecoInit()
    muRenderDaily()
    muRenderReco()
    return
  }

  muNetReco(_muSess.cookie).then(function(songs) {
    muPutTracks(songs)
    var ids = []
    for (var i = 0; i < songs.length; i++) ids.push(songs[i].id)
    _muReco = ids
    muRenderDaily()
    muRenderReco()
  }).catch(function(err) {
    muRenderReco()
    // 凭据过期是唯一需要用户动手的失败，其余（断网、接口抽风）只提示一句
    showToast(muErrText(err))
  })
}

function muRenderReco() {
  var songs = []
  for (var i = 0; i < _muReco.length; i++) {
    var s = muSongById(_muReco[i])
    if (s) songs.push(s)
  }
  _muEls.reco.innerHTML = muSongRowsHtml(songs, 'reco')

  _muEls.recoEmpty.hidden = !!songs.length
  _muEls.recoEmpty.textContent = songs.length ? '' : '暂未接入推荐\n需登录网易云接入每日推荐'

  // 说明那行跟着来源变：登录后摆的是真曲目，再说「示例数据、进度为模拟」就是错的
  _muEls.homeNote.textContent = muLoggedIn() ? '' : MU_PLAY_NOTE
  _muEls.homeNote.hidden = muLoggedIn()
}

function muPlayReco() {
  if (!_muReco.length) return
  muStartQueue(_muReco.slice(0), 0, '每日推荐')
}

// ===== 我的：名片 =====
// 昵称与签名空着时摆占位文案并压到最弱一档，不留一行空白 ——
// 空白看不出是「还没填」还是「渲染坏了」
function muFillMeCard() {
  if (!_muMe) return
  _muEls.meFace.removeAttribute('data-fallback')
  _muEls.meFace.src = _muMe.avatar
  _muEls.meNick.textContent = _muMe.nick || MU_NICK_EMPTY
  _muEls.meSign.textContent = _muMe.sign || MU_SIGN_EMPTY
  muToggleClass(_muEls.meNick, 'is-empty', !_muMe.nick)
  muToggleClass(_muEls.meSign, 'is-empty', !_muMe.sign)
}

function muOpenMeModal() {
  if (!_muMe) return
  _muMeAvatar = _muMe.avatar
  _muEls.meAvatarImg.removeAttribute('data-fallback')
  _muEls.meAvatarImg.src = _muMeAvatar
  _muEls.nickInput.value = _muMe.nick
  _muEls.signInput.value = _muMe.sign
  muShowModal(_muEls.meModal)
  _muEls.nickInput.focus()
}

// 头像先落在草稿上，点保存才写进资料 —— 与聊天页编辑资料同一个做法
function muPickAvatar() {
  openAvatarPicker(_muMeAvatar, function(url) {
    _muMeAvatar = pfAvatar(url)
    _muEls.meAvatarImg.removeAttribute('data-fallback')
    _muEls.meAvatarImg.src = _muMeAvatar
  })
}

function muSaveMeProfile() {
  var next = muNormalizeMe({
    avatar: _muMeAvatar,
    nick: _muEls.nickInput.value,
    sign: _muEls.signInput.value
  })
  if (!muSaveMe(next)) return

  muHideModal(_muEls.meModal)
  muFillMeCard()
  showToast('已保存')
}

// ===== 我的：右上角那颗竖三点 =====
// 借单曲弹窗那张卡，与歌单菜单同一个做法：两处都是「一列动作行」，形态完全一样。
// 登没登录不另摆状态位，菜单项本身就是状态：没登录是「登录网易云」，
// 登录了是「导入歌单 + 退出登录」，退出那行右边挂着昵称
function muOpenMeMenu() {
  muSetModalHead('ACCOUNT', '我的')
  _muEls.songModalHead.innerHTML =
    '<div class="mu-modal-song-text">' +
      '<div class="mu-modal-song-name">' + escapeHtml(_muMe.nick || MU_NICK_EMPTY) + '</div>' +
      '<div class="mu-modal-song-sub">' +
        escapeHtml(muLoggedIn() ? '网易云已登录' : '网易云未登录') +
      '</div>' +
    '</div>'

  var html = muOptHtml('pen', 'me-edit', '编辑资料', '')
  if (muLoggedIn()) {
    html += muOptHtml('music-lib2', 'me-import', '导入歌单', '') +
            muOptHtml('logout4', 'me-logout', '退出登录', _muSess.nick)
  } else {
    html += muOptHtml('user', 'me-login', '登录网易云', '')
  }
  _muEls.songModalOpts.innerHTML = html
  muShowModal(_muEls.songModal)
}

// 退出只清登录态与推荐，不动歌单 —— 导入过的歌单已经是本地快照，
// 退出账号把用户自己整理过的东西一起删掉是说不通的
function muLogout() {
  if (!muSaveSess({})) return
  muHideModal(_muEls.songModal)
  _muReco = []
  muRecoInit()
  muRenderDaily()
  muRenderReco()
  showToast('已退出登录')
}

// ===== 扫码登录 =====
function muOpenQrModal() {
  muHideModal(_muEls.songModal)
  muShowModal(_muEls.qrModal)
  muQrStart()
}

function muCloseQrModal() {
  muQrStop()
  muHideModal(_muEls.qrModal)
}

function muQrStop() {
  _muQrSeq++                             // 飞在路上的那次轮询回来时会发现自己已经过期
  if (_muQrTimer !== null) {
    clearTimeout(_muQrTimer)
    _muQrTimer = null
  }
}

function muQrStart() {
  muQrStop()
  var seq = ++_muQrSeq

  _muEls.qrImg.hidden = true
  _muEls.qrLoad.hidden = false
  _muEls.qrLoad.textContent = '正在取二维码…'
  _muEls.qrTip.textContent = ''

  muNetQrKey().then(function(key) {
    if (seq !== _muQrSeq) return
    _muQrKey = key
    return muNetQrCreate(key)
  }).then(function(img) {
    if (seq !== _muQrSeq || !img) return
    _muQrBornAt = Date.now()
    _muEls.qrImg.src = img
    _muEls.qrImg.hidden = false
    _muEls.qrLoad.hidden = true
    _muEls.qrTip.textContent = MU_QR_TEXT[MU_QR_WAIT]
    muQrSchedule(seq)
  }).catch(function(err) {
    if (seq !== _muQrSeq) return
    _muEls.qrLoad.textContent = '取二维码失败'
    _muEls.qrTip.textContent = muErrText(err)
  })
}

function muQrSchedule(seq) {
  _muQrTimer = setTimeout(function() {
    _muQrTimer = null
    muQrTick(seq)
  }, MU_QR_POLL)
}

function muQrTick(seq) {
  if (seq !== _muQrSeq) return

  // 二维码有寿命，过期后中转会一直回 800，不自己停就变成永久轮询
  if (Date.now() - _muQrBornAt > MU_QR_LIFE) {
    _muEls.qrTip.textContent = MU_QR_TEXT[MU_QR_EXPIRED]
    return
  }

  muNetQrCheck(_muQrKey).then(function(r) {
    if (seq !== _muQrSeq) return

    if (r.code === MU_QR_OK && r.cookie) { muQrDone(seq, r.cookie); return }
    if (r.code === MU_QR_EXPIRED) {
      _muEls.qrTip.textContent = MU_QR_TEXT[MU_QR_EXPIRED]
      return
    }
    _muEls.qrTip.textContent = MU_QR_TEXT[r.code] || r.message || '等待扫码'
    muQrSchedule(seq)
  }).catch(function() {
    if (seq !== _muQrSeq) return
    // 单次网络抖动不该中断整轮扫码，接着轮询就是
    muQrSchedule(seq)
  })
}

// 803 拿到 cookie 之后还要换一次账号信息：uid 是后面拉歌单的必需参数
function muQrDone(seq, cookie) {
  _muEls.qrTip.textContent = '登录中…'

  muNetAccount(cookie).then(function(acc) {
    if (seq !== _muQrSeq) return
    if (!muSaveSess({ cookie: cookie, uid: acc.uid, nick: acc.nick, avatar: acc.avatar })) return

    muQrStop()
    muHideModal(_muEls.qrModal)
    showToast('已登录：' + (acc.nick || acc.uid))
    muLoadReco()
  }).catch(function(err) {
    if (seq !== _muQrSeq) return
    _muEls.qrTip.textContent = muErrText(err)
  })
}

// ===== 导入歌单 =====
function muOpenImportModal() {
  if (!muLoggedIn()) { showToast('先登录网易云'); return }
  muHideModal(_muEls.songModal)

  _muEls.importList.innerHTML = ''
  _muEls.importTip.hidden = false
  _muEls.importTip.textContent = '正在读你的歌单…'
  muShowModal(_muEls.importModal)

  muNetUserLists(_muSess.cookie, _muSess.uid).then(function(lists) {
    if (_muEls.importModal.hidden) return
    if (!lists.length) {
      _muEls.importTip.textContent = '这个账号下没有歌单'
      return
    }

    var html = ''
    for (var i = 0; i < lists.length; i++) {
      var p = lists[i]
      html += '<button class="mu-opt" type="button" data-grab="' + escapeHtml(p.id) + '">' +
                '<span class="mu-opt-ico">' +
                  muCoverHtml('is-xs', 18, '', MU_ICON_LIST, p.pic) +
                '</span>' +
                '<span class="mu-opt-name">' + escapeHtml(p.name) + '</span>' +
                '<span class="mu-opt-side">' + p.count + ' 首</span>' +
              '</button>'
    }
    _muEls.importList.innerHTML = html
    _muEls.importList.scrollTop = 0
    _muEls.importTip.hidden = true
  }).catch(function(err) {
    if (_muEls.importModal.hidden) return
    _muEls.importTip.textContent = muErrText(err)
  })
}

// 抓整张歌单存成本地快照：曲目先进曲目表（歌单里存的只是 id），再建歌单。
// 歌单名与封面都跟着一起过来，网易云那边之后改了不会同步
function muImportList(netId) {
  var row = _muEls.importList.querySelector('[data-grab="' + netId + '"]')
  var name = row ? row.querySelector('.mu-opt-name').textContent : '导入的歌单'
  var pic = row ? row.querySelector('.mu-cover-img') : null
  if (row) row.classList.add('is-idle')
  _muEls.importTip.hidden = false
  _muEls.importTip.textContent = '正在抓「' + name + '」…'

  muNetListTracks(_muSess.cookie, netId).then(function(songs) {
    if (!songs.length) throw new Error('这张歌单是空的')

    muPutTracks(songs)
    var ids = []
    for (var i = 0; i < songs.length; i++) ids.push(songs[i].id)

    _muSeq++
    var fresh = {
      id: 'p' + Date.now() + '-' + _muSeq,
      name: name.slice(0, MU_NAME_MAX),
      desc: '',
      songs: ids,
      pic: pic ? pic.getAttribute('src') : '',
      at: Date.now()
    }
    if (!muSaveLists([fresh].concat(_muLists))) return

    muHideModal(_muEls.importModal)
    muRenderLists()
    showToast('已导入「' + fresh.name + '」' + ids.length + ' 首')
  }).catch(function(err) {
    if (row) row.classList.remove('is-idle')
    _muEls.importTip.textContent = muErrText(err)
  })
}

// 网络层抛的都是 Error，取 message；实在没有就给一句通用的
function muErrText(err) {
  var msg = err && err.message ? String(err.message) : ''
  return msg || '出错了，稍后再试'
}

// 一行歌：封面 + 名 + 「歌手 · 专辑」 + 时长 + 一颗更多。
// 行本身是 role="button" 的 <div> 而不是 <button>：里面还套着「更多」那颗真按钮，
// 按钮套按钮是非法结构，浏览器会把它拆开，行的点击范围也就跟着散了。
// scope 决定点这一行播的是哪一队 —— 从曲库点是整个曲库，从歌单点是这张歌单
function muSongRowsHtml(songs, scope) {
  var html = ''
  for (var i = 0; i < songs.length; i++) {
    var s = songs[i]
    var now = muCurrentId() === s.id
    html += '<div class="mu-row' + (now ? ' is-now' : '') + '" data-musong="' + s.id + '"' +
                ' data-scope="' + scope + '" role="button" tabindex="0">' +
              muSongCoverHtml('is-sm', 22, s, muNowMarkHtml(s.id)) +
              '<span class="mu-row-main">' +
                '<span class="mu-row-name">' + escapeHtml(s.name) + '</span>' +
                '<span class="mu-row-sub">' + escapeHtml(s.artist) + '</span>' +
              '</span>' +
              // meting 搜出来的曲目没有时长，位子留着但不写 0:00 —— 那是个假读数
              '<span class="mu-row-time">' + (s.dur ? muClock(s.dur) : '') + '</span>' +
              '<button class="mu-row-more" type="button" data-more="' + s.id + '"' +
                      ' aria-label="曲目操作">' + muMoreHtml(16) + '</button>' +
            '</div>'
  }
  return html
}

// ===== 歌单详情页 =====
function muFillList() {
  var p = muListById(_muListId)
  if (!p) return

  // 顶栏标题固定写「歌单」，歌单名只出现在头块里 —— 与收藏详情页同一个做法：
  // 顶栏说的是「这是哪一类页面」，具体是哪一张由下面那块负责，
  // 而且顶栏是单行截断，长歌单名在那儿会被切掉
  var songs = muListSongs(p)
  _muEls.listHero.innerHTML =
    '<div class="mu-hero">' +
      muListCoverHtml('is-md', 34, p) +
      '<div class="mu-hero-text">' +
        '<div class="mu-hero-name">' + escapeHtml(p.name) + '</div>' +
        '<div class="mu-hero-sub">' + escapeHtml(muListSub(p)) + '</div>' +
        (p.desc ? '<div class="mu-hero-desc">' + escapeHtml(p.desc) + '</div>' : '') +
      '</div>' +
    '</div>' +
    '<div class="mu-hero-acts">' +
      '<button class="mu-act is-solid" type="button" data-act="play-all"' +
              (songs.length ? '' : ' disabled') + '>' +
        muIconHtml('play', 16) + '播放全部' +
      '</button>' +
      '<button class="mu-act" type="button" data-act="play-shuffle"' +
              (songs.length ? '' : ' disabled') + '>' +
        '<re-icon icon="shuffle" size="16"></re-icon>随机播放' +
      '</button>' +
    '</div>'

  _muEls.listSongs.innerHTML = muSongRowsHtml(songs, 'list')

  if (songs.length) {
    _muEls.listEmpty.hidden = true
    _muEls.listEmpty.innerHTML = ''
  } else {
    _muEls.listEmpty.hidden = false
    _muEls.listEmpty.innerHTML =
      escapeHtml(MU_LIST_EMPTY) + '\n' +
      '<button class="mu-act mu-empty-act" type="button" data-act="list-upload">' +
        '<re-icon icon="upload-track2" size="16"></re-icon>上传 MP3' +
      '</button>'
  }
}

// ===== 搜索页 =====
function muClearSearch() {
  _muQuery = ''
  _muEls.searchInput.value = ''
  _muSearchSeq++                         // 飞在路上那次搜索的结果不要再落到空页上
  _muSearchHits = []
  muRenderSearch()
  _muEls.searchInput.focus()
}

function muSearchMatch(hay, q) {
  return hay.toLowerCase().indexOf(q) !== -1
}

// 输入变了就发一次远端搜索。曲库那两首是本地匹配、当场就有，
// 远端结果慢一拍回来再补进去 —— 所以这两段是分开的两次渲染
function muOnSearchInput() {
  _muQuery = _muEls.searchInput.value
  var q = _muQuery.trim()
  var seq = ++_muSearchSeq

  if (!q) {
    _muSearchHits = []
    muRenderSearch()
    return
  }

  muRenderSearch()                       // 先把本地结果摆出来，不让输入停顿

  // 远端搜索加防抖：本地那两首不用等，但每敲一个字都发一次网络请求没有必要
  setTimeout(function() {
    if (seq !== _muSearchSeq) return
    muNetSearch(q).then(function(songs) {
      if (seq !== _muSearchSeq) return   // 回来时用户已经改词了，这批作废
      muPutTracks(songs)
      _muSearchHits = songs
      muRenderSearch()
    }).catch(function() {
      if (seq !== _muSearchSeq) return
      _muSearchHits = []
      muRenderSearch()
    })
  }, 300)
}

function muRenderSearch() {
  var q = _muQuery.trim().toLowerCase()
  _muEls.searchClear.hidden = !_muQuery

  // 没输入时结果区整个收掉，什么都不摆 —— 空结果列表比没有列表更难理解
  if (!q) {
    _muEls.searchResult.innerHTML = ''
    _muEls.searchEmpty.hidden = true
    return
  }

  // 远端结果排在前面：用户在搜索页要的是曲库，内置那两首只是兜底。
  // 两边可能撞同一首，按 id 去重
  var songs = []
  var seen = {}
  for (var h = 0; h < _muSearchHits.length; h++) {
    var hit = _muSearchHits[h]
    if (seen[hit.id]) continue
    seen[hit.id] = true
    songs.push(hit)
  }
  for (var i = 0; i < MU_SONGS.length; i++) {
    var s = MU_SONGS[i]
    if (seen[s.id]) continue
    if (muSearchMatch(s.name + ' ' + s.artist + ' ' + s.album, q)) {
      seen[s.id] = true
      songs.push(s)
    }
  }

  var lists = []
  var all = muAllLists()
  for (var j = 0; j < all.length; j++) {
    if (muSearchMatch(all[j].name + ' ' + all[j].desc, q)) lists.push(all[j])
  }

  var html = ''
  if (songs.length) {
    html += '<div class="api-section-label">Tracks · ' + songs.length + '</div>' +
            '<div class="mu-rows">' + muSongRowsHtml(songs, 'search') + '</div>'
  }
  if (lists.length) {
    html += '<div class="api-section-label">Playlists · ' + lists.length + '</div><div class="mu-rows">'
    for (var k = 0; k < lists.length; k++) {
      var p = lists[k]
      html += '<button class="mu-row" type="button" data-mulist="' + escapeHtml(p.id) + '">' +
                muListCoverHtml('is-sm', 22, p) +
                '<span class="mu-row-main">' +
                  '<span class="mu-row-name">' + escapeHtml(p.name) + '</span>' +
                  '<span class="mu-row-sub">' + escapeHtml(muListSub(p)) + '</span>' +
                '</span>' +
                '<span class="mu-row-more" aria-hidden="true">' +
                  '<re-icon icon="angle-right" size="16"></re-icon></span>' +
              '</button>'
    }
    html += '</div>'
  }

  _muEls.searchResult.innerHTML = html
  _muEls.searchEmpty.hidden = !!html
  _muEls.searchEmpty.textContent = html ? '' : '没搜到「' + _muQuery.trim() + '」\n换个词试试'
}

// ===== 弹窗 =====
function muShowModal(el) {
  if (!el) return
  el.hidden = false
  // 强制同步重排，让关闭态先生效再加 show，否则没有淡入 / 缩放动画
  void el.offsetHeight
  el.classList.add('show')
}

function muHideModal(el) {
  if (!el) return
  el.classList.remove('show')
  el.hidden = true
}

function muCloseAllModals() {
  muHideModal(_muEls.songModal)
  muHideModal(_muEls.addModal)
  muHideModal(_muEls.nameModal)
  muHideModal(_muEls.delModal)
  muHideModal(_muEls.meModal)
  muHideModal(_muEls.queueModal)
}

// 单曲弹窗：从主页 / 歌单页 / 搜索页 / 播放器四处都能开，行为一致。
// 「移出歌单」只在歌单详情页正开着的时候才有意义，其余情况不摆这一行
function muOpenSongModal(songId) {
  var s = muSongById(songId)
  if (!s) return
  _muSongId = songId
  muFillSongModal()
  muShowModal(_muEls.songModal)
}

// 三处菜单（曲目 / 歌单 / 我的）共用这张卡，标题条得各写各的 ——
// 写死一个「曲目」的话，从「我的」开出来的账号菜单顶上也顶着「曲目」
function muSetModalHead(eyebrow, title) {
  _muEls.songModalEyebrow.textContent = eyebrow
  _muEls.songModalTitle.textContent = title
}

function muFillSongModal() {
  var s = muSongById(_muSongId)
  if (!s) return

  muSetModalHead('TRACK', '曲目')
  _muEls.songModalHead.innerHTML =
    muSongCoverHtml('is-sm', 22, s) +
    '<div class="mu-modal-song-text">' +
      '<div class="mu-modal-song-name">' + escapeHtml(s.name) + '</div>' +
      '<div class="mu-modal-song-sub">' + escapeHtml(s.artist) + '</div>' +
    '</div>'

  var liked = muIsLiked(s.id)
  var html =
    muOptHtml('play-circle', 'song-play', '播放这首', '', true) +
    muOptHtml('heart', 'song-like', liked ? '取消喜欢' : '加入我喜欢', '') +
    muOptHtml('plus', 'song-add', '加入歌单', '')

  // 从歌单页开的弹窗多一行「移出歌单」；「我喜欢」里移出就等于取消喜欢，不重复摆
  if (_muListEl.classList.contains('show') && _muListId && _muListId !== MU_LIKED_ID) {
    var p = muListById(_muListId)
    if (p) html += muOptHtml('trash6', 'song-drop', '从「' + p.name + '」移出', '')
  }

  _muEls.songModalOpts.innerHTML = html
}

// filled 只给播放那一行用，其余动作行仍是 outline
function muOptHtml(icon, act, name, side, filled) {
  var ico = filled
    ? muIconHtml(icon, 18)
    : '<re-icon icon="' + icon + '" size="18"></re-icon>'
  return '<button class="mu-opt" type="button" data-act="' + act + '">' +
           '<span class="mu-opt-ico">' + ico + '</span>' +
           '<span class="mu-opt-name">' + escapeHtml(name) + '</span>' +
           (side ? '<span class="mu-opt-side">' + escapeHtml(side) + '</span>' : '') +
         '</button>'
}

// 加入歌单：列出全部歌单，已经装着这首的那几行压暗并挡掉点击
function muOpenAddModal() {
  var s = muSongById(_muSongId)
  if (!s) return
  muHideModal(_muEls.songModal)

  var lists = muAllLists()
  var html = ''
  for (var i = 0; i < lists.length; i++) {
    var p = lists[i]
    var has = muListHasSong(p, s.id)
    html += '<button class="mu-opt' + (has ? ' is-idle' : '') + '" type="button"' +
                   ' data-into="' + escapeHtml(p.id) + '">' +
              '<span class="mu-opt-ico">' +
                '<re-icon icon="' + (p.fixed ? 'heart' : 'playlist') + '" size="18"></re-icon></span>' +
              '<span class="mu-opt-name">' + escapeHtml(p.name) + '</span>' +
              '<span class="mu-opt-side">' + (has ? '已加入' : p.songs.length + ' 首') + '</span>' +
            '</button>'
  }
  _muEls.addModalList.innerHTML = html
  _muEls.addModalList.scrollTop = 0
  muShowModal(_muEls.addModal)
}

function muListHasSong(p, songId) {
  for (var i = 0; i < p.songs.length; i++) if (p.songs[i] === songId) return true
  return false
}

// mode: new 建新歌单，rename 改当前这张。两用同一张卡，只换标题与预填。
// forSong 区分这次新建是不是从「加入歌单」那条路来的 —— 不分开的话，
// 主页那颗加号建出来的空歌单会被上一次开过的单曲弹窗顺手塞进一首歌
function muOpenNameModal(mode, forSong) {
  _muNameMode = mode
  _muNameForSong = forSong === true
  muHideModal(_muEls.addModal)

  if (mode === 'rename') {
    var p = muListById(_muListId)
    if (!p || p.fixed) return
    _muEls.nameTitle.textContent = '重命名歌单'
    _muEls.nameEyebrow.textContent = 'RENAME'
    _muEls.nameInput.value = p.name
    _muEls.descInput.value = p.desc
  } else {
    _muEls.nameTitle.textContent = '新建歌单'
    _muEls.nameEyebrow.textContent = 'NEW PLAYLIST'
    _muEls.nameInput.value = ''
    _muEls.descInput.value = ''
  }

  muShowModal(_muEls.nameModal)
  _muEls.nameInput.focus()
}

function muSaveName() {
  var name = _muEls.nameInput.value.trim().slice(0, MU_NAME_MAX)
  var desc = _muEls.descInput.value.trim().slice(0, MU_DESC_MAX)
  if (!name) { showToast('先给歌单起个名字'); return }

  if (_muNameMode === 'rename') {
    var cur = muListById(_muListId)
    if (!cur || cur.fixed) return
    var next = []
    for (var i = 0; i < _muLists.length; i++) {
      if (_muLists[i].id !== _muListId) { next.push(_muLists[i]); continue }
      next.push({ id: cur.id, name: name, desc: desc, songs: cur.songs, pic: cur.pic, at: cur.at })
    }
    if (!muSaveLists(next)) return
    muHideModal(_muEls.nameModal)
    muFillList()
    muRenderLists()
    showToast('已重命名')
    return
  }

  _muSeq++
  var fresh = { id: 'p' + Date.now() + '-' + _muSeq, name: name, desc: desc, songs: [],
                pic: '', at: Date.now() }
  // 新建的排在最前：刚建出来就要能在列表第一眼看到
  if (!muSaveLists([fresh].concat(_muLists))) return

  muHideModal(_muEls.nameModal)
  muRenderLists()

  // 从「加入歌单」那条路建的，建完顺手把这首歌放进去，省掉再点一次
  if (_muNameForSong && muSongById(_muSongId)) {
    muAddToList(fresh.id, _muSongId, false)
    return
  }
  showToast('已建好「' + name + '」')
}

function muOpenListMenu() {
  var p = muListById(_muListId)
  if (!p) return

  // 歌单操作直接借单曲弹窗那张卡：两处都是「一列动作行」，形态完全一样
  muSetModalHead('PLAYLIST', '歌单')
  _muEls.songModalHead.innerHTML =
    muListCoverHtml('is-sm', 22, p) +
    '<div class="mu-modal-song-text">' +
      '<div class="mu-modal-song-name">' + escapeHtml(p.name) + '</div>' +
      '<div class="mu-modal-song-sub">' + escapeHtml(muListSub(p)) + '</div>' +
    '</div>'

  var html = muOptHtml('upload-track2', 'list-upload', '上传 MP3', '')
  if (!p.fixed) {
    html += muOptHtml('pen', 'list-rename', '重命名', '') +
            muOptHtml('trash6', 'list-del', '删除歌单', '')
  }
  _muEls.songModalOpts.innerHTML = html
  muShowModal(_muEls.songModal)
}

function muOpenDelModal() {
  var p = muListById(_muListId)
  if (!p || p.fixed) return
  muHideModal(_muEls.songModal)
  _muEls.delText.textContent =
    '「' + p.name + '」和里面的 ' + p.songs.length + ' 首歌会从这台设备上消失。\n曲库本身不受影响。'
  muShowModal(_muEls.delModal)
}

function muDeleteList() {
  var p = muListById(_muListId)
  if (!p || p.fixed) return

  var next = []
  for (var i = 0; i < _muLists.length; i++) {
    if (_muLists[i].id !== _muListId) next.push(_muLists[i])
  }
  if (!muSaveLists(next)) return

  muHideModal(_muEls.delModal)
  muCloseListPage()
  muRenderLists()
  showToast('已删除「' + p.name + '」')
}

// stay 为真时弹窗留着不关：留给以后连着加好几首的入口，本期两条路都传 false
function muAddToList(listId, songId, stay) {
  var p = muListById(listId)
  var s = muSongById(songId)
  if (!p || !s) return

  if (muListHasSong(p, songId)) { showToast('这首已经在「' + p.name + '」里了'); return }

  if (p.fixed) {
    if (!muSaveLikes(_muLikes.concat([songId]))) return
  } else {
    var next = []
    for (var i = 0; i < _muLists.length; i++) {
      if (_muLists[i].id !== listId) { next.push(_muLists[i]); continue }
      next.push({ id: p.id, name: p.name, desc: p.desc, songs: p.songs.concat([songId]),
                  pic: p.pic, at: p.at })
    }
    if (!muSaveLists(next)) return
  }

  if (!stay) muHideModal(_muEls.addModal)
  muAfterListChange()
  showToast('已加入「' + p.name + '」')
}

function muDropFromList() {
  var p = muListById(_muListId)
  if (!p || p.fixed || !_muSongId) return

  var kept = []
  for (var i = 0; i < p.songs.length; i++) {
    if (p.songs[i] !== _muSongId) kept.push(p.songs[i])
  }

  var next = []
  for (var j = 0; j < _muLists.length; j++) {
    if (_muLists[j].id !== _muListId) { next.push(_muLists[j]); continue }
    next.push({ id: p.id, name: p.name, desc: p.desc, songs: kept, pic: p.pic, at: p.at })
  }
  if (!muSaveLists(next)) return

  muHideModal(_muEls.songModal)
  muAfterListChange()
  showToast('已从「' + p.name + '」移出')
}

// 喜欢是「我喜欢」这张歌单的加减，两条路走同一份存储
function muToggleLike(songId) {
  if (!songId || !muSongById(songId)) return

  var liked = muIsLiked(songId)
  var next = []
  if (liked) {
    for (var i = 0; i < _muLikes.length; i++) {
      if (_muLikes[i] !== songId) next.push(_muLikes[i])
    }
  } else {
    next = _muLikes.concat([songId])
  }
  if (!muSaveLikes(next)) return

  muAfterListChange()
  showToast(liked ? '已取消喜欢' : '已加入我喜欢')
}

// 歌单内容变了之后，凡是摆着歌单的地方都要跟着改：主页那一列、歌单详情页、播放器上的心
function muAfterListChange() {
  muRenderLists()
  if (_muListId) muFillList()
  if (_muQuery.trim()) muRenderSearch()
  muPaintLike()
}

// ===== 播放 =====
function muCurrentId() {
  if (_muIndex < 0 || _muIndex >= _muQueue.length) return ''
  return _muQueue[_muIndex]
}

function muCurrent() {
  return muSongById(muCurrentId())
}

// 点一行歌就播：scope 决定这一队装的是什么 —— 从首页推荐点是整批推荐，
// 从歌单点是这张歌单，从搜索/最近点只装它自己（那两处的顺序不是一份可循环的清单）
function muPlaySongFrom(songId, scope) {
  var s = muSongById(songId)
  if (!s) return

  var ids = []
  var from = ''
  if (scope === 'list' && _muListId) {
    var p = muListById(_muListId)
    if (p) { ids = p.songs.slice(0); from = p.name }
  }
  if (!ids.length) {
    if (scope === 'reco' && _muReco.length) {
      ids = _muReco.slice(0)
      from = '每日推荐'
    } else {
      ids = [songId]
      from = scope === 'recent' ? '最近播放' : '搜索结果'
    }
  }

  var at = 0
  for (var j = 0; j < ids.length; j++) if (ids[j] === songId) { at = j; break }
  muStartQueue(ids, at, from)
}

function muPlayList(listId, shuffle) {
  var p = muListById(listId)
  if (!p || !p.songs.length) return

  _muShuffle = shuffle
  muPaintToggles()
  var at = shuffle ? Math.floor(Math.random() * p.songs.length) : 0
  muStartQueue(p.songs.slice(0), at, p.name)
}

function muStartQueue(ids, index, from) {
  _muQueue = ids
  _muFrom = from
  _muIndex = index
  _muPos = 0
  _muPlaying = true
  muOnTrackChange()
}

function muToggle() {
  if (!muCurrent()) return
  _muPlaying = !_muPlaying
  muDriveStart()
  muPaintPlaying()
}

// 手动下一首在末尾会绕回开头；自动播到末尾则停下 —— 见 muTrackEnded()
function muNext(auto) {
  if (!_muQueue.length) return

  if (_muShuffle && _muQueue.length > 1) {
    var pick = _muIndex
    while (pick === _muIndex) pick = Math.floor(Math.random() * _muQueue.length)
    _muIndex = pick
  } else if (_muIndex + 1 < _muQueue.length) {
    _muIndex++
  } else if (!auto || _muRepeat === 'all') {
    _muIndex = 0
  } else {
    muStopAtEnd()
    return
  }

  _muPos = 0
  muOnTrackChange()
}

// 播过 MU_PREV_BACK 秒之后，「上一首」先理解成「重放这首」——
// 和实体播放器一样，误触时不会直接丢掉正在听的这首
function muPrev() {
  if (!_muQueue.length) return
  if (_muPos > MU_PREV_BACK) {
    _muPos = 0
    muPaintProgress()
    return
  }
  _muIndex = _muIndex > 0 ? _muIndex - 1 : _muQueue.length - 1
  _muPos = 0
  muOnTrackChange()
}

function muTrackEnded() {
  if (_muRepeat === 'one') {
    _muPos = 0
    muPaintProgress()
    return
  }
  muNext(true)
}

// 队列走完：停在最后一首的开头并暂停。不清空队列 —— 用户按播放还要能接着听
function muStopAtEnd() {
  _muPos = 0
  _muPlaying = false
  muDriveStop()
  muAudioSeek(0)
  muPaintPlaying()
  muPaintProgress()
}

function muToggleShuffle() {
  _muShuffle = !_muShuffle
  muPaintToggles()
}

function muCycleRepeat() {
  _muRepeat = _muRepeat === 'off' ? 'all' : (_muRepeat === 'all' ? 'one' : 'off')
  muPaintToggles()
}

function muSeekTo(sec) {
  var s = muCurrent()
  if (!s) return
  _muPos = Math.max(0, Math.min(sec, Math.max(0, s.dur - 1)))
  _muLastTs = Date.now()                 // 拖动期间攒下的那段时间不能算进播放
  muAudioSeek(_muPos)
  muPaintProgress()
}

function muJumpQueue(index) {
  if (index < 0 || index >= _muQueue.length) return
  _muIndex = index
  _muPos = 0
  _muPlaying = true
  muHideModal(_muEls.queueModal)
  muOnTrackChange()
}

// ===== 推进：两条路 =====
// 有 nid 的曲目交给 <audio>，进度来自 timeupdate；内置那两首没有音源，
// 仍然走 250ms 的心跳。muDriveStart() 是唯一的入口，别处不许直接开心跳
function muHasAudio(s) {
  return !!(s && s.nid)
}

function muAudioEl() {
  if (_muAudio) return _muAudio
  _muAudio = new Audio()
  _muAudio.preload = 'none'

  _muAudio.addEventListener('timeupdate', function() {
    if (_muSeeking || !_muPlaying) return
    _muPos = _muAudio.currentTime
    muPaintProgress()
  })

  // meting 返回的曲目多数不带时长（搜索结果 dur 为 0），拿到真实值补回曲目表，
  // 否则进度条的 max 一直是 0，滑块拖不动
  _muAudio.addEventListener('loadedmetadata', function() {
    var s = muCurrent()
    if (!s || !isFinite(_muAudio.duration) || _muAudio.duration <= 0) return
    if (Math.abs(s.dur - _muAudio.duration) < 1) return
    s.dur = Math.round(_muAudio.duration)
    muSaveTracks()
    // 变的只有时长：进度条量程、总时长读数，加上列表里那一格（搜索结果本来是空的）。
    // 重排列表或重填播放器会让封面重建一次，那就是白闪
    _muEls.range.max = String(s.dur)
    _muEls.tEnd.textContent = muClock(s.dur)
    muPaintProgress()
    muPaintSongDur(s)
  })

  _muAudio.addEventListener('ended', function() { muTrackEnded() })

  _muAudio.addEventListener('error', function() {
    if (!_muPlaying) return
    _muPlaying = false
    muPaintPlaying()
    showToast('这首放不出来，可能是版权或需要会员')
  })

  return _muAudio
}

// 换歌：有音源就换 src，没有就把 audio 停掉，免得上一首还在响
function muAudioLoad(s) {
  if (!muHasAudio(s)) {
    if (_muAudio) { _muAudio.pause(); _muAudio.removeAttribute('src'); _muAudio.load() }
    return
  }
  var el = muAudioEl()
  el.src = muNetPlayUrl(s.nid)
  el.currentTime = 0
}

function muAudioSeek(sec) {
  if (!_muAudio || !muHasAudio(muCurrent())) return
  try { _muAudio.currentTime = sec } catch (e) { /* 元数据还没到，跳过这次 */ }
}

// 按当前曲目与播放状态，把两条路各自的开关拨到位
function muDriveStart() {
  var s = muCurrent()
  if (!s) { muDriveStop(); return }

  if (muHasAudio(s)) {
    muTickStop()
    var el = muAudioEl()
    if (_muPlaying) {
      // play() 返回的 Promise 被拒是常态（自动播放策略、换 src 打断上一次），
      // 不接住会在控制台刷一片未处理拒绝
      var p = el.play()
      if (p && p.catch) p.catch(function() {})
    } else {
      el.pause()
    }
    return
  }

  if (_muAudio) _muAudio.pause()
  if (_muPlaying) muTickStart()
  else muTickStop()
}

function muDriveStop() {
  muTickStop()
  if (_muAudio) _muAudio.pause()
}

// ===== 心跳（只服务没有音源的曲目）=====
// 只在播放时跑。用两次 Date.now() 之差而不是「每次加 MU_TICK」——
// 后台标签页里定时器会被压慢，按次数累加会让进度比真实时间慢一大截
function muTickStart() {
  if (_muTimer !== null) return
  _muLastTs = Date.now()
  _muTimer = setInterval(muTick, MU_TICK)
}

function muTickStop() {
  if (_muTimer === null) return
  clearInterval(_muTimer)
  _muTimer = null
}

function muTick() {
  var now = Date.now()
  var dt = (now - _muLastTs) / 1000
  _muLastTs = now
  if (!_muPlaying) return

  var s = muCurrent()
  if (!s) { muTickStop(); return }

  _muPos += dt
  if (_muPos >= s.dur) { muTrackEnded(); return }
  if (!_muSeeking) muPaintProgress()
}

// ===== 换歌之后要刷的东西 =====
function muOnTrackChange() {
  var s = muCurrent()
  if (!s) return

  // 换源必须排在起播之前：先 play() 再改 src，上一首会响半秒
  muAudioLoad(s)
  muDriveStart()

  muPushRecent(s.id)
  muFillPlayer(s)
  muPaintPlaying()
  muPaintLike()
  // 歌词换成新歌的再画进度：muPaintProgress() 尾巴上要按新歌词定位高亮
  if (_muLyricOn) muLoadLyric(s)
  muPaintProgress()
  muShowBar()

  // 「正在播放」的标记散在三张页面的行里，但只挪标记、不重排列表：
  // 重排会重建每行封面的 <img>，所有封面一起闪。最近播放的顺序变了，走它自己的挪位
  muRenderRecent()
  muPaintNowRows()
}

// 把 is-now 与均衡器标记搬到当前这首上，其余行原地留着
function muPaintNowRows() {
  var cur = muCurrentId()
  var rows = muNodeList(document.querySelectorAll('[data-musong]'))
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i]
    var now = row.getAttribute('data-musong') === cur
    muToggleClass(row, 'is-now', now)

    var cover = row.querySelector('.mu-cover')
    if (!cover) continue
    var mark = cover.querySelector('.mu-cover-now')
    if (now && !mark) cover.insertAdjacentHTML('beforeend', muNowMarkHtml(cur))
    else if (!now && mark) cover.removeChild(mark)
  }
}

// 时长回填同理：只改那一格读数
function muPaintSongDur(song) {
  var rows = muNodeList(document.querySelectorAll('[data-musong]'))
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].getAttribute('data-musong') !== song.id) continue
    var cell = rows[i].querySelector('.mu-row-time')
    if (cell) cell.textContent = song.dur ? muClock(song.dur) : ''
  }
}

function muPushRecent(songId) {
  var next = [songId]
  var list = _muRecent || []
  for (var i = 0; i < list.length && next.length < MU_RECENT_MAX; i++) {
    if (list[i] !== songId) next.push(list[i])
  }
  muSaveRecent(next)
}

function muFillPlayer(s) {
  _muEls.art.innerHTML = muSongCoverHtml('is-lg', 64, s)
  _muEls.pName.textContent = s.name
  _muEls.pSub.textContent = s.artist
  _muEls.range.max = String(s.dur)
  _muEls.tEnd.textContent = muClock(s.dur)

  _muEls.barName.textContent = s.name
  _muEls.barSub.textContent = s.artist
  _muEls.barArt.innerHTML = muBarArtHtml(s)
}

// 播放 / 暂停的图标靠 class 切，两个图标一直都在 DOM 里
function muPaintPlaying() {
  muToggleClass(_muEls.pPlay, 'is-playing', _muPlaying)
  muToggleClass(_muEls.barPlay, 'is-playing', _muPlaying)
  muToggleClass(_muPlayerEl, 'is-paused', !_muPlaying)
  if (_muEls.pPlay) _muEls.pPlay.setAttribute('aria-label', _muPlaying ? '暂停' : '播放')
  if (_muEls.barPlay) _muEls.barPlay.setAttribute('aria-label', _muPlaying ? '暂停' : '播放')

  // 行上那三根竖条跟着停 / 动，不重排整片列表
  var marks = muNodeList(document.querySelectorAll('.mu-cover-now'))
  for (var i = 0; i < marks.length; i++) muToggleClass(marks[i], 'is-paused', !_muPlaying)
}

function muPaintProgress() {
  var s = muCurrent()
  if (!s) return
  var pos = Math.min(_muPos, s.dur)
  if (!_muSeeking) _muEls.range.value = String(Math.floor(pos))
  muPaintSeek(pos)
  _muEls.barProg.style.setProperty('--mu-p', (pos / s.dur * 100) + '%')
  muPaintLyric(false)
}

// 只改读数与填充比例，不动播放位置：拖动过程中也走这里
function muPaintSeek(pos) {
  var s = muCurrent()
  if (!s) return
  _muEls.tNow.textContent = muClock(pos)
  _muEls.range.style.setProperty('--api-fill', (pos / s.dur * 100) + '%')
}

function muPaintToggles() {
  muToggleClass(_muEls.pShuffle, 'is-on', _muShuffle)
  _muEls.pShuffle.setAttribute('aria-pressed', _muShuffle ? 'true' : 'false')

  muToggleClass(_muEls.pRepeat, 'is-on', _muRepeat !== 'off')
  muToggleClass(_muEls.pRepeat, 'is-one', _muRepeat === 'one')
  _muEls.pRepeat.setAttribute('aria-label',
    _muRepeat === 'off' ? '循环：关' : (_muRepeat === 'all' ? '循环：整队' : '循环：单曲'))
}

function muPaintLike() {
  var on = muIsLiked(muCurrentId())
  muToggleClass(_muEls.pLike, 'is-on', on)
  _muEls.pLike.setAttribute('aria-pressed', on ? 'true' : 'false')
  _muEls.pLike.setAttribute('aria-label', on ? '取消喜欢' : '喜欢')
}

// ===== 歌词 =====
// 点封面区翻到歌词面，再点翻回封面。歌词只在翻开时才拉、才更新 DOM
function muToggleLyric() {
  _muLyricOn = !_muLyricOn
  _muEls.art.hidden = _muLyricOn
  _muEls.lyric.hidden = !_muLyricOn
  _muEls.stage.setAttribute('aria-label', _muLyricOn ? '显示封面' : '显示歌词')
  if (!_muLyricOn) return

  muLoadLyric(muCurrent())
  muPaintLyric(true)
}

// 一首只拉一次，「没有歌词」和「拉失败」也缓存 —— 否则每次翻面都重发一遍
function muLoadLyric(s) {
  if (!s) return
  if (_muLyrics[s.id]) { muRenderLyric(s); return }

  if (!s.nid) { _muLyrics[s.id] = { state: 'none', lines: [] }; muRenderLyric(s); return }

  _muLyrics[s.id] = { state: 'load', lines: [] }
  muRenderLyric(s)

  var id = s.id
  muNetLyric(s.nid).then(function(text) {
    var lines = muParseLrc(text)
    _muLyrics[id] = { state: lines.length ? 'ok' : 'none', lines: lines }
  }, function() {
    _muLyrics[id] = { state: 'fail', lines: [] }
  }).then(function() {
    var cur = muCurrent()
    if (!cur || cur.id !== id) return     // 等歌词的这会儿已经换歌了，这批不要落到新歌上
    muRenderLyric(cur)
    muPaintLyric(true)
  })
}

// LRC：一行可以挂多个时间标签（副歌复用同一句），毫秒位有两位也有三位。
// 只留有字的行，作词 / 作曲那几行本身带时间标签，照常当歌词显示
function muParseLrc(text) {
  var out = []
  var raw = typeof text === 'string' ? text.split('\n') : []
  for (var i = 0; i < raw.length; i++) {
    var words = raw[i].replace(/\[[^\]]*\]/g, '').trim()
    if (!words) continue
    var tags = raw[i].match(/\[\d+:\d+(?:[.:]\d+)?\]/g)
    if (!tags) continue
    for (var j = 0; j < tags.length; j++) {
      var m = /\[(\d+):(\d+)(?:[.:](\d+))?\]/.exec(tags[j])
      out.push({ t: Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number('0.' + m[3]) : 0),
                 text: words })
    }
  }
  out.sort(function(a, b) { return a.t - b.t })
  return out
}

function muRenderLyric(s) {
  var got = s ? _muLyrics[s.id] : null
  _muLyricAt = -1

  // 拿不到歌词时整块居中摆一句话，不留空白
  if (!got || got.state !== 'ok') {
    _muEls.lyricList.className = 'mu-lyric-list is-note'
    _muEls.lyricList.textContent = MU_LYRIC_NOTE[got ? got.state : 'load'] || MU_LYRIC_NOTE.none
    return
  }

  var html = ''
  for (var i = 0; i < got.lines.length; i++) {
    html += '<p class="mu-lyric-line">' + escapeHtml(got.lines[i].text) + '</p>'
  }
  _muEls.lyricList.className = 'mu-lyric-list'
  _muEls.lyricList.innerHTML = html
  _muEls.lyric.scrollTop = 0
}

// 高亮跟着 _muPos 走，滚到中间。行号没变就直接返回 ——
// 这个函数每 250ms 被 muPaintProgress() 调一次，不能每次都写 DOM
function muPaintLyric(force) {
  if (!_muLyricOn) return
  var s = muCurrent()
  var got = s ? _muLyrics[s.id] : null
  if (!got || got.state !== 'ok') return

  var at = -1
  for (var i = 0; i < got.lines.length; i++) {
    if (got.lines[i].t > _muPos) break
    at = i
  }
  if (at === _muLyricAt && !force) return
  var last = _muLyricAt
  _muLyricAt = at

  var lines = _muEls.lyricList.children
  for (var j = 0; j < lines.length; j++) muToggleClass(lines[j], 'is-on', j === at)

  // 一行一行推进时平滑滚；拖进度条 / 换歌 / 刚翻开是几十行的跨度，
  // 平滑滚过去要爬好几秒，那几秒里高亮不在屏上，直接跳
  var el = at < 0 ? null : lines[at]
  var far = force || last < 0 || at < 0 || Math.abs(at - last) > 1
  _muEls.lyric.style.scrollBehavior = far ? 'auto' : ''
  _muEls.lyric.scrollTop = el
    ? el.offsetTop - _muEls.lyric.clientHeight / 2 + el.offsetHeight / 2
    : 0
  _muEls.lyric.style.scrollBehavior = ''
}

// ===== 队列弹窗 =====
function muOpenQueueModal() {
  if (!_muQueue.length) return

  _muEls.queueFrom.textContent = 'QUEUE · ' + _muQueue.length
  var html = ''
  for (var i = 0; i < _muQueue.length; i++) {
    var s = muSongById(_muQueue[i])
    if (!s) continue
    html += '<button class="mu-opt' + (i === _muIndex ? ' is-now' : '') + '" type="button"' +
                   ' data-jump="' + i + '">' +
              '<span class="mu-opt-ico">' +
                '<re-icon icon="' + (i === _muIndex ? 'soundwave' : 'music-note2') + '" size="18"></re-icon></span>' +
              '<span class="mu-opt-name">' + escapeHtml(s.name + ' — ' + s.artist) + '</span>' +
              '<span class="mu-opt-side">' + muClock(s.dur) + '</span>' +
            '</button>'
  }
  _muEls.queueList.innerHTML = html
  muShowModal(_muEls.queueModal)

  // 滚到正在播的那一行。按 data-jump 找而不是按 children[_muIndex] 取 ——
  // 队列里认不出的曲目会被跳过，两边的序号对不上
  var cur = _muEls.queueList.querySelector('[data-jump="' + _muIndex + '"]')
  _muEls.queueList.scrollTop = cur ? Math.max(0, cur.offsetTop - 80) : 0
}

// ===== 迷你条 =====
function muShowBar() {
  if (!muCurrent()) return
  // 播放器页开着的时候不摆迷你条：那两块是同一个东西的两种大小
  if (_muPlayerEl.classList.contains('show')) return
  _muBarEl.setAttribute('aria-hidden', 'false')
  void _muBarEl.offsetHeight
  _muBarEl.classList.add('show')
  muPaintBarRoom(true)
}

function muHideBar() {
  _muBarEl.classList.remove('show')
  _muBarEl.setAttribute('aria-hidden', 'true')
}

// 页面底部给迷你条让出的那段：类打在三张平铺页上，条本身是浮的，不占文档流
function muPaintBarRoom(on) {
  for (var i = 0; i < _muPages.length; i++) muToggleClass(_muPages[i], 'is-bar', on)
}

// 底栏只长在主页上，两张二级页没有。条是跨页共用的一块，所以位置得跟着最上面那张页走：
// 主页在最上时抬到底栏之上，二级页压上来时落回屏幕底。漏了这一步的表现是条压住底栏
function muPaintBarLift() {
  var second = _muListEl.classList.contains('show') || _muSearchEl.classList.contains('show')
  muToggleClass(_muBarEl, 'is-nav', !second)
}

// ===== 打开 / 关闭 =====
function muShowPage(el) {
  el.setAttribute('aria-hidden', 'false')
  // 强制同步重排，让关闭态先生效再加 show，否则没有滑入动画。
  // 不要换成 requestAnimationFrame —— 页面不绘制时不触发
  void el.offsetHeight
  el.classList.add('show')
}

function muHidePage(el) {
  el.classList.remove('show')
  el.setAttribute('aria-hidden', 'true')
}

// home.js 的 openApp() 唯一入口
function openMusicPage() {
  muLoad()

  if (!_muEl && !buildMusicApp()) return

  if (_muHomeTimer !== null) {
    clearTimeout(_muHomeTimer)
    _muHomeTimer = null
  }

  // 每次打开都回到干净的初始态。此时页面还在屏幕外，看不到重置过程。
  // 播放状态不重置 —— 退出去再进来，正在听的那首要还在
  muCloseAllModals()
  _muListId = ''
  _muQuery = ''
  _muSearchSeq++
  _muSearchHits = []
  _muEls.searchInput.value = ''
  muRecoInit()
  muSelectPanel('home')                  // 顶栏与底栏也靠它回到首页那一档
  muSelectMeTab('lists')
  muRenderHome()
  muLoadReco()                           // 登录了就换成网易云的每日推荐，慢一拍回来
  muPaintToggles()
  muPaintLike()
  _muEls.homeBody.scrollTop = 0

  // 退出期间歌还在放，再进来这几处要对上当前状态：播放 / 暂停的图标、进度、
  // 迷你条上的曲名。不刷的表现是进来看到一个停着的播放键，歌却在响
  if (muCurrent()) {
    muFillPlayer(muCurrent())
    muPaintPlaying()
    muPaintProgress()
  }

  muShowPage(_muEl)
  muPaintBarLift()
  if (muCurrent()) muShowBar()

  // 滑入结束后藏掉主屏，省掉主屏毛玻璃的持续合成。
  // 用计时器而不是只听 transitionend —— 动画事件可能丢失，不能作为唯一依据
  _muHomeTimer = setTimeout(function() {
    var home = document.getElementById('home-page')
    if (home) home.style.visibility = 'hidden'
    _muHomeTimer = null
  }, MU_SLIDE + 50)
}

// 音乐是唯一一个「返回主屏也不卸」的应用：<audio> 挂在本页的状态上，
// 连页面一起摘掉歌就断了。暂停之后再退出才真的卸（《39》§5.3）
function muHoldPage() {
  return _muPlaying === true
}

function closeMusicPage() {
  if (!_muEl) return

  if (_muHomeTimer !== null) {
    clearTimeout(_muHomeTimer)
    _muHomeTimer = null
  }

  muCloseAllModals()
  muHidePage(_muListEl)                  // 三张压在上面的页跟着一起撤
  muHidePage(_muSearchEl)
  muHidePage(_muPlayerEl)
  muHideBar()

  // 退出音乐不停播放：真手机就是这样，回到主屏、去别的应用，歌都该接着响。
  // 心跳同样不停 —— 内置那两首没有声音，但进度得跟着走，
  // 否则再进来会发现它「卡在退出那一刻」，与有音源的曲目两种表现。
  // 要停就再进来按暂停。这里只停扫码轮询：那是登录流程，跟播放没关系
  muQrStop()

  // 先把主屏恢复出来再滑出，否则滑出过程中背后是空的
  var home = document.getElementById('home-page')
  if (home) home.style.visibility = ''

  muHidePage(_muEl)

  // 回到主屏了，滑出动画播完就把本应用的 DOM 摘掉（《39》§5.3）
  appUnload('music')
}

function muOpenListPage(listId) {
  var p = muListById(listId)
  if (!p) { showToast('这张歌单已经不在了'); return }

  _muListId = listId
  muFillList()
  _muEls.listBody.scrollTop = 0
  muShowPage(_muListEl)
  muPaintBarLift()
}

function muCloseListPage() {
  _muListId = ''
  muHidePage(_muListEl)
  muPaintBarLift()
}

function muOpenSearchPage() {
  _muQuery = ''
  _muSearchSeq++
  _muSearchHits = []
  _muEls.searchInput.value = ''
  muRenderSearch()
  muShowPage(_muSearchEl)
  muPaintBarLift()
  // 等滑入结束再聚焦：滑动过程中拉起键盘会把整页顶得乱跳
  setTimeout(function() {
    if (_muSearchEl.classList.contains('show')) _muEls.searchInput.focus()
  }, MU_SLIDE + 50)
}

function muCloseSearchPage() {
  // 必须先收键盘再藏页：焦点还在输入框里就打 aria-hidden，读屏会把焦点困在一段
  // 已经对辅助技术隐藏的内容里，浏览器为此直接报警
  _muEls.searchInput.blur()
  muHidePage(_muSearchEl)
  muPaintBarLift()
}

function muOpenPlayer() {
  if (!muCurrent()) return
  muHideBar()                            // 迷你条与播放器是同一块，不同时出现
  muShowPage(_muPlayerEl)
  // 上次退出时停在歌词面：重新定位一次高亮，页收起期间进度还在走
  if (_muLyricOn) { muLoadLyric(muCurrent()); muPaintLyric(true) }
}

function muClosePlayer() {
  muHidePage(_muPlayerEl)
  if (muCurrent()) muShowBar()
}
