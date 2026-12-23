// 侧栏悬停高亮：纯 CSS，交给浏览器原生 :hover —— 不做指针事件/JS 标记，
// 避免 React 重渲染导致"卡住不亮/慢半拍"。
// 覆盖：
//   1) 会话/工作区行（老 data-row-key 与 hashed row 类名）；
//   2) 侧栏顶部所有按钮（新会话 / 插件 / 自动化任务 / 更多 / 任务 / 频道 …）；
//      - 分段控件的容器不是 button，所以不会出现"任务+频道一起亮"；
//      - 品牌 logo（class 含 brand）排除。
// 依赖：getCfg() / hoverId / ensureTransparentStyle()
export function createHover(ctx) {
  const { getCfg, hoverId, ensureTransparentStyle } = ctx

  function applyHover() {
    var st = document.getElementById(hoverId)
    var cfg = getCfg() || {}
    if (cfg.hoverHighlight === false) {
      if (st && st.parentNode) st.parentNode.removeChild(st)
      return
    }
    ensureTransparentStyle()
    if (!st) {
      st = document.createElement('style')
      st.id = hoverId
      ;(document.head || document.documentElement).appendChild(st)
    }
    st.textContent =
      '[data-row-key^="session:"]:hover,[data-row-key^="workspace:"]:hover,' +
      '[class*="sessionRow"]:hover,[class*="projectRow"]:hover,' +
      '[class*="workspaceRow"]:hover,[class*="WorkspaceRow"]:hover,' +
      // 顶部按钮（任务/频道/插件/自动化任务/更多/新会话…）：原生 hover，即时生效
      '[class*="sidebarCol"] button:not([class*="brand"]):hover,' +
      '[class*="sidebarCol"] [role="button"]:not([class*="brand"]):hover,' +
      '[class*="sidebarCol"] a[href]:hover{' +
      'background-color:#e8f0ff !important;color:#1b1b1c !important;transition:none}'
  }
  return { applyHover }
}
