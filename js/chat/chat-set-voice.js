// ===== 语音克隆页 =====
// 详情参考 PROMPT/38_角色语音克隆页.md
// 会话设置页「基础 → 语音克隆」点进来的二级页，前缀 csv。
// 每条会话各存一份，与「头像显示」「聊天背景」「气泡显示」同一条规矩。
//
// 本页零网络请求：音色清单内置、校验全在本地、不试听、不克隆。
// 写代码时如果发现自己要写 fetch，就是走错了 —— 合成与播放全部属于下一期。
// 代价是手填的 voice_id 对不对本页验不出来，只有下一期真播放时才暴露。
//
// 也不读全局那份 voice.config：服务商按角色各选各的，密钥填没填是下一期播放时
// 才成立的前提，在本页提示只会变成一句用户看不懂为什么出现的话。
//
// 依赖：store.js、home.js（escapeHtml / showToast）、
//       setting-api.js（apiStr / apiApplyRowCorners）、chat-main.js（ctFindContact）

var CSV_KEY = 'chat.voice.cast'
var CSV_SAVE_FAIL = '设置没能存下'

// 服务商按角色各选各的，不跟随全局那份 voice.config ——
// 跟随的话，全局一改，所有角色的音色会同时失效（voice_id 不跨服务商通用）。
// 默认 MiniMax
var CSV_PROVIDERS = [
  { id: 'minimax',    name: 'MiniMax',    sub: '中文音色更自然' },
  { id: 'elevenlabs', name: 'ElevenLabs', sub: '官方音色均为英美口音' }
]
var CSV_PROVIDER_DEFAULT = 'minimax'

// ===== 内置音色清单 =====
// MiniMax 系统音色，全部中文。id 由产品侧从官方控制台取回，原样照抄，
// 大小写、空格、括号、逗号一个都不能改 —— `Chinese (Mandarin)_` 这一批带空格和括号，
// `Chinese_` 那一批不带，两种命名并存是官方现状，不要「顺手统一」。
// 中文名是展示用的，改它不影响请求；id 是发出去的那一个
var CSV_MM_VOICES = [
  { id: 'Chinese_bazong',                        name: '温柔霸总' },
  { id: 'Chinese_worker_male',                   name: '沉稳青年' },
  { id: 'Chinese (Mandarin)_Reliable_Executive', name: '沉稳霸总' },
  { id: 'Chinese (Mandarin)_Gentleman',          name: '温润青年' },
  { id: 'Chinese_playful_streamer_nv1',          name: '明媚青年' },
  { id: 'Chinese_wenrounvxing',                  name: '治愈姐姐' },
  { id: 'Chinese (Mandarin)_Warm_Bestie',        name: '温柔姐姐' },
  { id: 'Chinese_sweet_girl_nv1',                name: '甜美少女' },
  { id: 'Chinese_crisp_podcaster_nv1',           name: '清爽女声' },
  { id: 'Chinese (Mandarin)_Warm_Girl',          name: '温柔少女' }
]

// ElevenLabs 官方预置音色，2026-08-14 实测 GET /v1/voices（该接口不需要密钥）抄下，
// 全部 category: premade。id 是 20 位随机串，逐字符照抄，不许手敲。
// 说明文字来自同一份响应里的 labels，不是自己编的
var CSV_EL_VOICES = [
  { id: 'CwhRBWXzGAHq8TQ4Fs17', name: 'Roger',   sub: '男声 · 中年 · 美音 · 沉稳' },
  { id: 'EXAVITQu4vr4xnSDxMaL', name: 'Sarah',   sub: '女声 · 年轻 · 美音 · 知性' },
  { id: 'FGY2WhTYpPnrIDTdsKH5', name: 'Laura',   sub: '女声 · 年轻 · 美音 · 俏皮' },
  { id: 'IKne3meq5aSn9XLyUdCD', name: 'Charlie', sub: '男声 · 年轻 · 澳音 · 热络' },
  { id: 'JBFqnCBsd6RMkjVDRZzb', name: 'George',  sub: '男声 · 中年 · 英音 · 醇厚' },
  { id: 'N2lVS1w4EtoT3dr4eOWO', name: 'Callum',  sub: '男声 · 中年 · 美音 · 戏剧感' },
  { id: 'SAz9YHcvj6GT2YYXdXww', name: 'River',   sub: '中性 · 中年 · 美音 · 平静' },
  { id: 'SOYHLrjzK2X1ezoPC6cr', name: 'Harry',   sub: '男声 · 年轻 · 美音 · 粗粝' },
  { id: 'TX3LPaxmHKxFdv7VOQHJ', name: 'Liam',    sub: '男声 · 年轻 · 美音 · 自信' },
  { id: 'Xb7hH8MSUJpSbSDYk0k2', name: 'Alice',   sub: '女声 · 中年 · 英音 · 知性' },
  { id: 'XrExE9yKIg1WjnnlVkGX', name: 'Matilda', sub: '女声 · 中年 · 美音 · 明快' },
  { id: 'bIHbv24MWmeRgasZH58o', name: 'Will',    sub: '男声 · 年轻 · 美音 · 松弛' },
  { id: 'cgSgspJ2msm6clMCkdW9', name: 'Jessica', sub: '女声 · 年轻 · 美音 · 甜软' },
  { id: 'cjVigY5qzO86Huf0OWal', name: 'Eric',    sub: '男声 · 中年 · 美音 · 沉稳' },
  { id: 'hpp4J3VqNfWAUOO0d1Us', name: 'Bella',   sub: '女声 · 中年 · 美音 · 知性' },
  { id: 'iP95p4xoKVk53GoZ742B', name: 'Chris',   sub: '男声 · 中年 · 美音 · 随和' },
  { id: 'nPczCjzI2devNBz1zQrb', name: 'Brian',   sub: '男声 · 中年 · 美音 · 沉稳' },
  { id: 'onwK4e9ZLuTAKqWW03F9', name: 'Daniel',  sub: '男声 · 中年 · 英音 · 正式' },
  { id: 'pFZP5JQG7iQjIQuC4Bku', name: 'Lily',    sub: '女声 · 中年 · 英音 · 笃定' },
  { id: 'pNInz6obpgDQGcFmaJgB', name: 'Adam',    sub: '男声 · 中年 · 美音 · 通用' },
  { id: 'pqHfZKP75CvOlQylNhV4', name: 'Bill',    sub: '男声 · 年长 · 美音 · 清亮' }
]

