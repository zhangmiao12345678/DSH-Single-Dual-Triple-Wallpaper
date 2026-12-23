// 工作区外观 —— 设置中心里的一块瓦片页面
//
// 它只是「遥控器」：真正的绘制发生在 dsh-workspace-appearance 插件里（它开机就往
// DSH 页面挂一段 <style>，和设置中心开没开无关）。
// 这个页面负责：列出工作区 → 选图标 / 设底色和字色 → 存盘 → 通知插件立刻重画。
//
// 规矩（照《DSH 设置中心-子项目接入规范》）：
//   - 只写 data/modules/workspace-appearance.json（走 api.setConfig）
//   - 不碰 top / parent，不碰壳的 DOM，不写 storages
//   - 样式全用 wa- 前缀，颜色用壳的 --sh-* 变量，不做标题栏 / 返回

const EMOJIS = [
  '📁', '🎨', '🧩', '🚀', '⚙️', '🛠️', '🧪', '🧬',
  '🎮', '🎧', '📱', '💻', '🗂️', '📦', '🔬', '🧠',
  '🌈', '⭐', '🔥', '💡', '🌙', '☀️', '🪄', '🧭',
  '🏠', '🎯', '📌', '🍀', '🐳', '🐱', '🫧', '🧊',
]

const TINT_PRESETS = [
  { bg: '#e8f0ff', fg: '#1c3c8a' },
  { bg: '#eaf7ee', fg: '#1c5a35' },
  { bg: '#fff3e0', fg: '#7a4a10' },
  { bg: '#fde8f1', fg: '#7d2450' },
  { bg: '#f1ecff', fg: '#4a2f8f' },
  { bg: '#e6f6f8', fg: '#155e66' },
  { bg: '#f5f5f7', fg: '#33333a' },
  { bg: '#2b2f3a', fg: '#e8ecf5' },
]

