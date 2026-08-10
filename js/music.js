// ===== 音乐 =====
// 设计与理由见 PROMPT/25_音乐页.md
// 四张页面（主页 / 歌单详情 / 搜索 / 播放器）+ 一条迷你播放条 + 一层弹窗，
// 首次打开时一次全建出来，之后常驻 DOM 复用，关闭时不 remove()。
//
// 依赖：store.js（歌单 / 喜欢 / 最近播放三份存储）、home.js（escapeHtml / showToast）。
// 因此本文件必须排在这两个之后加载。反过来 home.js 的 openApp() 会调本文件的
// openMusicPage()，那是点击期才发生的调用，解析期不依赖。
//
// 曲库是写死的常量，没有音频文件：播放由一个 250ms 的心跳推进进度，
// 到时长就自动切下一首。这是有意的 —— 详见设计文档《为什么是模拟播放》。

var MU_KEY_LISTS = 'music.playlists'
var MU_KEY_LIKES = 'music.likes'
var MU_KEY_RECENT = 'music.recent'

var MU_SLIDE = 300            // 与 css/music.css 里页面滑入的 0.3s 对齐
var MU_TICK = 250             // 播放心跳，与 .mu-bar-prog 的 width 过渡同步
var MU_RECENT_MAX = 12
var MU_NAME_MAX = 24
var MU_DESC_MAX = 40
var MU_PREV_BACK = 3          // 上一首：播过这么多秒之后先退回本曲开头

var MU_LIKED_ID = 'liked'     // 「我喜欢」是虚拟歌单，存在 MU_KEY_LIKES 里，不进歌单表
var MU_LIKED_NAME = '我喜欢'

var MU_SEARCH_NOTE = '在线曲库还没有接入，这里搜的是本机曲库'
var MU_PLAY_NOTE = '本机曲库是示例数据，播放进度为模拟'

