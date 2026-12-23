// 通用设置面板（不属于任何分区）：遮罩/不透明度/模糊、文字底色、窗控、小字块、手机端、hover。
// 依赖只从 ctx 取；cfg 是同一个对象引用，原地改，保存由独立的「通用设置」通道负责。
export function createGeneralPanel(ctx) {
  const { cfg, setStatus, DEFAULTS, markDirty } = ctx || {}
  const touch = () => { try { if (typeof markDirty === 'function') markDirty() } catch (e) {} }

  function sectionMask() {
    const card = document.createElement('div')
    card.className = 'wp-card'
    card.innerHTML = `
      <div class="wp-head"><h3>遮罩与界面</h3></div>
      <div class="wp-row"><label>界面不透明度</label><input class="wp-range" data-k="uiAlpha" type="range" min="0" max="1" step="0.02"><input class="wp-input wp-num" data-k="uiAlphaNum" type="number" min="0" max="1" step="0.02"></div>
      <div class="wp-row"><label>壁纸遮罩</label><input class="wp-range" data-k="maskAlpha" type="range" min="0" max="0.8" step="0.02"><input class="wp-input wp-num" data-k="maskAlphaNum" type="number" min="0" max="0.8" step="0.02"></div>
      <div class="wp-row"><label>模糊</label><input class="wp-range" data-k="blur" type="range" min="0" max="30" step="1"><input class="wp-input wp-num" data-k="blurNum" type="number" min="0" max="30" step="1"></div>
      <p class="wp-hint">整页生效：不透明度 0 = 壁纸原色；遮罩是在图上压一层白；模糊是整张壁纸的柔化。</p>
    `
    const bind = (key) => {
      const range = card.querySelector(`[data-k="${key}"]`)
      const num = card.querySelector(`[data-k="${key}Num"]`)
      const push = (value, from) => {
        let v = Number(value)
        if (!Number.isFinite(v)) v = DEFAULTS[key]
        v = Math.min(Number(range.max), Math.max(Number(range.min), v))
        cfg[key] = v
        if (from !== range) range.value = String(v)
        if (num && from !== num) num.value = String(v)
        touch()
      }
      range.value = String(cfg[key])
      if (num) num.value = String(cfg[key])
      range.addEventListener('input', () => push(range.value, range))
      if (num) num.addEventListener('input', () => push(num.value, num))
    }
    bind('uiAlpha')
    bind('maskAlpha')
    bind('blur')
    return card
  }

  function sectionTextBg() {
    const tb = cfg.textBg || (cfg.textBg = { ...DEFAULTS.textBg })
    const card = document.createElement('div')
    card.className = 'wp-card'
    card.innerHTML = `
      <div class="wp-head"><h3>文字底色</h3></div>
      <div class="wp-row">
        <label>开关</label>
        <button type="button" class="wp-btn" data-act="tb">文字底色：关</button>
        <label style="min-width:auto" for="tbColorInput">颜色</label>
        <input id="tbColorInput" type="color" data-k="tbColor" style="width:38px;height:28px;padding:0;border:1px solid var(--sh-line);border-radius:6px;background:var(--sh-bg);cursor:pointer">
        <label style="min-width:auto">透明度</label>
        <input class="wp-range" data-k="tbAlpha" type="range" min="0" max="1" step="0.01">
        <input class="wp-input wp-num" data-k="tbAlphaNum" type="number" min="0" max="1" step="0.01">
      </div>
      <div class="wp-row">
        <label for="tbTextColorInput">文字颜色</label>
        <input id="tbTextColorInput" type="color" data-k="tbTextColor" style="width:38px;height:28px;padding:0;border:1px solid var(--sh-line);border-radius:6px;background:var(--sh-bg);cursor:pointer">
        <button type="button" class="wp-btn" data-act="tbTextReset">跟随默认</button>
        <span class="wp-hint" style="margin:0">文字颜色独立于底色开关：选色就生效；「跟随默认」= 用客户端主题色</span>
      </div>
      <div class="wp-row"><label>记忆</label><div class="wp-presets" data-k="presets"></div></div>
      <p class="wp-hint">底色开关只控制背景；文字颜色独立生效。只作用于助手回复的每一段/每个列表项，不碰你的气泡，也不染代码块。壁纸开关关着它也照样生效；改完点「保存并应用」。</p>
    `
    const btn = card.querySelector('[data-act="tb"]')
    const colorEl = card.querySelector('[data-k="tbColor"]')
    const range = card.querySelector('[data-k="tbAlpha"]')
    const num = card.querySelector('[data-k="tbAlphaNum"]')
    const textColorEl = card.querySelector('[data-k="tbTextColor"]')
    const textReset = card.querySelector('[data-act="tbTextReset"]')
    const sync = () => {
      btn.textContent = tb.enabled ? '文字底色：开' : '文字底色：关'
      btn.style.borderColor = tb.enabled ? 'var(--sh-accent)' : ''
      btn.style.color = tb.enabled ? 'var(--sh-accent)' : ''
      colorEl.value = tb.color
      range.value = String(tb.alpha)
      num.value = String(tb.alpha)
      if (!/^#[0-9a-f]{6}$/i.test(String(tb.textColor || ''))) tb.textColor = ''
      textColorEl.value = tb.textColor || '#ffffff'
      textReset.disabled = false
    }
    const pushAlpha = (value, from) => {
      let v = Number(value)
      if (!Number.isFinite(v)) v = DEFAULTS.textBg.alpha
      v = Math.min(1, Math.max(0, v))
      tb.alpha = v
      if (from !== range) range.value = String(v)
      if (from !== num) num.value = String(v)
    }
    const preview = () => {
      try {
        const pw = window.parent
        if (!pw || !pw.__dshWallpaper || typeof pw.__dshWallpaper.previewTextBg !== 'function') return
        pw.__dshWallpaper.previewTextBg(tb.enabled || tb.textColor ? { enabled: tb.enabled === true, color: tb.color, alpha: tb.alpha, textColor: tb.textColor } : null)
      } catch (error) {}
    }
    btn.addEventListener('click', () => { tb.enabled = !tb.enabled; sync(); preview(); touch() })
    colorEl.addEventListener('input', () => { tb.color = colorEl.value; preview(); touch() })
    textColorEl.addEventListener('input', () => { tb.textColor = textColorEl.value; preview(); touch(); setStatus('文字颜色：' + textColorEl.value + '（点「保存并应用」生效）') })
    textReset.addEventListener('click', () => { tb.textColor = ''; textColorEl.value = '#ffffff'; preview(); touch(); setStatus('文字颜色：跟随默认（点「保存并应用」生效）') })
    range.addEventListener('input', () => { pushAlpha(range.value, range); preview(); touch() })
    num.addEventListener('input', () => { pushAlpha(num.value, num); preview(); touch() })

    // 记忆：把喜欢的底色存成小色块，点一下就套用（最多 8 个，直接落盘）
    const presetsWrap = card.querySelector('[data-k="presets"]')
    if (!Array.isArray(tb.presets)) tb.presets = []
    const persist = () => touch()
    const renderPresets = () => {
      presetsWrap.replaceChildren()
      for (const ps of tb.presets) {
        const chip = document.createElement('div')
        chip.className = 'wp-preset'
        chip.style.background = ps.color
        chip.style.opacity = String(0.35 + Math.min(1, ps.alpha) * 0.65)
        chip.title = `${ps.color} · ${Math.round(ps.alpha * 100)}%`
        chip.addEventListener('click', () => {
          tb.color = ps.color
          tb.alpha = ps.alpha
          sync()
          preview()
        })
        const del = document.createElement('button')
        del.type = 'button'
        del.className = 'del'
        del.textContent = '×'
        del.title = '忘掉这个颜色'
        del.addEventListener('click', (event) => {
          event.stopPropagation()
          tb.presets = tb.presets.filter((x) => x !== ps)
          renderPresets()
          persist()
        })
        chip.appendChild(del)
        presetsWrap.appendChild(chip)
      }
      const add = document.createElement('button')
      add.type = 'button'
      add.className = 'wp-preset-add'
      add.textContent = '＋ 记住当前'
      add.addEventListener('click', () => {
        if (tb.presets.length >= 8) tb.presets.shift()
        tb.presets.push({ color: tb.color, alpha: tb.alpha })
        renderPresets()
        persist()
        setStatus('已记住这个底色')
      })
      presetsWrap.appendChild(add)
    }
    renderPresets()

    sync()
    preview()
    return card
  }


  function sectionHover() {
    const card = document.createElement('div')
    card.className = 'wp-card'
    card.innerHTML = `
      <div class="wp-head"><h3>侧栏 hover 高亮</h3></div>
      <div class="wp-row">
        <button type="button" class="wp-btn" data-act="hv-toggle"></button>
        <span class="wp-hint" style="margin:0">鼠标移到会话/工作区标题上时给不透明底色，深色壁纸下才看得清</span>
      </div>
    `
    const btn = card.querySelector('[data-act="hv-toggle"]')
    const sync = () => {
      const on = cfg.hoverHighlight !== false
      btn.textContent = on ? 'hover 高亮：开' : 'hover 高亮：关'
      btn.style.borderColor = on ? 'var(--sh-accent)' : ''
      btn.style.color = on ? 'var(--sh-accent)' : ''
    }
    btn.addEventListener('click', () => {
      cfg.hoverHighlight = cfg.hoverHighlight === false
      sync()
      touch()
      setStatus((cfg.hoverHighlight ? 'hover 高亮：开' : 'hover 高亮：关') + '（点「保存并应用」生效）')
    })
    sync()
    return card
  }

  function sectionMobile() {
    const card = document.createElement('div')
    card.className = 'wp-card'
    card.innerHTML = `
      <div class="wp-head"><h3>手机端显示</h3></div>
      <div class="wp-row">
        <button type="button" class="wp-btn" data-act="mob-toggle"></button>
        <span class="wp-hint" style="margin:0">窄屏（≤820px）默认不显示壁纸，开了才显示</span>
      </div>
    `
    const btn = card.querySelector('[data-act="mob-toggle"]')
    const sync = () => {
      const on = cfg.mobileEnabled === true
      btn.textContent = on ? '手机端显示：开' : '手机端显示：关'
      btn.style.borderColor = on ? 'var(--sh-accent)' : ''
      btn.style.color = on ? 'var(--sh-accent)' : ''
    }
    btn.addEventListener('click', () => {
      cfg.mobileEnabled = cfg.mobileEnabled !== true
      sync()
      touch()
      setStatus((cfg.mobileEnabled ? '手机端显示：开' : '手机端显示：关') + '（点「保存并应用」生效）')
    })
    sync()
    return card
  }
  function sectionAutoScan() {
    const card = document.createElement('div')
    card.className = 'wp-card'
    card.innerHTML = `
      <div class="wp-head"><h3>进入页面自动扫描</h3></div>
      <div class="wp-row">
        <button type="button" class="wp-btn" data-act="autoscan-toggle"></button>
        <span class="wp-hint" style="margin:0">点进某个分区的图片/视频页后，约 1.5 秒自动扫描该池；扫描结果会直接写入清单，不用再点「扫描」</span>
      </div>
    `
    const btn = card.querySelector('[data-act="autoscan-toggle"]')
    const sync = () => {
      const on = cfg.autoScanOnEnter === true
      btn.textContent = on ? '自动扫描：开' : '自动扫描：关'
      btn.style.borderColor = on ? 'var(--sh-accent)' : ''
      btn.style.color = on ? 'var(--sh-accent)' : ''
    }
    btn.addEventListener('click', () => {
      cfg.autoScanOnEnter = cfg.autoScanOnEnter !== true
      sync()
      touch()
      setStatus((cfg.autoScanOnEnter ? '自动扫描：开' : '自动扫描：关') + '（点「保存并应用」生效）')
    })
    sync()
    return card
  }
  function sectionCaption() {
    const card = document.createElement('div')
    card.className = 'wp-card'
    card.innerHTML = `
      <div class="wp-head"><h3>窗控按钮</h3></div>
      <div class="wp-row">
        <button type="button" class="wp-btn" data-act="cap-toggle"></button>
        <button type="button" class="wp-btn" data-act="cap-mode"></button>
        <input type="color" class="wp-color" data-k="capColor">
        <span class="wp-hint" style="margin:0">右上角最小化/关闭那一小块；自动=底色透明、图标按壁纸明暗反相</span>
      </div>
    `
    const toggle = card.querySelector('[data-act="cap-toggle"]')
    const modeBtn = card.querySelector('[data-act="cap-mode"]')
    const picker = card.querySelector('[data-k="capColor"]')
    const sync = () => {
      const on = cfg.captionEnabled !== false
      const auto = cfg.captionMode !== 'color'
      toggle.textContent = on ? '窗控底色：开' : '窗控底色：关'
      toggle.style.borderColor = on ? 'var(--sh-accent)' : ''
      toggle.style.color = on ? 'var(--sh-accent)' : ''
      modeBtn.textContent = auto ? '自动反相' : '手动色'
      modeBtn.style.borderColor = auto ? 'var(--sh-accent)' : ''
      modeBtn.style.color = auto ? 'var(--sh-accent)' : ''
      modeBtn.disabled = !on
      picker.disabled = !on || auto
      picker.value = cfg.captionColor || '#1b1b1c'
    }
    const preview = () => {
      const api2 = parent && parent.__dshWallpaper
      if (api2 && api2.previewCaption) api2.previewCaption(cfg.captionEnabled === false ? null : (cfg.captionMode === 'color' ? cfg.captionColor : null))
    }
    toggle.addEventListener('click', () => {
      cfg.captionEnabled = cfg.captionEnabled === false
      sync()
      preview()
      touch()
    })
    modeBtn.addEventListener('click', () => {
      cfg.captionMode = cfg.captionMode === 'color' ? 'auto' : 'color'
      sync()
      preview()
      touch()
    })
    picker.addEventListener('input', () => {
      if (/^#[0-9a-fA-F]{6}$/.test(picker.value)) {
        cfg.captionColor = picker.value
        preview()
        touch()
      }
    })
    sync()
    return card
  }

  // 小字块底色：一个开关管全部（dock 胶囊 + 回复末尾的用量/时间）
  function sectionChipBg() {
    const card = document.createElement('div')
    card.className = 'wp-card'
    card.innerHTML = `
      <div class="wp-head"><h3>小字块底色</h3></div>
      <div class="wp-row">
        <button type="button" class="wp-btn" data-act="chip-toggle"></button>
        <span class="wp-hint" style="margin:0">输入框下方的会话统计 / Token 用量 / 上下文占用，以及每条回复末尾的用量与时间</span>
      </div>
    `
    const btn = card.querySelector('[data-act="chip-toggle"]')
    const sync = () => {
      const on = cfg.chipBg !== false
      btn.textContent = on ? '小字块底色：开' : '小字块底色：关'
      btn.style.borderColor = on ? 'var(--sh-accent)' : ''
      btn.style.color = on ? 'var(--sh-accent)' : ''
    }
    btn.addEventListener('click', () => {
      cfg.chipBg = cfg.chipBg === false
      sync()
      touch()
      setStatus((cfg.chipBg !== false ? '小字块底色：开' : '小字块底色：关') + '（点「保存并应用」生效）')
    })
    sync()
    return card
  }

  // 分区柔边：两套完全独立的参数（竖条 / 横条），各自开关、宽度、颜色、强度，互不影响。
  // seam='v' → 竖缝（双/三分区共用，聊天区左沿）；seam='h' → 三分区的横缝（工作区上沿）。
  function sectionEdgeFade(seam) {
    const isH = seam === 'h'
    const KW = isH ? 'fadeH' : 'fadeV'
    const KC = isH ? 'fadeHColor' : 'fadeVColor'
    const KA = isH ? 'fadeHAlpha' : 'fadeVAlpha'
    const card = document.createElement('div')
    card.className = 'wp-card'
    card.innerHTML = `
      <div class="wp-head"><h3>柔边 · ${isH ? '横条' : '竖条'}</h3></div>
      <div class="wp-row"><label>开关</label><button type="button" class="wp-btn" data-act="on">柔边：关</button><label style="min-width:auto">宽度</label><input class="wp-range" data-k="w" type="range" min="0" max="80" step="4"><input class="wp-input wp-num" data-k="wNum" type="number" min="0" max="80" step="4"><span class="wp-hint" style="margin:0">px/侧</span></div>
      <div class="wp-row"><label>颜色</label><input type="color" data-k="c" style="width:38px;height:28px;padding:0;border:1px solid var(--sh-line);border-radius:6px;background:var(--sh-bg);cursor:pointer"><label style="min-width:auto">强度</label><input class="wp-range" data-k="a" type="range" min="0" max="1" step="0.05"><input class="wp-input wp-num" data-k="aNum" type="number" min="0" max="1" step="0.05"></div>
      <p class="wp-hint">${isH
        ? '只作用于三分区「工作区」的上沿（246 那条横缝）。双分区没有这一条，切过去它不会出现。'
        : '作用于竖缝（聊天区左沿）。双分区和三分区都用这一套。'}<br>带子骑在缝上、两侧各淡「宽度」那么多，所以视觉总宽是数值的 2 倍。两套柔边完全独立：这张卡里的开关/宽度/颜色/强度只管自己那条。拖动即时预览，点「保存并应用」才落盘。</p>
    `
    const btn = card.querySelector('[data-act="on"]')
    const rW = card.querySelector('[data-k="w"]')
    const nW = card.querySelector('[data-k="wNum"]')
    const elC = card.querySelector('[data-k="c"]')
    const rA = card.querySelector('[data-k="a"]')
    const nA = card.querySelector('[data-k="aNum"]')
    const wNow = () => Math.round(Number(cfg[KW]) || 0)
    const aNow = () => {
      const a = Number(cfg[KA])
      return isFinite(a) ? Math.min(1, Math.max(0, a)) : 0.45
    }
    const sync = () => {
      const w = wNow()
      // 老配置可能没有颜色/强度：这里补默认值，第一次保存就写进磁盘
      if (!/^#[0-9a-f]{6}$/i.test(String(cfg[KC] || ''))) cfg[KC] = '#ffffff'
      if (!isFinite(Number(cfg[KA]))) cfg[KA] = 0.45
      btn.textContent = w > 0 ? '柔边：开 ' + w + 'px' : '柔边：关'
      btn.style.borderColor = w > 0 ? 'var(--sh-accent)' : ''
      btn.style.color = w > 0 ? 'var(--sh-accent)' : ''
      rW.value = String(w)
      nW.value = String(w)
      elC.value = cfg[KC]
      rA.value = String(aNow())
      nA.value = String(aNow())
    }
    const preview = () => {
      try {
        const pw = window.parent
        if (pw && pw.__dshWallpaper && typeof pw.__dshWallpaper.previewEdgeFade === 'function') {
          pw.__dshWallpaper.previewEdgeFade(seam, wNow(), cfg[KC], cfg[KA])
        }
      } catch (e) {}
    }
    const pushW = (value, from) => {
      let v = Math.round(Number(value))
      if (!Number.isFinite(v)) v = Number(DEFAULTS[KW]) || 0
      v = Math.min(80, Math.max(0, v))
      cfg[KW] = v
      if (from !== rW) rW.value = String(v)
      if (from !== nW) nW.value = String(v)
      sync()
      preview()
      touch()
    }
    const pushA = (value, from) => {
      let v = Number(value)
      if (!Number.isFinite(v)) v = Number(DEFAULTS[KA]) || 0.45
      v = Math.min(1, Math.max(0, v))
      cfg[KA] = v
      if (from !== rA) rA.value = String(v)
      if (from !== nA) nA.value = String(v)
      preview()
      touch()
    }
    rW.addEventListener('input', () => pushW(rW.value, rW))
    nW.addEventListener('input', () => pushW(nW.value, nW))
    elC.addEventListener('input', () => { cfg[KC] = elC.value; preview(); touch() })
    rA.addEventListener('input', () => pushA(rA.value, rA))
    nA.addEventListener('input', () => pushA(nA.value, nA))
    btn.addEventListener('click', () => {
      const next = wNow() > 0 ? 0 : 32
      pushW(next, null)
      setStatus((isH ? '横条柔边：' : '竖条柔边：') + (next ? '开 ' + next + 'px' : '关') + '（点「保存并应用」生效）')
    })
    sync()
    return card
  }

  return { sectionMask, sectionEdgeFade, sectionTextBg, sectionCaption, sectionMobile, sectionHover, sectionChipBg, sectionAutoScan }
}
