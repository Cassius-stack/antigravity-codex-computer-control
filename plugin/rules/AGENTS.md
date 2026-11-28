# Computer-Use MCP Routing & Operating Rules

Use the **`computer-use`** MCP server for macOS desktop automation, Safari control, user-open Chrome/Brave/Edge tabs (Extension CDP / orderly green `"Antigravity"` Tab Groups / Chrome Side Panel), non-blocking on-page visual coaching (`browser_annotate`), virtual cursor overlays, and combined desktop + browser tasks.

## Tool Disambiguation & Subagent Rules

- **`computer-use` vs built-in `browser` subagent / `chrome-devtools` MCP**:
  - Prefer **`computer-use`** whenever acting on the **user's live Chrome/Brave/Edge session**, **Side Panel `ext-tab-<id>` tabs**, **Safari**, **native macOS apps/windows**, **on-page visual coaching (`browser_annotate`)**, **virtual cursor overlays**, or **multi-app workflows**.
  - Antigravity's built-in **`browser` subagent** opens an isolated headless browser profile without the user's logins or Extension Tab Groups; `chrome-devtools` targets raw `--remote-debugging-port` pages only. Do not route user-tab or desktop tasks to them.
- **Subagent MCP inheritance**: Standard subagents do **not** inherit MCP tools. Run `computer-use` tools in the main session, or spawn subagents with `EnableMCPTools: true` in `define_subagent`.

## Discovery Mode: Desktop / `agy` CLI vs Chrome Side Panel

- **Antigravity Desktop & `agy` CLI (lazy MCP via `call_mcp_tool`)**:
  - Prefer **`js`** (persistent `cua_repl`; the first `cua.getState()`, `cua.getApp()`, `cua.getTab()`, or `cua.getBrowser()` emits `[cua_repl API quickstart]` inline) or **`batch_execute`** to minimize sequential `call_mcp_tool` approvals.
  - When inspecting schemas under `<appDataDir>/mcp/computer-use/`, read **`instructions.md`** or ONLY the **one** `<tool>.json` you need—do not inspect all 18 JSON files.
- **Antigravity Chrome Side Panel**:
  - All 18 tools are already bound directly—call them without reading `<tool>.json`.
  - Pass Side Panel tab IDs formatted as **`ext-tab-<id>`** directly into `browser_tab_state`, `browser_tab_action`, `browser_annotate`, `browser_manage`, and `cursor_control`.

## All 18 `computer-use` Tools

- **State & macOS Apps/Windows**: `get_state`, `list_apps`, `launch_app`, `list_windows`, `manage_windows`, `get_window_state`, `window_action`, `permissions`
- **Browsers & Visual Coaching**: `browser_list`, `browser_open_tab`, `browser_tab_state`, `browser_tab_action`, `browser_annotate`, `browser_manage`
- **Cursor, Batch & REPL**: `cursor_control`, `batch_execute`, `js`, `js_reset`

## Core Safety & Runtime Behavior

- **Visual coaching & workspace groups**: When the user asks where something is, asks to be shown/guided, or wants an area highlighted on a live page, prefer **`browser_annotate`** (`spotlight`, `arrow`, `box`, `circle`, `underline`, `freehand`, `callout`, `tour`, `items[]`, `clear`) over clicking for them—it renders a non-blocking emerald overlay (`pointer-events: none`, dismisses on `Esc`), auto-hides on default screenshots, and verifies cleanly with `include_screenshot: true`. Active Side Panel tabs and agent-opened tabs automatically organize inside the window's orderly green **`"Antigravity"`** workspace group (dissolving cleanly when closed with no agent work left, never closing user tabs).
- **Focus & cursor**: `window_action` AX element actions run in the background without moving your physical cursor; occluded windows raise (`kAXRaiseAction`) on coordinate fallback, and coordinate HID clicks/scrolls/drags briefly warp & restore the physical cursor (`CGWarpMouseCursorPosition`). Browser `Extension CDP` / `iab` actions operate in the background (`format="md"` renders real Markdown rich paste).
- **Guardrails & handoff**: CAPTCHA/anti-bot pages actively block automated click/type/fill/key calls (`[HANDOFF REQUIRED: ...]`) so the user can take over cleanly (via **Take control** in the Side Panel or Popup; active tabs show a pill-free emerald diffusive edge glow). Never read or upload sensitive directories/cookie stores; call `browser_manage` (`action: "finalize_session"`) before finishing multi-tab automation workflows to close scratch tabs and detach debuggers.
- **Installed skills**: Read installed skill **`computer-use`** for macOS AX desktop, `cua_repl` (`js`), and multi-window workflows; read **`browser-control`** for Side Panel `ext-tab-<id>`, `browser_annotate` visual coaching, Playwright-parity locators, orderly green Tab Groups, downloads/uploads, and session cleanup.