// ===== 曲库 =====
// 全部为虚构曲目，不指向任何真实作品。dur 是秒
var MU_SONGS = [
  { id: 's01', name: '晚风收音机', artist: '梧桐街', album: '夜航班', dur: 214 },
  { id: 's02', name: '楼下便利店', artist: '梧桐街', album: '夜航班', dur: 242 }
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
var _muSeeking = false        // 拖进度条期间心跳不许回写滑块

// ===== 页面状态 =====
var _muListId = ''            // 歌单详情页正对着的那个
var _muSongId = ''            // 单曲弹窗正对着的那首
var _muNameMode = ''          // new | rename，两用同一张弹窗
var _muNameForSong = false    // 这次新建是从「加入歌单」那条路来的，建完要顺手把歌放进去
var _muQuery = ''
var _muHomeTimer = null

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

// ===== 读写 =====
function muLoad() {
  if (_muLists === null) _muLists = muNormalizeLists(storeGet(MU_KEY_LISTS, null))
  if (_muLikes === null) _muLikes = muNormalizeIds(storeGet(MU_KEY_LIKES, null))
  if (_muRecent === null) _muRecent = muNormalizeIds(storeGet(MU_KEY_RECENT, null))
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

function muSongById(id) {
  for (var i = 0; i < MU_SONGS.length; i++) {
    if (MU_SONGS[i].id === id) return MU_SONGS[i]
  }
  return null
}

// 「我喜欢」在这里被拼成一个和用户歌单同形的对象，页面上下游都不用再判它是不是虚拟的。
// fixed 的歌单不能改名、不能删
function muListById(id) {
  if (id === MU_LIKED_ID) {
    return { id: MU_LIKED_ID, name: MU_LIKED_NAME, desc: '', songs: _muLikes || [], at: 0, fixed: true }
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
// 封面是纯色底 + 一枚图标。图标不按 id 派生：曲目一律 MU_ICON_SONG，
// 歌单走 muListIcon()。inner 用来叠「正在播放」的均衡器
function muCoverHtml(sizeCls, iconSize, inner, icon) {
  return '<span class="mu-cover ' + sizeCls + '">' +
           '<re-icon icon="' + (icon || MU_ICON_SONG) + '" size="' + iconSize + '"></re-icon>' +
           (inner || '') +
         '</span>'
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
  if (!p.songs.length) return '还没有歌曲'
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
    muPickModalHtml() +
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
    recentSec: _muEl.querySelector('[data-sec="recent"]'),
    rail: _muEl.querySelector('.mu-rail'),
    lists: _muEl.querySelector('[data-box="lists"]'),
    songs: _muEl.querySelector('[data-box="songs"]'),

    listBody: _muListEl.querySelector('.mu-body'),
    listHero: _muListEl.querySelector('[data-box="hero"]'),
    listSongs: _muListEl.querySelector('[data-box="list-songs"]'),
    listEmpty: _muListEl.querySelector('.mu-empty'),

    searchInput: _muSearchEl.querySelector('.mu-search-box input'),
    searchClear: _muSearchEl.querySelector('.mu-search-clear'),
    searchResult: _muSearchEl.querySelector('[data-box="result"]'),
    searchEmpty: _muSearchEl.querySelector('.mu-empty'),

    art: _muPlayerEl.querySelector('.mu-player-art'),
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
    pickModal: _muLayerEl.querySelector('.mu-pick-modal'),
    pickInput: _muLayerEl.querySelector('.mu-pick-modal input'),
    pickList: _muLayerEl.querySelector('.mu-pick-modal .mu-modal-list'),
    pickTip: _muLayerEl.querySelector('.mu-pick-modal .mu-modal-tip'),
    queueModal: _muLayerEl.querySelector('.mu-queue-modal'),
    queueList: _muLayerEl.querySelector('.mu-queue-modal .mu-modal-list'),
    queueFrom: _muLayerEl.querySelector('.mu-queue-modal .api-modal-eyebrow')
  }
}

// ===== 页面骨架 =====
// roundInner 收的是图标标签本身而不是图标名：右上那颗圆钮里搜索是空心、
// 更多是实心，字重不一样，传名字就得再加一个参数专门管它
function muHeaderHtml(title, eyebrow, roundInner, roundAct, roundLabel) {
  var round = roundInner
    ? '<button class="mu-round" type="button" data-act="' + roundAct + '"' +
             ' aria-label="' + escapeHtml(roundLabel) + '">' +
        roundInner +
      '</button>'
    : ''
  return '<div class="mu-header">' +
           '<div class="api-header">' +
             '<button class="api-back" type="button" aria-label="返回">' +
               '<re-icon icon="chevron-left" size="20"></re-icon>' +
             '</button>' +
             '<div class="api-heading">' +
               '<h1 class="api-title">' + escapeHtml(title) + '</h1>' +
               '<div class="api-subtitle">' + eyebrow + '</div>' +
             '</div>' +
             round +
           '</div>' +
         '</div>'
}

function muHomeHtml() {
  return muHeaderHtml('音乐', 'MUSIC', '<re-icon icon="search" size="18"></re-icon>', 'go-search', '搜索') +
         '<div class="mu-body scroll-area">' +
           '<section data-sec="recent" hidden aria-label="最近播放">' +
             '<div class="api-section-label">Recently Played</div>' +
             '<div class="mu-rail"></div>' +
           '</section>' +

           '<div class="mu-sec">' +
             '<div class="api-section-label">Playlists</div>' +
             '<button class="mu-sec-btn" type="button" data-act="list-new" aria-label="新建歌单">' +
               '<re-icon icon="plus" size="16"></re-icon>' +
             '</button>' +
           '</div>' +
           '<div class="mu-rows" data-box="lists"></div>' +

           '<div class="api-section-label">All Tracks</div>' +
           '<div class="mu-rows" data-box="songs"></div>' +

           '<div class="mu-note">' + escapeHtml(MU_PLAY_NOTE) + '</div>' +
         '</div>'
}

function muListPageHtml() {
  // 标题、头块与曲目都由 muFillList() 现填：歌单是用户建的，写不死在结构里
  return muHeaderHtml('歌单', 'PLAYLIST', muMoreHtml(18), 'list-menu', '歌单操作') +
         '<div class="mu-body scroll-area">' +
           '<div data-box="hero"></div>' +
           '<div class="api-section-label">Tracks</div>' +
           '<div class="mu-rows" data-box="list-songs"></div>' +
           '<div class="mu-empty" hidden></div>' +
         '</div>'
}

function muSearchPageHtml() {
  return muHeaderHtml('搜索', 'SEARCH', '', '', '') +      // 搜索页右上不放圆钮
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
           '<div class="mu-player-art"></div>' +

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
  return muCoverHtml('is-xs', 18, muNowMarkHtml(song.id))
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

function muPickModalHtml() {
  return '<div class="api-modal mu-pick-modal" hidden>' +
           '<div class="api-modal-scrim" data-act="pick-close"></div>' +
           '<div class="api-modal-card" role="dialog" aria-modal="true" aria-label="从曲库添加">' +
             muModalHeadHtml('FROM LIBRARY', '从曲库添加', 'pick-close') +
             '<div class="api-modal-search">' +
               '<re-icon icon="search" size="14"></re-icon>' +
               '<input type="search" placeholder="筛选曲库" aria-label="筛选曲库"' +
                     ' autocomplete="off" autocorrect="off" autocapitalize="off"' +
                     ' spellcheck="false" enterkeyhint="search">' +
             '</div>' +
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

  // 曲库条数是两位数，搜索不加防抖 —— 防抖只会凭空增加输入延迟
  _muEls.searchInput.addEventListener('input', function() {
    _muQuery = this.value
    muRenderSearch()
  })
  _muEls.pickInput.addEventListener('input', muRenderPick)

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
}

function muOnKeydown(e) {
  if (e.key !== 'Enter' && e.key !== ' ') return
  var row = e.target.closest('[data-musong][role="button"]')
  if (!row) return
  e.preventDefault()                      // 空格默认是滚动一屏
  muPlaySongFrom(row.getAttribute('data-musong'), row.getAttribute('data-scope'))
}

function muOnClick(e) {
  var act = e.target.closest('[data-act]')
  if (act) { muHandleAction(act.getAttribute('data-act')); return }

  var more = e.target.closest('[data-more]')
  if (more) { muOpenSongModal(more.getAttribute('data-more')); return }

  var song = e.target.closest('[data-musong]')
  if (song) { muPlaySongFrom(song.getAttribute('data-musong'), song.getAttribute('data-scope')); return }

  var list = e.target.closest('[data-mulist]')
  if (list) { muOpenListPage(list.getAttribute('data-mulist')); return }

  var pick = e.target.closest('[data-pick]')
  if (pick) { muAddToList(_muListId, pick.getAttribute('data-pick'), true); return }

  var into = e.target.closest('[data-into]')
  if (into) { muAddToList(into.getAttribute('data-into'), _muSongId, false); return }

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
  if (act === 'queue') { muOpenQueueModal(); return }
  if (act === 'queue-close') { muHideModal(_muEls.queueModal); return }

  if (act === 'play-all') { muPlayList(_muListId, false); return }
  if (act === 'play-shuffle') { muPlayList(_muListId, true); return }

  if (act === 'list-new') { muOpenNameModal('new', false); return }
  if (act === 'list-menu') { muOpenListMenu(); return }
  if (act === 'list-rename') { muOpenNameModal('rename', false); return }
  if (act === 'list-del') { muOpenDelModal(); return }
  if (act === 'list-pick') { muOpenPickModal(); return }

  if (act === 'song-menu') { muOpenSongModal(muCurrentId()); return }
  if (act === 'song-close') { muHideModal(_muEls.songModal); return }
  if (act === 'song-play') { muPlaySongFrom(_muSongId, 'all'); muHideModal(_muEls.songModal); return }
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

  if (act === 'pick-close') { muHideModal(_muEls.pickModal); return }
}

// ===== 主页渲染 =====
function muRenderHome() {
  muRenderRecent()
  muRenderLists()
  muRenderSongs()
}

function muRenderRecent() {
  var ids = _muRecent || []
  var html = ''
  for (var i = 0; i < ids.length; i++) {
    var s = muSongById(ids[i])
    if (!s) continue
    html += '<button class="mu-rail-item" type="button" data-musong="' + s.id + '" data-scope="recent">' +
              muCoverHtml('is-rail', 30, muNowMarkHtml(s.id)) +
              '<span class="mu-rail-name">' + escapeHtml(s.name) + '</span>' +
              '<span class="mu-rail-sub">' + escapeHtml(s.artist) + '</span>' +
            '</button>'
  }
  _muEls.rail.innerHTML = html
  // 一首都没听过时整节收掉：留一个空轨道只是在说「这里以后会有东西」
  _muEls.recentSec.hidden = !html
}

function muRenderLists() {
  var lists = muAllLists()
  var html = ''
  for (var i = 0; i < lists.length; i++) {
    var p = lists[i]
    html += '<button class="mu-row" type="button" data-mulist="' + escapeHtml(p.id) + '">' +
              muCoverHtml('is-sm', 22, '', muListIcon(p)) +
              '<span class="mu-row-main">' +
                '<span class="mu-row-name">' + escapeHtml(p.name) + '</span>' +
                '<span class="mu-row-sub">' + escapeHtml(muListSub(p)) + '</span>' +
              '</span>' +
              '<span class="mu-row-more" aria-hidden="true"><re-icon icon="angle-right" size="16"></re-icon></span>' +
            '</button>'
  }
  _muEls.lists.innerHTML = html
}

function muRenderSongs() {
  _muEls.songs.innerHTML = muSongRowsHtml(MU_SONGS, 'all')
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
              muCoverHtml('is-sm', 22, muNowMarkHtml(s.id)) +
              '<span class="mu-row-main">' +
                '<span class="mu-row-name">' + escapeHtml(s.name) + '</span>' +
                '<span class="mu-row-sub">' + escapeHtml(s.artist + ' · ' + s.album) + '</span>' +
              '</span>' +
              '<span class="mu-row-time">' + muClock(s.dur) + '</span>' +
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
      muCoverHtml('is-md', 34, '', muListIcon(p)) +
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
      '这张歌单还是空的\n' +
      '<button class="mu-act mu-empty-act" type="button" data-act="list-pick">' +
        '<re-icon icon="plus" size="16"></re-icon>从曲库添加' +
      '</button>'
  }
}

// ===== 搜索页 =====
function muClearSearch() {
  _muQuery = ''
  _muEls.searchInput.value = ''
  muRenderSearch()
  _muEls.searchInput.focus()
}

function muSearchMatch(hay, q) {
  return hay.toLowerCase().indexOf(q) !== -1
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

  var songs = []
  for (var i = 0; i < MU_SONGS.length; i++) {
    var s = MU_SONGS[i]
    if (muSearchMatch(s.name + ' ' + s.artist + ' ' + s.album, q)) songs.push(s)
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
                muCoverHtml('is-sm', 22, '', muListIcon(p)) +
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
  _muEls.searchEmpty.textContent = html ? '' : '本机曲库里没有「' + _muQuery.trim() + '」\n换个词，或者等在线曲库接进来'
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
  muHideModal(_muEls.pickModal)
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

function muFillSongModal() {
  var s = muSongById(_muSongId)
  if (!s) return

  _muEls.songModalHead.innerHTML =
    muCoverHtml('is-sm', 22) +
    '<div class="mu-modal-song-text">' +
      '<div class="mu-modal-song-name">' + escapeHtml(s.name) + '</div>' +
      '<div class="mu-modal-song-sub">' + escapeHtml(s.artist + ' · ' + s.album) + '</div>' +
    '</div>'

  var liked = muIsLiked(s.id)
  var html =
    muOptHtml('play', 'song-play', '播放这首', '', true) +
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
      next.push({ id: cur.id, name: name, desc: desc, songs: cur.songs, at: cur.at })
    }
    if (!muSaveLists(next)) return
    muHideModal(_muEls.nameModal)
    muFillList()
    muRenderLists()
    showToast('已重命名')
    return
  }

  _muSeq++
  var fresh = { id: 'p' + Date.now() + '-' + _muSeq, name: name, desc: desc, songs: [], at: Date.now() }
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
  _muEls.songModalHead.innerHTML =
    muCoverHtml('is-sm', 22, '', muListIcon(p)) +
    '<div class="mu-modal-song-text">' +
      '<div class="mu-modal-song-name">' + escapeHtml(p.name) + '</div>' +
      '<div class="mu-modal-song-sub">' + escapeHtml(muListSub(p)) + '</div>' +
    '</div>'

  var html = muOptHtml('plus', 'list-pick', '从曲库添加', '')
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

// 从曲库挑歌加进当前歌单：点一行就加一首，行当场变成「已加入」，不用关了再开
function muOpenPickModal() {
  if (!_muListId) return
  muHideModal(_muEls.songModal)
  _muEls.pickInput.value = ''
  muRenderPick()
  muShowModal(_muEls.pickModal)
}

function muRenderPick() {
  var p = muListById(_muListId)
  if (!p) return

  var q = _muEls.pickInput.value.trim().toLowerCase()
  var html = ''
  var found = 0
  for (var i = 0; i < MU_SONGS.length; i++) {
    var s = MU_SONGS[i]
    if (q && !muSearchMatch(s.name + ' ' + s.artist + ' ' + s.album, q)) continue
    found++
    var has = muListHasSong(p, s.id)
    html += '<button class="mu-opt' + (has ? ' is-idle' : '') + '" type="button"' +
                   ' data-pick="' + s.id + '">' +
              '<span class="mu-opt-ico"><re-icon icon="music-note" size="18"></re-icon></span>' +
              '<span class="mu-opt-name">' + escapeHtml(s.name + ' — ' + s.artist) + '</span>' +
              '<span class="mu-opt-side">' + (has ? '已加入' : muClock(s.dur)) + '</span>' +
            '</button>'
  }

  _muEls.pickList.innerHTML = html
  _muEls.pickTip.textContent = found ? '' : '曲库里没有匹配的歌'
  _muEls.pickTip.hidden = !!found
}

// stay 为真时弹窗留着不关：那是「从曲库添加」，用户通常要连着加好几首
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
      next.push({ id: p.id, name: p.name, desc: p.desc, songs: p.songs.concat([songId]), at: p.at })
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
    next.push({ id: p.id, name: p.name, desc: p.desc, songs: kept, at: p.at })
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
  if (_muEls.pickModal.hidden === false) muRenderPick()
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

// 点一行歌就播：scope 决定这一队装的是什么 —— 从曲库点是整个曲库，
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
    if (scope === 'all') {
      for (var i = 0; i < MU_SONGS.length; i++) ids.push(MU_SONGS[i].id)
      from = '全部曲目'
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
  muTickStart()
  muOnTrackChange()
}

function muToggle() {
  if (!muCurrent()) return
  _muPlaying = !_muPlaying
  if (_muPlaying) muTickStart()
  else muTickStop()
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
  muTickStop()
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
  _muPos = Math.max(0, Math.min(sec, s.dur - 1))
  _muLastTs = Date.now()                 // 拖动期间攒下的那段时间不能算进播放
  muPaintProgress()
}

function muJumpQueue(index) {
  if (index < 0 || index >= _muQueue.length) return
  _muIndex = index
  _muPos = 0
  _muPlaying = true
  muTickStart()
  muHideModal(_muEls.queueModal)
  muOnTrackChange()
}

// ===== 心跳 =====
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

  muPushRecent(s.id)
  muFillPlayer(s)
  muPaintPlaying()
  muPaintProgress()
  muPaintLike()
  muShowBar()

  // 「正在播放」的标记散在三张页面的行里，换歌要整片重排一次。
  // 只有换歌才走这里，心跳每 250ms 那一次不碰列表
  muRenderRecent()
  muRenderSongs()
  if (_muListId) muFillList()
  if (_muQuery.trim()) muRenderSearch()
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
  _muEls.art.innerHTML = muCoverHtml('is-lg', 64)
  _muEls.pName.textContent = s.name
  _muEls.pSub.textContent = s.artist + ' · ' + s.album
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
                '<re-icon icon="' + (i === _muIndex ? 'soundwave' : 'music-note') + '" size="18"></re-icon></span>' +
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
  _muEls.searchInput.value = ''
  muRenderHome()
  muPaintToggles()
  muPaintLike()
  _muEls.homeBody.scrollTop = 0

  muShowPage(_muEl)
  if (muCurrent()) muShowBar()

  // 滑入结束后藏掉主屏，省掉主屏毛玻璃的持续合成。
  // 用计时器而不是只听 transitionend —— 动画事件可能丢失，不能作为唯一依据
  _muHomeTimer = setTimeout(function() {
    var home = document.getElementById('home-page')
    if (home) home.style.visibility = 'hidden'
    _muHomeTimer = null
  }, MU_SLIDE + 50)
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

  // 心跳只在音乐应用开着时跑：退出去还留一个 250ms 的定时器没有意义
  muTickStop()
  _muPlaying = false
  muPaintPlaying()

  // 先把主屏恢复出来再滑出，否则滑出过程中背后是空的
  var home = document.getElementById('home-page')
  if (home) home.style.visibility = ''

  muHidePage(_muEl)
}

function muOpenListPage(listId) {
  var p = muListById(listId)
  if (!p) { showToast('这张歌单已经不在了'); return }

  _muListId = listId
  muFillList()
  _muEls.listBody.scrollTop = 0
  muShowPage(_muListEl)
}

function muCloseListPage() {
  _muListId = ''
  muHidePage(_muListEl)
}

function muOpenSearchPage() {
  _muQuery = ''
  _muEls.searchInput.value = ''
  muRenderSearch()
  muShowPage(_muSearchEl)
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
}

function muOpenPlayer() {
  if (!muCurrent()) return
  muHideBar()                            // 迷你条与播放器是同一块，不同时出现
  muShowPage(_muPlayerEl)
}

function muClosePlayer() {
  muHidePage(_muPlayerEl)
  if (muCurrent()) muShowBar()
}
