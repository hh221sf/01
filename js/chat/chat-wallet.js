// ===== 我的钱包页 =====
// 详情参考 PROMPT/22_我的钱包页.md
// 本期只有 UI：数据全是下面这几个常量，三张页面都不读也不写任何存储

var CW_PURSE = {
  balance: 1286.4,
  yesterday: '+0.32',
  month: '328.50'
}

// 真实 logo：原样保留导出的 SVG，里面写死的 fill 一个字都不改 ——
// 卡面上靠 .cw-face-logo svg 的 filter 整体反白，红 logo 压在红卡上才看得见
var CW_LOGO_CMB = '<svg t="1786373442942" class="icon" viewBox="0 0 1325 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="1684" width="512" height="512"><path d="M999.905882 688.188235l-9.035294-33.129411h75.294118C1005.929412 814.682353 847.811765 933.647059 665.6 933.647059 432.188235 933.647059 240.941176 746.917647 240.941176 513.505882S432.188235 93.364706 671.623529 90.352941c191.247059 0 352.376471 126.494118 406.588236 301.176471H889.976471L787.576471 137.035294 662.588235 427.670588 543.623529 137.035294 319.247059 682.164706l90.352941 129.505882h502.964706l87.341176-123.482353zM902.023529 436.705882l-6.023529-21.082353h182.211765c0 9.035294 3.011765 12.047059 3.011764 21.082353H902.023529zM623.435294 679.152941L737.882353 391.529412l118.964706 295.152941-472.847059-6.023529L501.458824 391.529412l121.97647 287.623529z m290.635294-201.788235l-9.035294-21.082353h176.188235c3.011765 10.541176 3.011765 13.552941 3.011765 21.082353H914.070588z m33.129412 79.811765l-9.035294-21.082353H1084.235294V557.176471h-137.035294z m137.035294-58.729412v21.082353H929.129412l-9.035294-21.082353H1084.235294z m-105.411765 137.035294l-9.035294-21.082353h102.4c0 9.035294-3.011765 12.047059-3.011764 21.082353h-90.352942z m-16.564705-42.164706l-9.035295-21.082353h124.988236c0 9.035294-3.011765 12.047059-3.011765 21.082353h-112.941176z" fill="#E50012" p-id="1685"></path></svg>'

var CW_LOGO_CCB = '<svg t="1786373405167" class="icon" viewBox="0 0 1325 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="1523" width="512" height="512"><path d="M1043.576471 537.6s10.541176-1.505882 15.058823 1.505882c6.023529 3.011765 4.517647 4.517647 4.517647 7.529412C1055.623529 761.976471 874.917647 933.647059 659.576471 933.647059 441.223529 933.647059 256 755.952941 256 533.082353c0-197.270588 143.058824-362.917647 337.317647-396.047059 21.082353-3.011765 78.305882-7.529412 129.505882 43.670588l242.447059 239.435294-84.329412 84.329412s-12.047059 9.035294-19.57647 7.529412c-7.529412-1.505882-15.058824-10.541176-15.058824-10.541176l-180.705882-179.2c-3.011765-3.011765-7.529412-3.011765-10.541176 0L450.258824 525.552941c-3.011765 3.011765-3.011765 7.529412 0 10.541177L656.564706 737.882353c3.011765 3.011765 7.529412 3.011765 10.541176 0l194.258824-189.741177s9.035294-7.529412 12.047059-9.035294c4.517647-1.505882 15.058824-1.505882 15.058823-1.505882h155.105883z m-256-364.423529c-60.235294-67.764706-115.952941-69.270588-115.952942-69.270589s138.541176-58.729412 260.517647 63.247059l129.505883 129.505883s9.035294 7.529412 7.529412 12.047058c-3.011765 9.035294-7.529412 18.070588-7.529412 18.070589l-60.235294 57.223529-213.835294-210.823529z" fill="#004F9C" p-id="1524"></path></svg>'

