// ===== 聊天会话页 =====
// 设计与理由见 PROMPT/21_聊天会话页.md
// 从聊天主页面的会话行点进来的二级页：一个好友一条会话。
// 页面首次打开才创建、之后常驻 DOM 复用，关闭时不 remove()。
//
// 依赖：store.js、home.js（escapeHtml / showToast）、avatar-picker.js（AVATAR_FALLBACK）、
//       chat-main.js（ctFindContact / ctFace / ctMyAvatar / ctRenderChats / ctPad /
//       ctShowModal / ctHideModal）、setting-api.js（.api-modal 的样式）。
//       因此本文件必须排在以上文件之后加载。
// 反过来 chat-main.js 会调本文件的 cvLast() / cvSummary() / cvDropMessages() / cvClearAll()，
// 那个文件排在本文件之前，只在渲染与点击时才会用到，解析期不依赖。
// 收藏走 chat-fav.js 的 cfAdd()，那个文件排在本文件之后，同样只在点击时才用到。

var CV_SLIDE = 300               // 必须与 css/chat/chat-room.css .cv-page 的 transition 一致
var CV_MSG_KEY = 'chat.messages'

// 一组最多跨这么久：拿本组第一条的时刻当锚，超出就另起一组。
// 拿相邻两条的间隔当口径的话，一直隔九分钟发能把一组拖到无限长
var CV_GROUP_MS = 10 * 60 * 1000

var CV_ONLINE = 'Online'
var CV_TYPING = '对方正在输入…'          // 等回复、以及这一轮还没放完时顶栏挂的字
var CV_PLACEHOLDER = 'Message...'
var CV_EMPTY = '暂无历史消息'
var CV_TODO = '功能开发中'
var CV_COPIED = '已复制'
var CV_COPY_FAIL = '复制失败，浏览器不允许写剪贴板'
var CV_PUSH_FAIL = '发送失败，浏览器不允许本地存储'
var CV_DROP_FAIL = '删除失败，浏览器不允许本地存储'
var CV_PICK_NONE = '选择消息'
var CV_VOICE_SUM = '[语音]'                // 会话行摘要里语音消息的占位

// 语音消息：本站没有录音也没有播放，气泡里那条是按字数算出来的模拟语音。
// 秒数 = 向上取整(字数 / 4)，夹在 1~60 秒之间；空白不发音，算字数时先去掉。
// 宽度只在 4~60 秒之间线性变化 —— 4 秒以内一律最短宽，否则一两个字的语音条会短到不成形
var CV_VOICE_CPS = 4
var CV_VOICE_MIN_S = 1
var CV_VOICE_MAX_S = 60
var CV_VOICE_FLAT_S = 4
// 这两个只用来算波形有几根，不写进样式。上限留得住 —— 加上播放键、秒数与气泡内边距之后，
// 整条还要塞进 .cv-col 那 74% 里。
// 下限是「气泡整条」量出来定的：播放键 + 秒数 + 内边距本身就占掉 66px，
// 想让最短的那条气泡收到 110px 上下，留给波形的只有这么多
var CV_VOICE_MIN_W = 44
var CV_VOICE_MAX_W = 176

var CV_WAVE_BAR = 3                        // 波形单根宽，与 css 的 .cv-wave-track > i 同值
var CV_WAVE_GAP = 3                        // 波形根间距，与 css 的 .cv-wave-track gap 同值
// 波形高度按这个环取，起点由消息 id 的哈希决定：每条语音的波形固定且各不相同，
// 重画列表也不会变样。最大值必须等于 css 里 .cv-wave-track 的高度
var CV_WAVE_H = [8, 14, 18, 11, 20, 9, 16, 13, 19, 10, 15, 12]

// 真语音（见 PROMPT/39_语音条真播.md）。配了语音的角色，语音条播的是真的 mp3；
// 没配、没生成、生成失败一律回落上面那套模拟播放 —— 绝不能点了没反应
var CV_VOICE_AGAIN = '语音已就绪，再点一次播放'
var CV_VOICE_BROKEN = '这条语音播不出来，已按模拟播放'

var CV_MIC_IDLE = '点击开始说话'
var CV_MIC_ON = '正在识别，再次点击结束'
var CV_MIC_NONE = '当前浏览器不支持语音识别，请直接打字'
var CV_MIC_DENY = '麦克风被拒绝，前往浏览器设置放行'
var CV_MIC_FAIL = '语音识别无法启动，请直接打字'
var CV_MIC_QUIET = '未识别到语音，请重新识别'
var CV_MIC_NET = '语音识别服务链接失败'
var CV_VOICE_LANG = 'zh-CN'                // 识别语种，全站中文，不跟随系统

// 转账。金额一律以「分」的整数存与算，只有显示那一步才换成两位小数 ——
// 存元的小数会在归一化与比较上引出浮点误差
var CV_PAY_SUM = '[转账]'                  // 会话行摘要里转账消息的前缀，后面跟金额
var CV_PAY_SIGN = '¥'
var CV_PAY_MAX = 2000000                   // 单笔上限，分
var CV_PAY_INT = 8                         // 整数位上限，只用来裁输入，真正的判定走 CV_PAY_MAX
var CV_PAY_MEMO_MAX = 24                   // 留言上限，写转账弹窗与模型回复共用这一个数
var CV_PAY_CAP = '单笔上限 ' + CV_PAY_SIGN + '20,000.00'
var CV_PAY_OVER = '已超出单笔上限'
var CV_PAY_TAKEN = '已收款'
var CV_PAY_BACKED = '已退回'
var CV_PAY_TAKE_FAIL = '收款失败，浏览器不允许本地存储'
var CV_PAY_BACK_FAIL = '退回失败，浏览器不允许本地存储'
var CV_PAY_EYEBROW = 'TRANSFER'            // 卡上状态行右端那枚小标，与弹窗标题下面那行同一个词

// 一笔转账的三种状态，存在 st 里。收下与退回都是终态，之后这条只能点开看
var CV_PAY_ST = { wait: 1, got: 1, back: 1 }

// 位置。地点存在 text 里、详细地址存在 addr 里，两者都是手打的字 ——
// 本站不取真实定位、也不做逆地理编码，卡上那张地图是画出来的，与坐标无关
var CV_LOC_SUM = '[位置]'                  // 会话行摘要里位置消息的前缀，后面跟地点
var CV_LOC_EYEBROW = 'LOCATION'
var CV_LOC_NAME_MAX = 24
var CV_LOC_ADDR_MAX = 48

// 链接。地址存在 url 里、站名存在 text 里、正文存在 desc 里，三样都是手打的字 ——
// 本站不发请求、不抓标题也不截图，卡上那扇浏览器窗是画出来的，与真的网页无关
var CV_LINK_SUM = '[链接]'                 // 会话行摘要里链接消息的前缀，后面跟站名
var CV_LINK_EYEBROW = 'LINK'
var CV_LINK_NAME_MAX = 24
var CV_LINK_URL_MAX = 200
var CV_LINK_TEXT_MAX = 500
var CV_LINK_REAL = '真实链接还没接入'       // 选择弹窗里「真实链接」那一项点了只说这一句

// 照片与拍照是两个入口、同一种消息（kind 都是 photo），差别只在有没有真图，见 §16：
//
// - **照片**：用户自己传一张本地图片。本体走图片资产层（assetId 存在 src 里，
//   见 PROMPT/27_图片资产.md），消息里另存 w/h 让气泡先按比例占住位；
//   描述是**选填**的，与位置的详细地址同一档，存在 text 里。
// - **拍照**：模拟件，本站拍不到照。内容是手打的字（**必填**，同样存在 text 里），
//   图用全站同一张占位图顶上，消息里没有 src。占位图的路径不写进消息 ——
//   存了的话换图要迁移全部历史消息
var CV_PHOTO_SRC = 'icon/ava/01chat.png'
var CV_PHOTO_SUM = '[照片]'
var CV_PHOTO_EYEBROW = 'PHOTO'
var CV_PHOTO_TEXT_MAX = 500
var CV_PHOTO_FAIL = '照片保存失败，浏览器存不下了'
// 气泡里那张图的比例上下限：太长太扁的图会把一行撑成一整屏，超出的裁着显示，
// 想看完整的点开详情。竖 3:4 ～ 横 4:3，与常见手机照片同档
var CV_PHOTO_AR_MIN = 0.75
var CV_PHOTO_AR_MAX = 1.3333

// 译文。模型说外语时把译文写成「（译：…）」，见 PROMPT/28 §0.4 与本页 §17。
// 括号连同「译：」都只是给这里认的标记，页面上一个字都不露 ——
// 摊出来的是正文下面另起的一块，不带括号。
// 认标记不认括号：中文正文里正常用的全角括号一律不动
var CV_TR_RE = /[（(]\s*译\s*[：:]\s*([^（）()]*)[）)]/g

// 撤回。撤回**不删内容**：原文连同 kind 与各自那几个字段照旧留在存储里，
// 只多挂一个 rc 标记与撤回时刻，列表上折成一行提示，点提示再把原文摊开看。
// 真实 IM 那种「撤回即销毁」在这里没有意义 —— 本站只有自己一个人，
// 撤回是「把这条从对话里收起来」，不是「让内容消失」
var CV_RC_ME = '你撤回了一条消息'
var CV_RC_TA = '撤回了一条消息'            // 前面接对方昵称
var CV_RC_HINT = '查看'
var CV_RC_SUM = '[消息已撤回]'             // 会话行摘要与引用预览共用这一句
var CV_RC_DONE = '已撤回'
var CV_RC_FAIL = '撤回失败，浏览器不允许本地存储'
var CV_RC_EYEBROW = 'RECALLED MESSAGE'
var CV_RC_SENT = '发送于 '
var CV_RC_AT = '撤回于 '

// 详情弹窗顶上那枚小标：撤回之后列表上看不出这原本是条什么，先说清是哪一种
var CV_RC_KIND = {
  text: '文字消息', voice: '语音消息', transfer: '转账', location: '位置',
  link: '链接', photo: '照片'
}

// 转账卡与详情弹窗里的状态文案。同一条转账在两处措辞不同：
// 卡上要说「现在能做什么」，详情里要说「现在是什么状态」
var CV_PAY_CARD = {
  meWait: '待对方收款',     meGot: '对方已收款', meBack: '对方已退回',
  taWait: '待收款', taGot: '已收款',     taBack: '已退回'
}
var CV_PAY_VIEW = {
  meWait: '等待对方确认收款', meGot: '对方已收款', meBack: '对方已退回',
  taWait: '待收款',           taGot: '已收款',     taBack: '你已退回'
}

// 底栏加号弹出的面板，一行四个、按数组顺序排。
// 带 act 的「语音」「转账」「拍照」「照片」「位置」「链接」是真的，其余仍是壳、点了只弹一句提示，
// 之后接真功能时给各项补上 act 即可，排布不用动。
// 「拍照」与「照片」是两件事，见 §16：前者是模拟件（占位图 + 手打的内容），
// 后者是真的传一张本地图片进来
var CV_MORE = [
  { name: '重回',     icon: 'refresh' },
  { name: '语音',     icon: 'mic', act: 'voice-open' },
  { name: '转账',     icon: 'transfer-h', act: 'pay-new' },
  { name: '表情',     icon: 'file-smile' },
  { name: '拍照',     icon: 'camera', act: 'shot-new' },
  { name: '照片',     icon: 'gallery3', act: 'photo-new' },
  { name: '语音通话', icon: 'phone' },
  { name: '视频通话', icon: 'video' },
  { name: '位置',     icon: 'map-point', act: 'loc-new' },
  { name: '链接',     icon: 'link', act: 'link-new' },
  { name: '约会邀请',  icon: 'envelope-open' },
  { name: '剧场',     icon: 'mask-happy' }
]

// 长按气泡弹出的操作菜单，一行四个、按数组顺序排。
// 带 act 的六项是真的：复制写剪贴板、撤回把这条折起来、引用把这条压进底栏、
// 收藏存一份快照进「我的收藏」、删除立刻删、多选进多选态；
// 没有 act 的「编辑」还是壳，点了什么都不做，接真功能时补上 act 即可，排布不用动
var CV_MENU = [
  { name: '复制', icon: 'copy', act: 'msg-copy' },
  { name: '撤回', icon: 'restart', act: 'msg-recall' },
  { name: '引用', icon: 'square-top-up', act: 'msg-quote' },
  { name: '收藏', icon: 'star', act: 'msg-fav' },
  { name: '编辑', icon: 'pen' },
  { name: '删除', icon: 'trash6', act: 'msg-delete' },
  { name: '多选', icon: 'check-square', act: 'msg-pick' }
]

// 引用。被引的那条只存一份快照（谁发的 + 一句预览），不回头去查原消息 ——
// 原消息随时会被删掉，跟着一起消失的引用等于把上下文也删了。
// id 仍然留着，只用来点一下跳回去；跳不到就说一句，不影响这条引用本身
var CV_Q_MAX = 60                          // 预览截断长度，超出接省略号
var CV_Q_ME = '我'
var CV_Q_GONE = '原消息已被删除'
var CV_Q_HIT_MS = 1200                     // 跳过去之后高亮多久，与 css 的 cv-hit 同值

var CV_PRESS_MS = 500            // 与 home-drag.js 的 LONG_PRESS_MS 同值
var CV_PRESS_CANCEL_PX2 = 100    // 10px：超过就判定为滚动，取消长按
var CV_MENU_GAP = 8              // 菜单与气泡之间
var CV_MENU_EDGE = 12            // 菜单离屏幕两侧
var CV_MENU_SAFE = 8             // 菜单离顶栏 / 底栏

// 曾经这里有三条写死的示例消息（CV_SEED / cvSeed()）。接上魔法棒之后删掉了 ——
// 留着的话每个新好友的第一句永远是同一段话，角色人设当场破功。
// 新会话现在是空的，第一句由角色自己开口（《28》§4.9 的「主动开口」那一支）

var _cvAll = null                // 全部会话，null 表示还没从存储里读过；读过之后它就是唯一真相
var _cvSeq = 0
var _cvId = ''                   // 当前会话的好友 id

var _cvPeerName = ''             // 顶栏挂着的那个人的名字。顶栏的字会被「正在输入」顶掉，
                                 // 引用块与撤回提示要的是名字本身，只能另存一份

var _cvQuote = null              // 正在引用的那条的快照：{ id, me, text }，发出去就清空

var _cvPress = null              // 长按记账：{ pointerId, x, y, bubble, timer }
var _cvPicking = false           // 多选态
var _cvPicked = {}               // 多选态里勾上的消息 id，{ id: true }

// 译文被放下来的消息 id，{ id: true }。只活在这一次运行里，不落存储 ——
// 展不展开是「这一眼想不想看」，不是这条消息的属性
var _cvTrOn = {}

var _cvEl = null
var _cvHeaderEl = null
var _cvBodyEl = null
var _cvWallEl = null
var _cvListEl = null
var _cvEmptyEl = null
var _cvNameEl = null
var _cvAvatarEl = null
var _cvInputEl = null
var _cvSendEl = null
var _cvWandEl = null
var _cvBarEl = null
var _cvQBarEl = null             // 底栏上沿那条引用条，没在引用时 hidden
var _cvQBarNameEl = null
var _cvQBarSumEl = null
var _cvMoreModalEl = null
var _cvMenuModalEl = null
var _cvMenuEl = null
var _cvMenuRowEl = null          // 当前被抬到遮罩之上的那一行
var _cvMenuMsgId = ''            // 菜单正对着的那条消息
var _cvPickHeaderEl = null
var _cvPickCountEl = null
var _cvPickAllEl = null
var _cvPickBarEl = null
var _cvVoiceModalEl = null
var _cvVoiceInputEl = null
var _cvVoiceMicEl = null
var _cvVoiceMicTextEl = null
var _cvVoiceSendEl = null
var _cvPayModalEl = null
var _cvPayAmtEl = null           // 金额条整块，超上限时下划线跟着提示行一起变深
var _cvPayInputEl = null
var _cvPayMemoEl = null
var _cvPayHintEl = null
var _cvPaySendEl = null
var _cvPayViewEl = null
var _cvPvMsgId = ''              // 详情弹窗正对着的那条转账
var _cvPvNumEl = null
var _cvPvNoteEl = null
var _cvPvStateEl = null
var _cvPvTimeEl = null
var _cvLocModalEl = null
var _cvLocNameEl = null
var _cvLocAddrEl = null
var _cvLocSendEl = null
var _cvLocViewEl = null
var _cvLvNameEl = null
var _cvLvAddrEl = null
var _cvLvTimeEl = null
var _cvLinkPickEl = null         // 选虚拟 / 真实的那张弹窗
var _cvLinkModalEl = null
var _cvLinkNameEl = null
var _cvLinkUrlEl = null
var _cvLinkTextEl = null
var _cvLinkSendEl = null
var _cvLinkViewEl = null
var _cvShotModalEl = null        // 写拍照弹窗
var _cvShotTextEl = null
var _cvShotSendEl = null
var _cvPhotoModalEl = null       // 写照片弹窗
var _cvPhotoShotEl = null
var _cvPhotoShotImgEl = null
var _cvPhotoFileEl = null
var _cvPhotoTextEl = null
var _cvPhotoSendEl = null
var _cvPhotoPick = null          // 选好还没发出去的那张：{ data, w, h }，关弹窗清空
var _cvPhotoBusy = false         // 正在落图，发送键这期间点不动
var _cvPhotoViewEl = null        // 照片详情弹窗
var _cvPtImgEl = null
var _cvPtShotEl = null
var _cvPtTextEl = null
var _cvPtTimeEl = null
var _cvRcViewEl = null           // 撤回详情弹窗
var _cvRcKindEl = null
var _cvRcBodyEl = null
var _cvRcSentEl = null           // 两个时刻并排一行，各占一个 span
var _cvRcAtEl = null
var _cvLkWinEl = null           // 详情弹窗里那扇浏览器窗，每次打开重画
var _cvLkUrlEl = null
var _cvLkTextEl = null
var _cvLkTimeEl = null

var _cvPlayEl = null             // 正在「播放」的那条语音气泡，同时只允许一条
var _cvPlayTimer = 0
var _cvAudio = null              // 播真语音那一个 <audio>，全页共用，第一次用到才建
var _cvAudioUrl = ''             // 它正挂着的那个 blob: 地址，停下来时要撤掉

var _cvHitEl = null              // 跳过去之后正亮着的那一行，同时只允许一条
var _cvHitTimer = 0

var _cvSr = null                 // SpeechRecognition 实例，第一次用到才建
var _cvSrOn = false
var _cvSrBase = ''               // 开录时输入框里已有的字，识别结果接在它后面
var _cvSrFinal = ''              // 本次开录累计的最终结果
var _cvSrErr = false             // 已经因为出错弹过提示，onend 不再重复弹

// ===== 数据归一化 =====
// 只认这五个特例，其余（含没有这个字段的旧数据）一律当文字
function cvKind(k) {
  return k === 'voice' || k === 'transfer' || k === 'location' ||
         k === 'link' || k === 'photo' ? k : 'text'
}

// 存下来的金额换成合法的「分」。非法一律 0，调用方拿它当「这条转账不成立」
function cvPayCents(v) {
  if (typeof v !== 'number' || !isFinite(v)) return 0
  var n = Math.round(v)
  return n > 0 && n <= CV_PAY_MAX ? n : 0
}

// 存下来的转账状态。认不出的一律回到待收款；
// 只有布尔 got 的旧数据也走这里折成三态，不必迁移存储
function cvPaySt(src) {
  if (CV_PAY_ST[src.st] === 1) return src.st
  return src.got === true ? 'got' : 'wait'
}

// 存下来的图片像素尺寸。认不出一律 0，调用方拿它当「这张图不知道多大」
function cvPhotoSide(v) {
  if (typeof v !== 'number' || !isFinite(v) || v <= 0) return 0
  return Math.round(v)
}

// 存下来的引用快照。id 与预览缺哪一件都拼不出那一块，整份丢掉当没引用过 ——
// 丢的只是一块引用，这条消息本身照常显示
function cvNormalizeQuote(raw) {
  if (!raw || typeof raw !== 'object') return null
  var id = typeof raw.id === 'string' ? raw.id : ''
  var text = typeof raw.text === 'string' ? raw.text : ''
  if (!id || !text) return null
  return { id: id, me: raw.me === true, text: text.slice(0, CV_Q_MAX) }
}

