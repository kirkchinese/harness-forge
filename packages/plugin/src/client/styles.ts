/**
 * The page's stylesheet, rendered once by the page so unmounting removes it. Classes carry the `hf-` prefix. Colours
 * and radii are DSH theme tokens, renamed once at `.hf-root`: a fill is `interactive-bg-hover`, because the layer
 * colours (`bg-layer-1`, `-2`) are plain white in the light theme and draw nothing on a white page. The frame has the
 * measures of DSH 0.4's Plugins page; below 720px of its own width (not the window's) the list and what it opens
 * take turns. The pages' own pieces (cards, chips, fields, the import line) come last.
 * @module @kirkchinese/harness-forge/client
 */
export const CSS = `
.hf-root { --hf-fill: var(--dsw-alias-interactive-bg-hover); --hf-line: var(--dsw-alias-border-l3); --hf-edge: var(--dsw-alias-border-l2); --hf-1: var(--dsw-alias-label-primary); --hf-2: var(--dsw-alias-label-secondary); --hf-3: var(--dsw-alias-label-tertiary); --hf-ok: var(--dsw-alias-state-success-primary); --hf-warn: var(--dsw-alias-state-warn-primary); --hf-bad: var(--dsw-alias-state-error-primary); --hf-info: var(--dsw-alias-state-business-primary); --hf-radius: var(--dsw-radius-md, 8px); --hf-mono: var(--dsw-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  position: relative; container: hf / inline-size; display: flex; flex-direction: column; height: 100%; box-sizing: border-box; color: var(--hf-1); font-size: 13px; line-height: 20px; }
.hf-root *, .hf-root *::before { box-sizing: border-box; }
.hf-root button, .hf-root input, .hf-root select, .hf-root textarea { font: inherit; color: inherit; }
.hf-root a { color: var(--dsw-alias-link, var(--hf-info)); text-decoration: none; }
.hf-root a:hover { text-decoration: underline; }
.hf-root :focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--hf-info)); outline-offset: 1px; }
.hf-icon { flex: none; }

/* Frame: a bar, a list and what the list opens (DSH 0.4's Plugins page). */
.hf-bar { flex: none; display: flex; align-items: center; gap: 8px; min-height: 49px; padding: 0 16px; border-bottom: 0.5px solid var(--hf-edge); }
[data-platform='darwin'] .hf-bar { padding-top: var(--dsh-frame-top-clearance, 0px); }
.hf-bar h1 { margin: 0; font-size: 16px; line-height: 24px; font-weight: 500; white-space: nowrap; }
.hf-bar-end { margin-left: auto; display: flex; align-items: center; gap: 8px; }
.hf-body { flex: 1; min-height: 0; display: flex; }
.hf-side { flex: none; width: 252px; min-height: 0; display: flex; flex-direction: column; border-right: 0.5px solid var(--hf-edge); }
.hf-side-top { padding: 12px 12px 4px; }
.hf-side-scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 4px 8px 12px; }
.hf-side-foot { padding: 6px 8px 10px; border-top: 0.5px solid var(--hf-line); }
.hf-group { margin: 14px 8px 4px; display: flex; align-items: center; gap: 6px; font-size: 12px; line-height: 18px; color: var(--hf-3); }
.hf-group .hf-count { margin-left: auto; }
.hf-nav-row { width: 100%; display: flex; align-items: center; gap: 9px; min-height: 32px; padding: 4px 8px; border: 0; border-radius: var(--hf-radius); background: transparent; text-align: left; cursor: pointer; }
.hf-nav-row .hf-icon { color: var(--hf-2); }
.hf-nav-row[aria-current='page'] { background: var(--hf-fill); font-weight: 500; }
.hf-nav-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hf-nav-sub { display: block; font-size: 11.5px; line-height: 16px; color: var(--hf-3); font-weight: 400; overflow: hidden; text-overflow: ellipsis; }
.hf-nav-row[data-dim='true'] .hf-nav-name { color: var(--hf-2); }
.hf-main { flex: 1; min-width: 0; overflow-y: auto; outline: none; }
.hf-content { max-width: 840px; margin: 0 auto; padding: 28px 32px 72px; }
.hf-content > h2:first-child, .hf-view-title { margin: 0; font-size: 20px; line-height: 28px; font-weight: 500; overflow-wrap: anywhere; }
.hf-view-title:focus { outline: none; }
.hf-view-lead { margin: 6px 0 20px; color: var(--hf-2); }
.hf-section-line { display: flex; align-items: center; gap: 8px; margin: 28px 0 8px; font-size: 13px; font-weight: 500; }
.hf-section-line .hf-icon { color: var(--hf-3); }
.hf-section-line > :last-child:not(:first-child):not(.hf-count) { margin-left: auto; }
@container hf (max-width: 720px) {
  .hf-side { width: 100%; border-right: 0; }
  .hf-root[data-pane='detail'] .hf-side, .hf-root[data-pane='list'] .hf-main { display: none; }
  .hf-content { padding: 16px 16px 56px; }
  .hf-bar { padding-left: 52px; }
}
@container hf (min-width: 720.02px) { .hf-only-narrow { display: none; } }

/* Controls */
.hf-button { flex: none; display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 30px; padding: 0 12px; border: 0.5px solid var(--hf-edge); border-radius: var(--hf-radius); background: var(--dsw-alias-bg-base); font-size: 13px; line-height: 20px; white-space: nowrap; cursor: pointer; text-decoration: none; }
.hf-button:disabled { opacity: 0.5; cursor: default; }
.hf-button[aria-busy='true'] { opacity: 0.8; }
.hf-button[data-variant='primary'] { border-color: transparent; background: var(--dsw-alias-button-primary-fill); color: var(--dsw-alias-label-primary-foreground); }
.hf-button[data-variant='ghost'] { border-color: transparent; background: transparent; color: var(--hf-2); }
.hf-button[data-variant='danger'] { color: var(--hf-bad); }
.hf-icon-button { width: 28px; height: 28px; padding: 0; }
.hf-spinner { width: 13px; height: 13px; border: 1.5px solid currentColor; border-right-color: transparent; border-radius: 50%; animation: hf-spin 0.8s linear infinite; }
@keyframes hf-spin { to { transform: rotate(1turn); } }
.hf-switch { flex: none; position: relative; width: 32px; height: 18px; border: 0; border-radius: 9px; padding: 0; background: color-mix(in srgb, var(--hf-1) 22%, transparent); cursor: pointer; transition: background 120ms; }
.hf-switch[aria-checked='true'] { background: var(--hf-info); }
.hf-switch::after { content: ''; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: #fff; transition: transform 120ms; }
.hf-switch[aria-checked='true']::after { transform: translateX(14px); }
.hf-switch:disabled { opacity: 0.5; cursor: default; }
.hf-search { position: relative; display: flex; align-items: center; }
.hf-search .hf-icon { position: absolute; left: 9px; color: var(--hf-3); pointer-events: none; }
.hf-search input { width: 100%; height: 32px; padding: 0 10px 0 31px; border: 0.5px solid var(--hf-edge); border-radius: var(--hf-radius); background: var(--dsw-alias-bg-base); font-size: 13px; }
.hf-search input::-webkit-search-cancel-button { appearance: none; }
.hf-segmented { display: inline-flex; gap: 2px; padding: 2px; border-radius: var(--hf-radius); background: var(--hf-fill); }
.hf-segmented button { height: 28px; padding: 0 12px; border: 0; border-radius: calc(var(--hf-radius) - 2px); background: transparent; color: var(--hf-2); cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
.hf-segmented button[aria-selected='true'] { background: var(--dsw-alias-bg-base); color: var(--hf-1); font-weight: 500; box-shadow: 0 0 0 0.5px var(--hf-edge); }
.hf-count { min-width: 18px; padding: 0 5px; border-radius: 9px; font-size: 11px; line-height: 18px; font-weight: 400; text-align: center; background: var(--hf-fill); color: var(--hf-2); }
.hf-badge { flex: none; display: inline-block; padding: 0 7px; border-radius: 5px; font-size: 11.5px; line-height: 19px; font-weight: 400; background: var(--hf-fill); color: var(--hf-2); white-space: nowrap; }
.hf-badge[data-tone='ok'] { background: color-mix(in srgb, var(--hf-ok) 14%, transparent); color: color-mix(in srgb, var(--hf-ok) 72%, var(--hf-1)); }
.hf-badge[data-tone='warn'] { background: color-mix(in srgb, var(--hf-warn) 16%, transparent); color: color-mix(in srgb, var(--hf-warn) 66%, var(--hf-1)); }
.hf-badge[data-tone='bad'] { background: color-mix(in srgb, var(--hf-bad) 13%, transparent); color: var(--hf-bad); }
.hf-badge[data-tone='info'] { background: color-mix(in srgb, var(--hf-info) 13%, transparent); color: color-mix(in srgb, var(--hf-info) 80%, var(--hf-1)); }
.hf-status-dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--hf-3); }
.hf-status-dot[data-tone='ok'] { background: var(--hf-ok); } .hf-status-dot[data-tone='warn'] { background: var(--hf-warn); } .hf-status-dot[data-tone='bad'] { background: var(--hf-bad); } .hf-status-dot[data-tone='info'] { background: var(--hf-info); }
.hf-tile { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; border-radius: 6px; font-size: 10px; line-height: 1; font-weight: 600; background: var(--hf-fill); color: var(--hf-2); }
.hf-tile[data-size='large'] { width: 44px; height: 44px; border-radius: 12px; font-size: 17px; }
.hf-tile[data-source='claude-code'] { background: color-mix(in srgb, #d97757 20%, transparent); color: color-mix(in srgb, #d97757 78%, var(--hf-1)); }
.hf-tile[data-source='codex'] { background: color-mix(in srgb, var(--hf-1) 12%, transparent); color: var(--hf-1); }
.hf-tile[data-source='opencode'] { background: color-mix(in srgb, #8b7cf6 20%, transparent); color: color-mix(in srgb, #8b7cf6 80%, var(--hf-1)); }
.hf-tile[data-source='gemini-cli'] { background: color-mix(in srgb, #4c8df6 18%, transparent); color: color-mix(in srgb, #4c8df6 85%, var(--hf-1)); }

/* Notices */
.hf-callout { display: flex; align-items: flex-start; gap: 10px; padding: 11px 12px; border-radius: 10px; background: var(--hf-fill); margin-top: 10px; }
.hf-callout > .hf-icon { margin-top: 2px; color: var(--hf-2); }
.hf-callout[data-tone='ok'] > .hf-icon { color: var(--hf-ok); }
.hf-callout[data-tone='warn'] { background: color-mix(in srgb, var(--hf-warn) 11%, transparent); } .hf-callout[data-tone='warn'] > .hf-icon { color: var(--hf-warn); }
.hf-callout[data-tone='bad'] { background: color-mix(in srgb, var(--hf-bad) 9%, transparent); } .hf-callout[data-tone='bad'] > .hf-icon { color: var(--hf-bad); }
.hf-callout[data-tone='info'] { background: color-mix(in srgb, var(--hf-info) 9%, transparent); } .hf-callout[data-tone='info'] > .hf-icon { color: var(--hf-info); }
.hf-callout-text { flex: 1; min-width: 0; overflow-wrap: anywhere; color: var(--hf-2); }
.hf-callout-title { color: var(--hf-1); font-weight: 500; }
.hf-callout .hf-actions { align-self: center; }
.hf-callout > .hf-icon-button { margin: -4px -4px -4px 0; }
.hf-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.hf-blank { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 56px 20px; text-align: center; }
.hf-blank-icon { display: inline-flex; padding: 12px; margin-bottom: 6px; border-radius: 14px; background: var(--hf-fill); color: var(--hf-2); }
.hf-blank-title { font-size: 15px; line-height: 22px; font-weight: 500; }
.hf-blank-text { max-width: 440px; color: var(--hf-2); }
.hf-blank .hf-actions { justify-content: center; margin-top: 12px; }
.hf-progress { height: 4px; border-radius: 2px; overflow: hidden; background: var(--hf-fill); }
.hf-progress > span { display: block; height: 100%; border-radius: 2px; background: var(--hf-info); transition: width 240ms; }
/* An installation from npm: the bar moves without claiming how far it is. */
.hf-progress[data-indeterminate] > span { width: 30%; animation: hf-slide 1.6s ease-in-out infinite; }
@keyframes hf-slide { from { transform: translateX(-100%); } to { transform: translateX(333%); } }
@media (prefers-reduced-motion: reduce) { .hf-progress[data-indeterminate] > span { width: 100%; animation: none; opacity: 0.5; } }
.hf-working { margin: 12px 0 4px; }
.hf-working-line { display: flex; justify-content: space-between; gap: 12px; margin-bottom: 8px; }
.hf-working-line > .hf-faint { flex: none; white-space: nowrap; }
.hf-working-hint { margin: 8px 0 0; }
.hf-skeleton { display: flex; flex-direction: column; gap: 14px; padding: 12px 8px; }
.hf-skeleton span { height: 12px; border-radius: 6px; background: var(--hf-fill); animation: hf-pulse 1.4s ease-in-out infinite; }
@keyframes hf-pulse { 50% { opacity: 0.45; } }
.hf-toasts { position: absolute; left: 16px; right: 18px; bottom: 18px; z-index: 30; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; pointer-events: none; }
.hf-toast { display: flex; align-items: center; gap: 9px; max-width: min(480px, 100%); padding: 8px 8px 8px 13px; border-radius: 10px; border: 0.5px solid var(--hf-edge); background: var(--dsw-alias-bg-layer-1, var(--dsw-alias-bg-base)); box-shadow: 0 8px 28px rgba(0, 0, 0, 0.16); pointer-events: auto; animation: hf-rise 160ms ease-out; }
.hf-toast > span { overflow-wrap: anywhere; white-space: pre-line; } .hf-toast[data-tone='ok'] > .hf-icon { color: var(--hf-ok); } .hf-toast[data-tone='bad'] > .hf-icon { color: var(--hf-bad); } .hf-toast[data-tone='warn'] > .hf-icon { color: var(--hf-warn); }
@keyframes hf-rise { from { opacity: 0; transform: translateY(6px); } }

/* Menus and dialogs */
.hf-menu-box { position: relative; display: inline-flex; }
.hf-menu-list { position: absolute; top: calc(100% + 6px); right: 0; z-index: 20; min-width: 190px; padding: 4px; border-radius: 10px; border: 0.5px solid var(--hf-edge); background: var(--dsw-alias-bg-layer-1, var(--dsw-alias-bg-base)); box-shadow: 0 8px 28px rgba(0, 0, 0, 0.14); }
.hf-root .hf-menu-row { display: flex; align-items: center; gap: 9px; width: 100%; padding: 6px 9px; border: 0; border-radius: 7px; background: transparent; color: var(--hf-1); text-align: left; text-decoration: none; cursor: pointer; }
.hf-menu-row .hf-icon { color: var(--hf-2); }
.hf-root .hf-menu-row[data-danger='true'], .hf-menu-row[data-danger='true'] .hf-icon { color: var(--hf-bad); }
.hf-menu-row[aria-disabled='true'] { opacity: 0.5; cursor: default; }
.hf-backdrop { position: absolute; inset: 0; z-index: 25; display: flex; align-items: center; justify-content: center; padding: 24px; background: rgba(0, 0, 0, 0.32); animation: hf-fade 120ms; }
@keyframes hf-fade { from { opacity: 0; } }
.hf-modal { display: flex; flex-direction: column; width: 100%; max-width: 480px; max-height: 100%; border-radius: 16px; background: var(--dsw-alias-bg-layer-1, var(--dsw-alias-bg-base)); border: 0.5px solid var(--hf-edge); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.26); outline: none; }
.hf-modal[data-wide='true'] { max-width: 640px; }
.hf-modal-head { display: flex; align-items: flex-start; gap: 12px; padding: 18px 14px 4px 22px; } .hf-modal-head h2 { flex: 1; margin: 0; font-size: 16px; line-height: 26px; font-weight: 500; overflow-wrap: anywhere; }
.hf-modal-body { flex: 1; min-height: 0; overflow-y: auto; padding: 4px 22px 16px; color: var(--hf-2); }
.hf-modal-foot { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; padding: 12px 22px 18px; }

/* Cards, rows and parts */
.hf-panel { border: 0.5px solid var(--hf-edge); border-radius: 12px; overflow: hidden; }
.hf-panel > * + * { border-top: 0.5px solid var(--hf-line); }
.hf-line { display: flex; align-items: center; gap: 12px; min-height: 48px; padding: 10px 14px; }
.hf-line-button { width: 100%; border: 0; background: transparent; text-align: left; cursor: pointer; } .hf-line-button > .hf-icon { color: var(--hf-2); } .hf-line-button span { display: block; }
.hf-panel > * + .hf-line-button { border-top: 0.5px solid var(--hf-line); }
.hf-line-main { flex: 1; min-width: 0; }
.hf-line-title { display: flex; align-items: center; gap: 8px; min-width: 0; font-weight: 500; overflow-wrap: anywhere; }
.hf-line-text { color: var(--hf-2); font-size: 12.5px; line-height: 18px; overflow-wrap: anywhere; }
.hf-clamp { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.hf-faint { color: var(--hf-3); font-size: 12px; line-height: 18px; }
.hf-mono { font-family: var(--hf-mono); font-size: 12px; overflow-wrap: anywhere; }
.hf-part-line { display: flex; align-items: flex-start; gap: 12px; padding: 10px 14px; }
.hf-part-line > .hf-icon { margin-top: 2px; color: var(--hf-3); }
.hf-part-line[data-off='true'] .hf-line-main { opacity: 0.55; }
.hf-part-line .hf-switch { margin-top: 1px; }
.hf-use { padding: 0 6px; border-radius: 5px; background: var(--hf-fill); font-family: var(--hf-mono); font-size: 11.5px; line-height: 19px; font-weight: 400; color: var(--hf-2); }
.hf-item-hero { display: flex; align-items: flex-start; gap: 14px; }
.hf-item-hero > div:nth-child(2) { flex: 1; min-width: 0; }
.hf-meta { display: flex; flex-wrap: wrap; gap: 4px 12px; margin-top: 4px; color: var(--hf-3); font-size: 12.5px; }
.hf-lede { margin: 14px 0 0; color: var(--hf-2); overflow-wrap: anywhere; white-space: pre-line; }
.hf-bar-chart { display: flex; gap: 2px; height: 6px; margin: 10px 0 6px; border-radius: 3px; overflow: hidden; background: var(--hf-fill); } .hf-bar-chart > span { display: block; height: 100%; }
.hf-check { display: flex; align-items: center; gap: 8px; cursor: pointer; }
.hf-pairs { display: grid; grid-template-columns: minmax(150px, 220px) 1fr; margin: 0; } .hf-pairs dt, .hf-pairs dd { margin: 0; padding: 8px 14px; border-top: 0.5px solid var(--hf-line); overflow-wrap: anywhere; } .hf-pairs dt { color: var(--hf-2); } .hf-pairs > dt:first-child, .hf-pairs > dt:first-child + dd, .hf-pairs > .hf-pair:first-child > * { border-top: 0; }
.hf-pair { display: contents; }
@container hf (max-width: 720px) { .hf-pairs { grid-template-columns: 1fr; } .hf-pairs dd { border-top: 0; padding-top: 0; } .hf-item-hero { flex-wrap: wrap; } .hf-line, .hf-part-line { flex-wrap: wrap; } .hf-line > .hf-actions, .hf-part-line > .hf-actions { margin-left: auto; } }
@media (hover: hover) {
  .hf-nav-row:hover:not([aria-current='page']) { background: color-mix(in srgb, var(--hf-fill) 60%, transparent); }
  .hf-button:hover:not(:disabled) { background: var(--hf-fill); }
  .hf-button[data-variant='primary']:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-button-primary-fill)); }
  .hf-button[data-variant='danger']:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-danger, var(--hf-fill)); }
  .hf-segmented button:hover:not([aria-selected='true']) { color: var(--hf-1); }
  .hf-line-button:hover { background: var(--hf-fill); }
  .hf-menu-row:hover, .hf-menu-row:focus-visible { background: var(--hf-fill); outline: none; }
  a.hf-button:hover { text-decoration: none; }
}
@media (pointer: coarse) { .hf-root input, .hf-root select, .hf-root textarea { font-size: 16px; } .hf-nav-row { min-height: 40px; } }
@media (prefers-reduced-motion: reduce) { .hf-root *, .hf-root *::before, .hf-root *::after { animation-duration: 0.01ms !important; transition-duration: 0.01ms !important; } }

/* Pages: Get plugins, Import sessions, Settings, Diagnostics, Gaps */
.hf-reason { margin-top: 2px; color: var(--hf-2); font-size: 12.5px; line-height: 18px; overflow-wrap: anywhere; }
.hf-code { font-family: var(--hf-mono); font-size: 12px; color: var(--hf-3); overflow-wrap: anywhere; }
.hf-line-title { flex-wrap: wrap; row-gap: 2px; }
.hf-ellipsis { display: block; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hf-under { margin: 6px 2px 0; }
.hf-section-lead { margin: -4px 0 10px; }
.hf-more { display: flex; justify-content: center; margin-top: 12px; }
.hf-toolbar { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin: 16px 0 4px; }
.hf-toolbar > .hf-search { flex: 1 1 240px; max-width: 420px; }
.hf-root .hf-input { width: 100%; min-width: 0; height: 32px; padding: 0 10px; border: 0.5px solid var(--hf-edge); border-radius: var(--hf-radius); background: var(--dsw-alias-bg-base); font-size: 13px; }
.hf-root textarea.hf-input { height: auto; padding: 7px 10px; line-height: 20px; resize: vertical; }
.hf-line > .hf-input { flex: 1 1 200px; }
.hf-field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 14px; }
.hf-field-label { display: flex; align-items: baseline; gap: 8px; color: var(--hf-1); font-weight: 500; }
.hf-field-hint { color: var(--hf-2); font-size: 12.5px; line-height: 18px; }
.hf-field-row { display: flex; gap: 8px; }
.hf-source-field { display: flex; gap: 8px; }
.hf-source-field > .hf-search { flex: 1; min-width: 0; }
.hf-crumbs { display: flex; align-items: center; gap: 4px; margin: -8px 0 16px; color: var(--hf-3); font-size: 12.5px; min-width: 0; }
.hf-crumbs > button { display: inline-flex; align-items: center; gap: 4px; height: 26px; padding: 0 8px 0 4px; border: 0; border-radius: 6px; background: transparent; color: var(--hf-2); cursor: pointer; }
.hf-crumbs > [aria-current] { color: var(--hf-1); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hf-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 8px; }
.hf-card { position: relative; display: flex; align-items: center; min-width: 0; border: 0.5px solid var(--hf-edge); border-radius: 12px; }
.hf-card-main { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; padding: 12px; border: 0; border-radius: 12px; background: transparent; text-align: left; cursor: pointer; }
.hf-card-main > .hf-line-main, .hf-card-main > .hf-line-main span { display: block; }
.hf-card-main > .hf-icon { color: var(--hf-3); }
.hf-card > .hf-icon-button { margin-right: 6px; }
.hf-chips { display: flex; flex-wrap: wrap; gap: 6px; margin: 10px 0 14px; }
.hf-chip { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 6px 0 11px; border: 0.5px solid var(--hf-edge); border-radius: 14px; background: transparent; color: var(--hf-2); font-size: 12.5px; cursor: pointer; }
.hf-chip[aria-pressed='true'] { border-color: transparent; background: var(--dsw-alias-button-primary-fill); color: var(--dsw-alias-label-primary-foreground); }
.hf-chip[aria-pressed='true'] .hf-count { background: color-mix(in srgb, var(--dsw-alias-label-primary-foreground) 22%, transparent); color: inherit; }
.hf-runs { color: color-mix(in srgb, var(--hf-warn) 60%, var(--hf-1)); font-weight: 500; }
.hf-callout-text > div + div { margin-top: 4px; }
.hf-brief { margin: 0; padding: 12px 14px; border-radius: 10px; background: var(--hf-fill); color: var(--hf-1); font-family: var(--hf-mono); font-size: 12px; line-height: 18px; white-space: pre-wrap; overflow-wrap: anywhere; }
.hf-details { margin-top: 20px; } .hf-details > summary { cursor: pointer; color: var(--hf-2); padding: 4px 0; } .hf-details > .hf-brief { margin-top: 8px; max-height: 420px; overflow: auto; }
.hf-files { margin-top: 6px; display: flex; flex-direction: column; gap: 1px; }
.hf-quiet { display: flex; align-items: center; gap: 10px; margin: -6px 0 16px; padding: 4px 4px 4px 12px; border-radius: 10px; background: var(--hf-fill); color: var(--hf-2); font-size: 12.5px; }
.hf-quiet > .hf-icon { color: var(--hf-info); }
.hf-quiet-text { flex: 1; min-width: 0; }
.hf-choose { flex: none; width: 16px; height: 16px; margin: 0; display: inline-flex; align-items: center; justify-content: center; color: var(--hf-ok); }
.hf-session[data-imported='true'] .hf-line-title { color: var(--hf-2); }
.hf-session time { font-variant-numeric: tabular-nums; }
.hf-batch { margin-top: 12px; }
.hf-batch .hf-progress { margin-top: 8px; }
.hf-link-button { border: 0; padding: 0; background: transparent; font-weight: 500; cursor: pointer; text-align: left; }
.hf-root a.hf-button { color: var(--hf-1); }
@media (hover: hover) {
  .hf-card:hover { background: var(--hf-fill); }
  .hf-chip:hover:not([aria-pressed='true']) { color: var(--hf-1); background: var(--hf-fill); }
  .hf-crumbs > button:hover { color: var(--hf-1); background: var(--hf-fill); }
  .hf-link-button:hover { text-decoration: underline; }
}
/* Capabilities, copies and merges */
.hf-cap + .hf-cap { border-top: 0.5px solid var(--hf-line); }
.hf-cap-details { margin: 0 14px 12px 42px; border: 0.5px solid var(--hf-line); border-radius: 10px; font-size: 12.5px; }
.hf-cap-details dt { color: var(--hf-3); }
.hf-cap-line { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 10px; margin-top: 4px; }
.hf-cap-line > .hf-reason { margin-top: 0; }
.hf-services { margin-top: 6px; border: 0.5px solid var(--hf-line); border-radius: 10px; }
.hf-services > * + * { border-top: 0.5px solid var(--hf-line); }
.hf-services .hf-line { min-height: 0; padding: 8px 10px; }
.hf-url { display: flex; align-items: center; gap: 4px; min-width: 0; color: var(--hf-2); }
.hf-url > .hf-mono { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hf-anyway { display: flex; align-items: center; gap: 10px; margin-top: 6px; font-size: 12.5px; }
.hf-warn-text { color: color-mix(in srgb, var(--hf-warn) 66%, var(--hf-1)); }
.hf-with-copies { display: inline-flex; align-items: center; }
.hf-copies { display: inline-flex; gap: 3px; margin-left: 6px; }
.hf-copies .hf-tile { width: 18px; height: 18px; font-size: 9px; border-radius: 5px; }
.hf-also { margin-top: 2px; }
.hf-alike { margin: 10px 0 0; }
.hf-cap-hint { margin: 10px 0 4px; }
.hf-sub-line { display: flex; align-items: center; gap: 8px; margin: 16px 0 6px; color: var(--hf-2); font-size: 12.5px; font-weight: 500; }
.hf-group-block + .hf-group-block { margin-top: 4px; }
.hf-link-inline { font-weight: 400; color: var(--dsw-alias-link, var(--hf-info)); }
.hf-modal-p { margin: 0 0 8px; }
.hf-modal .hf-callout { margin-top: 8px; }
/* Below 520px a row's actions go under its text, across the row, so they never squeeze it. */
@container hf (max-width: 520px) {
  .hf-line, .hf-part-line, .hf-callout { flex-wrap: wrap; }
  .hf-line > .hf-actions, .hf-part-line > .hf-actions, .hf-callout > .hf-actions { flex: 1 0 100%; margin-left: 0; justify-content: flex-start; }
  .hf-line > .hf-icon ~ .hf-actions, .hf-part-line > .hf-icon ~ .hf-actions { margin-left: 28px; flex-basis: calc(100% - 28px); }
  .hf-line > .hf-tile ~ .hf-actions { margin-left: 32px; flex-basis: calc(100% - 32px); }
  .hf-callout > .hf-actions { margin-left: 26px; flex-basis: calc(100% - 26px); }
  /* A ghost button that starts the actions has no edge: its text lines up with the text above, not its padding. */
  .hf-line > .hf-actions > .hf-button[data-variant='ghost']:first-child:not(.hf-icon-button), .hf-part-line > .hf-actions > .hf-button[data-variant='ghost']:first-child:not(.hf-icon-button), .hf-callout > .hf-actions > .hf-button[data-variant='ghost']:first-child:not(.hf-icon-button) { margin-left: -12px; }
  .hf-cap-details { margin-left: 14px; }
  .hf-section-line { flex-wrap: wrap; }
}
@container hf (max-width: 520px) { .hf-bar-label { display: none; } .hf-bar-end .hf-button { width: 30px; padding: 0; } .hf-source-field { flex-wrap: wrap; } .hf-source-field > .hf-search { flex-basis: 100%; } .hf-source-field > .hf-button { flex: 1; } .hf-cards { grid-template-columns: 1fr; } .hf-chips { flex-wrap: nowrap; overflow-x: auto; margin-right: -16px; padding-right: 16px; scrollbar-width: none; } .hf-chip { flex: none; } }
`
