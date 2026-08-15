// ===== 本地存储 =====
// 设计与理由见 PROMPT/12_本地存储.md
// 全部数据都在 IndexedDB，不使用 localStorage。
//
// 对外仍然是同步接口：开机先把 kv 仓库整个读进内存，之后 storeGet 只读内存，
// storeSet 写内存 + 异步落盘。所以任何读写都必须发生在 storeReady() 之后 ——
// boot.js 用它把整个启动流程挡在后面，用户能点到的时候数据一定已经就位。

var STORE_DB = 'quphone'
var STORE_DB_VERSION = 2         // 1 → 2：新增 doc 仓库（《39》§8.2）
var STORE_KV = 'kv'              // 通用键值，开机全量读进内存
var STORE_BLOB = 'blob'          // 二进制大块（字体字模），只按需读，绝不进内存镜像
// 大块的普通对象（一条会话的全部消息）。规矩照抄 blob 那一半：
// **不参与开机装载，只按需异步读**。区别只在存的是可序列化对象不是二进制，
// 而且要能按前缀列键。为什么要有它：kv 是开机全量读进内存的，
// 把上千条消息塞进一个 kv 键，等于每次开机都把它们全搬进内存（《39》§8.1）
var STORE_DOC = 'doc'
var STORE_VERSION = 1            // 值的格式版本，对不上就当没有

// 开库卡住时不能把整个应用挡在启动页上，超时就当没有存储继续跑
var STORE_READY_TIMEOUT = 3000

var _storeDb = null
var _storeCache = {}             // kv 的内存镜像，所有同步读都读它
var _storeReady = false
var _storeDead = false           // 无痕模式 / 禁用存储：应用照常跑，只是不留数据
var _storeWaiting = []
var _storeDirty = {}             // 待落盘的键
var _storeFlushTimer = null

// doc 仓库的待写缓冲：storeDocSet 收下的值先躺在这里，与 kv 共用同一个 flush。
// 它只装「这一轮还没落盘的」，落完就清空 —— **不是内存镜像**，不许拿它当缓存读
var _storeDocPending = {}
var _storeDocDel = {}            // 待删的 doc 键，与上面那张表互斥

function storeHas(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key)
}

// ===== 开库与装载「解析期就开始，只跑一次」=====
function storeInit() {
  if (!window.indexedDB) { storeGiveUp(); return }

  var req
  try {
    req = window.indexedDB.open(STORE_DB, STORE_DB_VERSION)
  } catch (e) {
    storeGiveUp()
    return
  }

  // 老库升级与新库首建走同一条路：一律「没有才建」。
  // 版本号从 1 升到 2 时，老用户在这里补出 doc 仓库，原有两个仓库一个字都不动
  req.onupgradeneeded = function() {
    var db = req.result
    if (!db.objectStoreNames.contains(STORE_KV)) db.createObjectStore(STORE_KV)
    if (!db.objectStoreNames.contains(STORE_BLOB)) db.createObjectStore(STORE_BLOB)
    if (!db.objectStoreNames.contains(STORE_DOC)) db.createObjectStore(STORE_DOC)
  }
  req.onsuccess = function() {
    _storeDb = req.result
    storeHydrate()
  }
  req.onerror = function() { storeGiveUp() }
  req.onblocked = function() { storeGiveUp() }

  setTimeout(function() {
    if (!_storeReady) storeGiveUp()
  }, STORE_READY_TIMEOUT)
}

// 用游标而不是 getAll()：老 WebView 上 getAll 不一定有，游标是 IndexedDB 的地基
function storeHydrate() {
  var tx, req
  try {
    tx = _storeDb.transaction(STORE_KV, 'readonly')
    req = tx.objectStore(STORE_KV).openCursor()
  } catch (e) {
    storeGiveUp()
    return
  }

  req.onsuccess = function() {
    var cur = req.result
    if (!cur) { storeSettle(); return }
    var box = cur.value
    // 版本不符只是不用它，不删 —— 静默丢数据比留个读不懂的键更糟
    if (box && box.v === STORE_VERSION) _storeCache[String(cur.key)] = box.d
    cur['continue']()
  }
  req.onerror = function() { storeGiveUp() }
  tx.onabort = function() { storeGiveUp() }
}