var CW_LOGO_HSBC = '<svg t="1786373463751" class="icon" viewBox="0 0 1325 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="1845" width="512" height="512"><path d="M135.529412 353.882353L397.552941 90.352941v527.058824L135.529412 353.882353zM397.552941 617.411765L662.588235 353.882353 926.117647 617.411765H397.552941zM662.588235 353.882353L397.552941 90.352941h527.058824L662.588235 353.882353zM926.117647 90.352941L1189.647059 353.882353 926.117647 617.411765V90.352941z" fill="#E7290F" p-id="1846"></path><path d="M420.141176 822.211765h-114.447058v82.823529c0 10.541176 9.035294 19.576471 21.082353 19.576471h12.047058v4.517647H240.941176v-4.517647h12.047059c12.047059 0 21.082353-9.035294 21.082353-19.576471V718.305882c0-9.035294-9.035294-19.576471-21.082353-19.57647H240.941176v-4.517647h96.376471v4.517647h-12.047059c-12.047059 0-21.082353 9.035294-21.082353 19.57647v90.352942h114.447059v-90.352942c0-9.035294-9.035294-19.576471-21.082353-19.57647h-12.047059v-4.517647H481.882353v4.517647h-12.047059c-12.047059 0-21.082353 9.035294-21.082353 19.57647v186.729412c0 10.541176 10.541176 19.576471 21.082353 19.576471h12.047059v4.517647h-96.376471v-4.517647h12.047059c12.047059 0 21.082353-9.035294 21.082353-19.576471v-82.823529z m230.4 45.17647c0 13.552941-7.529412 34.635294-19.57647 45.176471-12.047059 10.541176-27.105882 19.576471-49.694118 19.57647-24.094118 0-46.682353-13.552941-54.211764-16.564705-4.517647-1.505882-10.541176-1.505882-15.058824 0-4.517647 3.011765-7.529412 7.529412-7.529412 15.058823h-3.011764v-81.317647h3.011764c3.011765 25.6 15.058824 39.152941 22.588236 48.188235 12.047059 13.552941 34.635294 21.082353 55.717647 18.070589 16.564706-3.011765 36.141176-21.082353 34.635294-45.176471 0-9.035294-3.011765-21.082353-19.576471-31.623529-10.541176-7.529412-27.105882-16.564706-40.658823-27.105883-18.070588-12.047059-34.635294-25.6-40.658824-31.623529-6.023529-7.529412-13.552941-16.564706-13.552941-33.129412 0-13.552941 4.517647-30.117647 16.564706-40.658823s27.105882-18.070588 48.188235-18.070589c22.588235 0 39.152941 12.047059 43.670588 13.552941 6.023529 3.011765 12.047059 3.011765 15.058824 0 3.011765-1.505882 6.023529-4.517647 7.529412-12.047058h3.011764v76.8h-3.011764c-3.011765-25.6-15.058824-43.670588-22.588236-51.2s-22.588235-16.564706-45.17647-12.047059c-21.082353 4.517647-31.623529 13.552941-33.129412 30.117647-1.505882 13.552941 6.023529 21.082353 10.541176 25.6 7.529412 9.035294 61.741176 39.152941 84.329412 60.235294 12.047059 15.058824 21.082353 27.105882 22.588235 48.188235z m78.305883 48.188236c16.564706 4.517647 46.682353 9.035294 69.270588-6.02353 25.6-18.070588 31.623529-63.247059-4.517647-87.341176-15.058824-9.035294-51.2-9.035294-64.752941-6.02353v99.388236z m0-112.941177c12.047059 3.011765 45.176471 4.517647 58.729412-4.517647 21.082353-13.552941 28.611765-34.635294 24.094117-52.705882-3.011765-10.541176-7.529412-21.082353-18.070588-28.611765-19.576471-13.552941-49.694118-12.047059-64.752941-7.529412v93.364706z m75.294117 7.529412c42.164706 13.552941 54.211765 43.670588 46.682353 73.788235-9.035294 36.141176-49.694118 42.164706-63.247058 45.176471h-123.482353v-4.517647h13.552941c9.035294 0 19.576471-7.529412 19.57647-18.070589V719.811765c0-12.047059-10.541176-19.576471-19.57647-19.576471h-13.552941v-4.517647h84.329411c19.576471 0 31.623529 1.505882 37.647059 3.011765 12.047059 3.011765 46.682353 12.047059 54.211765 45.17647 7.529412 25.6-6.023529 57.223529-36.141177 66.258824z m268.047059-111.435294l3.011765 79.811764h-4.517647c-3.011765-19.576471-10.541176-34.635294-19.576471-43.670588-3.011765-3.011765-7.529412-7.529412-15.058823-12.047059-12.047059-7.529412-31.623529-15.058824-54.211765-10.541176-33.129412 6.023529-51.2 28.611765-58.729412 49.694118-10.541176 25.6-16.564706 70.776471 0 108.423529 15.058824 30.117647 42.164706 42.164706 64.752942 46.682353 18.070588 3.011765 58.729412 1.505882 90.352941-40.658824l4.517647 3.011765c-24.094118 33.129412-57.223529 55.717647-93.364706 55.717647-46.682353 0-76.8-25.6-90.352941-40.658823-15.058824-16.564706-25.6-46.682353-25.6-73.788236 0-24.094118 4.517647-49.694118 13.552941-64.752941 15.058824-25.6 45.176471-52.705882 85.835294-57.223529 30.117647-3.011765 49.694118 3.011765 67.764706 12.047059 9.035294 4.517647 13.552941 4.517647 18.070588 3.011764 4.517647-1.505882 9.035294-6.023529 9.035294-13.552941l4.517647-1.505882z" fill="#231815" p-id="1847"></path></svg>'