// 存储是用户可以随手改的，读回来的一律不能信
function cvNormalizeMsg(raw) {
  var src = raw && typeof raw === 'object' ? raw : {}
  var text = typeof src.text === 'string' ? src.text : ''
  var kind = cvKind(src.kind)
  // 转账认金额、照片认图、其余认文字：各自缺了那一件，这条消息在页面上就没有意义
  // （转账的 text 是选填的留言、照片的 text 是选填的描述，空着照样是一条完整的消息）
  var amt = kind === 'transfer' ? cvPayCents(src.amt) : 0
  // 老的「文字照片」没有图、只有描述，那批也算数 —— 不能因为改了实现就把用户的历史消息判废
  var pic = kind === 'photo' && typeof src.src === 'string' ? src.src : ''
  if (kind === 'transfer' && !amt) return null
  if (kind === 'photo' && !pic && !text) return null
  if (kind !== 'transfer' && kind !== 'photo' && !text) return null

  // 链接还要多认一件地址：站名与地址缺了哪一个，这张卡都画不出来
  var url = kind === 'link' && typeof src.url === 'string' ? src.url.trim() : ''
  if (kind === 'link' && !url) return null

  _cvSeq++
  var m = {
    id: typeof src.id === 'string' && src.id ? src.id : 'm' + _cvSeq,
    me: src.me === true,
    kind: kind,
    text: text,
    at: typeof src.at === 'number' && isFinite(src.at) ? src.at : 0
  }
  if (kind === 'transfer') {
    m.amt = amt
    m.st = cvPaySt(src)
  }
  // 详细地址是选填的，缺了照样是一张完整的卡，所以不参与上面那道丢弃判定
  if (kind === 'location') m.addr = typeof src.addr === 'string' ? src.addr : ''
  // 正文同样是选填的，理由与上面那条一样
  if (kind === 'link') {
    m.url = url
    m.desc = typeof src.desc === 'string' ? src.desc : ''
  }
  // 图不在这里，src 只是它在资产仓库里的编号。w/h 认不出就当 0，气泡退回 1:1 占位
  if (kind === 'photo') {
    m.src = pic
    m.w = cvPhotoSide(src.w)
    m.h = cvPhotoSide(src.h)
  }
  // 撤回同样是五种消息都可能有的，所以这一件也不跟着 kind 走。
  // 认不出撤回时刻就退回发送时刻 —— 缺它只影响详情里那一行小字，不该把整条消息丢掉
  if (src.rc === true) {
    m.rc = true
    m.rcAt = typeof src.rcAt === 'number' && isFinite(src.rcAt) ? src.rcAt : m.at
  }
  // 四种消息都可能是回复出来的，所以这一件不跟着 kind 走
  var q = cvNormalizeQuote(src.q)
  if (q) m.q = q
  return m
}

function cvNormalizeAll(raw) {
  var out = {}
  if (!raw || typeof raw !== 'object') return out
  for (var id in raw) {
    if (!Object.prototype.hasOwnProperty.call(raw, id)) continue
    var list = raw[id]
    if (Object.prototype.toString.call(list) !== '[object Array]') continue
    var rows = []
    for (var i = 0; i < list.length; i++) {
      var m = cvNormalizeMsg(list[i])
      if (m) rows.push(m)
    }
    out[id] = rows
  }
  return out
}

// ===== 读写 =====
function cvAll() {
  if (_cvAll === null) _cvAll = cvNormalizeAll(storeGet(CV_MSG_KEY, null))
  return _cvAll
}

function cvSave() {
  return storeSet(CV_MSG_KEY, cvAll())
}

function cvList(id) {
  var all = cvAll()
  return Object.prototype.hasOwnProperty.call(all, id) ? all[id] : []
}

// 聊天主页面的会话行用它取摘要与时间。没有消息时返回 null
function cvLast(id) {
  var list = cvList(id)
  return list.length ? list[list.length - 1] : null
}

// 会话行的摘要文案。语音条在列表里只显示占位 —— 那条消息在页面上本来就是听的，
// 把模拟出来的文字摊在列表上会露馅。
// 转账反过来要带上金额：那是它最该在列表里被一眼看到的东西，也没什么好藏的
function cvSummary(m) {
  // 撤回压在最前面：列表行与引用块都不该再摊出被收起来的那句话，
  // 想看原文只有点开那条提示这一条路
  if (m.rc) return CV_RC_SUM
  if (m.kind === 'voice') return CV_VOICE_SUM
  if (m.kind === 'transfer') return CV_PAY_SUM + ' ' + CV_PAY_SIGN + cvPayText(m.amt)
  if (m.kind === 'location') return CV_LOC_SUM + ' ' + m.text
  if (m.kind === 'link') return CV_LINK_SUM + ' ' + m.text
  // 照片只显示占位：那条消息在页面上本来就是看图的，把内容摊在列表上与语音同一个理由
  if (m.kind === 'photo') return CV_PHOTO_SUM
  // 摘要与引用预览不带译文（§17）：这两处本来就短还要截断
  return cvTransStrip(m.text)
}

// 好友没了，会话跟着走 —— 留着只会变成永远读不到的垃圾
function cvDropMessages(id) {
  var all = cvAll()
  if (!Object.prototype.hasOwnProperty.call(all, id)) return
  var gone = all[id]
  delete all[id]
  if (cvSave()) cvDropAssets(gone)
}

function cvClearAll() {
  var all = cvAll()
  for (var id in all) {
    if (Object.prototype.hasOwnProperty.call(all, id)) cvDropAssets(all[id])
  }
  _cvAll = {}
  storeRemove(CV_MSG_KEY)
}

// 消息没了，它那张图跟着删。图在 blob 仓库里，不在消息这份 kv 数据里 ——
// 不主动删的话它既不会被读到、也不会被清掉，只是一直占着配额。
// **一定要等消息那边落盘成功再调**：先删图后落盘失败的话，剩下的是一条指向空处的照片
function cvDropAssets(list) {
  if (!list) return
  for (var i = 0; i < list.length; i++) {
    if (list[i].kind === 'photo' && list[i].src) assetDel(list[i].src)
    // 语音那条真播的 mp3 同理（《38》§8.7）：不删就是一份谁也读不到、
    // 还占着那 20 个名额之一的音频
    if (list[i].kind === 'voice' && typeof cvtDrop === 'function') cvtDrop(list[i].id)
  }
}

// 落盘失败保持内存干净并弹提示，绝不假装发送成功。
// ex 是各类消息自己那几个字段：转账要 amt「分」，位置要 addr，链接要 url 与 desc。
// 走对象不走位置参数 —— 只用得上其中一件的调用方不必再拿 0 去占前面的空位
function cvPush(id, me, text, kind, ex) {
  var all = cvAll()
  var had = Object.prototype.hasOwnProperty.call(all, id)
  var before = had ? all[id] : null
  var more = ex || {}

  _cvSeq++
  var row = {
    id: 'm' + Date.now() + '-' + _cvSeq,
    me: me,
    kind: cvKind(kind),
    text: text,
    at: Date.now()
  }
  if (row.kind === 'transfer') {
    row.amt = more.amt
    row.st = 'wait'                          // 刚发出去的转账一定是待收款
  }
  if (row.kind === 'location') row.addr = more.addr || ''
  if (row.kind === 'link') {
    row.url = more.url
    row.desc = more.desc || ''
  }
  // 图已经先落进资产仓库了，这里存的是它的编号与尺寸
  if (row.kind === 'photo') {
    row.src = more.src || ''
    row.w = more.w || 0
    row.h = more.h || 0
  }
  // 引用在这一处统一挂上：底栏挂着引用条时发出去的**任何一种**消息都是回复，
  // 五个发送口不必各自记得带上它
  if (_cvQuote) row.q = _cvQuote
  all[id] = (before || []).concat([row])

  if (cvSave()) {
    cvSetQuote(null)                         // 落进去了才算引用完，失败时那条引用还得留着
    return true
  }

  if (had) all[id] = before
  else delete all[id]
  return false
}

// 按 id 从当前会话里删掉若干条，ids 是 { id: true }。
// 返回真正删掉的条数；落盘失败返回 -1 并把内存还原，绝不假装删掉了
function cvRemove(ids) {
  var all = cvAll()
  if (!Object.prototype.hasOwnProperty.call(all, _cvId)) return 0

  var before = all[_cvId]
  var kept = []
  var dropped = []
  for (var i = 0; i < before.length; i++) {
    if (ids[before[i].id] !== true) kept.push(before[i])
    else dropped.push(before[i])
  }

  var gone = dropped.length
  if (!gone) return 0

  all[_cvId] = kept
  if (cvSave()) {
    cvDropAssets(dropped)
    return gone
  }

  all[_cvId] = before
  return -1
}

function cvFind(id) {
  var list = cvList(_cvId)
  for (var i = 0; i < list.length; i++) {
    if (list[i].id === id) return list[i]
  }
  return null
}

// ===== 时间 =====
function cvClock(ts) {
  if (!ts) return ''
  var d = new Date(ts)
  return ctPad(d.getHours()) + ':' + ctPad(d.getMinutes())
}

// 同一天的消息算一组，分隔线按它切
function cvDayKey(ts) {
  var d = new Date(ts)
  return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate()
}

// 时刻缺了就当没隔开：算出 NaN 会把每条都判成新组，整份列表全散开
function cvFar(ts, from) {
  if (!isFinite(ts) || !isFinite(from)) return false
  return ts - from > CV_GROUP_MS
}

function cvDayText(ts) {
  var d = new Date(ts)
  var now = new Date()
  if (cvDayKey(ts) === cvDayKey(now.getTime())) return '今天'
  if (cvDayKey(ts) === cvDayKey(now.getTime() - 86400000)) return '昨天'
  return (d.getMonth() + 1) + '月' + d.getDate() + '日'
}

// ===== 建页面「只跑一次」=====
function buildChatRoomPage() {
  var app = document.getElementById('app')
  // 缺少元素报错 —— 静默 return 会变成「点了会话行什么都不发生且无从排查」
  if (!app) {
    console.error('buildChatRoomPage: 缺少 #app，检查 index.html 骨架')
    return null
  }

  var el = document.createElement('div')
  el.className = 'cv-page'
  el.setAttribute('aria-hidden', 'true')

  // 一次 innerHTML 整体赋值：一次解析、一次回流，比逐个 appendChild 便宜
  el.innerHTML =
    '<div class="cv-header">' +
      // 返回键与右边两颗图标同一款：不套灰底圆，只是一枚图标
      '<button class="cv-act cv-back" type="button" aria-label="返回">' +
        '<re-icon icon="angle-left" size="20"></re-icon>' +
      '</button>' +
      '<div class="cv-peer">' +
        '<span class="cv-peer-avatar"><img src="' + AVATAR_FALLBACK + '" alt=""></span>' +
        '<span class="cv-peer-text">' +
          '<span class="cv-peer-name"></span>' +
          '<span class="cv-peer-state"><i class="cv-dot"></i>' + CV_ONLINE + '</span>' +
        '</span>' +
      '</div>' +
      '<div class="cv-acts">' +
        '<button class="cv-act" type="button" data-act="todo" aria-label="定位">' +
          '<re-icon icon="pin-wave" size="20"></re-icon>' +
        '</button>' +
        '<button class="cv-act" type="button" data-act="setting" aria-label="聊天设置">' +
          '<re-icon icon="info-circle" size="20"></re-icon>' +
        '</button>' +
      '</div>' +
    '</div>' +

    // 多选态的顶栏：与上面那条互斥显示，高度做成一样，进出多选时消息不会跳
    '<div class="cv-pick-header">' +
      '<button class="cv-pick-text cv-pick-cancel" type="button" data-act="pick-exit">取消</button>' +
      '<span class="cv-pick-count"></span>' +
      '<button class="cv-pick-text cv-pick-all" type="button" data-act="pick-all">全选</button>' +
    '</div>' +

    // 背景层与消息区裹在一起：外壳只是给绝对定位的背景一个框，
    // 顶栏与输入栏在框外，图铺不到它们身上（《33》§2）
    '<div class="cv-main">' +
      '<div class="cv-wall" aria-hidden="true" hidden>' +
        '<div class="cv-wall-img"></div>' +
        '<div class="cv-wall-dim"></div>' +
      '</div>' +
      '<div class="cv-body scroll-area">' +
        '<div class="cv-list"></div>' +
        '<div class="cv-empty" hidden></div>' +
      '</div>' +
    '</div>' +

    // 引用条贴在底栏上沿，与底栏是一体的两条：正在引用谁、引的是哪一句，右端一颗撤销键。
    // 它与输入栏同进同出，多选态里跟着一起藏
    '<div class="cv-qbar" hidden>' +
      '<re-icon icon="square-top-up" size="15"></re-icon>' +
      '<span class="cv-qbar-line">' +
        '<span class="cv-qbar-name"></span>' +
        '<span class="cv-qbar-sum"></span>' +
      '</span>' +
      '<button class="cv-qbar-x" type="button" data-act="quote-drop" aria-label="取消引用">' +
        '<re-icon icon="close-circle" size="18"></re-icon>' +
      '</button>' +
    '</div>' +

    '<div class="cv-bar">' +
      '<button class="cv-tool" type="button" data-act="more-open" aria-label="更多操作">' +
        '<re-icon icon="plus" size="22"></re-icon>' +
      '</button>' +
      '<div class="cv-field">' +
        '<textarea class="cv-input" rows="1" aria-label="消息"' +
                 ' placeholder="' + CV_PLACEHOLDER + '"' +
                 ' autocomplete="off" autocorrect="off" autocapitalize="sentences"' +
                 ' spellcheck="false" enterkeyhint="enter"></textarea>' +
      '</div>' +
      // 本期唯一的回复触发键：点一下，发一次请求，回来铺进列表（《28》§1）
      '<button class="cv-tool cv-wand" type="button" data-act="ai-reply" aria-label="让对方回一轮">' +
        '<re-icon icon="wand3" size="20"></re-icon>' +
      '</button>' +
      '<button class="cv-send is-idle" type="button" data-act="send" aria-label="发送">' +
        '<re-icon icon="plane" size="18"></re-icon>' +
      '</button>' +
    '</div>' +

    // 多选态的底栏：与输入栏互斥显示。转发本期只有这层壳，不绑事件
    '<div class="cv-pick-bar is-idle">' +
      '<button class="cv-pick-act" type="button" data-act="pick-delete">' +
        '<re-icon icon="trash6" size="20"></re-icon><span>删除</span>' +
      '</button>' +
      '<button class="cv-pick-act" type="button">' +
        '<re-icon icon="forward-right" size="20"></re-icon><span>转发</span>' +
      '</button>' +
      '<button class="cv-pick-act" type="button" data-act="pick-fav">' +
        '<re-icon icon="star" size="20"></re-icon><span>收藏</span>' +
      '</button>' +
    '</div>' +

    // 弹窗与 .cv-body 平级：放进滚动区会跟着消息一起滚
    cvMoreModalHtml() +
    cvMenuModalHtml() +
    cvVoiceModalHtml() +
    cvPayModalHtml() +
    cvPayViewHtml() +
    cvLocModalHtml() +
    cvLocViewHtml() +
    cvLinkPickHtml() +
    cvLinkModalHtml() +
    cvLinkDetailHtml() +
    cvShotModalHtml() +
    cvPhotoModalHtml() +
    cvPhotoViewHtml() +
    cvRcViewHtml()

  app.appendChild(el)

  // 缓存节点引用，之后不再查 DOM
  _cvHeaderEl = el.querySelector('.cv-header')
  _cvBodyEl = el.querySelector('.cv-body')
  _cvWallEl = el.querySelector('.cv-wall')
  _cvListEl = el.querySelector('.cv-list')
  _cvEmptyEl = el.querySelector('.cv-empty')
  _cvNameEl = el.querySelector('.cv-peer-name')
  _cvAvatarEl = el.querySelector('.cv-peer-avatar img')
  _cvInputEl = el.querySelector('.cv-input')
  _cvSendEl = el.querySelector('.cv-send')
  _cvWandEl = el.querySelector('.cv-wand')
  _cvBarEl = el.querySelector('.cv-bar')
  _cvQBarEl = el.querySelector('.cv-qbar')
  _cvQBarNameEl = el.querySelector('.cv-qbar-name')
  _cvQBarSumEl = el.querySelector('.cv-qbar-sum')
  _cvMoreModalEl = el.querySelector('.cv-more-modal')
  _cvMenuModalEl = el.querySelector('.cv-menu-modal')
  _cvMenuEl = el.querySelector('.cv-menu')
  _cvPickHeaderEl = el.querySelector('.cv-pick-header')
  _cvPickCountEl = el.querySelector('.cv-pick-count')
  _cvPickAllEl = el.querySelector('.cv-pick-all')
  _cvPickBarEl = el.querySelector('.cv-pick-bar')
  _cvVoiceModalEl = el.querySelector('.cv-voice-modal')
  _cvVoiceInputEl = el.querySelector('.cv-voice-input')
  _cvVoiceMicEl = el.querySelector('.cv-voice-mic')
  _cvVoiceMicTextEl = el.querySelector('.cv-voice-mic-text')
  _cvVoiceSendEl = el.querySelector('.cv-voice-send')
  _cvPayModalEl = el.querySelector('.cv-pay-modal')
  _cvPayAmtEl = el.querySelector('.cv-pay-amt')
  _cvPayInputEl = el.querySelector('.cv-pay-input')
  _cvPayMemoEl = el.querySelector('.cv-pay-memo-input')
  _cvPayHintEl = el.querySelector('.cv-pay-hint')
  _cvPaySendEl = el.querySelector('.cv-pay-send')
  _cvPayViewEl = el.querySelector('.cv-pay-view')
  _cvPvNumEl = el.querySelector('.cv-pv-num')
  _cvPvNoteEl = el.querySelector('.cv-pv-note')
  _cvPvStateEl = el.querySelector('.cv-pv-state')
  _cvPvTimeEl = el.querySelector('.cv-pv-time')
  _cvLocModalEl = el.querySelector('.cv-loc-modal')
  _cvLocNameEl = el.querySelector('.cv-loc-name-input')
  _cvLocAddrEl = el.querySelector('.cv-loc-addr-input')
  _cvLocSendEl = el.querySelector('.cv-loc-send')
  _cvLocViewEl = el.querySelector('.cv-loc-view')
  _cvLvNameEl = el.querySelector('.cv-lv-name')
  _cvLvAddrEl = el.querySelector('.cv-lv-addr')
  _cvLvTimeEl = el.querySelector('.cv-lv-time')
  _cvLinkPickEl = el.querySelector('.cv-link-pick')
  _cvLinkModalEl = el.querySelector('.cv-link-modal')
  _cvLinkNameEl = el.querySelector('.cv-link-name-input')
  _cvLinkUrlEl = el.querySelector('.cv-link-url-input')
  _cvLinkTextEl = el.querySelector('.cv-link-text-input')
  _cvLinkSendEl = el.querySelector('.cv-link-send')
  _cvLinkViewEl = el.querySelector('.cv-link-view')
  _cvLkWinEl = el.querySelector('.cv-lk-win')
  _cvLkUrlEl = el.querySelector('.cv-lk-url')
  _cvLkTextEl = el.querySelector('.cv-lk-text')
  _cvLkTimeEl = el.querySelector('.cv-lk-time')
  _cvShotModalEl = el.querySelector('.cv-shot-modal')
  _cvShotTextEl = el.querySelector('.cv-shot-text-input')
  _cvShotSendEl = el.querySelector('.cv-shot-send')
  _cvPhotoModalEl = el.querySelector('.cv-photo-modal')
  _cvPhotoShotEl = el.querySelector('.cv-photo-shot')
  _cvPhotoShotImgEl = el.querySelector('.cv-photo-shot-img')
  _cvPhotoFileEl = el.querySelector('.cv-photo-file')
  _cvPhotoTextEl = el.querySelector('.cv-photo-text-input')
  _cvPhotoSendEl = el.querySelector('.cv-photo-send')
  _cvPhotoViewEl = el.querySelector('.cv-photo-view')
  _cvPtImgEl = el.querySelector('.cv-pt-img')
  _cvPtShotEl = el.querySelector('.cv-pt-shot')
  _cvPtTextEl = el.querySelector('.cv-pt-text')
  _cvPtTimeEl = el.querySelector('.cv-pt-time')
  _cvRcViewEl = el.querySelector('.cv-rc-view')
  _cvRcKindEl = el.querySelector('.cv-rc-kind')
  _cvRcBodyEl = el.querySelector('.cv-rc-body')
  _cvRcSentEl = el.querySelector('.cv-rc-sent')
  _cvRcAtEl = el.querySelector('.cv-rc-at')

  _cvEmptyEl.textContent = CV_EMPTY

  cvBindEvents(el)
  return el
}

// 底栏加号弹出的多功能面板：一行四个，图标压在灰圆里、文字在下面。
// 弹窗骨架复用 .api-modal，遮罩是纯色压暗、没有毛玻璃。
// 卡里只有这张宫格：没有标题、也没有取消键 —— 点遮罩就是取消，摆一颗按钮是多余的一步
function cvMoreModalHtml() {
  var html = '<div class="api-modal cv-more-modal" hidden>' +
               '<div class="api-modal-scrim" data-act="more-close"></div>' +
               '<div class="api-modal-card" role="dialog" aria-modal="true" aria-label="更多功能">' +
                 '<div class="cv-more-grid">'

  for (var i = 0; i < CV_MORE.length; i++) {
    var item = CV_MORE[i]
    html += '<button class="cv-more-item" type="button" data-act="' + (item.act || 'todo') + '">' +
              '<span class="cv-more-ico"><re-icon icon="' + item.icon + '" size="20"></re-icon></span>' +
              '<span class="cv-more-label">' + escapeHtml(item.name) + '</span>' +
            '</button>'
  }

  return html + '</div></div></div>'
}

