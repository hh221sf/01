// ===== 登录接口的根地址 =====
// 前端在 Cloudflare Pages，登录 API 在旧电脑，两者跨源。部署细节见 PROMPT/ 的部署文档。
//
// 这个文件必须排在 app-auth.js 和 verify.js 之前加载 —— 它们一执行就要用 apiUrl()。

// 本地开发时前后端还是同一个 Fastify，保持相对路径，行为和拆分之前完全一致
var API_BASE = (location.hostname === 'localhost' || location.hostname === '127.0.0.1')
  ? ''
  : 'https://api.qwq-mo2860020.com'

// 跨源必须是 include：same-origin 在跨源请求上根本不发 Cookie，症状是登录完照样 401
var API_CREDENTIALS = API_BASE ? 'include' : 'same-origin'

// 「只在本机放行」的开关：未完工的入口线上留着图标但点不进去，本地起服务照常能进。
// 局域网网段也算本机 —— 本地启动后常拿手机连同一个 Wi-Fi 调试
var IS_LOCAL = location.protocol === 'file:' || /^(localhost|127\.0\.0\.1|\[?::1\]?|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/.test(location.hostname)

function apiUrl(path) {
  return API_BASE + path
}