// 银行卡。logo 留空就用兜底的方块（银行名首字），换 SVG 只改这一个字段。
// brand 决定卡面配色，取值必须在 chat-wallet.css 的 [data-brand] 里有对应的一组
var CW_BANKS = [
  {
    id: 'cmb',
    brand: 'cmb',
    bank: '招商银行',
    en: 'CHINA MERCHANTS BANK',
    level: '一卡通',
    kind: '储蓄卡',
    head: '6225',
    tail: '8842',
    logo: CW_LOGO_CMB,
    net: '银联',
    owner: '曲 * 贝',
    branch: '深圳分行 · 科技园支行',
    balance: 12860.42,
    today: 128.5,
    quick: '单笔限额 5 万 · 日累计 20 万'
  },
  {
    id: 'hsbc',
    brand: 'hsbc',
    bank: '汇丰银行',
    en: 'HSBC',
    level: '卓越理财',
    kind: '信用卡',
    head: '3778',
    tail: '1607',
    logo: CW_LOGO_HSBC,
    net: 'AMEX',
    owner: '曲 * 贝',
    branch: '上海分行 · 卓越理财中心',
    limit: 80000,
    used: 12360.8,
    billDay: '每月 12 日',
    payDay: '每月 30 日',
    quick: '取现额度 8,000'
  },
  {
    id: 'ccb',
    brand: 'ccb',
    bank: '中国建设银行',
    en: 'CHINA CONSTRUCTION BANK',
    level: '龙卡通',
    kind: '储蓄卡',
    head: '6217',
    tail: '3095',
    logo: CW_LOGO_CCB,
    net: '银联',
    owner: '曲 * 贝',
    branch: '广州分行 · 天河支行',
    balance: 3204.6,
    today: 0,
    quick: '单笔限额 2 万 · 日累计 5 万'
  }
]

// 亲属卡不是银行发的卡，卡面继续走灰阶，不参与上面那条配色破例
var CW_KINS = [
  {
    id: 'mom',
    name: '妈妈',
    relation: '母亲',
    quota: 2000,
    used: 760,
    since: '2026-03-14',
    bills: [
      { name: '盒马鲜生', time: '08-09 18:22', amount: 216.4 },
      { name: '滴滴出行', time: '08-07 09:10', amount: 38.5 },
      { name: '同仁堂药房', time: '08-03 15:47', amount: 505.1 }
    ]
  },
  {
    id: 'bro',
    name: '弟弟',
    relation: '弟弟',
    quota: 800,
    used: 240,
    since: '2026-06-02',
    bills: [
      { name: '校园一卡通充值', time: '08-08 12:05', amount: 200 },
      { name: '文具店', time: '08-05 17:31', amount: 40 }
    ]
  }
]

var CW_FUND = { name: '零钱通', amount: 5000, profit: '+0.58', rate: '1.42%' }

// 三项都还没有页面，与「我的」页的 MY SPACE 一样只占位
var CW_SERVICES = [
  { icon: 'receipt-text', name: '账单' },
  { icon: 'setting2',     name: '支付设置' },
  { icon: 'shield-tick',  name: '安全保障' }
]

