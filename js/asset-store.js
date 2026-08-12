// ===== 图片资产 =====
// 设计与理由见 PROMPT/27_图片资产.md
// 业务数据里只存一个 assetId，图片本体走 store.js 的 blob 仓库。
// 所有读写都要在 storeReady() 之后 —— 与 kv 那半边同一条规矩。

var ASSET_PREFIX = 'img.'          // blob 仓库全应用共用，键要自己带前缀
var ASSET_MAX_SIDE = 1080          // 等比缩到长边这个数。**只缩不裁**，裁了就不是用户选的那张图
var ASSET_QUALITY = 0.8
var ASSET_KEEP_BYTES = 300 * 1024  // 原图本来就小又是常见格式，原样收下，不再重编码一遍
var ASSET_CACHE_MAX = 24           // 内存里最多留这些张，够一屏气泡来回重画

var ASSET_FAIL_TYPE = '请选择图片文件'
var ASSET_FAIL_READ = '图片读取失败，请换一张'

var _assetSeq = 0
var _assetCache = {}               // id → Data URL
var _assetOrder = []               // 进缓存的先后，超额时从头丢

function assetKey(id) {
  return ASSET_PREFIX + id
}

// ===== 读本地文件 =====
// File → { data, w, h }：data 是压缩后的 Data URL，w/h 是它的像素尺寸，
// 调用方拿 w/h 让位置先按比例占住，图慢一拍填进来时不会跳版。
// 失败走 fail(msg)，msg 是能直接弹给用户的一句话
function assetRead(file, done, fail) {
  if (!file) return
  if (String(file.type).indexOf('image/') !== 0) { fail(ASSET_FAIL_TYPE); return }

  var reader = new FileReader()
  reader.onload = function() {
    assetShrink(String(reader.result), file, done, fail)
  }
  reader.onerror = function() { fail(ASSET_FAIL_READ) }

  try {
    reader.readAsDataURL(file)
  } catch (e) {
    fail(ASSET_FAIL_READ)
  }
}

// 缩不动就原样收下：canvas 被限制、或原图本来就够小时，宁可存大一点也不能让用户白选一次
function assetShrink(src, file, done, fail) {
  var img = new Image()

  img.onload = function() {
    var w = img.naturalWidth || img.width
    var h = img.naturalHeight || img.height
    if (!w || !h) { fail(ASSET_FAIL_READ); return }

    var scale = Math.min(1, ASSET_MAX_SIDE / Math.max(w, h))
    var keep = /^image\/(png|jpeg|webp)$/.test(String(file.type))
    if (scale === 1 && keep && file.size <= ASSET_KEEP_BYTES) {
      done({ data: src, w: w, h: h })
      return
    }

    var ow = Math.max(1, Math.round(w * scale))
    var oh = Math.max(1, Math.round(h * scale))
    try {
      var canvas = document.createElement('canvas')
      canvas.width = ow
      canvas.height = oh
      var ctx = canvas.getContext('2d')
      if (ctx) {
        // JPEG 没有透明通道，不铺底的话 PNG 的透明区会变成黑块
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, ow, oh)
        ctx.drawImage(img, 0, 0, ow, oh)
        var out = canvas.toDataURL('image/jpeg', ASSET_QUALITY)
        if (out && out.indexOf('data:image/') === 0) { done({ data: out, w: ow, h: oh }); return }
      }
    } catch (e) {
      // 落到下面用原图
    }
    done({ data: src, w: w, h: h })
  }

  img.onerror = function() { fail(ASSET_FAIL_READ) }
  img.src = src
}

// ===== 存取 =====
// 存进去才拿得到 id，所以 done(id) 是异步的。调用方必须等它回来再写业务数据 ——
// 反过来的话图没存住，业务数据里就留下一个指向空处的 id
function assetPut(rec, done, fail) {
  if (!rec || !rec.data) { fail(); return }

  _assetSeq++
  var id = 'i' + Date.now() + '-' + _assetSeq
  storeBlobPut(assetKey(id), { data: rec.data, w: rec.w || 0, h: rec.h || 0, at: Date.now() }, function() {
    assetCachePut(id, rec.data)
    done(id)
  }, fail)
}

// 取不到一律 done('')：图没了不该把用到它的那一块整个拖垮，调用方自己决定拿什么顶上
function assetGet(id, done) {
  if (!id) { done(''); return }

  var hit = assetCacheGet(id)
  if (hit) { done(hit); return }

  storeBlobGet(assetKey(id), function(rec) {
    var data = rec && typeof rec.data === 'string' ? rec.data : ''
    if (data) assetCachePut(id, data)
    done(data)
  }, function() { done('') })
}

// 删干净是尽力而为：失败最多留一份谁也读不到的图，不值得打扰用户
function assetDel(id) {
  if (!id) return
  assetCacheDrop(id)
  storeBlobDel(assetKey(id))
}

// ===== 填进 <img> =====
// 取图是异步的，回来时那张 <img> 可能已经被整份重画掉了 ——
// 所以要同时核对「还在文档里」与「data-asset 没换过」，认错了会把 A 的图填进 B 的位置
function assetPaint(el, id, fallback) {
  if (!el || !id) return

  var hit = assetCacheGet(id)
  if (hit) { el.src = hit; return }

  assetGet(id, function(data) {
    if (!document.contains(el)) return
    if (el.getAttribute('data-asset') !== id) return
    if (data) el.src = data
    else if (fallback) el.src = fallback
  })
}

// ===== 内存缓存 =====
// 列表每次重画都是新的 <img>，没有它就变成每滚一屏读一轮 IndexedDB
function assetCacheGet(id) {
  return Object.prototype.hasOwnProperty.call(_assetCache, id) ? _assetCache[id] : ''
}

function assetCachePut(id, data) {
  if (!Object.prototype.hasOwnProperty.call(_assetCache, id)) _assetOrder.push(id)
  _assetCache[id] = data
  while (_assetOrder.length > ASSET_CACHE_MAX) {
    var gone = _assetOrder.shift()
    if (gone !== id) delete _assetCache[gone]
  }
}

function assetCacheDrop(id) {
  if (!Object.prototype.hasOwnProperty.call(_assetCache, id)) return
  delete _assetCache[id]
  for (var i = 0; i < _assetOrder.length; i++) {
    if (_assetOrder[i] === id) { _assetOrder.splice(i, 1); return }
  }
}
