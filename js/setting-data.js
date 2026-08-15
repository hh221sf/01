// ===== 数据存储页 =====
// 设计与理由见 PROMPT/35_数据存储页.md
// 首次进入才创建，之后常驻 DOM 复用。开在设置页之上，不碰主屏 visibility。
//
// 已接通：数据概览、浏览器储存、导出 / 导入、清理模块、清理孤儿图片、清空所有数据。
// 还没接：图片压缩（§6）、GitHub 同步（§7）。
//
// 依赖：store.js（storeKeys / storeGet / storeBlobBatch / storePurge / storeWipe / storeFlush）、
//       asset-store.js（ASSET_PREFIX）、home.js（escapeHtml / showToast）、
//       setting-data-io.js（导出与导入）、setting-api.css 的页壳与弹窗。
//       因此本文件必须排在 store.js 与 asset-store.js 之后加载。

// ===== 模块表：这一页的唯一真相 =====
// kv 写全键名（精确匹配），blob 写前缀。以后**新增任何一个 kv 键或 blob 前缀，
// 必须同一次改动里补进这张表** —— 漏了不会报错，只会让那份数据从统计、导出、清理里一起消失。
// 兜底有 dsScan() 的对账：没被认领的键会进「未归类」并 console.warn，别指望它替你记。
var DS_MODULES = [
  // 消息正文现在一条会话一个 doc（《39》§8.3），kv 里只剩很小的索引与迁移标记
  { id: 'chat', label: '聊天', kv: [
    'chat.account', 'chat.contacts', 'chat.msg.index', 'chat.msg.v', 'chat.favorites',
    'chat.ai.jobs', 'chat.face.skin', 'chat.wall.skin', 'chat.bubble.skin',
    'chat.voice.cast'
  ], blob: [], doc: ['chat.msg.'] },

  { id: 'role', label: '角色与设定', kv: [
    'profile.characters', 'world.books', 'world.categories', 'preset.list', 'preset.active'
  ], blob: [] },

  { id: 'config', label: '设置与接口', kv: [
    'api.config', 'api.presets', 'api.quota', 'voice.config', 'image.config',
    'font.config', 'theme.config', 'mcp.servers', 'mcp.oauth.clients'
  ], blob: ['font.'] },

  { id: 'desktop', label: '桌面与美化', kv: [
    'home.layout', 'home.widgets', 'home.dock', 'beauty.icons', 'beauty.wallpaper'
  ], blob: ['beauty.'] },

  { id: 'music', label: '音乐', kv: [
    'music.tracks', 'music.playlists', 'music.likes',
    'music.recent', 'music.profile', 'music.session'
  ], blob: [] },

  // 图片资产单独成一条：它是全应用最大的一块，并进「聊天」会让概览变成一根全是聊天的条
  { id: 'assets', label: '图片资产', kv: [], blob: ['img.'] }
]

// kv 键 → 从它的值里取出全部 assetId。
// 全项目只有两处 assetPut()（chat-room.js 的照片消息、chat-set-wall.js 的聊天背景），
// 所以这张表就是完整的。**新增 assetPut() 调用点必须同一次改动里补进来** ——
// 漏登记的后果是：部分导出丢图，以及清理时把还在用的图当孤儿删掉。
// 不用「id 长得像 i<时间戳>-<序号> 就当资产」这种模式匹配 —— 猜错一次就是删掉用户的照片
var DS_ASSET_REFS = {
  // { 会话id: { img, opa, dim, blur } }
  'chat.wall.skin': function(v, out) {
    if (!v || typeof v !== 'object') return
    for (var cid in v) {
      if (!Object.prototype.hasOwnProperty.call(v, cid)) continue
      var s = v[cid]
      if (s && typeof s.img === 'string' && s.img) out[s.img] = true
    }
  }
}

// doc 键 → assetId。**这张表漏了就会把还在用的照片当孤儿删掉**，
// 与上面那张 kv 表同等重要。目前只有一条：一条会话的消息数组，照片消息的 src 就是 assetId
var DS_DOC_ASSET_REFS = [
  { prefix: 'chat.msg.', take: function(v, out) {
    if (Object.prototype.toString.call(v) !== '[object Array]') return
    for (var i = 0; i < v.length; i++) {
      var m = v[i]
      if (m && m.kind === 'photo' && typeof m.src === 'string' && m.src) out[m.src] = true
    }
  } }
]

// 「聊天记录里的照片」认的就是这个前缀。dsScan 里那一组按钮靠它把范围收在聊天上
var DS_CHAT_DOC_PREFIX = 'chat.msg.'

var DS_OTHER = { id: 'other', label: '未归类' }

var DS_BAR_MIN = 1.5             // 堆叠条里一段的最小宽度(%)：再小就细得看不见，不如按这个显示
var DS_TONES = 7                 // 灰阶档数，必须与 css/setting-data.css 的 --ds-c0..6 一致
var DS_BATCH = 60                // blob 一批走多少条，见 dsWalkBlobs
var DS_PHOTO_OLD_MS = 7 * 24 * 60 * 60 * 1000   // 「7 天前的图片」这个 7 天
var DS_UNITS = ['B', 'KB', 'MB', 'GB']

var _dsEl = null                 // 页面根节点，建好后一直留在 DOM 里
var _dsScrollEl = null
var _dsOverviewEl = null
var _dsBrowserEl = null
var _dsMaintEl = null
var _dsProgEl = null
var _dsFileEl = null

var _dsSeq = 0                   // 统计序号：blob 遍历和配额查询都是异步的，晚到的一律判废
var _dsJob = 0                   // 导出 / 导入 / 清理的序号，同理
var _dsBusy = ''                 // 非空表示正在忙，期间不接新活
var _dsExpSel = null             // 导出勾选 { 模块id: true }
var _dsClrSel = null             // 清理勾选
// 上一次统计扫出来的可清理项，维护区三颗按钮各认一份
var _dsMaint = { orphans: [], photos: [], photosOld: [] }
var _dsAskActs = []              // 当前弹窗的按钮回调

// ===== 字节 =====
function dsBytes(n) {
  if (!isFinite(n) || n <= 0) return '0 B'
  var v = n
  var i = 0
  while (v >= 1024 && i < DS_UNITS.length - 1) {
    v /= 1024
    i++
  }
  // 个位数才给一位小数：'1.2 MB' 有用，'128.4 MB' 只是噪音
  return (v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)) + ' ' + DS_UNITS[i]
}

