// ===== 音乐：网络层 =====
// 设计与理由见 PROMPT/25_音乐页.md
// 本文件不碰 DOM，只被 music.js 调用 —— 与 js/mcp/mcp-client.js 同一个分工。
//
// 两个来源，分工是固定的：
//   中转 API（MU_API）  登录、每日推荐、用户歌单。要登录态，是第三方部署的实例
//   meting（MU_METING） 播放地址、搜索、歌词。不要登录态
//
// 登录走「无 cookie」：中转把 cookie 串放在响应体里返回，我们自己存，之后每个请求
// 当普通查询参数带上。页面与中转不同站，普通 cookie 是第三方 cookie，iOS Safari 直接
// 屏蔽 —— 症状是登录那步看着成功，下一个请求又变回未登录，且不报错。

var MU_API = 'https://netease-cloud-music-api-gjmp.vercel.app'
var MU_METING = 'https://meting.mikus.ink/api'

var MU_NET_TIMEOUT = 15000
var MU_RECO_MAX = 15          // /recommend/songs 实测回 30 首，只取前这么多
var MU_SEARCH_MAX = 30
var MU_IMPORT_MAX = 300       // 一张歌单最多导入这么多首，几千首的歌单不整份拉回来
var MU_QR_POLL = 2500         // 轮询扫码状态的间隔
var MU_QR_LIFE = 180000       // 二维码有效期，超了让用户自己刷新

// 扫码状态码，中转原样透传网易云的
var MU_QR_EXPIRED = 800
var MU_QR_WAIT = 801
var MU_QR_SCANNED = 802
var MU_QR_OK = 803

// ===== 工具 =====
// 网易云回的封面大量是 http://，页面是 https，浏览器会当混合内容整张拦掉。
// 实测 p1~p4.music.126.net 走 https 正常，统一改写协议
function muNetHttps(url) {
  var s = typeof url === 'string' ? url.trim() : ''
  if (!s) return ''
  if (s.indexOf('http://') === 0) return 'https://' + s.slice(7)
  if (s.indexOf('https://') === 0) return s
  return ''
}

function muNetQuery(params) {
  var out = []
  for (var k in params) {
    if (!params.hasOwnProperty(k)) continue
    var v = params[k]
    if (v === undefined || v === null || v === '') continue
    out.push(encodeURIComponent(k) + '=' + encodeURIComponent(v))
  }
  return out.length ? '?' + out.join('&') : ''
}

