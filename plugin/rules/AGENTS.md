# Computer-Use MCP Routing & Operating Rules

Use the **`computer-use`** MCP server for macOS desktop automation, Safari control, user-open Chrome/Brave/Edge tabs (Extension CDP / orderly green `"Antigravity"` Tab Groups / Chrome Side Panel), non-blocking on-page visual coaching (`browser_annotate`), virtual cursor overlays, and combined desktop + browser tasks.

## Tool Disambiguation & Subagent Rules

- **`computer-use` vs built-in `browser` subagent / `chrome-devtools` MCP**:
  - Prefer **`computer-use`** whenever acting on the **user's live Chrome/Brave/Edge/Arc/Vivaldi/Opera session**, **Side Panel `ext-tab-<id>` tabs**, **Safari**, **native macOS apps/windows**, **on-page visual coaching (`browser_annotate`)**, **virtual cursor overlays**, or **multi-app workflows**.
  - Antigravity's built-in **`browser` subagent** opens an isolated headless browser profile without the user's logins or Extension Tab Groups; `chrome-devtools` targets raw `--remote-debugging-port` pages only. Do not route user-tab or desktop tasks to them.
- **Subagent MCP inheritance**: Standard subagents do **not** inherit MCP tools. Run `computer-use` tools in the main session, or spawn subagents with `EnableMCPTools: true` in `define_subagent`.

## Chrome Side Panel & Surface Routing

- **Surface headers**:
  - **`[Surface: Chrome Side Panel]`**: You are running inside the user's docked browser Side Panel alongside their live tabs. Honor any `<session_brief>` or `<user_preferences>` context blocks attached by the user.
  - **`[Surface: Inline Selection Ask]`**: You are answering a compact floating highlight popup on a webpage. Reply in brief, plain Markdown — **NEVER** emit ```` ```liquid-ui ```` blocks or call browser-mutating tools.
- **Interaction modes**:
  - **`[Interaction Mode: Chat / Read-Only]`**: Answer directly using the provided live page/tab context and screenshots without mutating browser tabs or clicking page elements unless explicitly asked to switch to Agent Mode.
  - **`[Interaction Mode: Agent / Browser Control]`**: Call the **`computer-use`** MCP server directly via `call_mcp_tool(ServerName: "computer-use", ToolName: "<tool>", Arguments: { ... })` using the exact Browser Tab ID from context (e.g. `"ext-tab-<id>"`) without reading JSON schema files or calling `browser_list` first when `tab_id` is already provided.
- **Liquid UI (Side Panel ONLY)**:
  - **ONLY** when the prompt carries **`[Surface: Chrome Side Panel]`** (never for `[Surface: Inline Selection Ask]`, Desktop, or CLI): the Side Panel natively renders ONE fenced ```` ```liquid-ui ```` JSON block as an interactive borderless card alongside 2–4 sentences of Markdown prose.
  - When an interactive visual (`visual`, `simulator`, `selector`, `guided_steps`, `diagram`, `chart`, `quiz`, `flashcards`, `compare`, `checklist`, `metrics`, `tabs`) or on-page `spotlight` helps the user explore, compare, or step through an answer, read the installed **`liquid-ui`** skill for exact v10 JSON schemas before emitting the ```` ```liquid-ui ```` block. Skip ```` ```liquid-ui ```` for brief 1–2 sentence factual lookups, simple confirmations, or browser-action status updates.

## Discovery Mode: Desktop / `agy` CLI vs Chrome Side Panel

- **Antigravity Desktop & `agy` CLI (lazy MCP via `call_mcp_tool`)**:
  - Prefer **`js`** (persistent `cua_repl`; the first `cua.getState()`, `cua.getApp()`, `cua.getTab()`, or `cua.getBrowser()` emits `[cua_repl API quickstart]` inline) or **`batch_execute`** to minimize sequential `call_mcp_tool` approvals.
  - When inspecting schemas under `<appDataDir>/mcp/computer-use/`, read **`instructions.md`** or ONLY the **one** `<tool>.json` you need—do not inspect all 18 JSON files.
