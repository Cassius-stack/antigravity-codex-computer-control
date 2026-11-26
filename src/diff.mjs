/**
 * Smart Accessibility Tree Diff Engine
 * Mirrors Codex's getAXState() diffing behavior:
 * - First observation (or disableDiffing: true, or after screenshot-only observation) returns full tree.
 * - Subsequent observations return compact +/- line diffs when <= 75% (0.75) of baseline lines changed,
 *   or full tree when UI changed substantially, keeping token usage minimal while preserving fresh indices.
 * - Normalizes leading `[N]` / `[fN:M]` element indices and pure geometry shifts `@(x,y WxH)` during line matching
 *   so inserting/removing one element or expanding a section does not churn every downstream unchanged element,
 *   while preserving actual current indices & coordinates on `+` lines.
 * - Suppresses static chrome landmark (`navigation`, `banner`, `contentinfo`) & offscreen cluster jitter from
 *   triggering unnecessary full-tree fallbacks.
 * - Supports compact `"summary"` mode (`url`, `title`, focused element, changed counts, and newly added alerts/dialogs).
 */

const MAX_REMOVED_LINES = 120;
const MAX_ADDED_LINES = 160;
const STATIC_CHROME_ROLE_RE = /^\s*(?:\[(?:f\d+:)?\d+\]\s+)?(?:navigation|banner|contentinfo)\b/i;
const OFFSCREEN_CLUSTER_RE = /^\s*\[\+\d+\s+offscreen\b/i;
const ALERT_TOAST_ROLE_RE = /^\s*(?:\[(?:f\d+:)?\d+\]\s+)?(?:alert|alertdialog|status|dialog)\b/i;
const FOCUSED_LINE_RE = /(?:^|\s)focused(?:\s|$)/;

/**
 * Mark which body lines sit inside static chrome landmarks (`navigation`, `banner`, `contentinfo`)
 * or are collapsed offscreen cluster summary lines.
 * @param {string[]} bodyLines
 * @returns {boolean[]}
 */
function tagStaticChromeLines(bodyLines) {
  const flags = new Array(bodyLines.length).fill(false);
  let activeChromeIndent = -1;
  for (let i = 0; i < bodyLines.length; i++) {
    const line = bodyLines[i] || "";
    const indent = line.length - line.trimStart().length;
    if (activeChromeIndent !== -1 && indent <= activeChromeIndent) {
      activeChromeIndent = -1;
    }
    if (OFFSCREEN_CLUSTER_RE.test(line)) {
      flags[i] = true;
      continue;
    }
    if (STATIC_CHROME_ROLE_RE.test(line)) {
      flags[i] = true;
      if (activeChromeIndent === -1) {
        activeChromeIndent = indent;
      }
      continue;
    }
    if (activeChromeIndent !== -1 && indent > activeChromeIndent) {
      flags[i] = true;
    }
  }
  return flags;
}

/**
 * Strip numeric element index `[N]` (preserving frame prefix `[fN:]`) and pure layout coordinate tokens `@(x,y WxH)`
 * so index shifts and vertical reflow alone do not look like semantic mutations.
 * For static chrome lines (`navigation`/`banner`/`contentinfo`/collapsed clusters), also ignore `offscreen` flips
 * and offscreen cluster count jitter.
 * @param {string} line
 * @param {boolean} [isStaticChrome]
 * @returns {string}
 */
export function normalizeAXLine(line, isStaticChrome = false) {
  let out = String(line ?? "")
    .replace(/^(\s*)\[(f\d+:)?\d+\](\s+)/, "$1[$2]$3")
    .replace(/\s+@\(-?\d+,-?\d+\s+\d+x\d+\)/g, " @()");
  if (isStaticChrome) {
    out = out
      .replace(/\[\+\d+(\s+offscreen\b)/i, "[+*$1")
      .replace(/\s+offscreen\b/g, "");
  }
  return out;
}

/**
 * Extract lightweight metadata (title, url, scroll, focused element) from header & body lines.
 * @param {string} header
 * @param {string[]} bodyLines
 * @param {Record<string, any>} [summaryMeta]
 */
function extractSummaryContext(header, bodyLines, summaryMeta = {}) {
  let title = summaryMeta?.title ?? "";
  let url = summaryMeta?.url ?? "";
  if (!title) {
    const tm = /"((?:[^"\\]|\\.)*)"/.exec(header);
    if (tm) title = tm[1];
  }
  if (!url) {
    const um = /\burl="([^"]*)"/.exec(header);
    if (um) url = um[1];
  }
  let focused = summaryMeta?.focused ?? null;
  if (!focused) {
    for (const line of bodyLines) {
      if (FOCUSED_LINE_RE.test(line)) {
        focused = line.trim().slice(0, 140);
        break;
      }
    }
  }
  return { title, url, focused };
}