function storeGiveUp() {
  _storeDead = true
  _storeDb = null
  storeSettle()
}

function storeSettle() {
  if (_storeReady) return        // 超时与成功可能都到，只认第一次
  _storeReady = true

  var list = _storeWaiting
  _storeWaiting = []
  for (var i = 0; i < list.length; i++) list[i]()
}

// 数据就绪后回调；已经就绪就当场执行。存储不可用时同样会回调，只是读什么都是空
function storeReady(cb) {
  if (typeof cb !== 'function') return
  if (_storeReady) { cb(); return }
  _storeWaiting.push(cb)
}

// ===== 同步读写 =====
function storeGet(key, fallback) {
  // 就绪前读一定是空值，属于加载顺序写错了，必须报出来而不是静默返回兜底值
  if (!_storeReady) {
    console.error('storeGet: 存储未就绪就读「' + key + '」，把调用挪进 storeReady()')
    return fallback
  }
  return storeHas(_storeCache, key) ? _storeCache[key] : fallback
}

// 返回值只代表「收下了」，不代表已经落盘 —— 真正的写在下一个 tick，
// 失败由 storeWriteFailed() 事后提示。存储不可用时才会当场返回 false。
function storeSet(key, value) {
  if (!_storeReady) {
    console.error('storeSet: 存储未就绪就写「' + key + '」，把调用挪进 storeReady()')
    return false
  }
  if (_storeDead) return false

  // 快照一份再存：调用方拿着同一个对象继续改时，内存镜像不能跟着变。
  // 顺带把「值不可序列化」挡在这里，与原来 JSON.stringify 的行为一致
  var snap
  try {
    snap = JSON.parse(JSON.stringify(value))
  } catch (e) {
    return false
  }

  _storeCache[key] = snap
  storeMarkDirty(key)
  return true
}

function storeRemove(key) {
  if (!_storeReady || _storeDead) return
  delete _storeCache[key]
  storeMarkDirty(key)
}

// ===== 落盘 =====
function storeMarkDirty(key) {
  _storeDirty[key] = true
  if (_storeFlushTimer !== null) return
  // 同一个 tick 里的多次写合成一个事务。不做长防抖 —— 拖得越久，关页面时丢的越多
  _storeFlushTimer = setTimeout(storeFlush, 0)
}

// done 可选：落盘真正结束（成功或失败）之后才调。
// 数据存储页导入完要紧接着重载页面，没有它就只能赌那一个 tick 的防抖跑赢 reload。
// 必须判类型 —— 它同时挂在 pagehide 上，那里传进来的是 Event 不是回调
function storeFlush(done) {
  var cb = typeof done === 'function' ? done : null

  if (_storeFlushTimer !== null) {
    clearTimeout(_storeFlushTimer)
    _storeFlushTimer = null
  }
  if (!_storeDb) { if (cb) cb(); return }

  var keys = []
  for (var k in _storeDirty) {
    if (storeHas(_storeDirty, k)) keys.push(k)
  }
  _storeDirty = {}

  // doc 那一半：待写与待删各收一张表，落盘之后一起清空
  var docPut = _storeDocPending
  var docDel = _storeDocDel
  _storeDocPending = {}
  _storeDocDel = {}

  var docKeys = []
  var dk
  for (dk in docPut) { if (storeHas(docPut, dk)) docKeys.push(dk) }
  for (dk in docDel) { if (storeHas(docDel, dk)) docKeys.push(dk) }

  if (!keys.length && !docKeys.length) { if (cb) cb(); return }

  var tx
  try {
    // kv 与 doc 在**同一个事务**里落：一条消息落库同时要写 doc（正文）与 kv（索引），
    // 分两个事务的话中途失败会留下「索引说有 101 条、正文只有 100 条」这种对不上的库
    var names = docKeys.length ? [STORE_KV, STORE_DOC] : STORE_KV
    tx = _storeDb.transaction(names, 'readwrite')
    var store = tx.objectStore(STORE_KV)
    for (var i = 0; i < keys.length; i++) {
      if (storeHas(_storeCache, keys[i])) store.put({ v: STORE_VERSION, d: _storeCache[keys[i]] }, keys[i])
      else store['delete'](keys[i])
    }
    if (docKeys.length) {
      var ds = tx.objectStore(STORE_DOC)
      for (dk in docPut) {
        if (storeHas(docPut, dk)) ds.put({ v: STORE_VERSION, d: docPut[dk] }, dk)
      }
      for (dk in docDel) {
        if (storeHas(docDel, dk)) ds['delete'](dk)
      }
    }
  } catch (e) {
    storeWriteFailed()
    if (cb) cb()
    return
  }

  tx.oncomplete = function() { if (cb) cb() }
  // 配额超了只报在事务上，光听 request 会把写失败当成写成功
  tx.onabort = function() { storeWriteFailed(); if (cb) cb() }
  tx.onerror = function() { storeWriteFailed(); if (cb) cb() }
}