var CSV_MM_EMPTY = '内置清单还没接，先用自定义 ID'
// 21 个官方音色全是英美澳口音，读中文会带外国腔。用户以为是配置错了之前先说清楚
var CSV_EL_ACCENT = 'ElevenLabs 官方音色都是英美口音，读中文带外国腔。想要中文母语音色，去官方音色库挑一个加进账号，再把 voice_id 填到「自定义」。'

// ===== 参数 =====
// MiniMax：区间取自官方同步 TTS 文档，speed [0.5,2]、vol (0,10]、pitch [-12,12]。
// vol 开区间不含 0，所以下限取一个步进而不是 0
var CSV_MM_SLIDERS = [
  { key: 'speed', label: '语速', min: 0.5, max: 2,  step: 0.1, def: 1, left: '慢', right: '快' },
  { key: 'vol',   label: '音量', min: 0.1, max: 10, step: 0.1, def: 1, left: '轻', right: '响' },
  { key: 'pitch', label: '音调', min: -12, max: 12, step: 1,   def: 0, left: '低', right: '高' }
]

// 官方九个枚举 + 一档「不指定」。不指定时这个字段整条不进请求体
var CSV_MM_EMOTIONS = [
  { id: '',          name: '不指定' },
  { id: 'happy',     name: '开心' },
  { id: 'sad',       name: '难过' },
  { id: 'angry',     name: '生气' },
  { id: 'fearful',   name: '害怕' },
  { id: 'disgusted', name: '厌恶' },
  { id: 'surprised', name: '惊讶' },
  { id: 'calm',      name: '平静' },
  { id: 'fluent',    name: '流畅' },
  { id: 'whisper',   name: '耳语' }
]

// 语种增强 language_boost：官方默认 null，也就是不传这个字段。
// '' = 不指定（不进请求体）；'auto' = 让模型自己判断；其余是官方枚举里的具体语种。
// 预置音色全是中文，这一项主要是给自定义 id 用的 —— 填进来的音色是哪国话，
// 只有用户自己知道。但它是合成参数不是音色属性，所以两种来源都能调。
// 值原样发出去，'Chinese,Yue' 里那个逗号是官方写法，不要拆也不要加空格
var CSV_MM_LANGS = [
  { id: '',             name: '不指定' },
  { id: 'auto',         name: '自动判断' },
  { id: 'Chinese',      name: '中文' },
  { id: 'Chinese,Yue',  name: '中文（粤语）' },
  { id: 'English',      name: '英语' },
  { id: 'Japanese',     name: '日语' },
  { id: 'Korean',       name: '韩语' },
  { id: 'Spanish',      name: '西班牙语' },
  { id: 'French',       name: '法语' },
  { id: 'German',       name: '德语' },
  { id: 'Italian',      name: '意大利语' },
  { id: 'Portuguese',   name: '葡萄牙语' },
  { id: 'Russian',      name: '俄语' },
  { id: 'Arabic',       name: '阿拉伯语' },
  { id: 'Turkish',      name: '土耳其语' },
  { id: 'Dutch',        name: '荷兰语' },
  { id: 'Ukrainian',    name: '乌克兰语' },
  { id: 'Vietnamese',   name: '越南语' },
  { id: 'Indonesian',   name: '印尼语' },
  { id: 'Thai',         name: '泰语' },
  { id: 'Polish',       name: '波兰语' },
  { id: 'Romanian',     name: '罗马尼亚语' },
  { id: 'Greek',        name: '希腊语' },
  { id: 'Czech',        name: '捷克语' },
  { id: 'Finnish',      name: '芬兰语' },
  { id: 'Hindi',        name: '印地语' },
  { id: 'Bulgarian',    name: '保加利亚语' },
  { id: 'Danish',       name: '丹麦语' },
  { id: 'Hebrew',       name: '希伯来语' },
  { id: 'Malay',        name: '马来语' },
  { id: 'Persian',      name: '波斯语' },
  { id: 'Slovak',       name: '斯洛伐克语' },
  { id: 'Swedish',      name: '瑞典语' },
  { id: 'Croatian',     name: '克罗地亚语' },
  { id: 'Filipino',     name: '菲律宾语' },
  { id: 'Hungarian',    name: '匈牙利语' },
  { id: 'Norwegian',    name: '挪威语' },
  { id: 'Nynorsk',      name: '新挪威语' },
  { id: 'Slovenian',    name: '斯洛文尼亚语' },
  { id: 'Catalan',      name: '加泰罗尼亚语' },
  { id: 'Tamil',        name: '泰米尔语' },
  { id: 'Afrikaans',    name: '南非荷兰语' }
]