/**
 * Compute order- and duplicate-aware line diff on normalized AX keys while returning raw lines
 * (preserving old `[N]` on removed lines and current `[N]` on added lines).
 * @param {string[]} oldBody
 * @param {string[]} newBody
 * @returns {{ removed: string[], added: string[], shiftedCount: number, substantiveRemoved: number, substantiveAdded: number }}
 */
function diffNormalizedBodyLines(oldBody, newBody) {
  const oldChrome = tagStaticChromeLines(oldBody);
  const newChrome = tagStaticChromeLines(newBody);
  const oldNorm = oldBody.map((l, idx) => normalizeAXLine(l, oldChrome[idx]));
  const newNorm = newBody.map((l, idx) => normalizeAXLine(l, newChrome[idx]));

  let prefix = 0;
  const minLen = Math.min(oldBody.length, newBody.length);
  while (prefix < minLen && oldNorm[prefix] === newNorm[prefix]) {
    prefix++;
  }

  let oldEnd = oldBody.length;
  let newEnd = newBody.length;
  while (oldEnd > prefix && newEnd > prefix && oldNorm[oldEnd - 1] === newNorm[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }

  let shiftedCount = 0;
  for (let k = 0; k < prefix; k++) {
    if (oldBody[k] !== newBody[k]) shiftedCount++;
  }
  const suffixLen = oldBody.length - oldEnd;
  for (let k = 0; k < suffixLen; k++) {
    if (oldBody[oldEnd + k] !== newBody[newEnd + k]) shiftedCount++;
  }

  const m = oldEnd - prefix;
  const n = newEnd - prefix;
  if (m === 0 && n === 0) {
    return { removed: [], added: [], shiftedCount, substantiveRemoved: 0, substantiveAdded: 0 };
  }
  if (m === 0) {
    const added = newBody.slice(prefix, newEnd);
    let substantiveAdded = 0;
    for (let j = prefix; j < newEnd; j++) if (!newChrome[j]) substantiveAdded++;
    return { removed: [], added, shiftedCount, substantiveRemoved: 0, substantiveAdded };
  }
  if (n === 0) {
    const removed = oldBody.slice(prefix, oldEnd);
    let substantiveRemoved = 0;
    for (let i = prefix; i < oldEnd; i++) if (!oldChrome[i]) substantiveRemoved++;
    return { removed, added: [], shiftedCount, substantiveRemoved, substantiveAdded: 0 };
  }

  // Exact LCS when middle matrix fits comfortably in memory; multiset fallback for huge trees
  if (m * n <= 250_000) {
    const cols = n + 1;
    const dp = new Int32Array((m + 1) * cols);
    for (let i = m - 1; i >= 0; i--) {
      const oKey = oldNorm[prefix + i];
      const rowOffset = i * cols;
      const nextRowOffset = (i + 1) * cols;
      for (let j = n - 1; j >= 0; j--) {
        if (oKey === newNorm[prefix + j]) {
          dp[rowOffset + j] = dp[nextRowOffset + j + 1] + 1;
        } else {
          const down = dp[nextRowOffset + j];
          const right = dp[rowOffset + j + 1];
          dp[rowOffset + j] = down >= right ? down : right;
        }
      }
    }

    const removed = [];
    const added = [];
    let substantiveRemoved = 0;
    let substantiveAdded = 0;
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (oldNorm[prefix + i] === newNorm[prefix + j]) {
        if (oldBody[prefix + i] !== newBody[prefix + j]) {
          shiftedCount++;
        }
        i++;
        j++;
      } else if (dp[(i + 1) * cols + j] >= dp[i * cols + j + 1]) {
        removed.push(oldBody[prefix + i]);
        if (!oldChrome[prefix + i]) substantiveRemoved++;
        i++;
      } else {
        added.push(newBody[prefix + j]);
        if (!newChrome[prefix + j]) substantiveAdded++;
        j++;
      }
    }
    while (i < m) {
      removed.push(oldBody[prefix + i]);
      if (!oldChrome[prefix + i]) substantiveRemoved++;
      i++;
    }
    while (j < n) {
      added.push(newBody[prefix + j]);
      if (!newChrome[prefix + j]) substantiveAdded++;
      j++;
    }
    return { removed, added, shiftedCount, substantiveRemoved, substantiveAdded };
  }

  // Multiset count diff (preserves exact duplicate multiplicities)
  const remainingNew = new Map();
  for (let j = prefix; j < newEnd; j++) {
    const k = newNorm[j];
    remainingNew.set(k, (remainingNew.get(k) ?? 0) + 1);
  }
  const removed = [];
  let substantiveRemoved = 0;
  for (let i = prefix; i < oldEnd; i++) {
    const k = oldNorm[i];
    const c = remainingNew.get(k) ?? 0;
    if (c > 0) {
      remainingNew.set(k, c - 1);
    } else {
      removed.push(oldBody[i]);
      if (!oldChrome[i]) substantiveRemoved++;
    }
  }

  const remainingOld = new Map();
  for (let i = prefix; i < oldEnd; i++) {
    const k = oldNorm[i];
    remainingOld.set(k, (remainingOld.get(k) ?? 0) + 1);
  }
  const added = [];
  let substantiveAdded = 0;
  for (let j = prefix; j < newEnd; j++) {
    const k = newNorm[j];
    const c = remainingOld.get(k) ?? 0;
    if (c > 0) {
      remainingOld.set(k, c - 1);
    } else {
      added.push(newBody[j]);
      if (!newChrome[j]) substantiveAdded++;
    }
  }
  return { removed, added, shiftedCount, substantiveRemoved, substantiveAdded };
}

