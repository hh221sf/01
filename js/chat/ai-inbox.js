// ===== 魔法棒的信箱 =====
// 设计与理由见 PROMPT/28_聊天回复提示词（正式）.md §12。
//
// 页面与 Service Worker 共用这一份，所以**这个文件里不许出现 window / document**：
// service.js 靠 importScripts() 把它拉进去，两边必须是同一个库名、同一张表。
//
// 里面只放「回来的那一封原始响应」，绝不放 API key、地址与请求体。
// 也绝不碰主库 quphone —— 那边是「整份内存镜像 + 整键回写」，两个写者会互相抹掉。

var AI_DB = 'quphone-ai'
var AI_DB_VERSION = 1
var AI_INBOX = 'inbox'

function aiInboxOpen(done, fail) {
  var req
  try {
    req = indexedDB.open(AI_DB, AI_DB_VERSION)
  } catch (e) {
    fail()
    return
  }
  req.onupgradeneeded = function() {
    var db = req.result
    if (!db.objectStoreNames.contains(AI_INBOX)) db.createObjectStore(AI_INBOX, { keyPath: 'jobId' })
  }
  req.onsuccess = function() { done(req.result) }
  req.onerror = function() { fail() }
  req.onblocked = function() { fail() }
}

// 投一封信。等事务完成才算数：请求成功只说明进了事务，配额超了还会整个回滚
function aiInboxPut(row, done, fail) {
  aiInboxOpen(function(db) {
    var tx
    try {
      tx = db.transaction(AI_INBOX, 'readwrite')
      tx.objectStore(AI_INBOX).put(row)
    } catch (e) {
      fail()
      return
    }
    tx.oncomplete = function() { done() }
    tx.onabort = function() { fail() }
    tx.onerror = function() { fail() }
  }, fail)
}

// 把信全部取走。读和删在同一个事务里，且等删干净落定了才交出去 ——
// 开着两个标签页时只会有一个取到，落库也就只会发生一次。
// 代价是「取走了、还没落库」时页面猝死会丢这一轮：丢一轮好过重一轮，
// 重复落库等于往聊天记录里掺假数据，下一轮还会把它读进上下文
function aiInboxTakeAll(done) {
  aiInboxOpen(function(db) {
    var out = []
    var tx, req
    try {
      tx = db.transaction(AI_INBOX, 'readwrite')
      req = tx.objectStore(AI_INBOX).openCursor()
    } catch (e) {
      done([])
      return
    }
    req.onsuccess = function() {
      var cur = req.result
      if (!cur) return
      out.push(cur.value)
      cur['delete']()
      cur['continue']()
    }
    tx.oncomplete = function() { done(out) }
    tx.onabort = function() { done([]) }
    tx.onerror = function() { done([]) }
  }, function() { done([]) })
}
