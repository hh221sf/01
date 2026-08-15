// ===== 数据存储：导出与导入 =====
// 设计与理由见 PROMPT/35_数据存储页.md §5
//
// 格式是一个**合法 JSON 文件，但一行一条记录**：
//   {"records":[
//   {"t":"head",…},
//   {"t":"kv","k":"chat.contacts","v":{…}},
//   {"t":"doc","k":"chat.msg.c1","v":[…]},
//   {"t":"blob","k":"img.i1-1","v":{…}},
//   {"t":"end"}
//   ]}
// 导出逐条拼 Blob、导入逐行读回，两头的内存峰值都只有「最大的那一条记录」。
// 不做 ZIP —— 理由见文档 §5.1，一句话：导入端也要能流，而且坏一行只该丢一条。
//
// 依赖：store.js、asset-store.js（ASSET_PREFIX）、setting-data.js（DS_MODULES /
//       dsWalkBlobs / dsCollectRefs）。因此本文件必须排在它们之后加载。

var DSIO_FORMAT = 'quphone-backup'
// 2：消息从一个 kv 键拆成一条会话一个 doc，新增 t:"doc" 记录（《39》§8.9）。
// 提这个号是为了**挡住老版本读新备份** —— dsioCheckHead() 会因此给出一句清楚的
// 「这份备份来自更新的版本」，而不是导进去一堆它不认识的记录、表现成「聊天记录没了」
var DSIO_VERSION = 2                  // 格式版本，改结构必须加一
var DSIO_HEAD = '{"records":['        // 首行，固定
var DSIO_TAIL = ']}'                  // 末行，固定

var DSIO_CHUNK = 4 * 1024 * 1024      // 导入时一次读多少字节
var DSIO_PEEK = 64 * 1024             // 只读文件头这么多字节就够认出是不是我们的备份
var DSIO_B64_CHUNK = 0x8000           // 一次 apply 全传会爆调用栈（照抄 profile-export.js）
var DSIO_MERGE_DEPTH = 6              // 合并递归的深度上限，防着被构造得很深的备份卡死
var DSIO_SLICE_MS = 50                // 连续干这么久就让一次主线程，让界面有机会重绘
var DSIO_TEXT_MAX = 32 * 1024 * 1024  // 没有 TextDecoder 时只能整份读，超过这个就不收

// 旧版备份里聊天记录那一条 kv 的键名。与 chat-msg.js 的 CV_MSG_KEY 是同一个 ——
// 那份在 chat-core 包里，从设置页导入时它多半还没加载，这里只好照抄一份
var DSIO_LEGACY_MSG_KEY = 'chat.messages'

var _dsioMiss = {}                    // storeGet 的哨兵：用它区分「键不存在」和「值就是 null」

function dsioHasKey(k) {
  return storeGet(k, _dsioMiss) !== _dsioMiss
}

function dsioIsObj(v) {
  return !!v && typeof v === 'object' && Object.prototype.toString.call(v) !== '[object Array]'
}

function dsioIsArr(v) {
  return Object.prototype.toString.call(v) === '[object Array]'
}

function dsioHas(o, k) {
  return Object.prototype.hasOwnProperty.call(o, k)
}

// ===== base64（只给字体字模用）=====
// blob 仓库里只有 font.* 是真二进制（ArrayBuffer），JSON 装不下，只能转 base64。
// 其余（img.* 的 Data URL、beauty.* 的 Data URL 字符串）本来就是字符串，原样进 JSON
function dsioB64(buf) {
  var bytes = new Uint8Array(buf)
  var s = ''
  for (var i = 0; i < bytes.length; i += DSIO_B64_CHUNK) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + DSIO_B64_CHUNK))
  }
  return btoa(s)
}

function dsioUnb64(b64) {
  var bin = atob(String(b64 || ''))
  var bytes = new Uint8Array(bin.length)
  for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes.buffer
}

