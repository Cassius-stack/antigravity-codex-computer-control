// Antigravity Liquid UI Engine — Chrome MV3 CSP-Compliant Interactive Widgets
// Zero eval, zero new Function, zero untrusted .innerHTML; pure DOM + SVG builder.

(function (root) {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";
  const MAX_FORMULA_LEN = 500;
  const MAX_PARSER_DEPTH = 64;
  const MAX_TAB_DEPTH = 3;

  const FORBIDDEN_IDENTS = new Set([
    "__proto__",
    "constructor",
    "prototype",
    "window",
    "globalThis",
    "self",
    "global",
    "document",
    "eval",
    "Function",
    "process",
    "require",
  ]);

  const MATH_CONSTANTS = Object.assign(Object.create(null), {
    pi: Math.PI,
    PI: Math.PI,
    e: Math.E,
  });

  const MATH_FUNCTIONS = Object.assign(Object.create(null), {
    sqrt: { min: 1, max: 1, fn: (a) => Math.sqrt(a) },
    abs: { min: 1, max: 1, fn: (a) => Math.abs(a) },
    min: { min: 1, max: 64, fn: (...args) => Math.min(...args) },
    max: { min: 1, max: 64, fn: (...args) => Math.max(...args) },
    round: {
      min: 1,
      max: 2,
      fn: (a, d) => {
        if (d === undefined) return Math.round(a);
        const factor = Math.pow(10, Math.trunc(d));
        return Number.isFinite(factor) && factor !== 0 ? Math.round(a * factor) / factor : Math.round(a);
      },
    },
    floor: { min: 1, max: 1, fn: (a) => Math.floor(a) },
    ceil: { min: 1, max: 1, fn: (a) => Math.ceil(a) },
    pow: { min: 2, max: 2, fn: (a, b) => Math.pow(a, b) },
    log: {
      min: 1,
      max: 2,
      fn: (a, base) => (base === undefined ? Math.log10(a) : Math.log(a) / Math.log(base)),
    },
    ln: { min: 1, max: 1, fn: (a) => Math.log(a) },
    log2: { min: 1, max: 1, fn: (a) => Math.log2(a) },
    exp: { min: 1, max: 1, fn: (a) => Math.exp(a) },
    sin: { min: 1, max: 1, fn: (a) => Math.sin(a) },
    cos: { min: 1, max: 1, fn: (a) => Math.cos(a) },
    tan: { min: 1, max: 1, fn: (a) => Math.tan(a) },
    clamp: {
      min: 3,
      max: 3,
      fn: (v, lo, hi) => Math.min(Math.max(v, Math.min(lo, hi)), Math.max(lo, hi)),
    },
  });

  function hasOwn(obj, key) {
    return Boolean(obj) && Object.prototype.hasOwnProperty.call(obj, key);
  }

  function tokenizeFormula(source) {
    const tokens = [];
    let i = 0;
    const len = source.length;

    while (i < len) {
      const ch = source[i];
      if (/\s/.test(ch)) {
        i++;
        continue;
      }

      if ((ch >= "0" && ch <= "9") || (ch === "." && i + 1 < len && source[i + 1] >= "0" && source[i + 1] <= "9")) {
        let end = i;
        let sawDot = false;
        while (end < len) {
          const c = source[end];
          if (c >= "0" && c <= "9") {
            end++;
          } else if (c === "." && !sawDot) {
            sawDot = true;
            end++;
          } else {
            break;
          }
        }
        if (end < len && source[end] === ".") {
          throw new Error("Malformed number literal");
        }
        if (end < len && (source[end] === "e" || source[end] === "E")) {
          const sciMatch = /^[eE][+-]?\d+/.exec(source.slice(end));
          if (sciMatch) {
            end += sciMatch[0].length;
          }
        }
        const rawNum = source.slice(i, end);
        const val = Number(rawNum);
        if (!Number.isFinite(val)) {
          throw new Error(`Invalid numeric literal: ${rawNum}`);
        }
        tokens.push({ type: "number", value: val });
        i = end;
        continue;
      }

      if ((ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_") {
        let end = i + 1;
        while (end < len && /[a-zA-Z0-9_]/.test(source[end])) {
          end++;
        }
        const ident = source.slice(i, end);
        if (ident.startsWith("__") || FORBIDDEN_IDENTS.has(ident)) {
          throw new Error(`Disallowed identifier: ${ident}`);
        }
        tokens.push({ type: "ident", value: ident });
        i = end;
        continue;
      }

      if ("+-*/^%(),".includes(ch)) {
        tokens.push({ type: "op", value: ch });
        i++;
        continue;
      }

      throw new Error(`Unexpected character in formula: ${ch}`);
    }

    return tokens;
  }

  /**
   * Pure recursive-descent mathematical formula evaluator.
   * CSP-safe: no eval, no new Function, strict character and identifier allowlists.
   */
  function safeEvaluateFormula(expr, vars = {}) {
    if (typeof expr !== "string") {
      throw new Error("Formula must be a string");
    }
    const trimmed = expr.trim();
    if (!trimmed) {
      throw new Error("Formula cannot be empty");
    }
    if (trimmed.length > MAX_FORMULA_LEN) {
      throw new Error("Formula exceeds maximum allowed length");
    }
    if (!/^[0-9a-zA-Z_.,+\-*/^%()\s]+$/.test(trimmed)) {
      throw new Error("Formula contains disallowed characters");
    }

    const tokens = tokenizeFormula(trimmed);
    if (tokens.length === 0) {
      throw new Error("Formula produced no tokens");
    }

    let pos = 0;
    let depth = 0;

    function enter() {
      depth++;
      if (depth > MAX_PARSER_DEPTH) {
        throw new Error("Maximum expression depth exceeded");
      }
    }

    function leave() {
      depth--;
    }

    function peek() {
      return tokens[pos] || null;
    }

    function consume() {
      const tok = tokens[pos];
      pos++;
      return tok;
    }

    function parseExpr() {
      enter();
      try {
        let left = parseTerm();
        while (peek() && peek().type === "op" && (peek().value === "+" || peek().value === "-")) {
          const op = consume().value;
          const right = parseTerm();
          left = op === "+" ? left + right : left - right;
        }
        return left;
      } finally {
        leave();
      }
    }

    function parseTerm() {
      enter();
      try {
        let left = parseUnary();
        while (
          peek() &&
          peek().type === "op" &&
          (peek().value === "*" || peek().value === "/" || peek().value === "%")
        ) {
          const op = consume().value;
          const right = parseUnary();
          if (op === "*") {
            left = left * right;
          } else if (op === "/") {
            left = right === 0 ? NaN : left / right;
          } else {
            left = right === 0 ? NaN : left % right;
          }
        }
        return left;
      } finally {
        leave();
      }
    }

    function parseUnary() {
      enter();
      try {
        if (peek() && peek().type === "op" && (peek().value === "+" || peek().value === "-")) {
          const op = consume().value;
          const val = parseUnary();
          return op === "-" ? -val : val;
        }
        return parsePower();
      } finally {
        leave();
      }
    }

    function parsePower() {
      enter();
      try {
        const base = parsePrimary();
        if (peek() && peek().type === "op" && peek().value === "^") {
          consume();
          const exponent = parseUnary();
          return Math.pow(base, exponent);
        }
        return base;
      } finally {
        leave();
      }
    }

    function parsePrimary() {
      enter();
      try {
        const tok = peek();
        if (!tok) {
          throw new Error("Unexpected end of formula");
        }

        if (tok.type === "number") {
          consume();
          return tok.value;
        }

        if (tok.type === "op" && tok.value === "(") {
          consume();
          const val = parseExpr();
          const close = peek();
          if (!close || close.type !== "op" || close.value !== ")") {
            throw new Error("Expected closing parenthesis");
          }
          consume();
          return val;
        }

        if (tok.type === "ident") {
          consume();
          const name = tok.value;
          const next = peek();

          if (next && next.type === "op" && next.value === "(") {
            const spec = hasOwn(MATH_FUNCTIONS, name) ? MATH_FUNCTIONS[name] : null;
            if (!spec) {
              throw new Error(`Unknown function: ${name}`);
            }
            consume(); // consume "("
            const args = [];
            if (peek() && !(peek().type === "op" && peek().value === ")")) {
              while (true) {
                args.push(parseExpr());
                const sep = peek();
                if (sep && sep.type === "op" && sep.value === ",") {
                  consume();
                  continue;
                }
                break;
              }
            }
            const close = peek();
            if (!close || close.type !== "op" || close.value !== ")") {
              throw new Error(`Expected ')' after arguments to ${name}`);
            }
            consume();
            if (args.length < spec.min || args.length > spec.max) {
              throw new Error(`Function ${name} expects ${spec.min}..${spec.max} arguments`);
            }
            return spec.fn(...args);
          }

          if (vars && typeof vars === "object" && hasOwn(vars, name)) {
            const rawVar = vars[name];
            if (typeof rawVar === "number") {
              return Number.isFinite(rawVar) ? rawVar : NaN;
            }
            if (typeof rawVar === "string" && rawVar.trim() !== "") {
              const parsed = Number(rawVar);
              return Number.isFinite(parsed) ? parsed : NaN;
            }
            return NaN;
          }

          if (hasOwn(MATH_CONSTANTS, name)) {
            return MATH_CONSTANTS[name];
          }

          throw new Error(`Unknown variable: ${name}`);
        }

        throw new Error(`Unexpected token: ${tok.value}`);
      } finally {
        leave();
      }
    }

    const result = parseExpr();
    if (pos < tokens.length) {
      throw new Error(`Unexpected trailing token: ${tokens[pos].value}`);
    }
    return Number.isFinite(result) ? result : NaN;
  }

  // ==========================================================================
  // Pure DOM & SVG Builders (Zero innerHTML / outerHTML / insertAdjacentHTML)
  // ==========================================================================

  function el(tag, props, ...children) {
    const node = document.createElement(tag);
    if (props) {
      if (typeof props === "string") {
        node.className = props;
      } else {
        for (const [key, val] of Object.entries(props)) {
          if (val === undefined || val === null || val === false) continue;
          if (key === "className") {
            node.className = String(val);
          } else if (key === "text") {
            node.textContent = String(val);
          } else if (key === "dataset" && typeof val === "object") {
            for (const [dk, dv] of Object.entries(val)) {
              if (dv !== undefined && dv !== null) node.dataset[dk] = String(dv);
            }
          } else if (key === "style" && typeof val === "object") {
            for (const [sk, sv] of Object.entries(val)) {
              if (sk.startsWith("--") && typeof node.style?.setProperty === "function") {
                node.style.setProperty(sk, String(sv));
              } else if (node.style) {
                node.style[sk] = String(sv);
              }
            }
          } else if (key.startsWith("on") && typeof val === "function") {
            node.addEventListener(key.slice(2).toLowerCase(), val);
          } else if (key === "disabled" || key === "checked" || key === "readOnly") {
            node[key] = Boolean(val);
          } else {
            node.setAttribute(key, val === true ? "" : String(val));
          }
        }
      }
    }
    appendChildren(node, children);
    return node;
  }

  function svgEl(tag, attrs, ...children) {
    const node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v !== undefined && v !== null) {
          node.setAttribute(k, String(v));
        }
      }
    }
    appendChildren(node, children);
    return node;
  }

  function appendChildren(parent, children) {
    for (const child of children) {
      if (child === undefined || child === null || child === false) continue;
      if (Array.isArray(child)) {
        appendChildren(parent, child);
      } else if (typeof child === "string" || typeof child === "number") {
        parent.appendChild(document.createTextNode(String(child)));
      } else {
        parent.appendChild(child);
      }
    }
  }

  function clearNode(node) {
    while (node.firstChild) {
      node.removeChild(node.firstChild);
    }
  }

  function iconSvg(name, size = 14) {
    const svg = svgEl("svg", {
      viewBox: "0 0 24 24",
      width: size,
      height: size,
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.65",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    });

    const addPath = (d) => svg.appendChild(svgEl("path", { d }));

    if (name === "spark") {
      addPath("M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6L4.5 10.5l5.6-1.9Z");
    } else if (name === "reset" || name === "refresh") {
      addPath("M3.5 12a8.5 8.5 0 1 0 2.5-6L3.5 8.5");
      addPath("M3.5 4v4.5H8");
    } else if (name === "check") {
      addPath("M5 12.5l4.2 4.2L19 7");
    } else if (name === "x") {
      addPath("M7 7l10 10M17 7L7 17");
    } else if (name === "chevronDown") {
      addPath("M6 9l6 6 6-6");
    } else if (name === "chevronUp") {
      addPath("M6 15l6-6 6 6");
    } else if (name === "chevronLeft") {
      addPath("M15 6l-6 6 6 6");
    } else if (name === "chevronRight") {
      addPath("M9 6l6 6-6 6");
    } else if (name === "shuffle") {
      addPath("M16 4h4v4M4 20L20 4M20 16v4h-4M15 15l5 5M4 4l5 5");
    } else if (name === "lightbulb") {
      addPath("M9.5 18h5M10.5 21h3M12 3a6 6 0 0 0-3.8 10.6c.7.6 1.3 1.5 1.3 2.4h5c0-.9.6-1.8 1.3-2.4A6 6 0 0 0 12 3Z");
    } else if (name === "arrowUp") {
      addPath("M7 17L17 7M9 7h8v8");
    } else if (name === "arrowDown") {
      addPath("M7 7l10 10M17 9v8H9");
    } else if (name === "arrowUpRight") {
      addPath("M7 17L17 7M8 7h9v9");
    } else if (name === "minus") {
      addPath("M6 12h12");
    } else if (name === "plus") {
      addPath("M12 6v12M6 12h12");
    } else if (name === "info") {
      svg.appendChild(svgEl("circle", { cx: "12", cy: "12", r: "8.5" }));
      addPath("M12 11v5M12 8h.01");
    } else if (name === "sort") {
      addPath("M8 9l4-4 4 4M8 15l4 4 4-4");
    } else if (name === "copy") {
      svg.appendChild(svgEl("rect", { x: "9", y: "9", width: "11", height: "11", rx: "2" }));
      addPath("M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1");
    } else if (name === "target") {
      svg.appendChild(svgEl("circle", { cx: "12", cy: "12", r: "6.5" }));
      addPath("M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21");
      svg.appendChild(svgEl("circle", { cx: "12", cy: "12", r: "1.6", fill: "currentColor", stroke: "none" }));
    }

    return svg;
  }

  // OpenAI-inspired circular tactile checkbox (inline SVG, zero CSS borders)
  function checkboxIconSvg(checked) {
    const svg = svgEl("svg", {
      viewBox: "0 0 18 18",
      width: "18",
      height: "18",
      "aria-hidden": "true",
    });
    if (checked) {
      svg.appendChild(
        svgEl("circle", {
          cx: "9",
          cy: "9",
          r: "8",
          fill: "currentColor",
          stroke: "none",
        }),
      );
      svg.appendChild(
        svgEl("path", {
          d: "M5.5 9.2L7.85 11.55L12.6 6.65",
          fill: "none",
          stroke: "var(--primary-fg)",
          "stroke-width": "1.75",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        }),
      );
    } else {
      svg.appendChild(
        svgEl("circle", {
          cx: "9",
          cy: "9",
          r: "7.25",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "1.35",
        }),
      );
    }
    return svg;
  }

  function radioIconSvg(selected) {
    const svg = svgEl("svg", {
      viewBox: "0 0 18 18",
      width: "18",
      height: "18",
      "aria-hidden": "true",
    });
    svg.appendChild(
      svgEl("circle", {
        cx: "9",
        cy: "9",
        r: "7.25",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": selected ? "1.6" : "1.35",
      }),
    );
    if (selected) {
      svg.appendChild(
        svgEl("circle", {
          cx: "9",
          cy: "9",
          r: "4.1",
          fill: "currentColor",
          stroke: "none",
        }),
      );
    }
    return svg;
  }

  function isReducedMotion() {
    try {
      return Boolean(typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
    } catch {
      return false;
    }
  }

  const activeSprings = new WeakMap();
  function animateScalar(ownerKey, fromVal, toVal, durationMs, onStep) {
    const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : null;
    const caf = typeof cancelAnimationFrame === "function" ? cancelAnimationFrame : null;
    if (
      !raf ||
      !Number.isFinite(fromVal) ||
      !Number.isFinite(toVal) ||
      Math.abs(toVal - fromVal) < 1e-6 ||
      durationMs <= 0 ||
      isReducedMotion()
    ) {
      onStep(toVal, true);
      return;
    }
    const prevId = activeSprings.get(ownerKey);
    if (prevId && caf) caf(prevId);
    const startTs = typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
    const step = (ts) => {
      const now = typeof ts === "number" ? ts : Date.now();
      const t = Math.min(1, Math.max(0, (now - startTs) / durationMs));
      const eased = 1 - Math.pow(1 - t, 3);
      onStep(fromVal + (toVal - fromVal) * eased, t >= 1);
      if (t < 1) {
        activeSprings.set(ownerKey, raf(step));
      } else {
        activeSprings.delete(ownerKey);
      }
    };
    activeSprings.set(ownerKey, raf(step));
  }

  function attachSlidingPill(trackEl, getButtons, getActiveIdx) {
    const indicator = el("div", { className: "lui-seg-indicator", "aria-hidden": "true" });
    trackEl.appendChild(indicator);
    let initialized = false;
    const sync = (instant = false) => {
      const btns = getButtons();
      const idx = getActiveIdx();
      const activeBtn = btns && idx >= 0 && idx < btns.length ? btns[idx] : null;
      if (!activeBtn) {
        indicator.style.opacity = "0";
        return;
      }
      const left = typeof activeBtn.offsetLeft === "number" ? activeBtn.offsetLeft : 0;
      const width = typeof activeBtn.offsetWidth === "number" ? activeBtn.offsetWidth : 0;
      const top = typeof activeBtn.offsetTop === "number" ? activeBtn.offsetTop : 0;
      const height = typeof activeBtn.offsetHeight === "number" ? activeBtn.offsetHeight : 0;
      if (width <= 0 || height <= 0) {
        indicator.style.opacity = "0";
        return;
      }
      if (instant || !initialized) {
        indicator.style.transition = "none";
      } else {
        indicator.style.transition = "";
      }
      indicator.style.width = `${width}px`;
      indicator.style.height = `${height}px`;
      indicator.style.transform = `translate3d(${left}px, ${top}px, 0)`;
      indicator.style.opacity = "1";
      if (!initialized) {
        initialized = true;
        if (typeof requestAnimationFrame === "function") {
          requestAnimationFrame(() => {
            indicator.style.transition = "";
          });
        }
      }
    };
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => sync(true));
    }
    if (typeof ResizeObserver === "function") {
      try {
        const ro = new ResizeObserver(() => sync(true));
        ro.observe(trackEl);
      } catch {}
    }
    return { sync, indicator };
  }

  function sanitizeSvgPathD(rawD) {
    if (typeof rawD !== "string") return "";
    const trimmed = rawD.trim();
    if (!trimmed || trimmed.length > 4000) return "";
    if (!/^[MmLlHhVvCcSsQqTtAaZz0-9eE.,+\-\s]+$/.test(trimmed)) return "";
    return trimmed;
  }

  function interpolateTemplateText(tpl, scope) {
    if (typeof tpl !== "string" || !tpl) return "";
    return tpl.replace(/\{\{([^}]+)\}\}/g, (_m, exprRaw) => {
      const exprSpec = String(exprRaw || "").trim();
      if (!exprSpec) return "";
      const [expr, fmtRaw] = exprSpec.split("|").map((s) => s.trim());
      let val = NaN;
      try {
        val = safeEvaluateFormula(expr, scope);
      } catch {
        val = NaN;
      }
      if (!Number.isFinite(val)) return "—";
      if (fmtRaw && /^\d+$/.test(fmtRaw)) {
        return formatValue(val, { decimals: Number(fmtRaw) });
      }
      if (fmtRaw === "$") return formatValue(val, { format: "currency", decimals: 0 });
      if (fmtRaw === "%") return formatValue(val, { format: "percent", decimals: 1 });
      return formatValue(val, {});
    });
  }

  // ==========================================================================
  // Formatting & Normalization Helpers
  // ==========================================================================

  function normalizeZero(n) {
    return Math.abs(n) < 1e-12 ? 0 : n;
  }

  function sanitizeColor(color, fallbackIdx = 0) {
    if (typeof color === "string" && /^#[0-9a-fA-F]{3,8}$/.test(color.trim())) {
      return color.trim();
    }
    const idx = Math.abs(Math.trunc(fallbackIdx)) % 6;
    return `var(--lui-series-${idx})`;
  }

  function formatValue(rawNum, opts = {}) {
    if (typeof rawNum !== "number" || !Number.isFinite(rawNum)) {
      return "—";
    }
    const clean = normalizeZero(rawNum);
    const fmt = opts.format || "";
    const decimals = typeof opts.decimals === "number" && Number.isFinite(opts.decimals)
      ? Math.max(0, Math.min(8, Math.trunc(opts.decimals)))
      : null;

    let numStr;
    if (decimals !== null) {
      numStr = clean.toLocaleString("en-US", {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      });
    } else if (fmt === "currency") {
      numStr = clean.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
    } else {
      const abs = Math.abs(clean);
      const maxFrac = abs >= 100 ? 1 : abs >= 1 ? 2 : 3;
      numStr = clean.toLocaleString("en-US", {
        minimumFractionDigits: 0,
        maximumFractionDigits: maxFrac,
      });
    }

    let unit = typeof opts.unit === "string" ? opts.unit : "";
    let unitPos = opts.unitPosition === "prefix" || opts.unitPosition === "suffix" ? opts.unitPosition : "";

    if (!unit && fmt === "currency") {
      unit = "$";
      unitPos = "prefix";
    } else if (!unit && fmt === "percent") {
      unit = "%";
      unitPos = "suffix";
    }
    if (!unitPos) {
      unitPos = unit === "$" || unit === "€" || unit === "£" || unit === "¥" ? "prefix" : "suffix";
    }

    if (!unit) return numStr;
    if (unitPos === "prefix") {
      if (clean < 0 && numStr.startsWith("-")) {
        return `-${unit}${numStr.slice(1)}`;
      }
      return `${unit}${numStr}`;
    }
    return `${numStr}${unit}`;
  }

  function formatCompactTick(rawNum, unit = "", unitPosition = "") {
    if (typeof rawNum !== "number" || !Number.isFinite(rawNum)) return "";
    const clean = normalizeZero(rawNum);
    const abs = Math.abs(clean);
    let base;
    if (abs >= 1e9) {
      base = `${(clean / 1e9).toFixed(1).replace(/\.0$/, "")}B`;
    } else if (abs >= 1e6) {
      base = `${(clean / 1e6).toFixed(1).replace(/\.0$/, "")}M`;
    } else if (abs >= 1e4) {
      base = `${(clean / 1e3).toFixed(1).replace(/\.0$/, "")}k`;
    } else if (abs >= 100) {
      base = String(Math.round(clean));
    } else if (abs >= 1) {
      base = String(Number(clean.toFixed(1)));
    } else if (abs === 0) {
      base = "0";
    } else {
      base = String(Number(clean.toFixed(2)));
    }
    if (!unit) return base;
    const pos = unitPosition || (unit === "$" || unit === "€" || unit === "£" || unit === "¥" ? "prefix" : "suffix");
    return pos === "prefix" ? `${unit}${base}` : `${base}${unit}`;
  }

  function evalNumOrFormula(val, vars) {
    if (typeof val === "number" && Number.isFinite(val)) return val;
    if (typeof val === "string" && val.trim()) {
      try {
        return safeEvaluateFormula(val, vars);
      } catch {
        return NaN;
      }
    }
    return NaN;
  }

  function createCardShell(spec, opts = {}) {
    const nested = Boolean(opts._nested);
    const card = el("div", {
      className: `lui-card${nested ? " lui-card-nested" : ""}`,
      dataset: { luiType: String(spec?.type || "unknown").toLowerCase() },
    });

    const title = typeof spec?.title === "string" ? spec.title.trim() : "";
    const subtitle = typeof spec?.subtitle === "string" ? spec.subtitle.trim() : "";
    const headerActions = el("div", "lui-header-actions");

    if (title || subtitle || opts.hasHeaderActions) {
      const headerText = el("div", "lui-header-text");
      if (title) headerText.appendChild(el("h4", { className: "lui-title", text: title }));
      if (subtitle) headerText.appendChild(el("p", { className: "lui-subtitle", text: subtitle }));
      card.appendChild(el("div", "lui-header", headerText, headerActions));
    }

    const bodyMount = el("div", "lui-body");
    card.appendChild(bodyMount);

    const followUpPrompt = typeof spec?.followUpPrompt === "string" ? spec.followUpPrompt.trim() : "";
    if (followUpPrompt && typeof opts.onFollowUp === "function") {
      const label =
        typeof spec.followUpLabel === "string" && spec.followUpLabel.trim()
          ? spec.followUpLabel.trim()
          : "Explore further";
      const btn = el(
        "button",
        {
          type: "button",
          className: "lui-ghost-btn",
          onClick: () => opts.onFollowUp(followUpPrompt),
        },
        label,
        iconSvg("arrowUpRight", 12),
      );
      card.appendChild(el("div", "lui-footer", btn));
    }

    return { card, headerActions, bodyMount };
  }

  const ANNOTATE_ACTIONS = new Set([
    "spotlight",
    "arrow",
    "box",
    "circle",
    "underline",
    "freehand",
    "callout",
    "tour",
  ]);
  const ANNOTATE_COLORS = new Set(["emerald", "amber", "terracotta", "slate"]);

  function sanitizeAnnotationPoint(pt) {
    if (Array.isArray(pt) && pt.length >= 2) {
      const x = Number(pt[0]);
      const y = Number(pt[1]);
      if (Number.isFinite(x) && Number.isFinite(y)) return [x, y];
      return null;
    }
    if (pt && typeof pt === "object") {
      const x = Number(pt.x);
      const y = Number(pt.y);
      if (Number.isFinite(x) && Number.isFinite(y)) return { x, y };
    }
    return null;
  }

  function sanitizeAnnotationRegion(raw) {
    if (!raw || typeof raw !== "object") return null;
    const x = Number(raw.x);
    const y = Number(raw.y);
    const width = Number(raw.width ?? raw.w);
    const height = Number(raw.height ?? raw.h);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || !Number.isFinite(height)) {
      return null;
    }
    if (width <= 0 || height <= 0) return null;
    const out = { x, y, width, height };
    if (typeof raw.normalized === "boolean") out.normalized = raw.normalized;
    return out;
  }

  function normalizeSpotlightSpec(raw, fallbackLabel = "", fallbackDetail = "") {
    if (!raw) return null;
    if (typeof raw === "string") {
      const selector = raw.trim();
      if (!selector) return null;
      const out = {
        action: "spotlight",
        selector,
        color: "emerald",
        scroll_into_view: true,
        clear_existing: true,
      };
      if (fallbackLabel) out.label = String(fallbackLabel).trim().slice(0, 120);
      if (fallbackDetail) out.detail = String(fallbackDetail).trim().slice(0, 240);
      return out;
    }
    if (typeof raw !== "object" || Array.isArray(raw)) return null;

    const rawAction = typeof raw.action === "string" ? raw.action.trim().toLowerCase() : "";
    const rawStyle = typeof raw.style === "string" ? raw.style.trim().toLowerCase() : "";
    const action = ANNOTATE_ACTIONS.has(rawAction)
      ? rawAction
      : ANNOTATE_ACTIONS.has(rawStyle)
        ? rawStyle
        : "spotlight";

    const out = {
      action,
      scroll_into_view: raw.scroll_into_view !== false,
      clear_existing: raw.clear_existing !== false,
    };

    const rawColor = typeof raw.color === "string" ? raw.color.trim().toLowerCase() : "";
    out.color = ANNOTATE_COLORS.has(rawColor) ? rawColor : "emerald";

    let hasTarget = false;
    if (typeof raw.selector === "string" && raw.selector.trim()) {
      out.selector = raw.selector.trim();
      hasTarget = true;
    }
    if (typeof raw.text === "string" && raw.text.trim()) {
      out.text = raw.text.trim();
      hasTarget = true;
    }
    if (
      (typeof raw.element_index === "number" && Number.isFinite(raw.element_index)) ||
      (typeof raw.element_index === "string" && raw.element_index.trim())
    ) {
      out.element_index = raw.element_index;
      hasTarget = true;
    }
    const region = sanitizeAnnotationRegion(raw.region);
    if (region) {
      out.region = region;
      hasTarget = true;
    }
    if (Number.isFinite(Number(raw.x)) && Number.isFinite(Number(raw.y))) {
      out.x = Number(raw.x);
      out.y = Number(raw.y);
      hasTarget = true;
    }
    if (typeof raw.normalized === "boolean") out.normalized = raw.normalized;
    if (raw.from !== undefined && raw.from !== null) out.from = raw.from;
    if (raw.to !== undefined && raw.to !== null) {
      out.to = raw.to;
      hasTarget = true;
    }
    if (Number.isFinite(Number(raw.curvature))) {
      out.curvature = Math.max(-1, Math.min(1, Number(raw.curvature)));
    }
    if (Array.isArray(raw.points) && raw.points.length >= 2) {
      const pts = raw.points.map(sanitizeAnnotationPoint).filter(Boolean);
      if (pts.length >= 2) {
        out.points = pts;
        hasTarget = true;
      }
    }
    if (typeof raw.closed === "boolean") out.closed = raw.closed;
    if (Number.isFinite(Number(raw.stroke_width))) {
      out.stroke_width = Math.max(2, Math.min(8, Number(raw.stroke_width)));
    }
    if (Array.isArray(raw.steps) && raw.steps.length > 0) {
      out.steps = raw.steps;
      hasTarget = true;
    }
    if (Array.isArray(raw.items) && raw.items.length > 0) {
      out.items = raw.items;
      hasTarget = true;
    }

    if (!hasTarget) return null;

    const label = typeof raw.label === "string" && raw.label.trim() ? raw.label.trim() : String(fallbackLabel || "").trim();
    const detail = typeof raw.detail === "string" && raw.detail.trim() ? raw.detail.trim() : String(fallbackDetail || "").trim();
    if (label) out.label = label.slice(0, 120);
    if (detail) out.detail = detail.slice(0, 240);
    if (typeof raw.badge === "string" && raw.badge.trim()) {
      out.badge = raw.badge.trim().slice(0, 16);
    } else if (typeof raw.badge === "number" && Number.isFinite(raw.badge)) {
      out.badge = String(raw.badge).slice(0, 16);
    }
    if (typeof raw.id === "string" && raw.id.trim()) out.id = raw.id.trim().slice(0, 64);
    if (typeof raw.dim === "boolean") out.dim = raw.dim;
    if (Number.isFinite(Number(raw.ttl_ms)) && Number(raw.ttl_ms) >= 0) out.ttl_ms = Math.trunc(Number(raw.ttl_ms));
    return out;
  }

  function createShowOnPageButton(spotlightSpec, opts, { className = "lui-ghost-btn lui-show-on-page-btn", registerTimer = null } = {}) {
    let resetTimer = null;
    const iconSlot = el("span", "lui-show-on-page-icon", iconSvg("target", 12));
    const labelSpan = el("span", { text: "Show on page" });

    const btn = el(
      "button",
      {
        type: "button",
        className,
        title: "Highlight this on the active webpage",
        "aria-label": spotlightSpec.label ? `Show ${spotlightSpec.label} on page` : "Show on page",
        onClick: () => {
          if (typeof opts?.onAnnotatePage !== "function") return;
          if (resetTimer && typeof clearTimeout === "function") {
            clearTimeout(resetTimer);
            resetTimer = null;
          }
          Promise.resolve()
            .then(() => opts.onAnnotatePage(spotlightSpec))
            .catch((err) => ({ ok: false, error: err?.message || "Unavailable" }))
            .then((res) => {
              const failed = res && typeof res === "object" && res.ok === false;
              btn.classList.toggle("is-shown", !failed);
              btn.classList.toggle("is-error", Boolean(failed));
              clearNode(iconSlot);
              iconSlot.appendChild(iconSvg(failed ? "x" : "check", 12));
              labelSpan.textContent = failed ? (res.blockedBySitePolicy ? "Blocked" : "Unavailable") : "Shown";
              if (typeof setTimeout === "function") {
                resetTimer = setTimeout(() => {
                  resetTimer = null;
                  btn.classList.remove("is-shown", "is-error");
                  clearNode(iconSlot);
                  iconSlot.appendChild(iconSvg("target", 12));
                  labelSpan.textContent = "Show on page";
                }, 1600);
                if (typeof registerTimer === "function") registerTimer(resetTimer);
              }
            });
        },
      },
      iconSlot,
      labelSpan,
    );
    return btn;
  }

  // ==========================================================================
  // 1. Simulator / Calculator Widget
  // ==========================================================================

  function renderSimulator(spec, opts) {
    const inputs = Array.isArray(spec.inputs) ? spec.inputs : [];
    const outputs = Array.isArray(spec.outputs) ? spec.outputs : [];
    const rawPresets = Array.isArray(spec.presets) ? spec.presets : [];
    const plot = spec.plot && typeof spec.plot === "object" ? spec.plot : null;
    const breakdown = spec.breakdown && typeof spec.breakdown === "object" ? spec.breakdown : null;
    const rawItems = Array.isArray(spec.items) ? spec.items : Array.isArray(spec.quantities) ? spec.quantities : [];
    const sceneSpec = spec.scene && typeof spec.scene === "object" ? spec.scene : null;
    const solveForSpec =
      spec.solveFor && typeof spec.solveFor === "object" && spec.solveFor.formulas && typeof spec.solveFor.formulas === "object"
        ? spec.solveFor
        : null;
    let solvedVarId =
      solveForSpec && typeof solveForSpec.default === "string" && solveForSpec.formulas[solveForSpec.default]
        ? solveForSpec.default
        : solveForSpec
          ? Object.keys(solveForSpec.formulas)[0] || null
          : null;

    const { card, headerActions, bodyMount } = createCardShell(spec, {
      ...opts,
      hasHeaderActions: inputs.length > 0,
    });

    const initialValues = Object.create(null);
    const currentValues = Object.create(null);
    const inputById = new Map();
    const normalizedInputs = inputs.map((inp, idx) => {
      const id = typeof inp?.id === "string" && inp.id.trim() ? inp.id.trim() : `v${idx}`;
      const min = Number.isFinite(Number(inp?.min)) ? Number(inp.min) : 0;
      const max = Number.isFinite(Number(inp?.max)) ? Number(inp.max) : Math.max(min + 100, 100);
      const safeMax = max > min ? max : min + 1;
      const step = Number(inp?.step) > 0 ? Number(inp.step) : (safeMax - min) / 100;
      const rawVal = Number.isFinite(Number(inp?.value)) ? Number(inp.value) : min;
      const val = Math.min(safeMax, Math.max(min, rawVal));
      initialValues[id] = val;
      currentValues[id] = val;
      const normalized = {
        id,
        label: String(inp?.label || id),
        description: typeof inp?.description === "string" ? inp.description.trim() : "",
        accentColor: `var(--lui-series-${idx % 6})`,
        min,
        max: safeMax,
        step,
        value: val,
        unit: typeof inp?.unit === "string" ? inp.unit : "",
        unitLabel: typeof inp?.unitLabel === "string" ? inp.unitLabel.trim() : "",
        unitPosition: inp?.unitPosition || "",
        format: inp?.format || "",
        decimals: typeof inp?.decimals === "number" ? inp.decimals : null,
        control: String(inp?.control || "").trim().toLowerCase() === "stepper" ? "stepper" : "slider",
        ticks: inp?.ticks === true || (inp?.ticks !== false && Boolean(breakdown)),
      };
      inputById.set(id, normalized);
      return normalized;
    });

    const resetBtn = el(
      "button",
      {
        type: "button",
        className: "lui-ghost-btn",
        disabled: true,
        title: "Reset parameters",
        "aria-label": "Reset parameters",
      },
      iconSvg("reset", 12),
      "Reset",
    );
    if (normalizedInputs.length > 0) {
      headerActions.appendChild(resetBtn);
    }

    // Synesthetic cross-highlighting state between formula chips & slider rows
    let highlightedVarId = null;
    const formulaChipElsById = new Map();
    const liveFormulaValElsById = new Map();
    const sliderRowElsById = new Map();
    const rangeInputById = new Map();
    let formulaCaptionEl = null;

    function setHighlightedVar(varId) {
      const next = varId && inputById.has(varId) ? varId : null;
      if (highlightedVarId === next) return;
      highlightedVarId = next;
      for (const [id, chips] of formulaChipElsById.entries()) {
        for (const c of chips) c.classList.toggle("is-linked-active", id === highlightedVarId);
      }
      for (const [id, row] of sliderRowElsById.entries()) {
        row.classList.toggle("is-linked-active", id === highlightedVarId);
      }
      if (formulaCaptionEl) {
        const activeInp = highlightedVarId ? inputById.get(highlightedVarId) : null;
        if (activeInp && activeInp.description) {
          formulaCaptionEl.textContent = `${activeInp.label} — ${activeInp.description}`;
          formulaCaptionEl.classList.remove("lui-hidden");
        } else {
          formulaCaptionEl.textContent = "";
          formulaCaptionEl.classList.add("lui-hidden");
        }
      }
    }

    const formulaVarIds = new Set();
    const rawFormulaDisplay = typeof spec.formulaDisplay === "string" ? spec.formulaDisplay.trim() : "";
    if (rawFormulaDisplay) {
      const symbolicRow = el("div", "lui-formula-symbolic");
      const liveRow = el("div", "lui-formula-live");
      const parts = rawFormulaDisplay.split(/([a-zA-Z_][a-zA-Z0-9_]*)/g);

      const appendPrettyMathText = (targetEl, str, isMathDisplay) => {
        if (!str) return;
        const clean = isMathDisplay
          ? str.replace(/\s*\*\s*/g, " · ").replace(/\s-\s/g, " − ")
          : str;
        const supRe = /\^([0-9a-zA-Z]+)/g;
        let last = 0;
        let m;
        while ((m = supRe.exec(clean)) !== null) {
          if (m.index > last) {
            targetEl.appendChild(document.createTextNode(clean.slice(last, m.index)));
          }
          targetEl.appendChild(el("sup", { className: "lui-math-sup", text: m[1] }));
          last = m.index + m[0].length;
        }
        if (last < clean.length) {
          targetEl.appendChild(document.createTextNode(clean.slice(last)));
        }
      };

      const isMathDisp = Boolean(sceneSpec);
      for (const part of parts) {
        if (!part) continue;
        const matchedInp = inputById.get(part);
        if (matchedInp) {
          formulaVarIds.add(matchedInp.id);
          const chipBtn = el("button", {
            type: "button",
            className: "lui-var-chip",
            text: part,
            title: matchedInp.description ? `${matchedInp.label}: ${matchedInp.description}` : matchedInp.label,
            dataset: { varId: matchedInp.id },
            style: { "--lui-var-accent": matchedInp.accentColor },
            onMouseenter: () => setHighlightedVar(matchedInp.id),
            onMouseleave: () => setHighlightedVar(null),
            onFocus: () => setHighlightedVar(matchedInp.id),
            onBlur: () => setHighlightedVar(null),
            onClick: () => {
              setHighlightedVar(matchedInp.id);
              rangeInputById.get(matchedInp.id)?.focus?.();
            },
          });
          if (!formulaChipElsById.has(matchedInp.id)) formulaChipElsById.set(matchedInp.id, []);
          formulaChipElsById.get(matchedInp.id).push(chipBtn);
          symbolicRow.appendChild(chipBtn);

          const liveSpan = el("span", {
            className: "lui-var-live-val",
            text: formatValue(currentValues[matchedInp.id], matchedInp),
            dataset: { varId: matchedInp.id },
            style: { "--lui-var-accent": matchedInp.accentColor },
          });
          if (!liveFormulaValElsById.has(matchedInp.id)) liveFormulaValElsById.set(matchedInp.id, []);
          liveFormulaValElsById.get(matchedInp.id).push(liveSpan);
          liveRow.appendChild(liveSpan);
        } else {
          appendPrettyMathText(symbolicRow, part, isMathDisp);
          appendPrettyMathText(liveRow, part, isMathDisp);
        }
      }

      const formulaBox = el("div", `lui-formula-strip${sceneSpec ? " is-math-display" : ""}`, symbolicRow);
      if (formulaVarIds.size > 0) {
        formulaBox.appendChild(liveRow);
        formulaCaptionEl = el("div", "lui-formula-caption lui-hidden");
        formulaBox.appendChild(formulaCaptionEl);
      }
      bodyMount.appendChild(formulaBox);
    }

    // OpenAI-style Live Parametric SVG Scene (Pythagorean Theorem, Optics, Ideal Gas Piston, Vectors)
    let sceneRefs = null;
    if (sceneSpec && Array.isArray(sceneSpec.elements) && sceneSpec.elements.length > 0) {
      let sVbW = 340;
      let sVbH = 210;
      if (Array.isArray(sceneSpec.viewBox) && sceneSpec.viewBox.length >= 2) {
        sVbW = safeFinite(sceneSpec.viewBox[0], 340, 140, 800);
        sVbH = safeFinite(sceneSpec.viewBox[1], 210, 100, 560);
      }
      const captionEl =
        typeof sceneSpec.caption === "string" || typeof sceneSpec.captionTemplate === "string"
          ? el("div", "lui-sim-scene-caption")
          : null;
      const subCaptionEl =
        typeof sceneSpec.subcaptionTemplate === "string" ? el("div", "lui-sim-scene-subcaption") : null;
      const sceneSvg = svgEl("svg", {
        class: "lui-sim-scene-svg",
        viewBox: `0 0 ${sVbW} ${sVbH}`,
        role: "img",
        "aria-label": typeof spec.title === "string" && spec.title.trim() ? spec.title.trim() : "Interactive model",
      });
      const sceneWrap = el("div", "lui-sim-scene-wrap", captionEl, subCaptionEl, sceneSvg);
      bodyMount.appendChild(sceneWrap);
      sceneRefs = {
        svg: sceneSvg,
        wrap: sceneWrap,
        captionEl,
        subCaptionEl,
        vbW: sVbW,
        vbH: sVbH,
        markerId: `lui-sim-arr-${Math.random().toString(36).slice(2, 8)}`,
        particleStates: new Map(),
        particleRaf: null,
        lastScope: null,
      };
    }

    // OpenAI Roth IRA-style Proportional Hero Breakdown (Hero Emerald Total + Split Capsule Bar + Linked Totals)
    let breakdownRefs = null;
    if (breakdown && Array.isArray(breakdown.segments) && breakdown.segments.length > 0) {
      const heroValEl = el("div", { className: "lui-breakdown-hero-val", text: "—" });
      const heroLabelEl =
        typeof breakdown.heroLabel === "string" && breakdown.heroLabel.trim()
          ? el("div", { className: "lui-breakdown-hero-label", text: breakdown.heroLabel.trim() })
          : null;
      const barTrack = el("div", "lui-breakdown-bar");
      const legendGrid = el("div", "lui-breakdown-legend");
      const segRefs = breakdown.segments.slice(0, 5).map((seg, idx) => {
        const defaultPalette = ["#4D90CE", "#2E9E66", "#D97757", "#B5843D", "#7F6A93"];
        const color =
          typeof seg?.color === "string" && /^#[0-9a-fA-F]{3,8}$/.test(seg.color.trim())
            ? seg.color.trim()
            : seg?.color === "blue"
              ? "#4D90CE"
              : seg?.color === "emerald" || seg?.color === "green"
                ? "#2E9E66"
                : seg?.color === "terracotta"
                  ? "var(--lui-series-0)"
                  : defaultPalette[idx % defaultPalette.length];
        const barSeg = el("div", {
          className: "lui-breakdown-seg",
          style: { background: color, flexGrow: "1" },
        });
        barTrack.appendChild(barSeg);
        const valEl = el("div", { className: "lui-breakdown-item-val", text: "—" });
        const item = el(
          "div",
          { className: `lui-breakdown-item${idx === breakdown.segments.length - 1 && breakdown.segments.length === 2 ? " is-end" : ""}` },
          el(
            "div",
            "lui-breakdown-item-head",
            el("span", { className: "lui-breakdown-swatch", style: { background: color } }),
            el("span", { className: "lui-breakdown-item-label", text: String(seg?.label || `Part ${idx + 1}`) }),
          ),
          valEl,
        );
        legendGrid.appendChild(item);
        return { spec: seg, barSeg, valEl, prevNum: null };
      });
      const bdWrap = el("div", "lui-breakdown", heroValEl, heroLabelEl, barTrack, legendGrid);
      bodyMount.appendChild(bdWrap);
      breakdownRefs = { heroValEl, heroLabelEl, segRefs, prevHero: null };
    }

    // Optional 1-click presets row (segmented capsule with sliding active pill when <= 4 presets)
    const normalizedPresets = rawPresets
      .map((p) => {
        if (!p || typeof p !== "object") return null;
        const label = typeof p.label === "string" ? p.label.trim() : "";
        const values = p.values && typeof p.values === "object" ? p.values : null;
        if (!label || !values) return null;
        return { label, values };
      })
      .filter(Boolean);

    const presetBtnRefs = [];
    let presetSlider = null;
    if (normalizedPresets.length > 0 && normalizedInputs.length > 0) {
      const useSegmented = normalizedPresets.length <= 4;
      const presetRow = el("div", `lui-preset-row${useSegmented ? " is-segmented" : ""}`);
      for (const preset of normalizedPresets) {
        const pBtn = el("button", {
          type: "button",
          className: "lui-preset-btn",
          text: preset.label,
          onClick: () => {
            for (const ref of sliderRefs) {
              if (hasOwn(preset.values, ref.inp.id)) {
                const v = Number(preset.values[ref.inp.id]);
                if (Number.isFinite(v)) ref.syncControlUI(v);
              }
            }
            if (plotRefs) plotRefs.hoverIdx = null;
            recompute({ animate: true });
          },
        });
        presetBtnRefs.push({ preset, btn: pBtn });
        presetRow.appendChild(pBtn);
      }
      if (useSegmented) {
        presetSlider = attachSlidingPill(
          presetRow,
          () => presetBtnRefs.map((r) => r.btn),
          () => presetBtnRefs.findIndex((r) => r.btn.classList.contains("is-active")),
        );
      }
      bodyMount.appendChild(presetRow);
    }

    // Output cards
    const outputsGrid = el("div", "lui-sim-outputs");
    const outputRefs = outputs.map((out, idx) => {
      const highlight = typeof out?.highlight === "boolean" ? out.highlight : idx === 0 && outputs.length <= 3;
      const valueEl = el("div", { className: "lui-sim-output-value", text: "—" });
      const cell = el(
        "div",
        { className: `lui-sim-output-cell${highlight ? " is-highlight" : ""}` },
        el("div", { className: "lui-sim-output-label", text: String(out?.label || `Output ${idx + 1}`) }),
        valueEl,
      );
      outputsGrid.appendChild(cell);
      return { spec: out, valueEl };
    });
    if (outputRefs.length > 0) {
      bodyMount.appendChild(outputsGrid);
    }

    // Optional live plot container (supports single plot.formula AND multi-curve plot.series)
    const plotSeriesDefs = [];
    if (plot) {
      if (Array.isArray(plot.series) && plot.series.length > 0) {
        plot.series.forEach((s, idx) => {
          if (typeof s?.formula === "string" && s.formula.trim()) {
            plotSeriesDefs.push({
              name: String(s.name || `Curve ${idx + 1}`),
              formula: s.formula.trim(),
              color: sanitizeColor(s.color, idx),
            });
          }
        });
      } else if (typeof plot.formula === "string" && plot.formula.trim()) {
        plotSeriesDefs.push({
          name: String(plot.yLabel || "Current"),
          formula: plot.formula.trim(),
          color: "var(--lui-series-0)",
        });
      }
    }

    let plotRefs = null;
    if (plot && plotSeriesDefs.length > 0) {
      const readoutEl = el("div", { className: "lui-chart-readout" });
      const svg = svgEl("svg", {
        class: "lui-chart-svg",
        viewBox: "0 0 320 144",
        role: "img",
        "aria-label": plot.yLabel || spec.title || "Simulation curve",
      });
      const captionText = [plot.yLabel, plot.xLabel].filter(Boolean).join(" vs ");
      const wrapChildren = [
        el("div", "lui-chart-top", el("span", { className: "lui-chart-caption", text: captionText || "Live curve" }), readoutEl),
        svg,
      ];
      if (plotSeriesDefs.length > 1) {
        const legend = el(
          "div",
          "lui-chart-legend",
          plotSeriesDefs.map((s) =>
            el(
              "span",
              "lui-legend-item",
              el("span", { className: "lui-legend-swatch is-line", style: { background: s.color } }),
              s.name,
            ),
          ),
        );
        wrapChildren.push(legend);
      }
      bodyMount.appendChild(el("div", "lui-chart-wrap", wrapChildren));
      plotRefs = { svg, readoutEl, hoverIdx: null };
    }

    // Sliders, circular steppers, & numeric inputs
    const controlsWrap = el("div", "lui-sim-controls");
    const solveBtnById = new Map();
    const sliderRefs = normalizedInputs.map((inp) => {
      if (inp.control === "stepper") {
        const valDisplay = el("div", {
          className: "lui-stepper-val",
          text: formatValue(inp.value, { decimals: inp.decimals ?? 0 }),
        });
        const unitSub = inp.unitLabel || inp.unit ? el("div", { className: "lui-stepper-unit", text: inp.unitLabel || inp.unit }) : null;
        const decBtn = el(
          "button",
          {
            type: "button",
            className: "lui-stepper-circle-btn",
            "aria-label": `Decrease ${inp.label}`,
          },
          iconSvg("minus", 15),
        );
        const incBtn = el(
          "button",
          {
            type: "button",
            className: "lui-stepper-circle-btn",
            "aria-label": `Increase ${inp.label}`,
          },
          iconSvg("plus", 15),
        );
        const row = el(
          "div",
          {
            className: "lui-stepper-row",
            dataset: { varId: inp.id },
            onMouseenter: () => setHighlightedVar(inp.id),
            onMouseleave: () => setHighlightedVar(null),
          },
          el("div", { className: "lui-stepper-label", text: inp.label }),
          el(
            "div",
            "lui-stepper-bar",
            decBtn,
            el("div", "lui-stepper-center", valDisplay, unitSub),
            incBtn,
          ),
        );
        sliderRowElsById.set(inp.id, row);
        rangeInputById.set(inp.id, incBtn);
        controlsWrap.appendChild(row);

        const syncControlUI = (val) => {
          const clamped = Math.min(inp.max, Math.max(inp.min, val));
          const clean = normalizeZero(clamped);
          currentValues[inp.id] = clean;
          valDisplay.textContent = formatValue(clean, { decimals: inp.decimals ?? 0 });
          decBtn.disabled = clean <= inp.min + 1e-9;
          incBtn.disabled = clean >= inp.max - 1e-9;
        };
        decBtn.addEventListener("click", () => {
          syncControlUI(currentValues[inp.id] - inp.step);
          recompute({ animate: true });
        });
        incBtn.addEventListener("click", () => {
          syncControlUI(currentValues[inp.id] + inp.step);
          recompute({ animate: true });
        });
        syncControlUI(inp.value);
        return { inp, syncControlUI, setLocked: () => {} };
      }

      const numInput = el("input", {
        type: "number",
        className: "lui-slider-num-input",
        min: inp.min,
        max: inp.max,
        step: inp.step,
        value: normalizeZero(inp.value),
        "aria-label": `${inp.label} value`,
      });

      const pct = ((inp.value - inp.min) / (inp.max - inp.min)) * 100;
      const rangeInput = el("input", {
        type: "range",
        className: "lui-range",
        min: inp.min,
        max: inp.max,
        step: inp.step,
        value: inp.value,
        "aria-label": inp.label,
        style: { "--lui-pct": `${pct.toFixed(2)}%` },
      });
      rangeInputById.set(inp.id, rangeInput);

      const numChildren = [];
      const unitPos =
        inp.unitPosition || (inp.unit === "$" || inp.unit === "€" || inp.unit === "£" || inp.unit === "¥" ? "prefix" : "suffix");
      const isPrefixUnit = Boolean(inp.unit && unitPos === "prefix");
      const isTightSuffix = Boolean(inp.unit && unitPos !== "prefix" && inp.unit.length <= 1);
      if (isPrefixUnit) {
        numChildren.push(el("span", { className: "lui-slider-unit is-prefix", text: inp.unit }));
      }
      numChildren.push(numInput);
      if (inp.unit && unitPos !== "prefix") {
        numChildren.push(el("span", { className: "lui-slider-unit", text: inp.unit }));
      }

      const labelChildren = [];
      if (formulaVarIds.has(inp.id) && !solveForSpec) {
        labelChildren.push(
          el("span", { className: "lui-var-tick", style: { background: inp.accentColor } }),
        );
      }
      labelChildren.push(
        el("span", { className: `lui-slider-label-text${solveForSpec ? " is-math-sym" : ""}`, text: inp.label }),
      );

      let solveToggleBtn = null;
      if (solveForSpec && typeof solveForSpec.formulas[inp.id] === "string") {
        const isSolved = solvedVarId === inp.id;
        solveToggleBtn = el(
          "button",
          {
            type: "button",
            className: `lui-solve-toggle${isSolved ? " is-solved" : ""}`,
            "aria-pressed": String(isSolved),
            title: isSolved ? `Solving for ${inp.label}` : `Solve for ${inp.label}`,
            "aria-label": `Solve for ${inp.label}`,
            onClick: () => {
              solvedVarId = inp.id;
              recompute({ animate: true });
            },
          },
          checkboxIconSvg(isSolved),
        );
        solveBtnById.set(inp.id, solveToggleBtn);
      }

      const trackWrap = solveToggleBtn
        ? el("div", "lui-slider-track-row", rangeInput, solveToggleBtn)
        : rangeInput;

      let ticksEl = null;
      if (inp.ticks) {
        const mid = inp.min + (inp.max - inp.min) / 2;
        const tickFmt = { unit: inp.unit, unitPosition: unitPos, format: inp.format, decimals: inp.decimals ?? (inp.step >= 1 ? 0 : 1) };
        ticksEl = el(
          "div",
          "lui-slider-ticks",
          el("span", { text: formatValue(inp.min, tickFmt) }),
          el("span", { text: formatValue(mid, tickFmt) }),
          el("span", { text: formatValue(inp.max, tickFmt) }),
        );
      }

      const row = el(
        "div",
        {
          className: "lui-slider-row",
          dataset: { varId: inp.id },
          style: { "--lui-var-accent": inp.accentColor },
          onMouseenter: () => setHighlightedVar(inp.id),
          onMouseleave: () => setHighlightedVar(null),
        },
        el(
          "div",
          "lui-slider-top",
          el("span", "lui-slider-label", labelChildren),
          el(
            "div",
            `lui-slider-num-wrap${isPrefixUnit ? " has-prefix" : isTightSuffix ? " has-tight-suffix" : ""}`,
            numChildren,
          ),
        ),
        trackWrap,
        ticksEl,
      );
      sliderRowElsById.set(inp.id, row);
      controlsWrap.appendChild(row);

      rangeInput.addEventListener("focus", () => setHighlightedVar(inp.id));
      rangeInput.addEventListener("blur", () => setHighlightedVar(null));
      numInput.addEventListener("focus", () => setHighlightedVar(inp.id));
      numInput.addEventListener("blur", () => setHighlightedVar(null));

      const syncControlUI = (val) => {
        const clamped = Math.min(inp.max, Math.max(inp.min, val));
        const clean = normalizeZero(clamped);
        currentValues[inp.id] = clean;
        const nextPct = ((clean - inp.min) / (inp.max - inp.min)) * 100;
        rangeInput.value = String(clean);
        if (typeof rangeInput.style?.setProperty === "function") {
          rangeInput.style.setProperty("--lui-pct", `${nextPct.toFixed(2)}%`);
        }
        const dec = typeof inp.decimals === "number" ? inp.decimals : null;
        const strVal = dec !== null ? clean.toFixed(dec) : String(Number(clean.toFixed(4)));
        numInput.value = strVal;
        if (typeof numInput.style?.setProperty === "function") {
          numInput.style.setProperty("--lui-ch", String(Math.max(1, Math.min(8, strVal.length))));
        }
      };
      syncControlUI(inp.value);

      const setLocked = (locked) => {
        rangeInput.disabled = locked;
        numInput.disabled = locked;
        row.classList.toggle("is-solved-output", locked);
        const btn = solveBtnById.get(inp.id);
        if (btn) {
          btn.classList.toggle("is-solved", locked);
          btn.setAttribute("aria-pressed", String(locked));
          clearNode(btn);
          btn.appendChild(checkboxIconSvg(locked));
        }
      };

      rangeInput.addEventListener("input", () => {
        if (solvedVarId === inp.id) return;
        syncControlUI(Number(rangeInput.value));
        recompute({ animate: false });
      });

      numInput.addEventListener("input", () => {
        if (solvedVarId === inp.id) return;
        const parsed = Number(numInput.value);
        if (!Number.isFinite(parsed)) return;
        const clamped = Math.min(inp.max, Math.max(inp.min, parsed));
        currentValues[inp.id] = normalizeZero(clamped);
        const nextPct = ((clamped - inp.min) / (inp.max - inp.min)) * 100;
        rangeInput.value = String(clamped);
        if (typeof rangeInput.style?.setProperty === "function") {
          rangeInput.style.setProperty("--lui-pct", `${nextPct.toFixed(2)}%`);
        }
        recompute({ animate: false });
      });

      numInput.addEventListener("blur", () => {
        if (solvedVarId === inp.id) return;
        syncControlUI(Number.isFinite(Number(numInput.value)) ? Number(numInput.value) : currentValues[inp.id]);
        recompute({ animate: false });
      });

      return { inp, syncControlUI, setLocked };
    });

    if (sliderRefs.length > 0) {
      bodyMount.appendChild(controlsWrap);
    }

    // OpenAI Sunday Roast-style Live Scaling Quantity Ledger (spec.items)
    let itemRefs = [];
    if (rawItems.length > 0) {
      const itemsWrap = el("div", "lui-sim-items-wrap");
      if (typeof spec.itemsTitle === "string" && spec.itemsTitle.trim()) {
        itemsWrap.appendChild(el("div", { className: "lui-sim-items-title", text: spec.itemsTitle.trim() }));
      }
      const listEl = el("div", "lui-sim-items-list");
      itemRefs = rawItems.slice(0, 24).map((it) => {
        const valEl = el("span", { className: "lui-sim-item-val", text: "—" });
        const row = el(
          "div",
          "lui-sim-item-row",
          el("span", { className: "lui-sim-item-label", text: String(it?.label || it?.name || "") }),
          valEl,
        );
        listEl.appendChild(row);
        return { spec: it, valEl, prevNum: null };
      });
      itemsWrap.appendChild(listEl);
      bodyMount.appendChild(itemsWrap);
    }

    if (typeof spec.footnote === "string" && spec.footnote.trim()) {
      bodyMount.appendChild(el("p", { className: "lui-sim-footnote", text: spec.footnote.trim() }));
    }

    function buildScopeFromValues(valuesObj) {
      const scope = Object.create(null);
      for (const inp of normalizedInputs) {
        scope[inp.id] = valuesObj[inp.id];
      }
      for (const ref of outputRefs) {
        const outSpec = ref.spec;
        let val = NaN;
        if (typeof outSpec?.formula === "string" && outSpec.formula.trim()) {
          try {
            val = safeEvaluateFormula(outSpec.formula, scope);
          } catch {
            val = NaN;
          }
        }
        if (Number.isFinite(val)) {
          val = normalizeZero(val);
          if (typeof outSpec?.id === "string" && outSpec.id.trim()) {
            scope[outSpec.id.trim()] = val;
          }
        }
      }
      return scope;
    }

    function computeScope(animate = false) {
      const scope = Object.create(null);
      for (const inp of normalizedInputs) {
        scope[inp.id] = currentValues[inp.id];
      }
      if (solveForSpec && solvedVarId && typeof solveForSpec.formulas[solvedVarId] === "string") {
        let solvedVal = NaN;
        try {
          solvedVal = safeEvaluateFormula(solveForSpec.formulas[solvedVarId], scope);
        } catch {
          solvedVal = NaN;
        }
        const targetRef = sliderRefs.find((r) => r.inp.id === solvedVarId);
        if (targetRef && Number.isFinite(solvedVal)) {
          targetRef.syncControlUI(solvedVal);
          scope[solvedVarId] = currentValues[solvedVarId];
        }
        for (const ref of sliderRefs) {
          ref.setLocked(ref.inp.id === solvedVarId);
        }
      }
      for (const inp of normalizedInputs) {
        scope[inp.id] = currentValues[inp.id];
        const liveEls = liveFormulaValElsById.get(inp.id);
        if (liveEls) {
          const formatted = formatValue(currentValues[inp.id], inp);
          for (const node of liveEls) node.textContent = formatted;
        }
      }
      for (const ref of outputRefs) {
        const outSpec = ref.spec;
        let val = NaN;
        if (typeof outSpec?.formula === "string" && outSpec.formula.trim()) {
          try {
            val = safeEvaluateFormula(outSpec.formula, scope);
          } catch {
            val = NaN;
          }
        }
        if (Number.isFinite(val)) {
          val = normalizeZero(val);
          if (typeof outSpec?.id === "string" && outSpec.id.trim()) {
            scope[outSpec.id.trim()] = val;
          }
        }
        const prevNum = ref.prevNum;
        ref.prevNum = val;
        if (animate && Number.isFinite(prevNum) && Number.isFinite(val)) {
          animateScalar(ref.valueEl, prevNum, val, 240, (cur) => {
            ref.valueEl.textContent = formatValue(cur, outSpec);
          });
        } else {
          ref.valueEl.textContent = formatValue(val, outSpec);
        }
      }
      if (breakdownRefs) {
        const segVals = breakdownRefs.segRefs.map((sr) => {
          let v = NaN;
          if (typeof sr.spec?.formula === "string" && sr.spec.formula.trim()) {
            try {
              v = safeEvaluateFormula(sr.spec.formula, scope);
            } catch {
              v = NaN;
            }
          }
          return Number.isFinite(v) ? normalizeZero(v) : 0;
        });
        const totalPos = segVals.reduce((acc, v) => acc + Math.max(0, v), 0) || 1;
        breakdownRefs.segRefs.forEach((sr, idx) => {
          const val = segVals[idx];
          const pct = Math.max(2, (Math.max(0, val) / totalPos) * 100);
          sr.barSeg.style.flexGrow = pct.toFixed(2);
          const fmtOpts = {
            format: sr.spec?.format || breakdown.format || "currency",
            decimals: typeof sr.spec?.decimals === "number" ? sr.spec.decimals : typeof breakdown.decimals === "number" ? breakdown.decimals : 0,
            unit: sr.spec?.unit ?? breakdown.unit ?? "",
            unitPosition: sr.spec?.unitPosition || breakdown.unitPosition || "",
          };
          const prevN = sr.prevNum;
          sr.prevNum = val;
          if (animate && Number.isFinite(prevN)) {
            animateScalar(sr.valEl, prevN, val, 240, (cur) => {
              sr.valEl.textContent = formatValue(cur, fmtOpts);
            });
          } else {
            sr.valEl.textContent = formatValue(val, fmtOpts);
          }
        });
        let heroVal = NaN;
        if (typeof breakdown.heroFormula === "string" && breakdown.heroFormula.trim()) {
          try {
            heroVal = safeEvaluateFormula(breakdown.heroFormula, scope);
          } catch {
            heroVal = NaN;
          }
        } else {
          heroVal = segVals.reduce((a, b) => a + b, 0);
        }
        const heroFmt = {
          format: breakdown.format || "currency",
          decimals: typeof breakdown.decimals === "number" ? breakdown.decimals : 0,
          unit: breakdown.unit ?? "",
          unitPosition: breakdown.unitPosition || "",
        };
        const prevHero = breakdownRefs.prevHero;
        breakdownRefs.prevHero = heroVal;
        if (animate && Number.isFinite(prevHero) && Number.isFinite(heroVal)) {
          animateScalar(breakdownRefs.heroValEl, prevHero, heroVal, 260, (cur) => {
            breakdownRefs.heroValEl.textContent = formatValue(cur, heroFmt);
          });
        } else {
          breakdownRefs.heroValEl.textContent = formatValue(heroVal, heroFmt);
        }
        if (breakdownRefs.heroLabelEl && typeof breakdown.heroLabelTemplate === "string") {
          breakdownRefs.heroLabelEl.textContent = interpolateTemplateText(breakdown.heroLabelTemplate, scope);
        }
      }
      if (itemRefs.length > 0) {
        for (const ir of itemRefs) {
          let v = NaN;
          if (typeof ir.spec?.formula === "string" && ir.spec.formula.trim()) {
            try {
              v = safeEvaluateFormula(ir.spec.formula, scope);
            } catch {
              v = NaN;
            }
          } else if (Number.isFinite(Number(ir.spec?.perUnit))) {
            const firstId = normalizedInputs[0]?.id;
            v = Number(ir.spec.perUnit) * (firstId ? scope[firstId] : 1);
          }
          const fmtOpts = {
            unit: typeof ir.spec?.unit === "string" ? ir.spec.unit : "",
            unitPosition: ir.spec?.unitPosition || "",
            format: ir.spec?.format || "",
            decimals: typeof ir.spec?.decimals === "number" ? ir.spec.decimals : null,
          };
          const prevN = ir.prevNum;
          ir.prevNum = v;
          if (animate && Number.isFinite(prevN) && Number.isFinite(v)) {
            animateScalar(ir.valEl, prevN, v, 220, (cur) => {
              ir.valEl.textContent = formatValue(cur, fmtOpts);
            });
          } else {
            ir.valEl.textContent = formatValue(v, fmtOpts);
          }
        }
      }
      for (const pRef of presetBtnRefs) {
        const keys = Object.keys(pRef.preset.values);
        const matches =
          keys.length > 0 &&
          keys.every((k) => hasOwn(currentValues, k) && Math.abs(currentValues[k] - Number(pRef.preset.values[k])) < 1e-6);
        pRef.btn.classList.toggle("is-active", matches);
      }
      if (presetSlider) presetSlider.sync(false);
      return scope;
    }

    function renderParametricScene(scope) {
      if (!sceneRefs || !sceneSpec) return;
      sceneRefs.lastScope = scope;
      const { svg, captionEl, subCaptionEl, vbW, vbH, markerId } = sceneRefs;
      clearNode(svg);
      if (captionEl) {
        captionEl.textContent =
          typeof sceneSpec.captionTemplate === "string"
            ? interpolateTemplateText(sceneSpec.captionTemplate, scope)
            : String(sceneSpec.caption || "");
      }
      if (subCaptionEl && typeof sceneSpec.subcaptionTemplate === "string") {
        subCaptionEl.textContent = interpolateTemplateText(sceneSpec.subcaptionTemplate, scope);
      }

      const ev = (v, fb = 0) => {
        const n = evalNumOrFormula(v, scope);
        return Number.isFinite(n) ? n : fb;
      };
      const resolveStroke = (rawColor, fb = "var(--text-strong)") => {
        if (typeof rawColor !== "string" || !rawColor.trim()) return fb;
        const c = rawColor.trim().toLowerCase();
        if (c === "blue" || c === "sky") return "#3B82F6";
        if (c === "emerald" || c === "green") return "var(--lui-emerald)";
        if (c === "terracotta" || c === "warm") return "var(--lui-series-0)";
        if (c === "amber") return "var(--lui-series-3)";
        if (c === "ink" || c === "strong") return "var(--text-strong)";
        if (c === "muted") return "var(--text-muted)";
        if (/^#[0-9a-fA-F]{3,8}$/.test(c)) return c;
        return fb;
      };
      const resolveFill = (rawFill, strokeColor) => {
        if (rawFill === "none" || rawFill === false) return "none";
        if (typeof rawFill === "string" && rawFill.trim()) {
          const f = rawFill.trim().toLowerCase();
          if (f === "blue-soft" || f === "sky-soft") return "rgba(59, 130, 246, 0.12)";
          if (f === "emerald-soft") return "var(--lui-emerald-soft)";
          if (f === "muted-soft") return "rgba(128, 134, 148, 0.14)";
          if (f === "piston") return "rgba(128, 134, 148, 0.45)";
          if (/^#[0-9a-fA-F]{3,8}$/.test(f) || /^rgba?\(/.test(f)) return f;
        }
        return strokeColor === "#3B82F6" ? "rgba(59, 130, 246, 0.12)" : "none";
      };

      const defs = svgEl("defs");
      for (const [key, col] of [["ink", "var(--text-strong)"], ["blue", "#3B82F6"], ["emerald", "var(--lui-emerald)"]]) {
        defs.appendChild(
          svgEl(
            "marker",
            {
              id: `${markerId}-${key}`,
              viewBox: "0 0 10 10",
              refX: "8.2",
              refY: "5",
              markerWidth: "7",
              markerHeight: "7",
              markerUnits: "userSpaceOnUse",
              orient: "auto",
            },
            svgEl("path", {
              d: "M1.5 2 L8.5 5 L1.5 8 Z",
              fill: col,
            }),
          ),
        );
      }
      svg.appendChild(defs);

      let particleLayer = null;
      let particleConfig = null;

      for (const item of sceneSpec.elements.slice(0, 60)) {
        if (!item || typeof item !== "object") continue;
        const kind = String(item.kind || "").trim().toLowerCase();
        const stroke = resolveStroke(item.stroke || item.color, kind === "text" ? "var(--text-strong)" : "#3B82F6");
        const fill = resolveFill(item.fill, stroke);
        const sw = safeFinite(ev(item.strokeWidth, 1.5), 1.5, 0.5, 6);
        const dashed = item.dashed === true ? "4 3" : undefined;

        if (kind === "polygon" && Array.isArray(item.points)) {
          const pts = item.points
            .map((p) => (Array.isArray(p) && p.length >= 2 ? `${ev(p[0], 0).toFixed(1)},${ev(p[1], 0).toFixed(1)}` : null))
            .filter(Boolean);
          if (pts.length >= 3) {
            svg.appendChild(
              svgEl("polygon", {
                points: pts.join(" "),
                fill,
                stroke,
                "stroke-width": sw.toFixed(1),
                "stroke-linejoin": "round",
                "stroke-dasharray": dashed,
              }),
            );
          }
        } else if (kind === "rect") {
          const x = ev(item.x, 0);
          const y = ev(item.y, 0);
          const w = Math.max(0, ev(item.w ?? item.width, 40));
          const h = Math.max(0, ev(item.h ?? item.height, 40));
          const rx = Math.max(0, ev(item.rx, 0));
          const rot = ev(item.rotate, 0);
          const cx = ev(item.pivotX, x);
          const cy = ev(item.pivotY, y);
          svg.appendChild(
            svgEl("rect", {
              x: x.toFixed(1),
              y: y.toFixed(1),
              width: w.toFixed(1),
              height: h.toFixed(1),
              rx: rx.toFixed(1),
              fill,
              stroke,
              "stroke-width": sw.toFixed(1),
              "stroke-dasharray": dashed,
              transform: Math.abs(rot) > 1e-4 ? `rotate(${rot.toFixed(2)} ${cx.toFixed(1)} ${cy.toFixed(1)})` : undefined,
            }),
          );
        } else if (kind === "circle") {
          svg.appendChild(
            svgEl("circle", {
              cx: ev(item.cx ?? item.x, vbW / 2).toFixed(1),
              cy: ev(item.cy ?? item.y, vbH / 2).toFixed(1),
              r: Math.max(0.5, ev(item.r, 12)).toFixed(1),
              fill,
              stroke,
              "stroke-width": sw.toFixed(1),
              "stroke-dasharray": dashed,
            }),
          );
        } else if (kind === "ellipse") {
          svg.appendChild(
            svgEl("ellipse", {
              cx: ev(item.cx ?? item.x, vbW / 2).toFixed(1),
              cy: ev(item.cy ?? item.y, vbH / 2).toFixed(1),
              rx: Math.max(0.5, ev(item.rx, 36)).toFixed(1),
              ry: Math.max(0.5, ev(item.ry, 12)).toFixed(1),
              fill,
              stroke,
              "stroke-width": sw.toFixed(1),
              "stroke-dasharray": dashed,
            }),
          );
        } else if (kind === "line" || kind === "arrow") {
          const mKey = item.color === "blue" || item.stroke === "blue" ? "blue" : item.color === "emerald" ? "emerald" : "ink";
          svg.appendChild(
            svgEl("line", {
              x1: ev(item.x1, 0).toFixed(1),
              y1: ev(item.y1, 0).toFixed(1),
              x2: ev(item.x2, 0).toFixed(1),
              y2: ev(item.y2, 0).toFixed(1),
              stroke,
              "stroke-width": sw.toFixed(1),
              "stroke-linecap": "round",
              "stroke-dasharray": dashed,
              "marker-end": kind === "arrow" ? `url(#${markerId}-${mKey})` : undefined,
            }),
          );
        } else if (kind === "curve" && Array.isArray(item.points)) {
          const pts = item.points
            .map((p) => (Array.isArray(p) && p.length >= 2 ? { x: ev(p[0], 0), y: ev(p[1], 0) } : null))
            .filter(Boolean);
          if (pts.length >= 2) {
            svg.appendChild(
              svgEl("path", {
                d: buildCatmullRomSvgPath(pts),
                fill: item.fill ? fill : "none",
                stroke,
                "stroke-width": sw.toFixed(1),
                "stroke-linecap": "round",
                "stroke-dasharray": dashed,
              }),
            );
          }
        } else if (kind === "text") {
          const txt =
            typeof item.template === "string"
              ? interpolateTemplateText(item.template, scope)
              : String(item.text || item.label || "");
          if (txt) {
            svg.appendChild(
              svgEl(
                "text",
                {
                  x: ev(item.x, vbW / 2).toFixed(1),
                  y: ev(item.y, vbH / 2).toFixed(1),
                  "text-anchor": item.align === "start" || item.align === "end" ? item.align : "middle",
                  fill: stroke,
                  class: `lui-sim-scene-label${item.italic ? " is-italic" : ""}`,
                },
                txt,
              ),
            );
          }
        } else if (kind === "particles") {
          const bx = ev(item.x, 90);
          const by = ev(item.y, 90);
          const bw = Math.max(20, ev(item.w ?? item.width, 140));
          const bh = Math.max(16, ev(item.h ?? item.height, 80));
          const count = Math.max(3, Math.min(28, Math.round(ev(item.count, 10))));
          const speed = Math.max(0.25, Math.min(3.5, ev(item.speed, 1)));
          const r = safeFinite(ev(item.r, 4.2), 4.2, 2, 8);
          particleLayer = svgEl("g", { class: "lui-sim-particles" });
          svg.appendChild(particleLayer);
          particleConfig = { bx, by, bw, bh, count, speed, r, color: resolveStroke(item.color, "#3B82F6") };
        }
      }

      if (particleLayer && particleConfig) {
        const key = "main";
        let state = sceneRefs.particleStates.get(key);
        if (!state) {
          state = [];
          for (let i = 0; i < 28; i++) {
            const ang = (i * 2.399963) % (Math.PI * 2);
            state.push({
              nx: ((i * 0.6180339) % 0.84) + 0.08,
              ny: (((i * 0.381966) + 0.17) % 0.80) + 0.10,
              vx: Math.cos(ang) * 0.65,
              vy: Math.sin(ang) * 0.65,
            });
          }
          sceneRefs.particleStates.set(key, state);
        }
        const renderDots = () => {
          clearNode(particleLayer);
          const { bx, by, bw, bh, count, r, color } = particleConfig;
          for (let i = 0; i < count; i++) {
            const p = state[i];
            const px = bx + r + p.nx * Math.max(4, bw - r * 2);
            const py = by + r + p.ny * Math.max(4, bh - r * 2);
            particleLayer.appendChild(
              svgEl("circle", {
                cx: px.toFixed(1),
                cy: py.toFixed(1),
                r: r.toFixed(1),
                fill: color,
                "fill-opacity": "0.62",
              }),
            );
          }
        };
        renderDots();
        if (typeof requestAnimationFrame === "function" && !isReducedMotion()) {
          if (sceneRefs.particleRaf && typeof cancelAnimationFrame === "function") {
            cancelAnimationFrame(sceneRefs.particleRaf);
          }
          const tick = () => {
            if (!svg.isConnected) {
              sceneRefs.particleRaf = null;
              return;
            }
            const dt = 0.008 * particleConfig.speed;
            for (let i = 0; i < particleConfig.count; i++) {
              const p = state[i];
              p.nx += p.vx * dt;
              p.ny += p.vy * dt;
              if (p.nx < 0 || p.nx > 1) {
                p.vx = -p.vx;
                p.nx = Math.min(1, Math.max(0, p.nx));
              }
              if (p.ny < 0 || p.ny > 1) {
                p.vy = -p.vy;
                p.ny = Math.min(1, Math.max(0, p.ny));
              }
            }
            renderDots();
            sceneRefs.particleRaf = requestAnimationFrame(tick);
          };
          sceneRefs.particleRaf = requestAnimationFrame(tick);
        }
      }
    }

    const initialScope = buildScopeFromValues(initialValues);

    function renderLivePlot(baseScope) {
      if (!plotRefs || plotSeriesDefs.length === 0) return;
      const { svg, readoutEl } = plotRefs;
      clearNode(svg);

      const xVar = typeof plot.xVar === "string" && plot.xVar.trim() ? plot.xVar.trim() : "x";
      const rawMin = evalNumOrFormula(plot.xMin, baseScope);
      const rawMax = evalNumOrFormula(plot.xMax, baseScope);
      const matchingSlider = normalizedInputs.find((i) => i.id === xVar);
      const xMin = Number.isFinite(rawMin) ? rawMin : matchingSlider ? matchingSlider.min : 0;
      const xMax = Number.isFinite(rawMax) && rawMax > xMin ? rawMax : matchingSlider ? matchingSlider.max : xMin + 10;
      const steps = Math.max(4, Math.min(64, Math.trunc(Number(plot.steps) || 24)));
      const kind = plot.kind === "bar" && plotSeriesDefs.length === 1 ? "bar" : "line";

      const sampleCurve = (formulaStr, scopeObj) => {
        const pts = [];
        for (let i = 0; i <= steps; i++) {
          const xi = xMin + ((xMax - xMin) * i) / steps;
          const ptScope = Object.assign(Object.create(null), scopeObj);
          ptScope.x = xi;
          ptScope[xVar] = xi;
          let yi = NaN;
          try {
            yi = safeEvaluateFormula(formulaStr, ptScope);
          } catch {
            yi = NaN;
          }
          pts.push({ x: normalizeZero(xi), y: Number.isFinite(yi) ? normalizeZero(yi) : NaN });
        }
        return pts;
      };

      const seriesPoints = plotSeriesDefs.map((sDef) => ({
        ...sDef,
        points: sampleCurve(sDef.formula, baseScope),
      }));
      const primarySeries = seriesPoints[0];
      const points = primarySeries.points;
      const showBaselineGhost = kind !== "bar" && isModified();
      const baselinePoints = showBaselineGhost ? sampleCurve(primarySeries.formula, initialScope) : [];

      const validYs = [];
      for (const s of seriesPoints) {
        for (const p of s.points) if (Number.isFinite(p.y)) validYs.push(p.y);
      }
      for (const p of baselinePoints) {
        if (Number.isFinite(p.y)) validYs.push(p.y);
      }
      if (validYs.length === 0) {
        readoutEl.textContent = "—";
        return;
      }

      let minY = Math.min(...validYs);
      let maxY = Math.max(...validYs);
      if (kind === "bar" && minY > 0) minY = 0;
      if (Math.abs(maxY - minY) < 1e-9) {
        minY -= 1;
        maxY += 1;
      }

      const W = 320;
      const H = 144;
      const padL = 42;
      const padR = 16;
      const padT = 10;
      const padB = 22;
      const plotW = W - padL - padR;
      const plotH = H - padT - padB;

      const xToPx = (x) => padL + ((x - xMin) / (xMax - xMin)) * plotW;
      const yToPx = (y) => padT + ((maxY - y) / (maxY - minY)) * plotH;

      // Subtle horizontal gridlines + Y ticks
      const tickVals = [minY, (minY + maxY) / 2, maxY];
      for (const tv of tickVals) {
        const py = yToPx(tv);
        svg.appendChild(
          svgEl("line", {
            x1: padL,
            x2: W - padR,
            y1: py.toFixed(1),
            y2: py.toFixed(1),
            stroke: "var(--lui-grid)",
            "stroke-width": "1",
          }),
        );
        svg.appendChild(
          svgEl(
            "text",
            {
              x: padL - 6,
              y: (py + 3).toFixed(1),
              "text-anchor": "end",
              class: "lui-svg-label",
            },
            formatCompactTick(tv, plot.unit || "", plot.unitPosition || ""),
          ),
        );
      }

      // X axis min / max labels
      svg.appendChild(
        svgEl("text", { x: padL, y: H - 5, "text-anchor": "start", class: "lui-svg-label" }, formatCompactTick(xMin)),
      );
      svg.appendChild(
        svgEl("text", { x: W - padR, y: H - 5, "text-anchor": "end", class: "lui-svg-label" }, formatCompactTick(xMax)),
      );

      if (kind === "bar") {
        const barSlot = plotW / points.length;
        const barW = Math.max(2, barSlot * 0.68);
        const baselineY = yToPx(Math.max(minY, Math.min(maxY, 0)));

        points.forEach((pt, idx) => {
          if (!Number.isFinite(pt.y)) return;
          const bx = padL + idx * barSlot + (barSlot - barW) / 2;
          const yPx = yToPx(pt.y);
          const top = Math.min(yPx, baselineY);
          const height = Math.max(2, Math.abs(baselineY - yPx));
          const bar = svgEl("rect", {
            x: bx.toFixed(1),
            y: top.toFixed(1),
            width: barW.toFixed(1),
            height: height.toFixed(1),
            rx: Math.min(2, barW / 2).toFixed(1),
            fill: primarySeries.color,
            opacity: plotRefs.hoverIdx === null || plotRefs.hoverIdx === idx ? "0.9" : "0.42",
            class: "lui-svg-bar",
          });
          bar.addEventListener("mouseenter", () => {
            plotRefs.hoverIdx = idx;
            renderLivePlot(baseScope);
          });
          svg.appendChild(bar);
        });
      } else {
        // Dashed baseline ghost curve when parameters differ from initial values
        if (showBaselineGhost) {
          const validBase = baselinePoints.filter((p) => Number.isFinite(p.y));
          if (validBase.length >= 2) {
            const ghostCmds = validBase
              .map((p, idx) => `${idx === 0 ? "M" : "L"}${xToPx(p.x).toFixed(1)},${yToPx(p.y).toFixed(1)}`)
              .join(" ");
            svg.appendChild(
              svgEl("path", {
                d: ghostCmds,
                fill: "none",
                stroke: "var(--text-muted)",
                "stroke-width": "1.35",
                "stroke-dasharray": "4 3",
                opacity: "0.38",
                class: "lui-baseline-ghost",
              }),
            );
          }
        }

        // Single-curve whisper area wash for primary curve when 1 series
        if (seriesPoints.length === 1) {
          const validPts = points.filter((p) => Number.isFinite(p.y));
          if (validPts.length >= 2) {
            const gradId = `lui-sim-grad-${Math.random().toString(36).slice(2, 8)}`;
            svg.appendChild(
              svgEl(
                "defs",
                {},
                svgEl(
                  "linearGradient",
                  { id: gradId, x1: "0", y1: "0", x2: "0", y2: "1" },
                  svgEl("stop", { offset: "0%", "stop-color": primarySeries.color, "stop-opacity": "0.07" }),
                  svgEl("stop", { offset: "100%", "stop-color": primarySeries.color, "stop-opacity": "0.0" }),
                ),
              ),
            );
            const lineCmds = validPts
              .map((p, idx) => `${idx === 0 ? "M" : "L"}${xToPx(p.x).toFixed(1)},${yToPx(p.y).toFixed(1)}`)
              .join(" ");
            const firstX = xToPx(validPts[0].x).toFixed(1);
            const lastX = xToPx(validPts[validPts.length - 1].x).toFixed(1);
            const baseBottom = (padT + plotH).toFixed(1);
            svg.appendChild(
              svgEl("path", {
                d: `${lineCmds} L${lastX},${baseBottom} L${firstX},${baseBottom} Z`,
                fill: `url(#${gradId})`,
              }),
            );
          }
        }

        // Active curve paths (supports 1 or multi-curve series)
        for (const s of seriesPoints) {
          const validPts = s.points.filter((p) => Number.isFinite(p.y));
          if (validPts.length < 2) continue;
          const lineCmds = validPts
            .map((p, idx) => `${idx === 0 ? "M" : "L"}${xToPx(p.x).toFixed(1)},${yToPx(p.y).toFixed(1)}`)
            .join(" ");
          svg.appendChild(
            svgEl("path", {
              d: lineCmds,
              fill: "none",
              stroke: s.color,
              "stroke-width": "1.75",
              "stroke-linecap": "round",
              "stroke-linejoin": "round",
            }),
          );
        }
      }

      // Determine active focal point (hover index or matching slider x)
      let activePt = null;
      if (plotRefs.hoverIdx !== null && points[plotRefs.hoverIdx] && Number.isFinite(points[plotRefs.hoverIdx].y)) {
        activePt = points[plotRefs.hoverIdx];
      } else if (hasOwn(baseScope, xVar) && Number.isFinite(baseScope[xVar])) {
        const curX = Math.min(xMax, Math.max(xMin, baseScope[xVar]));
        const ptScope = Object.assign(Object.create(null), baseScope);
        ptScope.x = curX;
        ptScope[xVar] = curX;
        try {
          const curY = safeEvaluateFormula(primarySeries.formula, ptScope);
          if (Number.isFinite(curY)) {
            activePt = { x: normalizeZero(curX), y: normalizeZero(curY) };
          }
        } catch {}
      } else {
        const valid = points.filter((p) => Number.isFinite(p.y));
        activePt = valid[valid.length - 1] || null;
      }

      if (activePt) {
        const ax = xToPx(activePt.x);
        const ay = yToPx(activePt.y);
        svg.appendChild(
          svgEl("line", {
            x1: ax.toFixed(1),
            x2: ax.toFixed(1),
            y1: padT,
            y2: padT + plotH,
            stroke: primarySeries.color,
            "stroke-width": "1",
            "stroke-dasharray": "2 3",
            opacity: "0.35",
          }),
        );
        svg.appendChild(
          svgEl("circle", {
            cx: ax.toFixed(1),
            cy: ay.toFixed(1),
            r: "3.5",
            fill: "var(--surface-card)",
            stroke: primarySeries.color,
            "stroke-width": "1.75",
          }),
        );
        const xLabelName = matchingSlider?.label || plot.xLabel || xVar;
        const xIsInt = Math.abs(activePt.x - Math.round(activePt.x)) < 1e-9;
        const xFmtOpts = xIsInt ? { decimals: 0 } : matchingSlider || {};
        const xStr = formatValue(activePt.x, xFmtOpts);
        const yDecimals =
          typeof plot.decimals === "number"
            ? plot.decimals
            : Math.abs(activePt.y) >= 1000
              ? 0
              : undefined;
        const yStr = formatValue(activePt.y, {
          unit: plot.unit || "",
          unitPosition: plot.unitPosition || "",
          decimals: yDecimals,
        });
        readoutEl.textContent = `${xLabelName} = ${xStr} → ${yStr}`;
      }

      // Transparent pointer scrubber overlay for line plots (hover to inspect + drag to scrub primary xVar slider!)
      const overlay = svgEl("rect", {
        x: padL,
        y: padT,
        width: plotW,
        height: plotH,
        fill: "transparent",
        style: `cursor: ${matchingSlider ? "ew-resize" : "crosshair"};`,
      });
      let scrubbingPlot = false;
      const updateFromPointer = (ev, commitSlider) => {
        const rect = svg.getBoundingClientRect?.();
        if (!rect || !rect.width) return;
        const svgX = ((ev.clientX - rect.left) / rect.width) * W;
        const ratio = Math.min(1, Math.max(0, (svgX - padL) / plotW));
        if (commitSlider && matchingSlider && solvedVarId !== matchingSlider.id) {
          const rawVal = matchingSlider.min + ratio * (matchingSlider.max - matchingSlider.min);
          const snapped = Math.round((rawVal - matchingSlider.min) / matchingSlider.step) * matchingSlider.step + matchingSlider.min;
          const ref = sliderRefs.find((r) => r.inp.id === matchingSlider.id);
          if (ref) {
            plotRefs.hoverIdx = null;
            ref.syncControlUI(snapped);
            recompute({ animate: false });
            return;
          }
        }
        const idx = Math.round(ratio * steps);
        if (plotRefs.hoverIdx !== idx) {
          plotRefs.hoverIdx = idx;
          renderLivePlot(baseScope);
        }
      };
      overlay.addEventListener("pointerdown", (ev) => {
        if (!matchingSlider || solvedVarId === matchingSlider.id) return;
        scrubbingPlot = true;
        try {
          overlay.setPointerCapture?.(ev.pointerId);
        } catch {}
        updateFromPointer(ev, true);
      });
      overlay.addEventListener("pointermove", (ev) => {
        updateFromPointer(ev, scrubbingPlot);
      });
      overlay.addEventListener("pointerup", () => {
        scrubbingPlot = false;
      });
      overlay.addEventListener("mousemove", (ev) => {
        if (!scrubbingPlot) updateFromPointer(ev, false);
      });
      overlay.addEventListener("mouseleave", () => {
        scrubbingPlot = false;
        if (plotRefs.hoverIdx !== null) {
          plotRefs.hoverIdx = null;
          renderLivePlot(baseScope);
        }
      });
      svg.appendChild(overlay);
    }

    function isModified() {
      return normalizedInputs.some((inp) => Math.abs(currentValues[inp.id] - initialValues[inp.id]) > 1e-9);
    }

    function recompute({ animate = false } = {}) {
      resetBtn.disabled = !isModified();
      const scope = computeScope(animate);
      renderParametricScene(scope);
      renderLivePlot(scope);
    }

    resetBtn.addEventListener("click", () => {
      for (const ref of sliderRefs) {
        ref.syncControlUI(initialValues[ref.inp.id]);
      }
      if (plotRefs) plotRefs.hoverIdx = null;
      recompute({ animate: true });
    });

    recompute({ animate: false });
    return card;
  }

  // ==========================================================================
  // 2. Chart Widget (Bar, Line, Area, Donut — Pure SVG + Interactive Readout)
  // ==========================================================================

  function normalizeChartData(spec) {
    let labels = Array.isArray(spec.labels) ? spec.labels.map((l) => String(l ?? "")) : [];
    let series = [];

    if (Array.isArray(spec.series) && spec.series.length > 0) {
      series = spec.series.map((s, idx) => ({
        name: String(s?.name || `Series ${idx + 1}`),
        values: Array.isArray(s?.values) ? s.values.map((v) => Number(v)) : [],
        color: sanitizeColor(s?.color, idx),
        perPointColors: null,
      }));
    } else if (Array.isArray(spec.data) && spec.data.length > 0) {
      labels = spec.data.map((d, idx) => String(d?.label ?? d?.name ?? `${idx + 1}`));
      series = [
        {
          name: String(spec.seriesName || spec.title || "Value"),
          values: spec.data.map((d) => Number(d?.value ?? 0)),
          color: sanitizeColor(spec.color, 0),
          perPointColors: spec.data.map((d, idx) => sanitizeColor(d?.color, idx)),
        },
      ];
    }

    if (labels.length === 0 && series.length > 0) {
      const maxLen = Math.max(...series.map((s) => s.values.length), 0);
      labels = Array.from({ length: maxLen }, (_, i) => String(i + 1));
    }

    const rawVariant = String(spec.variant || spec.chartType || spec.kind || "bar").toLowerCase();
    const variant = ["bar", "line", "area", "donut"].includes(rawVariant) ? rawVariant : "bar";

    return {
      variant,
      labels,
      series,
      unit: typeof spec.unit === "string" ? spec.unit : "",
      unitPosition: spec.unitPosition || "",
      decimals: typeof spec.decimals === "number" ? spec.decimals : null,
      format: spec.format || "",
    };
  }

  function truncateChartLabel(str, maxChars = 10) {
    const s = String(str ?? "").trim();
    return s.length > maxChars ? `${s.slice(0, maxChars - 1)}…` : s;
  }

  function renderChart(spec, opts) {
    const { card, bodyMount } = createCardShell(spec, opts);
    const data = normalizeChartData(spec);

    if (data.labels.length === 0 || data.series.length === 0) {
      bodyMount.appendChild(el("div", { className: "lui-empty-note", text: "No chart data provided." }));
      return card;
    }

    if (data.variant === "donut") {
      return renderDonutChart(card, bodyMount, data, spec.title || "Donut chart");
    }

    const hiddenSeries = new Set();
    let activeIdx = null;

    const readoutEl = el("div", { className: "lui-chart-readout" });
    const svg = svgEl("svg", {
      class: "lui-chart-svg",
      viewBox: "0 0 320 172",
      role: "img",
      "aria-label": spec.title || "Interactive chart",
    });

    const chartWrap = el(
      "div",
      "lui-chart-wrap",
      el("div", "lui-chart-top", el("span", { className: "lui-chart-caption", text: data.unit ? data.unit : "" }), readoutEl),
      svg,
    );

    const legendWrap = el("div", "lui-chart-legend");
    const legendSwatchCls = data.variant === "bar" ? "lui-legend-swatch" : "lui-legend-swatch is-line";
    if (data.series.length > 1) {
      data.series.forEach((s, sIdx) => {
        const btn = el(
          "button",
          {
            type: "button",
            className: "lui-legend-item",
            "aria-pressed": "true",
            onClick: () => {
              if (hiddenSeries.has(sIdx)) {
                hiddenSeries.delete(sIdx);
                btn.classList.remove("is-hidden");
                btn.setAttribute("aria-pressed", "true");
              } else if (data.series.length - hiddenSeries.size > 1) {
                hiddenSeries.add(sIdx);
                btn.classList.add("is-hidden");
                btn.setAttribute("aria-pressed", "false");
              }
              draw();
            },
          },
          el("span", { className: legendSwatchCls, style: { background: s.color } }),
          s.name,
        );
        legendWrap.appendChild(btn);
      });
      chartWrap.appendChild(legendWrap);
    }

    bodyMount.appendChild(chartWrap);

    function updateReadout(catIdx) {
      clearNode(readoutEl);
      const visible = data.series.map((s, idx) => ({ s, idx })).filter(({ idx }) => !hiddenSeries.has(idx));
      if (catIdx === null || catIdx === undefined || catIdx < 0 || catIdx >= data.labels.length) {
        readoutEl.textContent = "";
        return;
      }
      const label = data.labels[catIdx];
      readoutEl.appendChild(el("span", { text: `${label}: ` }));
      visible.forEach(({ s, idx }, vIdx) => {
        const val = s.values[catIdx];
        const formatted = formatValue(val, {
          unit: data.unit,
          unitPosition: data.unitPosition,
          decimals: data.decimals,
          format: data.format,
        });
        if (vIdx > 0) readoutEl.appendChild(el("span", { text: " · " }));
        if (visible.length > 1) {
          readoutEl.appendChild(
            el("span", {
              style: { color: s.perPointColors?.[catIdx] || s.color },
              text: `${s.name} ${formatted}`,
            }),
          );
        } else {
          readoutEl.appendChild(el("span", { text: formatted }));
        }
      });
    }

    function draw() {
      clearNode(svg);
      const visible = data.series.map((s, idx) => ({ s, idx })).filter(({ idx }) => !hiddenSeries.has(idx));
      const allVals = [];
      for (const { s } of visible) {
        for (let i = 0; i < data.labels.length; i++) {
          const v = s.values[i];
          if (Number.isFinite(v)) allVals.push(v);
        }
      }
      if (allVals.length === 0) {
        readoutEl.textContent = "—";
        return;
      }

      let minY = Math.min(...allVals);
      let maxY = Math.max(...allVals);
      if (data.variant === "bar" && minY > 0) minY = 0;
      if (minY > 0 && maxY > 0 && minY / maxY < 0.25) minY = 0;
      if (Math.abs(maxY - minY) < 1e-9) {
        minY = minY === 0 ? 0 : minY - 1;
        maxY = maxY + 1;
      }

      const W = 320;
      const H = 172;
      const padL = 42;
      const padR = 12;
      const padT = 8;
      const padB = 26;
      const plotW = W - padL - padR;
      const plotH = H - padT - padB;
      const nCats = data.labels.length;

      const yToPx = (y) => padT + ((maxY - y) / (maxY - minY)) * plotH;

      // Gridlines & Y labels
      const ticks = [minY, (minY + maxY) / 2, maxY];
      for (const tv of ticks) {
        const py = yToPx(tv);
        svg.appendChild(
          svgEl("line", {
            x1: padL,
            x2: W - padR,
            y1: py.toFixed(1),
            y2: py.toFixed(1),
            stroke: "var(--lui-grid)",
            "stroke-width": "1",
          }),
        );
        svg.appendChild(
          svgEl(
            "text",
            { x: padL - 6, y: (py + 3).toFixed(1), "text-anchor": "end", class: "lui-svg-label" },
            formatCompactTick(tv, data.unit, data.unitPosition),
          ),
        );
      }

      if (data.variant === "bar") {
        const catSlot = plotW / nCats;
        const groupPad = Math.min(10, catSlot * 0.2);
        const groupW = Math.max(4, catSlot - groupPad * 2);
        const subGap = visible.length > 1 ? 2 : 0;
        const barW = Math.max(3, (groupW - subGap * (visible.length - 1)) / visible.length);
        const baselineY = yToPx(Math.max(minY, Math.min(maxY, 0)));

        const labelStep = nCats > 6 ? Math.ceil(nCats / 5) : 1;

        for (let c = 0; c < nCats; c++) {
          const slotX = padL + c * catSlot;
          const isActive = activeIdx === c;
          const dimOthers = activeIdx !== null && !isActive;

          visible.forEach(({ s }, vIdx) => {
            const val = s.values[c];
            if (!Number.isFinite(val)) return;
            const bx = slotX + groupPad + vIdx * (barW + subGap);
            const yPx = yToPx(val);
            const top = Math.min(yPx, baselineY);
            const height = Math.max(2, Math.abs(baselineY - yPx));
            const fill = (visible.length === 1 && s.perPointColors?.[c]) || s.color;
            const bar = svgEl("rect", {
              x: bx.toFixed(1),
              y: top.toFixed(1),
              width: barW.toFixed(1),
              height: height.toFixed(1),
              rx: Math.min(2, barW / 2).toFixed(1),
              fill,
              opacity: dimOthers ? "0.35" : "0.92",
              class: "lui-svg-bar",
            });
            svg.appendChild(bar);
          });

          if (c % labelStep === 0 || c === nCats - 1) {
            svg.appendChild(
              svgEl(
                "text",
                {
                  x: (slotX + catSlot / 2).toFixed(1),
                  y: H - 7,
                  "text-anchor": "middle",
                  class: "lui-svg-label",
                },
                truncateChartLabel(data.labels[c], nCats > 5 ? 6 : 10),
              ),
            );
          }

          // Invisible hit column for effortless hover + keyboard focus
          const hit = svgEl("rect", {
            x: slotX.toFixed(1),
            y: padT,
            width: catSlot.toFixed(1),
            height: plotH,
            fill: "transparent",
            tabindex: "0",
            role: "button",
            "aria-label": `${data.labels[c]}`,
            style: "cursor: pointer; outline: none;",
          });
          const activate = () => {
            if (activeIdx !== c) {
              activeIdx = c;
              draw();
            }
          };
          hit.addEventListener("mouseenter", activate);
          hit.addEventListener("focus", activate);
          hit.addEventListener("mouseleave", () => {
            if (activeIdx === c) {
              activeIdx = null;
              draw();
            }
          });
          svg.appendChild(hit);
        }
      } else {
        // Line or Area
        const isArea = data.variant === "area";
        const xInset = nCats > 1 ? 7 : 0;
        const xForCat = (c) =>
          nCats === 1 ? padL + plotW / 2 : padL + xInset + (c / (nCats - 1)) * (plotW - xInset * 2);
        const defs = svgEl("defs");
        svg.appendChild(defs);

        const labelStep = nCats > 6 ? Math.ceil(nCats / 5) : 1;
        for (let c = 0; c < nCats; c++) {
          if (c % labelStep === 0 || c === nCats - 1) {
            const anchor = c === 0 ? "start" : c === nCats - 1 ? "end" : "middle";
            svg.appendChild(
              svgEl(
                "text",
                { x: xForCat(c).toFixed(1), y: H - 7, "text-anchor": anchor, class: "lui-svg-label" },
                truncateChartLabel(data.labels[c], nCats > 5 ? 6 : 10),
              ),
            );
          }
        }

        if (activeIdx !== null) {
          const gx = xForCat(activeIdx);
          svg.appendChild(
            svgEl("line", {
              x1: gx.toFixed(1),
              x2: gx.toFixed(1),
              y1: padT,
              y2: padT + plotH,
              stroke: "var(--text-muted)",
              "stroke-width": "1",
              "stroke-dasharray": "2 2",
              opacity: "0.45",
            }),
          );
        }

        visible.forEach(({ s, idx }) => {
          const pts = [];
          for (let c = 0; c < nCats; c++) {
            const v = s.values[c];
            if (Number.isFinite(v)) {
              pts.push({ c, x: xForCat(c), y: yToPx(v) });
            }
          }
          if (pts.length === 0) return;

          if (pts.length >= 2) {
            const lineD = pts
              .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
              .join(" ");

            if (isArea) {
              const gid = `lui-area-${idx}-${Math.random().toString(36).slice(2, 7)}`;
              defs.appendChild(
                svgEl(
                  "linearGradient",
                  { id: gid, x1: "0", y1: "0", x2: "0", y2: "1" },
                  svgEl("stop", { offset: "0%", "stop-color": s.color, "stop-opacity": "0.07" }),
                  svgEl("stop", { offset: "100%", "stop-color": s.color, "stop-opacity": "0.0" }),
                ),
              );
              const baseY = (padT + plotH).toFixed(1);
              svg.appendChild(
                svgEl("path", {
                  d: `${lineD} L${pts[pts.length - 1].x.toFixed(1)},${baseY} L${pts[0].x.toFixed(1)},${baseY} Z`,
                  fill: `url(#${gid})`,
                }),
              );
            }

            svg.appendChild(
              svgEl("path", {
                d: lineD,
                fill: "none",
                stroke: s.color,
                "stroke-width": "1.75",
                "stroke-linecap": "round",
                "stroke-linejoin": "round",
              }),
            );
          }

          for (const p of pts) {
            const isActive = activeIdx === p.c;
            if (!isActive && nCats > 8) continue;
            svg.appendChild(
              svgEl("circle", {
                cx: p.x.toFixed(1),
                cy: p.y.toFixed(1),
                r: isActive ? "3.8" : "2",
                fill: "var(--surface-card)",
                stroke: s.color,
                "stroke-width": isActive ? "1.8" : "1.35",
                class: "lui-svg-point",
              }),
            );
          }
        });

        // Interactive hover hit strips
        const sliceW = plotW / Math.max(1, nCats - 1);
        for (let c = 0; c < nCats; c++) {
          const cx = xForCat(c);
          const hx = Math.max(padL, cx - sliceW / 2);
          const hw = Math.min(padL + plotW, cx + sliceW / 2) - hx;
          const hit = svgEl("rect", {
            x: hx.toFixed(1),
            y: padT,
            width: Math.max(4, hw).toFixed(1),
            height: plotH,
            fill: "transparent",
            tabindex: "0",
            role: "button",
            "aria-label": `${data.labels[c]}`,
            style: "cursor: crosshair; outline: none;",
          });
          const activate = () => {
            if (activeIdx !== c) {
              activeIdx = c;
              draw();
            }
          };
          hit.addEventListener("mouseenter", activate);
          hit.addEventListener("focus", activate);
          hit.addEventListener("mouseleave", () => {
            if (activeIdx === c) {
              activeIdx = null;
              draw();
            }
          });
          svg.appendChild(hit);
        }
      }

      updateReadout(activeIdx);
    }

    draw();
    return card;
  }

  function renderDonutChart(card, bodyMount, data, titleLabel = "Donut chart") {
    const firstSeries = data.series[0];
    const items = data.labels.map((label, idx) => {
      const val = Math.max(0, Number(firstSeries.values[idx]) || 0);
      return {
        label,
        value: val,
        color: firstSeries.perPointColors?.[idx] || sanitizeColor(null, idx),
      };
    });

    const total = items.reduce((acc, it) => acc + it.value, 0);
    if (total <= 0) {
      bodyMount.appendChild(el("div", { className: "lui-empty-note", text: "No positive donut values provided." }));
      return card;
    }

    let activeIdx = null;
    const centerVal = el("div", { className: "lui-donut-center-val" });
    const centerLbl = el("div", { className: "lui-donut-center-lbl" });
    const svg = svgEl("svg", {
      viewBox: "0 0 160 160",
      width: "148",
      height: "148",
      class: "lui-chart-svg",
      role: "img",
      "aria-label": String(titleLabel || "Donut chart"),
    });

    const listEl = el("div", "lui-donut-list");
    const rowBtns = [];

    function updateCenter() {
      if (activeIdx !== null && items[activeIdx]) {
        const it = items[activeIdx];
        const pct = Math.round((it.value / total) * 100);
        centerVal.textContent = `${pct}%`;
        centerLbl.textContent = it.label;
      } else {
        centerVal.textContent = formatValue(total, {
          unit: data.unit,
          unitPosition: data.unitPosition,
          decimals: data.decimals,
          format: data.format,
        });
        centerLbl.textContent = "Total";
      }
    }

    function drawDonut() {
      clearNode(svg);
      const cx = 80;
      const cy = 80;
      const r = 60;
      const circ = 2 * Math.PI * r;
      const positiveCount = items.filter((it) => it.value > 0).length;
      let offset = 0;

      items.forEach((it, idx) => {
        if (it.value <= 0) return;
        const frac = it.value / total;
        const dash = frac * circ;
        const gap = positiveCount > 1 ? Math.min(2, dash * 0.2) : 0;
        const segLen = Math.max(0.5, dash - gap);
        const isActive = activeIdx === idx;
        const dimmed = activeIdx !== null && !isActive;

        const seg = svgEl("circle", {
          cx,
          cy,
          r,
          fill: "none",
          stroke: it.color,
          "stroke-width": isActive ? "13.5" : "11",
          "stroke-dasharray": `${segLen.toFixed(2)} ${Math.max(0, circ - segLen).toFixed(2)}`,
          "stroke-dashoffset": (-offset).toFixed(2),
          transform: `rotate(-90 ${cx} ${cy})`,
          opacity: dimmed ? "0.38" : "1",
          style: "cursor: pointer; transition: stroke-width 140ms ease, opacity 140ms ease;",
        });

        seg.addEventListener("mouseenter", () => {
          activeIdx = idx;
          drawDonut();
        });
        seg.addEventListener("mouseleave", () => {
          activeIdx = null;
          drawDonut();
        });
        svg.appendChild(seg);
        offset += dash;
      });

      rowBtns.forEach((btn, idx) => {
        btn.classList.toggle("is-active", activeIdx === idx);
      });
      updateCenter();
    }

    items.forEach((it, idx) => {
      const formattedVal = formatValue(it.value, {
        unit: data.unit,
        unitPosition: data.unitPosition,
        decimals: data.decimals,
        format: data.format,
      });
      const row = el(
        "button",
        {
          type: "button",
          className: "lui-donut-row",
          onMouseenter: () => {
            activeIdx = idx;
            drawDonut();
          },
          onMouseleave: () => {
            activeIdx = null;
            drawDonut();
          },
          onFocus: () => {
            activeIdx = idx;
            drawDonut();
          },
          onBlur: () => {
            activeIdx = null;
            drawDonut();
          },
        },
        el("span", "lui-donut-row-left", el("span", { className: "lui-legend-swatch", style: { background: it.color } }), el("span", { className: "lui-donut-row-name", text: it.label })),
        el("span", { className: "lui-donut-row-val", text: formattedVal }),
      );
      rowBtns.push(row);
      listEl.appendChild(row);
    });

    const svgWrap = el("div", "lui-donut-svg-wrap", svg, el("div", "lui-donut-center", centerVal, centerLbl));
    bodyMount.appendChild(el("div", "lui-donut-layout", svgWrap, listEl));
    drawDonut();
    return card;
  }

  // ==========================================================================
  // 3. Quiz Widget
  // ==========================================================================

  function normalizeQuizQuestions(spec) {
    if (Array.isArray(spec.questions) && spec.questions.length > 0) {
      return spec.questions.map((q) => ({
        prompt: String(q?.prompt || q?.question || ""),
        options: Array.isArray(q?.options) ? q.options.map((o) => String(o ?? "")) : [],
        correctIndex: Number.isInteger(q?.correctIndex) ? q.correctIndex : Number(q?.answer ?? 0) || 0,
        explanation: typeof q?.explanation === "string" ? q.explanation : "",
        hint: typeof q?.hint === "string" ? q.hint : "",
      }));
    }
    if ((spec.prompt || spec.question) && Array.isArray(spec.options)) {
      return [
        {
          prompt: String(spec.prompt || spec.question),
          options: spec.options.map((o) => String(o ?? "")),
          correctIndex: Number.isInteger(spec.correctIndex) ? spec.correctIndex : Number(spec.answer ?? 0) || 0,
          explanation: typeof spec.explanation === "string" ? spec.explanation : "",
          hint: typeof spec.hint === "string" ? spec.hint : "",
        },
      ];
    }
    return [];
  }

  function renderQuiz(spec, opts) {
    const { card, bodyMount } = createCardShell(spec, opts);
    const allQuestions = normalizeQuizQuestions(spec);

    if (allQuestions.length === 0) {
      bodyMount.appendChild(el("div", { className: "lui-empty-note", text: "No quiz questions provided." }));
      return card;
    }

    let activeIndices = allQuestions.map((_, i) => i);
    let cursor = 0;
    let showSummary = false;
    const answers = new Map(); // origIdx -> chosenIdx
    const hintsOpen = new Set();

    const stage = el("div", { style: { display: "flex", flexDirection: "column", gap: "11px" } });
    bodyMount.appendChild(stage);

    function renderQuizStage() {
      clearNode(stage);

      if (showSummary) {
        const total = activeIndices.length;
        let correctCount = 0;
        const missedIndices = [];
        for (const origIdx of activeIndices) {
          const q = allQuestions[origIdx];
          if (answers.get(origIdx) === q.correctIndex) {
            correctCount++;
          } else {
            missedIndices.push(origIdx);
          }
        }
        const pct = total > 0 ? Math.round((correctCount / total) * 100) : 0;
        const msg =
          pct === 100
            ? "Clean sweep — every question answered accurately."
            : pct >= 70
              ? "Strong grasp. Review any missed concepts below if helpful."
              : "Good practice round. Try retrying missed questions to lock it in.";

        const summaryActions = el("div", "lui-btn-group");
        summaryActions.appendChild(
          el(
            "button",
            {
              type: "button",
              className: "lui-tonal-btn",
              onClick: () => {
                showSummary = false;
                cursor = 0;
                renderQuizStage();
              },
            },
            "Review answers",
          ),
        );
        if (missedIndices.length > 0) {
          summaryActions.appendChild(
            el(
              "button",
              {
                type: "button",
                className: "lui-tonal-btn is-primary",
                onClick: () => {
                  activeIndices = missedIndices;
                  for (const idx of missedIndices) answers.delete(idx);
                  showSummary = false;
                  cursor = 0;
                  renderQuizStage();
                },
              },
              `Retry missed (${missedIndices.length})`,
            ),
          );
        }
        summaryActions.appendChild(
          el(
            "button",
            {
              type: "button",
              className: "lui-ghost-btn",
              onClick: () => {
                activeIndices = allQuestions.map((_, i) => i);
                answers.clear();
                hintsOpen.clear();
                showSummary = false;
                cursor = 0;
                renderQuizStage();
              },
            },
            iconSvg("reset", 12),
            "Restart",
          ),
        );

        stage.appendChild(
          el(
            "div",
            "lui-quiz-summary",
            el("div", { className: "lui-quiz-score-big", text: `${correctCount} / ${total} (${pct}%)` }),
            el("div", { className: "lui-subtitle", text: msg }),
            summaryActions,
          ),
        );
        return;
      }

      const origIdx = activeIndices[cursor];
      const q = allQuestions[origIdx];
      const chosen = answers.has(origIdx) ? answers.get(origIdx) : null;
      const isAnswered = chosen !== null;

      let answeredCorrectly = 0;
      for (const idx of activeIndices) {
        if (answers.get(idx) === allQuestions[idx].correctIndex) answeredCorrectly++;
      }

      const progressPct = ((cursor + (isAnswered ? 1 : 0)) / activeIndices.length) * 100;
      const metaLeft = el("span", { text: `Question ${cursor + 1} of ${activeIndices.length}` });
      const metaRight = el("span", { text: `${answeredCorrectly} of ${activeIndices.length} correct` });

      stage.appendChild(el("div", "lui-progress-meta", metaLeft, metaRight));
      stage.appendChild(
        el(
          "div",
          "lui-progress-track",
          el("div", {
            className: `lui-progress-fill${answers.size === activeIndices.length ? " is-complete" : ""}`,
            style: { width: `${progressPct.toFixed(1)}%` },
          }),
        ),
      );

      stage.appendChild(el("div", { className: "lui-quiz-prompt", text: q.prompt }));

      if (q.hint) {
        const hintShown = hintsOpen.has(origIdx);
        const hintBtn = el(
          "button",
          {
            type: "button",
            className: `lui-ghost-btn${hintShown ? " is-active" : ""}`,
            style: { alignSelf: "flex-start" },
            onClick: () => {
              if (hintsOpen.has(origIdx)) hintsOpen.delete(origIdx);
              else hintsOpen.add(origIdx);
              renderQuizStage();
            },
          },
          iconSvg("lightbulb", 13),
          hintShown ? "Hide hint" : "Show hint",
        );
        stage.appendChild(hintBtn);
        if (hintShown) {
          stage.appendChild(el("div", { className: "lui-quiz-hint-box", text: q.hint }));
        }
      }

      const optsList = el("div", "lui-quiz-options");
      q.options.forEach((optText, oIdx) => {
        const isCorrectOpt = oIdx === q.correctIndex;
        const isChosenOpt = chosen === oIdx;
        let cls = "lui-quiz-opt";
        let trailingIcon = null;
        if (isAnswered) {
          if (isCorrectOpt) {
            cls += " is-correct";
            trailingIcon = el("span", "lui-quiz-opt-icon", iconSvg("check", 14));
          } else if (isChosenOpt) {
            cls += " is-wrong";
            trailingIcon = el("span", "lui-quiz-opt-icon", iconSvg("x", 14));
          } else {
            cls += " is-dimmed";
          }
        }
        const letter = String.fromCharCode(65 + (oIdx % 26));
        const btn = el(
          "button",
          {
            type: "button",
            className: cls,
            disabled: isAnswered,
            onClick: () => {
              answers.set(origIdx, oIdx);
              renderQuizStage();
            },
          },
          el("span", "lui-quiz-opt-left", el("span", { className: "lui-quiz-letter", text: `${letter}.` }), el("span", { text: optText })),
          trailingIcon,
        );
        optsList.appendChild(btn);
      });
      stage.appendChild(optsList);

      if (isAnswered && q.explanation) {
        stage.appendChild(el("div", { className: "lui-quiz-explanation", text: q.explanation }));
      }

      const prevBtn = el(
        "button",
        {
          type: "button",
          className: "lui-ghost-btn",
          disabled: cursor === 0,
          onClick: () => {
            if (cursor > 0) {
              cursor--;
              renderQuizStage();
            }
          },
        },
        iconSvg("chevronLeft", 13),
        "Prev",
      );

      const isLast = cursor === activeIndices.length - 1;
      const nextBtn = el(
        "button",
        {
          type: "button",
          className: isAnswered ? "lui-tonal-btn lui-quiz-next is-primary" : "lui-tonal-btn lui-quiz-next",
          onClick: () => {
            if (!isLast) {
              cursor++;
              renderQuizStage();
            } else {
              showSummary = true;
              renderQuizStage();
            }
          },
        },
        isLast ? "See score" : "Next",
        isLast ? null : iconSvg("chevronRight", 13),
      );

      if (activeIndices.length > 1 || isAnswered) {
        stage.appendChild(el("div", "lui-quiz-nav", prevBtn, nextBtn));
      }
    }

    renderQuizStage();
    return card;
  }

  // ==========================================================================
  // 4. Flashcards Widget
  // ==========================================================================

  function renderFlashcards(spec, opts) {
    const rawCards = Array.isArray(spec.cards) ? spec.cards : [];
    const cards = rawCards.map((c) => ({
      front: String(c?.front ?? c?.question ?? ""),
      back: String(c?.back ?? c?.answer ?? ""),
      hint: typeof c?.hint === "string" ? c.hint : "",
    }));

    const { card, headerActions, bodyMount } = createCardShell(spec, {
      ...opts,
      hasHeaderActions: cards.length > 1,
    });

    if (cards.length === 0) {
      bodyMount.appendChild(el("div", { className: "lui-empty-note", text: "No flashcards provided." }));
      return card;
    }

    let order = cards.map((_, i) => i);
    let idx = 0;
    let flipped = false;
    let showHint = false;
    const mastered = new Set();

    const shuffleBtn = el(
      "button",
      {
        type: "button",
        className: "lui-ghost-btn",
        title: "Shuffle deck",
        "aria-label": "Shuffle deck",
        onClick: () => {
          for (let i = order.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [order[i], order[j]] = [order[j], order[i]];
          }
          idx = 0;
          flipped = false;
          showHint = false;
          renderDeck();
        },
      },
      iconSvg("shuffle", 12),
      "Shuffle",
    );
    if (cards.length > 1) headerActions.appendChild(shuffleBtn);

    const stage = el("div", { style: { display: "flex", flexDirection: "column", gap: "10px" } });
    bodyMount.appendChild(stage);

    function renderDeck() {
      clearNode(stage);

      const curCardId = order[idx];
      const item = cards[curCardId];
      const isMastered = mastered.has(curCardId);

      stage.appendChild(
        el(
          "div",
          "lui-progress-meta",
          el("span", { text: `${idx + 1} of ${order.length}` }),
          el("span", { text: `${mastered.size} mastered` }),
        ),
      );

      const sideTag = el("div", {
        className: "lui-flashcard-side-tag",
        text: flipped ? "Answer" : "Prompt",
      });

      const bodyNode = el("div", {
        className: flipped ? "lui-flashcard-body-back" : "lui-flashcard-body-front",
        text: flipped ? item.back : item.front,
      });

      const cueLeft = el("span", { text: flipped ? "Tap to see prompt" : "Space to flip" });
      const cueChildren = [cueLeft];

      if (!flipped && item.hint) {
        const hintToggle = el(
          "button",
          {
            type: "button",
            className: `lui-ghost-btn${showHint ? " is-active" : ""}`,
            onClick: (ev) => {
              ev.stopPropagation();
              showHint = !showHint;
              renderDeck();
            },
          },
          iconSvg("lightbulb", 12),
          showHint ? "Hide hint" : "Hint",
        );
        cueChildren.push(hintToggle);
      }

      const cardChildren = [sideTag, bodyNode];
      if (!flipped && item.hint && showHint) {
        cardChildren.push(el("div", { className: "lui-quiz-hint-box", text: item.hint }));
      }
      cardChildren.push(el("div", "lui-flashcard-cue", cueChildren));

      const surface = el(
        "button",
        {
          type: "button",
          className: `lui-flashcard-surface${flipped ? " is-flipped" : ""}`,
          "aria-label": flipped ? `Answer: ${item.back}. Click to flip.` : `Prompt: ${item.front}. Click to flip.`,
          onClick: () => {
            flipped = !flipped;
            renderDeck();
          },
          onKeydown: (ev) => {
            if (ev.key === "ArrowLeft" && idx > 0) {
              ev.preventDefault();
              idx--;
              flipped = false;
              showHint = false;
              renderDeck();
            } else if (ev.key === "ArrowRight" && idx < order.length - 1) {
              ev.preventDefault();
              idx++;
              flipped = false;
              showHint = false;
              renderDeck();
            }
          },
        },
        cardChildren,
      );
      stage.appendChild(surface);

      const prevBtn = el(
        "button",
        {
          type: "button",
          className: "lui-ghost-btn lui-flashcard-icon-btn",
          disabled: idx === 0,
          title: "Previous card",
          "aria-label": "Previous card",
          onClick: () => {
            if (idx > 0) {
              idx--;
              flipped = false;
              showHint = false;
              renderDeck();
            }
          },
        },
        iconSvg("chevronLeft", 13),
      );

      const flipBtn = el(
        "button",
        {
          type: "button",
          className: "lui-ghost-btn",
          onClick: () => {
            flipped = !flipped;
            renderDeck();
          },
        },
        "Flip",
      );

      const nextBtn = el(
        "button",
        {
          type: "button",
          className: "lui-ghost-btn lui-flashcard-icon-btn",
          disabled: idx >= order.length - 1,
          title: "Next card",
          "aria-label": "Next card",
          onClick: () => {
            if (idx < order.length - 1) {
              idx++;
              flipped = false;
              showHint = false;
              renderDeck();
            }
          },
        },
        iconSvg("chevronRight", 13),
      );

      const reviewAgainBtn = el(
        "button",
        {
          type: "button",
          className: "lui-ghost-btn",
          title: "Review again",
          "aria-label": "Review again",
          onClick: () => {
            mastered.delete(curCardId);
            if (idx < order.length - 1) idx++;
            flipped = false;
            showHint = false;
            renderDeck();
          },
        },
        "Again",
      );

      const gotItBtn = el(
        "button",
        {
          type: "button",
          className: `lui-tonal-btn${isMastered ? " is-success" : " is-primary"}`,
          onClick: () => {
            if (isMastered) {
              mastered.delete(curCardId);
            } else {
              mastered.add(curCardId);
              if (idx < order.length - 1) {
                idx++;
                flipped = false;
                showHint = false;
              }
            }
            renderDeck();
          },
        },
        iconSvg("check", 12),
        isMastered ? "Mastered" : "Got it",
      );

      stage.appendChild(
        el(
          "div",
          "lui-flashcard-controls",
          el("div", "lui-btn-group", prevBtn, flipBtn, nextBtn),
          el("div", "lui-btn-group", reviewAgainBtn, gotItBtn),
        ),
      );
    }

    renderDeck();
    return card;
  }

  // ==========================================================================
  // 5. Compare Matrix Widget
  // ==========================================================================

  function renderCompare(spec, opts) {
    const rawItems = Array.isArray(spec.items)
      ? spec.items
      : Array.isArray(spec.columns)
        ? spec.columns.map((c) => (typeof c === "string" ? { name: c } : c))
        : [];
    const items = rawItems.map((it, i) => ({
      name: String(it?.name || it?.title || `Option ${i + 1}`),
      summary: typeof it?.summary === "string" ? it.summary : "",
      highlight: Boolean(it?.highlight),
    }));
    const rows = Array.isArray(spec.rows) ? spec.rows : [];

    const { card, headerActions, bodyMount } = createCardShell(spec, {
      ...opts,
      hasHeaderActions: rows.length > 0 && items.length > 1,
    });

    if (items.length === 0 || rows.length === 0) {
      bodyMount.appendChild(el("div", { className: "lui-empty-note", text: "No comparison entries provided." }));
      return card;
    }

    let diffOnly = false;
    const diffBtn = el(
      "button",
      {
        type: "button",
        className: "lui-ghost-btn",
        "aria-pressed": "false",
        onClick: () => {
          diffOnly = !diffOnly;
          diffBtn.classList.toggle("is-active", diffOnly);
          diffBtn.setAttribute("aria-pressed", String(diffOnly));
          renderMatrix();
        },
      },
      "Differences only",
    );
    if (items.length > 1) headerActions.appendChild(diffBtn);

    const scrollWrap = el("div", "lui-compare-scroll");
    bodyMount.appendChild(scrollWrap);

    function normalizeRowValues(row) {
      if (Array.isArray(row?.values)) {
        return items.map((_, i) => String(row.values[i] ?? "—"));
      }
      if (row?.values && typeof row.values === "object") {
        return items.map((it) => String(row.values[it.name] ?? "—"));
      }
      return items.map(() => "—");
    }

    function rowHasDifference(vals) {
      const normalized = vals.map((v) => v.trim().toLowerCase());
      return new Set(normalized).size > 1;
    }

    function renderMatrix() {
      clearNode(scrollWrap);
      const activeRows = rows
        .map((r) => ({ feature: String(r?.feature || r?.label || ""), values: normalizeRowValues(r) }))
        .filter((r) => !diffOnly || rowHasDifference(r.values));

      if (activeRows.length === 0) {
        scrollWrap.appendChild(el("div", { className: "lui-empty-note", text: "All compared attributes are identical." }));
        return;
      }

      const theadRow = el("tr", {}, el("th", { className: "is-feature-col", text: "Feature" }));
      for (const it of items) {
        const th = el("th", { className: it.highlight ? "is-highlight" : "" }, el("div", { text: it.name }));
        if (it.summary) {
          th.appendChild(el("div", { className: "lui-compare-col-sub", text: it.summary }));
        }
        theadRow.appendChild(th);
      }

      const tbody = el("tbody");
      for (const r of activeRows) {
        const tr = el("tr", {}, el("td", { text: r.feature }));
        r.values.forEach((val, idx) => {
          const isHl = Boolean(items[idx]?.highlight);
          tr.appendChild(el("td", { className: isHl ? "is-highlight" : "", text: val }));
        });
        tbody.appendChild(tr);
      }

      scrollWrap.appendChild(el("table", "lui-compare-table", el("thead", {}, theadRow), tbody));
    }

    renderMatrix();
    return card;
  }

  // ==========================================================================
  // 6. Checklist / Steps Widget
  // ==========================================================================

  function renderChecklist(spec, opts) {
    const rawItems = Array.isArray(spec.items) ? spec.items : Array.isArray(spec.steps) ? spec.steps : [];
    const { card, bodyMount } = createCardShell(spec, opts);

    if (rawItems.length === 0) {
      bodyMount.appendChild(el("div", { className: "lui-empty-note", text: "No checklist items provided." }));
      return card;
    }

    const itemsState = rawItems.map((it, idx) =>
      typeof it === "string"
        ? { id: `item-${idx}`, label: it, detail: "", group: "", checked: false, expanded: false }
        : {
            id: String(it?.id || `item-${idx}`),
            label: String(it?.label || it?.title || it?.text || `Step ${idx + 1}`),
            detail: typeof it?.detail === "string" ? it.detail : "",
            group: typeof it?.group === "string" ? it.group.trim() : typeof it?.section === "string" ? it.section.trim() : "",
            checked: Boolean(it?.checked),
            expanded: false,
          },
    );

    const progressLabel = typeof spec.progressLabel === "string" && spec.progressLabel.trim() ? spec.progressLabel.trim() : "";
    const progressUnit = typeof spec.progressUnit === "string" && spec.progressUnit.trim() ? spec.progressUnit.trim() : "";

    const progressMeta = el("div", "lui-progress-meta");
    const progressFill = el("div", "lui-progress-fill is-emerald");
    const listWrap = el("div", "lui-checklist");

    bodyMount.appendChild(progressMeta);
    bodyMount.appendChild(el("div", "lui-progress-track is-rounded", progressFill));
    bodyMount.appendChild(listWrap);

    function renderItems() {
      clearNode(listWrap);
      const done = itemsState.filter((it) => it.checked).length;
      const pct = (done / itemsState.length) * 100;

      clearNode(progressMeta);
      if (progressLabel) {
        progressMeta.appendChild(el("span", { className: "lui-progress-title", text: progressLabel }));
        progressMeta.appendChild(
          el("span", {
            text: progressUnit ? `${done}/${itemsState.length} ${progressUnit}` : `${done}/${itemsState.length}`,
          }),
        );
      } else {
        progressMeta.appendChild(el("span", { text: `${done} of ${itemsState.length} completed` }));
        progressMeta.appendChild(el("span", { text: `${Math.round(pct)}%` }));
      }
      progressFill.style.width = `${pct.toFixed(1)}%`;
      progressFill.classList.toggle("is-complete", done === itemsState.length);

      let lastGroup = null;
      itemsState.forEach((it) => {
        if (it.group && it.group !== lastGroup) {
          lastGroup = it.group;
          listWrap.appendChild(el("div", { className: "lui-check-group-heading", text: it.group }));
        }
        const checkBtn = el(
          "button",
          {
            type: "button",
            className: "lui-checkbox-btn",
            role: "checkbox",
            "aria-checked": String(it.checked),
            "aria-label": it.label,
            onClick: () => {
              it.checked = !it.checked;
              renderItems();
            },
          },
          checkboxIconSvg(it.checked),
        );

        const labelBtn = el("button", {
          type: "button",
          className: "lui-check-label-btn",
          text: it.label,
          onClick: () => {
            it.checked = !it.checked;
            renderItems();
          },
        });

        const rowChildren = [checkBtn, labelBtn];
        if (it.detail) {
          const expandBtn = el(
            "button",
            {
              type: "button",
              className: "lui-ghost-btn",
              style: { height: "20px", padding: "0 4px" },
              "aria-expanded": String(it.expanded),
              "aria-label": it.expanded ? "Hide details" : "Show details",
              onClick: () => {
                it.expanded = !it.expanded;
                renderItems();
              },
            },
            iconSvg(it.expanded ? "chevronUp" : "chevronDown", 12),
          );
          rowChildren.push(expandBtn);
        }

        const itemWrap = el(
          "div",
          { className: `lui-check-item${it.checked ? " is-checked" : ""}` },
          el("div", "lui-check-row", rowChildren),
        );
        if (it.detail && it.expanded) {
          itemWrap.appendChild(el("div", { className: "lui-check-detail", text: it.detail }));
        }
        listWrap.appendChild(itemWrap);
      });
    }

    renderItems();
    return card;
  }

  // ==========================================================================
  // 7. Metrics Strip Widget
  // ==========================================================================

  function renderMetrics(spec, opts) {
    const items = Array.isArray(spec.items) ? spec.items : Array.isArray(spec.metrics) ? spec.metrics : [];
    const { card, bodyMount } = createCardShell(spec, opts);

    if (items.length === 0) {
      bodyMount.appendChild(el("div", { className: "lui-empty-note", text: "No metrics provided." }));
      return card;
    }

    const grid = el("div", "lui-metrics-grid");
    for (const item of items) {
      const cell = el(
        "div",
        "lui-metric-cell",
        el("div", { className: "lui-metric-label", text: String(item?.label || "") }),
        el("div", { className: "lui-metric-value", text: String(item?.value ?? "—") }),
      );
      if (item?.delta !== undefined && item?.delta !== null && String(item.delta).trim() !== "") {
        const trend = item.trend === "up" || item.trend === "down" ? item.trend : "neutral";
        const deltaIcon =
          trend === "up" ? iconSvg("arrowUp", 11) : trend === "down" ? iconSvg("arrowDown", 11) : iconSvg("minus", 11);
        cell.appendChild(
          el("div", { className: `lui-metric-delta is-${trend}` }, deltaIcon, String(item.delta)),
        );
      }
      grid.appendChild(cell);
    }

    bodyMount.appendChild(grid);
    return card;
  }

  // ==========================================================================
  // 8. Tabs Widget
  // ==========================================================================

  function renderTabs(spec, opts) {
    const rawTabs = Array.isArray(spec.tabs) ? spec.tabs : [];
    const { card, bodyMount } = createCardShell(spec, opts);

    if (rawTabs.length === 0) {
      bodyMount.appendChild(el("div", { className: "lui-empty-note", text: "No tab views provided." }));
      return card;
    }

    const depth = Number(opts._depth || 0);
    let activeIdx = 0;

    const tabList = el("div", { className: "lui-tablist is-segmented", role: "tablist" });
    const tabPanel = el("div", { className: "lui-tabpanel", role: "tabpanel" });
    const tabBtns = [];
    let tabSlider = null;

    function selectTab(nextIdx, focusBtn = false) {
      activeIdx = Math.max(0, Math.min(rawTabs.length - 1, nextIdx));
      tabBtns.forEach((btn, idx) => {
        const selected = idx === activeIdx;
        btn.setAttribute("aria-selected", String(selected));
        btn.tabIndex = selected ? 0 : -1;
        if (selected && focusBtn) btn.focus();
      });
      if (tabSlider) tabSlider.sync(false);
      renderPanel();
    }

    rawTabs.forEach((t, idx) => {
      const btn = el("button", {
        type: "button",
        className: "lui-tab-btn",
        role: "tab",
        "aria-selected": String(idx === 0),
        tabIndex: idx === 0 ? 0 : -1,
        text: String(t?.label || `Tab ${idx + 1}`),
        onClick: () => selectTab(idx, false),
        onKeydown: (ev) => {
          if (ev.key === "ArrowRight") {
            ev.preventDefault();
            selectTab((idx + 1) % rawTabs.length, true);
          } else if (ev.key === "ArrowLeft") {
            ev.preventDefault();
            selectTab((idx - 1 + rawTabs.length) % rawTabs.length, true);
          } else if (ev.key === "Home") {
            ev.preventDefault();
            selectTab(0, true);
          } else if (ev.key === "End") {
            ev.preventDefault();
            selectTab(rawTabs.length - 1, true);
          }
        },
      });
      tabBtns.push(btn);
      tabList.appendChild(btn);
    });
    tabSlider = attachSlidingPill(tabList, () => tabBtns, () => activeIdx);

    function renderPanel() {
      clearNode(tabPanel);
      const t = rawTabs[activeIdx] || {};
      const summary = typeof t.summary === "string" ? t.summary : typeof t.content === "string" ? t.content : "";
      if (summary) {
        tabPanel.appendChild(el("p", { className: "lui-tab-summary", text: summary }));
      }
      if (Array.isArray(t.items) && t.items.length > 0) {
        const ul = el("ul", "lui-tab-list");
        for (const item of t.items) {
          ul.appendChild(el("li", { text: String(item ?? "") }));
        }
        tabPanel.appendChild(ul);
      }
      if (t.widget && typeof t.widget === "object" && depth < MAX_TAB_DEPTH) {
        tabPanel.appendChild(renderWidget(t.widget, { ...opts, _depth: depth + 1, _nested: true }));
      }
    }

    bodyMount.appendChild(tabList);
    bodyMount.appendChild(tabPanel);
    renderPanel();
    return card;
  }

  // ==========================================================================
  // 8b. Interactive Selector / Customizer Widget (OpenAI "Make this trip yours")
  // ==========================================================================

  function renderSelector(spec, opts = {}) {
    const rawGroups = Array.isArray(spec.groups) ? spec.groups : [];
    const { card, bodyMount } = createCardShell(spec, opts);

    if (rawGroups.length === 0) {
      bodyMount.appendChild(el("div", { className: "lui-empty-note", text: "No customization options provided." }));
      return card;
    }

    const groupsState = rawGroups.slice(0, 8).map((g, gIdx) => {
      const mode = String(g?.mode || "single").toLowerCase() === "multi" ? "multi" : "single";
      const rawOpts = Array.isArray(g?.options) ? g.options : [];
      const options = rawOpts.slice(0, 12).map((o, oIdx) =>
        typeof o === "string"
          ? { id: `opt-${gIdx}-${oIdx}`, label: o, detail: "", selected: mode === "single" && oIdx === 0 }
          : {
              id: String(o?.id || `opt-${gIdx}-${oIdx}`),
              label: String(o?.label || o?.title || `Option ${oIdx + 1}`),
              detail: typeof o?.detail === "string" ? o.detail.trim() : "",
              selected: Boolean(o?.selected),
            },
      );
      if (mode === "single" && options.length > 0 && !options.some((o) => o.selected)) {
        options[0].selected = true;
      }
      return {
        id: String(g?.id || `grp-${gIdx}`),
        label: String(g?.label || g?.title || `Choice ${gIdx + 1}`),
        mode,
        options,
      };
    });

    const groupsWrap = el("div", "lui-selector-groups");
    bodyMount.appendChild(groupsWrap);

    const summaryEl = el("div", "lui-selector-summary");
    const actionLabel = typeof spec.actionLabel === "string" && spec.actionLabel.trim() ? spec.actionLabel.trim() : "Apply choices";
    const applyBtn =
      typeof opts.onFollowUp === "function"
        ? el(
            "button",
            {
              type: "button",
              className: "lui-tonal-btn is-primary",
              onClick: () => {
                const summary = buildSelectionSummary();
                const tpl = typeof spec.promptTemplate === "string" && spec.promptTemplate.trim()
                  ? spec.promptTemplate.trim()
                  : `Tailor "${spec.title || "this plan"}" with my preferences: {{summary}}`;
                opts.onFollowUp(tpl.replace(/\{\{summary\}\}/g, summary));
              },
            },
            actionLabel,
            iconSvg("arrowUpRight", 12),
          )
        : null;

    function buildSelectionSummary() {
      return groupsState
        .map((g) => {
          const picked = g.options.filter((o) => o.selected).map((o) => o.label);
          return picked.length > 0 ? `${g.label}: ${picked.join(", ")}` : "";
        })
        .filter(Boolean)
        .join(" · ");
    }

    function buildCompactSummary() {
      const picks = [];
      for (const g of groupsState) {
        const chosen = g.options.filter((o) => o.selected).map((o) => o.label.replace(/\s*\([^)]*\)\s*/g, "").trim());
        if (chosen.length === 1) picks.push(chosen[0]);
        else if (chosen.length > 1) picks.push(`${chosen.length} selected`);
      }
      return picks.join(" · ");
    }

    function renderGroups() {
      clearNode(groupsWrap);
      for (const g of groupsState) {
        const groupEl = el("div", "lui-selector-group");
        groupEl.appendChild(el("div", { className: "lui-selector-group-label", text: g.label }));

        if (g.mode === "multi") {
          const chipsRow = el("div", { className: "lui-selector-chips", role: "group", "aria-label": g.label });
          for (const opt of g.options) {
            chipsRow.appendChild(
              el("button", {
                type: "button",
                className: `lui-filter-chip${opt.selected ? " is-active" : ""}`,
                "aria-pressed": String(opt.selected),
                text: opt.label,
                onClick: () => {
                  opt.selected = !opt.selected;
                  renderGroups();
                },
              }),
            );
          }
          groupEl.appendChild(chipsRow);
        } else {
          const radioList = el("div", { className: "lui-selector-radios", role: "radiogroup", "aria-label": g.label });
          for (const opt of g.options) {
            radioList.appendChild(
              el(
                "button",
                {
                  type: "button",
                  className: `lui-radio-row${opt.selected ? " is-selected" : ""}`,
                  role: "radio",
                  "aria-checked": String(opt.selected),
                  onClick: () => {
                    for (const o of g.options) o.selected = o === opt;
                    renderGroups();
                  },
                },
                el("span", "lui-radio-icon", radioIconSvg(opt.selected)),
                el(
                  "span",
                  "lui-radio-copy",
                  el("span", { className: "lui-radio-label", text: opt.label }),
                  opt.detail ? el("span", { className: "lui-radio-detail", text: opt.detail }) : null,
                ),
              ),
            );
          }
          groupEl.appendChild(radioList);
        }
        groupsWrap.appendChild(groupEl);
      }

      summaryEl.textContent = buildCompactSummary();
    }

    renderGroups();

    if (applyBtn) {
      bodyMount.appendChild(el("div", "lui-selector-footer", summaryEl, applyBtn));
    }
    return card;
  }

  // ==========================================================================
  // 9. Guided Steps / Interactive Walkthrough Widget
  // ==========================================================================

  function normalizeGuidedSteps(spec) {
    const rawSteps = Array.isArray(spec?.steps) ? spec.steps : [];
    return rawSteps
      .map((st, idx) => {
        if (typeof st === "string") {
          const text = st.trim();
          return text
            ? { title: `Step ${idx + 1}`, body: text, code: "", codeLang: "", hint: "", verifyPrompt: "" }
            : null;
        }
        if (!st || typeof st !== "object") return null;
        const title = String(st.title || st.label || `Step ${idx + 1}`).trim();
        const body = String(st.body ?? st.description ?? st.content ?? st.detail ?? "").trim();
        const code =
          typeof st.code === "string"
            ? st.code.replace(/\n$/, "")
            : typeof st.command === "string"
              ? st.command.replace(/\n$/, "")
              : "";
        const codeLang =
          typeof st.codeLang === "string"
            ? st.codeLang.trim()
            : typeof st.language === "string"
              ? st.language.trim()
              : "";
        const hint = typeof st.hint === "string" ? st.hint.trim() : "";
        const verifyPrompt = typeof st.verifyPrompt === "string" ? st.verifyPrompt.trim() : "";
        const widget = st.widget && typeof st.widget === "object" && !Array.isArray(st.widget) ? st.widget : null;
        const spotlight = normalizeSpotlightSpec(
          st.spotlight || st.annotate,
          title,
          body ? body.slice(0, 140) : "",
        );
        if (!title && !body && !code && !widget && !spotlight) return null;
        return { title, body, code, codeLang, hint, verifyPrompt, widget, spotlight };
      })
      .filter(Boolean);
  }

  function renderGuidedSteps(spec, opts = {}) {
    const steps = normalizeGuidedSteps(spec);
    const { card, bodyMount } = createCardShell(spec, opts);

    if (steps.length === 0) {
      bodyMount.appendChild(el("div", { className: "lui-empty-note", text: "No walkthrough steps provided." }));
      return card;
    }

    const depth = Number(opts._depth || 0);
    let idx = 0;
    let completed = false;
    const visited = new Set([0]);
    const hintsOpen = new Set();
    let copyResetTimer = null;
    let showResetTimer = null;

    card.setAttribute("tabindex", "0");
    card.setAttribute(
      "aria-label",
      typeof spec?.title === "string" && spec.title.trim() ? spec.title.trim() : "Guided steps",
    );

    const stage = el("div", "lui-guided-stage");
    bodyMount.appendChild(stage);

    function stepTo(nextIdx) {
      const clamped = Math.max(0, Math.min(steps.length - 1, nextIdx));
      if (clamped === idx && !completed) return;
      idx = clamped;
      visited.add(idx);
      completed = false;
      renderStep();
    }

    card.addEventListener("keydown", (ev) => {
      const tag = String(ev.target?.tagName || "").toUpperCase();
      if (tag === "INPUT" || tag === "TEXTAREA" || ev.target?.isContentEditable) return;
      if (ev.key === "ArrowLeft" && idx > 0) {
        ev.preventDefault();
        stepTo(idx - 1);
      } else if (ev.key === "ArrowRight" && idx < steps.length - 1) {
        ev.preventDefault();
        stepTo(idx + 1);
      }
    });

    function renderStep() {
      if (copyResetTimer && typeof clearTimeout === "function") {
        clearTimeout(copyResetTimer);
        copyResetTimer = null;
      }
      if (showResetTimer && typeof clearTimeout === "function") {
        clearTimeout(showResetTimer);
        showResetTimer = null;
      }
      clearNode(stage);

      const step = steps[idx];
      const isFirst = idx === 0;
      const isLast = idx === steps.length - 1;
      const progressPct = completed ? 100 : ((idx + 1) / steps.length) * 100;

      stage.appendChild(
        el(
          "div",
          "lui-progress-meta",
          el("span", { text: `Step ${idx + 1} of ${steps.length}` }),
          el("span", { text: completed ? "Completed" : `${Math.round(progressPct)}%` }),
        ),
      );
      stage.appendChild(
        el(
          "div",
          "lui-progress-track",
          el("div", {
            className: `lui-progress-fill${completed ? " is-complete" : ""}`,
            style: { width: `${progressPct.toFixed(1)}%` },
          }),
        ),
      );

      if (steps.length > 1 && steps.length <= 8) {
        const stepper = el("div", { className: "lui-guided-stepper", role: "group", "aria-label": "Walkthrough steps" });
        steps.forEach((sItem, sIdx) => {
          const isCurrent = sIdx === idx;
          const isVisited = visited.has(sIdx) && !isCurrent;
          stepper.appendChild(
            el("button", {
              type: "button",
              className: `lui-step-pill${isCurrent ? " is-active" : isVisited ? " is-visited" : ""}`,
              text: String(sIdx + 1).padStart(2, "0"),
              title: sItem.title || `Step ${sIdx + 1}`,
              "aria-label": `Go to step ${sIdx + 1}: ${sItem.title || `Step ${sIdx + 1}`}`,
              "aria-current": isCurrent ? "step" : undefined,
              onClick: () => stepTo(sIdx),
            }),
          );
        });
        stage.appendChild(stepper);
      }

      const stepBox = el("div", "lui-guided-step");
      if (step.title) {
        stepBox.appendChild(el("div", { className: "lui-guided-step-title", text: step.title }));
      }
      if (step.body) {
        stepBox.appendChild(el("div", { className: "lui-guided-step-body", text: step.body }));
      }

      if (step.code) {
        const copyLabel = el("span", { text: "Copy" });
        const copyBtn = el(
          "button",
          {
            type: "button",
            className: "lui-ghost-btn lui-guided-copy-btn",
            "aria-label": "Copy code",
            onClick: () => {
              const copyAction =
                typeof opts.onCopy === "function"
                  ? opts.onCopy(step.code)
                  : typeof navigator !== "undefined"
                    ? navigator.clipboard?.writeText?.(step.code)
                    : undefined;
              Promise.resolve(copyAction)
                .then(() => {
                  if (copyResetTimer) clearTimeout(copyResetTimer);
                  copyBtn.classList.add("is-copied");
                  copyLabel.textContent = "Copied";
                  copyResetTimer = setTimeout(() => {
                    copyResetTimer = null;
                    copyBtn.classList.remove("is-copied");
                    copyLabel.textContent = "Copy";
                  }, 1400);
                })
                .catch(() => {});
            },
          },
          iconSvg("copy", 12),
          copyLabel,
        );

        stepBox.appendChild(
          el(
            "div",
            "lui-guided-code",
            el(
              "div",
              "lui-guided-code-bar",
              el("span", { className: "lui-guided-code-lang", text: step.codeLang || "Code" }),
              copyBtn,
            ),
            el("pre", "lui-guided-code-pre", el("code", { text: step.code })),
          ),
        );
      }

      if (step.widget && depth < MAX_TAB_DEPTH) {
        stepBox.appendChild(
          el(
            "div",
            "lui-guided-nested",
            renderWidget(step.widget, { ...opts, _depth: depth + 1, _nested: true }),
          ),
        );
      }

      if (step.hint) {
        const hintShown = hintsOpen.has(idx);
        const hintBtn = el(
          "button",
          {
            type: "button",
            className: `lui-ghost-btn lui-guided-hint-btn${hintShown ? " is-active" : ""}`,
            "aria-expanded": String(hintShown),
            onClick: () => {
              if (hintsOpen.has(idx)) hintsOpen.delete(idx);
              else hintsOpen.add(idx);
              renderStep();
            },
          },
          iconSvg("lightbulb", 13),
          hintShown ? "Hide hint" : "Show hint",
        );
        stepBox.appendChild(hintBtn);
        if (hintShown) {
          stepBox.appendChild(el("div", { className: "lui-quiz-hint-box lui-guided-hint-box", text: step.hint }));
        }
      }

      stage.appendChild(stepBox);

      if (completed) {
        const restartBtn = el(
          "button",
          {
            type: "button",
            className: "lui-ghost-btn",
            onClick: () => {
              idx = 0;
              completed = false;
              visited.clear();
              visited.add(0);
              hintsOpen.clear();
              renderStep();
            },
          },
          iconSvg("reset", 12),
          "Restart",
        );
        stage.appendChild(
          el(
            "div",
            "lui-guided-done-banner",
            el("span", "lui-guided-done-copy", iconSvg("check", 13), "All steps completed."),
            restartBtn,
          ),
        );
      }

      const backBtn = el(
        "button",
        {
          type: "button",
          className: "lui-ghost-btn lui-guided-back-btn",
          disabled: isFirst,
          onClick: () => stepTo(idx - 1),
        },
        iconSvg("chevronLeft", 12),
        "Back",
      );

      const navLeftButtons = [backBtn];
      if (step.spotlight && typeof opts.onAnnotatePage === "function") {
        navLeftButtons.push(
          createShowOnPageButton(step.spotlight, opts, {
            className: "lui-ghost-btn lui-show-on-page-btn lui-guided-show-btn",
            registerTimer: (t) => {
              showResetTimer = t;
            },
          }),
        );
      }

      const actionButtons = [];
      if (typeof opts.onFollowUp === "function") {
        const verifyBtn = el(
          "button",
          {
            type: "button",
            className: "lui-ghost-btn lui-guided-verify-btn",
            title: "Check my progress",
            "aria-label": "Check my progress",
            onClick: () => {
              const titleLabel =
                typeof spec?.title === "string" && spec.title.trim() ? spec.title.trim() : "this walkthrough";
              const fallbackPrompt = `Check my progress on step ${idx + 1} of "${titleLabel}" (${step.title}). Verify where I am and tell me what to do next.`;
              opts.onFollowUp(step.verifyPrompt || fallbackPrompt);
            },
          },
          "Check",
        );
        actionButtons.push(verifyBtn);
      }

      const nextBtn = el(
        "button",
        {
          type: "button",
          className: `lui-tonal-btn lui-guided-next-btn${isLast && completed ? " is-success" : " is-primary"}`,
          onClick: () => {
            if (!isLast) {
              stepTo(idx + 1);
            } else {
              completed = !completed;
              renderStep();
            }
          },
        },
        isLast ? (completed ? "Completed" : "Mark done") : "Next",
        isLast ? (completed ? iconSvg("check", 12) : null) : iconSvg("chevronRight", 12),
      );
      actionButtons.push(nextBtn);

      stage.appendChild(
        el(
          "div",
          "lui-guided-nav",
          el("div", "lui-guided-nav-left", navLeftButtons),
          el("div", "lui-guided-actions", actionButtons),
        ),
      );
    }

    renderStep();
    return card;
  }

  // ==========================================================================
  // 10. Interactive Concept / Process Diagram Widget (Pure SVG DAG + Trace)
  // ==========================================================================

  function truncateSvgText(str, maxChars) {
    const clean = String(str ?? "").trim();
    if (clean.length <= maxChars) return clean;
    return `${clean.slice(0, Math.max(1, maxChars - 1))}…`;
  }

  function renderDiagram(spec, opts = {}) {
    const rawNodes = Array.isArray(spec?.nodes) ? spec.nodes.slice(0, 24) : [];
    const rawEdges = Array.isArray(spec?.edges) ? spec.edges : [];
    const { card, bodyMount } = createCardShell(spec, opts);

    const nodes = [];
    const nodeMap = new Map();
    rawNodes.forEach((n, idx) => {
      if (!n || typeof n !== "object") return;
      const id = typeof n.id === "string" && n.id.trim() ? n.id.trim() : `n${idx}`;
      if (nodeMap.has(id)) return;
      const label = String(n.label || n.title || id).trim();
      const detail = typeof n.detail === "string" ? n.detail.trim() : "";
      const item = {
        id,
        label,
        sublabel: typeof n.sublabel === "string" ? n.sublabel.trim() : "",
        detail,
        group: Number.isFinite(Number(n.group)) ? Math.abs(Math.trunc(Number(n.group))) : idx,
        color: sanitizeColor(n.color, Number.isFinite(Number(n.group)) ? Number(n.group) : idx),
        spotlight: normalizeSpotlightSpec(n.spotlight || n.annotate, label, detail),
      };
      nodes.push(item);
      nodeMap.set(id, item);
    });

    if (nodes.length === 0) {
      bodyMount.appendChild(el("div", { className: "lui-empty-note", text: "No diagram nodes provided." }));
      return card;
    }

    const edges = [];
    const outAdj = new Map();
    const inAdj = new Map();
    for (const n of nodes) {
      outAdj.set(n.id, []);
      inAdj.set(n.id, []);
    }
    for (const e of rawEdges) {
      if (!e || typeof e !== "object") continue;
      const from = typeof e.from === "string" ? e.from.trim() : "";
      const to = typeof e.to === "string" ? e.to.trim() : "";
      if (!from || !to || !nodeMap.has(from) || !nodeMap.has(to)) continue;
      edges.push({
        from,
        to,
        label: typeof e.label === "string" ? e.label.trim() : "",
      });
      outAdj.get(from).push(to);
      inAdj.get(to).push(from);
    }

    // Deterministic topological rank layout (gracefully handles cycles)
    const inDeg = new Map();
    for (const n of nodes) inDeg.set(n.id, inAdj.get(n.id).length);
    const rank = new Map();
    const placed = new Set();
    const queue = nodes.filter((n) => inDeg.get(n.id) === 0).map((n) => n.id);
    for (const qId of queue) rank.set(qId, 0);

    while (placed.size < nodes.length) {
      if (queue.length === 0) {
        const nextUnplaced = nodes.find((n) => !placed.has(n.id));
        if (!nextUnplaced) break;
        const parentRanks = inAdj
          .get(nextUnplaced.id)
          .filter((p) => rank.has(p))
          .map((p) => rank.get(p));
        rank.set(nextUnplaced.id, parentRanks.length > 0 ? Math.max(...parentRanks) + 1 : 0);
        queue.push(nextUnplaced.id);
      }
      const cur = queue.shift();
      if (placed.has(cur)) continue;
      placed.add(cur);
      const curRank = rank.get(cur) || 0;
      for (const nxt of outAdj.get(cur) || []) {
        if (placed.has(nxt)) continue;
        rank.set(nxt, Math.max(rank.get(nxt) || 0, curRank + 1));
        inDeg.set(nxt, (inDeg.get(nxt) || 1) - 1);
        if (inDeg.get(nxt) <= 0) queue.push(nxt);
      }
    }

    const layerMap = new Map();
    for (const n of nodes) {
      const r = rank.get(n.id) || 0;
      if (!layerMap.has(r)) layerMap.set(r, []);
      layerMap.get(r).push(n);
    }
    const sortedRanks = Array.from(layerMap.keys()).sort((a, b) => a - b);
    const layers = sortedRanks.map((r) => layerMap.get(r));

    const direction = String(spec?.direction || "tb").toLowerCase() === "lr" ? "lr" : "tb";
    const hasSublabels = nodes.some((n) => Boolean(n.sublabel));
    const nodeW = direction === "lr" ? 114 : 126;
    const nodeH = hasSublabels ? 46 : 36;
    const gapMain = 48;
    const gapCross = direction === "lr" ? 16 : 18;
    const pad = 14;
    const maxPerLayer = Math.max(1, ...layers.map((l) => l.length));

    const totalW =
      direction === "lr"
        ? pad * 2 + layers.length * nodeW + Math.max(0, layers.length - 1) * gapMain
        : Math.max(260, pad * 2 + maxPerLayer * nodeW + Math.max(0, maxPerLayer - 1) * gapCross);
    const totalH =
      direction === "lr"
        ? Math.max(110, pad * 2 + maxPerLayer * nodeH + Math.max(0, maxPerLayer - 1) * gapCross)
        : pad * 2 + layers.length * nodeH + Math.max(0, layers.length - 1) * gapMain;

    const posById = new Map();
    layers.forEach((layer, lIdx) => {
      const span = layer.length * (direction === "lr" ? nodeH : nodeW) + Math.max(0, layer.length - 1) * gapCross;
      const startCross = ((direction === "lr" ? totalH : totalW) - span) / 2;
      layer.forEach((n, i) => {
        if (direction === "lr") {
          const x = pad + lIdx * (nodeW + gapMain);
          const y = startCross + i * (nodeH + gapCross);
          posById.set(n.id, { x, y, cx: x + nodeW / 2, cy: y + nodeH / 2 });
        } else {
          const x = startCross + i * (nodeW + gapCross);
          const y = pad + lIdx * (nodeH + gapMain);
          posById.set(n.id, { x, y, cx: x + nodeW / 2, cy: y + nodeH / 2 });
        }
      });
    });

    function getConnectedSet(focusId) {
      const connectedNodes = new Set([focusId]);
      const upQ = [focusId];
      while (upQ.length > 0) {
        const cur = upQ.shift();
        for (const prev of inAdj.get(cur) || []) {
          if (!connectedNodes.has(prev)) {
            connectedNodes.add(prev);
            upQ.push(prev);
          }
        }
      }
      const downQ = [focusId];
      while (downQ.length > 0) {
        const cur = downQ.shift();
        for (const nxt of outAdj.get(cur) || []) {
          if (!connectedNodes.has(nxt)) {
            connectedNodes.add(nxt);
            downQ.push(nxt);
          }
        }
      }
      return connectedNodes;
    }

    let selectedId = null;
    let hoveredId = null;
    const markerId = `lui-diag-arr-${Math.random().toString(36).slice(2, 8)}`;
    const markerActiveId = `${markerId}-active`;

    const svgWrap = el("div", "lui-diagram-canvas");
    const svg = svgEl("svg", {
      class: "lui-diagram-svg",
      viewBox: `0 0 ${Math.round(totalW)} ${Math.round(totalH)}`,
      role: "img",
      "aria-label": spec?.title || "Interactive diagram",
    });
    svgWrap.appendChild(svg);

    const inspectorEl = el("div", "lui-diagram-inspector");
    bodyMount.appendChild(svgWrap);
    bodyMount.appendChild(inspectorEl);

    // Build SVG <defs>, edges, and interactive node <g> elements ONCE so hover/click/keydown
    // preserve keyboard focus and smooth CSS opacity/stroke transitions.
    const makeMarker = (id, strokeColor) =>
      svgEl(
        "marker",
        {
          id,
          viewBox: "0 0 10 10",
          refX: "8.2",
          refY: "5",
          markerWidth: "6.5",
          markerHeight: "7",
          markerUnits: "userSpaceOnUse",
          orient: "auto-start-reverse",
        },
        svgEl("path", {
          d: "M2.5 2.1 Q5.4 3.9 8.2 5 M2.5 7.9 Q5.4 6.1 8.2 5",
          fill: "none",
          stroke: strokeColor,
          "stroke-width": "1.35",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        }),
      );
    svg.appendChild(
      svgEl("defs", {}, makeMarker(markerId, "var(--text-muted)"), makeMarker(markerActiveId, "var(--accent-warm)")),
    );

    const edgeRefs = [];
    for (const edge of edges) {
      const a = posById.get(edge.from);
      const b = posById.get(edge.to);
      if (!a || !b) continue;

      let x1;
      let y1;
      let x2;
      let y2;
      let d;
      if (direction === "lr") {
        x1 = a.x + nodeW;
        y1 = a.cy;
        x2 = b.x;
        y2 = b.cy;
        const dx = Math.max(18, Math.abs(x2 - x1) * 0.45);
        d = `M${x1.toFixed(1)},${y1.toFixed(1)} C${(x1 + dx).toFixed(1)},${y1.toFixed(1)} ${(x2 - dx).toFixed(1)},${y2.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`;
      } else {
        x1 = a.cx;
        y1 = a.y + nodeH;
        x2 = b.cx;
        y2 = b.y;
        const dy = Math.max(16, Math.abs(y2 - y1) * 0.45);
        d = `M${x1.toFixed(1)},${y1.toFixed(1)} C${x1.toFixed(1)},${(y1 + dy).toFixed(1)} ${x2.toFixed(1)},${(y2 - dy).toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`;
      }

      const pathEl = svgEl("path", {
        d,
        fill: "none",
        stroke: "var(--text-muted)",
        "stroke-width": "1.4",
        opacity: "0.48",
        "marker-end": `url(#${markerId})`,
        class: "lui-diagram-edge",
      });
      svg.appendChild(pathEl);

      let labelEl = null;
      if (edge.label) {
        const mx = (x1 + x2) / 2;
        const my = (y1 + y2) / 2;
        const labelText = truncateSvgText(edge.label, 18);
        const bgW = Math.max(24, Math.min(118, labelText.length * 5.6 + 10));
        const bgH = 14;
        labelEl = svgEl(
          "g",
          {
            class: "lui-diagram-edge-label-group",
            opacity: "0.94",
          },
          svgEl("rect", {
            x: (mx - bgW / 2).toFixed(1),
            y: (my - bgH / 2 - 1).toFixed(1),
            width: bgW.toFixed(1),
            height: String(bgH),
            rx: "4",
            fill: "var(--lui-canvas-opaque)",
            class: "lui-diagram-edge-label-bg",
          }),
          svgEl(
            "text",
            {
              x: mx.toFixed(1),
              y: (my + 2.2).toFixed(1),
              "text-anchor": "middle",
              class: "lui-diagram-edge-label",
            },
            labelText,
          ),
        );
        svg.appendChild(labelEl);
      }

      edgeRefs.push({ edge, pathEl, labelEl });
    }

    const nodeRefs = new Map();
    nodes.forEach((node, nIdx) => {
      const pos = posById.get(node.id);
      const g = svgEl("g", {
        class: "lui-diagram-node",
        role: "button",
        tabindex: "0",
        "aria-label": node.sublabel ? `${node.label}: ${node.sublabel}` : node.label,
        "aria-pressed": "false",
        "data-node-id": node.id,
      });

      const rectEl = svgEl("rect", {
        x: pos.x.toFixed(1),
        y: pos.y.toFixed(1),
        width: nodeW,
        height: nodeH,
        rx: "6",
        fill: "var(--surface-card)",
        stroke: "var(--lui-hairline-strong)",
        "stroke-width": "1",
        class: "lui-diagram-node-rect",
      });
      g.appendChild(rectEl);

      const textX = pos.cx;
      g.appendChild(
        svgEl(
          "text",
          {
            x: textX.toFixed(1),
            y: (pos.y + (node.sublabel ? 19 : nodeH / 2 + 4)).toFixed(1),
            "text-anchor": "middle",
            class: "lui-diagram-node-label",
          },
          truncateSvgText(node.label, direction === "lr" ? 15 : 17),
        ),
      );
      if (node.sublabel) {
        g.appendChild(
          svgEl(
            "text",
            {
              x: textX.toFixed(1),
              y: (pos.y + 34).toFixed(1),
              "text-anchor": "middle",
              class: "lui-diagram-node-sub",
            },
            truncateSvgText(node.sublabel, direction === "lr" ? 17 : 19),
          ),
        );
      }

      g.addEventListener("mouseenter", () => {
        hoveredId = node.id;
        updateDiagramView();
      });
      g.addEventListener("mouseleave", () => {
        if (hoveredId === node.id) {
          hoveredId = null;
          updateDiagramView();
        }
      });
      g.addEventListener("click", () => {
        selectedId = selectedId === node.id ? null : node.id;
        updateDiagramView();
      });
      g.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          selectedId = selectedId === node.id ? null : node.id;
          updateDiagramView();
        } else if (ev.key === "ArrowRight" || ev.key === "ArrowDown") {
          ev.preventDefault();
          const nextNode = nodes[(nIdx + 1) % nodes.length];
          selectedId = nextNode.id;
          updateDiagramView();
          nodeRefs.get(nextNode.id)?.g?.focus?.();
        } else if (ev.key === "ArrowLeft" || ev.key === "ArrowUp") {
          ev.preventDefault();
          const prevNode = nodes[(nIdx - 1 + nodes.length) % nodes.length];
          selectedId = prevNode.id;
          updateDiagramView();
          nodeRefs.get(prevNode.id)?.g?.focus?.();
        }
      });

      nodeRefs.set(node.id, { node, g, rectEl });
      svg.appendChild(g);
    });

    function updateDiagramView() {
      const activeId = hoveredId || selectedId;
      const connected = activeId ? getConnectedSet(activeId) : null;

      for (const { edge, pathEl, labelEl } of edgeRefs) {
        const isEdgeActive = Boolean(connected && connected.has(edge.from) && connected.has(edge.to));
        const isDimmed = Boolean(connected && !isEdgeActive);
        pathEl.setAttribute("stroke", isEdgeActive ? "var(--accent-warm)" : "var(--text-muted)");
        pathEl.setAttribute("stroke-width", isEdgeActive ? "1.8" : "1.4");
        pathEl.setAttribute("opacity", isDimmed ? "0.2" : isEdgeActive ? "0.95" : "0.48");
        pathEl.setAttribute("marker-end", `url(#${isEdgeActive ? markerActiveId : markerId})`);
        if (labelEl) {
          labelEl.setAttribute("opacity", isDimmed ? "0.22" : "0.96");
        }
      }

      for (const { node, g, rectEl } of nodeRefs.values()) {
        const isFocus = node.id === activeId;
        const isDimmed = Boolean(connected && !connected.has(node.id));
        g.setAttribute("class", `lui-diagram-node${isFocus ? " is-active" : ""}${isDimmed ? " is-dimmed" : ""}`);
        g.setAttribute("aria-pressed", String(node.id === selectedId));
        rectEl.setAttribute("fill", isFocus ? "var(--lui-node-active-bg)" : "var(--surface-card)");
        rectEl.setAttribute("stroke", isFocus ? "var(--accent-warm)" : "var(--lui-hairline-strong)");
        rectEl.setAttribute("stroke-width", isFocus ? "1.5" : "1");
      }

      // Inspector strip below SVG
      clearNode(inspectorEl);
      const inspected = activeId ? nodeMap.get(activeId) : null;
      if (!inspected) {
        inspectorEl.appendChild(
          el("div", {
            className: "lui-diagram-inspector-empty",
            text: "Hover or click a node to trace dependencies and inspect details.",
          }),
        );
        return;
      }

      const upstreamLabels = (inAdj.get(inspected.id) || []).map((id) => nodeMap.get(id)?.label).filter(Boolean);
      const downstreamLabels = (outAdj.get(inspected.id) || []).map((id) => nodeMap.get(id)?.label).filter(Boolean);
      const flowSummary = [
        upstreamLabels.length > 0 ? `From: ${upstreamLabels.join(", ")}` : "",
        downstreamLabels.length > 0 ? `To: ${downstreamLabels.join(", ")}` : "",
      ]
        .filter(Boolean)
        .join(" · ");

      const infoStack = el(
        "div",
        "lui-diagram-inspector-copy",
        el(
          "div",
          "lui-diagram-inspector-title",
          el("span", { text: inspected.label }),
          inspected.sublabel ? el("span", { className: "lui-diagram-inspector-sub", text: inspected.sublabel }) : null,
        ),
        inspected.detail ? el("div", { className: "lui-diagram-inspector-detail", text: inspected.detail }) : null,
        flowSummary ? el("div", { className: "lui-diagram-inspector-flow", text: flowSummary }) : null,
      );
      inspectorEl.appendChild(infoStack);

      const inspectorActions = [];
      if (inspected.spotlight && typeof opts.onAnnotatePage === "function") {
        inspectorActions.push(
          createShowOnPageButton(inspected.spotlight, opts, {
            className: "lui-ghost-btn lui-show-on-page-btn",
          }),
        );
      }
      if (typeof opts.onFollowUp === "function") {
        inspectorActions.push(
          el(
            "button",
            {
              type: "button",
              className: "lui-ghost-btn lui-diagram-ask-btn",
              onClick: () =>
                opts.onFollowUp(
                  `Explain "${inspected.label}" in the context of "${spec?.title || "this diagram"}" and how it connects to the rest of the flow.`,
                ),
            },
            `Ask about ${truncateSvgText(inspected.label, 18)}`,
            iconSvg("arrowUpRight", 12),
          ),
        );
      }
      if (inspectorActions.length > 0) {
        inspectorEl.appendChild(el("div", "lui-inspector-actions", inspectorActions));
      }
    }

    updateDiagramView();
    return card;
  }

  // ==========================================================================
  // 11. Declarative Interactive Visual / Illustration SVG Scene Widget
  // ==========================================================================

  const VISUAL_ALLOWED_KINDS = new Set([
    "rect",
    "circle",
    "ellipse",
    "line",
    "arrow",
    "polyline",
    "polygon",
    "path",
    "curve",
    "text",
    "zone",
    "pin",
  ]);

  const VISUAL_SEMANTIC_COLORS = Object.assign(Object.create(null), {
    ink: { key: "ink", stroke: "var(--text-strong)", soft: "rgba(31, 30, 29, 0.08)", strong: "var(--text-strong)" },
    emerald: { key: "emerald", stroke: "var(--lui-emerald)", soft: "var(--lui-emerald-soft)", strong: "var(--lui-emerald-strong)" },
    green: { key: "emerald", stroke: "var(--lui-emerald)", soft: "var(--lui-emerald-soft)", strong: "var(--lui-emerald-strong)" },
    terracotta: { key: "terracotta", stroke: "var(--lui-series-0)", soft: "var(--accent-warm-soft)", strong: "var(--accent-warm-strong)" },
    teal: { key: "teal", stroke: "var(--lui-series-1)", soft: "var(--lui-teal-soft)", strong: "var(--lui-series-1)" },
    blue: { key: "blue", stroke: "var(--lui-series-2)", soft: "var(--lui-blue-soft)", strong: "var(--lui-series-2)" },
    amber: { key: "amber", stroke: "var(--lui-series-3)", soft: "var(--lui-amber-soft)", strong: "var(--lui-series-3)" },
    violet: { key: "violet", stroke: "var(--lui-series-4)", soft: "var(--lui-violet-soft)", strong: "var(--lui-series-4)" },
    muted: { key: "muted", stroke: "var(--lui-series-5)", soft: "var(--fill-subtle)", strong: "var(--text-secondary)" },
    slate: { key: "muted", stroke: "var(--lui-series-5)", soft: "var(--fill-subtle)", strong: "var(--text-secondary)" },
  });

  const VISUAL_COLOR_CYCLE = ["terracotta", "emerald", "blue", "amber", "violet", "teal"];

  function resolveVisualColor(rawColor, kind, idx = 0) {
    if (typeof rawColor === "string") {
      const key = rawColor.trim().toLowerCase();
      if (hasOwn(VISUAL_SEMANTIC_COLORS, key)) {
        return VISUAL_SEMANTIC_COLORS[key];
      }
    }
    if (kind === "pin") return VISUAL_SEMANTIC_COLORS.emerald;
    if (kind === "zone" || kind === "line" || kind === "arrow" || kind === "text") {
      return VISUAL_SEMANTIC_COLORS.muted;
    }
    return VISUAL_SEMANTIC_COLORS[VISUAL_COLOR_CYCLE[Math.abs(Math.trunc(idx)) % VISUAL_COLOR_CYCLE.length]];
  }

  function safeFinite(val, fallback, min = -2000, max = 2000) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function parseVisualPoint(raw, maxW, maxH) {
    if (Array.isArray(raw) && raw.length >= 2) {
      const x = Number(raw[0]);
      const y = Number(raw[1]);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        return {
          x: Math.min(maxW * 2, Math.max(-maxW, x)),
          y: Math.min(maxH * 2, Math.max(-maxH, y)),
        };
      }
      return null;
    }
    if (raw && typeof raw === "object") {
      const x = Number(raw.x ?? raw.cx);
      const y = Number(raw.y ?? raw.cy);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        return {
          x: Math.min(maxW * 2, Math.max(-maxW, x)),
          y: Math.min(maxH * 2, Math.max(-maxH, y)),
        };
      }
    }
    return null;
  }

  function buildCatmullRomSvgPath(pts) {
    if (pts.length < 2) return "";
    if (pts.length === 2) {
      return `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)} L${pts[1].x.toFixed(1)},${pts[1].y.toFixed(1)}`;
    }
    let d = `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[Math.min(pts.length - 1, i + 2)];
      const cp1x = p1.x + (p2.x - p0.x) / 6;
      const cp1y = p1.y + (p2.y - p0.y) / 6;
      const cp2x = p2.x - (p3.x - p1.x) / 6;
      const cp2y = p2.y - (p3.y - p1.y) / 6;
      d += ` C${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
    }
    return d;
  }

  function buildEdgeLabelPill(mx, my, label, maxChars = 22) {
    const clean = truncateSvgText(label, maxChars);
    if (!clean) return null;
    const w = Math.max(20, Math.min(138, clean.length * 5.4 + 8));
    const h = 13;
    return svgEl(
      "g",
      { class: "lui-visual-inline-tag" },
      svgEl("rect", {
        x: (mx - w / 2).toFixed(1),
        y: (my - h / 2).toFixed(1),
        width: w.toFixed(1),
        height: String(h),
        rx: "3.5",
        fill: "var(--lui-canvas-opaque)",
        class: "lui-visual-label-bg",
      }),
      svgEl(
        "text",
        {
          x: mx.toFixed(1),
          y: (my + 3).toFixed(1),
          "text-anchor": "middle",
          class: "lui-visual-edge-label",
        },
        clean,
      ),
    );
  }

  function renderVisual(spec, opts = {}) {
    const { card, bodyMount } = createCardShell(spec, opts);

    // Parse & clamp viewBox (default [420, 260], width 160..960, height 100..640)
    let vbX = 0;
    let vbY = 0;
    let vbW = 420;
    let vbH = 260;
    if (Array.isArray(spec?.viewBox)) {
      if (spec.viewBox.length >= 4) {
        vbX = safeFinite(spec.viewBox[0], 0, -500, 500);
        vbY = safeFinite(spec.viewBox[1], 0, -500, 500);
        vbW = safeFinite(spec.viewBox[2], 420, 160, 960);
        vbH = safeFinite(spec.viewBox[3], 260, 100, 640);
      } else if (spec.viewBox.length >= 2) {
        vbW = safeFinite(spec.viewBox[0], 420, 160, 960);
        vbH = safeFinite(spec.viewBox[1], 260, 100, 640);
      }
    } else if (spec?.viewBox && typeof spec.viewBox === "object") {
      vbW = safeFinite(spec.viewBox.width ?? spec.viewBox.w, 420, 160, 960);
      vbH = safeFinite(spec.viewBox.height ?? spec.viewBox.h, 260, 100, 640);
    }

    // Normalize layers (max 12, deduped)
    const layers = [];
    const seenLayerIds = new Set();
    if (Array.isArray(spec?.layers)) {
      for (const l of spec.layers.slice(0, 12)) {
        if (!l || typeof l !== "object") continue;
        const id = typeof l.id === "string" && l.id.trim() ? l.id.trim() : "";
        if (!id || seenLayerIds.has(id)) continue;
        seenLayerIds.add(id);
        layers.push({
          id,
          label: String(l.label || id).trim(),
          visible: l.visible !== false,
        });
      }
    }

    // Normalize progressive stages (max 12)
    const stages = [];
    if (Array.isArray(spec?.stages)) {
      spec.stages.slice(0, 12).forEach((st, idx) => {
        if (!st || typeof st !== "object") return;
        const label = String(st.label || st.title || `Stage ${idx + 1}`).trim();
        const caption = typeof st.caption === "string" ? st.caption.trim() : typeof st.detail === "string" ? st.detail.trim() : "";
        const showLayers = Array.isArray(st.showLayers)
          ? st.showLayers.map((x) => String(x || "").trim()).filter(Boolean)
          : null;
        const highlightIds = Array.isArray(st.highlightIds)
          ? st.highlightIds.map((x) => String(x || "").trim()).filter(Boolean)
          : [];
        stages.push({ label, caption, showLayers, highlightIds });
      });
    }

    // Normalize elements (max 80, strictly allowlisted kinds)
    const rawElements = Array.isArray(spec?.elements) ? spec.elements.slice(0, 80) : [];
    const elements = [];
    const elementById = new Map();
    let pinCounter = 0;

    rawElements.forEach((raw, idx) => {
      if (!raw || typeof raw !== "object") return;
      const kind = String(raw.kind || "").trim().toLowerCase();
      if (!VISUAL_ALLOWED_KINDS.has(kind)) return;
      const baseId = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : `el-${idx}`;
      const id = elementById.has(baseId) ? `${baseId}-${idx}` : baseId;
      const label = typeof raw.label === "string" ? raw.label.trim() : typeof raw.title === "string" ? raw.title.trim() : "";
      const sublabel = typeof raw.sublabel === "string" ? raw.sublabel.trim() : "";
      const detail = typeof raw.detail === "string" ? raw.detail.trim() : typeof raw.description === "string" ? raw.description.trim() : "";
      const layer = typeof raw.layer === "string" ? raw.layer.trim() : "";
      const colorToken = resolveVisualColor(raw.color, kind, idx);
      const spotlight = normalizeSpotlightSpec(raw.spotlight || raw.annotate, label || id, detail);
      const pinNumber =
        kind === "pin"
          ? (() => {
              pinCounter++;
              if (raw.badge !== undefined && raw.badge !== null && String(raw.badge).trim()) {
                return String(raw.badge).trim().slice(0, 4);
              }
              if (raw.number !== undefined && raw.number !== null && String(raw.number).trim()) {
                return String(raw.number).trim().slice(0, 4);
              }
              return String(pinCounter);
            })()
          : "";

      const explodeArr = Array.isArray(raw.explode) ? raw.explode : null;
      const explode = explodeArr
        ? {
            dx: safeFinite(explodeArr[0], 0, -240, 240),
            dy: safeFinite(explodeArr[1], 0, -240, 240),
            deg: safeFinite(explodeArr[2], 0, -180, 180),
          }
        : null;
      const groupId = typeof raw.group === "string" ? raw.group.trim() : "";

      const def = {
        id,
        kind,
        layer,
        groupId,
        explode,
        label,
        sublabel,
        detail,
        colorToken,
        spotlight,
        pinNumber,
        dashed: raw.dashed === true || raw.strokeStyle === "dashed",
        filled: typeof raw.filled === "boolean" ? raw.filled : null,
        strokeWidth: safeFinite(raw.strokeWidth ?? raw.stroke_width, kind === "arrow" || kind === "curve" || kind === "polyline" || kind === "path" ? 1.8 : 1.4, 0.75, 8),
        opacity: raw.opacity !== undefined ? safeFinite(raw.opacity, 1, 0.08, 1) : null,
        raw,
        interactive:
          kind === "zone" || kind === "text"
            ? Boolean(detail || spotlight || raw.interactive === true)
            : Boolean(label || detail || spotlight || kind === "pin" || groupId),
      };
      elements.push(def);
      elementById.set(id, def);
    });

    if (elements.length === 0) {
      bodyMount.appendChild(el("div", { className: "lui-empty-note", text: "No visual elements provided." }));
      return card;
    }

    // OpenAI 7-Speed Bicycle-style subsystem filter groups & continuous explode scrub
    const groups = [];
    if (Array.isArray(spec?.groups)) {
      spec.groups.slice(0, 12).forEach((grp, idx) => {
        if (!grp || typeof grp !== "object") return;
        const id = typeof grp.id === "string" && grp.id.trim() ? grp.id.trim() : `grp-${idx}`;
        const label = String(grp.label || id).trim();
        const title = typeof grp.title === "string" ? grp.title.trim() : "";
        const detail = typeof grp.detail === "string" ? grp.detail.trim() : typeof grp.caption === "string" ? grp.caption.trim() : "";
        const elementIds = Array.isArray(grp.elementIds) ? grp.elementIds.map((x) => String(x || "").trim()).filter(Boolean) : null;
        const callout =
          grp.callout && typeof grp.callout === "object"
            ? {
                x: safeFinite(grp.callout.x, vbW / 2, 0, vbW),
                y: safeFinite(grp.callout.y, vbH / 2, 0, vbH),
                labelX: safeFinite(grp.callout.labelX ?? grp.callout.x, vbW / 2, 16, vbW - 16),
                labelY: safeFinite(grp.callout.labelY, 22, 12, vbH - 12),
                label: String(grp.callout.label || label).trim(),
              }
            : null;
        groups.push({ id, label, title, detail, elementIds, callout, isAll: id.toLowerCase() === "all" || grp.all === true });
      });
    }
    let activeGroupId =
      typeof spec?.initialGroup === "string" && groups.some((g) => g.id === spec.initialGroup)
        ? spec.initialGroup
        : groups.length > 0
          ? groups[0].id
          : null;

    const hasExplodeElements = elements.some((e) => e.explode && (e.explode.dx !== 0 || e.explode.dy !== 0 || e.explode.deg !== 0));
    const scrubSpec =
      spec?.scrub && typeof spec.scrub === "object"
        ? spec.scrub
        : hasExplodeElements
          ? { initial: 0, min: 0, max: 1 }
          : null;
    let scrubProgress = scrubSpec ? safeFinite(scrubSpec.initial ?? scrubSpec.value, 0, 0, 1) : 0;
    const useMatteStage =
      spec?.style === "studio" ||
      spec?.style === "matte" ||
      Boolean(scrubSpec) ||
      groups.length > 0 ||
      elements.some((e) => e.kind === "path" || e.kind === "polygon");

    // State
    const declaredLayerIds = new Set(layers.map((l) => l.id));
    for (const st of stages) {
      if (Array.isArray(st.showLayers)) {
        for (const lid of st.showLayers) declaredLayerIds.add(lid);
      }
    }
    const visibleLayers = new Set(layers.filter((l) => l.visible).map((l) => l.id));
    let activeStageIdx = stages.length > 0 ? 0 : -1;
    if (activeStageIdx >= 0 && Array.isArray(stages[0].showLayers)) {
      visibleLayers.clear();
      for (const lid of stages[0].showLayers) visibleLayers.add(lid);
    }

    function isElementLayerVisible(def) {
      return !def?.layer || !declaredLayerIds.has(def.layer) || visibleLayers.has(def.layer);
    }

    const rawInitialSel = typeof spec?.selectedId === "string" && spec.selectedId.trim() ? spec.selectedId.trim() : null;
    let selectedId = rawInitialSel && elementById.has(rawInitialSel) ? rawInitialSel : null;
    let hoveredId = null;

    // 1. Quiet typographic layer toggles bar (if layers[] defined)
    const layerBtnRefs = new Map();
    if (layers.length > 0) {
      const layerBar = el("div", { className: "lui-visual-layers", role: "group", "aria-label": "Scene layers" });
      for (const layer of layers) {
        const isOn = visibleLayers.has(layer.id);
        const iconSlot = el("span", "lui-visual-layer-icon", iconSvg(isOn ? "check" : "minus", 11));
        const btn = el(
          "button",
          {
            type: "button",
            className: `lui-visual-layer-btn${isOn ? " is-active" : ""}`,
            "aria-pressed": String(isOn),
            dataset: { layerId: layer.id },
            onClick: () => {
              if (visibleLayers.has(layer.id)) visibleLayers.delete(layer.id);
              else visibleLayers.add(layer.id);
              if (selectedId) {
                const selDef = elementById.get(selectedId);
                if (selDef && !isElementLayerVisible(selDef)) {
                  selectedId = null;
                }
              }
              updateVisualView();
            },
          },
          iconSlot,
          el("span", { className: "lui-visual-layer-label", text: layer.label }),
        );
        layerBtnRefs.set(layer.id, { btn, iconSlot });
        layerBar.appendChild(btn);
      }
      bodyMount.appendChild(layerBar);
    }

    // 2. Build SVG ONCE for in-place DOM updates preserving keyboard focus & CSS transitions
    const svgWrap = el("div", `lui-visual-canvas${useMatteStage ? " is-matte-stage" : ""}`);
    const svg = svgEl("svg", {
      class: "lui-visual-svg",
      viewBox: `${vbX} ${vbY} ${vbW} ${vbH}`,
      role: "img",
      "aria-label": typeof spec?.title === "string" && spec.title.trim() ? spec.title.trim() : "Interactive visual illustration",
    });

    const markerPrefix = `lui-vis-arr-${Math.random().toString(36).slice(2, 8)}`;
    const defsEl = svgEl("defs");
    const markerIdsByColor = Object.create(null);
    const makeVisualMarker = (id, strokeColor) =>
      svgEl(
        "marker",
        {
          id,
          viewBox: "0 0 10 10",
          refX: "8.2",
          refY: "5",
          markerWidth: "8",
          markerHeight: "8",
          markerUnits: "userSpaceOnUse",
          orient: "auto-start-reverse",
        },
        svgEl("path", {
          d: "M2.2 2 Q5.4 3.8 8.2 5 M2.2 8 Q5.4 6.2 8.2 5",
          fill: "none",
          stroke: strokeColor,
          "stroke-width": "1.35",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        }),
      );
    for (const key of ["ink", "emerald", "terracotta", "teal", "blue", "amber", "violet", "muted"]) {
      const mId = `${markerPrefix}-${key}`;
      markerIdsByColor[key] = mId;
      defsEl.appendChild(makeVisualMarker(mId, VISUAL_SEMANTIC_COLORS[key].stroke));
    }
    svg.appendChild(defsEl);
    svgWrap.appendChild(svg);
    bodyMount.appendChild(svgWrap);

    const elementRefs = [];
    const interactiveRefs = [];

    for (const def of elements) {
      const raw = def.raw;
      const c = def.colorToken;
      const gAttrs = {
        class: `lui-visual-el lui-visual-kind-${def.kind}${def.interactive ? " is-interactive" : ""}`,
        "data-el-id": def.id,
        "data-kind": def.kind,
      };
      if (def.layer) gAttrs["data-layer"] = def.layer;
      if (def.interactive) {
        gAttrs.role = "button";
        gAttrs.tabindex = "0";
        gAttrs["aria-pressed"] = "false";
        gAttrs["aria-label"] = def.label
          ? def.sublabel
            ? `${def.label}: ${def.sublabel}`
            : def.label
          : def.kind === "pin"
            ? `Hotspot ${def.pinNumber}`
            : def.id;
      }

      const g = svgEl("g", gAttrs);
      if (def.opacity !== null) {
        g.setAttribute("opacity", String(def.opacity));
      }

      if (def.kind === "zone") {
        const x = safeFinite(raw.x, 16, -vbW, vbW * 2);
        const y = safeFinite(raw.y, 16, -vbH, vbH * 2);
        const w = safeFinite(raw.width ?? raw.w, 140, 20, vbW * 2);
        const h = safeFinite(raw.height ?? raw.h, 90, 20, vbH * 2);
        const rx = safeFinite(raw.rx ?? raw.r, 8, 0, 40);
        g.appendChild(
          svgEl("rect", {
            x: x.toFixed(1),
            y: y.toFixed(1),
            width: w.toFixed(1),
            height: h.toFixed(1),
            rx: rx.toFixed(1),
            fill: c.stroke,
            "fill-opacity": "0.035",
            stroke: c.stroke,
            "stroke-opacity": "0.24",
            "stroke-width": "1",
            "stroke-dasharray": def.dashed ? "4 3" : "3 3",
            class: "lui-visual-zone-rect",
          }),
        );
        if (def.label) {
          const maxChars = Math.max(8, Math.floor((w - 18) / 5.6));
          g.appendChild(
            svgEl(
              "text",
              {
                x: (x + 10).toFixed(1),
                y: (y + 15).toFixed(1),
                class: "lui-visual-zone-label",
                fill: c.strong,
              },
              truncateSvgText(def.label, maxChars),
            ),
          );
        }
      } else if (def.kind === "rect") {
        const x = safeFinite(raw.x, 24, -vbW, vbW * 2);
        const y = safeFinite(raw.y, 24, -vbH, vbH * 2);
        const w = safeFinite(raw.width ?? raw.w, 96, 12, vbW * 2);
        const h = safeFinite(raw.height ?? raw.h, 44, 12, vbH * 2);
        const rx = safeFinite(raw.rx ?? raw.r, 6, 0, 32);
        const useTintedFill = def.filled === true;
        g.appendChild(
          svgEl("rect", {
            x: x.toFixed(1),
            y: y.toFixed(1),
            width: w.toFixed(1),
            height: h.toFixed(1),
            rx: rx.toFixed(1),
            fill: useTintedFill ? c.soft : "var(--surface-card)",
            stroke: useTintedFill ? c.stroke : "var(--lui-hairline-strong)",
            "stroke-opacity": useTintedFill ? "0.48" : "1",
            "stroke-width": useTintedFill ? def.strokeWidth.toFixed(1) : "1",
            "stroke-dasharray": def.dashed ? "4 3" : undefined,
            class: "lui-visual-shape-rect",
          }),
        );
        if (def.label) {
          const maxChars = Math.max(6, Math.floor((w - 14) / 6));
          const cx = x + w / 2;
          g.appendChild(
            svgEl(
              "text",
              {
                x: cx.toFixed(1),
                y: (y + (def.sublabel ? h / 2 - 2 : h / 2 + 3.8)).toFixed(1),
                "text-anchor": "middle",
                class: "lui-visual-node-label",
              },
              truncateSvgText(def.label, maxChars),
            ),
          );
          if (def.sublabel && h >= 34) {
            g.appendChild(
              svgEl(
                "text",
                {
                  x: cx.toFixed(1),
                  y: (y + h / 2 + 11.5).toFixed(1),
                  "text-anchor": "middle",
                  class: "lui-visual-node-sub",
                },
                truncateSvgText(def.sublabel, maxChars + 2),
              ),
            );
          }
        }
      } else if (def.kind === "circle") {
        const cx = safeFinite(raw.cx ?? raw.x, vbW / 2, -vbW, vbW * 2);
        const cy = safeFinite(raw.cy ?? raw.y, vbH / 2, -vbH, vbH * 2);
        const r = safeFinite(raw.r ?? raw.radius, 24, 3, Math.max(vbW, vbH));
        g.appendChild(
          svgEl("circle", {
            cx: cx.toFixed(1),
            cy: cy.toFixed(1),
            r: r.toFixed(1),
            fill: def.filled === false ? "none" : c.soft,
            stroke: c.stroke,
            "stroke-width": def.strokeWidth.toFixed(1),
            "stroke-dasharray": def.dashed ? "4 3" : undefined,
            class: "lui-visual-shape-circle",
          }),
        );
        if (def.label) {
          if (r >= 19) {
            const maxChars = Math.max(5, Math.floor((r * 1.7) / 5.8));
            g.appendChild(
              svgEl(
                "text",
                {
                  x: cx.toFixed(1),
                  y: (cy + (def.sublabel ? -1.5 : 3.5)).toFixed(1),
                  "text-anchor": "middle",
                  class: "lui-visual-node-label",
                },
                truncateSvgText(def.label, maxChars),
              ),
            );
            if (def.sublabel && r >= 24) {
              g.appendChild(
                svgEl(
                  "text",
                  {
                    x: cx.toFixed(1),
                    y: (cy + 10.5).toFixed(1),
                    "text-anchor": "middle",
                    class: "lui-visual-node-sub",
                  },
                  truncateSvgText(def.sublabel, maxChars + 2),
                ),
              );
            }
          } else {
            g.appendChild(
              svgEl(
                "text",
                {
                  x: cx.toFixed(1),
                  y: (cy + r + 13).toFixed(1),
                  "text-anchor": "middle",
                  class: "lui-visual-node-sub",
                },
                truncateSvgText(def.label, 18),
              ),
            );
          }
        }
      } else if (def.kind === "ellipse") {
        const cx = safeFinite(raw.cx ?? raw.x, vbW / 2, -vbW, vbW * 2);
        const cy = safeFinite(raw.cy ?? raw.y, vbH / 2, -vbH, vbH * 2);
        const rx = safeFinite(raw.rx, 42, 4, vbW);
        const ry = safeFinite(raw.ry, 24, 4, vbH);
        g.appendChild(
          svgEl("ellipse", {
            cx: cx.toFixed(1),
            cy: cy.toFixed(1),
            rx: rx.toFixed(1),
            ry: ry.toFixed(1),
            fill: def.filled === false ? "none" : c.soft,
            stroke: c.stroke,
            "stroke-width": def.strokeWidth.toFixed(1),
            "stroke-dasharray": def.dashed ? "4 3" : undefined,
            class: "lui-visual-shape-ellipse",
          }),
        );
        if (def.label) {
          const maxChars = Math.max(6, Math.floor((rx * 1.7) / 5.8));
          const inside = ry >= 16;
          g.appendChild(
            svgEl(
              "text",
              {
                x: cx.toFixed(1),
                y: (inside ? cy + (def.sublabel ? -1.5 : 3.5) : cy + ry + 13).toFixed(1),
                "text-anchor": "middle",
                class: inside ? "lui-visual-node-label" : "lui-visual-node-sub",
              },
              truncateSvgText(def.label, maxChars),
            ),
          );
          if (inside && def.sublabel && ry >= 22) {
            g.appendChild(
              svgEl(
                "text",
                {
                  x: cx.toFixed(1),
                  y: (cy + 10.5).toFixed(1),
                  "text-anchor": "middle",
                  class: "lui-visual-node-sub",
                },
                truncateSvgText(def.sublabel, maxChars + 2),
              ),
            );
          }
        }
      } else if (def.kind === "line" || def.kind === "arrow") {
        const fromPt = parseVisualPoint(raw.from, vbW, vbH);
        const toPt = parseVisualPoint(raw.to, vbW, vbH);
        const x1 = safeFinite(raw.x1 ?? fromPt?.x, 30, -vbW, vbW * 2);
        const y1 = safeFinite(raw.y1 ?? fromPt?.y, vbH / 2, -vbH, vbH * 2);
        const x2 = safeFinite(raw.x2 ?? toPt?.x, vbW - 30, -vbW, vbW * 2);
        const y2 = safeFinite(raw.y2 ?? toPt?.y, vbH / 2, -vbH, vbH * 2);
        const hasCtrl = Number.isFinite(Number(raw.cx)) && Number.isFinite(Number(raw.cy));
        const curveOffset = Number.isFinite(Number(raw.curve)) ? safeFinite(raw.curve, 0, -240, 240) : 0;

        let d;
        let mx = (x1 + x2) / 2;
        let my = (y1 + y2) / 2;

        if (hasCtrl || curveOffset !== 0) {
          let ctrlX;
          let ctrlY;
          if (hasCtrl) {
            ctrlX = safeFinite(raw.cx, mx, -vbW, vbW * 2);
            ctrlY = safeFinite(raw.cy, my, -vbH, vbH * 2);
          } else {
            const dx = x2 - x1;
            const dy = y2 - y1;
            const dist = Math.hypot(dx, dy) || 1;
            ctrlX = mx + (-dy / dist) * curveOffset;
            ctrlY = my + (dx / dist) * curveOffset;
          }
          d = `M${x1.toFixed(1)},${y1.toFixed(1)} Q${ctrlX.toFixed(1)},${ctrlY.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`;
          mx = 0.25 * x1 + 0.5 * ctrlX + 0.25 * x2;
          my = 0.25 * y1 + 0.5 * ctrlY + 0.25 * y2;
        } else {
          d = `M${x1.toFixed(1)},${y1.toFixed(1)} L${x2.toFixed(1)},${y2.toFixed(1)}`;
        }

        if (def.interactive) {
          g.appendChild(
            svgEl("path", {
              d,
              fill: "none",
              stroke: "transparent",
              "stroke-width": "12",
            }),
          );
        }
        const strokeAttrs = {
          d,
          fill: "none",
          stroke: c.stroke,
          "stroke-width": def.strokeWidth.toFixed(1),
          "stroke-linecap": "round",
          "stroke-dasharray": def.dashed ? "4 3" : undefined,
          class: def.kind === "arrow" ? "lui-visual-arrow" : "lui-visual-line",
        };
        if (def.kind === "arrow") {
          const mId = markerIdsByColor[c.key] || markerIdsByColor.muted;
          strokeAttrs["marker-end"] = `url(#${mId})`;
          if (raw.bidirectional === true) strokeAttrs["marker-start"] = `url(#${mId})`;
        }
        g.appendChild(svgEl("path", strokeAttrs));

        if (def.label) {
          const segDist = Math.hypot(x2 - x1, y2 - y1);
          const liftShortStraight = !hasCtrl && curveOffset === 0 && segDist < 72;
          const pill = buildEdgeLabelPill(mx, liftShortStraight ? my - 10 : my, def.label, 20);
          if (pill) g.appendChild(pill);
        }
      } else if (def.kind === "polyline" || def.kind === "polygon") {
        const pts = Array.isArray(raw.points)
          ? raw.points.map((p) => parseVisualPoint(p, vbW, vbH)).filter(Boolean)
          : [];
        if (pts.length < 2) continue;
        const ptsAttr = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
        const closed = def.kind === "polygon" || raw.closed === true;
        g.appendChild(
          svgEl(closed ? "polygon" : "polyline", {
            points: ptsAttr,
            fill: closed && def.filled !== false ? (def.filled === true && c.key === "ink" ? c.stroke : c.soft) : "none",
            stroke: c.stroke,
            "stroke-width": def.strokeWidth.toFixed(1),
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
            "stroke-dasharray": def.dashed ? "4 3" : undefined,
            class: "lui-visual-polyline",
          }),
        );
        if (def.label) {
          const mid = pts[Math.floor(pts.length / 2)];
          const pill = buildEdgeLabelPill(mid.x, mid.y - 10, def.label, 20);
          if (pill) g.appendChild(pill);
        }
      } else if (def.kind === "path") {
        const safeD = sanitizeSvgPathD(raw.d);
        if (!safeD) continue;
        if (def.interactive) {
          g.appendChild(svgEl("path", { d: safeD, fill: "none", stroke: "transparent", "stroke-width": "12" }));
        }
        const pathFill =
          def.filled === true
            ? c.key === "ink"
              ? c.stroke
              : c.soft
            : def.filled === false
              ? "none"
              : "none";
        g.appendChild(
          svgEl("path", {
            d: safeD,
            fill: pathFill,
            stroke: c.stroke,
            "stroke-width": def.strokeWidth.toFixed(1),
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
            "stroke-dasharray": def.dashed ? "4 3" : undefined,
            class: "lui-visual-path",
          }),
        );
      } else if (def.kind === "curve") {
        const pts = Array.isArray(raw.points)
          ? raw.points.map((p) => parseVisualPoint(p, vbW, vbH)).filter(Boolean)
          : [];
        let d = "";
        let labelPt = null;

        if (pts.length >= 2) {
          d = buildCatmullRomSvgPath(pts);
          const midF = (pts.length - 1) / 2;
          const lo = Math.floor(midF);
          const hi = Math.ceil(midF);
          labelPt = {
            x: (pts[lo].x + pts[hi].x) / 2,
            y: (pts[lo].y + pts[hi].y) / 2,
          };
        } else {
          const fromPt = parseVisualPoint(raw.from, vbW, vbH);
          const toPt = parseVisualPoint(raw.to, vbW, vbH);
          const x1 = safeFinite(raw.x1 ?? fromPt?.x, NaN, -vbW, vbW * 2);
          const y1 = safeFinite(raw.y1 ?? fromPt?.y, NaN, -vbH, vbH * 2);
          const x2 = safeFinite(raw.x2 ?? toPt?.x, NaN, -vbW, vbW * 2);
          const y2 = safeFinite(raw.y2 ?? toPt?.y, NaN, -vbH, vbH * 2);
          if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) {
            continue;
          }
          if (
            Number.isFinite(Number(raw.cx1)) &&
            Number.isFinite(Number(raw.cy1)) &&
            Number.isFinite(Number(raw.cx2)) &&
            Number.isFinite(Number(raw.cy2))
          ) {
            const cx1 = safeFinite(raw.cx1, x1, -vbW, vbW * 2);
            const cy1 = safeFinite(raw.cy1, y1, -vbH, vbH * 2);
            const cx2 = safeFinite(raw.cx2, x2, -vbW, vbW * 2);
            const cy2 = safeFinite(raw.cy2, y2, -vbH, vbH * 2);
            d = `M${x1.toFixed(1)},${y1.toFixed(1)} C${cx1.toFixed(1)},${cy1.toFixed(1)} ${cx2.toFixed(1)},${cy2.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`;
            labelPt = {
              x: 0.125 * x1 + 0.375 * cx1 + 0.375 * cx2 + 0.125 * x2,
              y: 0.125 * y1 + 0.375 * cy1 + 0.375 * cy2 + 0.125 * y2,
            };
          } else {
            const mx = (x1 + x2) / 2;
            const my = (y1 + y2) / 2;
            const dx = x2 - x1;
            const dy = y2 - y1;
            const dist = Math.hypot(dx, dy) || 1;
            const bend = safeFinite(raw.curvature, 0.24, -1, 1) * Math.min(90, dist * 0.45);
            const cx = Number.isFinite(Number(raw.cx)) ? safeFinite(raw.cx, mx, -vbW, vbW * 2) : mx + (-dy / dist) * bend;
            const cy = Number.isFinite(Number(raw.cy)) ? safeFinite(raw.cy, my, -vbH, vbH * 2) : my + (dx / dist) * bend;
            d = `M${x1.toFixed(1)},${y1.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`;
            labelPt = {
              x: 0.25 * x1 + 0.5 * cx + 0.25 * x2,
              y: 0.25 * y1 + 0.5 * cy + 0.25 * y2,
            };
          }
        }

        if (!d) continue;
        if (def.interactive) {
          g.appendChild(svgEl("path", { d, fill: "none", stroke: "transparent", "stroke-width": "12" }));
        }
        const curveAttrs = {
          d,
          fill: def.filled === true ? c.soft : "none",
          stroke: c.stroke,
          "stroke-width": def.strokeWidth.toFixed(1),
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          "stroke-dasharray": def.dashed ? "4 3" : undefined,
          class: "lui-visual-curve",
        };
        if (raw.arrow === true) {
          curveAttrs["marker-end"] = `url(#${markerIdsByColor[c.key] || markerIdsByColor.muted})`;
        }
        g.appendChild(svgEl("path", curveAttrs));
        if (raw.arrow !== true && pts.length >= 2) {
          const endPt = pts[pts.length - 1];
          g.appendChild(
            svgEl("circle", {
              cx: endPt.x.toFixed(1),
              cy: endPt.y.toFixed(1),
              r: "2.6",
              fill: "var(--surface-card)",
              stroke: c.stroke,
              "stroke-width": "1.4",
            }),
          );
        }
        if (def.label && labelPt) {
          const pill = buildEdgeLabelPill(labelPt.x, labelPt.y, def.label, 20);
          if (pill) g.appendChild(pill);
        }
      } else if (def.kind === "text") {
        const textBody = typeof raw.text === "string" && raw.text.trim() ? raw.text.trim() : def.label;
        if (!textBody) continue;
        const x = safeFinite(raw.x, vbW / 2, -vbW, vbW * 2);
        const y = safeFinite(raw.y, vbH / 2, -vbH, vbH * 2);
        const rawAlign = String(raw.align || raw.anchor || "middle").trim().toLowerCase();
        const anchor = rawAlign === "left" || rawAlign === "start" ? "start" : rawAlign === "right" || rawAlign === "end" ? "end" : "middle";
        const fontSize = safeFinite(raw.size ?? raw.fontSize, 11.5, 8.5, 22);
        const hasExplicitColor = typeof raw.color === "string" && hasOwn(VISUAL_SEMANTIC_COLORS, raw.color.trim().toLowerCase());
        g.appendChild(
          svgEl(
            "text",
            {
              x: x.toFixed(1),
              y: y.toFixed(1),
              "text-anchor": anchor,
              "font-size": `${fontSize.toFixed(1)}px`,
              fill: hasExplicitColor ? c.strong : "var(--text-primary)",
              class: `lui-visual-text${raw.weight === "semibold" || raw.weight === "bold" ? " is-strong" : ""}`,
            },
            truncateSvgText(textBody, 48),
          ),
        );
        if (def.sublabel) {
          g.appendChild(
            svgEl(
              "text",
              {
                x: x.toFixed(1),
                y: (y + fontSize + 2.5).toFixed(1),
                "text-anchor": anchor,
                class: "lui-visual-node-sub",
              },
              truncateSvgText(def.sublabel, 48),
            ),
          );
        }
      } else if (def.kind === "pin") {
        const x = safeFinite(raw.x ?? raw.cx, vbW / 2, -vbW, vbW * 2);
        const y = safeFinite(raw.y ?? raw.cy, vbH / 2, -vbH, vbH * 2);
        g.appendChild(
          svgEl("circle", {
            cx: x.toFixed(1),
            cy: y.toFixed(1),
            r: "11.5",
            fill: "none",
            stroke: c.stroke,
            "stroke-width": "1.1",
            "stroke-opacity": "0.5",
            class: "lui-visual-pin-halo",
          }),
        );
        g.appendChild(
          svgEl("circle", {
            cx: x.toFixed(1),
            cy: y.toFixed(1),
            r: "7.5",
            fill: c.stroke,
            class: "lui-visual-pin-dot",
          }),
        );
        g.appendChild(
          svgEl(
            "text",
            {
              x: x.toFixed(1),
              y: (y + 3.1).toFixed(1),
              "text-anchor": "middle",
              class: "lui-visual-pin-num",
            },
            def.pinNumber,
          ),
        );
        if (raw.showLabel === true && def.label) {
          const pill = buildEdgeLabelPill(x, y - 16, def.label, 18);
          if (pill) g.appendChild(pill);
        }
      }

      const ref = { def, g };
      elementRefs.push(ref);

      if (def.interactive) {
        interactiveRefs.push(ref);

        g.addEventListener("mouseenter", () => {
          hoveredId = def.id;
          updateVisualView();
        });
        g.addEventListener("mouseleave", () => {
          if (hoveredId === def.id) {
            hoveredId = null;
            updateVisualView();
          }
        });
        g.addEventListener("click", () => {
          selectedId = selectedId === def.id ? null : def.id;
          updateVisualView();
        });
        g.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            selectedId = selectedId === def.id ? null : def.id;
            updateVisualView();
          } else if (ev.key === "ArrowRight" || ev.key === "ArrowDown" || ev.key === "ArrowLeft" || ev.key === "ArrowUp") {
            ev.preventDefault();
            const visibleInteractive = interactiveRefs.filter((r) => isElementLayerVisible(r.def));
            if (visibleInteractive.length === 0) return;
            const curVisIdx = visibleInteractive.findIndex((r) => r.def.id === def.id);
            const delta = ev.key === "ArrowRight" || ev.key === "ArrowDown" ? 1 : -1;
            const nextRef = visibleInteractive[(Math.max(0, curVisIdx) + delta + visibleInteractive.length) % visibleInteractive.length];
            selectedId = nextRef.def.id;
            updateVisualView();
            nextRef.g.focus?.();
          }
        });
      }

      svg.appendChild(g);
    }

    // Dynamic callout overlay group (OpenAI 7-Speed Bicycle leader line + label)
    const calloutLayer = svgEl("g", { class: "lui-visual-callout-layer" });
    svg.appendChild(calloutLayer);

    // 2b. Continuous Explode / Scrub Capsule Slider directly beneath the studio stage
    let scrubRangeEl = null;
    if (scrubSpec) {
      const scrubLabelText = typeof scrubSpec.label === "string" && scrubSpec.label.trim() ? scrubSpec.label.trim() : "";
      scrubRangeEl = el("input", {
        type: "range",
        className: "lui-range is-studio-scrub",
        min: "0",
        max: "100",
        step: "1",
        value: String(Math.round(scrubProgress * 100)),
        "aria-label": scrubLabelText || "Explode view",
        style: { "--lui-pct": `${(scrubProgress * 100).toFixed(1)}%` },
      });
      const scrubWrap = el("div", "lui-visual-scrub-wrap");
      if (scrubLabelText) {
        scrubWrap.appendChild(el("div", { className: "lui-visual-scrub-label", text: scrubLabelText }));
      }
      scrubWrap.appendChild(scrubRangeEl);
      bodyMount.appendChild(scrubWrap);
      scrubRangeEl.addEventListener("input", () => {
        scrubProgress = safeFinite(Number(scrubRangeEl.value) / 100, 0, 0, 1);
        if (typeof scrubRangeEl.style?.setProperty === "function") {
          scrubRangeEl.style.setProperty("--lui-pct", `${(scrubProgress * 100).toFixed(1)}%`);
        }
        applyExplodeTransforms();
        updateCalloutLine();
      });
    }

    // 2c. OpenAI Subsystem Filter Pill Chips (All, Frame, Wheels, Drivetrain, ...)
    const groupBtnRefs = new Map();
    let groupCopyEl = null;
    if (groups.length > 0) {
      const chipRow = el("div", { className: "lui-visual-filter-chips", role: "group", "aria-label": "Subsystems" });
      for (const grp of groups) {
        const isActive = grp.id === activeGroupId;
        const cBtn = el("button", {
          type: "button",
          className: `lui-filter-chip${isActive ? " is-active" : ""}`,
          "aria-pressed": String(isActive),
          dataset: { groupId: grp.id },
          text: grp.label,
          onClick: () => {
            activeGroupId = grp.id;
            selectedId = null;
            updateVisualView();
          },
        });
        groupBtnRefs.set(grp.id, cBtn);
        chipRow.appendChild(cBtn);
      }
      bodyMount.appendChild(chipRow);
      groupCopyEl = el("div", "lui-visual-group-copy");
      bodyMount.appendChild(groupCopyEl);
    }

    function applyExplodeTransforms() {
      for (const { def, g } of elementRefs) {
        if (!def.explode) continue;
        const dx = def.explode.dx * scrubProgress;
        const dy = def.explode.dy * scrubProgress;
        const deg = def.explode.deg * scrubProgress;
        if (Math.abs(dx) < 0.05 && Math.abs(dy) < 0.05 && Math.abs(deg) < 0.05) {
          g.removeAttribute("transform");
        } else if (Math.abs(deg) >= 0.05) {
          const px = safeFinite(def.raw?.cx ?? def.raw?.x, vbW / 2, -vbW, vbW * 2);
          const py = safeFinite(def.raw?.cy ?? def.raw?.y, vbH / 2, -vbH, vbH * 2);
          g.setAttribute("transform", `translate(${dx.toFixed(1)} ${dy.toFixed(1)}) rotate(${deg.toFixed(1)} ${px.toFixed(1)} ${py.toFixed(1)})`);
        } else {
          g.setAttribute("transform", `translate(${dx.toFixed(1)} ${dy.toFixed(1)})`);
        }
      }
    }

    function updateCalloutLine() {
      clearNode(calloutLayer);
      const activeGrp = activeGroupId ? groups.find((g) => g.id === activeGroupId) : null;
      if (!activeGrp || activeGrp.isAll || !activeGrp.callout) return;
      const c = activeGrp.callout;
      const memberRef = elementRefs.find((r) => r.def.groupId === activeGrp.id && r.def.explode);
      const ox = memberRef ? memberRef.def.explode.dx * scrubProgress : 0;
      const oy = memberRef ? memberRef.def.explode.dy * scrubProgress : 0;
      const tx = c.x + ox;
      const ty = c.y + oy;
      const lx = c.labelX;
      const ly = c.labelY;
      calloutLayer.appendChild(
        svgEl("line", {
          x1: lx.toFixed(1),
          y1: (ly + 6).toFixed(1),
          x2: tx.toFixed(1),
          y2: ty.toFixed(1),
          stroke: "var(--text-strong)",
          "stroke-width": "1.1",
          "stroke-linecap": "round",
          class: "lui-visual-callout-line",
        }),
      );
      calloutLayer.appendChild(
        svgEl("circle", {
          cx: tx.toFixed(1),
          cy: ty.toFixed(1),
          r: "2.4",
          fill: "var(--text-strong)",
        }),
      );
      calloutLayer.appendChild(
        svgEl(
          "text",
          {
            x: lx.toFixed(1),
            y: ly.toFixed(1),
            "text-anchor": "middle",
            class: "lui-visual-callout-label",
          },
          c.label,
        ),
      );
    }

    // 3. Progressive stage stepper bar (if stages[] defined)
    const stageBtnRefs = [];
    let stageCaptionEl = null;
    if (stages.length > 0) {
      const stageWrap = el("div", "lui-visual-stages-wrap");
      const stageRow = el("div", { className: "lui-visual-stages", role: "group", "aria-label": "Visual stages" });
      stages.forEach((st, sIdx) => {
        const btn = el(
          "button",
          {
            type: "button",
            className: `lui-visual-stage-btn${sIdx === activeStageIdx ? " is-active" : ""}`,
            "aria-pressed": String(sIdx === activeStageIdx),
            dataset: { stageIdx: String(sIdx) },
            onClick: () => {
              activeStageIdx = sIdx;
              if (Array.isArray(st.showLayers)) {
                visibleLayers.clear();
                for (const lid of st.showLayers) visibleLayers.add(lid);
              }
              if (selectedId) {
                const selDef = elementById.get(selectedId);
                const hiddenByLayer = Boolean(selDef && !isElementLayerVisible(selDef));
                const outsideStageHl =
                  st.highlightIds.length > 0 && !st.highlightIds.includes(selectedId);
                if (hiddenByLayer || outsideStageHl) {
                  selectedId = null;
                }
              }
              updateVisualView();
            },
          },
          el("span", { className: "lui-visual-stage-num", text: String(sIdx + 1).padStart(2, "0") }),
          el("span", { text: st.label }),
        );
        stageBtnRefs.push(btn);
        stageRow.appendChild(btn);
      });
      stageWrap.appendChild(stageRow);
      stageCaptionEl = el("div", "lui-visual-stage-caption lui-hidden");
      stageWrap.appendChild(stageCaptionEl);
      bodyMount.appendChild(stageWrap);
    }

    // 4. Borderless editorial inspector below canvas (omitted when groups[] provides its own OpenAI editorial copy)
    const inspectorEl = groups.length > 0 && interactiveRefs.every((r) => !r.def.detail && !r.def.spotlight) ? null : el("div", "lui-visual-inspector");
    if (inspectorEl) bodyMount.appendChild(inspectorEl);

    function updateVisualView() {
      const activeStage = activeStageIdx >= 0 ? stages[activeStageIdx] : null;
      const stageHlSet =
        activeStage && activeStage.highlightIds.length > 0 ? new Set(activeStage.highlightIds) : null;
      const activeGrp = activeGroupId ? groups.find((g) => g.id === activeGroupId) : null;
      const groupActiveFilter = activeGrp && !activeGrp.isAll ? activeGrp : null;
      const focusId = hoveredId || selectedId;

      // Sync group chips & editorial copy
      for (const [gid, cBtn] of groupBtnRefs.entries()) {
        const isAct = gid === activeGroupId;
        cBtn.classList.toggle("is-active", isAct);
        cBtn.setAttribute("aria-pressed", String(isAct));
      }
      if (groupCopyEl && activeGrp) {
        clearNode(groupCopyEl);
        if (activeGrp.title) {
          groupCopyEl.appendChild(el("div", { className: "lui-visual-group-title", text: activeGrp.title }));
        }
        if (activeGrp.detail) {
          groupCopyEl.appendChild(el("p", { className: "lui-visual-group-detail", text: activeGrp.detail }));
        }
      }

      // Sync layer buttons
      for (const [lid, { btn, iconSlot }] of layerBtnRefs.entries()) {
        const on = visibleLayers.has(lid);
        btn.classList.toggle("is-active", on);
        btn.setAttribute("aria-pressed", String(on));
        clearNode(iconSlot);
        iconSlot.appendChild(iconSvg(on ? "check" : "minus", 11));
      }

      // Sync stage buttons & caption
      stageBtnRefs.forEach((btn, sIdx) => {
        const isCur = sIdx === activeStageIdx;
        btn.classList.toggle("is-active", isCur);
        btn.setAttribute("aria-pressed", String(isCur));
      });
      if (stageCaptionEl) {
        if (activeStage && activeStage.caption) {
          stageCaptionEl.textContent = activeStage.caption;
          stageCaptionEl.classList.remove("lui-hidden");
        } else {
          stageCaptionEl.textContent = "";
          stageCaptionEl.classList.add("lui-hidden");
        }
      }

      // Update SVG <g> classes/attributes IN PLACE (never rebuild SVG!)
      for (const { def, g } of elementRefs) {
        const isLayerVisible = isElementLayerVisible(def);
        const isFocus = def.id === focusId;
        const isSelected = def.id === selectedId;
        const isStageHl = Boolean(stageHlSet && stageHlSet.has(def.id));
        const inActiveGroup = !groupActiveFilter
          ? true
          : groupActiveFilter.elementIds
            ? groupActiveFilter.elementIds.includes(def.id)
            : def.groupId === groupActiveFilter.id;
        const isGroupDimmed = isLayerVisible && Boolean(groupActiveFilter && !inActiveGroup);
        const isDimmed =
          isLayerVisible &&
          (isGroupDimmed || (focusId ? !isFocus : Boolean(stageHlSet && !isStageHl)));

        const cls = [
          "lui-visual-el",
          `lui-visual-kind-${def.kind}`,
          def.interactive ? "is-interactive" : "",
          !isLayerVisible ? "is-layer-hidden" : "",
          isFocus ? "is-active" : "",
          isSelected ? "is-selected" : "",
          isStageHl ? "is-stage-highlight" : "",
          isGroupDimmed ? "is-group-dimmed" : "",
          isDimmed ? "is-dimmed" : "",
        ]
          .filter(Boolean)
          .join(" ");

        g.setAttribute("class", cls);
        if (!isLayerVisible) {
          g.setAttribute("aria-hidden", "true");
          if (def.interactive) g.setAttribute("tabindex", "-1");
        } else {
          g.removeAttribute("aria-hidden");
          if (def.interactive) {
            g.setAttribute("tabindex", "0");
            g.setAttribute("aria-pressed", String(isSelected));
          }
        }
      }

      applyExplodeTransforms();
      updateCalloutLine();

      if (!inspectorEl) return;

      // Update editorial inspector
      clearNode(inspectorEl);
      const inspected = focusId ? elementById.get(focusId) : null;
      const inspectedVisible = Boolean(inspected && isElementLayerVisible(inspected));

      if (!inspectedVisible) {
        inspectorEl.appendChild(
          el("div", {
            className: "lui-diagram-inspector-empty",
            text: interactiveRefs.length > 0
              ? "Click or hover a highlighted element or pin to inspect details."
              : "Visual overview.",
          }),
        );
        return;
      }

      const displayTitle = inspected.label || (inspected.pinNumber ? `Point ${inspected.pinNumber}` : inspected.id);
      const titleRowChildren = [];
      if (inspected.pinNumber) {
        titleRowChildren.push(el("span", { className: "lui-visual-inspector-badge", text: `#${inspected.pinNumber}` }));
      }
      titleRowChildren.push(el("span", { text: displayTitle }));
      if (inspected.sublabel) {
        titleRowChildren.push(el("span", { className: "lui-diagram-inspector-sub", text: inspected.sublabel }));
      }

      const infoStack = el(
        "div",
        "lui-diagram-inspector-copy",
        el("div", "lui-diagram-inspector-title", titleRowChildren),
        inspected.detail ? el("div", { className: "lui-diagram-inspector-detail", text: inspected.detail }) : null,
      );
      inspectorEl.appendChild(infoStack);

      const inspectorActions = [];
      if (inspected.spotlight && typeof opts.onAnnotatePage === "function") {
        inspectorActions.push(
          createShowOnPageButton(inspected.spotlight, opts, {
            className: "lui-ghost-btn lui-show-on-page-btn",
          }),
        );
      }
      if (typeof opts.onFollowUp === "function") {
        inspectorActions.push(
          el(
            "button",
            {
              type: "button",
              className: "lui-ghost-btn lui-diagram-ask-btn",
              onClick: () =>
                opts.onFollowUp(
                  `Explain "${displayTitle}" in "${spec?.title || "this visual"}" in more detail.`,
                ),
            },
            `Ask about ${truncateSvgText(displayTitle, 18)}`,
            iconSvg("arrowUpRight", 12),
          ),
        );
      }
      if (inspectorActions.length > 0) {
        inspectorEl.appendChild(el("div", "lui-inspector-actions", inspectorActions));
      }
    }

    updateVisualView();
    return card;
  }

  // ==========================================================================
  // Fault-Tolerant Pure-JS JSON Parser & Repair (Finalized Turns Only)
  // ==========================================================================

  function stripJsonCommentsAndExtractObject(source) {
    const firstBrace = source.indexOf("{");
    if (firstBrace === -1) return null;

    let out = "";
    let inString = false;
    let escaped = false;
    const stack = [];
    let closedAtRoot = false;

    for (let i = firstBrace; i < source.length; i++) {
      const ch = source[i];
      const next = i + 1 < source.length ? source[i + 1] : "";

      if (inString) {
        out += ch;
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === "/" && next === "/") {
        i += 2;
        while (i < source.length && source[i] !== "\n" && source[i] !== "\r") {
          i++;
        }
        if (i < source.length) out += source[i];
        continue;
      }

      if (ch === "/" && next === "*") {
        const closeIdx = source.indexOf("*/", i + 2);
        if (closeIdx === -1) {
          return null;
        }
        out += " ";
        i = closeIdx + 1;
        continue;
      }

      if (ch === '"') {
        inString = true;
        out += ch;
        continue;
      }

      if (ch === "{" || ch === "[") {
        stack.push(ch === "{" ? "}" : "]");
        out += ch;
        continue;
      }

      if (ch === "}" || ch === "]") {
        out += ch;
        if (stack.length > 0 && stack[stack.length - 1] === ch) {
          stack.pop();
          if (stack.length === 0) {
            closedAtRoot = true;
            break;
          }
        }
        continue;
      }

      out += ch;
    }

    if (inString) return null;
    if (!closedAtRoot && (stack.length === 0 || stack.length > 2)) {
      return null;
    }

    return { text: out, missingClosers: closedAtRoot ? [] : stack.slice().reverse() };
  }

  function stripTrailingJsonCommas(source) {
    let out = "";
    let inString = false;
    let escaped = false;

    for (let i = 0; i < source.length; i++) {
      const ch = source[i];
      if (inString) {
        out += ch;
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
        out += ch;
        continue;
      }
      if (ch === ",") {
        let j = i + 1;
        while (j < source.length && /\s/.test(source[j])) j++;
        if (j >= source.length || source[j] === "}" || source[j] === "]") {
          continue;
        }
      }
      out += ch;
    }

    return out;
  }

  /**
   * Parses a Liquid UI JSON specification.
   * Strict JSON.parse always runs first; bounded repair runs ONLY when allowRepair === true (!isStreaming).
   */
  function parseLiquidUiSpec(rawText, { allowRepair = false } = {}) {
    if (typeof rawText !== "string") {
      return { ok: false, spec: null, repaired: false, error: "Widget specification must be a JSON string." };
    }
    const trimmed = rawText.trim();
    if (!trimmed) {
      return { ok: false, spec: null, repaired: false, error: "Empty widget specification." };
    }

    try {
      const parsed = JSON.parse(trimmed);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return { ok: false, spec: null, repaired: false, error: "Widget specification must be a JSON object." };
      }
      return { ok: true, spec: parsed, repaired: false };
    } catch (strictErr) {
      if (allowRepair !== true) {
        return {
          ok: false,
          spec: null,
          repaired: false,
          error: strictErr?.message || "Could not parse structured widget JSON.",
        };
      }
    }

    const extracted = stripJsonCommentsAndExtractObject(trimmed);
    if (!extracted) {
      return { ok: false, spec: null, repaired: false, error: "Could not parse structured widget JSON." };
    }

    const withoutCommas = stripTrailingJsonCommas(extracted.text);
    const repairedText =
      extracted.missingClosers.length > 0
        ? withoutCommas + extracted.missingClosers.join("")
        : withoutCommas;

    try {
      const repaired = JSON.parse(repairedText);
      if (!repaired || typeof repaired !== "object" || Array.isArray(repaired)) {
        return { ok: false, spec: null, repaired: false, error: "Widget specification must be a JSON object." };
      }
      return { ok: true, spec: repaired, repaired: true };
    } catch (repairErr) {
      return {
        ok: false,
        spec: null,
        repaired: false,
        error: repairErr?.message || "Could not parse structured widget JSON.",
      };
    }
  }

  // ==========================================================================
  // Fallback & Main Entrypoints
  // ==========================================================================

  function renderFallbackCard(title, message, rawText = "") {
    const card = el("div", { className: "lui-card lui-fallback", dataset: { luiType: "fallback" } });
    card.appendChild(
      el(
        "div",
        "lui-header",
        el("div", "lui-header-text", el("h4", { className: "lui-title", text: title }), el("p", { className: "lui-subtitle", text: message })),
        el("div", { className: "lui-header-actions", style: { color: "var(--text-muted)" } }, iconSvg("info", 14)),
      ),
    );
    if (rawText) {
      const preview = rawText.length > 480 ? `${rawText.slice(0, 480)}…` : rawText;
      card.appendChild(el("pre", { className: "lui-fallback-pre", text: preview }));
    }
    return card;
  }

  /**
   * Renders a declarative Liquid UI widget specification into a borderless DOM element.
   */
  function renderWidget(specInput, opts = {}) {
    let spec = specInput;
    let rawSource = "";

    if (typeof specInput === "string") {
      rawSource = specInput;
      const parsedRes = parseLiquidUiSpec(specInput, { allowRepair: opts?.allowRepair === true });
      if (!parsedRes.ok) {
        return renderFallbackCard("Interactive view unavailable", "Could not parse structured widget JSON.", rawSource);
      }
      spec = parsedRes.spec;
    }

    if (!spec || typeof spec !== "object" || Array.isArray(spec)) {
      return renderFallbackCard("Interactive view unavailable", "Widget specification must be a JSON object.", rawSource);
    }

    const type = String(spec.type || "").trim().toLowerCase();
    switch (type) {
      case "simulator":
      case "calculator":
        return renderSimulator(spec, opts);
      case "chart":
        return renderChart(spec, opts);
      case "quiz":
        return renderQuiz(spec, opts);
      case "flashcards":
        return renderFlashcards(spec, opts);
      case "compare":
        return renderCompare(spec, opts);
      case "checklist":
      case "steps":
        return renderChecklist(spec, opts);
      case "guided_steps":
      case "walkthrough":
        return renderGuidedSteps(spec, opts);
      case "diagram":
      case "flow":
        return renderDiagram(spec, opts);
      case "visual":
      case "illustration":
      case "canvas":
      case "scene":
        return renderVisual(spec, opts);
      case "metrics":
        return renderMetrics(spec, opts);
      case "tabs":
        return renderTabs(spec, opts);
      case "selector":
      case "configurator":
      case "preferences":
        return renderSelector(spec, opts);
      default:
        return renderFallbackCard(
          typeof spec.title === "string" && spec.title.trim() ? spec.title.trim() : "Unsupported interactive widget",
          type ? `Unrecognized widget type "${type}".` : "Missing widget type field.",
        );
    }
  }

  /**
   * Builds a calm borderless shimmer card while a ```liquid-ui block is streaming.
   */
  function createStreamingPlaceholder(titleHint = "") {
    const label = typeof titleHint === "string" && titleHint.trim() ? titleHint.trim() : "Building interactive view…";
    return el(
      "div",
      { className: "lui-card lui-streaming-card", role: "status", "aria-live": "polite" },
      el("div", "lui-streaming-head", el("span", "lui-streaming-spark", iconSvg("spark", 14)), el("span", { className: "lui-streaming-label", text: label })),
      el(
        "div",
        "lui-skeleton-stack",
        el("div", "lui-skeleton-line w-72"),
        el("div", "lui-skeleton-line w-100"),
        el("div", "lui-skeleton-line w-54"),
      ),
    );
  }

  // ==========================================================================
  // Markdown Auto-Enhancement: Sortable Tables & Interactive Task Lists
  // ==========================================================================

  function parseSortableValue(text) {
    const cleaned = String(text ?? "").trim();
    if (!cleaned || cleaned === "—" || cleaned === "-" || /^n\/?a$/i.test(cleaned)) {
      return { kind: "empty", num: Infinity, text: cleaned };
    }
    const numMatch = /^([+-])?(?:\$|€|£|¥)?\s*([\d,]+(?:\.\d+)?)\s*(%|ms|s|kb|mb|gb|tb|x)?$/i.exec(cleaned);
    if (numMatch) {
      const sign = numMatch[1] === "-" ? -1 : 1;
      const numeric = Number(numMatch[2].replace(/,/g, "")) * sign;
      if (Number.isFinite(numeric)) {
        return { kind: "num", num: numeric, text: cleaned };
      }
    }
    return { kind: "str", num: NaN, text: cleaned };
  }

  function enhanceMarkdownTable(table) {
    if (!table || table.dataset.luiEnhanced === "1") return;
    if (table.classList.contains("lui-compare-table")) return;
    table.dataset.luiEnhanced = "1";

    const thead = table.tHead || table.querySelector?.("thead");
    const tbody = table.tBodies?.[0] || table.querySelector?.("tbody");
    if (!thead || !tbody) return;

    const headerRow = thead.rows?.[0] || thead.querySelector?.("tr");
    if (!headerRow) return;

    const rawCells = headerRow.cells ? Array.from(headerRow.cells) : Array.from(headerRow.children || []);
    const ths = rawCells.filter((c) => String(c.tagName || "").toUpperCase() === "TH");
    if (ths.length === 0) return;

    ths.forEach((th, colIdx) => {
      th.classList.add("lui-sortable-th");
      th.setAttribute("role", "button");
      th.setAttribute("tabindex", "0");
      th.setAttribute("aria-sort", "none");

      const inner = el("span", "lui-th-inner");
      while (th.firstChild) {
        inner.appendChild(th.firstChild);
      }
      const sortIcon = iconSvg("chevronUp", 10);
      sortIcon.classList.add("lui-sort-icon");
      inner.appendChild(sortIcon);
      th.appendChild(inner);

      const toggleSort = () => {
        const current = th.getAttribute("aria-sort");
        const nextDir = current === "ascending" ? "descending" : "ascending";
        for (const other of ths) {
          other.setAttribute("aria-sort", other === th ? nextDir : "none");
        }

        const rows = Array.from(tbody.rows || tbody.children || []);
        const factor = nextDir === "ascending" ? 1 : -1;
        rows.sort((rowA, rowB) => {
          const cellsA = rowA.cells || rowA.children || [];
          const cellsB = rowB.cells || rowB.children || [];
          const cellA = cellsA[colIdx]?.textContent || "";
          const cellB = cellsB[colIdx]?.textContent || "";
          const a = parseSortableValue(cellA);
          const b = parseSortableValue(cellB);

          if (a.kind === "empty" && b.kind === "empty") return 0;
          if (a.kind === "empty") return 1;
          if (b.kind === "empty") return -1;

          if (a.kind === "num" && b.kind === "num") {
            return (a.num - b.num) * factor;
          }
          return a.text.localeCompare(b.text, undefined, { numeric: true, sensitivity: "base" }) * factor;
        });

        for (const row of rows) {
          tbody.appendChild(row);
        }
      };

      th.addEventListener("click", toggleSort);
      th.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          toggleSort();
        }
      });
    });
  }

  function enhanceMarkdownTaskItem(li) {
    if (!li || li.dataset.luiTaskEnhanced === "1") return;
    const first = li.firstChild;
    if (!first || first.nodeType !== 3) return; // Text node check (Node.TEXT_NODE === 3)

    const match = /^\s*\[([ xX])\](?:\s+|$)/.exec(first.nodeValue || "");
    if (!match) return;

    li.dataset.luiTaskEnhanced = "1";
    const initialChecked = match[1].toLowerCase() === "x";
    const remainder = (first.nodeValue || "").slice(match[0].length);
    if (remainder) {
      first.nodeValue = remainder;
    } else {
      li.removeChild(first);
    }

    const parentList = li.parentElement;
    if (parentList && (parentList.tagName === "UL" || parentList.tagName === "OL")) {
      parentList.classList.add("lui-task-list");
    }

    li.classList.add("lui-task-item");
    if (initialChecked) li.classList.add("is-checked");

    const textWrap = el("span", "lui-task-text");
    while (li.firstChild) {
      textWrap.appendChild(li.firstChild);
    }

    const boxBtn = el(
      "button",
      {
        type: "button",
        className: "lui-checkbox-btn",
        role: "checkbox",
        "aria-checked": String(initialChecked),
        "aria-label": textWrap.textContent.trim() || "Toggle task",
      },
      checkboxIconSvg(initialChecked),
    );

    boxBtn.addEventListener("click", () => {
      const next = boxBtn.getAttribute("aria-checked") !== "true";
      boxBtn.setAttribute("aria-checked", String(next));
      li.classList.toggle("is-checked", next);
      clearNode(boxBtn);
      boxBtn.appendChild(checkboxIconSvg(next));
    });

    li.appendChild(boxBtn);
    li.appendChild(textWrap);
  }

  /**
   * Automatically enhances standard Markdown tables (sortable) and task lists (interactive).
   */
  function enhanceMarkdownElement(containerEl, _opts = {}) {
    if (!containerEl || typeof containerEl.querySelectorAll !== "function") return;
    for (const table of containerEl.querySelectorAll("table")) {
      enhanceMarkdownTable(table);
    }
    for (const li of containerEl.querySelectorAll("li")) {
      if (li.closest?.(".lui-card")) continue;
      enhanceMarkdownTaskItem(li);
    }
  }

  root.AntigravityLiquidUI = Object.freeze({
    safeEvaluateFormula,
    parseLiquidUiSpec,
    renderWidget,
    createStreamingPlaceholder,
    enhanceMarkdownElement,
  });
})(typeof window !== "undefined" ? window : globalThis);