function dsTextBytes(s) {
  if (typeof s !== 'string') return 0
  // Blob 是量 UTF-8 字节数最省事的办法；.length 数的是 UTF-16 码元，中文会少算一半
  try {
    return new Blob([s]).size
  } catch (e) {
    return s.length
  }
}

function dsJsonBytes(v) {
  var s
  try {
    s = JSON.stringify(v)
  } catch (e) {
    return 0
  }
  return typeof s === 'string' ? dsTextBytes(s) : 0
}

// Data URL 要按 base64 反推真实字节数：直接量字符串会多出 1/3，
// 用户会看到一个比实际大三分之一的数
function dsDataUrlBytes(s) {
  if (typeof s !== 'string') return 0
  var comma = s.indexOf(',')
  if (comma < 0) return dsTextBytes(s)
  // data:image/svg+xml,<svg…> 这种没有 base64，原样按文本算
  if (s.slice(0, comma).indexOf('base64') < 0) return dsTextBytes(s)

  var n = s.length - comma - 1
  var pad = 0
  if (s.charAt(s.length - 1) === '=') pad++
  if (s.charAt(s.length - 2) === '=') pad++
  return Math.max(0, Math.floor(n * 3 / 4) - pad)
}

// blob 仓库里的值只有三种形状，多一种都要在这里加分支：
//   img.*      { data: Data URL, w, h, at }
//   beauty.*   Data URL 字符串
//   font.*     { buf: ArrayBuffer, mime }
//
// 注意这里按**解码后**的字节算，而 kv 里的头像（也是 Data URL）走 dsJsonBytes()，
// 按 base64 的字符串长度算，同一张图两种量法差 1/3。这不是 bug：
// 口径是「导出后有多大」—— 两边在备份文件里占的就是各自这个数
function dsBlobBytes(v) {
  if (v === null || typeof v !== 'object') return dsDataUrlBytes(v)
  if (typeof v.data === 'string') return dsDataUrlBytes(v.data)
  if (v.buf && typeof v.buf.byteLength === 'number') return v.buf.byteLength
  return dsJsonBytes(v)
}

// ===== 归属 =====
function dsLabelOf(id) {
  for (var i = 0; i < DS_MODULES.length; i++) {
    if (DS_MODULES[i].id === id) return DS_MODULES[i].label
  }
  return DS_OTHER.label
}

function dsKvOwner(key) {
  for (var i = 0; i < DS_MODULES.length; i++) {
    var kv = DS_MODULES[i].kv
    for (var j = 0; j < kv.length; j++) {
      if (kv[j] === key) return DS_MODULES[i].id
    }
  }
  return DS_OTHER.id
}

function dsBlobOwner(key) {
  for (var i = 0; i < DS_MODULES.length; i++) {
    var pre = DS_MODULES[i].blob
    for (var j = 0; j < pre.length; j++) {
      if (key.indexOf(pre[j]) === 0) return DS_MODULES[i].id
    }
  }
  return DS_OTHER.id
}

function dsDocOwner(key) {
  for (var i = 0; i < DS_MODULES.length; i++) {
    var pre = DS_MODULES[i].doc
    if (!pre) continue
    for (var j = 0; j < pre.length; j++) {
      if (key.indexOf(pre[j]) === 0) return DS_MODULES[i].id
    }
  }
  return DS_OTHER.id
}

// 从这些 kv 键里收集全部被引用的 assetId
function dsCollectRefs(keys) {
  var out = {}
  for (var i = 0; i < keys.length; i++) {
    if (!Object.prototype.hasOwnProperty.call(DS_ASSET_REFS, keys[i])) continue
    DS_ASSET_REFS[keys[i]](storeGet(keys[i], null), out)
  }
  return out
}

// 这个 doc 键该用哪个提取器，认不出返回 null
function dsDocRefTaker(key) {
  for (var i = 0; i < DS_DOC_ASSET_REFS.length; i++) {
    if (key.indexOf(DS_DOC_ASSET_REFS[i].prefix) === 0) return DS_DOC_ASSET_REFS[i].take
  }
  return null
}

// 走一趟 doc 仓库把引用到的 assetId 收齐。
// **一条一条读，读完就丢** —— 一次性全拉进内存正是这次改造要避免的事（《39》§8.9 ③）。
// onlyPrefix 给定时只看那一类 doc（「聊天记录里的照片」那一组按钮要用）。
// pick 是一张 { 键: true }：给了就只看表里那些；再加 invert 就反过来，只看**不在**表里的。
// 清理那一路要的正是这两问 —— 「要删的引用了哪些图」与「留下来的引用了哪些图」
function dsWalkDocRefs(out, done, fail, onlyPrefix, pick, invert) {
  storeDocKeys(onlyPrefix || '', function(keys) {
    step(0)

    function step(i) {
      if (i >= keys.length) { done(out); return }
      if (pick) {
        var hit = pick[keys[i]] === true
        if (hit === !!invert) { step(i + 1); return }
      }
      var take = dsDocRefTaker(keys[i])
      if (!take) { step(i + 1); return }
      // storeDocGet 本身就是异步的，天然让出了主线程，不必再额外补 setTimeout
      storeDocGet(keys[i], function(v) {
        take(v, out)
        step(i + 1)
      }, function() { step(i + 1) })
    }
  }, fail)
}

// kv 与 doc 两边的引用一起收齐。**导出与孤儿检测都要走它**，
// 少走 doc 那一半的后果是：导出丢图、清理时把还在用的照片当孤儿删掉
function dsCollectRefsAll(kvKeys, done, fail) {
  dsWalkDocRefs(dsCollectRefs(kvKeys), done, fail)
}

// ===== 分批走 blob 仓库 =====
// o: { step, done, fail, alive, tick }
// 一个游标从头走到底会把主线程占住好几秒（几百 MB 图片），期间页面既不重绘也不响应；
// 分批之后每批之间让一次主线程，进度条才会动、退出页面才收得住
function dsWalkBlobs(o) {
  function batch(after) {
    if (o.alive && !o.alive()) return
    storeBlobBatch(after, DS_BATCH, o.step, function(last, n) {
      if (o.tick) o.tick(n)
      if (n < DS_BATCH) { o.done(); return }
      setTimeout(function() { batch(last) }, 0)
    }, o.fail)
  }
  batch('')
}