// ===== 导出 =====
// 选中的模块要带走哪些键。图片是跟着引用走的，不是跟着模块走的 ——
// 只勾「聊天」不勾「图片资产」，导出的也得是「消息 + 它引用的那些照片」，
// 否则恢复回来是一堆裂图
// 异步：doc 仓库的键要走一趟游标才拿得到（《39》§8.9 ②）
function dsioPlan(modIds, done, fail) {
  var pick = {}
  var i
  for (i = 0; i < modIds.length; i++) pick[modIds[i]] = true

  var kvKeys = []
  var prefixes = []
  var docPrefixes = []
  for (i = 0; i < DS_MODULES.length; i++) {
    var m = DS_MODULES[i]
    if (!pick[m.id]) continue
    for (var j = 0; j < m.kv.length; j++) {
      if (dsioHasKey(m.kv[j])) kvKeys.push(m.kv[j])
    }
    for (var p = 0; p < m.blob.length; p++) prefixes.push(m.blob[p])
    if (m.doc) {
      for (var d = 0; d < m.doc.length; d++) docPrefixes.push(m.doc[d])
    }
  }

  // 没登记在 DS_MODULES 里的键**一律一起导出**，不管勾了哪几个模块。
  // 备份工具的默认必须是「宁可多带，不可静默丢」—— 有人加了新键忘了登记的话，
  // 它不属于任何模块，按勾选走就永远不会进备份，等用户恢复时才发现，那时已经晚了。
  // dsScan() 那条 console.warn 是提醒开发者，这里是兜住用户
  var all = storeKeys()
  for (i = 0; i < all.length; i++) {
    if (dsKvOwner(all[i]) === DS_OTHER.id) kvKeys.push(all[i])
  }

  // doc 那一半同一条规矩：勾中的模块按前缀带走，**没登记前缀的一律一起带走**。
  // storeKeys() 只看得见 kv，doc 仓库在它眼里根本不存在 —— 不补这一趟，
  // 导出的备份里会一条消息都没有，而且不报任何错
  storeDocKeys('', function(allDocs) {
    var docKeys = []
    for (var k = 0; k < allDocs.length; k++) {
      var owner = dsDocOwner(allDocs[k])
      if (owner === DS_OTHER.id) { docKeys.push(allDocs[k]); continue }
      if (!pick[owner]) continue
      docKeys.push(allDocs[k])
    }
    done({ kvKeys: kvKeys, prefixes: prefixes, docKeys: docKeys })
  }, function() {
    // 列不出 doc 键就整趟作废：宁可导不出来，也不能导出一份缺了聊天记录的备份
    if (fail) fail('读取聊天记录失败，请重试')
  })
}

// 一条一条读 doc 交给 onDoc(key, value)，读完调 done()。
// **读完就丢，全程不驻留** —— 「内存峰值只有最大的那一条记录」这条设计靠的就是它
function dsioWalkDocs(keys, onDoc, done, alive) {
  step(0)

  function step(i) {
    if (alive && !alive()) return
    if (i >= keys.length) { done(); return }
    storeDocGet(keys[i], function(v) {
      if (v !== null && v !== undefined) onDoc(keys[i], v)
      step(i + 1)
    }, function() { step(i + 1) })
  }
}

function dsioWantBlob(key, plan, refs) {
  for (var i = 0; i < plan.prefixes.length; i++) {
    if (key.indexOf(plan.prefixes[i]) === 0) return true
  }
  // 勾了「图片资产」的话 img. 已经在 prefixes 里，全都要；没勾就只带被引用到的那些
  if (key.indexOf(ASSET_PREFIX) === 0 && refs[key.slice(ASSET_PREFIX.length)]) return true
  // 没登记的前缀一律带走，理由同 dsioPlan 里那段
  if (dsBlobOwner(key) === DS_OTHER.id) return true
  return false
}

function dsioBlobRec(key, v) {
  if (dsioIsObj(v) && v.buf && typeof v.buf.byteLength === 'number') {
    return { t: 'blob', k: key, enc: 'b64', v: { b64: dsioB64(v.buf), mime: v.mime || '' } }
  }
  return { t: 'blob', k: key, v: v }
}

// onProg(已处理条数)；done(blob, info)；alive() 返回 false 就整趟作废
// **全程不拼大字符串**：每条记录 stringify 完立刻变成 Blob 推进数组，
// 最后 new Blob(parts) 只是把这些句柄串起来，不拷贝内容
function dsioExport(modIds, onProg, done, fail, alive) {
  dsioPlan(modIds, function(plan) {
    dsioExportRun(modIds, plan, onProg, done, fail, alive)
  }, fail)
}