var _cwEl = null
var _cwBankEl = null
var _cwKinEl = null

// ===== 金额格式 =====
// 两位小数 + 千分位，三张页面所有金额都走这里
function cwMoney(n) {
  var num = typeof n === 'number' && isFinite(n) ? n : 0
  var fixed = num.toFixed(2)
  var dot = fixed.indexOf('.')
  var int = fixed.slice(0, dot)
  var out = ''
  for (var i = 0; i < int.length; i++) {
    if (i > 0 && (int.length - i) % 3 === 0) out += ','
    out += int.charAt(i)
  }
  return out + fixed.slice(dot)
}

// 已用 / 额度，用满了条不能溢出，先夹在 0–100
function cwPct(used, total) {
  if (!(total > 0)) return 0
  return Math.min(100, Math.max(0, Math.round(used / total * 100)))
}

function cwFindBank(id) {
  for (var i = 0; i < CW_BANKS.length; i++) {
    if (CW_BANKS[i].id === id) return CW_BANKS[i]
  }
  return null
}

function cwFindKin(id) {
  for (var i = 0; i < CW_KINS.length; i++) {
    if (CW_KINS[i].id === id) return CW_KINS[i]
  }
  return null
}

// ===== 卡面 =====
// 同一份结构在三处复用：钱包页的入口、卡堆、展开后的详情。
// 排版照 PROMPT/IMG_8663.heic：左上 logo + 银行中英文名、右上等级、左中芯片、
// 底部卡号与卡组织标识。mini 是钱包页入口用的矮版，芯片那一行收掉
function cwFaceHtml(c, mini) {
  return '<span class="cw-face' + (mini ? ' is-mini' : '') + '" data-brand="' + escapeHtml(c.brand) + '">' +
           '<span class="cw-face-top">' +
             '<span class="cw-face-logo">' + (c.logo || cwLogoFallback(c)) + '</span>' +
             '<span class="cw-face-bank">' +
               '<span class="cw-face-cn">' + escapeHtml(c.bank) + '</span>' +
               '<span class="cw-face-en">' + escapeHtml(c.en) + '</span>' +
             '</span>' +
             '<span class="cw-face-level">' + escapeHtml(c.level) + '</span>' +
           '</span>' +

           '<span class="cw-face-chip" aria-hidden="true"></span>' +

           '<span class="cw-face-bottom">' +
             '<span class="cw-face-no">' +
               escapeHtml(c.head) + ' <b>••••</b> <b>••••</b> ' + escapeHtml(c.tail) +
             '</span>' +
             '<span class="cw-face-marks">' +
               '<span class="cw-face-kind">' + escapeHtml(c.kind) + '</span>' +
               '<span class="cw-face-net">' + escapeHtml(c.net) + '</span>' +
             '</span>' +
           '</span>' +
         '</span>'
}

// 真实 logo 到位前的兜底：一个方框加银行名首字，位置与尺寸和 SVG 槽完全一致
function cwLogoFallback(c) {
  var ch = c.bank.charAt(0)
  if (c.bank.indexOf('中国') === 0) ch = c.bank.charAt(2)     // 中国建设银行 → 建
  return '<span class="cw-face-logo-txt">' + escapeHtml(ch) + '</span>'
}

// 亲属卡卡面：几何与银行卡同一套，配色留在灰阶
function cwKinFaceHtml(k, mini) {
  var pct = cwPct(k.used, k.quota)
  return '<span class="cw-kface' + (mini ? ' is-mini' : '') + '">' +
           '<span class="cw-kface-top">' +
             '<span class="cw-kface-ico"><re-icon icon="user-heart" size="16"></re-icon></span>' +
             '<span class="cw-kface-name">' + escapeHtml(k.name) + '</span>' +
             '<span class="cw-kface-tag">亲属卡</span>' +
           '</span>' +

           '<span class="cw-kface-quota">' +
             '<b>¥ ' + cwMoney(k.quota) + '</b>' +
             '<i>/ 月</i>' +
           '</span>' +

           '<span class="cw-kface-bottom">' +
             '<span class="cw-kface-bar"><i style="width: ' + pct + '%"></i></span>' +
             '<span class="cw-kface-used">本月已用 ¥ ' + cwMoney(k.used) + '</span>' +
           '</span>' +
         '</span>'
}

