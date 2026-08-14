// ===== 横向滚动兜底 =====
// #app 和 .scroll-area 都是「本不该横向滚」却技术上滚得动的容器：
//   #app —— 二级页用 transform: translateX(100%) 停在屏幕外，transform 要算进父级的
//           可滚动溢出区，于是 #app 凭空多出一屏横向余量；
//   .scroll-area —— base.css 只写了 overflow-y: auto，另一轴的 visible 会被计算成 auto。
// 浏览器把元素滚进视野时（focus、长按选中文本弹系统菜单、输入法）就能把它们横向拖走，
// 整屏左移、右边露出 body 底色。overflow: hidden 只拦手指，拦不住程序性滚动 ——
// #app 自己就是 overflow: hidden，照样被拖走过。
//
// scroll 不冒泡，只能挂在捕获阶段。写回 0 时若已经是 0 就不会再触发 scroll，不会递归。
document.addEventListener('scroll', function(e) {
  var el = e.target
  if (!el || el.nodeType !== 1) return          // document 自身的 scroll，target 不是元素

  // #app 是 flex column + overflow: hidden，两个方向都不该有滚动
  if (el.id === 'app') {
    if (el.scrollLeft) el.scrollLeft = 0
    if (el.scrollTop) el.scrollTop = 0
    return
  }

  // 竖向是页壳的正常滚动，只能碰横向。
  // 真正需要横滑的容器（如 .mu-rail）不带这个类，不会被误伤
  if (el.classList && el.classList.contains('scroll-area') && el.scrollLeft) el.scrollLeft = 0
}, { capture: true, passive: true })