// 同步接口早就返回过 true 了，这里只能事后提示。
// 不回滚页面状态：用户已经在别的界面上了，凭空弹回去比不一致更难理解
function storeWriteFailed() {
  if (typeof showToast === 'function') showToast('保存失败：浏览器存不下了', 2600)
  else console.error('storeFlush: 写入 IndexedDB 失败')
}

// 异步写有个窗口期：刚保存就关页面可能还没落盘。切后台 / 关闭前把待写的立刻发出去
window.addEventListener('pagehide', storeFlush)
document.addEventListener('visibilitychange', function() {
  if (document.visibilityState === 'hidden') storeFlush()
})

// ===== 只读遍历 =====
// 给数据存储页按模块统计用量用，见 PROMPT/35_数据存储页.md。
// 放在这里是因为「碰 IndexedDB 的地方全项目只有本文件一处」这条规矩。

// kv 的全部键名。读的是内存镜像，同步返回
function storeKeys() {
  var out = []
  if (!_storeReady) {
    console.error('storeKeys: 存储未就绪就读，把调用挪进 storeReady()')
    return out
  }
  for (var k in _storeCache) {
    if (storeHas(_storeCache, k)) out.push(k)
  }
  return out
}

// 走 blob 仓库的一批：从 afterKey 之后开始，最多 count 条，每条调 step(key, value)，
// 走完调 done(lastKey, n)。**n < count 就表示整个仓库走完了**，调用方靠这个判结束。
//
// 为什么分批而不是一个游标走到底：几百 MB 图片的话，一趟游标要占住主线程好几秒，
// 期间页面既不重绘也不响应，进度条是死的、点取消也没反应。分批之后调用方可以在
// 批与批之间把主线程让出去（见 setting-data.js 的 dsWalkBlobs）。
//
// 用游标而不是 getAll()：getAll 会把整个仓库一次性拉进内存。
// 同理，step 里不能留住 value —— 留住了这趟遍历的内存峰值就等于整个仓库
function storeBlobBatch(afterKey, count, step, done, fail) {
  if (!_storeDb) { fail(); return }

  var tx, req
  try {
    // afterKey 为空表示从头开始；lowerBound 的第二个参数 true = 不含 afterKey 本身
    var range = afterKey ? IDBKeyRange.lowerBound(afterKey, true) : null
    tx = _storeDb.transaction(STORE_BLOB, 'readonly')
    req = tx.objectStore(STORE_BLOB).openCursor(range)
  } catch (e) {
    fail()
    return
  }

  var n = 0
  var last = afterKey || ''
  var settled = false
  function stop(ok) {
    if (settled) return
    settled = true
    if (ok) done(last, n)
    else fail()
  }

  req.onsuccess = function() {
    if (settled) return
    var cur = req.result
    if (!cur) { stop(true); return }
    last = String(cur.key)
    n++
    // step 抛异常就当这一条没处理：让它冒出去会中断游标，done 永远不会被调，页面卡在加载态
    try {
      step(last, cur.value)
    } catch (e) {
      console.error('storeBlobBatch: step 抛异常，已跳过「' + last + '」', e)
    }
    if (n >= count) { stop(true); return }
    cur['continue']()
  }
  req.onerror = function() { stop(false) }
  tx.onabort = function() { stop(false) }
}