// 顺序是 kv 行 → doc 行 → blob 行，**doc 只走一趟**：
// 每读到一条就立刻 stringify 成记录推进 parts（随即可以丢掉），
// 顺手把它引用到的 assetId 挑进 refs 表。走完 doc 才开始走 blob——
// refs 只在走 blob 时才用得上，正好来得及（《39》§8.9 ③）。
//
// 绝不能先把所有 doc 读进内存收集 refs 再回头导出：那正好破掉
// 「内存峰值只有最大的那一条记录」这条设计
function dsioExportRun(modIds, plan, onProg, done, fail, alive) {
  var parts = []
  var n = 0
  var refs = dsCollectRefs(plan.kvKeys)      // kv 那一半的引用先收着

  // last 为 true 表示这是最后一条，不带逗号 —— 带了整份文件就不是合法 JSON 了。
  // 不要写成 (tail || ',')：传进来的空串是 falsy，会被那个 || 换回逗号
  function line(obj, last) {
    parts.push(new Blob([JSON.stringify(obj) + (last ? '' : ',') + '\n']))
  }

  parts.push(new Blob([DSIO_HEAD + '\n']))
  line({
    t: 'head',
    format: DSIO_FORMAT,
    version: DSIO_VERSION,
    createdAt: Date.now(),
    modules: modIds
  })

  for (var i = 0; i < plan.kvKeys.length; i++) {
    line({ t: 'kv', k: plan.kvKeys[i], v: storeGet(plan.kvKeys[i], null) })
    n++
  }
  onProg(n)

  var docN = 0
  dsioWalkDocs(plan.docKeys, function(key, value) {
    line({ t: 'doc', k: key, v: value })
    n++
    docN++
    var take = dsDocRefTaker(key)             // ① 写记录 ② 顺手挑 assetId，同一趟
    if (take) take(value, refs)
    onProg(n)
  }, function() {
    var blobN = 0
    dsWalkBlobs({
      alive: alive,
      step: function(key, value) {
        if (!dsioWantBlob(key, plan, refs)) return
        line(dsioBlobRec(key, value))
        n++
        blobN++
      },
      tick: function() { onProg(n) },
      done: function() {
        // 末条不带逗号，它同时是「文件没被截断」的凭据，导入时靠它判断完整性
        line({ t: 'end' }, true)
        parts.push(new Blob([DSIO_TAIL]))
        done(new Blob(parts, { type: 'application/json' }), {
          mods: modIds.length,
          kv: plan.kvKeys.length + docN,
          blob: blobN
        })
      },
      fail: fail
    })
  }, alive)
}

// ===== 存文件 =====
function dsioIsIOS() {
  var ua = navigator.userAgent || ''
  // iPadOS 会伪装成 Mac，只能靠触点数认出来
  return /iPad|iPhone|iPod/i.test(ua) ||
         (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

function dsioFileName() {
  var d = new Date()
  function p(n) { return n < 10 ? '0' + n : String(n) }
  return 'QU PHONE 备份 - ' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
         ' ' + p(d.getHours()) + p(d.getMinutes()) + '.json'
}

// ⚠️ 必须在用户点击的**同步路径**里调。异步等待之后用户激活（user activation）已经过期，
// iOS 上 navigator.share 会抛异常、a[download] 会变成直接导航走把应用页面顶掉。
// 这就是为什么导出是两段式：先生成 Blob 弹窗，再由用户点「保存」才走到这里
// what 是这份文件在提示里怎么称呼，留空是「备份文件」—— 语音条的下载也走这里，
// 那边存的是一条 mp3，提示里说「备份文件」就对不上了
function dsioSave(blob, name, done, fail, what) {
  if (dsioIsIOS() && navigator.share && navigator.canShare) {
    var file = null
    try {
      // 类型跟着 blob 走：写死 json 的话，分享出去的 mp3 会被系统当成一份文本
      file = new File([blob], name, { type: blob.type || 'application/octet-stream' })
    } catch (e) {
      file = null
    }
    if (file && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file] }).then(function() {
        done('已打开系统分享，请选择「存储到文件」')
      }, function(err) {
        // 用户自己点了取消就安静收手，不要退回去强行下载
        if (err && err.name === 'AbortError') { done(''); return }
        fail('系统分享没能打开，请在 Safari 里重试')
      })
      return
    }
  }

  var url = URL.createObjectURL(blob)
  var a = document.createElement('a')
  a.href = url
  a.download = name
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(function() { URL.revokeObjectURL(url) }, 1000)
  done('已开始下载' + (what || '备份文件'))
}

