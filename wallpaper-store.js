/**
 * 壁纸配置存储（阶段 2：一布局一文件、三条通道各写各的）
 *
 * 设计纪律（别破坏）：
 * 1. 一个文件只有一个"主人"，通道之间不共享写入口：
 *      settings.json          ← PUT /modules/wallpaper/config（只写设置，永远不写布局）
 *      layout-<layout>.json   ← apply-layout / zone-save（只写该布局的分区元数据）
 *      lists/pools-<kind>.json        ← scan（无 zone 的全局池）
 *      lists/<layout>-<i>-<kind>.json ← scan（某个分区的池）
 * 2. 谁都不许"整体覆盖别人"：每个写函数都先读自己的旧文件、做防御合并，再原子写。
 * 3. 清单（上万条路径）永远单独文件，任何一次保存都不会把 2MB 配置整个重写。
 * 4. 旧文件（data/modules/wallpaper.json + wallpaper-lists.json）只读、不删；迁移前先备份。
 */
import fs from 'node:fs'
import path from 'node:path'

export const LAYOUTS = ['single', 'dual', 'triple']
export const KINDS = ['image', 'video']
export const LAYOUT_COUNT = { single: 1, dual: 2, triple: 3 }

function readJson(file, fallback) {
  try {
    const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : fallback
  } catch {
    return fallback
  }
}

function writeJson(file, value) {
  const body = JSON.stringify(value ?? {}, null, 2)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, body, 'utf8')
  fs.renameSync(tmp, file)
  return { file, bytes: Buffer.byteLength(body) }
}

function clone(v) {
  try {
    return v === undefined ? undefined : JSON.parse(JSON.stringify(v))
  } catch {
    return undefined
  }
}

