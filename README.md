# 设置中心（dsh-settings-hub）

一个**独立窗口**的 DSH 设置入口：首页是图标墙，点某个项目的图标，才进入那个项目自己的设置页。
壳不接管任何子项目的排版——想用侧栏就用侧栏，想用长表单就用长表单。

设计上对 DSH 本体零侵入：不注入 DSH 页面、不动侧栏、不看手机端，只在 DSH 的 web 服务器上多挂一个
`/settings-hub/` 路由，提供自己的 HTML/JS/CSS。

## 目录

```
dsh-settings-hub/
├── package.json          # 插件包（dsh.bundle.patch 指向 cordis.patch.yml）
├── cordis.patch.yml      # 安装时把自己 insert 进 profile
├── icon.svg / locale/    # DSH 插件列表里显示的名字与图标
├── lib/index.js          # Host：挂路由、列模块、读写每个模块的配置
├── page/                 # 壳的前端（原生 ES module，无构建）
│   ├── index.html
│   ├── app.js
│   ├── app.css
│   ├── wallpaper.js      # ★ 壁纸渲染器入口（classic，注入 DSH 页面）
│   ├── wallpaper-defaults.json  # 壁纸默认值唯一来源
│   └── renderer/         # 壁纸部件模块（chips/caption/titlebar/textbg/hover/topTabs）
├── modules/              # 子项目：一个目录 = 一个瓦片
│   ├── about/            #   示例模块（也是"关于"页）
│   └── wallpaper/        #   ★ 壁纸模块（三分区/视频/轮换/小字块/窗控，已实现）
├── icons/                # 瓦片图标：一个模块一个文件 icons/<id>.svg（壳管，不归子项目）
└── data/                 # 运行时生成：portal.json、modules/<id>.json、chrome-profile/
```

## 再挂一个项目（不用改壳的代码）

在 `modules/` 下新建目录，放三个文件：

`manifest.json`

```json
{
  "id": "my-project",
  "title": "我的项目",
  "group": "外观",
  "order": 20,
  "description": "一句话说明",
  "entry": "settings.js"
}
```

- `id` 必须等于目录名；`group` 相同的瓦片会归到一组；`order` 越小越靠前。
- 加 `"reserved": true` 或干脆不写 `settings.js` → 显示为置灰的「预留」瓦片。
- 加 `"hidden": true` → 不出现在首页（例如内部模块）。

`settings.js`（浏览器 ES module）

```js
export function mount(el, api) {
  el.innerHTML = '<h2>我的设置</h2>'
  // el 整块归你；样式自己带（可以 el.append(<style>)）
  return () => { /* 可选：卸载时清理定时器/监听器 */ }
}
```

`icon.svg` —— 48×48 左右的图标，跟随瓦片尺寸缩放。

`api` 提供：

| 方法 | 说明 |
| --- | --- |
| `getInfo()` | `{ name, version, prefix, origin, url, dataDir, modulesDir, pid }` |
| `getConfig()` | 读本模块自己的 JSON 配置（`data/modules/<id>.json`） |
| `setConfig(obj)` | 整体覆盖写回（本机回环地址才允许写） |
| `back()` | 回到设置中心首页 |
| `notify(msg)` | 底部轻提示 |
| `getTheme()` | 当前皮肤选择：`'auto'` / `'light'` / `'dark'` |
| `setTheme(mode)` | 切换皮肤（`auto` 跟随系统），立刻生效并记住 |
| `theme` | 当前**实际**生效的是 `'light'` 还是 `'dark'` |
| `getShellConfig()` | 壳的完整配置（`theme`、`rememberWindow`、`windowWidth/Height/Left/Top`） |
| `setShellConfig(patch)` | 合并写回壳配置（只传要改的字段） |
| `rememberWindowSize()` | 立刻把当前窗口大小/位置记进 `hub.json` |

配置按模块分文件存放，互不影响；壳不解析、不校验里面的内容。

## 打开方式

- 开发/验收：`http://127.0.0.1:<当前端口>/settings-hub/`（端口看 `data/portal.json`）。
- 桌面：双击仓库根目录的 `启动设置中心.ps1`，或用它建的桌面快捷方式。
  脚本读 `data/portal.json` 里的当前地址，用 Chrome/Edge 的 `--app` 开一个
  **700×700 的正方形窗口**（无地址栏，像独立程序），并摆在屏幕正中。窗口大小在脚本里改一行
  `$windowSize` 即可（宽高同一个值）；换端口不用改任何东西。
- 这个窗口用**独立的浏览器配置目录** `data/chrome-profile/`，不碰你平时用的 Chrome/Edge。

### 窗口记忆（可选）

「关于」页 →「窗口」一行：

- **每次正方形**（默认）：每次打开都回到 700×700、屏幕正中。脚本删掉配置目录里的
  `Default/Preferences`，让 Chrome 不记得上次的尺寸。
