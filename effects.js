// 效果面板：适配 / 过渡 / 过渡时长——这些都是"按区块"的，读写走 ctx.scope。
export function createEffectsPanel(ctx) {
  const { cfg, setStatus, DEFAULTS, FITS, TRANSITIONS, markDirty } = ctx || {}
  // 编辑只改内存，标脏等保存落盘
  const touch = () => { try { if (typeof markDirty === 'function') markDirty() } catch (e) {} }
  const scope = (ctx && ctx.scope) || {
    multi: false,
    read: (key, fallback) => (cfg[key] === undefined || cfg[key] === null ? fallback : cfg[key]),
    write: (key, value) => { cfg[key] = value },
  }

  function sectionEffects() {
    const isMulti = !!scope.multi
    const curKind = scope.kind || 'image'
    const isVideo = curKind === 'video'
    const videoZone = isVideo && isMulti
    const card = document.createElement('div')
    card.className = 'wp-card'
    const fitHint = isVideo
      ? (videoZone
        ? '视频格只有 铺满裁切 / 拉伸铺满（完整显示、原尺寸、平铺都会露出原生底色）。视频换片是硬切，所以没有过渡设置。'
        : '视频的「适配」生效（铺满裁切 / 完整显示 / 拉伸铺满 / 原尺寸居中，没有平铺）。视频换片是硬切，所以没有过渡设置。')
      : '「适配」对图片生效（平铺只对图片有效）。'
    const scopeHint = isMulti
      ? '适配' + (isVideo ? '' : ' / 过渡 / 过渡时长') + '只作用于当前这一个区块；整页的遮罩/模糊/不透明度在「通用 → 页面与文字」里。'
      : '适配 / 过渡只作用于这一块；整页的遮罩/模糊/不透明度在「通用 → 页面与文字」里。'
    card.innerHTML = `
      <div class="wp-head"><h3>适配与过渡</h3></div>
      <div class="wp-row"><label>适配</label><select class="wp-input" data-k="fit" style="flex:0 0 130px"></select>${isVideo ? '' : '<label>过渡</label><select class="wp-input" data-k="transition" style="flex:0 0 130px"></select>'}</div>
      ${isVideo ? '' : '<div class="wp-row"><label>过渡时长</label><input class="wp-range" data-k="transMs" type="range" min="300" max="3000" step="50"><input class="wp-input wp-num" data-k="transMsNum" type="number" min="300" max="4000" step="50"><span class="wp-hint" style="margin:0">毫秒（越短越突兀，建议 800–1600）</span></div>'}
      <p class="wp-hint">${fitHint}${scopeHint}</p>
    `
    const curMs = Number(scope.read('transitionMs', cfg.transitionMs)) || DEFAULTS.transitionMs
    const fit = card.querySelector('[data-k="fit"]')
    // 视频没有"平铺"；视频格（多分区）再砍掉 完整显示/原尺寸——那两项一定露原生底色
    for (const [v, t] of FITS) {
      if (isVideo && v === 'tile') continue
      if (videoZone && (v === 'contain' || v === 'auto')) continue
      fit.appendChild(new Option(t, v))
    }
    const curFit = scope.read('fit', cfg.fit)
    const fitSafe = isVideo && (curFit === 'tile' || (videoZone && curFit !== 'cover' && curFit !== 'stretch')) ? 'cover' : curFit
    fit.value = fitSafe
    fit.addEventListener('change', () => scope.write('fit', fit.value))

    // 视频页没有过渡：换片是硬切（选择器都不生成，下面整段都要判空）
    const tr = card.querySelector('[data-k="transition"]')
    if (tr) {
      for (const [v, t] of TRANSITIONS) tr.appendChild(new Option(t, v))
      tr.value = scope.read('transition', cfg.transition)
      tr.addEventListener('change', () => scope.write('transition', tr.value))
    }

    // 过渡时长：滑杆到 3000，数字框可手填到 4000；下限 300ms（太短会"一跳"，反而难受）
    const transRange = card.querySelector('[data-k="transMs"]')
    const transNum = card.querySelector('[data-k="transMsNum"]')
    if (transRange && transNum) {
      const pushTrans = (value, from) => {
        let v = Math.floor(Number(value))
        if (!Number.isFinite(v)) v = DEFAULTS.transitionMs
        v = Math.min(4000, Math.max(300, v))
        scope.write('transitionMs', v)
        if (from !== transRange) transRange.value = String(Math.min(3000, v))
        if (from !== transNum) transNum.value = String(v)
      }
      transRange.value = String(Math.min(3000, curMs))
      transNum.value = String(curMs)
      transRange.addEventListener('input', () => pushTrans(transRange.value, transRange))
      transNum.addEventListener('input', () => pushTrans(transNum.value, transNum))
    }

    return card
  }

  return { sectionEffects }
}





