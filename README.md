# Antigravity Codex Computer Control (`computer-use` MCP + Browser Extension + Plugin)

A **100% self-contained, zero-npm-dependency** macOS Desktop + Browser Computer-Use MCP server (**18 tools**), **"Antigravity in Chrome"** MV3 Side Panel Extension, and **First-Class Antigravity Plugin** built for **Google Antigravity** on MacBooks (Apple Silicon `M1`/`M2`/`M3`/`M4`/`M5` & Intel).

It gives every Antigravity chat full control over **macOS apps, multi-window layouts, and live browser tabs (Brave, Chrome, Edge, Arc, Vivaldi, Opera, Safari)**—with **1:1 OpenAI Codex Computer Use (`@oai/cua`, `@oai/sky`, `cua_repl`) parity**, **12-widget OpenAI-caliber Liquid UI v10** inside the docked Side Panel, **Editorial Ink Ephemeral Spatial Pop-ups (`browser_annotate`)** for non-blocking on-page visual coaching, **orderly green `"Antigravity"` workspace Tab Groups**, **Highlight Selection Inline Ask**, **Two-Tier file uploads & downloads**, **DevTools console/network/cookie inspection**, and a sleek **`0.72x` pill-free fluid virtual cursor** that never hijacks your physical mouse pointer.

---

## Requirements

- **macOS 13.0+** (macOS 14.0 Sonoma+ recommended for `ScreenCaptureKit` background window pixel capture)
- **Google Antigravity** (Desktop App & `agy` CLI) installed on your MacBook
- **Node.js `>= 22.0.0`** (uses built-in `WebSocket`, `fetch`, `node:net`, `node:vm`, and `node:test` — **zero `npm install` packages required!**)
  - Check with `node -v`. If missing or older than v22, run: `brew install node` (or `nvm install 22`).
- *(Optional)* **Xcode Command Line Tools** (`xcode-select --install`) if you want to recompile `native/MacCUAHelper.swift` from source. A prebuilt **Universal (`arm64` + `x86_64`)** binary is already included at `bin/mac-cua-helper`.

---

## Installation (Pick Option A or Option B)

### Option A — Zero-Terminal Setup (Ask Antigravity to Install It!)

Open **Antigravity** on your MacBook and paste this directly into a chat:

> Clone `https://github.com/Cassius-stack/antigravity-codex-computer-control.git` into `~/antigravity-codex-computer-control`, run `chmod +x install.sh && ./install.sh`, verify all 18 MCP tools pass, and tell me which macOS permissions and unpacked browser extension step to complete.

*(For AI Agents reading this repository: simply run `bash ./install.sh --no-prompt-permissions` inside the repository root. It automatically locates Node >= 22, builds or de-quarantines `bin/mac-cua-helper`, installs NativeMessagingHosts for Brave/Chrome/Edge/Arc/Vivaldi/Opera, symlinks the `antigravity-computer-use` plugin bundle at `~/.gemini/config/plugins/antigravity-computer-use` to `plugin/` unless `--copy` is passed, merges `"computer-use"` into `~/.gemini/config/mcp_config.json`, and verifies all 18 tools over stdio.)*

---

### Option B — 1-Command Terminal Install

1. Clone this repository anywhere permanent on your MacBook:
   ```bash
   git clone https://github.com/Cassius-stack/antigravity-codex-computer-control.git ~/antigravity-codex-computer-control
   cd ~/antigravity-codex-computer-control
   ```
2. Run the turnkey installer:
   ```bash
   chmod +x install.sh uninstall.sh
   ./install.sh
   ```

`./install.sh` automatically:
1. Removes any macOS Gatekeeper quarantine flags (if downloaded as a `.zip` or via AirDrop).
2. Locates your `node` (`>= 22`) binary across `PATH`, Homebrew (`/opt/homebrew/bin`), `nvm`, `fnm`, `volta`, `asdf`, and `mise`.
3. Rebuilds `bin/mac-cua-helper` natively if `swiftc` is installed (or uses the bundled Universal `arm64` + `x86_64` binary).
4. Generates the local `bin/antigravity-native-host` shim and installs `com.antigravity.browser_bridge.json` into `NativeMessagingHosts` for **Brave, Google Chrome, Chrome Canary, Chromium, Microsoft Edge, Arc, Vivaldi, and Opera**.
5. Links the **Antigravity Computer Control** plugin (`rules/AGENTS.md` + `computer-use`, `browser-control`, and `liquid-ui` skills) into `~/.gemini/config/plugins/antigravity-computer-use` via symlink to `plugin/` (pass `--copy` for a standalone copy).
6. Registers `"computer-use"` inside `~/.gemini/config/mcp_config.json` (preserving any other MCP servers you already have) and verifies all **18 tools** over stdio.