// ===== 统计 =====
// kv 是同步的（开机就在内存里），blob 要走一趟游标，所以整体是异步的。
// 顺带把孤儿图片一起算了 —— 反正这一趟本来就要访问每一个 blob 键
function dsScan(done, alive) {
  var bucket = {}
  var order = []
  var stray = []
  var imgIds = []
  var imgBytes = {}
  var imgAt = {}
  var i

  function slot(id) {
    if (!Object.prototype.hasOwnProperty.call(bucket, id)) {
      bucket[id] = { id: id, label: dsLabelOf(id), bytes: 0, count: 0 }
      order.push(id)
    }
    return bucket[id]
  }

  function bump(id, bytes) {
    var b = slot(id)
    b.bytes += bytes
    b.count++
  }

  // 六个模块先占位：空模块也要显示，「音乐 0 B」本身就是有用的信息
  for (i = 0; i < DS_MODULES.length; i++) slot(DS_MODULES[i].id)

  var keys = storeKeys()
  for (i = 0; i < keys.length; i++) {
    var owner = dsKvOwner(keys[i])
    if (owner === DS_OTHER.id) stray.push(keys[i])
    bump(owner, dsJsonBytes(storeGet(keys[i], null)))
  }

  // doc 仓库不参与开机装载，用量得自己走一趟读出来（《39》§8.8）。
  // 一条一条读、读完就丢，与 dsWalkDocRefs 同一个理由
  function scanDocs(next) {
    storeDocKeys('', function(docKeys) {
      step(0)

      function step(i) {
        if (i >= docKeys.length) { next(); return }
        var owner = dsDocOwner(docKeys[i])
        if (owner === DS_OTHER.id) stray.push(docKeys[i])
        storeDocGet(docKeys[i], function(v) {
          bump(owner, dsJsonBytes(v))
          step(i + 1)
        }, function() { step(i + 1) })
      }
    }, next)
  }

  function finish() {
    // 漏登记要当场看得见，而不是半年后在「我的数据怎么没备份上」里看见
    if (stray.length) {
      console.warn('数据存储页：这些键没有登记在 DS_MODULES 里，已归入「未归类」 —— ' + stray.join(', '))
    }

    // 孤儿 = blob 里有、但全表没人引用的图。这是唯一能安全删的一类图片。
    // **kv 与 doc 两边都要问** —— 只问 kv 的话会话里的照片会被全判成孤儿删光
    dsCollectRefsAll(keys, function(refs) {
      // 聊天记录里的照片：**只问 chat.msg.* 那一族**，不合并 chat.wall.skin ——
      // 聊天背景不算「聊天记录中的图片」，这是这一组功能的边界
      dsWalkDocRefs({}, function(chatRefs) {
        finishWithRefs(refs, chatRefs)
      }, function() { finishWithRefs(refs, {}) }, DS_CHAT_DOC_PREFIX)
    }, function() { finishWithRefs({}, {}) })
  }

  function finishWithRefs(refs, chatRefs) {
    var orphans = []
    var orphanBytes = 0

    var photos = { keys: [], bytes: 0 }
    var photosOld = { keys: [], bytes: 0 }
    var cutoff = Date.now() - DS_PHOTO_OLD_MS

    for (var k = 0; k < imgIds.length; k++) {
      var id = imgIds[k]
      var bytes = imgBytes[id] || 0
      if (!refs[id]) {
        orphans.push(ASSET_PREFIX + id)
        orphanBytes += bytes
        continue
      }
      if (!chatRefs[id]) continue
      photos.keys.push(ASSET_PREFIX + id)
      photos.bytes += bytes
      // at 取的是 assetPut() 存图那一刻，约等于那条消息的时间。
      // 取不到时间的一律**不**算进「7 天前」—— 断不了代的图不能替用户决定删掉
      var at = imgAt[id]
      if (at > 0 && at <= cutoff) {
        photosOld.keys.push(ASSET_PREFIX + id)
        photosOld.bytes += bytes
      }
    }

    var mods = []
    var total = 0
    var count = 0
    for (var p = 0; p < order.length; p++) {
      var m = bucket[order[p]]
      // 未归类是空的就不显示，正常情况下它就该是空的
      if (m.id === DS_OTHER.id && !m.count) continue
      mods.push(m)
      total += m.bytes
      count += m.count
    }
    mods.sort(function(a, b) { return b.bytes - a.bytes })
    for (var q = 0; q < mods.length; q++) {
      mods[q].pct = total > 0 ? mods[q].bytes / total * 100 : 0
    }

    done({
      mods: mods, total: total, count: count,
      orphans: orphans, orphanBytes: orphanBytes,
      photos: photos, photosOld: photosOld
    })
  }

  dsWalkBlobs({
    alive: alive,
    step: function(key, value) {
      var own = dsBlobOwner(key)
      if (own === DS_OTHER.id) stray.push(key)
      var bytes = dsBlobBytes(value)
      bump(own, bytes)
      if (key.indexOf(ASSET_PREFIX) === 0) {
        var id = key.slice(ASSET_PREFIX.length)
        imgIds.push(id)
        imgBytes[id] = bytes
        imgAt[id] = value && typeof value.at === 'number' ? value.at : 0
      }
    },
    // blob 走完再走 doc，两边都统计到了才出结果
    done: function() { scanDocs(finish) },
    // 遍历失败也照样出结果：kv 那一半已经统计到了，比整页空白强
    fail: function() { scanDocs(finish) }
  })
}

// ===== 浏览器配额 =====
// done({ ok, usage, quota })：ok 为 false 表示这台浏览器不给这个数（老 Safari）
function dsEstimate(done) {
  var s = navigator.storage
  if (!s || typeof s.estimate !== 'function') { done({ ok: false }); return }

  var p
  try {
    p = s.estimate()
  } catch (e) {
    done({ ok: false })
    return
  }
  if (!p || typeof p.then !== 'function') { done({ ok: false }); return }

  p.then(function(est) {
    var usage = est && typeof est.usage === 'number' ? est.usage : -1
    var quota = est && typeof est.quota === 'number' ? est.quota : -1
    done(usage < 0 ? { ok: false } : { ok: true, usage: usage, quota: quota })
  }, function() {
    done({ ok: false })
  })
}