// ===== 钱包页 =====
function buildWalletPage() {
  var app = document.getElementById('app')
  if (!app) {
    console.error('buildWalletPage: 缺少 #app，检查 index.html 骨架')
    return null
  }

  var el = document.createElement('div')
  el.className = 'ct-page cw-page'    // 借 .ct-page 的变量、底色与滑入，只把层级抬到主页面之上
  el.setAttribute('aria-hidden', 'true')
  el.innerHTML = cwPageHtml()
  app.appendChild(el)

  el.querySelector('.api-back').addEventListener('click', closeWalletPage)
  el.addEventListener('click', function(e) {
    var act = e.target.closest('[data-act]')
    if (act) cwHandleAction(act.getAttribute('data-act'))
  })
  return el
}

function cwPageHtml() {
  return '<div class="ct-header">' +
           '<div class="api-header">' +
             '<button class="api-back" type="button" aria-label="返回">' +
               '<re-icon icon="chevron-left" size="20"></re-icon>' +
             '</button>' +
             '<div class="api-heading">' +
               '<h1 class="api-title">我的钱包</h1>' +
               '<div class="api-subtitle">Wallet</div>' +
             '</div>' +
             // 账单与「我的」页右上那两颗一样：只排版，本期不响应点击
             '<span class="cw-bill" aria-hidden="true"><re-icon icon="bill-list" size="20"></re-icon></span>' +
           '</div>' +
         '</div>' +

         '<div class="ct-body scroll-area">' +
           cwHeroHtml() +

           '<div class="api-section-label">Bank Cards</div>' +
           cwBankEntryHtml() +

           '<div class="api-section-label">Family Cards</div>' +
           cwKinEntryHtml() +

           '<div class="api-section-label">Savings</div>' +
           cwFundHtml() +

           '<div class="api-section-label">Services</div>' +
           cwServiceListHtml() +

           '<div class="cw-note">余额、卡片与收益都是演示数据，不接任何真实支付</div>' +
         '</div>'
}

function cwHeroHtml() {
  return '<section class="cw-hero" aria-label="零钱">' +
           '<div class="cw-hero-label">零钱余额</div>' +

           '<div class="cw-hero-main">' +
             '<span class="cw-hero-sign">¥</span>' +
             '<span class="cw-hero-num">' + cwMoney(CW_PURSE.balance) + '</span>' +
           '</div>' +

           '<div class="cw-hero-sub">昨日收益 ' + escapeHtml(CW_PURSE.yesterday) +
             ' · 本月支出 ' + escapeHtml(CW_PURSE.month) + '</div>' +

           // 两颗都是壳：与名片上的 View Profile 一样压弱并且点不动
           '<div class="cw-hero-acts" aria-hidden="true">' +
             '<span class="cw-hero-act">充值</span>' +
             '<span class="cw-hero-act">提现</span>' +
           '</div>' +
         '</section>'
}

// 两个入口都是「一整块卡片就是按钮」，不做成 Services 那种一行一行的列表
function cwBankEntryHtml() {
  return '<button class="cw-entry" type="button" data-act="bank-open" aria-label="银行卡">' +
           '<span class="cw-entry-deck">' +
             '<span class="cw-ghost is-far"></span>' +
             '<span class="cw-ghost"></span>' +
             cwFaceHtml(CW_BANKS[0], true) +
           '</span>' +
           cwEntryFootHtml('共 ' + CW_BANKS.length + ' 张银行卡') +
         '</button>'
}

function cwKinEntryHtml() {
  return '<button class="cw-entry" type="button" data-act="kin-open" aria-label="亲属卡">' +
           '<span class="cw-entry-deck">' +
             '<span class="cw-ghost"></span>' +
             cwKinFaceHtml(CW_KINS[0], true) +
           '</span>' +
           cwEntryFootHtml('共 ' + CW_KINS.length + ' 张亲属卡') +
         '</button>'
}

function cwEntryFootHtml(text) {
  return '<span class="cw-entry-foot">' +
           '<span class="cw-entry-text">' + escapeHtml(text) + '</span>' +
           '<span class="cw-entry-go"><re-icon icon="angle-right" size="16"></re-icon></span>' +
         '</span>'
}

