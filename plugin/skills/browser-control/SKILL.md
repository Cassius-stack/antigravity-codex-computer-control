---
name: browser-control
description: Control live Chrome, Brave, Edge, Arc, managed headless Chromium (iab), and Safari tabs in the background using the computer-use MCP server (browser_list, browser_open_tab, browser_tab_state, browser_tab_action, browser_annotate, browser_manage, js). Use for Chrome Side Panel ext-tab-<id> tabs, orderly green Antigravity workspace Tab Groups, non-blocking on-page visual coaching and annotations, Playwright-parity locators, console/network/storage debugging, file uploads/downloads, and clean session finalization.
---

# Browser Control (`computer-use` MCP)

Automate and visually coach inside user-open Chrome/Brave/Edge tabs via the Antigravity Browser Extension, raw CDP browsers, managed background Chromium (`iab`), and Safari without stealing user focus.

## Tool Selection & Subagent Rules

- **Prefer `computer-use` over `browser` subagent / `chrome-devtools`**:
  - Use `computer-use` for Side Panel **`ext-tab-<id>`** tabs, user-open Chrome/Brave/Edge sessions with logins/Tab Groups, on-page visual coaching (`browser_annotate`), Safari (`safari:w1:t1`), or coordinated desktop + browser workflows.
  - Antigravity's built-in `browser` subagent spins up an isolated headless profile; `chrome-devtools` targets a single raw `--remote-debugging-port` Chromium instance.
- **Subagents**: Subagents only receive `computer-use` MCP tools when created with `EnableMCPTools: true` in `define_subagent`.

## Tab Discovery, Orderly Green Workspace Groups & IDs (`Side Panel` vs `Desktop / agy CLI`)

- **Chrome Side Panel**: All 18 `computer-use` tools are directly available without reading `<tool>.json`. Pass the panel's **`ext-tab-<id>`** (e.g. `'ext-tab-42'`) directly to `browser_tab_state`, `browser_tab_action`, `browser_annotate`, `browser_manage`, and `cursor_control`.
- **Orderly Green `"Antigravity"` Workspace Group**: Opening the Side Panel anchors the active eligible tab into the window's single green **`"Antigravity"`** Tab Group (skipping pinned tabs, never hijacking custom user groups, and respecting manual user ungroups). All agent-opened tabs join that same green group by default; when the Side Panel closes with no remaining agent deliverable/handoff tabs, idle scratch tabs close and anchor user tabs ungroup cleanly so the group dissolves without closing any user tab.
- **Desktop & `agy` CLI**:
  - `browser_list`: Discover connected extension browsers, CDP browsers, `iab`, and Safari tabs (`'ext-tab-<id>'`, `'ext:chrome:<id>'`, `'tab-1'`, `'safari:w1:t1'`).
  - `browser_open_tab`: Open one (`url`) or multiple (`urls`) tabs concurrently in the background (`active: false` default). Targets `'default'` (prefers Extension -> CDP -> `iab`), `'chrome'`/`'brave'`/`'edge'`/`'arc'`, `'iab'`, or `'safari'`. Extension tabs are organized cleanly via `session_id`, `group_title` (default `'Antigravity'`), and `group_color` (default `'green'`).
  - `browser_manage` (`action: "claim_tab"`, `tab_id`): Attach to an existing user tab **in-place** without moving it out of its window.

## Reading State & Deep DOM/Shadow/Iframe Inspection

- `browser_tab_state`: Returns indexed interactive DOM/AX elements (`[1]`, `[2]`, ...) with smart diffing (`disable_diff: true` for full snapshot; `include_screenshot: true` for live CDP JPEG requiring zero macOS Screen Recording permission; `include_annotations: true` to preserve live `browser_annotate` drawings in the capture).
- Traversal descends recursively through **same-origin iframes**, cross-origin OOPIFs (`[f1:12]`), and **open `shadowRoot`** trees.

## Visual Coaching & On-Page Annotations (`browser_annotate`)

