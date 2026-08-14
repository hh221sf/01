// Service Worker：不缓存任何东西，只做两件事 —— 满足 Android 安装条件，
// 以及在页面被浏览器回收之后替它把魔法棒那一轮跑完（PROMPT/28 §12）。
// 千万不要在这里加 caches.open / cache-first —— 那是所有「改了代码用户看不到」的根源。
//
// 它只是个信使：把请求发出去，把回来的原样投进信箱。**不解析、不落库** ——
// 那两件事的规则只该有一份实现，搬一半过来就会有两套慢慢走形的版本。
importScripts('js/chat/ai-inbox.js?v=1.0.0')

self.addEventListener('install', function(event) {
  event.waitUntil(self.skipWaiting())      // 新版本立即上位，不等旧的退出
})

self.addEventListener('activate', function(event) {
  event.waitUntil(self.clients.claim())    // 立即接管已打开的页面
})

// 页面把「这一轮」交过来时，请求体已经拼好了。
// waitUntil 是让本 worker 别在半路被回收的唯一手段
self.addEventListener('message', function(event) {
  var job = event.data
  if (!job || job.type !== 'ai-run' || !job.jobId) return
  event.waitUntil(aiRun(job))
})

function aiRun(job) {
  return aiSend(job).then(function(row) {
    row.jobId = job.jobId
    row.contactId = job.contactId
    row.at = Date.now()
    return new Promise(function(resolve) {
      // 投不进去也要按门铃：页面那边有过期清扫，等着比永远等下去强
      aiInboxPut(row, resolve, resolve)
    })
  }).then(function() {
    return aiRing(job)
  })
}

// 超时时长由页面给，不在这里再写一个数 —— 两处各写一个迟早对不上。
// 非 2xx 的正文一个字都不存：那里面可能带着 key
function aiSend(job) {
  var done = false
  return new Promise(function(resolve) {
    function settle(row) {
      if (done) return
      done = true
      resolve(row)
    }

    // 兜一个默认值：换代那一下，旧页面发来的消息里可能还没有这个字段
    setTimeout(function() { settle({ ok: false, status: 0, text: '' }) }, job.timeout || 60000)

    var headers = { 'Content-Type': 'application/json', Accept: 'application/json' }
    // 内置渠道没有 key，空着就别发这个头（与 chat-ai.js 的页内直发同一条规矩）
    if (job.key) headers.Authorization = 'Bearer ' + job.key

    fetch(job.url, {
      method: 'POST',
      headers: headers,
      body: job.body
    }).then(function(res) {
      return res.text().then(function(text) {
        settle({ ok: !!res.ok, status: res.status, text: res.ok ? text : '' })
      })
    })['catch'](function() {
      settle({ ok: false, status: 0, text: '' })
    })
  })
}

// 只按门铃，不递正文：正文走两条路的话，两个标签页会各落一遍
function aiRing(job) {
  return self.clients.matchAll({ includeUncontrolled: true, type: 'window' }).then(function(list) {
    for (var i = 0; i < list.length; i++) {
      list[i].postMessage({ type: 'ai-done', jobId: job.jobId, contactId: job.contactId })
    }
  })
}
