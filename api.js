// 壁纸设置页的网络层：一个通道一个函数，谁也别在页面里拼 URL。
//
// 通道归属（对应 Host 的三条写入通道 + 只读接口，改之前先看 lib/wallpaper-store.js 顶部纪律）：
//   setConfig()   → PUT  /api/modules/wallpaper/config     只写 settings.json
//   applyLayout() → POST /api/wallpaper/apply-layout       只写 layout-<layout>.json
//   zoneSave()    → POST /api/wallpaper/zone-save          只写 layout-<layout>.json 里的一格
//   scan()        → POST /api/wallpaper/scan               只写自己那个清单文件
// 取图/缩略图/预览都是只读，不进上面的写通道。
const BASE = '/settings-hub/api'

/** 统一取 JSON：非 2xx 抛错（错误信息优先用 Host 返回的 message） */
export async function fetchJson(url, options) {
  const res = await fetch(url, { cache: 'no-store', ...(options || {}) })
  const text = await res.text().catch(() => '')
  let parsed = null
  try { parsed = text ? JSON.parse(text) : null } catch {}
  if (!res.ok) throw new Error((parsed && (parsed.message || parsed.error)) || `${res.status} ${res.statusText}`)
  return parsed
}

/** 超时包装：某个通道卡住不该把整页拖死 */
export function withTimeout(promise, ms, tag) {
  return Promise.race([
    promise,
    new Promise((resolve, reject) => setTimeout(() => reject(new Error(tag + ' timeout')), ms)),
  ])
}

function postJson(path, body, ms) {
  const run = fetchJson(BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  })
  return ms ? withTimeout(run, ms, path) : run
}

/** 渲染器版本号：唯一来源是 page/wallpaper.js（Host 现读），设置页不再手同步常量 */
export function rendererVersion(ms) {
  const run = fetchJson(BASE + '/wallpaper/version')
  return ms ? withTimeout(run, ms, 'renderer-version') : run
}

/** 壁纸默认值（唯一来源 wallpaper-defaults.json；渲染器与设置页同一份） */
export async function apiDefaults(ms) {
  const run = fetchJson('/settings-hub/wallpaper-defaults.json')
  return ms ? withTimeout(run, ms, 'wallpaper-defaults') : run
}

export function mediaUrl(file) {
  return `${BASE}/wallpaper/media?src=${encodeURIComponent(file)}`
}

export function imageUrl(file) {
  return `${BASE}/wallpaper/image?src=${encodeURIComponent(file)}`
}

export function thumbUrl(file, w) {
  return `${BASE}/wallpaper/thumb?w=${w || 320}&src=${encodeURIComponent(file)}`
}

export function openPath(path, ms) {
  const run = fetchJson(`${BASE}/wallpaper/open?path=${encodeURIComponent(path)}`, { method: 'POST' })
  return ms ? withTimeout(run, ms, 'open') : run
}

/** 通道 1：整份设置（Host 只取设置部分，布局不归它管） */export function setConfig(value, ms) {
  const run = fetchJson(`${BASE}/modules/wallpaper/config`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value || {}),
  })
  return ms ? withTimeout(run, ms, 'setConfig') : run
}

export function getConfig(ms) {
  const run = fetchJson(`${BASE}/modules/wallpaper/config`)
  return ms ? withTimeout(run, ms, 'getConfig') : run
}

/** 通道 2a：保存一个布局（同时把设置一起带上，Host 拆成两个文件写） */
export function applyLayout(payload, ms) {
  return postJson('/wallpaper/apply-layout', payload, ms || 8000)
}

/** 通道 2b：只存一个分区 */
export function zoneSave(payload, ms) {
  return postJson('/wallpaper/zone-save', payload, ms)
}

/** 通道 3：扫池（带 zone 就只扫那一格） */
export function scan(payload, ms) {
  return postJson('/wallpaper/scan', payload, ms || 120000)
}

export function pickFolder(ms) {
  return postJson('/wallpaper/pick-folder', {}, ms || 300000)
}

export function checkPath(path, ms) {
  return postJson('/wallpaper/check', { path }, ms)
}

/** 轮换进度缓存（渲染器写的旁路状态，不进 rev） */
export function getState() {
  return fetchJson(`${BASE}/wallpaper/state`)
}

/** 轻量 ping：只改 settings.json 的 mtime，让渲染器 reload 一次并把当前图写进 state */
export function flushState(ms) {
  const run = postJson('/wallpaper/state/flush', {}, ms)
  return ms ? withTimeout(run, ms, 'state-flush') : run
}
/** 内置图库列表（只读） */
/** 通用设置独立保存：只提交不属于任何分区的键 */
export function saveGeneral(patch, ms) {
  const run = fetchJson(`${BASE}/wallpaper/general`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch || {}),
  })
  return ms ? withTimeout(run, ms, 'general') : run
}

export function builtin(opts) {
  const q = new URLSearchParams()
  if (opts && opts.layout) q.set('layout', opts.layout)
  if (opts && opts.zone !== undefined && opts.zone !== null) q.set('zone', String(opts.zone))
  if (opts && opts.kind) q.set('kind', opts.kind)
  const qs = q.toString()
  return fetchJson(`${BASE}/wallpaper/builtin${qs ? '?' + qs : ''}`)
}

/** 拖拽上传：原始二进制 body，文件名走 query */
export function uploadImage(name, buffer, opts, ms) {
  const q = new URLSearchParams({ name })
  if (opts && opts.layout) q.set('layout', opts.layout)
  if (opts && opts.zone !== undefined && opts.zone !== null) q.set('zone', String(opts.zone))
  if (opts && opts.kind) q.set('kind', opts.kind)
  const run = fetchJson(`${BASE}/wallpaper/upload?${q.toString()}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: buffer,
  })
  return ms ? withTimeout(run, ms, 'upload') : run
}

/** 前端报错收集（诊断用，失败静默） */
export function logError(msg, stack, where) {
  try {
    fetch(`${BASE}/wallpaper/log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ msg: String(msg || '').slice(0, 500), stack: String(stack || '').slice(0, 1200), where: where || 'settings' }),
    }).catch(() => {})
  } catch (e) {}
}