- Prefer **`browser_annotate`** over clicking for the user whenever they ask where something is, ask to be shown or guided through a page, or want an area/concept visually highlighted or annotated.
- **Primitives** (single call or batched via `items[]`): `spotlight` (soft emerald halo + optional `dim: true` feathered scrim + editorial callout), `arrow` (curved SVG Bezier arrow via `from` -> `to`), `box`, `circle`, `underline`, `freehand` (smooth `points` path in viewport or normalized `0..1` coordinates), `callout` (numbered/labeled pin), `tour` (multi-step walkthrough via `steps[]` with `advance_on_click` defaulting to `true`), and `clear` (by `id` or all).
- **Targeting, Ephemeral Lifecycle & Verification**: Accepts `element_index` (`[N]` or OOPIF `'f1:12'`), `selector` (CSS / `'text=...'` / `'role=...'`), `text`, `region` (`{ x, y, width, height }`), or `(x, y)` coordinates, with `color` (`"emerald" | "amber" | "terracotta" | "slate"`) and `dismiss_on` (`"auto" | "action" | "click_outside" | "manual"`, default `"auto"`). Host & SVG ink/scrim layers stay `pointer-events: none` (so users click spotlighted controls directly), while editorial note cards offer per-note `×` dismiss and 60fps drag-to-move with a live curved Editorial Ink Bezier tether. In `"auto"` mode, interactive targets & tours resolve/advance passively when clicked, typed, or submitted (never swallowing events), while passive explanatory notes dismiss cleanly on outside click. Notes deduplicate per target, avoid sibling controls/headers/popups, re-anchor live on scroll/resize, dismiss via `Esc` or `action: "clear"`, auto-hide from default screenshots, and appear automatically when `include_screenshot: true` is passed to `browser_annotate`.
- Also available inside **`batch_execute`** (`kind: "browser_annotate"`) and **`js` (`cua_repl`)** via `await tab.annotate(spec)` and `await tab.clearAnnotations(opts)`.

## Page Actions, Rich Paste & Playwright-Parity Locators

- **`browser_tab_action`** (supports `element_index`, `selector` with CSS / `'text=...'` / `'role=...'`, or viewport `(x, y)`):
  - **Input & Navigation**: `click`, `hover`, `move`, `set_value`, `type_text`, `press_key`, `paste`, `select_text`, `perform_secondary_action`, `scroll`, `drag`, `goto`, `back`, `forward`, `reload`, `close`, `wait_for`, `evaluate`.
  - **Markdown Paste (`format: "md"`)**: Converts Markdown (`#` headings, bold, italic, code, links, lists, blockquotes) into `text/html` + `text/plain` synthetic `ClipboardEvent` inside `contenteditable` editors without altering the OS clipboard.
  - **Files, Dialogs & Inspection**: `upload_files` (Tier-1 CDP `DOM.setFileInputFiles` + Tier-2 in-page `DataTransfer` fallback via `prefer_data_transfer: true`), `wait_for_download`, `list_downloads`, `get_dialog`, `handle_dialog`, `get_console_logs`, `get_network_requests`, `get_network_body`, `get_cookies`, `set_cookies`, `clear_cookies`, `get_storage`, `set_storage`.
- **Playwright-Parity Locators in `js` (`cua_repl`)**:
  - Calling `cua.getState()`, `cua.getTab()`, or `cua.getBrowser()` for the first time inside `js` emits **`[cua_repl API quickstart]`** inline.
  - `tab`, `locator()`, and `frameLocator()` expose `getByRole`, `getByText`, `getByLabel`, `getByPlaceholder`, `getByTestId`, `first()`, `last()`, `nth()`, `filter({ hasText })`, `selectOption()`, `check()`, `uncheck()`, `domSnapshot()`, `annotate()`, and `clearAnnotations()`.
  - Also available inside `js`: `nodeRepl.cwd()`, `nodeRepl.withSuspendedTimeout(fn)`, and `cua.turnEnded()`.

## Safety Guards, Take Over & Session Cleanup

- **CAPTCHA / Anti-Bot Handoff**: Active CAPTCHA challenges block automated `click`/`type`/`fill`/`press_key` (`[HANDOFF REQUIRED: Anti-bot/CAPTCHA challenge detected ...]`).
- **Non-Destructive Take Control**: Active automated tabs show a pill-free emerald diffusive edge glow (`pointer-events: none`, zero in-page pills/buttons). In the Side Panel or extension Popup, clicking **Take control** detaches CDP without closing tabs; **Close agent tabs** closes only scratch tabs.
- **Upload & SSRF Protection**: `checkUploadPathSafety` blocks `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.config/gcloud`, `~/.gemini/config`, `/etc`, `/private/etc`, and browser `Login Data`/`Cookies`/`Safe Storage`. URL/redirect guards block `javascript:`, `view-source:file:`, `blob:file:`, `chrome://extensions|settings`, `brave://extensions|settings`, `169.254.169.254`, `fd00:ec2::254`, and `metadata.google.internal` (`localhost`/`127.0.0.1` remain allowed).
- **Finalize Cleanly (`browser_manage`)**:
  - Mark kept tabs with `action: "mark_tab"` (`status: "deliverable"` or `"handoff"`).
  - Run `action: "finalize_session"` before concluding multi-tab automation workflows to close unmarked `"scratch"` tabs and detach `chrome.debugger` so Chrome's debugging banner disappears (never call between interactive Side Panel Q&A turns on the user's active tab).