function cwFundHtml() {
  return '<div class="cw-fund">' +
           '<span class="cw-fund-ico"><re-icon icon="wallet-money" size="20"></re-icon></span>' +
           '<span class="cw-fund-main">' +
             '<span class="cw-fund-name">' + escapeHtml(CW_FUND.name) + '</span>' +
             '<span class="cw-fund-sub">昨日收益 ' + escapeHtml(CW_FUND.profit) + '</span>' +
           '</span>' +
           // 年化跟着金额走：塞进左边那行会被金额挤掉尾巴
           '<span class="cw-fund-side">' +
             '<span class="cw-fund-num">' + cwMoney(CW_FUND.amount) + '</span>' +
             '<span class="cw-fund-rate">七日年化 ' + escapeHtml(CW_FUND.rate) + '</span>' +
           '</span>' +
         '</div>'
}

// 直接借「我的」页那套列表行：三项同样是没有页面的占位，形态必须一致
function cwServiceListHtml() {
  var rows = ''
  for (var i = 0; i < CW_SERVICES.length; i++) {
    var s = CW_SERVICES[i]
    rows += '<div class="ct-me-item">' +
              '<span class="ct-me-item-ico"><re-icon icon="' + s.icon + '" size="20"></re-icon></span>' +
              '<span class="ct-me-item-name">' + escapeHtml(s.name) + '</span>' +
              '<span class="ct-me-item-go"><re-icon icon="angle-right" size="16"></re-icon></span>' +
            '</div>'
  }
  return '<div class="ct-me-list">' + rows + '</div>'
}

function cwHandleAction(act) {
  if (act === 'bank-open') { openBankPage(); return }
  if (act === 'kin-open') { openKinPage(); return }
}

// ===== 卡堆页「银行卡 / 亲属卡共用一套」=====
// 收起时几张卡竖向叠着只露顶边；点某张卡，它移到最上面、其余淡出，详情在它下面展开。
// 卡的层叠位置由 --i 算，展开态直接把选中那张的 top 归零，高度跟着收成一张卡
function cwBuildDeckPage(kind) {
  var app = document.getElementById('app')
  if (!app) {
    console.error('cwBuildDeckPage: 缺少 #app，检查 index.html 骨架')
    return null
  }

  var bank = kind === 'bank'
  var list = bank ? CW_BANKS : CW_KINS

  var el = document.createElement('div')
  el.className = 'ct-page cw-deck-page'
  el.setAttribute('aria-hidden', 'true')
  el.innerHTML =
    '<div class="ct-header">' +
      '<div class="api-header">' +
        '<button class="api-back" type="button" aria-label="返回">' +
          '<re-icon icon="chevron-left" size="20"></re-icon>' +
        '</button>' +
        '<div class="api-heading">' +
          '<h1 class="api-title">' + (bank ? '银行卡' : '亲属卡') + '</h1>' +
          '<div class="api-subtitle">' + (bank ? 'Bank Cards' : 'Family Cards') + '</div>' +
        '</div>' +
        // 添加同样只排版，本期不响应点击
        '<span class="cw-bill" aria-hidden="true"><re-icon icon="' +
          (bank ? 'card-add' : 'user-add') + '" size="20"></re-icon></span>' +
      '</div>' +
    '</div>' +

    '<div class="ct-body scroll-area">' +
      '<div class="cw-deck" style="--cw-n: ' + list.length + '">' +
        cwDeckCardsHtml(kind, list) +
      '</div>' +

      '<div class="cw-detail" hidden></div>' +

      '<div class="cw-note">' +
        (bank ? '卡号、余额与额度都是演示数据，不接任何真实银行' : '额度与消费明细都是演示数据，不接任何真实支付') +
      '</div>' +
    '</div>'

  app.appendChild(el)

  el.querySelector('.api-back').addEventListener('click', function() { cwCloseDeckPage(el) })
  el.addEventListener('click', function(e) {
    var card = e.target.closest('[data-card]')
    if (card) { cwToggleCard(el, kind, card.getAttribute('data-card')); return }
    var act = e.target.closest('[data-act]')
    if (act && act.getAttribute('data-act') === 'deck-fold') cwFoldDeck(el)
  })
  return el
}

