// 壁纸设置页的样式（纯字符串，不依赖任何逻辑）。
// 拆出来只为让"改布局"和"改取数"互不打扰；类名一律 wp- 前缀。
export const WALLPAPER_STYLES = `
    <style>
      .wp-lead { margin: 0 0 12px; color: var(--sh-muted); font-size: 12.5px; line-height: 1.7; }
      .wp-stage { display: flex; gap: 12px; align-items: stretch; margin: 0 0 12px; }
      .wp-rail {
        flex: 0 0 48px; display: flex; flex-direction: column; gap: 6px;
        border-right: 1px solid var(--sh-line); padding-right: 10px;
      }
      .wp-rail-title { font-size: 11.5px; color: var(--sh-muted); margin: 2px 0 2px; letter-spacing: .04em; }
      .wp-rail-btn {
        font: inherit; font-size: 13px; cursor: pointer;
        border: 1px solid var(--sh-line); border-radius: 9px; background: #e2e3e5; color: var(--sh-text);
        writing-mode: vertical-rl; text-orientation: upright; letter-spacing: 3px;
        display: flex; align-items: center; justify-content: center; min-height: 96px; padding: 10px 4px;
      }
      .wp-rail-btn:hover { background: var(--sh-hover); }
      .wp-rail-btn:active { transform: translateY(1px); }
      .wp-rail-btn.on { background: var(--sh-panel); border-color: var(--sh-accent); color: var(--sh-accent); font-weight: 600; }
      .wp-stage-main { flex: 1 1 auto; min-width: 0; }
      .wp-tabs { display: flex; gap: 4px; align-items: flex-end; margin: 0 0 12px; border-bottom: 1px solid var(--sh-line); padding: 0 2px; }
      .wp-tab {
        flex: 1 1 0; min-width: 0; text-align: center;
        font: inherit; font-size: 13.5px; padding: 10px 26px; cursor: pointer; margin-bottom: -1px;
        border: 1px solid #d4d5d8; border-bottom: 0; border-radius: 10px 10px 0 0;
        background: #e2e3e5; color: #5b6068;
      }
      .wp-tab:hover { background: var(--sh-hover); color: var(--sh-text); }
      .wp-tab.on { background: var(--sh-panel); box-shadow: 0 -1px 0 rgba(0,0,0,.03) inset; border-color: var(--sh-line); color: var(--sh-text); font-weight: 600; }
      .wp-card { border: 1px solid var(--sh-line); border-radius: 12px; padding: 14px 16px; margin: 0 0 14px; background: var(--sh-panel); }
      .wp-card.builtin {
        background: color-mix(in srgb, var(--sh-accent) 7%, var(--sh-panel));
        border: 1px dashed color-mix(in srgb, var(--sh-accent) 45%, var(--sh-line));
      }
      .wp-card.drag {
        background: color-mix(in srgb, var(--sh-accent) 15%, var(--sh-panel));
        border: 1px dashed var(--sh-accent);
      }
      .wp-head { display: flex; align-items: center; gap: 10px; margin: 0 0 10px; }
      .wp-head h3 { margin: 0; font-size: 13px; font-weight: 600; color: var(--sh-text); white-space: nowrap; }
      .wp-count { font-size: 11.5px; color: var(--sh-muted); white-space: nowrap; }
      .wp-spacer { flex: 1 1 auto; }
      .wp-grid { display: flex; flex-wrap: wrap; gap: 8px; }
      .wp-tile {
        width: 96px; border: 1px solid var(--sh-line); border-radius: 9px; overflow: hidden;
        background: var(--sh-bg); cursor: pointer; position: relative; transition: border-color .14s ease, transform .14s ease;
      }
      .wp-tile:hover { border-color: var(--sh-line-strong); transform: translateY(-1px); }
      .wp-tile.on { border-color: var(--sh-accent); box-shadow: 0 0 0 1px var(--sh-accent) inset; }
      .wp-tile .thumb { height: 58px; background-size: cover; background-position: center; background-repeat: no-repeat; background-color: var(--sh-hover); }
      .wp-tile img.thumb { width: 100%; height: 58px; object-fit: cover; display: block; background-color: var(--sh-hover); }
      .wp-tile video.thumb { width: 100%; object-fit: cover; display: block; }
      .wp-tile.broken img.thumb { visibility: hidden; }
      .wp-tile.folder { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; color: var(--sh-muted); }
      .wp-tile.folder:hover { color: var(--sh-accent); }
      .wp-tile.folder .ico { color: #ffca3a; line-height: 0; }
      .wp-tile.folder .cap { font-size: 10.5px; }
      .wp-tile .name { padding: 4px 6px; font-size: 10.5px; color: var(--sh-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .wp-tile .badge {
        position: absolute; top: 4px; right: 4px; padding: 0 5px; border-radius: 999px;
        background: var(--sh-accent); color: #fff; font-size: 10px; line-height: 16px;
      }
      .wp-folder {
        display: flex; align-items: center; gap: 10px; padding: 7px 10px; border: 1px solid var(--sh-line);
        border-radius: 9px; margin: 0 0 8px; cursor: pointer; background: var(--sh-bg);
      }
      .wp-folder:hover { background: var(--sh-hover); }
      .wp-folder .p { flex: 1 1 auto; font-size: 12px; color: var(--sh-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .wp-folder .x, .wp-x {
        border: 0; background: transparent; color: var(--sh-muted); cursor: pointer;
        font-size: 14px; line-height: 1; padding: 2px 4px; border-radius: 5px;
      }
      .wp-folder .x:hover, .wp-x:hover { background: var(--sh-hover); color: #c0392b; }
      .wp-presets { display: flex; flex-wrap: wrap; gap: 6px; flex: 1 1 240px; align-items: center; }
      .wp-preset {
        position: relative; width: 26px; height: 26px; border-radius: 7px;
        border: 1px solid var(--sh-line); cursor: pointer;
      }
      .wp-preset:hover { border-color: var(--sh-accent); }
      .wp-preset .del {
        position: absolute; top: -6px; right: -6px; width: 15px; height: 15px; padding: 0;
        border-radius: 50%; background: var(--sh-panel); border: 1px solid var(--sh-line);
        color: var(--sh-muted); font-size: 10px; line-height: 13px; cursor: pointer; opacity: 0;
      }
      .wp-preset:hover .del { opacity: 1; }
      .wp-preset-add {
        height: 26px; padding: 0 10px; border-radius: 7px; border: 1px dashed var(--sh-line);
        background: transparent; color: var(--sh-muted); font: inherit; font-size: 11.5px; cursor: pointer;
      }
      .wp-preset-add:hover { color: var(--sh-text); border-color: var(--sh-line-strong); }
      .wp-sources { display: flex; flex-wrap: wrap; gap: 4px; margin: 0 0 10px; }
      .wp-src {
        position: relative; width: 88px; padding: 8px 4px 6px; border: 0; border-radius: 10px;
        background: transparent; display: flex; flex-direction: column; align-items: center; gap: 7px;
        cursor: pointer; transition: background .14s ease;
      }
      .wp-src:hover { background: var(--sh-hover); }
      .wp-src:active { transform: scale(.95); background: var(--sh-line); }
      .wp-src .ico { color: #ffca3a; line-height: 0; }
      .wp-src .ico svg { width: 40px; height: 40px; }
      .wp-src:hover .ico { color: #f5b800; }
      .wp-src .txt {
        max-width: 100%; font-size: 11px; line-height: 1.25; color: var(--sh-text); text-align: center;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .wp-src .x {
        position: absolute; top: -3px; right: -3px; width: 20px; height: 20px; padding: 0;
        border: 1px solid var(--sh-line); border-radius: 50%; background: var(--sh-panel); color: var(--sh-muted);
        font-size: 15px; line-height: 17px; text-align: center; cursor: pointer; opacity: .45;
        transition: opacity .12s ease, color .12s ease, border-color .12s ease;
      }
      .wp-src:hover .x { opacity: 1; }
      .wp-src .x:hover { color: #c0392b; border-color: #e0b4ae; }
      .wp-mini {
        font: inherit; font-size: 11px; line-height: 1.5; padding: 2px 8px; border-radius: 6px;
        border: 1px solid var(--sh-line); background: var(--sh-panel); color: var(--sh-muted); cursor: pointer;
      }
      .wp-mini:hover { color: var(--sh-text); background: var(--sh-hover); }
      .wp-empty { font-size: 12px; color: var(--sh-muted); padding: 8px 0; }
      .wp-row { display: flex; align-items: center; gap: 10px; margin: 8px 0; flex-wrap: wrap; }
      .wp-row > label { min-width: 92px; font-size: 12.5px; color: var(--sh-muted); }
      .wp-color {
        width: 46px; height: 30px; padding: 2px; border: 1px solid var(--sh-line);
        border-radius: 8px; background: var(--sh-panel); cursor: pointer;
      }
      .wp-color:disabled { opacity: .45; cursor: not-allowed; }
      .wp-color::-webkit-color-swatch-wrapper { padding: 0; }
      .wp-color::-webkit-color-swatch { border: 0; border-radius: 5px; }
      .wp-input {
        flex: 1 1 220px; min-width: 140px; padding: 6px 9px; font: inherit; font-size: 12.5px;
        color: var(--sh-text); background: var(--sh-bg); border: 1px solid var(--sh-line); border-radius: 8px;
      }
      .wp-input:focus { outline: none; border-color: var(--sh-accent); }
      .wp-input:disabled { opacity: .55; }
      .wp-num { flex: 0 0 104px; width: 104px; }
      .wp-btn {
        font: inherit; font-size: 12.5px; padding: 6px 14px; border-radius: 8px; cursor: pointer;
        border: 1px solid var(--sh-line); background: var(--sh-panel); color: var(--sh-text);
        transition: background .14s ease, border-color .14s ease, color .14s ease, transform .06s ease;
      }
      .wp-btn:hover { background: var(--sh-hover); }
      .wp-btn:active { transform: translateY(1px); background: var(--sh-line); }
      .wp-btn.primary { border-color: var(--sh-accent); color: var(--sh-accent); background: color-mix(in srgb, var(--sh-accent) 8%, transparent); }
      .wp-btn.primary:hover { background: color-mix(in srgb, var(--sh-accent) 16%, transparent); }
      .wp-btn.primary:active { background: color-mix(in srgb, var(--sh-accent) 26%, transparent); transform: translateY(1px) scale(.99); }
      .wp-btn.primary.ok { background: var(--sh-accent); color: #fff; border-color: var(--sh-accent); }
      .wp-btn.danger { color: #c0392b; }
      .wp-btn.ghost { color: var(--sh-muted); border-style: dashed; margin-left: auto; }
      .wp-btn.ghost:hover { color: var(--sh-text); }
      .wp-btn[disabled] { opacity: .5; cursor: default; }
      .wp-range { flex: 1 1 200px; }
      .wp-hint { margin: 8px 0 0; font-size: 11.5px; line-height: 1.7; color: var(--sh-muted); }
      .wp-state { margin: 0; font-size: 12px; color: var(--sh-muted); }
      .wp-warn {
        margin: 0 0 12px; padding: 9px 12px; border-radius: 9px; font-size: 12px; line-height: 1.7;
        background: color-mix(in srgb, #f59e0b 12%, transparent); color: var(--sh-text);
      }
`