// 长按气泡弹出的操作菜单：遮罩（.api-modal，只剩一层压暗）与菜单本体拆成两件，
// 都挂在 .cv-page 直属。菜单必须压过被按住的那一行（.is-acting，z-index: 6），
// 留在外壳里就只能在外壳那个层叠上下文内比大小，永远压不过去。
// 两件的 hidden 由 cvOpenMenu() / cvCloseMenu() 一起开关，别处认的还是外壳那一个
function cvMenuModalHtml() {
  var html = '<div class="api-modal cv-menu-modal" hidden>' +
               '<div class="api-modal-scrim" data-act="menu-close"></div>' +
             '</div>' +
             '<div class="cv-menu" role="menu" aria-label="消息操作" hidden>'

  for (var i = 0; i < CV_MENU.length; i++) {
    var item = CV_MENU[i]
    html += '<button class="cv-menu-item" type="button" role="menuitem"' +
              (item.act ? ' data-act="' + item.act + '"' : '') + '>' +
              '<re-icon icon="' + item.icon + '" size="16"></re-icon>' +
              '<span class="cv-menu-label">' + escapeHtml(item.name) + '</span>' +
            '</button>'
  }

  return html + '</div>'
}

// 本页每张居中弹窗的标题条：上英文小标、下中文标题一起靠左，右边一颗圆底的叉。
// 规范见 PROMPT/06_API设置页.md §弹窗标题条的两种形态。
// closeAct 与该弹窗遮罩上那个 data-act 同名 —— 点叉与点遮罩收的是同一张卡
function cvModalHeadHtml(eyebrow, title, closeAct) {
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

// 加号面板里「语音」弹出的写语音弹窗：居中卡片，骨架与「添加好友」那几张同一套。
// 一张卡里两条路：直接打字，或点麦克风把说的话识别成字 —— 两条路最后都是同一段文字，
// 发出去就是一条语音条。识别不可用时麦克风压暗、打字照常
function cvVoiceModalHtml() {
  return '<div class="api-modal cv-voice-modal" hidden>' +
           '<div class="api-modal-scrim" data-act="voice-close"></div>' +
           '<div class="api-modal-card" role="dialog" aria-modal="true" aria-label="发送语音">' +
             cvModalHeadHtml('VOICE MESSAGE', '发送语音', 'voice-close') +
             '<div class="cv-voice-field">' +
               '<textarea class="cv-voice-input" rows="3" aria-label="语音内容"' +
                        ' placeholder="说点什么，或者直接打字"' +
                        ' autocomplete="off" autocorrect="off" autocapitalize="sentences"' +
                        ' spellcheck="false"></textarea>' +
             '</div>' +
             // 麦克风整块居中：圆在上、状态文字在下，与加号面板那种「图标 + 下面一行字」是一套
             '<button class="cv-voice-mic" type="button" data-act="voice-mic">' +
               '<span class="cv-voice-mic-ring"><re-icon icon="mic" size="22"></re-icon></span>' +
               '<span class="cv-voice-mic-text">' + CV_MIC_IDLE + '</span>' +
             '</button>' +
             // 按钮行必须裹在 .api-modal-foot 里：卡片是纵向 flex，
             // 直接摆一行会被压扁（那一层没有 flex: none）
             '<div class="api-modal-foot">' +
               '<div class="api-modal-acts">' +
                 '<button class="api-modal-btn" type="button" data-act="voice-close">取消</button>' +
                 '<button class="api-modal-btn is-solid cv-voice-send is-idle" type="button" data-act="voice-send">发送</button>' +
               '</div>' +
             '</div>' +
           '</div>' +
         '</div>'
}

// 加号面板里「转账」弹出的写转账弹窗：居中卡片，骨架与写语音那张同一套。
// 卡里从上到下是金额条、上限提示、留言、两颗按钮 —— 金额是主角，所以它独占一条下划线，
// 不像留言那样收在灰底槽里
function cvPayModalHtml() {
  return '<div class="api-modal cv-pay-modal" hidden>' +
           '<div class="api-modal-scrim" data-act="pay-close"></div>' +
           '<div class="api-modal-card" role="dialog" aria-modal="true" aria-label="转账">' +
             cvModalHeadHtml('TRANSFER', '转账', 'pay-close') +
             // type 只能是 text：number 会带上浏览器自己那对上下箭头，
             // 还会在非法输入时把 value 读成空字符串，本页的过滤就没法做了
             '<div class="cv-pay-amt">' +
               '<span class="cv-pay-sign">' + CV_PAY_SIGN + '</span>' +
               '<input class="cv-pay-input" type="text" inputmode="decimal" aria-label="转账金额"' +
                     ' placeholder="0.00" autocomplete="off" autocorrect="off"' +
                     ' spellcheck="false">' +
             '</div>' +
             '<div class="cv-pay-hint">' + CV_PAY_CAP + '</div>' +
             '<div class="cv-pay-memo">' +
               '<input class="cv-pay-memo-input" type="text" maxlength="' + CV_PAY_MEMO_MAX + '" aria-label="转账说明"' +
                     ' placeholder="添加转账说明「选填」" autocomplete="off" autocorrect="off"' +
                     ' spellcheck="false">' +
             '</div>' +
             '<div class="api-modal-foot">' +
               '<div class="api-modal-acts">' +
                 '<button class="api-modal-btn" type="button" data-act="pay-close">取消</button>' +
                 '<button class="api-modal-btn is-solid cv-pay-send is-idle" type="button" data-act="pay-send">转账</button>' +
               '</div>' +
             '</div>' +
           '</div>' +
         '</div>'
}

// 点转账卡弹出的详情弹窗：标题条与其余居中弹窗同一套，卡里是一张收据 ——
// 圆 → 金额 → 留言 → 状态 → 时间自上而下居中，不铺色带也不给留言套灰槽。
// 内容每次打开由 cvOpenPayView() 现填，状态记在弹窗根上的 is-done / is-got / is-back；
// 对方发来还没收的那条底下摆两颗键，靠根上的 is-act 换出来
function cvPayViewHtml() {
  return '<div class="api-modal cv-pay-view" hidden>' +
           '<div class="api-modal-scrim" data-act="pv-close"></div>' +
           '<div class="api-modal-card" role="dialog" aria-modal="true" aria-label="转账详情">' +
             cvModalHeadHtml('TRANSFER', '转账详情', 'pv-close') +
             // 三枚图标都在结构里，靠 is-got / is-back 换露哪一枚，与卡上那枚同一个处理
             '<div class="cv-pv-ring">' +
               '<re-icon class="cv-pv-ico-wait" icon="transfer-h" size="26"></re-icon>' +
               '<re-icon class="cv-pv-ico-got" icon="check" size="26"></re-icon>' +
               '<re-icon class="cv-pv-ico-back" icon="undo-circle" size="26"></re-icon>' +
             '</div>' +
             '<div class="cv-pv-num"></div>' +
             '<div class="cv-pv-note" hidden></div>' +
             '<div class="cv-pv-state"></div>' +
             '<div class="cv-pv-time"></div>' +
             // 接收是主键、退回是次键 —— 退回同样是一步到位、不再追问，
             // 与「删除点了就删」是同一套规矩。只有对方发来还没收的那条露这一行，
             // 其余状态没有可按的动作，整条底部由 css 靠根上的 is-act 收掉
             '<div class="api-modal-foot">' +
               '<div class="api-modal-acts">' +
                 '<button class="api-modal-btn" type="button" data-act="pv-back">退回</button>' +
                 '<button class="api-modal-btn is-solid" type="button" data-act="pv-take">接收</button>' +
               '</div>' +
             '</div>' +
           '</div>' +
         '</div>'
}

// 卡与详情弹窗共用的那张假地图的内容：路网、街区、中间一枚钉。
// 本站没有地图数据，这几笔与地点、坐标都无关，纯粹是让这张卡一眼像个地方
function cvLocMapHtml() {
  return '<i class="cv-loc-road cv-loc-road-a"></i>' +
         '<i class="cv-loc-road cv-loc-road-b"></i>' +
         '<i class="cv-loc-road cv-loc-road-c"></i>' +
         '<i class="cv-loc-park"></i>' +
         '<span class="cv-loc-pin"><re-icon icon="map-point" size="15"></re-icon></span>'
}

// 加号面板里「位置」弹出的写位置弹窗：居中卡片，骨架与写转账那张同一套。
// 地点与详细地址各收在一条灰底槽里，每条槽头上顶一行英文小标题分开。
// 「获取定位」本期是壳（data-act="todo"）：真定位与逆地理编码都还没接，
// 接的时候把这颗的 act 换掉即可，卡里其余不用动
function cvLocModalHtml() {
  return '<div class="api-modal cv-loc-modal" hidden>' +
           '<div class="api-modal-scrim" data-act="loc-close"></div>' +
           '<div class="api-modal-card" role="dialog" aria-modal="true" aria-label="发送位置">' +
             cvModalHeadHtml(CV_LOC_EYEBROW, '发送位置', 'loc-close') +
             '<div class="cv-loc-label">PLACE</div>' +
             '<div class="cv-loc-name-field">' +
               '<input class="cv-loc-name-input" type="text" maxlength="' + CV_LOC_NAME_MAX + '"' +
                     ' aria-label="地点" placeholder="地点名称" autocomplete="off"' +
                     ' autocorrect="off" spellcheck="false">' +
             '</div>' +
             '<div class="cv-loc-label">ADDRESS</div>' +
             '<div class="cv-loc-addr-field">' +
               '<input class="cv-loc-addr-input" type="text" maxlength="' + CV_LOC_ADDR_MAX + '"' +
                     ' aria-label="详细地址" placeholder="详细地址「选填」" autocomplete="off"' +
                     ' autocorrect="off" spellcheck="false">' +
             '</div>' +
             '<button class="cv-loc-here" type="button" data-act="todo">' +
               '<re-icon icon="pin-wave" size="17"></re-icon>' +
               '<span>获取定位</span>' +
             '</button>' +
             '<div class="api-modal-foot">' +
               '<div class="api-modal-acts">' +
                 '<button class="api-modal-btn" type="button" data-act="loc-close">取消</button>' +
                 '<button class="api-modal-btn is-solid cv-loc-send is-idle" type="button" data-act="loc-send">发送</button>' +
               '</div>' +
             '</div>' +
           '</div>' +
         '</div>'
}

// 点位置卡弹出的详情弹窗：标题条与其余居中弹窗同一套，时间紧跟标题、压在地图上方，
// 底下是放大一档的同一张地图 → 地点 → 详细地址，整列居中。
// 没有可按出结果的动作，底部不留按钮 —— 收起来走右上那颗叉或遮罩
function cvLocViewHtml() {
  return '<div class="api-modal cv-loc-view" hidden>' +
           '<div class="api-modal-scrim" data-act="lv-close"></div>' +
           '<div class="api-modal-card" role="dialog" aria-modal="true" aria-label="位置详情">' +
             cvModalHeadHtml(CV_LOC_EYEBROW, '位置详情', 'lv-close') +
             '<div class="cv-lv-time"></div>' +
             '<div class="cv-lv-map">' + cvLocMapHtml() + '</div>' +
             '<div class="cv-lv-name"></div>' +
             '<div class="cv-lv-addr" hidden></div>' +
           '</div>' +
         '</div>'
}

// 详情弹窗里那扇画出来的浏览器窗：三颗窗控点、地址栏，窗身里一行标题。
// 本站不发请求也不抓网页，这扇窗与真实网页无关，纯粹是让这块一眼像个网页。
// 地址栏里写主机名 —— 真的浏览器也是这么显示的，整条路径塞进去只会被截成一串乱码，
// 完整地址在窗底下那行小字里给全。窗身里只有标题，正文在更下面自己那一块里
function cvLinkWinHtml(m) {
  return '<span class="cv-link-chrome">' +
           '<i class="cv-link-dot"></i><i class="cv-link-dot"></i><i class="cv-link-dot"></i>' +
           '<span class="cv-link-bar">' +
             '<re-icon icon="lock" size="11"></re-icon>' +
             '<span class="cv-link-addr">' + escapeHtml(cvLinkHost(m.url)) + '</span>' +
           '</span>' +
         '</span>' +
         '<span class="cv-link-page">' +
           '<span class="cv-link-heading">' + escapeHtml(m.text) + '</span>' +
         '</span>'
}

// 加号面板里「链接」弹出的选类型弹窗：两行选项，各是「图标 + 两行字 + 箭头」。
// 真实链接本期没有任何东西可接 —— 那一行压暗、点了只说一句，
// 不做成能点进去再说「开发中」的空壳。
// 底部不留按钮：选类型没有「确定」这一步，退出走右上那颗叉或遮罩
function cvLinkPickHtml() {
  return '<div class="api-modal cv-link-pick" hidden>' +
           '<div class="api-modal-scrim" data-act="lp-close"></div>' +
           '<div class="api-modal-card" role="dialog" aria-modal="true" aria-label="发送链接">' +
             cvModalHeadHtml(CV_LINK_EYEBROW, '发送链接', 'lp-close') +
             '<button class="cv-lp-item" type="button" data-act="link-fake">' +
               '<span class="cv-lp-ico"><re-icon icon="link-broken2" size="20"></re-icon></span>' +
               '<span class="cv-lp-text">' +
                 '<span class="cv-lp-name">虚拟链接</span>' +
                 '<span class="cv-lp-sub">虚拟网站地址、内容</span>' +
               '</span>' +
               '<re-icon class="cv-lp-arrow" icon="angle-right" size="16"></re-icon>' +
             '</button>' +
             '<button class="cv-lp-item is-off" type="button" data-act="link-real">' +
               '<span class="cv-lp-ico"><re-icon icon="link5" size="20"></re-icon></span>' +
               '<span class="cv-lp-text">' +
                 '<span class="cv-lp-name">真实链接</span>' +
                 '<span class="cv-lp-sub">支持部分真实网站读取</span>' +
               '</span>' +
               '<re-icon class="cv-lp-arrow" icon="angle-right" size="16"></re-icon>' +
             '</button>' +
           '</div>' +
         '</div>'
}

// 选了「虚拟链接」之后的写链接弹窗：居中卡片，骨架与写位置那张同一套。
// 站名、地址、正文各收在一条灰底槽里 —— 与那张的地点 / 详细地址是同一个分法
function cvLinkModalHtml() {
  return '<div class="api-modal cv-link-modal" hidden>' +
           '<div class="api-modal-scrim" data-act="link-close"></div>' +
           '<div class="api-modal-card" role="dialog" aria-modal="true" aria-label="虚拟链接">' +
             cvModalHeadHtml(CV_LINK_EYEBROW, '虚拟链接', 'link-close') +
             '<div class="cv-link-name-field">' +
               '<re-icon icon="browser-terminal" size="16"></re-icon>' +
               '<input class="cv-link-name-input" type="text" maxlength="' + CV_LINK_NAME_MAX + '"' +
                     ' aria-label="网站名称" placeholder="网站名称" autocomplete="off"' +
                     ' autocorrect="off" autocapitalize="off" spellcheck="false">' +
             '</div>' +
             // type 只能是 text：url 会让浏览器自己弹「请输入网址」，虚拟链接根本不打算合法
             '<div class="cv-link-url-field">' +
               '<re-icon icon="link" size="16"></re-icon>' +
               '<input class="cv-link-url-input" type="text" inputmode="url"' +
                     ' maxlength="' + CV_LINK_URL_MAX + '" aria-label="链接地址"' +
                     ' placeholder="链接地址" autocomplete="off" autocorrect="off"' +
                     ' autocapitalize="off" spellcheck="false">' +
             '</div>' +
             '<div class="cv-link-text-field">' +
               '<textarea class="cv-link-text-input" rows="3" maxlength="' + CV_LINK_TEXT_MAX + '"' +
                        ' aria-label="具体内容" placeholder="具体内容「选填」"' +
                        ' autocomplete="off" autocorrect="off" spellcheck="false"></textarea>' +
             '</div>' +
             '<div class="api-modal-foot">' +
               '<div class="api-modal-acts">' +
                 '<button class="api-modal-btn" type="button" data-act="link-close">取消</button>' +
                 '<button class="api-modal-btn is-solid cv-link-send is-idle" type="button" data-act="link-send">发送</button>' +
               '</div>' +
             '</div>' +
           '</div>' +
         '</div>'
}

// 点链接卡弹出的详情弹窗：标题条与其余居中弹窗同一套，时间紧跟标题、压在窗上方，
// 底下是一扇画出来的浏览器窗 —— 窗顶的地址栏写主机名，窗身里是网站名称当标题。
// 再往下一行小字把站名与整条地址一起给全，最后才是正文。
// 站名不再单独占一行大字：它已经在窗身里当标题了，同一个名字摆两遍只是多一行。
// 没有可按出结果的动作，底部不留按钮 —— 收起来走右上那颗叉或遮罩
function cvLinkDetailHtml() {
  return '<div class="api-modal cv-link-view" hidden>' +
           '<div class="api-modal-scrim" data-act="lv2-close"></div>' +
           '<div class="api-modal-card" role="dialog" aria-modal="true" aria-label="链接详情">' +
             cvModalHeadHtml(CV_LINK_EYEBROW, '链接详情', 'lv2-close') +
             '<div class="cv-lk-time"></div>' +
             '<div class="cv-lk-win"></div>' +
             '<div class="cv-lk-url"></div>' +
             '<div class="cv-lk-text scroll-area" hidden></div>' +
           '</div>' +
         '</div>'
}

// 加号面板里「拍照」弹出的写拍照弹窗：居中卡片，骨架与写链接那张同一套。
// 本站拍不到照，这一张整个是模拟件：图是占位图、内容是手打的字。
// 「生成图片」本期是壳（data-act="todo"）：还没接图像生成，
// 接的时候把这颗的 act 换掉即可，弹窗里其余部分与数据结构都不用动
function cvShotModalHtml() {
  return '<div class="api-modal cv-shot-modal" hidden>' +
           '<div class="api-modal-scrim" data-act="shot-close"></div>' +
           '<div class="api-modal-card" role="dialog" aria-modal="true" aria-label="拍照">' +
             cvModalHeadHtml(CV_PHOTO_EYEBROW, '拍照', 'shot-close') +
             '<div class="cv-shot-frame">' +
               '<img class="cv-shot-frame-img" src="' + CV_PHOTO_SRC + '" alt="">' +
             '</div>' +
             '<div class="cv-shot-text-field">' +
               '<textarea class="cv-shot-text-input" rows="3" maxlength="' + CV_PHOTO_TEXT_MAX + '"' +
                        ' aria-label="照片内容" placeholder="用文字描述这张照片"' +
                        ' autocomplete="off" autocorrect="off" spellcheck="false"></textarea>' +
             '</div>' +
             '<button class="cv-shot-make" type="button" data-act="todo">' +
               '<re-icon icon="wand3" size="17"></re-icon>' +
               '<span>生成图片</span>' +
             '</button>' +
             '<div class="api-modal-foot">' +
               '<div class="api-modal-acts">' +
                 '<button class="api-modal-btn" type="button" data-act="shot-close">取消</button>' +
                 '<button class="api-modal-btn is-solid cv-shot-send is-idle" type="button" data-act="shot-send">发送</button>' +
               '</div>' +
             '</div>' +
           '</div>' +
         '</div>'
}

// 加号面板里「照片」弹出的写照片弹窗：居中卡片，骨架与写链接那张同一套。
// 取景框整个是一颗按钮：空着时是「点击选择照片」，选完就地变预览，再点是重选。
// 文件框藏在弹窗里，与头像弹窗同一个做法 —— 调用方不必自己准备一个 input
function cvPhotoModalHtml() {
  return '<div class="api-modal cv-photo-modal" hidden>' +
           '<div class="api-modal-scrim" data-act="photo-close"></div>' +
           '<div class="api-modal-card" role="dialog" aria-modal="true" aria-label="照片">' +
             cvModalHeadHtml(CV_PHOTO_EYEBROW, '照片', 'photo-close') +
             '<button class="cv-photo-shot" type="button" data-act="photo-pick">' +
               '<span class="cv-photo-shot-tip">' +
                 '<re-icon icon="gallery3" size="22"></re-icon>' +
                 '<span>点击选择照片</span>' +
               '</span>' +
               '<img class="cv-photo-shot-img" alt="" hidden>' +
             '</button>' +
             '<input class="cv-photo-file" type="file" accept="image/*" hidden>' +
             '<div class="cv-photo-text-field">' +
               '<textarea class="cv-photo-text-input" rows="3" maxlength="' + CV_PHOTO_TEXT_MAX + '"' +
                        ' aria-label="照片描述" placeholder="添加描述（选填）"' +
                        ' autocomplete="off" autocorrect="off" spellcheck="false"></textarea>' +
             '</div>' +
             '<div class="api-modal-foot">' +
               '<div class="api-modal-acts">' +
                 '<button class="api-modal-btn" type="button" data-act="photo-close">取消</button>' +
                 '<button class="api-modal-btn is-solid cv-photo-send is-idle" type="button" data-act="photo-send">发送</button>' +
               '</div>' +
             '</div>' +
           '</div>' +
         '</div>'
}

// 点照片气泡弹出的详情弹窗：标题条 → 时间 → 大图 → 描述。
// 这里的图**不裁**（气泡里那张才裁），点开就是为了看完整的一张。
// 没有可按出结果的动作，底部不留按钮 —— 收起来走右上那颗叉或遮罩
function cvPhotoViewHtml() {
  return '<div class="api-modal cv-photo-view" hidden>' +
           '<div class="api-modal-scrim" data-act="pt-close"></div>' +
           '<div class="api-modal-card" role="dialog" aria-modal="true" aria-label="照片详情">' +
             cvModalHeadHtml(CV_PHOTO_EYEBROW, '照片详情', 'pt-close') +
             '<div class="cv-pt-time"></div>' +
             '<div class="cv-pt-shot">' +
               '<img class="cv-pt-img" alt="">' +
             '</div>' +
             '<div class="cv-pt-text scroll-area"></div>' +
           '</div>' +
         '</div>'
}

// 点列表上那行撤回提示弹出的详情弹窗：标题条走 .is-bar 那一套（上英文小标、
// 下中文标题、右边一颗叉），卡里往下是「这原本是哪一种消息」的小标、
// 发送与撤回两个时刻并排一行、原文本身。
// 内容每次打开由 cvOpenRcView() 现填 —— 五种消息摊出来的条目各不相同，写不死在结构里。
// 底部不留按钮：撤回是终态，本站不做「恢复」，收起来走右上那颗叉或遮罩
function cvRcViewHtml() {
  return '<div class="api-modal cv-rc-view" hidden>' +
           '<div class="api-modal-scrim" data-act="rc-close"></div>' +
           '<div class="api-modal-card" role="dialog" aria-modal="true" aria-label="已撤回的消息">' +
             cvModalHeadHtml(CV_RC_EYEBROW, '已撤回的消息', 'rc-close') +
             '<div class="cv-rc-kind"></div>' +
             '<div class="cv-rc-time">' +
               '<span class="cv-rc-sent"></span>；<span class="cv-rc-at"></span>' +
             '</div>' +
             '<div class="cv-rc-body scroll-area"></div>' +
           '</div>' +
         '</div>'
}

// ===== 事件 =====
function cvBindEvents(el) {
  var back = el.querySelector('.cv-back')
  if (back) back.addEventListener('click', closeChatRoom)

  el.addEventListener('click', function(e) {
    // 多选态下整行都是勾选，必须排在 data-act 前面认 ——
    // 否则点在语音条上会去播放，那一行反而勾不上
    if (_cvPicking) {
      var picked = e.target.closest('.cv-row')
      if (picked) { cvTogglePick(picked); return }
    }

    var act = e.target.closest('[data-act]')
    if (act) {
      var name = act.getAttribute('data-act')
      if (name === 'send') { cvSend(); return }
      if (name === 'setting') { openChatSetPage(_cvId); return }
      if (name === 'ai-reply') { cvAiTap(); return }
      if (name === 'voice-open') { cvOpenVoice(); return }
      if (name === 'voice-close') { cvCloseVoice(); return }
      if (name === 'voice-mic') { cvMicToggle(); return }
      if (name === 'voice-send') { cvVoiceSend(); return }
      if (name === 'voice-play') { cvVoiceTap(act); return }
      if (name === 'voice-dl') { cvVoiceDl(act); return }
      if (name === 'trans') { cvTransTap(act); return }
      if (name === 'pay-new') { cvOpenPay(); return }
      if (name === 'pay-close') { cvClosePay(); return }
      if (name === 'pay-send') { cvPaySend(); return }
      if (name === 'pay-open') { cvPayTap(act); return }
      if (name === 'pv-take') { cvPayTake(); return }
      if (name === 'pv-back') { cvPayBack(); return }
      if (name === 'pv-close') { cvClosePayView(); return }
      if (name === 'loc-new') { cvOpenLoc(); return }
      if (name === 'loc-close') { cvCloseLoc(); return }
      if (name === 'loc-send') { cvLocSend(); return }
      if (name === 'loc-open') { cvLocTap(act); return }
      if (name === 'lv-close') { cvCloseLocView(); return }
      if (name === 'link-new') { cvOpenLinkPick(); return }
      if (name === 'lp-close') { cvCloseLinkPick(); return }
      if (name === 'link-fake') { cvOpenLink(); return }
      if (name === 'link-real') { showToast(CV_LINK_REAL); return }
      if (name === 'link-close') { cvCloseLink(); return }
      if (name === 'link-send') { cvLinkSend(); return }
      if (name === 'link-open') { cvLinkTap(act); return }
      if (name === 'lv2-close') { cvCloseLinkView(); return }
      if (name === 'shot-new') { cvOpenShot(); return }
      if (name === 'shot-close') { cvCloseShot(); return }
      if (name === 'shot-send') { cvShotSend(); return }
      if (name === 'photo-new') { cvOpenPhoto(); return }
      if (name === 'photo-pick') { _cvPhotoFileEl.click(); return }
      if (name === 'photo-close') { cvClosePhoto(); return }
      if (name === 'photo-send') { cvPhotoSend(); return }
      if (name === 'photo-open') { cvPhotoTap(act); return }
      if (name === 'pt-close') { cvClosePhotoView(); return }
      if (name === 'more-open') { cvOpenMore(); return }
      if (name === 'more-close') { cvCloseMore(); return }
      if (name === 'menu-close') { cvCloseMenu(); return }
      if (name === 'msg-copy') { cvMenuCopy(); return }
      if (name === 'msg-recall') { cvMenuRecall(); return }
      if (name === 'rc-open') { cvRcTap(act); return }
      if (name === 'rc-close') { cvCloseRcView(); return }
      if (name === 'msg-quote') { cvMenuQuote(); return }
      if (name === 'quote-drop') { cvSetQuote(null); return }
      if (name === 'quote-jump') { cvQuoteTap(act); return }
      if (name === 'msg-fav') { cvMenuFav(); return }
      if (name === 'msg-delete') { cvMenuDelete(); return }
      if (name === 'msg-pick') { cvMenuPick(); return }
      if (name === 'pick-exit') { cvExitPick(); return }
      if (name === 'pick-all') { cvPickAll(); return }
      if (name === 'pick-delete') { cvPickDelete(); return }
      if (name === 'pick-fav') { cvPickFav(); return }
      // 面板里剩下的几项点了不关面板：它们什么都没做，关掉会假装成「操作已完成」
      if (name === 'todo') { showToast(CV_TODO); return }
    }
  })

  _cvVoiceInputEl.addEventListener('input', cvVoicePaint)

  // 只认地点：详细地址是选填的，空着照样能发
  _cvLocNameEl.addEventListener('input', cvLocPaint)

  // 站名与地址缺哪个都发不出去，正文是选填的，不参与
  _cvLinkNameEl.addEventListener('input', cvLinkPaint)
  _cvLinkUrlEl.addEventListener('input', cvLinkPaint)

  // 拍照没有真图，内容是这条消息唯一的一件，空着就发不出去
  _cvShotTextEl.addEventListener('input', cvShotPaint)

  // 照片只认图：描述是选填的，空着照样能发，所以这里不挂 input 监听
  _cvPhotoFileEl.addEventListener('change', cvPhotoFile)

  // 非法字符当场剔掉。回写 value 会把光标顶到末尾，但只在真敲进非法字符时才发生，
  // 那一下光标本来就在末尾
  _cvPayInputEl.addEventListener('input', function() {
    var t = cvPayClean(_cvPayInputEl.value)
    if (t !== _cvPayInputEl.value) _cvPayInputEl.value = t
    cvPayPaint()
  })

  _cvInputEl.addEventListener('input', function() {
    cvAutoGrow()
    cvPaintSend()
  })

  // 桌面上 Enter 直接发、Shift+Enter 换行；手机软键盘的回车走 keyCode 13 之外的路径，
  // 仍然是换行，发送只走按钮
  _cvInputEl.addEventListener('keydown', function(e) {
    if (e.key !== 'Enter' || e.shiftKey) return
    if (e.isComposing) return                // 中文输入法选词时的回车不能当发送
    e.preventDefault()
    cvSend()
  })

  // 软键盘弹起会压缩可视高度，聚焦后把最新一条重新顶到看得见的地方
  _cvInputEl.addEventListener('focus', function() {
    setTimeout(function() { cvScrollBottom() }, CV_SLIDE)
  })

  // 长按气泡：按下在列表上认，移动与抬手在整页上认 —— 手指滑出列表之后
  // pointerup 就不再落在列表里了，计时器会一直挂着
  _cvListEl.addEventListener('pointerdown', cvPressStart)
  el.addEventListener('pointermove', cvPressMove)
  el.addEventListener('pointerup', cvCancelPress)
  el.addEventListener('pointercancel', cvCancelPress)

  // 安卓与桌面长按 / 右键会弹系统菜单，压在自己这套之上
  el.addEventListener('contextmenu', function(e) {
    if (e.target.closest('.cv-bubble')) e.preventDefault()
  })

  // 菜单的落点是开的那一刻按气泡位置算死的，滚一下就对不上了，直接收起
  _cvBodyEl.addEventListener('scroll', function() {
    if (!_cvMenuModalEl.hidden) cvCloseMenu()
  })

  // 头像挂了退回默认图；error 不冒泡，只能用捕获
  el.addEventListener('error', cvImgFallback, true)
}

// ===== 长按 =====
function cvPressStart(e) {
  if (e.button) return                       // 只认主键
  if (_cvPicking) return                     // 多选态下整行是勾选，不再认长按
  var bubble = e.target.closest('.cv-bubble')
  if (!bubble) return

  cvCancelPress()
  _cvPress = {
    pointerId: e.pointerId,
    x: e.clientX,
    y: e.clientY,
    bubble: bubble,
    timer: setTimeout(function() {
      var p = _cvPress
      _cvPress = null
      if (p) cvOpenMenu(p.bubble)
    }, CV_PRESS_MS)
  }
}

function cvPressMove(e) {
  if (!_cvPress || _cvPress.pointerId !== e.pointerId) return
  var dx = e.clientX - _cvPress.x
  var dy = e.clientY - _cvPress.y
  if (dx * dx + dy * dy > CV_PRESS_CANCEL_PX2) cvCancelPress()
}

function cvCancelPress() {
  if (!_cvPress) return
  clearTimeout(_cvPress.timer)
  _cvPress = null
}

function cvImgFallback(e) {
  var img = e.target
  if (!img || img.tagName !== 'IMG') return
  if (img.getAttribute('data-fallback') === '1') return   // 默认图也挂了，不能再换，否则死循环
  img.setAttribute('data-fallback', '1')
  img.src = AVATAR_FALLBACK
}

// ===== 渲染 =====
function cvPaintPeer(face) {
  _cvPeerName = face.name
  cvPaintName()
  _cvAvatarEl.removeAttribute('data-fallback')
  _cvAvatarEl.src = face.avatar
}

// 顶栏那行字：等回复、或这一轮还没放完时挂「正在输入」，其余时候是名字。
// 与魔法棒的明暗同一套写法 —— 不另存一个「在输入吗」的开关，从现有的真相里推
function cvPaintName() {
  if (!_cvNameEl) return
  _cvNameEl.textContent = cvTyping(_cvId) ? CV_TYPING : _cvPeerName
}

function cvTyping(id) {
  return cvAiBusy(id) || cvHoldBusy(id)
}

// 同一个人连着发的算一组：头像只贴第一条、时间只挂最后一条、组内相邻的角收小。
// 换天必定断组 —— 分隔线插在中间，跨着它还连续会看着很怪
function cvRenderList(face) {
  cvCloseMenu()                    // 重画会换掉整份行元素，亮着的那一行会变成再也收不回的孤儿
  cvCancelPress()                  // 还挂着的计时器会拿着已经被换掉的旧气泡去开菜单
  cvStopPlay()                     // 正在播的那条也会被换掉，计时器只会去摘一个脱离文档的元素
  cvStopHit()                      // 正亮着的那一行同理

  var list = cvHoldVisible(cvList(_cvId))    // 这一轮还没放出来的那几条先不画
  if (!list.length) {
    _cvListEl.innerHTML = ''
    _cvEmptyEl.hidden = false
    if (_cvPicking) cvPaintPick()  // 全删光了，计数与底栏要跟着回到零
    return
  }
  _cvEmptyEl.hidden = true

  var skin = csaSides(_cvId)
  _cvListEl.setAttribute('style', cvSkinStyle(_cvId, skin))
  _cvListEl.innerHTML = cvListHtml(list, face.avatar, ctMyAvatar(), skin, true)
  cvPhotoFill(_cvListEl)           // 照片的图不在 HTML 里，画完再异步填
  // 末尾那几条语音的音频先读进内存：点下去那一刻才读盘的话，回来时 iOS 已经不认这一下是用户点的
  if (typeof cvtWarm === 'function') cvtWarm(list)
  if (_cvPicking) cvPaintPick()    // 行元素是新的，勾选状态得重新贴回去
}

// 一份消息拼成的行 html。会话页与「头像显示」页的预览共用这一份 ——
// 分组、头像落在哪一条，两处各写一套就一定会走形。
// withDay = false 时只是不插分隔线，断组规则照旧
function cvListHtml(list, taFace, meFace, skin, withDay) {
  var html = ''
  var day = ''
  var anchor = 0                   // 本组第一条的时刻，断组只跟它比，不跟上一条比

  for (var i = 0; i < list.length; i++) {
    var m = list[i]
    var key = cvDayKey(m.at)
    var newDay = key !== day
    if (newDay) {
      if (withDay) html += '<div class="cv-day">' + escapeHtml(cvDayText(m.at)) + '</div>'
      day = key
    }

    // 撤回的那条自成一组、也把前后两条断开：它在页面上是一行居中的提示不是气泡，
    // 混在一组里会把头像与收角都算歪 —— 顶着它的那条会连头像都没有
    var prev = i > 0 ? list[i - 1] : null
    var next = i + 1 < list.length ? list[i + 1] : null
    var solo = m.rc === true
    // 离本组开头超过 CV_GROUP_MS 也断：同一人连着发也会分段，
    // 上一段末尾那条的时刻就此留在页面上。同一天不重出居中日期 —— 那条只按天插
    var first = newDay || solo || !prev || prev.me !== m.me || prev.rc === true ||
                cvFar(m.at, anchor)
    if (first) anchor = m.at
    var last = solo || !next || next.me !== m.me || next.rc === true ||
               cvDayKey(next.at) !== key || cvFar(next.at, anchor)

    var side = m.me ? skin.me : skin.ta
    var src = m.me ? meFace : taFace
    // 上 / 下方那两种：头像自成一行，撤回那条不给
    var line = side.on && !solo && (side.pos === 'top' || side.pos === 'bottom')

    if (line && side.pos === 'top' && first) html += cvFaceLineHtml(m.me, src, 'top')
    html += cvRowHtml(m, first, last, src, side)
    if (line && side.pos === 'bottom' && last) html += cvFaceLineHtml(m.me, src, 'bot')
  }
  return html
}

// 头像与圆角各自分侧，落在整份列表上，行元素里不重复写
function cvFaceVarStyle(skin) {
  return '--cv-ta-face:' + skin.ta.size + 'px;--cv-ta-round:' + skin.ta.round + '%;' +
         '--cv-me-face:' + skin.me.size + 'px;--cv-me-round:' + skin.me.round + '%;'
}

// 挂在 .cv-list 上的全部皮肤变量：头像那几条 + 气泡那几条。
// style 属性是整条覆写的，凡是要写它的地方都得走这一份 ——
// 少拼一半就等于把另一页的设置抹掉
function cvSkinStyle(id, skin) {
  return cvFaceVarStyle(skin) + csbVarStyle(csbOne(id))
}

// 「头像显示」页改完立刻生效。两颗滑块只动变量，不重画 ——
// 重画会把 scrollTop 夹一次，拖滑块时列表会自己往上跳。
// 显示与位置改的是结构，只能整份重来。
// 人已经翻到别的会话时两件都不做：那份 html 不是这条会话的
function cvFaceVarsSync(id) {
  if (!_cvEl || !_cvListEl || _cvId !== id) return
  _cvListEl.setAttribute('style', cvSkinStyle(id, csaSides(id)))
}

// 「气泡显示」页改完立刻生效。那一页改的全是变量，行结构一条没动，永远不必重画
function cvBubbleSync(id) {
  if (!_cvEl || !_cvListEl || _cvId !== id) return
  _cvListEl.setAttribute('style', cvSkinStyle(id, csaSides(id)))
}

function cvFaceRelist(id) {
  if (!_cvEl || _cvId !== id) return
  var c = ctFindContact(id)
  if (c) cvRenderList(ctFace(c))
}

// ===== 聊天背景 =====
// 三条浓度先贴上去，图另外异步取。「聊天背景」页的预览与本页共用这一份 ——
// 三层怎么叠、模糊往外扩多少，两处各写一套就一定会走形。
// data-wall 记住画的是哪一张：图回来时人可能已经翻到别的会话，
// 认错了会把上一条会话的背景铺到这一条底下（与 assetPaint() 同一个理由）
function cvWallPaint(el, w) {
  var img = el.querySelector('.cv-wall-img')
  if (!img) return

  el.style.setProperty('--cv-wall-opa', w.opa / 100)
  el.style.setProperty('--cv-wall-dim', w.dim / 100)
  el.style.setProperty('--cv-wall-blur', w.blur + 'px')
  el.setAttribute('data-wall', w.img)

  // 没图时整层撤掉：留着的话压暗那层会直接盖在页面底色上，看着像页面自己变灰了
  if (!w.img) {
    el.hidden = true
    img.style.backgroundImage = 'none'
    return
  }
  el.hidden = false

  assetGet(w.img, function(data) {
    if (!document.contains(el) || el.getAttribute('data-wall') !== w.img) return
    // 图丢了就退回没有背景的样子，不能留一层空的压暗
    if (!data) { el.hidden = true; img.style.backgroundImage = 'none'; return }
    img.style.backgroundImage = 'url("' + data + '")'
  })
}

// 「聊天背景」页改完立刻生效。背景与消息列表无关，不必重画那份 html
function cvWallSync(id) {
  if (!_cvEl || !_cvWallEl || _cvId !== id) return
  cvWallPaint(_cvWallEl, cswOne(id))
}

function cvFaceLineHtml(me, src, where) {
  return '<div class="cv-facerow ' + (me ? 'is-me' : 'is-ta') + ' is-' + where + '">' +
           '<img src="' + escapeHtml(src) + '" alt="">' +
         '</div>'
}

function cvRowHtml(m, first, last, avatar, side) {
  var rc = m.rc === true
  // 头像在行内的三种：开头 / 每条 / 结尾。关掉的那一侧与上下方两种都不出这个位，
  // 空壳留着只会让气泡凭空缩进一截
  var inline = side.on && side.pos !== 'top' && side.pos !== 'bottom'
  var hasImg = side.pos === 'each' ? true : (side.pos === 'end' ? last : first)

  var cls = 'cv-row ' + (m.me ? 'is-me' : 'is-ta') +
            (first ? ' is-first' : '') + (last ? ' is-last' : '') + (rc ? ' is-rc' : '') +
            (inline && side.pos === 'end' ? ' is-fend' : '')
  // 撤回的那条不挂头像也不挂时间：它是一行居中的提示，两样都会把它拉回「谁在什么时候说」，
  // 而那正是撤回要收起来的东西。时刻仍在详情弹窗里给全
  // 带 <img> 的只有一条，同组其余留空壳占位，后面的气泡才与它对齐
  var face = inline
    ? '<span class="cv-face">' +
        (hasImg && !rc ? '<img src="' + escapeHtml(avatar) + '" alt="">' : '') +
      '</span>'
    : ''
  var meta = last && !rc ? '<span class="cv-meta">' + escapeHtml(cvClock(m.at)) + '</span>' : ''

  // 勾选圈平时 display: none，只有多选态才占位 —— 写死在结构里，
  // 进出多选就不用重画整份列表
  // 语音是两件：气泡本体，加上展开才出现的文字块，它们是兄弟不是父子
  var bubble
  if (rc) bubble = cvRcHtml(m)
  else if (m.kind === 'voice') bubble = cvVoiceHtml(m)
  else if (m.kind === 'transfer') bubble = cvPayHtml(m)
  else if (m.kind === 'location') bubble = cvLocHtml(m)
  else if (m.kind === 'link') bubble = cvLinkHtml(m)
  else if (m.kind === 'photo') bubble = cvPhotoHtml(m)
  // 译文（§17）在气泡里跟着原文走，拼进去的字全过了 escapeHtml
  else bubble = '<span class="cv-bubble"' + cvTransHost(m) + '>' + cvTransHtml(m.text) + '</span>'

  // 引用块摆在气泡**上面**、与它是兄弟不是父子：被引的那句不是这条消息的内容，
  // 塞进气泡里会看着像自己说过的话。四种气泡都能这么挂，卡片类的也不用单独开一套
  return '<div class="' + cls + '" data-id="' + escapeHtml(m.id) + '">' +
           '<span class="cv-check"><re-icon icon="check" size="12"></re-icon></span>' +
           face +
           '<span class="cv-col">' +
             // 撤回的那条连引用块一起收起来：那块是「这句话说给谁听」，
             // 话都收回去了，单留一块引用挂在提示上面只是半截残留
             (m.q && !rc ? cvQuoteHtml(m.q) : '') +
             bubble +
             meta +
           '</span>' +
         '</div>'
}

// 按 id 找列表上的那一行。不拼 querySelector 的属性选择器 ——
// id 是从存储里读回来的，里面带个引号就把选择器拼坏了
function cvRowEl(id) {
  var rows = _cvListEl.querySelectorAll('.cv-row')
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].getAttribute('data-id') === id) return rows[i]
  }
  return null
}

