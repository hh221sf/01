// ===== 开屏动画 =====
// 完整标题 → 收束成线 → 进度从左到右填满 → 淡出进入主屏幕
// 视觉规格见 PROMPT/02_启动动画改版.md；加载时序见 PROMPT/39_按需加载与开机准备.md §4
//
// 与改版前最大的不同：进度条填的是**真进度**，不再是一条 900ms 的匀速动画。
// 它走完就意味着字体、主题、壁纸、图标皮肤已经全部套用完毕 ——
// 主屏在开屏层背后已经是最终的样子，淡出之后一处都不会再跳。

var BOOT_HOLD = 600           // 完整标题静止展示
var BOOT_MORPH = 320          // 标题收束成线
var BOOT_FILL_MIN = 400       // 进度条至少走这么久，缓存全热时不至于闪一下就过
var BOOT_FILL_STEP = 220      // 每次推进的补间时长，与 boot.css 里那条 transition 一致
var BOOT_COMPLETE_HOLD = 120  // 满格停顿
var BOOT_FADE = 500           // 启动层淡出
var BOOT_FONT_TIMEOUT = 800   // 等**开屏标题**字体的上限，超时就按当前渲染结果继续

// 减弱动态效果下的独立短流程
var BOOT_HOLD_RM = 400
var BOOT_FADE_RM = 200

// 各阶段的超时。绝不允许卡在开屏页 —— 这是《02》就定下的规矩
var BOOT_L1_TIMEOUT = 8000    // L1 资源下载
var BOOT_FONT_APPLY_TIMEOUT = 1500   // 套用用户选的界面字体
var BOOT_BEAUTY_TIMEOUT = 1200       // 壁纸与图标图读回
var BOOT_MAX = 10000          // 总闸：无论卡在哪一步，到点一律放行进主屏

// 魔法棒的记账键。与 chat-ai.js 的 AI_JOBS_KEY 是同一个 —— 那份在 chat 包里，
// 开机时还没加载，这里只好照抄一份。改键名时两处一起改
var BOOT_AI_JOBS_KEY = 'chat.ai.jobs'

// 进度条的分段。每一段跑完推到对应的百分比（《39》§4.1）
var BOOT_P_L1 = 55            // 0 → 55 按已完成文件数推进
var BOOT_P_AUTH = 62
var BOOT_P_STORE = 70
var BOOT_P_FONT = 86
var BOOT_P_BEAUTY = 92
var BOOT_P_HOME = 98

var _bootStarted = false     // 防止启动流程重入
var _bootDismissed = false   // 防止重复淡出/移除
var _homeRendered = false    // renderHome() 只允许执行一次
var _bootPct = 0             // 当前进度，只许前进
var _bootMorphAt = 0         // 收束动画结束的时刻，进度条从这时开始算最短时长
var _bootFilled = false      // 已经推到 100，等着收尾
var _bootFailed = false      // L1 挂了，页面上显示重试

function bootReducedMotion() {
  return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
}

function renderHomeOnce() {
  if (_homeRendered) return
  if (typeof renderHome !== 'function') return   // L1 没到齐，由重试那条路再来
  _homeRendered = true
  renderHome()                 // home.js 提供
}

// ===== 进度 =====
// 只许前进。真正的动画在 CSS 里，这里只改变量
function bootProgress(pct) {
  if (pct <= _bootPct) return
  _bootPct = pct > 100 ? 100 : pct
  var boot = document.getElementById('boot')
  if (boot) boot.style.setProperty('--boot-fill', (_bootPct / 100).toFixed(4))
}

// 等标题字体就绪；字体 API 缺失或加载失败都不能卡住流程。
// 这里等的是开屏标题那一款自托管字体，与用户在设置里选的界面字体是两件事
function bootWhenFontReady(cb) {
  var called = false
  function done() {
    if (called) return
    called = true
    cb()
  }
  if (document.fonts && document.fonts.ready && document.fonts.ready.then) {
    document.fonts.ready.then(done, done)
    setTimeout(done, BOOT_FONT_TIMEOUT)
  } else {
    setTimeout(done, 0)
  }
}