// ===== 出 HTML =====
function dsBarHtml(segs) {
  var html = '<div class="ds-bar">'
  for (var i = 0; i < segs.length; i++) {
    if (segs[i].pct <= 0) continue
    var w = segs[i].pct < DS_BAR_MIN ? DS_BAR_MIN : segs[i].pct
    html += '<span class="ds-seg ds-c' + segs[i].tone + '" style="width:' + w.toFixed(2) + '%"></span>'
  }
  return html + '</div>'
}

// 色号按「从大到小的名次」给，不按模块在 DS_MODULES 里的固定位置：
// 固定色号会把占比最大的那块分到浅灰，它在条上跟底色几乎分不出来。
// 名次色号 = 最大的最深，条子从左到右由深到浅，一眼就能读。
// 图例和条用的是同一个排好序的数组，所以点和段永远对得上
function dsTone(rank) {
  return rank < DS_TONES ? rank : DS_TONES - 1
}

function dsOverviewHtml(stat) {
  var segs = []
  var rows = ''
  for (var i = 0; i < stat.mods.length; i++) {
    var m = stat.mods[i]
    var tone = dsTone(i)
    segs.push({ pct: m.pct, tone: tone })
    rows += '<div class="ds-row">' +
              '<span class="ds-dot ds-c' + tone + '"></span>' +
              '<span class="ds-row-main">' +
                '<span class="ds-row-name">' + escapeHtml(m.label) + '</span>' +
                '<span class="ds-row-sub">' + m.count + ' 项</span>' +
              '</span>' +
              '<span class="ds-row-val">' +
                '<span class="ds-row-size">' + escapeHtml(dsBytes(m.bytes)) + '</span>' +
                '<span class="ds-row-pct">' + Math.round(m.pct) + '%</span>' +
              '</span>' +
            '</div>'
  }

  return '<div class="ds-card">' +
           '<div class="ds-card-label">本地数据</div>' +
           '<div class="ds-metric">' + escapeHtml(dsBytes(stat.total)) + '</div>' +
           // 「≈ 导出体积」这句是有意写的：它和下面浏览器占用的那个数一定对不上，
           // 不说清楚用户会拿两个数字来提 bug
           '<div class="ds-card-note">≈ 导出体积 · 共 ' + stat.count + ' 项</div>' +
         '</div>' +
         dsBarHtml(segs) +
         '<div class="ds-list">' + rows + '</div>'
}

function dsBrowserHtml(est) {
  if (!est.ok) {
    return '<div class="ds-card">' +
             '<div class="ds-card-label">浏览器占用</div>' +
             '<div class="ds-metric ds-metric-dim">未知</div>' +
             '<div class="ds-card-note">本机浏览器不提供用量信息</div>' +
           '</div>' +
           '<div class="ds-note">老版本 Safari 没有这个接口。看不到不代表存不下，但也就没法提前知道快满了 —— 请以导出备份为准。</div>'
  }

  var hasQuota = est.quota > 0
  var pct = hasQuota ? est.usage / est.quota * 100 : 0

  return '<div class="ds-card">' +
           '<div class="ds-card-label">浏览器占用</div>' +
           '<div class="ds-metric">' + escapeHtml(dsBytes(est.usage)) + '</div>' +
           '<div class="ds-card-note">' +
             (hasQuota ? '可用配额 ' + escapeHtml(dsBytes(est.quota)) + ' · 已用 ' + pct.toFixed(1) + '%' : '本机不提供配额上限') +
           '</div>' +
         '</div>' +
         (hasQuota ? dsBarHtml([{ pct: pct, tone: 0 }]) : '') +
         // 不要写成「这个数一定更大」：浏览器给的是**延迟更新**的估算值，
         // 刚写完一批数据时它经常还停在旧数上，实测过比「本地数据」小得多
         '<div class="ds-note">浏览器估算值，过大时请及时导出数据避免系统清空。</div>'
}

function dsLineHtml(name, sub) {
  return '<div class="ds-line">' +
           '<span class="ds-line-main">' +
             '<span class="ds-line-name">' + escapeHtml(name) + '</span>' +
             '<span class="ds-line-sub">' + sub + '</span>' +
           '</span>' +
         '</div>'
}

function dsMaintHtml(stat) {
  var n = stat.orphans.length
  var all = stat.photos.keys.length
  var old = stat.photosOld.keys.length

  return dsLineHtml('无引用的图片',
           n ? n + ' 张「约 ' + escapeHtml(dsBytes(stat.orphanBytes)) + '」'
             : '没有发现无引用的图片') +
         '<div class="api-btn-row">' +
           '<button class="api-btn" type="button" data-act="orphan"' + (n ? '' : ' disabled') + '>清理无引用图片</button>' +
         '</div>' +
         '<div class="ds-note">图片已无实际用途，可安全删除。</div>' +

         dsLineHtml('聊天记录中的图片',
           all ? all + ' 张「约 ' + escapeHtml(dsBytes(stat.photos.bytes)) + '」' +
                 '；超出 7 天部分 ' + old + ' 张「约 ' + escapeHtml(dsBytes(stat.photosOld.bytes)) + '」'
               : '聊天记录里没有图片') +
         '<div class="api-btn-row">' +
           '<button class="api-btn" type="button" data-act="photo-all"' + (all ? '' : ' disabled') + '>清除全部图片</button>' +
           '<button class="api-btn" type="button" data-act="photo-old"' + (old ? '' : ' disabled') + '>清除 7 天前的图片</button>' +
         '</div>'
}

function dsChipsHtml(kind, sel) {
  var html = '<div class="ds-chips" role="group" aria-label="选择模块">'
  for (var i = 0; i < DS_MODULES.length; i++) {
    var m = DS_MODULES[i]
    var on = !!sel[m.id]
    html += '<button class="ds-chip" type="button" data-chip="' + kind + '" data-mod="' + escapeHtml(m.id) + '"' +
              ' aria-pressed="' + (on ? 'true' : 'false') + '">' +
              '<span class="ds-chip-tick"><re-icon icon="check" size="11"></re-icon></span>' +
              '<span class="ds-chip-name">' + escapeHtml(m.label) + '</span>' +
            '</button>'
  }
  return html + '</div>'
}

