// 壁纸模块的设置页（跑在设置中心的 iframe 里）
// v2：图片池 / 视频池分开（各扫各的，不共享结果），顶部标签切换两个页面。
// 真正铺到 DSH 界面上的是 Host 注入的 /settings-hub/wallpaper.js。
//
// 网络请求一律走 ./api.js（一个通道一个函数，页面里不许再拼 URL）。
import {
  withTimeout,
  mediaUrl as apiMediaUrl,
  thumbUrl,
  setConfig as apiSetConfig,
  getConfig as apiGetConfig,
  applyLayout as apiApplyLayout,
  zoneSave as apiZoneSave,
  scan as apiScan,
  pickFolder,
  checkPath,
  openPath,
  builtin as apiBuiltin,
  apiDefaults,
  getState as apiGetState,
  rendererVersion as apiRendererVersion,
  flushState as apiFlushState,
  uploadImage,
  saveGeneral as apiSaveGeneral,
  logError,
} from './api.js'
// 图块/文件夹方块的画法在 poolkit.js（纯 DOM，不认识 cfg），这里只负责"选中"之后干什么
import { tile as kitTile, limitRows, folderTile } from './poolkit.js'
// 样式在 styles.js（纯字符串）
import { WALLPAPER_STYLES } from './styles.js'
// 统一设置面板（效果/文字底色/窗控底色/手机端/hover）：依赖从 ctx 显式传入
import { createEffectsPanel } from './panels/effects.js'
import { createGeneralPanel } from './panels/general.js'
import { createZonePanel } from './panels/zone.js'
import { createPoolPanels } from './panels/pool.js'