// ===== 读回 =====
// 一行一条记录，所以坏一行只丢一条。
// 返回 { frame: true } 首尾的框架行 / { bad: true } 这行坏了 / { rec: 记录 }。
// **必须把「框架行」和「坏行」分开**：两者都不是记录，但坏行意味着用户丢了数据，
// 得计进 stat.bad 报出来；混成一个 null 的话，丢数据这件事就被静默吞掉了
function dsioParseLine(line) {
  var s = line.replace(/^\s+/, '').replace(/[\s,]+$/, '')
  if (!s || s === DSIO_HEAD || s === DSIO_TAIL) return { frame: true }
  try {
    return { rec: JSON.parse(s) }
  } catch (e) {
    return { bad: true }
  }
}

function dsioCheckHead(rec) {
  if (!rec || rec.format !== DSIO_FORMAT) return '这不是 QU PHONE 的备份文件'
  if (typeof rec.version === 'number' && rec.version > DSIO_VERSION) {
    return '这份备份来自更新的版本，当前版本读不了'
  }
  return ''
}

// 只读文件开头一小段，认出格式并把头部信息拿回来给用户确认。
// 这里可以直接 readAsText：头部就在最前面两百字节内，64KB 边界切坏了也影响不到它
function dsioPeek(file, done, fail) {
  var r = new FileReader()
  r.onerror = function() { fail('文件读取失败') }
  r.onload = function() {
    var lines = String(r.result).split('\n')
    for (var i = 0; i < lines.length; i++) {
      var rec = dsioParseLine(lines[i]).rec
      if (!rec || rec.t !== 'head') continue
      var bad = dsioCheckHead(rec)
      if (bad) { fail(bad); return }
      done(rec)
      return
    }
    fail('这不是 QU PHONE 的备份文件')
  }
  try {
    r.readAsText(file.slice(0, DSIO_PEEK))
  } catch (e) {
    fail('文件读取失败')
  }
}

// 逐块读、逐行吐。onLine(line, next) —— 处理完必须调 next()，
// 因为写 blob 是异步的，不调的话下一行会插到它前面去
function dsioReadLines(file, onLine, done, fail) {
  var off = 0
  var buf = ''
  var useDec = typeof TextDecoder === 'function'
  var dec = null

  if (useDec) {
    dec = new TextDecoder('utf-8')
  } else if (file.size > DSIO_TEXT_MAX) {
    // 没有 TextDecoder 就只能整份读进来，那正是这套设计要避免的事
    fail('这台设备的浏览器太旧，读不了这么大的备份文件')
    return
  }

  // 逐行走，但**同步的那些行走 while 循环、不递归**。
  // onLine 的 next() 可能同步调（kv 行）也可能异步调（blob 行要等 IndexedDB），
  // 所以这里是个 trampoline：同步回来就继续循环，异步回来就重新进循环。
  //
  // 不要退回「每 N 行 setTimeout 一次」那种写法：一是同步行会一路递归堆栈，
  // 二是页面切到后台时浏览器把 setTimeout 限流到 1 秒一次，几千行就变成几分钟。
  // 让出主线程按**耗时**算，不按行数算 —— 要的是别卡住界面，不是别超过多少行
  function runLines(lines, after) {
    var i = 0
    var t0 = Date.now()

    function step() {
      while (i < lines.length) {
        if (Date.now() - t0 > DSIO_SLICE_MS) {
          t0 = Date.now()
          setTimeout(step, 0)
          return
        }

        var line = lines[i++]
        var inCall = true        // 还在 onLine 里面
        var came = false         // next() 已经回来了

        onLine(line, function() {
          // 同步回调：只做个标记就返回，让下面的 while 接着跑，不从这里递归下去
          if (inCall) { came = true; return }
          step()                 // 异步回调：从这里重新驱动循环
        })

        inCall = false
        if (!came) return        // onLine 是异步的，等它调 next
      }
      after()
    }

    step()
  }

  function nextChunk() {
    if (off >= file.size) {
      // 文件末尾可能没有换行，缓冲里剩的那一段也是一行
      var rest = buf
      buf = ''
      runLines(rest ? [rest] : [], done)
      return
    }

    var end = Math.min(file.size, off + DSIO_CHUNK)
    var slice = file.slice(off, end)   // O(1)，切出来还是句柄，一个字节都没读
    off = end

    var r = new FileReader()
    r.onerror = function() { fail('文件读取失败') }
    r.onload = function() {
      var text
      try {
        // ⚠️ { stream: true } 不是可选项：4MB 的块边界必然会切在某个汉字中间
        //（UTF-8 一个汉字 3 字节），不开流模式会解出一个替换字符，
        // 数据静默损坏、不报错，等用户发现时已经无从追查
        text = useDec ? dec.decode(new Uint8Array(r.result), { stream: true }) : String(r.result)
      } catch (e) {
        fail('文件解码失败')
        return
      }
      buf += text
      var lines = buf.split('\n')
      buf = lines.pop()                // 最后一段可能是被块边界切断的半行，留给下一轮
      runLines(lines, nextChunk)
    }

    try {
      if (useDec) r.readAsArrayBuffer(slice)
      else r.readAsText(slice)
    } catch (e) {
      fail('文件读取失败')
    }
  }

  nextChunk()
}

