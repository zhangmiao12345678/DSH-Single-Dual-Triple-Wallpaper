// 小字块部件：输入框下方 dock 的胶囊（会话统计 / Token 用量 / 上下文占用）+
// 每条回复末尾的用量与起止时间。颜色一律写内联 !important（应用自己的样式表用 !important，
// 靠选择器特异性去斗很脆，已经踩过三次），样式表只留布局与尾巴。
//
// 依赖由 wallpaper.js 显式传入（不反过来认识渲染器内部状态）：
//   styleEl(id, css)   建/更新一个 <style>
//   chipStyleId        那个 style 的 id
//   getCfg()           取当前配置（可能还没加载完，返回 null）
export function createChips(ctx) {
  const { styleEl, chipStyleId, getCfg } = ctx

  // 只留布局相关：会话统计 z0、token 胶囊 z1（保证尾巴垫在 token 文字下面）+ 尾巴本身
  function ensureChipStyle() {
    styleEl(chipStyleId,
      '[class*="_dock"] button[data-dsh-wp-dock="stats"]{position:relative;z-index:0}' +
      '[class*="_dock"] button[data-dsh-wp-dock="usage"]{position:relative;z-index:1}' +
      '[class*="_dock"] button[data-dsh-wp-dock="stats"][data-dsh-wp-tail="on"]::after{' +
      'content:"";position:absolute;left:100%;top:0;height:100%;' +
      'width:var(--dsh-wp-token-tail,90px);' +
      'background-color:#fff;border-radius:0 999px 999px 0;pointer-events:none}')
  }

  // dock 角色：优先按结构认（_pill 依次是 会话统计 / Token 用量；别的带 % 的是上下文占用），
  // 结构认不出来（DSH 改版/英文界面）再退回文字匹配。
  function markDockChips() {
    try {
      const d = document.querySelector('[class*="_dock"]')
      if (!d) return
      const btns = d.querySelectorAll('button')
      const pills = []
      let ctxBtn = null
      for (let i = 0; i < btns.length; i++) {
        const b = btns[i]
        if (String(b.className || '').indexOf('_pill') >= 0) pills.push(b)
        else if (!ctxBtn && String(b.textContent || '').indexOf('%') >= 0) ctxBtn = b
      }
      let stats = pills[0] || null
      let usage = pills[1] || null
      if (!stats || !usage) {
        for (let k = 0; k < btns.length; k++) {
          const t = String(btns[k].textContent || '')
          if (!stats && /\d+\s*轮|\bturns?\b/i.test(t)) stats = btns[k]
          else if (!usage && /tok/i.test(t)) usage = btns[k]
        }
      }
      for (let j = 0; j < btns.length; j++) {
        const el = btns[j]
        const role = el === stats ? 'stats' : el === usage ? 'usage' : el === ctxBtn ? 'ctx' : 'other'
        if (el.getAttribute('data-dsh-wp-dock') !== role) el.setAttribute('data-dsh-wp-dock', role)
      }
      // 白底尾巴只在"统计胶囊和 token 胶囊同一行"时挂（窗口变窄换行就不挂）
      if (stats && usage) {
        const ra = stats.getBoundingClientRect()
        const rb = usage.getBoundingClientRect()
        const sameRow = Math.abs(ra.top - rb.top) < 6 && rb.left > ra.right - 6
        if (sameRow) stats.setAttribute('data-dsh-wp-tail', 'on')
        else stats.removeAttribute('data-dsh-wp-tail')
      } else if (stats) {
        stats.removeAttribute('data-dsh-wp-tail')
      }
    } catch (e) {}
  }

  const CHIP_PROPS = ['background-color', 'border-radius', 'color', 'box-shadow']

  function paintChipInline(el, radius) {
    if (!el) return
    try {
      el.style.setProperty('background-color', '#fff', 'important')
      el.style.setProperty('border-radius', radius, 'important')
      el.style.setProperty('box-shadow', 'inset 0 0 0 1px rgba(15,17,21,.10)', 'important')
      el.style.setProperty('color', '#0f1115', 'important')
      const kids = el.querySelectorAll('span,svg')
      for (let i = 0; i < kids.length; i++) {
        kids[i].style.setProperty('color', '#0f1115', 'important')
        if (String(kids[i].tagName || '').toLowerCase() === 'svg') kids[i].style.setProperty('fill', 'currentColor', 'important')
      }
    } catch (e) {}
  }

  function clearChipInline(el) {
    if (!el) return
    try {
      for (let i = 0; i < CHIP_PROPS.length; i++) el.style.removeProperty(CHIP_PROPS[i])
      const kids = el.querySelectorAll('span,svg')
      for (let j = 0; j < kids.length; j++) {
        kids[j].style.removeProperty('color')
        kids[j].style.removeProperty('fill')
      }
    } catch (e) {}
  }

  function applyChipInline() {
    try {
      const cfg = getCfg()
      const on = !cfg || cfg.chipBg !== false
      const targets = [
        [document.querySelector('[data-dsh-wp-dock="stats"]'), '999px'],
        [document.querySelector('[data-dsh-wp-dock="ctx"]'), '999px'],
        [document.querySelector('[class*="_actions"] [class*="_endInfo"]'), '8px'],
        [document.querySelector('[class*="_actions"] [class*="_timeEnd"]'), '8px'],
        [document.querySelector('[class*="_actions"] [class*="_timeStart"]'), '8px'],
      ]
      for (let i = 0; i < targets.length; i++) {
        if (on) paintChipInline(targets[i][0], targets[i][1])
        else clearChipInline(targets[i][0])
      }
    } catch (e) {}
  }

  function applyChipBg() {
    const cfg = getCfg()
    const on = !cfg || cfg.chipBg !== false
    const st = document.getElementById(chipStyleId)
    if (!on) {
      if (st && st.parentNode) st.parentNode.removeChild(st)
      return
    }
    ensureChipStyle()
    markDockChips()
    applyChipInline()
  }

  return { ensureChipStyle, markDockChips, applyChipInline, applyChipBg }
}