// ===== 译文 =====
// 见 §17。译文只出现在气泡文字、语音文字块与照片描述这三处，三处共用下面这几个函数。
// 三种口径分开：**看**的那一层折叠（cvTransHtml）、**存档**的那一层还原成普通括号
// （cvTransPlain，撤回详情 / 收藏 / 复制）、**预览**的那一层整段去掉（cvTransStrip，
// 会话行摘要与引用块）—— 预览本来就短还要截断，译文挤进去会把原文顶没。
// 不管走哪一条，带「译：」的原样都不许露出去。

// CV_TR_RE 是全局正则，lastIndex 会留在上一次的位置，test / exec 之前必须归零。
// replace() 自己会归零，那一条不用管
function cvHasTrans(text) {
  CV_TR_RE.lastIndex = 0
  return CV_TR_RE.test(text)
}

// 一条消息里的几段译文连成一段。按提示词的写法一条正文本来就只该有一段译文，
// 真出了几段也只当成一段摊在下面 —— 分开摆要在正文里对位置，那是另一件事
function cvTransOf(text) {
  var out = []
  var hit
  CV_TR_RE.lastIndex = 0
  while ((hit = CV_TR_RE.exec(text)) !== null) {
    var t = hit[1].trim()
    if (t) out.push(t)                       // 「（译：）」是空的，当没有这一段
  }
  return out.join(' ')
}

