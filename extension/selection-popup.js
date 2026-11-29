(() => {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (window.__agSelectionPopupInstalled) return;

  const HOST_ID = "__ag-selection-popup-host";
  const ANN_HOST_ID = "__ag-annotation-host";
  const PICKER_ROOT_ID = "__ag-element-picker-root";
  const INLINE_PORT_NAME = "ag-inline-ask";
  const SP_SINGLETON_EVENT = "__ag_sp_singleton__";
  const SP_TOKEN_ATTR = "data-ag-sp-token";
  const SPATIAL_SYNC_EVENT = "__ag_spatial_sync__";
  const SP_RECT_ATTR = "data-ag-sp-rect";
  const ANN_RECTS_ATTR = "data-ag-ann-rects";
  const MIN_NON_WS_CHARS = 2;
  const MAX_SELECTION_CHARS = 2400;
  const VIEWPORT_MARGIN = 12;
  const ANCHOR_GAP = 10;
  const COMPACT_MAX_WIDTH = 300;
  const EXPANDED_MAX_WIDTH = 368;
  const CONFIG_TIMEOUT_MS = 500;
  const CONFIG_RETRY_DELAY_MS = 1800;
  const MAX_CONFIG_RETRIES = 4;
  const DEFAULT_CONFIG_FALLBACK = { enabled: true, policy: "allow", theme: "light" };

  const SVG_NS = "http://www.w3.org/2000/svg";
  const instanceToken = `agsp-${Math.random().toString(36).slice(2, 10)}-${Date.now()}`;

  function removeOrphanHosts(keepEl = null) {
    try {
      const nodes = document.querySelectorAll?.('#__ag-selection-popup-host, [data-ag-sp-host="1"]') || [];
      for (const el of nodes) {
        if (el && el !== keepEl) {
          try {
            el.remove?.();
          } catch {}
        }
      }
    } catch {}
    try {
      let guard = 0;
      let existing = document.getElementById(HOST_ID);
      while (existing && existing !== keepEl && guard++ < 16) {
        existing.remove?.();
        const next = document.getElementById(HOST_ID);
        if (next === existing) break;
        existing = next;
      }
    } catch {}
  }

  function broadcastSingletonTakeover() {
    try {
      document.documentElement?.setAttribute?.(SP_TOKEN_ATTR, instanceToken);
      if (typeof Event === "function" && typeof document.dispatchEvent === "function") {
        document.dispatchEvent(new Event(SP_SINGLETON_EVENT));
      }
    } catch {}
  }

  function publishSpatialRect(visible, rect = null) {
    try {
      const rootEl = document.documentElement;
      if (!rootEl) return;
      if (visible && rect && Number.isFinite(rect.left) && Number.isFinite(rect.top) && Number.isFinite(rect.width) && Number.isFinite(rect.height)) {
        rootEl.setAttribute?.(
          SP_RECT_ATTR,
          JSON.stringify({
            visible: true,
            mode,
            left: Math.round(rect.left),
            top: Math.round(rect.top),
            right: Math.round(rect.left + rect.width),
            bottom: Math.round(rect.top + rect.height),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          }),
        );
      } else {
        rootEl.removeAttribute?.(SP_RECT_ATTR);
      }
      if (typeof Event === "function" && typeof document.dispatchEvent === "function") {
        document.dispatchEvent(new Event(SPATIAL_SYNC_EVENT));
      }
    } catch {}
  }

  function getActiveAnnotationRects() {
    try {
      const annHost = document.getElementById(ANN_HOST_ID);
      if (!annHost || !annHost.isConnected || annHost.style?.display === "none") return [];
      const raw = document.documentElement?.getAttribute?.(ANN_RECTS_ATTR);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter((r) => r && Number.isFinite(r.left) && Number.isFinite(r.top) && Number.isFinite(r.right) && Number.isFinite(r.bottom))
        : [];
    } catch {
      return [];
    }
  }

  function getChromeRuntime() {
    try {
      return typeof chrome !== "undefined" && chrome.runtime ? chrome.runtime : null;
    } catch {
      return null;
    }
  }

  // Remove any orphaned popup left behind by a previous extension version before installing.
  removeOrphanHosts();

  const initialRt = getChromeRuntime();
  const bootedWithRuntimeId = Boolean(initialRt && typeof initialRt.id === "string" && initialRt.id.length > 0);
  if (!initialRt || ("id" in initialRt && !initialRt.id) || typeof initialRt.sendMessage !== "function") {
    return;
  }

  broadcastSingletonTakeover();
  window.__agSelectionPopupInstalled = true;

  let config = {
    enabled: true,
    policy: "allow",
    theme: "light",
    tabId: null,
  };
  let configLoaded = false;
  let configHydrated = false;
  let configInFlight = null;
  let configTimeoutTimer = null;
  let configRetryTimer = null;
  let configRetryCount = 0;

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
  let headerEl = null;
  let previewTextEl = null;
  let newInlineThreadBtn = null;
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
  let isDraggingPopup = false;
  let isUserDragged = false;
  let draggedPos = null;
  let activeDragCleanup = null;
  let lastDragEndTs = 0;
  let interactingWithPopup = false;
  let interactingResetTimer = null;
  let pointerDownSnapshot = null;
  let evalTimer = null;
  let evalPriority = 0; // 0 = none, 1 = selectionchange, 2 = keyboard/pointer
  let copyResetTimer = null;
  let sparkUidCounter = 0;
  let reqSeq = 0;
  let contextInvalidated = false;

  let activeSelectionText = "";
  let activeRange = null;
  let activeAnchorRect = null;
  let lastSentSelectionText = "";
  let lastShownSignature = "";
  let lastSentAt = 0;
  let dismissedSelectionText = "";

  let activePort = null;
  let activeRequestId = "";
  let activeSessionId = "";
  let inlineThreadSessionId = "";
  let inlineTurnCount = 0;
  let forceNextInlineNewThread = false;
  let answerText = "";
  let activeTheme = "light";

  const listenerCleanups = [];
  const nodeIdentityMap = typeof WeakMap === "function" ? new WeakMap() : null;
  let nextNodeIdentity = 1;

  function registerListener(target, type, fn, opts) {
    if (!target || typeof target.addEventListener !== "function") return;
    target.addEventListener(type, fn, opts);
    listenerCleanups.push(() => {
      try {
        target.removeEventListener?.(type, fn, opts);
      } catch {}
    });
  }

  registerListener(document, SP_SINGLETON_EVENT, () => {
    try {
      const activeTok = document.documentElement?.getAttribute?.(SP_TOKEN_ATTR);
      if (activeTok && activeTok !== instanceToken) {
        teardownInvalidated();
      }
    } catch {}
  });

  function isRuntimeContextInvalidated() {
    if (contextInvalidated) return true;
    const rt = getChromeRuntime();
    if (!rt) return true;
    try {
      const id = rt.id;
      if (bootedWithRuntimeId && !id) return true;
      if ("id" in rt && !id) return true;
    } catch {
      return true;
    }
    if (typeof rt.sendMessage !== "function") return true;
    return false;
  }

  function teardownInvalidated() {
    if (contextInvalidated) return;
    contextInvalidated = true;

    if (activeDragCleanup) {
      try {
        activeDragCleanup();
      } catch {}
      activeDragCleanup = null;
    }
    isDraggingPopup = false;
    isUserDragged = false;
    draggedPos = null;

    clearTimeout(evalTimer);
    evalTimer = null;
    evalPriority = 0;
    clearTimeout(copyResetTimer);
    copyResetTimer = null;
    clearTimeout(configTimeoutTimer);
    configTimeoutTimer = null;
    clearTimeout(configRetryTimer);
    configRetryTimer = null;
    clearTimeout(interactingResetTimer);
    interactingResetTimer = null;

    isPointerDown = false;
    interactingWithPopup = false;
    pointerDownSnapshot = null;
    mode = "hidden";
    activeRange = null;
    activeRequestId = "";
    activeSessionId = "";
    inlineThreadSessionId = "";
    inlineTurnCount = 0;

    closeActivePort();
    publishSpatialRect(false);

    while (listenerCleanups.length > 0) {
      const cleanup = listenerCleanups.pop();
      try {
        cleanup();
      } catch {}
    }

    if (hostEl) {
      try {
        hostEl.remove?.();
      } catch {}
    }
    hostEl = null;
    shadowRoot = null;
    cardEl = null;
    headerEl = null;

    try {
      window.__agSelectionPopupInstalled = false;
    } catch {}
  }

  function guardContextAlive() {
    if (isRuntimeContextInvalidated()) {
      teardownInvalidated();
      return false;
    }
    return true;
  }

  async function sendRuntimeMessage(msg) {
    if (!guardContextAlive()) return null;
    try {
      const rt = getChromeRuntime();
      if (!rt || typeof rt.sendMessage !== "function") return null;
      const result = rt.sendMessage(msg);
      if (result && typeof result.then === "function") {
        return await result;
      }
      return result ?? null;
    } catch (err) {
      const text = String(err?.message || err || "");
      if (/invalidated/i.test(text) || isRuntimeContextInvalidated()) {
        teardownInvalidated();
      }
      return null;
    }
  }

  function connectRuntimePort(name) {
    if (!guardContextAlive()) return null;
    try {
      const rt = getChromeRuntime();
      if (!rt || typeof rt.connect !== "function") return null;
      return rt.connect({ name });
    } catch (err) {
      const text = String(err?.message || err || "");
      if (/invalidated/i.test(text) || isRuntimeContextInvalidated()) {
        teardownInvalidated();
      }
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

      @keyframes agSpPillEnter {
        from {
          opacity: 0.92;
          transform: translateY(4px) scale(0.975);
        }
        to {
          opacity: 1;
          transform: translateY(0) scale(1);
        }
      }

      @keyframes agSpCardEnter {
        from {
          opacity: 0.92;
          transform: translateY(5px) scale(0.98);
        }
        to {
          opacity: 1;
          transform: translateY(0) scale(1);
        }
      }

      .ag-sp-card {
        all: initial;
        --font-serif: ui-serif, "New York", "Charter", "Iowan Old Style", Georgia, serif;
        --font-sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif;
        --font-mono: ui-monospace, "SF Mono", Menlo, Monaco, monospace;
        --sp-ease-spring: cubic-bezier(0.16, 1, 0.3, 1);
        --sp-ease-standard: cubic-bezier(0.2, 0, 0, 1);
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
        background: var(--sp-card-bg);
        border: none;
        box-shadow: var(--sp-shadow);
        user-select: text;
        transform-origin: top center;
        transition:
          opacity 140ms var(--sp-ease-standard),
          box-shadow 180ms var(--sp-ease-standard);
      }

      .ag-sp-card *,
      .ag-sp-card *::before,
      .ag-sp-card *::after {
        box-sizing: border-box;
      }

      .ag-sp-card[data-theme="dark"] {
        color-scheme: dark;
        --sp-bg: #22242C;
        --sp-pill-bg: #22242C;
        --sp-card-bg: #22242C;
        --sp-bg-elevated: #2A2D36;
        --sp-bg-subtle: rgba(255, 255, 255, 0.055);
        --sp-bg-hover: rgba(255, 255, 255, 0.085);
        --sp-bg-chip: rgba(255, 255, 255, 0.075);
        --sp-kbd-bg: rgba(255, 255, 255, 0.09);
        --sp-kbd-shadow: 0 1px 2px rgba(0, 0, 0, 0.35);
        --sp-text: #E7E8EE;
        --sp-text-strong: #F4F5F8;
        --sp-text-secondary: #B9BECB;
        --sp-text-muted: #9499A8;
        --sp-text-dim: #868B9A;
        --sp-accent: #E48D70;
        --sp-accent-soft: rgba(217, 119, 87, 0.14);
        --sp-accent-border: rgba(217, 119, 87, 0.45);
        --sp-link-underline: rgba(228, 141, 112, 0.38);
        --sp-caret: #D97757;
        --sp-send-ink: #F2F1EE;
        --sp-shadow-pill:
          0 2px 6px rgba(0, 0, 0, 0.42),
          0 8px 22px rgba(0, 0, 0, 0.54),
          0 18px 46px rgba(0, 0, 0, 0.72);
        --sp-shadow-pill-focus:
          0 3px 8px rgba(0, 0, 0, 0.48),
          0 10px 26px rgba(0, 0, 0, 0.60),
          0 22px 54px rgba(0, 0, 0, 0.78);
        --sp-shadow:
          0 3px 10px rgba(0, 0, 0, 0.46),
          0 12px 32px rgba(0, 0, 0, 0.56),
          0 24px 60px rgba(0, 0, 0, 0.76);
        --sp-shadow-drag:
          0 6px 16px rgba(0, 0, 0, 0.54),
          0 18px 44px rgba(0, 0, 0, 0.66),
          0 32px 72px rgba(0, 0, 0, 0.84);
        --sp-grabber: rgba(255, 255, 255, 0.16);
        --sp-grabber-hover: rgba(255, 255, 255, 0.34);
        --sp-shimmer-base: #838998;
        --sp-shimmer-peak: #F4F5F8;
        --sp-danger: #F87171;
        --sp-ok: #4ADE80;
        --sp-scroll-thumb: rgba(148, 153, 168, 0.28);
      }

      .ag-sp-card[data-theme="light"] {
        color-scheme: light;
        --sp-bg: #FAF9F5;
        --sp-pill-bg: #FFFFFF;
        --sp-card-bg: #FFFFFF;
        --sp-bg-elevated: #FFFFFF;
        --sp-bg-subtle: #F5F2EB;
        --sp-bg-hover: rgba(31, 30, 29, 0.055);
        --sp-bg-chip: rgba(31, 30, 29, 0.048);
        --sp-kbd-bg: rgba(31, 30, 29, 0.048);
        --sp-kbd-shadow: none;
        --sp-text: #1F1E1D;
        --sp-text-strong: #141312;
        --sp-text-secondary: #656159;
        --sp-text-muted: #726D64;
        --sp-text-dim: #7B766C;
        --sp-accent: #B45232;
        --sp-accent-soft: rgba(201, 100, 66, 0.11);
        --sp-accent-border: rgba(201, 100, 66, 0.45);
        --sp-link-underline: rgba(180, 82, 50, 0.36);
        --sp-caret: #C96442;
        --sp-send-ink: #1F1E1D;
        --sp-shadow-pill:
          0 1px 4px rgba(20, 18, 15, 0.05),
          0 4px 12px rgba(20, 18, 15, 0.07),
          0 14px 36px rgba(20, 18, 15, 0.12);
        --sp-shadow-pill-focus:
          0 2px 6px rgba(20, 18, 15, 0.065),
          0 6px 16px rgba(20, 18, 15, 0.09),
          0 18px 44px rgba(20, 18, 15, 0.15);
        --sp-shadow:
          0 3px 10px rgba(20, 18, 15, 0.06),
          0 14px 40px rgba(20, 18, 15, 0.13);
        --sp-shadow-drag:
          0 6px 16px rgba(20, 18, 15, 0.09),
          0 22px 54px rgba(20, 18, 15, 0.20);
        --sp-grabber: rgba(31, 30, 29, 0.14);
        --sp-grabber-hover: rgba(31, 30, 29, 0.32);
        --sp-shimmer-base: #726D64;
        --sp-shimmer-peak: #1F1E1D;
        --sp-danger: #C82828;
        --sp-ok: #15803D;
        --sp-scroll-thumb: rgba(101, 97, 89, 0.22);
      }

      .ag-sp-hidden {
        display: none !important;
      }

      /* Compact Input Pill Mode */
      .ag-sp-card[data-mode="input"] {
        width: min(300px, calc(100vw - 24px));
        max-width: 300px;
        height: 38px;
        border-radius: 999px;
        padding: 0 8px 0 13px;
        background: var(--sp-pill-bg);
        box-shadow: var(--sp-shadow-pill);
      }

      .ag-sp-card[data-mode="input"]:focus-within {
        box-shadow: var(--sp-shadow-pill-focus);
      }

      .ag-sp-card.is-entering[data-mode="input"] {
        animation: agSpPillEnter 140ms var(--sp-ease-spring) both;
      }

      .ag-sp-compact-bar {
        display: flex;
        align-items: center;
        gap: 6px;
        width: 100%;
        height: 100%;
        cursor: grab;
        touch-action: none;
      }

      .ag-sp-card.is-dragging {
        cursor: grabbing !important;
        user-select: none !important;
        box-shadow: var(--sp-shadow-drag) !important;
        transform: scale(1.012);
        transition:
          box-shadow 140ms var(--sp-ease-standard),
          transform 140ms var(--sp-ease-spring);
      }

      .ag-sp-card.is-dragging .ag-sp-header,
      .ag-sp-card.is-dragging .ag-sp-compact-bar {
        cursor: grabbing !important;
      }

      .ag-sp-spark {
        flex-shrink: 0;
        display: block;
      }

      .ag-sp-input {
        flex: 1 1 auto;
        min-width: 0;
        height: 26px;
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
        letter-spacing: -0.004em;
        caret-color: var(--sp-caret);
      }

      .ag-sp-input::placeholder {
        color: var(--sp-text-muted);
        opacity: 0.82;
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
        transition:
          background 140ms var(--sp-ease-standard),
          color 140ms var(--sp-ease-standard),
          opacity 140ms var(--sp-ease-standard),
          transform 100ms var(--sp-ease-spring);
      }

      .ag-sp-icon-btn:focus-visible,
      .ag-sp-quiet-btn:focus-visible,
      .ag-sp-stop-btn:focus-visible {
        outline: 2px solid var(--sp-accent-border);
        outline-offset: 1px;
      }

      .ag-sp-send-btn {
        width: 24px;
        height: 24px;
        border-radius: 50%;
        background: transparent;
        color: var(--sp-send-ink);
        opacity: 1;
      }

      .ag-sp-send-btn:hover:not(:disabled) {
        background: var(--sp-bg-hover);
        transform: scale(1.04);
      }

      .ag-sp-send-btn:active:not(:disabled) {
        transform: scale(0.94);
      }

      .ag-sp-send-btn:disabled {
        background: transparent;
        color: var(--sp-text-muted);
        opacity: 0.45;
        cursor: default;
      }

      .ag-sp-close-btn {
        width: 24px;
        height: 24px;
        border-radius: 50%;
        background: transparent;
        color: var(--sp-text-muted);
        opacity: 0.78;
      }

      .ag-sp-close-btn:hover {
        background: var(--sp-bg-hover);
        color: var(--sp-text-strong);
        opacity: 1;
      }

      /* Expanded Answer Card Mode */
      .ag-sp-card[data-mode="streaming"],
      .ag-sp-card[data-mode="answer"],
      .ag-sp-card[data-mode="error"] {
        width: min(368px, calc(100vw - 24px));
        max-width: 368px;
        border-radius: 18px;
        background: var(--sp-card-bg);
        overflow: hidden;
      }

      .ag-sp-card.is-entering[data-mode="streaming"],
      .ag-sp-card.is-entering[data-mode="answer"],
      .ag-sp-card.is-entering[data-mode="error"] {
        animation: agSpCardEnter 140ms var(--sp-ease-spring) both;
      }

      .ag-sp-expanded {
        display: flex;
        flex-direction: column;
        width: 100%;
      }

      .ag-sp-header {
        position: relative;
        display: flex;
        flex-direction: column;
        gap: 5px;
        padding: 15px 12px 6px 16px;
        background: transparent;
        cursor: grab;
        touch-action: none;
        user-select: none;
      }

      .ag-sp-grabber {
        position: absolute;
        top: 6px;
        left: 50%;
        transform: translateX(-50%);
        width: 26px;
        height: 3px;
        border-radius: 999px;
        background: var(--sp-grabber);
        pointer-events: none;
        transition: background 140ms var(--sp-ease-standard), width 140ms var(--sp-ease-standard);
      }

      .ag-sp-header:hover .ag-sp-grabber,
      .ag-sp-card.is-dragging .ag-sp-grabber {
        background: var(--sp-grabber-hover);
        width: 32px;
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
        font-weight: 400;
        line-height: 1.35;
        letter-spacing: -0.002em;
        color: var(--sp-text-muted);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .ag-sp-question {
        padding-right: 12px;
        font-size: 13.5px;
        font-weight: 500;
        line-height: 1.38;
        letter-spacing: -0.012em;
        color: var(--sp-text-strong);
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
        word-break: break-word;
      }

      .ag-sp-body {
        max-height: 284px;
        overflow-y: auto;
        padding: 10px 16px 12px;
        background: transparent;
        color: var(--sp-text);
        font-size: 13px;
        line-height: 1.56;
        word-break: break-word;
      }

      .ag-sp-body.is-scrollable-bottom {
        -webkit-mask-image: linear-gradient(to bottom, #000 0%, #000 calc(100% - 16px), transparent 100%);
        mask-image: linear-gradient(to bottom, #000 0%, #000 calc(100% - 16px), transparent 100%);
      }

      .ag-sp-body.is-scrollable-top {
        -webkit-mask-image: linear-gradient(to bottom, transparent 0%, #000 12px, #000 100%);
        mask-image: linear-gradient(to bottom, transparent 0%, #000 12px, #000 100%);
      }

      .ag-sp-body.is-scrollable-top.is-scrollable-bottom {
        -webkit-mask-image: linear-gradient(
          to bottom,
          transparent 0%,
          #000 12px,
          #000 calc(100% - 16px),
          transparent 100%
        );
        mask-image: linear-gradient(
          to bottom,
          transparent 0%,
          #000 12px,
          #000 calc(100% - 16px),
          transparent 100%
        );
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
        line-height: 1.5;
        color: var(--sp-danger);
      }

      .ag-sp-md:not(.ag-sp-hidden) + .ag-sp-error {
        margin-top: 8px;
      }

      /* Pure-DOM Editorial Markdown Typography */
      .ag-sp-md {
        font-family: var(--font-serif);
        font-size: 14px;
        font-weight: 400;
        line-height: 1.66;
        letter-spacing: -0.003em;
        font-optical-sizing: auto;
      }

      .ag-sp-md > *:first-child {
        margin-top: 0;
      }

      .ag-sp-md > *:last-child {
        margin-bottom: 0;
      }

      .ag-sp-md p {
        margin: 0 0 11px;
      }

      .ag-sp-md h3,
      .ag-sp-md h4 {
        margin: 12px 0 4px;
        font-family: var(--font-serif);
        font-weight: 600;
        line-height: 1.32;
        letter-spacing: -0.015em;
        color: var(--sp-text-strong);
      }

      .ag-sp-md h3 {
        font-size: 15px;
      }

      .ag-sp-md h4 {
        font-size: 14px;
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
        margin: 0 0 11px;
        padding-left: 17px;
      }

      .ag-sp-md li {
        margin-bottom: 6px;
      }

      .ag-sp-md li::marker {
        color: var(--sp-text-muted);
      }

      .ag-sp-md blockquote {
        margin: 8px 0 11px;
        padding: 2px 0 2px 12px;
        border-left: 2px solid var(--sp-accent-border);
        color: var(--sp-text-secondary);
      }

      .ag-sp-md hr {
        border: none;
        height: 1px;
        margin: 14px 0;
        background: var(--sp-bg-chip);
      }

      .ag-sp-md a {
        color: var(--sp-accent);
        text-decoration: underline;
        text-decoration-color: var(--sp-link-underline);
        text-underline-offset: 2.5px;
        text-decoration-thickness: 1px;
      }

      .ag-sp-md a:hover {
        text-decoration-color: var(--sp-accent);
      }

      .ag-sp-md code {
        padding: 1.5px 5px;
        border-radius: 5px;
        border: none;
        background: var(--sp-bg-chip);
        font-family: var(--font-mono);
        font-size: 11.5px;
        letter-spacing: -0.01em;
      }

      .ag-sp-md pre {
        margin: 8px 0 11px;
        padding: 10px 12px;
        border-radius: 10px;
        border: none;
        background: var(--sp-bg-subtle);
        overflow-x: auto;
      }

      .ag-sp-md pre code {
        padding: 0;
        border: none;
        background: transparent;
        font-family: var(--font-mono);
        font-size: 11.5px;
        line-height: 1.55;
      }

      .ag-sp-md kbd {
        display: inline-block;
        padding: 1.5px 5.5px;
        margin: 0 1px;
        border-radius: 5px;
        border: none;
        background: var(--sp-kbd-bg);
        box-shadow: var(--sp-kbd-shadow);
        color: var(--sp-text-strong);
        font-family: var(--font-mono);
        font-size: 10.5px;
        font-weight: 500;
        line-height: 1.45;
      }

      .ag-sp-footer {
        position: relative;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 4px 10px 12px;
        background: transparent;
      }

      .ag-sp-status-hint {
        padding-left: 6px;
        font-size: 11.5px;
        font-weight: 450;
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
        padding: 0 6px;
        margin: 0;
        border: none;
        border-radius: 7px;
        background: transparent;
        color: var(--sp-text-secondary);
        font-family: inherit;
        font-size: 12px;
        font-weight: 450;
        line-height: 1;
        cursor: pointer;
        white-space: nowrap;
        transition:
          background 140ms var(--sp-ease-standard),
          color 140ms var(--sp-ease-standard);
      }

      .ag-sp-quiet-btn:hover {
        background: var(--sp-bg-hover);
        color: var(--sp-text-strong);
      }

      .ag-sp-continue-btn {
        color: var(--sp-text);
        font-weight: 500;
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
        padding: 0 8px;
        margin: 0;
        border: none;
        border-radius: 7px;
        background: transparent;
        color: var(--sp-text);
        font-family: inherit;
        font-size: 12px;
        font-weight: 500;
        line-height: 1;
        cursor: pointer;
        transition:
          background 140ms var(--sp-ease-standard),
          color 140ms var(--sp-ease-standard);
      }

      .ag-sp-stop-btn:hover {
        background: var(--sp-bg-hover);
      }

      @media (prefers-reduced-motion: reduce) {
        .ag-sp-card,
        .ag-sp-card.is-entering[data-mode="input"],
        .ag-sp-card.is-entering[data-mode="streaming"],
        .ag-sp-card.is-entering[data-mode="answer"],
        .ag-sp-card.is-entering[data-mode="error"] {
          animation: none !important;
          transition: none !important;
        }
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
    if (!guardContextAlive()) return false;
    if (hostEl && shadowRoot && cardEl) return true;
    const mountTarget = document.documentElement || document.body;
    if (!mountTarget) return false;

    removeOrphanHosts();

    hostEl = createEl("div", null, {
      id: HOST_ID,
      "data-ag-sp-host": "1",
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
    compactBarEl.appendChild(buildGeminiSparkSvg(15));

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
    compactSubmitBtn.appendChild(buildIconSvg(13.5, "M12 19V5M6 11l6-6 6 6", { strokeWidth: 1.85 }));

    compactCloseBtn = createEl("button", "ag-sp-icon-btn ag-sp-close-btn", {
      type: "button",
      "aria-label": "Dismiss",
      title: "Dismiss",
    });
    compactCloseBtn.appendChild(buildIconSvg(12, "M6 6l12 12M18 6L6 18", { strokeWidth: 1.7 }));

    compactBarEl.appendChild(compactInputEl);
    compactBarEl.appendChild(compactSubmitBtn);
    compactBarEl.appendChild(compactCloseBtn);

    // Expanded Answer Card
    expandedWrapEl = createEl("div", "ag-sp-expanded ag-sp-hidden");

    headerEl = createEl("div", "ag-sp-header");
    headerEl.appendChild(createEl("div", "ag-sp-grabber", { "aria-hidden": "true" }));
    const headerTopEl = createEl("div", "ag-sp-header-top");
    headerTopEl.appendChild(buildGeminiSparkSvg(14));
    previewTextEl = createEl("div", "ag-sp-preview");
    newInlineThreadBtn = createEl("button", "ag-sp-icon-btn ag-sp-close-btn ag-sp-hidden", {
      type: "button",
      "aria-label": "Start fresh inline thread",
      title: "New inline thread",
    });
    newInlineThreadBtn.appendChild(buildIconSvg(12, "M12 5v14M5 12h14", { strokeWidth: 1.65 }));
    expandedCloseBtn = createEl("button", "ag-sp-icon-btn ag-sp-close-btn", {
      type: "button",
      "aria-label": "Close",
      title: "Close",
    });
    expandedCloseBtn.appendChild(buildIconSvg(12, "M6 6l12 12M18 6L6 18", { strokeWidth: 1.7 }));
    headerTopEl.appendChild(previewTextEl);
    headerTopEl.appendChild(newInlineThreadBtn);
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

    continueBtn = createEl("button", "ag-sp-quiet-btn ag-sp-continue-btn ag-sp-hidden", {
      type: "button",
      "aria-label": "Run in Side Panel",
      title: "Continue and run in Side Panel",
    });
    const contLabel = createEl("span");
    contLabel.textContent = "Run in Side Panel";
    continueBtn.appendChild(contLabel);
    continueBtn.appendChild(buildIconSvg(12, "M7 17L17 7M9 7h8v8", { strokeWidth: 1.65 }));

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

    const isSelectableTextTarget = (target) => {
      if (!target) return false;
      if (target === compactInputEl) return true;
      if (mode !== "input" && answerScrollEl && (target === answerScrollEl || answerScrollEl.contains?.(target))) {
        return true;
      }
      return false;
    };

    const isInteractiveButton = (target) => {
      if (!target) return false;
      for (const btn of [
        compactSubmitBtn,
        compactCloseBtn,
        newInlineThreadBtn,
        expandedCloseBtn,
        stopBtn,
        copyBtn,
        continueBtn,
      ]) {
        if (btn && (target === btn || btn.contains?.(target))) return true;
      }
      return Boolean(target.closest?.("button, a, input, textarea"));
    };

    const isDragHandleTarget = (target) => {
      if (!target || isInteractiveButton(target) || isSelectableTextTarget(target)) return false;
      if (mode === "input") {
        return Boolean(compactBarEl && (target === compactBarEl || compactBarEl.contains?.(target) || target === cardEl));
      }
      return Boolean(headerEl && (target === headerEl || headerEl.contains?.(target)));
    };

    const startCardDrag = (ev) => {
      if (!cardEl || mode === "hidden") return;
      if (ev && typeof ev.button === "number" && ev.button !== 0) return;
      if (!isDragHandleTarget(ev?.target)) return;

      const measured = typeof cardEl.getBoundingClientRect === "function" ? cardEl.getBoundingClientRect() : null;
      const startLeft = parseFloat(cardEl.style.left) || (measured ? measured.left : VIEWPORT_MARGIN);
      const startTop = parseFloat(cardEl.style.top) || (measured ? measured.top : VIEWPORT_MARGIN);
      const cardW = (measured && measured.width > 20 ? measured.width : cardEl.offsetWidth) || (mode === "input" ? COMPACT_MAX_WIDTH : EXPANDED_MAX_WIDTH);
      const cardH = (measured && measured.height > 20 ? measured.height : cardEl.offsetHeight) || (mode === "input" ? 38 : 184);
      const startX = Number(ev?.clientX ?? 0);
      const startY = Number(ev?.clientY ?? 0);
      let moved = false;

      const onMove = (mv) => {
        if (contextInvalidated || mode === "hidden") return;
        const dx = Number(mv?.clientX ?? startX) - startX;
        const dy = Number(mv?.clientY ?? startY) - startY;
        if (!moved && Math.hypot(dx, dy) < 3) return;
        if (!moved) {
          moved = true;
          isDraggingPopup = true;
          isUserDragged = true;
          setClass(cardEl, "is-dragging", true);
        }
        mv?.preventDefault?.();
        const vw = Math.max(240, window.innerWidth || document.documentElement?.clientWidth || 1024);
        const vh = Math.max(200, window.innerHeight || document.documentElement?.clientHeight || 768);
        const maxL = Math.max(VIEWPORT_MARGIN, vw - cardW - VIEWPORT_MARGIN);
        const maxT = Math.max(VIEWPORT_MARGIN, vh - cardH - VIEWPORT_MARGIN);
        const nextLeft = Math.round(Math.max(VIEWPORT_MARGIN, Math.min(maxL, startLeft + dx)));
        const nextTop = Math.round(Math.max(VIEWPORT_MARGIN, Math.min(maxT, startTop + dy)));
        draggedPos = { left: nextLeft, top: nextTop };
        cardEl.style.left = `${nextLeft}px`;
        cardEl.style.top = `${nextTop}px`;
        publishSpatialRect(true, { left: nextLeft, top: nextTop, width: cardW, height: cardH });
      };

      const finish = () => {
        if (typeof window.removeEventListener === "function") {
          window.removeEventListener("pointermove", onMove, true);
          window.removeEventListener("pointerup", finish, true);
          window.removeEventListener("pointercancel", finish, true);
          window.removeEventListener("mousemove", onMove, true);
          window.removeEventListener("mouseup", finish, true);
        }
        activeDragCleanup = null;
        setClass(cardEl, "is-dragging", false);
        if (moved) {
          isDraggingPopup = false;
          lastDragEndTs = Date.now();
        }
      };

      if (activeDragCleanup) {
        try {
          activeDragCleanup();
        } catch {}
      }
      activeDragCleanup = finish;
      if (typeof window.addEventListener === "function") {
        if (ev?.type === "mousedown") {
          window.addEventListener("mousemove", onMove, true);
          window.addEventListener("mouseup", finish, true);
        } else {
          window.addEventListener("pointermove", onMove, true);
          window.addEventListener("pointerup", finish, true);
          window.addEventListener("pointercancel", finish, true);
        }
      }
    };

    const onCardPointerOrMouseDown = (ev) => {
      interactingWithPopup = true;
      clearTimeout(interactingResetTimer);
      interactingResetTimer = setTimeout(() => {
        interactingWithPopup = false;
      }, 250);

      // Keep page's text selection intact unless user explicitly clicked into <input> or selectable answer prose
      if (ev && !isSelectableTextTarget(ev.target)) {
        ev.preventDefault?.();
      }
      startCardDrag(ev);
    };

    cardEl.addEventListener?.("pointerdown", onCardPointerOrMouseDown);
    cardEl.addEventListener?.("mousedown", onCardPointerOrMouseDown);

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

    const preventPreserveSelection = (ev) => ev?.preventDefault?.();
    for (const btn of [
      compactSubmitBtn,
      compactCloseBtn,
      newInlineThreadBtn,
      expandedCloseBtn,
      stopBtn,
      copyBtn,
      continueBtn,
    ]) {
      btn?.addEventListener?.("pointerdown", preventPreserveSelection);
      btn?.addEventListener?.("mousedown", preventPreserveSelection);
    }

    compactSubmitBtn?.addEventListener?.("click", () => submitQuestion());
    compactCloseBtn?.addEventListener?.("click", () => dismissCompactPopup());
    newInlineThreadBtn?.addEventListener?.("click", () => resetInlineThread());
    expandedCloseBtn?.addEventListener?.("click", () => closeAndCancel());
    stopBtn?.addEventListener?.("click", () => cancelActiveStream());
    copyBtn?.addEventListener?.("click", () => copyCurrentAnswer());
    continueBtn?.addEventListener?.("click", () => continueInSidebar());
    cardEl?.addEventListener?.("animationend", () => setClass(cardEl, "is-entering", false));
    answerScrollEl?.addEventListener?.("scroll", () => updateScrollFadeState(), { passive: true });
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
        if (r && r.width > 0 && r.height > 0) {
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
      if (typeof range.getBoundingClientRect === "function") {
        const r = range.getBoundingClientRect();
        if (r && (r.width > 0 || r.height > 0)) {
          return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
        }
      }
    } catch {}
    return { left: 24, top: 24, right: 224, bottom: 44, width: 200, height: 20 };
  }

  function rectsOverlap(a, b, pad = 8) {
    const ix = Math.max(0, Math.min(a.right, b.right + pad) - Math.max(a.left, b.left - pad));
    const iy = Math.max(0, Math.min(a.bottom, b.bottom + pad) - Math.max(a.top, b.top - pad));
    return ix * iy;
  }

  function positionCard(anchorRect) {
    if (!cardEl || mode === "hidden") return;
    const rect = anchorRect || activeAnchorRect || { left: 24, top: 24, right: 224, bottom: 44, width: 200, height: 20 };
    const vw = Math.max(240, window.innerWidth || document.documentElement?.clientWidth || 1024);
    const vh = Math.max(200, window.innerHeight || document.documentElement?.clientHeight || 768);

    const measured = typeof cardEl.getBoundingClientRect === "function" ? cardEl.getBoundingClientRect() : null;
    const fallbackW = mode === "input" ? Math.min(COMPACT_MAX_WIDTH, vw - VIEWPORT_MARGIN * 2) : Math.min(EXPANDED_MAX_WIDTH, vw - VIEWPORT_MARGIN * 2);
    const fallbackH = mode === "input" ? 38 : 184;

    const layoutW = typeof cardEl.offsetWidth === "number" && cardEl.offsetWidth > 20 ? cardEl.offsetWidth : 0;
    const layoutH = typeof cardEl.offsetHeight === "number" && cardEl.offsetHeight > 20 ? cardEl.offsetHeight : 0;

    const cardW = layoutW || (measured && measured.width > 20 ? measured.width : fallbackW);
    const cardH = layoutH || (measured && measured.height > 20 ? measured.height : fallbackH);
    const maxLeft = Math.max(VIEWPORT_MARGIN, vw - cardW - VIEWPORT_MARGIN);
    const maxTop = Math.max(VIEWPORT_MARGIN, vh - cardH - VIEWPORT_MARGIN);

    // Preserve user-dragged position across streaming updates & resizes (clamped inside viewport)
    if (isUserDragged && draggedPos) {
      const clampedLeft = Math.round(Math.max(VIEWPORT_MARGIN, Math.min(maxLeft, draggedPos.left)));
      const clampedTop = Math.round(Math.max(VIEWPORT_MARGIN, Math.min(maxTop, draggedPos.top)));
      draggedPos = { left: clampedLeft, top: clampedTop };
      cardEl.style.left = `${clampedLeft}px`;
      cardEl.style.top = `${clampedTop}px`;
      publishSpatialRect(true, { left: clampedLeft, top: clampedTop, width: cardW, height: cardH });
      return;
    }

    const centerX = rect.left + rect.width / 2;
    const baseLeft = Math.round(Math.max(VIEWPORT_MARGIN, Math.min(maxLeft, centerX - cardW / 2)));

    // Clamp anchor Y slightly into viewport in case of tall selections spanning offscreen
    const clampedBottom = Math.max(VIEWPORT_MARGIN, Math.min(vh - VIEWPORT_MARGIN, rect.bottom));
    const clampedTop = Math.max(VIEWPORT_MARGIN, Math.min(vh - VIEWPORT_MARGIN, rect.top));

    const belowTop = Math.round(clampedBottom + ANCHOR_GAP);
    const aboveTop = Math.round(clampedTop - ANCHOR_GAP - cardH);
    const belowFits = belowTop + cardH <= vh - VIEWPORT_MARGIN;
    const aboveFits = aboveTop >= VIEWPORT_MARGIN;

    let left = baseLeft;
    let top = belowFits
      ? belowTop
      : aboveFits
        ? aboveTop
        : Math.max(VIEWPORT_MARGIN, Math.min(maxTop, belowTop));

    // Yield gracefully clear of any active on-page annotation notes so two popups never stack
    const annRects = getActiveAnnotationRects();
    if (annRects.length > 0) {
      const scoreCand = (cl, ct, bias) => {
        const box = { left: cl, top: ct, right: cl + cardW, bottom: ct + cardH };
        let pen = bias;
        for (const ar of annRects) {
          const ov = rectsOverlap(box, ar, 8);
          if (ov > 0) pen += 100000 + ov * 10;
        }
        return pen;
      };
      const cands = [];
      if (belowFits) cands.push({ left: baseLeft, top: belowTop, bias: 0 });
      if (aboveFits) cands.push({ left: baseLeft, top: aboveTop, bias: 6 });
      const rightL = Math.round(rect.right + ANCHOR_GAP);
      if (rightL + cardW <= vw - VIEWPORT_MARGIN) {
        cands.push({ left: rightL, top: Math.round(Math.max(VIEWPORT_MARGIN, Math.min(maxTop, clampedTop))), bias: 14 });
      }
      const leftL = Math.round(rect.left - ANCHOR_GAP - cardW);
      if (leftL >= VIEWPORT_MARGIN) {
        cands.push({ left: leftL, top: Math.round(Math.max(VIEWPORT_MARGIN, Math.min(maxTop, clampedTop))), bias: 18 });
      }
      if (cands.length === 0) {
        cands.push({ left, top, bias: 0 });
      }
      let best = cands[0];
      let bestPen = Infinity;
      for (const c of cands) {
        const p = scoreCand(c.left, c.top, c.bias);
        if (p < bestPen) {
          bestPen = p;
          best = c;
        }
      }
      left = best.left;
      top = best.top;
    }

    cardEl.style.left = `${left}px`;
    cardEl.style.top = `${top}px`;
    publishSpatialRect(true, { left, top, width: cardW, height: cardH });
  }

  // =========================================================================
  // Visibility & Mode Management
  // =========================================================================

  function updateScrollFadeState() {
    if (!answerScrollEl || mode === "hidden" || mode === "input") {
      setClass(answerScrollEl, "is-scrollable-top", false);
      setClass(answerScrollEl, "is-scrollable-bottom", false);
      return;
    }
    const sh = Number(answerScrollEl.scrollHeight || 0);
    const ch = Number(answerScrollEl.clientHeight || 0);
    const st = Number(answerScrollEl.scrollTop || 0);
    const canScroll = sh - ch > 4;
    setClass(answerScrollEl, "is-scrollable-top", canScroll && st > 4);
    setClass(answerScrollEl, "is-scrollable-bottom", canScroll && sh - st - ch > 4);
  }

  function setCardMode(nextMode) {
    const prevMode = mode;
    mode = nextMode;
    if (!hostEl || !cardEl) return;

    if (nextMode === "hidden") {
      if (activeDragCleanup) {
        try {
          activeDragCleanup();
        } catch {}
      }
      isDraggingPopup = false;
      isUserDragged = false;
      draggedPos = null;
      setClass(cardEl, "is-entering", false);
      setClass(cardEl, "is-dragging", false);
      setClass(cardEl, "ag-sp-hidden", true);
      cardEl.setAttribute("data-mode", "hidden");
      hostEl.style.display = "none";
      hostEl.setAttribute("aria-hidden", "true");
      updateScrollFadeState();
      publishSpatialRect(false);
      return;
    }

    applyTheme();
    hostEl.style.display = "block";
    hostEl.setAttribute("aria-hidden", "false");
    setClass(cardEl, "ag-sp-hidden", false);
    cardEl.setAttribute("data-mode", nextMode);

    const isInput = nextMode === "input";
    const wasInput = prevMode === "input";
    const shouldEnter = prevMode === "hidden" || (wasInput && !isInput) || (!wasInput && isInput);
    if (shouldEnter) {
      setClass(cardEl, "is-entering", true);
    }

    setClass(compactBarEl, "ag-sp-hidden", !isInput);
    setClass(expandedWrapEl, "ag-sp-hidden", isInput);

    if (!isInput) {
      const isStreaming = nextMode === "streaming";
      const isError = nextMode === "error";
      const hasAnswer = answerText.trim().length > 0;

      setClass(thinkingEl, "ag-sp-hidden", !isStreaming || hasAnswer);
      setClass(answerMdEl, "ag-sp-hidden", !hasAnswer);
      setClass(errorEl, "ag-sp-hidden", !isError);

      const promotableSessionId = activeSessionId || inlineThreadSessionId;
      setClass(newInlineThreadBtn, "ag-sp-hidden", isStreaming || inlineTurnCount < 2 || !inlineThreadSessionId);
      setClass(statusHintEl, "ag-sp-hidden", !isStreaming);
      setClass(stopBtn, "ag-sp-hidden", !isStreaming);
      setClass(copyBtn, "ag-sp-hidden", isStreaming || !hasAnswer);
      setClass(continueBtn, "ag-sp-hidden", isStreaming || !promotableSessionId);
      setClass(footerEl, "ag-sp-hidden", isError && !hasAnswer && !promotableSessionId);
    }
    updateScrollFadeState();
  }

  function showCompactPopup(selectionText, range, anchorRect, sig) {
    if (!ensureShadowUI()) return;
    isUserDragged = false;
    draggedPos = null;
    activeSelectionText = selectionText;
    activeRange = range;
    activeAnchorRect = anchorRect;
    lastShownSignature = sig || "";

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
    lastShownSignature = "";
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

  function resetInlineThread() {
    inlineThreadSessionId = "";
    activeSessionId = "";
    inlineTurnCount = 0;
    forceNextInlineNewThread = true;
    answerText = "";
    if (activeSelectionText && activeRange) {
      showCompactPopup(activeSelectionText, activeRange, activeAnchorRect, lastShownSignature);
    } else {
      closeAndCancel();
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
    activeSessionId = inlineThreadSessionId;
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
    if (!guardContextAlive()) return;
    if (!compactInputEl || mode === "streaming") return;
    const question = String(compactInputEl.value || "").trim();
    if (!question || !activeSelectionText) return;
    if (config.policy === "block") {
      closeAndCancel();
      return;
    }

    // Cancel any lingering previous stream before starting a new one
    closeActivePort();
    const startFresh = forceNextInlineNewThread;
    forceNextInlineNewThread = false;
    const requestStartInlineSid = startFresh ? "" : inlineThreadSessionId;
    activeRequestId = makeRequestId();
    activeSessionId = requestStartInlineSid;
    answerText = "";

    // Notify background that inline ask consumed the live selection so sidebar drops unused chip
    lastSentSelectionText = "";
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
      if (contextInvalidated) return;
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

      const announcedSid = msg.inlineThreadSessionId || msg.sessionId || "";
      if (announcedSid) {
        activeSessionId = String(announcedSid);
        inlineThreadSessionId = String(announcedSid);
      }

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
        updateScrollFadeState();
        positionCard(activeAnchorRect);
        return;
      }

      if (msg.type === "done") {
        if (typeof msg.fullText === "string" && msg.fullText.length > 0) {
          answerText = msg.fullText;
        }
        const doneSid = msg.inlineThreadSessionId || msg.sessionId || "";
        if (doneSid) {
          const nextSid = String(doneSid);
          if (requestStartInlineSid && nextSid === requestStartInlineSid) {
            inlineTurnCount += 1;
          } else {
            inlineTurnCount = 1;
          }
          activeSessionId = nextSid;
          inlineThreadSessionId = nextSid;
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
        updateScrollFadeState();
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
        sessionId: requestStartInlineSid || null,
        inlineThreadSessionId: requestStartInlineSid || null,
        forceNewInlineThread: startFresh,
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
    const sessionId = activeSessionId || inlineThreadSessionId;
    if (!guardContextAlive() || !sessionId) return;
    const res = await sendRuntimeMessage({ type: "selection:openInSidebar", sessionId });
    if (contextInvalidated) return;
    if (!res || res.ok === false) {
      errorEl.textContent = String(
        res?.error || "Could not open Antigravity Side Panel automatically. Click the extension icon to continue.",
      );
      setCardMode("error");
      positionCard(activeAnchorRect);
      return;
    }
    inlineThreadSessionId = "";
    activeSessionId = "";
    inlineTurnCount = 0;
    forceNextInlineNewThread = false;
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
    if (!guardContextAlive()) return;
    if (!configLoaded) {
      await configPromise;
      if (!guardContextAlive() || isPointerDown) return;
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
      if (lastSentSelectionText && !isElementPickerActive()) {
        const sel = typeof window.getSelection === "function" ? window.getSelection() : null;
        const rawText =
          sel && sel.rangeCount > 0 && !sel.isCollapsed && typeof sel.toString === "function"
            ? sel.toString().trim()
            : "";
        if (!rawText) {
          lastSentSelectionText = "";
          lastShownSignature = "";
          sendRuntimeMessage({
            type: "selection:changed",
            text: "",
            url: location.href,
            title: document.title || "",
          });
        }
      }
      return;
    }

    const currentSig = getCurrentSelectionSignature();

    // Avoid reopening or clobbering an open card from a trailing selectionchange
    if (source === "selectionchange") {
      if (valid.text === dismissedSelectionText) return;
      if (mode === "streaming" || mode === "answer" || mode === "error") return;
      if ((valid.text === lastSentSelectionText || valid.text === activeSelectionText) && mode !== "hidden") return;
    }

    // Do not clobber an active response while dragging or on accidental selectionchange
    if (isDraggingPopup) return;
    if (mode === "streaming" && source === "selectionchange") return;

    // Coalesce duplicate dblclick + pointerup on the exact same already-displayed selection
    if (
      (source === "dblclick" || source === "pointer") &&
      currentSig &&
      currentSig === lastShownSignature &&
      valid.text === lastSentSelectionText
    ) {
      if (mode === "input") {
        activeRange = valid.range;
        activeAnchorRect = valid.rect;
        positionCard(valid.rect);
        return;
      }
      if (config.enabled === false && Date.now() - lastSentAt < 150) {
        return;
      }
    }

    lastSentSelectionText = valid.text;
    lastSentAt = Date.now();
    dismissedSelectionText = "";

    // Always sync selection to this tab's sidebar unless site policy is "block"
    const sentPromise = sendRuntimeMessage({
      type: "selection:changed",
      text: valid.text,
      url: location.href,
      title: document.title || "",
    });
    if (!configHydrated && sentPromise && typeof sentPromise.then === "function") {
      sentPromise.then((res) => {
        if (res && typeof res === "object" && !configHydrated) {
          refreshConfigSilently();
        }
      });
    }

    // If user disabled floating popup in Settings, keep sidebar tagging working without showing popup
    if (config.enabled === false) {
      lastShownSignature = currentSig;
      if (mode === "input") hidePopupQuietly();
      return;
    }

    // If an old finished answer/error card was sitting open and user highlighted new text, reset cleanly to compact bar
    if (mode === "streaming") {
      cancelActiveStream();
    }
    showCompactPopup(valid.text, valid.range, valid.rect, currentSig);
  }

  function scheduleEvaluation(source, delayMs, sourceEvent) {
    if (!guardContextAlive()) return;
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
  // Config Synchronization (500ms timeout fallback + silent SW-wake retry)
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
    if (typeof src.inlineThreadSessionId === "string") {
      inlineThreadSessionId = src.inlineThreadSessionId.trim();
    } else if (src.inlineThreadSessionId === null) {
      inlineThreadSessionId = "";
    }

    applyTheme();

    if (config.policy === "block") {
      lastSentSelectionText = "";
      dismissedSelectionText = "";
      inlineThreadSessionId = "";
      activeSessionId = "";
      inlineTurnCount = 0;
      closeAndCancel();
      return;
    }

    if (config.enabled === false && mode !== "hidden") {
      closeAndCancel();
    }
  }

  function fetchConfigOnce() {
    if (!guardContextAlive()) return Promise.resolve(null);
    if (configInFlight) return configInFlight;
    configInFlight = sendRuntimeMessage({ type: "selection:getConfig" })
      .then((res) => {
        if (res && typeof res === "object") {
          configHydrated = true;
          configLoaded = true;
          clearTimeout(configRetryTimer);
          configRetryTimer = null;
          applyConfigPayload(res);
          return res;
        }
        return null;
      })
      .finally(() => {
        configInFlight = null;
      });
    return configInFlight;
  }

  function scheduleSilentConfigRetry() {
    if (configHydrated || contextInvalidated || isRuntimeContextInvalidated()) return;
    if (configRetryTimer || configRetryCount >= MAX_CONFIG_RETRIES) return;
    const delay = CONFIG_RETRY_DELAY_MS * (configRetryCount + 1);
    configRetryCount += 1;
    configRetryTimer = setTimeout(() => {
      configRetryTimer = null;
      refreshConfigSilently();
    }, delay);
  }

  function refreshConfigSilently() {
    if (configHydrated || !guardContextAlive()) return;
    fetchConfigOnce().then((res) => {
      if (!res && !configHydrated) {
        scheduleSilentConfigRetry();
      }
    });
  }

  function loadInitialConfig() {
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(configTimeoutTimer);
        configTimeoutTimer = null;
        configLoaded = true;
        resolve();
      };

      configTimeoutTimer = setTimeout(() => {
        if (!configHydrated) {
          applyConfigPayload(DEFAULT_CONFIG_FALLBACK);
        }
        finish();
      }, CONFIG_TIMEOUT_MS);

      fetchConfigOnce().then((res) => {
        if (!res && !configHydrated) {
          applyConfigPayload(DEFAULT_CONFIG_FALLBACK);
          scheduleSilentConfigRetry();
        }
        finish();
      });
    });
  }

  const configPromise = loadInitialConfig();

  const onRuntimeMessage = (msg) => {
    if (!guardContextAlive()) return;
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "selection:configUpdated") {
      configHydrated = true;
      configLoaded = true;
      clearTimeout(configRetryTimer);
      configRetryTimer = null;
      applyConfigPayload(msg);
    }
  };

  try {
    const rt = getChromeRuntime();
    if (rt?.onMessage?.addListener) {
      rt.onMessage.addListener(onRuntimeMessage);
      listenerCleanups.push(() => {
        try {
          getChromeRuntime()?.onMessage?.removeListener?.(onRuntimeMessage);
        } catch {}
      });
    }
  } catch {}

  try {
    if (typeof window.matchMedia === "function") {
      const mql = window.matchMedia("(prefers-color-scheme: dark)");
      const onMediaChange = () => {
        if (!guardContextAlive()) return;
        const t = String(config.theme || "").toLowerCase();
        if (t === "system" || t === "auto") {
          applyTheme();
        }
      };
      mql?.addEventListener?.("change", onMediaChange);
      listenerCleanups.push(() => {
        try {
          mql?.removeEventListener?.("change", onMediaChange);
        } catch {}
      });
    }
  } catch {}

  // =========================================================================
  // Global Webpage Event Listeners
  // =========================================================================

  function getNodeIdentity(node) {
    if (!node || !nodeIdentityMap || typeof node !== "object") return "";
    let id = nodeIdentityMap.get(node);
    if (!id) {
      id = nextNodeIdentity++;
      nodeIdentityMap.set(node, id);
    }
    return String(id);
  }

  function getCurrentSelectionSignature() {
    try {
      const sel = typeof window.getSelection === "function" ? window.getSelection() : null;
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return "";
      const txt = typeof sel.toString === "function" ? sel.toString().trim().slice(0, MAX_SELECTION_CHARS) : "";
      if (!txt) return "";
      const r = sel.getRangeAt(0);
      return `${txt}::${getNodeIdentity(r?.startContainer)}:${r?.startOffset ?? ""}:${getNodeIdentity(r?.endContainer)}:${r?.endOffset ?? ""}`;
    } catch {
      return "";
    }
  }

  const hasPointerEvents = typeof window.PointerEvent === "function";
  let lastPointerDownTs = 0;
  let lastPointerUpTs = 0;
  let lastHandledDownEvent = null;
  let lastHandledUpEvent = null;

  const onPointerDown = (ev) => {
    if (!guardContextAlive()) return;
    if (ev && ev === lastHandledDownEvent) return;
    if (ev && ev.type === "mousedown" && Date.now() - lastPointerDownTs < 16) return;
    if (ev && ev.type === "pointerdown") lastPointerDownTs = Date.now();
    if (ev) {
      lastHandledDownEvent = ev;
      Promise.resolve().then(() => {
        if (lastHandledDownEvent === ev) lastHandledDownEvent = null;
      });
    }
    if (ev && typeof ev.button === "number" && ev.button === 2) return;

    if (isEventInsideOwnHost(ev) || isDraggingPopup) {
      interactingWithPopup = true;
      clearTimeout(interactingResetTimer);
      pointerDownSnapshot = null;
      return;
    }
    isPointerDown = true;
    dismissedSelectionText = "";
    pointerDownSnapshot = {
      wasVisible: mode !== "hidden",
      sig: getCurrentSelectionSignature(),
      x: typeof ev?.clientX === "number" ? ev.clientX : null,
      y: typeof ev?.clientY === "number" ? ev.clientY : null,
    };
    if (mode === "input") {
      hidePopupQuietly();
    } else if (mode === "answer" || mode === "error" || mode === "streaming") {
      closeAndCancel();
    }
  };

  const finishPopupInteraction = () => {
    clearTimeout(interactingResetTimer);
    interactingResetTimer = setTimeout(() => {
      interactingWithPopup = false;
    }, 0);
  };

  const onPointerUp = (ev) => {
    if (!guardContextAlive()) return;
    if (ev && ev === lastHandledUpEvent) return;
    if (ev && ev.type === "mouseup" && Date.now() - lastPointerUpTs < 16) return;
    if (ev && ev.type === "pointerup") lastPointerUpTs = Date.now();
    if (ev) {
      lastHandledUpEvent = ev;
      Promise.resolve().then(() => {
        if (lastHandledUpEvent === ev) lastHandledUpEvent = null;
      });
    }

    const wasPointerDown = isPointerDown;
    isPointerDown = false;
    if (ev && typeof ev.button === "number" && ev.button === 2 && !wasPointerDown) return;

    if (isEventInsideOwnHost(ev) || isDraggingPopup || Date.now() - lastDragEndTs < 100) {
      pointerDownSnapshot = null;
      finishPopupInteraction();
      return;
    }
    clearTimeout(interactingResetTimer);
    interactingWithPopup = false;
    const snap = pointerDownSnapshot;
    pointerDownSnapshot = null;

    if (snap && snap.wasVisible) {
      const sameSig = snap.sig && snap.sig === getCurrentSelectionSignature();
      const dx = snap.x !== null && typeof ev?.clientX === "number" ? Math.abs(ev.clientX - snap.x) : 0;
      const dy = snap.y !== null && typeof ev?.clientY === "number" ? Math.abs(ev.clientY - snap.y) : 0;
      const isMultiClick = typeof ev?.detail === "number" && ev.detail >= 2;
      if (sameSig && dx <= 4 && dy <= 4 && !isMultiClick) {
        return;
      }
    }

    scheduleEvaluation("pointer", 20, ev);
  };

  const onPointerCancel = (ev) => {
    if (!guardContextAlive()) return;
    const wasPointerDown = isPointerDown;
    isPointerDown = false;
    clearTimeout(interactingResetTimer);
    interactingWithPopup = false;
    pointerDownSnapshot = null;
    if (wasPointerDown && ev && !isEventInsideOwnHost(ev)) {
      scheduleEvaluation("pointer", 20, ev);
    }
  };

  const onDblClick = (ev) => {
    if (!guardContextAlive()) return;
    if (isEventInsideOwnHost(ev)) return;
    isPointerDown = false;
    clearTimeout(interactingResetTimer);
    interactingWithPopup = false;
    pointerDownSnapshot = null;
    dismissedSelectionText = "";
    scheduleEvaluation("dblclick", 10, ev);
  };

  registerListener(document, "pointerdown", onPointerDown, true);
  registerListener(window, "pointerup", onPointerUp, true);
  registerListener(document, "pointerup", onPointerUp, true);
  registerListener(window, "pointercancel", onPointerCancel, true);
  registerListener(document, "pointercancel", onPointerCancel, true);
  if (!hasPointerEvents) {
    registerListener(document, "mousedown", onPointerDown, true);
    registerListener(window, "mouseup", onPointerUp, true);
    registerListener(document, "mouseup", onPointerUp, true);
  }
  registerListener(document, "dblclick", onDblClick, true);

  registerListener(
    document,
    "keyup",
    (ev) => {
      if (!guardContextAlive()) return;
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

  registerListener(document, "selectionchange", () => {
    if (!guardContextAlive()) return;
    if (isPointerDown || interactingWithPopup || isFocusInsidePopup()) return;
    scheduleEvaluation("selectionchange", 140);
  });

  registerListener(
    document,
    "keydown",
    (ev) => {
      if (!guardContextAlive()) return;
      if (mode === "hidden") return;
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        closeAndCancel();
      }
    },
    true,
  );

  registerListener(window, "blur", () => {
    isPointerDown = false;
    pointerDownSnapshot = null;
    if (!guardContextAlive()) return;
    if (mode === "input" && !interactingWithPopup && compactInputEl && !compactInputEl.value.trim()) {
      hidePopupQuietly();
    }
  });

  registerListener(window, "focus", () => {
    if (!guardContextAlive()) return;
    if (!configHydrated) refreshConfigSilently();
  });

  registerListener(document, "visibilitychange", () => {
    if (!guardContextAlive()) return;
    if (document.visibilityState === "visible" && !configHydrated) {
      refreshConfigSilently();
    }
  });

  registerListener(
    window,
    "scroll",
    (ev) => {
      if (!guardContextAlive()) return;
      if (mode === "hidden") return;
      if (ev && isEventInsideOwnHost(ev)) return;
      if (mode === "input" && activeRange) {
        activeAnchorRect = getSelectionBoundingRect(activeRange);
        positionCard(activeAnchorRect);
      }
    },
    { capture: true, passive: true },
  );

  registerListener(window, "resize", () => {
    if (!guardContextAlive()) return;
    if (mode === "hidden") return;
    if (mode === "input" && activeRange) {
      activeAnchorRect = getSelectionBoundingRect(activeRange);
    }
    updateScrollFadeState();
    positionCard(activeAnchorRect);
  });
})();
