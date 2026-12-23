// 设置中心外壳：只负责 首页瓦片 / 路由 / 加载子项目 / 返回。
// 子项目想长什么样就长什么样——壳不预设侧栏、分组或表单。
const BASE = (() => {
  let p = location.pathname.replace(/\/index\.html$/, '/')
  p = p.replace(/\/+$/, '')
  return p || '/settings-hub'
})()

const els = {
  title: document.getElementById('sh-title'),
  subtitle: document.getElementById('sh-subtitle'),
  back: document.getElementById('sh-back'),
  view: document.getElementById('sh-view'),
  toast: document.getElementById('sh-toast'),
}

// 皮肤：auto（跟随系统）/ light / dark。
// 存在插件自己的 data/modules/hub.json 里——不写浏览器本地、不写 DSH 配置，
// 所以换端口、换浏览器、重开都还是同一个选择。
// 这个文件同时放壳级开关（目前是 theme 和 rememberWindow），PUT 是整文件覆盖，
// 所以每次都要带着已有的其他字段一起写，别只写自己那一个。
const THEME_MODES = ['auto', 'light', 'dark']
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)')
let themeMode = 'auto'
let shellConfig = {}

function applyThemeDom(mode) {
  if (mode === 'light' || mode === 'dark') document.documentElement.dataset.theme = mode
  else delete document.documentElement.dataset.theme
}

async function loadShellConfig() {
  try {
    const saved = await getJSON(`${BASE}/api/modules/hub/config`)
    if (saved && typeof saved === 'object') shellConfig = saved
  } catch {}
  if (THEME_MODES.includes(shellConfig.theme)) themeMode = shellConfig.theme
  applyThemeDom(themeMode)
}

async function writeShellConfig(patch) {
  Object.assign(shellConfig, patch)
  try {
    await putJSON(`${BASE}/api/modules/hub/config`, shellConfig)
  } catch {}
  return shellConfig
}

async function saveTheme(mode) {
  themeMode = THEME_MODES.includes(mode) ? mode : 'auto'
  applyThemeDom(themeMode)
  await writeShellConfig({ theme: themeMode })
  return themeMode
}

// 「记住上次窗口」开着时，把当前窗口的大小和位置写回 hub.json，启动脚本照着开窗。
// 浏览器自己不靠谱：它记的是内部 app 窗口记录，换 --window-size 启动时就对不上，
// 所以这里由页面自己报，尺寸/位置都是真实值。
let geoReportTimer = 0
function saveGeometryNow() {
  const width = Math.round(window.outerWidth)
  const height = Math.round(window.outerHeight)
  const left = Math.round(window.screenX)
  const top = Math.round(window.screenY)
  if (width < 200 || height < 200) return Promise.resolve(shellConfig)
  if (shellConfig.windowWidth === width && shellConfig.windowHeight === height &&
      shellConfig.windowLeft === left && shellConfig.windowTop === top) return Promise.resolve(shellConfig)
  return writeShellConfig({ windowWidth: width, windowHeight: height, windowLeft: left, windowTop: top })
}

function reportGeometry() {
  if (shellConfig.rememberWindow !== true) return
  clearTimeout(geoReportTimer)
  geoReportTimer = setTimeout(() => { saveGeometryNow() }, 500)
}
window.addEventListener('resize', reportGeometry)

function effectiveTheme() {
  if (themeMode === 'light' || themeMode === 'dark') return themeMode
  return darkQuery.matches ? 'dark' : 'light'
}

let modules = []
let current = null // { host, cleanup }
let navToken = 0
let toastTimer = 0

function toast(message) {
  els.toast.textContent = String(message)
  els.toast.classList.add('is-shown')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => els.toast.classList.remove('is-shown'), 2200)
}

