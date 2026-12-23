// DSH 壁纸渲染器（注入到 DSH 页面里跑，不在设置中心 iframe 里）
// 职责：读配置 → 在 body 最底层铺背景层 → 把界面上"大面积不透明底色"改成半透明。
// 约定：只动颜色，不动布局；关掉必须完全还原（所有改动都记在 data-dsh-wp-* 属性里）。
;(function () {
  'use strict'

  var BASE = '/settings-hub/api'
  var API = BASE + '/modules/wallpaper'
  var ROOT_ID = 'dsh-wallpaper-layer'
  var MASK_ID = 'dsh-wallpaper-mask'
  var VIDEO_ID = 'dsh-wallpaper-video'
  var STYLE_ID = 'dsh-wallpaper-style'
  var TRANSPARENT_STYLE_ID = 'dsh-wallpaper-transparent-style'
  var ZONE_STYLE_ID = 'dsh-wallpaper-zone-style'
  var CHIP_STYLE_ID = 'dsh-wallpaper-chip-style'
  var TEXTBG_ID = 'dsh-wallpaper-textbg'
  var EDGE_V_ID = 'dsh-wallpaper-fade-v'
  var PAGE_ATTR = 'data-dsh-wp-page'
  var BG_ATTR = 'data-dsh-wp-bg'
  var BDF_ATTR = 'data-dsh-wp-bdf'
  // 每个脚本实例一个令牌：自更新后旧实例的定时器必须闭嘴，否则两套逻辑互相抢画面（就是闪烁）
  var TOKEN = 'wp-' + Date.now() + '-' + Math.random().toString(36).slice(2)

  // 渲染器自身的未捕获错误也记一份到 Host（以前新版本脚本在页面里炸掉是完全静默的，
  // 只能靠"探针版本号不涨"猜，吃过两次亏）。
  try {
    window.addEventListener('error', function (ev) {
      try {
        var msg = ev && (ev.message || (ev.error && ev.error.message))
        var stack = ev && ev.error && ev.error.stack
        fetch(BASE + '/wallpaper/log', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ msg: String(msg || 'renderer error'), stack: String(stack || '').slice(0, 1200), where: 'renderer:window' }),
        }).catch(function () {})
      } catch (e) {}
    })
  } catch (e) {}
  var BGIMG_ATTR = 'data-dsh-wp-bgimg'
  var VERSION = 275

  // 部件模块（ESM）。核心逻辑还在本文件，能独立的部分逐步搬到 renderer/ 下；
  // 脚本本身仍是 classic（引导脚本只认 classic），用动态 import 按 VERSION 加载。
  var PARTS = {}
  ;(function loadParts() {
    var logFail = function (msg, stack) {
      try {
        fetch(BASE + '/wallpaper/log', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ msg: String(msg).slice(0, 600), stack: String(stack || '').slice(0, 800), where: 'renderer:parts' }),
        }).catch(function () {})
      } catch (e) {}
    }
    try {
      Promise.all([
        import('/settings-hub/renderer/chips.js?v=' + VERSION),
        import('/settings-hub/renderer/caption.js?v=' + VERSION),
        import('/settings-hub/renderer/titlebar.js?v=' + VERSION),
        import('/settings-hub/renderer/textbg.js?v=' + VERSION),
        import('/settings-hub/renderer/hover.js?v=' + VERSION),
        import('/settings-hub/renderer/topTabs.js?v=' + VERSION),
      ]).then(function (mods) {
        var chipsMod = mods[0]
        var captionMod = mods[1]
        var titleMod = mods[2]
        var textbgMod = mods[3]
        var hoverMod = mods[4]
        var topTabsMod = mods[5]
        try {
          PARTS.chips = chipsMod.createChips({
            styleEl: styleEl,
            chipStyleId: CHIP_STYLE_ID,
            getCfg: function () { return state.cfg },
          })
          PARTS.caption = captionMod.createCaption({
            getCfg: function () { return state.cfg },
            zoneList: zoneList,
            getMainEl: function () { return zoneLayerEl('main') },
            getSingleVideoEl: function () { return document.getElementById(VIDEO_ID) },
            base: BASE,
            log: wpLog,
          })
          PARTS.titlebar = titleMod.createTitlebar({ zoneImageUrl: zoneImageUrl })
          PARTS.textbg = textbgMod.createTextBg({
            getCfg: function () { return state.cfg },
            textBgId: TEXTBG_ID,
          })
          PARTS.topTabs = topTabsMod.createTopTabs({})
          PARTS.hover = hoverMod.createHover({
            getCfg: function () { return state.cfg },
            hoverId: 'dsh-wallpaper-hover',
            ensureTransparentStyle: ensureTransparentStyle,
          })
          try { applyChipBg() } catch (e) {}
          try { applyHover() } catch (e) {}
          try { applyTextBg() } catch (e) {}
          try { applyCaption() } catch (e) {}
          try { applyTopTabs() } catch (e) {}
          try { sampleCaptionNow() } catch (e) {}
          try { paintZones() } catch (e) {}
          try { reportState('parts-loaded') } catch (e) {}
        } catch (e) { logFail('parts init failed: ' + String((e && e.message) || e), e && e.stack) }
      }).catch(function (e) { logFail('parts import failed: ' + String((e && e.message) || e)) })
    } catch (e) {}
  })()

  // 默认值的唯一来源：/settings-hub/wallpaper-defaults.json（Host 静态托管，改它不用重启）
  // 这里先放空对象，reload() 会先把它填满再 normalize；填不上就报错并停止绘制，不猜。
  var DEFAULTS = {}


  var FITS = { cover: 1, contain: 1, stretch: 1, auto: 1, tile: 1 }
  var TRANSITIONS = { none: 1, fade: 1, slide: 1, zoom: 1 }
  var DURATION = 1200 // 过渡时长默认值；实际用配置里的 transitionMs

  var state = {
    cfg: null,
    index: 0,
    list: [],
    rotTimer: 0,
    switching: false,
    vidTimer: 0,
    vidIndex: 0,
    showing: 'a',
    busy: false,
    observer: null,
    debounce: 0,
  }

  // 已经挂了就不重复挂；版本变了先把旧的清掉
  if (window.__dshWallpaper && window.__dshWallpaper.version === VERSION) return
  window.__dshWallpaperToken = TOKEN
  if (window.__dshWallpaper) {
    try { window.__dshWallpaper.off() } catch (e) {}
  }

  function fetchConfig() {
    return fetch(API + '/config', { cache: 'no-store' }).then(function (r) { return r.json() }).catch(function () { return {} })
  }

  function stale() {
    return window.__dshWallpaperToken !== TOKEN
  }

  function normalize(raw) {
    var cfg = {}
    for (var key in DEFAULTS) cfg[key] = DEFAULTS[key]
    if (raw && typeof raw === 'object') {
      for (var k in DEFAULTS) if (raw[k] !== undefined && raw[k] !== null) cfg[k] = raw[k]
    }
    cfg.enabled = cfg.enabled === true
    cfg.rotateSec = Math.max(0, Math.floor(Number(cfg.rotateSec) || 0))
    cfg.uiAlpha = Math.min(1, Math.max(0, Number(cfg.uiAlpha)))
    if (!isFinite(cfg.uiAlpha)) cfg.uiAlpha = DEFAULTS.uiAlpha
    cfg.maskAlpha = Math.min(1, Math.max(0, Number(cfg.maskAlpha) || 0))
    cfg.blur = Math.min(40, Math.max(0, Number(cfg.blur) || 0))
    // 分区柔边：两套独立参数，互不共享。
    //   fadeV* = 竖缝（双/三分区共用那条竖线，聊天区左沿）；fadeH* = 横缝（只在三分区，工作区上沿）
    // 宽度 0 = 关；单分区一律不画。
    var clampW = function (v) { return Math.min(80, Math.max(0, Math.floor(Number(v) || 0))) }
    var hexC = function (v) { return /^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v) : '#ffffff' }
    var clampA = function (v) { var a = Number(v); return isFinite(a) ? Math.min(1, Math.max(0, a)) : 0.45 }
    cfg.fadeV = clampW(cfg.fadeV)
    cfg.fadeH = clampW(cfg.fadeH)
    cfg.fadeVColor = hexC(cfg.fadeVColor)
    cfg.fadeHColor = hexC(cfg.fadeHColor)
    cfg.fadeVAlpha = clampA(cfg.fadeVAlpha)
    cfg.fadeHAlpha = clampA(cfg.fadeHAlpha)
    // 一次性迁移：老配置只有一套 edgeFade*，摊到两套上；之后两套各管各的，不再读老键
    if (raw && raw.edgeFade !== undefined && raw.fadeV === undefined && raw.fadeH === undefined) {
      cfg.fadeV = clampW(raw.edgeFade)
      cfg.fadeH = clampW(raw.edgeFade)
      cfg.fadeVColor = hexC(raw.edgeFadeColor)
      cfg.fadeHColor = hexC(raw.edgeFadeColor)
      cfg.fadeVAlpha = clampA(raw.edgeFadeAlpha)
      cfg.fadeHAlpha = clampA(raw.edgeFadeAlpha)
    }
    cfg.fit = FITS[cfg.fit] ? cfg.fit : 'cover'
    cfg.transition = TRANSITIONS[cfg.transition] ? cfg.transition : 'fade'
    cfg.transitionMs = Math.min(4000, Math.max(100, Math.floor(Number(cfg.transitionMs) || DURATION)))
    cfg.activeKind = cfg.activeKind === 'video' ? 'video' : 'image'
    cfg.mobileEnabled = cfg.mobileEnabled === true
    cfg.layout = cfg.layout === 'dual' || cfg.layout === 'triple' ? cfg.layout : 'single'
    cfg.layoutZones = cfg.layoutZones && typeof cfg.layoutZones === 'object' ? cfg.layoutZones : null
    // 共享内置库根目录（Host 在 GET config 里给），不放进 DEFAULTS 也得保住
    cfg.builtinRoot = raw && typeof raw.builtinRoot === 'string' ? raw.builtinRoot : ''
    // 视频格不留底：多分区里视频只支持 铺满裁切 / 拉伸铺满；contain/原尺寸/平铺都会露出原生底色
    try {
      if (cfg.layoutZones) {
        Object.keys(cfg.layoutZones).forEach(function (k) {
          var arr = cfg.layoutZones[k]
          if (!Array.isArray(arr)) return
          for (var zi = 0; zi < arr.length; zi++) {
            var zz = arr[zi]
            if (!zz || zz.kind !== 'video') continue
            if (zz.fit && zz.fit !== 'stretch') zz.fit = 'cover'
          }
        })
      }
    } catch (e) {}
    // legacy：老配置的 zones 镜像，只在 layoutZones 缺失时做一次迁移兜底，运行期不再写它
    cfg.zones = Array.isArray(cfg.zones) ? cfg.zones.slice(0, 3) : []
    cfg.chipBg = cfg.chipBg !== false
    cfg.captionEnabled = cfg.captionEnabled !== false
    cfg.captionColor = /^#[0-9a-fA-F]{6}$/.test(String(cfg.captionColor || '')) ? String(cfg.captionColor) : '#1b1b1c'
    cfg.captionMode = cfg.captionMode === 'color' ? 'color' : 'auto'
    cfg.videoCurrent = typeof cfg.videoCurrent === 'string' ? cfg.videoCurrent : ''
    cfg.videoRotateSec = Math.max(0, Math.floor(Number(cfg.videoRotateSec) || 0))
    cfg.videoRotateMode = cfg.videoRotateMode === 'time' || cfg.videoRotateMode === 'ended' ? cfg.videoRotateMode : (cfg.videoRotateSec > 0 ? 'time' : 'off')
    cfg.videoSound = cfg.videoSound === true
    cfg.list = Array.isArray(cfg.list) ? cfg.list.filter(function (p) { return typeof p === 'string' && p.trim() }) : []
    cfg.pools = raw && typeof raw.pools === 'object' ? raw.pools : null
    var tb = raw && raw.textBg && typeof raw.textBg === 'object' ? raw.textBg : {}
    cfg.textBg = {
      enabled: tb.enabled === true,
      color: /^#[0-9a-f]{6}$/i.test(String(tb.color || '')) ? tb.color : DEFAULTS.textBg.color,
      alpha: Math.min(1, Math.max(0, isFinite(Number(tb.alpha)) ? Number(tb.alpha) : DEFAULTS.textBg.alpha)),
      textColor: /^#[0-9a-f]{6}$/i.test(String(tb.textColor || '')) ? tb.textColor : '',
    }
    if (typeof cfg.current !== 'string') cfg.current = ''
    return cfg
  }

  // 文字底色已拆到 renderer/textbg.js（见 PARTS.textbg）
  function applyTextBg(override) {
    if (PARTS.textbg) PARTS.textbg.applyTextBg(override)
  }

  function imageUrl(file) {
    return BASE + '/wallpaper/image?src=' + encodeURIComponent(file)
  }

  // ---------- 样式：一个部件一个 style 元素，互不覆盖 ----------
  // 纪律：不许再写"一条大规则管全站"的样式；改一个部件不许碰另一个部件的 id。
  function styleEl(id, css) {
    var old = document.getElementById(id)
    if (old) {
      if (old.textContent !== css) old.textContent = css
      return old
    }
    var st = document.createElement('style')
    st.id = id
    st.textContent = css
    ;(document.head || document.documentElement).appendChild(st)
    return st
  }

  // 部件：单分区图层 + 遮罩 + 单分区视频（只服务 single 模式）
  function ensureBaseStyle() {
    styleEl(STYLE_ID,
      'html,body{background-color:transparent !important;background-image:none !important}' +
      '#' + ROOT_ID + ',#' + MASK_ID + '{position:fixed;inset:0;pointer-events:none;z-index:-1}' +
      '#' + ROOT_ID + '{overflow:hidden;transform:translateZ(0)}' +
      '#' + ROOT_ID + ' .dsh-wp-img{position:absolute;inset:0;opacity:0;will-change:opacity,transform}' +
      '#' + ROOT_ID + ' .dsh-wp-img.on{opacity:1}' +
      '#' + MASK_ID + '{background-color:rgba(255,255,255,.1)}' +
      '#' + VIDEO_ID + '{position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:-1;object-fit:cover;display:none;background:transparent}' +
      '#' + VIDEO_ID + '.on{display:block}')
  }

  // 部件：透明化的"强杀"规则（白条是伪元素/背景画的，内联改不到，只能上 CSS）。
  // 注意：这里必须保持低 specificity（(0,1,0)）！
  //   - 自绘图层的图是用**内联 important** 画的，本来就压过这条规则，不需要 :not(#id) 保护；
  //   - 而给这条规则加 :not(#dsh-zone-sidebar) 会把 specificity 抬到 (2,1,0)，
  //     反而压掉侧栏的 :hover 高亮（2026-11-23 的 bug：工作区悬停没高亮）。
  function ensureTransparentStyle() {
    styleEl(TRANSPARENT_STYLE_ID,
      '[data-dsh-wp-bg]::before,[data-dsh-wp-bg]::after{background:none !important;background-color:transparent !important}' +
      '[class*="sidebarCol"] *{background-color:transparent !important;background-image:none !important}' +
      '[class*="settingsArea"]::before,[class*="settingsArea"]::after,' +
      '[class*="footArea"]::before,[class*="footArea"]::after,' +
      '[class*="triggerRow"]::before,[class*="triggerRow"]::after{' +
      'background:none !important;background-image:none !important;background-color:transparent !important}' +
      '[class*="composerSeat"]::before,[class*="composerSeat"]::after,' +
      '[class*="composerStack"]::before,[class*="composerStack"]::after,' +
      '[class*="composerSeat"],[class*="composerStack"]{background-image:none !important}')
  }

  // 小字块（dock 胶囊 / 上下文占用 / 回复末尾用量时间）已拆到 renderer/chips.js。
  // 这里只转发：模块没加载完时是空操作，加载完会重刷一遍。
  function applyTopTabs() {
    if (PARTS.topTabs) PARTS.topTabs.apply()
  }

  function applyChipBg() {
    if (PARTS.chips) PARTS.chips.applyChipBg()
  }
  function markDockChips() {
    if (PARTS.chips) PARTS.chips.markDockChips()
  }
  function applyChipInline() {
    if (PARTS.chips) PARTS.chips.applyChipInline()
  }

  // 部件：分区图层（双/三分区）自己的样式
  function ensureZoneStyle() {
    styleEl(ZONE_STYLE_ID,
      '.dsh-zone-layer{position:absolute;pointer-events:none;overflow:hidden;background:transparent;z-index:-1}' +
      '.dsh-zone-layer[data-dsh-zone-layer="sidebar"],.dsh-zone-layer[data-dsh-zone-layer="main"]{left:0;top:0;right:0;bottom:0}' +
      '.dsh-zone-layer[data-dsh-zone-layer="sidebar"] [data-slot]{display:block;overflow:hidden}' +
      // 每格的两层图（交叉淡入用）：绝对定位铺满，opacity/transform 由 JS 控制
      '.wp-zone-img{position:absolute;inset:0;opacity:0;will-change:opacity,transform}' +
      // 分区柔边：每块盒子自己的一层静态渐变框（四边统一），压在图片/视频之上，不碰 fit
      // 分区柔边：每块盒子自己的一层静态渐变框（只画指定边），压在图片/视频之上。
      // will-change:transform 是为了让它在视频格上单独合成一层——视频是合成层，
      // 不给柔边提层的话，个别情况下会被视频盖住（2026-11-27 排查「工作区上沿看不到」）。
      '.dsh-edge-fade{position:absolute;pointer-events:none;z-index:2;will-change:transform;transform:translateZ(0)}' +
      '.dsh-zone-layer[data-dsh-zone-layer="titlebar"]{position:fixed;left:0;right:0;top:0;height:40px;pointer-events:none;overflow:hidden;background:transparent;z-index:-1}')
  }

  function ensureLayers() {
    var root = document.getElementById(ROOT_ID)
    if (!root) {
      root = document.createElement('div')
      root.id = ROOT_ID
      root.setAttribute('aria-hidden', 'true')
      var a = document.createElement('div')
      a.className = 'dsh-wp-img on'
      a.setAttribute('data-wp', 'a')
      var b = document.createElement('div')
      b.className = 'dsh-wp-img'
      b.setAttribute('data-wp', 'b')
      root.appendChild(a)
      root.appendChild(b)
      document.body.insertBefore(root, document.body.firstChild)
    }
    var mask = document.getElementById(MASK_ID)
    if (!mask) {
      mask = document.createElement('div')
      mask.id = MASK_ID
      mask.setAttribute('aria-hidden', 'true')
      root.parentNode.insertBefore(mask, root.nextSibling)
    }
    return {
      root: root,
      mask: mask,
      a: root.querySelector('[data-wp="a"]'),
      b: root.querySelector('[data-wp="b"]'),
    }
  }

  // ---------- 视频壁纸 ----------
  function createVideoEl(file, url) {
    var el = document.createElement('video')
    el.id = VIDEO_ID
    el.muted = true
    el.setAttribute('muted', '')
    el.loop = true
    el.playsInline = true
    el.setAttribute('playsinline', '')
    el.preload = 'auto'
    el.setAttribute('aria-hidden', 'true')
    el.setAttribute('data-src', file)
    ;['loadedmetadata', 'loadeddata', 'canplay', 'stalled', 'suspend', 'waiting', 'error', 'abort', 'emptied'].forEach(function (ev) {
      el.addEventListener(ev, function () {
        state.vidEvents = state.vidEvents || []
        state.vidEvents.push(ev + '@' + Math.round(el.currentTime * 10) / 10 + '/r' + el.readyState + (el.error ? '/e' + el.error.code : ''))
        if (state.vidEvents.length > 12) state.vidEvents.shift()
      })
    })
    el.addEventListener('canplay', function () {
      if (!state.cfg || !state.cfg.enabled || state.cfg.activeKind !== 'video') return
      if (el.paused) {
        var pr = el.play()
        if (pr && pr.catch) pr.catch(function () {})
      }
    })
    el.addEventListener('error', function () {
      markBad(file)
    })
    // 看门狗：9 秒还拿不到元数据（没报错也可能卡死），同样当坏片跳过
    setTimeout(function () {
      if (document.getElementById(VIDEO_ID) !== el) return
      if (el.readyState < 1) markBad(file)
    }, 9000)
    el.addEventListener('ended', function () {
      if (state.cfg && state.cfg.videoRotateMode === 'ended') nextVideo()
    })
    el.addEventListener('timeupdate', function () {
      if (!state.cfg || state.cfg.videoRotateMode !== 'ended' || state.switching) return
      var d = el.duration
      if (!isFinite(d) || d <= 0) return
      if (el.currentTime >= d - 0.4) nextVideo()
    })
    el.src = url
    document.body.insertBefore(el, document.body.firstChild)
    return el
  }

  // 适配 → object-fit。视频没有"平铺"，tile 回落成 cover。
  // （以前视频的 object-fit 写死 cover，所以设置页的"适配"对视频完全无效）
  function fitToObjectFit(fit) {
    if (fit === 'contain') return 'contain'
    if (fit === 'stretch') return 'fill'
    if (fit === 'auto') return 'none'
    return 'cover'
  }
  function applyVideoFit(v, fit) {
    if (!v) return
    try {
      v.style.setProperty('object-fit', fitToObjectFit(fit), 'important')
      v.style.setProperty('object-position', 'center center', 'important')
    } catch (e) {}
  }

  function videoEl() {
    return document.getElementById(VIDEO_ID)
  }

  function showVideo(file) {
    var cfg = state.cfg
    if (cfg && (cfg.layout === 'dual' || cfg.layout === 'triple')) return
    v.setAttribute('data-wp-zone-index', String(index))
    var url = BASE + '/wallpaper/media?src=' + encodeURIComponent(file)
    var el = videoEl()
    // 换片就重建元素：直接改 src 有时会卡在 readyState=0（不报错也不加载）
    if (!el || el.getAttribute('data-src') !== file) {
      if (el && el.parentNode) el.parentNode.removeChild(el)
      el = createVideoEl(file, url)
    }
    el.muted = cfg.videoSound !== true
    el.loop = cfg.videoRotateMode !== 'ended'
    applyVideoFit(el, cfg.fit)
    el.classList.add('on')
    if (el.paused) {
      var p = el.play()
      if (p && p.catch) p.catch(function () {})
    }
  }
  function hideVideo() {
    var el = document.getElementById(VIDEO_ID)
    if (!el) return
    try { el.pause() } catch (e) {}
    el.classList.remove('on')
  }

  function videoList() {
    return (state.cfg && state.cfg.pools && state.cfg.pools.video && state.cfg.pools.video.list) || []
  }

  function prevVideo() {
    stepVideo(-1)
  }

  // 坏片（取不到/解不了）记下来，轮换时跳过；全坏了就停在原地不再空转
  function markBad(file) {
    if (!file) return
    state.bad = state.bad || {}
    if (state.bad[file]) return
    state.bad[file] = true
    reportState('bad-video')
    var mode = state.cfg && state.cfg.videoRotateMode
    if (mode === 'time' || mode === 'ended') stepVideo(1)
  }

  function stepVideo(dir) {
    var list = videoList()
    if (list.length < 2) return
    if (state.switching) return
    state.bad = state.bad || {}
    var idx = list.indexOf(state.cfg.videoCurrent)
    if (idx < 0) idx = 0
    for (var step = 1; step <= list.length; step++) {
      var ni = (idx + dir * step + list.length * step) % list.length
      var cand = list[ni]
      if (!state.bad[cand]) {
        state.switching = true
        setTimeout(function () { state.switching = false }, 1500)
        state.cfg.videoCurrent = cand
        // 单分区也写回 zone0（唯一数据源），否则下次 reload 会被 zone 同步覆盖回旧视频
        var z0v = singleZone()
        if (z0v) z0v.videoCurrent = cand
        showVideo(cand)
        reportState(dir > 0 ? 'next-video' : 'prev-video')
        return
      }
    }
    reportState('all-videos-bad')
  }

  function nextVideo() {
    stepVideo(1)
  }

  function startVideoRotation() {
    if (state.vidTimer) { clearInterval(state.vidTimer); state.vidTimer = 0 }
    var cfg = state.cfg
    if (!cfg || !cfg.enabled) return
    // 多分区模式只画分区层，绝不能再起全局视频
    if (cfg.layout === 'dual' || cfg.layout === 'triple') return
    if (cfg.activeKind !== 'video') return
    if (cfg.videoRotateMode !== 'time') return
    var list = videoList()
    if (cfg.videoRotateSec < 1 || list.length < 2) return
    state.vidTimer = setInterval(function () {
      if (stale()) return
      nextVideo()
    }, cfg.videoRotateSec * 1000)
  }

  function resumeVideo() {
    var cfg = state.cfg
    if (!cfg || !cfg.enabled || cfg.activeKind !== 'video' || document.hidden) return
    var el = document.getElementById(VIDEO_ID)
    if (el && el.classList.contains('on') && el.paused) {
      var p = el.play()
      if (p && p.catch) p.catch(function () {})
    }
  }

  function bgStyle(el, cfg) {
    el.style.backgroundSize = cfg.fit === 'cover' ? 'cover'
      : cfg.fit === 'contain' ? 'contain'
        : cfg.fit === 'stretch' ? '100% 100%'
          : 'auto'
    el.style.backgroundRepeat = cfg.fit === 'tile' ? 'repeat' : 'no-repeat'
    el.style.backgroundPosition = cfg.fit === 'tile' ? '0 0' : 'center center'
  }

  function setPageTransparent(on) {
    var nodes = [document.documentElement, document.body]
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i]
      if (!el) continue
      if (on) {
        if (!el.hasAttribute(PAGE_ATTR)) el.setAttribute(PAGE_ATTR, el.style.backgroundColor || '')
        el.style.setProperty('background-color', 'transparent', 'important')
        el.style.setProperty('background-image', 'none', 'important')
      } else if (el.hasAttribute(PAGE_ATTR)) {
        var prev = el.getAttribute(PAGE_ATTR)
        el.removeAttribute(PAGE_ATTR)
        if (prev) el.style.setProperty('background-color', prev)
        else el.style.removeProperty('background-color')
        el.style.removeProperty('background-image')
      }
    }
  }

  function patch(el, alpha) {
    if (!el || el.nodeType !== 1) return
    if (el.id === ROOT_ID || el.id === MASK_ID) return
    // 自绘图层一律不碰（分区格子里的 background-image 就是被这里清掉的）
    if (isOurLayer(el)) return
    // 输入框所在的卡片保持原样：它本来就该是不透明的，别动它
    var needTyping = false
    try { needTyping = !!(el.querySelector && el.querySelector('[contenteditable="true"],[contenteditable=""],textarea,[role="textbox"]')) } catch (e) {}
    if (needTyping) {
      var tr = el.getBoundingClientRect()
      // 只有"输入框自己那张卡片"要保白；整块主区域也含输入框，不能因为这点就整块跳过
      if (tr.height > 0 && tr.height < 400) {
        if (el.hasAttribute(BG_ATTR) || el.hasAttribute(BGIMG_ATTR) || el.hasAttribute(BDF_ATTR)) restore(el)
        return
      }
    }
    var a = alpha
    var value = 'rgba(255,255,255,' + a + ')'
    if (el.style.getPropertyValue('background-color') === value && el.hasAttribute(BDF_ATTR)) return
    if (!el.hasAttribute(BG_ATTR)) el.setAttribute(BG_ATTR, el.style.backgroundColor || '')
    el.style.setProperty('background-color', value, 'important')
    // 很多地方的白是渐变/滚动淡出（background-image），只改 color 去不掉，这里一起清掉
    if (!el.hasAttribute(BGIMG_ATTR)) el.setAttribute(BGIMG_ATTR, el.style.backgroundImage || '')
    el.style.setProperty('background-image', 'none', 'important')
    // 只把「被我们改透明的大底色」的毛玻璃关掉；其它面板（系统设置、菜单）保留它们自己的模糊
    if (!el.hasAttribute(BDF_ATTR)) {
      el.setAttribute(BDF_ATTR, (el.style.backdropFilter || el.style.webkitBackdropFilter || ''))
    }
    el.style.setProperty('backdrop-filter', 'none', 'important')
    el.style.setProperty('-webkit-backdrop-filter', 'none', 'important')
  }

  function restore(el) {
    if (!el || el.nodeType !== 1) return
    if (el.hasAttribute(BDF_ATTR)) {
      var prevBdf = el.getAttribute(BDF_ATTR)
      el.removeAttribute(BDF_ATTR)
      if (prevBdf) el.style.setProperty('backdrop-filter', prevBdf)
      else el.style.removeProperty('backdrop-filter')
      el.style.removeProperty('-webkit-backdrop-filter')
    }
    if (el.hasAttribute(BGIMG_ATTR)) {
      var prevImg = el.getAttribute(BGIMG_ATTR)
      el.removeAttribute(BGIMG_ATTR)
      if (prevImg) el.style.setProperty('background-image', prevImg)
      else el.style.removeProperty('background-image')
    }
    if (!el.hasAttribute(BG_ATTR)) return
    var prev = el.getAttribute(BG_ATTR)
    el.removeAttribute(BG_ATTR)
    if (prev) el.style.setProperty('background-color', prev)
    else el.style.removeProperty('background-color')
  }

  function isOpaque(color) {
    if (!color) return false
    if (color === 'transparent') return false
    var m = /^rgba?\(([^)]+)\)$/.exec(color)
    if (!m) return true
    var parts = m[1].split(',')
    if (parts.length < 4) return true
    return parseFloat(parts[3]) > 0.5
  }

  // 聊天界面在不在：DSH 自己的设置页/其他全屏页面没有 chat 的气泡或 markdown 块
  function chatVisible() {
    try {
      return !!document.querySelector('[class*="_markdown_"],[class*="_bubble_"]')
    } catch (e) {
      return true
    }
  }

  // DSH 自己的设置页开着就别透明化——它换掉了对话区，透明化会让它的面板也变半透明
  // 注意：DSH 关掉设置页后 DOM 可能还留着（display:none），所以必须判"看得见"才算开着
  function dshSettingsOpen() {
    try {
      var els = document.querySelectorAll('[class*="_settings_"]')
      for (var i = 0; i < els.length; i++) {
        var el = els[i]
        if (!el.offsetParent) continue
        var r = el.getBoundingClientRect()
        if (r.width > 240 && r.height > 240) return true
      }
      return false
    } catch (e) {
      return false
    }
  }

  function shouldTransparentize() {
    return chatVisible() && !dshSettingsOpen()
  }

  // 我们自己画的图层（壁纸层/分区层/标题栏）永远不参与"透明化"。
  // 否则 syncOpaque 会把分区格子上的 background-image 清成 none（它的 !important 在层叠里后写，
  // 压过 setZoneImage 的内联 important）——表现就是两块侧栏一起变空白、过一会儿才被 2.5 秒补扫画回来。
  function isOurLayer(el) {
    if (!el || typeof el.closest !== 'function') return false
    try {
      return !!el.closest('#' + ROOT_ID + ',#' + MASK_ID + ',#' + VIDEO_ID + ',[data-dsh-zone-layer]')
    } catch (e) {
      return false
    }
  }

  // 大面积不透明底色 → 半透明白。不写死哈希类名，构建变了也能命中。
  function syncOpaque(alpha) {
    var vw = window.innerWidth
    var vh = window.innerHeight
    // 不是聊天界面（比如打开着系统设置页）就一律不透明化，保持原样
    if (!shouldTransparentize()) {
      unpatchAll()
      setPageTransparent(false)
      return
    }
    // 只扫 #root 里面的应用外壳；body 级别的浮层（系统设置、各种 portal）一律不碰，
    // 否则它们的白底会被改成透明，看起来就是"设置页也透明了"。
    var root = document.getElementById('root') || document.body
    if (!root) return
    var budget = 9000
    var visited = 0

    function isOverlay(el, cs) {
      // 弹窗/抽屉一律不动：设置页那种大面板会被误判成"大底色"，改透明就没法看了
      try {
        if (el.matches('[role="dialog"],[role="alertdialog"],[aria-modal="true"]')) return true
        if (el.closest('[role="dialog"],[role="alertdialog"],[aria-modal="true"]')) return true
      } catch (e) {}
      var z = parseInt(cs.zIndex, 10)
      if ((cs.position === 'fixed' || cs.position === 'absolute') && isFinite(z) && z >= 100) return true
      return false
    }

    function visit(node, depth) {
      if (!node || depth > 11 || visited > budget) return
      var children = node.children
      for (var i = 0; i < children.length; i++) {
        var el = children[i]
        if (!el || el.nodeType !== 1) continue
        visited++
        if (el.id === ROOT_ID || el.id === MASK_ID) continue
        if (isOurLayer(el)) continue
        if (/^(SCRIPT|STYLE|LINK|META)$/.test(el.tagName)) continue
        var cs
        try { cs = getComputedStyle(el) } catch (e) { continue }
        if (cs.display === 'none' || cs.visibility === 'hidden') continue
        if (isOverlay(el, cs)) continue
        var r = el.getBoundingClientRect()
        // 屏幕最底部那一条（侧栏账号行、状态条底座）单独算：它们窄，但白得很显眼
        var nearBottom = r.bottom > vh - 120 && r.width >= vw * 0.15 && r.height >= 6
        // 左侧栏整列都算"该透"的区域（侧栏里的小卡片、底部账号行也一起处理）
        var leftCol = r.right <= 360 && r.width >= 60 && r.height >= 20
        var big = r.width >= vw * 0.5 || r.height >= vh * 0.5 || nearBottom || leftCol
        // 渐变/滚动淡出这类"没有颜色、但有背景图"的白底也要算进来
        var hasPaint = isOpaque(cs.backgroundColor) || (cs.backgroundImage && cs.backgroundImage !== 'none')
        if (big && r.width > 8 && hasPaint) patch(el, alpha)
        visit(el, depth + 1)
      }
    }

    visit(root, 0)
    patchComposerChain(alpha)
    patchTopBar(alpha)
    patchBottomBar(alpha)
    patchLeftImages(alpha)
  }

  // 顶部那条（菜单/拖拽区）：按几何找一次并缓存——最高一条、贴着顶边、有底色
  var menuBarEl = null
  function findMenuBar() {
    var all = document.querySelectorAll('div,header,nav,section')
    var cap = Math.min(all.length, 6000)
    var best = null
    var bestW = 0
    for (var i = 0; i < cap; i++) {
      var el = all[i]
      if (el.id && el.id.indexOf('dsh-wallpaper') === 0) continue
      if (isOurLayer(el)) continue
      var r
      try {
        r = el.getBoundingClientRect()
      } catch (e) {
        continue
      }
      if (!r || r.top > 48 || r.height < 14 || r.height > 72 || r.width < 80) continue
      var cs
      try {
        cs = getComputedStyle(el)
      } catch (e) {
        continue
      }
      var hasPaint = isOpaque(cs.backgroundColor) || (cs.backgroundImage && cs.backgroundImage !== 'none')
      if (!hasPaint) continue
      if (r.width > bestW) {
        bestW = r.width
        best = el
      }
    }
    return best
  }

  var topBarEls = []
  function collectTopBars() {
    var all = document.querySelectorAll('div,header,nav,section,button')
    var cap = Math.min(all.length, 6000)
    var out = []
    for (var i = 0; i < cap; i++) {
      var el = all[i]
      if (el.id && el.id.indexOf('dsh-wallpaper') === 0) continue
      if (isOurLayer(el)) continue
      var r
      try {
        r = el.getBoundingClientRect()
      } catch (e) {
        continue
      }
      if (!r || r.top > 50 || r.height < 12 || r.height > 72 || r.width < 40) continue
      var cs
      try {
        cs = getComputedStyle(el)
      } catch (e) {
        continue
      }
      if (isOpaque(cs.backgroundColor) || (cs.backgroundImage && cs.backgroundImage !== 'none')) out.push(el)
      if (out.length >= 8) break
    }
    return out
  }

  function patchTopBar(alpha) {
    if (!topBarEls.length || !document.body.contains(topBarEls[0])) topBarEls = collectTopBars()
    for (var i = 0; i < topBarEls.length; i++) {
      var el = topBarEls[i]
      try {
        var cs = getComputedStyle(el)
        if (isOpaque(cs.backgroundColor) || (cs.backgroundImage && cs.backgroundImage !== 'none')) patch(el, alpha)
      } catch (e) {}
    }
  }
  // 左侧栏里带背景图（不是纯色）的层：上面那套"只看颜色"的规则会漏掉
  var leftImgEls = []
  function collectLeftImages() {
    var all = document.querySelectorAll('div,section,aside')
    var cap = Math.min(all.length, 6000)
    var out = []
    for (var i = 0; i < cap; i++) {
      var el = all[i]
      if (el.id && el.id.indexOf('dsh-wallpaper') === 0) continue
      if (isOurLayer(el)) continue
      var r
      try {
        r = el.getBoundingClientRect()
      } catch (e) {
        continue
      }
      if (!r || r.width < 40 || r.height < 20 || r.right > 380) continue
      var cs
      try {
        cs = getComputedStyle(el)
      } catch (e) {
        continue
      }
      if (cs.backgroundImage && cs.backgroundImage !== 'none') out.push(el)
      if (out.length >= 6) break
    }
    return out
  }

  function patchLeftImages(alpha) {
    if (!leftImgEls.length || !document.body.contains(leftImgEls[0])) leftImgEls = collectLeftImages()
    for (var i = 0; i < leftImgEls.length; i++) {
      try {
        patch(leftImgEls[i], alpha)
      } catch (e) {}
    }
  }
  // 左下角（侧栏底部账号/设置那一行）：同样按几何找，逐个透明化
  var bottomBarEls = []
  function collectBottomBars() {
    var vh = window.innerHeight
    var all = document.querySelectorAll('div,section,footer,nav')
    var cap = Math.min(all.length, 6000)
    var out = []
    for (var i = 0; i < cap; i++) {
      var el = all[i]
      if (el.id && el.id.indexOf('dsh-wallpaper') === 0) continue
      if (isOurLayer(el)) continue
      var r
      try {
        r = el.getBoundingClientRect()
      } catch (e) {
        continue
      }
      if (!r || r.left > 340 || r.top < vh - 110 || r.height < 10 || r.width < 60) continue
      var cs
      try {
        cs = getComputedStyle(el)
      } catch (e) {
        continue
      }
      if (isOpaque(cs.backgroundColor) || (cs.backgroundImage && cs.backgroundImage !== 'none')) out.push(el)
      if (out.length >= 8) break
    }
    return out
  }

  function patchBottomBar(alpha) {
    if (!bottomBarEls.length || !document.body.contains(bottomBarEls[0])) bottomBarEls = collectBottomBars()
    for (var i = 0; i < bottomBarEls.length; i++) {
      var el = bottomBarEls[i]
      try {
        var cs = getComputedStyle(el)
        if (isOpaque(cs.backgroundColor) || (cs.backgroundImage && cs.backgroundImage !== 'none')) patch(el, alpha)
      } catch (e) {}
    }
  }
  // 输入框区域：反向处理——把它所在的卡片强制设为不透明（用户要求输入框保持原样）
  function patchComposerChain(alpha) {
    var anchors = document.querySelectorAll('[contenteditable="true"],[contenteditable=""],textarea,[role="textbox"]')
    var dark = false
    try { dark = document.body.hasAttribute('data-ds-dark-theme') } catch (e) {}
    var solid = dark ? 'rgb(32, 32, 32)' : 'rgb(255, 255, 255)'
    // 先清掉上一轮标过的"实底"，避免换了层级后旧的还留着白
    var staleSolid = document.querySelectorAll('[data-dsh-wp-solid]')
    for (var si = 0; si < staleSolid.length; si++) {
      var sn = staleSolid[si]
      sn.removeAttribute('data-dsh-wp-solid')
      sn.style.setProperty('background-color', 'rgba(255,255,255,' + alpha + ')', 'important')
      sn.style.setProperty('background-image', 'none', 'important')
    }
    for (var i = 0; i < anchors.length; i++) {
      var el = anchors[i].parentElement
      var up = 0
      var band = []
      while (el && el !== document.body && up < 5) {
        try {
          var r = el.getBoundingClientRect()
          if (r.width > 380 && r.height >= 40 && r.height <= 260) band.push(el)
        } catch (e) {}
        el = el.parentElement
        up++
      }
      if (!band.length) continue
      // 先找最窄的那一层（输入框本体），再把宽度和它差不到 24px 的算作"同一张卡片"，
      // 里面取最高的那个 = 整张卡片（含工具栏那行）；更外面更宽的一律透明
      band.sort(function (a, b) { return a.getBoundingClientRect().width - b.getBoundingClientRect().width })
      var minW = band[0].getBoundingClientRect().width
      var close = []
      for (var bi = 0; bi < band.length; bi++) {
        if (band[bi].getBoundingClientRect().width <= minW + 24) close.push(band[bi])
      }
      close.sort(function (a, b) { return b.getBoundingClientRect().height - a.getBoundingClientRect().height })
      band = close
      for (var k = 0; k < band.length; k++) {
        var node = band[k]
        try {
          if (node.hasAttribute(BG_ATTR)) restore(node)
          if (k === 0) {
            node.setAttribute('data-dsh-wp-solid', '1')
            node.style.setProperty('background-color', solid, 'important')
            node.style.setProperty('background-image', 'none', 'important')
          } else {
            node.removeAttribute('data-dsh-wp-solid')
            node.style.setProperty('background-color', 'rgba(255,255,255,' + alpha + ')', 'important')
            node.style.setProperty('background-image', 'none', 'important')
          }
        } catch (e) {}
      }
    }
  }

  function unpatchAll() {
    var nodes = document.querySelectorAll('[' + BG_ATTR + ']')
    for (var i = 0; i < nodes.length; i++) restore(nodes[i])
  }

  function currentFile() {
    var cfg = state.cfg
    if (!cfg) return ''
    // 只有开了轮换才在池清单里轮；否则固定显示选中的那张
    if (cfg.rotateSec > 0 && state.list.length > 1) return state.list[state.index % state.list.length]
    // 单分区也走和分区一样的解析（内置图、清单归属规则统一）
    var z = singleZone()
    if (z) {
      var cur = resolveZoneCurrent(0, z, 'image')
      if (cur) return cur
    }
    if (cfg.current) return cfg.current
    return state.list[0] || ''
  }

  function showImage(file, animate) {
    var cfg = state.cfg
    var refs = ensureLayers()
    var isA = state.showing === 'a'
    var showing = isA ? refs.a : refs.b
    var next = isA ? refs.b : refs.a
    bgStyle(showing, cfg)
    bgStyle(next, cfg)
    next.style.backgroundImage = 'url("' + imageUrl(file) + '")'

    var mode = animate ? cfg.transition : 'none'
    var dur = Math.min(4000, Math.max(100, Math.floor(Number(cfg.transitionMs) || DURATION)))
    if (mode === 'none' || state.busy) {
      showing.className = 'dsh-wp-img'
      next.className = 'dsh-wp-img on'
      next.style.transform = ''
      next.style.transition = ''
      showing.style.transform = ''
      showing.style.transition = ''
      state.showing = isA ? 'b' : 'a'
      return
    }

    state.busy = true
    var from = mode === 'slide' ? 'translateX(28px)' : mode === 'zoom' ? 'scale(1.06)' : ''
    var to = mode === 'slide' ? 'translateX(-28px)' : mode === 'zoom' ? 'scale(0.97)' : ''
    next.style.transition = 'none'
    next.style.transform = from
    next.className = 'dsh-wp-img'
    // 强制一次样式结算，保证过渡从 0 开始
    void next.offsetWidth
    next.style.transition = 'opacity ' + dur + 'ms ease, transform ' + dur + 'ms ease'
    showing.style.transition = 'opacity ' + dur + 'ms ease, transform ' + dur + 'ms ease'
    next.className = 'dsh-wp-img on'
    next.style.transform = ''
    showing.className = 'dsh-wp-img'
    showing.style.transform = to
    state.showing = isA ? 'b' : 'a'
    setTimeout(function () {
      showing.style.transition = ''
      showing.style.transform = ''
      next.style.transition = ''
      state.busy = false
    }, dur + 40)
  }

  // ---------- 分区（双分区 / 三分区）----------
  // 不再自己算坐标：把图层塞进侧栏/主区容器里，用 CSS 绝对定位跟随布局。
  // 这样折叠侧栏、改窗口大小都由浏览器自己处理，不会闪、不会错位。
  var ZONE_CLASS = 'dsh-zone-layer'
  // 每个布局各用一套图层元素（data-dsh-zone-layer=sidebar|main|titlebar + data-layout=<布局>）。
  // 切布局时**不复用**别的布局的画布：别的布局的图层直接移除（连带停掉里面的视频），
  // 这样单/双/三分区在渲染层也是互相独立的，不会出现"三分区的画布留在双分区里"。
  function zoneLayout() { return (state.cfg && state.cfg.layout) || 'single' }
  function zoneLayerEl(role) {
    try { return document.querySelector('[data-dsh-zone-layer="' + role + '"][data-layout="' + zoneLayout() + '"]') } catch (e) { return null }
  }
  function ensureZoneLayerEl(role, parent) {
    var lay = zoneLayout()
    var el = null
    try { el = document.querySelector('[data-dsh-zone-layer="' + role + '"][data-layout="' + lay + '"]') } catch (e) {}
    if (!el) {
      el = document.createElement('div')
      el.setAttribute('data-dsh-zone-layer', role)
      el.setAttribute('data-layout', lay)
      el.id = 'dsh-zone-' + lay + '-' + role
      el.className = ZONE_CLASS
      if (parent) parent.insertBefore(el, parent.firstChild)
    } else if (parent && el.parentNode !== parent) {
      parent.insertBefore(el, parent.firstChild)
    }
    el.style.display = ''
    return el
  }
  function dropOtherLayoutLayers() {
    var lay = zoneLayout()
    var list = document.querySelectorAll('[data-dsh-zone-layer]')
    for (var i = list.length - 1; i >= 0; i--) {
      var el = list[i]
      if (el.getAttribute('data-layout') === lay) continue
      try {
        var vids = el.querySelectorAll('video')
        for (var j = 0; j < vids.length; j++) { try { vids[j].pause() } catch (e) {} }
      } catch (e) {}
      if (el.parentNode) el.parentNode.removeChild(el)
    }
  }

  function zoneOwnList(i, kind) {
    var cfg = state.cfg
    var bag = cfg && cfg.layoutZones && typeof cfg.layoutZones === 'object' ? cfg.layoutZones[cfg.layout || 'single'] : null
    var z = Array.isArray(bag) ? bag[i] : null
    var zp = z && z.pools && z.pools[kind]
    var list = (zp && Array.isArray(zp.list) && zp.list) || []
    // 单分区的"池"在全局 pools 里（zone0.pools 是空的）；统一走同一套解析，
    // 否则单分区会绕过 resolveZoneCurrent，和其它布局两条路（两类 bug 就是这么来的）
    if (!list.length && (cfg.layout || 'single') === 'single') {
      var gp = cfg.pools && cfg.pools[kind]
      return (gp && Array.isArray(gp.list) && gp.list) || []
    }
    return list
  }

  // 分区只用自己的清单：以前清单为空会回落到全局池，导致分区里播全局池的内容（跨分区共享）
  function zonePoolList(i, kind) {
    var cfg = state.cfg
    var bag = cfg && cfg.layoutZones && typeof cfg.layoutZones === 'object' ? cfg.layoutZones[cfg.layout || 'single'] : null
    var z = Array.isArray(bag) ? bag[i] : null
    var zp = z && z.pools && z.pools[kind]
    return (zp && Array.isArray(zp.list) && zp.list) || []
  }

  function layoutZones() {
    var cfg = state.cfg || {}
    var bag = cfg.layoutZones && typeof cfg.layoutZones === 'object' ? cfg.layoutZones : null
    var arr = bag ? bag[cfg.layout || 'single'] : null
    if (!Array.isArray(arr) || !arr.length) arr = Array.isArray(cfg.zones) ? cfg.zones : []
    return arr
  }

  // 一块的"当前图/当前视频"：配置里的值如果已经不在这一块自己的池里（换了池、删了源、
  // 加了新文件夹后重扫），就当场退回池里的第一张，而不是继续显示旧池那张。
  // 显示与轮换都用这一份，避免"卡片显示旧名字、轮换不动"的不一致。
  // 内置库是共享源：某分区把「当前图」选成内置图时，它不会出现在该分区自己的清单里。
  // 以前这里一律退回 list[0]，表现就是「双分区侧栏选不了内置图」（2026-11-25 报的问题）。
  function isBuiltinFilePath(p) {
    var root = (state.cfg && state.cfg.builtinRoot) || ''
    if (!root || !p) return false
    return String(p).toLowerCase().indexOf(String(root).toLowerCase()) === 0
  }
  // 单分区也当"只有一个子分区"来处理：当前图/视频都走 resolveZoneCurrent
  function singleZone() {
    var bag = state.cfg && state.cfg.layoutZones && state.cfg.layoutZones.single
    return Array.isArray(bag) && bag.length ? bag[0] : null
  }
  function resolveZoneCurrent(i, z, kind) {
    var list = zoneOwnList(i, kind)
    var cur = z ? z[kind === 'video' ? 'videoCurrent' : 'imageCurrent'] : ''
    if (cur && (isBuiltinFilePath(cur) || !list.length || list.indexOf(cur) >= 0)) return cur
    return list.length ? list[0] : ''
  }

  // 分区"当前图/当前视频"的连续性：改设置会 reload() 把 state.cfg 换成磁盘配置，
  // 而轮换只改内存 → 图会跳回配置里那张（看腻的根源）。这里把正在显示的那张留在内存里，
  // 下次 reload 若配置里的当前值没被人手动改过，就继续显示轮换到的那张。
  function snapshotZoneCurrents() {
    var out = { layout: '', zones: {} }
    try {
      var cfg = state.cfg
      if (!cfg || !cfg.layoutZones) return out
      out.layout = cfg.layout || 'single'
      var arr = cfg.layoutZones[out.layout] || []
      for (var i = 0; i < arr.length; i++) {
        var z = arr[i] || {}
        out.zones[i] = { image: z.imageCurrent || '', video: z.videoCurrent || '' }
      }
    } catch (e) {}
    return out
  }
  function restoreZoneCurrents(prev) {
    try {
      var cfg = state.cfg
      if (!cfg || !prev || prev.layout !== (cfg.layout || 'single')) return
      var arr = cfg.layoutZones && cfg.layoutZones[cfg.layout || 'single']
      if (!Array.isArray(arr)) return
      state.zoneSeen = state.zoneSeen || {}
      var seenBag = state.zoneSeen[prev.layout] || (state.zoneSeen[prev.layout] = {})
      for (var i = 0; i < arr.length; i++) {
        var z = arr[i] || {}
        var seen = seenBag[i] || {}
        for (var ki = 0; ki < 2; ki++) {
          var kind = ki === 0 ? 'image' : 'video'
          var key = kind === 'video' ? 'videoCurrent' : 'imageCurrent'
          var cfgCur = z[key] || ''
          var list = zoneOwnList(i, kind)
          var pv = prev.zones[i] ? prev.zones[i][kind] : ''
          var explicit = seen[kind] !== undefined && cfgCur !== seen[kind]
          if (!explicit && pv && (!list.length || list.indexOf(pv) >= 0)) z[key] = pv
          seen[kind] = cfgCur
        }
        seenBag[i] = seen
      }
    } catch (e) {}
  }

  // ---------- 轮换进度缓存（跨重启接着放） ----------
  // 设计：state 文件放在 wallpaper/ 目录外（不进 rev，写它不触发 reload）。
  // 写：每 10 分钟一次 + 每次 reload 搭车写 + 关闭时尽力 flush。
  // 读：重启后若配置里的 current 没被手动改过、缓存那张还在池里，就用缓存那张。
  function fetchState() {
    return fetch(BASE + '/wallpaper/state', { cache: 'no-store' }).then(function (r) { return r.json() }).catch(function () { return {} })
  }
  function recordDiskCurrents() {
    try {
      var cfg = state.cfg || {}
      var arr = (cfg.layoutZones && cfg.layoutZones[cfg.layout || 'single']) || []
      state.diskCurrents = {}
      for (var i = 0; i < arr.length; i++) {
        var z = arr[i] || {}
        state.diskCurrents[i] = { image: z.imageCurrent || '', video: z.videoCurrent || '' }
      }
      state.diskSingle = { current: cfg.current || '', videoCurrent: cfg.videoCurrent || '' }
    } catch (e) {}
  }
  function buildState() {
    var cfg = state.cfg || {}
    var layout = cfg.layout || 'single'
    var out = { at: new Date().toISOString(), layout: layout, zones: {}, single: {}, layouts: {} }
    try {
      var arr = layoutZones()
      var disk = state.diskCurrents || {}
      for (var i = 0; i < arr.length; i++) {
        var z = arr[i] || {}
        var d = disk[i] || {}
        out.zones[i] = {
          image: { config: d.image || '', shown: z.imageCurrent || '' },
          video: { config: d.video || '', shown: z.videoCurrent || '' },
        }
      }
      out.single = {
        config: { current: (state.diskSingle || {}).current || '', videoCurrent: (state.diskSingle || {}).videoCurrent || '' },
        shown: { current: cfg.current || '', videoCurrent: cfg.videoCurrent || '' },
      }
      // 每个布局各存一份进度：切布局不该抹掉另一个布局"放到第几张"
      var bag = state.cachedLayouts && typeof state.cachedLayouts === 'object' ? state.cachedLayouts : {}
      bag[layout] = { zones: out.zones, single: out.single }
      state.cachedLayouts = bag
      out.layouts = bag
    } catch (e) {}
    return out
  }
  function flushState(keepalive) {
    try {
      if (stale() || !state.cfg) return
      fetch(BASE + '/wallpaper/state', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildState()),
        keepalive: !!keepalive,
      }).catch(function () {})
    } catch (e) {}
  }
  function scheduleFlush(delay) {
    if (state.flushTimer) return
    state.flushTimer = setTimeout(function () {
      state.flushTimer = 0
      flushState()
    }, delay || 2000)
  }
  function applyCachedState(st) {
    try {
      var cfg = state.cfg
      if (!st || !cfg) return
      var layout = cfg.layout || 'single'
      var one = st.layouts && st.layouts[layout] ? st.layouts[layout] : (st.layout === layout ? st : null)
      if (!one || !one.zones) return
      var arr = cfg.layoutZones && cfg.layoutZones[cfg.layout || 'single']
      if (!Array.isArray(arr)) return
      for (var i = 0; i < arr.length; i++) {
        var rec = one.zones[i]
        var z = arr[i]
        if (!rec || !z) continue
        for (var ki = 0; ki < 2; ki++) {
          var kind = ki === 0 ? 'image' : 'video'
          var key = kind === 'video' ? 'videoCurrent' : 'imageCurrent'
          var r = rec[kind]
          if (!r || !r.shown) continue
          var disk = state.diskCurrents[i] ? state.diskCurrents[i][kind] : ''
          if (r.config !== disk) continue // 配置被手动改过 → 以配置为准
          var now = z[key] || ''
          if (now && now !== disk) continue // 本次会话已经有"当前图接力"了，别用更旧的缓存覆盖
          var list = zoneOwnList(i, kind)
          if (list.length && list.indexOf(r.shown) < 0) continue
          z[key] = r.shown
          state.stateApplied = (state.stateApplied || 0) + 1
        }
      }
      // 单分区（全局）也接上：图片 current / 视频 videoCurrent
      var dSing = state.diskSingle || {}
      var sc = one.single && one.single.config
      var ss = one.single && one.single.shown
      if (sc && ss) {
        if (sc.current && sc.current === dSing.current && ss.current && (!cfg.current || cfg.current === dSing.current)) {
          cfg.current = ss.current
          var zs1 = singleZone()
          if (zs1) zs1.imageCurrent = ss.current
          state.stateApplied = (state.stateApplied || 0) + 1
        }
        var vlist = (cfg.pools && cfg.pools.video && cfg.pools.video.list) || []
        if (sc.videoCurrent && sc.videoCurrent === dSing.videoCurrent && ss.videoCurrent) {
          if ((!vlist.length || vlist.indexOf(ss.videoCurrent) >= 0) && (!cfg.videoCurrent || cfg.videoCurrent === dSing.videoCurrent)) {
            cfg.videoCurrent = ss.videoCurrent
            var zs2 = singleZone()
            if (zs2) zs2.videoCurrent = ss.videoCurrent
            state.stateApplied = (state.stateApplied || 0) + 1
          }
        }
      }
    } catch (e) {}
  }

  // 单分区：设置页已改成"一个子分区"的标准界面（zone 0 存 kind/current/fit/轮换…）。
  // 渲染器的单分区绘制仍读全局字段，所以每次 reload 把 zone 0 同步到全局字段，
  // 这样两套数据源不会再各说各的（单分区就是"只有一个子分区"的布局）。
  function syncSingleZoneToGlobals() {
    var cfg = state.cfg
    if (!cfg || (cfg.layout || 'single') !== 'single') return
    var bag = cfg.layoutZones && cfg.layoutZones.single
    if (!Array.isArray(bag) || !bag.length) return
    var z = bag[0] || {}
    cfg.activeKind = z.kind === 'video' ? 'video' : 'image'
    if (typeof z.imageCurrent === 'string' && z.imageCurrent) cfg.current = z.imageCurrent
    else if (!z.imageCurrent && cfg.current) z.imageCurrent = cfg.current
    if (typeof z.videoCurrent === 'string' && z.videoCurrent) cfg.videoCurrent = z.videoCurrent
    else if (!z.videoCurrent && cfg.videoCurrent) z.videoCurrent = cfg.videoCurrent
    if (z.fit) cfg.fit = z.fit
    if (z.transition) cfg.transition = z.transition
    if (Number(z.transitionMs) > 0) cfg.transitionMs = Number(z.transitionMs)
    if (Number(z.rotateSec) >= 0) cfg.rotateSec = Number(z.rotateSec) || 0
    if (z.videoRotateMode === 'off' || z.videoRotateMode === 'time' || z.videoRotateMode === 'ended') cfg.videoRotateMode = z.videoRotateMode
    if (Number(z.videoRotateSec) >= 0) cfg.videoRotateSec = Number(z.videoRotateSec) || 0
  }

  function zoneList() {
    var cfg = state.cfg
    var n = cfg.layout === 'triple' ? 3 : cfg.layout === 'dual' ? 2 : 1
    var zs = layoutZones()
    var out = []
    for (var i = 0; i < n; i++) {
      var z = zs[i] || {}
      out.push({
        kind: z.kind === 'video' ? 'video' : 'image',
        imageCurrent: resolveZoneCurrent(i, z, 'image'),
        videoCurrent: resolveZoneCurrent(i, z, 'video'),
        rotateSec: Number.isFinite(Number(z.rotateSec)) ? Number(z.rotateSec) : 0,
        videoRotateMode: z.videoRotateMode || 'off',
        videoRotateSec: Number.isFinite(Number(z.videoRotateSec)) ? Number(z.videoRotateSec) : 0,
        // 每块的视觉参数也要带上，否则 paintSlot 拿到的是"没字段"的副本，只能回落到全局
        fit: z.fit || '',
        transition: z.transition || '',
        transitionMs: Number.isFinite(Number(z.transitionMs)) ? Number(z.transitionMs) : 0,
      })
    }
    return out
  }

  function frameEl() {
    return document.querySelector('[class*="q_frame"]') || null
  }

  // 宿主容器如果没定位，补一个 relative，图层才能相对它铺
  function ensureHost(el) {
    if (!el) return null
    try {
      var cs = getComputedStyle(el)
      if (cs.position === 'static') el.style.position = 'relative'
    } catch (e) {}
    return el
  }



  // 每块自己的视觉参数：zone 上有就用，没有（老配置）回落到全局。
  // 适配/过渡/过渡时长在设置页是分区页上可单独调的（2026-11-23 C 方案），所以渲染器也必须按区块取值。
  function zoneFit(zone) {
    var cfg = state.cfg || {}
    var v = zone && zone.fit
    return FITS[v] ? v : (FITS[cfg.fit] ? cfg.fit : 'cover')
  }
  function zoneTransition(zone) {
    var cfg = state.cfg || {}
    var v = zone && zone.transition
    return TRANSITIONS[v] ? v : (TRANSITIONS[cfg.transition] ? cfg.transition : 'fade')
  }
  function zoneTransitionMs(zone) {
    var cfg = state.cfg || {}
    var v = Number(zone && zone.transitionMs)
    if (!(v > 0)) v = Number(cfg.transitionMs)
    if (!(v > 0)) v = DURATION
    // 过渡太短会看得"一跳"、反而更难受：下限 300ms
    return Math.min(4000, Math.max(300, Math.floor(v)))
  }

  // 分区格子的两层图片（a/b 交叉淡入）。分区图以前是直接写 background-image，
  // 换图没有过渡、也无法做 slide/zoom；现在每格两个绝对定位层，切换时淡入淡出。
  var ZONE_LAYER_CLASS = 'wp-zone-img'
  function ensureZoneImageLayers(box, extend) {
    var a = box.querySelector('[data-wp-layer="a"]')
    var b = box.querySelector('[data-wp-layer="b"]')
    if (!a || !b) {
      box.replaceChildren()
      a = document.createElement('div')
      b = document.createElement('div')
      a.className = ZONE_LAYER_CLASS
      b.className = ZONE_LAYER_CLASS
      a.setAttribute('data-wp-layer', 'a')
      b.setAttribute('data-wp-layer', 'b')
      a.style.setProperty('opacity', '0', 'important')
      b.style.setProperty('opacity', '0', 'important')
      box.appendChild(a)
      box.appendChild(b)
      box.setAttribute('data-wp-on', 'a')
    }
    // 只有贴窗口顶的分区才向上加高 40；叠在下面的分区（如三分区的工作区）保持原样
    ;[a, b].forEach(function (el) {
      if (extend) {
        el.style.setProperty('top', '-40px', 'important')
        el.style.setProperty('bottom', 'auto', 'important')
        el.style.setProperty('height', 'calc(100% + 40px)', 'important')
      } else {
        el.style.setProperty('top', '0px', 'important')
        el.style.setProperty('bottom', '0px', 'important')
        el.style.setProperty('height', 'auto', 'important')
      }
    })
    return { a: a, b: b }
  }

  function zoneImgStyle(el, fit) {
    var size = fit === 'cover' ? 'cover' : fit === 'contain' ? 'contain' : fit === 'stretch' ? '100% 100%' : 'auto'
    el.style.setProperty('background-size', size, 'important')
    el.style.setProperty('background-position', 'center center', 'important')
    el.style.setProperty('background-repeat', fit === 'tile' ? 'repeat' : 'no-repeat', 'important')
  }

  function zoneImageUrl(file) {
    return 'url("' + BASE + '/wallpaper/image?src=' + encodeURIComponent(file) + '")'
  }

  /** 一格的图片：按 zone 自己的适配/过渡画，换图时交叉淡入 */
  function paintZoneImage(box, zone, file, extend) {
    if (!box) return
    var layers = ensureZoneImageLayers(box, extend)
    var fit = zoneFit(zone)
    var mode = zoneTransition(zone)
    var ms = zoneTransitionMs(zone)
    var curOn = box.getAttribute('data-wp-on') === 'b' ? 'b' : 'a'
    var cur = curOn === 'a' ? layers.a : layers.b
    var other = curOn === 'a' ? layers.b : layers.a
    var prevFile = box.getAttribute('data-wp-img') || ''
    if (!file) {
      layers.a.style.setProperty('background-image', 'none', 'important')
      layers.b.style.setProperty('background-image', 'none', 'important')
      layers.a.style.setProperty('opacity', '0', 'important')
      layers.b.style.setProperty('opacity', '0', 'important')
      box.setAttribute('data-wp-img', '')
      return
    }
    // 同一张图：只同步适配参数。2.5 秒补扫会反复进来，不能每次重放动画
    if (prevFile === file) {
      zoneImgStyle(cur, fit)
      cur.style.setProperty('background-image', zoneImageUrl(file), 'important')
      cur.style.setProperty('opacity', '1', 'important')
      return
    }
    zoneImgStyle(other, fit)
    other.style.setProperty('transition', 'none', 'important')
    other.style.setProperty('background-image', zoneImageUrl(file), 'important')
    other.style.setProperty('opacity', '0', 'important')
    other.style.setProperty('transform', mode === 'slide' ? 'translateX(26px)' : mode === 'zoom' ? 'scale(1.05)' : 'none', 'important')
    var animate = !!prevFile && mode !== 'none'
    if (!animate) {
      other.style.setProperty('opacity', '1', 'important')
      other.style.setProperty('transform', 'none', 'important')
      cur.style.setProperty('opacity', '0', 'important')
    } else {
      try { other.getBoundingClientRect() } catch (e) {} // 先落一帧，过渡才会生效
      var trans = 'opacity ' + ms + 'ms ease, transform ' + ms + 'ms ease'
      other.style.setProperty('transition', trans, 'important')
      cur.style.setProperty('transition', trans, 'important')
      requestAnimationFrame(function () {
        other.style.setProperty('opacity', '1', 'important')
        other.style.setProperty('transform', 'none', 'important')
        cur.style.setProperty('opacity', '0', 'important')
      })
      setTimeout(function () {
        try {
          other.style.setProperty('transition', 'none', 'important')
          cur.style.setProperty('transition', 'none', 'important')
        } catch (e) {}
      }, ms + 120)
    }
    box.setAttribute('data-wp-img', file)
    box.setAttribute('data-wp-on', curOn === 'a' ? 'b' : 'a')
  }

  /** 非分区格子（标题栏）用的直接画法：没有交叉层，直接写 box */
  function fillPlainZoneImage(box, file, fit) {
    if (!box) return
    setZoneImage(box, file)
    zoneImgStyle(box, fit || (state.cfg && state.cfg.fit) || 'cover')
  }

  // 顶部标题栏的绘制已拆到 renderer/titlebar.js（见 PARTS.titlebar）；没加载完时是空操作，
  // 模块到齐后会重新 paintZones() 一次补上。
  function paintTitlebar(tb, zones) {
    if (PARTS.titlebar) PARTS.titlebar.paintTitlebar(tb, zones)
  }

  // 分区/标题栏的图片统一从这里写：必须用内联 !important。
  // 应用侧存在 [class*="sidebarCol"] *{background-image:none !important} 这类全局强杀规则，
  // 普通内联样式会被它压掉——2026-11-22「三分区只有主区出图」的根因就是它：
  // 侧栏两块格子里的图被清成 none，浏览器连请求都没发（media-stats 里 0 次图片请求）。
  // 内联 important 在层叠里高于作者样式表的 important，以后谁再加同类规则也压不掉。
  function setZoneImage(box, file) {
    if (!box) return
    var url = file ? zoneImageUrl(file) : 'none'
    try {
      box.style.setProperty('background-image', url, 'important')
    } catch (e) {
      box.style.backgroundImage = url
    }
    try { box.setAttribute('data-wp-img', file || '') } catch (e) {}
  }

  // 自愈自检：清单里有图却画不出来（被别的 !important 规则压掉）→ 就地顶回去并留痕。
  // 每次 paintZones 后跑一遍，每次重载最多留 20 条日志，防止 2.5 秒补扫把日志刷爆。
  function verifyZoneImages() {
    var boxes
    try { boxes = document.querySelectorAll('[data-wp-img]') } catch (e) { return }
    for (var i = 0; i < boxes.length; i++) {
      var box = boxes[i]
      var file = box.getAttribute('data-wp-img')
      if (!file) continue
      var target = box
      try {
        var on = box.getAttribute('data-wp-on')
        var layer = on ? box.querySelector('[data-wp-layer="' + on + '"]') : null
        if (layer) target = layer
      } catch (e) {}
      var bg = 'none'
      try { bg = getComputedStyle(target).backgroundImage || 'none' } catch (e) { continue }
      if (bg !== 'none') continue
      state.healCount = (state.healCount || 0) + 1
      if (state.healCount > 20) return
      try {
        target.style.setProperty('background-image', zoneImageUrl(file), 'important')
        target.style.setProperty('opacity', '1', 'important')
        wpLog('zone-image overridden, re-applied #' + state.healCount + ': ' + file, 'zone-heal')
      } catch (e) {}
    }
  }

  // 渲染器自己的报错通道：失败不能静默（前端的异常写 Host 的 wallpaper-errors.log）
  function wpLog(msg, where) {
    try {
      fetch(BASE + '/wallpaper/log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ msg: String(msg || '').slice(0, 500), where: where || 'renderer' }),
      }).catch(function () {})
    } catch (e) {}
  }

  function dropVideo(box) {
    var v = box.querySelector('video')
    if (v) {
      if (v._wpStallCheck) { clearTimeout(v._wpStallCheck); v._wpStallCheck = 0 }
      try { v.pause() } catch (e) {}
      v.removeAttribute('src')
      if (v.parentNode) v.parentNode.removeChild(v)
    }
  }

  // 分区视频换下一个：写回 layoutZones[layout][i].videoCurrent（唯一数据源）+ legacy 镜像
  function advanceZoneVideo(index, dir) {
    var cfg = state.cfg
    if (!cfg) return false
    var bag = cfg.layoutZones && cfg.layoutZones[cfg.layout]
    var z = Array.isArray(bag) ? bag[index] : null
    var pool = zonePoolList(index, 'video')
    if (!z || pool.length < 2) return false
    var cur = resolveZoneCurrent(index, z, 'video') || pool[0]
    var idx = pool.indexOf(cur)
    if (idx < 0) idx = dir > 0 ? -1 : 0
    var next = pool[(idx + dir + pool.length) % pool.length]
    bag[index] = Object.assign({}, z, { videoCurrent: next })
    wpLog('zone video rotate #' + index + ' -> ' + String(next).split(/[\\/]/).pop(), 'zone-video')
    return true
  }

  // 分区视频卡住只由 2 分钟兜底看门狗检查（不做 4 秒轮询）
  // 卡顿只在浏览器真的报 waiting/stalled 时挂一个 10 秒一次性检查（不是轮询）；
  // 10 秒内 timeupdate 有进展就取消，没有任何周期任务。
  function armZoneVideoStall(v) {
    if (!v || v._wpStallWired) return
    v._wpStallWired = true
    var cancel = function () {
      if (v._wpStallCheck) { clearTimeout(v._wpStallCheck); v._wpStallCheck = 0 }
    }
    var arm = function () {
      if (v._wpStallCheck) return
      v._wpStallCheck = setTimeout(function () {
        v._wpStallCheck = 0
        if (!v.isConnected || v.paused || v.ended) return
        if (v.readyState >= 3) return
        recoverZoneVideo(v, 'waiting')
      }, 10000)
    }
    v.addEventListener('waiting', arm)
    v.addEventListener('stalled', arm)
    v.addEventListener('playing', cancel)
    v.addEventListener('canplay', cancel)
    v.addEventListener('timeupdate', function () {
      if (v.currentTime > (v._wpLastT || 0) + 0.05) { v._wpLastT = v.currentTime; cancel() }
    })
    v.addEventListener('error', function () { recoverZoneVideo(v, 'error') })
  }

  function recoverZoneVideo(v, why) {
    if (!v || !v.isConnected) return
    var file = String(v.getAttribute('data-src') || '')
    var idx = Number(v.getAttribute('data-wp-zone-index'))
    var n = Number(v.getAttribute('data-wp-recover') || 0)
    var t = Math.max(0, Number(v.currentTime) || 0)
    if (v._wpRecovering) return
    v._wpRecovering = true
    try { wpLog('zone video stalled(' + why + ') #' + (n + 1) + ' ' + file.split(/[\\/]/).pop(), 'zone-video') } catch (e) {}
    if (n >= 2) {
      // 连续复位仍卡：ended 模式换下一段；其他模式从 0 重播
      var bag = state.cfg && state.cfg.layoutZones && state.cfg.layoutZones[state.cfg.layout]
      var z = Array.isArray(bag) ? bag[idx] : null
      if (z && z.videoRotateMode === 'ended' && Number.isInteger(idx) && advanceZoneVideo(idx, 1)) {
        v._wpRecovering = false
        paintZones()
        return
      }
      v.setAttribute('data-wp-recover', '0')
      try { v.currentTime = 0 } catch (e) {}
      var p0 = v.play()
      if (p0 && p0.catch) p0.catch(function () {})
      v._wpRecovering = false
      return
    }
    v.setAttribute('data-wp-recover', String(n + 1))
    try { v.pause() } catch (e) {}
    var onLoaded = function () {
      v.removeEventListener('loadeddata', onLoaded)
      try { if (v.duration && isFinite(v.duration)) v.currentTime = Math.min(t, Math.max(0, v.duration - 1)) } catch (e) {}
      var pr = v.play()
      if (pr && pr.catch) pr.catch(function () {})
      v._wpRecovering = false
    }
    v.addEventListener('loadeddata', onLoaded)
    setTimeout(function () { v._wpRecovering = false }, 8000)
    try { v.load() } catch (e) { v._wpRecovering = false }
  }

  function ensureZoneVideosPlaying() {
    if (document.hidden) return
    try {
      var vids = document.querySelectorAll('[data-dsh-zone-layer] video')
      for (var i = 0; i < vids.length; i++) {
        var v = vids[i]
        if (!v) continue
        if (v.ended) {
          // 「播完再换」模式下 ended 事件偶尔会丢（元素被重绘替换）；看门狗兜底推进下一段
          var idx = Number(v.getAttribute('data-wp-zone-index'))
          if (Number.isInteger(idx)) {
            var bag = state.cfg && state.cfg.layoutZones && state.cfg.layoutZones[state.cfg.layout]
            var z = Array.isArray(bag) ? bag[idx] : null
            if (z && z.kind === 'video' && z.videoRotateMode === 'ended' && advanceZoneVideo(idx, 1)) paintZones()
          }
          continue
        }
        if (v.paused && v.readyState >= 2) {
          var pr = v.play()
          if (pr && pr.catch) pr.catch(function () {})
        } else if (!v.paused && v.readyState < 3) {
          recoverZoneVideo(v, 'watchdog')
        }
      }
    } catch (e) {}
  }

  function fillZoneVideo(box, zone, file, index) {
    var v = box.querySelector('video')
    // 换片必须销毁重建元素：同一个 <video> 改 src 会卡在 readyState=0（坑档案 #7）
    if (v && v.getAttribute('data-src') !== file) {
      dropVideo(box)
      v = null
    }
    if (!v) {
      v = document.createElement('video')
      v.muted = true
      v.setAttribute('muted', '')
      v.loop = true
      v.playsInline = true
      v.setAttribute('playsinline', '')
      v.preload = 'auto'
      v.setAttribute('data-wp-zone-index', String(index))
      armZoneVideoStall(v)
      v.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;background:transparent'
      // 解码不出来的片子（比如 MPEG-4 Part 2 / mp4v：容器能读、但 Chromium 没有这个解码器）
      // 表现是 loadeddata 正常、videoWidth 却是 0，屏幕一片黑。这里留一条日志，别让它是静默失败。
      v.addEventListener('loadeddata', function () {
        if (v.videoWidth === 0) {
          wpLog('zone video decodes to 0x0 (codec unsupported?): ' + String(v.getAttribute('data-src') || ''), 'zone-video')
        }
      })
      // 播完再换：只在这块当前确实是 ended 模式时才推进（模式可能在列表里改过）
      v.addEventListener('ended', function () {
        var cfg = state.cfg
        var bag = cfg && cfg.layoutZones && cfg.layoutZones[cfg.layout]
        var zz = Array.isArray(bag) && typeof index === 'number' ? bag[index] : null
        if (!zz) return
        var mode = zz.videoRotateMode === 'time' || zz.videoRotateMode === 'ended' ? zz.videoRotateMode : 'off'
        if (mode !== 'ended') return
        if (advanceZoneVideo(index, 1)) {
          try { paintZones() } catch (e) {}
        }
      })
      box.appendChild(v)
    }
    var url = BASE + '/wallpaper/media?src=' + encodeURIComponent(file)
    if (v.getAttribute('data-src') !== file) {
      v.setAttribute('data-src', file)
      v.src = url
      try { v.load() } catch (e) {}
    }
    v.loop = zone.videoRotateMode !== 'ended'
    // 每格视频也吃这一块的"适配"（zone.fit，缺省回落全局）
    applyVideoFit(v, zoneFit(zone))
    if (v.paused) {
      var pr = v.play()
      if (pr && pr.catch) pr.catch(function () {})
    }
  }

  // ---------- 分区柔边（两条缝，两套独立参数，互不共享）----------
  // ① 竖条（seam='v'）：侧栏/主区那条竖缝 ← 聊天区左沿；双分区、三分区共用同一套
  // ② 横条（seam='h'）：三分区里 246 那条横缝 ← 工作区上沿；只有三分区有这一条
  // 两套各有自己的 开关(=宽度 0)/宽度/颜色/强度：改竖条绝不动横条，反之亦然。
  // 每套只用一个节点、一条对称渐变（透明→色→透明）骑在缝上：两侧一起软，零跨区共享元素。
  // 为了让带子能画到盒子外面，这两个盒子的 overflow 改成 visible（代价见说明书 §9 第 88 条）。
  // 聊天区的图往上"续接"进标题栏 40px，所以竖条还要在标题栏条里补同一条带子的上半段。
  var edgeFadePreview = { v: null, h: null }
  // 预览时颜色/强度也要立刻生效（光传宽度不够，拖动强度就看不到变化）
  var edgeFadePreviewStyle = { v: null, h: null }
  function edgeFadeKeys(seam) {
    return seam === 'h'
      ? { w: 'fadeH', c: 'fadeHColor', a: 'fadeHAlpha' }
      : { w: 'fadeV', c: 'fadeVColor', a: 'fadeVAlpha' }
  }
  function edgeFadePx(seam) {
    var pv = edgeFadePreview[seam === 'h' ? 'h' : 'v']
    if (pv !== null && pv !== undefined) return pv
    return Math.round(Number(state.cfg && state.cfg[edgeFadeKeys(seam).w]) || 0)
  }
  function edgeFadeRgba(seam, k) {
    var ks = edgeFadeKeys(seam)
    var ov = edgeFadePreviewStyle[seam === 'h' ? 'h' : 'v']
    var m = /^#?([0-9a-f]{6})$/i.exec(String((ov && ov.color) || (state.cfg && state.cfg[ks.c]) || ''))
    var n = m ? parseInt(m[1], 16) : 0xffffff
    var a = ov && typeof ov.alpha === 'number' ? ov.alpha : Number(state.cfg && state.cfg[ks.a])
    if (!isFinite(a)) a = 0.45
    a = Math.max(0, Math.min(1, a)) * k
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')'
  }
  // 角色 → 骑在哪条缝上。只认这三块里的两块，其余(null)不画。
  function edgeFadeSides(role) {
    if (role === 'main') return { left: 1 }
    if (role === 'bottom') return { top: 1 }
    return null
  }
  // 对称渐变：两端透明、缝的中央最浓（w 是"每侧"宽度，整条带宽 2w）
  function edgeFadeCss(sides, w, seam) {
    var c = edgeFadeRgba(seam, 1)
    var t = edgeFadeRgba(seam, 0)
    if (sides.left) return 'linear-gradient(to right,' + t + ',' + c + ',' + t + ')'
    if (sides.right) return 'linear-gradient(to left,' + t + ',' + c + ',' + t + ')'
    if (sides.top) return 'linear-gradient(to bottom,' + t + ',' + c + ',' + t + ')'
    if (sides.bottom) return 'linear-gradient(to top,' + t + ',' + c + ',' + t + ')'
    return ''
  }
  // 带子的几何：竖缝 → 向左跨 w、宽 2w；横缝 → 向上跨 w、高 2w
  function edgeFadeGeom(sides, w) {
    if (sides.left) return { top: '0px', bottom: '0px', left: (-w) + 'px', right: 'auto', width: (2 * w) + 'px', height: 'auto' }
    if (sides.right) return { top: '0px', bottom: '0px', left: 'auto', right: (-w) + 'px', width: (2 * w) + 'px', height: 'auto' }
    if (sides.top) return { top: (-w) + 'px', bottom: 'auto', left: '0px', right: '0px', width: 'auto', height: (2 * w) + 'px' }
    if (sides.bottom) return { top: 'auto', bottom: (-w) + 'px', left: '0px', right: '0px', width: 'auto', height: (2 * w) + 'px' }
    return null
  }
  function applyEdgeFade(box, sides, seam) {
    if (!box) return
    // 只认我们自己的分区图层：DSH 自己的元素也有 data-slot，裸选择器会让柔边跑到聊天窗/输入框上
    if (!box.closest('[data-dsh-zone-layer]')) return
    var el = box.querySelector(':scope > .dsh-edge-fade')
    var w = edgeFadePx(seam)
    if (!(w > 0) || !sides) {
      if (el && el.parentNode) el.parentNode.removeChild(el)
      // 关掉时把裁切还回去（cssText 里原本是 hidden，清掉内联就回落）
      try { box.style.removeProperty('overflow') } catch (e) {}
      return
    }
    if (!el) {
      el = document.createElement('div')
      el.className = 'dsh-edge-fade'
      el.setAttribute('aria-hidden', 'true')
      box.appendChild(el)
    }
    var g = edgeFadeGeom(sides, w)
    if (g) {
      // 带子要骑到盒子外面，盒子的 overflow:hidden 必须让开（说明书 §9 第 88 条有风险说明）
      box.style.setProperty('overflow', 'visible', 'important')
      var st = el.style
      st.setProperty('top', g.top, 'important')
      st.setProperty('bottom', g.bottom, 'important')
      st.setProperty('left', g.left, 'important')
      st.setProperty('right', g.right, 'important')
      st.setProperty('width', g.width, 'important')
      st.setProperty('height', g.height, 'important')
    }
    // 必须内联 important：ensureTransparentStyle 里有一条
    // `[class*="sidebarCol"] *{background-image:none !important}` 会把侧栏里所有后代的背景
    // 强杀成 none。工作区正好在侧栏里，所以普通内联声明会被它吃掉（2026-11-27 的根因）。
    el.style.setProperty('background', edgeFadeCss(sides, w, seam), 'important')
  }

  // 竖条（聊天区左沿）不能挂在那块盒子里：centerCol 是 overflow:hidden，
  // 向左跨出去的那半条会被父容器裁掉（2026-11-27 报的"另一边没显示"）。
  // 所以它挂到 body 的 fixed 层，位置按主区真实几何算；z-index -1，仍在界面之下。
  // 它从 y=0 一直盖到主区底部，所以标题栏那 40px 也一并覆盖，不再另补一条。
  function applyVerticalBand() {
    var lay = zoneLayout()
    var mainEl = document.querySelector('[data-dsh-zone-layer="main"][data-layout="' + lay + '"]')
    var w = edgeFadePx('v')
    var el = document.getElementById(EDGE_V_ID)
    var kill = function () { if (el && el.parentNode) el.parentNode.removeChild(el) }
    if (!(w > 0) || !mainEl) return kill()
    var r = mainEl.getBoundingClientRect()
    if (!(r.height > 0) || !(r.width > 0)) return kill()
    if (!el) {
      el = document.createElement('div')
      el.id = EDGE_V_ID
      el.setAttribute('aria-hidden', 'true')
      el.style.cssText = 'position:fixed;pointer-events:none;z-index:-1'
      document.body.appendChild(el)
    }
    el.style.setProperty('left', Math.round(r.left - w) + 'px', 'important')
    el.style.setProperty('top', '0px', 'important')
    el.style.setProperty('width', (2 * w) + 'px', 'important')
    el.style.setProperty('height', Math.round(r.top + r.height) + 'px', 'important')
    el.style.setProperty('background', edgeFadeCss({ left: 1 }, w, 'v'), 'important')
  }

  // 只重刷柔边，不重画图片/视频（预览、改颜色时用；整块重绘交给 paintZones）
  function applyEdgeFades() {
    cleanStrayEdgeFade()
    var lay = zoneLayout()
    applyVerticalBand()
    var sb = document.querySelector('[data-dsh-zone-layer="sidebar"][data-layout="' + lay + '"]')
    if (sb) {
      var kids = sb.querySelectorAll(':scope > [data-slot]')
      for (var i = 0; i < kids.length; i++) {
        // 横条只在三分区存在（slot1 = 工作区）；双分区侧栏是一整块，没有任何一条要淡
        var isHz = lay === 'triple' && i === 1
        applyEdgeFade(kids[i], edgeFadeSides(isHz ? 'bottom' : 'top'), 'h')
      }
    }
  }

  // 清掉误挂的柔边节点：只允许活在我们的分区图层里。
  // 2026-11-27 报的问题：预览用裸 [data-slot] 找盒子，DSH 自己也有这个属性，
  // 于是聊天窗、输入框这些元素上全被塞了一个 inset:0 的渐变层。
  function cleanStrayEdgeFade() {
    var all = document.querySelectorAll('.dsh-edge-fade')
    for (var i = 0; i < all.length; i++) {
      var el = all[i]
      if (el.parentNode && !el.closest('[data-dsh-zone-layer]')) el.parentNode.removeChild(el)
    }
  }

  // 一个分区格子：容器 + 背景/视频。role 决定它淡哪条边（main=左沿 / bottom=上沿 / 其它不淡）
  function paintSlot(box, zone, index, topEdge, role) {
    if (!box) return
    var seam = role === 'bottom' ? 'h' : 'v'
    // 竖条不挂在盒子上（会被 centerCol 裁掉），由 applyVerticalBand() 挂在 body 层；
    // 这里传 null 只是把盒子上可能残留的旧带子清掉。
    var sides = role === 'main' ? null : edgeFadeSides(role)
    if (!zoneOwnList(index, zone.kind).length) {
      dropVideo(box)
      paintZoneImage(box, zone, '', topEdge)
      box.style.display = 'none'
      applyEdgeFade(box, sides, seam)
      return
    }
    box.style.display = ''
    if (zone.kind === 'video' && zone.videoCurrent) {
      paintZoneImage(box, zone, '', topEdge)
      fillZoneVideo(box, zone, zone.videoCurrent, index)
    } else {
      dropVideo(box)
      paintZoneImage(box, zone, zone.imageCurrent, topEdge)
    }
    // 放在最后：ensureZoneImageLayers 首次会 replaceChildren，先挂会被清掉
    applyEdgeFade(box, sides, seam)
  }

  // 侧栏上下分割线：固定像素（正好在「任务/频道」那一行下面），不做运行时测量
  var SIDEBAR_SPLIT_PX = 246
  function hideSingleLayers() {
    var root = document.getElementById(ROOT_ID)
    if (root) root.style.display = 'none'
    var gv = document.getElementById(VIDEO_ID)
    if (gv) {
      try { gv.pause() } catch (e) {}
      gv.classList.remove('on')
      if (gv.parentNode) gv.parentNode.removeChild(gv)
    }
  }

  // 清掉旧引擎留下的 body 级图层（dsh-wallpaper-zones*），否则它会把整窗盖住
  function dropLegacyZoneLayers() {
    var stale = document.querySelectorAll('[id^="dsh-wallpaper-zones"]')
    for (var i = 0; i < stale.length; i++) {
      var el = stale[i]
      if (el && el.parentNode) el.parentNode.removeChild(el)
    }
  }
  function paintZones() {
    var cfg = state.cfg
    // tick/zone 定时器会直接调这里，必须自己守一遍手机端开关，
    // 否则窄屏下分区（尤其工作区视频）会被补扫重新画出来，漏到手机端。
    if (!cfg || !cfg.enabled) { removeZones(); return }
    if (isNarrowViewport() && cfg.mobileEnabled !== true) { removeZones(); return }
    try { cleanStrayEdgeFade() } catch (e) {}
    var zones = zoneList()
    var n = zones.length
    // 清掉旧版本（v119 之前）误留在自绘图层上的"被透明化"标记：
    // 那时 patch() 会把分区格子当白底板处理，格子就被打上 data-dsh-wp-bg 并清掉背景图。
    try {
      var ours = document.querySelectorAll('[' + BG_ATTR + '],[' + BDF_ATTR + '],[' + BGIMG_ATTR + ']')
      for (var oi = 0; oi < ours.length; oi++) {
        if (!isOurLayer(ours[oi])) continue
        ours[oi].removeAttribute(BG_ATTR)
        ours[oi].removeAttribute(BDF_ATTR)
        ours[oi].removeAttribute(BGIMG_ATTR)
      }
    } catch (e) {}
    var mainHost = document.querySelector('[class*="centerCol"]')
    var sbHost = document.querySelector('[class*="sidebarCol"]')
    if (!mainHost) return false
    var only = null
    var slotTop = null
    var slotBottom = null
    ensureHost(mainHost)
    dropOtherLayoutLayers()
    var mainLayer = ensureZoneLayerEl('main', mainHost)
    if (mainLayer) {
      mainLayer.style.left = '0'
      mainLayer.style.top = '0'
      mainLayer.style.right = '0'
      mainLayer.style.bottom = '0'
      paintSlot(mainLayer, zones[n - 1], n - 1, true, 'main')
    }
    // 标题栏那一条（y 0..40）：先建容器，等分区几何算完再画（每个布局各一条）
    var tb = ensureZoneLayerEl('titlebar', document.body)
    tb.style.cssText = 'position:fixed;left:0;right:0;top:0;height:40px;z-index:-1;pointer-events:none;overflow:hidden;background:transparent'

    // 侧栏：双分区=一整块；三分区=上下两块
    if (sbHost && n > 1) {
      ensureHost(sbHost)
      var sbLayer = ensureZoneLayerEl('sidebar', sbHost)
      if (sbLayer) {
        sbLayer.style.left = '0'
        sbLayer.style.top = '0'
        sbLayer.style.right = '0'
        sbLayer.style.bottom = '0'
        // 先用"当前布局应该有几个格子"对齐一次：从三分区切到双分区时，
        // 旧代码只认 slot0 存不存在，结果三分区的 slot1 和上下分割尺寸都留着，
        // 双分区看起来还是三分区（2026-11-24 报的问题）。
        var wantSlots = n === 2 ? ['0'] : ['0', '1']
        var haveSlots = []
        for (var ci = 0; ci < sbLayer.children.length; ci++) haveSlots.push(String(sbLayer.children[ci].getAttribute('data-slot')))
        if (haveSlots.join(',') !== wantSlots.join(',')) {
          sbLayer.replaceChildren()
          for (var si = 0; si < wantSlots.length; si++) {
            var d = document.createElement('div')
            d.setAttribute('data-slot', wantSlots[si])
            d.style.cssText = 'position:absolute;left:0;right:0;overflow:hidden'
            sbLayer.appendChild(d)
          }
        }
        if (n === 2) {
          only = sbLayer.querySelector('[data-slot="0"]')
          only.style.cssText = 'position:absolute;left:0;right:0;top:0;bottom:0;overflow:hidden'
          paintSlot(only, zones[0], 0, true, 'side')
        } else {
          var splitPx = SIDEBAR_SPLIT_PX
          slotTop = sbLayer.querySelector('[data-slot="0"]')
          slotBottom = sbLayer.querySelector('[data-slot="1"]')
          slotTop.style.cssText = 'position:absolute;left:0;right:0;top:0;overflow:hidden;height:' + splitPx + 'px'
          slotBottom.style.cssText = 'position:absolute;left:0;right:0;bottom:0;overflow:hidden;top:' + splitPx + 'px'
          paintSlot(slotTop, zones[0], 0, true, 'top')
          paintSlot(slotBottom, zones[1], 1, false, 'bottom')
        }
      }
    } else {
      var dead = zoneLayerEl('sidebar')
      if (dead && dead.parentNode) dead.parentNode.removeChild(dead)
    }
    // 标题栏：按每个分区的真实几何续接（图片/视频都是同一块画面延伸上去）
    try {
      var tbZones = []
      var makeDesc = function (zone, el, role) {
        if (!el) return null
        var r = el.getBoundingClientRect()
        if (!(r.width > 0) || !(r.height > 0)) return null
        // 竖条现在挂在 body 的 fixed 层（applyVerticalBand），从 y=0 起就覆盖，标题栏不用再补
        return {
          kind: zone.kind,
          file: zone.kind === 'video' ? zone.videoCurrent : zone.imageCurrent,
          fit: zoneFit(zone),
          videoEl: zone.kind === 'video' ? el.querySelector('video') : null,
          topEdge: r.top <= 41,
          rect: { left: r.left, top: r.top, width: r.width, height: r.height },
        }
      }
      if (sbHost && n > 1) {
        if (n === 2) {
          var d0 = makeDesc(zones[0], only, 'side')
          if (d0) tbZones.push(d0)
        } else {
          var d0t = makeDesc(zones[0], slotTop, 'top')
          var d1b = makeDesc(zones[1], slotBottom, 'bottom')
          if (d0t) tbZones.push(d0t)
          if (d1b) tbZones.push(d1b)
        }
      }
      var dMain = makeDesc(zones[n - 1], mainLayer, 'main')
      if (dMain) tbZones.push(dMain)
      paintTitlebar(tb, tbZones)
    } catch (e) {}
    // 竖条：body 级 fixed 层，按主区真实几何摆（centerCol 会裁掉盒子外的部分）
    try { applyVerticalBand() } catch (e) {}
    // 每次铺完自检一遍：图被别的样式压掉就当场顶回去（见 verifyZoneImages）
    try { verifyZoneImages() } catch (e) {}
    return true
  }

  function killVideosIn(el) {
    try {
      var vs = el.querySelectorAll('video')
      for (var vi = 0; vi < vs.length; vi++) {
        if (vs[vi]._wpStallCheck) { clearTimeout(vs[vi]._wpStallCheck); vs[vi]._wpStallCheck = 0 }
        try { vs[vi].pause() } catch (e) {}
        try { vs[vi].removeAttribute('src') } catch (e) {}
        try { vs[vi].load() } catch (e) {}
      }
    } catch (e) {}
  }

  function removeZones() {
    dropLegacyZoneLayers()
    // 竖条是 body 级 fixed 层，不属于任何分区图层，得单独摘
    var vBand = document.getElementById(EDGE_V_ID)
    if (vBand && vBand.parentNode) vBand.parentNode.removeChild(vBand)
    // 三个分区图层一起清：侧栏、主区、还有顶部那 40px 的标题栏条（以前漏了它，
    // 三分区切回单分区时顶上会留一条旧图）
    var staleLayers = document.querySelectorAll('[data-dsh-zone-layer]')
    for (var zi = 0; zi < staleLayers.length; zi++) {
      var el = staleLayers[zi]
      killVideosIn(el)
      if (el && el.parentNode) el.parentNode.removeChild(el)
    }
    if (state.zoneTimer) { clearInterval(state.zoneTimer); state.zoneTimer = 0 }
  }

  function startZoneRotation() {
    if (state.zoneTimer) { clearInterval(state.zoneTimer); state.zoneTimer = 0 }
    var cfg = state.cfg
    if (!cfg || cfg.layout === 'single') return
    if (isNarrowViewport() && cfg.mobileEnabled !== true) return
    state.zoneTimer = setInterval(function () {
      if (stale() || !state.cfg || !state.cfg.enabled) return
      var zones = zoneList()
      var changed = false
      state.zoneTicks = state.zoneTicks || {}
      for (var i = 0; i < zones.length; i++) {
        var z = zones[i]
        // 视频块：只支持"时间轮换"；"播完再换"由 video 的 ended 事件驱动（见 fillZoneVideo）
        if (z.kind === 'video') {
          if (z.videoRotateMode !== 'time' || !(z.videoRotateSec > 0)) continue
          if (zonePoolList(i, 'video').length < 2) continue
          var vk = zoneLayout() + '|v' + i
          state.zoneTicks[vk] = (state.zoneTicks[vk] || 0) + 1
          if (state.zoneTicks[vk] < z.videoRotateSec) continue
          state.zoneTicks[vk] = 0
          if (advanceZoneVideo(i, 1)) changed = true
          continue
        }
        var imgPool = zonePoolList(i, 'image')
        if (z.kind !== 'image' || !(z.rotateSec > 0) || imgPool.length < 2) continue
        var ik = zoneLayout() + '|i' + i
        state.zoneTicks[ik] = (state.zoneTicks[ik] || 0) + 1
        if (state.zoneTicks[ik] < z.rotateSec) continue
        state.zoneTicks[ik] = 0
        var idx = imgPool.indexOf(resolveZoneCurrent(i, z, 'image'))
        var nextFile = imgPool[(idx + 1) % imgPool.length]
        z.imageCurrent = nextFile
        // 唯一数据源是 layoutZones[layout][i]；legacy zones 只是镜像。
        // （旧代码只写 cfg.zones，paintZones 读 layoutZones，所以分区轮换其实一直没生效）
        var bag = state.cfg.layoutZones && state.cfg.layoutZones[state.cfg.layout]
        if (Array.isArray(bag) && bag[i]) bag[i] = Object.assign({}, bag[i], { imageCurrent: nextFile })
        changed = true
      }
      if (changed) {
        paintZones()
        try { reportState('zone-rotate') } catch (e) {}
      }
    }, 1000) // 每秒检查一次，按各分区自己的倒计时推进
  }
  // 窗控"自动反相"已拆到 renderer/caption.js（见 PARTS.caption）；没加载完时是空操作。
  function applyCaption(overrideColor) {
    if (PARTS.caption) PARTS.caption.applyCaption(overrideColor)
  }
  function sampleCaptionNow() {
    if (PARTS.caption) PARTS.caption.sampleCaptionNow()
  }

  // 侧栏悬停高亮已拆到 renderer/hover.js（见 PARTS.hover）
  function applyHover() {
    if (PARTS.hover) PARTS.hover.applyHover()
  }
  // 手机/窄屏：默认不显示壁纸（设置页有开关，默认关）
  function isNarrowViewport() {
    try {
      return window.innerWidth <= 820
    } catch (e) {
      return false
    }
  }

  // 每个部件独立 try：一个部件炸了，别的照常出图（故障隔离）。
  // 纪律：paint() 只按顺序"拉起"各部件，不许在这里写任何部件自己的逻辑。
  function paintPart(name, fn) {
    try {
      fn()
    } catch (e) {
      wpLog('part failed: ' + name + ' — ' + String((e && e.message) || e), 'part:' + name)
    }
  }

  // 绘制步骤表：paint() 只按这张表顺序"拉起"各部件，不再在这里写流程。
  // 顺序有依赖：样式 → 单分区图层 → 页面透明 → 覆盖层 → 文字/悬停 → 不透明块回写 → 分区。
  var PAINT_PREFIX = [
    ['base-style', ensureBaseStyle],
    ['transparent-style', ensureTransparentStyle],
    ['zone-style', ensureZoneStyle],
    ['chip-style', applyChipBg],
  ]
  var PAINT_AFTER_LAYERS = [
    ['page-transparent', function () { setPageTransparent(true) }],
    ['caption', function () { applyCaption(); try { sampleCaptionNow() } catch (e) {} }],
    ['hover', applyHover],
    ['opaque-sync', function () { syncOpaque(state.cfg.uiAlpha) }],
    ['text-bg', applyTextBg],
  ]
  // 2.5 秒补扫表：每一行一个部件，失败只记一次（别因为一直失败把日志刷爆）。
  var TICK_STEPS = [
    ['settings-dump', function () {
      if (!state.settingsDump && dshSettingsOpen()) {
        state.settingsDump = true
        reportState('settings-dump')
      }
    }],
    ['heal', function () { if (state.cfg && state.cfg.enabled) heal() }],
    ['chips', function () { markDockChips(); applyChipInline() }],
    ['top-tabs', applyTopTabs],
    ['zones', function () {
      var c = state.cfg
      if (c && c.enabled && (c.layout === 'dual' || c.layout === 'triple')) paintZones()
    }],
  ]
  function tickPart(name, fn) {
    try {
      fn()
    } catch (e) {
      if (!state.tickLog) state.tickLog = {}
      if (!state.tickLog[name]) {
        state.tickLog[name] = true
        try { wpLog('tick failed: ' + name + ' — ' + String((e && e.message) || e), 'tick:' + name) } catch (e2) {}
      }
    }
  }

  function paint() {
    // 清掉之前顶部可行性试验留下的红绿条（老版本注入过，防残留）
    try {
      var feas = document.getElementById('dsh-wp-feastest')
      if (feas && feas.parentNode) feas.parentNode.removeChild(feas)
    } catch (e) {}
    var cfg = state.cfg
    if (!cfg || !cfg.enabled) return clear()
    if (isNarrowViewport() && cfg.mobileEnabled !== true) return clear()
    for (var pi = 0; pi < PAINT_PREFIX.length; pi++) paintPart(PAINT_PREFIX[pi][0], PAINT_PREFIX[pi][1])
    var refs = null
    paintPart('single-layers', function () {
      refs = ensureLayers()
      refs.root.style.filter = cfg.blur > 0 ? 'blur(' + cfg.blur + 'px)' : 'none'
      refs.root.style.transform = cfg.blur > 0 ? 'scale(1.06)' : ''
      refs.mask.style.backgroundColor = 'rgba(255,255,255,' + cfg.maskAlpha + ')'
    })
    for (var ai = 0; ai < PAINT_AFTER_LAYERS.length; ai++) paintPart(PAINT_AFTER_LAYERS[ai][0], PAINT_AFTER_LAYERS[ai][1])

    // 双分区 / 三分区：只走分区渲染，绝不回退到单分区（回退正是"突然全屏视频"的来源）
    if (cfg.layout === 'dual' || cfg.layout === 'triple') {
      paintPart('hide-single', hideSingleLayers)
      paintPart('zones', paintZones)
      return
    }
    paintPart('drop-zones', removeZones)

    // 单分区：图层没建起来就到此为止，别让后面的代码在 null 上崩
    if (!refs) return

    // 视频模式：图片层让位，改用 <video>（同样走 resolveZoneCurrent，和分区一致）
    var vfile = ''
    var zv = singleZone()
    if (zv) vfile = resolveZoneCurrent(0, zv, 'video')
    if (!vfile) vfile = cfg.videoCurrent || ''
    if (cfg.activeKind === 'video' && vfile) {
      refs.root.style.display = 'none'
      showVideo(vfile)
      return
    }
    refs.root.style.display = ''
    hideVideo()

    var file = currentFile()
    if (!file) {
      refs.a.style.backgroundImage = 'none'
      refs.b.style.backgroundImage = 'none'
      return
    }
    var isA = state.showing === 'a'
    var showing = isA ? refs.a : refs.b
    // 必须比完整路径：以前只比 encodeURIComponent(file) 的前 24 个字符，
    // 同一文件夹（内置图库就是同一个文件夹）里的两张图前缀完全相同 → 永远判定"已经在显示"，
    // 表现就是选了新图、保存了，背景不换（2026-11-24 报的问题）。
    var already = showing.style.backgroundImage.indexOf(encodeURIComponent(file)) >= 0
    if (!already) showImage(file, false)
  }

  // 切会话 / 换工作区后 DOM 会重建：层可能被摘掉、新容器又是不透明的。
  // 这里常驻观察，防抖后重新铺一遍（不重建图片，除非层没了）。
  function heal(force) {
    if (stale()) return
    var cfg = state.cfg
    if (!cfg || !cfg.enabled) return
    var root = document.getElementById(ROOT_ID)
    if (!root || !document.getElementById(MASK_ID) || !root.querySelector('.dsh-wp-img')) {
      paint()
      return
    }
    if (!document.body.contains(root)) {
      document.body.insertBefore(root, document.body.firstChild)
    }
    if (!shouldTransparentize()) {
      unpatchAll()
      setPageTransparent(false)
      return
    }
    setPageTransparent(true)
    // 全量透明化要扫整棵 DOM，很贵；tick 触发的 heal 每 4 次跑一次，
    // 真正有 DOM 变动（watch）时 force=true 立即跑。
    state.opaqueTick = (state.opaqueTick || 0) + 1
    if (force || state.opaqueTick % 4 === 0) syncOpaque(cfg.uiAlpha)
  }

  function watch() {
    if (state.observer) return
    try {
      state.observer = new MutationObserver(function (records) {
        // 聊天内容流式刷新会疯狂触发；那些变动跟"大底色"无关，直接忽略，免得壁纸一直闪
        var relevant = false
        for (var i = 0; i < records.length; i++) {
          var t = records[i].target
          if (!t || t.nodeType !== 1) { relevant = true; break }
          try {
            if (t.closest('[class*="_markdown_"],[class*="_bubble_"]')) continue
          } catch (e) {}
          relevant = true
          break
        }
        if (!relevant) return
        if (state.debounce) clearTimeout(state.debounce)
        state.debounce = setTimeout(function () {
          try { heal(true) } catch (e) {}
        }, 400)
      })
      state.observer.observe(document.body, { childList: true, subtree: true })
    } catch (e) {}
  }

  function clear() {
    try { removeZones() } catch (e) {}
    setPageTransparent(false)
    unpatchAll()
    var root = document.getElementById(ROOT_ID)
    var mask = document.getElementById(MASK_ID)
    if (root && root.parentNode) root.parentNode.removeChild(root)
    if (mask && mask.parentNode) mask.parentNode.removeChild(mask)
    var ids = [STYLE_ID, TRANSPARENT_STYLE_ID, ZONE_STYLE_ID, CHIP_STYLE_ID, 'dsh-wallpaper-caption', TEXTBG_ID, EDGE_V_ID]
    for (var si = 0; si < ids.length; si++) {
      var st = document.getElementById(ids[si])
      if (st && st.parentNode) st.parentNode.removeChild(st)
    }
    if (state.rotTimer) { clearInterval(state.rotTimer); state.rotTimer = 0 }
    if (state.vidTimer) { clearInterval(state.vidTimer); state.vidTimer = 0 }
    var vid = document.getElementById(VIDEO_ID)
    if (vid) {
      try { vid.pause() } catch (e) {}
      try { vid.removeAttribute('src') } catch (e) {}
      try { vid.load() } catch (e) {}
      if (vid.parentNode) vid.parentNode.removeChild(vid)
    }
  }

  function startRotation() {
    if (state.rotTimer) { clearInterval(state.rotTimer); state.rotTimer = 0 }
    var cfg = state.cfg
    if (!cfg || !cfg.enabled) return
    if (cfg.layout === 'dual' || cfg.layout === 'triple') return
    if (cfg.activeKind === 'video') return
    if (cfg.rotateSec < 1 || state.list.length < 2) return
    state.rotTimer = setInterval(function () {
      if (stale()) return
      state.index = (state.index + 1) % state.list.length
      var file = currentFile()
      if (file) showImage(file, true)
    }, cfg.rotateSec * 1000)
  }

  // 临时诊断：每次重载把运行状态写给 Host（data/modules/probe.json），排查"换了没生效"
  // 探针：只在 reload 时写一次，给"肉眼看不到"的问题留证据。
  // 字段就这几组，别再随手往里塞临时字段（以前塞过一堆，后来自己也看不懂）。
  function reportState(extra) {
    try {
      var slots = []
      try {
        var layers = document.querySelectorAll('[data-dsh-zone-layer]')
        var els = []
        for (var li = 0; li < layers.length; li++) {
          var ly = layers[li]
          if (ly.getAttribute('data-dsh-zone-layer') === 'sidebar') {
            for (var si = 0; si < ly.children.length; si++) els.push(ly.children[si])
          } else {
            els.push(ly)
          }
        }
        for (var i = 0; i < els.length; i++) {
          var el2 = els[i]
          var r = el2.getBoundingClientRect()
          var cs = getComputedStyle(el2)
          var bgOf = function (node) {
            if (!node) return '-'
            if (node.tagName === 'CANVAS' || node.querySelector('canvas')) return 'canvas'
            var s = getComputedStyle(node).backgroundImage
            return s && s !== 'none' ? 'url' : 'none'
          }
          var parts = []
          var la = el2.querySelector('[data-wp-layer="a"]')
          var lb = el2.querySelector('[data-wp-layer="b"]')
          if (la || lb) parts.push('a=' + bgOf(la) + ' b=' + bgOf(lb))
          for (var ci = 0; ci < el2.children.length && parts.length < 4; ci++) parts.push(bgOf(el2.children[ci]))
          if (!parts.length) parts.push(bgOf(el2))
          slots.push((el2.id || ('slot' + (el2.getAttribute('data-slot') || '?'))) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) + ' | ' + parts.join(' '))
        }
      } catch (e) { slots = ['err'] }
      var videos = []
      try {
        var vids = document.querySelectorAll('[data-dsh-zone-layer] video,#dsh-wallpaper-video')
        for (var vi = 0; vi < vids.length && vi < 4; vi++) {
          var v = vids[vi]
          videos.push(String(v.getAttribute('data-src') || v.getAttribute('src') || '').split(/[\\/]/).pop() + ' rs=' + v.readyState + ' ' + v.videoWidth + 'x' + v.videoHeight + ' paused=' + v.paused + ' of=' + getComputedStyle(v).objectFit + ' rate=' + v.playbackRate + ' t=' + Number(v.currentTime || 0).toFixed(2))
        }
      } catch (e) { videos = ['err'] }
      var chips = null
      try {
        var stats = document.querySelector('[data-dsh-wp-dock="stats"]')
        var ctx = document.querySelector('[data-dsh-wp-dock="ctx"]')
        var wrap = document.querySelector('[class*="_actions"] [class*="_endInfo"]')
        var cs2 = function (node) { return node ? getComputedStyle(node).backgroundColor : null }
        chips = { stats: cs2(stats), ctx: cs2(ctx), endInfo: cs2(wrap), tail: stats ? getComputedStyle(stats, '::after').width : null, on: !!document.getElementById(CHIP_STYLE_ID) }
      } catch (e) { chips = 'err' }
      var body = {
        at: new Date().toISOString(),
        v: VERSION,
        layout: state.cfg ? state.cfg.layout : null,
        enabled: state.cfg ? state.cfg.enabled : null,
        activeKind: state.cfg ? state.cfg.activeKind : null,
        zoneGeom: (function () {
          try {
            var out = []
            var els = document.querySelectorAll('[data-dsh-zone-layer="sidebar"] [data-slot],[data-dsh-zone-layer="main"]')
            for (var i = 0; i < els.length; i++) {
              var el = els[i]
              var r = el.getBoundingClientRect()
              var layer = el.querySelector('[data-wp-layer="a"]')
              var cs = layer ? getComputedStyle(layer) : null
              out.push({
                slot: el.getAttribute('data-slot') || 'main',
                top: Math.round(r.top), height: Math.round(r.height),
                layerTop: layer ? layer.style.getPropertyValue('top') : null,
                layerHeight: layer ? layer.style.getPropertyValue('height') : null,
                bgSize: cs ? cs.backgroundSize : null,
              })
            }
            return out
          } catch (e) { return 'err' }
        })(),
        tabPatched: (function () { try { return document.querySelectorAll('[data-dsh-wp-tab]').length } catch (e) { return -1 } })(),
        titleTag: (function () { try { var tb = zoneLayerEl('titlebar'); return tb ? tb.getAttribute('data-wp-titlepic') : null } catch (e) { return 'err' } })(),
        feasLeft: !!document.getElementById('dsh-wp-feastest'),
        singleBg: (function () {
          try {
            var rootEl = document.getElementById(ROOT_ID)
            var onEl = rootEl ? rootEl.querySelector('.dsh-wp-img.on') : null
            var bgs = onEl ? String(onEl.style.backgroundImage || '') : ''
            if (!bgs || bgs === 'none') return ''
            var m = bgs.match(/src=([^&")]+)/)
            return decodeURIComponent(m ? m[1] : bgs.slice(0, 160))
          } catch (e) { return '' }
        })(),
        gate: (function () {
          try {
            return {
              chat: chatVisible(),
              settingsOpen: dshSettingsOpen(),
              should: shouldTransparentize(),
              patched: document.querySelectorAll('[' + BG_ATTR + '],[' + BDF_ATTR + ']').length,
            }
          } catch (e) { return 'err' }
        })(),
        zoneRuntime: (function () {
          try {
            var zs = zoneList()
            var out = []
            for (var zi = 0; zi < zs.length; zi++) {
              out.push({
                i: zi,
                kind: zs[zi].kind,
                file: String(zs[zi].imageCurrent || zs[zi].videoCurrent || '').split(/[\\/]/).pop(),
                rotateSec: zs[zi].rotateSec,
                tick: (state.zoneTicks && state.zoneTicks[zoneLayout() + '|i' + zi]) || 0,
              })
            }
            return out
          } catch (e) { return 'err' }
        })(),
        zones: (function () {
          try {
            var out = []
            var list = layoutZones()
            for (var zi = 0; zi < list.length; zi++) {
              var z = list[zi] || {}
              out.push({ i: zi, kind: z.kind || null, fit: z.fit || null, file: String(z.imageCurrent || z.videoCurrent || '').split(/[\\/]/).pop() || '' })
            }
            return out
          } catch (e) { return 'err' }
        })(),
        slots: slots,
        videos: videos,
        chips: chips,
        caption: (function () {
          try {
            return {
              mode: state.cfg ? state.cfg.captionMode : null,
              sample: PARTS.caption ? PARTS.caption.getSample() : null,
              err: PARTS.caption ? PARTS.caption.getErr() : null,
            }
          } catch (e) { return 'err' }
        })(),
        parts: Object.keys(PARTS),
        hoverStyle: !!document.getElementById('dsh-wallpaper-hover'),
        textBgStyle: !!document.getElementById(TEXTBG_ID),
        textBgCfg: (function () { try { return JSON.parse(JSON.stringify(state.cfg && state.cfg.textBg)) } catch (e) { return 'err' } })(),
        textBgPart: !!PARTS.textbg,
        stateApplied: state.stateApplied || 0,
        heal: state.healCount || 0,
        extra: extra || null,
      }
      fetch(BASE + '/modules/probe/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).catch(function () {})
    } catch (e) {}
  }
  function fetchDefaults() {
    if (state.defaultsOk) return Promise.resolve(DEFAULTS)
    return fetch('/settings-hub/wallpaper-defaults.json', { cache: 'no-store' })
      .then(function (r) { return r.json() })
      .then(function (data) {
        if (data && typeof data === 'object' && !Array.isArray(data)) {
          Object.keys(DEFAULTS).forEach(function (k) { delete DEFAULTS[k] })
          Object.assign(DEFAULTS, data)
          state.defaultsOk = true
        }
        return DEFAULTS
      })
      .catch(function (e) { wpLog('defaults fetch failed: ' + String((e && e.message) || e), 'boot'); return DEFAULTS })
  }
  function reload() {
    state.healCount = 0
    edgeFadePreview = { v: null, h: null } // 预览只在拖动期间有效，任何一次 reload 都回到磁盘配置
    edgeFadePreviewStyle = { v: null, h: null }
    return fetchDefaults().then(function () { return Promise.all([fetchConfig(), fetchState()]) }).then(function (res) {
      var raw = res[0]
      var cached = res[1]
      var prevCur = snapshotZoneCurrents()
      state.cfg = normalize(raw)
      recordDiskCurrents()
      restoreZoneCurrents(prevCur)
      // 兼容老格式（只有当前布局）与新的 layouts 多布局格式
      state.cachedLayouts = (cached && cached.layouts && typeof cached.layouts === 'object')
        ? cached.layouts
        : (cached && cached.layout ? (function () { var o = {}; o[cached.layout] = { zones: cached.zones || {}, single: cached.single || {} }; return o })() : {})
      state.stateApplied = 0
      // 整页级设置（文字底色/窗控/小字块/手机端/悬停等）是全局唯一，不再按布局覆盖
      applyCachedState(cached)
      syncSingleZoneToGlobals()
      // v2：图片池的清单优先；v1 老配置退回 cfg.list
      var poolList = state.cfg.pools && state.cfg.pools.image && state.cfg.pools.image.list
      state.list = Array.isArray(poolList) && poolList.length ? poolList.slice() : state.cfg.list.slice()
      if (!state.list.length && state.cfg.current) state.list = [state.cfg.current]
      if (state.index >= state.list.length) state.index = 0
      paintPart('hover', applyHover) // hover 高亮是独立开关，壁纸关了也留着
      if (!state.cfg.enabled) {
        clear()
        paintPart('text-bg', applyTextBg) // 文字底色是独立开关：壁纸关了也留着
        return state.cfg
      }
      var navAt = Number(state.cfg.videoNavAt) || 0
      if (state.lastNavAt === undefined) state.lastNavAt = navAt
      paintPart('paint', paint)
      paintPart('watch', watch)
      paintPart('rotation', startRotation)
      paintPart('zone-rotation', startZoneRotation)
      paintPart('video-rotation', startVideoRotation)
      // 设置页点了「上一个/下一个」但跨窗口调用没成功时，靠配置里的时间戳兜底执行
      if (navAt && navAt !== state.lastNavAt) {
        state.lastNavAt = navAt
        paintPart('video-nav', function () {
          if (state.cfg.videoNavDir === 'prev') prevVideo()
          else nextVideo()
        })
      }
      paintPart('probe', function () { reportState('after-reload') })
      paintPart('state-flush', function () { scheduleFlush(3000) })
      setTimeout(function () { try { reportState('settled') } catch (e) {} }, 3500)
      return state.cfg
    }).catch(function (e) {
      wpLog('reload failed: ' + String((e && e.message) || e), 'reload')
    })
  }

  window.addEventListener('message', function (event) {
    var data = event && event.data
    if (!data || typeof data !== 'object') return
    if (data.type === 'dsh-wallpaper:reload') reload()
    else if (data.type === 'dsh-wallpaper:off') { if (state.cfg) state.cfg.enabled = false; clear() }
  })

  document.addEventListener('visibilitychange', function () {
    var el = document.getElementById(VIDEO_ID)
    // 分区视频：窗口隐藏时全部暂停（否则最小化后还在解码，风扇一直转）
    try {
      var zoneVids = document.querySelectorAll('[data-dsh-zone-layer] video')
      for (var zi = 0; zi < zoneVids.length; zi++) {
        if (document.hidden) zoneVids[zi].pause()
        else if (zoneVids[zi].paused) zoneVids[zi].play().catch(function () {})
      }
    } catch (e) {}
    if (document.hidden) { try { flushState(true) } catch (e) {} }
    if (!el) return
    if (document.hidden) { try { el.pause() } catch (e) {} } else resumeVideo()
  })
  // 分区视频看门狗：只做 2 分钟兜底（窗口可见/聚焦时另有立即恢复），不要每个 tick 都 play 一次
  setInterval(function () {
    if (stale() || document.hidden) return
    try { ensureZoneVideosPlaying() } catch (e) {}
  }, 120000)
  window.addEventListener('focus', function () { try { ensureZoneVideosPlaying() } catch (e) {} })
  window.addEventListener('beforeunload', function () { try { flushState(true) } catch (e) {} })
  window.addEventListener('blur', function () {
    var el = document.getElementById(VIDEO_ID)
    if (el) { try { el.pause() } catch (e) {} }
  })
  window.addEventListener('focus', resumeVideo)

  var resizeTimer = 0
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer)
    resizeTimer = setTimeout(function () {
      if (state.cfg && state.cfg.enabled) {
        try {
          if (state.cfg && (state.cfg.layout === 'dual' || state.cfg.layout === 'triple')) paintZones()
          else paint()
        } catch (e) {}
      }
    }, 300)
  })

  window.addEventListener('resize', function () {
    if (state.cfg && state.cfg.enabled) syncOpaque(state.cfg.uiAlpha)
  })

  window.__dshWallpaper = {
    version: VERSION,
    reload: reload,
    off: clear,
    debug: function () {
      var root = document.getElementById(ROOT_ID)
      var patched = document.querySelectorAll('[' + BG_ATTR + ']')
      return {
        layer: !!root,
        image: !!(root && root.querySelector('.dsh-wp-img.on') && root.querySelector('.dsh-wp-img.on').style.backgroundImage),
        patched: patched.length,
        bodyTransparent: getComputedStyle(document.body).backgroundColor === 'rgba(0, 0, 0, 0)',
        uiAlpha: state.cfg ? state.cfg.uiAlpha : null,
        enabled: state.cfg ? state.cfg.enabled : null,
        fit: state.cfg ? state.cfg.fit : null,
        transition: state.cfg ? state.cfg.transition : null,
      }
    },
    // 设置页拖颜色/透明度时实时预览，不用保存
    previewTextBg: function (tb) {
      if (!tb) return applyTextBg({ enabled: false })
      applyTextBg({ enabled: tb.enabled === true, color: tb.color, alpha: tb.alpha, textColor: tb.textColor })
    },
    get config() { return state.cfg },
    previewCaption: function (c) { applyCaption(c || null); },
    previewHover: function () { applyHover(); },
    // 设置页调某一套的宽度/颜色/强度时实时预览：合并成一次重绘（拖滑杆别把主线程打满）
    previewEdgeFade: function (seam, px, color, alpha) {
      var key = seam === 'h' ? 'h' : 'v'
      edgeFadePreview[key] = px === null || px === undefined ? null : Math.min(80, Math.max(0, Math.floor(Number(px) || 0)))
      // 颜色/强度也进预览：只传宽度的话，拖强度看不到任何变化
      edgeFadePreviewStyle[key] = {
        color: /^#[0-9a-f]{6}$/i.test(String(color || '')) ? String(color) : null,
        alpha: isFinite(Number(alpha)) ? Number(alpha) : null,
      }
      if (state.edgeFadeTimer) return
      state.edgeFadeTimer = setTimeout(function () {
        state.edgeFadeTimer = 0
        try { applyEdgeFades() } catch (e) {}
      }, 120)
    },
    next: nextVideo,
    prev: prevVideo,
  }

  // 轮询配置版本：设置页就算没把消息推到（或页面刚重载），配置一变这里也会自己跟上
  var lastRev = 0
  var tick = 0
  function pollRev() {
    if (stale()) return
    tick++
    fetch(BASE + '/wallpaper/rev', { cache: 'no-store' }).then(function (r) { return r.json() }).then(function (d) {
      var rev = Number((d && d.rev) || 0)
      if (!rev) return
      if (!lastRev) { lastRev = rev }
      else if (rev !== lastRev) { lastRev = rev; reload() }
    }).catch(function () {})
    if (tick % 5 === 0) selfUpdate()
  }

  // 自更新：磁盘上的 wallpaper.js 版本比当前新，就自己换掉（不用等设置页推、也不用刷新页面）
  function selfUpdate() {
    if (stale()) return
    fetch('/settings-hub/wallpaper.js', { cache: 'no-store' }).then(function (r) { return r.text() }).then(function (src) {
      var m = /var VERSION = (\d+)/.exec(src)
      if (!m) return
      var disk = Number(m[1])
      if (disk > VERSION) {
        var s = document.createElement('script')
        s.src = '/settings-hub/wallpaper.js?v=' + disk + '.' + Date.now()
        s.async = true
        ;(document.head || document.documentElement).appendChild(s)
      }
    }).catch(function () {})
  }

  reload()
  pollRev()
  setInterval(pollRev, 2000)
  // 每 10 分钟把"现在显示的是哪张"写进 state（省算力，重启最多偏 10 分钟）
  setInterval(function () { if (!stale()) { try { flushState() } catch (e) {} } }, 10 * 60 * 1000)
  // 窗控按钮自动反相：每 4 秒采样一次（省电档；页面隐藏时跳过）
  setInterval(function () { if (!stale()) { try { sampleCaptionNow() } catch (e) {} } }, 4000)
  // 视频/图片都在跑时，隔几秒补扫一次：新冒出来的大底板也能被透明化
  setInterval(function () {
    if (stale() || document.hidden) return
    for (var ti = 0; ti < TICK_STEPS.length; ti++) tickPart(TICK_STEPS[ti][0], TICK_STEPS[ti][1])
  }, 2500)
})()































































