// ===== 建页面「只跑一次」=====
function buildDataPage() {
  var app = document.getElementById('app')
  // 缺少元素报错 —— 静默 return 会变成「点了数据存储什么都不发生且无从排查」
  if (!app) {
    console.error('buildDataPage: 缺少 #app，检查 index.html 骨架')
    return null
  }

  _dsExpSel = {}
  _dsClrSel = {}
  for (var i = 0; i < DS_MODULES.length; i++) _dsExpSel[DS_MODULES[i].id] = true

  var el = document.createElement('div')
  el.className = 'api-page ds-page'
  el.setAttribute('aria-hidden', 'true')

  // 一次 innerHTML 整体赋值：一次解析、一次回流，比逐个 appendChild 便宜
  el.innerHTML =
    '<div class="api-scroll scroll-area">' +
      // 顶栏与其余二级页逐值一致「返回键绝对定位 + 标题居中」，直接复用它们的类
      '<div class="api-header">' +
        '<button class="api-back" type="button" aria-label="返回">' +
          '<re-icon icon="chevron-left" size="20"></re-icon>' +
        '</button>' +
        '<div class="api-heading">' +
          '<h1 class="api-title">数据存储</h1>' +
          '<div class="api-subtitle">DATA &amp; STORAGE</div>' +
        '</div>' +
      '</div>' +

      '<div class="ds-label">Overview</div>' +
      '<div class="ds-sec ds-overview">' + dsSkeletonHtml() + '</div>' +

      '<div class="ds-label">Browser Storage</div>' +
      '<div class="ds-sec ds-browser">' + dsSkeletonHtml() + '</div>' +

      '<div class="ds-label">Export &amp; Import</div>' +
      '<div class="ds-sec">' +
        '<div class="api-btn-row">' +
          '<button class="api-btn api-btn-primary" type="button" data-act="export">导出备份</button>' +
          '<button class="api-btn" type="button" data-act="import">导入备份</button>' +
        '</div>' +
        // 选模块挪进弹窗，页面上只留按钮
        '<div class="api-btn-row">' +
          '<button class="api-btn" type="button" data-act="export-part">导出部分备份</button>' +
        '</div>' +
        '<div class="ds-prog" hidden></div>' +
      '</div>' +

      '<div class="ds-label">Maintenance</div>' +
      '<div class="ds-sec ds-maint">' + dsSkeletonHtml() + '</div>' +

      '<div class="ds-label">Danger Zone</div>' +
      '<div class="ds-sec">' +
        '<div class="ds-warn">' +
          '<span class="ds-warn-icon"><re-icon icon="info-circle" size="15"></re-icon></span>' +
          '<span class="ds-warn-text">删掉本机数据，只能备份恢复。请先导出。</span>' +
        '</div>' +
        // 选模块同样挪进弹窗
        '<div class="api-btn-row">' +
          '<button class="api-btn ds-btn-danger" type="button" data-act="clear">清理部分模块</button>' +
          '<button class="api-btn ds-btn-danger" type="button" data-act="wipe">清空所有数据</button>' +
        '</div>' +
      '</div>' +

      '<div class="ds-foot">图片压缩与 GitHub 同步还没接通。</div>' +
    '</div>' +

    dsModalHtml() +
    '<input class="ds-file" type="file" accept=".json,application/json" hidden>'

  app.appendChild(el)

  _dsScrollEl = el.querySelector('.api-scroll')
  _dsOverviewEl = el.querySelector('.ds-overview')
  _dsBrowserEl = el.querySelector('.ds-browser')
  _dsMaintEl = el.querySelector('.ds-maint')
  _dsProgEl = el.querySelector('.ds-prog')
  _dsFileEl = el.querySelector('.ds-file')

  var back = el.querySelector('.api-back')
  if (back) back.addEventListener('click', closeDataPage)

  dsBindEvents(el)
  return el
}

// 统计要走一趟 blob 游标，几百 MB 图片时不是一瞬间的事，先占住位置
function dsSkeletonHtml() {
  return '<div class="ds-card">' +
           '<div class="ds-card-label">统计中</div>' +
           '<div class="ds-metric ds-metric-dim">— —</div>' +
           '<div class="ds-card-note">正在读取本地存储</div>' +
         '</div>'
}

function dsModalHtml() {
  return '<div class="api-modal ds-modal" hidden>' +
           '<div class="api-modal-scrim" data-act="ask-close"></div>' +
           '<div class="api-modal-card" role="dialog" aria-modal="true" aria-label="确认">' +
             '<div class="api-modal-head">' +
               // 顺序与页面顶栏一致：中文标题在上、英文小标题在下
               '<h2 class="api-modal-title ds-ask-title"></h2>' +
               '<div class="api-modal-eyebrow ds-ask-eyebrow"></div>' +
             '</div>' +
             '<div class="ds-ask-body"></div>' +
             '<label class="ds-ask-check" hidden>' +
               '<input class="ds-ask-box" type="checkbox">' +
               '<span class="ds-ask-check-text"></span>' +
             '</label>' +
             // 按钮走页面同一套 .api-btn，形态照美化页的弹窗底栏，不用聊天页那套 .api-modal-btn
             '<div class="api-modal-foot">' +
               '<div class="api-btn-row ds-foot-row ds-ask-acts"></div>' +
             '</div>' +
           '</div>' +
         '</div>'
}

// ===== 确认弹窗 =====
// o: { title, eyebrow, body, check, acts: [{ label, danger, fn }] }
// check 非空时必须先勾上那个复选框，按钮才点得亮
function dsAsk(o) {
  var modal = _dsEl.querySelector('.ds-modal')
  var box = _dsEl.querySelector('.ds-ask-box')
  var check = _dsEl.querySelector('.ds-ask-check')

  _dsEl.querySelector('.ds-ask-title').textContent = o.title
  _dsEl.querySelector('.ds-ask-eyebrow').textContent = o.eyebrow || ''
  _dsEl.querySelector('.ds-ask-body').innerHTML = o.body

  _dsAskActs = o.acts || []
  box.checked = false
  check.hidden = !o.check
  if (o.check) _dsEl.querySelector('.ds-ask-check-text').textContent = o.check

  var acts = '<button class="api-btn" type="button" data-act="ask-close">取消</button>'
  for (var i = 0; i < _dsAskActs.length; i++) {
    acts += '<button class="api-btn ' + (_dsAskActs[i].danger ? 'ds-btn-danger' : 'api-btn-primary') + '"' +
              ' type="button" data-act="ask-do" data-i="' + i + '"' + (o.check ? ' disabled' : '') + '>' +
              escapeHtml(_dsAskActs[i].label) +
            '</button>'
  }
  _dsEl.querySelector('.ds-ask-acts').innerHTML = acts

  modal.hidden = false
  // 强制同步重排，让关闭态先生效再加 show，否则没有淡入 / 缩放动画
  void modal.offsetHeight
  modal.classList.add('show')
}