// 正文与译文各自过 escapeHtml，一段都不能漏。
// 译文摆在正文下面、由一条实线隔开，默认收起（收起时这一块整个不在页面上）
function cvTransHtml(text) {
  var tr = cvTransOf(text)
  return escapeHtml(cvTransStrip(text)) +
         (tr ? '<span class="cv-tr">' + escapeHtml(tr) + '</span>' : '')
}

// 展开状态记在宿主那一层的 data-tron 上，CSS 只认它。整块是一个点击区（data-act），
// 点气泡本身就开合 —— 收起时页面上没有别的可点的东西
function cvTransHost(m) {
  if (!cvHasTrans(m.text)) return ''
  return ' data-act="trans" data-tr="' + escapeHtml(m.id) + '"' +
         (_cvTrOn[m.id] ? ' data-tron' : '')
}

// 照片描述在弹窗里、不是拼 HTML 拼出来的，属性只能现挂。
// 这里改用 innerHTML 而不是 textContent：填进去的字全过了 escapeHtml
function cvTransPaint(el, m) {
  el.innerHTML = cvTransHtml(m.text)
  if (!cvHasTrans(m.text)) {
    el.removeAttribute('data-act')
    el.removeAttribute('data-tr')
    el.removeAttribute('data-tron')
    return
  }
  el.setAttribute('data-act', 'trans')
  el.setAttribute('data-tr', m.id)
  if (_cvTrOn[m.id]) el.setAttribute('data-tron', '')
  else el.removeAttribute('data-tron')
}

function cvTransPlain(text) {
  return text.replace(CV_TR_RE, function(all, t) {
    t = t.trim()
    return t ? '（' + t + '）' : ''
  })
}

function cvTransStrip(text) {
  return text.replace(CV_TR_RE, '')
}

// 点一下把这条消息的译文放下来，再点一下收回去。重画列表时靠 cvTransHost() 贴回去，
// 页面重开则一律回到收起
function cvTransTap(node) {
  // 长按刚弹出菜单时抬手也会补一次 click，这一下不能顺手把译文展开
  if (!_cvMenuModalEl.hidden) return

  var host = node.closest('[data-tr]')
  if (!host) return
  var id = host.getAttribute('data-tr')
  if (host.hasAttribute('data-tron')) {
    host.removeAttribute('data-tron')
    delete _cvTrOn[id]
  } else {
    host.setAttribute('data-tron', '')
    _cvTrOn[id] = true
  }
}

// ===== 语音条 =====
// 字数换秒数。空白不发音，先去掉再数
function cvVoiceSecs(text) {
  var n = text.replace(/\s+/g, '').length
  var s = Math.ceil(n / CV_VOICE_CPS)
  if (s < CV_VOICE_MIN_S) s = CV_VOICE_MIN_S
  if (s > CV_VOICE_MAX_S) s = CV_VOICE_MAX_S
  return s
}

// 秒数换条宽。4 秒以内一律最短 —— 再按比例缩下去，一两个字的条会短到看不出是条语音
function cvVoiceWidth(secs) {
  if (secs <= CV_VOICE_FLAT_S) return CV_VOICE_MIN_W
  var k = (secs - CV_VOICE_FLAT_S) / (CV_VOICE_MAX_S - CV_VOICE_FLAT_S)
  return Math.round(CV_VOICE_MIN_W + k * (CV_VOICE_MAX_W - CV_VOICE_MIN_W))
}

// 消息 id 换一个稳定的小整数，只用来给波形挑起点，不做别的
function cvHash(s) {
  var h = 0
  for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 100000
  return h
}

function cvWaveBars(n, seed) {
  var html = ''
  for (var i = 0; i < n; i++) {
    html += '<i style="height:' + CV_WAVE_H[(seed + i) % CV_WAVE_H.length] + 'px"></i>'
  }
  return html
}

// 一条语音 = 气泡本体（播放键 + 波形 + 秒数）+ 旁边那颗下载键 + 紧跟其后的文字块。
// 气泡与下载键包在 .cv-voice-line 里横着排；文字块是这一整行的**兄弟**不是儿子：
// 转出来的字是另一件东西，塞进气泡里会看着像语音自己变长了。
// 展开状态因此记在 .cv-voice-line 上（下面那条相邻选择器要挨着文字块），
// 播放状态仍记在气泡上 —— 波形是气泡里的东西。
// 波形铺两份：底下那份是暗的，上面那份被 .cv-wave-fill 裁着，播放时宽度从 0 走到满 ——
// 只有这样「已播过的部分变亮」才是一根根跟着走的，而不是压一层灰。
// 下载键只在这条真的存下过音频时才出现：模拟出来的那条没有文件可下
function cvVoiceHtml(m) {
  var secs = cvVoiceSecs(m.text)
  var n = Math.round((cvVoiceWidth(secs) + CV_WAVE_GAP) / (CV_WAVE_BAR + CV_WAVE_GAP))
  var bars = cvWaveBars(n, cvHash(m.id))
  var got = typeof cvtReady === 'function' && cvtReady(m.id)
  // 这条正在合成：重画之后那个状态也要还原，否则捂着的那几条一放出来就成了「点得动但没声音」
  var gen = typeof cvtLive === 'function' && cvtLive(m.id)

  return '<span class="cv-voice-line' + (gen ? ' is-gen' : '') + '">' +
           '<span class="cv-bubble cv-voice" data-act="voice-play" data-secs="' + secs + '">' +
             '<span class="cv-voice-bar">' +
               // 两枚图标都在结构里，靠 is-playing 换哪一枚露出来
               '<span class="cv-voice-key">' +
                 '<re-icon class="cv-ico-play" icon="play-circle" weight="bold" size="18"></re-icon>' +
                 '<re-icon class="cv-ico-pause" icon="pause-circle" weight="bold" size="18"></re-icon>' +
               '</span>' +
               '<span class="cv-wave">' +
                 '<span class="cv-wave-track">' + bars + '</span>' +
                 '<span class="cv-wave-fill"><span class="cv-wave-track">' + bars + '</span></span>' +
               '</span>' +
               // 秒数不做倒计时：它是这条语音有多长，播到哪儿由波形说
               '<span class="cv-voice-secs">' + secs + '"</span>' +
             '</span>' +
           '</span>' +
           cvVoiceDlHtml(got) +
         '</span>' +
         '<span class="cv-voice-note"' + cvTransHost(m) + '>' + cvTransHtml(m.text) + '</span>'
}

// 自带 data-act：cvBindEvents() 认的是 closest('[data-act]')，这颗键在气泡外面又自带一个，
// 点它不会顺带把语音播了。长按也波及不到它 —— 那一路认的是 .cv-bubble
function cvVoiceDlHtml(got) {
  return '<button class="cv-voice-dl" type="button" data-act="voice-dl" aria-label="下载语音"' +
           (got ? '' : ' hidden') + '>' +
           '<re-icon icon="inbox-in" size="14"></re-icon>' +
         '</button>'
}

// 气泡与下载键的共同父节点。展开态、生成态都记在它身上
function cvVoiceLine(bubble) {
  return bubble.parentNode
}

// 点一下：展开文字并从头播；再点一下：收起文字并停。
// 播完只是波形归位，文字仍开着 —— 它是「这条语音说了什么」，不该跟着播放状态闪
function cvVoiceTap(bubble) {
  // 长按刚弹出菜单时抬手也会补一次 click，这一下不能顺手把语音播了
  if (!_cvMenuModalEl.hidden) return

  var line = cvVoiceLine(bubble)
  if (line.classList.contains('is-gen')) return   // 正在合成，这一下什么都不做

  if (line.classList.contains('is-open')) {
    line.classList.remove('is-open')
    if (_cvPlayEl === bubble) cvStopPlay()
    return
  }

  line.classList.add('is-open')
  cvVoiceStart(bubble, line)
}

// 真语音优先，一路回落到模拟播放（《38》§8.4）：
// 没配语音、没生成过又生成失败，语音条也必须动起来，不能点了没反应。
// 「配置之前就有的那些」正是从这里第一次被合成 —— 自动那一路只认新落地的一轮
function cvVoiceStart(bubble, line) {
  var row = bubble.closest('.cv-row')
  var id = row ? row.getAttribute('data-id') : ''
  var m = id ? cvFind(id) : null

  // 自己发的语音条不合成：音色是对方那个角色的
  if (!m || m.me || typeof cvtRun !== 'function' || !cvtCast(_cvId)) { cvPlay(bubble); return }

  // 内存里有就同步播：绕一趟 IndexedDB 回来，iOS 会因为 user activation 过期拒掉 play()
  var hit = cvtMemGet(id)
  if (hit) { cvPlayAudio(bubble, hit); return }

  line.classList.add('is-gen')
  cvtRun(_cvId, id, m.text, function(err, data) {
    // 等这一趟的工夫里列表可能已经整份重画过，那时候这一行是脱离文档的孤儿
    if (!document.contains(line)) return
    line.classList.remove('is-gen')

    if (data) { cvVoiceMark(id, 'ready'); cvPlayAudio(bubble, data); return }
    if (err) showToast(err)
    cvPlay(bubble)
  })
}

// 生成状态与那颗下载键的唯一落点。合成是异步的，回来时人可能已经翻到别的会话，
// 找不到那一行就什么都不做 —— 下次重画时结构会照着索引重新画出来
function cvVoiceMark(msgId, state) {
  if (!_cvListEl) return
  var row = cvRowEl(msgId)
  if (!row) return
  var line = row.querySelector('.cv-voice-line')
  if (!line) return

  line.classList[state === 'gen' ? 'add' : 'remove']('is-gen')
  if (state !== 'ready') return
  var dl = line.querySelector('.cv-voice-dl')
  if (dl) dl.hidden = false
}

function cvVoiceDl(btn) {
  var row = btn.closest('.cv-row')
  var id = row ? row.getAttribute('data-id') : ''
  if (id && typeof cvtDownload === 'function') cvtDownload(id, _cvId)
}

// 同时只播一条：正在播的先停掉，否则两条波形一起走，看着像同时响
function cvPlay(bubble) {
  var secs = parseInt(bubble.getAttribute('data-secs'), 10)
  if (!secs || !isFinite(secs)) return

  cvStopPlay()
  bubble.style.setProperty('--cv-play', secs + 's')
  // 刚被摘掉 is-playing 的同一条要能立刻重播，必须先强制重排把动画归零
  void bubble.offsetHeight
  bubble.classList.add('is-playing')

  _cvPlayEl = bubble
  _cvPlayTimer = setTimeout(cvStopPlay, secs * 1000)
}

// 真语音那一路。秒数仍是按字数估出来的那个数（不改），但**波形绑真实时长** ——
// 绑估算值的话，显示 5" 的条实际播 8 秒，波形会提前走完停在那儿。
// 代价是那个数字与波形走完的时刻可能对不上，两害相权，波形跟着声音走更不像故障
function cvPlayAudio(bubble, data) {
  cvStopPlay()

  if (!_cvAudio) {
    _cvAudio = new Audio()
    _cvAudio.addEventListener('ended', cvStopPlay)
  }

  // CSP 拦着 data: 那一路，喂给 <audio> 的必须是 blob:，见 cvtPlayUrl()
  var url = typeof cvtPlayUrl === 'function' ? cvtPlayUrl(data) : ''
  if (!url) { showToast(CV_VOICE_BROKEN); cvPlay(bubble); return }

  var secs = parseInt(bubble.getAttribute('data-secs'), 10) || CV_VOICE_MIN_S
  // 属性赋值不是 addEventListener：这里每播一条都要换一个处理函数，攒着会一条条叠上去
  _cvAudio.onplaying = function() {
    var d = _cvAudio.duration
    bubble.style.setProperty('--cv-play', (isFinite(d) && d > 0 ? d : secs) + 's')
    void bubble.offsetHeight
    bubble.classList.add('is-playing')
  }

  _cvAudioUrl = url
  _cvAudio.src = url
  _cvPlayEl = bubble

  var p = _cvAudio.play()
  if (p && p['catch']) {
    p['catch'](function() {
      // 被拒的消息是异步来的，这中间人可能已经点了别的语音条 ——
      // 不认这一句的话，那一条刚起来的播放会被这里顺手停掉
      if (_cvPlayEl !== bubble) return
      cvStopPlay()

      // 两种被拒分得清清楚楚：音频本身解不开的话，再点一百次也是这个结果，
      // 只能回落模拟播放；说成「再点一次」是把人支到死路上
      if (_cvAudio.error) {
        showToast(CV_VOICE_BROKEN)
        cvPlay(bubble)
        return
      }
      // 生成 / 读盘绕了一趟异步，iOS 认为这一下已经不是用户点的了。
      // 音频此刻已经在内存里，再点一次就是同步路径，那一次一定能响
      showToast(CV_VOICE_AGAIN)
    })
  }
}

function cvStopPlay() {
  if (_cvPlayTimer) {
    clearTimeout(_cvPlayTimer)
    _cvPlayTimer = 0
  }
  if (_cvAudio) {
    _cvAudio.onplaying = null
    _cvAudio.pause()
    // blob: 地址用完必须撤，不撤就是一份一直挂着的音频内存。
    // 撤了之后 src 也得摘掉：留着一个已经失效的地址，下一次 load 只会报错
    if (_cvAudioUrl) {
      _cvAudio.removeAttribute('src')
      URL.revokeObjectURL(_cvAudioUrl)
      _cvAudioUrl = ''
    }
  }
  if (!_cvPlayEl) return
  _cvPlayEl.classList.remove('is-playing')
  _cvPlayEl = null
}

// ===== 转账 =====
// 分换成显示用的两位小数，三位一撇。不带 ¥，符号由各处自己拼 ——
// 卡上的 ¥ 要单独收小一档，混在这里出不来
function cvPayText(cents) {
  var s = (cents / 100).toFixed(2)
  var dot = s.indexOf('.')
  return s.slice(0, dot).replace(/\B(?=(\d{3})+$)/g, ',') + s.slice(dot)
}

// 金额的显示片段。¥ 单独收在 <i> 里：它要比数字小一档、还要提到数字的肩上，
// 混在纯文本里出不来。卡与详情弹窗共用这一份，两处的金额才是同一个长相
function cvPayNumHtml(cents) {
  return '<i>' + CV_PAY_SIGN + '</i>' + cvPayText(cents)
}

// 输入框里现敲的字换成合法的「分」。非法、超上限一律 0 —— 发送键跟着压暗
function cvPayParse(s) {
  var t = String(s).trim()
  if (!/^\d*(\.\d{0,2})?$/.test(t)) return 0
  var n = Math.round(parseFloat(t) * 100)
  if (!isFinite(n) || n <= 0 || n > CV_PAY_MAX) return 0
  return n
}

// 只留数字与一个小数点，整数最多 8 位、小数最多 2 位。
// 这里不判上限：超了要留在框里让人看见，由提示行说清，直接截掉会像是自己少打了一位
function cvPayClean(s) {
  var parts = s.replace(/[^\d.]/g, '').split('.')
  var head = parts[0].slice(0, CV_PAY_INT)
  if (parts.length < 2) return head
  return head + '.' + parts.slice(1).join('').slice(0, 2)
}

function cvPayState(m, words) {
  var st = m.st === 'got' ? 'Got' : m.st === 'back' ? 'Back' : 'Wait'
  return words[(m.me ? 'me' : 'ta') + st]
}

// 收下与退回都是终态，卡与详情共用这一份类名：is-done 管压暗，后一个只管露哪枚图标
function cvPayCls(m) {
  if (m.st === 'got') return ' is-done is-got'
  if (m.st === 'back') return ' is-done is-back'
  return ''
}

// 一张转账卡：上半是圆图标 + 金额 + 留言，下半隔一条齿孔线写状态。
// 卡宽定死一档，金额位数不同也不跟着抖 —— 一列转账排下来边缘才是齐的。
// 状态行两端对齐：左边是状态文案，右端压一枚 TRANSFER 小标 ——
// 那半行本来是空的，全站的大写拉丁小标正好填上，也让这张卡一眼与文字气泡分开
function cvPayHtml(m) {
  return '<span class="cv-bubble cv-pay' + cvPayCls(m) + '" data-act="pay-open">' +
           '<span class="cv-pay-top">' +
             // 三枚图标都在结构里，靠 is-got / is-back 换露哪一枚，与语音条的播放/暂停同一个处理
             '<span class="cv-pay-ring">' +
               '<re-icon class="cv-pay-ico-wait" icon="transfer-h" size="18"></re-icon>' +
               '<re-icon class="cv-pay-ico-got" icon="check" size="18"></re-icon>' +
               '<re-icon class="cv-pay-ico-back" icon="undo-circle" size="18"></re-icon>' +
             '</span>' +
             '<span class="cv-pay-main">' +
               '<span class="cv-pay-num">' + cvPayNumHtml(m.amt) + '</span>' +
               (m.text ? '<span class="cv-pay-note">' + escapeHtml(m.text) + '</span>' : '') +
             '</span>' +
           '</span>' +
           '<span class="cv-pay-state">' +
             '<span class="cv-pay-word">' + escapeHtml(cvPayState(m, CV_PAY_CARD)) + '</span>' +
             '<span class="cv-pay-eyebrow">' + CV_PAY_EYEBROW + '</span>' +
           '</span>' +
         '</span>'
}

// 点哪张卡都是开详情：对方发来还没收的那张，详情底下摆的是「退回 / 接收」两颗键，
// 其余情况只有一颗「关闭」。收钱这种事不该是列表上一次误触就落定的
function cvPayTap(card) {
  // 长按刚弹出菜单时抬手也会补一次 click，这一下不能顺手把详情开出来
  if (!_cvMenuModalEl.hidden) return

  var row = card.closest('.cv-row')
  if (!row) return
  var m = cvFind(row.getAttribute('data-id'))
  if (!m || m.kind !== 'transfer') return

  cvOpenPayView(m)
}

function cvPayCard(id) {
  var row = cvRowEl(id)
  return row ? row.querySelector('.cv-pay') : null
}

// 接收与退回是同一条路，只差落进去的状态与那句提示。
// 只改这一条并就地刷那张卡，不重画整份列表 ——
// 重画会顺手把别人展开着的语音文字与正在走的波形一起收掉
function cvPaySet(st, done, fail) {
  var m = cvFind(_cvPvMsgId)
  // 详情开着的这段时间里这条可能已经被删掉，或本来就不该由这一侧处理
  if (!m || m.kind !== 'transfer' || m.me || m.st !== 'wait') { cvClosePayView(); return }

  m.st = st
  if (!cvSave()) {
    m.st = 'wait'                            // 落盘失败就是没处理，内存必须还原
    showToast(fail)
    return
  }

  var card = cvPayCard(m.id)
  if (card) {
    // 类名整块重写：三种状态互斥，一个一个 add / remove 少写一条就会两枚图标一起露出来
    card.className = 'cv-bubble cv-pay' + cvPayCls(m)
    // 只换状态那句，不能写整个 .cv-pay-state —— 它里面还有右端那枚 TRANSFER 小标
    var word = card.querySelector('.cv-pay-word')
    if (word) word.textContent = cvPayState(m, CV_PAY_CARD)
  }

  cvClosePayView()
  showToast(done)
}