export class AXDiffTracker {
  constructor() {
    /** @type {Map<string, { tree: string, lines: string[], needsFull: boolean }>} */
    this.snapshots = new Map();
  }

  /**
   * Mark that a screenshot-only observation occurred on `key`,
   * forcing the next AX observation to emit a full tree per Codex spec.
   * @param {string} key
   */
  markScreenshotOnly(key) {
    const prev = this.snapshots.get(key);
    if (prev) {
      prev.needsFull = true;
    }
  }

  /**
   * Clear stored snapshot(s).
   * @param {string} [key]
   */
  reset(key) {
    if (key) {
      this.snapshots.delete(key);
    } else {
      this.snapshots.clear();
    }
  }

  /**
   * Format a compact summary state (`url`, `title`, focused element, changed counts, and newly added alerts/dialogs)
   * without overwriting the stored full-tree baseline so subsequent diff observations never lose changes.
   * @param {string} key
   * @param {string} fullTree
   * @param {Record<string, any>} [summaryMeta]
   */
  formatSummary(key, fullTree, summaryMeta = {}) {
    const normalized = String(fullTree ?? "").trimEnd();
    const newLines = normalized.split("\n");
    const header = newLines[0] ?? "";
    const newBody = newLines.slice(1);
    const prev = this.snapshots.get(key);
    const { title, url, focused } = extractSummaryContext(header, newBody, summaryMeta);

    let added = [];
    let removed = [];
    let shiftedCount = 0;
    let unchanged = false;

    if (prev) {
      if (prev.tree === normalized) {
        unchanged = true;
      } else {
        const d = diffNormalizedBodyLines(prev.lines.slice(1), newBody);
        added = d.added;
        removed = d.removed;
        shiftedCount = d.shiftedCount;
        unchanged = added.length === 0 && removed.length === 0;
      }
    }

    const alertSource = prev ? added : newBody;
    const alerts = alertSource
      .filter((line) => ALERT_TOAST_ROLE_RE.test(line))
      .slice(0, 4)
      .map((line) => line.trim().slice(0, 140));

    const totalElements =
      typeof summaryMeta?.elementCount === "number" ? summaryMeta.elementCount : newBody.length;
    const scrollPart =
      summaryMeta?.scroll && Number.isFinite(summaryMeta.scroll.x) && Number.isFinite(summaryMeta.scroll.y)
        ? ` scroll=(${summaryMeta.scroll.x},${summaryMeta.scroll.y})`
        : "";
    const deltaPart = prev
      ? unchanged
        ? `unchanged (${totalElements} elements${shiftedCount > 0 ? `, ${shiftedCount} shifted` : ""})`
        : `+${added.length}/-${removed.length} changed (${totalElements} elements${shiftedCount > 0 ? `, ${shiftedCount} shifted` : ""})`
      : `${totalElements} elements (initial summary)`;

    const out = [
      `[Summary] ${header || `"${title}" url="${url}"`}${header.includes("scroll=") ? "" : scrollPart}`,
      `Focused: ${focused || "none"} | Delta: ${deltaPart}`,
    ];
    if (alerts.length > 0) {
      out.push(`Notices: ${alerts.join(" | ")}`);
    }

    return {
      text: out.join("\n"),
      isDiff: false,
      isSummary: true,
      unchanged,
      addedCount: added.length,
      removedCount: removed.length,
      shiftedCount,
      focused: focused || null,
      alerts,
      title,
      url,
    };
  }