const CSS = `
.wa-root { display: flex; flex-direction: column; gap: 14px; font-size: 13px; color: var(--sh-text, #1f2328); }
.wa-top { display: flex; align-items: center; gap: 18px; flex-wrap: wrap;
  padding: 12px 14px; border: 1px solid var(--sh-line, #e3e5e8); border-radius: var(--sh-radius, 10px);
  background: var(--sh-panel, #fff); }
.wa-sw { display: inline-flex; align-items: center; gap: 7px; cursor: pointer; user-select: none; }
.wa-sw input { width: 15px; height: 15px; accent-color: var(--sh-accent, #4b6bff); cursor: pointer; }
.wa-hint { color: var(--sh-muted, #8a8f98); font-size: 12px; line-height: 1.6; }
.wa-list { display: flex; flex-direction: column; gap: 8px; }
.wa-row { border: 1px solid var(--sh-line, #e3e5e8); border-radius: var(--sh-radius, 10px);
  background: var(--sh-panel, #fff); overflow: hidden; }
.wa-head { display: flex; align-items: center; gap: 10px; padding: 10px 12px; cursor: pointer; }
.wa-head:hover { background: var(--sh-hover, #f3f4f6); }
.wa-icon { width: 22px; height: 22px; flex: 0 0 auto; display: inline-flex; align-items: center;
  justify-content: center; font-size: 16px; line-height: 1; border-radius: 6px; }
.wa-icon img { width: 22px; height: 22px; object-fit: contain; border-radius: 6px; display: block; }
.wa-name { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.wa-title { font-weight: 550; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  align-self: flex-start; max-width: 100%; padding: 1px 5px; border-radius: 5px; }
.wa-path { color: var(--sh-muted, #8a8f98); font-size: 11px; overflow: hidden;
  text-overflow: ellipsis; white-space: nowrap; }
.wa-flag { color: var(--sh-muted, #8a8f98); font-size: 11px; flex: 0 0 auto; }
.wa-body { border-top: 1px solid var(--sh-line, #e3e5e8); padding: 12px; display: flex;
  flex-direction: column; gap: 12px; }
.wa-sec { display: flex; flex-direction: column; gap: 8px; }
.wa-sec-t { font-size: 12px; color: var(--sh-muted, #8a8f98); }
.wa-grid { display: grid; grid-template-columns: repeat(8, 1fr); gap: 6px; }
.wa-emoji { height: 32px; border: 1px solid transparent; border-radius: 8px; background: transparent;
  font-size: 17px; line-height: 1; cursor: pointer; color: inherit; }
.wa-emoji:hover { background: var(--sh-hover, #f3f4f6); }
.wa-emoji.on { border-color: var(--sh-accent, #4b6bff); background: var(--sh-hover, #f3f4f6); }
.wa-line { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.wa-input { height: 30px; padding: 0 9px; border-radius: 8px; font: inherit;
  border: 1px solid var(--sh-line-strong, #d4d7dc); background: var(--sh-bg, #fff); color: inherit; }
.wa-input:focus { outline: 2px solid var(--sh-accent, #4b6bff); outline-offset: 1px; }
.wa-color { width: 30px; height: 30px; padding: 0; border: 1px solid var(--sh-line-strong, #d4d7dc);
  border-radius: 8px; background: transparent; cursor: pointer; }
.wa-btn { height: 30px; padding: 0 12px; border-radius: 8px; font: inherit; cursor: pointer;
  border: 1px solid var(--sh-line-strong, #d4d7dc); background: var(--sh-panel, #fff); color: inherit; }
.wa-btn:hover { background: var(--sh-hover, #f3f4f6); }
.wa-btn.danger { color: #c0392b; }
.wa-btn:disabled { opacity: .45; cursor: not-allowed; }
.wa-pick { width: 15px; height: 15px; flex: 0 0 auto; cursor: pointer;
  accent-color: var(--sh-accent, #4b6bff); }
.wa-row.pickable .wa-head { cursor: pointer; }
.wa-row.off .wa-icon, .wa-row.off .wa-name { opacity: .42; }
.wa-row.muted .wa-head { cursor: default; }
.wa-swatches { display: flex; gap: 6px; flex-wrap: wrap; }
.wa-sw2 { width: 30px; height: 26px; border-radius: 7px; border: 1px solid var(--sh-line-strong, #d4d7dc);
  cursor: pointer; font-size: 11px; font-weight: 600; }
.wa-sw2.on { outline: 2px solid var(--sh-accent, #4b6bff); outline-offset: 1px; }
.wa-empty { padding: 22px 14px; text-align: center; color: var(--sh-muted, #8a8f98);
  border: 1px dashed var(--sh-line-strong, #d4d7dc); border-radius: var(--sh-radius, 10px); line-height: 1.7; }
.wa-foot { display: flex; justify-content: space-between; align-items: center; gap: 10px; }
/* 待清除态：计数独占一行居中，两个按钮成组居中（确认按钮不贴右边） */
.wa-foot.center { justify-content: center; flex-wrap: wrap; row-gap: 8px; }
.wa-foot.center [data-role="status"] { order: -1; flex: 1 0 100%; text-align: center; }
.wa-ok { color: var(--sh-muted, #8a8f98); font-size: 12px; }
`

function esc(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

function lum(hex) {
  let h = String(hex || '').replace('#', '')
  if (h.length === 3) h = h.split('').map((c) => c + c).join('')
  if (h.length !== 6) return 0.5
  const r = parseInt(h.slice(0, 2), 16) / 255
  const g = parseInt(h.slice(2, 4), 16) / 255
  const b = parseInt(h.slice(4, 6), 16) / 255
  const lin = (c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

function autoFg(bg) {
  return lum(bg) > 0.45 ? '#1f2328' : '#ffffff'
}

/** 图片压到 64×64 的 PNG data URL —— 一张图标几 KB，配置里放得下，不需要上传接口。 */
function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      try {
        const size = 64
        const canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size
        const ctx = canvas.getContext('2d')
        const ratio = Math.min(size / img.width, size / img.height)
        const w = Math.max(1, Math.round(img.width * ratio))
        const h = Math.max(1, Math.round(img.height * ratio))
        ctx.drawImage(img, Math.round((size - w) / 2), Math.round((size - h) / 2), w, h)
        resolve(canvas.toDataURL('image/png'))
      } catch (err) {
        reject(err)
      } finally {
        URL.revokeObjectURL(url)
      }
    }
    img.onerror = (err) => { URL.revokeObjectURL(url); reject(err) }
    img.src = url
  })
}