// fetch + 超时 + 解 JSON。超时用 AbortController，没有它就只等 fetch 自己结束。
// asText：歌词接口回的是 text/plain 的 LRC 原文，那一路不走 JSON
function muNetFetch(url, asText) {
  var init = { method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store' }
  var ctrl = null
  var timer = null
  if (typeof AbortController !== 'undefined') {
    ctrl = new AbortController()
    init.signal = ctrl.signal
  }

  return new Promise(function(resolve, reject) {
    timer = setTimeout(function() {
      timer = null
      if (ctrl) ctrl.abort()
      reject(new Error('请求超时'))
    }, MU_NET_TIMEOUT)

    fetch(url, init).then(function(res) {
      if (timer !== null) { clearTimeout(timer); timer = null }
      if (!res.ok) { reject(new Error('接口返回 ' + res.status)); return }
      if (asText) return res.text().then(resolve, function() { reject(new Error('读不出正文')) })
      return res.json().then(resolve, function() { reject(new Error('返回的不是 JSON')) })
    }, function(err) {
      if (timer === null) return                 // 超时已经 reject 过，abort 触发的这次忽略
      clearTimeout(timer); timer = null
      // 浏览器不区分 CORS / DNS / 断网，都是同一个 TypeError，只能给一句能操作的
      reject(new Error('连不上服务器，检查网络后重试'))
    })
  })
}

// 中转的每个请求都带 timestamp：它默认给响应加了 2 分钟缓存，不打散会拿到旧数据。
// cookie 有就带上，那是「无 cookie 登录」的凭据
function muNetApi(path, params, cookie) {
  var q = {}
  for (var k in params) if (params.hasOwnProperty(k)) q[k] = params[k]
  q.timestamp = Date.now()
  if (cookie) q.cookie = cookie
  return muNetFetch(MU_API + path + muNetQuery(q))
}

function muNetMeting(type, id) {
  return muNetFetch(MU_METING + muNetQuery({ server: 'netease', type: type, id: id }))
}

// 播放地址不用先请求：meting 的 url 接口本身就是 302 到真实 mp3，直接喂给 <audio>
function muNetPlayUrl(nid) {
  return MU_METING + muNetQuery({ server: 'netease', type: 'url', id: nid })
}

// 歌词回的是 LRC 原文，解析交给 music.js
function muNetLyric(nid) {
  return muNetFetch(MU_METING + muNetQuery({ server: 'netease', type: 'lrc', id: nid }), true)
}

// ===== 曲目归一化 =====
// 网易云曲目的本地 id 一律是 'n' + 网易云 id，与内置的 s01 / s02 分得开
function muNetSong(raw) {
  if (!raw || typeof raw !== 'object') return null
  var nid = raw.id
  if (typeof nid !== 'number' || !isFinite(nid)) return null

  var ar = raw.ar || raw.artists || []
  var names = []
  for (var i = 0; i < ar.length; i++) {
    if (ar[i] && typeof ar[i].name === 'string' && ar[i].name) names.push(ar[i].name)
  }
  var al = raw.al || raw.album || {}

  return {
    id: 'n' + nid,
    nid: String(nid),
    name: typeof raw.name === 'string' && raw.name ? raw.name : '未命名',
    artist: names.length ? names.join(' / ') : '未知歌手',
    album: typeof al.name === 'string' ? al.name : '',
    dur: Math.round((typeof raw.dt === 'number' ? raw.dt : 0) / 1000),
    pic: muNetHttps(al.picUrl)
  }
}

// meting 的搜索 / 歌单返回里没有 id 字段，也没有时长：
// id 只能从 url 上抠出来，时长等 <audio> 报 loadedmetadata 才知道
function muNetMetingSong(raw) {
  if (!raw || typeof raw !== 'object') return null
  var m = /[?&]id=(\d+)/.exec(typeof raw.url === 'string' ? raw.url : '')
  if (!m) return null
  return {
    id: 'n' + m[1],
    nid: m[1],
    name: typeof raw.title === 'string' && raw.title ? raw.title : '未命名',
    artist: typeof raw.author === 'string' && raw.author ? raw.author : '未知歌手',
    album: '',
    dur: 0,
    pic: muNetHttps(raw.pic)
  }
}

function muNetSongs(list, max) {
  var out = []
  if (Object.prototype.toString.call(list) !== '[object Array]') return out
  for (var i = 0; i < list.length && out.length < max; i++) {
    var s = muNetSong(list[i])
    if (s) out.push(s)
  }
  return out
}

// ===== 扫码登录 =====
function muNetQrKey() {
  return muNetApi('/login/qr/key', {}, '').then(function(r) {
    var key = r && r.data && r.data.unikey
    if (!key) throw new Error('拿不到二维码，稍后再试')
    return key
  })
}

// qrimg=true 让中转直接回 base64 图，省掉前端再引一个二维码库
function muNetQrCreate(key) {
  return muNetApi('/login/qr/create', { key: key, qrimg: true }, '').then(function(r) {
    var img = r && r.data && r.data.qrimg
    if (!img) throw new Error('二维码生成失败')
    return img
  })
}

// 803 才有真正的登录 cookie；其余状态回的 cookie 只是匿名标识，不能存
function muNetQrCheck(key) {
  return muNetApi('/login/qr/check', { key: key, noCookie: true }, '').then(function(r) {
    return {
      code: r && typeof r.code === 'number' ? r.code : 0,
      message: r && typeof r.message === 'string' ? r.message : '',
      cookie: r && r.code === MU_QR_OK && typeof r.cookie === 'string' ? r.cookie : ''
    }
  })
}

function muNetAccount(cookie) {
  return muNetApi('/user/account', {}, cookie).then(function(r) {
    var p = r && r.profile
    if (!p || typeof p.userId !== 'number') throw new Error('登录态已失效，请重新扫码')
    return {
      uid: String(p.userId),
      nick: typeof p.nickname === 'string' ? p.nickname : '',
      avatar: muNetHttps(p.avatarUrl)
    }
  })
}

// ===== 数据 =====
function muNetReco(cookie) {
  return muNetApi('/recommend/songs', {}, cookie).then(function(r) {
    var list = r && r.data && r.data.dailySongs
    var songs = muNetSongs(list, MU_RECO_MAX)
    if (!songs.length) throw new Error('没拿到推荐，稍后再试')
    return songs
  })
}

// 用户歌单。返回的第一张通常是「我喜欢的音乐」，一并给出去，由调用方决定要不要
function muNetUserLists(cookie, uid) {
  return muNetApi('/user/playlist', { uid: uid, limit: 100 }, cookie).then(function(r) {
    var raw = r && r.playlist
    var out = []
    if (Object.prototype.toString.call(raw) !== '[object Array]') return out
    for (var i = 0; i < raw.length; i++) {
      var p = raw[i]
      if (!p || typeof p.id !== 'number') continue
      out.push({
        id: String(p.id),
        name: typeof p.name === 'string' && p.name ? p.name : '未命名歌单',
        count: typeof p.trackCount === 'number' ? p.trackCount : 0,
        pic: muNetHttps(p.coverImgUrl)
      })
    }
    return out
  })
}

function muNetListTracks(cookie, listId) {
  return muNetApi('/playlist/track/all', { id: listId, limit: MU_IMPORT_MAX }, cookie)
    .then(function(r) {
      return muNetSongs(r && r.songs, MU_IMPORT_MAX)
    })
}

// 搜索走 meting，不要登录态 —— 所以没登录也能搜
function muNetSearch(q) {
  return muNetMeting('search', q).then(function(r) {
    var out = []
    if (Object.prototype.toString.call(r) !== '[object Array]') return out
    for (var i = 0; i < r.length && out.length < MU_SEARCH_MAX; i++) {
      var s = muNetMetingSong(r[i])
      if (s) out.push(s)
    }
    return out
  })
}