function isObj(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

/** 把 zone 里的 pools[kind].list 摘出来（返回副本，不动入参） */
function stripZoneLists(zone) {
  const z = clone(zone) || {}
  const bag = {}
  if (isObj(z.pools)) {
    for (const k of KINDS) {
      const p = z.pools[k]
      if (isObj(p) && Array.isArray(p.list)) {
        bag[k] = p.list
        delete z.pools[k].list
      }
    }
  }
  return { zone: z, lists: bag }
}

/** 把 list 合并回 zone（原位） */
function injectZoneLists(zone, bag) {
  if (!isObj(zone)) return zone
  if (!isObj(zone.pools)) zone.pools = {}
  for (const k of KINDS) {
    if (!isObj(zone.pools[k])) zone.pools[k] = {}
    if (Array.isArray(bag && bag[k])) zone.pools[k].list = bag[k]
    else if (!Array.isArray(zone.pools[k].list)) zone.pools[k].list = []
  }
  return zone
}

function eqBytes(a, b) {
  return a === b
}

export function createWallpaperStore(opts) {
  // legacyDir：老文件所在目录（data/modules）
  // dataDir  ：新存储根目录（data/modules/wallpaper）
  const legacyDir = opts.legacyDir
  const dataDir = opts.dataDir
  const legacyFile = path.join(legacyDir, 'wallpaper.json')
  const legacyListsFile = path.join(legacyDir, 'wallpaper-lists.json')
  const settingsFile = path.join(dataDir, 'settings.json')
  const listsDir = path.join(dataDir, 'lists')
  const metaFile = path.join(dataDir, '_meta.json')

  const layoutFile = (name) => path.join(dataDir, `layout-${name}.json`)
  const poolsListFile = (kind) => path.join(listsDir, `pools-${kind}.json`)
  const zoneListFile = (layout, zone, kind) => path.join(listsDir, `${layout}-${zone}-${kind}.json`)

  function readLegacy() {
    const cfg = readJson(legacyFile, {})
    const lists = readJson(legacyListsFile, { pools: {}, zones: {} })
    return { cfg, lists }
  }

  /** 迁移前把旧文件原样复制一份（不删、不改旧文件） */
  function backupLegacy() {
    try {
      if (!fs.existsSync(legacyFile)) return null
      const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
      const dir = path.join(dataDir, `_legacy-backup-${stamp}`)
      fs.mkdirSync(dir, { recursive: true })
      fs.copyFileSync(legacyFile, path.join(dir, 'wallpaper.json'))
      if (fs.existsSync(legacyListsFile)) fs.copyFileSync(legacyListsFile, path.join(dir, 'wallpaper-lists.json'))
      return dir
    } catch {
      return null
    }
  }

  /** 首次运行时把旧配置拆到新结构；之后什么都不做 */
  function ensure() {
    if (fs.existsSync(settingsFile)) return false
    const hasLegacy = fs.existsSync(legacyFile)
    if (!hasLegacy) {
      fs.mkdirSync(dataDir, { recursive: true })
      writeJson(settingsFile, { version: 2 })
      writeJson(metaFile, { migratedAt: new Date().toISOString(), fromLegacy: false })
      return true
    }
    const backup = backupLegacy()
    const { cfg, lists } = readLegacy()

    // settings：除了布局和清单，全归设置
    const settings = clone(cfg) || {}
    const legacyZones = Array.isArray(cfg.zones) ? clone(cfg.zones) : []
    const legacyLayouts = isObj(cfg.layoutZones) ? clone(cfg.layoutZones) : null
    delete settings.layoutZones
    delete settings.zones
    settings.version = 2
    const pools = isObj(settings.pools) ? settings.pools : {}
    for (const k of KINDS) {
      if (!isObj(pools[k])) pools[k] = {}
      // 全局池清单 → 独立文件
      const fromCfg = isObj(cfg.pools) && isObj(cfg.pools[k]) && Array.isArray(cfg.pools[k].list) ? cfg.pools[k].list : null
      const fromLists = isObj(lists.pools) && Array.isArray(lists.pools[k]) ? lists.pools[k] : null
      const list = fromCfg || fromLists || []
      delete pools[k].list
      writeJson(poolsListFile(k), { list, scanAt: pools[k].scanAt || null })
    }
    settings.pools = pools
    writeJson(settingsFile, settings)

    // 布局：优先 layoutZones，其次把老 zones 归到当前布局
    const layouts = {}
    if (legacyLayouts) {
      for (const name of LAYOUTS) if (Array.isArray(legacyLayouts[name])) layouts[name] = clone(legacyLayouts[name])
    }
    const currentName = LAYOUTS.includes(settings.layout) ? settings.layout : 'single'
    if (!layouts[currentName] && legacyZones.length) layouts[currentName] = legacyZones
    for (const name of LAYOUTS) {
      const zones = Array.isArray(layouts[name]) ? layouts[name] : []
      const out = []
      for (let i = 0; i < LAYOUT_COUNT[name]; i++) {
        const src = zones[i] && isObj(zones[i]) ? zones[i] : {}
        const { zone, lists: bag } = stripZoneLists(src)
        // 老 lists.zones[i][kind] 只在"当前布局"上可用（它是按老 zones 索引的，不是按布局）
        for (const k of KINDS) {
          const fromZone = Array.isArray(bag[k]) ? bag[k] : null
          const fromOld = name === currentName && isObj(lists.zones) && isObj(lists.zones[i]) && Array.isArray(lists.zones[i][k]) ? lists.zones[i][k] : null
          const list = fromZone || fromOld || []
          if (list.length) writeJson(zoneListFile(name, i, k), { list, scanAt: (zone.pools && zone.pools[k] && zone.pools[k].scanAt) || null })
        }
        out.push(zone)
      }
      writeJson(layoutFile(name), { layout: name, zones: out })
    }
    writeJson(metaFile, { migratedAt: new Date().toISOString(), fromLegacy: true, legacyBackup: backup })
    return true
  }

  function readSettings() {
    ensure()
    const s = readJson(settingsFile, {})
    if (!isObj(s.pools)) s.pools = {}
    for (const k of KINDS) {
      if (!isObj(s.pools[k])) s.pools[k] = {}
      delete s.pools[k].list // 清单永远从 list 文件读，settings 里不存
    }
    return s
  }

  /** ★ 通道 1：只写设置。布局/清单一律忽略，杜绝"保存设置把分区抹了" */
  function writeSettings(incoming) {
    ensure()
    const cur = readSettings()
    const next = isObj(incoming) ? clone(incoming) : {}
    delete next.layoutZones
    delete next.zones
    const incomingPools = isObj(next.pools) ? next.pools : null
    delete next.pools
    const merged = { ...cur, ...next, version: 2 }
    // pools 只在请求真的带了 sources/scanAt 时才动，避免残缺请求清空来源
    const pools = isObj(cur.pools) ? clone(cur.pools) : {}
    if (incomingPools) {
      for (const k of KINDS) {
        if (!isObj(incomingPools[k])) continue
        if (!isObj(pools[k])) pools[k] = {}
        const src = incomingPools[k]
        if (Array.isArray(src.sources)) pools[k].sources = src.sources
        if (src.scanAt !== undefined) pools[k].scanAt = src.scanAt
      }
    }
    merged.pools = pools
    writeJson(settingsFile, merged)
    return merged
  }

  function readPoolsList(kind) {
    const v = readJson(poolsListFile(kind), { list: [] })
    return Array.isArray(v.list) ? v.list : []
  }

  function writePoolsList(kind, list, scanAt) {
    if (!Array.isArray(list)) return
    writeJson(poolsListFile(kind), { list, scanAt: scanAt || null })
  }

  function readZoneList(layout, zone, kind) {
    const v = readJson(zoneListFile(layout, zone, kind), { list: [] })
    return Array.isArray(v.list) ? v.list : []
  }

  function writeZoneList(layout, zone, kind, list, scanAt) {
    if (!Array.isArray(list)) return
    writeJson(zoneListFile(layout, zone, kind), { list, scanAt: scanAt || null })
  }

  /** 读一个布局（分区元数据 + 清单已合并，供上层当完整配置用） */
  function readLayout(name) {
    ensure()
    const v = readJson(layoutFile(name), { zones: [] })
    const zones = Array.isArray(v.zones) ? clone(v.zones) : []
    while (zones.length < LAYOUT_COUNT[name]) zones.push({ kind: 'image', imageCurrent: '', videoCurrent: '', rotateSec: 0, pools: { image: { sources: [] }, video: { sources: [] } } })
    for (let i = 0; i < zones.length; i++) {
      if (!isObj(zones[i])) zones[i] = {}
      const zone = zones[i]
      if (!isObj(zone.pools)) zone.pools = {}
      for (const k of KINDS) {
        if (!isObj(zone.pools[k])) zone.pools[k] = {}
        zone.pools[k].list = readZoneList(name, i, k)
      }
    }
    return zones
  }

  /** ★ 通道 2a：整份布局（apply-layout）。缺 pools 的分区保留旧值，绝不整块抹掉 */
  function writeLayout(name, zones) {
    ensure()
    if (!LAYOUTS.includes(name)) throw new Error('bad_layout')
    const prev = readLayout(name)
    const incoming = Array.isArray(zones) ? zones : []
    const out = []
    for (let i = 0; i < LAYOUT_COUNT[name]; i++) {
      const old = isObj(prev[i]) ? prev[i] : {}
      const src = isObj(incoming[i]) ? incoming[i] : {}
      const mergedZone = { ...old, ...src }
      // pools 逐个 kind 合并：请求里没带 pools 或没带某个 kind → 用旧的
      const pools = isObj(old.pools) ? clone(old.pools) : {}
      if (isObj(src.pools)) {
        for (const k of KINDS) {
          if (!isObj(src.pools[k])) continue
          pools[k] = { ...(isObj(pools[k]) ? pools[k] : {}), ...clone(src.pools[k]) }
        }
      }
      mergedZone.pools = pools
      const { zone } = stripZoneLists(mergedZone)
      const srcPools = isObj(src.pools) ? src.pools : {}
      // 清单：只有请求真的带了 list 才写清单文件（否则别动别人/别重写 1MB 文件）
      for (const k of KINDS) {
        if (isObj(srcPools[k]) && Array.isArray(srcPools[k].list)) writeZoneList(name, i, k, srcPools[k].list, zone.pools && zone.pools[k] && zone.pools[k].scanAt)
        if (!isObj(zone.pools)) zone.pools = {}
        if (!isObj(zone.pools[k])) zone.pools[k] = {}
        delete zone.pools[k].list
      }
      out.push(zone)
    }
    writeJson(layoutFile(name), { layout: name, zones: out })
    return out
  }

  /** ★ 通道 2b：只改一个分区（zone-save）。底本来自该布局文件自己，不用镜像 */
  function writeZone(name, index, incoming) {
    ensure()
    if (!LAYOUTS.includes(name)) throw new Error('bad_layout')
    const i = Number(index)
    if (!Number.isInteger(i) || i < 0 || i >= LAYOUT_COUNT[name]) throw new Error('bad_zone')
    const zones = readLayout(name)
    const cur = isObj(zones[i]) ? zones[i] : {}
    const patch = isObj(incoming) ? clone(incoming) : {}
    const mergedZone = { ...cur, ...patch }
    // pools 按 kind 合并，避免把另一个 kind 冲掉
    const pools = isObj(cur.pools) ? clone(cur.pools) : {}
    if (isObj(patch.pools)) {
      for (const k of KINDS) {
        if (!isObj(patch.pools[k])) continue
        pools[k] = { ...(isObj(pools[k]) ? pools[k] : {}), ...clone(patch.pools[k]) }
      }
    }
    mergedZone.pools = pools
    const { zone } = stripZoneLists(mergedZone)
    const patchPools = isObj(patch.pools) ? patch.pools : {}
    // 清单：只有请求真的带了 list 才写清单文件；没带就保留旧清单（绝不空写）
    for (const k of KINDS) {
      if (isObj(patchPools[k]) && Array.isArray(patchPools[k].list)) writeZoneList(name, i, k, patchPools[k].list, zone.pools && zone.pools[k] && zone.pools[k].scanAt)
      if (!isObj(zone.pools)) zone.pools = {}
      if (!isObj(zone.pools[k])) zone.pools[k] = {}
      delete zone.pools[k].list
    }
    // 回给前端的是完整分区（含清单），保持和 GET 一样的数据形状
    for (const k of KINDS) zone.pools[k].list = readZoneList(name, i, k)
    zones[i] = zone
    // 写回时只写该布局（只含元数据）
    writeJson(layoutFile(name), { layout: name, zones: zones.map((z) => {
      const c = clone(z) || {}
      if (isObj(c.pools)) for (const k of KINDS) if (isObj(c.pools[k])) delete c.pools[k].list
      return c
    }) })
    return zone
  }

  /** ★ 通道 3：扫描结果。只动自己那一个清单文件（+ 该分区的 sources/scanAt） */
  function writeScan({ layout, zone, kind, sources, list, scanAt }) {
    ensure()
    if (!KINDS.includes(kind)) throw new Error('bad_kind')
    const stamp = scanAt || new Date().toISOString()
    if (Number.isInteger(zone) && zone >= 0) {
      if (!LAYOUTS.includes(layout)) throw new Error('bad_layout')
      if (zone >= LAYOUT_COUNT[layout]) throw new Error('bad_zone')
      // 结果与已有清单/来源完全一样就不写：否则每次自动扫描都改 rev，渲染器跟着重载，全局卡顿。
      const prevList = readZoneList(layout, zone, kind)
      const prevZones = readLayout(layout)
      const prevZ = isObj(prevZones[zone]) ? prevZones[zone] : {}
      const prevSrc = isObj(prevZ.pools) && isObj(prevZ.pools[kind]) && Array.isArray(prevZ.pools[kind].sources) ? prevZ.pools[kind].sources : []
      const nextList = Array.isArray(list) ? list : []
      const sameList = prevList.length === nextList.length && prevList.every((x, i) => x === nextList[i])
      const sameSrc = JSON.stringify(prevSrc) === JSON.stringify(Array.isArray(sources) ? sources : [])
      if (sameList && sameSrc) return { kind, zone, count: nextList.length, unchanged: true }
      writeZoneList(layout, zone, kind, list || [], stamp)
      const zones = readLayout(layout)
      const z = isObj(zones[zone]) ? zones[zone] : {}
      z.pools = isObj(z.pools) ? z.pools : {}
      z.pools[kind] = { ...(isObj(z.pools[kind]) ? z.pools[kind] : {}), scanAt: stamp }
      if (Array.isArray(sources)) z.pools[kind].sources = sources
      // 扫描后如果"当前这张"已经不在新清单里（换了文件夹/删了源），就地换成第一张；
      // 否则换池之后壁纸还停在旧池那张，轮换的起点也会是错的。
      const listArr = Array.isArray(list) ? list : []
      const curKey = kind === 'video' ? 'videoCurrent' : 'imageCurrent'
      if (listArr.length && (!z[curKey] || listArr.indexOf(z[curKey]) < 0)) z[curKey] = listArr[0]
      delete z.pools[kind].list
      zones[zone] = z
      writeJson(layoutFile(layout), { layout, zones: zones.map((zz) => {
        const c = clone(zz) || {}
        if (isObj(c.pools)) for (const k of KINDS) if (isObj(c.pools[k])) delete c.pools[k].list
        return c
      }) })
      return { kind, zone, count: Array.isArray(list) ? list.length : 0 }
    }
    // 全局池同理：清单和来源没变就不写
    const oldPoolList = readPoolsList(kind)
    const oldSettings = readSettings()
    const oldSrc = isObj(oldSettings.pools) && isObj(oldSettings.pools[kind]) && Array.isArray(oldSettings.pools[kind].sources) ? oldSettings.pools[kind].sources : []
    const newList = Array.isArray(list) ? list : []
    const sameList = oldPoolList.length === newList.length && oldPoolList.every((x, i) => x === newList[i])
    const sameSrc = JSON.stringify(oldSrc) === JSON.stringify(Array.isArray(sources) ? sources : [])
    if (sameList && sameSrc) return { kind, zone: null, count: newList.length, unchanged: true }
    writePoolsList(kind, list || [], stamp)
    const settings = readSettings()
    settings.pools = isObj(settings.pools) ? settings.pools : {}
    settings.pools[kind] = { ...(isObj(settings.pools[kind]) ? settings.pools[kind] : {}), scanAt: stamp }
    if (Array.isArray(sources)) settings.pools[kind].sources = sources
    writeJson(settingsFile, settings)
    return { kind, zone: null, count: Array.isArray(list) ? list.length : 0 }
  }

  /** 组装：上层要的完整配置（布局里带清单），路由和渲染器都不用知道文件怎么切 */
  function readConfig() {
    ensure()
    const settings = readSettings()
    const pools = isObj(settings.pools) ? clone(settings.pools) : {}
    for (const k of KINDS) {
      if (!isObj(pools[k])) pools[k] = {}
      pools[k].list = readPoolsList(k)
    }
    const layoutZones = {}
    for (const name of LAYOUTS) layoutZones[name] = readLayout(name)
    const currentName = LAYOUTS.includes(settings.layout) ? settings.layout : 'single'
    // 单分区老配置：kind/current 一直在 settings 里，zone 0 可能是空的/过期的。
    // 读取时把全局字段补进 zone 0（只改返回对象，不写盘），让设置页和渲染器看到同一份。
    if (currentName === 'single') {
      const z0 = Array.isArray(layoutZones.single) ? layoutZones.single[0] : null
      const looksLegacy = !z0 || (!z0.fit && !z0.transition && !z0.videoRotateMode && !Number(z0.transitionMs) && !Number(z0.rotateSec))
      if (z0 && looksLegacy && settings.activeKind && (z0.kind === 'video' ? 'video' : 'image') !== settings.activeKind) {
        z0.kind = settings.activeKind === 'video' ? 'video' : 'image'
        if (settings.current) z0.imageCurrent = settings.current
        if (settings.videoCurrent) z0.videoCurrent = settings.videoCurrent
        z0.fit = z0.fit || settings.fit || ''
        z0.transition = z0.transition || settings.transition || ''
        z0.transitionMs = z0.transitionMs || settings.transitionMs || 0
        z0.rotateSec = z0.rotateSec || settings.rotateSec || 0
        z0.videoRotateMode = z0.videoRotateMode || settings.videoRotateMode || 'off'
        z0.videoRotateSec = z0.videoRotateSec || settings.videoRotateSec || 0
      }
    }
    const cfg = { ...settings, pools, layoutZones }
    cfg.zones = clone(layoutZones[currentName]) || []
    cfg.version = 2
    return cfg
  }

  /** 渲染器轮询用的版本号：所有存储文件的 mtime 最大值 */
  function rev() {
    ensure()
    let max = 0
    const walk = (dir) => {
      let names = []
      try { names = fs.readdirSync(dir) } catch { return }
      for (const n of names) {
        const f = path.join(dir, n)
        let st
        try { st = fs.statSync(f) } catch { continue }
        if (st.isDirectory()) walk(f)
        else if (/\.json$/i.test(n)) max = Math.max(max, st.mtimeMs)
      }
    }
    walk(dataDir)
    return Math.round(max)
  }

  return {
    ensure,
    readConfig,
    readSettings,
    writeSettings,
    readLayout,
    writeLayout,
    writeZone,
    writeScan,
    readPoolsList,
    readZoneList,
    rev,
    files: { dataDir, settingsFile, listsDir, layoutFile, poolsListFile, zoneListFile },
  }
}

export default createWallpaperStore
