// dsh-settings-hub —— Host 侧：只做三件事
//   1) 在 DSH 的 web 服务器上挂一个独立页面 /settings-hub/
//   2) 把 modules/ 下的子项目清单与静态文件暴露给这个页面
//   3) 为每个子项目提供一份独立的 JSON 配置（data/modules/<id>.json）
// 注意：这里不注入 DSH 的任何页面，所以对侧栏、会话、手机端零侵入。
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createWallpaperStore } from './wallpaper-store.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PKG_ROOT = path.resolve(HERE, '..')
const PAGE_DIR = path.join(PKG_ROOT, 'page')
const MODULES_DIR = path.join(PKG_ROOT, 'modules')
// 图标归设置中心自己管：icons/<id>.svg。子项目只管 manifest + settings.js，
// 图标由壳这边放、壳这边换，不写进子项目目录（子项目自己带 icon.svg 仍然认，作为兜底）。
const ICONS_DIR = path.join(PKG_ROOT, 'icons')
const PREFIX = '/settings-hub'

const PKG = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8'))
  } catch {
    return { name: 'dsh-settings-hub', version: '0.0.0' }
  }
})()

/** 数据目录可被环境变量改走；建不出来就退到临时目录，绝不让插件启动失败。 */
const DATA_DIR = (() => {
  const desired = process.env.DSH_SETTINGS_HUB_DATA
    ? path.resolve(process.env.DSH_SETTINGS_HUB_DATA)
    : path.join(PKG_ROOT, 'data')
  for (const candidate of [desired, path.join(os.tmpdir(), 'dsh-settings-hub')]) {
    try {
      fs.mkdirSync(path.join(candidate, 'modules'), { recursive: true })
      return candidate
    } catch {}
  }
  return desired
})()

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
}

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

/** 内置图库：只有一两张图的人把图丢进这里就行，不用填路径。 */
const BUILTIN_DIR = path.join(DATA_DIR, 'wallpapers')

// 每个布局的每个格子各有自己的内置图库/视频库目录（互相独立）：
// single zone0 图片沿用老的全局目录（兼容旧图），其余在 wallpapers/<layout>-<zone>/{image,video}
function builtinDirFor(layout, zone, kind) {
  // 内置库是共享只读源：所有分区/格子读同一个系统文件夹。
  // 分区独立的是「选哪张、池、轮换、渲染」，不是这个共享库。
  const k = kind === 'video' ? 'video' : 'image'
  return k === 'video' ? path.join(BUILTIN_DIR, 'videos') : BUILTIN_DIR
}

// 目录里的媒体文件（内置库用；图片/视频按 kind 过滤）
function listBuiltinFiles(dir, kind, limit = 2000) {
  const exts = kind === 'video' ? VIDEO_EXTS : IMAGE_EXTS
  const out = []
  let entries = []
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const entry of entries) {
    if (out.length >= limit) break
    if (!entry.isFile() || entry.name.startsWith('.')) continue
    if (!exts.has(path.extname(entry.name).toLowerCase())) continue
    const full = path.join(dir, entry.name)
    let st
    try { st = fs.statSync(full) } catch { continue }
    out.push({ name: entry.name, path: full, size: st.size, mtime: Math.round(st.mtimeMs) })
  }
  out.sort((a, b) => b.mtime - a.mtime)
  return out
}
/** 320px 缩略图缓存目录（省内存：界面只下小图，不下原图） */
const THUMB_DIR = path.join(DATA_DIR, 'cache', 'thumbs')
/** 最近 20 次 media 请求（诊断用） */
const MEDIA_STATS = []

// 壁纸存储：一布局一文件、三条写入通道各写各的（见 wallpaper-store.js 顶部纪律）
const wallpaperStore = createWallpaperStore({
  legacyDir: path.join(DATA_DIR, 'modules'),
  dataDir: path.join(DATA_DIR, 'modules', 'wallpaper'),
})

// 渲染器版本号的唯一来源：直接读 page/wallpaper.js 里的 var VERSION。
// 设置页启动时取它来注入脚本，不用再手同步两处常量（以前漂过一次，漂了就是 pushed:false）。
let rendererVersionCache = { mtime: 0, version: 1 }
function readRendererVersion() {
  try {
    const file = path.join(HERE, '..', 'page', 'wallpaper.js')
    const st = fs.statSync(file)
    if (st.mtimeMs !== rendererVersionCache.mtime) {
      const text = fs.readFileSync(file, 'utf8')
      const m = /var VERSION = (\d+)/.exec(text)
      rendererVersionCache = { mtime: st.mtimeMs, version: m ? Number(m[1]) : 1 }
    }
    return rendererVersionCache.version
  } catch {
    return rendererVersionCache.version || 1
  }
}

// state 文件的形状校验：只收 { at, layout, zones:{i:{image?:{config,shown},video?:{...}}}, single? }
function validWallpaperState(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  if (typeof value.at !== 'string' || !value.at) return false
  if (typeof value.layout !== 'string') return false
  if (value.zones !== undefined) {
    const zones = value.zones
    if (!zones || typeof zones !== 'object' || Array.isArray(zones)) return false
    for (const key of Object.keys(zones)) {
      const z = zones[key]
      if (!z || typeof z !== 'object') return false
      for (const kind of ['image', 'video']) {
        const rec = z[kind]
        if (rec === undefined) continue
        if (!rec || typeof rec !== 'object' || typeof rec.config !== 'string' || typeof rec.shown !== 'string') return false
      }
    }
  }
  if (value.single !== undefined && (!value.single || typeof value.single !== 'object' || Array.isArray(value.single))) return false
  return true
}

// 轮换进度缓存（重启后接着放）。故意放在 wallpaper/ 目录外面：不进 rev 扫描，
// 写它不会让渲染器自己 reload，避免"写缓存→reload→写缓存"的循环。
const WALLPAPER_STATE_FILE = path.join(DATA_DIR, 'modules', 'wallpaper-state.json')