function cwDeckCardsHtml(kind, list) {
  var html = ''
  for (var i = 0; i < list.length; i++) {
    var c = list[i]
    html += '<button class="cw-deck-card" type="button" style="--i: ' + i + '"' +
                  ' data-card="' + escapeHtml(c.id) + '">' +
              (kind === 'bank' ? cwFaceHtml(c, false) : cwKinFaceHtml(c, false)) +
            '</button>'
  }
  return html
}

function cwToggleCard(el, kind, id) {
  var deck = el.querySelector('.cw-deck')
  var detail = el.querySelector('.cw-detail')
  var cards = el.querySelectorAll('.cw-deck-card')
  var opened = deck.classList.contains('is-open')

  // 点已经展开的那张就收回去
  var active = el.querySelector('.cw-deck-card.is-active')
  if (opened && active && active.getAttribute('data-card') === id) {
    cwFoldDeck(el)
    return
  }

  for (var i = 0; i < cards.length; i++) {
    if (cards[i].getAttribute('data-card') === id) cards[i].classList.add('is-active')
    else cards[i].classList.remove('is-active')
  }

  detail.innerHTML = kind === 'bank' ? cwBankDetailHtml(cwFindBank(id)) : cwKinDetailHtml(cwFindKin(id))
  detail.hidden = false
  deck.classList.add('is-open')
  el.querySelector('.ct-body').scrollTop = 0
}

function cwFoldDeck(el) {
  var deck = el.querySelector('.cw-deck')
  var detail = el.querySelector('.cw-detail')
  var cards = el.querySelectorAll('.cw-deck-card')

  deck.classList.remove('is-open')
  detail.hidden = true
  detail.innerHTML = ''
  for (var i = 0; i < cards.length; i++) cards[i].classList.remove('is-active')
}

// ===== 详情 =====
// 折叠区一律用 hidden 切换而不是高度动画：行数按卡种变，动画只会抖
function cwBankDetailHtml(c) {
  if (!c) return ''
  var credit = c.kind === '信用卡'

  var metric = credit
    ? cwMetricHtml('可用额度', c.limit - c.used, '总额度 ¥ ' + cwMoney(c.limit) +
        ' · 已用 ¥ ' + cwMoney(c.used), cwPct(c.used, c.limit))
    : cwMetricHtml('可用余额', c.balance, '今日支出 ¥ ' + cwMoney(c.today), -1)

  var rows = cwKvHtml('卡号', c.head + ' **** **** ' + c.tail) +
             cwKvHtml('持卡人', c.owner) +
             cwKvHtml('卡种', c.kind + ' · ' + c.level) +
             cwKvHtml('开户行', c.branch)

  rows += credit
    ? cwKvHtml('账单日', c.billDay) + cwKvHtml('还款日', c.payDay)
    : cwKvHtml('限额', c.quick)

  return cwFoldBtnHtml() +
         metric +
         '<div class="api-section-label">Account</div>' +
         '<div class="cw-kv-list">' + rows + '</div>' +
         cwActsHtml([
           { icon: 'money-send', name: '转账' },
           { icon: 'receipt-text', name: '账单' },
           { icon: 'card-slash', name: '挂失' }
         ]) +
         '<div class="cw-danger" aria-hidden="true">解绑该卡</div>'
}

function cwKinDetailHtml(k) {
  if (!k) return ''

  var bills = ''
  for (var i = 0; i < k.bills.length; i++) {
    var b = k.bills[i]
    bills += '<div class="cw-bill-row">' +
               '<span class="cw-bill-main">' +
                 '<span class="cw-bill-name">' + escapeHtml(b.name) + '</span>' +
                 '<span class="cw-bill-time">' + escapeHtml(b.time) + '</span>' +
               '</span>' +
               '<span class="cw-bill-num">-' + cwMoney(b.amount) + '</span>' +
             '</div>'
  }

  return cwFoldBtnHtml() +
         cwMetricHtml('本月剩余额度', k.quota - k.used,
           '月额度 ¥ ' + cwMoney(k.quota) + ' · 已用 ¥ ' + cwMoney(k.used), cwPct(k.used, k.quota)) +
         '<div class="api-section-label">Card</div>' +
         '<div class="cw-kv-list">' +
           cwKvHtml('持卡人', k.name) +
           cwKvHtml('关系', k.relation) +
           cwKvHtml('开通时间', k.since) +
           cwKvHtml('额度周期', '每月 1 日重置') +
         '</div>' +
         '<div class="api-section-label">Recent</div>' +
         '<div class="cw-bill-list">' + bills + '</div>' +
         cwActsHtml([
           { icon: 'money-add', name: '调额度' },
           { icon: 'bill-list', name: '全部账单' },
           { icon: 'user-minus', name: '停用' }
         ])
}