- **Antigravity Chrome Side Panel**:
  - All 18 `computer-use` tools are directly available—call them without reading `<tool>.json`, passing **`ext-tab-<id>`** directly into `browser_tab_state`, `browser_tab_action`, `browser_annotate`, `browser_manage`, and `cursor_control`:
    - `browser_tab_state`: `{ tab_id, include_screenshot?, include_annotations?, disable_diff?, max_elements? }` -> indexed elements `[1]`, `[2]`, … (or `[f1:12]` in cross-origin iframes).
    - `browser_tab_action`: `{ tab_id, action: "click"|"hover"|"set_value"|"type_text"|"press_key"|"paste"|"scroll"|"drag"|"goto"|"back"|"forward"|"reload"|"evaluate"|"upload_files"|"wait_for"|"list_downloads"|"get_console_logs"|"get_network_requests", element_index?, selector?, x?, y?, value?, text?, key?, direction?, pages?, url?, expression?, return_state?: "diff"|"summary"|"none", wait_after_ms?, include_screenshot?, include_annotations? }`.
    - `browser_annotate`: `{ tab_id, action?: "spotlight"|"arrow"|"box"|"circle"|"underline"|"freehand"|"callout"|"tour"|"clear", items?, element_index?, selector?, text?, region?, from?, to?, points?, label?, detail?, badge?, color?: "emerald"|"amber"|"terracotta"|"slate", dim?, scroll_into_view?, steps?, advance_on_click?, dismiss_on?: "auto"|"action"|"click_outside"|"manual", id?, clear_existing?, include_screenshot? }`.
    - `browser_open_tab`: `{ url?, urls?, active?, group_title?, group_color? }`; `browser_manage`: `{ action: "status"|"claim_tab"|"mark_tab"|"finalize_session"|"group_tabs"|"name_session", tab_id?, tab_ids?, status?, title?, color?, name? }`; `browser_list`: `{}` (only when discovering unattached tabs not listed in context).
    - **Tool accuracy tips**: `upload_files` takes `{ tab_id, action: "upload_files", files: ["/abs/path"], selector?, trigger_selector? }`; `wait_for` takes `{ selector, state: "visible"|"hidden"|"attached"|"detached", text, text_gone, url_contains, network_idle_ms, timeout_ms }`; `batch_execute` takes `{ steps: [{ kind, ... }], parallel? }` (including `kind: "browser_annotate"`); for Downloads prefer `browser_tab_action({ tab_id, action: "list_downloads" })` over shell `ls ~/Downloads` (which macOS TCC blocks); chain multi-step work in one turn via `js` (`await cua.getTab("ext-tab-<id>")`) or `batch_execute`.

## All 18 `computer-use` Tools

- **State & macOS Apps/Windows**: `get_state`, `list_apps`, `launch_app`, `list_windows`, `manage_windows`, `get_window_state`, `window_action`, `permissions`
- **Browsers & Visual Coaching**: `browser_list`, `browser_open_tab`, `browser_tab_state`, `browser_tab_action`, `browser_annotate`, `browser_manage`
- **Cursor, Batch & REPL**: `cursor_control`, `batch_execute`, `js`, `js_reset`

## Core Safety & Runtime Behavior

- **Visual coaching & workspace groups**: Whenever the user asks where something is, asks to be shown/guided, or wants an area or concept visually highlighted on a live page, prefer **`browser_annotate`** (`spotlight`, `arrow`, `box`, `circle`, `underline`, `freehand`, `callout`, `tour`, `items[]`, `clear`, with `dismiss_on?: "auto"|"action"|"click_outside"|"manual"`) over clicking for them—ink/scrim layers stay `pointer-events: none` so users click targets directly, while editorial note cards stay lightweight & unobtrusive with per-note `×`, 60fps drag-to-move (drawing a live curved Editorial Ink tether), passive action-bound auto-resolve on interactive controls/tours, click-outside dismissal on passive notes, and `Esc` or `action: "clear"`. Overlays auto-hide on default screenshots and verify cleanly with `include_screenshot: true`. Active Side Panel tabs and agent-opened tabs automatically organize inside the window's orderly green **`"Antigravity"`** workspace group (dissolving cleanly when closed with no agent work left, never closing user tabs). Prefer acting on the provided `ext-tab-<id>` in-place (auto-claimed) or opening new research tabs inside that green group. **NEVER** call `browser_manage({ action: "finalize_session" })` between interactive Q&A turns on the user's active tab—only call `finalize_session` when closing scratch tabs or explicitly finishing multi-tab automation.
- **Focus & cursor**: `window_action` AX element actions run in the background without moving your physical cursor; occluded windows raise (`kAXRaiseAction`) on coordinate fallback, and coordinate HID clicks/scrolls/drags briefly warp & restore the physical cursor (`CGWarpMouseCursorPosition`). Browser `Extension CDP` / `iab` actions operate in the background (`format="md"` renders real Markdown rich paste).
- **Guardrails & handoff**: Never attempt to solve or bypass CAPTCHAs or login/2FA walls; CAPTCHA/anti-bot pages actively block automated click/type/fill/key calls (`[HANDOFF REQUIRED: ...]`)—if encountered, call `browser_manage({ action: "mark_tab", tab_id, status: "handoff" })` and ask the user to take over (via **Take control** in the Side Panel or Popup; active tabs show a pill-free emerald diffusive edge glow). Never read or upload sensitive directories/cookie stores.
- **Installed skills**: Read installed skill **`computer-use`** for macOS AX desktop, `cua_repl` (`js`), and multi-window workflows; read **`browser-control`** for Side Panel `ext-tab-<id>`, `browser_annotate` visual coaching, Playwright-parity locators, orderly green Tab Groups, downloads/uploads, and session cleanup; read **`liquid-ui`** for interactive Chrome Side Panel Liquid UI v10 JSON schemas (only when `[Surface: Chrome Side Panel]` is present).