  /**
   * Compute full, diffed, or compact summary AX state string and update snapshot.
   * @param {string} key
   * @param {string} fullTree
   * @param {{ disableDiffing?: boolean, mode?: "diff" | "summary" | "full", summaryOnly?: boolean, returnState?: string, summaryMeta?: Record<string, any> }} [options]
   * @returns {{ text: string, isDiff: boolean, isSummary?: boolean, unchanged: boolean }}
   */
  format(key, fullTree, options = {}) {
    const mode = String(options.mode ?? options.returnState ?? "").trim().toLowerCase();
    if (options.summaryOnly === true || mode === "summary") {
      return this.formatSummary(key, fullTree, options.summaryMeta);
    }

    const normalized = String(fullTree ?? "").trimEnd();
    const newLines = normalized.split("\n");
    const prev = this.snapshots.get(key);
    const disableDiff = Boolean(options.disableDiffing) || mode === "full";

    this.snapshots.set(key, {
      tree: normalized,
      lines: newLines,
      needsFull: false,
    });

    if (!prev || disableDiff || prev.needsFull) {
      return { text: normalized, isDiff: false, isSummary: false, unchanged: false };
    }

    if (prev.tree === normalized) {
      const header = newLines[0] ?? "";
      return {
        text: `${header}\n(No accessibility tree changes since previous observation)`,
        isDiff: true,
        isSummary: false,
        unchanged: true,
      };
    }

    const oldLines = prev.lines;
    const oldBody = oldLines.slice(1);
    const newBody = newLines.slice(1);
    const { removed, added, shiftedCount, substantiveRemoved, substantiveAdded } =
      diffNormalizedBodyLines(oldBody, newBody);

    if (removed.length === 0 && added.length === 0) {
      const header = newLines[0] ?? "";
      const shiftOnlyNote =
        shiftedCount > 0
          ? ` (${shiftedCount} element(s) reindexed/repositioned)`
          : "";
      return {
        text: `${header}\n(No accessibility tree changes since previous observation${shiftOnlyNote})`,
        isDiff: true,
        isSummary: false,
        unchanged: true,
      };
    }

    const newChrome = tagStaticChromeLines(newBody);
    let substantiveBaseline = 0;
    for (let i = 0; i < newChrome.length; i++) {
      if (!newChrome[i]) substantiveBaseline++;
    }
    const hasStaticChrome = substantiveBaseline < newBody.length;
    const totalBaseline = Math.max(1, newBody.length);
    const overallOverThreshold = removed.length + added.length > totalBaseline * 0.75;
    const substantiveOverThreshold = hasStaticChrome
      ? substantiveBaseline > 0 && substantiveRemoved + substantiveAdded > substantiveBaseline * 0.75
      : overallOverThreshold;

    if (overallOverThreshold && substantiveOverThreshold && newLines.length > 8) {
      return { text: normalized, isDiff: false, isSummary: false, unchanged: false };
    }

    const shiftNote = shiftedCount > 0 ? `, ${shiftedCount} reindexed` : "";
    const out = [
      newLines[0] ?? "",
      `[AX Diff: +${added.length} added/updated, -${removed.length} removed${shiftNote} — pass disableDiffing: true for full tree]`,
    ];
    for (const r of removed.slice(0, MAX_REMOVED_LINES)) {
      out.push(`- ${r}`);
    }
    if (removed.length > MAX_REMOVED_LINES) {
      out.push(`- ... (+${removed.length - MAX_REMOVED_LINES} more removed)`);
    }
    for (const a of added.slice(0, MAX_ADDED_LINES)) {
      out.push(`+ ${a}`);
    }
    if (added.length > MAX_ADDED_LINES) {
      out.push(`+ ... (+${added.length - MAX_ADDED_LINES} more added)`);
    }
    return { text: out.join("\n"), isDiff: true, isSummary: false, unchanged: false };
  }
}
