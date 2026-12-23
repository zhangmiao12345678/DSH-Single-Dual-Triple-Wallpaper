// 一个最小的子项目设置页：只用 API 读信息、改皮肤，样式自己带。
// 想给别的项目做设置页时，把这个文件复制过去改就行。
export function mount(el, api) {
  el.innerHTML = `
    <style>
      .about-lead { margin: 0 0 16px; color: var(--sh-muted); font-size: 12.5px; }
      .about-list { margin: 0; }
      .about-list .sh-row { align-items: baseline; padding: 8px 0; }
      .about-seg { display: flex; gap: 6px; flex-wrap: wrap; }
      .about-btn {
        border: 1px solid var(--sh-line);
        background: var(--sh-panel);
        color: var(--sh-text);
        font: inherit;
        font-size: 12px;
        line-height: 1.5;
        padding: 3px 10px;
        border-radius: 999px;
        cursor: pointer;
        transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
      }
      .about-btn:hover { background: var(--sh-hover); }
      .about-btn.is-on { border-color: var(--sh-accent); color: var(--sh-accent); }
      .about-wish { margin: 8px 0 0; font-size: 12.5px; color: var(--sh-text); }
      .about-note { margin: 6px 0 0; font-size: 11.5px; line-height: 1.6; color: var(--sh-muted); }
      .about-hint { margin-top: 16px; padding: 10px 12px; border-radius: 10px; background: var(--sh-hover); font-size: 12px; color: var(--sh-muted); line-height: 1.7; }
      .about-hint code { font-family: "Cascadia Mono", "Consolas", monospace; font-size: 11.5px; color: var(--sh-text); }
    </style>
    <p class="about-lead">这里是设置中心本身的信息。各子项目的内容都在它们自己的设置页里，这个壳不管。</p>
    <dl class="about-list">
      <div class="sh-row"><dt class="sh-label">插件</dt><dd class="sh-value sh-mono" data-k="name">—</dd></div>
      <div class="sh-row"><dt class="sh-label">版本</dt><dd class="sh-value sh-mono" data-k="version">—</dd></div>
      <div class="sh-row"><dt class="sh-label">页面地址</dt><dd class="sh-value sh-mono" data-k="url">—</dd></div>
      <div class="sh-row"><dt class="sh-label">数据目录</dt><dd class="sh-value sh-mono" data-k="dataDir">—</dd></div>
      <div class="sh-row"><dt class="sh-label">模块目录</dt><dd class="sh-value sh-mono" data-k="modulesDir">—</dd></div>
      <div class="sh-row"><dt class="sh-label">本页进程</dt><dd class="sh-value sh-mono" data-k="pid">—</dd></div>
      <div class="sh-row"><dt class="sh-label">皮肤</dt><dd class="sh-value about-seg">
        <button type="button" class="about-btn" data-theme-mode="auto">跟随系统</button>
        <button type="button" class="about-btn" data-theme-mode="light">浅色</button>
        <button type="button" class="about-btn" data-theme-mode="dark">深夜</button>
      </dd></div>
      <div class="sh-row"><dt class="sh-label">窗口</dt><dd class="sh-value">
        <div class="about-seg">
          <button type="button" class="about-btn" data-window-memory="off">每次正方形</button>
          <button type="button" class="about-btn" data-window-memory="on">记住上次</button>
        </div>
        <p class="about-note">「每次正方形」= 每次打开都回到 700×700；「记住上次」= 保留你上次拉成的大小和位置（可以不是正方形）。</p>
      </dd></div>
      <div class="sh-row"><dt class="sh-label">DSH 入口</dt><dd class="sh-value">
        <div class="about-seg">
          <button type="button" class="about-btn" data-dsh-entry="on">显示</button>
          <button type="button" class="about-btn" data-dsh-entry="off">隐藏</button>
        </div>
        <p class="about-note">「显示」= DSH 页面左下角出现一个圆形按钮，点开就是设置中心；「隐藏」= 连脚本都不注入。</p>
      </dd></div>
      <div class="sh-row"><dt class="sh-label">图标</dt><dd class="sh-value">
        <button type="button" class="about-btn" data-icon-help aria-expanded="false">想换图标？</button>
        <p class="about-wish" data-icon-wish hidden>想要换图标直接跟你的DSH许愿。</p>
      </dd></div>
      <div class="sh-row"><dt class="sh-label">快捷键</dt><dd class="sh-value">Esc 返回设置中心</dd></div>
    </dl>
    <div class="about-hint">
      再挂一个项目：在 <code>modules/</code> 下新建目录 <code>你的项目/</code>，放
      <code>manifest.json</code>（id、title、group、order、description）、<code>icon.svg</code> 和
      <code>settings.js</code>（导出 <code>mount(el, api)</code>）。刷新本页就出现新瓦片，不用改壳的代码。<br />
      <code>api</code> 提供：<code>getInfo()</code>、<code>getConfig()</code>、<code>setConfig(obj)</code>、<code>getTheme()</code>、<code>setTheme(mode)</code>、<code>getShellConfig()</code>、<code>setShellConfig(obj)</code>、<code>rememberWindowSize()</code>、<code>back()</code>、<code>notify(msg)</code>、<code>theme</code>。
    </div>
  `

  let alive = true

  api
    .getInfo()
    .then((info) => {
      if (!alive || !info) return
      const put = (key, value) => {
        const node = el.querySelector(`[data-k="${key}"]`)
        if (node && value !== undefined && value !== null) node.textContent = String(value)
      }
      put('name', info.name)
      put('version', info.version)
      put('url', info.url)
      put('dataDir', info.dataDir)
      put('modulesDir', info.modulesDir)
      put('pid', info.pid)
    })
    .catch((error) => {
      if (!alive) return
      const node = el.querySelector('[data-k="name"]')
      if (node) node.textContent = '读取失败：' + String((error && error.message) || error)
    })

  // 皮肤：三选一，立刻生效并记住
  const themeButtons = Array.from(el.querySelectorAll('[data-theme-mode]'))
  const syncTheme = () => {
    const mode = api.getTheme()
    for (const button of themeButtons) button.classList.toggle('is-on', button.dataset.themeMode === mode)
  }
  for (const button of themeButtons) {
    button.addEventListener('click', async () => {
      await api.setTheme(button.dataset.themeMode)
      if (!alive) return
      syncTheme()
      api.notify('下次打开也是这个皮肤')
    })
  }
  syncTheme()

  // 窗口记忆：默认每次正方形；开了就保留上次大小（启动脚本读 hub.json）
  const memButtons = Array.from(el.querySelectorAll('[data-window-memory]'))
  const syncMemory = () => {
    const on = api.getShellConfig().rememberWindow === true
    for (const button of memButtons) {
      button.classList.toggle('is-on', (button.dataset.windowMemory === 'on') === on)
    }
  }
  for (const button of memButtons) {
    button.addEventListener('click', async () => {
      const on = button.dataset.windowMemory === 'on'
      await api.setShellConfig({ rememberWindow: on })
      // 刚打开记忆时，先把当前窗口的大小位置记下来，下一次就照这个开。
      if (on) await api.rememberWindowSize()
      if (!alive) return
      syncMemory()
      api.notify(on ? '下次打开还是这个大小' : '下次打开回到正方形')
    })
  }
  syncMemory()

  // DSH 里的入口按钮：默认显示；关掉后 Host 下次渲染 index 时不再注入脚本
  const entryButtons = Array.from(el.querySelectorAll('[data-dsh-entry]'))
  const syncEntry = () => {
    const on = api.getShellConfig().dshEntry !== false
    for (const button of entryButtons) {
      button.classList.toggle('is-on', (button.dataset.dshEntry === 'on') === on)
    }
  }
  for (const button of entryButtons) {
    button.addEventListener('click', async () => {
      const on = button.dataset.dshEntry === 'on'
      await api.setShellConfig({ dshEntry: on })
      if (!alive) return
      syncEntry()
      api.notify(on ? '刷新 DSH 页面后出现入口' : '刷新 DSH 页面后入口消失')
    })
  }
  syncEntry()

  // 图标：点一下才显示那句话，不占正文空间
  const iconHelp = el.querySelector('[data-icon-help]')
  const iconWish = el.querySelector('[data-icon-wish]')
  iconHelp.addEventListener('click', () => {
    iconWish.hidden = !iconWish.hidden
    iconHelp.setAttribute('aria-expanded', String(!iconWish.hidden))
  })

  return () => { alive = false }
}
