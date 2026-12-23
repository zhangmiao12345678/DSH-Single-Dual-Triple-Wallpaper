// 池/图块的渲染小件：纯 DOM 构造，不碰全局状态（谁要用谁传回调）。
// 这里的函数只做"画"，选图/保存由调用方决定 —— 改这个文件不会影响任何保存逻辑。
import { mediaUrl, thumbUrl } from './api.js'

export function fmtSize(n) {
  if (!n) return ''
  if (n > 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + 'MB'
  return Math.round(n / 1024) + 'KB'
}

/**
 * 一张图/视频小图块
 * @param {{kind:'image'|'video', item:{path:string,name:string,size?:number}, isCurrent:boolean, onPick:Function}} opts
 */
export function tile(opts) {
  const { kind, item, isCurrent, onPick } = opts || {}
  const box = document.createElement('div')
  box.className = 'wp-tile' + (isCurrent ? ' on' : '')
  box.title = `${item.path}\n${fmtSize(item.size)}`
  if (kind === 'video') {
    const v = document.createElement('video')
    v.className = 'thumb'
    v.muted = true
    v.preload = 'metadata'
    v.src = mediaUrl(item.path) + '#t=0.5'
    box.appendChild(v)
  } else {
    const thumb = document.createElement('div')
    thumb.className = 'thumb'
    thumb.style.backgroundImage = `url("${thumbUrl(item.path, 320)}")`
    box.appendChild(thumb)
  }
  const name = document.createElement('div')
  name.className = 'name'
  name.textContent = item.name
  box.appendChild(name)
  if (isCurrent) {
    const badge = document.createElement('span')
    badge.className = 'badge'
    badge.textContent = '当前'
    box.appendChild(badge)
  }
  box.addEventListener('click', () => { if (typeof onPick === 'function') onPick(item) })
  return box
}

/** 只显示前 maxRows 排，多出来的藏起来；有藏东西时在末尾补一个"打开文件夹"方块 */
export function limitRows(container, maxRows, plusFactory) {
  requestAnimationFrame(() => {
    const tiles = Array.from(container.children).filter((n) => n.classList && n.classList.contains('wp-tile'))
    if (!tiles.length) return
    const first = tiles[0]
    const gap = 8
    const perRow = Math.max(1, Math.floor((container.clientWidth + gap) / (first.offsetWidth + gap)))
    const limit = perRow * maxRows
    let hidden = 0
    tiles.forEach((t, i) => {
      if (i >= limit) { t.style.display = 'none'; hidden++ }
    })
    if (hidden > 0 && plusFactory) container.appendChild(plusFactory())
  })
}

/** 文件夹方块（点击回调由调用方给） */
export function folderTile(caption, onClick) {
  const t = document.createElement('div')
  t.className = 'wp-tile folder'
  t.title = '在资源管理器里打开这个文件夹'
  t.innerHTML =
    '<span class="ico"><svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2.2h7A1.5 1.5 0 0 1 19 9.7v8.8a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 3 18.5z"/></svg></span>' +
    '<span class="cap">' + caption + '</span>'
  t.addEventListener('click', onClick)
  return t
}
