// 窗控按钮"自动反相"：每 4 秒采样主区画面右上角区域的平均色，决定那一小块底色和图标颜色。
// （采样间隔在 wallpaper.js 的定时器里；省电档 4 秒）
// 依赖由 wallpaper.js 传入：getCfg() / zoneList() / getMainEl() / getSingleVideoEl() / base / log()
export function createCaption(ctx) {
  const { getCfg, zoneList, getMainEl, getSingleVideoEl, base, log } = ctx
  let captionSample = null
  let capCanvas = null
  let capDark
  let capErr = null

  // 右上角三个窗控按钮那块底色：主进程读页面上探针 span 的这两个 CSS 变量
  function captionSymbol(hex) {
    var m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || ''))
    if (!m) return '#f9fafb'
    var r = parseInt(m[1], 16)
    var g = parseInt(m[2], 16)
    var b = parseInt(m[3], 16)
    return 0.299 * r + 0.587 * g + 0.114 * b > 140 ? '#0f1115' : '#f9fafb'
  }

  function rgbHex(r, g, b) {
    var h = function (n) { var t = Math.max(0, Math.min(255, Math.round(n))).toString(16); return t.length < 2 ? '0' + t : t }
    return '#' + h(r) + h(g) + h(b)
  }
  // 右上角窗控采样用的解码器：只保留一个 <img>，换文件时改 src。
  // （以前每个文件 new 一个 Image 永久缓存，500 张的池轮一圈 = 500 张已解码图常驻，内存会一直在涨）
  var capImg = null
  var capImgFile = ''
  function getCapImage(file) {
    if (!file) return null
    if (capImgFile !== file) {
      if (!capImg) {
        capImg = new Image()
        capImg.onload = function () { try { sampleCaptionNow() } catch (e) {} }
      }
      capImgFile = file
      capImg.src = base + '/wallpaper/image?src=' + encodeURIComponent(file)
      return null
    }
    return capImg && capImg.complete && capImg.naturalWidth ? capImg : null
  }
  // 每 4 秒采样一次（由 wallpaper.js 驱动）：取"主区（聊天窗口区）"画面右上角 34%x10% 区域的平均色，
  // 亮度带 12% 滞回，只有结果变了才改样式（避免视频画面让图标闪来闪去）。
  function sampleCaptionNow() {
    try {
      var cfg = getCfg()
      if (!cfg || !cfg.enabled) return
      if (cfg.captionEnabled === false) return
      if (cfg.captionMode === 'color') return
      var layout = cfg.layout || 'single'
      var src = null
      if (layout === 'single') {
        // 单分区：视频在全局 #dsh-wallpaper-video 里，图片用全局 current。
        // （以前只找"最后一格"的 video，单分区永远找不到 → 采样一直空跑，自动反相是死的）
        if (cfg.activeKind === 'video' && cfg.videoCurrent) {
          var gv = typeof getSingleVideoEl === 'function' ? getSingleVideoEl() : null
          src = gv && gv.videoWidth ? gv : null
        } else if (cfg.current) {
          var simg = getCapImage(cfg.current)
          if (simg && simg.complete && simg.naturalWidth) src = simg
        }
      } else {
        var zones = zoneList()
        var main = zones[zones.length - 1]
        if (!main) return
        if (main.kind === 'video') {
          var box = typeof getMainEl === 'function' ? getMainEl() : null
          src = box ? box.querySelector('video') : null
          if (src && !src.videoWidth) src = null
        } else if (main.imageCurrent) {
          var img = getCapImage(main.imageCurrent)
          if (img && img.complete && img.naturalWidth) src = img
        }
      }
      if (!src) return
      var nw = src.videoWidth || src.naturalWidth
      var nh = src.videoHeight || src.naturalHeight
      if (!nw || !nh) return
      var cv = capCanvas || (capCanvas = document.createElement('canvas'))
      cv.width = 64
      cv.height = 20
      var ctx = cv.getContext('2d')
      var sw = Math.max(1, Math.round(nw * 0.34))
      var sh = Math.max(1, Math.round(nh * 0.10))
      ctx.clearRect(0, 0, cv.width, cv.height)
      ctx.drawImage(src, nw - sw, 0, sw, sh, 0, 0, cv.width, cv.height)
      var data = ctx.getImageData(0, 0, cv.width, cv.height).data
      var r = 0
      var g = 0
      var bl = 0
      var n = 0
      for (var i = 0; i < data.length; i += 4) { r += data[i]; g += data[i + 1]; bl += data[i + 2]; n++ }
      if (!n) return
      r = Math.round(r / n)
      g = Math.round(g / n)
      bl = Math.round(bl / n)
      var lum = (0.299 * r + 0.587 * g + 0.114 * bl) / 255
      var dark = capDark
      if (dark === undefined) dark = lum < 0.5
      else if (dark && lum > 0.56) dark = false
      else if (!dark && lum < 0.44) dark = true
      capDark = dark
      var hex = rgbHex(r, g, bl)
      var prev = captionSample
      captionSample = { hex: hex, dark: dark, lum: lum }
      if (!prev || prev.hex !== hex || prev.dark !== dark) applyCaption()
    } catch (e) {
      var msg = String((e && e.message) || e)
      if (capErr !== msg) { capErr = msg; try { log('caption sample failed: ' + msg, 'caption') } catch (e2) {} }
    }
  }
  function applyCaption(overrideColor) {
    var id = 'dsh-wallpaper-caption'
    var st = document.getElementById(id)
    var cfg = getCfg() || {}
    var on = overrideColor ? true : cfg.captionEnabled !== false
    if (!on) {
      if (st && st.parentNode) st.parentNode.removeChild(st)
      return
    }
    // 窗控底色：自动模式下透明（让壁纸/视频直接透出来），图标颜色仍按取样自动反相；
    // 手动色模式保留用户选的颜色（那是他明确要求的底色）。
    var fill
    var sampleHex = (captionSample && captionSample.hex) || '#f3f4f6'
    if (overrideColor) fill = overrideColor
    else if (cfg.captionMode === 'color') fill = cfg.captionColor || '#1b1b1c'
    else fill = 'transparent'
    var symbolHex = overrideColor ? overrideColor : cfg.captionMode === 'color' ? (cfg.captionColor || '#1b1b1c') : sampleHex
    if (!st) {
      st = document.createElement('style')
      st.id = id
      ;(document.head || document.documentElement).appendChild(st)
    }
    st.textContent =
      'span[style*="--dsw-specific-sidebar-fill"]{--dsw-specific-sidebar-fill:' +
      fill +
      ' !important;--dsw-alias-label-primary:' +
      captionSymbol(symbolHex) +
      ' !important}'
  }


  function getSample() { return captionSample }
  function getErr() { return capErr }
  return { applyCaption, sampleCaptionNow, getSample, getErr }
}
