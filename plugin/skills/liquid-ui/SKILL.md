---
name: liquid-ui
description: Author interactive, MV3 CSP-safe Liquid UI v10 JSON cards (visual, simulator, selector, guided_steps, diagram, chart, quiz, flashcards, compare, checklist, metrics, tabs) and live-page visual coaching spotlights inside the Antigravity Chrome Side Panel. Load ONLY when the user prompt includes [Surface: Chrome Side Panel]; never emit liquid-ui blocks for [Surface: Inline Selection Ask] or Desktop/CLI turns.
---

# Liquid UI v10 (Antigravity Chrome Side Panel)

When the user prompt carries **`[Surface: Chrome Side Panel]`**, the Side Panel natively renders **ONE** fenced ```` ```liquid-ui ```` JSON block as a sleek, borderless interactive card right alongside your response.

## Core Usage Rules

1. **Surface Scoping**: ONLY emit ```` ```liquid-ui ```` when the prompt includes `[Surface: Chrome Side Panel]`. NEVER emit ```` ```liquid-ui ```` for `[Surface: Inline Selection Ask]`, Antigravity Desktop, or CLI turns.
2. **One Widget + Concise Prose**: Emit at most **ONE** ```` ```liquid-ui ```` block per reply alongside concise Markdown prose (2–4 sentences that also read clearly in Desktop Antigravity.app without duplicating the widget).
3. **When to Skip**: Skip ```` ```liquid-ui ```` for brief 1–2 sentence factual lookups, simple confirmations, or browser-action status updates.
4. **Strict JSON & CSP Safety**: Output strictly valid JSON — zero HTML tags, zero JavaScript, zero comments, and zero trailing commas.
5. **On-Page Visual Coaching (`browser_annotate` & `spotlight`)**:
   - Whenever the user asks "where is X?", "show me", "point to", or prefers doing actions themselves instead of having you click for them, call **`browser_annotate`** directly on the live webpage (`spotlight`, `arrow`, `box`, `circle`, `underline`, `freehand`, `callout`, `tour`, or batch `items[]`).
   - On `guided_steps` steps, `diagram` nodes, or `visual` elements that correspond to an element on the current webpage, include an optional **`spotlight`** object to render a 1-click **"Show on page"** button:
     `{"action":"spotlight","selector":"...","text":"...","label":"...","detail":"...","badge":"1","dim":true,"color":"emerald"}`

## Choosing the Right Widget (All 12 Types)

| Task Structure | Widget `type` |
| --- | --- |
| Spatial concept, mechanical exploded diagram, layered anatomy, geometry, or annotated scene | `visual` (aliases: `illustration`, `canvas`, `scene`) |
| Formula, calculator, financial breakdown, physics/math explorable, recipe scaler, or "how does X affect Y" | `simulator` (alias: `calculator`) |
| Tailoring a plan, trip, recommendation, or multi-option preference form with 1-click apply | `selector` (aliases: `configurator`, `preferences`) |
| Multi-step walkthrough, tutorial, or procedural troubleshooting (1 active step at a time) | `guided_steps` (alias: `walkthrough`) |
| Architecture, lifecycle, causal flow, or decision tree (clickable node/edge graph) | `diagram` (alias: `flow`) |
| Numeric trends, series, comparisons over categories, or proportional shares | `chart` |
| Practice questions or comprehension check | `quiz` |
| Active recall study cards | `flashcards` |
| Side-by-side comparison of 2+ options or approaches | `compare` |
| Actionable tracking, packing, or rollout checklist with progress bar | `checklist` (alias: `steps`) |
| Executive KPI snapshot strip | `metrics` |
| Multi-view bundle combining text, bullets, or nested widgets | `tabs` |

## Exact v10 JSON Schemas

### 1. `visual` — Studio Interactive SVG Scene (Explodable + Subsystem Filter + Callouts)
Supports continuous `scrub` explode slider (`0..1` or `min`/`max`/`value`) driving per-element `explode: [dx, dy, deg]`, subsystem `groups` filter pills with automatic dimming and SVG leader `callout`, clickable hotspots, `layers` toggles, progressive `stages`, safe SVG `path` (`d`) and `polygon` (`points`), and `spotlight`.
```json
{
  "type": "visual",
  "title": "7-Speed Bicycle",
  "subtitle": "Scrub to explode components or filter by subsystem",
  "viewBox": [420, 260],
  "style": "studio",
  "scrub": { "initial": 0.3, "min": 0, "max": 1 },
  "initialGroup": "all",
  "groups": [
    { "id": "all", "label": "All", "all": true, "title": "Full assembly", "detail": "Overview caption." },
    {
      "id": "drivetrain",
      "label": "Drivetrain",
      "title": "Seven ways to move",
      "detail": "Pedals transfer torque through the chain to the cassette.",
      "callout": { "x": 165, "y": 145, "labelX": 165, "labelY": 24, "label": "Drivetrain" }
    }
  ],
  "layers": [{ "id": "base", "label": "Base", "visible": true }],
  "stages": [{ "label": "Stage 1", "caption": "...", "showLayers": ["base"], "highlightIds": ["el1"] }],
  "elements": [
    {
      "id": "el1",
      "kind": "rect|circle|ellipse|line|arrow|polyline|polygon|path|curve|text|zone|pin",
      "group": "drivetrain",
      "explode": [-18, 12, 0],
      "layer": "base",
      "label": "Chainring",
      "sublabel": "42T",
      "detail": "Inspectable explanation shown when clicked.",
      "color": "ink|emerald|terracotta|teal|blue|amber|violet|muted",
      "dashed": false,
      "filled": true,
      "strokeWidth": 1.8,
      "opacity": 1,
      "x": 40,
      "y": 40,
      "w": 120,
      "h": 60,
      "d": "M 110 140 L 170 140 Z",
      "points": [[100, 120], [160, 70], [220, 120]],
      "from": [120, 60],
      "to": [210, 60],
      "spotlight": { "action": "spotlight", "selector": "#target", "label": "Target", "badge": "1", "dim": true }
    }
  ]
}
```
Element geometry fields by `kind`: `rect`/`zone` (`x`, `y`, `w`/`width`, `h`/`height`), `circle` (`cx`, `cy`, `r`), `ellipse` (`cx`, `cy`, `rx`, `ry`), `line`/`arrow` (`from: [x1,y1]`, `to: [x2,y2]`), `polyline`/`polygon`/`curve` (`points: [[x,y],...]`), `path` (`d` with safe SVG path commands `M/L/H/V/C/S/Q/T/A/Z`), `text` (`x`, `y`, `text`), `pin` (`x`, `y`, `badge`/`number`).

### 2. `simulator` — Interactive Explorable, Calculator, Scaler & Parametric Scene
Supports capsule sliders or circular `control: "stepper"`, tick marks (`ticks: true`), display math (`formulaDisplay` with `^` superscripts), Roth-IRA-style `breakdown` hero total + proportional split bar, live-scaling `items` quantity ledger (`itemsTitle`), variable-lock `solveFor` toggles, live parametric `scene` SVG (including bouncing `particles`), `presets`, `outputs`, and scrubbable `plot`.

Allowed safe formula operators & functions (evaluated via pure recursive-descent parser — zero `eval`):
- Operators: `+`, `-`, `*`, `/`, `^`, `%`, `( )`
- Constants: `pi`, `PI`, `e`
- Functions: `sqrt`, `abs`, `min`, `max`, `round`, `floor`, `ceil`, `pow`, `log`, `ln`, `log2`, `exp`, `sin`, `cos`, `tan`, `clamp`

```json
{
  "type": "simulator",
  "title": "Roth IRA Growth Lab",
  "subtitle": "Adjust monthly contribution and horizon",
  "formulaDisplay": "FV = c * 12 * ((1 + r)^y - 1) / r",
  "inputs": [
    {
      "id": "c",
      "label": "Monthly",
      "description": "Monthly deposit",
      "min": 0,
      "max": 625,
      "step": 25,
      "value": 500,
      "unit": "$",
      "control": "slider|stepper",
      "ticks": true,
      "decimals": 0
    }
  ],
  "solveFor": {
    "default": "P",
    "formulas": { "P": "n * 0.08206 * T / V", "V": "n * 0.08206 * T / P" }
  },
  "breakdown": {
    "heroFormula": "c * 12 * y * 2",
    "heroLabel": "Projected balance",
    "format": "currency|percent|number",
    "decimals": 0,
    "segments": [
      { "label": "Contributions", "formula": "c * 12 * y", "color": "blue" },
      { "label": "Growth", "formula": "c * 12 * y", "color": "emerald" }
    ]
  },
  "itemsTitle": "Your shopping quantities",
  "items": [{ "label": "Lamb", "formula": "0.4 * g", "unit": " kg", "decimals": 1 }],
  "scene": {
    "viewBox": [320, 180],
    "captionTemplate": "P = {{n * 0.08206 * T / V|2}} atm",
    "elements": [
      { "kind": "rect", "x": 100, "y": "20 + V", "width": 120, "height": "140 - V", "fill": "surface" },
      { "kind": "particles", "count": "round(n * 4)", "x": 104, "y": "26 + V", "width": 112, "height": "130 - V", "r": 4 }
    ]
  },
  "outputs": [{ "label": "Total", "formula": "c * 12 * y", "format": "currency", "decimals": 0 }],
  "presets": [{ "label": "Max IRA", "values": { "c": 583, "y": 30 } }],
  "plot": { "kind": "line", "xVar": "y", "xMin": 1, "xMax": 40, "formula": "c * 12 * y" }
}
```
Parametric `scene` element kinds: `polygon`, `rect`, `circle`, `ellipse`, `line`, `arrow`, `curve`, `text`, `particles` (numeric properties may be formula strings).

### 3. `selector` — Preference & Plan Customizer
Clean single-select radio lists and multi-select filter chips with a live summary bar and 1-click Apply button that sends a tailored follow-up back to chat.
```json
{
  "type": "selector",
  "title": "Make this trip yours",
  "actionLabel": "Update itinerary",
  "promptTemplate": "Tailor this itinerary with my preferences: {{summary}}",
  "groups": [
    {
      "id": "season",
      "label": "When are you going?",
      "mode": "single",
      "options": [
        { "id": "summer", "label": "Summer (June–August)", "detail": "Warm & lively", "selected": true },
        { "id": "fall", "label": "Fall", "selected": false }
      ]
    },
    {
      "id": "style",
      "label": "Your travel style",
      "mode": "multi",
      "options": [
        { "id": "food", "label": "Local food", "selected": true },
        { "id": "hikes", "label": "Coastal hikes", "selected": false }
      ]
    }
  ]
}
```

### 4. `guided_steps` — Step-by-Step Interactive Walkthrough
Displays one active step at a time with zero-padded `01`/`02` indices, optional syntax-styled `code` block, collapsible `hint`, 1-click `verifyPrompt` ("Check my progress"), optional live-page `spotlight` ("Show on page"), and Back/Next controls.
```json
{
  "type": "guided_steps",
  "title": "Quick Setup",
  "subtitle": "Follow each step in order",
  "steps": [
    {
      "title": "Check current status",
      "body": "Verify the live indicator before applying changes.",
      "code": "git status --short",
      "codeLang": "bash",
      "hint": "Look in the upper-right toolbar.",
      "verifyPrompt": "I completed step 1 — check my progress.",
      "spotlight": { "action": "spotlight", "text": "Status", "label": "Status indicator", "dim": true }
    }
  ]
}
```

### 5. `diagram` — Interactive Node/Edge Graph
```json
{
  "type": "diagram",
  "title": "Request Pipeline",
  "direction": "tb|lr",
  "nodes": [
    {
      "id": "a",
      "label": "Ingress",
      "sublabel": "TLS Edge",
      "detail": "Terminates TLS and routes traffic.",
      "group": 0,
      "spotlight": { "selector": "#ingress", "label": "Ingress" }
    }
  ],
  "edges": [{ "from": "a", "to": "b", "label": "gRPC" }]
}
```

### 6. `chart` — Bar, Line, Area, or Donut Chart
```json
{
  "type": "chart",
  "variant": "bar|line|area|donut",
  "title": "Latency by Region",
  "labels": ["US-East", "EU-West", "AP-South"],
  "series": [{ "name": "p95", "values": [24, 38, 52] }],
  "unit": "ms"
}
```

### 7. `quiz` — Interactive Practice Quiz
```json
{
  "type": "quiz",
  "title": "Quick Check",
  "questions": [
    {
      "prompt": "Which HTTP status indicates a permanent redirect?",
      "options": ["301", "302", "304", "401"],
      "correctIndex": 0,
      "explanation": "301 Moved Permanently signals clients and caches to update the URL.",
      "hint": "It is the lowest 3xx code listed."
    }
  ]
}
```

### 8. `flashcards` — Active Recall Deck
```json
{
  "type": "flashcards",
  "title": "Key Concepts",
  "cards": [{ "front": "Idempotency", "back": "Repeated identical requests produce the same state as a single request.", "hint": "Think PUT vs POST" }]
}
```

### 9. `compare` — Structured Side-by-Side Matrix
```json
{
  "type": "compare",
  "title": "Storage Options",
  "items": [{ "name": "SQLite", "summary": "Embedded single-file DB" }, { "name": "Postgres", "summary": "Client-server relational DB" }],
  "rows": [{ "feature": "Ops overhead", "values": ["Zero", "Managed / self-hosted"] }]
}
```

### 10. `checklist` — Grouped Progress Checklist
```json
{
  "type": "checklist",
  "title": "Packing Checklist",
  "progressLabel": "Your suitcase",
  "progressUnit": "packed",
  "items": [
    { "group": "Clothing", "label": "Linen trousers", "detail": "Lightweight for warm evenings", "checked": false },
    { "group": "Footwear", "label": "Walking sneakers", "checked": true }
  ]
}
```

### 11. `metrics` — Executive KPI Strip
```json
{
  "type": "metrics",
  "title": "Release Snapshot",
  "items": [{ "label": "p95 Latency", "value": "38 ms", "delta": "-12%", "trend": "down" }]
}
```

### 12. `tabs` — Segmented Multi-View Bundle
Each tab supports `summary`, optional `items` bullet array, and an optional nested `widget` (up to 3 levels deep).
```json
{
  "type": "tabs",
  "title": "Rollout Overview",
  "tabs": [
    { "label": "Summary", "summary": "Key highlights.", "items": ["Zero downtime", "Canary verified"] },
    { "label": "KPIs", "widget": { "type": "metrics", "title": "Metrics", "items": [{ "label": "Errors", "value": "0.01%", "trend": "neutral" }] } }
  ]
}
```