function dsAskClose() {
  var modal = _dsEl.querySelector('.ds-modal')
  modal.classList.remove('show')
  modal.hidden = true
  _dsAskActs = []
}

// ===== 事件 =====
function dsBindEvents(el) {
  el.addEventListener('click', function(e) {
    var chip = e.target.closest('[data-chip]')
    if (chip) { dsToggleChip(chip); return }

    var btn = e.target.closest('[data-act]')
    if (!btn || btn.disabled) return
    var act = btn.getAttribute('data-act')

    if (act === 'ask-close') { dsAskClose(); return }
    if (act === 'ask-do') {
      var one = _dsAskActs[Number(btn.getAttribute('data-i'))]
      // guard 不过就把弹窗留着：一个都没勾的时候要让用户当场改，不能先关掉再弹提示
      if (one && one.guard && !one.guard()) return
      dsAskClose()
      // ⚠️ 同步调用，中间不能有 setTimeout / then：
      // 保存文件那条路要靠这一次点击的用户激活才调得动 navigator.share
      if (one && one.fn) one.fn()
      return
    }
    if (act === 'export') { dsRunExport(dsAllMods()); return }
    if (act === 'export-part') { dsAskExportPart(); return }
    if (act === 'import') { if (!_dsBusy) _dsFileEl.click(); return }
    if (act === 'orphan') { dsAskOrphan(); return }
    if (act === 'photo-all') { dsAskPhotos(false); return }
    if (act === 'photo-old') { dsAskPhotos(true); return }
    if (act === 'clear') { dsAskClear(); return }
    if (act === 'wipe') { dsAskWipe(); return }
  })

  el.querySelector('.ds-ask-box').addEventListener('change', function(e) {
    var btns = el.querySelectorAll('[data-act="ask-do"]')
    for (var i = 0; i < btns.length; i++) btns[i].disabled = !e.target.checked
  })

  _dsFileEl.addEventListener('change', function() {
    var f = _dsFileEl.files && _dsFileEl.files[0]
    // 选完就清空，否则连着选同一个文件第二次不触发 change
    _dsFileEl.value = ''
    if (f) dsPickedFile(f)
  })
}

function dsToggleChip(chip) {
  if (_dsBusy) return
  var sel = chip.getAttribute('data-chip') === 'exp' ? _dsExpSel : _dsClrSel
  var id = chip.getAttribute('data-mod')
  sel[id] = !sel[id]
  chip.setAttribute('aria-pressed', sel[id] ? 'true' : 'false')
}

function dsSelected(sel) {
  var out = []
  for (var i = 0; i < DS_MODULES.length; i++) {
    if (sel[DS_MODULES[i].id]) out.push(DS_MODULES[i].id)
  }
  return out
}

function dsLabels(ids) {
  var out = []
  for (var i = 0; i < ids.length; i++) out.push(dsLabelOf(ids[i]))
  return out.join('、')
}

// ===== 忙碌态 =====
function dsSetBusy(label, text) {
  _dsBusy = label
  _dsProgEl.hidden = !label
  if (label) _dsProgEl.textContent = text || label + '…'

  var btns = _dsEl.querySelectorAll('.api-btn')
  for (var i = 0; i < btns.length; i++) btns[i].disabled = !!label

  // 忙完之后不能把所有按钮一律放开：维护区那三颗有各自的空状态，没东西可清时就该是灰的
  if (!label) dsSyncMaintBtns()
}

// 维护区三颗按钮的可用状态，全都跟着「有没有东西可清」走
function dsSyncMaintBtns() {
  var map = [
    ['orphan', _dsMaint.orphans],
    ['photo-all', _dsMaint.photos],
    ['photo-old', _dsMaint.photosOld]
  ]
  for (var i = 0; i < map.length; i++) {
    var btn = _dsEl.querySelector('[data-act="' + map[i][0] + '"]')
    if (btn) btn.disabled = !map[i][1].length
  }
}

// ===== 选模块的弹窗 =====
// 正文里放一排 chips。chips 的点击靠页面根节点上那套事件委托接住 —— 弹窗就在 _dsEl 里面
function dsAskPick(o) {
  dsAsk({
    title: o.title,
    eyebrow: o.eyebrow,
    body: '<p class="ds-ask-p ds-ask-dim">' + o.note + '</p>' + dsChipsHtml(o.kind, o.sel),
    check: o.check,
    acts: [{
      label: o.okLabel,
      danger: o.danger,
      guard: function() {
        if (dsSelected(o.sel).length) return true
        showToast(o.empty)
        return false
      },
      fn: function() { o.onOk(dsSelected(o.sel)) }
    }]
  })
}

function dsAllMods() {
  var out = []
  for (var i = 0; i < DS_MODULES.length; i++) out.push(DS_MODULES[i].id)
  return out
}

// ===== 导出 =====
function dsAskExportPart() {
  if (_dsBusy) return
  dsAskPick({
    title: '导出部分备份',
    eyebrow: 'EXPORT',
    kind: 'exp',
    sel: _dsExpSel,
    note: '勾「聊天」会自动带上它引用的照片和聊天背景；勾「图片资产」则连没人引用的图一起带走。',
    okLabel: '导出',
    empty: '请先选择要导出的模块',
    onOk: dsRunExport
  })
}

function dsRunExport(mods) {
  if (_dsBusy) return

  var seq = ++_dsJob
  dsSetBusy('导出中', '导出中…')

  dsioExport(mods, function(n) {
    if (seq !== _dsJob) return
    _dsProgEl.textContent = '导出中… 已处理 ' + n + ' 项'
  }, function(blob, info) {
    if (seq !== _dsJob) return
    dsSetBusy('')
    dsAskSave(blob, info)
  }, function() {
    if (seq !== _dsJob) return
    dsSetBusy('')
    showToast('导出失败，请重试')
  }, function() { return seq === _dsJob })
}