export function mount(el, api) {
  const style = document.createElement('style')
  style.textContent = CSS
  el.appendChild(style)

  const root = document.createElement('div')
  root.className = 'wa-root'
  el.appendChild(root)

  const state = {
    cfg: { version: 1, enabled: true, mobile: false, icons: {}, tints: {} },
    workspaces: [],
    openId: null,
    base: '',
    saveTimer: null,
    dead: false,
    // 「全部恢复默认」先进入这个模式：列出待清除项、默认全勾、可逐个取消，
    // 点「清除选中的 N 项」才真的动手。比弹窗更接近"我到底要删哪几个"。
    clearMode: false,
    selected: new Set(),
  }

  // 设置中心和外观插件挂在同一个 webServer 上，同源，所以直接用 location.origin。
  // （壳的 api.getInfo() 是异步的，这里不依赖它，免得拿到 Promise 还得 await。）
  state.base = String(location.origin || '').replace(/\/$/, '')

  let liveEls = []   // 卡片与标题元素，编辑时局部更新，不整体重画

  function iconOf(id) {
    return state.cfg.icons[id] || null
  }
  function tintOf(id) {
    return state.cfg.tints[id] || null
  }

  function rowHtml(ws) {
    const icon = iconOf(ws.id)
    const tint = tintOf(ws.id)
    const hasLook = Boolean(icon || tint)
    const picking = state.clearMode
    const checked = picking && state.selected.has(ws.id)
    const iconHtml = icon
      ? (icon.type === 'image'
        ? `<img src="${esc(icon.value)}" alt="">`
        : esc(icon.value))
      : '📁'
    const nameStyle = tint
      ? ` style="background:${esc(tint.bg)};color:${esc(tint.fg || autoFg(tint.bg))}"`
      : ''
    const rowClass = ['wa-row', picking ? 'pickable' : '', picking && !hasLook ? 'muted' : '', picking && !checked ? 'off' : '']
      .filter(Boolean).join(' ')
    const flag = picking
      ? (hasLook ? '有外观' : '已是默认')
      : `${ws.sessionCount || 0} 会话`
    return `
      <div class="${rowClass}" data-id="${esc(ws.id)}">
        <div class="wa-head" data-role="head">
          ${picking ? `<input type="checkbox" class="wa-pick" data-pick="${esc(ws.id)}" ${checked ? 'checked' : ''} ${hasLook ? '' : 'disabled'}>` : ''}
          <span class="wa-icon" data-role="icon">${iconHtml}</span>
          <span class="wa-name">
            <span class="wa-title" data-role="title"${nameStyle}>${esc(ws.title || ws.path || ws.id)}</span>
            <span class="wa-path">${esc(ws.path || '')}</span>
          </span>
          <span class="wa-flag">${flag}</span>
        </div>
        <div class="wa-body" data-role="body" hidden></div>
      </div>`
  }

  function editorHtml(ws) {
    const icon = iconOf(ws.id)
    const tint = tintOf(ws.id)
    const emojiOn = (e) => (icon && icon.type === 'emoji' && icon.value === e) ? ' on' : ''
    const swatchOn = (p) => (tint && tint.bg.toLowerCase() === p.bg.toLowerCase()) ? ' on' : ''
    return `
      <div class="wa-sec">
        <div class="wa-sec-t">图标（emoji）</div>
        <div class="wa-grid">
          ${EMOJIS.map((e) => `<button type="button" class="wa-emoji${emojiOn(e)}" data-emoji="${esc(e)}">${esc(e)}</button>`).join('')}
        </div>
        <div class="wa-line">
          <input class="wa-input" data-role="emoji-input" placeholder="自定义 emoji" maxlength="8" style="width:130px"
            value="${icon && icon.type === 'emoji' ? esc(icon.value) : ''}">
          <button type="button" class="wa-btn" data-act="pick-image">选本地图片…</button>
          <button type="button" class="wa-btn" data-act="clear-icon">清除图标</button>
        </div>
        <div class="wa-hint">图片会压到 64×64 存进配置，原图不会动。</div>
      </div>

      <div class="wa-sec">
        <div class="wa-sec-t">名字底色</div>
        <div class="wa-swatches">
          ${TINT_PRESETS.map((p) => `<button type="button" class="wa-sw2${swatchOn(p)}" data-tint="${esc(p.bg)}" data-fg="${esc(p.fg)}" style="background:${esc(p.bg)};color:${esc(p.fg)}">Aa</button>`).join('')}
          <input type="color" class="wa-color" data-role="bg-input" value="${tint ? esc(tint.bg) : '#e8f0ff'}">
          <button type="button" class="wa-btn" data-act="clear-tint">清除底色</button>
        </div>
      </div>

      <div class="wa-sec">
        <div class="wa-sec-t">文字颜色</div>
        <div class="wa-line">
          <label class="wa-sw"><input type="checkbox" data-role="auto-fg" ${tint && tint.fg ? '' : 'checked'}> 自动（按底色深浅）</label>
          <input type="color" class="wa-color" data-role="fg-input"
            value="${tint && tint.fg ? esc(tint.fg) : esc(autoFg(tint ? tint.bg : '#e8f0ff'))}">
        </div>
      </div>`
  }

  function renderTop() {
    return `
      <div class="wa-top">
        <label class="wa-sw"><input type="checkbox" data-role="enabled" ${state.cfg.enabled !== false ? 'checked' : ''}> 启用外观</label>
        <label class="wa-sw"><input type="checkbox" data-role="mobile" ${state.cfg.mobile ? 'checked' : ''}> 手机端也生效</label>
        <span class="wa-hint">默认只在桌面生效。手机屏幕 ≤700px 时打不开设置中心，所以这个开关只能在桌面上拨；打开后手机直通的侧栏也会用这套图标。</span>
      </div>`
  }

  function countSelected() {
    let n = 0
    for (const id of state.selected) if (iconOf(id) || tintOf(id)) n += 1
    return n
  }

  function updateClearFooter() {
    const n = countSelected()
    const status = root.querySelector('[data-role="status"]')
    const btn = root.querySelector('[data-act="do-clear"]')
    if (status) status.textContent = n ? `将清除 ${n} 项` : '没有选中任何一项'
    if (btn) {
      btn.textContent = `清除选中的 ${n} 项`
      btn.disabled = n === 0
    }
  }

  function render() {
    if (state.dead) return
    liveEls = []
    const list = state.workspaces.length
      ? state.workspaces.map(rowHtml).join('')
      : `<div class="wa-empty">没有读到工作区列表。<br>可能这个设置中心是单独打开的（连不到 DSH 本体），或者工作区数据还没生成。</div>`

    const selCount = countSelected()
    const foot = state.clearMode
      ? `<button type="button" class="wa-btn" data-act="cancel-clear">取消</button>
         <span class="wa-ok" data-role="status">${selCount ? `将清除 ${selCount} 项` : '没有选中任何一项'}</span>
         <button type="button" class="wa-btn danger" data-act="do-clear" ${selCount ? '' : 'disabled'}>清除选中的 ${selCount} 项</button>`
      : `<button type="button" class="wa-btn danger" data-act="reset-all">全部恢复默认</button>
         <span class="wa-ok" data-role="status"></span>
         <button type="button" class="wa-btn" data-act="reload">刷新列表</button>`
    const hint = state.clearMode
      ? '勾选要去掉外观的工作区，没勾的保持不动；点「取消」什么都不改。'
      : '图标和底色直接写在 DSH 页面里，关掉设置中心也还在；DSH 重启后自动恢复。'

    root.innerHTML = `
      ${renderTop()}
      <div class="wa-list">${list}</div>
      <div class="wa-foot${state.clearMode ? ' center' : ''}">${foot}</div>
      <div class="wa-hint">${hint}</div>
    `
    for (const row of root.querySelectorAll('.wa-row')) {
      const id = row.getAttribute('data-id')
      const head = row.querySelector('[data-role="head"]')
      const title = row.querySelector('[data-role="title"]')
      liveEls.push({ id, title })
      if (!state.clearMode && state.openId === id) openBody(row, id)
      head.addEventListener('click', (e) => {
        if (state.clearMode) {
          if (e.target.closest('input')) return
          const cb = row.querySelector('[data-pick]')
          if (cb && !cb.disabled) {
            cb.checked = !cb.checked
            cb.dispatchEvent(new Event('change'))
          }
          return
        }
        if (e.target.closest('button,input,label')) return
        state.openId = state.openId === id ? null : id
        render()
      })
    }
    for (const cb of root.querySelectorAll('[data-pick]')) {
      cb.addEventListener('change', () => {
        const id = cb.getAttribute('data-pick')
        if (cb.checked) state.selected.add(id)
        else state.selected.delete(id)
        const row = cb.closest('.wa-row')
        if (row) row.classList.toggle('off', !cb.checked)
        updateClearFooter()
      })
    }
    root.querySelector('[data-role="enabled"]').addEventListener('change', (e) => {
      state.cfg.enabled = e.target.checked
      scheduleSave()
    })
    root.querySelector('[data-role="mobile"]').addEventListener('change', (e) => {
      state.cfg.mobile = e.target.checked
      scheduleSave()
    })

    const resetBtn = root.querySelector('[data-act="reset-all"]')
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        const ids = state.workspaces.filter((w) => iconOf(w.id) || tintOf(w.id)).map((w) => w.id)
        if (!ids.length) {
          api.notify('现在就是默认外观，没有可清除的')
          return
        }
        state.clearMode = true
        state.selected = new Set(ids)
        state.openId = null
        render()
      })
    }
    const cancelBtn = root.querySelector('[data-act="cancel-clear"]')
    if (cancelBtn) {
      cancelBtn.addEventListener('click', () => {
        state.clearMode = false
        state.selected = new Set()
        render()
      })
    }
    const doBtn = root.querySelector('[data-act="do-clear"]')
    if (doBtn) {
      doBtn.addEventListener('click', () => {
        const n = countSelected()
        if (!n) return
        for (const id of Array.from(state.selected)) {
          delete state.cfg.icons[id]
          delete state.cfg.tints[id]
        }
        state.clearMode = false
        state.selected = new Set()
        state.openId = null
        render()
        scheduleSave(true)
        api.notify(`已恢复 ${n} 个工作区的默认外观`)
      })
    }
    const reloadBtn = root.querySelector('[data-act="reload"]')
    if (reloadBtn) reloadBtn.addEventListener('click', () => { void load() })
  }

  function paintRow(id) {
    for (const item of liveEls) {
      if (item.id !== id) continue
      const icon = iconOf(id)
      const tint = tintOf(id)
      const row = root.querySelector(`.wa-row[data-id="${id}"]`)
      if (!row) continue
      const iconEl = row.querySelector('[data-role="icon"]')
      if (iconEl) {
        iconEl.innerHTML = icon
          ? (icon.type === 'image' ? `<img src="${esc(icon.value)}" alt="">` : esc(icon.value))
          : '📁'
      }
      const titleEl = row.querySelector('[data-role="title"]')
      if (titleEl) {
        if (tint) {
          titleEl.style.background = tint.bg
          titleEl.style.color = tint.fg || autoFg(tint.bg)
        } else {
          titleEl.style.background = ''
          titleEl.style.color = ''
        }
      }
    }
  }

  function openBody(row, id) {
    const body = row.querySelector('[data-role="body"]')
    const ws = state.workspaces.find((w) => w.id === id)
    if (!body || !ws) return
    body.hidden = false
    body.innerHTML = editorHtml(ws)
    wireEditor(body, id)
  }

  function wireEditor(body, id) {
    const setIcon = (icon) => {
      if (icon) state.cfg.icons[id] = icon
      else delete state.cfg.icons[id]
      paintRow(id)
      scheduleSave()
    }
    const setTint = (bg, fg) => {
      if (!bg) { delete state.cfg.tints[id]; paintRow(id); scheduleSave(); return }
      state.cfg.tints[id] = { bg, fg: fg || '' }
      paintRow(id)
      scheduleSave()
    }

    for (const btn of body.querySelectorAll('[data-emoji]')) {
      btn.addEventListener('click', () => {
        const value = btn.getAttribute('data-emoji')
        for (const other of body.querySelectorAll('[data-emoji]')) other.classList.remove('on')
        btn.classList.add('on')
        setIcon({ type: 'emoji', value })
      })
    }

    const emojiInput = body.querySelector('[data-role="emoji-input"]')
    emojiInput.addEventListener('change', () => {
      const value = emojiInput.value.trim().slice(0, 8)
      if (value) setIcon({ type: 'emoji', value })
    })

    const pickImage = body.querySelector('[data-act="pick-image"]')
    pickImage.addEventListener('click', () => {
      const input = document.createElement('input')
      input.type = 'file'
      input.accept = 'image/*'
      input.addEventListener('change', async () => {
        const file = input.files && input.files[0]
        if (!file) return
        if (file.size > 8 * 1024 * 1024) { api.notify('图片太大了，换一张 8MB 以内的'); return }
        try {
          const dataUrl = await fileToDataUrl(file)
          setIcon({ type: 'image', value: dataUrl })
          api.notify('图标已换，侧栏应立刻变了')
        } catch (err) {
          api.notify('这张图读不出来：' + ((err && err.message) || err))
        }
      })
      input.click()
    })

    body.querySelector('[data-act="clear-icon"]').addEventListener('click', () => {
      setIcon(null)
      emojiInput.value = ''
      for (const other of body.querySelectorAll('[data-emoji]')) other.classList.remove('on')
    })

    const bgInput = body.querySelector('[data-role="bg-input"]')
    const fgInput = body.querySelector('[data-role="fg-input"]')
    const autoBox = body.querySelector('[data-role="auto-fg"]')

    bgInput.addEventListener('input', () => {
      const bg = bgInput.value
      const tint = tintOf(id)
      const fg = autoBox.checked ? autoFg(bg) : ((tint && tint.fg) || autoFg(bg))
      if (autoBox.checked) fgInput.value = fg
      setTint(bg, autoBox.checked ? '' : fg)
    })
    fgInput.addEventListener('input', () => {
      const tint = tintOf(id)
      const bg = (tint && tint.bg) || bgInput.value || '#e8f0ff'
      autoBox.checked = false
      setTint(bg, fgInput.value)
    })
    autoBox.addEventListener('change', () => {
      const tint = tintOf(id)
      const bg = (tint && tint.bg) || bgInput.value || '#e8f0ff'
      setTint(bg, autoBox.checked ? '' : fgInput.value)
      if (autoBox.checked) {
        fgInput.value = autoFg(bg)
        paintRow(id)
      }
    })

    for (const sw of body.querySelectorAll('[data-tint]')) {
      sw.addEventListener('click', () => {
        const bg = sw.getAttribute('data-tint')
        const fg = sw.getAttribute('data-fg')
        setTint(bg, fg)
        bgInput.value = bg
        fgInput.value = fg
        autoBox.checked = false
        for (const other of body.querySelectorAll('[data-tint]')) other.classList.remove('on')
        sw.classList.add('on')
      })
    }

    body.querySelector('[data-act="clear-tint"]').addEventListener('click', () => {
      setTint(null, null)
      for (const other of body.querySelectorAll('[data-tint]')) other.classList.remove('on')
      bgInput.value = '#e8f0ff'
      autoBox.checked = true
      fgInput.value = autoFg('#e8f0ff')
    })
  }

  function scheduleSave(immediate) {
    clearTimeout(state.saveTimer)
    const run = () => { void save() }
    if (immediate) run()
    else state.saveTimer = setTimeout(run, 250)
  }

  async function save() {
    if (state.dead) return
    const cfg = state.cfg
    try {
      if (typeof api.setConfig === 'function') await api.setConfig(cfg)
    } catch (err) {
      api.notify('写设置中心配置失败：' + ((err && err.message) || err))
    }
    try {
      const res = await fetch(state.base + '/wsi/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cfg),
      })
      if (!res.ok) throw new Error('HTTP ' + res.status)
      setStatus('已保存，侧栏已更新')
    } catch (err) {
      setStatus('外观插件没连上（改动还没生效）')
      api.notify('保存失败：工作区外观插件没在运行？' + ((err && err.message) || err))
    }
  }

  function setStatus(text) {
    const node = root.querySelector('[data-role="status"]')
    if (node) node.textContent = text || ''
  }

  async function load() {
    try {
      const res = await fetch(state.base + '/wsi/api/state?_=' + Date.now(), { cache: 'no-store' })
      if (!res.ok) throw new Error('HTTP ' + res.status)
      const data = await res.json()
      if (data && data.config) state.cfg = { ...state.cfg, ...data.config }
      state.workspaces = Array.isArray(data && data.workspaces) ? data.workspaces : []
      setStatus('')
      render()
    } catch (err) {
      // 插件没起来时，退到设置中心自己存的那份，至少能看到上次的设置
      let fallback = null
      try { fallback = await api.getConfig() } catch (e) { fallback = null }
      if (fallback && fallback.icons) state.cfg = { ...state.cfg, ...fallback }
      state.workspaces = []
      render()
      setStatus('外观插件没连上')
    }
  }

  void load()

  return () => {
    state.dead = true
    clearTimeout(state.saveTimer)
    try { style.remove() } catch (e) {}
  }
}