// 给一步加超时兜底：先到的算数，另一个作废。
// 每一步都必须包一层 —— 少包一处，那一处卡住就是永远停在开屏页
function bootStep(run, timeout, next) {
  var done = false
  function settle() {
    if (done) return
    done = true
    next()
  }
  setTimeout(settle, timeout)
  run(settle)
}

// ===== 启动 =====
function startBoot() {
  if (_bootStarted) return
  _bootStarted = true

  var boot = document.getElementById('boot')
  var reduced = bootReducedMotion()

  // 总闸：无论准备工作卡在哪一步，到点一律进主屏。
  // 主屏可能是半成品（比如壁纸还没铺），但那也远好过停在一个不动的进度条上
  setTimeout(function() {
    renderHomeOnce()
    bootProgress(100)
    dismissBoot(reduced)
  }, BOOT_MAX)

  // 动画那一路：与加载那一路并行跑，两边都到齐才淡出
  if (boot) bootAnimate(boot, reduced)

  // 加载那一路
  bootPrepare(reduced)
}

// 标题静止 → 收束成线。收束结束后进度条接管，此后由 bootProgress() 驱动
function bootAnimate(boot, reduced) {
  var logo = document.getElementById('boot-logo')
  var title = document.getElementById('boot-title')

  bootWhenFontReady(function() {
    // 用标题实际渲染宽度锁死容器宽度，进度线由此获得与标题一致的横向尺度
    if (logo && title) {
      var w = title.getBoundingClientRect().width
      if (w > 0) logo.style.width = Math.round(w) + 'px'
    }

    // 连续两帧之后再开始，确保浏览器已经完整绘制过静止标题
    requestAnimationFrame(function() {
      requestAnimationFrame(function() {
        setTimeout(function() {
          boot.classList.add('is-morphing')
          setTimeout(function() {
            _bootMorphAt = Date.now()
            bootMaybeFinish(reduced)     // 准备工作可能已经先跑完了
          }, reduced ? 0 : BOOT_MORPH)
        }, reduced ? BOOT_HOLD_RM : BOOT_HOLD)
      })
    })
  })
}

// ===== 准备主屏 =====
// 顺序是硬的：登录态 → 存储 → 主题 → 字体 → 壁纸 / 图标皮肤 → 渲染主屏。
// 每一件都要在开屏层背后做完，进主屏之后一处都不许再跳（《39》§4.1）
function bootPrepare(reduced) {
  qpLoad('l1', function() {
    bootProgress(BOOT_P_L1)
    bootAfterL1(reduced)
  }, function() {
    bootFail()
  }, function(got, total) {
    bootProgress(Math.round(BOOT_P_L1 * got / total))
  })

  // 下载本身也要有上限：网卡在半路时 qpLoad 的回调一个都不会来
  setTimeout(function() {
    if (_bootPct < BOOT_P_L1 && !_bootFailed) bootFail()
  }, BOOT_L1_TIMEOUT)
}

function bootAfterL1(reduced) {
  // app-auth.js 现在由 Pages 发，正常不会缺；真缺了（网络断在半路）就直接开机 ——
  // 拦不住也没别的办法，接口鉴权仍在，用户进去也拿不到任何服务端数据。
  // 外面这层 authReady：Session 已失效时不能先闪一下主屏再跳登录页（登录方案 §6.2）
  function afterAuth() {
    bootProgress(BOOT_P_AUTH)
    // 必须等存储装载完再往下：storeGet 是同步接口，靠的是开机把数据读进内存，
    // 抢在它前面渲染主屏会读到一片空。storeReady 在存储不可用时同样会回调
    storeReady(function() {
      bootProgress(BOOT_P_STORE)
      bootApplySkin(reduced)
    })
  }

  if (typeof authReady !== 'function') { afterAuth(); return }
  authReady(afterAuth)
}