// ===== 合并 =====
// 一句话：**备份优先**。数组按 id 并、对象逐键递归，其余直接用备份那份
function dsioIdOf(v) {
  if (!dsioIsObj(v)) return null
  if (typeof v.id === 'string' && v.id) return v.id
  if (typeof v.id === 'number') return String(v.id)
  return null
}

function dsioMergeById(oldA, newA) {
  var idx = {}
  var out = []
  var i, k

  for (i = 0; i < oldA.length; i++) {
    k = dsioIdOf(oldA[i])
    if (k === null) return newA        // 元素没有 id 就认不出人，整份用备份的
    idx[k] = out.length
    out.push(oldA[i])
  }
  for (i = 0; i < newA.length; i++) {
    k = dsioIdOf(newA[i])
    if (k === null) return newA
    if (dsioHas(idx, k)) out[idx[k]] = newA[i]
    else {
      idx[k] = out.length
      out.push(newA[i])
    }
  }
  return out
}

function dsioMerge(oldV, newV, depth) {
  if (depth > DSIO_MERGE_DEPTH) return newV
  if (dsioIsArr(oldV) && dsioIsArr(newV)) return dsioMergeById(oldV, newV)

  if (dsioIsObj(oldV) && dsioIsObj(newV)) {
    var out = {}
    var k
    for (k in oldV) {
      if (dsioHas(oldV, k)) out[k] = oldV[k]
    }
    for (k in newV) {
      if (!dsioHas(newV, k)) continue
      out[k] = dsioHas(oldV, k) ? dsioMerge(oldV[k], newV[k], depth + 1) : newV[k]
    }
    return out
  }

  return newV
}