// 收起：点激活的那张卡也能收，这里再给一个明确的出口
function cwFoldBtnHtml() {
  return '<button class="cw-fold" type="button" data-act="deck-fold">' +
           '<re-icon icon="angle-up" size="14"></re-icon>收起卡片' +
         '</button>'
}

// pct 传 -1 表示这张卡没有额度条（储蓄卡余额不封顶）
function cwMetricHtml(label, num, sub, pct) {
  return '<div class="cw-metric">' +
           '<div class="cw-metric-label">' + escapeHtml(label) + '</div>' +
           '<div class="cw-metric-main">' +
             '<span class="cw-metric-sign">¥</span>' +
             '<span class="cw-metric-num">' + cwMoney(num) + '</span>' +
           '</div>' +
           (pct >= 0 ? '<div class="cw-metric-bar"><i style="width: ' + pct + '%"></i></div>' : '') +
           '<div class="cw-metric-sub">' + escapeHtml(sub) + '</div>' +
         '</div>'
}

function cwKvHtml(k, v) {
  return '<div class="cw-kv">' +
           '<span class="cw-kv-k">' + escapeHtml(k) + '</span>' +
           '<span class="cw-kv-v">' + escapeHtml(v) + '</span>' +
         '</div>'
}

// 三颗都是壳：本期不响应点击，也不给按压态
function cwActsHtml(list) {
  var html = '<div class="cw-acts" aria-hidden="true">'
  for (var i = 0; i < list.length; i++) {
    html += '<span class="cw-act">' +
              '<span class="cw-act-ico"><re-icon icon="' + list[i].icon + '" size="18"></re-icon></span>' +
              '<span class="cw-act-name">' + escapeHtml(list[i].name) + '</span>' +
            '</span>'
  }
  return html + '</div>'
}

// ===== 开 / 关 =====
function cwShowPage(el) {
  el.setAttribute('aria-hidden', 'false')
  // 强制同步重排，让关闭态先生效再加 show，否则没有滑入动画。
  // 不要换成 requestAnimationFrame —— 页面不绘制时不触发
  void el.offsetHeight
  el.classList.add('show')
}

function openWalletPage() {
  if (!_cwEl) {
    _cwEl = buildWalletPage()
    if (!_cwEl) return
  }
  _cwEl.querySelector('.ct-body').scrollTop = 0
  cwShowPage(_cwEl)
}

function closeWalletPage() {
  if (!_cwEl) return
  _cwEl.classList.remove('show')
  _cwEl.setAttribute('aria-hidden', 'true')
}

function openBankPage() {
  if (!_cwBankEl) {
    _cwBankEl = cwBuildDeckPage('bank')
    if (!_cwBankEl) return
  }
  cwOpenDeckPage(_cwBankEl)
}

function openKinPage() {
  if (!_cwKinEl) {
    _cwKinEl = cwBuildDeckPage('kin')
    if (!_cwKinEl) return
  }
  cwOpenDeckPage(_cwKinEl)
}

// 每次打开都回到收起的卡堆。此时页面还在屏幕外，看不到重置过程
function cwOpenDeckPage(el) {
  cwFoldDeck(el)
  el.querySelector('.ct-body').scrollTop = 0
  cwShowPage(el)
}

function cwCloseDeckPage(el) {
  el.classList.remove('show')
  el.setAttribute('aria-hidden', 'true')
}

// 聊天主页面整页关闭时用：三张页面一起直接消失，不播滑出动画
function cwHideNow() {
  cwHideOne(_cwEl)
  cwHideOne(_cwBankEl)
  cwHideOne(_cwKinEl)
}

function cwHideOne(el) {
  if (!el) return
  el.classList.add('is-swap')
  el.classList.remove('show')
  void el.offsetHeight
  el.classList.remove('is-swap')
  el.setAttribute('aria-hidden', 'true')
}