function readWallpaperState() {
  try {
    const parsed = JSON.parse(fs.readFileSync(WALLPAPER_STATE_FILE, 'utf8').replace(/^\uFEFF/, ''))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function writeWallpaperState(value) {
  const body = JSON.stringify(value || {})
  fs.mkdirSync(path.dirname(WALLPAPER_STATE_FILE), { recursive: true })
  const tmp = `${WALLPAPER_STATE_FILE}.${process.pid}.tmp`
  fs.writeFileSync(tmp, body, 'utf8')
  fs.renameSync(tmp, WALLPAPER_STATE_FILE)
}
try {
  fs.mkdirSync(BUILTIN_DIR, { recursive: true })
} catch {}

function sendJson(res, code, body) {
  const text = JSON.stringify(body)
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(text)
}

function sendFile(req, res, file) {
  let stat
  try {
    stat = fs.statSync(file)
  } catch {
    return sendJson(res, 404, { error: 'not_found' })
  }
  if (!stat.isFile()) return sendJson(res, 404, { error: 'not_found' })
  let buf
  try {
    buf = fs.readFileSync(file)
  } catch {
    return sendJson(res, 404, { error: 'not_found' })
  }
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': buf.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  if (String(req.method || 'GET').toUpperCase() === 'HEAD') res.end()
  else res.end(buf)
}

/** 把 rel 解析到 root 之内；越界（../、绝对路径）一律返回 null。 */
function safeJoin(root, rel) {
  const base = path.resolve(root)
  const target = path.resolve(base, rel)
  if (target !== base && !target.startsWith(base + path.sep)) return null
  return target
}

function moduleDir(id) {
  if (!ID_RE.test(String(id || ''))) return null
  const dir = path.join(MODULES_DIR, id)
  try {
    return fs.statSync(dir).isDirectory() ? dir : null
  } catch {
    return null
  }
}

// 扫描 modules 下每个子目录的 manifest.json；加一个模块 = 加一个目录，不需要改这里的任何代码。
// 图标：目录里的 icon.svg（或 manifest.icon 指定的 png/jpg/webp）——换图标的操作提示留给
// modules/README.md，那是给其他 DSH / agent 看的一页说明。
const ICON_EXTS = ['.svg', '.png', '.jpg', '.jpeg', '.webp', '.gif']

/** 壳自己管的图标：icons/<id>.svg|png|…，有就优先用它。 */
function findShellIcon(id) {
  for (const ext of ICON_EXTS) {
    const name = `${id}${ext}`
    try {
      if (fs.statSync(path.join(ICONS_DIR, name)).isFile()) return name
    } catch {}
  }
  return null
}

function listModules() {
  let entries = []
  try {
    entries = fs.readdirSync(MODULES_DIR, { withFileTypes: true })
  } catch {
    return []
  }
  const out = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const id = entry.name
    if (!ID_RE.test(id)) continue
    const dir = path.join(MODULES_DIR, id)
    let manifest
    try {
      // 容忍 BOM：PowerShell 5.1 的 Set-Content -Encoding UTF8 会写 BOM，
      // JSON.parse 碰到它会直接抛错，整个模块就"消失"了。
      const text = fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8').replace(/^\uFEFF/, '')
      manifest = JSON.parse(text)
    } catch {
      continue
    }
    if (!manifest || manifest.id !== id) continue
    if (manifest.hidden) continue
    const entryFile = typeof manifest.entry === 'string' && manifest.entry ? manifest.entry : 'settings.js'
    const hasPage = fs.existsSync(path.join(dir, entryFile))
    const shellIcon = findShellIcon(id)
    const moduleIcon = typeof manifest.icon === 'string' && manifest.icon ? manifest.icon : 'icon.svg'
    const hasModuleIcon = !shellIcon && fs.existsSync(path.join(dir, moduleIcon))
    const iconUrl = shellIcon
      ? `${PREFIX}/icons/${encodeURIComponent(shellIcon)}`
      : hasModuleIcon
        ? `${PREFIX}/modules/${encodeURIComponent(id)}/${moduleIcon}`
        : `${PREFIX}/modules/${encodeURIComponent(id)}/__missing__`
    out.push({
      id,
      title: typeof manifest.title === 'string' ? manifest.title : id,
      description: typeof manifest.description === 'string' ? manifest.description : '',
      group: typeof manifest.group === 'string' && manifest.group ? manifest.group : '其他',
      order: Number.isFinite(manifest.order) ? manifest.order : 100,
      reserved: Boolean(manifest.reserved) || !hasPage,
      icon: iconUrl,
      entry: hasPage ? `${PREFIX}/modules/${encodeURIComponent(id)}/${entryFile}` : null,
      href: `${PREFIX}/#/${id}`,
    })
  }
  out.sort((a, b) => a.order - b.order || a.title.localeCompare(b.title, 'zh-Hans-CN'))
  return out
}

function configFile(id) {
  if (!ID_RE.test(String(id || ''))) return null
  return path.join(DATA_DIR, 'modules', `${id}.json`)
}

function readConfig(id) {
  const file = configFile(id)
  if (!file) return { ok: false, error: 'bad_id' }
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function writeConfig(id, value) {
  const file = configFile(id)
  if (!file) return { ok: false, error: 'bad_id' }
  const body = JSON.stringify(value ?? {}, null, 2)
  const tmp = `${file}.${process.pid}.tmp`
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(tmp, body, 'utf8')
  fs.renameSync(tmp, file)
  return { ok: true, file, bytes: Buffer.byteLength(body) }
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

/** 收二进制请求体（拖拽上传图片用），超限直接拒绝。 */
function readBodyBuffer(req, limit = 40 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

function isLoopback(req) {
  // 优先看 TCP 对端地址：Electron 从 dsh-app:// 转发过来的请求，Host 头是 dsh-app://app，
  // 但实际连接就是本机回环，这个判断既准又没法被远端伪造。
  try {
    const addr = String((req.socket && req.socket.remoteAddress) || '')
    if (addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1') return true
  } catch {}
  try {
    const host = String((req.headers && req.headers.host) || '')
    const url = new URL('http://' + host)
    const h = url.hostname.toLowerCase()
    return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]'
  } catch {
    return false
  }
}

// 端口每次启动都可能变，所以把当前地址写到 portal.json，桌面快捷方式只读这一个文件。
// 启动时先写一次；万一那一刻端口还没绑定，运行期间第一次请求会补写。
const portalState = { origin: null, url: null }

function writePortal(ctx) {
  if (portalState.url) return portalState
  let origin
  try {
    origin = ctx.webServer.getOrigin()
  } catch {
    return null
  }
  if (!origin) return null
  const url = `${origin}${PREFIX}/`
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true })
    fs.writeFileSync(
      path.join(DATA_DIR, 'portal.json'),
      JSON.stringify({ name: PKG.name, version: PKG.version, prefix: PREFIX, origin, url, pid: process.pid, startedAt: new Date().toISOString() }, null, 2),
      'utf8',
    )
  } catch (err) {
    try {
      console.warn('[settings-hub] 写入 portal.json 失败：' + String((err && err.message) || err))
    } catch {}
    return null
  }
  portalState.origin = origin
  portalState.url = url
  return portalState
}

function createHandler(ctx) {
  return async function handler(req, res) {
    const portal = writePortal(ctx)
    let pathname
    try {
      pathname = decodeURIComponent(new URL(String(req.url || '/'), 'http://127.0.0.1').pathname)
    } catch {
      return sendJson(res, 400, { error: 'bad_url' })
    }

    if (pathname === PREFIX) {
      res.writeHead(302, { Location: `${PREFIX}/` })
      return res.end()
    }
    if (!pathname.startsWith(PREFIX + '/')) return sendJson(res, 404, { error: 'not_found' })

    const rel = pathname.slice(PREFIX.length + 1)
    const method = String(req.method || 'GET').toUpperCase()

    if (rel === 'api/info' && (method === 'GET' || method === 'HEAD')) {
      return sendJson(res, 200, {
        name: PKG.name,
        version: PKG.version,
        prefix: PREFIX,
        origin: portal ? portal.origin : null,
        url: portal ? portal.url : null,
        dataDir: DATA_DIR,
        modulesDir: MODULES_DIR,
        pid: process.pid,
      })
    }

    if (rel === 'api/modules' && (method === 'GET' || method === 'HEAD')) {
      return sendJson(res, 200, { prefix: PREFIX, version: PKG.version, modules: listModules() })
    }

    const configMatch = /^api\/modules\/([^/]+)\/config$/.exec(rel)
    if (configMatch) {
      const id = configMatch[1]
      if (method === 'GET' || method === 'HEAD') return sendJson(res, 200, id === 'wallpaper' ? readWallpaperConfig() : readConfig(id))
      if (method === 'PUT' || method === 'POST' || method === 'PATCH') {
        if (!isLoopback(req)) return sendJson(res, 403, { error: 'loopback_only' })
        if (!configFile(id)) return sendJson(res, 400, { error: 'bad_id' })
        let parsed
        try {
          // 池清单可能有上万条路径，1MB 上限会导致连接被重置（表现为"保存没反应"）
          parsed = JSON.parse((await readBody(req, 32 * 1024 * 1024)) || '{}')
        } catch {
          return sendJson(res, 400, { error: 'invalid_json' })
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return sendJson(res, 400, { error: 'expect_object' })
        }
        try {
          if (id === 'wallpaper' && parsed && typeof parsed === 'object') delete parsed.builtinRoot
          if (id !== 'wallpaper') return sendJson(res, 200, writeConfig(id, parsed))
          // 通道 1：只写设置。布局与清单不归这里管（写坏布局的入口从此不存在）
          const saved = wallpaperStore.writeSettings(parsed)
          return sendJson(res, 200, { ok: true, file: wallpaperStore.files.settingsFile, bytes: JSON.stringify(saved).length })
        } catch (err) {
          return sendJson(res, 500, { error: 'write_failed', message: String((err && err.message) || err) })
        }
      }
      return sendJson(res, 405, { error: 'method_not_allowed' })
    }

    // ---- 壁纸：内置图库 / 挑图 / 按原路径取图 / 拖拽上传 ----
    // 扫池：按 kind 扫它自己登记的文件夹，结果写回配置里的 pools[kind].list
    if (rel === 'api/wallpaper/scan' && method === 'POST') {
      if (!isLoopback(req)) return sendJson(res, 403, { error: 'loopback_only' })
      let body = {}
      try {
        body = JSON.parse((await readBody(req)) || '{}')
      } catch {
        return sendJson(res, 400, { error: 'invalid_json' })
      }
      const kind = body && body.kind === 'video' ? 'video' : 'image'
      const cfg = readWallpaperConfig()
      // zone 给了就扫那一个分区的池，否则扫全局池
      const zone = body && (body.zone === 0 || body.zone > 0) ? Number(body.zone) : null
      const reqLayout = body && body.layout
      const layoutName = reqLayout === 'dual' || reqLayout === 'triple' || reqLayout === 'single'
        ? reqLayout
        : (cfg.layout === 'dual' || cfg.layout === 'triple' ? cfg.layout : 'single')
      const files = scanPool(cfg, kind, 50000, zone, zone !== null ? layoutName : undefined)
      const list = files.map((x) => x.path)
      const stamp = new Date().toISOString()
      const sources = (() => {
        if (zone !== null) {
          const arr = cfg.layoutZones && cfg.layoutZones[layoutName]
          const z = Array.isArray(arr) ? arr[zone] : null
          const zp = z && z.pools && z.pools[kind]
          return zp && Array.isArray(zp.sources) ? zp.sources : []
        }
        const p = cfg.pools && cfg.pools[kind]
        return p && Array.isArray(p.sources) ? p.sources : []
      })()
      try {
        // 通道 3：扫描结果只写自己那一个清单文件（+ 该分区的 sources/scanAt）
        const scanResult = wallpaperStore.writeScan({ layout: layoutName, zone, kind, sources, list, scanAt: stamp })
        // 全局图片池：当前图不在了就退回第一张（只影响单分区，分区扫描不碰它）
        if (!(scanResult && scanResult.unchanged) && kind === 'image' && zone === null) {
          const stillThere = cfg.current && files.some((f) => f.path === cfg.current)
          wallpaperStore.writeSettings({ current: stillThere ? cfg.current : (list.length ? list[0] : ''), activeKind: 'image' })
        }
      } catch (err) {
        return sendJson(res, 500, { error: 'write_failed', message: String((err && err.message) || err) })
      }
      return sendJson(res, 200, { ok: true, kind, count: files.length, unchanged: !!(scanResult && scanResult.unchanged), files: files.slice(0, 300) })
    }

    // 视频预览用：支持 Range，别让 <video> 把整部片子拖下来
    // 诊断：看渲染器到底有没有来取视频/取了哪些
    if (rel === 'api/wallpaper/media-stats' && method === 'GET') {
      if (!isLoopback(req)) return sendJson(res, 403, { error: 'loopback_only' })
      return sendJson(res, 200, { ok: true, stats: MEDIA_STATS.slice(-20), total: MEDIA_STATS.length })
    }
    if (rel === 'api/wallpaper/media' && (method === 'GET' || method === 'HEAD')) {
      if (!isLoopback(req)) return sendJson(res, 403, { error: 'loopback_only' })
      let query
      try {
        query = new URL(String(req.url || '/'), 'http://127.0.0.1').searchParams
      } catch {
        return sendJson(res, 400, { error: 'bad_url' })
      }
      const src = String(query.get('src') || '').trim()
      if (!src) return sendJson(res, 400, { error: 'src_required' })
      if (!isAllowedMedia(readWallpaperConfig(), src, null)) return sendJson(res, 403, { error: 'not_allowed' })
      const file = path.resolve(src)
      let stat
      try {
        stat = fs.statSync(file)
      } catch {
        return sendJson(res, 404, { error: 'not_found' })
      }
      if (!stat.isFile()) return sendJson(res, 404, { error: 'not_found' })
      const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream'
      // 缓存 15 天 + 校验标记：手机上"播过就不再重下"，文件改了(内容/mtime 变)自动失效
      const etag = '"' + crypto.createHash('sha1').update(file.toLowerCase() + '|' + stat.mtimeMs + '|' + stat.size).digest('hex').slice(0, 24) + '"'
      const lastMod = new Date(stat.mtimeMs).toUTCString()
      const inm = String(req.headers['if-none-match'] || '')
      const ims = String(req.headers['if-modified-since'] || '')
      const fresh = (inm && inm.split(',').map((s) => s.trim()).includes(etag)) ||
        (!inm && ims && !Number.isNaN(Date.parse(ims)) && Math.floor(stat.mtimeMs / 1000) <= Math.floor(Date.parse(ims) / 1000))
      if (fresh) {
        res.writeHead(304, {
          'ETag': etag,
          'Last-Modified': lastMod,
          'Cache-Control': 'private, max-age=1296000',
        })
        return res.end()
      }
      const range = String(req.headers.range || '')
      const m = /^bytes=(\d*)-(\d*)$/.exec(range)
      if (m && (m[1] !== '' || m[2] !== '')) {
        let start = m[1] === '' ? stat.size - Number(m[2]) : Number(m[1])
        let end = m[1] === '' || m[2] === '' ? stat.size - 1 : Number(m[2])
        if (!Number.isFinite(start) || start < 0) start = 0
        if (!Number.isFinite(end) || end >= stat.size) end = stat.size - 1
        if (start > end) return sendJson(res, 416, { error: 'bad_range' })
        MEDIA_STATS.push({ at: Date.now(), file: path.basename(file), range: `bytes ${start}-${end}/${stat.size}`, status: 206 })
        if (MEDIA_STATS.length > 200) MEDIA_STATS.shift()
        res.writeHead(206, {
          'Content-Type': type,
          'Content-Length': end - start + 1,
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'private, max-age=1296000',
          'ETag': etag,
          'Last-Modified': lastMod,
        })
        if (method === 'HEAD') return res.end()
        return fs.createReadStream(file, { start, end }).pipe(res)
      }
      res.writeHead(200, {
        'Content-Type': type,
        'Content-Length': stat.size,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'private, max-age=1296000',
        'ETag': etag,
        'Last-Modified': lastMod,
      })
      if (method === 'HEAD') return res.end()
      return fs.createReadStream(file).pipe(res)
    }

    // 缩略图：按需生成 320px 小图并缓存，界面不下原图（省内存）
    if (rel === 'api/wallpaper/thumb' && (method === 'GET' || method === 'HEAD')) {
      if (!isLoopback(req)) return sendJson(res, 403, { error: 'loopback_only' })
      let query
      try {
        query = new URL(String(req.url || '/'), 'http://127.0.0.1').searchParams
      } catch {
        return sendJson(res, 400, { error: 'bad_url' })
      }
      const src = String(query.get('src') || '').trim()
      const width = Math.min(1024, Math.max(64, Math.floor(Number(query.get('w')) || 320)))
      if (!src) return sendJson(res, 400, { error: 'src_required' })
      if (!isAllowedImage(readWallpaperConfig(), src)) return sendJson(res, 403, { error: 'not_allowed' })
      const file = path.resolve(src)
      let stat
      try {
        stat = fs.statSync(file)
      } catch {
        return sendJson(res, 404, { error: 'not_found' })
      }
      if (!stat.isFile()) return sendJson(res, 404, { error: 'not_found' })
      const key = crypto.createHash('sha1').update(file.toLowerCase() + '|' + stat.mtimeMs + '|' + width).digest('hex')
      const out = path.join(THUMB_DIR, key + '.jpg')
      if (!fs.existsSync(out)) {
        const ok = await makeThumb(file, out, width)
        if (!ok) {
          // 生成失败就退化成原图，不让界面开天窗
          res.writeHead(200, {
            'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
            'Content-Length': stat.size,
            'Cache-Control': 'private, max-age=1296000',
          })
          if (method === 'HEAD') return res.end()
          return fs.createReadStream(file).pipe(res)
        }
      }
      let tstat
      try {
        tstat = fs.statSync(out)
      } catch {
        return sendJson(res, 500, { error: 'thumb_failed' })
      }
      res.writeHead(200, {
        'Content-Type': 'image/jpeg',
        'Content-Length': tstat.size,
        'Cache-Control': 'private, max-age=3600',
      })
      if (method === 'HEAD') return res.end()
      return fs.createReadStream(out).pipe(res)
    }
    // 在 Windows 资源管理器里打开某个文件夹（只为省掉"页面里逐张预览"的卡顿）
    // 应用某一种分区布局：存这份布局的分区配置，同时切过去（各布局互不串线）
    if (rel === 'api/wallpaper/apply-layout' && method === 'POST') {
      if (!isLoopback(req)) return sendJson(res, 403, { error: 'loopback_only' })
      let body = {}
      try {
        body = JSON.parse((await readBody(req, 8 * 1024 * 1024)) || '{}')
      } catch {
        return sendJson(res, 400, { error: 'invalid_json' })
      }
      const layout = ['single', 'dual', 'triple'].includes(body && body.layout) ? body.layout : 'single'
      try {
        // 两个文件各写各的：设置 → settings.json；分区 → layout-<layout>.json。
        // 布局文件只由本通道和 zone-save 写，settings 通道永远碰不到它。
        if (body && body.config && typeof body.config === 'object') {
        const cfgIn = { ...body.config }
        delete cfgIn.builtinRoot
        delete cfgIn.layoutPrefs
        wallpaperStore.writeSettings({ ...cfgIn, layout })
      }
        else wallpaperStore.writeSettings({ layout })
        const zones = Array.isArray(body && body.zones) ? wallpaperStore.writeLayout(layout, body.zones) : wallpaperStore.readLayout(layout)
        return sendJson(res, 200, { ok: true, layout, zones: zones.length })
      } catch (err) {
        return sendJson(res, 500, { error: 'write_failed', message: String((err && err.message) || err) })
      }
    }
    // 通用设置独立通道：只写"不属于任何分区"的键，不碰布局/分区/清单
    if (rel === 'api/wallpaper/general' && method === 'POST') {
      if (!isLoopback(req)) return sendJson(res, 403, { error: 'loopback_only' })
      let body = {}
      try {
        body = JSON.parse((await readBody(req, 2 * 1024 * 1024)) || '{}')
      } catch {
        return sendJson(res, 400, { error: 'invalid_json' })
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return sendJson(res, 400, { error: 'expect_object' })
      let keys = []
      try {
        const kf = path.join(HERE, '..', 'page', 'general-keys.json')
        const parsed = JSON.parse(fs.readFileSync(kf, 'utf8'))
        if (Array.isArray(parsed && parsed.keys)) keys = parsed.keys
      } catch {}
      const patch = {}
      for (const k of keys) if (body[k] !== undefined) patch[k] = body[k]
      if (!Object.keys(patch).length) return sendJson(res, 400, { error: 'empty_patch' })
      try {
        const saved = wallpaperStore.writeSettings(patch)
        return sendJson(res, 200, { ok: true, keys: Object.keys(patch), bytes: JSON.stringify(saved).length })
      } catch (err) {
        return sendJson(res, 500, { error: 'write_failed', message: String((err && err.message) || err) })
      }
    }

    // 只存某一个分区（小请求，避免动到上万条的全局配置）
    if (rel === 'api/wallpaper/zone-save' && method === 'POST') {
      if (!isLoopback(req)) return sendJson(res, 403, { error: 'loopback_only' })
      let body = {}
      try {
        body = JSON.parse((await readBody(req, 8 * 1024 * 1024)) || '{}')
      } catch {
        return sendJson(res, 400, { error: 'invalid_json' })
      }
      const zone = Number(body && body.zone)
      if (!Number.isFinite(zone) || zone < 0 || zone > 2) return sendJson(res, 400, { error: 'bad_zone' })
      const shell = readWallpaperConfig()
      const reqLayout = body && body.layout
      const layoutName = reqLayout === 'dual' || reqLayout === 'triple' || reqLayout === 'single'
        ? reqLayout
        : (shell.layout === 'dual' || shell.layout === 'triple' ? shell.layout : 'single')
      try {
        // 通道 2b：只改这一个分区。底本是 layout-<layout>.json 自己（不用 legacy zones 镜像），
        // 别的分区、别的布局、settings.json 一个字节都不动。
        const mergedZone = wallpaperStore.writeZone(layoutName, zone, body && body.data)
        return sendJson(res, 200, { ok: true, layout: layoutName, zone: mergedZone })
      } catch (err) {
        return sendJson(res, 500, { error: 'write_failed', message: String((err && err.message) || err) })
      }
    }
    // 前端报错收集：写给排查用（设置页/渲染器出错时 POST 过来）
    if (rel === 'api/wallpaper/log' && method === 'POST') {
      if (!isLoopback(req)) return sendJson(res, 403, { error: 'loopback_only' })
      let body = {}
      try {
        body = JSON.parse((await readBody(req)) || '{}')
      } catch {}
      try {
        const dir = path.join(DATA_DIR, 'logs')
        fs.mkdirSync(dir, { recursive: true })
        const line = JSON.stringify({ at: new Date().toISOString(), msg: String((body && body.msg) || '').slice(0, 600), stack: String((body && body.stack) || '').slice(0, 1200), where: String((body && body.where) || '') }) + '\n'
        const lf = path.join(dir, 'wallpaper-errors.log')
        try { if (fs.statSync(lf).size > 1024 * 1024) fs.writeFileSync(lf, '') } catch {}
        fs.appendFileSync(lf, line, 'utf8')
      } catch {}
      return sendJson(res, 200, { ok: true })
    }
    // 轮换进度缓存（重启后接着放）：单独一个文件，放在 wallpaper/ 目录外面，
    // 这样写它不会进 rev 扫描，也就不会让渲染器自己 reload。
    if (rel === 'api/wallpaper/state' && (method === 'GET' || method === 'HEAD')) {
      if (!isLoopback(req)) return sendJson(res, 403, { error: 'loopback_only' })
      return sendJson(res, 200, readWallpaperState())
    }
    if (rel === 'api/wallpaper/state' && (method === 'PUT' || method === 'POST')) {
      if (!isLoopback(req)) return sendJson(res, 403, { error: 'loopback_only' })
      let body = {}
      try {
        body = JSON.parse((await readBody(req, 256 * 1024)) || '{}')
      } catch {
        return sendJson(res, 400, { error: 'invalid_json' })
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return sendJson(res, 400, { error: 'expect_object' })
      if (!validWallpaperState(body)) return sendJson(res, 400, { error: 'invalid_state' })
      try {
        writeWallpaperState(body)
        return sendJson(res, 200, { ok: true })
      } catch (err) {
        return sendJson(res, 500, { error: 'write_failed', message: String((err && err.message) || err) })
      }
    }
    // 轻量 ping：只改 settings.json 的 mtime，让渲染器 reload 一次顺便把当前图写进 state
    if (rel === 'api/wallpaper/state/flush' && method === 'POST') {
      if (!isLoopback(req)) return sendJson(res, 403, { error: 'loopback_only' })
      try {
        const now = new Date()
        fs.utimesSync(wallpaperStore.files.settingsFile, now, now)
        return sendJson(res, 200, { ok: true })
      } catch (err) {
        return sendJson(res, 500, { error: 'touch_failed', message: String((err && err.message) || err) })
      }
    }
    // 渲染器版本号：设置页启动时取它来注入脚本（唯一来源 page/wallpaper.js）
    if (rel === 'api/wallpaper/version' && (method === 'GET' || method === 'HEAD')) {
      if (!isLoopback(req)) return sendJson(res, 403, { error: 'loopback_only' })
      return sendJson(res, 200, { version: readRendererVersion(), rev: (() => { try { return wallpaperStore.rev() } catch { return 0 } })() })
    }
    // 配置版本号（存储文件 mtime 的最大值）：渲染器轮询它，配置一变就自己重载
    if (rel === 'api/wallpaper/rev' && (method === 'GET' || method === 'HEAD')) {
      if (!isLoopback(req)) return sendJson(res, 403, { error: 'loopback_only' })
      let rev = 0
      try {
        rev = wallpaperStore.rev()
      } catch {}
      return sendJson(res, 200, { rev })
    }
    // 校验一个路径是否存在（添加来源前先确认，省得用户加了扫不出东西）
    if (rel === 'api/wallpaper/check' && method === 'POST') {
      if (!isLoopback(req)) return sendJson(res, 403, { error: 'loopback_only' })
      let body = {}
      try {
        body = JSON.parse((await readBody(req)) || '{}')
      } catch {
        return sendJson(res, 400, { error: 'invalid_json' })
      }
      const raw = String((body && body.path) || '').trim()
      if (!raw) return sendJson(res, 400, { error: 'path_required' })
      let resolved
      try {
        resolved = path.resolve(raw)
      } catch {
        return sendJson(res, 400, { error: 'bad_path' })
      }
      let st
      try {
        st = fs.statSync(resolved)
      } catch {
        return sendJson(res, 200, { ok: false, exists: false, path: raw })
      }
      return sendJson(res, 200, { ok: true, exists: true, isDir: st.isDirectory(), path: resolved })
    }
    // 弹系统原生「选择文件夹」对话框，把选中的绝对路径回给设置页
    if (rel === 'api/wallpaper/pick-folder' && method === 'POST') {
      if (!isLoopback(req)) return sendJson(res, 403, { error: 'loopback_only' })
      const picked = await new Promise((resolve) => {
        try {
          // 中文路径不能走 stdout（PowerShell 5.1 控制台是 GBK，Node 按 UTF-8 解码会乱码）
          // 让 PowerShell 把结果写成 UTF-8 文件，Node 再读回来
          const tmp = path.join(os.tmpdir(), 'dsh-pick-' + Date.now() + '.txt')
          const q = (s) => "'" + String(s).replace(/'/g, "''") + "'"
          const script = [
            'Add-Type -AssemblyName System.Windows.Forms',
            '$d = New-Object System.Windows.Forms.FolderBrowserDialog',
            '$d.Description = "选择壁纸文件夹"',
            '$d.ShowNewFolderButton = $false',
            '$f = New-Object System.Windows.Forms.Form',
            '$f.TopMost = $true',
            '$f.WindowState = "Minimized"',
            '$f.ShowInTaskbar = $false',
            '$r = $d.ShowDialog($f)',
            '$f.Dispose()',
            'if ($r -eq [System.Windows.Forms.DialogResult]::OK) { [System.IO.File]::WriteAllText(' + q(tmp) + ', $d.SelectedPath, [System.Text.Encoding]::UTF8) }',
          ].join('; ')
          const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-STA', '-Command', script], { windowsHide: true })
          const timer = setTimeout(() => {
            try { child.kill() } catch {}
            resolve('')
          }, 120000)
          const finish = () => {
            clearTimeout(timer)
            let picked = ''
            try {
              picked = fs.readFileSync(tmp, 'utf8').replace(/^\uFEFF/, '').trim()
              fs.unlinkSync(tmp)
            } catch {}
            resolve(picked)
          }
          child.on('error', () => { clearTimeout(timer); resolve('') })
          child.on('close', finish)
        } catch {
          resolve('')
        }
      })
      if (picked) return sendJson(res, 200, { ok: true, path: picked })
      return sendJson(res, 200, { ok: false, error: 'cancelled' })
    }

    if (rel === 'api/wallpaper/open' && method === 'POST') {
      if (!isLoopback(req)) return sendJson(res, 403, { error: 'loopback_only' })
      let query
      try {
        query = new URL(String(req.url || '/'), 'http://127.0.0.1').searchParams
      } catch {
        return sendJson(res, 400, { error: 'bad_url' })
      }
      const target = String(query.get('path') || '').trim()
      if (!target) return sendJson(res, 400, { error: 'path_required' })
      let resolved
      try {
        resolved = path.resolve(target)
      } catch {
        return sendJson(res, 400, { error: 'bad_path' })
      }
      let st
      try {
        st = fs.statSync(resolved)
      } catch {
        return sendJson(res, 404, { error: 'not_found' })
      }
      // 文件就打开它所在的文件夹（explorer 的 /select 传参在带空格时不可靠）
      const dir = st.isDirectory() ? resolved : path.dirname(resolved)
      try {
        const child = spawn('explorer.exe', [dir], { detached: true, stdio: 'ignore' })
        child.unref()
      } catch (err) {
        return sendJson(res, 500, { error: 'open_failed', message: String((err && err.message) || err) })
      }
      return sendJson(res, 200, { ok: true, dir })
    }

    if (rel === 'api/wallpaper/upload' && method === 'POST') {
      if (!isLoopback(req)) return sendJson(res, 403, { error: 'loopback_only' })
      let query
      try {
        query = new URL(String(req.url || '/'), 'http://127.0.0.1').searchParams
      } catch {
        return sendJson(res, 400, { error: 'bad_url' })
      }
      const upLayout = query.get('layout') || 'single'
      const upZone = query.get('zone')
      const upKind = query.get('kind') === 'video' ? 'video' : 'image'
      const targetDir = builtinDirFor(upLayout, upZone, upKind)
      const exts = upKind === 'video' ? VIDEO_EXTS : IMAGE_EXTS
      const rawName = String(query.get('name') || '').trim() || (upKind === 'video' ? `video-${Date.now()}.mp4` : `image-${Date.now()}.png`)
      const base = path.basename(rawName).replace(/[\\/:*?"<>|]/g, '_').slice(0, 120)
      const ext = path.extname(base).toLowerCase()
      if (!exts.has(ext)) return sendJson(res, 400, { error: 'bad_ext' })
      let buf
      try {
        buf = await readBodyBuffer(req)
      } catch (err) {
        return sendJson(res, 413, { error: 'too_large', message: String((err && err.message) || err) })
      }
      if (!buf || buf.length < 16) return sendJson(res, 400, { error: 'empty' })
      try {
        fs.mkdirSync(targetDir, { recursive: true })
        const stem = base.slice(0, base.length - ext.length)
        let target = path.join(targetDir, base)
        for (let i = 1; fs.existsSync(target) && i < 500; i++) {
          target = path.join(targetDir, `${stem} (${i})${ext}`)
        }
        fs.writeFileSync(target, buf)
        return sendJson(res, 200, { ok: true, file: target, bytes: buf.length })
      } catch (err) {
        return sendJson(res, 500, { error: 'write_failed', message: String((err && err.message) || err) })
      }
    }

    if ((rel === 'api/wallpaper/images' || rel === 'api/wallpaper/image' || rel === 'api/wallpaper/builtin') && (method === 'GET' || method === 'HEAD')) {
      if (!isLoopback(req)) return sendJson(res, 403, { error: 'loopback_only' })
      let query
      try {
        query = new URL(String(req.url || '/'), 'http://127.0.0.1').searchParams
      } catch {
        return sendJson(res, 400, { error: 'bad_url' })
      }

      if (rel === 'api/wallpaper/builtin') {
        const bLayout = query.get('layout') || 'single'
        const bZone = query.get('zone')
        const bKind = query.get('kind') === 'video' ? 'video' : 'image'
        const dir = builtinDirFor(bLayout, bZone, bKind)
        try {
          fs.mkdirSync(dir, { recursive: true })
        } catch {}
        const files = listBuiltinFiles(dir, bKind)
        return sendJson(res, 200, { ok: true, dir, root: BUILTIN_DIR, kind: bKind, layout: bLayout, zone: Number(bZone) || 0, files, images: bKind === 'image' ? files : [] })
      }

      if (rel === 'api/wallpaper/images') {
        const dir = String(query.get('dir') || '').trim()
        if (!dir) return sendJson(res, 400, { error: 'dir_required' })
        let resolved
        try {
          resolved = path.resolve(dir)
        } catch {
          return sendJson(res, 400, { error: 'bad_dir' })
        }
        let st
        try {
          st = fs.statSync(resolved)
        } catch {
          return sendJson(res, 404, { error: 'not_found' })
        }
        if (st.isFile()) {
          const ok = IMAGE_EXTS.has(path.extname(resolved).toLowerCase())
          return sendJson(res, 200, {
            ok: true,
            dir: resolved,
            images: ok ? [{ name: path.basename(resolved), path: resolved, size: st.size, mtime: Math.round(st.mtimeMs) }] : [],
          })
        }
        if (!st.isDirectory()) return sendJson(res, 400, { error: 'not_dir' })
        const recursive = String(query.get('recursive') || '1') !== '0'
        return sendJson(res, 200, { ok: true, dir: resolved, images: listImages(resolved, recursive) })
      }

      // api/wallpaper/image?src=<绝对路径>
      const src = String(query.get('src') || '').trim()
      if (!src) return sendJson(res, 400, { error: 'src_required' })
      if (!isAllowedImage(readWallpaperConfig(), src)) return sendJson(res, 403, { error: 'not_allowed' })
      const file = path.resolve(src)
      let stat
      try {
        stat = fs.statSync(file)
      } catch {
        return sendJson(res, 404, { error: 'not_found' })
      }
      if (!stat.isFile()) return sendJson(res, 404, { error: 'not_found' })
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Content-Length': stat.size,
        'Cache-Control': 'private, max-age=1296000',
        'X-Content-Type-Options': 'nosniff',
      })
      if (method === 'HEAD') return res.end()
      const stream = fs.createReadStream(file)
      stream.on('error', () => {
        try {
          res.destroy()
        } catch {}
      })
      return stream.pipe(res)
    }

    if (method !== 'GET' && method !== 'HEAD') return sendJson(res, 405, { error: 'method_not_allowed' })

    if (rel.startsWith('icons/')) {
      const target = safeJoin(ICONS_DIR, rel.slice('icons/'.length))
      if (!target) return sendJson(res, 404, { error: 'not_found' })
      return sendFile(req, res, target)
    }

    if (rel.startsWith('modules/')) {
      const [, rawId, ...rest] = rel.split('/')
      const dir = moduleDir(rawId)
      const file = rest.join('/')
      if (!dir || !file) return sendJson(res, 404, { error: 'not_found' })
      const target = safeJoin(dir, file)
      if (!target) return sendJson(res, 404, { error: 'not_found' })
      return sendFile(req, res, target)
    }

    if (rel === '' || rel === 'index.html') return sendFile(req, res, path.join(PAGE_DIR, 'index.html'))
    if (rel === 'icon.svg') return sendFile(req, res, path.join(PKG_ROOT, 'icon.svg'))
    const target = safeJoin(PAGE_DIR, rel)
    if (!target) return sendJson(res, 404, { error: 'not_found' })
    return sendFile(req, res, target)
  }
}

/** 读壳自己的配置（data/modules/hub.json），读不到就给空对象。 */
function readShellConfig() {
  try {
    const raw = fs.readFileSync(path.join(DATA_DIR, 'modules', 'hub.json'), 'utf8').replace(/^\uFEFF/, '')
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

/**
 * 读壁纸模块的配置（新存储见 lib/wallpaper-store.js）。
 * 壁纸功能不走 readConfig()，因为它要拿 sources 做"只允许读已登记路径"的白名单。
 */
function readWallpaperConfig() {
  try {
    const cfg = wallpaperStore.readConfig()
    // 给渲染器/设置页一个共享内置库根目录：分区「当前图」指向内置图时，
    // 渲染器据此判断「这张虽然不在池清单里、但允许显示」（否则会退回池里第一张）。
    if (cfg && typeof cfg === 'object') cfg.builtinRoot = BUILTIN_DIR
    return cfg
  } catch {
    return {}
  }
}

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.avif'])
const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.mkv', '.m4v'])

/** 池的来源：v2 用 pools[kind].sources；老配置（v1）的 sources 当作图片池。 */
function poolSources(cfg, kind, zone, layoutName) {
  if (zone !== undefined && zone !== null && zone !== '') {
    // 关键：分区来源必须按"当前请求的布局"取，不能按 settings.json 里持久化的布局取。
    // （2026-11-24 双分区加图跳三分区，就是同一类"隐式按旧布局读/写"的毛病。）
    const zs = cfg && cfg.layoutZones && layoutName && Array.isArray(cfg.layoutZones[layoutName])
      ? cfg.layoutZones[layoutName]
      : (cfg && Array.isArray(cfg.zones) ? cfg.zones : null)
    const z = zs ? zs[Number(zone)] : null
    const zp = z && z.pools && z.pools[kind]
    if (zp && Array.isArray(zp.sources)) return zp.sources
    return []
  }
  const pool = cfg && cfg.pools && cfg.pools[kind]
  if (pool && Array.isArray(pool.sources) && pool.sources.length) return pool.sources
  return []
}

/** 扫一个池：按 kind 的扩展名白名单、各扫各的，不共享结果。 */
function scanPool(cfg, kind, limit = 50000, zone, layoutName) {
  const exts = kind === 'video' ? VIDEO_EXTS : IMAGE_EXTS
  const out = []
  const seen = new Set()
  const pushFile = (file, st) => {
    const low = file.toLowerCase()
    if (seen.has(low)) return
    seen.add(low)
    out.push({ name: path.basename(file), path: file, size: st.size, mtime: Math.round(st.mtimeMs) })
  }
  const walkDir = (dir, depth) => {
    if (out.length >= limit || depth > 6) return
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (out.length >= limit) return
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walkDir(full, depth + 1)
        continue
      }
      if (!exts.has(path.extname(entry.name).toLowerCase())) continue
      let st
      try {
        st = fs.statSync(full)
      } catch {
        continue
      }
      pushFile(full, st)
    }
  }
  for (const src of poolSources(cfg, kind, zone, layoutName)) {
    if (!src || typeof src.path !== 'string' || !src.path.trim()) continue
    let resolved
    try {
      resolved = path.resolve(src.path.trim())
    } catch {
      continue
    }
    let st
    try {
      st = fs.statSync(resolved)
    } catch {
      continue
    }
    if (st.isFile()) {
      if (exts.has(path.extname(resolved).toLowerCase())) pushFile(resolved, st)
      continue
    }
    walkDir(resolved, 0)
  }
  // 该分区自己的内置图库/视频库：各扫各的，全局池等于 single 的 zone0
  try {
    const bdir = builtinDirFor(layoutName || 'single', zone === undefined || zone === null || zone === '' ? 0 : zone, kind)
    if (fs.statSync(bdir).isDirectory()) walkDir(bdir, 0)
  } catch {}
  out.sort((a, b) => a.path.localeCompare(b.path, 'zh-Hans-CN'))
  return out
}

/** 配置里登记过的来源：v2 的 pools.*.sources + v1 的 sources[] + current + 内置图库。 */
function wallpaperSources(cfg) {
  const list = []
  const push = (p, folder) => {
    if (typeof p !== 'string' || !p.trim()) return
    try {
      list.push({ path: path.resolve(p.trim()), folder })
    } catch {}
  }
  for (const kind of ['image', 'video']) {
    for (const src of poolSources(cfg, kind)) {
      if (!src || typeof src !== 'object') continue
      push(src.path, src.kind !== 'file')
    }
    // 所有布局的分区来源都要进白名单（否则切布局后，新布局分区里的图会被当成"未登记"挡掉）
    const bags = []
    if (cfg && cfg.layoutZones && typeof cfg.layoutZones === 'object') {
      for (const name of Object.keys(cfg.layoutZones)) {
        if (Array.isArray(cfg.layoutZones[name])) bags.push(cfg.layoutZones[name])
      }
    }
    if (cfg && Array.isArray(cfg.zones)) bags.push(cfg.zones)
    for (const arr of bags) {
      arr.forEach((z) => {
        const zp = z && z.pools && z.pools[kind]
        for (const src of Array.isArray(zp && zp.sources) ? zp.sources : []) {
          if (!src || typeof src !== 'object') continue
          push(src.path, src.kind !== 'file')
        }
      })
    }
  }
  push(cfg.current, false)
  // 内置图库永远允许读（拖进去的图不能被白名单挡住）
  list.push({ path: BUILTIN_DIR, folder: true })
  return list
}

/** 只允许读「登记过的来源」里的图片/视频，防止变成任意文件读取。 */
function isAllowedMedia(cfg, file, kinds) {
  let target
  try {
    target = path.resolve(file)
  } catch {
    return false
  }
  const ext = path.extname(target).toLowerCase()
  const allowImage = !kinds || kinds.includes('image')
  const allowVideo = !kinds || kinds.includes('video')
  if (!((allowImage && IMAGE_EXTS.has(ext)) || (allowVideo && VIDEO_EXTS.has(ext)))) return false
  for (const src of wallpaperSources(cfg)) {
    if (target === src.path) return true
    // Windows 路径大小写不敏感，比较时统一小写
    const a = target.toLowerCase()
    const b = src.path.toLowerCase()
    if (src.folder && a.startsWith(b + path.sep)) return true
  }
  return false
}

function isAllowedImage(cfg, file) {
  return isAllowedMedia(cfg, file, ['image'])
}

/** 用 Windows 自带的 System.Drawing 生成一张缩略图（不装任何图像库）。 */
function makeThumb(file, out, width) {
  return new Promise((resolve) => {
    try {
      fs.mkdirSync(THUMB_DIR, { recursive: true })
      const script = [
        'Add-Type -AssemblyName System.Drawing',
        '$img=[System.Drawing.Image]::FromFile($env:DSH_SRC)',
        '$w=[int]$env:DSH_W',
        '$h=[int]($img.Height*$w/$img.Width); if($h -lt 1){$h=1}',
        '$bmp=New-Object System.Drawing.Bitmap $w,$h',
        '$g=[System.Drawing.Graphics]::FromImage($bmp)',
        '$g.InterpolationMode=[System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic',
        '$g.DrawImage($img,0,0,$w,$h)',
        '$bmp.Save($env:DSH_OUT,[System.Drawing.Imaging.ImageFormat]::Jpeg)',
        '$g.Dispose(); $bmp.Dispose(); $img.Dispose()',
      ].join('; ')
      const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], {
        windowsHide: true,
        env: { ...process.env, DSH_SRC: file, DSH_OUT: out, DSH_W: String(width) },
      })
      const timer = setTimeout(() => {
        try { child.kill() } catch {}
        resolve(false)
      }, 15000)
      child.on('error', () => {
        clearTimeout(timer)
        resolve(false)
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        resolve(code === 0 && fs.existsSync(out))
      })
    } catch {
      resolve(false)
    }
  })
}

/** 扫一个目录里的图片（不递归太深），给设置页挑图用。只回元数据，不回内容。 */
function listImages(dir, recursive, limit = 5000) {
  const out = []
  const walk = (current, depth) => {
    if (out.length >= limit || depth > 6) return
    let entries
    try {
      entries = fs.readdirSync(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (out.length >= limit) return
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) {
        if (recursive) walk(full, depth + 1)
        continue
      }
      if (!IMAGE_EXTS.has(path.extname(entry.name).toLowerCase())) continue
      let st
      try {
        st = fs.statSync(full)
      } catch {
        continue
      }
      out.push({ name: entry.name, path: full, size: st.size, mtime: Math.round(st.mtimeMs) })
    }
  }
  walk(dir, 0)
  return out
}

/**
 * 壁纸渲染器的引导脚本：只负责把 /settings-hub/wallpaper.js 塞进页面。
 * 刻意做得很小且很少改——桌面 App 的注入载荷是启动时快照，改这一行要重启，
 * 而 wallpaper.js 是静态文件，改了刷新页面就生效。
 */
export function wallpaperBootScript(prefix) {
  const src = JSON.stringify(prefix + '/wallpaper.js')
  return `(function () {
  try {
    if (document.getElementById('dsh-wallpaper-boot')) return;
    var s = document.createElement('script');
    s.id = 'dsh-wallpaper-boot';
    s.src = ${src};
    s.async = true;
    (document.head || document.documentElement).appendChild(s);
  } catch (e) {}
})()`
}

/**
 * 注入到 DSH 页面里的入口脚本：左下角一个圆形按钮，点开一层「设置中心」窗口（iframe），
 * Esc / 点遮罩 / 右上角 × 关闭。只加一个按钮和一层浮层，不碰 DSH 的任何 DOM 结构。
 * 用 inline script 注入（和 dsh-whale-widget 同一条通道）；万一被 CSP 挡了，
 * 也就是按钮不出现，不会影响 DSH 本身。
 */
export function entryScript(prefix) {
  const url = JSON.stringify(prefix + '/')
  return `(function () {
  try {
    if (window.__dshSettingsHubEntry) return;
    window.__dshSettingsHubEntry = true;
    var HUB = ${url};
    var ID = 'dsh-settings-hub-layer';

    function closeLayer() {
      var layer = document.getElementById(ID);
      if (layer) {
        if (layer.__onResize) window.removeEventListener('resize', layer.__onResize);
        layer.remove();
      }
      document.removeEventListener('keydown', onKey, true);
    }
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); closeLayer(); }
    }
    // 焦点在 iframe 里时外层收不到 Esc，由子页面 postMessage 过来兜底
    function onMessage(e) {
      try {
        if (!e || !e.data || e.data.type !== 'dsh-settings-hub:close') return;
        if (document.getElementById(ID)) closeLayer();
      } catch (err) {}
    }
    window.addEventListener('message', onMessage);
    // 弹层位置记忆（按当前页面 origin 存；DSH 换端口会回到居中，属正常）
    var POS_KEY = 'dsh-settings-hub:panel-pos';
    function readPos() {
      try {
        var p = JSON.parse(localStorage.getItem(POS_KEY) || 'null');
        if (p && typeof p.left === 'number' && typeof p.top === 'number') return p;
      } catch (err) {}
      return null;
    }
    function savePos(left, top) {
      try { localStorage.setItem(POS_KEY, JSON.stringify({ left: Math.round(left), top: Math.round(top) })); } catch (err) {}
    }
    function clampNum(n, min, max) { return Math.max(min, Math.min(max, n)); }

    function openLayer() {
      if (document.getElementById(ID)) return;
      var layer = document.createElement('div');
      layer.id = ID;
      layer.style.cssText = 'position:fixed;inset:0;z-index:2147483001;background:rgba(0,0,0,.38)';

      var panel = document.createElement('div');
      panel.style.cssText = 'position:fixed;display:flex;flex-direction:column;width:min(880px,95vw);height:min(880px,94vh);border-radius:16px;overflow:hidden;box-shadow:0 24px 70px rgba(0,0,0,.4);background:#f7f8fa';

      // 标题栏 = 拖动把手（iframe 内部收不到拖拽，所以把手必须在 iframe 外面）
      var bar = document.createElement('div');
      bar.style.cssText = 'flex:none;height:30px;display:flex;align-items:center;gap:8px;padding:0 6px 0 10px;background:#eef0f3;border-bottom:1px solid rgba(0,0,0,.08);cursor:grab;user-select:none;touch-action:none';
      var dot = document.createElement('span');
      dot.style.cssText = 'width:6px;height:6px;border-radius:50%;background:#4b6bff;opacity:.75;flex:none';
      var title = document.createElement('span');
      title.textContent = '设置中心';
      title.style.cssText = 'font:12px/1 "Segoe UI","Microsoft YaHei",system-ui,sans-serif;color:#5a6270;flex:1;letter-spacing:.02em';
      var close = document.createElement('button');
      close.type = 'button';
      close.title = '关闭';
      close.setAttribute('aria-label', '关闭设置中心');
      close.textContent = '\\u00d7';
      close.style.cssText = 'flex:none;width:24px;height:22px;border-radius:6px;border:0;background:transparent;color:#5a6270;font-size:16px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center';
      close.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
      close.addEventListener('click', function (e) { e.stopPropagation(); closeLayer(); });
      bar.append(dot, title, close);

      var frame = document.createElement('iframe');
      frame.src = HUB + '?embed=1';
      frame.title = '设置中心';
      frame.style.cssText = 'flex:1;width:100%;border:0;display:block;background:transparent';

      panel.append(bar, frame);
      layer.appendChild(panel);
      layer.addEventListener('click', function (e) { if (e.target === layer) closeLayer(); });
      document.body.appendChild(layer);
      document.addEventListener('keydown', onKey, true);

      function placeAt(left, top) {
        var w = panel.offsetWidth, h = panel.offsetHeight;
        var maxLeft = Math.max(8, window.innerWidth - w - 8);
        var maxTop = Math.max(8, window.innerHeight - h - 8);
        var l = clampNum(left, 8, maxLeft);
        var t = clampNum(top, 8, maxTop);
        panel.style.left = Math.round(l) + 'px';
        panel.style.top = Math.round(t) + 'px';
        return { left: l, top: t };
      }
      function centerPanel() {
        var w = panel.offsetWidth, h = panel.offsetHeight;
        return placeAt((window.innerWidth - w) / 2, (window.innerHeight - h) / 2);
      }
      var saved = readPos();
      if (saved) placeAt(saved.left, saved.top); else centerPanel();

      var dragging = false, startX = 0, startY = 0, originLeft = 0, originTop = 0;
      function onDown(e) {
        if (e.button !== undefined && e.button !== 0) return;
        dragging = true;
        startX = e.clientX;
        startY = e.clientY;
        originLeft = parseFloat(panel.style.left) || 0;
        originTop = parseFloat(panel.style.top) || 0;
        bar.style.cursor = 'grabbing';
        try { bar.setPointerCapture(e.pointerId); } catch (err) {}
        e.preventDefault();
      }
      function onMove(e) {
        if (!dragging) return;
        placeAt(originLeft + (e.clientX - startX), originTop + (e.clientY - startY));
      }
      function onUp() {
        if (!dragging) return;
        dragging = false;
        bar.style.cursor = 'grab';
        savePos(parseFloat(panel.style.left) || 0, parseFloat(panel.style.top) || 0);
      }
      bar.addEventListener('pointerdown', onDown);
      bar.addEventListener('pointermove', onMove);
      bar.addEventListener('pointerup', onUp);
      bar.addEventListener('pointercancel', onUp);
      // 双击标题栏：回到居中
      bar.addEventListener('dblclick', function () {
        var c = centerPanel();
        savePos(c.left, c.top);
      });
      // 窗口变了，别把面板留在外面
      layer.__onResize = function () {
        placeAt(parseFloat(panel.style.left) || 0, parseFloat(panel.style.top) || 0);
      };
      window.addEventListener('resize', layer.__onResize);
      try { frame.focus(); } catch (err) {}
    }

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.title = '设置中心';
    btn.setAttribute('aria-label', '设置中心');
    btn.style.cssText = 'position:fixed;left:14px;bottom:14px;z-index:2147483000;width:20px;height:20px;border-radius:6px;display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0;border:0;background:transparent;color:inherit;opacity:.6;transition:background .15s ease,opacity .15s ease';
    btn.onmouseenter = function () { btn.style.background = 'rgba(127,127,127,.18)'; btn.style.opacity = '.95'; };
    btn.onmouseleave = function () { btn.style.background = 'transparent'; btn.style.opacity = '.55'; };
    // 图标：2×2 实心圆角方块（和设置中心自己的图标同一套形象，18–20px 下最清楚）
    btn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">'
      + '<rect x="3" y="3" width="8" height="8" rx="2.2"></rect>'
      + '<rect x="13" y="3" width="8" height="8" rx="2.2"></rect>'
      + '<rect x="3" y="13" width="8" height="8" rx="2.2"></rect>'
      + '<rect x="13" y="13" width="8" height="8" rx="2.2"></rect>'
      + '</svg>';
    btn.addEventListener('click', openLayer);
    document.body.appendChild(btn);

    // 定位：贴在左下角账号行里「名字」文字的右侧，隔一个中文字宽（1em）。
    // 关键：不贴账号按钮的右边缘——那个按钮几乎占满侧栏宽度，贴右边缘就跑到对话窗里了。
    // 量不到名字文字时，退到账号按钮内部靠右；连账号按钮都找不到才退回左下角固定位置。
    var SIZE = 20;
    function px(el) { try { return parseFloat(getComputedStyle(el).fontSize) || 16; } catch (e) { return 16; } }
    function findAnchor() {
      var vh = window.innerHeight;
      var best = null, bestD = Infinity;
      var nodes = document.querySelectorAll('button,[role="button"],a,img');
      for (var i = 0; i < nodes.length; i++) {
        var el = nodes[i];
        if (el === btn || (btn.contains && btn.contains(el))) continue;
        var host = (el.closest && el.closest('button,[role="button"],a')) || el;
        if (host === btn) continue;
        var r = host.getBoundingClientRect();
        if (r.width < 14 || r.height < 14) continue;
        if (r.bottom > vh + 1 || r.top < vh - 140) continue;
        if (r.right > 440) continue;
        var d = Math.abs(r.left - 16) + Math.abs(r.bottom - (vh - 12));
        if (d < bestD) { bestD = d; best = host; }
      }
      return best;
    }
    // 在账号行里找「名字」那段文字：最右边、最内层、有真实文字的叶子元素。
    // 只有符号的（⋯ / · / 版本括号之类）跳过，否则会贴到行尾的菜单图标上。
    function nameEl(row) {
      var best = null, bestRight = -Infinity;
      var kids = row.querySelectorAll('span,div,p,strong,b,em,i');
      for (var i = 0; i < kids.length; i++) {
        var el = kids[i];
        if (el === btn) continue;
        var txt = (el.textContent || '').trim();
        if (!txt) continue;
        if (/^[\\p{P}\\p{S}\\s]+$/u.test(txt)) continue;
        var r = el.getBoundingClientRect();
        if (r.width < 6 || r.height < 8) continue;
        var inner = el.children, deeper = false;
        for (var j = 0; j < inner.length; j++) {
          if ((inner[j].textContent || '').trim()) { deeper = true; break; }
        }
        if (deeper) continue;
        if (r.right > bestRight) { bestRight = r.right; best = el; }
      }
      return best;
    }
    function place() {
      var a = findAnchor();
      if (!a) {
        btn.style.left = '14px';
        btn.style.top = '';
        btn.style.bottom = '14px';
        return;
      }
      var row = a.getBoundingClientRect();
      var label = nameEl(a);
      var lr = label ? label.getBoundingClientRect() : null;
      var gap = label ? px(label) : px(a);
      var left = lr ? lr.right + gap : row.right - SIZE - 6;
      var maxLeft = row.right - SIZE - 4;   // 不许越过账号行右边缘（=不许跑出侧栏）
      if (left > maxLeft) left = maxLeft;
      if (left < row.left + 2) left = row.left + 2;
      btn.style.left = Math.round(left) + 'px';
      btn.style.top = Math.round(row.top + row.height / 2 - SIZE / 2) + 'px';
      btn.style.bottom = 'auto';
    }
    place();
    setTimeout(place, 300);
    setTimeout(place, 1200);
    window.addEventListener('resize', place);
    var placeTimer;
    try {
      new MutationObserver(function () {
        clearTimeout(placeTimer);
        placeTimer = setTimeout(place, 250);
      }).observe(document.body, { childList: true, subtree: true });
    } catch (e) {}

    // 窄屏（手机直通）默认不显示，遵守"手机端零破坏"；拉宽后自动回来。
    function syncNarrow() {
      btn.style.display = window.innerWidth <= 700 ? 'none' : 'flex';
    }
    syncNarrow();
    window.addEventListener('resize', syncNarrow);
  } catch (err) {
    try { console.warn('[settings-hub] entry failed', err); } catch (e) {}
  }
})()`
}

export const inject = ['webServer']

export function apply(ctx) {
  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: PREFIX, handler: createHandler(ctx) }))

  // DSH 页面里的入口：往 index 注入一行脚本，画出左下角的小按钮。
  // 在「关于」页里可以关掉（hub.json 的 dshEntry=false），关掉后连脚本都不注入。
  ctx.effect(() => ctx.on('webserver/index-inject', (table) => {
    try {
      if (!Array.isArray(table)) return
      if (readShellConfig().dshEntry === false) return
      table.push({ kind: 'script', placement: 'body', text: entryScript(PREFIX) })
    } catch (err) {
      try { console.warn('[settings-hub] index inject failed', err) } catch {}
    }
  }))

  // 壁纸渲染器：和入口按钮分开推，关掉入口不影响壁纸。
  // 桌面 App 的注入载荷是启动时快照，所以这里只推一行"引导脚本"，真正的渲染逻辑在静态文件 wallpaper.js 里。
  ctx.effect(() => ctx.on('webserver/index-inject', (table) => {
    try {
      if (!Array.isArray(table)) return
      if (readShellConfig().wallpaper === false) return
      table.push({ kind: 'script', placement: 'body', text: wallpaperBootScript(PREFIX) })
    } catch (err) {
      try { console.warn('[settings-hub] wallpaper inject failed', err) } catch {}
    }
  }))

  // 启动即刻写一次 portal.json；若那一刻端口还没绑上，1s / 3s 后再补。
  writePortal(ctx)
  const timers = [setTimeout(() => writePortal(ctx), 1000), setTimeout(() => writePortal(ctx), 3000)]
  ctx.effect(() => () => { for (const timer of timers) clearTimeout(timer) })

  try {
    console.log(`[settings-hub] ${PKG.name}@${PKG.version} mounted at ${PREFIX}/`)
  } catch {}
}