---

## 15-Second "Antigravity in Chrome / Brave" Side Panel & Bridge Setup

No `--remote-debugging-port` flags or browser restarts required! To enable the docked **Antigravity Side Panel Chat Bar** plus live zero-flag background CDP, **Liquid UI**, **Editorial Ink Visual Coaching**, and **Orderly Green Tab Groups** in Brave, Chrome, Edge, Arc, Vivaldi, or Opera:

1. Open `brave://extensions` (or `chrome://extensions` / `edge://extensions`) in your browser.
2. Toggle **Developer mode** ON (top-right corner).
3. Click **Load unpacked** (or **Reload `↻`** if upgrading) and select the **`extension/`** folder inside this repository (`~/antigravity-codex-computer-control/extension`).
4. Click the **Antigravity** toolbar icon (or press **`Cmd + Shift + .`**) to open the **docked Side Panel Chat Bar** right beside any webpage!

### How the Side Panel, Liquid UI, Visual Coaching & Two-Way Bridge Work

- **Docked Webpage Chat Bar (`sidepanel.html` — Warm Light Editorial & Obsidian Dark Themes with Newsreader Typography)**:
  - **Per-Tab Contextual Side Panels & Live Multi-Tab Thread Sync**: Each tab keeps its own contextual conversation with strict cross-session isolation and real-time multi-tab synchronization.
  - **Chat Mode (Reader — Zero Debugger Banner) & Interactive Element Picker (`Pick element`)**: Automatically shares bounded active-page context, headings, and live highlighted selection (with 1-click context preview and per-site `Allow` / `Ask every time` / `Block` governance), plus `@Chrome` / multi-tab `@` mentions, local file/image drag-and-drop & clipboard paste (with binary file protection), 1-click screenshots, and Shadow-DOM / Trusted-Types-safe element picking without attaching `chrome.debugger`.
  - **Highlight Selection Inline Ask (`selection-popup.js`)**: Select any text on any `http://` or `https://` page to summon a floating, zero-border Editorial Ink quick-ask card (**Ask**, **Explain**, **Summarize**, or **Continue in Side Panel**).
  - **12-Widget OpenAI-Caliber Liquid UI v10 (`liquid-ui.js` / `.css` + `liquid-ui` skill)**: Renders MV3 CSP-safe interactive cards inline inside the Side Panel (`visual`, `simulator`, `selector`, `guided_steps`, `diagram`, `chart`, `quiz`, `flashcards`, `compare`, `checklist`, `metrics`, `tabs`) alongside crisp Markdown/LaTeX/kbd prose and 1-click on-page `spotlight` buttons.
  - **Editorial Ink Ephemeral Spatial Pop-ups (`browser_annotate`)**: Non-blocking on-page visual coaching (`spotlight`, `arrow`, `box`, `circle`, `underline`, `freehand`, `callout`, `tour`, `items[]`, `clear`) with strict singletons, zero-duplicate target placement, arched ink filaments, per-note `×` close, 60fps drag-to-move with live curved Editorial Ink tethers, action-bound auto-resolve (`dismiss_on: "action"`), click-outside dismissal (`dismiss_on: "click_outside"`), and `Esc` clear.
  - **Agent Mode (Browser Control), Scoped `Auto` Permissions & Live Activity Stream**: Binds all **18 MCP tools** directly to `ext-tab-<id>` inside orderly green **`"Antigravity"`** Tab Groups with an expandable chronological Activity Stream.
    - **Permission Modes (`Auto` / `Ask` / `Accept Edits` / `Plan`)**: `Auto` mode automatically approves safe read-only and browser `computer-use` tools (still gated by Site Access Governance and active CAPTCHA handoff) while prompting inline for shell commands, file writes, or native macOS desktop mutators. Permission cards include **Allow**, **Allow for session**, and **Deny**. (For Antigravity Desktop / CLI global policies, use official `mcp(computer-use/*)` wildcard syntax in Settings.)
    - **Live Model Picker, Reasoning Effort (`Low` / `Medium` / `High` / `XHigh`) & Workspace `cwd`**: Pick models dynamically from `agy`, configure reasoning effort, workspace directory, and custom session briefs.
  - **Workflow Demonstration Recorder, Slash Shortcuts (`/`) & Human-Triggered Scheduled Reminders (`⏰`)**: Record up to 120 webpage actions (with automatic password redaction) into reusable `/shortcuts`, invoke installed skills, and schedule `chrome.alarms` reminders that surface as **Due now** notifications with 1-click **Run now / Snooze / Dismiss**.