async function getJSON(url) {
  const res = await fetch(url, { headers: { Accept: 'application/json' } })
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} ${url}`)
  return res.json()
}

async function putJSON(url, body) {
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  })
  const text = await res.text()
  let parsed = null
  try { parsed = text ? JSON.parse(text) : null } catch {}
  if (!res.ok) throw new Error((parsed && (parsed.message || parsed.error)) || `${res.status} ${res.statusText}`)
  return parsed
}

function createApi(manifest) {
  const id = encodeURIComponent(manifest.id)
  return {
    id: manifest.id,
    theme: effectiveTheme(),
    getTheme: () => themeMode,
    setTheme: async (mode) => {
      const applied = await saveTheme(mode)
      return { mode: applied, effective: effectiveTheme() }
    },
    getInfo: async () => {
      const info = await getJSON(`${BASE}/api/info`)
      // 宿主刚启动、portal.json 还没写出来时 url 可能是 null；这里用当前地址兜底。
      return { ...info, url: info.url || `${location.origin}${BASE}/` }
    },
    getConfig: () => getJSON(`${BASE}/api/modules/${id}/config`),
    setConfig: (value) => putJSON(`${BASE}/api/modules/${id}/config`, value),
    // 壳级开关（皮肤、窗口记忆）：跟设置中心自己共用一份 hub.json。
    getShellConfig: () => ({ ...shellConfig }),
    setShellConfig: async (patch) => ({ ...(await writeShellConfig(patch || {})) }),
    rememberWindowSize: () => saveGeometryNow(),
    back: () => { location.hash = '#/' },
    notify: (message) => toast(message),
  }
}

function renderHome() {
  document.title = '设置中心'
  els.title.textContent = '设置中心'
  els.subtitle.textContent = '一个入口，管理各子项目的设置'
  els.back.hidden = true

  els.view.replaceChildren()

  if (!modules.length) {
    const empty = document.createElement('div')
    empty.className = 'sh-empty'
    empty.textContent = '还没有任何子项目。往插件目录的 modules/ 里加一个目录（manifest.json + settings.js）就会出现在这里。'
    els.view.append(empty)
    return
  }

  const groups = new Map()
  for (const m of modules) {
    if (!groups.has(m.group)) groups.set(m.group, [])
    groups.get(m.group).push(m)
  }

  for (const [group, items] of groups) {
    const section = document.createElement('section')
    section.className = 'sh-group'

    const heading = document.createElement('h2')
    heading.textContent = group

    const grid = document.createElement('div')
    grid.className = 'sh-grid'
    for (const m of items) grid.append(renderTile(m))

    section.append(heading, grid)
    els.view.append(section)
  }
}

// 没有图标的子项目用这个灰色占位图，别让瓦片看起来像坏掉了。
const FALLBACK_ICON = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="48" height="48">' +
  '<rect x="8" y="8" width="32" height="32" rx="9" fill="none" stroke="#9aa3b2" stroke-width="2.4"/>' +
  '<circle cx="24" cy="21" r="4" fill="#9aa3b2"/>' +
  '<path d="M13 36l9-9 6 6 4-3.5 3 3" fill="none" stroke="#9aa3b2" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>' +
  '</svg>'
)

function renderTile(manifest) {
  const tile = document.createElement('button')
  tile.type = 'button'
  tile.className = 'sh-tile' + (manifest.reserved ? ' is-reserved' : '')
  tile.dataset.id = manifest.id
  tile.title = manifest.description || manifest.title

  const icon = document.createElement('img')
  icon.src = manifest.icon || FALLBACK_ICON
  icon.alt = ''
  icon.loading = 'lazy'
  icon.addEventListener('error', () => { icon.src = FALLBACK_ICON }, { once: true })

  const label = document.createElement('span')
  label.className = 'sh-tile-title'
  label.textContent = manifest.title

  // 「预留」跟着名字走，不用绝对定位压图标。
  if (manifest.reserved) {
    const badge = document.createElement('span')
    badge.className = 'sh-badge'
    badge.textContent = '预留'
    label.append(badge)
  }

  tile.append(icon, label)

  tile.addEventListener('click', () => {
    if (manifest.reserved) {
      toast(`${manifest.title}：这个模块还没有设置页`)
      return
    }
    location.hash = `#/${manifest.id}`
  })

  return tile
}