// 两段式的第二段：文件已经好了，等用户点一下才真的存。
// 不能省掉这一步直接存 —— 理由见 dsioSave() 上面那段
function dsAskSave(blob, info) {
  var name = dsioFileName()
  var ios = dsioIsIOS()

  dsAsk({
    title: '保存备份文件',
    eyebrow: 'EXPORT',
    body: '<div class="ds-ask-metric">' + escapeHtml(dsBytes(blob.size)) + '</div>' +
          '<p class="ds-ask-p">' + info.mods + ' 个模块 · ' + info.kv + ' 项数据 · ' + info.blob + ' 个文件</p>' +
          '<p class="ds-ask-p ds-ask-dim">' +
            (ios ? '点击保存按钮，系统面板选择「存储」即可。'
                 : '文件已经准备就绪，点击下载文件按钮即可。') +
          '</p>',
    acts: [{ label: ios ? '保存' : '下载文件', fn: function() {
      dsioSave(blob, name, function(msg) {
        if (msg) showToast(msg)
      }, function(msg) {
        showToast(msg)
      })
    }}]
  })
}

// ===== 导入 =====
function dsPickedFile(file) {
  if (_dsBusy) return
  dsSetBusy('读取中', '读取备份…')

  dsioPeek(file, function(head) {
    dsSetBusy('')
    var when = head.createdAt ? new Date(head.createdAt) : null
    var mods = Object.prototype.toString.call(head.modules) === '[object Array]'
      ? dsLabels(head.modules) : '未标注'

    dsAsk({
      title: '导入备份',
      eyebrow: 'IMPORT',
      body: '<div class="ds-ask-metric">' + escapeHtml(dsBytes(file.size)) + '</div>' +
            '<p class="ds-ask-p">' + (when ? escapeHtml(dsWhen(when)) : '时间未知') + '</p>' +
            '<p class="ds-ask-p ds-ask-dim">包含：' + escapeHtml(mods) + '</p>' +
            '<p class="ds-ask-p ds-ask-dim">合并：本机没有的才写进来，同一条以备份为准。<br>覆盖：整键换成备份里的那份。</p>',
      acts: [
        { label: '合并导入', fn: function() { dsRunImport(file, 'merge') } },
        { label: '覆盖导入', danger: true, fn: function() { dsRunImport(file, 'over') } }
      ]
    })
  }, function(msg) {
    dsSetBusy('')
    showToast(msg)
  })
}

function dsWhen(d) {
  function p(n) { return n < 10 ? '0' + n : String(n) }
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
         ' ' + p(d.getHours()) + ':' + p(d.getMinutes())
}

function dsRunImport(file, mode) {
  var seq = ++_dsJob
  dsSetBusy('导入中', '导入中…')

  dsioImport(file, mode, function(n) {
    if (seq !== _dsJob) return
    _dsProgEl.textContent = '导入中… 已写入 ' + n + ' 项'
  }, function(stat) {
    if (seq !== _dsJob) return
    var msg = '导入完成：新增 ' + stat.added + '，合并 ' + stat.merged +
              '，会话 ' + stat.doc + '，文件 ' + stat.blob
    // 老备份里那份聊天记录是拆开写进来的，单说一句 —— 不说的话用户看不出它去了哪
    if (stat.legacy) msg += '（含旧版备份里的 ' + stat.legacy + ' 条会话）'
    if (stat.bad) msg += '，' + stat.bad + ' 条读不出来'
    if (!stat.whole) msg += '（文件不完整，已尽量恢复）'
    dsReload(msg)
  }, function(msg) {
    if (seq !== _dsJob) return
    dsSetBusy('')
    showToast(msg || '导入失败')
  }, function() { return seq === _dsJob })
}

// ===== 清理 =====
function dsAskClear() {
  if (_dsBusy) return
  dsAskPick({
    title: '清理部分模块',
    eyebrow: 'DELETE',
    kind: 'clr',
    sel: _dsClrSel,
    note: '只被选中模块用到的图片会一起删掉，还被别处引用的不动。清理后应用会重新载入。',
    check: '我已经导出过备份，或者不需要这些数据',
    okLabel: '确认清理',
    danger: true,
    empty: '请先选择要清理的模块',
    onOk: dsRunClear
  })
}

function dsRunClear(mods) {
  var seq = ++_dsJob
  dsSetBusy('清理中', '清理中…')

  function stop() {
    if (seq !== _dsJob) return
    dsSetBusy('')
    showToast('清理失败，请重试')
  }

  dsioPlan(mods, function(plan) {
    if (seq !== _dsJob) return

    var gone = {}
    var goneDoc = {}
    var i
    for (i = 0; i < plan.kvKeys.length; i++) gone[plan.kvKeys[i]] = true
    for (i = 0; i < plan.docKeys.length; i++) goneDoc[plan.docKeys[i]] = true

    // 留下来的 kv 键还引用着哪些图
    var rest = []
    var all = storeKeys()
    for (i = 0; i < all.length; i++) {
      if (!gone[all[i]]) rest.push(all[i])
    }

    // 要删的那些 doc 引用了哪些图（这些可以删），留下来的 doc 引用了哪些图（这些一张都不能删）。
    // 两趟都是一条一条读、读完就丢
    dsWalkDocRefs({}, function(doomed) {
      dsWalkDocRefs(dsCollectRefs(rest), function(keep) {
        if (seq !== _dsJob) return
        dsClearBlobs(seq, plan, doomed, keep, stop)
      }, stop, '', goneDoc, true)
    }, stop, '', goneDoc)
  }, stop)
}

// doomed：要删的模块引用的图；keep：留下来的东西引用的图。两边都有的不能删
function dsClearBlobs(seq, plan, doomed, keep, stop) {
  var blobKeys = []
  dsWalkBlobs({
    alive: function() { return seq === _dsJob },
    step: function(key) {
      for (var p = 0; p < plan.prefixes.length; p++) {
        if (key.indexOf(plan.prefixes[p]) === 0) { blobKeys.push(key); return }
      }
      if (key.indexOf(ASSET_PREFIX) !== 0) return
      var id = key.slice(ASSET_PREFIX.length)
      if (doomed[id] && !keep[id]) blobKeys.push(key)
    },
    done: function() {
      if (seq !== _dsJob) return
      storePurge(plan.kvKeys, blobKeys, function() {
        dsReload('已清理 ' + (plan.kvKeys.length + plan.docKeys.length) +
                 ' 项数据、' + blobKeys.length + ' 个文件')
      }, stop, plan.docKeys)
    },
    fail: stop
  })
}