// ElevenLabs：def 取自 2026-08-14 实测 GET /v1/voices/settings/default，
// 不是猜的默认值，所以照原样传等同于不传，本页不再为「留空」单设一档
var CSV_EL_SLIDERS = [
  { key: 'stability',       label: '稳定性',   min: 0,   max: 1,   step: 0.05, def: 0.5,  left: '多变', right: '稳定' },
  { key: 'similarityBoost', label: '相似度',   min: 0,   max: 1,   step: 0.05, def: 0.75, left: '低',   right: '高' },
  { key: 'style',           label: '风格强度', min: 0,   max: 1,   step: 0.05, def: 0,    left: '弱',   right: '强' },
  { key: 'speed',           label: '语速',     min: 0.7, max: 1.2, step: 0.05, def: 1,    left: '慢',   right: '快' }
]

var CSV_NOTE = '这一页只作用于当前这条会话。本页不联网、不试听，也不产生费用；' +
               '填错的 voice_id 要等语音条真正播放时才会报错。'

// ===== 存储 =====
// 一张表存全部会话。这里存的是「结果」——音色只有一个 voiceId，
// 它是从预置里选的还是手填的，由「在不在内置清单里」现算，不另存来源标记
var _csvAll = null

function csvAll() {
  if (_csvAll === null) _csvAll = csvNormalizeAll(storeGet(CSV_KEY, null))
  return _csvAll
}

function csvNormalizeAll(raw) {
  var out = {}
  if (!raw || typeof raw !== 'object') return out
  for (var k in raw) {
    if (!Object.prototype.hasOwnProperty.call(raw, k)) continue
    out[k] = csvNormalizeOne(raw[k])
  }
  return out
}

function csvDefault() {
  return {
    enabled: false,
    provider: CSV_PROVIDER_DEFAULT,
    minimax: {
      voiceId: '', voiceName: '',
      speed: 1, vol: 1, pitch: 0, emotion: '', language: ''
    },
    elevenlabs: {
      voiceId: '', voiceName: '',
      stability: 0.5, similarityBoost: 0.75, style: 0, speakerBoost: true, speed: 1
    }
  }
}

function csvNormalizeOne(raw) {
  var s = csvDefault()
  if (!raw || typeof raw !== 'object') return s

  s.enabled = raw.enabled === true
  // 旧数据里可能是 '' —— 那是「跟随全局」还在的时候存下的，一律落到默认那家
  s.provider = csvProvider(apiStr(raw.provider)) ? apiStr(raw.provider) : CSV_PROVIDER_DEFAULT

  var m = raw.minimax && typeof raw.minimax === 'object' ? raw.minimax : {}
  s.minimax.voiceId = csvCleanId(apiStr(m.voiceId))
  s.minimax.voiceName = apiStr(m.voiceName).trim()
  for (var i = 0; i < CSV_MM_SLIDERS.length; i++) {
    var ms = CSV_MM_SLIDERS[i]
    s.minimax[ms.key] = csvClamp(ms, m[ms.key])
  }
  s.minimax.emotion = csvEmotion(apiStr(m.emotion)) ? apiStr(m.emotion) : ''
  s.minimax.language = csvLang(apiStr(m.language)) ? apiStr(m.language) : ''

  var e = raw.elevenlabs && typeof raw.elevenlabs === 'object' ? raw.elevenlabs : {}
  s.elevenlabs.voiceId = csvCleanId(apiStr(e.voiceId))
  s.elevenlabs.voiceName = apiStr(e.voiceName).trim()
  for (var j = 0; j < CSV_EL_SLIDERS.length; j++) {
    var es = CSV_EL_SLIDERS[j]
    s.elevenlabs[es.key] = csvClamp(es, e[es.key])
  }
  s.elevenlabs.speakerBoost = e.speakerBoost !== false

  return s
}

function csvProvider(id) {
  for (var i = 0; i < CSV_PROVIDERS.length; i++) {
    if (CSV_PROVIDERS[i].id === id) return CSV_PROVIDERS[i]
  }
  return null
}

function csvEmotion(id) {
  for (var i = 0; i < CSV_MM_EMOTIONS.length; i++) {
    if (CSV_MM_EMOTIONS[i].id === id) return CSV_MM_EMOTIONS[i]
  }
  return null
}

function csvLang(id) {
  for (var i = 0; i < CSV_MM_LANGS.length; i++) {
    if (CSV_MM_LANGS[i].id === id) return CSV_MM_LANGS[i]
  }
  return null
}

// 存进去之前先夹进区间：区间外的值发给服务端就是一次必然失败的合成
function csvClamp(s, v) {
  var n = Number(v)
  if (!isFinite(n)) return s.def
  if (n < s.min) return s.min
  if (n > s.max) return s.max
  // 先按步进吸附。乘回来会留下 0.8500000000000001 这种浮点尾巴，
  // 再收一次小数位 —— 这个值要原样进请求体，不能带着尾巴发出去
  return Math.round(Math.round(n / s.step) * s.step * 1000) / 1000
}