- **记住上次**：你拉到多大、放在哪，下次就照那个开。打开这个开关时，页面会先把当前窗口的
  真实大小/位置写进 `data/modules/hub.json`（`windowWidth/windowHeight/windowLeft/windowTop`），
  以后每次拉窗口都会更新；启动脚本照着这组数字拼 `--window-size/--window-position`。

  为什么不靠 Chrome 自己记：实测它写进 `Preferences` 的 `browser.app_window_placement`
  只在没有 `--window-size` 时生效，而且没有记录时默认开成 945×1020；所以尺寸由页面自己上报，
  不猜。

### 桌面快捷方式（可删）

桌面上的「设置中心」只是一个 `.lnk`，方便你双击。**删掉它不会影响插件、不会丢设置**，
插件页/URL 照常能打开。想要回来就运行 [`创建桌面快捷方式.ps1`](创建桌面快捷方式.ps1)；
不想要图标也可以直接删 `icon.ico`，快捷方式会退回默认图标。

### 在 DSH 里打开

插件本身已经装在 DSH 的 profile 里（插件列表能看到 `dsh-settings-hub`），页面地址是
`http://127.0.0.1:<当前端口>/settings-hub/`。因为端口每次启动都可能变，不要在浏览器里存死书签，
用 `data/portal.json` 或桌面快捷方式取当前地址。

**DSH 界面里的入口**：插件通过 `webserver/index-inject` 往 DSH 首页塞一段几十行的脚本
（`lib/index.js` 的 `entryScript()`），在**左下角账号行里名字文字的右侧**放一个 18px 的圆形齿轮按钮
（间隔一个中文字宽；量不到名字就贴账号行内侧右端，绝不越过行右边缘跑出侧栏；连账号都找不到才退回左下角）；点开是一个遮罩弹层，
里面用 iframe 装设置中心本身（`?embed=1`），点 × 或按 Esc 关掉。

- 这段脚本只加一个按钮和一个 iframe 容器，`pointer-events` 只在按钮和弹层上，不接管 DSH 的渲染、
  不碰侧栏和会话数据。
- 不想要就刷新前先在「关于」页把「DSH 入口」改成**隐藏**（写 `data/modules/hub.json` 的 `dshEntry: false`），
  刷新 DSH 页面后按钮消失。
- DSH 前端没有给插件的「插件页卡片」扩展点（前端包里只有 cordis 内部 plugin 机制），
  所以入口只能是这种页面注入，做不成设置页里的原生卡片。

## 图标

**图标归壳管，不归子项目。** 一个模块一个文件，放在 `icons/<id>.svg`（也认 png/jpg/webp/gif），
建议 48×48 透明背景。换图标就是覆盖这个文件，刷新窗口即可，不用改代码、不用重装、不用重启 DSH。

优先级：`icons/<id>.*` → `modules/<id>/<manifest.icon 或 icon.svg>`（子项目自带，兜底）→ 灰色占位图。
所以子项目交付时可以完全不带图标；`icons/` 不存在时也不影响（会自动回落）。
给其他 DSH / agent 的操作提示放在 [`icons/README.md`](icons/README.md) 和 [`modules/README.md`](modules/README.md)。
「关于」页里有个「想换图标？」按钮，点开只显示一句话：*想要换图标直接跟你的DSH许愿。*

## 皮肤

首页右上角没有开关，皮肤选择在「关于」页：跟随系统 / 浅色 / 深夜。选择**存在插件自己的**
`data/modules/hub.json`（`{"theme":"auto|light|dark"}`），不写浏览器 localStorage、不写 DSH 的任何配置——
所以换端口、换浏览器、重开窗口都还是同一个选择。子项目通过 `api.getTheme()` / `api.setTheme()` 共用这个值。

## 数据目录

默认是包内 `data/`；想放到别处就设环境变量 `DSH_SETTINGS_HUB_DATA=<绝对路径>`。
`data/portal.json` 每次插件启动时重写：`{ origin, url, pid, startedAt }`。

## 壁纸模块（已实现）

设置中心里的「壁纸」不再是占位：

- 渲染器：`page/wallpaper.js`（classic 入口）+ `page/renderer/*.js`（chips / caption / titlebar / textbg / hover / topTabs 六个 ESM 部件）
- 默认值：`page/wallpaper-defaults.json`（渲染器和设置页共用，唯一来源）
- 设置页：`modules/wallpaper/`（`settings.js` 壳 + `api.js` 网络层 + `panels/` 池/分区/视频/统一设置面板）
- Host：`lib/index.js`（路由）+ `lib/wallpaper-store.js`（一布局一文件存储）
- 数据：`data/modules/wallpaper/`（settings.json + layout-*.json + lists/*.json）+ `data/modules/wallpaper-state.json`（轮换进度旁路缓存）
- 测试：`test/store.test.mjs` / `ui.test.mjs` / `hover.test.mjs` / `titlebar.test.mjs`
- 完整设计、路由、坑档案、变更纪律：`文档与索引\壁纸门户交接包\12-壁纸模块-项目说明书.md`

改动壁纸时记住两条：**颜色类覆盖优先内联 `!important`**（别在样式表里拼特异性）；**版本号只改 `page/wallpaper.js` 的 `VERSION`**（Host 会现读，设置页启动时拉取）。
