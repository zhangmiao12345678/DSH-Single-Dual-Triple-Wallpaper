// 池面板（图片池 / 视频池 / 内置图库）：数据操作（加来源、扫描、移除）立即生效，
// 只有"当前选中哪张"属于外观，才走暂存。依赖由 settings.js 通过 ctx 显式传入。
export function createPoolPanels(ctx) {
  const {
    cfg, pool, zonePool, persistQuiet, saveZoneQuiet, markPoolEdited, KIND_LABEL, getScanning, scan,
    openInExplorer, renderPage, setStatus, ensureSource, addSourceTo, pickFolder, checkPath,
    builtinFor, builtinTile, uploadBuiltin, pickBuiltin, zoneCurrent, zoneName, limitRows, folderTile,
  } = ctx

  function sectionPool(kind, zoneIdx = null) {
    const p = zoneIdx == null ? pool(kind) : zonePool(kind, zoneIdx)
    const persist = () => {
      // 来源变化：先作废挂起的自动扫描，并把编辑序号告诉扫描流程
      try { markPoolEdited() } catch (e) {}
      if (zoneIdx == null) persistQuiet({ pools: cfg.pools })
      else saveZoneQuiet(zoneIdx, { pools: { [kind]: { sources: p.sources } } })
    }
    // 配置里的 list 存的是路径字符串；这里统一成 {path,name} 再画（否则缩略图拿不到路径）
    const all = p.list || []
    const total = all.length
    // 只给前 10 个建 DOM：1 万多张全建一遍又全部下载缩略图，界面会卡死
    const list = all.slice(0, 10).map((x) =>
      typeof x === 'string' ? { path: x, name: String(x).split(/[\\/]/).pop() || x } : x,
    )
    const card = document.createElement('div')
    card.className = 'wp-card'

    const head = document.createElement('div')
    head.className = 'wp-head'
    const h3 = document.createElement('h3')
    h3.textContent = `${KIND_LABEL[kind]}池`
    const count = document.createElement('span')
    count.className = 'wp-count'
    count.textContent = `${total} 个${kind === 'video' ? '视频' : '图片'}`
    const spacer = document.createElement('span')
    spacer.className = 'wp-spacer'
    head.append(h3, count, spacer)
    const scanBtn = document.createElement('button')
    scanBtn.type = 'button'
    scanBtn.className = 'wp-btn'
    scanBtn.textContent = getScanning() ? '扫描中…' : '扫描'
    scanBtn.disabled = getScanning()
    scanBtn.addEventListener('click', () => scan(kind, zoneIdx))
    head.appendChild(scanBtn)
    card.appendChild(head)

    // 来源文件夹
    if (!p.sources.length) {
      const empty = document.createElement('div')
      empty.className = 'wp-empty'
      empty.textContent = kind === 'video' ? '还没有视频文件夹。' : '还没有图片文件夹（内置图库会自动算进来）。'
      card.appendChild(empty)
    }
    const srcWrap = document.createElement('div')
    srcWrap.className = 'wp-sources'
    for (const src of p.sources) {
      const tile = document.createElement('div')
      tile.className = 'wp-src'
      tile.title = src.path + '\n点击在资源管理器里打开'
      const ico = document.createElement('span')
      ico.className = 'ico'
      ico.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2.2h7A1.5 1.5 0 0 1 19 9.7v8.8a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 3 18.5z"/></svg>'
      const name = document.createElement('span')
      name.className = 'txt'
      const base = String(src.path).replace(/[\\/]+$/, '').split(/[\\/]/).pop() || src.path
      name.textContent = base
      const x = document.createElement('button')
      x.type = 'button'
      x.className = 'x'
      x.title = '移除（不删磁盘文件）'
      x.textContent = '×'
      x.addEventListener('click', (event) => {
        event.stopPropagation()
        p.sources = p.sources.filter((s) => s !== src)
        persist()
        renderPage()
        setStatus('已移除文件夹（磁盘文件没动）')
      })
      tile.append(ico, name, x)
      tile.addEventListener('click', () => openInExplorer(src.path))
      srcWrap.appendChild(tile)
    }
    if (p.sources.length) card.appendChild(srcWrap)

    // 添加路径
    const addRow = document.createElement('div')
    addRow.className = 'wp-row'
    const input = document.createElement('input')
    input.className = 'wp-input'
    input.type = 'text'
    input.spellcheck = false
    input.placeholder = kind === 'video' ? '粘贴视频文件夹，如 D:\\Videos\\wall' : '粘贴图片文件夹，如 D:\\Pictures\\wall'
    const browseBtn = document.createElement('button')
    browseBtn.type = 'button'
    browseBtn.className = 'wp-btn'
    browseBtn.textContent = '浏览…'
    browseBtn.title = '打开系统的「选择文件夹」对话框，选完自动填进上面'
    browseBtn.addEventListener('click', async () => {
      const old = browseBtn.textContent
      browseBtn.disabled = true
      browseBtn.textContent = '选择中…'
      try {
        const data = await pickFolder()
        if (data && data.path) {
          input.value = data.path
          input.focus()
          setStatus('已选：' + data.path + '（点「添加」生效）')
        } else {
          setStatus('没选到文件夹——对话框可能被窗口挡住，再点一次「浏览…」')
        }
      } catch (error) {
        setStatus('打开选择框失败：' + String((error && error.message) || error))
      } finally {
        browseBtn.textContent = old
        browseBtn.disabled = false
      }
    })
    const addBtn = document.createElement('button')
    addBtn.type = 'button'
    addBtn.className = 'wp-btn'
    addBtn.textContent = '添加'
    addBtn.addEventListener('click', async () => {
      const v = String(input.value || '').trim()
      if (!v) return setStatus('先粘贴一个路径')
      addBtn.disabled = true
      try {
        const data = await checkPath(v)
        if (!data || data.exists !== true) {
          setStatus('路径不存在，或中文/空格被弄坏了：' + v)
          return
        }
        addSourceTo(p, data.path || v)
        persist()
        input.value = ''
        renderPage()
        setStatus('已添加；点「扫描」把里面的' + (kind === 'video' ? '视频' : '图片') + '列出来')
      } catch (error) {
        setStatus('添加失败：' + String((error && error.message) || error))
      } finally {
        addBtn.disabled = false
      }
    })
    addRow.append(input, browseBtn, addBtn)

    card.appendChild(addRow)

    // 不在这里做图片预览：只报数量，想看直接开资源管理器（省客户端内存）
    const summary = document.createElement('div')
    summary.className = 'wp-row'
    summary.style.marginTop = '10px'
    const openTarget = (p.sources.find((s) => s && s.kind !== 'file') || {}).path
      || (list[0] ? String(list[0].path).replace(/[\\/][^\\/]*$/, '') : '')
    const note = document.createElement('span')
    note.className = 'wp-hint'
    note.style.margin = '0'
    note.style.flex = '1 1 200px'
    note.textContent = total
      ? `共 ${total} 个${kind === 'video' ? '视频' : '图片'}；这里不预览，省内存。`
      : '还没扫描到东西。'
    const openBtn = document.createElement('button')
    openBtn.type = 'button'
    openBtn.className = 'wp-btn'
    openBtn.textContent = '打开文件夹看'
    openBtn.disabled = !openTarget
    openBtn.addEventListener('click', () => openInExplorer(openTarget))
    summary.append(note, openBtn)
    card.appendChild(summary)


    return card
  }

  // 每个"布局+格子+kind"各有一个自己的内置目录：卡片只读写这一格的内置库
  function sectionBuiltin(layout, zone, kind) {
    const isVideo = kind === 'video'
    const card = document.createElement('div')
    card.className = 'wp-card builtin'
    card.dataset.k = 'dropzone'
    card.dataset.layout = layout
    card.dataset.zone = String(zone)
    card.dataset.kind = kind
    const head = document.createElement('div')
    head.className = 'wp-head'
    const h3 = document.createElement('h3')
    h3.textContent = zoneName(zone) + ' · ' + (isVideo ? '内置视频库' : '内置图库')
    const count = document.createElement('span')
    count.className = 'wp-count'
    count.textContent = '…'
    const spacer = document.createElement('span')
    spacer.className = 'wp-spacer'
    const refreshBtn = document.createElement('button')
    refreshBtn.type = 'button'
    refreshBtn.className = 'wp-mini'
    refreshBtn.textContent = '刷新'
    const openBtn = document.createElement('button')
    openBtn.type = 'button'
    openBtn.className = 'wp-mini'
    openBtn.textContent = '在资源管理器打开'
    head.append(h3, count, spacer, refreshBtn, openBtn)
    const dirHint = document.createElement('p')
    dirHint.className = 'wp-hint'
    dirHint.style.margin = '0 0 8px'
    const grid = document.createElement('div')
    grid.className = 'wp-grid'
    card.append(head, dirHint, grid)
    let info = { dir: '', files: [] }
    const load = async () => {
      try { info = (await builtinFor({ layout, zone, kind })) || {} } catch (e) { info = { dir: '', files: [] } }
      const files = info.files || info.images || []
      count.textContent = files.length + (isVideo ? ' 个' : ' 张')
      dirHint.textContent = '这一格自己的文件夹：' + (info.dir || '（还没创建）')
      grid.replaceChildren()
      if (!files.length) {
        const empty = document.createElement('div')
        empty.className = 'wp-empty'
        empty.textContent = isVideo ? '还没有视频。把视频拖进这张卡片，或打开文件夹拷进去。' : '还没有图。把图片拖进这张卡片，或打开文件夹把图拷进去。'
        grid.appendChild(empty)
        return
      }
      const cur = zoneCurrent(kind, zone)
      for (const item of files.slice(0, 12)) grid.appendChild(builtinTile(kind, zone, item, item.path === cur))
      limitRows(grid, 2, () => folderTile('打开文件夹', () => openInExplorer(info.dir || '')))
    }
    openBtn.addEventListener('click', () => { if (info.dir) openInExplorer(info.dir) })
    refreshBtn.addEventListener('click', () => load())
    card.addEventListener('dragover', (e) => { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) { e.preventDefault(); card.classList.add('drag') } })
    card.addEventListener('dragleave', () => card.classList.remove('drag'))
    card.addEventListener('drop', async (e) => {
      if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return
      e.preventDefault()
      card.classList.remove('drag')
      const exts = isVideo ? /\.(mp4|mov|mkv|webm|avi|flv|wmv|m4v)$/i : /\.(jpe?g|png|webp|gif|bmp|avif)$/i
      const files = Array.from(e.dataTransfer.files || []).filter((f) => exts.test(f.name))
      if (!files.length) return setStatus(isVideo ? '拖进来的不是视频' : '拖进来的不是图片')
      let last = ''
      let done = 0
      for (const file of files) {
        try {
          setStatus('导入中 ' + (done + 1) + '/' + files.length + '：' + file.name)
          const data = await uploadBuiltin(file, { layout, zone, kind })
          if (data && data.file) last = data.file
          done++
        } catch (error) {
          setStatus('导入失败：' + file.name + ' · ' + String((error && error.message) || error))
        }
      }
      await load()
      if (last) pickBuiltin(kind, zone, last)
      setStatus('已导入 ' + done + ' 个（记得点「保存并应用」）')
    })
    load()
    return card
  }

  return { sectionPool, sectionBuiltin }
}