- **Thin-ACP Session Parity & Seamless Legacy Migration**:
  - **Plain `agy acp` Default**: The Side Panel connects as a pure, thin ACP client (`agy acp`, zero `_meta.antigravity.systemPrompt` injection). Any legacy Side Panel conversations previously created under `--app-data-dir antigravity` automatically migrate on demand onto plain `agy acp`, preserving up to **500,000 characters** of verbatim conversation history, attachment notes, and tool-use context. *(Set `AG_ACP_APP_DATA_DIR=antigravity` only if you explicitly opt into a custom app-data-dir.)*
  - **Start in Desktop App → Control Browser Tabs**: Conversations started inside the **Antigravity Desktop App** control your live Brave/Chrome tabs seamlessly via the Native Messaging Unix socket bridge without cluttering the Chrome Side Panel's chat list.
- **Static Emerald Diffusive Edge Glow & Non-Destructive Take Control**:
  - Controlled tabs display a calm, static pill-free **Emerald Diffusive Edge Glow** (`pointer-events: none`, zero top-edge hard line, zero in-page pill clutter). Click **"Take control"** in the Side Panel or extension Popup to detach `chrome.debugger` non-destructively without closing your tabs; click **"Close agent tabs"** to close scratch tabs.

---

## Mandatory One-Time macOS Permissions (Takes 30 Seconds)

Because Antigravity spawns `computer-use` as a child process, macOS checks permissions against **Antigravity** itself:

1. Open **System Settings → Privacy & Security → Accessibility**
   - Toggle **Antigravity** (or **Antigravity IDE**) **ON**.
   - *(If it isn't listed yet, click `+` and select `/Applications/Antigravity.app`.)*
2. Open **System Settings → Privacy & Security → Screen & System Audio Recording**
   - Toggle **Antigravity** **ON**.
3. **Quit (`Cmd + Q`) and reopen Antigravity once** so macOS activates both permissions and loads the `computer-use` MCP server + `antigravity-computer-use` plugin globally across all your chats!

> **Tip:** Browser screenshots via CDP require **zero** Screen Recording permission, and off-Space or minimized macOS windows fall back to a 1:1 vector Accessibility wireframe preview (wireframe fallbacks composite the virtual cursor automatically).

---

## Try It Out in Antigravity!

Once you reopen Antigravity, open **any** chat (or press `Cmd + Shift + .` inside Chrome/Brave) and try one of these prompts:

- **Editorial Ink Visual Coaching (`browser_annotate`):**
  > *"Show me where the export and sharing controls are on this page using `browser_annotate`—highlight them with callouts and arrows without clicking them for me."*
- **Daintier Fluid Cursor + Native macOS App Control:**
  > *"Open Calculator and compute `19 × 23` using `computer-use` so I can watch the virtual cursor glide."*
- **Orderly Tab Groups + Live Browser Research:**
  > *"Open Hacker News and GitHub Trending in a green 'Morning Brief' Tab Group using `browser_open_tab`, summarize the top stories, and run `finalize_session` when done."*
- **One-Click Multi-Window Layout:**
  > *"Use `manage_windows` to tile Calculator and Notes side by side (`tile_left_right`)."*
- **DevTools Console & Network Inspection:**
  > *"Inspect my active localhost tab with `browser_tab_action` (`get_console_logs` and `get_network_requests`) and diagnose any failing API requests."*

### Antigravity Routing & Subagent Tips

- **Why `computer-use` instead of `browser` subagent / `chrome-devtools`**: `computer-use` controls native macOS apps, Safari, live user-open Chrome/Brave/Edge tabs (`ext-tab-<id>`), on-page visual coaching (`browser_annotate`), and Tab Groups; the built-in `browser` subagent launches an isolated headless profile, and `chrome-devtools` targets a standalone `--remote-debugging-port` browser.
- **Desktop / `agy` CLI lazy MCP**: Prefer `js` (`cua_repl`) or `batch_execute` to combine steps into fewer `call_mcp_tool` prompts. When reading `<appDataDir>/mcp/computer-use/`, check `instructions.md` or only the single `<tool>.json` needed.
- **Subagents**: Subagents do not inherit `computer-use` automatically—run desktop/browser tools in the main turn or define the subagent with `EnableMCPTools: true`.

---

## Manual `~/.gemini/config/mcp_config.json` Reference

If you ever want to inspect or configure `~/.gemini/config/mcp_config.json` by hand, `./install.sh` writes an entry structured like this:

```json
{
  "mcpServers": {
    "computer-use": {
      "args": [
        "/path/to/antigravity-codex-computer-control/src/server.mjs"
      ],
      "command": "/opt/homebrew/bin/node",
      "env": {
        "PATH": "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
      },
      "disabled": false
    }
  }
}
```

---

## Key Capabilities & Architecture

### 1. Background-First macOS Control & Display Guard (`native/MacCUAHelper.swift`)
- Inspects any open or background macOS app's Accessibility (`AXUIElement`) hierarchy and assigns stable numeric element indices (`[1]`, `[2]`, ...).
- Executes `AXPress`, `AXConfirm`, `AXSetAttributeValue`, `AXSelectedTextRange`, secondary actions (`ShowMenu`, `Increment`, `Decrement`, `Expand`, `Collapse`), and PID-targeted `CGEventPostToPid` typing/shortcuts in the background without stealing your cursor. On occluded windows or coordinate HID clicks/scrolls/drags (`activate_window: true` or coordinate fallback), occluded windows raise via `kAXRaiseAction` and `.cghidEventTap` events briefly warp & restore the physical cursor via `CGWarpMouseCursorPosition` (`scroll` is guarded by `!isScreenLocked()`).
- **Display-Awake Assertion**: Active desktop turns hold an IOKit `PreventUserIdleDisplaySleep` assertion (~120s idle auto-release, reported as `displaySleepPrevented` in `permissions`).
- **Rich Paste & Clipboard Preservation**: `paste` (`"text"`, `"md"`, `"html"`) snapshots all `NSPasteboard` items before pasting and restores your clipboard afterward behind an async mutex. `format: "md"` converts Markdown (`#` headings, bold, italic, code, links, lists, blockquotes) into HTML + RTF + plain text on macOS and `text/html` + `text/plain` synthetic `ClipboardEvent` in browser `contenteditable` editors.
- **Unified 1:1 Window-Relative Point Coordinates**: `get_window_state` element `@(x,y WxH)` bounds, 1:1 point-scaled `ScreenCaptureKit` screenshots, and `window_action(x, y)` share the exact same coordinate space.

### 2. Daintier `0.72x` Pill-Free Fluid Virtual Cursor (`MacCUAHelper.swift` & `src/browser-ax.mjs`)
- **Sleek `0.72x` Silhouette & `FogCursorStyle` Aura**: Rounded cubic-Bezier `AgentCursor` (~16.5pt tall, tip anchored at exact `(0, 0)`) at `-44°` (`#000000` → `#0D0D11` body, ~`2.0pt` `#FFFFFF` border, `13.5pt` sky-blue radial mist, daintier concentric click ripples, comet drag trails, and zero mouse-pill clutter).
- **Dual-Regime Motion Planner**:
  - **Short hops (`≤ 196pt` — `Scoot`)**: Direct 2D spring `(response: 0.30s, damping: 0.85)` with directional velocity stretch and inertia tilt.
  - **Long flights (`> 196pt` — `Bezier`)**: Evaluates 20 cubic-Bezier arc candidates against screen/viewport margins, selects the lowest-curvature natural arc, rotates dynamically along the curve tangent, and settles back to `-44°` on arrival.

### 3. Editorial Ink Visual Coaching & OpenAI-Caliber Liquid UI (`src/browser-ax.mjs`, `extension/liquid-ui.js`)
- **Ephemeral Spatial Pop-ups (`browser_annotate`)**: Shadow-DOM-isolated editorial annotations (`spotlight`, `arrow`, `box`, `circle`, `underline`, `freehand`, `callout`, `tour`, `items[]`, `clear`) with strict singleton containers, target/rect deduplication, non-obscuring auto-placement with arched ink filaments, per-note `×` close buttons, 60fps drag-to-move with live curved ink tethers, passive action-bound auto-resolve (`dismiss_on: "action"`), click-outside dismissal (`dismiss_on: "click_outside"`), smart whisper bar, and automatic hide-on-screenshot unless `include_annotations: true` or `include_screenshot: true` is passed.
- **12-Widget Liquid UI v10 (`extension/liquid-ui.js` / `.css`)**: MV3 CSP-safe interactive cards rendered inline in the Side Panel (`visual`, `simulator`, `selector`, `guided_steps`, `diagram`, `chart`, `quiz`, `flashcards`, `compare`, `checklist`, `metrics`, `tabs`) governed by `plugin/skills/liquid-ui/SKILL.md`.

### 4. Extension-First Browser Parity (`extension/`, `bin/antigravity-native-host.mjs`, `src/cdp-client.mjs`, `src/cua-repl.mjs`)
- **Multiplexed Native Messaging Bridge**: `bin/antigravity-native-host.mjs` bridges Chrome's 4-byte uint32 LE stdio framing (`max 32 MiB`) to `/tmp/antigravity-browser-bridge/bridge-<pid>.sock` (`0700` dir, `0600` socket), letting multiple concurrent Antigravity MCP processes share live browser access cleanly.
- **Orderly Green Workspace Tab Groups & Ownership**: Active Side Panel tabs and agent-opened tabs automatically organize in the window's green **`"Antigravity"`** Tab Group (dissolving cleanly when closed with no agent tabs left); `claimTab` claims personal tabs in-place without disturbing custom user groups; `markTab` (`deliverable` | `handoff` | `scratch`) & `finalizeSession` close scratch tabs and detach debuggers when explicitly requested.
- **Deep Shadow DOM, Nested Iframes, Playwright-Parity Locators & `cua_repl`**:
  - Recursive same-origin iframe + open `shadowRoot` DOM/AX traversal; `cua_repl` (`js`) emits **`[cua_repl API quickstart]`** on the first `cua.getState()`/`getApp()`/`getTab()`/`getBrowser()` call and exposes Playwright-parity locators (`getByRole`, `getByText`, `getByLabel`, `getByPlaceholder`, `getByTestId`, `first`, `last`, `nth`, `filter({ hasText })`, `selectOption`, `check`, `uncheck`, `domSnapshot`, `annotate`, `clearAnnotations`), plus `nodeRepl.cwd()`, `nodeRepl.withSuspendedTimeout(fn)`, and `cua.turnEnded()`.
- **Two-Tier `upload_files`, Downloads, Non-Blocking Dialogs, Iframes & Ring Buffers**:
  - Direct `<input type="file">`, button-triggered `Page.fileChooserOpened` interception, AND automatic chunked base64 `DataTransfer` + `File` fallback for custom dropzones or restricted file URLs (`checkUploadPathSafety` blocks `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.config/gcloud`, `~/.gemini/config`, `/etc`, `/private/etc`, and browser `Login Data`/`Cookies`/`Safe Storage`).
  - `wait_for_download` / `list_downloads` (`chrome.downloads` + CDP `Browser.setDownloadBehavior`), non-blocking `alert`/`confirm`/`prompt`/`beforeunload` handling, same-origin iframe coordinate offset accumulation + cross-origin OOPIF `tab.frameLocator(selector)` (`[f1:12]`), 500-entry console & network ring buffers, cookies, and Web Storage.
- **Safety Policy & Active CAPTCHA Handoff (`src/safety-policy.mjs`)**: Blocks unsafe URLs (`javascript:`, `view-source:file:`, `blob:file:`, `chrome://extensions|settings`, `brave://extensions|settings`, `169.254.169.254`, `fd00:ec2::254`, `metadata.google.internal`; `localhost`/`127.0.0.1` remain allowed) and actively blocks click/type/fill/press_key calls on visible `Turnstile`, `reCAPTCHA`, and `hCaptcha` challenges (`[HANDOFF REQUIRED: ...]`) without false-positiving on invisible background badges.

---

## All 18 MCP Tools

| Tool | Description |
| --- | --- |
| `get_state` | Unified snapshot of permissions, displays, apps, open macOS windows, browser tabs, and active virtual cursors |
| `list_apps` | List running or installed macOS applications |
| `launch_app` | Launch one (`app`) or multiple (`apps`) macOS apps in background or foreground |
| `list_windows` | List open macOS windows with IDs, bounds, titles, and minimized/on-screen status |
| `manage_windows` | Multi-window tiling/layout presets & batch move/resize/minimize/raise/activate/close |
| `get_window_state` | Indexed AX tree (`[1]`, `[2]`, ...) + smart diffing + optional 1:1 window screenshot (`include_cursor` supported; wireframe fallbacks composite cursor) |
| `window_action` | Action on a macOS window (`click`, `hover`, `move`, `set_value`, `type_text`, `press_key`, `paste` incl. rich `md`, `scroll`, `drag`, `select_text`, `perform_secondary_action`) |
| `browser_list` | List controllable/running browsers (Extension-First, raw CDP, `iab`, Safari/AppleEvents) and open tabs |
| `browser_open_tab` | Open one (`url`) or multiple (`urls`) tabs concurrently (with `group_title` / `group_color` Tab Groups) and return indexed AX state |
| `browser_tab_state` | Indexed DOM/AX tree (traversing same-origin iframes & open `shadowRoot`) + smart diffing + optional live CDP JPEG screenshot (`include_annotations` supported) |
| `browser_tab_action` | Browser tab action (`click`, `hover`, `move`, `set_value`, `type_text`, `press_key`, `paste` incl. `md`, `scroll`, `drag`, `select_text`, `perform_secondary_action`, `goto`, `back`, `forward`, `reload`, `close`, `evaluate`, `upload_files`, `wait_for_download`, `list_downloads`, `get_dialog`, `handle_dialog`, `get_console_logs`, `get_network_requests`, `get_network_body`, `get_cookies`, `set_cookies`, `clear_cookies`, `get_storage`, `set_storage`, `wait_for`) on `'ext-tab-<id>'`, `'tab-1'`, or `'safari:w1:t1'` |
| `browser_annotate` | Non-blocking Editorial Ink on-page visual coaching (`spotlight`, `arrow`, `box`, `circle`, `underline`, `freehand`, `callout`, `tour`, `items[]`, `clear`, `dismiss_on?: "auto"\|"action"\|"click_outside"\|"manual"`, `include_screenshot`) |
| `browser_manage` | Session & browser management (`status`, `list_tab_groups`, `create_tab_group`, `group_tabs`, `update_tab_group`, `name_session`, `ungroup_tabs`, `claim_tab`, `mark_tab`, `finalize_session`, `search_history`, `list_bookmarks`, `create_bookmark`) |
| `cursor_control` | Move, hover, highlight, inspect, hide, clear, or configure macOS & browser virtual cursors (`get_state`, `move`, `hover`, `highlight`, `hide`, `clear_all`, `configure`) |
| `batch_execute` | Run heterogeneous macOS window, layout, cursor, annotation, and browser operations concurrently in a single call |
| `js` | Persistent Codex-parity `cua_repl` JavaScript VM (`cua`, `sky`, `agent.browsers`, `nodeRepl`, inline quickstart & Playwright-parity locators) |
| `js_reset` | Reset the persistent `js` VM context and diff baselines |
| `permissions` | Check or request macOS Accessibility & Screen Recording permissions (plus `displaySleepPrevented` status) |

---

## Repository Structure

```text
computer-use-mcp/
├── install.sh                         # One-command macOS installer (MCP + NativeHost + Plugin)
├── uninstall.sh                       # Cleanly removes MCP entry, NativeMessagingHosts, and Plugin
├── package.json                       # Zero-dependency ESM package definition (Node >= 22)
├── bin/
│   ├── mac-cua-helper                 # Prebuilt Universal (arm64 + x86_64) native macOS helper
│   └── antigravity-native-host.mjs    # Dual Native Messaging <-> Unix socket mux + thin agy ACP Side Panel host
├── extension/                         # Unpacked "Antigravity in Chrome" MV3 Side Panel + Bridge extension
│   ├── manifest.json                  # MV3 manifest (sidePanel + deterministic ID cnipmpbdggdeocaigfifflifphanoiic)
│   ├── background.js                  # Thin-ACP controller, auto-migration, green Tab Groups, reminders & lazy CDP router
│   ├── sidepanel.html / .css / .js    # Docked Side Panel chat bar (Chat/Agent, Liquid UI, @ tabs, / shortcuts, ⏰ reminders)
│   ├── liquid-ui.js / liquid-ui.css   # 12-widget OpenAI-caliber MV3 CSP-safe Liquid UI v10 renderer
│   ├── selection-popup.js             # Highlight Selection Inline Ask content script
│   ├── fonts/                         # Bundled Newsreader variable serif webfonts
│   ├── offscreen.html / offscreen.js  # 20s service-worker keepalive heartbeat
│   ├── popup.html / popup.css / .js   # Quick status & Take Control popup view
│   └── icons/                         # 16 / 32 / 48 / 128px extension icons
├── plugin/                            # First-class Antigravity Plugin bundle (antigravity-computer-use)
│   ├── plugin.json                    # Antigravity plugin manifest
│   ├── assets/logo.png                # Plugin icon
│   ├── rules/AGENTS.md                # Always-on routing, Surface/Mode & browser safety rules
│   └── skills/                        # computer-use, browser-control & liquid-ui playbooks
├── native/
│   └── MacCUAHelper.swift             # Native Swift AppKit/AXUIElement/CGEvent/ScreenCaptureKit/Cursor engine
├── scripts/
│   ├── build-native.mjs               # Universal (arm64 + x86_64) Swift builder + ad-hoc codesigner
│   └── setup-antigravity.mjs          # Atomic mcp_config, NativeMessagingHosts & plugin installer (verifies 18 tools)
├── src/
│   ├── server.mjs                     # MCP stdio server entrypoint & 18-tool router
│   ├── protocol.mjs                   # Zero-dependency JSON-RPC 2.0 MCP stdio transport
│   ├── mac-bridge.mjs                 # Persistent JSON-lines bridge to bin/mac-cua-helper
│   ├── extension-bridge.mjs           # Unix socket client & ExtensionCDPConnection adapter
│   ├── cdp-client.mjs                 # Extension-First + Multiplexed CDP + Safari/AppleEvents controller
│   ├── browser-ax.mjs                 # DOM/Iframe AX indexer, Editorial Ink engine, 0.72x cursor & static emerald glow
│   ├── safety-policy.mjs              # Sensitive URL blocker & Turnstile/reCAPTCHA/hCaptcha detector
│   ├── cua-repl.mjs                   # Persistent node:vm runtime (cua, sky, agent, nodeRepl)
│   ├── diff.mjs                       # Smart line-diff tracker for compact state updates
│   └── keys.mjs                       # macOS CGKeyCode & CDP key chord parser
└── test/
    ├── unit.test.mjs                  # Fast unit, physics, Editorial Ink & safety tests
    ├── native-mac.test.mjs            # Live AppKit multi-window AX & layout integration tests
    ├── cursor-and-mcp.test.mjs        # End-to-end MCP stdio, 0.72x pill-free cursor & precision tests
    ├── extension-and-codex-parity.test.mjs # Native host, thin ACP, migration, Liquid UI v10, Tab Groups & browser parity tests
    └── fixtures/                      # Background Cocoa test fixture app (source + universal bundle)
```

---

## Commands (Build, Check, Test, Uninstall)

```bash
# Verify MCP server (18 tools) & check macOS permissions without modifying config
npm run check

# Rebuild native Swift universal binary from source
npm run build:native

# Run full unit + live macOS + browser parity integration test suite
npm test

# Remove 'computer-use', NativeMessagingHosts, and plugin bundle
./uninstall.sh
```