// ===== 批量删 =====
// kv 与 blob 在**一个事务**里删完，done 之后才算真的落盘。
// 不能改用逐个 storeRemove() + storeBlobDel()：前者攒到下一个 tick 才落盘、后者
// 一个键一个事务且不给回调，而调用方紧接着就要 reload —— 那一 reload 会把没跑完的全冲掉
function storePurge(kvKeys, blobKeys, done, fail, docKeys) {
  if (_storeDead || !_storeDb) { fail(); return }

  var tx
  try {
    tx = _storeDb.transaction([STORE_KV, STORE_BLOB, STORE_DOC], 'readwrite')

    var kvStore = tx.objectStore(STORE_KV)
    for (var i = 0; i < kvKeys.length; i++) {
      kvStore['delete'](kvKeys[i])
      delete _storeCache[kvKeys[i]]
      delete _storeDirty[kvKeys[i]]   // 待写的同名键必须一起作废，否则它会把刚删的写回来
    }

    var blobStore = tx.objectStore(STORE_BLOB)
    for (var j = 0; j < blobKeys.length; j++) blobStore['delete'](blobKeys[j])

    var docStore = tx.objectStore(STORE_DOC)
    var list = docKeys || []
    for (var d = 0; d < list.length; d++) {
      docStore['delete'](list[d])
      delete _storeDocPending[list[d]]  // 理由同 kv：待写的会把刚删的写回来
      delete _storeDocDel[list[d]]
    }
  } catch (e) {
    fail()
    return
  }

  tx.oncomplete = function() { done() }
  tx.onerror = function() { fail() }
  tx.onabort = function() { fail() }
}

// ===== 清空 =====
// 两个仓库一起清干净。**不删库** —— deleteDatabase 要等所有连接关闭，
// 页面自己还开着连接，会走 onblocked 卡在那儿。
// 内存镜像同步清空，调用方负责紧接着重载页面（各模块自己还缓着 _pfChars 这类状态）
function storeWipe(done, fail) {
  if (_storeDead || !_storeDb) { fail(); return }

  // 待落盘的写必须当场作废：清空之后它们再落一次，被清掉的键就又回来了
  if (_storeFlushTimer !== null) {
    clearTimeout(_storeFlushTimer)
    _storeFlushTimer = null
  }
  _storeDirty = {}
  _storeDocPending = {}
  _storeDocDel = {}

  var tx
  try {
    tx = _storeDb.transaction([STORE_KV, STORE_BLOB, STORE_DOC], 'readwrite')
    tx.objectStore(STORE_KV).clear()
    tx.objectStore(STORE_BLOB).clear()
    tx.objectStore(STORE_DOC).clear()
  } catch (e) {
    fail()
    return
  }

  tx.oncomplete = function() {
    _storeCache = {}
    done()
  }
  tx.onerror = function() { fail() }
  tx.onabort = function() { fail() }
}

// ===== doc 仓库 =====
// 大块的普通对象，一条会话的全部消息走这里（《39》§8.2）。
// 与 blob 同一条规矩：**不参与开机装载，只按需异步读**。
// 写走与 kv 相同的攒批 flush —— 不要另起一套落盘机制，两套迟早对不上。

function storeDocSet(key, value) {
  if (!_storeReady) {
    console.error('storeDocSet: 存储未就绪就写「' + key + '」，把调用挪进 storeReady()')
    return false
  }
  if (_storeDead) return false

  // 快照一份再存，理由与 storeSet 同：调用方拿着同一个对象继续改时，待写的那份不能跟着变
  var snap
  try {
    snap = JSON.parse(JSON.stringify(value))
  } catch (e) {
    return false
  }

  delete _storeDocDel[key]       // 同一轮里先删后写，以写为准
  _storeDocPending[key] = snap
  storeMarkDocDirty()
  return true
}

function storeDocDel(key) {
  if (!_storeReady || _storeDead) return
  delete _storeDocPending[key]   // 同一轮里先写后删，以删为准
  _storeDocDel[key] = true
  storeMarkDocDirty()
}

// 攒批用的是 kv 那一个计时器：两边共用同一趟事务，只能有一个闸
function storeMarkDocDirty() {
  if (_storeFlushTimer !== null) return
  _storeFlushTimer = setTimeout(storeFlush, 0)
}

