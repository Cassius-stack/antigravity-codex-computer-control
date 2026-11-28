/**
 * In-page DOM + Accessibility Snapshot & Element Action Scripts for CDP Tabs.
 * Zero mutation of page DOM attributes or styles — stores live Element references
 * in a non-enumerable Map on window for exact index-based interaction plus compact
 * semantic metadata for safe 1-shot rebinding when a node detaches.
 */

/**
 * Single-source parser for Playwright-style and CSS locator targets.
 * Supports chained `>>` pipelines, `role=button[name="..."][exact=true]`, `text=...`,
 * `label=...`, `placeholder=...`, `testid=...`, `css=...`, and standard CSS selectors.
 * Self-contained (zero outer closures) so its `.toString()` can be embedded directly in-page.
 * @param {string} target
 * @returns {Array<Record<string, any>>}
 */
export function parseLocatorTargetToSteps(target) {
  const raw = String(target ?? "").trim();
  if (!raw) throw new TypeError("Locator selector must be a non-empty string");

  const stripOuterQuotes = (str) => {
    const t = str.trim();
    if (t.length >= 2) {
      const q = t[0];
      if ((q === '"' || q === "'") && t[t.length - 1] === q) {
        return t
          .slice(1, -1)
          .replace(/\\(["'\\])/g, "$1");
      }
    }
    return t;
  };

  // Split chained `>>` locator segments only when outside quotes and [...] brackets
  const segments = [];
  let buf = "";
  let quote = null;
  let bracketDepth = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      buf += ch;
      if (ch === "\\" && i + 1 < raw.length) {
        buf += raw[++i];
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      buf += ch;
      continue;
    }
    if (ch === "[") {
      bracketDepth++;
      buf += ch;
      continue;
    }
    if (ch === "]" && bracketDepth > 0) {
      bracketDepth--;
      buf += ch;
      continue;
    }
    if (bracketDepth === 0 && ch === ">" && raw[i + 1] === ">") {
      if (buf.trim()) segments.push(buf.trim());
      buf = "";
      i++;
      continue;
    }
    buf += ch;
  }
  if (buf.trim()) segments.push(buf.trim());

  const steps = [];
  for (const s of segments) {
    if (s.startsWith("text=")) {
      steps.push({ kind: "text", text: stripOuterQuotes(s.slice(5)), exact: false });
      continue;
    }
    if (s.startsWith("label=")) {
      steps.push({ kind: "label", text: stripOuterQuotes(s.slice(6)), exact: false });
      continue;
    }
    if (s.startsWith("placeholder=")) {
      steps.push({ kind: "placeholder", text: stripOuterQuotes(s.slice(12)), exact: false });
      continue;
    }
    if (s.startsWith("testid=")) {
      steps.push({ kind: "testid", testId: stripOuterQuotes(s.slice(7)), exact: true });
      continue;
    }
    if (s.startsWith("data-testid=")) {
      steps.push({ kind: "testid", testId: stripOuterQuotes(s.slice(12)), exact: true });
      continue;
    }
    if (s.startsWith("css=")) {
      steps.push({ kind: "css", selector: s.slice(4).trim() });
      continue;
    }
    if (s.startsWith("role=")) {
      const rest = s.slice(5).trim();
      const roleMatch = /^([a-zA-Z0-9_-]+)((?:\s*\[[^\]]*\])*)$/.exec(rest);
      if (roleMatch) {
        const roleName = roleMatch[1].toLowerCase();
        const attrTail = roleMatch[2] || "";
        let name = null;
        let exact = false;
        const attrRe = /\[\s*([a-zA-Z0-9_-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^\s\]]+))(?:\s*([is]))?\s*\]/g;
        let am;
        while ((am = attrRe.exec(attrTail)) !== null) {
          const key = am[1].toLowerCase();
          const val = (am[2] !== undefined ? am[2] : am[3] !== undefined ? am[3] : am[4] || "")
            .replace(/\\(["'\\])/g, "$1");
          const flag = (am[5] || "").toLowerCase();
          if (key === "name") {
            name = val;
            if (flag === "s") exact = true;
          } else if (key === "exact") {
            exact = val.toLowerCase() === "true";
          }
        }
        steps.push({ kind: "role", role: roleName, name, exact });
      } else {
        steps.push({ kind: "role", role: rest.toLowerCase(), name: null, exact: false });
      }
      continue;
    }
    steps.push({ kind: "css", selector: s });
  }
  return steps.length > 0 ? steps : [{ kind: "css", selector: raw }];
}

export const BUILD_AX_SNAPSHOT_EXPR = (maxElements = 300, opts = {}) => {
  const maxBudget = Math.max(10, Number(maxElements) || 300);
  const indexPrefix = typeof opts?.indexPrefix === "string" ? opts.indexPrefix : "";
  const baseOffsetX = Number.isFinite(Number(opts?.offsetX)) ? Number(opts.offsetX) : 0;
  const baseOffsetY = Number.isFinite(Number(opts?.offsetY)) ? Number(opts.offsetY) : 0;
  return `(() => {
  const MAX = ${maxBudget};
  const SCAN_CAP = Math.max(MAX * 4, 1500);
  const INDEX_PREFIX = ${JSON.stringify(indexPrefix)};
  const BASE_OFFSET_X = ${baseOffsetX};
  const BASE_OFFSET_Y = ${baseOffsetY};

  const store = new Map();
  Object.defineProperty(window, "__agCuaMap", {
    value: store,
    configurable: true,
    writable: true,
    enumerable: false
  });
  const metaStore = new Map();
  Object.defineProperty(window, "__agCuaMeta", {
    value: metaStore,
    configurable: true,
    writable: true,
    enumerable: false
  });

  function safeGetAttr(el, name) {
    try {
      return el?.getAttribute?.(name) ?? null;
    } catch {
      return null;
    }
  }

  function safeHasAttr(el, name) {
    try {
      return Boolean(el?.hasAttribute?.(name));
    } catch {
      return false;
    }
  }

  function safeHref(el) {
    try {
      const h = el?.href;
      if (typeof h === "string" && h) return h;
      if (h && typeof h.baseVal === "string" && h.baseVal) return h.baseVal;
      return safeGetAttr(el, "href") || "";
    } catch {
      return safeGetAttr(el, "href") || "";
    }
  }

  const IMPLICIT_ROLES = {
    A: (el) => (safeHasAttr(el, "href") ? "link" : null),
    BUTTON: () => "button",
    SUMMARY: () => "button",
    INPUT: (el) => {
      const t = (safeGetAttr(el, "type") || "text").toLowerCase();
      if (t === "button" || t === "submit" || t === "reset" || t === "image") return "button";
      if (t === "checkbox") return "checkbox";
      if (t === "radio") return "radio";
      if (t === "range") return "slider";
      if (t === "number") return "spinbutton";
      if (t === "search") return "searchbox";
      if (t === "file") return "file_input";
      if (t === "hidden") return null;
      return "textbox";
    },
    TEXTAREA: () => "textbox",
    SELECT: (el) => (safeHasAttr(el, "multiple") || el.size > 1 ? "listbox" : "combobox"),
    OPTION: () => "option",
    IMG: () => "img",
    H1: () => "heading",
    H2: () => "heading",
    H3: () => "heading",
    H4: () => "heading",
    H5: () => "heading",
    H6: () => "heading",
    NAV: () => "navigation",
    MAIN: () => "main",
    DIALOG: () => "dialog",
    DETAILS: () => "group",
    TABLE: () => "table",
    TR: () => "row",
    TH: () => "columnheader",
    TD: () => "cell",
    FORM: () => "form"
  };

  const INTERACTIVE_ROLES = new Set([
    "button", "link", "textbox", "searchbox", "combobox", "listbox", "option",
    "checkbox", "radio", "switch", "slider", "spinbutton", "tab", "menuitem",
    "menuitemcheckbox", "menuitemradio", "treeitem", "file_input"
  ]);

  const INTERACTIVE_DESCENDANT_SELECTOR =
    'a[href], button, input, select, textarea, [role="button"], [role="link"], [role="textbox"], [role="combobox"], [role="checkbox"], [role="menuitem"], [tabindex]:not([tabindex="-1"])';

  function getRole(el) {
    const explicit = safeGetAttr(el, "role")?.trim().split(/\\s+/)[0];
    if (explicit) return explicit.toLowerCase();
    try {
      if (el.isContentEditable && el.parentElement && !el.parentElement.isContentEditable) {
        return "textbox";
      }
    } catch {}
    const mapper = IMPLICIT_ROLES[el.tagName];
    return mapper ? mapper(el) : null;
  }

  function classifyVisibility(el, style, rect) {
    if (!style) return { selfVisible: false, descend: false };
    const disp = style.display;
    const vis = style.visibility;
    if (disp === "none" || vis === "hidden" || vis === "collapse") {
      return { selfVisible: false, descend: false };
    }
    const ownerDoc = el.ownerDocument || document;
    let isActive = false;
    try { isActive = ownerDoc.activeElement === el; } catch {}
    if (parseFloat(style.opacity || "1") === 0 && !isActive) {
      return { selfVisible: false, descend: false };
    }
    if (safeHasAttr(el, "hidden") || safeGetAttr(el, "aria-hidden") === "true") {
      return { selfVisible: false, descend: false };
    }
    // CSS display: contents generates no principal box of its own, yet its descendants are visible.
    if (disp === "contents") {
      return { selfVisible: false, descend: true };
    }
    // Zero-rect wrappers (e.g. React/Radix/MUI/custom portal mounts with fixed/absolute modal children)
    // are invisible themselves but MUST remain descendible so portal children are always exposed.
    if (rect.width < 1 && rect.height < 1 && el.tagName !== "OPTION") {
      return { selfVisible: false, descend: true };
    }
    return { selfVisible: true, descend: true };
  }

  function getDirectText(el) {
    let acc = "";
    try {
      for (const child of el.childNodes || []) {
        if (child && child.nodeType === Node.TEXT_NODE) {
          acc += child.textContent || "";
        }
      }
    } catch {}
    return acc.replace(/\\s+/g, " ").trim();
  }

  function getAccessibleName(el, role) {
    try {
      const ownerDoc = el.ownerDocument || document;
      const ariaLabel = safeGetAttr(el, "aria-label")?.trim();
      if (ariaLabel) return ariaLabel;

      const labelledBy = safeGetAttr(el, "aria-labelledby")?.trim();
      if (labelledBy && typeof ownerDoc.getElementById === "function") {
        const parts = labelledBy
          .split(/\\s+/)
          .map((id) => {
            try {
              const target = ownerDoc.getElementById(id);
              return (target?.innerText || target?.textContent || "").trim();
            } catch {
              return "";
            }
          })
          .filter(Boolean);
        if (parts.length) return parts.join(" ");
      }

      if (el.id && typeof ownerDoc.querySelector === "function") {
        try {
          const esc = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(el.id) : el.id;
          const lbl = ownerDoc.querySelector(\`label[for="\${esc}"]\`);
          if (lbl) {
            const t = (lbl.innerText || lbl.textContent || "").replace(/\\s+/g, " ").trim();
            if (t) return t;
          }
        } catch {}
      }

      if (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT") {
        try {
          const parentLabel = el.closest?.("label");
          if (parentLabel && typeof parentLabel.cloneNode === "function") {
            const clone = parentLabel.cloneNode(true);
            clone.querySelectorAll?.("input,textarea,select").forEach((n) => n.remove());
            const t = clone.textContent?.replace(/\\s+/g, " ").trim();
            if (t) return t;
          }
        } catch {}
        const ph = safeGetAttr(el, "placeholder")?.trim();
        if (ph) return ph;
        const nameAttr = safeGetAttr(el, "name")?.trim();
        if (nameAttr) return nameAttr;
      }

      if (el.tagName === "IMG") {
        return safeGetAttr(el, "alt")?.trim() || safeGetAttr(el, "title")?.trim() || "";
      }

      if (INTERACTIVE_ROLES.has(role) || role === "heading" || role === "columnheader") {
        const txt = (el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim();
        if (txt) return txt.slice(0, 140);
      }

      return safeGetAttr(el, "title")?.trim() || "";
    } catch {
      return "";
    }
  }

  const vw = window.innerWidth || document.documentElement?.clientWidth || 1280;
  const vh = window.innerHeight || document.documentElement?.clientHeight || 800;
  const captchaSignalSet = new Set();
  const visitedDocs = new Set([document]);
  const crossOriginIframes = [];
  const candidates = [];

  function isCaptchaElVisible(el, { minW = 20, minH = 20, requireInViewport = false } = {}) {
    if (!el || el.nodeType !== 1) return false;
    try {
      const ownerWin = el.ownerDocument?.defaultView || window;
      let cur = el;
      let depth = 0;
      while (cur && cur.nodeType === 1 && depth < 32) {
        if (cur.hasAttribute?.("hidden")) return false;
        const st = typeof ownerWin?.getComputedStyle === "function" ? ownerWin.getComputedStyle(cur) : cur.style;
        if (st) {
          if (st.display === "none" || st.visibility === "hidden" || st.visibility === "collapse") return false;
          const op = st.opacity;
          if (op !== "" && op != null && parseFloat(op) <= 0.02) return false;
        }
        cur = cur.parentElement;
        depth++;
      }
      if (typeof el.getBoundingClientRect === "function") {
        const r = el.getBoundingClientRect();
        if (!r) return true;
        if (r.width < minW || r.height < minH) return false;
        // Ignore off-screen hidden containers (e.g. preloaded reCAPTCHA bframes at top: -10000px or tucked badges)
        if (r.bottom <= 0 || r.right <= 0) return false;
        if (requireInViewport && (r.top >= vh || r.left >= vw)) return false;
      }
      return true;
    } catch {
      return true;
    }
  }

  function queryAllSafe(doc, selector) {
    if (typeof doc.querySelectorAll === "function") {
      return Array.from(doc.querySelectorAll(selector) || []);
    }
    const single = doc.querySelector?.(selector);
    return single ? [single] : [];
  }

  function classifyCaptchaIframe(el) {
    if (!el) return null;
    const src = String(safeGetAttr(el, "src") || "");
    const lower = src.toLowerCase();
    if (lower.includes("challenges.cloudflare.com")) {
      return isCaptchaElVisible(el, { minW: 20, minH: 20 }) ? "cloudflare-turnstile" : null;
    }
    if (lower.includes("google.com/recaptcha") || lower.includes("recaptcha.net/recaptcha") || lower.includes("/recaptcha/")) {
      if (el.classList?.contains?.("grecaptcha-badge") || el.closest?.(".grecaptcha-badge")) return null;
      if (String(safeGetAttr(el, "data-size") || "").toLowerCase() === "invisible") return null;
      if (/[?&]size=invisible\\b/i.test(src) || /\\/recaptcha\\/(?:api2|enterprise)\\/webworker/i.test(src)) {
        return null;
      }
      if (/\\/recaptcha\\/(?:api2|enterprise)\\/bframe\\b/i.test(src)) {
        return isCaptchaElVisible(el, { minW: 100, minH: 100, requireInViewport: true }) ? "recaptcha" : null;
      }
      return isCaptchaElVisible(el, { minW: 40, minH: 40 }) ? "recaptcha" : null;
    }
    if (lower.includes("hcaptcha.com")) {
      if (String(safeGetAttr(el, "data-size") || "").toLowerCase() === "invisible") return null;
      if (/[?&]size=invisible\\b/i.test(src)) return null;
      const isChallengeModal = /frame=challenge/i.test(src);
      return isCaptchaElVisible(el, { minW: isChallengeModal ? 100 : 40, minH: isChallengeModal ? 100 : 40, requireInViewport: isChallengeModal })
        ? "hcaptcha"
        : null;
    }
    return null;
  }

  function detectCaptchaInDoc(doc) {
    if (!doc || (typeof doc.querySelector !== "function" && typeof doc.querySelectorAll !== "function")) return;
    try {
      // 1. Cloudflare Turnstile / interstitial challenges
      const cfInterstitial = queryAllSafe(doc, "#challenge-running, #cf-challenge-running, form#challenge-form");
      if (cfInterstitial.some((el) => isCaptchaElVisible(el, { minW: 0, minH: 0 }))) {
        captchaSignalSet.add("cloudflare-turnstile");
      } else {
        const cfWidgets = queryAllSafe(doc, ".cf-turnstile, [data-turnstile-callback], iframe[src*='challenges.cloudflare.com']");
        if (cfWidgets.some((el) => (String(el.tagName || "").toUpperCase() === "IFRAME" ? Boolean(classifyCaptchaIframe(el)) : isCaptchaElVisible(el, { minW: 20, minH: 20 })))) {
          captchaSignalSet.add("cloudflare-turnstile");
        }
      }

      // 2. Google reCAPTCHA — ignore passive/invisible v3 & Enterprise background badges and hidden preloaded bframes
      //    while strictly catching visible interactive checkboxes & active bframe modals.
      const recaptchaEls = queryAllSafe(doc, ".g-recaptcha, iframe[src*='google.com/recaptcha'], iframe[src*='recaptcha.net/recaptcha']");
      for (const el of recaptchaEls) {
        if (!el) continue;
        if (el.classList?.contains?.("grecaptcha-badge") || el.closest?.(".grecaptcha-badge")) continue;
        if (String(safeGetAttr(el, "data-size") || "").toLowerCase() === "invisible") continue;

        const tag = String(el.tagName || "").toUpperCase();
        if (tag === "IFRAME") {
          const hit = classifyCaptchaIframe(el);
          if (hit) {
            captchaSignalSet.add(hit);
            break;
          }
        } else {
          const innerIframe = el.querySelector?.("iframe[src*='recaptcha']");
          const innerSrc = String(safeGetAttr(innerIframe, "src") || "");
          if (el.querySelector?.(".grecaptcha-badge") || /[?&]size=invisible\\b/i.test(innerSrc)) {
            continue;
          }
          if (isCaptchaElVisible(el, { minW: 40, minH: 40 })) {
            captchaSignalSet.add("recaptcha");
            break;
          }
        }
      }

      // 3. hCaptcha — skip invisible widgets and hidden preloaded frames
      const hcaptchaEls = queryAllSafe(doc, ".h-captcha, iframe[src*='hcaptcha.com']");
      for (const el of hcaptchaEls) {
        if (!el) continue;
        const tag = String(el.tagName || "").toUpperCase();
        if (tag === "IFRAME") {
          const hit = classifyCaptchaIframe(el);
          if (hit) {
            captchaSignalSet.add(hit);
            break;
          }
        } else if (String(safeGetAttr(el, "data-size") || "").toLowerCase() !== "invisible" && isCaptchaElVisible(el, { minW: 40, minH: 40 })) {
          captchaSignalSet.add("hcaptcha");
          break;
        }
      }

      // 4. Altcha
      const altchaEls = queryAllSafe(doc, "altcha-widget");
      if (altchaEls.some((el) => isCaptchaElVisible(el, { minW: 20, minH: 20 }))) {
        captchaSignalSet.add("altcha");
      }
    } catch {}
  }

  detectCaptchaInDoc(document);

  const visitedNodes = new Set();

  function hasHiddenAncestor(el) {
    try {
      const ownerDoc = el.ownerDocument || document;
      const ownerWin = ownerDoc.defaultView || window;
      let cur = el.parentElement;
      let hops = 0;
      while (cur && cur.nodeType === Node.ELEMENT_NODE && hops < 48) {
        if (safeHasAttr(cur, "hidden") || safeGetAttr(cur, "aria-hidden") === "true") return true;
        const st = typeof ownerWin.getComputedStyle === "function" ? ownerWin.getComputedStyle(cur) : cur.style;
        if (st) {
          if (st.display === "none" || st.visibility === "hidden" || st.visibility === "collapse") return true;
          if (parseFloat(st.opacity || "1") === 0 && ownerDoc.activeElement !== cur) return true;
        }
        cur = cur.parentElement;
        hops++;
      }
    } catch {}
    return false;
  }

  function walk(node, depth, offsetX = BASE_OFFSET_X, offsetY = BASE_OFFSET_Y, ctx = { inModal: false, inChrome: false }) {
    if (candidates.length >= SCAN_CAP || depth > 24 || !node) return;
    let nodeType = 0;
    let tag = "";
    try {
      nodeType = node.nodeType;
      if (nodeType !== Node.ELEMENT_NODE) return;
      if (visitedNodes.has(node)) return;
      visitedNodes.add(node);
      if (node.id === "__ag_cua_cursor_host__" || node.id === "__ag-annotation-host" || safeHasAttr(node, "data-ag-cua-ignore")) return;
      tag = String(node.tagName || "").toUpperCase();
      if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT" || tag === "TEMPLATE" || (tag === "SVG" && !safeGetAttr(node, "aria-label"))) {
        return;
      }
    } catch {
      return;
    }

    let ownerDoc = document;
    let ownerWin = window;
    let style = null;
    let rect = { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 };
    try {
      ownerDoc = node.ownerDocument || document;
      ownerWin = ownerDoc.defaultView || window;
      style = typeof ownerWin.getComputedStyle === "function" ? ownerWin.getComputedStyle(node) : node.style || null;
      const r = typeof node.getBoundingClientRect === "function" ? node.getBoundingClientRect() : null;
      if (r) rect = r;
    } catch {
      return;
    }

    const vis = classifyVisibility(node, style, rect);
    if (!vis.descend) return;

    const rx = Math.round((rect.left || 0) + offsetX);
    const ry = Math.round((rect.top || 0) + offsetY);
    const rw = Math.round(rect.width || 0);
    const rh = Math.round(rect.height || 0);

    let role = null;
    let hasClickAttr = false;
    try {
      role = getRole(node);
      hasClickAttr = safeHasAttr(node, "onclick") || (style.cursor === "pointer" && (node.tabIndex >= 0 || safeGetAttr(node, "tabindex") !== null));
    } catch {}
    const effectiveRole = role || (hasClickAttr ? "button" : null);

    const isModalNode =
      effectiveRole === "dialog" ||
      effectiveRole === "alertdialog" ||
      safeGetAttr(node, "aria-modal") === "true" ||
      (tag === "DIALOG" && node.open !== false);
    const nextInModal = ctx.inModal || isModalNode;
    const isChromeNode =
      !nextInModal &&
      (tag === "NAV" ||
        tag === "FOOTER" ||
        tag === "HEADER" ||
        effectiveRole === "navigation" ||
        effectiveRole === "contentinfo" ||
        effectiveRole === "banner");
    const nextInChrome = nextInModal ? false : (ctx.inChrome || isChromeNode);

    // Compare frame-local coordinates against this window's viewport (vw, vh) so OOPIFs with
    // non-zero BASE_OFFSET_X/Y are not falsely classified offscreen while still emitting top-level (rx, ry).
    const localX = rx - BASE_OFFSET_X;
    const localY = ry - BASE_OFFSET_Y;
    const isOffscreen = (localY + rh < 0 || localY > vh || localX + rw < 0 || localX > vw);
    let isFocused = false;
    try { isFocused = ownerDoc.activeElement === node; } catch {}

    let emitted = false;
    if (vis.selfVisible) {
      const directText = !effectiveRole ? getDirectText(node) : "";
      const indent = "  ".repeat(Math.min(8, depth));
      const testId = safeGetAttr(node, "data-testid") || "";

      if (effectiveRole && effectiveRole !== "option") {
        const name = getAccessibleName(node, effectiveRole);
        const isLandmark =
          effectiveRole === "navigation" ||
          effectiveRole === "main" ||
          effectiveRole === "dialog" ||
          effectiveRole === "alertdialog" ||
          effectiveRole === "form" ||
          effectiveRole === "table" ||
          effectiveRole === "banner" ||
          effectiveRole === "contentinfo";
        const isMeaningful =
          INTERACTIVE_ROLES.has(effectiveRole) ||
          effectiveRole === "heading" ||
          effectiveRole === "alert" ||
          effectiveRole === "status" ||
          Boolean(name) ||
          isLandmark;

        if (isMeaningful) {
          const suffixParts = [];
          if (name) {
            suffixParts.push(\`"\${name.replace(/"/g, '\\\\"').slice(0, 120)}"\`);
          }
          if (effectiveRole === "heading" && /^H[1-6]$/.test(tag)) {
            suffixParts.push(\`level=\${tag[1]}\`);
          }
          if (effectiveRole === "link") {
            const hrefStr = safeHref(node);
            if (hrefStr) {
              suffixParts.push(\`href="\${hrefStr.length > 90 ? hrefStr.slice(0, 87) + "..." : hrefStr}"\`);
            }
          }

          try {
            if (tag === "INPUT" || tag === "TEXTAREA") {
              const t = (safeGetAttr(node, "type") || "text").toLowerCase();
              if (t === "checkbox" || t === "radio") {
                suffixParts.push(node.checked ? "checked" : "unchecked");
              } else if (t === "password") {
                suffixParts.push(\`value="\${"*".repeat((node.value || "").length)}"\`);
              } else {
                const v = String(node.value ?? "");
                suffixParts.push(\`value="\${v.replace(/\\n/g, "\\\\n").replace(/"/g, '\\\\"').slice(0, 120)}"\`);
              }
            } else if (tag === "SELECT") {
              const selText = node.selectedOptions?.[0]?.text?.trim() ?? node.value ?? "";
              suffixParts.push(\`value="\${String(selText).replace(/"/g, '\\\\"').slice(0, 80)}"\`);
            } else if (node.isContentEditable) {
              const v = (node.innerText || "").trim();
              suffixParts.push(\`value="\${v.replace(/\\n/g, "\\\\n").replace(/"/g, '\\\\"').slice(0, 120)}"\`);
              suffixParts.push("editable");
            }

            if (node.disabled || safeGetAttr(node, "aria-disabled") === "true") suffixParts.push("disabled");
            if (node.readOnly) suffixParts.push("readonly");
            if (isFocused) suffixParts.push("focused");
            if (safeGetAttr(node, "aria-expanded") === "true" || (tag === "DETAILS" && node.open)) suffixParts.push("expanded");
            else if (safeGetAttr(node, "aria-expanded") === "false") suffixParts.push("collapsed");
            if (safeGetAttr(node, "aria-selected") === "true") suffixParts.push("selected");
            if (safeGetAttr(node, "aria-checked") === "true" && tag !== "INPUT") suffixParts.push("checked");
          } catch {}

          suffixParts.push(\`@(\${rx},\${ry} \${rw}x\${rh})\`);
          if (isOffscreen) {
            suffixParts.push("offscreen");
          }

          const isInteractive = INTERACTIVE_ROLES.has(effectiveRole) || hasClickAttr;
          const isSemantic = isInteractive || effectiveRole === "heading" || effectiveRole === "form" || effectiveRole === "dialog" || effectiveRole === "alertdialog" || effectiveRole === "alert" || effectiveRole === "status" || effectiveRole === "table";

          candidates.push({
            order: candidates.length,
            node,
            indent,
            role: effectiveRole,
            name,
            tag: tag.toLowerCase(),
            testId,
            suffix: suffixParts.join(" "),
            isOffscreen,
            inModal: nextInModal,
            inChrome: nextInChrome,
            isFocused,
            isInteractive,
            isSemantic,
          });
          emitted = true;
        }
      } else if (directText.length > 0) {
        const escapedText = directText.replace(/"/g, '\\\\"').slice(0, 160);
        const suffix = \`"\${escapedText}" @(\${rx},\${ry} \${rw}x\${rh})\${isOffscreen ? " offscreen" : ""}\`;
        candidates.push({
          order: candidates.length,
          node,
          indent,
          role: "text",
          name: directText.slice(0, 140),
          tag: tag.toLowerCase(),
          testId,
          suffix,
          isOffscreen,
          inModal: nextInModal,
          inChrome: nextInChrome,
          isFocused,
          isInteractive: false,
          isSemantic: false,
        });
        emitted = true;
      }
    }

    // Only prune heading/textbox descendants when they contain NO interactive descendants
    if (emitted && (effectiveRole === "heading" || effectiveRole === "textbox")) {
      let hasInteractiveDesc = false;
      try {
        if (typeof node.querySelector === "function" && node.querySelector(INTERACTIVE_DESCENDANT_SELECTOR)) {
          hasInteractiveDesc = true;
        } else if (node.shadowRoot && typeof node.shadowRoot.querySelector === "function" && node.shadowRoot.querySelector(INTERACTIVE_DESCENDANT_SELECTOR)) {
          hasInteractiveDesc = true;
        }
      } catch {}
      if (!hasInteractiveDesc) {
        return;
      }
    }

    const nextDepth = emitted ? depth + 1 : depth;
    const nextCtx = { inModal: nextInModal, inChrome: nextInChrome };

    let shadowChildren = null;
    try {
      shadowChildren = node.shadowRoot?.children || null;
    } catch {}
    if (shadowChildren) {
      for (let i = 0; i < shadowChildren.length; i++) {
        if (candidates.length >= SCAN_CAP) break;
        walk(shadowChildren[i], nextDepth, offsetX, offsetY, nextCtx);
      }
    }

    let lightChildren = null;
    try {
      lightChildren = node.children || null;
    } catch {}
    if (lightChildren) {
      for (let i = 0; i < lightChildren.length; i++) {
        if (candidates.length >= SCAN_CAP) break;
        walk(lightChildren[i], nextDepth, offsetX, offsetY, nextCtx);
      }
    }

    if (tag === "IFRAME" || tag === "FRAME") {
      let frameDoc = null;
      try {
        const frameCaptcha = classifyCaptchaIframe(node);
        if (frameCaptcha) captchaSignalSet.add(frameCaptcha);
        frameDoc = node.contentDocument || null;
      } catch {
        frameDoc = null;
      }
      if (frameDoc && !visitedDocs.has(frameDoc)) {
        try {
          visitedDocs.add(frameDoc);
          detectCaptchaInDoc(frameDoc);
          const childRoot = frameDoc.body || frameDoc.documentElement;
          if (childRoot) {
            const childOffsetX = offsetX + (rect.left || 0) + (node.clientLeft || 0);
            const childOffsetY = offsetY + (rect.top || 0) + (node.clientTop || 0);
            walk(childRoot, nextDepth + 1, childOffsetX, childOffsetY, nextCtx);
          }
        } catch {}
      } else if (!frameDoc) {
        // Record cross-origin OOPIF geometry for CDP child session inspection
        try {
          const rawSrc = String(node.src || safeGetAttr(node, "src") || "");
          let resolvedSrc = rawSrc;
          try {
            if (rawSrc) resolvedSrc = new URL(rawSrc, location.href).href;
          } catch {}
          const fw = Math.round(node.clientWidth || rect.width || 0);
          const fh = Math.round(node.clientHeight || rect.height || 0);
          crossOriginIframes.push({
            src: rawSrc,
            resolvedSrc,
            title: safeGetAttr(node, "title") || safeGetAttr(node, "aria-label") || "",
            name: safeGetAttr(node, "name") || "",
            left: Math.round(offsetX + (rect.left || 0) + (node.clientLeft || 0)),
            top: Math.round(offsetY + (rect.top || 0) + (node.clientTop || 0)),
            width: fw,
            height: fh,
            visible: vis.selfVisible && fw > 2 && fh > 2,
          });
        } catch {}
      }
    }
  }

  // Pre-walk active modal/dialog portals first so end-of-body React/Radix/MUI portals are never starved by SCAN_CAP
  const MODAL_ROOT_SELECTOR = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open]';
  try {
    const modalRoots = queryAllSafe(document, MODAL_ROOT_SELECTOR);
    const bodyKids = document.body?.children || [];
    for (let i = 0; i < bodyKids.length && modalRoots.length < 32; i++) {
      try {
        const sr = bodyKids[i]?.shadowRoot;
        if (sr) {
          for (const m of queryAllSafe(sr, MODAL_ROOT_SELECTOR)) modalRoots.push(m);
        }
      } catch {}
    }
    for (const modalEl of modalRoots) {
      if (!modalEl || visitedNodes.has(modalEl) || hasHiddenAncestor(modalEl)) continue;
      walk(modalEl, 1, BASE_OFFSET_X, BASE_OFFSET_Y, { inModal: true, inChrome: false });
    }
  } catch {}

  if (document.body) {
    walk(document.body, 1, BASE_OFFSET_X, BASE_OFFSET_Y, { inModal: false, inChrome: false });
  } else if (document.documentElement) {
    walk(document.documentElement, 1, BASE_OFFSET_X, BASE_OFFSET_Y, { inModal: false, inChrome: false });
  }

  // Collapse repetitive offscreen nav/footer link clusters (>= 4 consecutive offscreen chrome nodes)
  const items = [];
  let cluster = [];
  const flushCluster = () => {
    if (cluster.length >= 4) {
      const linkCount = cluster.filter((c) => c.role === "link").length;
      const label = linkCount > 0 ? "offscreen nav/footer links" : "offscreen nav/footer items";
      items.push({
        isSummaryCluster: true,
        order: cluster[0].order,
        line: \`\${cluster[0].indent}[+\${cluster.length} \${label}]\`,
      });
    } else {
      for (const c of cluster) items.push(c);
    }
    cluster = [];
  };

  for (const c of candidates) {
    const collapsible =
      c.isOffscreen &&
      c.inChrome &&
      !c.inModal &&
      !c.isFocused &&
      (c.role === "link" || c.role === "text" || c.role === "button" || c.role === "listitem");
    if (collapsible) {
      cluster.push(c);
    } else {
      flushCluster();
      items.push(c);
    }
  }
  flushCluster();

  // 3-Tier Priority Budgeting (Tier 1: active dialog/modal & focused; Tier 2: in-viewport; Tier 3: offscreen semantic/content)
  const realCandidates = items.filter((it) => !it.isSummaryCluster);
  let selectedSet = null;
  let omittedCount = 0;

  if (realCandidates.length <= MAX) {
    selectedSet = new Set(realCandidates);
  } else {
    const tier1 = [];
    const tier2Primary = [];
    const tier2Text = [];
    const tier3Semantic = [];
    const tier3Other = [];
    for (const c of realCandidates) {
      if (c.inModal || c.isFocused || c.role === "dialog" || c.role === "alertdialog" || c.role === "alert") {
        tier1.push(c);
      } else if (!c.isOffscreen) {
        if (c.isSemantic) tier2Primary.push(c);
        else tier2Text.push(c);
      } else {
        if (c.isSemantic) tier3Semantic.push(c);
        else tier3Other.push(c);
      }
    }
    selectedSet = new Set();
    const fillFrom = (bucket) => {
      for (const c of bucket) {
        if (selectedSet.size >= MAX) break;
        selectedSet.add(c);
      }
    };
    fillFrom(tier1);
    fillFrom(tier2Primary);
    fillFrom(tier2Text);
    fillFrom(tier3Semantic);
    fillFrom(tier3Other);
    omittedCount = realCandidates.length - selectedSet.size;
  }

  const lines = [];
  let nextIdx = 1;
  let focusedSummary = null;

  for (const item of items) {
    if (item.isSummaryCluster) {
      lines.push(item.line);
      continue;
    }
    if (!selectedSet.has(item)) continue;
    const idx = nextIdx++;
    store.set(idx, item.node);
    metaStore.set(idx, {
      role: item.role,
      name: item.name,
      tag: item.tag,
      testId: item.testId,
    });
    const idxLabel = \`[\${INDEX_PREFIX}\${idx}]\`;
    const line = \`\${item.indent}\${idxLabel} \${item.role}\${item.suffix ? " " + item.suffix : ""}\`;
    if (item.isFocused && !focusedSummary) {
      focusedSummary = line.trim().slice(0, 140);
    }
    lines.push(line);
  }

  if (omittedCount > 0) {
    lines.push(\`  [... +\${omittedCount} lower-priority/offscreen elements omitted (budget=\${MAX}; scroll or pass max_elements)]\`);
  }

  return {
    title: document.title || "",
    url: location.href,
    viewport: { width: vw, height: vh },
    scroll: { x: Math.round(window.scrollX || 0), y: Math.round(window.scrollY || 0) },
    elementCount: nextIdx - 1,
    omittedCount,
    focused: focusedSummary,
    captchaSignals: Array.from(captchaSignalSet),
    crossOriginIframes,
    lines
  };
})()`;
};

const QUERY_SMART_FN_SOURCE = `
  ${parseLocatorTargetToSteps.toString()}

  function getTopLevelRect(el) {
    const r = el.getBoundingClientRect ? el.getBoundingClientRect() : { left: 200, top: 200, width: 40, height: 24 };
    let offX = 0;
    let offY = 0;
    try {
      let curWin = el.ownerDocument?.defaultView;
      while (curWin && curWin !== window && curWin.frameElement) {
        const fr = curWin.frameElement.getBoundingClientRect();
        offX += fr.left + (curWin.frameElement.clientLeft || 0);
        offY += fr.top + (curWin.frameElement.clientTop || 0);
        curWin = curWin.parent;
      }
    } catch {}
    return {
      left: r.left + offX,
      top: r.top + offY,
      width: r.width,
      height: r.height
    };
  }

  function normStr(s) {
    return String(s ?? "").replace(/\\s+/g, " ").trim();
  }

  function matchStr(candidate, expected, exact) {
    if (expected == null || expected === "") return true;
    const a = normStr(candidate);
    const b = normStr(expected);
    if (exact) return a === b;
    return a.toLowerCase().includes(b.toLowerCase());
  }

  function isIgnoredCuaEl(el) {
    try {
      return !el || el.id === "__ag_cua_cursor_host__" || el.id === "__ag-annotation-host" || Boolean(el.closest?.("[data-ag-cua-ignore]"));
    } catch {
      return true;
    }
  }

  function computeRole(el) {
    if (!el || el.nodeType !== 1) return "";
    try {
      const explicit = el.getAttribute?.("role")?.trim().split(/\\s+/)[0]?.toLowerCase();
      if (explicit) return explicit;
      const tag = String(el.tagName || "").toUpperCase();
      if (tag === "BUTTON" || tag === "SUMMARY") return "button";
      if (tag === "A" && el.hasAttribute?.("href")) return "link";
      if (tag === "SELECT") return el.hasAttribute?.("multiple") || el.size > 1 ? "listbox" : "combobox";
      if (tag === "TEXTAREA") return "textbox";
      if (tag === "OPTION") return "option";
      if (tag === "IMG") return "img";
      if (tag === "NAV") return "navigation";
      if (tag === "MAIN") return "main";
      if (tag === "DIALOG") return "dialog";
      if (tag === "FORM") return "form";
      if (tag === "TABLE") return "table";
      if (tag === "TR") return "row";
      if (tag === "TH") return "columnheader";
      if (tag === "TD") return "cell";
      if (tag === "LI") return "listitem";
      if (/^H[1-6]$/.test(tag)) return "heading";
      if (tag === "INPUT") {
        const t = String(el.getAttribute?.("type") || "text").toLowerCase();
        if (t === "checkbox") return "checkbox";
        if (t === "radio") return "radio";
        if (t === "range") return "slider";
        if (t === "number") return "spinbutton";
        if (t === "search") return "searchbox";
        if (t === "file") return "file_input";
        if (t === "hidden") return "";
        if (t === "button" || t === "submit" || t === "reset" || t === "image") return "button";
        return "textbox";
      }
      if (el.isContentEditable) return "textbox";
    } catch {}
    return "";
  }

  function computeAccName(el) {
    if (!el || el.nodeType !== 1) return "";
    try {
      const aria = el.getAttribute?.("aria-label");
      if (aria && aria.trim()) return normStr(aria);
      const doc = el.ownerDocument || document;
      const labelledBy = el.getAttribute?.("aria-labelledby");
      if (labelledBy && doc.getElementById) {
        const parts = labelledBy
          .trim()
          .split(/\\s+/)
          .map((id) => doc.getElementById(id)?.innerText || doc.getElementById(id)?.textContent || "")
          .filter(Boolean);
        if (parts.length > 0) return normStr(parts.join(" "));
      }
      const tag = String(el.tagName || "").toUpperCase();
      if ((tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") && el.id && doc.querySelectorAll) {
        try {
          const esc = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(el.id) : el.id;
          const labels = doc.querySelectorAll(\`label[for="\${esc}"]\`);
          const txt = Array.from(labels).map((l) => l.innerText || l.textContent || "").join(" ");
          if (txt.trim()) return normStr(txt);
        } catch {}
      }
      if (typeof el.closest === "function") {
        const wrappingLabel = el.closest("label");
        if (wrappingLabel) {
          const txt = wrappingLabel.innerText || wrappingLabel.textContent || "";
          if (txt.trim()) return normStr(txt);
        }
      }
      if (tag === "INPUT" && ["button", "submit", "reset"].includes(String(el.type || "").toLowerCase())) {
        if (el.value) return normStr(el.value);
      }
      if (tag === "IMG") {
        return normStr(el.getAttribute?.("alt") || el.getAttribute?.("title") || "");
      }
      return normStr(el.innerText || el.textContent || el.getAttribute?.("placeholder") || el.getAttribute?.("title") || "");
    } catch {
      return "";
    }
  }

  function isElVisible(el) {
    if (!el || el.nodeType !== 1 || !el.isConnected) return false;
    const win = el.ownerDocument?.defaultView || window;
    try {
      if (el.hasAttribute?.("hidden") || el.getAttribute?.("aria-hidden") === "true") return false;
      const st = typeof win?.getComputedStyle === "function" ? win.getComputedStyle(el) : el.style;
      if (st) {
        if (st.display === "none" || st.visibility === "hidden" || st.visibility === "collapse") return false;
        if (parseFloat(st.opacity || "1") === 0) return false;
        if (st.display === "contents") return true;
      }
      const r = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 1, height: 1 };
      return r.width > 0 && r.height > 0;
    } catch {
      return false;
    }
  }

  function collectSearchRoots(startRoot = document, maxDepth = 12) {
    const roots = [];
    const visited = new Set();
    const queue = [{ root: startRoot, depth: 0 }];
    while (queue.length > 0) {
      const { root, depth } = queue.shift();
      if (!root || visited.has(root) || depth > maxDepth) continue;
      visited.add(root);
      roots.push(root);
      let elements = [];
      try {
        if (typeof root.querySelectorAll === "function") {
          elements = Array.from(root.querySelectorAll("*"));
        } else {
          const stack = root.body ? [root.body] : root.documentElement ? [root.documentElement] : Array.from(root.children || []);
          while (stack.length > 0) {
            const cur = stack.shift();
            if (!cur) continue;
            elements.push(cur);
            if (cur.children?.length) {
              for (const ch of cur.children) stack.push(ch);
            }
          }
        }
      } catch {}
      for (const el of elements) {
        if (isIgnoredCuaEl(el)) continue;
        try {
          if (el.shadowRoot && !visited.has(el.shadowRoot)) {
            queue.push({ root: el.shadowRoot, depth: depth + 1 });
          }
        } catch {}
        let tag = "";
        try {
          tag = String(el.tagName || "").toUpperCase();
        } catch {}
        if (tag === "IFRAME" || tag === "FRAME") {
          try {
            const childDoc = el.contentDocument;
            if (childDoc && !visited.has(childDoc)) {
              queue.push({ root: childDoc, depth: depth + 1 });
            }
          } catch {}
        }
      }
    }
    return roots;
  }

  function collectSubtreeRoots(container) {
    if (!container) return [];
    if (container === document || container.nodeType === 9 || container.nodeType === 11) {
      return collectSearchRoots(container);
    }
    const roots = [container];
    try {
      if (container.shadowRoot) {
        for (const r of collectSearchRoots(container.shadowRoot)) roots.push(r);
      }
      for (const el of container.querySelectorAll?.("*") || []) {
        if (isIgnoredCuaEl(el)) continue;
        if (el.shadowRoot) {
          for (const r of collectSearchRoots(el.shadowRoot)) roots.push(r);
        }
        const tag = String(el.tagName || "").toUpperCase();
        if ((tag === "IFRAME" || tag === "FRAME") && el.contentDocument) {
          for (const r of collectSearchRoots(el.contentDocument)) roots.push(r);
        }
      }
    } catch {}
    return roots;
  }

  function findCandidatesInScopes(scopes, step) {
    const raw = [];
    const seen = new Set();
    const pushUnique = (el) => {
      if (!el || isIgnoredCuaEl(el) || seen.has(el)) return;
      seen.add(el);
      raw.push(el);
    };

    const allRoots = [];
    const seenRoots = new Set();
    for (const s of scopes) {
      for (const r of collectSubtreeRoots(s)) {
        if (r && !seenRoots.has(r)) {
          seenRoots.add(r);
          allRoots.push(r);
        }
      }
    }

    for (const root of allRoots) {
      if (step.kind === "css") {
        try {
          if (root.matches && root !== document && root.nodeType === 1 && root.matches(step.selector)) {
            pushUnique(root);
          }
        } catch {}
        try {
          for (const el of root.querySelectorAll?.(step.selector) || []) pushUnique(el);
        } catch (err) {
          return { error: \`Invalid selector "\${step.selector}": \${err?.message || err}\`, items: [] };
        }
      } else if (step.kind === "frame") {
        const iframes = [];
        try {
          for (const el of root.querySelectorAll?.(step.selector) || []) iframes.push(el);
        } catch (err) {
          return { error: \`Invalid frame selector "\${step.selector}": \${err?.message || err}\`, items: [] };
        }
        for (const ifr of iframes) {
          try {
            if (ifr.contentDocument) pushUnique(ifr.contentDocument);
          } catch {}
        }
      } else if (step.kind === "testid") {
        const exact = step.exact !== false;
        for (const el of root.querySelectorAll?.("[data-testid]") || []) {
          if (matchStr(el.getAttribute("data-testid"), step.testId, exact)) pushUnique(el);
        }
      } else if (step.kind === "placeholder") {
        for (const el of root.querySelectorAll?.("[placeholder]") || []) {
          if (matchStr(el.getAttribute("placeholder"), step.text, Boolean(step.exact))) pushUnique(el);
        }
      } else if (step.kind === "role") {
        const wantRole = String(step.role || "").trim().toLowerCase();
        for (const el of root.querySelectorAll?.("*") || []) {
          if (isIgnoredCuaEl(el)) continue;
          if (computeRole(el) !== wantRole) continue;
          if (step.name != null && step.name !== "" && !matchStr(computeAccName(el), step.name, Boolean(step.exact))) {
            continue;
          }
          pushUnique(el);
        }
      } else if (step.kind === "label") {
        const doc = root.ownerDocument || (root.nodeType === 9 ? root : document);
        for (const lbl of root.querySelectorAll?.("label") || []) {
          if (!matchStr(lbl.innerText || lbl.textContent || "", step.text, Boolean(step.exact))) continue;
          const forId = lbl.getAttribute?.("for");
          if (forId && doc.getElementById) {
            const target = doc.getElementById(forId);
            if (target) pushUnique(target);
          }
          const nested = lbl.querySelector?.("input,textarea,select,[contenteditable]");
          if (nested) pushUnique(nested);
        }
        for (const el of root.querySelectorAll?.("input,textarea,select,button,[role],[contenteditable]") || []) {
          const aria = el.getAttribute?.("aria-label") || "";
          if (aria && matchStr(aria, step.text, Boolean(step.exact))) {
            pushUnique(el);
            continue;
          }
          const lby = el.getAttribute?.("aria-labelledby");
          if (lby && doc.getElementById) {
            const txt = lby.trim().split(/\\s+/).map((id) => doc.getElementById(id)?.innerText || doc.getElementById(id)?.textContent || "").join(" ");
            if (txt && matchStr(txt, step.text, Boolean(step.exact))) pushUnique(el);
          }
        }
      } else if (step.kind === "text") {
        const matchedHere = [];
        for (const el of root.querySelectorAll?.("*") || []) {
          if (isIgnoredCuaEl(el)) continue;
          const tag = String(el.tagName || "").toUpperCase();
          if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT") continue;
          const txt = el.innerText || el.textContent || el.value || "";
          if (matchStr(txt, step.text, Boolean(step.exact))) {
            matchedHere.push(el);
          }
        }
        const matchedSet = new Set(matchedHere);
        for (const el of matchedHere) {
          let hasMatchingChild = false;
          for (const ch of el.children || []) {
            if (matchedSet.has(ch)) {
              hasMatchingChild = true;
              break;
            }
          }
          if (!hasMatchingChild) pushUnique(el);
        }
      }
    }
    return { error: null, items: raw };
  }

  function runLocatorSteps(steps) {
    let current = [document];
    for (const step of steps || []) {
      if (step.kind === "first") {
        current = current.length > 0 ? [current[0]] : [];
      } else if (step.kind === "last") {
        current = current.length > 0 ? [current[current.length - 1]] : [];
      } else if (step.kind === "nth") {
        const idx = Number(step.index);
        const norm = idx < 0 ? current.length + idx : idx;
        current = norm >= 0 && norm < current.length ? [current[norm]] : [];
      } else if (step.kind === "filter") {
        current = current.filter((el) => {
          const txt = normStr(el.innerText || el.textContent || el.value || "");
          if (step.hasText && !matchStr(txt, step.hasText, Boolean(step.exact))) return false;
          if (step.hasNotText && matchStr(txt, step.hasNotText, Boolean(step.exact))) return false;
          return true;
        });
      } else {
        const res = findCandidatesInScopes(current, step);
        if (res.error) return { ok: false, error: res.error, items: [] };
        current = res.items;
        if (step.kind === "frame" && current.length === 0) {
          return {
            ok: false,
            error: \`No same-origin frame matched selector "\${step.selector}" (or frame is cross-origin)\`,
            crossOriginOrMissingFrame: true,
            items: []
          };
        }
      }
    }
    return { ok: true, error: null, items: current };
  }

  function queryAcrossSameOriginFrames(fn, startRoot = document) {
    const roots = collectSearchRoots(startRoot);
    for (const root of roots) {
      try {
        const m = fn(root);
        if (m) return m;
      } catch {}
    }
    return null;
  }

  function trySemanticRebind(specIndex) {
    const meta = window.__agCuaMeta?.get(specIndex) || null;
    if (!meta) return null;
    const filterVisible = (arr) => arr.filter((cand) => cand && cand.isConnected && isElVisible(cand));

    if (meta.testId) {
      const byTestId = runLocatorSteps([{ kind: "testid", testId: meta.testId, exact: true }]);
      const vis = filterVisible(byTestId.items || []);
      if (vis.length === 1) {
        window.__agCuaMap?.set(specIndex, vis[0]);
        return { el: vis[0], meta };
      }
    }

    if (meta.role && meta.role !== "text" && meta.name) {
      const byRole = runLocatorSteps([{ kind: "role", role: meta.role, name: meta.name, exact: true }]);
      let vis = filterVisible(byRole.items || []);
      if (vis.length > 1 && meta.tag) {
        const tagNarrowed = vis.filter((c) => String(c.tagName || "").toLowerCase() === meta.tag);
        if (tagNarrowed.length === 1) vis = tagNarrowed;
      }
      if (vis.length === 1) {
        window.__agCuaMap?.set(specIndex, vis[0]);
        return { el: vis[0], meta };
      }
    }
    return null;
  }

  function resolveTargetElement(spec) {
    if (typeof spec === "number") {
      const mapped = window.__agCuaMap?.get(spec) || null;
      if (mapped && mapped.isConnected) {
        return { el: mapped, error: null, rebound: false };
      }
      const rebound = trySemanticRebind(spec);
      if (rebound && rebound.el && rebound.el.isConnected) {
        return { el: rebound.el, error: null, rebound: true, reboundFrom: rebound.meta };
      }
      return {
        el: null,
        error: \`Element [\${spec}] is missing or detached from DOM. Call getAXState / browser_tab_state to refresh indices.\`
      };
    }
    if (typeof spec === "string" && spec.trim()) {
      const sel = spec.trim();
      let steps;
      try {
        steps = parseLocatorTargetToSteps(sel);
      } catch (err) {
        return { el: null, error: String(err?.message || err) };
      }
      const pipeRes = runLocatorSteps(steps);
      if (!pipeRes.ok) {
        return { el: null, error: pipeRes.error };
      }
      const items = (pipeRes.items || []).filter((c) => c && c.isConnected);
      const found = items.find((c) => isElVisible(c)) || items[0] || null;
      if (!found) {
        return { el: null, error: \`No element matched selector: \${sel}\` };
      }
      return { el: found, error: null, rebound: false };
    }
    return { el: null, error: "Invalid element target specification" };
  }
`;

/**
 * Generate JS expression to resolve an element by index or selector, scroll into view, and return geometry + metadata.
 */
export function buildPrepareElementExpr(targetSpec, { focus = false } = {}) {
  const payload = JSON.stringify({ targetSpec, focus });
  return `(() => {
    const { targetSpec, focus } = ${payload};
    ${QUERY_SMART_FN_SOURCE}
    const { el, error, rebound, reboundFrom } = resolveTargetElement(targetSpec);
    if (!el) {
      return { ok: false, error };
    }

    el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    if (focus && typeof el.focus === "function") {
      el.focus({ preventScroll: true });
    }
    const r = getTopLevelRect(el);
    return {
      ok: true,
      tag: el.tagName,
      type: el.getAttribute?.("type") || "",
      x: r.left + r.width / 2,
      y: r.top + r.height / 2,
      rect: { x: r.left, y: r.top, width: r.width, height: r.height },
      ...(rebound ? { rebound: true, reboundFrom } : {})
    };
  })()`;
}

/**
 * Generate JS expression returning the live DOM Element handle (for CDP Runtime.evaluate objectId)
 * using the unified open-Shadow-DOM & same-origin frame locator pipeline + 1-shot semantic rebind.
 */
export function buildResolveElementRefExpr(spec) {
  const serialized = JSON.stringify(spec);
  return `(() => {
    const resolveSpec = ${serialized};
    ${QUERY_SMART_FN_SOURCE}
    const resolved = resolveTargetElement(resolveSpec);
    return resolved?.el || null;
  })()`;
}

/**
 * Generate JS expression to evaluate rich wait_for predicates (`text`, `textGone`, `urlContains`)
 * across open Shadow DOM and accessible same-origin frames.
 */
export function buildWaitPredicateExpr({ text = null, textGone = null, urlContains = null } = {}) {
  const payload = JSON.stringify({ text, textGone, urlContains });
  return `(() => {
    const { text, textGone, urlContains } = ${payload};
    ${QUERY_SMART_FN_SOURCE}
    const curUrl = typeof location !== "undefined" ? String(location.href || "") : String(document.URL || "");
    const urlOk = !urlContains || curUrl.includes(urlContains);
    let textOk = !text;
    let textGoneOk = !textGone;
    if (text || textGone) {
      let combined = "";
      const roots = collectSearchRoots(document);
      for (const root of roots) {
        try {
          if (root === document || root.nodeType === 9) {
            combined += "\\n" + (root.body?.innerText || root.documentElement?.textContent || "");
          } else if (root.nodeType === 11) {
            for (const ch of root.children || []) {
              if (!isIgnoredCuaEl(ch)) {
                combined += "\\n" + (ch.innerText || ch.textContent || "");
              }
            }
          }
        } catch {}
      }
      if (text) textOk = combined.includes(text);
      if (textGone) textGoneOk = !combined.includes(textGone);
    }
    return {
      ok: true,
      url: curUrl,
      urlOk,
      textOk,
      textGoneOk,
      satisfied: Boolean(urlOk && textOk && textGoneOk)
    };
  })()`;
}

/**
 * Generate JS expression to inspect the active element or viewport center for keyboard/scroll cursor anchoring.
 */
export function buildGetActiveElementAnchorExpr() {
  return `(() => {
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const active = document.activeElement;
    if (
      active &&
      active !== document.body &&
      active !== document.documentElement &&
      active.id !== "__ag_cua_cursor_host__" &&
      active.id !== "__ag-annotation-host" &&
      !active.closest?.("[data-ag-cua-ignore]") &&
      typeof active.getBoundingClientRect === "function"
    ) {
      const r = active.getBoundingClientRect();
      if (r.width >= 2 && r.height >= 2) {
        return {
          hasActiveElement: true,
          x: r.left + r.width / 2,
          y: r.top + r.height / 2,
          rect: { x: r.left, y: r.top, width: r.width, height: r.height },
          viewportWidth: vw,
          viewportHeight: vh
        };
      }
    }
    return {
      hasActiveElement: false,
      x: vw / 2,
      y: vh / 2,
      rect: null,
      viewportWidth: vw,
      viewportHeight: vh
    };
  })()`;
}

/**
 * Generate JS expression to set the value of an indexed or selector-targeted element (React/Vue/DOM safe).
 */
export function buildSetValueExpr(targetSpec, value) {
  const payload = JSON.stringify({ targetSpec, value: String(value ?? "") });
  return `(() => {
    const { targetSpec, value } = ${payload};
    ${QUERY_SMART_FN_SOURCE}
    const { el, error, rebound, reboundFrom } = resolveTargetElement(targetSpec);
    if (!el) {
      return { ok: false, error };
    }
    el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    if (typeof el.focus === "function") el.focus({ preventScroll: true });
    const r = getTopLevelRect(el);
    const geom = {
      x: r.left + r.width / 2,
      y: r.top + r.height / 2,
      rect: { x: r.left, y: r.top, width: r.width, height: r.height },
      ...(rebound ? { rebound: true, reboundFrom } : {})
    };

    if (el.tagName === "SELECT") {
      let matched = false;
      for (const opt of el.options) {
        if (opt.value === value || opt.text.trim() === value || opt.text.trim().toLowerCase() === value.toLowerCase()) {
          el.value = opt.value;
          matched = true;
          break;
        }
      }
      if (!matched) {
        return { ok: false, error: \`No <option> matching "\${value}" in <select>\` };
      }
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return { ok: true, value: el.value, ...geom };
    }

    if (el.isContentEditable) {
      el.innerText = value;
      const inputEv = typeof InputEvent === "function"
        ? new InputEvent("input", { bubbles: true, data: value, inputType: "insertText" })
        : new Event("input", { bubbles: true });
      el.dispatchEvent(inputEv);
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return { ok: true, value, ...geom };
    }

    const ownerWin = el.ownerDocument?.defaultView || window;
    const proto = el.tagName === "TEXTAREA" ? ownerWin.HTMLTextAreaElement?.prototype : ownerWin.HTMLInputElement?.prototype;
    const setter = proto ? Object.getOwnPropertyDescriptor(proto, "value")?.set : null;
    if (setter) {
      setter.call(el, value);
    } else {
      el.value = value;
    }
    const replaceInputEv = typeof InputEvent === "function"
      ? new InputEvent("input", { bubbles: true, data: value, inputType: "insertReplacementText" })
      : new Event("input", { bubbles: true });
    el.dispatchEvent(replaceInputEv);
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return { ok: true, value: el.value, ...geom };
  })()`;
}

/**
 * Generate JS expression to select matching text inside an indexed or selector-targeted element.
 */
export function buildSelectTextExpr(targetSpec, text, options = {}) {
  const payload = JSON.stringify({
    targetSpec,
    text: String(text ?? ""),
    prefix: String(options.prefix ?? ""),
    suffix: String(options.suffix ?? ""),
    selectionType: options.selectionType ?? "text",
  });
  return `(() => {
    const { targetSpec, text, prefix, suffix, selectionType } = ${payload};
    ${QUERY_SMART_FN_SOURCE}
    const { el, error, rebound, reboundFrom } = resolveTargetElement(targetSpec);
    if (!el) {
      return { ok: false, error };
    }
    el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    if (typeof el.focus === "function") el.focus({ preventScroll: true });
    const r = getTopLevelRect(el);
    const geom = {
      x: r.left + r.width / 2,
      y: r.top + r.height / 2,
      rect: { x: r.left, y: r.top, width: r.width, height: r.height },
      ...(rebound ? { rebound: true, reboundFrom } : {})
    };

    const needle = prefix + text + suffix;
    if (typeof el.setSelectionRange === "function" && typeof el.value === "string") {
      const pos = el.value.indexOf(needle);
      if (pos === -1) {
        return { ok: false, error: \`Text "\${text}" (with prefix/suffix) not found in element \${JSON.stringify(targetSpec)}\` };
      }
      const start = pos + prefix.length;
      const end = start + text.length;
      if (selectionType === "cursor_before") el.setSelectionRange(start, start);
      else if (selectionType === "cursor_after") el.setSelectionRange(end, end);
      else el.setSelectionRange(start, end);
      el.dispatchEvent(new Event("select", { bubbles: true }));
      return { ok: true, start, end, ...geom };
    }

    // ContentEditable / general DOM node selection via Range
    const full = el.textContent || "";
    const pos = full.indexOf(needle);
    if (pos === -1) {
      return { ok: false, error: \`Text "\${text}" not found in element \${JSON.stringify(targetSpec)}\` };
    }
    const targetStart = pos + prefix.length;
    const targetEnd = targetStart + text.length;

    const ownerDoc = el.ownerDocument || document;
    const ownerWin = ownerDoc.defaultView || window;
    const walker = ownerDoc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let offset = 0;
    let startNode = null, startOffset = 0, endNode = null, endOffset = 0;
    let current;
    while ((current = walker.nextNode())) {
      const len = current.nodeValue.length;
      if (!startNode && targetStart <= offset + len) {
        startNode = current;
        startOffset = targetStart - offset;
      }
      if (!endNode && targetEnd <= offset + len) {
        endNode = current;
        endOffset = targetEnd - offset;
        break;
      }
      offset += len;
    }
    if (!startNode || !endNode) {
      return { ok: false, error: "Could not resolve DOM text nodes for selection" };
    }
    const range = ownerDoc.createRange();
    if (selectionType === "cursor_before") {
      range.setStart(startNode, startOffset);
      range.setEnd(startNode, startOffset);
    } else if (selectionType === "cursor_after") {
      range.setStart(endNode, endOffset);
      range.setEnd(endNode, endOffset);
    } else {
      range.setStart(startNode, startOffset);
      range.setEnd(endNode, endOffset);
    }
    const sel = ownerWin.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    return { ok: true, start: targetStart, end: targetEnd, ...geom };
  })()`;
}

/**
 * Generate JS expression to paste plain text, Markdown, or HTML into a tab without touching OS clipboard.
 * Trusted-Types CSP safe (no raw innerHTML assignments required).
 */
export function buildPasteExpr(targetSpec, text, format = "text") {
  const payload = JSON.stringify({
    targetSpec,
    text: String(text ?? ""),
    format: String(format ?? "text").toLowerCase(),
  });
  return `(() => {
    const { targetSpec, text, format } = ${payload};
    ${QUERY_SMART_FN_SOURCE}
    let el = null;
    let rebound = false;
    let reboundFrom = null;
    if (targetSpec != null) {
      const resolved = resolveTargetElement(targetSpec);
      if (!resolved.el) {
        return { ok: false, error: resolved.error };
      }
      el = resolved.el;
      rebound = Boolean(resolved.rebound);
      reboundFrom = resolved.reboundFrom || null;
    } else {
      el = document.activeElement;
    }
    if (!el) el = document.body;
    if (typeof el.focus === "function") el.focus({ preventScroll: true });
    const r = getTopLevelRect(el);
    const geom = {
      x: r.left + r.width / 2,
      y: r.top + r.height / 2,
      rect: { x: r.left, y: r.top, width: r.width, height: r.height },
      ...(rebound ? { rebound: true, reboundFrom } : {})
    };

    function htmlToPlainTextSafe(html) {
      if (typeof DOMParser === "function") {
        try {
          const doc = new DOMParser().parseFromString(String(html), "text/html");
          if (doc && doc.body && typeof doc.body.textContent === "string") {
            return doc.body.textContent;
          }
        } catch {}
      }
      return String(html)
        .replace(/<br\\s*\\/?>/gi, "\\n")
        .replace(/<\\/p>/gi, "\\n")
        .replace(/<[^>]+>/g, "")
        .replace(/&nbsp;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'");
    }

    function escapeHtmlSafe(str) {
      return String(str ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
    }

    function sanitizeHrefSafe(rawHref) {
      const cleaned = String(rawHref ?? "").trim();
      if (!cleaned) return "";
      if (/^(?:https?:|mailto:|\\/|#|\\.\\.?\\/)/i.test(cleaned)) {
        return cleaned;
      }
      return "";
    }

    function formatMarkdownInlineSafe(raw) {
      const codeSpans = [];
      const withTokens = String(raw ?? "").replace(/\`([^\`]+)\`/g, (_, code) => {
        const idx = codeSpans.length;
        codeSpans.push("<code>" + escapeHtmlSafe(code) + "</code>");
        return "\\uE000CODE" + idx + "\\uE000";
      });
      let escaped = escapeHtmlSafe(withTokens);
      escaped = escaped.replace(/\\[([^\\]]+)\\]\\(([^)\\s]+)\\)/g, (_, label, href) => {
        const safeUrl = sanitizeHrefSafe(href);
        if (!safeUrl) return label;
        return '<a href="' + escapeHtmlSafe(safeUrl) + '">' + label + "</a>";
      });
      escaped = escaped
        .replace(/\\*\\*([^*]+)\\*\\*/g, "<strong>$1</strong>")
        .replace(/__([^_]+)__/g, "<strong>$1</strong>")
        .replace(/(^|[^*])\\*([^*]+)\\*(?!\\*)/g, "$1<em>$2</em>")
        .replace(/(^|[^\\w])_([^_]+)_(?![\\w])/g, "$1<em>$2</em>")
        .replace(/~~([^~]+)~~/g, "<del>$1</del>");
      return escaped.replace(/\\uE000CODE(\\d+)\\uE000/g, (_, idxStr) => codeSpans[Number(idxStr)] || "");
    }

    function markdownToHtmlSafe(md) {
      const lines = String(md ?? "").replace(/\\r\\n?/g, "\\n").split("\\n");
      const out = [];
      let inCode = false;
      let codeLines = [];
      let listTag = null;
      let paraLines = [];

      const flushPara = () => {
        if (paraLines.length > 0) {
          out.push("<p>" + paraLines.map(formatMarkdownInlineSafe).join("<br>") + "</p>");
          paraLines = [];
        }
      };
      const flushList = () => {
        if (listTag) {
          out.push("</" + listTag + ">");
          listTag = null;
        }
      };

      for (const line of lines) {
        if (/^\\s*\`\`\`/.test(line)) {
          flushPara();
          flushList();
          if (!inCode) {
            inCode = true;
            codeLines = [];
          } else {
            out.push("<pre><code>" + escapeHtmlSafe(codeLines.join("\\n")) + "</code></pre>");
            inCode = false;
            codeLines = [];
          }
          continue;
        }
        if (inCode) {
          codeLines.push(line);
          continue;
        }
        if (!line.trim()) {
          flushPara();
          flushList();
          continue;
        }
        const hMatch = /^(#{1,6})\\s+(.+)$/.exec(line);
        if (hMatch) {
          flushPara();
          flushList();
          const lvl = hMatch[1].length;
          out.push("<h" + lvl + ">" + formatMarkdownInlineSafe(hMatch[2].trim()) + "</h" + lvl + ">");
          continue;
        }
        if (/^\\s*(?:---|\\*\\*\\*|___)\\s*$/.test(line)) {
          flushPara();
          flushList();
          out.push("<hr>");
          continue;
        }
        const bqMatch = /^\\s*>\\s?(.*)$/.exec(line);
        if (bqMatch) {
          flushPara();
          flushList();
          out.push("<blockquote>" + formatMarkdownInlineSafe(bqMatch[1]) + "</blockquote>");
          continue;
        }
        const ulMatch = /^\\s*[-*+]\\s+(.+)$/.exec(line);
        if (ulMatch) {
          flushPara();
          if (listTag !== "ul") {
            flushList();
            listTag = "ul";
            out.push("<ul>");
          }
          out.push("<li>" + formatMarkdownInlineSafe(ulMatch[1]) + "</li>");
          continue;
        }
        const olMatch = /^\\s*\\d+\\.\\s+(.+)$/.exec(line);
        if (olMatch) {
          flushPara();
          if (listTag !== "ol") {
            flushList();
            listTag = "ol";
            out.push("<ol>");
          }
          out.push("<li>" + formatMarkdownInlineSafe(olMatch[1]) + "</li>");
          continue;
        }
        flushList();
        paraLines.push(line);
      }
      if (inCode) {
        out.push("<pre><code>" + escapeHtmlSafe(codeLines.join("\\n")) + "</code></pre>");
      }
      flushPara();
      flushList();
      return out.join("");
    }

    function mdToPlainTextSafe(md) {
      return String(md ?? "")
        .replace(/\\r\\n?/g, "\\n")
        .replace(/\`\`\`[a-zA-Z0-9_-]*\\n?/g, "")
        .replace(/^\\s*#{1,6}\\s+/gm, "")
        .replace(/^\\s*>\\s?/gm, "")
        .replace(/\\[([^\\]]+)\\]\\(([^)]+)\\)/g, "$1")
        .replace(/(\\*\\*|__|~~|\`)/g, "")
        .replace(/(^|\\s)\\*([^*\\n]+)\\*(?=\\s|$)/g, "$1$2");
    }

    const normalizedFormat = format === "markdown" ? "md" : format;
    const isRichFormat = normalizedFormat === "html" || normalizedFormat === "md";
    const htmlPayload = normalizedFormat === "md" ? markdownToHtmlSafe(text) : text;
    const plainFallback =
      normalizedFormat === "html"
        ? htmlToPlainTextSafe(text)
        : normalizedFormat === "md"
          ? mdToPlainTextSafe(text)
          : text;
    let notCancelled = true;
    if (typeof DataTransfer === "function" && typeof ClipboardEvent === "function") {
      try {
        const dt = new DataTransfer();
        if (isRichFormat) {
          try { dt.setData("text/html", htmlPayload); } catch {}
          dt.setData("text/plain", plainFallback);
        } else {
          dt.setData("text/plain", text);
        }
        const ev = new ClipboardEvent("paste", {
          clipboardData: dt,
          bubbles: true,
          cancelable: true
        });
        notCancelled = el.dispatchEvent(ev);
      } catch {}
    }

    if (notCancelled) {
      const ownerDoc = el.ownerDocument || document;
      const ownerWin = ownerDoc.defaultView || window;
      if (el.isContentEditable) {
        if (isRichFormat) {
          try {
            const inserted = ownerDoc.execCommand("insertHTML", false, htmlPayload);
            if (inserted === false) {
              ownerDoc.execCommand("insertText", false, plainFallback);
            }
          } catch {
            ownerDoc.execCommand("insertText", false, plainFallback);
          }
        } else {
          ownerDoc.execCommand("insertText", false, text);
        }
      } else if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") {
        const insertStr = isRichFormat ? plainFallback : text;
        const start = typeof el.selectionStart === "number" ? el.selectionStart : el.value.length;
        const end = typeof el.selectionEnd === "number" ? el.selectionEnd : el.value.length;
        const nextVal = el.value.slice(0, start) + insertStr + el.value.slice(end);
        const proto = el.tagName === "TEXTAREA" ? ownerWin.HTMLTextAreaElement?.prototype : ownerWin.HTMLInputElement?.prototype;
        const setter = proto ? Object.getOwnPropertyDescriptor(proto, "value")?.set : null;
        if (setter) setter.call(el, nextVal);
        else el.value = nextVal;
        if (typeof el.setSelectionRange === "function") {
          const caret = start + insertStr.length;
          el.setSelectionRange(caret, caret);
        }
        const pasteInputEv = typeof InputEvent === "function"
          ? new InputEvent("input", { bubbles: true, data: insertStr, inputType: "insertFromPaste" })
          : new Event("input", { bubbles: true });
        el.dispatchEvent(pasteInputEv);
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }
    return { ok: true, ...geom };
  })()`;
}

/**
 * Secondary accessibility / DOM actions on an indexed or selector-targeted element.
 */
export function buildSecondaryActionExpr(targetSpec, action) {
  const payload = JSON.stringify({ targetSpec, action: String(action ?? "").trim() });
  return `(() => {
    const { targetSpec, action } = ${payload};
    ${QUERY_SMART_FN_SOURCE}
    const { el, error, rebound, reboundFrom } = resolveTargetElement(targetSpec);
    if (!el) {
      return { ok: false, error };
    }
    const r = getTopLevelRect(el);
    const geom = {
      x: r.left + r.width / 2,
      y: r.top + r.height / 2,
      rect: { x: r.left, y: r.top, width: r.width, height: r.height },
      ...(rebound ? { rebound: true, reboundFrom } : {})
    };
    const norm = action.toLowerCase().replace(/\\s+/g, "");
    if (norm === "focus") {
      el.focus();
      return { ok: true, ...geom };
    }
    if (norm === "blur") {
      el.blur();
      return { ok: true, ...geom };
    }
    if (norm === "check") {
      if ("checked" in el && !el.checked) el.click();
      return { ok: true, ...geom };
    }
    if (norm === "uncheck") {
      if ("checked" in el && el.checked) el.click();
      return { ok: true, ...geom };
    }
    if (norm === "expand") {
      if (el.tagName === "DETAILS") { el.open = true; return { ok: true, ...geom }; }
      if (el.getAttribute("aria-expanded") === "false") { el.click(); return { ok: true, ...geom }; }
      return { ok: true, ...geom };
    }
    if (norm === "collapse") {
      if (el.tagName === "DETAILS") { el.open = false; return { ok: true, ...geom }; }
      if (el.getAttribute("aria-expanded") === "true") { el.click(); return { ok: true, ...geom }; }
      return { ok: true, ...geom };
    }
    if (norm === "showmenu" || norm === "contextmenu") {
      const ctxEv = typeof MouseEvent === "function"
        ? new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: geom.x, clientY: geom.y, button: 2 })
        : new Event("contextmenu", { bubbles: true, cancelable: true });
      el.dispatchEvent(ctxEv);
      return { ok: true, ...geom };
    }
    if (norm === "submit") {
      const form = el.tagName === "FORM" ? el : el.closest("form");
      if (!form) return { ok: false, error: "Element is not inside a <form>" };
      if (typeof form.requestSubmit === "function") form.requestSubmit();
      else form.submit();
      return { ok: true, ...geom };
    }
    if (norm === "press" || norm === "click") {
      el.click();
      return { ok: true, ...geom };
    }
    return { ok: false, error: \`Unsupported secondary action "\${action}". Supported: Focus, Blur, Check, Uncheck, Expand, Collapse, ShowMenu, Submit, Press\` };
  })()`;
}

/**
 * Tier-2 Zero-Config File Upload Helpers:
 * Stage chunked base64 file buffers in window.__agCuaUploadStaging and construct real File + DataTransfer objects
 * to assign onto <input type="file"> OR dispatch dragenter/dragover/drop onto custom dropzones!
 */
export function buildInitUploadStagingExpr(uploadId) {
  return `(() => {
    if (!window.__agCuaUploadStaging) {
      Object.defineProperty(window, "__agCuaUploadStaging", {
        value: new Map(),
        configurable: true,
        writable: true,
        enumerable: false
      });
    }
    window.__agCuaUploadStaging.set(${JSON.stringify(uploadId)}, []);
    return { ok: true };
  })()`;
}

export function buildAppendUploadChunkExpr(uploadId, fileIndex, chunkBase64) {
  return `(() => {
    const list = window.__agCuaUploadStaging?.get(${JSON.stringify(uploadId)});
    if (!list) return { ok: false, error: "Upload staging session missing" };
    if (!list[${Number(fileIndex)}]) list[${Number(fileIndex)}] = [];
    list[${Number(fileIndex)}].push(${JSON.stringify(chunkBase64)});
    return { ok: true };
  })()`;
}

export function buildCommitDataTransferUploadExpr({ uploadId, targetSpec = null, fileMetas = [] }) {
  const payload = JSON.stringify({ uploadId, targetSpec, fileMetas });
  return `(() => {
    const { uploadId, targetSpec, fileMetas } = ${payload};
    ${QUERY_SMART_FN_SOURCE}
    const staged = window.__agCuaUploadStaging?.get(uploadId);
    window.__agCuaUploadStaging?.delete(uploadId);
    if (!staged) {
      return { ok: false, error: "Upload staging buffers expired or missing" };
    }

    let el = null;
    if (targetSpec != null) {
      const resolved = resolveTargetElement(targetSpec);
      if (!resolved.el) {
        return { ok: false, error: resolved.error };
      }
      el = resolved.el;
    } else {
      el = queryAcrossSameOriginFrames((doc) => doc.querySelector('input[type="file"]'));
    }
    if (!el) {
      return { ok: false, error: "No <input type=\\"file\\"> or dropzone target found" };
    }

    // If target is a wrapper/label/button/shadow-host containing a hidden <input type="file">,
    // walk light DOM, associated label[for], and nested open ShadowRoots recursively!
    function findNestedFileInput(startEl) {
      const visited = new Set();
      const queue = [startEl];
      let steps = 0;
      while (queue.length > 0 && steps < 2000) {
        const cur = queue.shift();
        if (!cur || visited.has(cur)) continue;
        visited.add(cur);
        steps++;
        if (cur.tagName === "INPUT" && String(cur.type || cur.getAttribute?.("type") || "").toLowerCase() === "file") {
          return cur;
        }
        if (cur.tagName === "LABEL" && cur.htmlFor) {
          try {
            const linked = (cur.ownerDocument || document).getElementById?.(cur.htmlFor);
            if (linked && !visited.has(linked)) queue.push(linked);
          } catch {}
        }
        try {
          if (cur.shadowRoot && !visited.has(cur.shadowRoot)) {
            queue.push(cur.shadowRoot);
          }
        } catch {}
        if (typeof cur.querySelector === "function") {
          try {
            const direct = cur.querySelector('input[type="file"]');
            if (direct) return direct;
          } catch {}
        }
        const kids = cur.children || [];
        for (let k = 0; k < kids.length; k++) {
          if (!visited.has(kids[k])) queue.push(kids[k]);
        }
      }
      return null;
    }

    const fileInput = findNestedFileInput(el);

    const ownerWin = (fileInput || el).ownerDocument?.defaultView || window;
    const DT = ownerWin.DataTransfer || DataTransfer;
    const FileCtor = ownerWin.File || File;
    const dt = new DT();

    for (let i = 0; i < fileMetas.length; i++) {
      const meta = fileMetas[i];
      const b64 = (staged[i] || []).join("");
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let j = 0; j < bin.length; j++) {
        bytes[j] = bin.charCodeAt(j);
      }
      const f = new FileCtor([bytes], meta.name, {
        type: meta.type || "application/octet-stream",
        lastModified: meta.lastModified || Date.now()
      });
      dt.items.add(f);
    }

    const r = getTopLevelRect(el);
    const geom = {
      x: r.left + r.width / 2,
      y: r.top + r.height / 2,
      rect: { x: r.left, y: r.top, width: r.width, height: r.height }
    };

    if (fileInput) {
      const proto = ownerWin.HTMLInputElement?.prototype;
      const filesSetter = proto ? Object.getOwnPropertyDescriptor(proto, "files")?.set : null;
      if (filesSetter) {
        filesSetter.call(fileInput, dt.files);
      } else {
        fileInput.files = dt.files;
      }
      const actualCount = fileInput.files ? fileInput.files.length : 0;
      if (actualCount === 0 && dt.files.length > 0) {
        return { ok: false, error: "Failed to assign files to <input type=\\"file\\"> via DataTransfer (files.length === 0)" };
      }
      fileInput.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      fileInput.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
      const finalCount = actualCount || dt.files.length;
      return {
        ok: true,
        mechanism: "datatransfer_input",
        fileCount: finalCount,
        count: finalCount,
        names: Array.from(fileInput.files || dt.files).map((f) => f.name),
        ...geom
      };
    }

    // Custom dropzone fallback: dispatch dragenter -> dragover -> drop with populated DataTransfer!
    const DragEv = ownerWin.DragEvent || (typeof DragEvent === "function" ? DragEvent : Event);
    for (const evType of ["dragenter", "dragover", "drop"]) {
      let ev;
      try {
        ev = new DragEv(evType, {
          bubbles: true,
          cancelable: true,
          composed: true,
          dataTransfer: dt,
          clientX: geom.x,
          clientY: geom.y
        });
      } catch {
        ev = new Event(evType, { bubbles: true, cancelable: true, composed: true });
        Object.defineProperty(ev, "dataTransfer", { value: dt });
      }
      el.dispatchEvent(ev);
    }
    return {
      ok: true,
      mechanism: "datatransfer_dropzone",
      fileCount: dt.files.length,
      count: dt.files.length,
      names: Array.from(dt.files).map((f) => f.name),
      ...geom
    };
  })()`;
}

/**
 * Pure Codex CursorMotionPath + 240Hz Velocity-Verlet helper source (shared between Node unit tests and in-page ShadowRoot overlay).
 */
export const CODEX_CURSOR_PHYSICS_SOURCE = `
  const CODEX_MOTION_CONFIG = {
    arcFlow: 0.5783555327868779,
    arcSize: 0.2765523188064277,
    boundsMargin: 20,
    candidateCount: 20,
    clickAngleDegrees: -44,
    endpointHandle: 0.15,
    startHandle: 0.41960295031576633,
    scootDistanceThreshold: 196,
    dampingFraction: 0.9,
    responseMin: 0.12,
    responseMax: 2.2,
    responseScaler: 0.7
  };

  const CODEX_SPRINGS = {
    stretch: { dampingFraction: 0.85, response: 0.20 },
    press: { dampingFraction: 0.85, response: 0.20 },
    visibility: { dampingFraction: 0.86, response: 0.42 },
    scootProgress: { dampingFraction: 0.94, response: 0.19 },
    scootPosition: { dampingFraction: 0.90, response: 0.19 },
    rotation: { dampingFraction: 0.90, response: 0.12 },
    scootTilt: { dampingFraction: 0.82, response: 0.055 },
    scootStretch: { dampingFraction: 0.86, response: 0.12 }
  };

  function codexClamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function codexLerp(a, b, t) {
    return a + (b - a) * t;
  }

  function codexNormDeg(deg) {
    const r = deg % 360;
    return r < 0 ? r + 360 : r;
  }

  function codexShortestDegDelta(fromDeg, toDeg) {
    let d = toDeg - fromDeg;
    while (d > 180) d -= 360;
    while (d < -180) d += 360;
    return d;
  }

  function codexDist(a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    return Math.sqrt(dx * dx + dy * dy);
  }

  function codexUnit(v) {
    const len = Math.sqrt(v.x * v.x + v.y * v.y);
    return len < 0.001 ? { x: 1, y: 0 } : { x: v.x / len, y: v.y / len };
  }

  function codexClickDir(angleDeg) {
    const rad = angleDeg * (Math.PI / 180);
    return { x: Math.sin(rad), y: -Math.cos(rad) };
  }

  function codexTangentDegrees(tangent) {
    if (Math.sqrt(tangent.x * tangent.x + tangent.y * tangent.y) < 0.001) {
      return codexNormDeg(CODEX_MOTION_CONFIG.clickAngleDegrees);
    }
    const u = codexUnit(tangent);
    return codexNormDeg(Math.atan2(u.y, u.x) * (180 / Math.PI) + 90);
  }

  function codexCubicPt(p0, c1, c2, p3, t) {
    const u = 1 - t;
    const b0 = u * u * u;
    const b1 = 3 * u * u * t;
    const b2 = 3 * u * t * t;
    const b3 = t * t * t;
    return {
      x: p0.x * b0 + c1.x * b1 + c2.x * b2 + p3.x * b3,
      y: p0.y * b0 + c1.y * b1 + c2.y * b2 + p3.y * b3
    };
  }

  function codexCubicTan(p0, c1, c2, p3, t) {
    const u = 1 - t;
    return {
      x: 3 * u * u * (c1.x - p0.x) + 6 * u * t * (c2.x - c1.x) + 3 * t * t * (p3.x - c2.x),
      y: 3 * u * u * (c1.y - p0.y) + 6 * u * t * (c2.y - c1.y) + 3 * t * t * (p3.y - c2.y)
    };
  }

  function codexEvalPath(path, progress) {
    const p = codexClamp(progress, 0, 1);
    const n = path.segments.length;
    const scaled = p === 1 ? n - 1 : p * n;
    const idx = Math.min(n - 1, Math.max(0, Math.floor(scaled)));
    const seg = path.segments[idx];
    const segStart = idx === 0 ? path.start : path.segments[idx - 1].end;
    const localT = p === 1 ? 1 : scaled - idx;
    return {
      point: codexCubicPt(segStart, seg.control1, seg.control2, seg.end, localT),
      tangent: codexCubicTan(segStart, seg.control1, seg.control2, seg.end, localT)
    };
  }

  function codexClampControl(bounds, origin, dir, dist) {
    const minX = bounds.minX ?? 0;
    const maxX = bounds.maxX ?? bounds.width;
    const minY = bounds.minY ?? 0;
    const maxY = bounds.maxY ?? bounds.height;
    let allowed = dist;
    if (dir.x < 0) allowed = Math.min(allowed, (origin.x - minX) / -dir.x);
    if (dir.x > 0) allowed = Math.min(allowed, (maxX - origin.x) / dir.x);
    if (dir.y < 0) allowed = Math.min(allowed, (origin.y - minY) / -dir.y);
    if (dir.y > 0) allowed = Math.min(allowed, (maxY - origin.y) / dir.y);
    const d = Math.max(0, allowed);
    return { x: origin.x + dir.x * d, y: origin.y + dir.y * d };
  }

  function codexInBounds(pt, bounds, margin) {
    const minX = bounds.minX ?? 0;
    const maxX = bounds.maxX ?? bounds.width;
    const minY = bounds.minY ?? 0;
    const maxY = bounds.maxY ?? bounds.height;
    return pt.x >= minX + margin && pt.x <= maxX - margin && pt.y >= minY + margin && pt.y <= maxY - margin;
  }

  function codexWrapRad(a, b) {
    let d = b - a;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return d;
  }

  function codexMeasurePath(path, bounds, cfg) {
    let length = 0;
    let angleChangeEnergy = 0;
    let maxAngleChange = 0;
    let totalTurn = 0;
    let prevAngle = null;
    let staysInBounds = bounds == null || cfg == null ? true : codexInBounds(path.start, bounds, cfg.boundsMargin);
    let segStart = path.start;
    let prev = path.start;
    for (const seg of path.segments) {
      for (let s = 1; s <= 24; s += 1) {
        const t = s / 24;
        const pt = codexCubicPt(segStart, seg.control1, seg.control2, seg.end, t);
        const stepLen = codexDist(prev, pt);
        length += stepLen;
        if (bounds != null && cfg != null && staysInBounds) {
          staysInBounds = codexInBounds(pt, bounds, cfg.boundsMargin);
        }
        if (stepLen > 0.01) {
          const ang = Math.atan2(pt.y - prev.y, pt.x - prev.x);
          if (prevAngle != null) {
            const delta = codexWrapRad(prevAngle, ang);
            angleChangeEnergy += delta * delta;
            maxAngleChange = Math.max(maxAngleChange, Math.abs(delta));
            totalTurn += Math.abs(delta);
          }
          prevAngle = ang;
        }
        prev = pt;
      }
      segStart = seg.end;
    }
    return { angleChangeEnergy, length, maxAngleChange, staysInBounds, totalTurn };
  }

  function codexAwkwardFactor(path) {
    const clickVec = codexClickDir(-44);
    const chord = codexUnit({ x: path.end.x - path.start.x, y: path.end.y - path.start.y });
    return codexClamp((-(chord.x * clickVec.x + chord.y * clickVec.y) - 0.08) / 0.92, 0, 1);
  }

  function codexPathCost(path, m) {
    const chord = Math.max(1, codexDist(path.start, path.end));
    const excess = Math.max(0, m.length / chord - 1);
    const arcPen = path.arc == null ? 0 : 45;
    const awkward = codexAwkwardFactor(path);
    return m.length + excess * 320 + m.angleChangeEnergy * 140 + m.maxAngleChange * 180 + m.totalTurn * 18 + awkward * 90 + arcPen;
  }

  function codexPathResponse(path) {
    const m = codexMeasurePath(path, null, null);
    const chord = Math.max(1, codexDist(path.start, path.end));
    const excess = Math.max(0, m.length / chord - 1);
    const lenN = codexClamp((m.length - 180) / 760, 0, 1);
    const exN = codexClamp(excess / 0.55, 0, 1);
    const turnN = codexClamp(m.totalTurn / (Math.PI * 1.4), 0, 1);
    const enN = codexClamp(m.angleChangeEnergy / 1.25, 0, 1);
    const curveN = codexClamp(exN * 0.42 + turnN * 0.38 + enN * 0.2, 0, 1);
    const awkward = codexAwkwardFactor(path);
    const arcAdd = path.arc == null ? 0 : 0.04;
    const arcMul = path.arc == null ? 1 : 0.9;
    return codexClamp(
      (0.42 + lenN * 0.22 + curveN * 0.12 + awkward * 0.28 + arcAdd) * CODEX_MOTION_CONFIG.responseScaler * arcMul,
      CODEX_MOTION_CONFIG.responseMin,
      CODEX_MOTION_CONFIG.responseMax
    );
  }

  function codexPlanMotionPath(start, end, bounds) {
    const cfg = CODEX_MOTION_CONFIG;
    const minX = Number.isFinite(Number(bounds?.x)) ? Number(bounds.x) : (Number.isFinite(Number(bounds?.minX)) ? Number(bounds.minX) : 0);
    const minY = Number.isFinite(Number(bounds?.y)) ? Number(bounds.y) : (Number.isFinite(Number(bounds?.minY)) ? Number(bounds.minY) : 0);
    const w = Math.max(200, Number(bounds?.width) || 1280);
    const h = Math.max(200, Number(bounds?.height) || 800);
    const safeBounds = {
      x: minX,
      y: minY,
      minX,
      minY,
      maxX: minX + w,
      maxY: minY + h,
      width: w,
      height: h
    };
    const clickTan = codexClickDir(cfg.clickAngleDegrees);
    const dist = codexDist(start, end);
    const delta = { x: end.x - start.x, y: end.y - start.y };
    const chordDir = codexUnit(delta);
    const startDist = Math.max(48, Math.min(640, dist * cfg.startHandle, dist * 0.9));
    const endDist = Math.max(48, Math.min(640, dist * cfg.endpointHandle, dist * 0.9));
    const oppTan = { x: -clickTan.x, y: -clickTan.y };
    const cStart = codexClampControl(safeBounds, start, clickTan, startDist);
    const cEnd = codexClampControl(safeBounds, end, oppTan, endDist);
    const cStartTight = codexClampControl(safeBounds, start, clickTan, startDist * 0.65);
    const cEndTight = codexClampControl(safeBounds, end, oppTan, endDist * 0.65);
    const perp = { x: -chordDir.y, y: chordDir.x };
    const sign = perp.x * clickTan.x + perp.y * clickTan.y >= 0 ? 1 : -1;
    const naturalNormal = { x: perp.x * sign, y: perp.y * sign };
    const mid = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
    const arcDistBase = Math.max(50, Math.min(520, dist * cfg.arcSize));
    const arcHandleBase = Math.max(38, Math.min(440, dist * cfg.arcFlow));

    const candidates = [
      {
        arc: null, arcIn: null, arcOut: null,
        start, end, startControl: cStart, endControl: cEnd,
        segments: [{ control1: cStart, control2: cEnd, end }]
      },
      {
        arc: null, arcIn: null, arcOut: null,
        start, end, startControl: cStartTight, endControl: cEndTight,
        segments: [{ control1: cStartTight, control2: cEndTight, end }]
      }
    ];

    for (const ds of [0.55, 0.8, 1.05]) {
      for (const hs of [0.65, 1.0, 1.35]) {
        for (const ns of [1, -1]) {
          const n = { x: naturalNormal.x * ns, y: naturalNormal.y * ns };
          const m = arcDistBase * ds;
          const h = arcHandleBase * hs;
          const arc = {
            x: mid.x + n.x * m + clickTan.x * startDist * 0.16,
            y: mid.y + n.y * m + clickTan.y * startDist * 0.16
          };
          const arcIn = { x: arc.x - chordDir.x * h, y: arc.y - chordDir.y * h };
          const arcOut = { x: arc.x + chordDir.x * h, y: arc.y + chordDir.y * h };
          candidates.push({
            arc, arcIn, arcOut,
            start, end, startControl: cStart, endControl: cEnd,
            segments: [
              { control1: cStart, control2: arcIn, end: arc },
              { control1: arcOut, control2: cEnd, end }
            ]
          });
        }
      }
    }

    const limited = candidates.slice(0, cfg.candidateCount);
    let bestIn = limited[0];
    let bestInCost = Infinity;
    let bestAny = limited[0];
    let bestAnyCost = Infinity;
    for (const cand of limited) {
      const m = codexMeasurePath(cand, safeBounds, cfg);
      const cost = codexPathCost(cand, m);
      if (cost < bestAnyCost) {
        bestAny = cand;
        bestAnyCost = cost;
      }
      if (m.staysInBounds && cost < bestInCost) {
        bestIn = cand;
        bestInCost = cost;
      }
    }
    const chosen = bestInCost === Infinity ? bestAny : bestIn;
    const response = codexPathResponse(chosen);
    return {
      path: chosen,
      springParams: { dampingFraction: cfg.dampingFraction, response }
    };
  }

  function codexCreateSpring(value, target, params) {
    return {
      dampingFraction: params.dampingFraction,
      force: 0,
      response: params.response,
      simulationTime: 0,
      scriptTime: 0,
      target,
      value,
      velocity: 0
    };
  }

  function codexSnapSpring(s, val) {
    s.force = 0;
    s.simulationTime = 0;
    s.scriptTime = 0;
    s.target = val;
    s.value = val;
    s.velocity = 0;
  }

  function codexSpringAtRest(s) {
    if (s.simulationTime === 0 && s.value !== s.target) return false;
    const restEps = 0.06;
    if (Math.max(s.velocity * s.velocity, s.force * s.force) > restEps * restEps) return false;
    const tol = s.target * 0.01;
    const diff = s.target - s.value;
    if (tol === 0) return Math.abs(diff) <= 1e-4;
    return diff * diff <= tol * tol;
  }

  function codexStepSpring(s, dt) {
    const stepDt = 1 / 240;
    const resp = Math.max(0.001, s.response);
    const maxStiff = 1 / (2 * stepDt * stepDt);
    const stiff = Math.min(Math.pow(Math.PI * 2, 2) / Math.pow(resp, 2), maxStiff);
    const drag = Math.sqrt(stiff) * 2 * s.dampingFraction;
    s.scriptTime += Math.max(0, dt);
    if (s.scriptTime - s.simulationTime > 1) {
      s.simulationTime = s.scriptTime - 1 / 60;
    }
    const half = stepDt / 2;
    while (s.simulationTime < s.scriptTime) {
      const vHalf = s.velocity + s.force * half;
      s.value += vHalf * stepDt;
      s.force = -vHalf * drag + (s.target - s.value) * stiff;
      s.velocity = vHalf + s.force * half;
      s.simulationTime += stepDt;
    }
    if (codexSpringAtRest(s)) {
      s.value = s.target;
    }
  }
`;

/**
 * Node-accessible helper to plan & sample a Codex CursorMotionPath for deterministic unit testing.
 */
export function planCodexCursorMotion(start, end, bounds = { width: 1280, height: 800 }) {
  const fn = new Function(
    "start",
    "end",
    "bounds",
    `${CODEX_CURSOR_PHYSICS_SOURCE}
     const dist = codexDist(start, end);
     if (dist <= CODEX_MOTION_CONFIG.scootDistanceThreshold) {
       const dir = codexUnit({ x: end.x - start.x, y: end.y - start.y });
       return {
         mode: "scoot",
         distance: dist,
         axisRotation: dist < 0.001 ? 0 : Math.atan2(dir.y, dir.x) * (180 / Math.PI),
         rotationTarget: codexClamp(dir.x * 0.75 - dir.y * 0.62, -1, 1) * 70,
         springParams: CODEX_SPRINGS.scootPosition
       };
     }
     const planned = codexPlanMotionPath(start, end, bounds);
     const samples = [];
     for (let i = 0; i <= 16; i += 1) {
       const p = i / 16;
       const ev = codexEvalPath(planned.path, p);
       samples.push({
         progress: p,
         x: ev.point.x,
         y: ev.point.y,
         tangentDegrees: codexTangentDegrees(ev.tangent)
       });
     }
     return {
       mode: "bezier",
       distance: dist,
       path: planned.path,
       springParams: planned.springParams,
       samples
     };`,
  );
  return fn(start, end, bounds);
}

/**
 * Node-accessible helper to step a Codex 240Hz Velocity-Verlet 1D spring for deterministic unit testing.
 */
export function simulateCodexSpring({
  from = 0,
  to = 1,
  response = 0.42,
  dampingFraction = 0.86,
  dt = 1 / 120,
  steps = 120,
} = {}) {
  const fn = new Function(
    "from",
    "to",
    "response",
    "dampingFraction",
    "dt",
    "steps",
    `${CODEX_CURSOR_PHYSICS_SOURCE}
     const s = codexCreateSpring(from, to, { response, dampingFraction });
     const trace = [];
     for (let i = 0; i < steps; i += 1) {
       const prev = s.value;
       codexStepSpring(s, dt);
       trace.push({
         step: i + 1,
         prev,
         value: s.value,
         delta: Math.abs(s.value - prev),
         velocity: s.velocity,
         force: s.force,
         atRest: codexSpringAtRest(s)
       });
     }
     return { final: s, trace };`,
  );
  return fn(from, to, response, dampingFraction, dt, steps);
}

/**
 * Inject or update the 1:1 Codex-style click-through ShadowRoot virtual cursor overlay inside a browser tab.
 * Attached to document.documentElement with data-ag-cua-ignore="true" so it never pollutes page DOM or AX snapshots.
 * Uses pure createElement + createElementNS SVG DOM construction (zero innerHTML) so strict Trusted-Types CSP pages work identically.
 */
export function buildBrowserCursorOverlayExpr(spec = {}) {
  const payload = JSON.stringify(spec);
  return `(() => {
    const spec = ${payload};
    const rootDoc = document.documentElement;
    if (!rootDoc) return { ok: false };
    ${CODEX_CURSOR_PHYSICS_SOURCE}

    const nowPerf = () => (typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now());
    const restDeg = codexNormDeg(CODEX_MOTION_CONFIG.clickAngleDegrees);

    const prevCtrl = window.__agCuaCursorCtrl;
    let ctrl = prevCtrl;
    let prevX = null;
    let prevY = null;
    let prevTakenOver = false;
    const hasEmeraldOptics =
      ctrl?.opticsVersion === "emerald-diffusive" ||
      ctrl?.sessionChrome?.getAttribute?.("data-ag-optics") === "emerald-diffusive" ||
      Boolean(ctrl?.shadow?.querySelector?.('[data-ag-optics="emerald-diffusive"]'));
    if (!ctrl || !ctrl.host || !ctrl.host.isConnected || ctrl.overlayVersion !== 2 || !hasEmeraldOptics) {
      const oldHost = ctrl?.host;
      if (ctrl) {
        if (Number.isFinite(ctrl.x)) prevX = ctrl.x;
        if (Number.isFinite(ctrl.y)) prevY = ctrl.y;
        prevTakenOver = Boolean(ctrl.takenOver);
        ctrl.destroyed = true;
        if (typeof ctrl.cancelScheduledFrame === "function") {
          try {
            ctrl.cancelScheduledFrame();
          } catch {}
        }
        if (ctrl.idleTimer) clearTimeout(ctrl.idleTimer);
        if (ctrl.pressTimer) clearTimeout(ctrl.pressTimer);
      }
      const existing = document.getElementById("__ag_cua_cursor_host__");
      if (existing && typeof existing.remove === "function") existing.remove();
      if (oldHost && oldHost !== existing && typeof oldHost.remove === "function") oldHost.remove();

      const host = document.createElement("div");
      host.id = "__ag_cua_cursor_host__";
      host.setAttribute("data-ag-cua-ignore", "true");
      host.setAttribute("aria-hidden", "true");
      host.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none !important;z-index:2147483647;overflow:hidden;contain:layout style paint;margin:0;padding:0;border:0;background:transparent;";
      const shadow = host.attachShadow({ mode: "open" });

      const style = document.createElement("style");
      style.textContent = \`
        :host {
          --ag-emerald: #10b981;
          --ag-emerald-light: #34d399;
          --ag-emerald-deep: #059669;
          --ag-emerald-mint: #6ee7b7;
          --ag-emerald-teal: #14b8a6;
          pointer-events: none !important;
          user-select: none !important;
        }
        * { pointer-events: none !important; user-select: none !important; box-sizing: border-box; }
        .ag-session-chrome {
          position: fixed;
          inset: 0;
          width: 100%;
          height: 100%;
          pointer-events: none !important;
          z-index: 2147483645;
          display: none;
        }
        @keyframes agEdgeShimmer {
          0% { transform: translate(-50%, -50%) rotate(0deg) scale(1); }
          50% { transform: translate(-50%, -50%) rotate(180deg) scale(1.03); }
          100% { transform: translate(-50%, -50%) rotate(360deg) scale(1); }
        }
        @keyframes agAuraBreathe {
          0%, 100% { opacity: 0.72; }
          50% { opacity: 1; }
        }
        .ag-viewport-shimmer {
          position: fixed;
          inset: 0;
          padding: 0;
          border: 0;
          pointer-events: none !important;
          overflow: hidden;
          opacity: 0.92;
          -webkit-mask-image:
            linear-gradient(to bottom, rgba(0, 0, 0, 0.95) 0%, rgba(0, 0, 0, 0.42) 16px, rgba(0, 0, 0, 0.08) 38px, transparent 62px),
            linear-gradient(to top, rgba(0, 0, 0, 0.95) 0%, rgba(0, 0, 0, 0.42) 16px, rgba(0, 0, 0, 0.08) 38px, transparent 62px),
            linear-gradient(to right, rgba(0, 0, 0, 0.95) 0%, rgba(0, 0, 0, 0.42) 16px, rgba(0, 0, 0, 0.08) 38px, transparent 62px),
            linear-gradient(to left, rgba(0, 0, 0, 0.95) 0%, rgba(0, 0, 0, 0.42) 16px, rgba(0, 0, 0, 0.08) 38px, transparent 62px);
          mask-image:
            linear-gradient(to bottom, rgba(0, 0, 0, 0.95) 0%, rgba(0, 0, 0, 0.42) 16px, rgba(0, 0, 0, 0.08) 38px, transparent 62px),
            linear-gradient(to top, rgba(0, 0, 0, 0.95) 0%, rgba(0, 0, 0, 0.42) 16px, rgba(0, 0, 0, 0.08) 38px, transparent 62px),
            linear-gradient(to right, rgba(0, 0, 0, 0.95) 0%, rgba(0, 0, 0, 0.42) 16px, rgba(0, 0, 0, 0.08) 38px, transparent 62px),
            linear-gradient(to left, rgba(0, 0, 0, 0.95) 0%, rgba(0, 0, 0, 0.42) 16px, rgba(0, 0, 0, 0.08) 38px, transparent 62px);
          -webkit-mask-composite: source-over;
          mask-composite: add;
        }
        .ag-viewport-shimmer-sweep {
          position: absolute;
          left: 50%;
          top: 50%;
          width: 170vmax;
          height: 170vmax;
          transform: translate(-50%, -50%) rotate(0deg) scale(1);
          filter: blur(28px);
          background: conic-gradient(
            from 0deg,
            rgba(16, 185, 129, 0.42) 0deg,
            rgba(52, 211, 153, 0.56) 52deg,
            rgba(110, 231, 183, 0.34) 108deg,
            rgba(5, 150, 105, 0.44) 168deg,
            rgba(20, 184, 166, 0.40) 224deg,
            rgba(52, 211, 153, 0.54) 288deg,
            rgba(16, 185, 129, 0.42) 360deg
          );
          will-change: transform;
          animation: agEdgeShimmer 10s linear infinite;
        }
        .ag-viewport-aura {
          position: fixed;
          inset: 0;
          border: 0;
          pointer-events: none !important;
          will-change: opacity;
          animation: agAuraBreathe 4.6s ease-in-out infinite;
          box-shadow:
            inset 0 0 22px 2px rgba(16, 185, 129, 0.24),
            inset 0 0 54px 8px rgba(52, 211, 153, 0.14),
            inset 0 0 104px 14px rgba(5, 150, 105, 0.08);
        }
        @media (prefers-reduced-motion: reduce) {
          .ag-viewport-shimmer {
            opacity: 0.78;
            padding: 0;
            border: 0;
          }
          .ag-viewport-shimmer-sweep {
            animation: none !important;
            opacity: 0.55;
          }
          .ag-viewport-aura {
            animation: none !important;
            opacity: 0.88;
          }
        }
        .ag-layer { position: fixed; inset: 0; width: 100%; height: 100%; overflow: hidden; opacity: 0; transition: opacity 220ms ease; z-index: 2147483646; }
        .ag-layer.visible { opacity: 1; transition: none; }
        .ag-highlight {
          position: fixed;
          left: 0; top: 0; width: 0; height: 0;
          border-radius: 8px;
          border: 1.5px solid rgba(16, 185, 129, 0.82);
          background: rgba(16, 185, 129, 0.09);
          box-shadow: 0 0 16px rgba(16, 185, 129, 0.28), inset 0 0 8px rgba(52, 211, 153, 0.14);
          opacity: 0;
          transition: transform 110ms cubic-bezier(0.22, 1, 0.36, 1), width 110ms cubic-bezier(0.22, 1, 0.36, 1), height 110ms cubic-bezier(0.22, 1, 0.36, 1);
          will-change: transform, width, height, opacity;
        }
        .ag-highlight.instant {
          transition: none !important;
        }
        .ag-cursor {
          position: fixed;
          left: 0; top: 0;
          width: 0; height: 0;
          transform: translate3d(-100px, -100px, 0);
          transition-property: none;
          transition-duration: 0ms;
          will-change: transform, opacity, filter;
        }
        .ag-cursor.instant {
          transition: none !important;
        }
        .ag-pointer-wrap {
          position: absolute;
          left: 0; top: 0;
          transform-origin: 0px 0px;
          will-change: transform;
        }
        .ag-glow {
          position: absolute;
          left: -13.5px; top: -13.5px;
          width: 27px; height: 27px;
          border-radius: 50%;
          transform-origin: 50% 50%;
          background: radial-gradient(circle, rgba(16, 185, 129, 0.34) 0%, rgba(52, 211, 153, 0.18) 52%, rgba(110, 231, 183, 0) 76%);
          will-change: transform, opacity;
        }
        @keyframes agRippleExpand {
          0% { transform: translate(-50%, -50%) scale(0.36); opacity: 0.88; border-width: 1.7px; }
          45% { transform: translate(-50%, -50%) scale(0.76); opacity: 0.75; border-width: 1.5px; }
          100% { transform: translate(-50%, -50%) scale(1.06); opacity: 0; border-width: 0.9px; }
        }
        .ag-ripple {
          position: fixed;
          width: 38px; height: 38px;
          border-radius: 50%;
          border: 1.6px solid #10b981;
          box-shadow: 0 0 6px rgba(16, 185, 129, 0.34);
          transform: translate(-50%, -50%) scale(0.36);
          animation: agRippleExpand 740ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
        .ag-shot-ripple {
          position: fixed;
          border-radius: 50%;
          transform: translate(-50%, -50%);
          animation: none !important;
          transition: none !important;
        }
        @keyframes agScrollPulse {
          0% { opacity: 0; transform: translate(-50%, -50%) scale(0.85); }
          35% { opacity: 0.92; transform: translate(-50%, -50%) scale(1); }
          100% { opacity: 0; transform: translate(-50%, -50%) scale(1.08); }
        }
        .ag-scroll-ind {
          position: fixed;
          color: #ffffff;
          font: 700 11.5px/1 -apple-system, sans-serif;
          text-shadow: 0 1px 4px rgba(0, 0, 0, 0.65);
          animation: agScrollPulse 480ms ease-out forwards;
        }
      \`;

      const sessionChrome = document.createElement("div");
      sessionChrome.className = "ag-session-chrome";
      sessionChrome.setAttribute("data-ag-optics", "emerald-diffusive");
      const viewportShimmer = document.createElement("div");
      viewportShimmer.className = "ag-viewport-shimmer";
      const shimmerSweep = document.createElement("div");
      shimmerSweep.className = "ag-viewport-shimmer-sweep";
      viewportShimmer.appendChild(shimmerSweep);
      const viewportAura = document.createElement("div");
      viewportAura.className = "ag-viewport-aura";
      sessionChrome.appendChild(viewportShimmer);
      sessionChrome.appendChild(viewportAura);

      const layer = document.createElement("div");
      layer.className = "ag-layer";

      const highlight = document.createElement("div");
      highlight.className = "ag-highlight";

      const fxContainer = document.createElement("div");

      const cursor = document.createElement("div");
      cursor.className = "ag-cursor instant";

      const glow = document.createElement("div");
      glow.className = "ag-glow";

      const ptrWrap = document.createElement("div");
      ptrWrap.className = "ag-pointer-wrap";

      const svgNS = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(svgNS, "svg");
      svg.setAttribute("width", "26");
      svg.setAttribute("height", "26");
      svg.setAttribute("viewBox", "-13 -3 26 24");
      svg.setAttribute("fill", "none");
      svg.style.cssText = "position:absolute;left:-13px;top:-3px;overflow:visible;filter:drop-shadow(0px 1.5px 3.4px rgba(0,0,0,0.36));";

      const defs = document.createElementNS(svgNS, "defs");
      const grad = document.createElementNS(svgNS, "linearGradient");
      grad.setAttribute("id", "agBodyGrad");
      grad.setAttribute("x1", "0");
      grad.setAttribute("y1", "0");
      grad.setAttribute("x2", "0");
      grad.setAttribute("y2", "23");
      grad.setAttribute("gradientUnits", "userSpaceOnUse");

      const stop1 = document.createElementNS(svgNS, "stop");
      stop1.setAttribute("offset", "0%");
      stop1.setAttribute("stop-color", "#000000");
      const stop2 = document.createElementNS(svgNS, "stop");
      stop2.setAttribute("offset", "100%");
      stop2.setAttribute("stop-color", "#0d0d11");
      grad.appendChild(stop1);
      grad.appendChild(stop2);
      defs.appendChild(grad);

      // Exact Codex AgentCursor rounded cubic Bezier path in canonical up-frame with tip apex at (0, 0), scaled by 0.72x (~16.5px tall)
      const agentCursorD = "M -2.691 1.684 C -1.613 -0.414 1.287 -0.592 2.258 1.379 L 10.077 17.279 C 11.15 19.465 8.864 22.079 6.527 21.339 L -0.682 19.053 L -8.035 22.234 C -10.421 23.266 -12.576 20.925 -11.381 18.599 Z";

      const geomGroup = document.createElementNS(svgNS, "g");
      geomGroup.setAttribute("class", "ag-pointer-geom");
      geomGroup.setAttribute("transform", "scale(0.72)");

      const pathBorder = document.createElementNS(svgNS, "path");
      pathBorder.setAttribute("d", agentCursorD);
      pathBorder.setAttribute("stroke", "#FFFFFF");
      // 2.78 * 0.72 = 2.00px effective screen border width (~1.9px-2.1px sleek outline)
      pathBorder.setAttribute("stroke-width", "2.78");
      pathBorder.setAttribute("stroke-linejoin", "round");
      pathBorder.setAttribute("stroke-linecap", "round");
      pathBorder.setAttribute("fill", "#FFFFFF");

      const pathBody = document.createElementNS(svgNS, "path");
      pathBody.setAttribute("d", agentCursorD);
      pathBody.setAttribute("fill", "url(#agBodyGrad)");
      pathBody.setAttribute("stroke", "none");

      geomGroup.appendChild(pathBorder);
      geomGroup.appendChild(pathBody);
      svg.appendChild(defs);
      svg.appendChild(geomGroup);
      ptrWrap.appendChild(svg);

      cursor.appendChild(glow);
      cursor.appendChild(ptrWrap);
      layer.appendChild(highlight);
      layer.appendChild(fxContainer);
      layer.appendChild(cursor);
      shadow.appendChild(style);
      shadow.appendChild(sessionChrome);
      shadow.appendChild(layer);
      rootDoc.appendChild(host);

      ctrl = {
        overlayVersion: 2,
        opticsVersion: "emerald-diffusive",
        host,
        shadow,
        sessionChrome,
        viewportShimmer,
        shimmerSweep,
        viewportAura,
        layer,
        highlight,
        fxContainer,
        cursor,
        glow,
        ptrWrap,
        geomGroup,
        baseScale: 0.72,
        sessionChromeActive: false,
        takenOver: prevTakenOver,
        x: prevX,
        y: prevY,
        visible: false,
        destroyed: false,
        badgeText: null,
        showBadgePill: false,
        badgeAccent: "#10b981",
        highlightedRect: null,
        lastRipple: null,
        idleTimer: null,
        pressTimer: null,
        rafId: null,
        rafIsTimeout: false,
        firstFrame: false,
        lastFrameAt: 0,
        sim: null,
      };

      ctrl.requestTakeOver = () => {
        ctrl.takenOver = true;
        ctrl.sessionChromeActive = false;
        ctrl.visible = false;
        sessionChrome.style.display = "none";
        layer.classList.remove("visible");
        layer.style.opacity = "0";
        if (typeof window.__agCuaControl === "function") {
          try {
            window.__agCuaControl(JSON.stringify({ action: "take_over", ts: Date.now() }));
          } catch {}
        }
        if (typeof console !== "undefined" && typeof console.info === "function") {
          try {
            console.info("__AG_CUA_TAKEOVER__");
          } catch {}
        }
        return { ok: true, takenOver: true, sessionChromeActive: false };
      };

      Object.defineProperty(window, "__agCuaCursorCtrl", {
        value: ctrl,
        configurable: true,
        writable: true,
        enumerable: false,
      });
    }

    const createSimState = (pt, visibleNow) => {
      const vis = visibleNow ? 1 : 0;
      return {
        motion: null,
        mode: "idle",
        point: { x: pt.x, y: pt.y },
        positionXSpring: codexCreateSpring(pt.x, pt.x, CODEX_SPRINGS.scootPosition),
        positionYSpring: codexCreateSpring(pt.y, pt.y, CODEX_SPRINGS.scootPosition),
        rotation: restDeg,
        rotationSpring: codexCreateSpring(restDeg, restDeg, CODEX_SPRINGS.rotation),
        scootAxisRotation: 0,
        scootAxisSpring: codexCreateSpring(0, 0, CODEX_SPRINGS.rotation),
        scootRotationSpring: codexCreateSpring(0, 0, CODEX_SPRINGS.scootTilt),
        scootStretchSpring: codexCreateSpring(1, 1, CODEX_SPRINGS.scootStretch),
        stretchSpring: codexCreateSpring(1, 1, CODEX_SPRINGS.stretch),
        pressScaleSpring: codexCreateSpring(1, 1, CODEX_SPRINGS.press),
        visibilitySpring: codexCreateSpring(vis, vis, CODEX_SPRINGS.visibility),
      };
    };

    const snapSim = (sim, tx, ty) => {
      sim.motion = null;
      sim.mode = "idle";
      sim.point = { x: tx, y: ty };
      codexSnapSpring(sim.positionXSpring, tx);
      codexSnapSpring(sim.positionYSpring, ty);
      codexSnapSpring(sim.rotationSpring, restDeg);
      sim.rotation = restDeg;
      codexSnapSpring(sim.scootAxisSpring, 0);
      codexSnapSpring(sim.scootRotationSpring, 0);
      codexSnapSpring(sim.scootStretchSpring, 1);
      codexSnapSpring(sim.stretchSpring, 1);
      sim.scootAxisRotation = 0;
    };

    const startSimMotion = (sim, target, viewport) => {
      const start = { x: sim.point.x, y: sim.point.y };
      const dist = codexDist(start, target);
      if (dist < 0.5) {
        snapSim(sim, target.x, target.y);
        return 0;
      }
      if (dist <= CODEX_MOTION_CONFIG.scootDistanceThreshold) {
        const dir = codexUnit({ x: target.x - start.x, y: target.y - start.y });
        const axisRotation = Math.atan2(dir.y, dir.x) * (180 / Math.PI);
        const rotationTarget = codexClamp(dir.x * 0.75 - dir.y * 0.62, -1, 1) * 70;
        sim.positionXSpring.response = CODEX_SPRINGS.scootPosition.response;
        sim.positionXSpring.dampingFraction = CODEX_SPRINGS.scootPosition.dampingFraction;
        sim.positionYSpring.response = CODEX_SPRINGS.scootPosition.response;
        sim.positionYSpring.dampingFraction = CODEX_SPRINGS.scootPosition.dampingFraction;
        sim.positionXSpring.target = target.x;
        sim.positionYSpring.target = target.y;
        sim.rotationSpring.target = sim.rotationSpring.value + codexShortestDegDelta(sim.rotationSpring.value, restDeg);
        sim.scootAxisSpring.target = sim.scootAxisSpring.value + codexShortestDegDelta(sim.scootAxisSpring.value, axisRotation);
        sim.mode = "scoot";
        sim.motion = {
          mode: "scoot",
          start,
          end: target,
          axisRotation,
          rotationTarget,
          progressSpring: codexCreateSpring(0, 1, CODEX_SPRINGS.scootProgress),
        };
        return Math.min(185, Math.max(75, Math.round(70 + dist * 0.42)));
      }
      const planned = codexPlanMotionPath(start, target, viewport);
      const followerResp = codexClamp(planned.springParams.response * 0.18, 0.035, 0.12);
      sim.positionXSpring.response = followerResp;
      sim.positionXSpring.dampingFraction = planned.springParams.dampingFraction;
      sim.positionYSpring.response = followerResp;
      sim.positionYSpring.dampingFraction = planned.springParams.dampingFraction;
      sim.mode = "bezier";
      sim.motion = {
        mode: "bezier",
        path: planned.path,
        progressSpring: codexCreateSpring(0, 1, planned.springParams),
      };
      return Math.min(420, Math.max(125, Math.round(planned.springParams.response * 820)));
    };

    const stepSim = (sim, dt) => {
      if (sim.motion != null) {
        if (sim.motion.mode === "bezier") {
          const m = sim.motion;
          sim.scootStretchSpring.target = 1;
          sim.scootRotationSpring.target = 0;
          codexStepSpring(m.progressSpring, dt);
          const p = codexClamp(m.progressSpring.value, 0, 1);
          const ev = codexEvalPath(m.path, p);
          let tanDeg = codexTangentDegrees(ev.tangent);
          if (p > 0.96) {
            const blend = codexClamp((p - 0.96) / 0.04, 0, 1);
            tanDeg = codexNormDeg(tanDeg + codexShortestDegDelta(tanDeg, restDeg) * blend);
          }
          sim.positionXSpring.target = ev.point.x;
          sim.positionYSpring.target = ev.point.y;
          sim.rotationSpring.target = sim.rotationSpring.value + codexShortestDegDelta(sim.rotationSpring.value, tanDeg);
          sim.scootAxisSpring.target = sim.scootAxisSpring.value + codexShortestDegDelta(sim.scootAxisSpring.value, 0);

          const prev = sim.point;
          codexStepSpring(sim.positionXSpring, dt);
          codexStepSpring(sim.positionYSpring, dt);
          codexStepSpring(sim.rotationSpring, dt);
          codexStepSpring(sim.scootAxisSpring, dt);
          const cur = { x: sim.positionXSpring.value, y: sim.positionYSpring.value };
          const speed = codexDist(prev, cur) / Math.max(dt, 1 / 240);
          sim.point = cur;
          sim.rotation = sim.rotationSpring.value;
          sim.scootAxisRotation = sim.scootAxisSpring.value;
          sim.stretchSpring.target = codexClamp(1 - speed / 5500, 0.65, 1);

          const closePos =
            codexDist(cur, m.path.end) <= 0.85 &&
            Math.abs(sim.positionXSpring.velocity) <= 12 &&
            Math.abs(sim.positionYSpring.velocity) <= 12;
          if (p >= 0.999 && Math.abs(m.progressSpring.velocity) < 0.01 && closePos) {
            snapSim(sim, m.path.end.x, m.path.end.y);
          }
        } else {
          const m = sim.motion;
          codexStepSpring(m.progressSpring, dt);
          sim.positionXSpring.target = m.end.x;
          sim.positionYSpring.target = m.end.y;
          sim.scootAxisSpring.target = sim.scootAxisSpring.value + codexShortestDegDelta(sim.scootAxisSpring.value, m.axisRotation);
          sim.rotationSpring.target = sim.rotationSpring.value + codexShortestDegDelta(sim.rotationSpring.value, restDeg);

          codexStepSpring(sim.positionXSpring, dt);
          codexStepSpring(sim.positionYSpring, dt);
          codexStepSpring(sim.rotationSpring, dt);
          codexStepSpring(sim.scootAxisSpring, dt);
          const cur = { x: sim.positionXSpring.value, y: sim.positionYSpring.value };
          sim.point = cur;
          sim.rotation = sim.rotationSpring.value;
          sim.scootAxisRotation = sim.scootAxisSpring.value;

          const dx = m.end.x - m.start.x;
          const dy = m.end.y - m.start.y;
          const sq = dx * dx + dy * dy;
          const proj = sq < 0.001 ? 1 : codexClamp(((cur.x - m.start.x) * dx + (cur.y - m.start.y) * dy) / sq, 0, 1);
          const bell = Math.sin(Math.min(1, proj) * Math.PI);
          sim.stretchSpring.target = 1;
          sim.scootStretchSpring.target = codexLerp(1, 1 - bell, 0.15);
          sim.scootRotationSpring.target = m.rotationTarget * bell;

          const closePos =
            codexDist(cur, m.end) <= 0.85 &&
            Math.abs(sim.positionXSpring.velocity) <= 12 &&
            Math.abs(sim.positionYSpring.velocity) <= 12;
          if (proj >= 0.999 && Math.abs(m.progressSpring.velocity) < 0.01 && closePos) {
            snapSim(sim, m.end.x, m.end.y);
          }
        }
      } else {
        sim.stretchSpring.target = 1;
        sim.scootStretchSpring.target = 1;
        sim.scootRotationSpring.target = 0;
        sim.rotationSpring.target = sim.rotationSpring.value + codexShortestDegDelta(sim.rotationSpring.value, restDeg);
        codexStepSpring(sim.rotationSpring, dt);
        sim.rotation = sim.rotationSpring.value;
      }

      codexStepSpring(sim.visibilitySpring, dt);
      codexStepSpring(sim.stretchSpring, dt);
      codexStepSpring(sim.scootStretchSpring, dt);
      codexStepSpring(sim.scootRotationSpring, dt);
      codexStepSpring(sim.pressScaleSpring, dt);
    };

    const simNeedsMoreFrames = (sim) => {
      const springActive = (s) => !(s.value === s.target && codexSpringAtRest(s));
      return (
        sim.motion != null ||
        springActive(sim.positionXSpring) ||
        springActive(sim.positionYSpring) ||
        springActive(sim.rotationSpring) ||
        springActive(sim.scootAxisSpring) ||
        springActive(sim.scootRotationSpring) ||
        springActive(sim.scootStretchSpring) ||
        springActive(sim.stretchSpring) ||
        springActive(sim.pressScaleSpring) ||
        springActive(sim.visibilitySpring)
      );
    };

    const renderSimToDom = () => {
      const sim = ctrl.sim;
      if (!sim) return;
      const vis = codexClamp(sim.visibilitySpring.value, 0, 1);
      const visScale = codexLerp(0.4, 1.0, vis);
      const visBlur = codexLerp(5.0, 0.0, vis);
      const press = codexClamp(sim.pressScaleSpring.value, 0.5, 1.2);
      const scootS = codexClamp(sim.scootStretchSpring.value, 0.2, 1.0);
      const dartS = codexClamp(sim.stretchSpring.value, 0.65, 1.0);
      const px = Math.round(sim.point.x * 1000) / 1000;
      const py = Math.round(sim.point.y * 1000) / 1000;

      ctrl.cursor.style.transform = \`translate3d(\${px}px, \${py}px, 0)\`;
      ctrl.cursor.style.opacity = \`\${Math.round(vis * 1000) / 1000}\`;
      ctrl.cursor.style.filter = visBlur > 0.05 ? \`blur(\${Math.round(visBlur * 100) / 100}px)\` : "none";

      const parts = [];
      if (Math.abs(scootS - 1) > 0.001) {
        const ax = Math.round(sim.scootAxisRotation * 100) / 100;
        parts.push(\`rotate(\${ax}deg)\`, \`scale(1, \${Math.round(scootS * 1000) / 1000})\`, \`rotate(\${-ax}deg)\`);
      }
      const totalRot = Math.round(codexNormDeg(sim.rotation + sim.scootRotationSpring.value) * 100) / 100;
      const combScale = Math.round(visScale * press * 1000) / 1000;
      const widthScale = Math.round(dartS * visScale * press * 1000) / 1000;
      parts.push(\`rotate(\${totalRot}deg)\`, \`scale(\${widthScale}, \${combScale})\`);
      ctrl.ptrWrap.style.transform = parts.join(" ");

      const velNorm = codexClamp((Math.abs(sim.positionXSpring.velocity) + Math.abs(sim.positionYSpring.velocity)) * 0.5 / 3000, 0, 1);
      const fogScale = Math.round((1 + velNorm * 1.5) * 1000) / 1000;
      const rotRad = totalRot * (Math.PI / 180);
      const bodyOff = 7.5 * press;
      const gx = Math.round(-Math.sin(rotRad) * bodyOff * 10) / 10;
      const gy = Math.round(Math.cos(rotRad) * bodyOff * 10) / 10;
      ctrl.glow.style.transform = \`translate3d(\${gx}px, \${gy}px, 0) scale(\${fogScale})\`;
    };

    const cancelScheduledFrame = () => {
      if (ctrl.rafId == null) return;
      if (ctrl.rafIsTimeout) {
        clearTimeout(ctrl.rafId);
      } else if (typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(ctrl.rafId);
      } else {
        clearTimeout(ctrl.rafId);
      }
      ctrl.rafId = null;
      ctrl.rafIsTimeout = false;
    };

    const scheduleFrame = () => {
      if (ctrl.rafId != null || ctrl.destroyed || !ctrl.sim) return;
      let syncInvoked = false;
      let scheduling = true;
      const tick = (ts) => {
        ctrl.rafId = null;
        ctrl.rafIsTimeout = false;
        if (ctrl.destroyed || !ctrl.sim) return;
        const now = typeof ts === "number" && Number.isFinite(ts) ? ts : nowPerf();
        const dt = ctrl.firstFrame ? 1 / 60 : Math.max(1 / 240, Math.min(0.05, (now - ctrl.lastFrameAt) / 1000));
        ctrl.firstFrame = false;
        ctrl.lastFrameAt = now;
        stepSim(ctrl.sim, dt);
        renderSimToDom();
        if (!ctrl.visible && ctrl.sim.visibilitySpring.value <= 0.01) {
          ctrl.layer.classList.remove("visible");
          ctrl.layer.style.opacity = "";
          return;
        }
        if (simNeedsMoreFrames(ctrl.sim)) {
          if (scheduling) {
            syncInvoked = true;
          } else {
            scheduleFrame();
          }
        }
      };

      if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
        ctrl.rafIsTimeout = false;
        ctrl.rafId = window.requestAnimationFrame(tick);
      } else {
        ctrl.rafIsTimeout = true;
        ctrl.rafId = setTimeout(() => tick(nowPerf()), 16);
      }
      scheduling = false;
      // Guard against synchronous test stubs like requestAnimationFrame: (fn) => fn()
      if (syncInvoked && ctrl.rafId == null && !ctrl.destroyed) {
        ctrl.rafIsTimeout = true;
        ctrl.rafId = setTimeout(() => tick(nowPerf()), 16);
      }
    };

    ctrl.renderSimToDom = renderSimToDom;
    ctrl.scheduleFrame = scheduleFrame;
    ctrl.cancelScheduledFrame = cancelScheduledFrame;

    const accentFor = (kind) => {
      const k = String(kind || "left").toLowerCase();
      if (k === "right" || k === "r" || k === "secondary") return "#a855f7";
      if (k === "middle" || k === "m") return "#f59e0b";
      return "#10b981";
    };

    if (spec.sessionChrome !== undefined) {
      ctrl.sessionChromeActive = Boolean(spec.sessionChrome);
    } else if (!ctrl.takenOver) {
      ctrl.sessionChromeActive = true;
    }
    if (ctrl.sessionChrome) {
      ctrl.sessionChrome.style.display = ctrl.sessionChromeActive ? "block" : "none";
    }

    if (spec.cursorOnlyChrome) {
      return {
        ok: true,
        overlayVersion: ctrl.overlayVersion ?? 2,
        visible: Boolean(ctrl.visible),
        active: Boolean(ctrl.sessionChromeActive),
        sessionChromeActive: Boolean(ctrl.sessionChromeActive),
        takenOver: Boolean(ctrl.takenOver),
        x: ctrl.x != null ? Math.round(ctrl.x) : null,
        y: ctrl.y != null ? Math.round(ctrl.y) : null,
        baseScale: 0.72,
        badge: null,
        showBadge: false
      };
    }

    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const tx = Number.isFinite(spec.x) ? spec.x : (ctrl.x ?? vw * 0.58);
    const ty = Number.isFinite(spec.y) ? spec.y : (ctrl.y ?? vh * 0.55);
    const accent = accentFor(spec.button || spec.colorKind);
    const idleMs = Number(spec.idleTimeoutMs) > 0 ? Number(spec.idleTimeoutMs) : 8000;
    const isInstant = Boolean(spec.instant);
    const isEffectOnly = Boolean(spec.effectOnly);

    const wasVisible = ctrl.visible && ctrl.sim != null && ctrl.x !== null && ctrl.y !== null;
    if (!ctrl.sim) {
      ctrl.sim = createSimState({ x: tx, y: ty }, true);
    }

    ctrl.visible = true;
    ctrl.layer.classList.add("visible");
    ctrl.layer.style.opacity = "1";
    ctrl.sim.visibilitySpring.target = 1;

    let glideDurationMs = 0;
    if (isEffectOnly) {
      if (wasVisible && Math.hypot((ctrl.x ?? tx) - tx, (ctrl.y ?? ty) - ty) < 2) {
        // Preserve active Velocity-Verlet glide & momentum when triggering click/press effect at CloseEnough handoff
        glideDurationMs = 0;
      } else {
        codexSnapSpring(ctrl.sim.visibilitySpring, 1);
        snapSim(ctrl.sim, tx, ty);
        glideDurationMs = 0;
      }
    } else if (isInstant) {
      ctrl.cursor.classList.add("instant");
      ctrl.highlight.classList.add("instant");
      ctrl.cursor.style.transitionDuration = "0ms";
      codexSnapSpring(ctrl.sim.visibilitySpring, 1);
      snapSim(ctrl.sim, tx, ty);
      glideDurationMs = 0;
    } else if (!wasVisible) {
      const entryX = tx - 28;
      const entryY = ty + 22;
      ctrl.sim.visibilitySpring.value = 0.4;
      ctrl.sim.visibilitySpring.target = 1;
      snapSim(ctrl.sim, entryX, entryY);
      ctrl.cursor.classList.remove("instant");
      ctrl.highlight.classList.remove("instant");
      glideDurationMs = startSimMotion(ctrl.sim, { x: tx, y: ty }, { width: vw, height: vh }) || 95;
      ctrl.cursor.style.transitionDuration = \`\${glideDurationMs}ms\`;
      ctrl.firstFrame = true;
    } else {
      const liveDist = codexDist(ctrl.sim.point, { x: tx, y: ty });
      if (liveDist < 2 && ctrl.sim.motion == null) {
        ctrl.cursor.classList.add("instant");
        ctrl.highlight.classList.add("instant");
        ctrl.cursor.style.transitionDuration = "0ms";
        snapSim(ctrl.sim, tx, ty);
        glideDurationMs = 0;
      } else {
        ctrl.cursor.classList.remove("instant");
        ctrl.highlight.classList.remove("instant");
        glideDurationMs = startSimMotion(ctrl.sim, { x: tx, y: ty }, { width: vw, height: vh });
        ctrl.cursor.style.transitionDuration = \`\${glideDurationMs}ms\`;
        ctrl.firstFrame = true;
      }
    }

    ctrl.x = tx;
    ctrl.y = ty;

    const isPressing = Boolean(spec.ripple || spec.pressed || spec.dragging);
    if (isPressing) {
      ctrl.sim.pressScaleSpring.target = 0.70;
      if (ctrl.pressTimer) clearTimeout(ctrl.pressTimer);
      if (!spec.dragging) {
        const holdMs = Math.max(90, Math.min(2000, Number(spec.holdDurationMs) || 120));
        ctrl.pressTimer = setTimeout(() => {
          if (ctrl.sim) {
            ctrl.sim.pressScaleSpring.target = 1.0;
            scheduleFrame();
          }
        }, holdMs);
      }
    } else if (spec.dragging === false) {
      ctrl.sim.pressScaleSpring.target = 1.0;
    }

    if (spec.rect && spec.rect.width >= 2 && spec.rect.height >= 2) {
      const pad = 4;
      const hx = spec.rect.x - pad;
      const hy = spec.rect.y - pad;
      const hw = spec.rect.width + pad * 2;
      const hh = spec.rect.height + pad * 2;
      ctrl.highlight.style.transform = \`translate3d(\${hx}px, \${hy}px, 0)\`;
      ctrl.highlight.style.width = \`\${hw}px\`;
      ctrl.highlight.style.height = \`\${hh}px\`;
      ctrl.highlight.style.opacity = "1";
      ctrl.highlightedRect = {
        x: Math.round(spec.rect.x),
        y: Math.round(spec.rect.y),
        width: Math.round(spec.rect.width),
        height: Math.round(spec.rect.height),
      };
    } else if (spec.clearHighlight || (spec.rect === null && Number.isFinite(spec.x))) {
      ctrl.highlight.style.opacity = "0";
      ctrl.highlightedRect = null;
    }

    // Mouse pill next to cursor is permanently suppressed (always null / hidden)
    ctrl.badgeText = null;
    ctrl.showBadgePill = false;

    if (spec.ripple) {
      const nowMs = Date.now();
      const count = Math.max(1, Math.min(3, Number(spec.clickCount) || 1));
      const recentlySpawned =
        ctrl.lastRipple &&
        nowMs - ctrl.lastRipple.at < 220 &&
        Math.hypot((ctrl.lastRipple.x ?? 0) - tx, (ctrl.lastRipple.y ?? 0) - ty) < 6 &&
        Boolean(ctrl.fxContainer.querySelector?.(".ag-ripple"));
      ctrl.lastRipple = { x: tx, y: ty, accent, count, at: nowMs };
      if (!recentlySpawned) {
        const spawnRing = () => {
          const ring = document.createElement("div");
          ring.className = "ag-ripple";
          ring.style.left = \`\${tx}px\`;
          ring.style.top = \`\${ty}px\`;
          ring.style.borderColor = accent;
          ctrl.fxContainer.appendChild(ring);
          setTimeout(() => ring.remove(), 780);
        };
        spawnRing();
        for (let r = 1; r < count; r++) {
          setTimeout(spawnRing, r * 110);
        }
      }
    }

    if (spec.scrollDirection) {
      const ind = document.createElement("div");
      ind.className = "ag-scroll-ind";
      const d = String(spec.scrollDirection).toLowerCase();
      ind.textContent = d.startsWith("u") ? "↑↑" : d.startsWith("l") ? "←←" : d.startsWith("r") ? "→→" : "↓↓";
      ind.style.left = \`\${tx + 15}px\`;
      ind.style.top = \`\${ty - 5}px\`;
      ctrl.fxContainer.appendChild(ind);
      setTimeout(() => ind.remove(), 500);
    }

    renderSimToDom();
    if (simNeedsMoreFrames(ctrl.sim)) {
      scheduleFrame();
    }

    if (ctrl.idleTimer) clearTimeout(ctrl.idleTimer);
    ctrl.idleTimer = setTimeout(() => {
      ctrl.visible = false;
      if (ctrl.sim) {
        ctrl.sim.visibilitySpring.target = 0;
      }
      ctrl.highlight.style.opacity = "0";
      ctrl.highlightedRect = null;
      ctrl.badgeText = null;
      ctrl.showBadgePill = false;
      scheduleFrame();
    }, idleMs);

    return {
      ok: true,
      overlayVersion: ctrl.overlayVersion ?? 2,
      visible: true,
      instant: isInstant,
      mode: ctrl.sim.mode,
      glideDurationMs,
      x: Math.round(tx),
      y: Math.round(ty),
      liveX: Math.round(ctrl.sim.point.x),
      liveY: Math.round(ctrl.sim.point.y),
      baseScale: 0.72,
      badge: null,
      showBadge: false,
      highlightedRect: ctrl.highlightedRect
    };
  })()`;
}

/**
 * Enable or disable the subtle active-tab perimeter edge shimmer
 * without moving or showing the virtual pointer itself.
 */
export function buildSetActiveTabIndicatorExpr(active = true) {
  if (!active) {
    return `(() => {
      const ctrl = window.__agCuaCursorCtrl;
      const existingHost = document.getElementById("__ag_cua_cursor_host__");
      if (ctrl) {
        ctrl.sessionChromeActive = false;
        if (ctrl.sessionChrome) ctrl.sessionChrome.style.display = "none";
        const hasEmerald =
          ctrl.opticsVersion === "emerald-diffusive" ||
          ctrl.sessionChrome?.getAttribute?.("data-ag-optics") === "emerald-diffusive" ||
          Boolean(ctrl.shadow?.querySelector?.('[data-ag-optics="emerald-diffusive"]'));
        if (ctrl.overlayVersion !== 2 || !hasEmerald) {
          ctrl.destroyed = true;
          ctrl.visible = false;
          if (typeof ctrl.cancelScheduledFrame === "function") {
            try {
              ctrl.cancelScheduledFrame();
            } catch {}
          }
          if (ctrl.idleTimer) clearTimeout(ctrl.idleTimer);
          if (ctrl.pressTimer) clearTimeout(ctrl.pressTimer);
          if (ctrl.host && typeof ctrl.host.remove === "function") ctrl.host.remove();
          if (existingHost && existingHost !== ctrl.host && typeof existingHost.remove === "function") {
            existingHost.remove();
          }
          delete window.__agCuaCursorCtrl;
          return { ok: true, sessionChromeActive: false, removedLegacyOverlay: true };
        }
        return { ok: true, sessionChromeActive: false };
      }
      if (existingHost) {
        const sr = existingHost.shadowRoot;
        const legacyBtn = sr?.querySelector?.(".ag-takeover-btn");
        const chrome = sr?.querySelector?.(".ag-session-chrome");
        if (chrome) chrome.style.display = "none";
        const hasEmerald =
          chrome?.getAttribute?.("data-ag-optics") === "emerald-diffusive" ||
          Boolean(sr?.querySelector?.('[data-ag-optics="emerald-diffusive"]'));
        if (legacyBtn || !sr?.querySelector?.(".ag-viewport-shimmer") || !hasEmerald) {
          if (legacyBtn && typeof legacyBtn.remove === "function") legacyBtn.remove();
          if (typeof existingHost.remove === "function") existingHost.remove();
          return { ok: true, sessionChromeActive: false, removedLegacyOverlay: true };
        }
      }
      return { ok: true, sessionChromeActive: false };
    })()`;
  }
  const initExpr = buildBrowserCursorOverlayExpr({ sessionChrome: true, cursorOnlyChrome: true });
  return `(() => {
    const existing = window.__agCuaCursorCtrl;
    const hasEmerald =
      existing?.opticsVersion === "emerald-diffusive" ||
      existing?.sessionChrome?.getAttribute?.("data-ag-optics") === "emerald-diffusive" ||
      Boolean(existing?.shadow?.querySelector?.('[data-ag-optics="emerald-diffusive"]'));
    if (existing && existing.host && existing.host.isConnected && existing.overlayVersion === 2 && hasEmerald) {
      existing.takenOver = false;
      existing.sessionChromeActive = true;
      if (existing.sessionChrome) existing.sessionChrome.style.display = "block";
      return { ok: true, active: true, sessionChromeActive: true, overlayVersion: 2, opticsVersion: "emerald-diffusive" };
    }
    const res = ${initExpr};
    const ctrl = window.__agCuaCursorCtrl;
    if (ctrl) {
      ctrl.visible = false;
      ctrl.layer.classList.remove("visible");
      ctrl.layer.style.opacity = "0";
      ctrl.takenOver = false;
      ctrl.sessionChromeActive = true;
      if (ctrl.sessionChrome) ctrl.sessionChrome.style.display = "block";
    }
    return {
      ...(res || { ok: true }),
      active: true,
      sessionChromeActive: true,
      takenOver: false,
      overlayVersion: ctrl?.overlayVersion ?? 2,
    };
  })()`;
}

/**
 * Snap active browser cursor, highlight, and recent ripple ring to deterministic full-visibility
 * computed styles right before `Page.captureScreenshot` (while hiding `.ag-session-chrome` so screenshots
 * never show the active-tab perimeter shimmer), and restore cleanly afterward.
 */
export function buildPrepareBrowserCursorForScreenshotExpr(prepare = true, { awaitFrame = false } = {}) {
  const prepBool = Boolean(prepare);
  if (!prepBool) {
    return `(() => {
      const ctrl = window.__agCuaCursorCtrl;
      if (!ctrl) return { ok: true };
      if (ctrl.sessionChrome) {
        ctrl.sessionChrome.style.display = ctrl.sessionChromeActive ? "block" : "none";
      }
      if (!ctrl.fxContainer) return { ok: true };
      for (const sr of ctrl.fxContainer.querySelectorAll(".ag-shot-ripple")) {
        sr.remove();
      }
      for (const ar of ctrl.fxContainer.querySelectorAll(".ag-ripple")) {
        ar.style.visibility = "";
      }
      if (typeof ctrl.renderSimToDom === "function") {
        ctrl.renderSimToDom();
      }
      if (typeof ctrl.scheduleFrame === "function") {
        ctrl.scheduleFrame();
      }
      return { ok: true };
    })()`;
  }
  const syncBody = `
    const ctrl = window.__agCuaCursorCtrl;
    if (!ctrl || !ctrl.host || !ctrl.host.isConnected) {
      return { ok: true, didPrep: false };
    }
    // Always hide active-tab perimeter edge shimmer during screenshots!
    if (ctrl.sessionChrome) {
      ctrl.sessionChrome.style.display = "none";
    }
    if (!ctrl.visible) {
      void ctrl.host.offsetWidth;
      return { ok: true, didPrep: false, hidSessionChrome: true };
    }
    if (typeof ctrl.cancelScheduledFrame === "function") {
      ctrl.cancelScheduledFrame();
    }
    ctrl.host.style.display = "";
    ctrl.layer.classList.add("visible");
    ctrl.layer.style.opacity = "1";
    if (ctrl.x != null && ctrl.y != null) {
      if (ctrl.sim) {
        ctrl.sim.motion = null;
        ctrl.sim.mode = "idle";
        ctrl.sim.point = { x: ctrl.x, y: ctrl.y };
        ctrl.sim.rotation = 316;
        ctrl.sim.positionXSpring.value = ctrl.x;
        ctrl.sim.positionXSpring.target = ctrl.x;
        ctrl.sim.positionXSpring.velocity = 0;
        ctrl.sim.positionXSpring.force = 0;
        ctrl.sim.positionYSpring.value = ctrl.y;
        ctrl.sim.positionYSpring.target = ctrl.y;
        ctrl.sim.positionYSpring.velocity = 0;
        ctrl.sim.positionYSpring.force = 0;
        ctrl.sim.rotationSpring.value = 316;
        ctrl.sim.rotationSpring.target = 316;
        ctrl.sim.rotationSpring.velocity = 0;
        ctrl.sim.rotationSpring.force = 0;
        ctrl.sim.scootRotationSpring.value = 0;
        ctrl.sim.scootRotationSpring.target = 0;
        ctrl.sim.scootStretchSpring.value = 1;
        ctrl.sim.scootStretchSpring.target = 1;
        ctrl.sim.stretchSpring.value = 1;
        ctrl.sim.stretchSpring.target = 1;
        ctrl.sim.visibilitySpring.value = 1;
        ctrl.sim.visibilitySpring.target = 1;
      }
      ctrl.cursor.classList.add("instant");
      ctrl.cursor.style.transitionDuration = "0ms";
      ctrl.cursor.style.opacity = "1";
      ctrl.cursor.style.filter = "none";
      ctrl.cursor.style.transform = \`translate3d(\${ctrl.x}px, \${ctrl.y}px, 0)\`;
      const pScale = ctrl.sim ? Math.max(0.7, Math.min(1, ctrl.sim.pressScaleSpring?.value ?? 1)) : 1;
      ctrl.ptrWrap.style.transform = \`rotate(316deg) scale(\${pScale}, \${pScale})\`;
      if (ctrl.glow) {
        ctrl.glow.style.transform = "translate3d(5.2px, 5.4px, 0) scale(1)";
      }
    }
    if (ctrl.highlightedRect) {
      ctrl.highlight.classList.add("instant");
      ctrl.highlight.style.opacity = "1";
    }
    for (const old of ctrl.fxContainer.querySelectorAll(".ag-shot-ripple")) {
      old.remove();
    }
    const nowMs = Date.now();
    const liveRipples = ctrl.fxContainer.querySelectorAll(".ag-ripple");
    const hasRecentRipple =
      (ctrl.lastRipple && nowMs - ctrl.lastRipple.at <= 2500) || liveRipples.length > 0;
    if (hasRecentRipple) {
      for (const ar of liveRipples) {
        ar.style.visibility = "hidden";
      }
      const rx = ctrl.lastRipple?.x ?? ctrl.x ?? 0;
      const ry = ctrl.lastRipple?.y ?? ctrl.y ?? 0;
      const rAccent = ctrl.lastRipple?.accent || ctrl.badgeAccent || "#10b981";
      const rCount = Math.max(1, Math.min(3, Number(ctrl.lastRipple?.count) || 1));
      for (let i = 0; i < rCount; i++) {
        const size = 30 + i * 10;
        const ring = document.createElement("div");
        ring.className = "ag-shot-ripple";
        ring.style.left = \`\${rx}px\`;
        ring.style.top = \`\${ry}px\`;
        ring.style.width = \`\${size}px\`;
        ring.style.height = \`\${size}px\`;
        ring.style.border = \`1.6px solid \${rAccent}\`;
        ring.style.boxShadow = "0 0 6px rgba(16, 185, 129, 0.34)";
        ring.style.opacity = i === 0 ? "0.88" : "0.62";
        ctrl.fxContainer.appendChild(ring);
      }
    }
    void ctrl.host.offsetWidth;
  `;
  if (awaitFrame) {
    return `(async () => {
      ${syncBody}
      await new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (!done) {
            done = true;
            resolve();
          }
        };
        if (typeof requestAnimationFrame === "function") {
          requestAnimationFrame(() => finish());
        }
        setTimeout(finish, 24);
      });
      return { ok: true, didPrep: true };
    })()`;
  }
  return `(() => {
    ${syncBody}
    return { ok: true, didPrep: true };
  })()`;
}

export function buildSetBrowserCursorTemporarilyHiddenExpr(hidden) {
  return `(() => {
    const hide = ${Boolean(hidden)};
    const host = document.getElementById("__ag_cua_cursor_host__");
    if (!host) return { ok: true, wasPresent: false };
    host.style.display = hide ? "none" : "";
    return { ok: true, wasPresent: true };
  })()`;
}

export function buildRemoveBrowserCursorExpr() {
  return `(() => {
    const ctrl = window.__agCuaCursorCtrl;
    if (ctrl) {
      ctrl.destroyed = true;
      if (typeof ctrl.cancelScheduledFrame === "function") ctrl.cancelScheduledFrame();
      if (ctrl.idleTimer) clearTimeout(ctrl.idleTimer);
      if (ctrl.pressTimer) clearTimeout(ctrl.pressTimer);
      delete window.__agCuaCursorCtrl;
    }
    const host = document.getElementById("__ag_cua_cursor_host__");
    if (host) host.remove();
    return { ok: true };
  })()`;
}

export function buildGetBrowserCursorStateExpr() {
  return `(() => {
    const ctrl = window.__agCuaCursorCtrl;
    if (!ctrl || !ctrl.host || !ctrl.host.isConnected) {
      return { visible: false, badge: null, showBadge: false, baseScale: 0.72 };
    }
    return {
      overlayVersion: ctrl.overlayVersion ?? 2,
      visible: Boolean(ctrl.visible),
      x: ctrl.x != null ? Math.round(ctrl.x) : null,
      y: ctrl.y != null ? Math.round(ctrl.y) : null,
      liveX: ctrl.sim?.point ? Math.round(ctrl.sim.point.x) : (ctrl.x != null ? Math.round(ctrl.x) : null),
      liveY: ctrl.sim?.point ? Math.round(ctrl.sim.point.y) : (ctrl.y != null ? Math.round(ctrl.y) : null),
      mode: ctrl.sim?.mode ?? "idle",
      rotation: ctrl.sim ? Math.round(ctrl.sim.rotation * 10) / 10 : 316,
      pressScale: ctrl.sim?.pressScaleSpring ? Math.round(ctrl.sim.pressScaleSpring.value * 1000) / 1000 : 1,
      baseScale: 0.72,
      sessionChromeActive: Boolean(ctrl.sessionChromeActive),
      takenOver: Boolean(ctrl.takenOver),
      badge: null,
      showBadge: false,
      highlightedRect: ctrl.highlightedRect ?? null
    };
  })()`;
}

/**
 * Evaluate a composable Playwright-compatible locator pipeline across open Shadow DOM and same-origin frames.
 * Uses the shared single-source `QUERY_SMART_FN_SOURCE` locator engine.
 */
export function buildLocatorPipelineExpr(steps = [], opSpec = { op: "count" }) {
  const payload = JSON.stringify({
    steps: Array.isArray(steps) ? steps : [],
    opSpec: opSpec || { op: "count" },
  });
  return `(() => {
    const { steps, opSpec } = ${payload};
    ${QUERY_SMART_FN_SOURCE}

    const pipeRes = runLocatorSteps(steps);
    if (!pipeRes.ok) {
      return {
        ok: false,
        error: pipeRes.error,
        ...(pipeRes.crossOriginOrMissingFrame ? { crossOriginOrMissingFrame: true } : {})
      };
    }
    const current = pipeRes.items || [];

    const op = opSpec?.op || "count";
    if (op === "count") {
      return { ok: true, count: current.length };
    }
    if (op === "checkWait") {
      const state = opSpec.state || "visible";
      const attached = current.length > 0;
      const anyVisible = current.some(isElVisible);
      const satisfied =
        state === "attached" ? attached
          : state === "detached" ? !attached
          : state === "hidden" ? !anyVisible
          : anyVisible;
      return { ok: true, satisfied, count: current.length, visible: anyVisible };
    }
    if (op === "isVisible") {
      return { ok: true, visible: current.length > 0 ? isElVisible(current[0]) : false };
    }

    if (current.length === 0) {
      return { ok: false, error: \`Locator resolved to 0 elements.\` };
    }
    const el = current[0];
    if (op === "textContent") {
      return { ok: true, value: el.textContent ?? "" };
    }
    if (op === "innerText") {
      return { ok: true, value: el.innerText ?? el.textContent ?? "" };
    }
    if (op === "getAttribute") {
      return { ok: true, value: el.getAttribute?.(opSpec.name) ?? null };
    }
    if (op === "inputValue") {
      return { ok: true, value: String(el.value ?? "") };
    }
    if (op === "isChecked") {
      return { ok: true, checked: Boolean(el.checked || el.getAttribute?.("aria-checked") === "true") };
    }

    if (typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ behavior: "instant", block: "center", inline: "center" });
    }
    if (opSpec.focus && typeof el.focus === "function") {
      el.focus({ preventScroll: true });
    }
    if (opSpec.storeTempId != null) {
      window.__agCuaMap = window.__agCuaMap || new Map();
      window.__agCuaMap.set(opSpec.storeTempId, el);
    }
    const r = getTopLevelRect(el);
    const geom = {
      ok: true,
      x: r.left + r.width / 2,
      y: r.top + r.height / 2,
      width: r.width,
      height: r.height,
      rect: { x: r.left, y: r.top, width: r.width, height: r.height },
      visible: isElVisible(el),
      tag: String(el.tagName || "").toLowerCase(),
      role: computeRole(el),
      name: computeAccName(el),
      isInput: ["INPUT", "TEXTAREA", "SELECT"].includes(String(el.tagName || "").toUpperCase()) || Boolean(el.isContentEditable),
    };

    if (op === "prepare") {
      return geom;
    }

    if (op === "selectOption") {
      if (String(el.tagName || "").toUpperCase() !== "SELECT") {
        return { ok: false, error: \`selectOption requires a <select> element, got <\${geom.tag}>\` };
      }
      const rawVals = Array.isArray(opSpec.values) ? opSpec.values : [opSpec.values];
      const opts = Array.from(el.options || []);
      const isMatch = (opt, idx) => {
        const optText = String(opt.text ?? opt.textContent ?? "").trim();
        const optIdx = opt.index != null ? Number(opt.index) : idx;
        for (const v of rawVals) {
          if (v && typeof v === "object") {
            if (v.value != null && opt.value === String(v.value)) return true;
            if (v.label != null && optText === String(v.label)) return true;
            if (v.index != null && optIdx === Number(v.index)) return true;
          } else if (opt.value === String(v) || optText === String(v)) {
            return true;
          }
        }
        return false;
      };
      const matchedFlags = opts.map((opt, idx) => isMatch(opt, idx));
      const selectedValues = [];
      let pickedSingle = false;
      for (let i = 0; i < opts.length; i++) {
        const opt = opts[i];
        const match = matchedFlags[i];
        if (el.multiple) {
          opt.selected = match;
        } else {
          const selectThis = match && !pickedSingle;
          opt.selected = selectThis;
          if (selectThis) pickedSingle = true;
        }
        if (opt.selected) selectedValues.push(opt.value);
      }
      if (!el.multiple && selectedValues.length > 0) {
        try {
          el.value = selectedValues[0];
        } catch {}
      }
      el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      el.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
      return { ...geom, selectedValues };
    }

    if (op === "setChecked") {
      const targetChecked = Boolean(opSpec.checked);
      const currentChecked = Boolean(el.checked || el.getAttribute?.("aria-checked") === "true");
      return { ...geom, needsClick: currentChecked !== targetChecked, checked: currentChecked };
    }

    return geom;
  })()`;
}

/**
 * Generate JS expression to extract a structured, bounded DOM snapshot across open Shadow DOM and same-origin frames.
 */
export function buildDomSnapshotExpr(opts = {}) {
  const payload = JSON.stringify({
    maxDepth: Math.max(1, Math.min(20, Number(opts.maxDepth) || 6)),
    maxNodes: Math.max(10, Math.min(1000, Number(opts.maxNodes) || 250)),
    maxTextChars: Math.max(200, Math.min(20000, Number(opts.maxTextChars) || 4000)),
  });
  return `(() => {
    const { maxDepth, maxNodes, maxTextChars } = ${payload};
    let nodesVisited = 0;
    const visitedDocs = new Set([document]);

    function walkDom(node, depth) {
      if (!node || depth > maxDepth || nodesVisited >= maxNodes) return null;
      if (node.id === "__ag_cua_cursor_host__" || node.id === "__ag-annotation-host" || node.hasAttribute?.("data-ag-cua-ignore")) return null;
      const tag = String(node.tagName || "").toLowerCase();
      if (!tag || tag === "script" || tag === "style" || tag === "noscript") return null;
      nodesVisited += 1;
      const entry = { tag };
      if (node.id) entry.id = node.id;
      const role = node.getAttribute?.("role");
      if (role) entry.role = role;
      const testId = node.getAttribute?.("data-testid");
      if (testId) entry.testId = testId;
      let directText = "";
      for (const ch of node.childNodes || []) {
        if (ch.nodeType === 3) directText += ch.textContent || "";
      }
      if (!directText && (!node.children || node.children.length === 0)) {
        directText = String(node.innerText || node.textContent || "");
      }
      directText = directText.replace(/\\s+/g, " ").trim();
      if (directText) entry.text = directText.slice(0, 140);

      const children = [];
      if (node.shadowRoot) {
        const srChildren = [];
        for (const sc of node.shadowRoot.children || []) {
          const mapped = walkDom(sc, depth + 1);
          if (mapped) srChildren.push(mapped);
          if (nodesVisited >= maxNodes) break;
        }
        if (srChildren.length > 0) entry.shadowChildren = srChildren;
      }
      if (tag === "iframe" || tag === "frame") {
        entry.src = node.getAttribute?.("src") || "";
        try {
          const fdoc = node.contentDocument;
          if (fdoc && !visitedDocs.has(fdoc)) {
            visitedDocs.add(fdoc);
            const froot = fdoc.body || fdoc.documentElement;
            const mapped = froot ? walkDom(froot, depth + 1) : null;
            if (mapped) entry.frameDocument = mapped;
          }
        } catch {}
      }
      for (const ch of node.children || []) {
        const mapped = walkDom(ch, depth + 1);
        if (mapped) children.push(mapped);
        if (nodesVisited >= maxNodes) break;
      }
      if (children.length > 0) entry.children = children;
      return entry;
    }

    const rootEl = document.body || document.documentElement;
    const rawText = (document.body?.innerText || document.documentElement?.textContent || "").trim();
    return {
      ok: true,
      title: document.title || "",
      url: typeof location !== "undefined" ? location.href : document.URL || "",
      readyState: document.readyState || "complete",
      text: rawText.slice(0, maxTextChars),
      textTruncated: rawText.length > maxTextChars,
      nodeCount: nodesVisited,
      tree: rootEl ? walkDom(rootEl, 0) : null,
    };
  })()`;
}

/**
 * Shared Pure-DOM + createElementNS SVG On-Page Visual Coaching & Drawing Engine.
 * Zero .innerHTML, zero eval, 100% Trusted-Types & strict-CSP safe, non-blocking (pointer-events: none
 * everywhere except the tiny borderless whisper control), live rAF scroll/resize/mutation re-anchoring,
 * and cross-world (CDP MAIN world <-> Extension ISOLATED world) deduplication.
 */
export function buildAnnotatePageExpr(spec = {}) {
  const payload = JSON.stringify(spec && typeof spec === "object" ? spec : {});
  return `(() => {
    const rawSpec = ${payload};
    const rootDoc = document.documentElement;
    if (!rootDoc) return { ok: false, error: "Document root unavailable", count: 0, ids: [], activeTour: null, warnings: [] };
    ${QUERY_SMART_FN_SOURCE}

    const SVG_NS = "http://www.w3.org/2000/svg";
    const HOST_ID = "__ag-annotation-host";
    const CMD_EVENT = "__ag_annotation_cmd__";
    const CMD_ATTR = "data-ag-ann-cmd";

    const PALETTES = {
      emerald: {
        stroke: "#10b981",
        strokeLight: "#34d399",
        strokeDeep: "#059669",
        fillSoft: "rgba(16, 185, 129, 0.12)",
        haloSoft: "rgba(52, 211, 153, 0.24)",
        badgeBg: "#059669",
        badgeFg: "#ffffff",
      },
      amber: {
        stroke: "#f59e0b",
        strokeLight: "#fbbf24",
        strokeDeep: "#d97706",
        fillSoft: "rgba(245, 158, 11, 0.13)",
        haloSoft: "rgba(251, 191, 36, 0.24)",
        badgeBg: "#d97706",
        badgeFg: "#ffffff",
      },
      terracotta: {
        stroke: "#e06d53",
        strokeLight: "#f08c74",
        strokeDeep: "#c2533b",
        fillSoft: "rgba(224, 109, 83, 0.13)",
        haloSoft: "rgba(240, 140, 116, 0.24)",
        badgeBg: "#c2533b",
        badgeFg: "#ffffff",
      },
      slate: {
        stroke: "#64748b",
        strokeLight: "#94a3b8",
        strokeDeep: "#475569",
        fillSoft: "rgba(100, 116, 139, 0.13)",
        haloSoft: "rgba(148, 163, 184, 0.22)",
        badgeBg: "#334155",
        badgeFg: "#ffffff",
      },
    };

    const pickPalette = (colorName) => {
      const k = String(colorName || "emerald").trim().toLowerCase();
      return PALETTES[k] || PALETTES.emerald;
    };

    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const round1 = (v) => Math.round(Number(v || 0) * 10) / 10;

    const getViewport = () => ({
      width: window.innerWidth || document.documentElement?.clientWidth || 1280,
      height: window.innerHeight || document.documentElement?.clientHeight || 800,
    });

    const emitChangedCount = (count) => {
      try {
        if (typeof CustomEvent === "function" && typeof document.dispatchEvent === "function") {
          document.dispatchEvent(new CustomEvent("ag-annotations-changed", { detail: { count } }));
        }
      } catch {}
      try {
        if (typeof chrome !== "undefined" && chrome?.runtime && typeof chrome.runtime.sendMessage === "function") {
          const p = chrome.runtime.sendMessage({ type: "page:annotationsChanged", count });
          if (p && typeof p.catch === "function") p.catch(() => {});
        }
      } catch {}
      try {
        if (typeof window.__agCuaControl === "function") {
          window.__agCuaControl(JSON.stringify({ action: "annotations_changed", count, ts: Date.now() }));
        }
      } catch {}
    };

    const broadcastWorldCmd = (cmd) => {
      try {
        rootDoc.setAttribute(CMD_ATTR, JSON.stringify(cmd));
        if (typeof Event === "function" && typeof document.dispatchEvent === "function") {
          document.dispatchEvent(new Event(CMD_EVENT));
        }
      } catch {}
    };

    const makeSvg = (tag, attrs = {}) => {
      const el = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) {
        if (v !== undefined && v !== null) el.setAttribute(k, String(v));
      }
      return el;
    };

    const catmullRomToSvgPath = (pts, closed = false) => {
      if (!Array.isArray(pts) || pts.length < 2) return "";
      if (pts.length === 2) {
        return \`M \${round1(pts[0].x)} \${round1(pts[0].y)} L \${round1(pts[1].x)} \${round1(pts[1].y)}\`;
      }
      const n = pts.length;
      const get = (i) => {
        if (closed) return pts[((i % n) + n) % n];
        return pts[Math.max(0, Math.min(n - 1, i))];
      };
      const parts = [\`M \${round1(pts[0].x)} \${round1(pts[0].y)}\`];
      const segs = closed ? n : n - 1;
      for (let i = 0; i < segs; i++) {
        const p0 = get(i - 1);
        const p1 = get(i);
        const p2 = get(i + 1);
        const p3 = get(i + 2);
        const c1x = p1.x + (p2.x - p0.x) / 6;
        const c1y = p1.y + (p2.y - p0.y) / 6;
        const c2x = p2.x - (p3.x - p1.x) / 6;
        const c2y = p2.y - (p3.y - p1.y) / 6;
        parts.push(
          \`C \${round1(c1x)} \${round1(c1y)}, \${round1(c2x)} \${round1(c2y)}, \${round1(p2.x)} \${round1(p2.y)}\`
        );
      }
      if (closed) parts.push("Z");
      return parts.join(" ");
    };

    const buildOrganicCirclePath = (cx, cy, rx, ry) => {
      const steps = 18;
      const startAng = -Math.PI * 0.44;
      const sweep = Math.PI * 2.08;
      const tilt = -0.045;
      const cosT = Math.cos(tilt);
      const sinT = Math.sin(tilt);
      const pts = [];
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const a = startAng + t * sweep;
        const wobble = 1 + 0.032 * Math.sin(2 * a + 0.55) - 0.02 * Math.cos(3 * a - 0.4);
        const lx = Math.cos(a) * rx * wobble;
        const ly = Math.sin(a) * ry * wobble;
        pts.push({
          x: cx + lx * cosT - ly * sinT,
          y: cy + lx * sinT + ly * cosT,
        });
      }
      return catmullRomToSvgPath(pts, false);
    };

    const normalizePoints = (rawPts, normalizedFlag) => {
      if (!Array.isArray(rawPts) || rawPts.length < 2) return null;
      const parsed = [];
      for (const p of rawPts) {
        let x, y;
        if (Array.isArray(p) && p.length >= 2) {
          x = Number(p[0]);
          y = Number(p[1]);
        } else if (p && typeof p === "object") {
          x = Number(p.x);
          y = Number(p.y);
        }
        if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
        parsed.push({ x, y });
      }
      const allUnit = parsed.every((p) => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1);
      const isNormalized = normalizedFlag === true || (normalizedFlag !== false && allUnit);
      return { raw: parsed, isNormalized };
    };

    const projectPoints = (ptSpec, vp) => {
      if (!ptSpec) return [];
      return ptSpec.raw.map((p) => ({
        x: ptSpec.isNormalized ? p.x * vp.width : p.x,
        y: ptSpec.isNormalized ? p.y * vp.height : p.y,
      }));
    };

    const normalizeTargetInput = (raw) => {
      if (raw == null) return null;
      if (typeof raw === "number" && Number.isFinite(raw)) {
        return { element_index: raw };
      }
      if (typeof raw === "string" && raw.trim()) {
        return { selector: raw.trim() };
      }
      if (Array.isArray(raw) && raw.length >= 2) {
        return { x: Number(raw[0]), y: Number(raw[1]) };
      }
      if (typeof raw === "object") {
        if (raw.target !== undefined && raw.target !== null) {
          const base = normalizeTargetInput(raw.target) || {};
          return { ...base, ...raw, target: undefined };
        }
        return raw;
      }
      return null;
    };

    const resolveAnchor = (rawInput, { scrollIntoView = true, smoothScroll = false } = {}) => {
      const spec = normalizeTargetInput(rawInput);
      if (!spec) return { ok: false, error: "No target specified" };
      const vp = getViewport();
      const side = typeof spec.side === "string" ? spec.side.trim().toLowerCase() : "auto";

      const tryResolveEl = (querySpec, meta) => {
        const res = resolveTargetElement(querySpec);
        if (!res?.el) return { ok: false, error: res?.error || "Element not found" };
        const el = res.el;
        let r = getTopLevelRect(el);
        if (scrollIntoView && typeof el.scrollIntoView === "function") {
          const offscreen =
            r.top + r.height < 20 || r.top > vp.height - 20 || r.left + r.width < 20 || r.left > vp.width - 20;
          if (offscreen) {
            try {
              el.scrollIntoView({ behavior: smoothScroll ? "smooth" : "instant", block: "center", inline: "center" });
            } catch {
              try { el.scrollIntoView(); } catch {}
            }
            r = getTopLevelRect(el);
          }
        }
        return {
          ok: true,
          kind: "element",
          el,
          side,
          ...meta,
          rect: {
            left: r.left,
            top: r.top,
            right: r.left + r.width,
            bottom: r.top + r.height,
            width: r.width,
            height: r.height,
          },
        };
      };

      const rawIdx = spec.element_index ?? spec.elementIndex;
      if (rawIdx !== undefined && rawIdx !== null && String(rawIdx).trim() !== "") {
        const idxNum = typeof rawIdx === "number" ? rawIdx : (/^\\d+$/.test(String(rawIdx).trim()) ? Number(rawIdx) : null);
        if (idxNum != null && Number.isFinite(idxNum)) {
          const res = tryResolveEl(idxNum, { elementIndex: idxNum, selector: spec.selector || null, text: spec.text || null });
          if (res.ok) return res;
          if (!spec.selector && !spec.text && !spec.region) return res;
        }
      }

      if (typeof spec.selector === "string" && spec.selector.trim()) {
        const res = tryResolveEl(spec.selector.trim(), { elementIndex: null, selector: spec.selector.trim(), text: spec.text || null });
        if (res.ok) return res;
        if (!spec.text && !spec.region) return res;
      }

      if (typeof spec.text === "string" && spec.text.trim()) {
        const sel = \`text=\${JSON.stringify(spec.text.trim())}\`;
        const res = tryResolveEl(sel, { elementIndex: null, selector: sel, text: spec.text.trim() });
        if (res.ok) return res;
        if (!spec.region) return res;
      }

      const reg = spec.region && typeof spec.region === "object"
        ? spec.region
        : (Number.isFinite(Number(spec.x)) && Number.isFinite(Number(spec.y)) && Number.isFinite(Number(spec.width)) && Number.isFinite(Number(spec.height))
            ? { x: Number(spec.x), y: Number(spec.y), width: Number(spec.width), height: Number(spec.height), normalized: spec.normalized }
            : null);

      if (reg) {
        const rx = Number(reg.x ?? reg.left);
        const ry = Number(reg.y ?? reg.top);
        const rw = Number(reg.width);
        const rh = Number(reg.height);
        if (!Number.isFinite(rx) || !Number.isFinite(ry) || !Number.isFinite(rw) || !Number.isFinite(rh) || rw <= 0 || rh <= 0) {
          return { ok: false, error: "Invalid region coordinates" };
        }
        const unitBounds = rx >= 0 && rx <= 1 && ry >= 0 && ry <= 1 && rw > 0 && rw <= 1 && rh > 0 && rh <= 1;
        const isNormalized = (reg.normalized ?? spec.normalized) === true || ((reg.normalized ?? spec.normalized) !== false && unitBounds);
        const left = isNormalized ? rx * vp.width : rx;
        const top = isNormalized ? ry * vp.height : ry;
        const width = isNormalized ? rw * vp.width : rw;
        const height = isNormalized ? rh * vp.height : rh;
        return {
          ok: true,
          kind: "region",
          side,
          rawRegion: { x: rx, y: ry, width: rw, height: rh, isNormalized },
          rect: { left, top, right: left + width, bottom: top + height, width, height },
        };
      }

      if (spec.x !== undefined && spec.y !== undefined) {
        const px = Number(spec.x);
        const py = Number(spec.y);
        if (!Number.isFinite(px) || !Number.isFinite(py)) {
          return { ok: false, error: "Invalid point coordinates" };
        }
        const unitBounds = px >= 0 && px <= 1 && py >= 0 && py <= 1;
        const isNormalized = spec.normalized === true || (spec.normalized !== false && unitBounds);
        const x = isNormalized ? px * vp.width : px;
        const y = isNormalized ? py * vp.height : py;
        return {
          ok: true,
          kind: "point",
          side: "center",
          rawPoint: { x: px, y: py, isNormalized },
          x,
          y,
          rect: { left: x - 2, top: y - 2, right: x + 2, bottom: y + 2, width: 4, height: 4 },
        };
      }

      return { ok: false, error: "Target requires element_index, selector, text, region, or (x, y)" };
    };

    const measureAnchorLive = (anchor, vp) => {
      if (!anchor) return null;
      if (anchor.kind === "element") {
        let el = anchor.el;
        if (!el || !el.isConnected) {
          const query =
            anchor.elementIndex != null
              ? anchor.elementIndex
              : anchor.selector
                ? anchor.selector
                : anchor.text
                  ? \`text=\${JSON.stringify(anchor.text)}\`
                  : null;
          if (query != null) {
            const re = resolveTargetElement(query);
            if (re?.el && re.el.isConnected) {
              anchor.el = re.el;
              el = re.el;
            }
          }
        }
        if (!el || !el.isConnected) return null;
        const r = getTopLevelRect(el);
        if (r.width < 1 && r.height < 1) return null;
        return {
          kind: "element",
          side: anchor.side || "auto",
          rect: { left: r.left, top: r.top, right: r.left + r.width, bottom: r.top + r.height, width: r.width, height: r.height },
          cx: r.left + r.width / 2,
          cy: r.top + r.height / 2,
        };
      }
      if (anchor.kind === "region") {
        const rr = anchor.rawRegion;
        const left = rr.isNormalized ? rr.x * vp.width : rr.x;
        const top = rr.isNormalized ? rr.y * vp.height : rr.y;
        const width = rr.isNormalized ? rr.width * vp.width : rr.width;
        const height = rr.isNormalized ? rr.height * vp.height : rr.height;
        return {
          kind: "region",
          side: anchor.side || "auto",
          rect: { left, top, right: left + width, bottom: top + height, width, height },
          cx: left + width / 2,
          cy: top + height / 2,
        };
      }
      if (anchor.kind === "point") {
        const rp = anchor.rawPoint;
        const x = rp.isNormalized ? rp.x * vp.width : rp.x;
        const y = rp.isNormalized ? rp.y * vp.height : rp.y;
        return {
          kind: "point",
          side: "center",
          rect: { left: x - 2, top: y - 2, right: x + 2, bottom: y + 2, width: 4, height: 4 },
          cx: x,
          cy: y,
        };
      }
      return null;
    };

    const pickEdgePoint = (measured, otherPt, gap = 9) => {
      if (measured.kind === "point" || measured.side === "center") {
        return { x: measured.cx, y: measured.cy };
      }
      const r = measured.rect;
      let side = measured.side;
      if (!side || side === "auto") {
        const dx = (otherPt?.x ?? measured.cx) - measured.cx;
        const dy = (otherPt?.y ?? measured.cy) - measured.cy;
        const normX = Math.abs(dx) / Math.max(24, r.width * 0.5);
        const normY = Math.abs(dy) / Math.max(24, r.height * 0.5);
        if (normX >= normY) {
          side = dx >= 0 ? "right" : "left";
        } else {
          side = dy >= 0 ? "bottom" : "top";
        }
      }
      if (side === "top") return { x: measured.cx, y: r.top - gap };
      if (side === "bottom") return { x: measured.cx, y: r.bottom + gap };
      if (side === "left") return { x: r.left - gap, y: measured.cy };
      if (side === "right") return { x: r.right + gap, y: measured.cy };
      return { x: measured.cx, y: measured.cy };
    };

    const computeAutoArrowPlan = (toMeasured, vp, placedCards = [], rawCurv = 0.26, hasExplicitCurvature = false) => {
      const r = toMeasured.rect;
      const gap = 11;
      const marginX = 32;
      const marginTop = 32;
      const marginBottom = 86;
      const toCenter = { x: toMeasured.cx, y: toMeasured.cy };
      const vpCenter = { x: vp.width * 0.5, y: vp.height * 0.46 };

      const candidates = [
        { from: { x: r.left - 122, y: toCenter.y - 16 }, to: { x: r.left - gap, y: toCenter.y }, bias: 0 },
        { from: { x: r.left - 108, y: r.top - 58 }, to: { x: r.left - gap, y: toCenter.y - 2 }, bias: 4 },
        { from: { x: r.right + 122, y: toCenter.y - 16 }, to: { x: r.right + gap, y: toCenter.y }, bias: 0 },
        { from: { x: r.right + 108, y: r.top - 58 }, to: { x: r.right + gap, y: toCenter.y - 2 }, bias: 4 },
        { from: { x: toCenter.x - 68, y: r.top - 96 }, to: { x: toCenter.x, y: r.top - gap }, bias: 8 },
        { from: { x: toCenter.x + 68, y: r.top - 96 }, to: { x: toCenter.x, y: r.top - gap }, bias: 8 },
        { from: { x: r.left - 110, y: r.bottom + 54 }, to: { x: r.left - gap, y: toCenter.y + 4 }, bias: 10 },
        { from: { x: r.right + 110, y: r.bottom + 54 }, to: { x: r.right + gap, y: toCenter.y + 4 }, bias: 10 },
        { from: { x: toCenter.x - 62, y: r.bottom + 98 }, to: { x: toCenter.x, y: r.bottom + gap }, bias: 14 },
      ];

      const pointInPaddedBox = (pt, box, pad) =>
        pt.x >= box.left - pad && pt.x <= box.right + pad && pt.y >= box.top - pad && pt.y <= box.bottom + pad;

      const curv = clamp(Number.isFinite(rawCurv) ? rawCurv : 0.26, -1, 1);
      let best = null;
      let bestPenalty = Infinity;

      for (const c of candidates) {
        const p1 = {
          x: clamp(c.from.x, marginX, vp.width - marginX),
          y: clamp(c.from.y, marginTop, vp.height - marginBottom),
        };
        const p2 = toMeasured.kind === "point" || toMeasured.side === "center"
          ? toCenter
          : (toMeasured.side && toMeasured.side !== "auto" ? pickEdgePoint(toMeasured, p1, gap) : c.to);

        let penalty = c.bias;
        // Penalize candidates whose ideal origin clipped offscreen or ended up too short
        penalty += (Math.abs(c.from.x - p1.x) + Math.abs(c.from.y - p1.y)) * 18;
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const dist = Math.hypot(dx, dy) || 1;
        if (dist < 64) penalty += (64 - dist) * 40;

        let nx = -dy / dist;
        let ny = dx / dist;
        if (!hasExplicitCurvature && ny > 0.25) {
          nx = -nx;
          ny = -ny;
        }
        const cx = (p1.x + p2.x) / 2 + nx * dist * curv;
        const cy = (p1.y + p2.y) / 2 + ny * dist * curv;

        // Sample quadratic Bezier curve to avoid every placed editorial card and the target rect interior
        for (let s = 0; s <= 8; s++) {
          const t = s / 8;
          const omt = 1 - t;
          const pt = {
            x: omt * omt * p1.x + 2 * omt * t * cx + t * t * p2.x,
            y: omt * omt * p1.y + 2 * omt * t * cy + t * t * p2.y,
          };
          if (pt.x < 16 || pt.x > vp.width - 16 || pt.y < 16 || pt.y > vp.height - 74) {
            penalty += 1200;
          }
          if (s > 0 && s < 8 && pointInPaddedBox(pt, r, 4)) {
            penalty += 1800;
          }
          for (const cardBox of placedCards) {
            if (pointInPaddedBox(pt, cardBox, 16)) {
              penalty += 5000;
            }
          }
        }

        // Gentle preference for approaching from the open interior side of the viewport
        const distToCenter = Math.hypot(p1.x - vpCenter.x, p1.y - vpCenter.y);
        penalty += distToCenter * 0.04;

        if (penalty < bestPenalty) {
          bestPenalty = penalty;
          best = { from: p1, to: p2 };
        }
      }

      return best || {
        from: { x: clamp(r.left - 110, marginX, vp.width - marginX), y: clamp(toCenter.y - 20, marginTop, vp.height - marginBottom) },
        to: pickEdgePoint(toMeasured, vpCenter, gap),
      };
    };

    const rectsOverlapArea = (a, b) => {
      const ix = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
      const iy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
      return ix * iy;
    };

    const placeEditorialCard = (targetRect, cardEl, placedCards, vp, preferSide = "auto") => {
      const measuredRect = typeof cardEl.getBoundingClientRect === "function" ? cardEl.getBoundingClientRect() : null;
      const cw = measuredRect && measuredRect.width >= 30 ? measuredRect.width : 244;
      const ch = measuredRect && measuredRect.height >= 20 ? measuredRect.height : 64;
      const gap = 14;
      const margin = 14;
      const bottomReserve = 74;
      const cx = (targetRect.left + targetRect.right) / 2;
      const cy = (targetRect.top + targetRect.bottom) / 2;

      const cands = [
        { side: "bottom", left: clamp(cx - cw / 2, margin, Math.max(margin, vp.width - cw - margin)), top: targetRect.bottom + gap },
        { side: "top", left: clamp(cx - cw / 2, margin, Math.max(margin, vp.width - cw - margin)), top: targetRect.top - ch - gap },
        { side: "right", left: targetRect.right + gap, top: clamp(cy - ch / 2, margin, Math.max(margin, vp.height - ch - bottomReserve)) },
        { side: "left", left: targetRect.left - cw - gap, top: clamp(cy - ch / 2, margin, Math.max(margin, vp.height - ch - bottomReserve)) },
      ];

      let best = cands[0];
      let bestPenalty = Infinity;
      for (let i = 0; i < cands.length; i++) {
        const c = cands[i];
        const box = { left: c.left, top: c.top, right: c.left + cw, bottom: c.top + ch };
        let penalty = i * 4;
        if (preferSide === c.side) penalty -= 15;
        if (box.left < margin) penalty += (margin - box.left) * 20;
        if (box.right > vp.width - margin) penalty += (box.right - (vp.width - margin)) * 20;
        if (box.top < margin) penalty += (margin - box.top) * 20;
        if (box.bottom > vp.height - bottomReserve) penalty += (box.bottom - (vp.height - bottomReserve)) * 25;
        penalty += rectsOverlapArea(box, targetRect) * 0.4;
        for (const p of placedCards) {
          penalty += rectsOverlapArea(box, p) * 0.6;
        }
        if (penalty < bestPenalty) {
          bestPenalty = penalty;
          best = c;
        }
      }

      const finalLeft = clamp(best.left, margin, Math.max(margin, vp.width - cw - margin));
      const finalTop = clamp(best.top, margin, Math.max(margin, vp.height - ch - bottomReserve));
      cardEl.style.left = \`\${round1(finalLeft)}px\`;
      cardEl.style.top = \`\${round1(finalTop)}px\`;
      const finalBox = { left: finalLeft, top: finalTop, right: finalLeft + cw, bottom: finalTop + ch };
      placedCards.push(finalBox);
      return finalBox;
    };

    const ensureController = () => {
      const existingHost = document.getElementById(HOST_ID);
      let ctrl = window.__agAnnotationCtrl;
      if (ctrl && ctrl.host && ctrl.host.isConnected && ctrl.host === existingHost && !ctrl.destroyed) {
        return ctrl;
      }

      const worldToken = "agw-" + Math.random().toString(36).slice(2, 10) + "-" + Date.now();
      if (ctrl && typeof ctrl.destroy === "function") {
        try { ctrl.destroy({ silent: true }); } catch {}
      }
      if (existingHost) {
        broadcastWorldCmd({ op: "teardown", fromToken: worldToken });
        try { existingHost.remove(); } catch {}
      }

      const host = document.createElement("div");
      host.id = HOST_ID;
      host.setAttribute("data-ag-cua-ignore", "true");
      host.setAttribute("aria-hidden", "true");
      host.setAttribute("data-ag-world-token", worldToken);
      host.style.cssText =
        "position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none !important;z-index:2147483646;overflow:hidden;contain:layout style paint;margin:0;padding:0;border:0;background:transparent;";

      const shadow = host.attachShadow({ mode: "open" });

      const style = document.createElement("style");
      style.textContent = \`
        :host {
          pointer-events: none !important;
          user-select: none !important;
          font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, sans-serif;
        }
        * {
          box-sizing: border-box;
          pointer-events: none !important;
          user-select: none !important;
        }
        .ag-ann-root {
          position: fixed;
          inset: 0;
          width: 100%;
          height: 100%;
          pointer-events: none !important;
          overflow: hidden;
        }
        .ag-ann-svg {
          position: fixed;
          inset: 0;
          width: 100%;
          height: 100%;
          overflow: visible;
          pointer-events: none !important;
        }
        .ag-ann-cards {
          position: fixed;
          inset: 0;
          width: 100%;
          height: 100%;
          pointer-events: none !important;
        }
        @keyframes agAnnBloomPulse {
          0%, 100% { opacity: 0.78; }
          50% { opacity: 1; }
        }
        @keyframes agAnnStrokeDraw {
          0% { stroke-dashoffset: 100; }
          100% { stroke-dashoffset: 0; }
        }
        @keyframes agAnnCardIn {
          0% { opacity: 0; transform: translate3d(0, 4px, 0); }
          100% { opacity: 1; transform: translate3d(0, 0, 0); }
        }
        @keyframes agAnnBeacon {
          0%, 100% { transform: scale(1); opacity: 0.72; }
          50% { transform: scale(1.24); opacity: 0.34; }
        }
        .ag-ann-bloom {
          animation: agAnnBloomPulse 3.2s ease-in-out infinite;
        }
        .ag-ann-draw {
          stroke-dasharray: 100;
          stroke-dashoffset: 0;
          animation: agAnnStrokeDraw 300ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        .ag-ann-root.ag-ann-settled .ag-ann-draw,
        .ag-ann-root.ag-ann-settled .ag-ann-card {
          animation: none !important;
          stroke-dashoffset: 0 !important;
        }
        .ag-ann-beacon-ring {
          transform-box: fill-box;
          transform-origin: center;
          animation: agAnnBeacon 2.4s ease-in-out infinite;
        }
        .ag-ann-card {
          position: fixed;
          left: 0;
          top: 0;
          width: max-content;
          max-width: 280px;
          padding: 10px 14px;
          border-radius: 12px;
          background: rgba(13, 21, 19, 0.92);
          -webkit-backdrop-filter: blur(14px) saturate(140%);
          backdrop-filter: blur(14px) saturate(140%);
          border: 1px solid rgba(255, 255, 255, 0.11);
          box-shadow: 0 12px 32px rgba(0, 0, 0, 0.28), 0 2px 8px rgba(0, 0, 0, 0.16);
          color: #f8fafc;
          pointer-events: none !important;
          animation: agAnnCardIn 200ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        .ag-ann-card-row {
          display: flex;
          align-items: flex-start;
          gap: 9px;
        }
        .ag-ann-badge {
          flex: 0 0 auto;
          min-width: 20px;
          height: 20px;
          padding: 0 6px;
          border-radius: 999px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          font-size: 11px;
          font-weight: 700;
          line-height: 1;
          letter-spacing: 0.01em;
          margin-top: 1px;
        }
        .ag-ann-dot {
          flex: 0 0 auto;
          width: 7px;
          height: 7px;
          border-radius: 50%;
          margin-top: 5px;
        }
        .ag-ann-copy {
          min-width: 0;
          display: flex;
          flex-direction: column;
          gap: 3px;
        }
        .ag-ann-label {
          font-size: 13px;
          font-weight: 600;
          line-height: 1.32;
          letter-spacing: -0.01em;
          color: #f8fafc;
          word-break: break-word;
        }
        .ag-ann-detail {
          font-size: 12px;
          font-weight: 400;
          line-height: 1.45;
          color: rgba(226, 232, 240, 0.84);
          word-break: break-word;
        }
        .ag-ann-whisper {
          position: fixed;
          left: 50%;
          bottom: 18px;
          transform: translateX(-50%);
          display: inline-flex;
          align-items: center;
          gap: 10px;
          padding: 6px 14px;
          border: 0;
          border-radius: 999px;
          background: rgba(13, 21, 19, 0.88);
          -webkit-backdrop-filter: blur(14px) saturate(140%);
          backdrop-filter: blur(14px) saturate(140%);
          box-shadow: 0 10px 28px rgba(0, 0, 0, 0.28), 0 2px 8px rgba(0, 0, 0, 0.16);
          color: rgba(241, 245, 249, 0.92);
          font-size: 12px;
          font-weight: 500;
          line-height: 1;
          letter-spacing: -0.005em;
          pointer-events: auto !important;
          z-index: 2147483647;
        }
        .ag-ann-whisper * {
          pointer-events: auto !important;
        }
        .ag-ann-whisper-dot {
          width: 7px;
          height: 7px;
          border-radius: 50%;
          background: #34d399;
          box-shadow: 0 0 8px rgba(52, 211, 153, 0.72);
          flex: 0 0 auto;
        }
        .ag-ann-whisper-status {
          color: rgba(241, 245, 249, 0.88);
          font-variant-numeric: tabular-nums;
          white-space: nowrap;
        }
        .ag-ann-whisper-sep {
          width: 1px;
          height: 12px;
          background: rgba(255, 255, 255, 0.16);
          flex: 0 0 auto;
        }
        .ag-ann-whisper-btn {
          appearance: none;
          border: 0;
          background: transparent;
          color: rgba(241, 245, 249, 0.92);
          font: 500 12px/1 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, sans-serif;
          padding: 4px 6px;
          border-radius: 6px;
          cursor: pointer;
          transition: background 120ms ease, color 120ms ease;
        }
        .ag-ann-whisper-btn:hover:not(:disabled) {
          background: rgba(52, 211, 153, 0.16);
          color: #ffffff;
        }
        .ag-ann-whisper-btn:disabled {
          opacity: 0.36;
          cursor: default;
        }
        .ag-ann-whisper-btn.ag-ann-primary {
          color: #6ee7b7;
          font-weight: 600;
        }
        @media (prefers-reduced-motion: reduce) {
          .ag-ann-bloom,
          .ag-ann-draw,
          .ag-ann-card,
          .ag-ann-beacon-ring {
            animation: none !important;
          }
          .ag-ann-draw {
            stroke-dashoffset: 0 !important;
          }
        }
      \`;

      const root = document.createElement("div");
      root.className = "ag-ann-root";

      const svg = makeSvg("svg", { class: "ag-ann-svg", "aria-hidden": "true" });
      const cardsLayer = document.createElement("div");
      cardsLayer.className = "ag-ann-cards";
      const whisper = document.createElement("div");
      whisper.className = "ag-ann-whisper";
      whisper.style.display = "none";

      root.appendChild(svg);
      root.appendChild(cardsLayer);
      root.appendChild(whisper);
      shadow.appendChild(style);
      shadow.appendChild(root);
      rootDoc.appendChild(host);

      let rafId = null;
      let observer = null;
      const ttlTimers = new Map();

      const clearAllChildren = (node) => {
        while (node.firstChild) node.removeChild(node.firstChild);
        if (Array.isArray(node.children) && node.children.length > 0 && !node.firstChild) {
          for (const ch of [...node.children]) ch.remove?.();
        }
      };

      const render = (isReproject = false) => {
        if (ctrl.destroyed) return;
        const vp = getViewport();
        svg.setAttribute("viewBox", \`0 0 \${vp.width} \${vp.height}\`);
        svg.setAttribute("width", String(vp.width));
        svg.setAttribute("height", String(vp.height));
        if (isReproject) {
          root.classList.add("ag-ann-settled");
        } else {
          root.classList.remove("ag-ann-settled");
        }

        clearAllChildren(svg);
        clearAllChildren(cardsLayer);

        const activeEntries = ctrl.tour ? ctrl.tourActiveItems : Array.from(ctrl.items.values());
        if (activeEntries.length === 0) {
          whisper.style.display = "none";
          return;
        }

        const defs = makeSvg("defs");
        const fGlow = makeSvg("filter", { id: "ag-ann-glow", x: "-30%", y: "-30%", width: "160%", height: "160%" });
        fGlow.appendChild(makeSvg("feGaussianBlur", { stdDeviation: "6" }));
        defs.appendChild(fGlow);

        const fSoft = makeSvg("filter", { id: "ag-ann-soft-glow", x: "-25%", y: "-25%", width: "150%", height: "150%" });
        fSoft.appendChild(makeSvg("feGaussianBlur", { stdDeviation: "3.2" }));
        defs.appendChild(fSoft);

        const fScrim = makeSvg("filter", { id: "ag-ann-scrim-blur", x: "-15%", y: "-15%", width: "130%", height: "130%" });
        fScrim.appendChild(makeSvg("feGaussianBlur", { stdDeviation: "6" }));
        defs.appendChild(fScrim);

        // First pass: measure all entries live and collect dim cutouts
        const measuredList = [];
        const dimCutouts = [];
        for (const entry of activeEntries) {
          const m = { entry, target: null, from: null, to: null, points: null };
          if (entry.targetAnchor) m.target = measureAnchorLive(entry.targetAnchor, vp);
          if (entry.fromAnchor) m.from = measureAnchorLive(entry.fromAnchor, vp);
          if (entry.toAnchor) m.to = measureAnchorLive(entry.toAnchor, vp);
          if (entry.pointsSpec) m.points = projectPoints(entry.pointsSpec, vp);
          measuredList.push(m);
          if (entry.dim && m.target?.rect) {
            dimCutouts.push(m.target.rect);
          }
        }

        if (dimCutouts.length > 0) {
          const mask = makeSvg("mask", { id: "ag-ann-scrim-mask" });
          mask.appendChild(makeSvg("rect", { x: 0, y: 0, width: vp.width, height: vp.height, fill: "#ffffff" }));
          const cutGroup = makeSvg("g", { filter: "url(#ag-ann-scrim-blur)" });
          for (const r of dimCutouts) {
            const pad = 12;
            cutGroup.appendChild(
              makeSvg("rect", {
                x: round1(r.left - pad),
                y: round1(r.top - pad),
                width: round1(r.width + pad * 2),
                height: round1(r.height + pad * 2),
                rx: 14,
                fill: "#000000",
              })
            );
          }
          mask.appendChild(cutGroup);
          defs.appendChild(mask);
        }

        svg.appendChild(defs);

        if (dimCutouts.length > 0) {
          svg.appendChild(
            makeSvg("rect", {
              class: "ag-ann-scrim",
              x: 0,
              y: 0,
              width: vp.width,
              height: vp.height,
              fill: "rgba(6, 12, 11, 0.44)",
              mask: "url(#ag-ann-scrim-mask)",
            })
          );
        }

        const placedCards = [];
        const appendCard = (entry, pal, anchorRect, preferSide = "auto") => {
          if (!entry.label && !entry.detail && !entry.badge) return null;
          const card = document.createElement("div");
          card.className = "ag-ann-card";
          card.setAttribute("data-ann-id", entry.id);

          const row = document.createElement("div");
          row.className = "ag-ann-card-row";
          if (entry.badge != null && String(entry.badge).trim() !== "") {
            const badgeEl = document.createElement("span");
            badgeEl.className = "ag-ann-badge";
            badgeEl.textContent = String(entry.badge).trim().slice(0, 12);
            badgeEl.style.background = pal.badgeBg;
            badgeEl.style.color = pal.badgeFg;
            row.appendChild(badgeEl);
          } else {
            const dot = document.createElement("span");
            dot.className = "ag-ann-dot";
            dot.style.background = pal.strokeLight;
            dot.style.boxShadow = \`0 0 8px \${pal.stroke}\`;
            row.appendChild(dot);
          }

          const copy = document.createElement("div");
          copy.className = "ag-ann-copy";
          if (entry.label) {
            const lbl = document.createElement("div");
            lbl.className = "ag-ann-label";
            lbl.textContent = String(entry.label);
            copy.appendChild(lbl);
          }
          if (entry.detail) {
            const det = document.createElement("div");
            det.className = "ag-ann-detail";
            det.textContent = String(entry.detail);
            copy.appendChild(det);
          }
          row.appendChild(copy);
          card.appendChild(row);
          cardsLayer.appendChild(card);
          return placeEditorialCard(anchorRect, card, placedCards, vp, preferSide);
        };

        for (const item of measuredList) {
          const { entry } = item;
          const pal = pickPalette(entry.color);
          const group = makeSvg("g", { "data-ann-id": entry.id, "data-ann-action": entry.action });

          if (entry.action === "spotlight" && item.target?.rect) {
            const r = item.target.rect;
            const pad = 7;
            const rx = round1(r.left - pad);
            const ry = round1(r.top - pad);
            const rw = round1(r.width + pad * 2);
            const rh = round1(r.height + pad * 2);
            group.appendChild(
              makeSvg("rect", {
                class: "ag-ann-bloom",
                x: rx,
                y: ry,
                width: rw,
                height: rh,
                rx: 12,
                fill: "none",
                stroke: pal.strokeLight,
                "stroke-width": 10,
                "stroke-opacity": 0.24,
                filter: "url(#ag-ann-glow)",
              })
            );
            group.appendChild(
              makeSvg("rect", {
                x: rx,
                y: ry,
                width: rw,
                height: rh,
                rx: 11,
                fill: "none",
                stroke: pal.stroke,
                "stroke-width": 4,
                "stroke-opacity": 0.42,
                filter: "url(#ag-ann-soft-glow)",
              })
            );
            group.appendChild(
              makeSvg("rect", {
                x: rx,
                y: ry,
                width: rw,
                height: rh,
                rx: 10,
                fill: pal.fillSoft,
                stroke: pal.stroke,
                "stroke-width": 1.8,
                "stroke-opacity": 0.94,
              })
            );
            svg.appendChild(group);
            appendCard(entry, pal, { left: r.left - pad, top: r.top - pad, right: r.right + pad, bottom: r.bottom + pad });
          } else if (entry.action === "box" && item.target?.rect) {
            const r = item.target.rect;
            const pad = 5;
            const rx = round1(r.left - pad);
            const ry = round1(r.top - pad);
            const rw = round1(r.width + pad * 2);
            const rh = round1(r.height + pad * 2);
            group.appendChild(
              makeSvg("rect", {
                x: rx,
                y: ry,
                width: rw,
                height: rh,
                rx: 9,
                fill: "none",
                stroke: pal.strokeLight,
                "stroke-width": 5,
                "stroke-opacity": 0.28,
                filter: "url(#ag-ann-soft-glow)",
              })
            );
            group.appendChild(
              makeSvg("rect", {
                x: rx,
                y: ry,
                width: rw,
                height: rh,
                rx: 9,
                fill: pal.fillSoft,
                stroke: pal.stroke,
                "stroke-width": 2,
                "stroke-opacity": 0.92,
              })
            );
            svg.appendChild(group);
            appendCard(entry, pal, { left: r.left - pad, top: r.top - pad, right: r.right + pad, bottom: r.bottom + pad });
          } else if (entry.action === "circle" && item.target?.rect) {
            const r = item.target.rect;
            const cx = (r.left + r.right) / 2;
            const cy = (r.top + r.bottom) / 2;
            const radX = Math.max(18, r.width * 0.54 + 9);
            const radY = Math.max(14, r.height * 0.54 + 5);
            const d = buildOrganicCirclePath(cx, cy, radX, radY);
            group.appendChild(
              makeSvg("path", {
                d,
                fill: "none",
                stroke: pal.strokeLight,
                "stroke-width": 6,
                "stroke-opacity": 0.25,
                "stroke-linecap": "round",
                filter: "url(#ag-ann-soft-glow)",
              })
            );
            group.appendChild(
              makeSvg("path", {
                class: "ag-ann-draw",
                d,
                pathLength: 100,
                fill: "none",
                stroke: pal.stroke,
                "stroke-width": 2.5,
                "stroke-linecap": "round",
                "stroke-opacity": 0.95,
              })
            );
            svg.appendChild(group);
            appendCard(entry, pal, { left: cx - radX, top: cy - radY, right: cx + radX, bottom: cy + radY });
          } else if (entry.action === "underline" && item.target?.rect) {
            const r = item.target.rect;
            const x1 = r.left - 3;
            const x2 = r.right + 3;
            const y = r.bottom + 4;
            const midX = (x1 + x2) / 2;
            const d = \`M \${round1(x1)} \${round1(y + 1.4)} Q \${round1(midX)} \${round1(y - 2.2)} \${round1(x2)} \${round1(y + 0.6)}\`;
            group.appendChild(
              makeSvg("path", {
                d,
                fill: "none",
                stroke: pal.strokeLight,
                "stroke-width": 7.5,
                "stroke-opacity": 0.24,
                "stroke-linecap": "round",
              })
            );
            group.appendChild(
              makeSvg("path", {
                class: "ag-ann-draw",
                d,
                pathLength: 100,
                fill: "none",
                stroke: pal.stroke,
                "stroke-width": 2.6,
                "stroke-linecap": "round",
                "stroke-opacity": 0.96,
              })
            );
            svg.appendChild(group);
            appendCard(entry, pal, { left: x1, top: r.top, right: x2, bottom: y + 6 }, "bottom");
          } else if (entry.action === "arrow") {
            const toM = item.to || item.target;
            if (!toM) continue;
            const fromM = item.from;
            const curv = clamp(Number.isFinite(entry.curvature) ? entry.curvature : 0.26, -1, 1);
            let p1, p2;
            if (fromM) {
              const approxFrom = { x: fromM.cx, y: fromM.cy };
              p2 = pickEdgePoint(toM, approxFrom, 9);
              p1 = pickEdgePoint(fromM, p2, 9);
            } else {
              const autoPlan = computeAutoArrowPlan(toM, vp, placedCards, curv, Boolean(entry.hasExplicitCurvature));
              p1 = autoPlan.from;
              p2 = autoPlan.to;
            }

            const dx = p2.x - p1.x;
            const dy = p2.y - p1.y;
            const dist = Math.hypot(dx, dy) || 1;
            let nx = -dy / dist;
            let ny = dx / dist;
            if (!entry.hasExplicitCurvature && ny > 0.25) {
              nx = -nx;
              ny = -ny;
            }
            const cx = (p1.x + p2.x) / 2 + nx * dist * curv;
            const cy = (p1.y + p2.y) / 2 + ny * dist * curv;

            const ang = Math.atan2(p2.y - cy, p2.x - cx);
            const shaftEndX = p2.x - Math.cos(ang) * 7.5;
            const shaftEndY = p2.y - Math.sin(ang) * 7.5;
            const shaftD = \`M \${round1(p1.x)} \${round1(p1.y)} Q \${round1(cx)} \${round1(cy)} \${round1(shaftEndX)} \${round1(shaftEndY)}\`;

            group.appendChild(
              makeSvg("path", {
                d: shaftD,
                fill: "none",
                stroke: pal.strokeLight,
                "stroke-width": 6.5,
                "stroke-opacity": 0.3,
                "stroke-linecap": "round",
                filter: "url(#ag-ann-soft-glow)",
              })
            );
            group.appendChild(
              makeSvg("path", {
                class: "ag-ann-draw",
                d: shaftD,
                pathLength: 100,
                fill: "none",
                stroke: pal.stroke,
                "stroke-width": 2.6,
                "stroke-linecap": "round",
                "stroke-opacity": 0.96,
              })
            );
            // Origin anchor dot
            group.appendChild(
              makeSvg("circle", {
                cx: round1(p1.x),
                cy: round1(p1.y),
                r: 3.4,
                fill: pal.strokeLight,
                "fill-opacity": 0.88,
              })
            );
            // Sculpted curved dart arrowhead
            const rotPt = (lx, ly) => ({
              x: p2.x + lx * Math.cos(ang) - ly * Math.sin(ang),
              y: p2.y + lx * Math.sin(ang) + ly * Math.cos(ang),
            });
            const tip = rotPt(0, 0);
            const w1 = rotPt(-13.5, -6.0);
            const notch = rotPt(-9.4, 0);
            const w2 = rotPt(-13.5, 6.0);
            const headD = \`M \${round1(tip.x)} \${round1(tip.y)} L \${round1(w1.x)} \${round1(w1.y)} Q \${round1(notch.x)} \${round1(notch.y)} \${round1(w2.x)} \${round1(w2.y)} Z\`;
            group.appendChild(
              makeSvg("path", {
                d: headD,
                fill: pal.stroke,
                stroke: pal.strokeLight,
                "stroke-width": 0.6,
                "stroke-linejoin": "round",
              })
            );
            svg.appendChild(group);

            if (entry.label || entry.detail || entry.badge) {
              const midX = 0.25 * p1.x + 0.5 * cx + 0.25 * p2.x;
              const midY = 0.25 * p1.y + 0.5 * cy + 0.25 * p2.y;
              appendCard(entry, pal, { left: midX - 8, top: midY - 8, right: midX + 8, bottom: midY + 8 });
            }
          } else if ((entry.action === "freehand" || entry.action === "path") && item.points && item.points.length >= 2) {
            const d = catmullRomToSvgPath(item.points, Boolean(entry.closed));
            const sw = clamp(Number(entry.strokeWidth) || 3, 2, 8);
            group.appendChild(
              makeSvg("path", {
                d,
                fill: "none",
                stroke: pal.strokeLight,
                "stroke-width": sw + 4,
                "stroke-opacity": 0.26,
                "stroke-linecap": "round",
                "stroke-linejoin": "round",
                filter: "url(#ag-ann-soft-glow)",
              })
            );
            group.appendChild(
              makeSvg("path", {
                class: "ag-ann-draw",
                d,
                pathLength: 100,
                fill: entry.closed ? pal.fillSoft : "none",
                stroke: pal.stroke,
                "stroke-width": sw,
                "stroke-linecap": "round",
                "stroke-linejoin": "round",
                "stroke-opacity": 0.94,
              })
            );
            svg.appendChild(group);

            if (entry.label || entry.detail || entry.badge) {
              let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
              for (const p of item.points) {
                if (p.x < minX) minX = p.x;
                if (p.y < minY) minY = p.y;
                if (p.x > maxX) maxX = p.x;
                if (p.y > maxY) maxY = p.y;
              }
              appendCard(entry, pal, { left: minX, top: minY, right: maxX, bottom: maxY });
            }
          } else if ((entry.action === "callout" || entry.action === "pin") && item.target?.rect) {
            const r = item.target.rect;
            const ax = item.target.kind === "point" ? item.target.cx : clamp(r.right - 2, 12, vp.width - 12);
            const ay = item.target.kind === "point" ? item.target.cy : clamp(r.top + 2, 12, vp.height - 12);
            const cardBox = appendCard(
              entry,
              pal,
              item.target.kind === "point" ? { left: ax - 6, top: ay - 6, right: ax + 6, bottom: ay + 6 } : r,
            );
            if (cardBox) {
              const nearX = clamp(ax, cardBox.left + 8, cardBox.right - 8);
              const nearY = clamp(ay, cardBox.top + 8, cardBox.bottom - 8);
              group.appendChild(
                makeSvg("line", {
                  x1: round1(ax),
                  y1: round1(ay),
                  x2: round1(nearX),
                  y2: round1(nearY),
                  stroke: pal.stroke,
                  "stroke-width": 1.6,
                  "stroke-opacity": 0.72,
                  "stroke-dasharray": "3 3",
                })
              );
            }
            group.appendChild(
              makeSvg("circle", {
                class: "ag-ann-beacon-ring",
                cx: round1(ax),
                cy: round1(ay),
                r: 11,
                fill: pal.haloSoft,
              })
            );
            group.appendChild(
              makeSvg("circle", {
                cx: round1(ax),
                cy: round1(ay),
                r: 5.5,
                fill: pal.stroke,
                stroke: "#ffffff",
                "stroke-width": 1.8,
              })
            );
            svg.appendChild(group);
          }
        }

        renderWhisper();
      };

      const renderWhisper = () => {
        clearAllChildren(whisper);
        const dot = document.createElement("span");
        dot.className = "ag-ann-whisper-dot";
        whisper.appendChild(dot);

        if (ctrl.tour) {
          const total = ctrl.tour.steps.length;
          const idx = ctrl.tour.index;
          const status = document.createElement("span");
          status.className = "ag-ann-whisper-status";
          status.textContent = \`Step \${idx + 1} of \${total}\`;
          whisper.appendChild(status);

          const sep1 = document.createElement("span");
          sep1.className = "ag-ann-whisper-sep";
          whisper.appendChild(sep1);

          const backBtn = document.createElement("button");
          backBtn.type = "button";
          backBtn.className = "ag-ann-whisper-btn ag-ann-tour-back";
          backBtn.textContent = "Back";
          backBtn.disabled = idx <= 0;
          backBtn.addEventListener?.("click", (ev) => {
            ev.stopPropagation?.();
            ctrl.setTourIndex(idx - 1, { smoothScroll: true });
          });
          whisper.appendChild(backBtn);

          const nextBtn = document.createElement("button");
          nextBtn.type = "button";
          nextBtn.className = "ag-ann-whisper-btn ag-ann-primary ag-ann-tour-next";
          nextBtn.textContent = idx + 1 < total ? "Next" : "Done";
          nextBtn.addEventListener?.("click", (ev) => {
            ev.stopPropagation?.();
            if (idx + 1 < total) {
              ctrl.setTourIndex(idx + 1, { smoothScroll: true });
            } else {
              ctrl.destroy({ silent: false });
            }
          });
          whisper.appendChild(nextBtn);

          const sep2 = document.createElement("span");
          sep2.className = "ag-ann-whisper-sep";
          whisper.appendChild(sep2);

          const clearBtn = document.createElement("button");
          clearBtn.type = "button";
          clearBtn.className = "ag-ann-whisper-btn ag-ann-clear-btn";
          clearBtn.textContent = "Clear";
          clearBtn.addEventListener?.("click", (ev) => {
            ev.stopPropagation?.();
            ctrl.destroy({ silent: false });
          });
          whisper.appendChild(clearBtn);
        } else {
          const hint = document.createElement("span");
          hint.className = "ag-ann-whisper-status";
          hint.textContent = "Esc to clear";
          whisper.appendChild(hint);

          const sep = document.createElement("span");
          sep.className = "ag-ann-whisper-sep";
          whisper.appendChild(sep);

          const clearBtn = document.createElement("button");
          clearBtn.type = "button";
          clearBtn.className = "ag-ann-whisper-btn ag-ann-clear-btn";
          clearBtn.textContent = "Clear";
          clearBtn.addEventListener?.("click", (ev) => {
            ev.stopPropagation?.();
            ctrl.destroy({ silent: false });
          });
          whisper.appendChild(clearBtn);
        }
        whisper.style.display = "inline-flex";
      };

      const scheduleReproject = () => {
        if (ctrl.destroyed || rafId != null) return;
        const run = () => {
          rafId = null;
          if (!ctrl.destroyed) render(true);
        };
        if (typeof window.requestAnimationFrame === "function") {
          rafId = window.requestAnimationFrame(run);
        } else {
          rafId = setTimeout(run, 16);
        }
      };

      const onKeyDown = (ev) => {
        if (ctrl.destroyed) return;
        if (ev.key === "Escape") {
          ctrl.destroy({ silent: false });
          return;
        }
        if (ctrl.tour) {
          const active = document.activeElement;
          const tag = String(active?.tagName || "").toUpperCase();
          if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || active?.isContentEditable) return;
          if (ev.key === "ArrowRight") {
            if (ctrl.tour.index + 1 < ctrl.tour.steps.length) {
              ctrl.setTourIndex(ctrl.tour.index + 1, { smoothScroll: true });
            }
          } else if (ev.key === "ArrowLeft") {
            if (ctrl.tour.index > 0) {
              ctrl.setTourIndex(ctrl.tour.index - 1, { smoothScroll: true });
            }
          }
        }
      };

      const onPassiveClick = (ev) => {
        if (ctrl.destroyed || !ctrl.tour || !ctrl.tour.advanceOnClick) return;
        if (ev.target === host || (typeof host.contains === "function" && host.contains(ev.target))) return;
        const activeSpot = ctrl.tourActiveItems[0];
        if (!activeSpot?.targetAnchor) return;
        let hit = false;
        if (activeSpot.targetAnchor.kind === "element" && activeSpot.targetAnchor.el) {
          const el = activeSpot.targetAnchor.el;
          if (ev.target === el || (typeof el.contains === "function" && el.contains(ev.target))) {
            hit = true;
          }
        }
        if (!hit && Number.isFinite(ev.clientX) && Number.isFinite(ev.clientY)) {
          const live = measureAnchorLive(activeSpot.targetAnchor, getViewport());
          if (live?.rect) {
            const pad = 8;
            if (
              ev.clientX >= live.rect.left - pad &&
              ev.clientX <= live.rect.right + pad &&
              ev.clientY >= live.rect.top - pad &&
              ev.clientY <= live.rect.bottom + pad
            ) {
              hit = true;
            }
          }
        }
        if (hit) {
          const nextIdx = ctrl.tour.index + 1;
          setTimeout(() => {
            if (ctrl.destroyed || !ctrl.tour) return;
            if (nextIdx < ctrl.tour.steps.length) {
              ctrl.setTourIndex(nextIdx, { smoothScroll: true });
            } else {
              ctrl.destroy({ silent: false });
            }
          }, 80);
        }
      };

      const onWorldCmd = () => {
        if (ctrl.destroyed) return;
        let cmd = null;
        try {
          const raw = rootDoc.getAttribute(CMD_ATTR);
          if (raw) cmd = JSON.parse(raw);
        } catch {}
        if (!cmd || cmd.fromToken === worldToken) return;
        if (cmd.op === "teardown" || cmd.op === "clear_all") {
          ctrl.destroy({ silent: true });
        } else if (cmd.op === "remove" && cmd.id) {
          ctrl.removeById(cmd.id, { notify: false });
        }
      };

      if (typeof window.addEventListener === "function") {
        window.addEventListener("scroll", scheduleReproject, { capture: true, passive: true });
        window.addEventListener("resize", scheduleReproject, { passive: true });
      }
      if (typeof document.addEventListener === "function") {
        document.addEventListener("keydown", onKeyDown, true);
        document.addEventListener("click", onPassiveClick, { capture: true, passive: true });
        document.addEventListener(CMD_EVENT, onWorldCmd);
      }
      if (typeof MutationObserver === "function") {
        try {
          observer = new MutationObserver((muts) => {
            if (ctrl.destroyed) return;
            for (const m of muts) {
              const t = m.target;
              if (!t || t === host || t.id === HOST_ID || t.id === "__ag_cua_cursor_host__") continue;
              if (typeof host.contains === "function" && host.contains(t)) continue;
              scheduleReproject();
              break;
            }
          });
          const obsTarget = document.body || rootDoc;
          if (obsTarget) {
            observer.observe(obsTarget, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class", "hidden"] });
          }
        } catch {}
      }

      ctrl = {
        worldToken,
        host,
        shadow,
        root,
        svg,
        cardsLayer,
        whisper,
        items: new Map(),
        tour: null,
        tourActiveItems: [],
        seq: 0,
        destroyed: false,
        getCount() {
          if (this.tour) return this.tour.steps.length;
          return this.items.size;
        },
        getIds() {
          if (this.tour) return this.tourActiveItems.map((i) => i.id);
          return Array.from(this.items.keys());
        },
        getActiveTourSummary() {
          if (!this.tour) return null;
          return { index: this.tour.index, total: this.tour.steps.length };
        },
        render,
        clearTtlTimer(id) {
          const sid = String(id);
          if (ttlTimers.has(sid)) {
            clearTimeout(ttlTimers.get(sid));
            ttlTimers.delete(sid);
          }
        },
        clearAllTtlTimers() {
          for (const t of ttlTimers.values()) clearTimeout(t);
          ttlTimers.clear();
        },
        scheduleTtl(ids, ttlMs) {
          const ms = Number(ttlMs);
          if (!Number.isFinite(ms) || ms <= 0) return;
          for (const id of ids) {
            this.clearTtlTimer(id);
            const tid = setTimeout(() => {
              ttlTimers.delete(id);
              if (!this.destroyed) this.removeById(id, { notify: true });
            }, Math.min(300000, Math.max(200, ms)));
            ttlTimers.set(id, tid);
          }
        },
        setTourIndex(nextIdx, { smoothScroll = false } = {}) {
          if (!this.tour || !Array.isArray(this.tour.steps) || this.tour.steps.length === 0) return { warnings: [] };
          const idx = clamp(Number(nextIdx) || 0, 0, this.tour.steps.length - 1);
          this.tour.index = idx;
          const step = this.tour.steps[idx];
          const warnings = [];
          const stepItems = [];
          const scroll = step.scroll_into_view !== false;
          const anchor = resolveAnchor(step, { scrollIntoView: scroll, smoothScroll });
          if (!anchor.ok) {
            warnings.push(\`Tour step \${idx + 1}: \${anchor.error}\`);
          } else {
            const spotId = step.id || \`\${this.tour.id}-step-\${idx + 1}\`;
            stepItems.push({
              id: spotId,
              action: "spotlight",
              targetAnchor: anchor,
              label: step.label || \`Step \${idx + 1}\`,
              detail: step.detail || "",
              badge: step.badge != null ? String(step.badge) : String(idx + 1),
              color: step.color || "emerald",
              dim: step.dim !== false,
            });
            if (step.arrow) {
              const arrowCfg = typeof step.arrow === "object" ? step.arrow : {};
              const fromAnchor = arrowCfg.from ? resolveAnchor(arrowCfg.from, { scrollIntoView: false }) : null;
              stepItems.push({
                id: \`\${spotId}-arrow\`,
                action: "arrow",
                fromAnchor: fromAnchor?.ok ? fromAnchor : null,
                toAnchor: anchor,
                curvature: arrowCfg.curvature != null ? Number(arrowCfg.curvature) : 0.26,
                hasExplicitCurvature: arrowCfg.curvature != null,
                color: arrowCfg.color || step.color || "emerald",
                label: arrowCfg.label || "",
                detail: "",
                badge: null,
              });
            }
          }
          this.tourActiveItems = stepItems;
          render(false);
          return { warnings };
        },
        removeById(id, { notify = true } = {}) {
          const sid = String(id);
          if (ttlTimers.has(sid)) {
            clearTimeout(ttlTimers.get(sid));
            ttlTimers.delete(sid);
          }
          if (this.tour && (this.tour.id === sid || this.tourActiveItems.some((it) => it.id === sid))) {
            this.destroy({ silent: !notify });
            return;
          }
          this.items.delete(sid);
          if (this.items.size === 0 && !this.tour) {
            this.destroy({ silent: !notify });
          } else {
            render(true);
            if (notify) emitChangedCount(this.getCount());
          }
        },
        destroy({ silent = false } = {}) {
          if (this.destroyed) return;
          this.destroyed = true;
          if (rafId != null) {
            try {
              if (typeof window.cancelAnimationFrame === "function") window.cancelAnimationFrame(rafId);
              else clearTimeout(rafId);
            } catch {}
            rafId = null;
          }
          this.clearAllTtlTimers();
          if (observer) {
            try { observer.disconnect(); } catch {}
            observer = null;
          }
          if (typeof window.removeEventListener === "function") {
            window.removeEventListener("scroll", scheduleReproject, true);
            window.removeEventListener("resize", scheduleReproject);
          }
          if (typeof document.removeEventListener === "function") {
            document.removeEventListener("keydown", onKeyDown, true);
            document.removeEventListener("click", onPassiveClick, true);
            document.removeEventListener(CMD_EVENT, onWorldCmd);
          }
          this.items.clear();
          this.tour = null;
          this.tourActiveItems = [];
          try { host.remove(); } catch {}
          if (window.__agAnnotationCtrl === this) {
            delete window.__agAnnotationCtrl;
          }
          if (!silent) emitChangedCount(0);
        },
      };

      Object.defineProperty(window, "__agAnnotationCtrl", {
        value: ctrl,
        configurable: true,
        writable: true,
        enumerable: false,
      });
      return ctrl;
    };

    const topAction = String(rawSpec.action || rawSpec.kind || rawSpec.type || "").trim().toLowerCase();

    // Handle clear action directly
    if (topAction === "clear") {
      const clearId = rawSpec.id != null ? String(rawSpec.id) : null;
      const ctrl = window.__agAnnotationCtrl;
      if (clearId) {
        if (ctrl && !ctrl.destroyed) {
          ctrl.removeById(clearId, { notify: true });
          const stillAlive = window.__agAnnotationCtrl && !window.__agAnnotationCtrl.destroyed;
          return {
            ok: true,
            count: stillAlive ? window.__agAnnotationCtrl.getCount() : 0,
            ids: stillAlive ? window.__agAnnotationCtrl.getIds() : [],
            activeTour: stillAlive ? window.__agAnnotationCtrl.getActiveTourSummary() : null,
            warnings: [],
          };
        }
        const foreign = document.getElementById(HOST_ID);
        if (foreign) broadcastWorldCmd({ op: "remove", id: clearId });
        const afterHost = document.getElementById(HOST_ID);
        const sr = afterHost && afterHost.isConnected ? afterHost.shadowRoot : null;
        const nodes = sr ? Array.from(sr.querySelectorAll?.("[data-ann-id]") || []) : [];
        const remIds = Array.from(new Set(nodes.map((n) => n.getAttribute?.("data-ann-id")).filter(Boolean)));
        return { ok: true, count: remIds.length, ids: remIds, activeTour: null, warnings: [] };
      }
      broadcastWorldCmd({ op: "clear_all" });
      if (ctrl && typeof ctrl.destroy === "function") ctrl.destroy({ silent: false });
      const foreign = document.getElementById(HOST_ID);
      if (foreign) {
        try { foreign.remove(); } catch {}
        emitChangedCount(0);
      }
      return { ok: true, count: 0, ids: [], activeTour: null, warnings: [] };
    }

    const ctrl = ensureController();
    const warnings = [];

    if (rawSpec.clear_existing || rawSpec.clearExisting) {
      ctrl.clearAllTtlTimers();
      ctrl.items.clear();
      ctrl.tour = null;
      ctrl.tourActiveItems = [];
    }

    // Handle tour action
    if (topAction === "tour" || (Array.isArray(rawSpec.steps) && rawSpec.steps.length > 0 && !Array.isArray(rawSpec.items))) {
      const steps = Array.isArray(rawSpec.steps) ? rawSpec.steps : [];
      if (steps.length === 0) {
        if (ctrl.getCount() === 0) ctrl.destroy({ silent: true });
        return { ok: false, error: "tour requires a non-empty steps[] array", count: 0, ids: [], activeTour: null, warnings: ["tour requires a non-empty steps[] array"] };
      }
      ctrl.clearAllTtlTimers();
      ctrl.items.clear();
      ctrl.tour = {
        id: rawSpec.id ? String(rawSpec.id) : \`tour-\${++ctrl.seq}\`,
        steps,
        index: 0,
        advanceOnClick: Boolean(rawSpec.advance_on_click ?? rawSpec.advanceOnClick),
      };
      const startIdx = Number(rawSpec.start_index ?? rawSpec.startIndex ?? 0);
      const stepRes = ctrl.setTourIndex(startIdx, { smoothScroll: false });
      warnings.push(...(stepRes.warnings || []));
      if (rawSpec.ttl_ms || rawSpec.ttlMs) {
        ctrl.scheduleTtl([ctrl.tour.id], rawSpec.ttl_ms ?? rawSpec.ttlMs);
      }
      emitChangedCount(ctrl.getCount());
      return {
        ok: true,
        count: ctrl.getCount(),
        ids: ctrl.getIds(),
        activeTour: ctrl.getActiveTourSummary(),
        warnings,
      };
    }

    // Normalize single item or batched items[]
    const rawItems = Array.isArray(rawSpec.items) && rawSpec.items.length > 0 ? rawSpec.items : [rawSpec];
    const addedIds = [];
    let didScrollAny = false;

    for (let idx = 0; idx < rawItems.length; idx++) {
      const it = rawItems[idx];
      if (!it || typeof it !== "object") continue;
      const act = String(it.action || it.kind || it.type || topAction || "spotlight").trim().toLowerCase();
      if (act === "clear") {
        if (it.id) {
          ctrl.clearTtlTimer(it.id);
          ctrl.items.delete(String(it.id));
        } else {
          ctrl.clearAllTtlTimers();
          ctrl.items.clear();
        }
        continue;
      }
      const id = it.id != null && String(it.id).trim() ? String(it.id).trim() : \`ann-\${++ctrl.seq}\`;
      ctrl.clearTtlTimer(id);
      const color = it.color || rawSpec.color || "emerald";
      const label = it.label != null ? String(it.label) : "";
      const detail = it.detail != null ? String(it.detail) : "";
      const badge = it.badge != null ? String(it.badge) : null;
      const dim = Boolean(it.dim ?? (rawItems.length === 1 ? rawSpec.dim : false));
      const wantScroll = (it.scroll_into_view ?? it.scrollIntoView ?? rawSpec.scroll_into_view ?? rawSpec.scrollIntoView) !== false && !didScrollAny;

      if (act === "freehand" || act === "path") {
        const ptSpec = normalizePoints(it.points, it.normalized ?? rawSpec.normalized);
        if (!ptSpec) {
          warnings.push(\`Item \${id}: freehand/path requires points[] with at least 2 finite coordinates\`);
          continue;
        }
        ctrl.tour = null;
        ctrl.tourActiveItems = [];
        ctrl.items.set(id, {
          id,
          action: "freehand",
          pointsSpec: ptSpec,
          closed: Boolean(it.closed),
          strokeWidth: Number(it.stroke_width ?? it.strokeWidth ?? 3),
          color,
          label,
          detail,
          badge,
          dim: false,
        });
        addedIds.push(id);
        continue;
      }

      if (act === "arrow") {
        const toInput = it.to !== undefined ? it.to : it;
        const toRes = resolveAnchor(toInput, { scrollIntoView: wantScroll, smoothScroll: false });
        if (!toRes.ok) {
          warnings.push(\`Item \${id} (arrow to): \${toRes.error}\`);
          continue;
        }
        if (toRes.kind === "element") didScrollAny = true;
        let fromRes = null;
        if (it.from !== undefined && it.from !== null) {
          const fr = resolveAnchor(it.from, { scrollIntoView: false });
          if (fr.ok) fromRes = fr;
          else warnings.push(\`Item \${id} (arrow from): \${fr.error}; using auto entry vector\`);
        }
        const rawCurv = it.curvature ?? rawSpec.curvature;
        ctrl.tour = null;
        ctrl.tourActiveItems = [];
        ctrl.items.set(id, {
          id,
          action: "arrow",
          fromAnchor: fromRes,
          toAnchor: toRes,
          curvature: rawCurv != null ? Number(rawCurv) : 0.26,
          hasExplicitCurvature: rawCurv != null,
          color,
          label,
          detail,
          badge,
          dim: false,
        });
        addedIds.push(id);
        continue;
      }

      if (["spotlight", "box", "circle", "underline", "callout", "pin"].includes(act)) {
        const tRes = resolveAnchor(it, { scrollIntoView: wantScroll, smoothScroll: false });
        if (!tRes.ok) {
          warnings.push(\`Item \${id} (\${act}): \${tRes.error}\`);
          continue;
        }
        if (tRes.kind === "element") didScrollAny = true;
        ctrl.tour = null;
        ctrl.tourActiveItems = [];
        ctrl.items.set(id, {
          id,
          action: act === "pin" ? "callout" : act,
          targetAnchor: tRes,
          color,
          label,
          detail,
          badge,
          dim: act === "spotlight" ? dim : false,
        });
        addedIds.push(id);
        continue;
      }

      warnings.push(\`Item \${id}: unsupported annotation action "\${act}"\`);
    }

    if (addedIds.length === 0 && ctrl.getCount() === 0) {
      ctrl.destroy({ silent: true });
      return {
        ok: false,
        error: warnings[0] || "No valid annotations could be rendered",
        count: 0,
        ids: [],
        activeTour: null,
        warnings,
      };
    }

    ctrl.render(false);
    const ttl = rawSpec.ttl_ms ?? rawSpec.ttlMs;
    if (ttl && addedIds.length > 0) {
      ctrl.scheduleTtl(addedIds, ttl);
    }
    emitChangedCount(ctrl.getCount());

    return {
      ok: true,
      count: ctrl.getCount(),
      ids: ctrl.getIds(),
      activeTour: ctrl.getActiveTourSummary(),
      warnings,
    };
  })()`;
}

/**
 * Clear one annotation by `id` or remove all active on-page annotations cleanly (cross-world safe).
 */
export function buildClearAnnotationsExpr(opts = {}) {
  const payload = JSON.stringify({ id: opts?.id != null ? String(opts.id) : null });
  return `(() => {
    const { id } = ${payload};
    const HOST_ID = "__ag-annotation-host";
    const CMD_EVENT = "__ag_annotation_cmd__";
    const CMD_ATTR = "data-ag-ann-cmd";
    const rootDoc = document.documentElement;
    const broadcast = (cmd) => {
      try {
        rootDoc?.setAttribute?.(CMD_ATTR, JSON.stringify(cmd));
        if (typeof Event === "function" && typeof document.dispatchEvent === "function") {
          document.dispatchEvent(new Event(CMD_EVENT));
        }
      } catch {}
    };
    const notifyZero = () => {
      try {
        if (typeof CustomEvent === "function" && typeof document.dispatchEvent === "function") {
          document.dispatchEvent(new CustomEvent("ag-annotations-changed", { detail: { count: 0 } }));
        }
      } catch {}
      try {
        if (typeof chrome !== "undefined" && chrome?.runtime && typeof chrome.runtime.sendMessage === "function") {
          const p = chrome.runtime.sendMessage({ type: "page:annotationsChanged", count: 0 });
          if (p && typeof p.catch === "function") p.catch(() => {});
        }
      } catch {}
    };

    const ctrl = window.__agAnnotationCtrl;
    if (id) {
      if (ctrl && !ctrl.destroyed && typeof ctrl.removeById === "function") {
        ctrl.removeById(id, { notify: true });
        const alive = window.__agAnnotationCtrl && !window.__agAnnotationCtrl.destroyed;
        return {
          ok: true,
          clearedId: id,
          count: alive ? window.__agAnnotationCtrl.getCount() : 0,
          ids: alive ? window.__agAnnotationCtrl.getIds() : [],
          activeTour: alive ? window.__agAnnotationCtrl.getActiveTourSummary() : null,
        };
      }
      if (document.getElementById(HOST_ID)) {
        broadcast({ op: "remove", id });
      }
      const afterHost = document.getElementById(HOST_ID);
      const sr = afterHost && afterHost.isConnected ? afterHost.shadowRoot : null;
      const nodes = sr ? Array.from(sr.querySelectorAll?.("[data-ann-id]") || []) : [];
      const remIds = Array.from(new Set(nodes.map((n) => n.getAttribute?.("data-ann-id")).filter(Boolean)));
      return { ok: true, clearedId: id, count: remIds.length, ids: remIds, activeTour: null };
    }

    broadcast({ op: "clear_all" });
    if (ctrl && typeof ctrl.destroy === "function") {
      ctrl.destroy({ silent: false });
    }
    const host = document.getElementById(HOST_ID);
    if (host) {
      try { host.remove(); } catch {}
      notifyZero();
    }
    return { ok: true, clearedAll: true, count: 0, ids: [], activeTour: null };
  })()`;
}

/**
 * Temporarily hide or restore #__ag-annotation-host during default agent screenshots.
 * When `hidden` is false, snaps SVG animations to settled state if requested.
 */
export function buildSetAnnotationsTemporarilyHiddenExpr(hidden) {
  return `(() => {
    const hide = ${Boolean(hidden)};
    const host = document.getElementById("__ag-annotation-host");
    if (!host) return { ok: true, wasPresent: false };
    host.style.display = hide ? "none" : "";
    return { ok: true, wasPresent: true };
  })()`;
}

/**
 * Inspect active on-page annotation overlay state (count, IDs, tour progress).
 */
export function buildGetAnnotationStateExpr() {
  return `(() => {
    const host = document.getElementById("__ag-annotation-host");
    const ctrl = window.__agAnnotationCtrl;
    if (!host || !host.isConnected) {
      return { present: false, count: 0, ids: [], activeTour: null };
    }
    if (ctrl && !ctrl.destroyed && ctrl.host === host) {
      return {
        present: true,
        count: ctrl.getCount(),
        ids: ctrl.getIds(),
        activeTour: ctrl.getActiveTourSummary(),
      };
    }
    const sr = host.shadowRoot;
    const groups = sr ? Array.from(sr.querySelectorAll?.("[data-ann-id]") || []) : [];
    const ids = Array.from(new Set(groups.map((g) => g.getAttribute?.("data-ann-id")).filter(Boolean)));
    return { present: true, count: ids.length, ids, activeTour: null };
  })()`;
}