function bootApplySkin(reduced) {
  // 主题是同步的：setting-theme.js 自己挂了 storeReady，排在我们前面，这里已经生效了
  bootProgress(BOOT_P_STORE + 4)

  bootStep(function(next) {
    // 字体套不上不弹提示，只在字体页那一行显示 —— 开机不该拿一句报错迎接用户
    if (typeof fontBoot === 'function') fontBoot(next)
    else next()
  }, BOOT_FONT_APPLY_TIMEOUT, function() {
    bootProgress(BOOT_P_FONT)

    bootStep(function(next) {
      // 图标皮肤必须赶在 renderHome() 之前落进内存：建图标时就要读它
      if (typeof beautyBoot === 'function') beautyBoot(next)
      else next()
    }, BOOT_BEAUTY_TIMEOUT, function() {
      bootProgress(BOOT_P_BEAUTY)
      renderHomeOnce()
      bootProgress(BOOT_P_HOME)

      // 主屏已经画完，最后等一次字体真的可用 + 两帧，确保它是绘制过的
      bootWhenFontReady(function() {
        requestAnimationFrame(function() {
          requestAnimationFrame(function() {
            bootProgress(100)
            _bootFilled = true
            bootMaybeFinish(reduced)
          })
        })
      })
    })
  })
}

// L1 没下来：不能停在一个不动的进度条上，给一句话和一次重试
function bootFail() {
  if (_bootFailed) return
  _bootFailed = true
  var title = document.getElementById('boot-title')
  if (!title) return
  title.textContent = '加载失败，点击重试'
  title.style.fontSize = '18px'
  title.style.cursor = 'pointer'
  title.onclick = function() { location.reload() }
}

// ===== 收尾 =====
// 动画与准备工作两边都到齐才走。进度条至少走满 BOOT_FILL_MIN ——
// 缓存全热时准备工作 200ms 就跑完了，不等一下整个开屏会变成一次闪烁
function bootMaybeFinish(reduced) {
  if (!_bootFilled || !_bootMorphAt) return

  var waited = Date.now() - _bootMorphAt
  var left = reduced ? 0 : Math.max(BOOT_FILL_MIN - waited, BOOT_FILL_STEP)

  setTimeout(function() {
    var boot = document.getElementById('boot')
    if (boot) boot.classList.add('is-complete')
    setTimeout(function() {
      dismissBoot(reduced)
    }, reduced ? 0 : BOOT_COMPLETE_HOLD)
  }, left)
}

// ===== 进入主屏幕 =====
function dismissBoot(reduced) {
  if (_bootDismissed) return
  if (_bootFailed) return                  // 失败态要留在屏幕上等用户点重试
  _bootDismissed = true

  renderHomeOnce()

  var boot = document.getElementById('boot')
  if (boot) {
    boot.classList.add('hidden')
    setTimeout(function() {
      if (boot.parentNode) boot.parentNode.removeChild(boot)   // 等淡出动画结束再移除
    }, (reduced ? BOOT_FADE_RM : BOOT_FADE) + 100)
  }

  // 主屏出来之后：idle 那一包真加载（长按拖图标随时可能发生），
  // 各应用只**预取**不执行 —— 点下去那一刻才是真加载，那时是从缓存读（《39》§3.7）
  qpWhenIdle(function() {
    qpLoad('idle')
    bootAiCatchUp()
    qpWhenIdle(function() { qpPrefetch(QP_PREFETCH) }, 1500)
  }, 1200)
}

// 魔法棒上一条命里没落地的那些。判死了要弹提示，而启动页盖在提示横幅之上，
// 挂在更早的地方那句话会整条被挡掉（《28》§12）。
//
// **记账为空就一行 chat 都不加载** —— 这是按需加载最该守住的地方：
// 绝大多数次开机这里什么都不会发生，没道理为它把全站最大的一包拉进来
function bootAiCatchUp() {
  var jobs = storeGet(BOOT_AI_JOBS_KEY, null)
  if (!jobs || typeof jobs !== 'object') return
  var any = false
  for (var k in jobs) {
    if (Object.prototype.hasOwnProperty.call(jobs, k)) { any = true; break }
  }
  if (!any) return

  // 有活没干完才把会话页那一包静默拉进来（落库要 chat-ai + cvPush）。
  // 只落库、只更新会话行，不建任何 DOM
  qpLoad('chat-view', function() {
    if (typeof cvAiWake === 'function') cvAiWake()
  })
}

// loader.js 与本文件都排在 body 末尾，#boot / #app 的骨架已经解析完了，
// 不必再等 DOMContentLoaded —— 等它只是白白晚一拍
startBoot()