function dsAskOrphan() {
  if (_dsBusy || !_dsMaint.orphans.length) return
  dsAsk({
    title: '清理无引用图片',
    eyebrow: 'CLEAN UP',
    body: '<div class="ds-ask-metric">' + _dsMaint.orphans.length + ' 张</div>' +
          '<p class="ds-ask-p ds-ask-dim">这些图片没有任何消息、聊天背景引用，删掉不会影响界面上的任何内容。</p>',
    acts: [{ label: '确认清理', danger: true, fn: function() {
      dsRunPurgeImgs(_dsMaint.orphans, '已清理 ', ' 张无引用图片')
    }}]
  })
}

// old 为 true 表示只清 7 天前的那一批
function dsAskPhotos(old) {
  var keys = old ? _dsMaint.photosOld : _dsMaint.photos
  var bytes = old ? _dsMaint.photosOldBytes : _dsMaint.photosBytes
  if (_dsBusy || !keys.length) return

  dsAsk({
    title: old ? '清除 7 天前的图片' : '清除全部图片',
    eyebrow: 'CHAT PHOTOS',
    body: '<div class="ds-ask-metric">' + keys.length + ' 张</div>' +
          '<p class="ds-ask-p">约 ' + escapeHtml(dsBytes(bytes)) + '</p>' +
          '<p class="ds-ask-p ds-ask-dim">只删图片本体，消息记录不动 —— 那些位置会变成占位图。' +
          '删掉的图只能靠备份恢复，聊天背景不受影响。</p>',
    acts: [{ label: '确认清除', danger: true, fn: function() {
      dsRunPurgeImgs(keys, '已清除 ', ' 张聊天图片')
    }}]
  })
}

// 三颗按钮共用：删一批 img.* 的 blob，不动任何 kv
function dsRunPurgeImgs(keys, pre, post) {
  var seq = ++_dsJob
  dsSetBusy('清理中', '清理中…')

  storePurge([], keys, function() {
    if (seq !== _dsJob) return
    // 内存里那份缓存也要丢掉，否则退回聊天页还会看到已经删掉的图
    for (var i = 0; i < keys.length; i++) assetCacheDrop(keys[i].slice(ASSET_PREFIX.length))
    dsSetBusy('')
    showToast(pre + keys.length + post)
    // 不用重载：没动 kv，聊天页重新渲染时读不到图会自己落到占位图
    dsRefresh()
  }, function() {
    if (seq !== _dsJob) return
    dsSetBusy('')
    showToast('清理失败，请重试')
  })
}

function dsAskWipe() {
  if (_dsBusy) return
  dsAsk({
    title: '清空所有数据',
    eyebrow: 'ERASE ALL',
    body: '<p class="ds-ask-p">角色、聊天记录、世界书、预设、图片、桌面布局、全部设置 —— 一次删光。</p>' +
          '<p class="ds-ask-p ds-ask-dim">删完只能靠备份文件恢复。登录状态不动。</p>',
    check: '我确认要删除本机的全部数据',
    acts: [{ label: '清空', danger: true, fn: dsRunWipe }]
  })
}

function dsRunWipe() {
  dsSetBusy('清空中', '清空中…')
  storeWipe(function() {
    dsReload('已清空全部数据')
  }, function() {
    dsSetBusy('')
    showToast('清空失败，请重试')
  })
}

// 清理和导入之后必须重载：各模块自己还缓着 _pfChars / _cvAll / _muTracks 这些状态，
// 只改存储不重载，页面上还是旧数据，用户随手一存就把刚做的覆盖回去了
function dsReload(msg) {
  _dsProgEl.textContent = msg + '，正在重新载入…'
  showToast(msg)
  setTimeout(function() { window.location.reload() }, 900)
}

// ===== 刷新三段 =====
function dsRefresh() {
  _dsSeq++
  var seq = _dsSeq
  _dsOverviewEl.innerHTML = dsSkeletonHtml()
  _dsMaintEl.innerHTML = dsSkeletonHtml()

  storeReady(function() {
    if (seq !== _dsSeq) return
    dsScan(function(stat) {
      if (seq !== _dsSeq) return
      _dsMaint = {
        orphans: stat.orphans,
        photos: stat.photos.keys,
        photosBytes: stat.photos.bytes,
        photosOld: stat.photosOld.keys,
        photosOldBytes: stat.photosOld.bytes
      }
      _dsOverviewEl.innerHTML = dsOverviewHtml(stat)
      _dsMaintEl.innerHTML = dsMaintHtml(stat)
    }, function() { return seq === _dsSeq })
  })

  // 配额与本地统计互不依赖，各走各的，谁先回来谁先上屏
  dsEstimate(function(est) {
    if (seq !== _dsSeq) return
    _dsBrowserEl.innerHTML = dsBrowserHtml(est)
  })
}

// ===== 打开 =====
function openDataPage() {
  if (!_dsEl) {
    _dsEl = buildDataPage()
    if (!_dsEl) return
  }

  if (_dsScrollEl) _dsScrollEl.scrollTop = 0

  _dsEl.setAttribute('aria-hidden', 'false')

  // 强制同步重排，让关闭态先生效再加 show，否则没有滑入动画。
  // 不要换成 requestAnimationFrame —— 页面不绘制时不触发
  void _dsEl.offsetHeight
  _dsEl.classList.add('show')

  dsSetBusy('')
  // 每次进来都重新统计：用户很可能是刚删完一堆东西才来看这一页的
  dsRefresh()

  // 只能从设置页打开：#home-page 的 visibility 归 settings.js 管，这里绝对不碰
}

// ===== 关闭 =====
function closeDataPage() {
  if (!_dsEl) return
  if (_dsBusy) { showToast('还在' + _dsBusy + '，先等一下'); return }

  _dsSeq++                       // 还没回来的统计全部判废
  _dsJob++
  dsAskClose()
  _dsEl.classList.remove('show')
  _dsEl.setAttribute('aria-hidden', 'true')
}
