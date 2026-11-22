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
    } else if (name === "info") {
      svg.appendChild(svgEl("circle", { cx: "12", cy: "12", r: "8.5" }));
      addPath("M12 11v5M12 8h.01");
    } else if (name === "sort") {
      addPath("M8 9l4-4 4 4M8 15l4 4 4-4");
    }

    return svg;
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

  // ==========================================================================
  // 1. Simulator / Calculator Widget
  // ==========================================================================

  function renderSimulator(spec, opts) {
    const inputs = Array.isArray(spec.inputs) ? spec.inputs : [];
    const outputs = Array.isArray(spec.outputs) ? spec.outputs : [];
    const plot = spec.plot && typeof spec.plot === "object" ? spec.plot : null;

    const { card, headerActions, bodyMount } = createCardShell(spec, {
      ...opts,
      hasHeaderActions: inputs.length > 0,
    });

    const initialValues = Object.create(null);
    const currentValues = Object.create(null);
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
      return {
        id,
        label: String(inp?.label || id),
        min,
        max: safeMax,
        step,
        value: val,
        unit: typeof inp?.unit === "string" ? inp.unit : "",
        unitPosition: inp?.unitPosition || "",
        format: inp?.format || "",
        decimals: typeof inp?.decimals === "number" ? inp.decimals : null,
      };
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

    if (typeof spec.formulaDisplay === "string" && spec.formulaDisplay.trim()) {
      bodyMount.appendChild(el("div", { className: "lui-formula-strip", text: spec.formulaDisplay.trim() }));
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

    // Optional live plot container
    let plotRefs = null;
    if (plot && typeof plot.formula === "string" && plot.formula.trim()) {
      const readoutEl = el("div", { className: "lui-chart-readout" });
      const svg = svgEl("svg", {
        class: "lui-chart-svg",
        viewBox: "0 0 320 144",
        role: "img",
        "aria-label": plot.yLabel || spec.title || "Simulation curve",
      });
      const captionText = [plot.yLabel, plot.xLabel].filter(Boolean).join(" vs ");
      const wrap = el(
        "div",
        "lui-chart-wrap",
        el("div", "lui-chart-top", el("span", { className: "lui-chart-caption", text: captionText || "Live curve" }), readoutEl),
        svg,
      );
      bodyMount.appendChild(wrap);
      plotRefs = { svg, readoutEl, hoverIdx: null };
    }

    // Sliders & numeric inputs
    const controlsWrap = el("div", "lui-sim-controls");
    const sliderRefs = normalizedInputs.map((inp) => {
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

      const numChildren = [];
      const unitPos =
        inp.unitPosition || (inp.unit === "$" || inp.unit === "€" || inp.unit === "£" || inp.unit === "¥" ? "prefix" : "suffix");
      if (inp.unit && unitPos === "prefix") {
        numChildren.push(el("span", { className: "lui-slider-unit", text: inp.unit }));
      }
      numChildren.push(numInput);
      if (inp.unit && unitPos !== "prefix") {
        numChildren.push(el("span", { className: "lui-slider-unit", text: inp.unit }));
      }

      const row = el(
        "div",
        "lui-slider-row",
        el("div", "lui-slider-top", el("span", { className: "lui-slider-label", text: inp.label }), el("div", "lui-slider-num-wrap", numChildren)),
        rangeInput,
      );
      controlsWrap.appendChild(row);

      const syncControlUI = (val) => {
        const clamped = Math.min(inp.max, Math.max(inp.min, val));
        const clean = normalizeZero(clamped);
        currentValues[inp.id] = clean;
        const nextPct = ((clean - inp.min) / (inp.max - inp.min)) * 100;
        rangeInput.value = String(clean);
        if (typeof rangeInput.style?.setProperty === "function") {
          rangeInput.style.setProperty("--lui-pct", `${nextPct.toFixed(2)}%`);
        }
        numInput.value = String(clean);
      };

      rangeInput.addEventListener("input", () => {
        syncControlUI(Number(rangeInput.value));
        recompute();
      });

      numInput.addEventListener("input", () => {
        const parsed = Number(numInput.value);
        if (!Number.isFinite(parsed)) return;
        const clamped = Math.min(inp.max, Math.max(inp.min, parsed));
        currentValues[inp.id] = normalizeZero(clamped);
        const nextPct = ((clamped - inp.min) / (inp.max - inp.min)) * 100;
        rangeInput.value = String(clamped);
        if (typeof rangeInput.style?.setProperty === "function") {
          rangeInput.style.setProperty("--lui-pct", `${nextPct.toFixed(2)}%`);
        }
        recompute();
      });

      numInput.addEventListener("blur", () => {
        syncControlUI(Number.isFinite(Number(numInput.value)) ? Number(numInput.value) : currentValues[inp.id]);
        recompute();
      });

      return { inp, syncControlUI };
    });

    if (sliderRefs.length > 0) {
      bodyMount.appendChild(controlsWrap);
    }

    function computeScope() {
      const scope = Object.create(null);
      for (const inp of normalizedInputs) {
        scope[inp.id] = currentValues[inp.id];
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
        ref.valueEl.textContent = formatValue(val, outSpec);
      }
      return scope;
    }

    function renderLivePlot(baseScope) {
      if (!plotRefs) return;
      const { svg, readoutEl } = plotRefs;
      clearNode(svg);

      const xVar = typeof plot.xVar === "string" && plot.xVar.trim() ? plot.xVar.trim() : "x";
      const rawMin = evalNumOrFormula(plot.xMin, baseScope);
      const rawMax = evalNumOrFormula(plot.xMax, baseScope);
      const matchingSlider = normalizedInputs.find((i) => i.id === xVar);
      const xMin = Number.isFinite(rawMin) ? rawMin : matchingSlider ? matchingSlider.min : 0;
      const xMax = Number.isFinite(rawMax) && rawMax > xMin ? rawMax : matchingSlider ? matchingSlider.max : xMin + 10;
      const steps = Math.max(4, Math.min(64, Math.trunc(Number(plot.steps) || 24)));
      const kind = plot.kind === "bar" ? "bar" : "line";

      const points = [];
      for (let i = 0; i <= steps; i++) {
        const xi = xMin + ((xMax - xMin) * i) / steps;
        const ptScope = Object.assign(Object.create(null), baseScope);
        ptScope.x = xi;
        ptScope[xVar] = xi;
        let yi = NaN;
        try {
          yi = safeEvaluateFormula(plot.formula, ptScope);
        } catch {
          yi = NaN;
        }
        points.push({ x: normalizeZero(xi), y: Number.isFinite(yi) ? normalizeZero(yi) : NaN });
      }

      const validYs = points.map((p) => p.y).filter((y) => Number.isFinite(y));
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
      const padR = 12;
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
            rx: Math.min(3, barW / 2).toFixed(1),
            fill: "var(--lui-series-0)",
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
        // Line with subtle area fill
        const gradId = `lui-sim-grad-${Math.random().toString(36).slice(2, 8)}`;
        const defs = svgEl(
          "defs",
          {},
          svgEl(
            "linearGradient",
            { id: gradId, x1: "0", y1: "0", x2: "0", y2: "1" },
            svgEl("stop", { offset: "0%", "stop-color": "var(--lui-series-0)", "stop-opacity": "0.24" }),
            svgEl("stop", { offset: "100%", "stop-color": "var(--lui-series-0)", "stop-opacity": "0.0" }),
          ),
        );
        svg.appendChild(defs);

        const validPts = points.filter((p) => Number.isFinite(p.y));
        if (validPts.length >= 2) {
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
          svg.appendChild(
            svgEl("path", {
              d: lineCmds,
              fill: "none",
              stroke: "var(--lui-series-0)",
              "stroke-width": "2.2",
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
          const curY = safeEvaluateFormula(plot.formula, ptScope);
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
            stroke: "var(--lui-series-0)",
            "stroke-width": "1",
            "stroke-dasharray": "2 2",
            opacity: "0.45",
          }),
        );
        svg.appendChild(
          svgEl("circle", {
            cx: ax.toFixed(1),
            cy: ay.toFixed(1),
            r: "4",
            fill: "var(--surface-card)",
            stroke: "var(--lui-series-0)",
            "stroke-width": "2.2",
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

      // Transparent pointer scrubber overlay for line plots
      const overlay = svgEl("rect", {
        x: padL,
        y: padT,
        width: plotW,
        height: plotH,
        fill: "transparent",
        style: "cursor: crosshair;",
      });
      overlay.addEventListener("mousemove", (ev) => {
        const rect = svg.getBoundingClientRect?.();
        if (!rect || !rect.width) return;
        const svgX = ((ev.clientX - rect.left) / rect.width) * W;
        const ratio = Math.min(1, Math.max(0, (svgX - padL) / plotW));
        const idx = Math.round(ratio * steps);
        if (plotRefs.hoverIdx !== idx) {
          plotRefs.hoverIdx = idx;
          renderLivePlot(baseScope);
        }
      });
      overlay.addEventListener("mouseleave", () => {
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

    function recompute() {
      resetBtn.disabled = !isModified();
      const scope = computeScope();
      renderLivePlot(scope);
    }

    resetBtn.addEventListener("click", () => {
      for (const ref of sliderRefs) {
        ref.syncControlUI(initialValues[ref.inp.id]);
      }
      if (plotRefs) plotRefs.hoverIdx = null;
      recompute();
    });

    recompute();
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
      viewBox: "0 0 320 176",
      role: "img",
      "aria-label": spec.title || "Interactive chart",
    });

    const chartWrap = el(
      "div",
      "lui-chart-wrap",
      el("div", "lui-chart-top", el("span", { className: "lui-chart-caption", text: data.unit ? `Unit: ${data.unit}` : "" }), readoutEl),
      svg,
    );

    const legendWrap = el("div", "lui-chart-legend");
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
          el("span", { className: "lui-legend-swatch", style: { background: s.color } }),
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
        readoutEl.textContent = "Hover to inspect";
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
      const H = 176;
      const padL = 42;
      const padR = 12;
      const padT = 12;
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
        const groupPad = Math.min(8, catSlot * 0.16);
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
              rx: Math.min(4, barW / 2).toFixed(1),
              fill,
              opacity: dimOthers ? "0.38" : "0.94",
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
        const xForCat = (c) => (nCats === 1 ? padL + plotW / 2 : padL + (c / (nCats - 1)) * plotW);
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
                  svgEl("stop", { offset: "0%", "stop-color": s.color, "stop-opacity": "0.24" }),
                  svgEl("stop", { offset: "100%", "stop-color": s.color, "stop-opacity": "0.01" }),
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
                "stroke-width": "2.2",
                "stroke-linecap": "round",
                "stroke-linejoin": "round",
              }),
            );
          }

          for (const p of pts) {
            const isActive = activeIdx === p.c;
            svg.appendChild(
              svgEl("circle", {
                cx: p.x.toFixed(1),
                cy: p.y.toFixed(1),
                r: isActive ? "4.5" : nCats <= 10 ? "2.6" : "0",
                fill: isActive ? "var(--surface-card)" : s.color,
                stroke: s.color,
                "stroke-width": isActive ? "2.2" : "0",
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
      const r = 56;
      const circ = 2 * Math.PI * r;
      const positiveCount = items.filter((it) => it.value > 0).length;
      let offset = 0;

      items.forEach((it, idx) => {
        if (it.value <= 0) return;
        const frac = it.value / total;
        const dash = frac * circ;
        const gap = positiveCount > 1 ? Math.min(2.5, dash * 0.25) : 0;
        const segLen = Math.max(0.5, dash - gap);
        const isActive = activeIdx === idx;
        const dimmed = activeIdx !== null && !isActive;

        const seg = svgEl("circle", {
          cx,
          cy,
          r,
          fill: "none",
          stroke: it.color,
          "stroke-width": isActive ? "23" : "19",
          "stroke-dasharray": `${segLen.toFixed(2)} ${Math.max(0, circ - segLen).toFixed(2)}`,
          "stroke-dashoffset": (-offset).toFixed(2),
          transform: `rotate(-90 ${cx} ${cy})`,
          opacity: dimmed ? "0.4" : "1",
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
          el("span", "lui-quiz-opt-left", el("span", { className: "lui-quiz-letter", text: letter }), el("span", { text: optText })),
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
          className: isLast && isAnswered ? "lui-tonal-btn is-primary" : "lui-tonal-btn",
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

      const cueLeft = el("span", { text: flipped ? "Tap to see prompt" : "Tap or press Space to flip" });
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
          className: "lui-ghost-btn",
          disabled: idx === 0,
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
        "Prev",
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
          className: "lui-ghost-btn",
          disabled: idx >= order.length - 1,
          onClick: () => {
            if (idx < order.length - 1) {
              idx++;
              flipped = false;
              showHint = false;
              renderDeck();
            }
          },
        },
        "Next",
        iconSvg("chevronRight", 13),
      );

      const reviewAgainBtn = el(
        "button",
        {
          type: "button",
          className: "lui-tonal-btn",
          onClick: () => {
            mastered.delete(curCardId);
            if (idx < order.length - 1) idx++;
            flipped = false;
            showHint = false;
            renderDeck();
          },
        },
        iconSvg("reset", 12),
        "Review again",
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
        ? { id: `item-${idx}`, label: it, detail: "", checked: false, expanded: false }
        : {
            id: String(it?.id || `item-${idx}`),
            label: String(it?.label || it?.title || it?.text || `Step ${idx + 1}`),
            detail: typeof it?.detail === "string" ? it.detail : "",
            checked: Boolean(it?.checked),
            expanded: false,
          },
    );

    const progressMeta = el("div", "lui-progress-meta");
    const progressFill = el("div", "lui-progress-fill");
    const listWrap = el("div", "lui-checklist");

    bodyMount.appendChild(progressMeta);
    bodyMount.appendChild(el("div", "lui-progress-track", progressFill));
    bodyMount.appendChild(listWrap);

    function renderItems() {
      clearNode(listWrap);
      const done = itemsState.filter((it) => it.checked).length;
      const pct = (done / itemsState.length) * 100;

      clearNode(progressMeta);
      progressMeta.appendChild(el("span", { text: `${done} of ${itemsState.length} completed` }));
      progressMeta.appendChild(el("span", { text: `${Math.round(pct)}%` }));
      progressFill.style.width = `${pct.toFixed(1)}%`;
      progressFill.classList.toggle("is-complete", done === itemsState.length);

      itemsState.forEach((it) => {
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
          it.checked ? iconSvg("check", 11) : null,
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

    const tabList = el("div", { className: "lui-tablist", role: "tablist" });
    const tabPanel = el("div", { className: "lui-tabpanel", role: "tabpanel" });
    const tabBtns = [];

    function selectTab(nextIdx, focusBtn = false) {
      activeIdx = Math.max(0, Math.min(rawTabs.length - 1, nextIdx));
      tabBtns.forEach((btn, idx) => {
        const selected = idx === activeIdx;
        btn.setAttribute("aria-selected", String(selected));
        btn.tabIndex = selected ? 0 : -1;
        if (selected && focusBtn) btn.focus();
      });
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
      try {
        spec = JSON.parse(specInput);
      } catch {
        return renderFallbackCard("Interactive view unavailable", "Could not parse structured widget JSON.", rawSource);
      }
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
      case "metrics":
        return renderMetrics(spec, opts);
      case "tabs":
        return renderTabs(spec, opts);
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
      const sortIcon = iconSvg("chevronUp", 11);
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
      initialChecked ? iconSvg("check", 11) : null,
    );

    boxBtn.addEventListener("click", () => {
      const next = boxBtn.getAttribute("aria-checked") !== "true";
      boxBtn.setAttribute("aria-checked", String(next));
      li.classList.toggle("is-checked", next);
      clearNode(boxBtn);
      if (next) boxBtn.appendChild(iconSvg("check", 11));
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
    renderWidget,
    createStreamingPlaceholder,
    enhanceMarkdownElement,
  });
})(typeof window !== "undefined" ? window : globalThis);