function cvPayTake() { cvPaySet('got', CV_PAY_TAKEN, CV_PAY_TAKE_FAIL) }
function cvPayBack() { cvPaySet('back', CV_PAY_BACKED, CV_PAY_BACK_FAIL) }

// ===== 写转账弹窗 =====
function cvOpenPay() {
  cvCloseMore()                              // 它是加号面板的下级，这一项真的做了事，面板该收起
  _cvInputEl.blur()                          // 底栏那个输入框的软键盘不能压着弹窗

  _cvPayInputEl.value = ''
  _cvPayMemoEl.value = ''
  cvPayPaint()
  ctShowModal(_cvPayModalEl)
}

function cvClosePay() {
  ctHideModal(_cvPayModalEl)
}

// 发送键的明暗、提示行与金额条的下划线都从这一处刷。
// 超上限单独说一句：金额留在框里不截掉，不说清就成了「点了没反应」；
// 下划线跟着一起变深 —— 提示行离金额有一段，只换那一行的字色容易被看漏
function cvPayPaint() {
  var raw = _cvPayInputEl.value.trim()
  var cents = cvPayParse(raw)
  var over = !cents && parseFloat(raw) > CV_PAY_MAX / 100

  if (cents) _cvPaySendEl.classList.remove('is-idle')
  else _cvPaySendEl.classList.add('is-idle')

  _cvPayHintEl.textContent = over ? CV_PAY_OVER : CV_PAY_CAP
  if (over) {
    _cvPayHintEl.classList.add('is-warn')
    _cvPayAmtEl.classList.add('is-warn')
  } else {
    _cvPayHintEl.classList.remove('is-warn')
    _cvPayAmtEl.classList.remove('is-warn')
  }
}

function cvPaySend() {
  var cents = cvPayParse(_cvPayInputEl.value)
  if (!cents) return                         // 金额不合法时转账键是压暗的，点了不发

  var c = ctFindContact(_cvId)
  if (!c) return                             // 好友在别处被删了，这条不该再落进去

  if (!cvPush(_cvId, true, _cvPayMemoEl.value.trim(), 'transfer', { amt: cents })) {
    showToast(CV_PUSH_FAIL)
    return
  }

  cvClosePay()
  cvRenderList(ctFace(c))
  cvScrollBottom()
}

// ===== 转账详情弹窗 =====
function cvOpenPayView(m) {
  _cvPvMsgId = m.id

  // 类名整块重写：三种状态互斥，一个一个 add / remove 少写一条就会两枚图标一起露出来。
  // is-act 只认「对方发来的、还没处理」，我方发出的那条这里没有任何键可按
  _cvPayViewEl.className = 'api-modal cv-pay-view' + cvPayCls(m) +
                           (!m.me && m.st === 'wait' ? ' is-act' : '')

  _cvPvNumEl.innerHTML = cvPayNumHtml(m.amt)   // 拼的全是自己算出来的数字，没有外来串
  _cvPvNoteEl.textContent = m.text
  _cvPvNoteEl.hidden = !m.text               // 没留言就不占位，留一条空槽比没有更难看
  _cvPvStateEl.textContent = cvPayState(m, CV_PAY_VIEW)
  _cvPvTimeEl.textContent = cvDayText(m.at) + ' ' + cvClock(m.at)

  ctShowModal(_cvPayViewEl)
}

function cvClosePayView() {
  _cvPvMsgId = ''
  ctHideModal(_cvPayViewEl)
}

// ===== 位置 =====
// 一张位置卡：上半是画出来的地图，下半是地点与详细地址。
// 卡宽与转账卡定死同一档，地名长短不跟着抖 —— 一列卡排下来边缘才是齐的
function cvLocHtml(m) {
  return '<span class="cv-bubble cv-loc" data-act="loc-open">' +
           '<span class="cv-loc-map">' +
             cvLocMapHtml() +
             '<span class="cv-loc-eyebrow">' + CV_LOC_EYEBROW + '</span>' +
           '</span>' +
           '<span class="cv-loc-body">' +
             '<span class="cv-loc-name">' + escapeHtml(m.text) + '</span>' +
             (m.addr ? '<span class="cv-loc-addr">' + escapeHtml(m.addr) + '</span>' : '') +
           '</span>' +
         '</span>'
}

function cvLocTap(card) {
  // 长按刚弹出菜单时抬手也会补一次 click，这一下不能顺手把详情开出来
  if (!_cvMenuModalEl.hidden) return

  var row = card.closest('.cv-row')
  if (!row) return
  var m = cvFind(row.getAttribute('data-id'))
  if (!m || m.kind !== 'location') return

  cvOpenLocView(m)
}

// ===== 写位置弹窗 =====
function cvOpenLoc() {
  cvCloseMore()                              // 它是加号面板的下级，这一项真的做了事，面板该收起
  _cvInputEl.blur()                          // 底栏那个输入框的软键盘不能压着弹窗

  _cvLocNameEl.value = ''
  _cvLocAddrEl.value = ''
  cvLocPaint()
  ctShowModal(_cvLocModalEl)
}

function cvCloseLoc() {
  ctHideModal(_cvLocModalEl)
}

function cvLocPaint() {
  if (_cvLocNameEl.value.trim()) _cvLocSendEl.classList.remove('is-idle')
  else _cvLocSendEl.classList.add('is-idle')
}

function cvLocSend() {
  var name = _cvLocNameEl.value.trim()
  if (!name) return                          // 没填地点时发送键是压暗的，点了不发

  var c = ctFindContact(_cvId)
  if (!c) return                             // 好友在别处被删了，这条不该再落进去

  if (!cvPush(_cvId, true, name, 'location', { addr: _cvLocAddrEl.value.trim() })) {
    showToast(CV_PUSH_FAIL)
    return
  }

  cvCloseLoc()
  cvRenderList(ctFace(c))
  cvScrollBottom()
}

// ===== 位置详情弹窗 =====
function cvOpenLocView(m) {
  _cvLvNameEl.textContent = m.text
  _cvLvAddrEl.textContent = m.addr
  _cvLvAddrEl.hidden = !m.addr               // 没填就不占位，留一条空槽比没有更难看
  _cvLvTimeEl.textContent = cvDayText(m.at) + ' ' + cvClock(m.at)

  ctShowModal(_cvLocViewEl)
}

function cvCloseLocView() {
  ctHideModal(_cvLocViewEl)
}

