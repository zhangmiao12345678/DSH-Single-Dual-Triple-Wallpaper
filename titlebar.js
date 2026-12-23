// 顶部 40px 标题栏：把每个分区的壁纸/视频**真实地往上延伸**covering 那个透明条。
// 不是"取 10px 放大"，而是和下面同一块画面：
//   - 图片：条里放一个 height = 分区高 + 40 的盒子（顶部裁掉 40），
//           背景图用与分区完全相同的 cover/contain/stretch 规则 → 与下面严丝合缝；
//   - 视频：把该分区现有的 <video> 改成 fixed，覆盖 y=0 到分区底部（单解码，不复制视频），
//           取景高度变 40px 带来的轻微放大由调用方接受。
// 单分区（zones < 2）不用这套，整条清空。
//
// 依赖由 wallpaper.js 传入：zoneImageUrl。zones 由调用方算好几何：
//   { kind, file, fit, videoEl, rect:{ left, top, width, height } }
export function createTitlebar(ctx) {
  const { zoneImageUrl } = ctx

  function clearChildren(el) {
    try { el.replaceChildren() } catch (e) { while (el.firstChild) el.removeChild(el.firstChild) }
  }

  function fitToCss(fit) {
    return fit === 'cover' ? 'cover'
      : fit === 'contain' ? 'contain'
        : fit === 'stretch' ? '100% 100%'
          : 'auto'
  }

  function resetVideo(el) {
    if (!el) return
    try {
      el.style.removeProperty('position')
      el.style.removeProperty('left')
      el.style.removeProperty('top')
      el.style.removeProperty('width')
      el.style.removeProperty('height')
      el.style.removeProperty('z-index')
      el.style.removeProperty('object-fit')
      el.style.removeProperty('pointer-events')
      el.removeAttribute('data-wp-title-video')
    } catch (e) {}
  }

  function paintTitlebar(tb, zones) {
    if (!tb) return
    clearChildren(tb)
    // 单分区不用这套：整页图层已经覆盖到窗口顶
    if (!zones || zones.length < 2) {
      try { tb.removeAttribute('data-wp-titlepic') } catch (e) {}
      return
    }
    var tags = []
    for (var i = 0; i < zones.length; i++) {
      var z = zones[i] || {}
      var rect = z.rect
      if (!rect || !(rect.width > 0) || !(rect.height > 0)) continue
      var fullH = Math.max(1, Math.round(rect.top + rect.height))
      if (z.kind === 'video' && z.videoEl) {
        var v = z.videoEl
        if (z.topEdge) {
          // 贴着窗口顶的分区：同一个 video 改成 fixed，覆盖"顶部 + 分区"（不复制解码器）
          v.style.setProperty('position', 'fixed', 'important')
          v.style.setProperty('left', Math.round(rect.left) + 'px', 'important')
          v.style.setProperty('right', 'auto', 'important')
          v.style.setProperty('top', '0px', 'important')
          v.style.setProperty('bottom', 'auto', 'important')
          v.style.setProperty('width', Math.round(rect.width) + 'px', 'important')
          v.style.setProperty('height', fullH + 'px', 'important')
          v.style.setProperty('z-index', '-1', 'important')
          v.setAttribute('data-wp-title-video', String(i))
          tags.push('V' + i)
        } else {
          // 叠在中间/底部的分区（三分区的工作区）：完全保持原样，不参与加高
          v.style.setProperty('position', 'absolute', 'important')
          v.style.setProperty('left', '0px', 'important')
          v.style.setProperty('right', '0px', 'important')
          v.style.setProperty('top', '0px', 'important')
          v.style.setProperty('bottom', '0px', 'important')
          v.style.setProperty('width', 'auto', 'important')
          v.style.setProperty('height', 'auto', 'important')
          v.style.setProperty('z-index', '0', 'important')
          v.removeAttribute('data-wp-title-video')
        }
        v.style.setProperty('pointer-events', 'none', 'important')
        v.style.setProperty('object-fit', z.fit === 'stretch' ? 'fill' : 'cover', 'important')
        v.style.setProperty('object-position', 'center center', 'important')
        continue
      }
      if (!z.file) continue
      // 图片：只有贴着窗口顶的分区才往标题栏续接；叠在下面的分区只在自己格子内加高
      if (!z.topEdge) continue
      // 图片：条内放一个和分区同宽、高 = 分区高 + 40 的盒子，只露出顶部 40
      var el = document.createElement('div')
      el.className = 'wp-title-cover'
      el.style.cssText =
        'position:absolute;top:0;overflow:hidden;background-repeat:' + (z.fit === 'tile' ? 'repeat' : 'no-repeat') + ';' +
        'background-position:' + (z.fit === 'tile' ? '0 0' : 'center center') + ';' +
        'background-size:' + fitToCss(z.fit) + ';' +
        'left:' + Math.round(rect.left) + 'px;width:' + Math.round(rect.width) + 'px;height:' + fullH + 'px'
      try {
        el.style.setProperty('background-image', zoneImageUrl(z.file), 'important')
      } catch (e) {
        el.style.backgroundImage = zoneImageUrl(z.file)
      }
      tb.appendChild(el)
      tags.push('C' + i)
    }
    try { tb.setAttribute('data-wp-titlepic', tags.join(',')) } catch (e) {}
  }

  return { paintTitlebar }
}
