// 顶部「任务 / 频道」标签按钮透明：不写死客户端的哈希类名（升级就失效），
// 而是按可见文字找这两个按钮，把它们及其 1~3 层祖先的底色/背景图清掉。
// 只处理侧栏（sidebarCol）里的标签，避免误伤正文里恰好叫"任务/频道"的文字。
// 每次补扫重新应用，客户端重渲染后也能恢复。
export function createTopTabs() {
  function clearEl(n) {
    try {
      // 只在真的不透明/有阴影时才写样式：2.5 秒补扫反复写同样的值是多余的 style 失效，
      // 会和 hover/切标签的绘制抢帧（表现就是“有点卡”）。
      var cs = getComputedStyle(n)
      var bg = cs.backgroundColor
      var img = cs.backgroundImage
      var shadow = cs.boxShadow
      var needBg = bg !== 'rgba(0, 0, 0, 0)' || img !== 'none'
      var needShadow = shadow !== 'none' && /indicator/i.test(String(n.className || ''))
      if (needBg) {
        n.style.setProperty('background-color', 'transparent', 'important')
        n.style.setProperty('background-image', 'none', 'important')
        n.style.setProperty('backdrop-filter', 'none', 'important')
      }
      if (needShadow) n.style.setProperty('box-shadow', 'none', 'important')
      if (!n.hasAttribute('data-dsh-wp-tab')) n.setAttribute('data-dsh-wp-tab', '1')
    } catch (e) {}
  }

  function apply() {
    try {
      var root = document.getElementById('root') || document.body
      if (!root) return 0
      var scope = root.querySelector('[class*="sidebarCol"]') || root
      var spans = scope.querySelectorAll('span')
      var done = 0
      for (var i = 0; i < spans.length; i++) {
        var el = spans[i]
        var t = String(el.textContent || '').trim()
        if (t !== '任务' && t !== '频道') continue
        if (el.children.length > 0) continue
        var box = el.getBoundingClientRect()
        if (box.width < 4 || box.height < 4) continue
        var anchor = null
        try { anchor = el.closest('[class*="sidebarCol"]') } catch (e) { anchor = null }
        if (!anchor) continue
        var n = el.parentElement
        for (var d = 0; d < 4 && n && n !== anchor && n !== document.body; d++) {
          var r = n.getBoundingClientRect()
          if (r.width > 360 || r.height > 80) break
          clearEl(n)
          // 分段控件里的白色“滑块/指示器”是容器的子元素（不是祖先），单独清掉
          try {
            var kids = n.querySelectorAll('*')
            for (var k = 0; k < kids.length; k++) {
              var kid = kids[k]
              var kcs = getComputedStyle(kid)
              var kr = kid.getBoundingClientRect()
              if (kr.width > 360 || kr.height > 60) continue
              var isIndicator = /indicator/i.test(String(kid.className))
              var opaque = kcs.backgroundColor !== 'rgba(0, 0, 0, 0)' || kcs.backgroundImage !== 'none'
              if (isIndicator || (kcs.position === 'absolute' && opaque)) clearEl(kid)
            }
          } catch (e) {}
          n = n.parentElement
        }
        done++
      }
      return done
    } catch (e) {
      return 0
    }
  }
  return { apply }
}