// 读一条。**待写缓冲要先查**：刚写完就读的话，那一份还没落盘，
// 直接去库里读会读到上一版，表现是「发完消息立刻退出再进来，最后一条没了」
function storeDocGet(key, done, fail) {
  if (storeHas(_storeDocDel, key)) { done(null); return }
  if (storeHas(_storeDocPending, key)) {
    var pending = _storeDocPending[key]
    // 异步回调，与走库那条路的时序一致 —— 调用方不必为两种情况写两套
    setTimeout(function() { done(pending) }, 0)
    return
  }
  if (!_storeDb) { fail(); return }

  storeDocRun('readonly', function(store) {
    return store.get(key)
  }, function(box) {
    done(box && box.v === STORE_VERSION ? box.d : null)
  }, fail)
}

// 只走 key cursor，一个 value 都不碰 —— 给数据统计与导出用。
// 用 getAllKeys 的话老 WebView 不一定有，游标是 IndexedDB 的地基
function storeDocKeys(prefix, done, fail) {
  var out = []
  var p = prefix || ''
  // 待写的那些也算数：刚拆完还没落盘就导出的话，少了它们就是少了半份数据
  for (var k in _storeDocPending) {
    if (storeHas(_storeDocPending, k) && k.indexOf(p) === 0) out.push(k)
  }
  if (!_storeDb) { setTimeout(function() { done(out) }, 0); return }

  var tx, req
  try {
    tx = _storeDb.transaction(STORE_DOC, 'readonly')
    req = tx.objectStore(STORE_DOC).openKeyCursor()
  } catch (e) {
    fail()
    return
  }

  var settled = false
  req.onsuccess = function() {
    if (settled) return
    var cur = req.result
    if (!cur) {
      settled = true
      done(out)
      return
    }
    var key = String(cur.key)
    if (key.indexOf(p) === 0 && !storeHas(_storeDocPending, key) && !storeHas(_storeDocDel, key)) {
      out.push(key)
    }
    cur['continue']()
  }
  req.onerror = function() { if (!settled) { settled = true; fail() } }
  tx.onabort = function() { if (!settled) { settled = true; fail() } }
}

function storeDocRun(mode, work, done, fail) {
  if (!_storeDb) { fail(); return }

  var settled = false
  function finish(ok, value) {
    if (settled) return
    settled = true
    if (ok) done(value)
    else fail()
  }

  var tx, req
  try {
    tx = _storeDb.transaction(STORE_DOC, mode)
    req = work(tx.objectStore(STORE_DOC))
  } catch (e) {
    finish(false)
    return
  }

  tx.onabort = function() { finish(false) }
  tx.onerror = function() { finish(false) }
  if (mode === 'readwrite') tx.oncomplete = function() { finish(true) }
  else req.onsuccess = function() { finish(true, req.result) }
}

// ===== 二进制仓库 =====
// 字体字模这类几 MB 的东西走这里：不进内存镜像、不参与开机装载，按需读。
// work(store) 发出一个请求并返回它，done 拿到它的结果。
function storeBlobRun(mode, work, done, fail) {
  if (!_storeDb) { fail(); return }

  var settled = false
  function finish(ok, value) {
    if (settled) return
    settled = true
    if (ok) done(value)
    else fail()
  }

  var tx, req
  try {
    tx = _storeDb.transaction(STORE_BLOB, mode)
    req = work(tx.objectStore(STORE_BLOB))
  } catch (e) {
    finish(false)
    return
  }

  tx.onabort = function() { finish(false) }
  tx.onerror = function() { finish(false) }
  req.onerror = function() { finish(false) }
  // 写操作等 tx 完成才算数：请求成功只说明进了事务，事务还可能因配额被整个回滚
  if (mode === 'readwrite') tx.oncomplete = function() { finish(true) }
  else req.onsuccess = function() { finish(true, req.result) }
}

function storeBlobGet(key, done, fail) {
  storeBlobRun('readonly', function(store) {
    return store.get(key)
  }, function(v) { done(v || null) }, fail)
}

function storeBlobPut(key, value, done, fail) {
  storeBlobRun('readwrite', function(store) {
    return store.put(value, key)
  }, done, fail)
}

// 删干净是尽力而为：失败最多留一份谁也读不到的数据，不值得打扰用户
function storeBlobDel(key) {
  storeBlobRun('readwrite', function(store) {
    return store['delete'](key)
  }, function() {}, function() {})
}

storeInit()
