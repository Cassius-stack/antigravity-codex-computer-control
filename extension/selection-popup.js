(() => {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (window.__agSelectionPopupInstalled) return;
  window.__agSelectionPopupInstalled = true;

  const HOST_ID = "__ag-selection-popup-host";
  const PICKER_ROOT_ID = "__ag-element-picker-root";
  const INLINE_PORT_NAME = "ag-inline-ask";
  const MIN_NON_WS_CHARS = 2;
  const MAX_SELECTION_CHARS = 2400;
  const VIEWPORT_MARGIN = 12;
  const ANCHOR_GAP = 10;
  const COMPACT_MAX_WIDTH = 310;
  const EXPANDED_MAX_WIDTH = 380;

  const SVG_NS = "http://www.w3.org/2000/svg";

  let config = {
    enabled: true,
    policy: "allow",
    theme: "light",
    tabId: null,
  };
  let configLoaded = false;

  // UI & runtime state
  let hostEl = null;
  let shadowRoot = null;
  let cardEl = null;

  // Compact bar elements
  let compactBarEl = null;
  let compactInputEl = null;
  let compactSubmitBtn = null;
  let compactCloseBtn = null;

  // Expanded card elements
  let expandedWrapEl = null;
  let previewTextEl = null;
  let expandedCloseBtn = null;
  let questionTextEl = null;
  let answerScrollEl = null;
  let thinkingEl = null;
  let answerMdEl = null;
  let errorEl = null;
  let footerEl = null;
  let statusHintEl = null;
  let stopBtn = null;
  let copyBtn = null;
  let copyBtnLabelEl = null;
  let continueBtn = null;

  // Selection & session state
  let mode = "hidden"; // "hidden" | "input" | "streaming" | "answer" | "error"
  let isPointerDown = false;
  let interactingWithPopup = false;
  let pointerDownSnapshot = null;
  let evalTimer = null;
  let evalPriority = 0; // 0 = none, 1 = selectionchange, 2 = keyboard/pointer
  let copyResetTimer = null;
  let sparkUidCounter = 0;
  let reqSeq = 0;

  let activeSelectionText = "";
  let activeRange = null;
  let activeAnchorRect = null;
  let lastSentSelectionText = "";
  let dismissedSelectionText = "";

  let activePort = null;
  let activeRequestId = "";
  let activeSessionId = "";
  let answerText = "";
  let activeTheme = "light";

  function getChromeRuntime() {
    try {
      return typeof chrome !== "undefined" && chrome.runtime ? chrome.runtime : null;
    } catch {
      return null;
    }
  }

  async function sendRuntimeMessage(msg) {
    try {
      const rt = getChromeRuntime();
      if (!rt || typeof rt.sendMessage !== "function") return null;
      const result = rt.sendMessage(msg);
      if (result && typeof result.then === "function") {
        return await result;
      }
      return result ?? null;
    } catch {
      return null;
    }
  }

  function connectRuntimePort(name) {
    try {
      const rt = getChromeRuntime();
      if (!rt || typeof rt.connect !== "function") return null;
      return rt.connect({ name });
    } catch {
      return null;
    }
  }

  function resolveTheme(rawTheme) {
    const t = String(rawTheme || "").toLowerCase();
    if (t === "dark") return "dark";
    if (t === "light") return "light";
    if (t === "system" || t === "auto") {
      try {
        if (typeof window.matchMedia === "function") {
          return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
        }
      } catch {}
    }
    return "light";
  }

  function applyTheme() {
    activeTheme = resolveTheme(config.theme);
    if (cardEl) {
      cardEl.setAttribute("data-theme", activeTheme);
    }
  }

  function createEl(tag, className, attrs) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v !== undefined && v !== null) el.setAttribute(k, String(v));
      }
    }
    return el;
  }

  function createSvgEl(tag, attrs) {
    const el =
      typeof document.createElementNS === "function"
        ? document.createElementNS(SVG_NS, tag)
        : document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v !== undefined && v !== null) el.setAttribute(k, String(v));
      }
    }
    return el;
  }

  function appendText(parent, text) {
    if (!text) return;
    if (typeof document.createTextNode === "function") {
      parent.appendChild(document.createTextNode(text));
    } else {
      const span = document.createElement("span");
      span.textContent = text;
      parent.appendChild(span);
    }
  }

  function clearEl(el) {
    if (!el) return;
    while (el.firstChild) {
      el.removeChild(el.firstChild);
    }
    el.textContent = "";
  }

  function setClass(el, cls, present) {
    if (!el || !el.classList) return;
    if (present) {
      el.classList.add(cls);
    } else if (typeof el.classList.remove === "function") {
      el.classList.remove(cls);
    } else if (typeof el.classList.delete === "function") {
      el.classList.delete(cls);
    }
  }

  function buildGeminiSparkSvg(sizePx) {
    const uid = ++sparkUidCounter;
    const clipId = `ag-sp-clip-${uid}`;
    const redId = `ag-sp-red-${uid}`;
    const yellowId = `ag-sp-yellow-${uid}`;
    const greenId = `ag-sp-green-${uid}`;
    const baseId = `ag-sp-base-${uid}`;

    const svg = createSvgEl("svg", {
      viewBox: "0 0 32 32",
      width: String(sizePx),
      height: String(sizePx),
      "aria-hidden": "true",
      class: "ag-sp-spark",
    });

    const defs = createSvgEl("defs");

    const clipPath = createSvgEl("clipPath", { id: clipId });
    clipPath.appendChild(
      createSvgEl("path", {
        d: "M14.9 3.2C15.15 1.85 16.85 1.85 17.1 3.2C18.25 9.41 22.59 13.75 28.8 14.9C30.15 15.15 30.15 16.85 28.8 17.1C22.59 18.25 18.25 22.59 17.1 28.8C16.85 30.15 15.15 30.15 14.9 28.8C13.75 22.59 9.41 18.25 3.2 17.1C1.85 16.85 1.85 15.15 3.2 14.9C9.41 13.75 13.75 9.41 14.9 3.2Z",
      }),
    );
    defs.appendChild(clipPath);

    const makeRadial = (id, cx, cy, stops) => {
      const grad = createSvgEl("radialGradient", {
        id,
        cx: String(cx),
        cy: String(cy),
        r: "15",
        gradientUnits: "userSpaceOnUse",
      });
      for (const [offset, color, opacity] of stops) {
        grad.appendChild(
          createSvgEl("stop", {
            offset,
            "stop-color": color,
            ...(opacity !== undefined ? { "stop-opacity": String(opacity) } : {}),
          }),
        );
      }
      return grad;
    };

    const baseGrad = createSvgEl("linearGradient", {
      id: baseId,
      x1: "6",
      y1: "16",
      x2: "30",
      y2: "16",
      gradientUnits: "userSpaceOnUse",
    });
    baseGrad.appendChild(createSvgEl("stop", { offset: "0%", "stop-color": "#4285F4" }));
    baseGrad.appendChild(createSvgEl("stop", { offset: "65%", "stop-color": "#3186FF" }));
    baseGrad.appendChild(createSvgEl("stop", { offset: "100%", "stop-color": "#1A73E8" }));

    defs.appendChild(baseGrad);
    defs.appendChild(
      makeRadial(redId, 15.5, 1.5, [
        ["0%", "#EA4335"],
        ["52%", "#EA4335", 0.92],
        ["100%", "#EA4335", 0],
      ]),
    );
    defs.appendChild(
      makeRadial(yellowId, 1.5, 16, [
        ["0%", "#FBBC04"],
        ["54%", "#FBBC04", 0.95],
        ["100%", "#FBBC04", 0],
      ]),
    );
    defs.appendChild(
      makeRadial(greenId, 15.5, 30.5, [
        ["0%", "#34A853"],
        ["52%", "#34A853", 0.94],
        ["100%", "#34A853", 0],
      ]),
    );
    svg.appendChild(defs);

    const group = createSvgEl("g", { "clip-path": `url(#${clipId})` });
    for (const fillId of [baseId, redId, greenId, yellowId]) {
      group.appendChild(
        createSvgEl("rect", {
          width: "32",
          height: "32",
          fill: `url(#${fillId})`,
        }),
      );
    }
    svg.appendChild(group);
    return svg;
  }

  function buildIconSvg(size, pathD, opts = {}) {
    const svg = createSvgEl("svg", {
      viewBox: "0 0 24 24",
      width: String(size),
      height: String(size),
      fill: opts.fill || "none",
      stroke: opts.stroke || "currentColor",
      "stroke-width": String(opts.strokeWidth || 2),
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    });
    if (pathD) {
      svg.appendChild(createSvgEl("path", { d: pathD }));
    }
    if (opts.extra) {
      for (const item of opts.extra) {
        svg.appendChild(createSvgEl(item.tag, item.attrs));
      }
    }
    return svg;
  }

  function buildStopIconSvg() {
    return buildIconSvg(12, null, {
      fill: "currentColor",
      stroke: "none",
      extra: [{ tag: "rect", attrs: { x: "6", y: "6", width: "12", height: "12", rx: "2.5" } }],
    });
  }

  function buildCopyIconSvg() {
    return buildIconSvg(13, "M8 8V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2", {
      strokeWidth: 1.75,
      extra: [{ tag: "rect", attrs: { x: "4", y: "8", width: "12", height: "12", rx: "2" } }],
    });
  }

  function buildStylesText() {
    return `
      :host {
        pointer-events: none !important;
      }

      .ag-sp-card {
        all: initial;
        --font-serif: "Charter", "New York", ui-serif, "Iowan Old Style", Georgia, Cambria, serif;
        --font-sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif;
        --font-mono: ui-monospace, "SF Mono", Menlo, Monaco, monospace;
        box-sizing: border-box;
        position: fixed;
        top: 0;
        left: 0;
        pointer-events: auto;
        font-family: var(--font-sans);
        font-size: 13px;
        line-height: 1.45;
        font-weight: 400;
        text-align: left;
        letter-spacing: normal;
        -webkit-font-smoothing: antialiased;
        -moz-osx-font-smoothing: grayscale;
        color: var(--sp-text);
        background: var(--sp-bg);
        border: 1px solid var(--sp-border);
        box-shadow: var(--sp-shadow);
        user-select: text;
        transition: opacity 120ms cubic-bezier(0.2, 0, 0, 1), transform 140ms cubic-bezier(0.2, 0, 0, 1);
      }

      .ag-sp-card *,
      .ag-sp-card *::before,
      .ag-sp-card *::after {
        box-sizing: border-box;
      }

      .ag-sp-card[data-theme="dark"] {
        color-scheme: dark;
        --sp-bg: #17181c;
        --sp-bg-elevated: #1d1f25;
        --sp-bg-subtle: rgba(255, 255, 255, 0.045);
        --sp-bg-hover: rgba(255, 255, 255, 0.075);
        --sp-bg-chip: rgba(255, 255, 255, 0.07);
        --sp-border: rgba(255, 255, 255, 0.10);
        --sp-border-subtle: rgba(255, 255, 255, 0.075);
        --sp-text: #e8eaed;
        --sp-text-strong: #f4f6fa;
        --sp-text-secondary: #b9beca;
        --sp-text-muted: #8b909e;
        --sp-text-dim: #666b78;
        --sp-accent: #4c8df6;
        --sp-send-bg: #eceef5;
        --sp-send-fg: #0f1012;
        --sp-send-disabled-bg: rgba(255, 255, 255, 0.09);
        --sp-send-disabled-fg: #606573;
        --sp-shadow: 0 12px 34px rgba(0, 0, 0, 0.48), 0 2px 8px rgba(0, 0, 0, 0.24);
        --sp-shimmer-base: #7c8291;
        --sp-shimmer-peak: #f0f2f7;
        --sp-danger: #f87171;
        --sp-ok: #4ade80;
        --sp-scroll-thumb: rgba(142, 147, 160, 0.28);
      }

      .ag-sp-card[data-theme="light"] {
        color-scheme: light;
        --sp-bg: #FAF9F5;
        --sp-bg-elevated: #FFFFFF;
        --sp-bg-subtle: #F4F2EC;
        --sp-bg-hover: rgba(31, 30, 29, 0.06);
        --sp-bg-chip: #EFECE3;
        --sp-border: rgba(31, 30, 29, 0.11);
        --sp-border-subtle: rgba(31, 30, 29, 0.08);
        --sp-text: #1F1E1D;
        --sp-text-strong: #141312;
        --sp-text-secondary: #68645D;
        --sp-text-muted: #938E85;
        --sp-text-dim: #938E85;
        --sp-accent: #1a73e8;
        --sp-send-bg: #1F1E1D;
        --sp-send-fg: #FAF9F5;
        --sp-send-disabled-bg: rgba(31, 30, 29, 0.08);
        --sp-send-disabled-fg: #9E998F;
        --sp-shadow: 0 12px 34px rgba(31, 30, 29, 0.13), 0 2px 8px rgba(31, 30, 29, 0.06);
        --sp-shimmer-base: #938E85;
        --sp-shimmer-peak: #1F1E1D;
        --sp-danger: #dc2626;
        --sp-ok: #15803d;
        --sp-scroll-thumb: rgba(104, 100, 93, 0.24);
      }

      .ag-sp-hidden {
        display: none !important;
      }

      /* Compact Input Pill Mode */
      .ag-sp-card[data-mode="input"] {
        width: min(310px, calc(100vw - 24px));
        max-width: 310px;
        border-radius: 999px;
        padding: 5px 6px 5px 10px;
      }

      .ag-sp-compact-bar {
        display: flex;
        align-items: center;
        gap: 6px;
        width: 100%;
        min-height: 28px;
      }

      .ag-sp-spark {
        flex-shrink: 0;
        display: block;
      }

      .ag-sp-input {
        flex: 1 1 auto;
        min-width: 0;
        height: 28px;
        padding: 0 2px;
        margin: 0;
        border: none;
        outline: none;
        background: transparent;
        color: var(--sp-text);
        font-family: inherit;
        font-size: 13px;
        line-height: 20px;
        font-weight: 400;
        caret-color: var(--sp-accent);
      }

      .ag-sp-input::placeholder {
        color: var(--sp-text-muted);
        opacity: 1;
      }

      .ag-sp-icon-btn {
        appearance: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        border: none;
        padding: 0;
        margin: 0;
        font-family: inherit;
        cursor: pointer;
        flex-shrink: 0;
        transition: background 120ms ease, color 120ms ease, opacity 120ms ease, transform 90ms ease;
      }

      .ag-sp-send-btn {
        width: 26px;
        height: 26px;
        border-radius: 50%;
        background: var(--sp-send-bg);
        color: var(--sp-send-fg);
      }

      .ag-sp-send-btn:hover:not(:disabled) {
        opacity: 0.9;
      }

      .ag-sp-send-btn:active:not(:disabled) {
        transform: scale(0.94);
      }

      .ag-sp-send-btn:disabled {
        background: var(--sp-send-disabled-bg);
        color: var(--sp-send-disabled-fg);
        cursor: default;
      }

      .ag-sp-close-btn {
        width: 24px;
        height: 24px;
        border-radius: 50%;
        background: transparent;
        color: var(--sp-text-muted);
      }

      .ag-sp-close-btn:hover {
        background: var(--sp-bg-hover);
        color: var(--sp-text);
      }

      /* Expanded Answer Card Mode */
      .ag-sp-card[data-mode="streaming"],
      .ag-sp-card[data-mode="answer"],
      .ag-sp-card[data-mode="error"] {
        width: min(380px, calc(100vw - 24px));
        max-width: 380px;
        border-radius: 16px;
        overflow: hidden;
      }

      .ag-sp-expanded {
        display: flex;
        flex-direction: column;
        width: 100%;
      }

      .ag-sp-header {
        display: flex;
        flex-direction: column;
        gap: 5px;
        padding: 10px 12px 9px;
        border-bottom: 1px solid var(--sp-border-subtle);
        background: var(--sp-bg);
      }

      .ag-sp-header-top {
        display: flex;
        align-items: center;
        gap: 7px;
        min-width: 0;
      }

      .ag-sp-preview {
        flex: 1 1 auto;
        min-width: 0;
        font-size: 11.5px;
        line-height: 1.35;
        color: var(--sp-text-muted);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .ag-sp-question {
        font-size: 13px;
        font-weight: 500;
        line-height: 1.38;
        color: var(--sp-text-strong);
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
        word-break: break-word;
      }

      .ag-sp-body {
        max-height: 280px;
        overflow-y: auto;
        padding: 11px 13px;
        color: var(--sp-text);
        font-size: 13px;
        line-height: 1.56;
        word-break: break-word;
      }

      .ag-sp-body::-webkit-scrollbar {
        width: 4px;
        height: 4px;
      }

      .ag-sp-body::-webkit-scrollbar-track {
        background: transparent;
      }

      .ag-sp-body::-webkit-scrollbar-thumb {
        background: var(--sp-scroll-thumb);
        border-radius: 999px;
      }

      @keyframes agSpShimmer {
        0% {
          background-position: 120% 0;
        }
        100% {
          background-position: -120% 0;
        }
      }

      .ag-sp-thinking {
        display: inline-block;
        font-size: 12.5px;
        font-weight: 450;
        color: var(--sp-text-muted);
        background: linear-gradient(
          90deg,
          var(--sp-shimmer-base) 0%,
          var(--sp-shimmer-base) 36%,
          var(--sp-shimmer-peak) 50%,
          var(--sp-shimmer-base) 64%,
          var(--sp-shimmer-base) 100%
        );
        background-size: 220% 100%;
        -webkit-background-clip: text;
        background-clip: text;
        -webkit-text-fill-color: transparent;
        animation: agSpShimmer 1.6s linear infinite;
      }

      .ag-sp-error {
        font-size: 12.5px;
        line-height: 1.45;
        color: var(--sp-danger);
      }

      .ag-sp-md:not(.ag-sp-hidden) + .ag-sp-error {
        margin-top: 8px;
      }

      /* Pure-DOM Editorial Markdown Typography */
      .ag-sp-md {
        font-family: var(--font-serif);
        font-size: 14px;
        line-height: 1.62;
        letter-spacing: -0.005em;
      }

      .ag-sp-md > *:first-child {
        margin-top: 0;
      }

      .ag-sp-md > *:last-child {
        margin-bottom: 0;
      }

      .ag-sp-md p {
        margin: 0 0 8px;
      }

      .ag-sp-md h3,
      .ag-sp-md h4 {
        margin: 10px 0 4px;
        font-family: var(--font-serif);
        font-size: 14.5px;
        font-weight: 600;
        line-height: 1.35;
        color: var(--sp-text-strong);
      }

      .ag-sp-md strong {
        font-weight: 600;
        color: var(--sp-text-strong);
      }

      .ag-sp-md em {
        font-style: italic;
      }

      .ag-sp-md ul,
      .ag-sp-md ol {
        margin: 0 0 8px;
        padding-left: 18px;
      }

      .ag-sp-md li {
        margin-bottom: 3px;
      }

      .ag-sp-md blockquote {
        margin: 6px 0 8px;
        padding: 2px 0 2px 10px;
        border-left: 2px solid var(--sp-border);
        color: var(--sp-text-secondary);
      }

      .ag-sp-md hr {
        border: none;
        height: 1px;
        margin: 10px 0;
        background: var(--sp-border-subtle);
      }

      .ag-sp-md a {
        color: var(--sp-accent);
        text-decoration: none;
      }

      .ag-sp-md a:hover {
        text-decoration: underline;
      }

      .ag-sp-md code {
        padding: 1.5px 5px;
        border-radius: 5px;
        background: var(--sp-bg-chip);
        font-family: var(--font-mono);
        font-size: 11.5px;
      }

      .ag-sp-md pre {
        margin: 7px 0 9px;
        padding: 8px 10px;
        border-radius: 9px;
        border: 1px solid var(--sp-border-subtle);
        background: var(--sp-bg-subtle);
        overflow-x: auto;
      }

      .ag-sp-md pre code {
        padding: 0;
        background: transparent;
        font-family: var(--font-mono);
        font-size: 11.5px;
        line-height: 1.5;
      }

      .ag-sp-md kbd {
        display: inline-block;
        padding: 0 5px;
        margin: 0 1px;
        border-radius: 5px;
        border: 1px solid var(--sp-border);
        border-bottom-width: 2px;
        background: var(--sp-bg-chip);
        color: var(--sp-text-strong);
        font-family: var(--font-mono);
        font-size: 11px;
        font-weight: 500;
        line-height: 1.45;
      }

      .ag-sp-footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 7px 10px 8px;
        border-top: 1px solid var(--sp-border-subtle);
        background: var(--sp-bg);
      }

      .ag-sp-status-hint {
        font-size: 11.5px;
        color: var(--sp-text-dim);
        white-space: nowrap;
      }

      .ag-sp-actions-left,
      .ag-sp-actions-right {
        display: inline-flex;
        align-items: center;
        gap: 4px;
      }

      .ag-sp-quiet-btn {
        appearance: none;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        height: 26px;
        padding: 0 9px;
        margin: 0;
        border: none;
        border-radius: 8px;
        background: transparent;
        color: var(--sp-text-secondary);
        font-family: inherit;
        font-size: 12px;
        font-weight: 450;
        line-height: 1;
        cursor: pointer;
        white-space: nowrap;
        transition: background 120ms ease, color 120ms ease;
      }

      .ag-sp-quiet-btn:hover {
        background: var(--sp-bg-hover);
        color: var(--sp-text-strong);
      }

      .ag-sp-quiet-btn.is-copied {
        color: var(--sp-ok);
      }

      .ag-sp-stop-btn {
        appearance: none;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        height: 26px;
        padding: 0 10px;
        margin: 0;
        border: 1px solid var(--sp-border);
        border-radius: 999px;
        background: var(--sp-bg-subtle);
        color: var(--sp-text);
        font-family: inherit;
        font-size: 12px;
        font-weight: 500;
        line-height: 1;
        cursor: pointer;
        transition: background 120ms ease, border-color 120ms ease;
      }

      .ag-sp-stop-btn:hover {
        background: var(--sp-bg-hover);
      }

      @media (prefers-reduced-motion: reduce) {
        .ag-sp-card,
        .ag-sp-icon-btn,
        .ag-sp-quiet-btn,
        .ag-sp-stop-btn {
          transition: none !important;
        }
        .ag-sp-thinking {
          animation: none !important;
          background: none !important;
          -webkit-text-fill-color: var(--sp-text-muted) !important;
          color: var(--sp-text-muted) !important;
        }
      }
    `;
  }

  function ensureShadowUI() {
    if (hostEl && shadowRoot && cardEl) return true;
    const mountTarget = document.documentElement || document.body;
    if (!mountTarget) return false;

    const existing = document.getElementById(HOST_ID);
    if (existing) {
      existing.remove();
    }

    hostEl = createEl("div", null, {
      id: HOST_ID,
      "data-ag-cua-overlay": "1",
      "data-ag-cua-ignore": "true",
      "aria-hidden": "true",
    });
    hostEl.style.cssText =
      "all:initial;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483645;pointer-events:none;overflow:visible;display:none;";

    shadowRoot = hostEl.attachShadow({ mode: "open" });

    const styleEl = createEl("style");
    styleEl.textContent = buildStylesText();
    shadowRoot.appendChild(styleEl);

    cardEl = createEl("div", "ag-sp-card ag-sp-hidden", {
      role: "dialog",
      "aria-label": "Ask Antigravity about selection",
      "data-theme": resolveTheme(config.theme),
      "data-mode": "hidden",
    });
    cardEl.style.pointerEvents = "auto";

    // Compact Input Pill Bar
    compactBarEl = createEl("div", "ag-sp-compact-bar");
    compactBarEl.appendChild(buildGeminiSparkSvg(16));

    compactInputEl = createEl("input", "ag-sp-input", {
      type: "text",
      placeholder: "Ask about selection…",
      "aria-label": "Ask about selection",
      autocomplete: "off",
      spellcheck: "true",
    });

    compactSubmitBtn = createEl("button", "ag-sp-icon-btn ag-sp-send-btn", {
      type: "button",
      "aria-label": "Ask",
      title: "Ask",
      disabled: "true",
    });
    compactSubmitBtn.disabled = true;
    compactSubmitBtn.appendChild(buildIconSvg(14, "M12 19V5M6 11l6-6 6 6", { strokeWidth: 2.1 }));

    compactCloseBtn = createEl("button", "ag-sp-icon-btn ag-sp-close-btn", {
      type: "button",
      "aria-label": "Dismiss",
      title: "Dismiss",
    });
    compactCloseBtn.appendChild(buildIconSvg(13, "M6 6l12 12M18 6L6 18", { strokeWidth: 1.9 }));

    compactBarEl.appendChild(compactInputEl);
    compactBarEl.appendChild(compactSubmitBtn);
    compactBarEl.appendChild(compactCloseBtn);

    // Expanded Answer Card
    expandedWrapEl = createEl("div", "ag-sp-expanded ag-sp-hidden");

    const headerEl = createEl("div", "ag-sp-header");
    const headerTopEl = createEl("div", "ag-sp-header-top");
    headerTopEl.appendChild(buildGeminiSparkSvg(15));
    previewTextEl = createEl("div", "ag-sp-preview");
    expandedCloseBtn = createEl("button", "ag-sp-icon-btn ag-sp-close-btn", {
      type: "button",
      "aria-label": "Close",
      title: "Close",
    });
    expandedCloseBtn.appendChild(buildIconSvg(13, "M6 6l12 12M18 6L6 18", { strokeWidth: 1.9 }));
    headerTopEl.appendChild(previewTextEl);
    headerTopEl.appendChild(expandedCloseBtn);

    questionTextEl = createEl("div", "ag-sp-question");
    headerEl.appendChild(headerTopEl);
    headerEl.appendChild(questionTextEl);

    answerScrollEl = createEl("div", "ag-sp-body");
    thinkingEl = createEl("div", "ag-sp-thinking");
    thinkingEl.textContent = "Thinking…";
    answerMdEl = createEl("div", "ag-sp-md ag-sp-hidden");
    errorEl = createEl("div", "ag-sp-error ag-sp-hidden");

    answerScrollEl.appendChild(thinkingEl);
    answerScrollEl.appendChild(answerMdEl);
    answerScrollEl.appendChild(errorEl);

    footerEl = createEl("div", "ag-sp-footer");
    const actionsLeftEl = createEl("div", "ag-sp-actions-left");
    const actionsRightEl = createEl("div", "ag-sp-actions-right");

    statusHintEl = createEl("span", "ag-sp-status-hint");
    statusHintEl.textContent = "Answering…";

    copyBtn = createEl("button", "ag-sp-quiet-btn ag-sp-hidden", {
      type: "button",
      "aria-label": "Copy answer",
    });
    copyBtn.appendChild(buildCopyIconSvg());
    copyBtnLabelEl = createEl("span");
    copyBtnLabelEl.textContent = "Copy";
    copyBtn.appendChild(copyBtnLabelEl);

    stopBtn = createEl("button", "ag-sp-stop-btn", {
      type: "button",
      "aria-label": "Stop generating",
    });
    stopBtn.appendChild(buildStopIconSvg());
    const stopLabel = createEl("span");
    stopLabel.textContent = "Stop";
    stopBtn.appendChild(stopLabel);

    continueBtn = createEl("button", "ag-sp-quiet-btn ag-sp-hidden", {
      type: "button",
      "aria-label": "Continue in sidebar",
    });
    const contLabel = createEl("span");
    contLabel.textContent = "Continue in sidebar";
    continueBtn.appendChild(contLabel);
    continueBtn.appendChild(buildIconSvg(12, "M7 17L17 7M9 7h8v8", { strokeWidth: 1.85 }));

    actionsLeftEl.appendChild(statusHintEl);
    actionsLeftEl.appendChild(copyBtn);
    actionsRightEl.appendChild(stopBtn);
    actionsRightEl.appendChild(continueBtn);

    footerEl.appendChild(actionsLeftEl);
    footerEl.appendChild(actionsRightEl);

    expandedWrapEl.appendChild(headerEl);
    expandedWrapEl.appendChild(answerScrollEl);
    expandedWrapEl.appendChild(footerEl);

    cardEl.appendChild(compactBarEl);
    cardEl.appendChild(expandedWrapEl);
    shadowRoot.appendChild(cardEl);

    mountTarget.appendChild(hostEl);
    wireCardEvents();
    return true;
  }

  function wireCardEvents() {
    if (!cardEl) return;

    const markInteracting = () => {
      interactingWithPopup = true;
      setTimeout(() => {
        interactingWithPopup = false;
      }, 0);
    };

    cardEl.addEventListener?.("pointerdown", markInteracting);
    cardEl.addEventListener?.("mousedown", markInteracting);

    // Prevent page shortcuts (e.g. YouTube Space/J/K, GitHub `/`) from hijacking typing inside our input
    for (const keyEv of ["keydown", "keyup", "keypress"]) {
      cardEl.addEventListener?.(keyEv, (ev) => {
        if (keyEv === "keydown" && ev.key === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          closeAndCancel();
          return;
        }
        ev.stopPropagation();
      });
    }

    const syncSubmitDisabled = () => {
      const hasText = Boolean((compactInputEl.value || "").trim());
      compactSubmitBtn.disabled = !hasText;
      if (hasText) {
        compactSubmitBtn.removeAttribute?.("disabled");
      } else {
        compactSubmitBtn.setAttribute?.("disabled", "true");
      }
    };
    compactInputEl?.addEventListener?.("input", syncSubmitDisabled);
    compactInputEl?.addEventListener?.("change", syncSubmitDisabled);
    compactInputEl?.addEventListener?.("keyup", syncSubmitDisabled);

    compactInputEl?.addEventListener?.("keydown", (ev) => {
      if (ev.key === "Enter" && !ev.isComposing && !ev.shiftKey) {
        ev.preventDefault();
        submitQuestion();
      }
    });

    compactSubmitBtn?.addEventListener?.("mousedown", (ev) => ev.preventDefault());
    compactSubmitBtn?.addEventListener?.("click", () => submitQuestion());

    compactCloseBtn?.addEventListener?.("mousedown", (ev) => ev.preventDefault());
    compactCloseBtn?.addEventListener?.("click", () => dismissCompactPopup());

    expandedCloseBtn?.addEventListener?.("mousedown", (ev) => ev.preventDefault());
    expandedCloseBtn?.addEventListener?.("click", () => closeAndCancel());

    stopBtn?.addEventListener?.("mousedown", (ev) => ev.preventDefault());
    stopBtn?.addEventListener?.("click", () => cancelActiveStream());

    copyBtn?.addEventListener?.("mousedown", (ev) => ev.preventDefault());
    copyBtn?.addEventListener?.("click", () => copyCurrentAnswer());

    continueBtn?.addEventListener?.("mousedown", (ev) => ev.preventDefault());
    continueBtn?.addEventListener?.("click", () => continueInSidebar());
  }

  // =========================================================================
  // Pure-DOM Markdown Renderer (Zero HTML string parsing / 100% CSP safe)
  // =========================================================================

  function findNextInlineToken(str, fromIndex) {
    let best = null;
    const consider = (cand) => {
      if (!cand) return;
      if (!best || cand.start < best.start) best = cand;
    };

    // 1. Inline code `...`
    const codeStart = str.indexOf("`", fromIndex);
    if (codeStart !== -1) {
      const codeEnd = str.indexOf("`", codeStart + 1);
      if (codeEnd > codeStart + 1) {
        consider({ type: "code", start: codeStart, end: codeEnd + 1, inner: str.slice(codeStart + 1, codeEnd) });
      }
    }

    // 2. Literal <kbd>...</kbd>
    const kbdRe = /<kbd>([^<>\n]{1,40})<\/kbd>/gi;
    kbdRe.lastIndex = fromIndex;
    const kbdMatch = kbdRe.exec(str);
    if (kbdMatch) {
      consider({
        type: "kbd",
        start: kbdMatch.index,
        end: kbdMatch.index + kbdMatch[0].length,
        inner: kbdMatch[1],
      });
    }

    // 3. Bold **...**
    const boldRe = /\*\*([^\n*](?:[^\n]*?[^\n*])?)\*\*/g;
    boldRe.lastIndex = fromIndex;
    const boldMatch = boldRe.exec(str);
    if (boldMatch) {
      consider({
        type: "bold",
        start: boldMatch.index,
        end: boldMatch.index + boldMatch[0].length,
        inner: boldMatch[1],
      });
    }

    // 4. Safe Markdown link [label](https://...)
    const linkRe = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/gi;
    linkRe.lastIndex = fromIndex;
    const linkMatch = linkRe.exec(str);
    if (linkMatch) {
      consider({
        type: "link",
        start: linkMatch.index,
        end: linkMatch.index + linkMatch[0].length,
        inner: linkMatch[1],
        href: linkMatch[2],
      });
    }

    // 5. Italic *...* (not ** and not standalone multiplication asterisk)
    const italicRe = /(^|[\s(])\*([^\s*](?:[^\n*]*?[^\s*])?)\*(?=[\s).,!?:;]|$)/g;
    italicRe.lastIndex = fromIndex;
    const italicMatch = italicRe.exec(str);
    if (italicMatch) {
      const leadLen = italicMatch[1].length;
      consider({
        type: "italic",
        start: italicMatch.index + leadLen,
        end: italicMatch.index + italicMatch[0].length,
        inner: italicMatch[2],
      });
    }

    return best;
  }

  function appendInlineNodes(parent, lineText) {
    const str = String(lineText || "");
    let idx = 0;
    while (idx < str.length) {
      const tok = findNextInlineToken(str, idx);
      if (!tok) {
        appendText(parent, str.slice(idx));
        break;
      }
      if (tok.start > idx) {
        appendText(parent, str.slice(idx, tok.start));
      }
      if (tok.type === "code") {
        const codeEl = createEl("code");
        codeEl.textContent = tok.inner;
        parent.appendChild(codeEl);
      } else if (tok.type === "kbd") {
        const kbdEl = createEl("kbd");
        kbdEl.textContent = tok.inner;
        parent.appendChild(kbdEl);
      } else if (tok.type === "bold") {
        const strongEl = createEl("strong");
        appendInlineNodes(strongEl, tok.inner);
        parent.appendChild(strongEl);
      } else if (tok.type === "link") {
        const aEl = createEl("a", null, {
          href: tok.href,
          target: "_blank",
          rel: "noopener noreferrer",
        });
        appendInlineNodes(aEl, tok.inner);
        parent.appendChild(aEl);
      } else if (tok.type === "italic") {
        const emEl = createEl("em");
        appendInlineNodes(emEl, tok.inner);
        parent.appendChild(emEl);
      }
      idx = tok.end;
    }
  }

  function renderMarkdownDom(container, rawMarkdown) {
    clearEl(container);
    const src = String(rawMarkdown ?? "").replace(/\r\n/g, "\n");
    if (!src.trim()) return;

    const codeBlocks = [];
    let withTokens = src.replace(/```([a-zA-Z0-9_+-]*)[ \t]*\n([\s\S]*?)```/g, (_m, lang, code) => {
      const idx = codeBlocks.length;
      codeBlocks.push({ lang: lang || "", code: code.replace(/\n$/, "") });
      return `\n@@AG_SP_CODE_${idx}@@\n`;
    });

    // Handle streaming unclosed fenced code block cleanly
    withTokens = withTokens.replace(/```([a-zA-Z0-9_+-]*)[ \t]*\n([\s\S]*)$/g, (_m, lang, code) => {
      const idx = codeBlocks.length;
      codeBlocks.push({ lang: lang || "", code: code.replace(/\n$/, "") });
      return `\n@@AG_SP_CODE_${idx}@@\n`;
    });

    const lines = withTokens.split("\n");
    let activeList = null;
    let activeListTag = "";
    let paraBuffer = [];

    const flushPara = () => {
      if (paraBuffer.length === 0) return;
      const p = createEl("p");
      appendInlineNodes(p, paraBuffer.join(" "));
      container.appendChild(p);
      paraBuffer = [];
    };

    const flushList = () => {
      if (activeList) {
        container.appendChild(activeList);
        activeList = null;
        activeListTag = "";
      }
    };

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();

      const codeMatch = /^@@AG_SP_CODE_(\d+)@@$/.exec(trimmed);
      if (codeMatch) {
        flushPara();
        flushList();
        const block = codeBlocks[Number(codeMatch[1])];
        if (block) {
          const preEl = createEl("pre");
          const codeEl = createEl("code");
          codeEl.textContent = block.code;
          preEl.appendChild(codeEl);
          container.appendChild(preEl);
        }
        continue;
      }

      if (!trimmed) {
        flushPara();
        flushList();
        continue;
      }

      if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
        flushPara();
        flushList();
        container.appendChild(createEl("hr"));
        continue;
      }

      const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
      if (headingMatch) {
        flushPara();
        flushList();
        const tag = headingMatch[1].length <= 2 ? "h3" : "h4";
        const hEl = createEl(tag);
        appendInlineNodes(hEl, headingMatch[2]);
        container.appendChild(hEl);
        continue;
      }

      const quoteMatch = /^>\s?(.*)$/.exec(trimmed);
      if (quoteMatch) {
        flushPara();
        flushList();
        const bq = createEl("blockquote");
        appendInlineNodes(bq, quoteMatch[1]);
        container.appendChild(bq);
        continue;
      }

      const ulMatch = /^[-*•]\s+(.+)$/.exec(trimmed);
      if (ulMatch) {
        flushPara();
        if (activeListTag !== "ul") {
          flushList();
          activeList = createEl("ul");
          activeListTag = "ul";
        }
        const li = createEl("li");
        appendInlineNodes(li, ulMatch[1]);
        activeList.appendChild(li);
        continue;
      }

      const olMatch = /^\d+\.\s+(.+)$/.exec(trimmed);
      if (olMatch) {
        flushPara();
        if (activeListTag !== "ol") {
          flushList();
          activeList = createEl("ol");
          activeListTag = "ol";
        }
        const li = createEl("li");
        appendInlineNodes(li, olMatch[1]);
        activeList.appendChild(li);
        continue;
      }

      flushList();
      paraBuffer.push(trimmed);
    }

    flushPara();
    flushList();
  }

  // =========================================================================
  // Positioning & Viewport Clamping
  // =========================================================================

  function getSelectionBoundingRect(range) {
    if (!range) return null;
    try {
      if (typeof range.getBoundingClientRect === "function") {
        const r = range.getBoundingClientRect();
        if (r && (r.width > 0 || r.height > 0)) {
          return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
        }
      }
      if (typeof range.getClientRects === "function") {
        const rects = Array.from(range.getClientRects() || []).filter((r) => r && (r.width > 0 || r.height > 0));
        if (rects.length > 0) {
          let left = Infinity;
          let top = Infinity;
          let right = -Infinity;
          let bottom = -Infinity;
          for (const r of rects) {
            left = Math.min(left, r.left);
            top = Math.min(top, r.top);
            right = Math.max(right, r.right);
            bottom = Math.max(bottom, r.bottom);
          }
          return { left, top, right, bottom, width: right - left, height: bottom - top };
        }
      }
    } catch {}
    return { left: 24, top: 24, right: 224, bottom: 44, width: 200, height: 20 };
  }

  function positionCard(anchorRect) {
    if (!cardEl || mode === "hidden") return;
    const rect = anchorRect || activeAnchorRect || { left: 24, top: 24, right: 224, bottom: 44, width: 200, height: 20 };
    const vw = Math.max(240, window.innerWidth || document.documentElement?.clientWidth || 1024);
    const vh = Math.max(200, window.innerHeight || document.documentElement?.clientHeight || 768);

    const measured = typeof cardEl.getBoundingClientRect === "function" ? cardEl.getBoundingClientRect() : null;
    const fallbackW = mode === "input" ? Math.min(COMPACT_MAX_WIDTH, vw - VIEWPORT_MARGIN * 2) : Math.min(EXPANDED_MAX_WIDTH, vw - VIEWPORT_MARGIN * 2);
    const fallbackH = mode === "input" ? 40 : 180;

    const cardW = measured && measured.width > 20 ? measured.width : fallbackW;
    const cardH = measured && measured.height > 20 ? measured.height : fallbackH;

    const centerX = rect.left + rect.width / 2;
    let left = Math.round(centerX - cardW / 2);
    const maxLeft = Math.max(VIEWPORT_MARGIN, vw - cardW - VIEWPORT_MARGIN);
    left = Math.max(VIEWPORT_MARGIN, Math.min(maxLeft, left));

    // Clamp anchor Y slightly into viewport in case of tall selections spanning offscreen
    const clampedBottom = Math.max(VIEWPORT_MARGIN, Math.min(vh - VIEWPORT_MARGIN, rect.bottom));
    const clampedTop = Math.max(VIEWPORT_MARGIN, Math.min(vh - VIEWPORT_MARGIN, rect.top));

    let top = Math.round(clampedBottom + ANCHOR_GAP);
    if (top + cardH > vh - VIEWPORT_MARGIN) {
      const aboveTop = Math.round(clampedTop - ANCHOR_GAP - cardH);
      if (aboveTop >= VIEWPORT_MARGIN) {
        top = aboveTop;
      } else {
        const maxTop = Math.max(VIEWPORT_MARGIN, vh - cardH - VIEWPORT_MARGIN);
        top = Math.max(VIEWPORT_MARGIN, Math.min(maxTop, top));
      }
    }

    cardEl.style.left = `${left}px`;
    cardEl.style.top = `${top}px`;
  }

  // =========================================================================
  // Visibility & Mode Management
  // =========================================================================

  function setCardMode(nextMode) {
    mode = nextMode;
    if (!hostEl || !cardEl) return;

    if (nextMode === "hidden") {
      setClass(cardEl, "ag-sp-hidden", true);
      cardEl.setAttribute("data-mode", "hidden");
      hostEl.style.display = "none";
      hostEl.setAttribute("aria-hidden", "true");
      return;
    }

    applyTheme();
    hostEl.style.display = "block";
    hostEl.setAttribute("aria-hidden", "false");
    setClass(cardEl, "ag-sp-hidden", false);
    cardEl.setAttribute("data-mode", nextMode);

    const isInput = nextMode === "input";
    setClass(compactBarEl, "ag-sp-hidden", !isInput);
    setClass(expandedWrapEl, "ag-sp-hidden", isInput);

    if (!isInput) {
      const isStreaming = nextMode === "streaming";
      const isError = nextMode === "error";
      const hasAnswer = answerText.trim().length > 0;

      setClass(thinkingEl, "ag-sp-hidden", !isStreaming || hasAnswer);
      setClass(answerMdEl, "ag-sp-hidden", !hasAnswer);
      setClass(errorEl, "ag-sp-hidden", !isError);

      setClass(statusHintEl, "ag-sp-hidden", !isStreaming);
      setClass(stopBtn, "ag-sp-hidden", !isStreaming);
      setClass(copyBtn, "ag-sp-hidden", isStreaming || !hasAnswer);
      setClass(continueBtn, "ag-sp-hidden", isStreaming || !activeSessionId);
      setClass(footerEl, "ag-sp-hidden", isError && !hasAnswer && !activeSessionId);
    }
  }

  function showCompactPopup(selectionText, range, anchorRect) {
    if (!ensureShadowUI()) return;
    activeSelectionText = selectionText;
    activeRange = range;
    activeAnchorRect = anchorRect;

    compactInputEl.value = "";
    compactSubmitBtn.disabled = true;
    compactSubmitBtn.setAttribute?.("disabled", "true");

    setCardMode("input");
    positionCard(anchorRect);
    // Intentionally do NOT call compactInputEl.focus() so Cmd+C / page focus is untouched.
  }

  function hidePopupQuietly() {
    if (mode === "hidden") return;
    if (isFocusInsidePopup()) {
      try {
        compactInputEl?.blur?.();
      } catch {}
    }
    setCardMode("hidden");
    activeRange = null;
  }

  function dismissCompactPopup() {
    dismissedSelectionText = activeSelectionText;
    hidePopupQuietly();
  }

  function closeActivePort() {
    if (!activePort) return;
    const p = activePort;
    activePort = null;
    try {
      p.disconnect();
    } catch {}
  }

  function cancelActiveStream() {
    const reqId = activeRequestId;
    if (activePort && reqId) {
      try {
        activePort.postMessage({ type: "cancel", requestId: reqId });
      } catch {}
    }
    activeRequestId = "";
    closeActivePort();

    if (mode === "streaming") {
      if (answerText.trim().length > 0) {
        setCardMode("answer");
      } else {
        errorEl.textContent = "Stopped.";
        setCardMode("error");
      }
      positionCard(activeAnchorRect);
    }
  }

  function closeAndCancel() {
    if (mode === "streaming") {
      const reqId = activeRequestId;
      if (activePort && reqId) {
        try {
          activePort.postMessage({ type: "cancel", requestId: reqId });
        } catch {}
      }
    }
    activeRequestId = "";
    activeSessionId = "";
    answerText = "";
    closeActivePort();
    dismissedSelectionText = activeSelectionText;
    hidePopupQuietly();
  }

  // =========================================================================
  // Inline Ask Streaming & Actions
  // =========================================================================

  function makeRequestId() {
    try {
      if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return `inline-${crypto.randomUUID()}`;
      }
    } catch {}
    return `inline-${Date.now()}-${++reqSeq}`;
  }

  function formatSelectionPreview(text) {
    const compact = String(text || "").replace(/\s+/g, " ").trim();
    return compact ? `"${compact}"` : "";
  }

  function submitQuestion() {
    if (!compactInputEl || mode === "streaming") return;
    const question = String(compactInputEl.value || "").trim();
    if (!question || !activeSelectionText) return;
    if (config.policy === "block") {
      closeAndCancel();
      return;
    }

    // Cancel any lingering previous stream before starting a new one
    closeActivePort();
    activeRequestId = makeRequestId();
    activeSessionId = "";
    answerText = "";

    // Notify background that inline ask consumed the live selection so sidebar drops unused chip
    sendRuntimeMessage({ type: "selection:inlineUsed" });

    // Transition UI immediately to expanded streaming card
    previewTextEl.textContent = formatSelectionPreview(activeSelectionText);
    questionTextEl.textContent = question;
    thinkingEl.textContent = "Thinking…";
    clearEl(answerMdEl);
    errorEl.textContent = "";
    copyBtnLabelEl.textContent = "Copy";
    setClass(copyBtn, "is-copied", false);

    setCardMode("streaming");
    positionCard(activeAnchorRect);

    const port = connectRuntimePort(INLINE_PORT_NAME);
    if (!port) {
      errorEl.textContent = "Antigravity extension is unavailable. Reload this tab to reconnect.";
      setCardMode("error");
      positionCard(activeAnchorRect);
      return;
    }

    activePort = port;
    const reqId = activeRequestId;

    port.onMessage?.addListener?.((msg) => {
      if (!msg || typeof msg !== "object") return;
      if (msg.requestId && msg.requestId !== activeRequestId) return;

      if (msg.type === "thinking") {
        if (mode === "streaming" && !answerText.trim()) {
          thinkingEl.textContent = "Thinking…";
          setClass(thinkingEl, "ag-sp-hidden", false);
        }
        return;
      }

      if (msg.type === "delta") {
        const chunk = typeof msg.text === "string" ? msg.text : "";
        if (!chunk) return;
        const wasNearBottom =
          answerScrollEl.scrollHeight - answerScrollEl.scrollTop - answerScrollEl.clientHeight < 36;
        answerText += chunk;
        renderMarkdownDom(answerMdEl, answerText);
        setCardMode("streaming");
        if (wasNearBottom) {
          answerScrollEl.scrollTop = answerScrollEl.scrollHeight;
        }
        positionCard(activeAnchorRect);
        return;
      }

      if (msg.type === "done") {
        if (typeof msg.fullText === "string" && msg.fullText.length > 0) {
          answerText = msg.fullText;
        }
        if (msg.sessionId) {
          activeSessionId = String(msg.sessionId);
        }
        if (answerText.trim().length > 0) {
          renderMarkdownDom(answerMdEl, answerText);
        } else {
          answerText = "No response received.";
          renderMarkdownDom(answerMdEl, answerText);
        }
        activeRequestId = "";
        closeActivePort();
        setCardMode("answer");
        positionCard(activeAnchorRect);
        return;
      }

      if (msg.type === "error") {
        activeRequestId = "";
        closeActivePort();
        errorEl.textContent = String(msg.error || "Unable to answer selection right now.");
        setCardMode("error");
        positionCard(activeAnchorRect);
      }
    });

    port.onDisconnect?.addListener?.(() => {
      if (activePort !== port) return;
      activePort = null;
      if (mode === "streaming" && activeRequestId === reqId) {
        activeRequestId = "";
        if (answerText.trim().length > 0) {
          setCardMode("answer");
        } else {
          errorEl.textContent = "Connection closed before a response completed.";
          setCardMode("error");
        }
        positionCard(activeAnchorRect);
      }
    });

    try {
      port.postMessage({
        type: "ask",
        requestId: reqId,
        question,
        selectionText: activeSelectionText,
        pageUrl: location.href,
        pageTitle: document.title || "",
      });
    } catch {
      activeRequestId = "";
      closeActivePort();
      errorEl.textContent = "Failed to send request to Antigravity.";
      setCardMode("error");
      positionCard(activeAnchorRect);
    }
  }

  async function copyCurrentAnswer() {
    const text = answerText.trim();
    if (!text) return;
    let copied = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {}

    if (!copied) {
      try {
        const ta = createEl("textarea");
        ta.value = text;
        ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;";
        shadowRoot?.appendChild(ta);
        ta.select();
        copied = document.execCommand?.("copy") || false;
        ta.remove();
      } catch {}
    }

    if (copied && copyBtnLabelEl) {
      clearTimeout(copyResetTimer);
      copyBtnLabelEl.textContent = "Copied";
      setClass(copyBtn, "is-copied", true);
      copyResetTimer = setTimeout(() => {
        if (copyBtnLabelEl) copyBtnLabelEl.textContent = "Copy";
        setClass(copyBtn, "is-copied", false);
      }, 1500);
    }
  }

  async function continueInSidebar() {
    if (!activeSessionId) return;
    const sessionId = activeSessionId;
    const res = await sendRuntimeMessage({ type: "selection:openInSidebar", sessionId });
    if (!res || res.ok === false) {
      errorEl.textContent = String(
        res?.error || "Could not open Antigravity Side Panel automatically. Click the extension icon to continue.",
      );
      setCardMode("error");
      positionCard(activeAnchorRect);
      return;
    }
    closeAndCancel();
  }

  // =========================================================================
  // Guardrails & Selection Evaluation
  // =========================================================================

  function isElementPickerActive() {
    return Boolean(document.getElementById(PICKER_ROOT_ID));
  }

  function isNodeInsideOwnHost(node) {
    if (!node || !hostEl) return false;
    if (node === hostEl) return true;
    try {
      if (hostEl.contains?.(node)) return true;
      if (typeof node.getRootNode === "function" && node.getRootNode() === shadowRoot) return true;
    } catch {}
    return false;
  }

  function isEventInsideOwnHost(ev) {
    if (!ev || !hostEl) return false;
    try {
      if (typeof ev.composedPath === "function") {
        const path = ev.composedPath();
        if (path.includes(hostEl) || (shadowRoot && path.includes(shadowRoot)) || (cardEl && path.includes(cardEl))) {
          return true;
        }
      }
    } catch {}
    return isNodeInsideOwnHost(ev.target);
  }

  function isFocusInsidePopup() {
    if (!hostEl) return false;
    try {
      if (document.activeElement === hostEl) return true;
      if (shadowRoot && shadowRoot.activeElement) return true;
    } catch {}
    return false;
  }

  function isNodeEditable(node) {
    let cur = node && node.nodeType === 3 ? node.parentElement : node;
    while (cur && cur.nodeType === 1) {
      const tag = String(cur.tagName || "").toUpperCase();
      if (tag === "INPUT" || tag === "TEXTAREA") return true;
      const ceAttr = typeof cur.getAttribute === "function" ? cur.getAttribute("contenteditable") : null;
      if (ceAttr !== null && ceAttr !== undefined) {
        const lower = String(ceAttr).toLowerCase();
        if (lower === "false") return false;
        if (lower === "" || lower === "true" || lower === "plaintext-only") return true;
      }
      if (cur.isContentEditable === true) return true;
      if (cur.parentElement) {
        cur = cur.parentElement;
      } else if (typeof cur.getRootNode === "function") {
        const root = cur.getRootNode();
        cur = root && root.host ? root.host : null;
      } else {
        cur = null;
      }
    }
    return false;
  }

  function isTextControlActiveWithSelection(sel) {
    const active = document.activeElement;
    if (!active || active.nodeType !== 1) return false;
    const tag = String(active.tagName || "").toUpperCase();
    if (tag !== "INPUT" && tag !== "TEXTAREA") return false;
    try {
      if (typeof active.selectionStart === "number" && typeof active.selectionEnd === "number") {
        if (active.selectionStart !== active.selectionEnd) {
          if (!sel || sel.rangeCount === 0) return true;
          const r = sel.getRangeAt(0);
          const rangeText = typeof r?.toString === "function" ? r.toString() : "";
          if (!rangeText || sel.anchorNode === active || sel.anchorNode === active.parentNode) {
            return true;
          }
        }
      }
    } catch {}
    return false;
  }

  function getValidPageSelection(sourceEvent) {
    if (isElementPickerActive()) return null;
    if (sourceEvent && isNodeEditable(sourceEvent.target)) return null;

    const sel = typeof window.getSelection === "function" ? window.getSelection() : null;
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;

    if (isNodeInsideOwnHost(sel.anchorNode) || isNodeInsideOwnHost(sel.focusNode)) return null;
    if (isNodeEditable(sel.anchorNode) || isNodeEditable(sel.focusNode)) return null;
    if (isTextControlActiveWithSelection(sel)) return null;

    const raw = typeof sel.toString === "function" ? sel.toString() : "";
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (trimmed.replace(/\s+/g, "").length < MIN_NON_WS_CHARS) return null;

    const text = trimmed.slice(0, MAX_SELECTION_CHARS);
    const range = sel.getRangeAt(0);
    const rect = getSelectionBoundingRect(range);
    return { text, range, rect };
  }

  async function evaluateSelection(source, sourceEvent) {
    if (!configLoaded) {
      await configPromise;
    }

    if (config.policy === "block" || isElementPickerActive()) {
      if (mode !== "hidden") closeAndCancel();
      return;
    }

    if (isFocusInsidePopup() || interactingWithPopup) {
      return;
    }

    const valid = getValidPageSelection(sourceEvent);
    if (!valid) {
      if (mode === "input") {
        hidePopupQuietly();
      }
      return;
    }

    // Avoid reopening from a trailing selectionchange if user just dismissed this selection
    if (source === "selectionchange") {
      if (valid.text === dismissedSelectionText) return;
      if (valid.text === lastSentSelectionText && mode !== "hidden") return;
    }

    // Do not clobber an active streaming response on accidental selectionchange
    if (mode === "streaming" && source === "selectionchange") return;

    lastSentSelectionText = valid.text;
    dismissedSelectionText = "";

    // Always sync selection to this tab's sidebar unless site policy is "block"
    sendRuntimeMessage({
      type: "selection:changed",
      text: valid.text,
      url: location.href,
      title: document.title || "",
    });

    // If user disabled floating popup in Settings, keep sidebar tagging working without showing popup
    if (config.enabled === false) {
      if (mode === "input") hidePopupQuietly();
      return;
    }

    // If an old finished answer/error card was sitting open and user highlighted new text, reset cleanly to compact bar
    if (mode === "streaming") {
      cancelActiveStream();
    }
    showCompactPopup(valid.text, valid.range, valid.rect);
  }

  function scheduleEvaluation(source, delayMs, sourceEvent) {
    const priority = source === "selectionchange" ? 1 : 2;
    if (evalTimer && evalPriority > priority) {
      return;
    }
    clearTimeout(evalTimer);
    evalPriority = priority;
    evalTimer = setTimeout(() => {
      evalTimer = null;
      evalPriority = 0;
      evaluateSelection(source, sourceEvent);
    }, delayMs);
  }

  // =========================================================================
  // Config Synchronization
  // =========================================================================

  function applyConfigPayload(rawCfg) {
    if (!rawCfg || typeof rawCfg !== "object") return;
    const src = rawCfg.config && typeof rawCfg.config === "object" ? rawCfg.config : rawCfg;

    if (typeof src.enabled === "boolean") {
      config.enabled = src.enabled;
    } else if (typeof src.inlineSelectionPopup === "boolean") {
      config.enabled = src.inlineSelectionPopup;
    }
    if (typeof src.policy === "string" && src.policy) {
      config.policy = src.policy;
    }
    if (typeof src.theme === "string" && src.theme) {
      config.theme = src.theme;
    }
    if (src.tabId !== undefined) {
      config.tabId = src.tabId;
    }

    applyTheme();

    if (config.policy === "block") {
      lastSentSelectionText = "";
      dismissedSelectionText = "";
      closeAndCancel();
      return;
    }

    if (config.enabled === false && mode !== "hidden") {
      closeAndCancel();
    }
  }

  async function refreshConfig() {
    const res = await sendRuntimeMessage({ type: "selection:getConfig" });
    if (res && typeof res === "object") {
      applyConfigPayload(res);
    }
    configLoaded = true;
  }

  const configPromise = refreshConfig();

  try {
    const rt = getChromeRuntime();
    rt?.onMessage?.addListener?.((msg) => {
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "selection:configUpdated") {
        configLoaded = true;
        applyConfigPayload(msg);
      }
    });
  } catch {}

  try {
    if (typeof window.matchMedia === "function") {
      const mql = window.matchMedia("(prefers-color-scheme: dark)");
      mql?.addEventListener?.("change", () => {
        const t = String(config.theme || "").toLowerCase();
        if (t === "system" || t === "auto") {
          applyTheme();
        }
      });
    }
  } catch {}

  // =========================================================================
  // Global Webpage Event Listeners
  // =========================================================================

  function getCurrentSelectionSignature() {
    try {
      const sel = typeof window.getSelection === "function" ? window.getSelection() : null;
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return "";
      const txt = typeof sel.toString === "function" ? sel.toString().trim().slice(0, MAX_SELECTION_CHARS) : "";
      if (!txt) return "";
      const r = sel.getRangeAt(0);
      return `${txt}::${r?.startOffset ?? ""}:${r?.endOffset ?? ""}`;
    } catch {
      return "";
    }
  }

  const onPointerDown = (ev) => {
    if (isEventInsideOwnHost(ev)) {
      interactingWithPopup = true;
      pointerDownSnapshot = null;
      return;
    }
    isPointerDown = true;
    dismissedSelectionText = "";
    pointerDownSnapshot = {
      wasVisible: mode !== "hidden",
      sig: getCurrentSelectionSignature(),
      x: typeof ev.clientX === "number" ? ev.clientX : null,
      y: typeof ev.clientY === "number" ? ev.clientY : null,
    };
    if (mode === "input") {
      hidePopupQuietly();
    }
  };

  const onPointerUp = (ev) => {
    isPointerDown = false;
    if (isEventInsideOwnHost(ev)) {
      pointerDownSnapshot = null;
      setTimeout(() => {
        interactingWithPopup = false;
      }, 0);
      return;
    }
    interactingWithPopup = false;
    const snap = pointerDownSnapshot;
    pointerDownSnapshot = null;

    if (snap && snap.wasVisible) {
      const sameSig = snap.sig && snap.sig === getCurrentSelectionSignature();
      const dx = snap.x !== null && typeof ev.clientX === "number" ? Math.abs(ev.clientX - snap.x) : 0;
      const dy = snap.y !== null && typeof ev.clientY === "number" ? Math.abs(ev.clientY - snap.y) : 0;
      const isMultiClick = typeof ev.detail === "number" && ev.detail >= 2;
      if (sameSig && dx <= 4 && dy <= 4 && !isMultiClick) {
        return;
      }
    }

    scheduleEvaluation("pointer", 20, ev);
  };

  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("mousedown", onPointerDown, true);
  document.addEventListener("pointerup", onPointerUp, true);
  document.addEventListener("mouseup", onPointerUp, true);
  document.addEventListener(
    "pointercancel",
    () => {
      isPointerDown = false;
      interactingWithPopup = false;
    },
    true,
  );

  document.addEventListener(
    "keyup",
    (ev) => {
      if (isEventInsideOwnHost(ev) || isFocusInsidePopup()) return;
      if (ev.key === "Escape") return;
      const isSelectionKey =
        ev.shiftKey ||
        ((ev.metaKey || ev.ctrlKey) && String(ev.key || "").toLowerCase() === "a");
      if (!isSelectionKey) return;
      scheduleEvaluation("keyboard", 40, ev);
    },
    true,
  );

  document.addEventListener("selectionchange", () => {
    if (isPointerDown || interactingWithPopup || isFocusInsidePopup()) return;
    scheduleEvaluation("selectionchange", 140);
  });

  document.addEventListener(
    "keydown",
    (ev) => {
      if (mode === "hidden") return;
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        closeAndCancel();
      }
    },
    true,
  );

  window.addEventListener("blur", () => {
    if (mode === "input" && !interactingWithPopup && compactInputEl && !compactInputEl.value.trim()) {
      hidePopupQuietly();
    }
  });

  window.addEventListener(
    "scroll",
    (ev) => {
      if (mode === "hidden") return;
      if (ev && isEventInsideOwnHost(ev)) return;
      if (mode === "input" && activeRange) {
        activeAnchorRect = getSelectionBoundingRect(activeRange);
        positionCard(activeAnchorRect);
      }
    },
    { capture: true, passive: true },
  );

  window.addEventListener("resize", () => {
    if (mode === "hidden") return;
    if (mode === "input" && activeRange) {
      activeAnchorRect = getSelectionBoundingRect(activeRange);
    }
    positionCard(activeAnchorRect);
  });
})();
