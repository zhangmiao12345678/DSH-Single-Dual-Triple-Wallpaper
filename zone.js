// 分区页（某一块的图片 / 视频）：只改内存 + 标脏，落盘统一走「保存并应用」
// 依赖由 settings.js 通过 ctx 显式传入，避免这个文件反过来认识外壳状态。
export function createZonePanel(ctx) {
  const { cfg, zoneCfg, zonePool, zoneName, markDirty, setStatus, touchedZone, isSingle, isBuiltinPath } = ctx

  function sectionZone(i, kind) {
    const single = typeof isSingle === 'function' && isSingle()
    const z = zoneCfg(i)
    const isVideo = kind === 'video'
    // 当前图如果已经不在这一块自己的池里（换了池/删了源/重扫过），先就地退回池里第一张：
    // 否则卡片会一直显示旧池那张名字，保存后壁纸也不换（2026-11-23 报的问题）
    const ownKey = isVideo ? 'videoCurrent' : 'imageCurrent'
    const ownPool = zonePool(isVideo ? 'video' : 'image', i).list || []
    const keepBuiltin = typeof isBuiltinPath === 'function' && isBuiltinPath(z[ownKey])
    if (ownPool.length && !keepBuiltin && (!z[ownKey] || ownPool.indexOf(z[ownKey]) < 0)) z[ownKey] = ownPool[0]
    const card = document.createElement('div')
    card.className = 'wp-card'
    card.innerHTML = `
      <div class="wp-head"><h3>${zoneName(i)} · ${isVideo ? '视频' : '图片'}</h3></div>
      <div class="wp-row">
        <label>当前</label>
        <span class="wp-hint" style="margin:0;flex:1 1 200px" data-k="z-cur">—</span>
        <button type="button" class="wp-btn" data-act="z-prev">◀ 上一个</button>
        <button type="button" class="wp-btn" data-act="z-next">下一个 ▶</button>
      </div>
      ${isVideo ? `
      <div class="wp-row">
        <label>轮换方式</label>
        <select class="wp-input" data-k="z-vmode" style="flex:0 0 140px">
          <option value="off">不轮换</option>
          <option value="time">时间轮换</option>
          <option value="ended">播完再换</option>
        </select>
        <input class="wp-input wp-num" data-k="z-vsec" type="number" min="0" max="86400" step="10">
        <span class="wp-hint" style="margin:0">秒（时间轮换用）</span>
      </div>
      <div class="wp-row">
        <label>声音</label>
        <button type="button" class="wp-btn" data-act="z-sound"></button>
        <span class="wp-hint" style="margin:0">全局设置；默认静音，开了也只在切回桌面时播</span>
      </div>` : `
      <div class="wp-row">
        <label>轮换</label>
        <input class="wp-input wp-num" data-k="z-sec" type="number" min="0" max="86400" step="10">
        <span class="wp-hint" style="margin:0">秒（0 = 不轮换）</span>
      </div>`}
      <p class="wp-hint" data-k="z-state">—</p>
      <p class="wp-hint">${single ? '单分区使用「全局池」：在图片/视频页加文件夹或单张文件后扫描即可。' : `「${zoneName(i)}」没有自己的池时不会显示壁纸（露出原生背景）；给这一块单独加文件夹并扫描后才会生效。`}</p>
    `
    const curEl = card.querySelector('[data-k="z-cur"]')
    const vmodeEl = card.querySelector('[data-k="z-vmode"]')
    const vsecEl = card.querySelector('[data-k="z-vsec"]')
    const secEl = card.querySelector('[data-k="z-sec"]')
    const key = isVideo ? 'videoCurrent' : 'imageCurrent'
    const listOf = () => (zonePool(isVideo ? 'video' : 'image', i).list || [])
    const save = () => markDirty() // 只标脏；落盘统一走「保存并应用」
    const sync = () => {
      const list = listOf()
      const cur = z[key] || ''
      const idx = list.indexOf(cur)
      curEl.textContent = cur
        ? cur.split(/[\\/]/).pop() + (idx >= 0 ? '（' + (idx + 1) + '/' + list.length + '）' : '')
        : '未选择'
      if (isVideo) {
        if (vmodeEl) vmodeEl.value = z.videoRotateMode === 'time' || z.videoRotateMode === 'ended' ? z.videoRotateMode : 'off'
        if (vsecEl) {
          vsecEl.value = z.videoRotateSec > 0 ? String(z.videoRotateSec) : ''
          vsecEl.disabled = !vmodeEl || vmodeEl.value !== 'time'
        }
      } else if (secEl) {
        secEl.value = z.rotateSec > 0 ? String(z.rotateSec) : ''
      }
      const stateEl = card.querySelector('[data-k="z-state"]')
      if (stateEl) {
        const pObj = zonePool(isVideo ? 'video' : 'image', i)
        const ownList = pObj.list || []
        const ownSrc = pObj.sources || []
        const unit = isVideo ? '视频' : '图片'
        let rotText = ''
        if (isVideo) {
          if (z.videoRotateMode === 'time' && z.videoRotateSec > 0) rotText = '，每 ' + z.videoRotateSec + ' 秒换一个'
          else if (z.videoRotateMode === 'ended') rotText = '，播完自动换下一个'
          else rotText = '，不轮换'
        } else if (z.rotateSec > 0) rotText = '，每 ' + z.rotateSec + ' 秒换一张'
        stateEl.textContent = ownList.length
          ? `「${zoneName(i)}」已有 ${ownList.length} 个${unit}，正常显示${rotText}`
          : ownSrc.length
            ? `「${zoneName(i)}」有源但还没扫描，当前不显示壁纸`
            : single
              ? `「全部」使用全局池，当前没有可显示的${unit}`
              : `「${zoneName(i)}」还没有自己的池，当前不显示壁纸`
      }
    }
    const bump = (dir) => {
      const list = listOf()
      if (!list.length) {
        setStatus('池里还没有' + (isVideo ? '视频' : '图片') + '，先去对应标签加文件夹并扫描')
        return
      }
      let idx = list.indexOf(z[key])
      if (idx < 0) idx = dir > 0 ? -1 : 0
      z[key] = list[(idx + dir + list.length) % list.length]
      sync()
      save({ [key]: z[key] })
      setStatus('已切到：' + String(z[key]).split(/[\\/]/).pop() + '（点「保存并应用」才生效）')
    }
    const soundEl = card.querySelector('[data-act="z-sound"]')
    const syncSound = () => {
      if (!soundEl) return
      soundEl.textContent = cfg.videoSound ? '声音：开' : '声音：关'
      soundEl.style.color = cfg.videoSound ? 'var(--sh-accent)' : ''
    }
    if (soundEl) {
      soundEl.addEventListener('click', () => {
        cfg.videoSound = !cfg.videoSound
        markDirty()
        syncSound()
      })
    }
    card.querySelector('[data-act="z-prev"]').addEventListener('click', () => bump(-1))
    card.querySelector('[data-act="z-next"]').addEventListener('click', () => bump(1))
    if (isVideo) {
      if (vmodeEl) vmodeEl.addEventListener('change', () => {
        z.videoRotateMode = vmodeEl.value === 'time' || vmodeEl.value === 'ended' ? vmodeEl.value : 'off'
        if (z.videoRotateMode === 'time' && !(z.videoRotateSec > 0)) z.videoRotateSec = 300
        sync()
        save({ videoRotateMode: z.videoRotateMode, videoRotateSec: z.videoRotateSec })
        setStatus('轮换方式：' + (z.videoRotateMode === 'time' ? '时间轮换' : z.videoRotateMode === 'ended' ? '播完再换' : '不轮换'))
      })
      if (vsecEl) vsecEl.addEventListener('input', () => {
        const v = Math.floor(Number(vsecEl.value))
        z.videoRotateSec = Number.isFinite(v) && v > 0 ? Math.min(v, 86400) : 0
        save({ videoRotateSec: z.videoRotateSec })
      })
    } else if (secEl) {
      secEl.addEventListener('input', () => {
        const v = Math.floor(Number(secEl.value))
        z.rotateSec = Number.isFinite(v) && v > 0 ? Math.min(v, 86400) : 0
        save({ rotateSec: z.rotateSec })
      })
    }
    sync()
    syncSound()
    return card
  }
  return { sectionZone }

}