// ===== 链接 =====
// 地址里抠出主机名，只给卡与详情那条地址栏用。抠不出就把原样还回去 ——
// 虚拟链接是手打的，本来就允许写「随便什么」，这里不做校验也不改写
function cvLinkHost(url) {
  var t = String(url).replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
  var cut = t.search(/[\/?#]/)
  if (cut >= 0) t = t.slice(0, cut)
  return t || url
}

// 一张链接卡：上半是网站名称与具体内容，下半隔一条色带写地址。
// 卡宽与转账卡、位置卡定死同一档，站名长短不跟着抖 —— 一列卡排下来边缘才是齐的。
// 下半只写主机名：整条地址在详情弹窗里给全，卡上这一行是「这是哪个站」，不是「这是哪一页」
function cvLinkHtml(m) {
  return '<span class="cv-bubble cv-link" data-act="link-open">' +
           '<span class="cv-link-top">' +
             '<span class="cv-link-name">' + escapeHtml(m.text) + '</span>' +
             (m.desc ? '<span class="cv-link-desc">' + escapeHtml(m.desc) + '</span>' : '') +
           '</span>' +
           '<span class="cv-link-foot">' +
             '<re-icon icon="link" size="12"></re-icon>' +
             '<span class="cv-link-host">' + escapeHtml(cvLinkHost(m.url)) + '</span>' +
             '<span class="cv-link-eyebrow">' + CV_LINK_EYEBROW + '</span>' +
           '</span>' +
         '</span>'
}

function cvLinkTap(card) {
  // 长按刚弹出菜单时抬手也会补一次 click，这一下不能顺手把详情开出来
  if (!_cvMenuModalEl.hidden) return

  var row = card.closest('.cv-row')
  if (!row) return
  var m = cvFind(row.getAttribute('data-id'))
  if (!m || m.kind !== 'link') return

  cvOpenLinkView(m)
}

// ===== 选链接类型弹窗 =====
function cvOpenLinkPick() {
  cvCloseMore()                              // 它是加号面板的下级，这一项真的做了事，面板该收起
  _cvInputEl.blur()                          // 底栏那个输入框的软键盘不能压着弹窗
  ctShowModal(_cvLinkPickEl)
}

function cvCloseLinkPick() {
  ctHideModal(_cvLinkPickEl)
}

// ===== 写链接弹窗 =====
function cvOpenLink() {
  cvCloseLinkPick()                          // 它是选类型那张的下级，选完了那张就该收起

  _cvLinkNameEl.value = ''
  _cvLinkUrlEl.value = ''
  _cvLinkTextEl.value = ''
  cvLinkPaint()
  ctShowModal(_cvLinkModalEl)
}

function cvCloseLink() {
  ctHideModal(_cvLinkModalEl)
}

function cvLinkPaint() {
  if (_cvLinkNameEl.value.trim() && _cvLinkUrlEl.value.trim()) {
    _cvLinkSendEl.classList.remove('is-idle')
  } else {
    _cvLinkSendEl.classList.add('is-idle')
  }
}

function cvLinkSend() {
  var name = _cvLinkNameEl.value.trim()
  var url = _cvLinkUrlEl.value.trim()
  if (!name || !url) return                  // 缺一件时发送键是压暗的，点了不发

  var c = ctFindContact(_cvId)
  if (!c) return                             // 好友在别处被删了，这条不该再落进去

  if (!cvPush(_cvId, true, name, 'link', { url: url, desc: _cvLinkTextEl.value.trim() })) {
    showToast(CV_PUSH_FAIL)
    return
  }

  cvCloseLink()
  cvRenderList(ctFace(c))
  cvScrollBottom()
}

// ===== 链接详情弹窗 =====
function cvOpenLinkView(m) {
  // 窗里的地址与标题都跟着这一条走，只能现画。拼进去的字全过了 escapeHtml
  _cvLkWinEl.innerHTML = cvLinkWinHtml(m)

  // 站名与地址挤在同一行小字里：窗顶那一栏放不下整条地址，这一行才是把两样给全的地方
  _cvLkUrlEl.textContent = m.text + ' ' + m.url
  _cvLkTextEl.textContent = m.desc
  _cvLkTextEl.hidden = !m.desc               // 没写就不占位，留一块空槽比没有更难看
  _cvLkTimeEl.textContent = cvDayText(m.at) + ' ' + cvClock(m.at)

  ctShowModal(_cvLinkViewEl)
}

function cvCloseLinkView() {
  ctHideModal(_cvLinkViewEl)
}

// ===== 照片 =====
// 气泡里只有那张图，描述不摊在列表上 —— 摊出来这条就成了一段文字，不再像照片。
// 图不在消息里，这里只把编号写进 data-asset，等 cvPhotoFill() 挨个填 ——
// 取图要读 IndexedDB，是异步的，拼 HTML 这一步等不了它。
// 比例先按 w/h 占住，图慢一拍进来时列表不会跳一下。
// alt 留空：这张图说了什么，描述那一栏已经给全，读出「一张照片」只会更绕
function cvPhotoHtml(m) {
  var img = m.src
    ? '<img class="cv-photo-img" data-asset="' + escapeHtml(m.src) + '" alt="">'
    : '<img class="cv-photo-img" src="' + CV_PHOTO_SRC + '" alt="">'
  return '<span class="cv-bubble cv-photo" style="aspect-ratio:' + cvPhotoRatio(m) + '"' +
              ' data-act="photo-open">' + img + '</span>'
}

// 气泡按真实比例摆，太长太扁的裁到上下限 —— 一张长截图能把整屏占满，
// 那时看到的不是「一条消息」而是「一堵墙」。裁只发生在这里，存下来的图始终是完整的一张
function cvPhotoRatio(m) {
  if (!m.w || !m.h) return '1'               // 老消息没有尺寸，退回占位图那张的 1:1
  var r = m.w / m.h
  if (r < CV_PHOTO_AR_MIN) r = CV_PHOTO_AR_MIN
  if (r > CV_PHOTO_AR_MAX) r = CV_PHOTO_AR_MAX
  return String(Math.round(r * 1000) / 1000)
}

// 列表画完再挨个把图填回去。图没了（存储被清过、写到一半失败）就顶上占位图，
// 不能让那一格空在那里 —— 空着看不出这原本是条照片
function cvPhotoFill(root) {
  var imgs = root.querySelectorAll('.cv-photo-img[data-asset]')
  for (var i = 0; i < imgs.length; i++) {
    assetPaint(imgs[i], imgs[i].getAttribute('data-asset'), CV_PHOTO_SRC)
  }
}

function cvPhotoTap(card) {
  // 长按刚弹出菜单时抬手也会补一次 click，这一下不能顺手把详情开出来
  if (!_cvMenuModalEl.hidden) return

  var row = card.closest('.cv-row')
  if (!row) return
  var m = cvFind(row.getAttribute('data-id'))
  if (!m || m.kind !== 'photo') return

  cvOpenPhotoView(m)
}

// ===== 写拍照弹窗 =====
// 这一整条是模拟件：没有真图，发出去的消息只有内容，气泡与详情里都用占位图顶上。
// 与「照片」共用 kind: photo —— 差别只在有没有 src，不为它另开一种消息
function cvOpenShot() {
  cvCloseMore()                              // 它是加号面板的下级，这一项真的做了事，面板该收起
  _cvInputEl.blur()                          // 底栏那个输入框的软键盘不能压着弹窗

  _cvShotTextEl.value = ''
  cvShotPaint()
  ctShowModal(_cvShotModalEl)
}

function cvCloseShot() {
  ctHideModal(_cvShotModalEl)
}

function cvShotPaint() {
  if (_cvShotTextEl.value.trim()) _cvShotSendEl.classList.remove('is-idle')
  else _cvShotSendEl.classList.add('is-idle')
}

function cvShotSend() {
  var text = _cvShotTextEl.value.trim()
  if (!text) return                          // 空着时发送键是压暗的，点了不发

  var c = ctFindContact(_cvId)
  if (!c) return                             // 好友在别处被删了，这条不该再落进去

  if (!cvPush(_cvId, true, text, 'photo', null)) {
    showToast(CV_PUSH_FAIL)
    return
  }

  cvCloseShot()
  cvRenderList(ctFace(c))
  cvScrollBottom()
}

// ===== 写照片弹窗 =====
function cvOpenPhoto() {
  cvCloseMore()                              // 它是加号面板的下级，这一项真的做了事，面板该收起
  _cvInputEl.blur()                          // 底栏那个输入框的软键盘不能压着弹窗

  cvPhotoDrop()
  _cvPhotoTextEl.value = ''
  ctShowModal(_cvPhotoModalEl)
}

function cvClosePhoto() {
  ctHideModal(_cvPhotoModalEl)
  cvPhotoDrop()                              // 选了没发的那张不留到下一次，那是上一次的事
}

// 回到「还没选图」那一态。预览用的 Data URL 一起放掉，它按住的是几百 KB
function cvPhotoDrop() {
  _cvPhotoPick = null
  _cvPhotoBusy = false
  _cvPhotoShotImgEl.hidden = true
  _cvPhotoShotImgEl.removeAttribute('src')
  _cvPhotoShotEl.classList.remove('is-set')
  cvPhotoPaint()
}

// 选图。压缩与读取都在 assetRead() 里，这里只管把结果摆进取景框 ——
// 重选一次就整个换掉，上一张不必留
function cvPhotoFile() {
  var file = _cvPhotoFileEl.files && _cvPhotoFileEl.files[0]
  _cvPhotoFileEl.value = ''                  // 清空只是为了下次还能选同一张，File 引用已经拿到了
  if (!file) return                          // 取消系统选择时 change 不触发，这里只兜异常

  assetRead(file, function(rec) {
    if (_cvPhotoModalEl.hidden) return       // 读图期间弹窗被关掉了，这一张作废
    _cvPhotoPick = rec
    _cvPhotoShotImgEl.src = rec.data
    _cvPhotoShotImgEl.hidden = false
    _cvPhotoShotEl.classList.add('is-set')
    cvPhotoPaint()
  }, function(msg) {
    showToast(msg)
  })
}

// 只认图：没选图时发送键压暗，描述空着照样能发
function cvPhotoPaint() {
  if (_cvPhotoPick && !_cvPhotoBusy) _cvPhotoSendEl.classList.remove('is-idle')
  else _cvPhotoSendEl.classList.add('is-idle')
}

// 先把图落进资产仓库拿到编号，再写消息 —— 反过来的话图没存住，
// 列表上就留下一条指向空处的照片。落图是异步的，这期间发送键锁住不许再点
function cvPhotoSend() {
  if (!_cvPhotoPick || _cvPhotoBusy) return  // 没选图时发送键是压暗的，点了不发

  var c = ctFindContact(_cvId)
  if (!c) return                             // 好友在别处被删了，这条不该再落进去

  var cid = _cvId
  var pick = _cvPhotoPick
  var text = _cvPhotoTextEl.value.trim()
  _cvPhotoBusy = true
  cvPhotoPaint()

  assetPut(pick, function(id) {
    _cvPhotoBusy = false
    if (!cvPush(cid, true, text, 'photo', { src: id, w: pick.w, h: pick.h })) {
      assetDel(id)                           // 消息没落进去，这张图就是没人认领的孤儿
      cvPhotoPaint()
      showToast(CV_PUSH_FAIL)
      return
    }

    cvClosePhoto()
    // 落图这一小会儿人可能已经退出去了：消息照发，但只有还在这个会话里才重画
    if (cid !== _cvId) return
    cvRenderList(ctFace(c))
    cvScrollBottom()
  }, function() {
    _cvPhotoBusy = false
    cvPhotoPaint()
    showToast(CV_PHOTO_FAIL)
  })
}

// ===== 照片详情弹窗 =====
function cvOpenPhotoView(m) {
  // 描述里可能带译文（§17），得让它能折 —— 走 cvTransPaint() 而不是 textContent，
  // 填进去的字全过了 escapeHtml。
  // 空着就不占位，留一块空槽比没有更难看 —— 与链接详情里那块正文同一个处理
  cvTransPaint(_cvPtTextEl, m)
  _cvPtTextEl.hidden = !m.text
  _cvPtTextEl.scrollTop = 0                  // 上一条看到一半的位置不能留给下一条
  _cvPtTimeEl.textContent = cvDayText(m.at) + ' ' + cvClock(m.at)

  // 这张不裁，按原比例摆。上一条的图与比例都要先清掉 ——
  // 留着的话新图填进来之前会先闪一下上一张
  _cvPtImgEl.removeAttribute('src')
  _cvPtShotEl.style.aspectRatio = m.w && m.h ? String(Math.round(m.w / m.h * 1000) / 1000) : '1'
  if (m.src) {
    _cvPtImgEl.setAttribute('data-asset', m.src)
    assetPaint(_cvPtImgEl, m.src, CV_PHOTO_SRC)
  } else {
    _cvPtImgEl.removeAttribute('data-asset')
    _cvPtImgEl.src = CV_PHOTO_SRC            // 老的「文字照片」没有图
  }

  ctShowModal(_cvPhotoViewEl)
}

function cvClosePhotoView() {
  ctHideModal(_cvPhotoViewEl)
}

// ===== 输入与发送 =====
// 先归零再按 scrollHeight 量：不归零的话内容变短时量到的还是上一次的高度，只会越长越高
function cvAutoGrow() {
  _cvInputEl.style.height = 'auto'
  _cvInputEl.style.height = _cvInputEl.scrollHeight + 'px'
}

function cvPaintSend() {
  if (_cvInputEl.value.trim()) _cvSendEl.classList.remove('is-idle')
  else _cvSendEl.classList.add('is-idle')
}

function cvResetInput() {
  _cvInputEl.value = ''
  cvAutoGrow()
  cvPaintSend()
}

function cvSend() {
  var text = _cvInputEl.value.trim()
  if (!text) return

  var c = ctFindContact(_cvId)
  if (!c) return                             // 好友在别处被删了，这条不该再落进去

  if (!cvPush(_cvId, true, text)) {
    showToast(CV_PUSH_FAIL)
    return
  }

  cvResetInput()
  cvRenderList(ctFace(c))
  cvScrollBottom()
}

// ===== 魔法棒：让对方回一轮 =====
// 请求、通路与这一轮的记账在 chat-ai.js，这里只管「点下去那一刻」和「回来之后怎么落库」。
// 一次点击 = 一次请求 = 一轮回复：不做流式、不做自动续写、不做后台定时来消息（《28》§0）
function cvAiTap() {
  var id = _cvId
  // 与 .cv-send.is-idle 同一个处理：拦在函数入口，不用 disabled。
  // 上一轮的消息还在往外放时也拦：那几条还没露面，此刻再起一轮，两轮会掺着蹦出来
  if (cvAiBusy(id) || cvHoldBusy(id)) return

  var c = ctFindContact(id)
  if (!c) return                             // 好友在别处被删了：什么都不做

  // 输入框里还有字：先当普通文字消息发出去。不发的话用户刚打的那句不在上下文里，
  // 角色会回一句驴唇不对马嘴的话。
  // 没发出去（存不下）就到此为止：那句话不在上下文里，这一轮回来的必然是驴唇不对马嘴的话，
  // 提示由 cvSend() 自己弹过了，不再补第二句
  if (_cvInputEl.value.trim()) {
    cvSend()
    if (_cvInputEl.value.trim()) return
  }

  cvAiReply(id)                              // 拦在前面的那几种会同步走一遍 cvAiLand()
  cvAiPaintWand()                            // 真起飞了就该是暗的，同步失败了就还是亮的
  cvPaintName()                              // 顶栏同理：起飞了才挂「正在输入」
}

// 结果的唯一落点：页内直发的、SW 送回来的、开机从信箱里捞出来的，全从这里进。
// 记账那一步在 chat-ai.js 的 cvAiSettle() 里已经销掉了，这里只管界面与落库
function cvAiLand(id, err, plan) {
  cvAiPaintWand()                            // 人可能已经在别的会话里了，只画当前这条的
  cvPaintName()                              // 这一轮的记账已经销了，顶栏该退回名字

  // 等这一轮的工夫里好友被删 / 账号注销了：与发送失败同一套，什么都不做也不弹
  if (!ctFindContact(id)) return

  if (err) { showToast(cvAiErrText(id, err), 2600); return }
  if (!plan) return                          // 静默失败（好友没了这类）
  cvAiApply(id, plan)                        // 排上队之后顶栏会自己再挂回「正在输入」
}

// 魔法棒的明暗只是「当前这条会话在不在等回复」的投影，不由谁随手设置。
// 「还在往外放消息」也算在等 —— 与 cvAiTap() 入口拦的是同一件事
function cvAiPaintWand() {
  if (!_cvWandEl) return
  if (cvTyping(_cvId)) _cvWandEl.classList.add('is-idle')
  else _cvWandEl.classList.remove('is-idle')
}

// 人已经不在这条会话里了，光一句「回复失败」没头没尾，补上是谁
function cvAiErrText(id, err) {
  if (_cvId === id) return err
  var c = ctFindContact(id)
  return c ? '「' + ctFace(c).name + '」' + err : err
}

// 撤回与转账改的是消息对象自身的字段，所以副本里每一条都得是新对象 ——
// 失败时把整份数组换回去就还原了
function cvAiCopy(m) {
  var out = {}
  for (var k in m) {
    if (Object.prototype.hasOwnProperty.call(m, k)) out[k] = m[k]
  }
  return out
}

// 整轮攒好写一次：撤回、转账状态、新消息都改完再落一次盘。
// 绝不半轮落进去 —— 半轮的结果比没有更糟，用户看到的是一段说到一半的话
function cvAiApply(id, plan) {
  // 等待期间好友被删 / 账号注销了：整轮丢掉。下面那句 all[id] = next 会把已经删掉的会话
  // 凭空写回去，剩下一份没有主人、再也读不到的记录（《28》§1.4）
  var c = ctFindContact(id)
  if (!c) return

  var all = cvAll()
  var had = Object.prototype.hasOwnProperty.call(all, id)
  var before = had ? all[id] : []

  var next = []
  var byId = {}
  var i
  for (i = 0; i < before.length; i++) {
    var copy = cvAiCopy(before[i])
    next.push(copy)
    byId[copy.id] = copy
  }

  var now = Date.now()

  // 顺序定死：先撤回 → 再处理转账 → 最后压新消息。
  // 反过来做，新消息的 id 会掺进撤回那一批
  for (i = 0; i < plan.recalls.length; i++) {
    var r = byId[plan.recalls[i]]
    // 只认这条会话里对方发的、还没撤过的，其余静默跳过。原文照旧留着（《21》§15）
    if (!r || r.me || r.rc) continue
    r.rc = true
    r.rcAt = now
  }

  for (i = 0; i < plan.decisions.length; i++) {
    var d = byId[plan.decisions[i].id]
    // 只认用户发来、还挂在待收款上的那些：自己发的转账不能自己收
    if (!d || d.kind !== 'transfer' || !d.me || d.st !== 'wait') continue
    d.st = plan.decisions[i].st
  }

  var qmap = {}
  for (i = 0; i < plan.quotes.length; i++) qmap[plan.quotes[i].i] = plan.quotes[i].id

  var textNo = 0
  var fresh = []                             // 这一轮新压进来的那几条，逐条弹出要按它排队
  for (i = 0; i < plan.rows.length; i++) {
    var row = plan.rows[i]
    var ex = row.ex || {}
    _cvSeq++
    var m = {
      id: 'm' + now + '-' + _cvSeq,
      me: false,
      kind: row.kind,
      text: row.text,
      at: now + i                            // 同一轮里按发送顺序排，差几毫秒就够
    }
    if (row.kind === 'transfer') {
      m.amt = ex.amt
      m.st = 'wait'                          // 刚发出去的转账一定是待收款
    }
    if (row.kind === 'location') m.addr = ex.addr || ''
    if (row.kind === 'link') {
      m.url = ex.url
      m.desc = ex.desc || ''
    }
    // 角色发的照片是「文字照片」：只有描述、没有图，与加号面板的「拍照」同形态
    if (row.kind === 'photo') {
      m.src = ''
      m.w = 0
      m.h = 0
    }
    // 引用只挂在 text 气泡上，存的同样是快照，不联查原消息
    if (row.kind === 'text') {
      var qid = qmap[textNo]
      textNo++
      var src = qid ? byId[qid] : null
      if (src) m.q = { id: src.id, me: src.me, text: cvQuoteText(src) }
    }
    next.push(m)
    byId[m.id] = m
    fresh.push(m)
  }

  all[id] = next
  if (!cvSave()) {
    if (had) all[id] = before
    else delete all[id]
    showToast(CV_PUSH_FAIL)
    return
  }

  // 这一轮里对方发的语音条现在就去合成（见 PROMPT/39）。放在落库之后、放消息之前：
  // 合成要几秒，气泡该什么时候出来照旧由下面那个队列说了算，两件事互不等待。
  // **只有这里会自动合成** —— 配置之前就有的那些历史语音不在 fresh 里，得点了才生成
  if (typeof cvtAuto === 'function') cvtAuto(id, fresh)

  // cvRenderList() 画的是 _cvId 那条，人不在这条会话时调它会把别人的会话重画一遍还滚到底
  if (cvIsOpen(id)) {
    cvHoldStart(id, fresh)                   // 排上队：新的那几条先捂着，由它一条条放出来
    cvRenderList(ctFace(c))
    cvScrollBottom()
  }
  ctRenderChats()                            // 人在别处时，会话行的摘要与时间是唯一能看见的动静
}

// ===== 逐条弹出 =====
// 整轮已经落库了（上面那一次 cvSave()），这里只管**看到的顺序** ——
// 捂住的那几条一样在存储里，刷新、退出、去别的页面看摘要，读到的永远是完整的一轮。
// 之所以不做成半轮半轮地存：半轮的结果比没有更糟，用户会看到一段说到一半的话（《28》§0）。
// 队列只在人正开着这条会话时才建 —— 人不在场，没有演的必要
var CV_HOLD_LEAD = 350           // 起手停顿：上一条刚落地就蹦下一条会像一次性贴上去的
var CV_HOLD_BASE = 400           // 一条文字的固定开销
var CV_HOLD_PER = 80             // 每个字再加这么久，装作是打出来的
var CV_HOLD_MIN = 600
var CV_HOLD_MAX = 2000
var CV_HOLD_OTHER = 900          // 语音、照片、转账这些不是打出来的，给一个定值
var CV_HOLD_BUDGET = 9000        // 一轮最多演这么久

var _cvHold = null               // { id, ids: {}, queue: [], waits: [], timer }

// 这条会话还有没放完的消息。魔法棒的明暗与顶栏那行字都读它
function cvHoldBusy(id) {
  return !!_cvHold && _cvHold.id === id
}

// 捂住的那几条不进画面。滤的只是渲染这一路 —— cvList() 本身一个字不动，
// 角色读到的上下文、会话行的摘要、收藏取的都还是完整的那一份
function cvHoldVisible(list) {
  if (!_cvHold || _cvHold.id !== _cvId) return list
  var out = []
  for (var i = 0; i < list.length; i++) {
    if (_cvHold.ids[list[i].id] !== true) out.push(list[i])
  }
  return out
}

// 冲掉队列：捂着的那些立刻显形。消息本来就在库里，这一步只是撤掉挡在前面的那层。
// 画不在这里做 —— 叫它的人接下来都会自己画一遍
function cvHoldFlush() {
  if (!_cvHold) return
  clearTimeout(_cvHold.timer)
  _cvHold = null
}

function cvHoldStart(id, msgs) {
  // 上一队还没放完就又落地一轮：SW 那条通路可以（开机从信箱里捞出来的那一轮，
  // 此刻人可能已经进了会话页）。旧的一次性显形，新的重新排，绝不两队交替着蹦
  cvHoldFlush()
  if (!msgs.length) return

  var waits = []
  var sum = 0
  var i
  for (i = 0; i < msgs.length; i++) {
    waits.push(cvHoldWait(msgs[i]))
    sum += waits[i]
  }

  // 满 8 条（AI_MSG_MAX）时干等十几秒太煎熬：超预算就整体等比压缩。
  // 按比例压不砍尾巴 —— 长句子仍然比短句子停得久，节奏还是那个节奏
  if (sum > CV_HOLD_BUDGET) {
    var k = CV_HOLD_BUDGET / sum
    for (i = 0; i < waits.length; i++) waits[i] = Math.round(waits[i] * k)
  }

  _cvHold = { id: id, ids: {}, queue: [], waits: waits, timer: 0 }
  for (i = 0; i < msgs.length; i++) {
    _cvHold.ids[msgs[i].id] = true
    _cvHold.queue.push(msgs[i].id)
  }

  cvAiPaintWand()                            // 这一轮的记账已经销了，明暗改由队列说了算
  cvPaintName()
  cvHoldNext(CV_HOLD_LEAD)
}

function cvHoldWait(m) {
  if (m.kind !== 'text') return CV_HOLD_OTHER
  var w = CV_HOLD_BASE + String(m.text || '').length * CV_HOLD_PER
  if (w < CV_HOLD_MIN) w = CV_HOLD_MIN
  if (w > CV_HOLD_MAX) w = CV_HOLD_MAX
  return w
}

function cvHoldNext(extra) {
  if (!_cvHold || !_cvHold.queue.length) return
  _cvHold.timer = setTimeout(cvHoldPop, _cvHold.waits[0] + extra)
}

// 放行一条。整份重画不是偷懒 —— 头像落在哪条、时间挂在哪条、圆角收不收，
// 都得看它后面还有没有人，单独往末尾插一行会把上一条的这几件事算错
function cvHoldPop() {
  if (!_cvHold) return
  _cvHold.timer = 0

  var id = _cvHold.id
  var msgId = _cvHold.queue.shift()
  _cvHold.waits.shift()
  delete _cvHold.ids[msgId]

  // 人翻走了、或好友在这工夫里被删了：剩下的一次性显形，不再演
  var c = cvIsOpen(id) ? ctFindContact(id) : null
  if (!c) { cvHoldFlush(); return }

  var done = !_cvHold.queue.length
  if (done) cvHoldFlush()                    // 先撤队列再画：最后这一次画出来的就是完整的一份

  cvRenderList(ctFace(c))
  cvHoldMark(msgId)
  cvScrollBottom()

  if (done) {
    cvAiPaintWand()                          // 演完了，魔法棒与顶栏一起回到平时的样子
    cvPaintName()
    return
  }
  cvHoldNext(0)
}

// 刚放出来的那一条自己冒一下。只能在重画之后找 —— 行元素整份换过了，
// 上一次画的那个早就不在文档里
function cvHoldMark(msgId) {
  if (!_cvListEl) return
  var row = _cvListEl.querySelector('.cv-row[data-id="' + msgId + '"]')
  if (row) row.classList.add('is-pop')
}

// 会话页正开着、并且开的就是这条
function cvIsOpen(id) {
  return !!_cvEl && _cvId === id && _cvEl.classList.contains('show')
}

// ===== 多功能面板 =====
// 开关直接借聊天主页面的 ctShowModal() / ctHideModal()：两页的弹窗骨架是同一套，
// 在这里再抄一份「先去 hidden、强制重排、再加 show」只会多一处要同步维护的地方
function cvOpenMore() {
  _cvInputEl.blur()                          // 收起软键盘，否则面板会被顶到屏幕外
  // 面板贴着底栏上沿，遮罩也只压到那里 —— 底栏跟着输入框长高，高度只能开的时候现量
  _cvMoreModalEl.style.bottom = cvFootH() + 'px'
  ctShowModal(_cvMoreModalEl)
}

function cvCloseMore() {
  ctHideModal(_cvMoreModalEl)
}

// ===== 写语音弹窗 =====
function cvOpenVoice() {
  cvCloseMore()                              // 它是加号面板的下级，这一项真的做了事，面板该收起
  _cvInputEl.blur()                          // 底栏那个输入框的软键盘不能压着弹窗

  _cvVoiceInputEl.value = ''
  cvVoicePaint()
  cvMicPaint()
  ctShowModal(_cvVoiceModalEl)
}

function cvCloseVoice() {
  cvMicStop()                                // 还在听就跟着停：弹窗都关了，麦克风没有理由开着
  ctHideModal(_cvVoiceModalEl)
}

// 卡里只刷发送键的明暗：秒数是发出去之后语音条自己会说的事，
// 在这里再预告一次只是多一行看完就忘的字
function cvVoicePaint() {
  if (_cvVoiceInputEl.value.trim()) _cvVoiceSendEl.classList.remove('is-idle')
  else _cvVoiceSendEl.classList.add('is-idle')
}

function cvVoiceSend() {
  var text = _cvVoiceInputEl.value.trim()
  if (!text) return                          // 空的时候发送键是压暗的，点了不发

  var c = ctFindContact(_cvId)
  if (!c) return                             // 好友在别处被删了，这条不该再落进去

  if (!cvPush(_cvId, true, text, 'voice')) {
    showToast(CV_PUSH_FAIL)
    return
  }

  cvCloseVoice()
  cvRenderList(ctFace(c))
  cvScrollBottom()
}

// ===== 语音输入 =====
// 说的话由浏览器自带的识别转成文字，本站不录音也不上传。
// 它要安全上下文（https / localhost）加麦克风授权，Safari / Chrome 有、其余可能没有
function cvSrCtor() {
  return window.SpeechRecognition || window.webkitSpeechRecognition || null
}

function cvMicToggle() {
  if (_cvSrOn) { cvMicStop(); return }
  cvMicStart()
}

function cvMicStart() {
  var Ctor = cvSrCtor()
  if (!Ctor) { showToast(CV_MIC_NONE); return }

  if (!_cvSr) {
    _cvSr = new Ctor()
    _cvSr.lang = CV_VOICE_LANG
    _cvSr.continuous = true                  // 说一句停一下也接着听，短句之间不用重新点
    _cvSr.interimResults = true              // 边说边往输入框里落字，不然要等停顿才有反应
    _cvSr.onresult = cvSrResult
    _cvSr.onerror = cvSrError
    _cvSr.onend = cvSrEnd
  }

  // 识别结果接在已有的字后面：先打了一半再改用说的，不该把打过的顶掉
  _cvSrBase = _cvVoiceInputEl.value
  _cvSrFinal = ''
  _cvSrErr = false

  // 上一次还没真的停干净时再 start 会抛，那就是这一次没起来，如实说
  try {
    _cvSr.start()
  } catch (e) {
    showToast(CV_MIC_FAIL)
    return
  }

  _cvSrOn = true
  _cvVoiceInputEl.blur()                     // 说话时不需要软键盘杵着
  cvMicPaint()
}

function cvMicStop() {
  if (!_cvSr || !_cvSrOn) return
  try { _cvSr.stop() } catch (e) {}          // 已经自己结束了，stop() 会抛，忽略即可
  _cvSrOn = false
  cvMicPaint()
}

function cvSrResult(e) {
  var interim = ''
  // resultIndex 之前的都已经定稿并累进 _cvSrFinal 了，只看这一段新的
  for (var i = e.resultIndex; i < e.results.length; i++) {
    var r = e.results[i]
    if (r.isFinal) _cvSrFinal += r[0].transcript
    else interim += r[0].transcript
  }
  _cvVoiceInputEl.value = _cvSrBase + _cvSrFinal + interim
  cvVoicePaint()
}

function cvSrError(e) {
  var code = e && e.error
  if (code === 'aborted') return             // 是自己 stop() 掉的，不是出错
  _cvSrErr = true
  if (code === 'not-allowed' || code === 'service-not-allowed') showToast(CV_MIC_DENY)
  else if (code === 'no-speech') showToast(CV_MIC_QUIET)
  else if (code === 'network') showToast(CV_MIC_NET)
  else showToast(CV_MIC_FAIL)
}

// 手机上说完一句就自己结束的实现不少，这里只负责把状态收回来
function cvSrEnd() {
  _cvSrOn = false
  _cvVoiceInputEl.value = _cvSrBase + _cvSrFinal   // 没定稿的那截丢掉，它随时会变
  cvVoicePaint()
  cvMicPaint()
}

// 用不了的时候麦克风压暗，但不藏起来也不 disabled：点了要能弹一句说清为什么
function cvMicPaint() {
  var ok = !!cvSrCtor()

  if (ok) _cvVoiceMicEl.classList.remove('is-idle')
  else _cvVoiceMicEl.classList.add('is-idle')

  if (_cvSrOn) _cvVoiceMicEl.classList.add('is-on')
  else _cvVoiceMicEl.classList.remove('is-on')

  _cvVoiceMicTextEl.textContent = !ok ? CV_MIC_NONE : (_cvSrOn ? CV_MIC_ON : CV_MIC_IDLE)
}

// ===== 长按操作菜单 =====
// 两侧的人共用同一份菜单：哪几项该按「我发的 / 对方发的」区分，等接真功能时再挑。
// 唯一按消息挑的是「撤回」—— 已经撤回过的那条上它是个空动作，整项藏掉，
// 不做成点了没反应的死键
function cvOpenMenu(bubble) {
  var row = bubble.closest('.cv-row')
  if (!row) return
  // 这一条已经被换掉或删掉了：脱离文档的元素量出来的位置全是 0，
  // 菜单会飘到屏幕左上角
  if (!_cvListEl.contains(row)) return

  cvCloseMenu()                              // 上一条还亮着的话先收掉
  _cvMenuRowEl = row
  _cvMenuMsgId = row.getAttribute('data-id')
  row.classList.add('is-acting')             // 抬到遮罩之上：压暗整页，只留这一条

  // 藏「撤回」那一项。菜单是一行四个的宫格，少一项自己就收成 4 / 2，落点照常算
  var m = cvFind(_cvMenuMsgId)
  if (m && m.rc) _cvMenuEl.classList.add('is-rc')
  else _cvMenuEl.classList.remove('is-rc')

  // 先去 hidden 才量得到菜单尺寸，落点定完再交给 ctShowModal() 走淡入。
  // 遮罩与菜单是两件，一起开：别处认「菜单开着没」看的是外壳那一个
  _cvMenuModalEl.hidden = false
  _cvMenuEl.hidden = false
  cvPlaceMenu(bubble, row.classList.contains('is-me'))
  ctShowModal(_cvMenuModalEl)
  ctShowModal(_cvMenuEl)
}

function cvCloseMenu() {
  if (_cvMenuRowEl) {
    _cvMenuRowEl.classList.remove('is-acting')
    _cvMenuRowEl = null
  }
  ctHideModal(_cvMenuEl)
  ctHideModal(_cvMenuModalEl)
}

// 菜单贴着气泡：优先落在上方，上面塞不下才翻到下方，两个方向都夹在顶栏与底栏之间。
// 横向跟着消息靠边 —— 我发的贴气泡右缘、对方的贴左缘，再夹进屏幕两侧
function cvPlaceMenu(bubble, mine) {
  var page = _cvEl.getBoundingClientRect()
  var b = bubble.getBoundingClientRect()
  // 纵向要躲开的是**整条消息**、不只是气泡：引用块在气泡上面，语音展开的文字块与
  // 时间在下面，三样都是气泡的兄弟，只按气泡算菜单正好落在它们身上。
  // 横向仍按气泡走 —— 引用块常比气泡宽，跟着它靠边会把菜单顶到另一边去
  var col = bubble.closest('.cv-col')
  var a = col ? col.getBoundingClientRect() : b
  var w = _cvMenuEl.offsetWidth
  var h = _cvMenuEl.offsetHeight

  var minTop = _cvHeaderEl.offsetHeight + CV_MENU_SAFE
  var maxTop = page.height - cvFootH() - CV_MENU_SAFE - h
  var upTop = a.top - page.top - CV_MENU_GAP - h
  var downTop = a.bottom - page.top + CV_MENU_GAP
  // 上方塞得下就走上方；两头都塞不下（消息本身比可视区还高）时挑差得少的那边，
  // 硬夹出来的那点重叠才最小
  var above = upTop >= minTop ||
              (downTop > maxTop && minTop - upTop < downTop - maxTop)
  var top = above ? upTop : downTop
  if (top > maxTop) top = maxTop
  if (top < minTop) top = minTop             // 顺序不能反：屏幕矮到两头夹不下时以顶栏为准

  var left = mine ? b.right - page.left - w : b.left - page.left
  var maxLeft = page.width - CV_MENU_EDGE - w
  if (left > maxLeft) left = maxLeft
  if (left < CV_MENU_EDGE) left = CV_MENU_EDGE

  _cvMenuEl.style.top = top + 'px'
  _cvMenuEl.style.left = left + 'px'
  // 从贴着气泡的那个角长出来，不是从菜单正中
  _cvMenuEl.style.transformOrigin = (above ? 'bottom ' : 'top ') + (mine ? 'right' : 'left')
}

// ===== 复制 =====
// 新接口要安全上下文（https / localhost），拿不到就退回 execCommand。
// 两条路都走不通才认失败 —— 不能没复制成还弹一句「已复制」骗人
function cvCopy(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(function() {
      showToast(CV_COPIED)
    }, function() {
      cvCopyFallback(text)
    })
    return
  }
  cvCopyFallback(text)
}

function cvCopyFallback(text) {
  var ta = document.createElement('textarea')
  ta.value = text
  ta.setAttribute('readonly', '')            // 不加的话 iOS 会顺手弹出软键盘
  ta.style.position = 'absolute'
  ta.style.left = '-9999px'
  document.body.appendChild(ta)

  var ok = false
  try {
    ta.select()
    ta.setSelectionRange(0, ta.value.length) // iOS 上 select() 选不中，必须补这一句
    ok = document.execCommand('copy')
  } catch (e) {
    ok = false
  }

  document.body.removeChild(ta)
  showToast(ok ? CV_COPIED : CV_COPY_FAIL)
}

// ===== 删除 =====
// 不弹二次确认，点了就删；单条与批量走同一条路。
// 返回真正删掉的条数，调用方拿它决定要不要退出多选
function cvDropMsgs(ids) {
  var gone = cvRemove(ids)
  if (gone < 0) { showToast(CV_DROP_FAIL); return 0 }
  if (!gone) return 0

  var c = ctFindContact(_cvId)
  if (c) cvRenderList(ctFace(c))
  showToast(gone > 1 ? '已删除 ' + gone + ' 条消息' : '已删除')
  return gone
}

// ===== 菜单里那几项真动作 =====
// 转账卡上没有正文，复制的是金额加留言 —— 复制一张空白只会像是复制失败了。
// 位置卡的 text 就是地点，再把详细地址接上，复制出去才是一条能直接发给别人的地址。
// 链接卡同理，复制的是站名加地址 —— 正文是打开之后才看的东西，不跟着走
function cvCopyText(m) {
  if (m.kind === 'transfer') return CV_PAY_SIGN + cvPayText(m.amt) + (m.text ? ' ' + m.text : '')
  if (m.kind === 'location') return m.text + (m.addr ? ' ' + m.addr : '')
  if (m.kind === 'link') return m.text + ' ' + m.url
  // 照片能复制的只有描述。没写描述就给占位那句，复制出一个空串等于什么都没做
  if (m.kind === 'photo') return m.text || CV_PHOTO_SUM
  return m.text
}

function cvMenuCopy() {
  var m = cvFind(_cvMenuMsgId)
  cvCloseMenu()                              // 这一项真的做了事，收起菜单
  // 复制出去的是原文，译文（§17）跟着走，但带「译：」的标记不能一起复制出去
  if (m) cvCopy(cvTransPlain(cvCopyText(m)))
}

// 引用完不发也无所谓：底栏那条随时能撤掉。顺手聚焦输入框 ——
// 引用之后紧接着要做的事一定是打字
function cvMenuQuote() {
  var m = cvFind(_cvMenuMsgId)
  cvCloseMenu()                              // 这一项真的做了事，收起菜单
  if (!m) return
  cvSetQuote({ id: m.id, me: m.me, text: cvQuoteText(m) })
  _cvInputEl.focus()
}

// 收藏存的是快照，落进去之后这条再撤回、再删都不影响收藏。
// 提示与判重都由 cfAdd() 自己弹，这里不复述
function cvMenuFav() {
  var m = cvFind(_cvMenuMsgId)
  cvCloseMenu()                              // 这一项真的做了事，收起菜单
  if (!m) return

  var c = ctFindContact(_cvId)
  if (!c) return                             // 好友在别处被删了，收藏认不出这是谁的话
  cfAdd(c, [m])
}

function cvMenuDelete() {
  var ids = {}
  ids[_cvMenuMsgId] = true
  cvCloseMenu()
  cvDropMsgs(ids)
}

// 长按哪条就先把哪条勾上：进多选态多半是为了再多选几条，从零开始勾要多点一次
function cvMenuPick() {
  var id = _cvMenuMsgId
  cvCloseMenu()
  cvEnterPick(id)
}

// ===== 引用 =====
// 被引的那句直接借会话行的摘要：语音仍是 [语音]、转账仍带金额 ——
// 引用块与会话行是同一件事「一句话说清那条消息」，两处不该各写一套。
// 换行压成空格再截断：引用块最多两行，带着换行会把它顶得比气泡还高
function cvQuoteText(m) {
  var t = cvSummary(m).replace(/\s+/g, ' ').trim()
  return t.length > CV_Q_MAX ? t.slice(0, CV_Q_MAX) + '…' : t
}

// 引用块与底栏引用条上那个名字。对方的名字取这条会话现在挂着的那一个 ——
// 快照里不存名字，改了备注之后旧的引用也跟着改过来。
// 取 _cvPeerName 而不是顶栏那行字：顶栏正挂着「正在输入」时，读它会把那句话拓进引用块
function cvQuoteName(q) {
  return q.me ? CV_Q_ME : _cvPeerName
}

function cvQuoteHtml(q) {
  return '<span class="cv-quote" data-act="quote-jump">' +
           '<span class="cv-quote-name">' + escapeHtml(cvQuoteName(q)) + '</span>' +
           '<span class="cv-quote-text">' + escapeHtml(q.text) + '</span>' +
         '</span>'
}

// 传 null 就是取消引用。底栏那条的显隐只从这一处改
function cvSetQuote(q) {
  _cvQuote = q || null
  if (!_cvQBarEl) return                     // 页面还没建起来，只记状态

  _cvQBarEl.hidden = !_cvQuote
  if (!_cvQuote) return
  _cvQBarNameEl.textContent = cvQuoteName(_cvQuote)
  _cvQBarSumEl.textContent = _cvQuote.text
}

// 点引用块跳回被引的那条。原消息已经被删掉时如实说一句 ——
// 引用块自己还留着，它是这条消息说给谁听的凭据，不该跟着原消息一起没
function cvQuoteTap(chip) {
  // 长按刚弹出菜单时抬手也会补一次 click，这一下不能顺手跳走
  if (!_cvMenuModalEl.hidden) return

  var row = chip.closest('.cv-row')
  if (!row) return
  var m = cvFind(row.getAttribute('data-id'))
  if (!m || !m.q) return

  var target = cvRowEl(m.q.id)
  if (!target) { showToast(CV_Q_GONE); return }
  cvJumpTo(target)
}

// 跳过去并亮一下。滚动不做平滑 —— 与打开、发送后跳到底是同一个说法，
// 滚动过程只是噪音，一眼落在那条上才是要的
function cvJumpTo(row) {
  cvStopHit()
  row.scrollIntoView({ block: 'center' })
  void row.offsetHeight                      // 连点同一条也要重放，先强制重排把动画归零
  row.classList.add('is-hit')

  _cvHitEl = row
  _cvHitTimer = setTimeout(cvStopHit, CV_Q_HIT_MS)
}

function cvStopHit() {
  if (_cvHitTimer) {
    clearTimeout(_cvHitTimer)
    _cvHitTimer = 0
  }
  if (!_cvHitEl) return
  _cvHitEl.classList.remove('is-hit')
  _cvHitEl = null
}

// ===== 撤回 =====
// 提示上那句话。对方那侧接的是当前挂着的昵称，与引用块同一个取法 ——
// 消息里不存名字，改了备注之后旧的提示也跟着改过来
function cvRcWord(m) {
  return m.me ? CV_RC_ME : _cvPeerName + ' ' + CV_RC_TA
}

// 一条撤回：居中的一颗小药丸，那句话 + 一竖线 + 「查看」。
// 它仍然是 .cv-bubble —— 长按菜单、多选与删除都认这个类名，换个类名就等于
// 撤回之后这条既删不掉也选不中。右端那句「查看」是它与真的系统提示唯一的区别，
// 不写的话没人知道点得动
function cvRcHtml(m) {
  return '<span class="cv-bubble cv-rc" data-act="rc-open">' +
           '<span class="cv-rc-word">' + escapeHtml(cvRcWord(m)) + '</span>' +
           '<i class="cv-rc-sep"></i>' +
           '<span class="cv-rc-more">' + CV_RC_HINT + '</span>' +
         '</span>'
}

function cvRcTap(pill) {
  // 长按刚弹出菜单时抬手也会补一次 click，这一下不能顺手把原文摊开
  if (!_cvMenuModalEl.hidden) return

  var row = pill.closest('.cv-row')
  if (!row) return
  var m = cvFind(row.getAttribute('data-id'))
  if (!m || !m.rc) return

  cvOpenRcView(m)
}

// 菜单里的「撤回」。不弹二次确认、也不限时间，与删除是同一套规矩 ——
// 本站只有自己一个人，「两分钟内才能撤回」那条规矩在这里只是碍事。
// 两侧都能撤：对方那条本来也是自己摆出来的，能删就没有理由不能撤
function cvMenuRecall() {
  var m = cvFind(_cvMenuMsgId)
  cvCloseMenu()                              // 这一项真的做了事，收起菜单
  if (!m || m.rc) return

  m.rc = true
  m.rcAt = Date.now()
  if (!cvSave()) {
    delete m.rc                              // 落盘失败就是没撤回，内存必须还原
    delete m.rcAt
    showToast(CV_RC_FAIL)
    return
  }

  // 这里必须重画整份列表，不能像收款那样只刷一处：整条的形态换了，
  // 前后两条的头像、收角与时间都跟着变
  var c = ctFindContact(_cvId)
  if (c) cvRenderList(ctFace(c))
  showToast(CV_RC_DONE)
}

// ===== 撤回详情弹窗 =====
// 原文按 kind 摊成若干条「小标题 + 内容」。文字消息只有正文一条、不给它加小标题 ——
// 卡上那枚小标已经说了这是一条文字消息。
// 空着的选填项（转账留言、详细地址、链接正文）由 cvRcBodyHtml() 滤掉，这里照列不误
// 这三处的正文可能带译文（§17）：存档口径不折叠，只把标记还原成普通括号
function cvRcRows(m) {
  if (m.kind === 'voice') return [['语音内容', cvTransPlain(m.text)]]
  if (m.kind === 'transfer') {
    return [['金额', CV_PAY_SIGN + cvPayText(m.amt)],
            ['留言', m.text],
            ['状态', cvPayState(m, CV_PAY_VIEW)]]
  }
  if (m.kind === 'location') return [['地点', m.text], ['详细地址', m.addr]]
  if (m.kind === 'link') return [['网站', m.text], ['地址', m.url], ['内容', m.desc]]
  // 撤回详情与收藏都不摆图，摊的是「这条消息说了什么」。
  // 描述空着时给占位那句顶上 —— 一条也没有的话那张卡就是全空的
  if (m.kind === 'photo') return m.text ? [['描述', cvTransPlain(m.text)]] : [['', CV_PHOTO_SUM]]
  return [['', cvTransPlain(m.text)]]
}

function cvRcBodyHtml(m) {
  var rows = cvRcRows(m)
  var html = ''
  for (var i = 0; i < rows.length; i++) {
    if (!rows[i][1]) continue                // 选填的那几件空着就不占位，留一条空槽比没有更难看
    html += '<div class="cv-rc-item">' +
              (rows[i][0] ? '<span class="cv-rc-label">' + escapeHtml(rows[i][0]) + '</span>' : '') +
              '<span class="cv-rc-value">' + escapeHtml(rows[i][1]) + '</span>' +
            '</div>'
  }
  return html
}

function cvRcStamp(ts) {
  return cvDayText(ts) + ' ' + cvClock(ts)
}

function cvOpenRcView(m) {
  _cvRcKindEl.textContent = CV_RC_KIND[m.kind] || CV_RC_KIND.text
  _cvRcBodyEl.innerHTML = cvRcBodyHtml(m)    // 拼进去的字全过了 escapeHtml
  _cvRcBodyEl.scrollTop = 0                  // 上一条看到一半的位置不能留给下一条
  // 一律带上日期 —— 撤回与发送不一定在同一天，只给时分会看不出隔了多久
  _cvRcSentEl.textContent = CV_RC_SENT + cvRcStamp(m.at)
  _cvRcAtEl.textContent = CV_RC_AT + cvRcStamp(m.rcAt)

  ctShowModal(_cvRcViewEl)
}

function cvCloseRcView() {
  ctHideModal(_cvRcViewEl)
}

// ===== 多选态 =====
function cvEnterPick(id) {
  // 一边勾选一边往外蹦消息很怪，勾选的又只认画出来的那几行：进多选先把还捂着的放出来
  if (_cvHold) {
    var c = ctFindContact(_cvId)
    cvHoldFlush()
    if (c) cvRenderList(ctFace(c))
    cvAiPaintWand()
    cvPaintName()
  }

  _cvPicking = true
  _cvPicked = {}
  if (id) _cvPicked[id] = true

  _cvInputEl.blur()                          // 输入栏整个被换掉，键盘不能留在屏幕上
  _cvEl.classList.add('is-picking')
  cvPaintPick()
}

function cvExitPick() {
  if (!_cvEl) return
  _cvPicking = false
  _cvPicked = {}
  _cvEl.classList.remove('is-picking')
  cvPaintPick()
}

// 勾选状态、计数、全选键的字、底栏的可用与否都从这一处刷
function cvPaintPick() {
  var rows = _cvListEl.querySelectorAll('.cv-row')
  var n = 0

  for (var i = 0; i < rows.length; i++) {
    if (_cvPicked[rows[i].getAttribute('data-id')] === true) {
      rows[i].classList.add('is-picked')
      n++
    } else {
      rows[i].classList.remove('is-picked')
    }
  }

  _cvPickCountEl.textContent = n ? '已选 ' + n + ' 项' : CV_PICK_NONE
  _cvPickAllEl.textContent = (rows.length && n === rows.length) ? '取消全选' : '全选'
  if (n) _cvPickBarEl.classList.remove('is-idle')
  else _cvPickBarEl.classList.add('is-idle')
}

function cvTogglePick(row) {
  var id = row.getAttribute('data-id')
  if (!id) return
  if (_cvPicked[id] === true) delete _cvPicked[id]
  else _cvPicked[id] = true
  cvPaintPick()
}

// 已经全勾上时这颗键变成「取消全选」，再点一次清空
function cvPickAll() {
  var rows = _cvListEl.querySelectorAll('.cv-row')
  var all = rows.length > 0

  for (var i = 0; i < rows.length; i++) {
    if (_cvPicked[rows[i].getAttribute('data-id')] !== true) { all = false; break }
  }

  _cvPicked = {}
  if (!all) {
    for (var j = 0; j < rows.length; j++) _cvPicked[rows[j].getAttribute('data-id')] = true
  }
  cvPaintPick()
}

// 删完就退出多选：勾上的都没了，留在这个状态里没有意义
function cvPickDelete() {
  if (_cvPickBarEl.classList.contains('is-idle')) return   // 一条都没勾，这颗键是压暗的
  if (cvDropMsgs(_cvPicked)) cvExitPick()
}

// 勾上的那几条，按会话里的先后顺序取 —— 收藏出来的是一串对话，
// 顺序乱了就读不成话了。勾选记的是 { id: true }，本身不带顺序
function cvPickedMsgs() {
  var list = cvList(_cvId)
  var out = []
  for (var i = 0; i < list.length; i++) {
    if (_cvPicked[list[i].id] === true) out.push(list[i])
  }
  return out
}

// 勾了一条就是收藏那一条，勾了多条才收成一串聊天记录 ——
// 判断在 chat-fav.js 里按条数走，这里只管把消息按顺序递过去。
// 收完就退出多选：这一批已经处理完了，留在这个状态里没有意义
function cvPickFav() {
  if (_cvPickBarEl.classList.contains('is-idle')) return   // 一条都没勾，这颗键是压暗的

  var c = ctFindContact(_cvId)
  if (!c) return                             // 好友在别处被删了，收藏认不出这是谁的话

  var msgs = cvPickedMsgs()
  if (!msgs.length) return
  if (cfAdd(c, msgs)) cvExitPick()
}

// 底栏整块的实测高度。引用条贴在底栏上沿、与它是一体的，露着时要一起算进去 ——
// 加号面板的落点与长按菜单的下界都按这个数夹
function cvFootH() {
  return _cvBarEl.offsetHeight + (_cvQBarEl.hidden ? 0 : _cvQBarEl.offsetHeight)
}

// 打开与发送后都直接跳到底：滚动过程只是噪音，不做平滑
function cvScrollBottom() {
  if (_cvBodyEl) _cvBodyEl.scrollTop = _cvBodyEl.scrollHeight
}

// ===== 打开 / 关闭 =====
function openChatRoom(contactId) {
  var c = ctFindContact(contactId)
  if (!c) return
  _cvId = contactId

  if (!_cvEl) {
    _cvEl = buildChatRoomPage()
    if (!_cvEl) return
  }

  cvHoldFlush()                              // 上一条会话还捂着的那几条，跟着那条会话一起留下
  cvAiPaintWand()                            // 这条会话自己在不在等回复，决定魔法棒的明暗
  cvExitPick()                               // 多选态挂在常驻 DOM 上，进来必须是普通聊天的样子
  cvSetQuote(null)                           // 引用条同理，更何况上一次引的是别人会话里的消息

  // 每次打开都重填。此时页面还在屏幕外，看不到重填的过程
  var face = ctFace(c)
  cvPaintPeer(face)
  cvWallSync(contactId)
  cvRenderList(face)
  cvResetInput()
  cvCloseMore()                              // 面板挂在常驻 DOM 上，不收起的话下次打开还开着
  cvCloseVoice()
  cvClosePay()
  cvClosePayView()
  cvCloseLoc()
  cvCloseLocView()
  cvCloseLinkPick()
  cvCloseLink()
  cvCloseLinkView()
  cvCloseShot()
  cvClosePhoto()
  cvClosePhotoView()
  cvCloseRcView()

  _cvEl.setAttribute('aria-hidden', 'false')

  // 强制同步重排，让关闭态先生效再加 show，否则没有滑入动画。
  // 不要换成 requestAnimationFrame —— 页面不绘制时不触发
  void _cvEl.offsetHeight
  _cvEl.classList.add('show')

  // 列表要有高度才滚得动，加 show 之后再滚
  cvScrollBottom()
}

function closeChatRoom() {
  if (!_cvEl) return

  _cvInputEl.blur()                          // 收起软键盘，否则滑出时键盘还杵在那里
  cvCancelPress()                            // 计时器还挂着的话，菜单会在页面滑走之后才弹出来
  cvCloseMore()                              // 面板不能留在屏幕上跟着页面一起滑出去
  cvCloseMenu()
  cvCloseVoice()                             // 顺带把还开着的麦克风关掉
  cvClosePay()
  cvClosePayView()
  cvCloseLoc()
  cvCloseLocView()
  cvCloseLinkPick()
  cvCloseLink()
  cvCloseLinkView()
  cvCloseShot()
  cvClosePhoto()
  cvClosePhotoView()
  cvCloseRcView()
  csHideNow()                                // 设置页盖在本页之上，跟着一起撤
  cvStopPlay()                               // 播放的计时器不能跟着页面滑走还挂着
  cvStopHit()                                // 高亮的计时器同理
  cvHoldFlush()                              // 逐条弹出的计时器同理。捂着的那几条本来就在库里，
                                             // 下次进来它们全在，一条都不少
  cvExitPick()                               // 多选态也不能跟着滑出去，下次进来还得是它
  cvSetQuote(null)                           // 引的是这条会话里的消息，人都退出去了它没有意义
  _cvEl.classList.remove('show')
  _cvEl.setAttribute('aria-hidden', 'true')

  // 刚发的消息要立刻反映到会话行的摘要与时间上
  ctRenderChats()
}