function unmountCurrent() {
  const previous = current
  current = null
  if (!previous) return
  try { if (typeof previous.cleanup === 'function') previous.cleanup() } catch (err) {
    console.error('[settings-hub] 子项目卸载时出错', err)
  }
  try { previous.host.remove() } catch {}
}

function showError(host, error) {
  host.replaceChildren()
  const box = document.createElement('div')
  box.className = 'sh-error'

  const title = document.createElement('strong')
  title.textContent = '这个设置页加载失败'

  const detail = document.createElement('pre')
  detail.textContent = String((error && (error.stack || error.message)) || error)

  const back = document.createElement('button')
  back.type = 'button'
  back.className = 'sh-iconbtn'
  back.style.width = 'auto'
  back.style.padding = '0 12px'
  back.textContent = '返回设置中心'
  back.addEventListener('click', () => { location.hash = '#/' })

  box.append(title, detail, back)
  host.append(box)
}

async function openModule(id) {
  const manifest = modules.find((m) => m.id === id)
  if (!manifest) {
    location.hash = '#/'
    return
  }
  if (manifest.reserved || !manifest.entry) {
    toast(`${manifest.title}：这个模块还没有设置页`)
    location.hash = '#/'
    return
  }

  const token = ++navToken
  unmountCurrent()

  document.title = `${manifest.title} · 设置中心`
  els.title.textContent = manifest.title
  els.subtitle.textContent = manifest.description || ''
  els.back.hidden = false
  els.view.replaceChildren()

  const host = document.createElement('div')
  host.className = 'sh-module'
  els.view.append(host)

  try {
    // 带时间戳：开发时改完 settings.js 刷新页面就能生效，不会被浏览器缓存住。
    const url = manifest.entry + (manifest.entry.includes('?') ? '&' : '?') + 'v=' + Date.now()
    const mod = await import(url)
    if (token !== navToken) return

    let cleanup = null
    if (typeof mod.mount === 'function') {
      const returned = mod.mount(host, createApi(manifest))
      if (typeof returned === 'function') cleanup = returned
    } else {
      throw new Error('settings.js 需要导出 mount(el, api)')
    }
    if (!cleanup && typeof mod.unmount === 'function') cleanup = () => mod.unmount(host)

    current = { host, cleanup }
  } catch (error) {
    if (token !== navToken) return
    console.error('[settings-hub] 子项目加载失败', error)
    showError(host, error)
  }
}

function route() {
  const id = location.hash.replace(/^#\/?/, '')
  if (!id) {
    navToken++
    unmountCurrent()
    renderHome()
    return
  }
  openModule(id)
}

els.back.addEventListener('click', () => { location.hash = '#/' })

// 在 DSH 弹层里（iframe）时，Esc 要能把外面的弹层关掉：
// 焦点在 iframe 内部时外层收不到按键，所以用 postMessage 通知父窗口。
const EMBEDDED = new URLSearchParams(location.search).get('embed') === '1'

function askParentToClose() {
  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: 'dsh-settings-hub:close' }, '*')
    }
  } catch (error) {
    // 跨窗口被拦就什么都不做，用户还能点右上角的 × 关
  }
}

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return
  if (!els.back.hidden) {
    event.preventDefault()
    location.hash = '#/'
    return
  }
  if (EMBEDDED) {
    event.preventDefault()
    askParentToClose()
  }
})

window.addEventListener('hashchange', route)

async function boot() {
  // 先把皮肤读回来再画第一屏，避免深夜模式闪一下浅色。
  await loadShellConfig()
  // 开了「记住上次」的话，先把当前窗口大小记一次，免得第一次还是默认值。
  if (shellConfig.rememberWindow === true) { saveGeometryNow() }
  try {
    const data = await getJSON(`${BASE}/api/modules`)
    modules = Array.isArray(data.modules) ? data.modules : []
  } catch (error) {
    els.view.replaceChildren()
    showError(els.view, new Error('取不到子项目清单：' + String((error && error.message) || error)))
    return
  }
  route()
}

boot()