// 粘进来的 id 十有八九带着复制时捎上的引号、换行或首尾空白，一律清掉。
// **但中间的空格必须留着** —— MiniMax 官方系统音色里就有带空格的，
// 例如 `Chinese (Mandarin)_Warm_Girl`。早先这里连 \s 一起删，
// 结果把这批 id 洗成了 `Chinese(Mandarin)_Warm_Girl`：存下来对不上内置清单，
// 页面把它当成自定义 id，真去合成必然 404
function csvCleanId(v) {
  return apiStr(v)
    .replace(/["'`]/g, '')       // 复制时捎上的引号
    .replace(/[\r\n\t]/g, '')    // 换行与制表符，这两个在 id 里没有合法用途
    .replace(/ /g, ' ')     // 不换行空格：从网页复制时最常见的一种，按普通空格处理
    .trim()
}

function csvOne(id) {
  var all = csvAll()
  return Object.prototype.hasOwnProperty.call(all, id)
    ? all[id]
    : csvDefault()
}

// 会话页与下一期的播放拿这一份去发请求。没启用就返回 null，
// 调用方只要判一次「有没有」，不必再去看 enabled
function csvCast(contactId) {
  var s = csvOne(contactId)
  if (!s.enabled) return null

  var provider = s.provider
  var voiceId = provider === 'elevenlabs' ? s.elevenlabs.voiceId : s.minimax.voiceId
  if (!voiceId) return null

  return { provider: provider, voiceId: voiceId, params: provider === 'elevenlabs' ? s.elevenlabs : s.minimax }
}

function csvVoiceList(provider) {
  return provider === 'elevenlabs' ? CSV_EL_VOICES : CSV_MM_VOICES
}

function csvFindVoice(provider, id) {
  var list = csvVoiceList(provider)
  for (var i = 0; i < list.length; i++) {
    if (list[i].id === id) return list[i]
  }
  return null
}

// ===== 页面状态 =====
var _csvEl = null
var _csvBodyEl = null
var _csvId = ''
var _csvCast = null              // 草稿，点「保存」才写盘
var _csvSrc = {}                 // { minimax: 'preset'|'custom', elevenlabs: … }
var _csvCustom = {}              // 两边各留一份手填草稿，来回切不互相抹掉
var _csvModalEl = null
var _csvModalListEl = null
var _csvModalSearchBoxEl = null
var _csvModalSearchEl = null
var _csvModalCountEl = null
var _csvModalEmptyEl = null
var _csvModalRows = []

// ===== 建页面「只跑一次」=====
function buildChatSetVoicePage() {
  var app = document.getElementById('app')
  if (!app) {
    console.error('buildChatSetVoicePage: 缺少 #app，检查 index.html 骨架')
    return null
  }

  var el = document.createElement('div')
  el.className = 'ct-page csv-page'    // 借 .ct-page 的变量、底色与滑入，层级与另外三个二级页同档
  el.setAttribute('aria-hidden', 'true')
  el.innerHTML = csvPageHtml()
  app.appendChild(el)

  _csvBodyEl = el.querySelector('.ct-body')
  _csvModalEl = el.querySelector('.api-modal')
  _csvModalListEl = el.querySelector('.api-modal-list')
  _csvModalSearchBoxEl = el.querySelector('.api-modal-search')
  _csvModalSearchEl = el.querySelector('.api-modal-search input')
  _csvModalCountEl = el.querySelector('.api-modal-count')
  _csvModalEmptyEl = el.querySelector('.api-modal-empty')

  el.querySelector('.api-back').addEventListener('click', closeChatSetVoicePage)
  el.addEventListener('click', csvTap)

  // 滑块走 input：拖动过程中一次 click 都不发
  var ranges = el.querySelectorAll('.csv-range')
  for (var i = 0; i < ranges.length; i++) ranges[i].addEventListener('input', csvSlide)

  // 手填 id 边打边收进草稿：只在保存时读一次的话，输错了也看不到当场的清洗结果
  var input = el.querySelector('.csv-custom-input')
  if (input) input.addEventListener('input', csvTypeCustom)

  if (_csvModalSearchEl) {
    _csvModalSearchEl.addEventListener('input', function() { csvFilterModal(this.value) })
  }

  return el
}

function csvPageHtml() {
  return '<div class="ct-header">' +
           '<div class="api-header">' +
             '<button class="api-back" type="button" aria-label="返回">' +
               '<re-icon icon="chevron-left" size="20"></re-icon>' +
             '</button>' +
             '<div class="api-heading">' +
               '<h1 class="api-title">语音克隆</h1>' +
               '<div class="api-subtitle">VOICE</div>' +
             '</div>' +
           '</div>' +
         '</div>' +

         '<div class="ct-body scroll-area">' +
           '<div class="api-section-label">Enable</div>' +
           '<div class="cs-list csv-list">' +
             '<div class="cs-row is-static">' +
               '<span class="cs-row-ico"><re-icon icon="headphones-sound" size="20"></re-icon></span>' +
               '<span class="cs-row-text">' +
                 '<span class="cs-row-name">启用语音</span>' +
                 '<span class="cs-row-desc">关掉时这个角色的语音条仍是模拟播放</span>' +
               '</span>' +
               '<button class="img-switch csv-switch" type="button" data-act="csv-enable"' +
                 ' aria-pressed="false" aria-label="启用语音"></button>' +
             '</div>' +
           '</div>' +

           // 总开关关掉时，除了那颗开关本身，底下整块一起压暗点不动。
           // 靠兄弟选择器一条条挑的话，往后加一个分组就得回来补一次
           '<div class="csv-rest">' +
             '<div class="api-section-label">Service</div>' +
             csvProvidersHtml() +

             '<div class="api-section-label">Voice</div>' +
             csvVoiceHtml() +

             '<div class="api-section-label">Params</div>' +
             csvParamsHtml() +
           '</div>' +

           // 保存留在压暗块之外：关掉开关也要能把「关掉」这件事存下去
           '<div class="api-btn-row">' +
             '<button class="api-btn api-btn-primary" type="button" data-act="csv-save">保存</button>' +
           '</div>' +

           '<div class="csv-note">' + escapeHtml(CSV_NOTE) + '</div>' +
         '</div>' +

         csvModalHtml()
}

function csvProvidersHtml() {
  var html = '<div class="voice-opts csv-opts">'
  for (var i = 0; i < CSV_PROVIDERS.length; i++) {
    var p = CSV_PROVIDERS[i]
    html += '<button class="voice-opt" type="button" data-act="csv-provider" data-id="' + escapeHtml(p.id) + '">' +
              '<span class="voice-opt-text">' +
                '<span class="voice-opt-name">' + escapeHtml(p.name) + '</span>' +
                '<span class="voice-opt-sub">' + escapeHtml(p.sub) + '</span>' +
              '</span>' +
              '<span class="voice-opt-check"><re-icon icon="check" size="16"></re-icon></span>' +
            '</button>'
  }
  return html + '</div>'
}

// 「预置」「自定义」是互斥的两档，各自摊开一块。
// 两块的草稿互不相干：切过去再切回来，手填的那串还在
function csvVoiceHtml() {
  return '<div class="csv-src" role="tablist">' +
           '<button class="csv-src-btn is-active" type="button" role="tab" data-act="csv-src" data-src="preset">预置音色</button>' +
           '<button class="csv-src-btn" type="button" role="tab" data-act="csv-src" data-src="custom">自定义 ID</button>' +
         '</div>' +

         '<div class="csv-src-panel is-active" data-csvpanel="preset">' +
           '<button class="api-row csv-pick-row" type="button" data-act="csv-pick">' +
             '<span class="api-row-label">当前音色</span>' +
             '<span class="api-row-value is-empty">未选择</span>' +
             '<span class="api-row-chevron"><re-icon icon="chevron-right" size="12"></re-icon></span>' +
           '</button>' +
           '<div class="csv-empty" hidden></div>' +
         '</div>' +

         '<div class="csv-src-panel" data-csvpanel="custom">' +
           '<div class="api-field">' +
             '<label class="api-field-label" for="csv-custom">voice_id</label>' +
             '<div class="api-field-box">' +
               '<input id="csv-custom" class="api-input csv-custom-input" type="text"' +
                     ' placeholder="从官方控制台复制"' +
                     ' autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">' +
             '</div>' +
           '</div>' +
           '<div class="csv-hint">' + escapeHtml(CSV_EL_ACCENT) + '</div>' +
         '</div>'
}

function csvParamsHtml() {
  // 语种排在最前：它决定这条音色说的是哪国话，是比语速音量更靠前的一个决定
  return '<div class="csv-param-panel" data-csvparam="minimax">' +
           '<button class="api-row csv-lang-row" type="button" data-act="csv-language">' +
             '<span class="api-row-label">语种增强</span>' +
             '<span class="api-row-value is-empty">不指定</span>' +
             '<span class="api-row-chevron"><re-icon icon="chevron-right" size="12"></re-icon></span>' +
           '</button>' +
           csvSlidersHtml(CSV_MM_SLIDERS, 'mm') +
           '<button class="api-row csv-emo-row" type="button" data-act="csv-emotion">' +
             '<span class="api-row-label">情绪</span>' +
             '<span class="api-row-value is-empty">不指定</span>' +
             '<span class="api-row-chevron"><re-icon icon="chevron-right" size="12"></re-icon></span>' +
           '</button>' +
         '</div>' +

         '<div class="csv-param-panel" data-csvparam="elevenlabs">' +
           csvSlidersHtml(CSV_EL_SLIDERS, 'el') +
           '<div class="cs-list csv-list">' +
             '<div class="cs-row is-static">' +
               '<span class="cs-row-text">' +
                 '<span class="cs-row-name">音质增强</span>' +
                 '<span class="cs-row-desc">更贴近原音色，延迟略高</span>' +
               '</span>' +
               '<button class="img-switch csv-boost" type="button" data-act="csv-boost"' +
                 ' aria-pressed="true" aria-label="音质增强"></button>' +
             '</div>' +
           '</div>' +
         '</div>'
}

function csvSlidersHtml(list, ns) {
  var html = '<div class="csv-sliders">'
  for (var i = 0; i < list.length; i++) {
    var s = list[i]
    html += '<div class="api-slider csv-slider">' +
              '<div class="api-slider-head">' +
                '<span class="api-slider-label">' + escapeHtml(s.label) + '</span>' +
                '<span class="api-slider-value" data-csvval="' + ns + '-' + s.key + '"></span>' +
              '</div>' +
              '<input class="api-range csv-range" type="range"' +
                ' data-csvns="' + ns + '" data-csvkey="' + s.key + '"' +
                ' min="' + s.min + '" max="' + s.max + '" step="' + s.step + '"' +
                ' aria-label="' + escapeHtml(s.label) + '">' +
              '<div class="api-slider-scale">' +
                '<span>' + escapeHtml(s.left) + '</span>' +
                '<span>' + escapeHtml(s.right) + '</span>' +
              '</div>' +
            '</div>'
  }
  return html + '</div>'
}

// 选音色 / 情绪 / 语种共用这一张：三处都是「一列带说明的行 + 一个勾」，
// 标题由打开时改写。借 setting-api.css 的 .api-modal 骨架。
// 搜索框沿用 API 页那条阈值（API_PICKER_SEARCH_MIN，8 行）：语种四十来个，
// 不给搜索就只能一路滚。音色与情绪各十行，也过了线，一起有 —— 阈值只挡真正短的清单
function csvModalHtml() {
  return '<div class="api-modal csv-modal" hidden>' +
           '<div class="api-modal-scrim" data-act="csv-modal-close"></div>' +
           '<div class="api-modal-card" role="dialog" aria-modal="true" aria-label="选择音色">' +
             '<div class="api-modal-head">' +
               '<h2 class="api-modal-title">选择音色</h2>' +
               '<div class="api-modal-eyebrow">SELECT VOICE</div>' +
               '<div class="api-modal-count"></div>' +
             '</div>' +
             '<div class="api-modal-search" hidden>' +
               '<re-icon icon="search" size="18"></re-icon>' +
               '<input type="search" placeholder="搜索" aria-label="搜索"' +
                     ' autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="search">' +
             '</div>' +
             '<div class="api-modal-list scroll-area"></div>' +
             '<div class="api-modal-empty" hidden>没有匹配的项</div>' +
             '<div class="api-modal-foot">' +
               '<button class="api-btn" type="button" data-act="csv-modal-close">取消</button>' +
             '</div>' +
           '</div>' +
         '</div>'
}

// ===== 事件 =====
function csvTap(e) {
  var act = e.target.closest('[data-act]')
  if (!act) return

  var name = act.getAttribute('data-act')
  if (name === 'csv-enable') { csvToggleEnable(); return }
  if (name === 'csv-boost') { csvToggleBoost(); return }
  if (name === 'csv-provider') { csvSetProvider(act.getAttribute('data-id')); return }
  if (name === 'csv-src') { csvSetSrc(act.getAttribute('data-src')); return }
  if (name === 'csv-pick') { csvOpenVoicePicker(); return }
  if (name === 'csv-emotion') { csvOpenEmotionPicker(); return }
  if (name === 'csv-language') { csvOpenLangPicker(); return }
  if (name === 'csv-choose') { csvChoose(act.getAttribute('data-kind'), act.getAttribute('data-id')); return }
  if (name === 'csv-modal-close') { csvCloseModal(); return }
  if (name === 'csv-save') { csvSave(); return }
}

function csvToggleEnable() {
  _csvCast.enabled = !_csvCast.enabled
  csvPaint()
}

function csvToggleBoost() {
  _csvCast.elevenlabs.speakerBoost = !_csvCast.elevenlabs.speakerBoost
  csvPaint()
}

function csvSetProvider(id) {
  if (!csvProvider(id)) return
  _csvCast.provider = id
  csvPaint()
}

function csvSetSrc(src) {
  _csvSrc[csvNow()] = src === 'custom' ? 'custom' : 'preset'
  csvPaint()
}

function csvTypeCustom(e) {
  var clean = csvCleanId(e.target.value)
  // 就地把脏字符抹掉：留到保存时才报错，用户看不出是哪一个字符出的问题
  if (e.target.value !== clean) e.target.value = clean
  _csvCustom[csvNow()] = clean
}

function csvSlide(e) {
  var ns = e.target.getAttribute('data-csvns')
  var key = e.target.getAttribute('data-csvkey')
  var list = ns === 'el' ? CSV_EL_SLIDERS : CSV_MM_SLIDERS
  var scope = ns === 'el' ? _csvCast.elevenlabs : _csvCast.minimax

  for (var i = 0; i < list.length; i++) {
    if (list[i].key !== key) continue
    scope[key] = csvClamp(list[i], e.target.value)
    csvPaintSlider(list[i], ns)
    return
  }
}

// 当前生效的服务商。每个角色各选各的，与全局那份 voice.config 无关
function csvNow() {
  return _csvCast.provider
}

// ===== 弹窗 =====
function csvOpenVoicePicker() {
  var provider = csvNow()
  var list = csvVoiceList(provider)
  if (!list.length) { showToast(CSV_MM_EMPTY); return }

  var cur = provider === 'elevenlabs' ? _csvCast.elevenlabs.voiceId : _csvCast.minimax.voiceId
  var rows = []
  for (var i = 0; i < list.length; i++) {
    // 没写说明的（MiniMax 那批）就挂 id：名字是中文的，光看名字对不上控制台里的那一条
    rows.push({ id: list[i].id, name: list[i].name, sub: list[i].sub || list[i].id })
  }
  csvOpenModal('选择音色', 'SELECT VOICE', 'voice', rows, cur, list.length + ' 个音色可用')
}

function csvOpenEmotionPicker() {
  var rows = []
  for (var i = 0; i < CSV_MM_EMOTIONS.length; i++) {
    rows.push({ id: CSV_MM_EMOTIONS[i].id, name: CSV_MM_EMOTIONS[i].name, sub: '' })
  }
  csvOpenModal('选择情绪', 'SELECT EMOTION', 'emotion', rows, _csvCast.minimax.emotion, '')
}

function csvOpenLangPicker() {
  var rows = []
  for (var i = 0; i < CSV_MM_LANGS.length; i++) {
    // 副标题挂官方值：搜英文名也能搜到，选完还能对着控制台核一眼
    rows.push({ id: CSV_MM_LANGS[i].id, name: CSV_MM_LANGS[i].name, sub: CSV_MM_LANGS[i].id })
  }
  csvOpenModal('语种增强', 'LANGUAGE BOOST', 'language', rows, _csvCast.minimax.language, '')
}

function csvOpenModal(title, eyebrow, kind, rows, selected, count) {
  if (!_csvModalEl) return

  _csvModalEl.querySelector('.api-modal-title').textContent = title
  _csvModalEl.querySelector('.api-modal-eyebrow').textContent = eyebrow
  _csvModalEl.querySelector('.api-modal-count').textContent = count

  var html = ''
  for (var i = 0; i < rows.length; i++) {
    // id 里可能有引号之外的怪字符，进 innerHTML 之前一律转义
    var on = rows[i].id === selected ? ' is-selected' : ''
    // 中文名与官方值一起进搜索键：搜「日」和搜 japanese 都能命中
    var key = (rows[i].name + ' ' + rows[i].id + ' ' + (rows[i].sub || '')).toLowerCase()
    html += '<button class="api-model csv-choice' + on + '" type="button"' +
              ' data-act="csv-choose" data-kind="' + kind + '" data-id="' + escapeHtml(rows[i].id) + '"' +
              ' data-search="' + escapeHtml(key) + '">' +
              '<span class="csv-choice-text">' +
                '<span class="api-model-name">' + escapeHtml(rows[i].name) + '</span>' +
                (rows[i].sub ? '<span class="csv-choice-sub">' + escapeHtml(rows[i].sub) + '</span>' : '') +
              '</span>' +
              '<span class="api-model-check"><re-icon icon="check" size="16"></re-icon></span>' +
            '</button>'
  }
  _csvModalListEl.innerHTML = html
  _csvModalListEl.scrollTop = 0

  _csvModalRows = []
  var rowEls = _csvModalListEl.querySelectorAll('.api-model')
  for (var r = 0; r < rowEls.length; r++) _csvModalRows.push(rowEls[r])
  apiApplyRowCorners(_csvModalRows)

  // 上一次的搜索词不能带进新一次打开
  if (_csvModalSearchEl) _csvModalSearchEl.value = ''
  if (_csvModalSearchBoxEl) _csvModalSearchBoxEl.hidden = rows.length <= API_PICKER_SEARCH_MIN
  if (_csvModalEmptyEl) _csvModalEmptyEl.hidden = true

  _csvModalEl.hidden = false
  // 强制同步重排，让关闭态先生效再加 show，否则没有淡入 / 缩放动画
  void _csvModalEl.offsetHeight
  _csvModalEl.classList.add('show')
}

function csvFilterModal(query) {
  var q = String(query == null ? '' : query).trim().toLowerCase()
  var anyVisible = false

  for (var i = 0; i < _csvModalRows.length; i++) {
    var hit = !q || _csvModalRows[i].getAttribute('data-search').indexOf(q) !== -1
    _csvModalRows[i].classList[hit ? 'remove' : 'add']('is-hidden')
    if (hit) anyVisible = true
  }

  // 首尾大角要跟着可见行走，否则筛完之后圆角挂在一行被藏起来的元素上
  apiApplyRowCorners(_csvModalRows)
  if (_csvModalEmptyEl) _csvModalEmptyEl.hidden = anyVisible
}

function csvCloseModal() {
  if (!_csvModalEl) return
  _csvModalEl.classList.remove('show')
  _csvModalEl.hidden = true
}

function csvChoose(kind, id) {
  if (kind === 'emotion') {
    if (csvEmotion(id)) _csvCast.minimax.emotion = id
    csvCloseModal()
    csvPaint()
    return
  }

  if (kind === 'language') {
    if (csvLang(id)) _csvCast.minimax.language = id
    csvCloseModal()
    csvPaint()
    return
  }

  var provider = csvNow()
  var v = csvFindVoice(provider, id)
  if (!v) { csvCloseModal(); return }

  var scope = provider === 'elevenlabs' ? _csvCast.elevenlabs : _csvCast.minimax
  scope.voiceId = v.id
  scope.voiceName = v.name
  csvCloseModal()
  csvPaint()
}

// ===== 保存 =====
function csvSave() {
  var provider = csvNow()
  var scope = provider === 'elevenlabs' ? _csvCast.elevenlabs : _csvCast.minimax

  // 手填那一档以输入框里的为准；预置那一档的 voiceId 在选中时就已经落进草稿
  if (_csvSrc[provider] === 'custom') {
    var typed = csvCleanId(_csvCustom[provider])
    scope.voiceId = typed
    scope.voiceName = ''
  }

  // 没启用就不校验：只是把开关关着的状态存下来，音色空着是正常的
  if (_csvCast.enabled && !scope.voiceId) {
    // 预置清单空着时那一行本来就按不动，再让用户去「选择音色」是把人支到死路上
    if (_csvSrc[provider] === 'custom') showToast('请填写 voice_id')
    else showToast(csvVoiceList(provider).length ? '请选择音色' : CSV_MM_EMPTY)
    return
  }

  var all = csvAll()
  var next = {}
  for (var k in all) {
    if (Object.prototype.hasOwnProperty.call(all, k)) next[k] = all[k]
  }
  // 存副本：与手上这份共用一个对象的话，写盘失败时内存里已经是新的了
  next[_csvId] = csvNormalizeOne(_csvCast)

  if (!storeSet(CSV_KEY, next)) {
    showToast(CSV_SAVE_FAIL)
    return
  }
  _csvAll = next

  // 回填归一化之后的值，让用户看到真正存下去的内容
  _csvCast = csvNormalizeOne(next[_csvId])
  csvSyncDraft()
  csvPaint()
  showToast('已保存')
}

// ===== 画 =====
function csvPaint() {
  var provider = csvNow()
  var on = _csvCast.enabled

  _csvEl.classList[on ? 'remove' : 'add']('is-off')
  _csvEl.querySelector('.csv-switch').setAttribute('aria-pressed', on ? 'true' : 'false')
  _csvEl.querySelector('.csv-boost').setAttribute('aria-pressed', _csvCast.elevenlabs.speakerBoost ? 'true' : 'false')

  csvPaintProviders(provider)
  csvPaintVoice(provider)
  csvPaintParams(provider)
}

function csvPaintProviders(provider) {
  var opts = _csvEl.querySelectorAll('.csv-opts .voice-opt')
  for (var i = 0; i < opts.length; i++) {
    var hit = opts[i].getAttribute('data-id') === provider
    opts[i].classList[hit ? 'add' : 'remove']('is-selected')
  }
}

function csvPaintVoice(provider) {
  var list = csvVoiceList(provider)
  var src = _csvSrc[provider] === 'custom' ? 'custom' : 'preset'

  var btns = _csvEl.querySelectorAll('.csv-src-btn')
  for (var i = 0; i < btns.length; i++) {
    var on = btns[i].getAttribute('data-src') === src
    btns[i].classList[on ? 'add' : 'remove']('is-active')
  }
  var panels = _csvEl.querySelectorAll('[data-csvpanel]')
  for (var p = 0; p < panels.length; p++) {
    var hit = panels[p].getAttribute('data-csvpanel') === src
    panels[p].classList[hit ? 'add' : 'remove']('is-active')
  }

  // 预置那一档：清单空着时行按不动，直接说明白还没接
  var row = _csvEl.querySelector('.csv-pick-row')
  var empty = _csvEl.querySelector('.csv-empty')
  row.disabled = !list.length
  empty.hidden = !!list.length
  empty.textContent = list.length ? '' : CSV_MM_EMPTY

  var scope = provider === 'elevenlabs' ? _csvCast.elevenlabs : _csvCast.minimax
  var value = row.querySelector('.api-row-value')
  var v = csvFindVoice(provider, scope.voiceId)
  var shown = v ? v.name : (scope.voiceId || '')
  value.textContent = shown || '未选择'
  value.classList[shown ? 'remove' : 'add']('is-empty')

  var input = _csvEl.querySelector('.csv-custom-input')
  if (input && input.value !== (_csvCustom[provider] || '')) input.value = _csvCustom[provider] || ''

  // 口音那句只对 ElevenLabs 成立，MiniMax 下挂着是噪音
  var hint = _csvEl.querySelector('.csv-hint')
  if (hint) hint.hidden = provider !== 'elevenlabs'
}

function csvPaintParams(provider) {
  var panels = _csvEl.querySelectorAll('[data-csvparam]')
  for (var i = 0; i < panels.length; i++) {
    var hit = panels[i].getAttribute('data-csvparam') === provider
    panels[i].classList[hit ? 'add' : 'remove']('is-active')
  }

  for (var m = 0; m < CSV_MM_SLIDERS.length; m++) csvPaintSlider(CSV_MM_SLIDERS[m], 'mm')
  for (var e = 0; e < CSV_EL_SLIDERS.length; e++) csvPaintSlider(CSV_EL_SLIDERS[e], 'el')

  var row = _csvEl.querySelector('.csv-emo-row .api-row-value')
  var emo = csvEmotion(_csvCast.minimax.emotion)
  row.textContent = emo ? emo.name : '不指定'
  row.classList[_csvCast.minimax.emotion ? 'remove' : 'add']('is-empty')

  var lrow = _csvEl.querySelector('.csv-lang-row .api-row-value')
  var lang = csvLang(_csvCast.minimax.language)
  lrow.textContent = lang ? lang.name : '不指定'
  lrow.classList[_csvCast.minimax.language ? 'remove' : 'add']('is-empty')
}

function csvPaintSlider(s, ns) {
  var input = _csvEl.querySelector('.csv-range[data-csvns="' + ns + '"][data-csvkey="' + s.key + '"]')
  var val = _csvEl.querySelector('[data-csvval="' + ns + '-' + s.key + '"]')
  if (!input || !val) return

  var v = ns === 'el' ? _csvCast.elevenlabs[s.key] : _csvCast.minimax[s.key]
  input.value = String(v)
  // 步进不足 1 的用一位小数，pitch 那种整数步进不该显示成 0.0
  val.textContent = s.step < 1 ? v.toFixed(s.step < 0.1 ? 2 : 1) : String(v)
  // webkit 没有 ::-webkit-slider-progress，已填充那一段只能靠这条比例
  input.style.setProperty('--api-fill', ((v - s.min) / (s.max - s.min) * 100) + '%')
}

// 存下来的只有一个 voiceId，来源要现算：在内置清单里就是「预置」，否则是「自定义」。
// 清单为空的那一边永远落到「自定义」，正好是 MiniMax 现在的样子
function csvSyncDraft() {
  _csvSrc = {}
  _csvCustom = {}

  var kinds = ['minimax', 'elevenlabs']
  for (var i = 0; i < kinds.length; i++) {
    var p = kinds[i]
    var id = _csvCast[p].voiceId
    var known = !!csvFindVoice(p, id)
    _csvSrc[p] = id && !known ? 'custom' : 'preset'
    _csvCustom[p] = known ? '' : id
  }
}

// ===== 开 / 关 =====
function openChatSetVoicePage(contactId) {
  if (!ctFindContact(contactId)) return

  if (!_csvEl) {
    _csvEl = buildChatSetVoicePage()
    if (!_csvEl) return
  }

  _csvId = contactId
  // 深拷一份来改：没点保存的编辑不留到下一次，也不能污染内存里那张表
  _csvCast = csvNormalizeOne(csvOne(contactId))
  csvSyncDraft()
  csvCloseModal()                           // 上次留下的弹窗不能带进新一次打开
  csvPaint()
  _csvBodyEl.scrollTop = 0

  _csvEl.setAttribute('aria-hidden', 'false')

  // 强制同步重排，让关闭态先生效再加 show，否则没有滑入动画
  void _csvEl.offsetHeight
  _csvEl.classList.add('show')
}

function closeChatSetVoicePage() {
  if (!_csvEl) return
  csvCloseModal()
  _csvEl.classList.remove('show')
  _csvEl.setAttribute('aria-hidden', 'true')
}

// 会话页整页关闭时用：本页直接消失，不播滑出动画，与 csHideNow() 同一个理由
function csvHideNow() {
  if (!_csvEl) return
  csvCloseModal()
  _csvEl.classList.add('is-swap')
  _csvEl.classList.remove('show')
  void _csvEl.offsetHeight
  _csvEl.classList.remove('is-swap')
  _csvEl.setAttribute('aria-hidden', 'true')
}