// ===== 导入 =====
// mode: 'over' 覆盖 / 'merge' 合并。onProg(已写条数)；done(stat)
// 调用方拿到 done 之后**必须重载页面**：各模块自己还缓着 _pfChars / _cvAll 这些状态，
// 只写存储不重载，用户随手一存就把刚导入的覆盖回去了
function dsioImport(file, mode, onProg, done, fail, alive) {
  var stat = { added: 0, merged: 0, skipped: 0, blob: 0, doc: 0, legacy: 0, bad: 0, whole: false }
  var over = mode === 'over'
  var headSeen = false
  var stopped = false

  function dead() {
    if (stopped) return true
    if (alive && !alive()) { stopped = true; return true }
    return false
  }

  function writeKv(rec) {
    if (typeof rec.k !== 'string' || !rec.k) { stat.bad++; return }

    if (over || !dsioHasKey(rec.k)) {
      storeSet(rec.k, rec.v)
      stat.added++
      return
    }
    storeSet(rec.k, dsioMerge(storeGet(rec.k, null), rec.v, 0))
    stat.merged++
  }

  // doc 的合并语义与 kv 一致：备份优先、数组按 id 并。
  // 一条会话本身就是一个带 id 的数组，直接走 dsioMergeById —— 比老结构还少一层嵌套，
  // 同一条消息不会因为两边都有而重复
  // 老备份里聊天记录是一条 {"t":"kv","k":"chat.messages"}（《39》§8.9 ⑤）。
  // **绝不能照老路写回 kv** —— 写回去之后库里躺着一份再也没人读的数据，
  // 用户看到的是「导入成功，聊天记录没了」。
  // 走和迁移同一个拆分函数（cvImportLegacy）拆成 doc + 索引；拆分逻辑只有那一份，
  // 写两份必然慢慢走形，而走形的代价是用户的聊天记录。
  //
  // 那个函数在 chat-core 包里，从设置页导入时多半还没加载 —— 当场把它拉进来。
  // 逐行处理本来就支持异步（blob 那一路就是），这里照着来
  function writeLegacyMsgs(rec, next) {
    function split() {
      stat.legacy += cvImportLegacy(rec.v)
      stat.added++
      next()
    }
    if (typeof cvImportLegacy === 'function') { split(); return }
    if (typeof qpLoad !== 'function') { stat.bad++; next(); return }
    qpLoad('chat-core', function() {
      if (typeof cvImportLegacy === 'function') split()
      else { stat.bad++; next() }
    }, function() { stat.bad++; next() })
  }

  function writeDoc(rec, next) {
    if (typeof rec.k !== 'string' || !rec.k) { stat.bad++; next(); return }
    if (over) {
      if (storeDocSet(rec.k, rec.v)) stat.doc++
      else stat.bad++
      next()
      return
    }
    storeDocGet(rec.k, function(had) {
      var merged = had ? dsioMerge(had, rec.v, 0) : rec.v
      if (storeDocSet(rec.k, merged)) stat.doc++
      else stat.bad++
      next()
    }, function() {
      if (storeDocSet(rec.k, rec.v)) stat.doc++
      else stat.bad++
      next()
    })
  }

  function writeBlob(rec, next) {
    if (typeof rec.k !== 'string' || !rec.k) { stat.bad++; next(); return }

    var value
    try {
      value = rec.enc === 'b64'
        ? { buf: dsioUnb64(rec.v && rec.v.b64), mime: (rec.v && rec.v.mime) || '' }
        : rec.v
    } catch (e) {
      stat.bad++
      next()
      return
    }

    function put() {
      storeBlobPut(rec.k, value, function() {
        stat.blob++
        next()
      }, function() {
        stat.bad++
        next()
      })
    }

    if (over) { put(); return }
    // 合并时本机已有这个键就跳过：图片按 id 存，同 id 必然是同一张
    storeBlobGet(rec.k, function(had) {
      if (had) { stat.skipped++; next(); return }
      put()
    }, put)
  }

  function onLine(line, next) {
    if (dead()) return                  // 不调 next，整趟就此停住

    var got = dsioParseLine(line)
    if (got.frame) { next(); return }
    if (got.bad) { stat.bad++; next(); return }
    var rec = got.rec
    if (!rec || typeof rec !== 'object') { stat.bad++; next(); return }

    if (rec.t === 'head') {
      var bad = dsioCheckHead(rec)
      if (bad) { stopped = true; fail(bad); return }
      headSeen = true
      next()
      return
    }
    if (!headSeen) { next(); return }    // 头都没读到就先别往库里写
    if (rec.t === 'end') { stat.whole = true; next(); return }
    if (rec.t === 'blob') { writeBlob(rec, next); return }
    if (rec.t === 'doc') { writeDoc(rec, next); return }
    if (rec.t === 'kv' && rec.k === DSIO_LEGACY_MSG_KEY) { writeLegacyMsgs(rec, next); return }
    if (rec.t === 'kv') { writeKv(rec) }
    onProg(stat.added + stat.merged + stat.blob)
    next()
  }

  dsioReadLines(file, onLine, function() {
    if (stopped) return
    if (!headSeen) { fail('这不是 QU PHONE 的备份文件'); return }
    // kv 与 doc 都是攒着批量落盘的（共用同一个 flush），必须等它真的写完再让调用方 reload
    storeFlush(function() { done(stat) })
  }, function(msg) {
    if (stopped) return
    stopped = true
    fail(msg)
  })
}