export function mount(el, api) {
  // 由 Host 现读 page/wallpaper.js 决定（启动时拉一次），这里只是兜底默认值
  let RENDERER_VERSION = 275

  // 默认值唯一来源：/settings-hub/wallpaper-defaults.json（和渲染器同一份）
  const DEFAULTS = {}

  const FITS = [
    ['cover', '铺满裁切'],
    ['contain', '完整显示'],
    ['stretch', '拉伸铺满'],
    ['auto', '原尺寸居中'],
    ['tile', '平铺'],
  ]
  const TRANSITIONS = [
    ['fade', '淡入'],
    ['slide', '推入'],
    ['zoom', '缩放'],
    ['none', '无（硬切）'],
  ]
  const KIND_LABEL = { image: '图片', video: '视频' }
  // 区块显示名：按"屏幕上哪一块"命名，别让人对着 1/2/3 猜。
  // 索引是固定的分区索引，改名字只改这张表：
  //   双分区：分区1=侧边栏（左），分区2=聊天窗口（主区）
  //   三分区：分区1=左上角区（侧栏上半，分割线 246px 以上），分区2=工作区（侧栏下半），分区3=聊天窗口区（主区）
  const ZONE_NAMES = {
    single: ['全部'],
    dual: ['侧边栏', '聊天窗口'],
    triple: ['左上角区', '工作区', '聊天窗口区'],
  }
  function zoneName(i) {
    const arr = ZONE_NAMES[cfg.layout || 'single'] || ZONE_NAMES.single
    return arr[i] || '区块 ' + (i + 1)
  }

  el.innerHTML = `
    <style>${WALLPAPER_STYLES}</style>

    <div class="wp-stage">
      <div class="wp-rail" data-k="rail"></div>
      <div class="wp-stage-main">
        <div data-k="tabs"></div>
        <div data-k="page"></div>
      </div>
    </div>

    <div class="wp-card">
      <div class="wp-head"><h3>开关</h3></div>
      <div class="wp-row">
        <button type="button" class="wp-btn danger" data-act="off">关闭壁纸</button>
        <button type="button" class="wp-btn ghost" data-act="reload" title="只有壁纸没接上时才需要点，页面会闪一下">重新载入界面</button>
      </div>
      <p class="wp-state" data-k="status">—</p>
    </div>
  `

  // 出错就悄悄记一份到宿主，方便排查（不影响用户操作）
  ;(function errorHook() {
    const send = (msg, stack, where) => logError(msg, stack, where)
    window.addEventListener('error', (e) => send(String(e.message || e.error || ''), String((e.error && e.error.stack) || ''), 'settings:window'))
    window.addEventListener('unhandledrejection', (e) => send(String((e.reason && e.reason.message) || e.reason || ''), String((e.reason && e.reason.stack) || ''), 'settings:promise'))
    window.__wpReportError = send
  })()
  // 顶部栏：副标题跟标题同排；保存按钮放右上角
  ;(function topBarTweaks() {
    try {
      const doc = el.ownerDocument
      const topbar = doc.querySelector('.sh-topbar')
      const title = doc.getElementById('sh-title')
      const sub = doc.getElementById('sh-subtitle')
      if (title && sub && title.parentElement) {
        const holder = title.parentElement
        holder.style.display = 'flex'
        holder.style.alignItems = 'baseline'
        holder.style.gap = '10px'
        holder.style.flexWrap = 'wrap'
        sub.style.margin = '0'
        sub.style.fontSize = '12px'
        sub.style.lineHeight = '1.2'
      }
      if (topbar && !topbar.querySelector('[data-act="save-top"]')) {
        const b = doc.createElement('button')
        b.type = 'button'
        b.className = 'wp-btn primary'
        b.setAttribute('data-act', 'save-top')
        b.textContent = '保存并应用'
        b.dataset.label = '保存并应用'
        b.style.marginLeft = 'auto'
        b.style.flex = 'none'
        b.addEventListener('click', () => saveAction(b))
        topbar.appendChild(b)
      }
    } catch (e) {}
  })()

  const $ = (k) => el.querySelector(`[data-k="${k}"]`)
  const page = $('page')
  const rail = $('rail')
  const tabsEl = $('tabs')
  let zoneIdx = 0
  // 'zones' = 分区设置；'general' = 不属于任何分区的通用设置
  let view = 'zones'
  // 用户手动改过"当前图/当前视频"的区块（保存时不能用缓存里的值覆盖他的选择）。
  // 按"布局:格子"存，否则在三分区点过的第 2 块，会连带影响双分区第 2 块的状态同步。
  const touchedZoneRaw = {}
  const touchedZone = new Proxy(touchedZoneRaw, {
    get(target, key) { return target[(cfg.layout || 'single') + ':' + String(key)] },
    set(target, key, value) { target[(cfg.layout || 'single') + ':' + String(key)] = value; return true },
  })
  const statusEl = $('status')
  let alive = true
  let cfg = {}
  // 上一次真正落盘到 settings.json 的布局。切布局本身是暂存的，
  // 但只要做任何"分区级"写入（加文件夹 / 扫描 / 存分区），必须先把布局落盘：
  // 否则 Host 会按 settings 里的旧布局去写 layout-旧.json —— 双分区里加图会跳回三分区就是这个原因。
  let savedLayout = null
  async function ensureLayoutSaved() {
    const target = cfg.layout || 'single'
    if (savedLayout === target) return
    try {
      await apiSetConfig({ layout: target })
      savedLayout = target
    } catch (e) {
      try { logError('ensureLayoutSaved failed: ' + String((e && e.message) || e), '', 'layout') } catch (x) {}
    }
  }
  // cfg 必须是同一个对象：面板里捕获的是引用。换内容时原地改，别重新赋值。
  // 整份替换状态的 replaceCfg 已删除：从 Host 拿回来的数据只合并、不替换界面状态
  function loadCfg(next) {
    const src = next && typeof next === 'object' ? next : {}
    for (const k of Object.keys(cfg)) delete cfg[k]
    Object.assign(cfg, src)
    if (typeof src.builtinRoot === 'string' && src.builtinRoot) builtinRoot = src.builtinRoot
    return cfg
  }
  let builtinRoot = ''
  let scanning = false
  let autoScanTimer = 0
  let autoScanToken = 0
  let poolEditSeq = 0
  const AUTO_SCAN_DELAY = 1500
  function cancelAutoScan() {
    if (autoScanTimer) { clearTimeout(autoScanTimer); autoScanTimer = 0 }
    autoScanToken++
  }
  // 加/删来源：取消挂起的自动扫描，并记一笔编辑序号，扫描结果回来时对比
  function markPoolEdited() {
    poolEditSeq++
    cancelAutoScan()
  }
  function scheduleAutoScan(zone) {
    if (cfg.autoScanOnEnter !== true) return
    cancelAutoScan()
    const my = ++autoScanToken
    autoScanTimer = setTimeout(function () {
      autoScanTimer = 0
      if (my !== autoScanToken || scanning || view !== 'zones') return
      let z = null
      try { z = zoneCfg(zone) } catch (e) { return }
      const media = z && z.kind === 'video' ? 'video' : 'image'
      const useZone = (cfg.layout || 'single') === 'single' ? null : zone
      try { logError('auto-scan kind=' + media + ' zone=' + String(useZone), '', 'auto-scan') } catch (e) {}
      scan(media, useZone)
    }, AUTO_SCAN_DELAY)
  }
  // 通用设置的键白名单：从 /settings-hub/general-keys.json 拉（和 Host 共用同一份），拉不到用兜底
  let GENERAL_KEYS = ['uiAlpha', 'maskAlpha', 'blur', 'fadeV', 'fadeVColor', 'fadeVAlpha', 'fadeH', 'fadeHColor', 'fadeHAlpha', 'mobileEnabled', 'autoScanOnEnter', 'hoverHighlight', 'chipBg', 'captionEnabled', 'captionColor', 'captionMode', 'textBg']
  async function loadGeneralKeys() {
    try {
      const r = await fetch('/settings-hub/general-keys.json', { cache: 'no-store' })
      const d = await r.json()
      if (d && Array.isArray(d.keys) && d.keys.length) GENERAL_KEYS = d.keys
    } catch (e) {}
  }
  // 通用设置有且只有一份（全局）：文字底色/窗控/小字块/手机端/悬停都不按分区存，切分区不变。

  const setStatus = (text) => { if (statusEl) statusEl.textContent = text }

  // 判断"这个路径是不是共享内置库里的"（保存时的当前值归一化、分区卡片都要用）
  function isBuiltinPath(p) {
    const root = builtinRoot || (cfg && cfg.builtinRoot) || ''
    return !!(root && p && String(p).toLowerCase().startsWith(String(root).toLowerCase()))
  }
  // 面板各自为政：分区页 / 视频页的依赖从这里显式交出去
  const { sectionZone } = createZonePanel({ cfg, zoneCfg, zonePool, zoneName, markDirty, setStatus, touchedZone, isSingle: () => (cfg.layout || 'single') === 'single', isBuiltinPath })

  // 每个"布局+格子"一个内置库：当前值读写、选中、上传都走这一格
  function zoneCurrent(kind, zone) {
    const z = zoneCfg(zone)
    if (!z) return ''
    return (kind === 'video' ? z.videoCurrent : z.imageCurrent) || ''
  }
  function pickBuiltin(kind, zone, item) {
    const path = typeof item === 'string' ? item : (item && item.path) || ''
    if (!path) return
    const z = zoneCfg(zone)
    if (z) {
      z.kind = kind === 'video' ? 'video' : 'image'
      if (kind === 'video') z.videoCurrent = path
      else z.imageCurrent = path
    }
    if ((cfg.layout || 'single') === 'single') {
      cfg.current = path
      cfg.activeKind = kind === 'video' ? 'video' : 'image'
    }
    markDirty()
    renderPage()
    setStatus('已选：' + String(path).split(/[\\/]/).pop() + '（点「保存并应用」生效）')
  }
  const builtinFor = (opts) => apiBuiltin(opts)
  const builtinTile = (kind, zone, item, isCurrent) => kitTile({ kind, item, isCurrent, onPick: () => pickBuiltin(kind, zone, item) })
  const uploadBuiltin = async (file, opts) => {
    const buf = await file.arrayBuffer()
    return uploadImage(file.name, buf, opts)
  }

  const { sectionPool, sectionBuiltin } = createPoolPanels({
    cfg, pool, zonePool, persistQuiet, saveZoneQuiet, markPoolEdited, KIND_LABEL,
    getScanning: () => scanning,
    scan, openInExplorer, renderPage, setStatus, ensureSource, addSourceTo, pickFolder, checkPath,
    builtinFor, builtinTile, uploadBuiltin, pickBuiltin, zoneCurrent, zoneName, limitRows, folderTile,
  })

  // 未保存标记：页面上所有"会改壁纸外观"的编辑都只改内存，必须点「保存并应用」才落盘。
  // （以前切图片/视频标签、改适配都会立刻 zone-save，导致只是看一眼就被换了壁纸）
  let dirty = false
  function saveButtons() {
    try { return el.ownerDocument.querySelectorAll('[data-act="save-top"],[data-act="save"]') } catch (e) { return [] }
  }
  function markDirty() {
    if (dirty) return
    dirty = true
    try {
      saveButtons().forEach((b) => {
        b.textContent = '保存并应用 *'
        b.style.borderColor = 'var(--sh-accent)'
        b.style.color = 'var(--sh-accent)'
      })
      setStatus('有未保存的修改 — 点「保存并应用」才生效')
    } catch (e) {}
  }
  function clearDirty() {
    dirty = false
    try {
      saveButtons().forEach((b) => {
        b.textContent = b.dataset.label || '保存并应用'
        b.style.borderColor = ''
        b.style.color = ''
      })
    } catch (e) {}
  }

  // 适配 / 过渡 / 过渡时长是"按区块"的：
  //   单分区页 → 全局 cfg；分区页 → 当前区块 zone.fit / zone.transition / zone.transitionMs（缺省回落全局）
  // 这里只改内存，统一由「保存并应用」落盘（见 markDirty）。
  // 单分区也按「一个子分区」编辑（zone 0），渲染器会在 reload 时把它同步到全局字段
  const effectScope = {
    get multi() { return true },
    // 当前页是图片还是视频：视频页的"适配"里不出现「平铺」
    get kind() {
      const z = zoneCfg(zoneIdx)
      return z && z.kind === 'video' ? 'video' : 'image'
    },
    read(key, fallback) {
      const g = cfg[key] === undefined || cfg[key] === null || cfg[key] === '' ? fallback : cfg[key]
      const z = zoneCfg(zoneIdx)
      const v = z ? z[key] : undefined
      return v === undefined || v === null || v === '' ? g : v
    },
    write(key, value) {
      const z = zoneCfg(zoneIdx)
      if (z) z[key] = value
      markDirty()
    },
  }

  // 效果（适配/过渡）是分区页的；通用设置是独立面板、独立保存通道
  const { sectionEffects } = createEffectsPanel({
    cfg,
    setStatus,
    DEFAULTS,
    FITS,
    TRANSITIONS,
    scope: effectScope,
    markDirty,
  })
  const { sectionMask, sectionEdgeFade, sectionTextBg, sectionCaption, sectionMobile, sectionHover, sectionChipBg, sectionAutoScan } = createGeneralPanel({
    cfg,
    setStatus,
    DEFAULTS,
    markDirty,
  })

  function zoneCount() {
    return cfg.layout === 'triple' ? 3 : cfg.layout === 'dual' ? 2 : 1
  }

  let quietTimer = 0
  let pendingGlobalPatch = null
  let globalFlushPromise = null
  // 每个"布局+格子"各自排队。以前只有一个 pendingZone，300ms 内先后改两块时，前一块的改动会被覆盖丢掉。
  const pendingZones = new Map()
  function scheduleQuietFlush() {
    clearTimeout(quietTimer)
    quietTimer = setTimeout(function () {
      quietTimer = 0
      flushPendingZones().catch(function () {})
      flushPendingGlobal().catch(function () {})
    }, 300)
  }
  // 每条保存记住它属于哪个布局：以前 flush 用当时的 cfg.layout，300ms 内切布局会写错文件
  async function flushPendingZones() {
    if (!pendingZones.size) return
    const batch = [...pendingZones.values()]
    pendingZones.clear()
    for (const item of batch) {
      const lay = item.layout || cfg.layout || 'single'
      try {
        if (lay === (cfg.layout || 'single')) await ensureLayoutSaved()
        const back = await apiZoneSave({ zone: item.zone, data: item.data, layout: lay })
        if (back && back.zone) {
          const cur = layoutBag()[lay]
          if (Array.isArray(cur) && cur[item.zone]) cur[item.zone] = { ...cur[item.zone], ...back.zone }
        }
      } catch (e) {
        try { window.__wpReportError && window.__wpReportError('zone-save failed: ' + String((e && e.message) || e), '', 'zone-save') } catch (x) {}
      }
    }
  }
  // 分区页面走独立的小接口：只存这一个分区，不动上万条的全局配置
  function saveZoneQuiet(zoneIdx, data) {
    const layout = cfg.layout || 'single'
    const key = layout + ':' + zoneIdx
    const prev = pendingZones.get(key)
    pendingZones.set(key, { layout, zone: zoneIdx, data: { ...(prev ? prev.data : {}), ...data } })
    scheduleQuietFlush()
  }

  // 全局设置/全局池：单独排队，和分区保存互不覆盖
  function flushPendingGlobal() {
    if (globalFlushPromise) return globalFlushPromise
    if (!pendingGlobalPatch) return Promise.resolve()
    const patch = pendingGlobalPatch
    pendingGlobalPatch = null
    globalFlushPromise = apiSetConfig(patch && typeof patch === 'object' ? { ...patch } : { ...cfg })
      .then(() => { savedLayout = cfg.layout || 'single' })
      .catch(() => {})
      .finally(() => { globalFlushPromise = null })
    return globalFlushPromise
  }
  function persistQuiet(patch) {
    pendingGlobalPatch = { ...(pendingGlobalPatch || {}), ...(patch && typeof patch === 'object' ? patch : {}) }
    scheduleQuietFlush()
  }
  async function flushAllPending() {
    await flushPendingZones()
    await flushPendingGlobal()
    if (globalFlushPromise) await globalFlushPromise
  }
  function layoutBag() {
    if (!cfg.layoutZones || typeof cfg.layoutZones !== 'object') cfg.layoutZones = {}
    return cfg.layoutZones
  }

  function layoutCount(name) {
    return name === 'triple' ? 3 : name === 'dual' ? 2 : 1
  }

  /** 当前布局自己的分区数组（各布局独立，互不覆盖） */
  function currentZones() {
    const name = cfg.layout || 'single'
    const bag = layoutBag()
    let arr = Array.isArray(bag[name]) ? bag[name] : null
    if (!arr) {
      // legacy：layoutZones 里还没有这个布局时才从老 zones 迁移一次，之后只认 layoutZones
      // legacy：老配置没有 layoutZones 时才从当前布局的镜像迁一次；按本布局的格子数截断，
      // 否则双分区会从三分区镜像里继承出 3 个格子
      const seed = Array.isArray(cfg.zones) ? JSON.parse(JSON.stringify(cfg.zones)) : []
      arr = seed.slice(0, layoutCount(name))
      bag[name] = arr
    }
    while (arr.length < layoutCount(name)) {
      arr.push({
        kind: 'image',
        imageCurrent: cfg.current || '',
        videoCurrent: cfg.videoCurrent || '',
        rotateSec: 0,
        pools: { image: { sources: [] }, video: { sources: [] } },
      })
    }
    return arr
  }

  // 打开设置页时把"渲染器当前真正显示的那张"读回来：卡片显示它，保存时也写它。
  // state 是 10 分钟缓存，超过 60 秒就 ping 一次，让渲染器 reload 时刷新缓存。
  async function syncShownFromState() {
    try {
      let st = await apiGetState()
      const age = st && st.at ? Date.now() - Date.parse(st.at) : Infinity
      let pinged = false
      if (!(age < 60000)) {
        pinged = true
        try { await apiFlushState() } catch (e) {}
        // 渲染器 reload + 落 state 大概要 2–5 秒：轮询等它更新，最多 8 秒
        const before = st && st.at
        for (let i = 0; i < 8; i++) {
          await new Promise((r) => setTimeout(r, 1000))
          const next = await apiGetState()
          if (next && next.at && next.at !== before) { st = next; break }
          st = next || st
        }
      }
      applyStateToCfg(st)
      logError('state-sync age=' + Math.round(age / 1000) + 's ping=' + (pinged ? 'y' : 'n') + ' at=' + String(st && st.at), '', 'state')
    } catch (e) {
      logError('state-sync failed: ' + String((e && e.message) || e), '', 'state')
    }
  }
  function applyStateToCfg(st) {
    try {
      if (!st || !st.zones || st.layout !== (cfg.layout || 'single')) return
      const arr = currentZones()
      for (const k of Object.keys(st.zones)) {
        const rec = st.zones[k]
        const z = arr[Number(k)]
        if (!z || !rec) continue
        for (const kind of ['image', 'video']) {
          const r = rec[kind]
          if (!r || !r.shown) continue
          if (touchedZone[Number(k)] && touchedZone[Number(k)][kind]) continue
          const key = kind === 'video' ? 'videoCurrent' : 'imageCurrent'
          const list = (z.pools && z.pools[kind] && z.pools[kind].list) || []
          if (list.length && list.indexOf(r.shown) < 0) continue
          const curVal = z[key] || ''
          // 配置里现在的值 != 缓存当时的配置值 → 之后被改过，以配置为准
          if (r.config && curVal && curVal !== r.config) continue
          z[key] = r.shown
        }
      }
    } catch (e) {}
  }

  function zoneCfg(i) {
    const arr = currentZones()
    if (!arr[i]) {
      arr[i] = {
        kind: 'image',
        imageCurrent: cfg.current || '',
        videoCurrent: cfg.videoCurrent || '',
        rotateSec: 0,
        pools: { image: { sources: [] }, video: { sources: [] } },
      }
    }
    return arr[i]
  }

  function renderRail() {
    if (!rail) return
    rail.replaceChildren()
    const mkTitle = (text) => {
      const d = document.createElement('div')
      d.className = 'wp-rail-title'
      d.textContent = text
      rail.appendChild(d)
    }
    mkTitle('分区模式')
    ;[
      ['single', '单分区'],
      ['dual', '双分区'],
      ['triple', '三分区'],
    ].forEach(([value, label]) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'wp-rail-btn' + (view === 'zones' && (cfg.layout || 'single') === value ? ' on' : '')
      b.textContent = label
      b.addEventListener('click', async () => {
        cancelAutoScan()
        if (view === 'zones' && (cfg.layout || 'single') !== value) {
          await flushPendingZones().catch(() => {})
          markDirty()
        }
        view = 'zones'
        cfg.layout = value
        zoneIdx = 0
        renderPage()
      })
      rail.appendChild(b)
    })
    mkTitle('通用')
    const g = document.createElement('button')
    g.type = 'button'
    g.className = 'wp-rail-btn' + (view === 'general' ? ' on' : '')
    g.textContent = '页面与文字'
    g.title = '文字底色 / 窗控按钮 / 小字块 / 手机端 / 悬停——不属于任何分区，切分区不会变'
    g.addEventListener('click', () => {
      cancelAutoScan()
      view = 'general'
      renderPage()
    })
    rail.appendChild(g)
  }
  function pool(kind) {
    if (!cfg.pools || typeof cfg.pools !== 'object') cfg.pools = {}
    if (!cfg.pools[kind] || typeof cfg.pools[kind] !== 'object') cfg.pools[kind] = { sources: [], list: [] }
    if (!Array.isArray(cfg.pools[kind].sources)) cfg.pools[kind].sources = []
    if (!Array.isArray(cfg.pools[kind].list)) cfg.pools[kind].list = []
    return cfg.pools[kind]
  }

  // fetchJson / mediaUrl / withTimeout 都在 ./api.js 里，页面只调用、不自己拼 URL
  const mediaUrl = (p) => apiMediaUrl(p)

  function ensureSource(kind, p) {
    if (!p) return
    const sources = pool(kind).sources
    const low = p.toLowerCase()
    if (sources.some((s) => String(s && s.path).toLowerCase() === low)) return
    const looksFile = /\.[a-z0-9]{2,5}$/i.test(p)
    sources.push({ path: p, kind: looksFile ? 'file' : 'folder' })
  }

  // ---------- 渲染 ----------
  // 画法在 poolkit.js；这里只定义"点一下之后"的行为（选中并提示保存）



  function zonePool(kind, zIdx) {
    // 单分区只有「全部」块，池沿用全局池（界面上仍是一张池卡片）
    if ((cfg.layout || 'single') === 'single') return pool(kind)
    const z = zoneCfg(zIdx)
    z.pools = z.pools && typeof z.pools === 'object' ? z.pools : {}
    if (!z.pools[kind] || typeof z.pools[kind] !== 'object') z.pools[kind] = { sources: [], list: [] }
    if (!Array.isArray(z.pools[kind].sources)) z.pools[kind].sources = []
    if (!Array.isArray(z.pools[kind].list)) z.pools[kind].list = []
    return z.pools[kind]
  }

  function addSourceTo(p, path, kind) {
    if (!path) return false
    const low = String(path).toLowerCase()
    if ((p.sources || []).some((s) => String(s && s.path).toLowerCase() === low)) return false
    const looksFile = /\.[a-z0-9]{2,5}$/i.test(path) && !/[\\/]$/.test(path)
    p.sources.push({ path, kind: looksFile ? 'file' : 'folder' })
    return true
  }

  function tabRow(items, active, onPick) {
    const row = document.createElement('div')
    row.className = 'wp-tabs'
    items.forEach((it) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'wp-tab' + (it.value === active ? ' on' : '')
      b.textContent = it.label
      b.addEventListener('click', () => onPick(it.value))
      row.appendChild(b)
    })
    return row
  }



  function renderPage() {
    renderRail()
    page.replaceChildren()
    if (tabsEl) tabsEl.replaceChildren()
    // 通用设置：不跟分区走，也不显示分区标签
    if (view === 'general') {
      const tip = document.createElement('div')
      tip.className = 'wp-hint'
      tip.style.margin = '0 0 10px'
      tip.textContent = '这些设置属于整个界面，不属于任何分区；切换单/双/三分区都不会改变它们。'
      page.appendChild(tip)
      page.appendChild(sectionMask())
      page.appendChild(sectionEdgeFade('v'))
      page.appendChild(sectionEdgeFade('h'))
      page.appendChild(sectionTextBg())
      page.appendChild(sectionCaption())
      page.appendChild(sectionChipBg())
      page.appendChild(sectionMobile())
      page.appendChild(sectionAutoScan())
      page.appendChild(sectionHover())
      return
    }
    const single = (cfg.layout || 'single') === 'single'
    const zone = zoneCfg(zoneIdx)
    const media = zone && zone.kind === 'video' ? 'video' : 'image'
    if (tabsEl) {
      // 所有布局都按「子分区」展示：单分区就是一个「全部」块
      const items = []
      for (let i = 0; i < zoneCount(); i++) items.push({ value: i, label: zoneName(i) })
      tabsEl.appendChild(
        tabRow(items, Math.min(zoneIdx, zoneCount() - 1), (v) => {
          zoneIdx = v
          renderPage()
          scheduleAutoScan(v)
        }),
      )
      tabsEl.appendChild(
        tabRow(
          [
            { value: 'image', label: '图片' },
            { value: 'video', label: '视频' },
          ],
          media,
          (v) => {
            zoneCfg(zoneIdx).kind = v
            markDirty()
            renderPage()
            scheduleAutoScan(zoneIdx)
          },
        ),
      )
    }
    // 单分区图片页保留「内置图库」（拖拽/选内置图），池仍是全局池
    page.appendChild(sectionBuiltin(cfg.layout || 'single', zoneIdx, media))
    page.appendChild(sectionPool(media, single ? null : zoneIdx))
    page.appendChild(sectionZone(zoneIdx, media))
    page.appendChild(sectionEffects())
  }

  // ---------- 行为 ----------
  function openInExplorer(target) {
    if (!target) return
    return openPath(target)
      .then((data) => { setStatus('已在资源管理器打开：' + (data.dir || target)) })
      .catch((error) => setStatus('打开失败：' + String((error && error.message) || error)))
  }

  async function scan(kind, zoneIdx = null) {
    cancelAutoScan()
    if (scanning) return
    const scanLayout = cfg.layout || 'single'
    const scanZone = zoneIdx
    // 以用户"当前看到的这一页"为准，而不是按钮闭包里捕获的 kind：
    // 页面重绘后如果点到旧的扫描按钮，闭包可能还是图片，扫完就像跳到图片页。
    const requestedKind = kind === 'video' ? 'video' : 'image'
    const mediaBefore = (function () { try { const z = scanZone == null ? zoneCfg(0) : zoneCfg(scanZone); return z && z.kind === 'video' ? 'video' : 'image' } catch (e) { return requestedKind } })()
    kind = mediaBefore
    const scanKind = kind
    // 扫描只负责清单，不该改变"图片/视频"这个选择；页面重绘时把滚动位置也保下来，
    // 避免扫描按钮点完页面像跳到隔壁标签（2026-11-26 报的）。
    const scrollEl = (function () {
      let el = page.parentElement
      while (el) {
        try { if (el.scrollHeight > el.clientHeight + 8) return el } catch (e) {}
        el = el.parentElement
      }
      return document.scrollingElement || null
    })()
    const keepScroll = scrollEl ? scrollEl.scrollTop : 0
    const restoreScroll = () => { try { if (scrollEl) scrollEl.scrollTop = keepScroll } catch (e) {} }
    const mediaNow = () => {
      try { const z = scanZone == null ? zoneCfg(0) : zoneCfg(scanZone); return z && z.kind === 'video' ? 'video' : 'image' } catch (e) { return '?' }
    }
    scanning = true
    renderPage()
    restoreScroll()
    try { logError('scan-start kind=' + scanKind + ' requested=' + requestedKind + ' zone=' + String(scanZone) + ' layout=' + scanLayout + ' media=' + mediaNow(), '', 'scan') } catch (e) {}
    setStatus(zoneIdx == null ? `扫描${KIND_LABEL[kind]}池中…（文件夹多会久一点）` : `扫描「${zoneName(zoneIdx)}」的${KIND_LABEL[kind]}池…`)
    try {
      // 分区扫描也是一次分区级写操作：先把暂存中的布局落盘，
      // 否则 Host 按旧布局扫、写的是另一个布局的清单，渲染器还会按旧布局重载（页面/壁纸一起跳）
      if (scanZone != null) await ensureLayoutSaved()
      // 加/删来源是 300ms 防抖保存；扫描前必须全部落盘，否则 Host 扫的是旧文件夹。
      // flush 期间又编辑就再 flush 一次，直到编辑序号稳定。
      let flushedSeq = -1
      for (let guard = 0; guard < 4 && flushedSeq !== poolEditSeq; guard++) {
        flushedSeq = poolEditSeq
        await flushAllPending()
      }
      const editSeqAtRequest = poolEditSeq
      const data = await apiScan(scanZone == null ? { kind } : { kind, zone: scanZone, layout: scanLayout })
      // Host 只回前 300 条做即时展示；完整清单以配置为准，重新读一次
      const fresh = await apiGetConfig()
      if (poolEditSeq !== editSeqAtRequest) {
        setStatus('扫描期间池来源被修改，本次扫描结果已忽略；请再扫描一次')
        return
      }
      if (scanZone == null) {
        if (fresh && fresh.pools) {
          cfg.pools = fresh.pools
          if (typeof fresh.current === 'string') cfg.current = fresh.current
        }
      } else if (fresh) {
        // 只把"这一布局的池清单"合并回来；分区上暂存中的 kind/当前图/fit/轮换等一律保留。
        // 以前直接 cfg.layoutZones = fresh.layoutZones，会把界面上刚切的"图片/视频"暂存状态
        // 按磁盘旧值覆盖 —— 表现就是点扫描跳到另一个标签页（2026-11-25 报的）。
        const lay = scanLayout
        const freshZ = fresh.layoutZones && Array.isArray(fresh.layoutZones[lay]) ? fresh.layoutZones[lay] : null
        const localZ = layoutBag()[lay]
        if (freshZ && Array.isArray(localZ)) {
          for (let i = 0; i < localZ.length; i++) {
            if (!localZ[i]) localZ[i] = {}
            const fz = freshZ[i] || {}
            if (fz.pools && typeof fz.pools === 'object') {
              const lp = localZ[i].pools && typeof localZ[i].pools === 'object' ? localZ[i].pools : {}
              for (const k of ['image', 'video']) {
                if (!fz.pools[k] || typeof fz.pools[k] !== 'object') continue
                const cur = lp[k] && typeof lp[k] === 'object' ? lp[k] : {}
                const next = { ...fz.pools[k] }
                // 来源以界面为准：刚删/刚加的文件夹不能被扫描回来的旧 sources 盖掉
                if (Array.isArray(cur.sources)) next.sources = cur.sources
                lp[k] = next
              }
              localZ[i].pools = lp
            }
          }
        } else if (freshZ) {
          cfg.layoutZones[lay] = freshZ
        }
        if (fresh.pools && typeof fresh.pools === 'object') {
          const lp = cfg.pools && typeof cfg.pools === 'object' ? cfg.pools : {}
          for (const k of ['image', 'video']) {
            if (!fresh.pools[k] || typeof fresh.pools[k] !== 'object') continue
            const cur = lp[k] && typeof lp[k] === 'object' ? lp[k] : {}
            const next = { ...fresh.pools[k] }
            if (Array.isArray(cur.sources)) next.sources = cur.sources
            lp[k] = next
          }
          cfg.pools = lp
        }
        if (typeof fresh.builtinRoot === 'string' && fresh.builtinRoot) builtinRoot = fresh.builtinRoot
      }
      if (!cfg.current && pool(kind).list.length) cfg.current = pool(kind).list[0]
      // 扫描不改变图片/视频选择：显式把用户当时点的那个 kind 放回去。
      // 以前扫描/合并过程中任何一处把 zone.kind 带回旧值，重绘就会跳到隔壁标签。
      if (scanZone != null) {
        const z = zoneCfg(scanZone)
        if (z) z.kind = scanKind
      } else if ((cfg.layout || 'single') === 'single') {
        const z0 = zoneCfg(0)
        if (z0) z0.kind = scanKind
      }
      setStatus(`扫描完成：${data.count} 个${scanKind === 'video' ? '视频' : '图片'}`)
    } catch (error) {
      setStatus('扫描失败：' + String((error && error.message) || error))
    } finally {
      scanning = false
      try { logError('scan-end kind=' + scanKind + ' zone=' + String(scanZone) + ' media=' + mediaNow(), '', 'scan') } catch (e) {}
      renderPage()
      restoreScroll()
    }
  }

  // 内置库根目录（isBuiltinPath 用；具体目录由每张卡片按 layout/zone/kind 自己取）
  async function refreshBuiltinRoot() {
    try {
      const data = await apiBuiltin()
      builtinRoot = data.root || data.dir || ''
    } catch {
      builtinRoot = ''
    }
  }

  async function pushToPage(ensure) {
    let win = null
    try { win = window.parent } catch (e) { win = null }
    if (!win || win === window) return false
    try {
      if (ensure && (!win.__dshWallpaper || win.__dshWallpaper.version !== RENDERER_VERSION)) {
        const doc = win.document
        if (doc) {
          const old = doc.getElementById('dsh-wallpaper-boot')
          if (old && old.parentNode) old.parentNode.removeChild(old)
          const s = doc.createElement('script')
          s.id = 'dsh-wallpaper-boot'
          s.src = '/settings-hub/wallpaper.js?v=' + RENDERER_VERSION
          s.async = true
          ;(doc.head || doc.documentElement).appendChild(s)
          await new Promise((r) => setTimeout(r, 340))
        }
      }
      if (win.__dshWallpaper && win.__dshWallpaper.version === RENDERER_VERSION) {
        await win.__dshWallpaper.reload()
        return true
      }
      win.postMessage({ type: 'dsh-wallpaper:reload' }, '*')
      return false
    } catch (error) {
      return false
    }
  }

  function describeParent() {
    try {
      const pw = window.parent
      const r = pw.__dshWallpaper
      if (!r) return '渲染器未接上'
      const info = typeof r.debug === 'function' ? r.debug() : {}
      return `层=${info.layer ? '有' : '无'} 大底色=${info.patched || 0} 透出=${Math.round((1 - (info.uiAlpha || 0)) * 100)}%`
    } catch {
      return '父页面不可访问'
    }
  }

  // 统一的"写配置 + 推给页面"动作；保存按钮和视频页的切换都走它
  function debugLog(msg) {
    try { window.__wpReportError && window.__wpReportError(String(msg), '', 'commit') } catch (e) {}
  }

  // 保存分发：通用页只走通用通道，不碰布局/分区；分区页仍走 apply-layout
  function saveAction(btn) {
    return view === 'general' ? commitGeneral(btn) : commit(btn)
  }
  async function commitGeneral(btn) {
    const target = btn || saveBtn
    if (target) {
      target.disabled = true
      target.textContent = '保存中…'
    }
    try {
      const patch = {}
      for (const k of GENERAL_KEYS) if (cfg[k] !== undefined) patch[k] = cfg[k]
      const data = await apiSaveGeneral(patch, 8000)
      clearDirty()
      setStatus('通用设置已保存：' + String((data && data.keys && data.keys.join(', ')) || '').slice(0, 80))
      if (target) {
        target.classList.add('ok')
        const old = target.dataset.label || '保存并应用'
        target.textContent = '✓ 已保存'
        setTimeout(() => {
          target.classList.remove('ok')
          target.textContent = old
        }, 1500)
      }
      return true
    } catch (error) {
      setStatus('通用设置保存失败：' + String((error && error.message) || error))
      if (target) target.textContent = (target.dataset.label || '保存并应用') + (dirty ? ' *' : '')
      return false
    } finally {
      if (target) target.disabled = false
    }
  }

  async function commit(btn) {
    cfg.version = 2
    const target = btn || saveBtn
    if (target) {
      target.disabled = true
      target.textContent = '保存中…'
    }
    try {
      debugLog('enter')
      // 只带当前布局的分区，不带万条清单，请求小且不会串线
      cfg.layout = cfg.layout || 'single'
      const zones = currentZones()
      // 保存前把"当前图不在自己池里"的区块修好（换池后第一次保存就落到新池第一张）
      for (const zz of zones) {
        if (!zz) continue
        for (const k of ['image', 'video']) {
          const key = k === 'video' ? 'videoCurrent' : 'imageCurrent'
          const pl = zz.pools && zz.pools[k] && Array.isArray(zz.pools[k].list) ? zz.pools[k].list : []
          // 内置图和普通文件夹图不一样：它不在分区清单里（清单只由扫描写），但它是有效的当前值。
          // 以前这里一律退回 pl[0]，所以三分区/双分区选内置图保存后又被冲回旧图（2026-11-25 报的）。
          if (pl.length && (!zz[key] || (pl.indexOf(zz[key]) < 0 && !isBuiltinPath(zz[key])))) zz[key] = pl[0]
        }
      }
      // 单分区：zone 0 是唯一数据源，保存前把它的字段同步回全局字段（老代码/渲染器还在读这些全局字段）
      if ((cfg.layout || 'single') === 'single' && zones[0]) {
        const z0 = zones[0]
        cfg.activeKind = z0.kind === 'video' ? 'video' : 'image'
        if (z0.imageCurrent) cfg.current = z0.imageCurrent
        if (z0.videoCurrent) cfg.videoCurrent = z0.videoCurrent
        if (z0.fit) cfg.fit = z0.fit
        if (z0.transition) cfg.transition = z0.transition
        if (Number(z0.transitionMs) > 0) cfg.transitionMs = Number(z0.transitionMs)
        cfg.rotateSec = Number(z0.rotateSec) || 0
        if (z0.videoRotateMode === 'off' || z0.videoRotateMode === 'time' || z0.videoRotateMode === 'ended') cfg.videoRotateMode = z0.videoRotateMode
        cfg.videoRotateSec = Number(z0.videoRotateSec) || 0
      }
      layoutBag()[cfg.layout] = zones
      // 请求副本：所有清单都剥掉（Host 那边没带的清单会保留旧文件，不会丢）
      const stripLists = (z) => {
        if (!z || !z.pools) return z
        for (const k of ['image', 'video']) {
          if (z.pools[k] && typeof z.pools[k] === 'object') delete z.pools[k].list
        }
        return z
      }
      const payload = JSON.parse(JSON.stringify({ ...cfg, enabled: true }))
      // zones 只是发给 Host 的派生副本（兼容老字段），配置内存里不再维护镜像
      payload.zones = JSON.parse(JSON.stringify(zones))
      try {
        if (payload.pools) {
          if (payload.pools.image) delete payload.pools.image.list
          if (payload.pools.video) delete payload.pools.video.list
        }
        ;(payload.zones || []).forEach((z) => stripLists(z))
        for (const name of Object.keys(payload.layoutZones || {})) {
          ;(payload.layoutZones[name] || []).forEach((z) => stripLists(z))
        }
      } catch (e) {}
      // 分区保存只写分区相关的键：通用设置（GENERAL_KEYS）一律不碰，各自独立通道
      try { for (const k of GENERAL_KEYS) delete payload[k] } catch (e) {}
      // 通道 2a：布局 + 设置一起发，Host 拆成 layout-<布局>.json 和 settings.json 各写各的
      const zonesForSave = JSON.parse(JSON.stringify(zones)).map((z) => stripLists(z))
      await apiApplyLayout({ layout: cfg.layout, zones: zonesForSave, config: payload }, 8000)
      debugLog('saved')
      savedLayout = cfg.layout || 'single'
      clearDirty()
      const ok = await withTimeout(pushToPage(true), 6000, 'push').catch((e) => {
        debugLog('push error: ' + String((e && e.message) || e))
        return false
      })
      debugLog('pushed:' + ok)
      if (target) {
        target.classList.add('ok')
        const old = target.dataset.label || '保存并应用'
        target.textContent = '✓ 已应用'
        setTimeout(() => {
          target.classList.remove('ok')
          target.textContent = old
        }, 1500)
      }
      setStatus((ok ? '已应用' : '已保存，页面还没接上（点「重新载入界面」）') + ' · ' + describeParent())
      api.notify('壁纸已应用')
      return ok
    } catch (error) {
      debugLog('failed: ' + String((error && error.message) || error))
      setStatus('保存失败：' + String((error && error.message) || error))
      if (target) target.textContent = (target.dataset.label || '保存并应用') + (dirty ? ' *' : '')
      return false
    } finally {
      if (target) target.disabled = false
    }
  }

  const saveBtn = el.querySelector('[data-act="save-top"]') || el.querySelector('[data-act="save"]')
  if (saveBtn) saveBtn.addEventListener('click', () => commit(saveBtn))

  const offBtn = el.querySelector('[data-act="off"]')
  offBtn.addEventListener('click', async () => {
    cfg.enabled = false
    const old = offBtn.textContent
    offBtn.disabled = true
    try {
      await apiSetConfig({ ...cfg, enabled: false })
      await pushToPage(false)
      offBtn.textContent = '✓ 已关闭'
      setTimeout(() => { offBtn.textContent = old }, 1500)
      setStatus('已关闭，界面已还原')
      api.notify('壁纸已关闭')
    } catch (error) {
      setStatus('关闭失败：' + String((error && error.message) || error))
    } finally {
      offBtn.disabled = false
    }
  })

  el.querySelector('[data-act="reload"]').addEventListener('click', () => {
    try {
      window.parent.location.reload()
    } catch (error) {
      setStatus('重载失败：' + String((error && error.message) || error))
    }
  })

  // ---------- 初始化 ----------
  ;(async () => {
    try {
      try { Object.assign(DEFAULTS, await apiDefaults(3000)) } catch (e) { setStatus('默认值加载失败：' + String((e && e.message) || e)) }
      const saved = await apiGetConfig()
      if (!alive) return
      loadCfg({ ...DEFAULTS, ...(saved && typeof saved === 'object' ? saved : {}) })
      // 一次性迁移：老配置只有一套 edgeFade*，摊到两套柔边上。
      // 规则必须与渲染器 normalize 里那段一致，否则设置页会显示"关"、画面却还在淡。
      if (saved && saved.edgeFade !== undefined && saved.fadeV === undefined && saved.fadeH === undefined) {
        const n = Math.max(0, Math.min(80, Math.round(Number(saved.edgeFade) || 0)))
        const c = /^#[0-9a-f]{6}$/i.test(String(saved.edgeFadeColor || '')) ? String(saved.edgeFadeColor) : '#ffffff'
        const a = isFinite(Number(saved.edgeFadeAlpha)) ? Math.min(1, Math.max(0, Number(saved.edgeFadeAlpha))) : 0.45
        cfg.fadeV = n
        cfg.fadeH = n
        cfg.fadeVColor = c
        cfg.fadeHColor = c
        cfg.fadeVAlpha = a
        cfg.fadeHAlpha = a
      }
      // v1 → v2 迁移：老的 sources/list 收进图片池
      if (!cfg.pools || typeof cfg.pools !== 'object') {
        cfg.pools = {
          image: {
            sources: Array.isArray(saved && saved.sources) ? saved.sources : [],
            list: Array.isArray(saved && saved.list) ? saved.list : [],
            scanAt: null,
          },
          video: { sources: [], list: [], scanAt: null },
        }
      }
      pool('image')
      pool('video')
      savedLayout = cfg.layout || 'single'
      if (!cfg.textBg || typeof cfg.textBg !== 'object') cfg.textBg = { ...DEFAULTS.textBg }
      if (cfg.version !== 2) cfg.version = 2
      await refreshBuiltinRoot()
      await loadGeneralKeys()
      // 版本号从 Host 现读，别再依赖文件里的常量（常量漂移会把界面 push 回旧版本）
      try {
        const rv = await apiRendererVersion(3000)
        const v = Number(rv && rv.version)
        if (v > 0) RENDERER_VERSION = v
      } catch (e) {}
      renderPage()
      // 先出页面，再后台对一次"当前真正显示的那张"（来不及 ping 时最多 8 秒，不挡渲染）
      syncShownFromState().then(() => { if (alive) renderPage() }).catch(() => {})
      setStatus((cfg.enabled ? '已启用' : '未启用（点「保存并应用」开启）') + ' · ' + describeParent())
      pushToPage(true).then(() => {
        if (alive) setStatus((cfg.enabled ? '已启用' : '未启用') + ' · ' + describeParent())
      })
    } catch (error) {
      setStatus('读取配置失败：' + String((error && error.message) || error))
    }
  })()

  return () => { alive = false; cancelAutoScan() }
}



































































