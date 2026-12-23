// 文字底色：只作用于 markdown 块里的段落/列表项（不碰用户气泡，也不碰代码块）。
// 依赖：getCfg() / textBgId
export function createTextBg(ctx) {
  const { getCfg, textBgId } = ctx

  // 助手回复的文字底色：只作用于 markdown 块里的段落/列表项（不碰用户气泡，也不碰代码块）
  // override 传进来时按它画（用于设置页的实时预览），不传就用配置里的值。
  function applyTextBg(override) {
    var old = document.getElementById(textBgId)
    var tb = override || (getCfg() && getCfg().textBg)
    if (!tb) {
      if (old && old.parentNode) old.parentNode.removeChild(old)
      return
    }
    // 文字颜色是独立开关：只要填了颜色就生效，不要求"文字底色"开关打开。
    // 底色开关只控制背景；两者都空才移除样式。
    var textHex = /^#[0-9a-f]{6}$/i.test(String(tb.textColor || '')) ? String(tb.textColor) : ''
    var bgOn = tb.enabled === true
    if (!bgOn && !textHex) {
      if (old && old.parentNode) old.parentNode.removeChild(old)
      return
    }
    var hex = String(tb.color).replace('#', '')
    var r = parseInt(hex.slice(0, 2), 16)
    var g = parseInt(hex.slice(2, 4), 16)
    var b = parseInt(hex.slice(4, 6), 16)
    var color = 'rgba(' + r + ',' + g + ',' + b + ',' + tb.alpha + ')'
    var textRule = textHex ? 'color:' + textHex + ' !important;' : ''
    var bgRule = bgOn
      ? 'background-color:' + color + ' !important;border-radius:6px;box-decoration-break:clone;width:fit-content;max-width:100%;padding:1px 6px;margin-left:-6px;margin-right:-6px;'
      : ''
    var style = old || document.createElement('style')
    style.id = textBgId
    style.textContent =
      '[class*="_markdown_"] p, [class*="_markdown_"] li{' + bgRule + textRule + '}' +
      // 表格、标题、引用里的段落也用同一套，但别把 pre 里的内容染色
      '[class*="_markdown_"] pre, [class*="_markdown_"] pre *{background-color:transparent !important}' +
      '[class*="_markdown_"] table p{background-color:transparent !important}'
    if (!old) (document.head || document.documentElement).appendChild(style)
  }
  return { applyTextBg }
}
