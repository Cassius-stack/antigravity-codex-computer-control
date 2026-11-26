// Antigravity in Chrome — MV3 Service Worker, Side Panel Controller & Native Messaging Bridge
const NATIVE_HOST_NAME = "com.antigravity.browser_bridge";
const KEEPALIVE_ALARM = "ag-native-bridge-watchdog";
const SCHEDULE_ALARM_PREFIX = "ag-sched:";
const MAX_STORED_CHROME_SESSIONS = 200;
const CHROME_SESSION_INDEX_KEY = "agChromeSessionIndex";
const CHROME_SESSION_KEY_PREFIX = "agChromeSession:";
const MAX_TAB_URL_CACHE_ENTRIES = 500;
const MAX_CONTEXT_HASH_ENTRIES = 100;
const MAX_INLINE_SESSION_ENTRIES = 100;
const INLINE_SESSION_TTL_MS = 30 * 60 * 1000;
const MAX_SESSION_BRIEF_CHARS = 1000;
const MAX_BROWSER_ACTIVITY = 60;
const MAX_RECORDED_ACTIONS = 120;

const VALID_GROUP_COLORS = new Set([
  "grey",
  "blue",
  "red",
  "yellow",
  "green",
  "pink",
  "purple",
  "cyan",
  "orange",
]);

const BUILTIN_SHORTCUTS = [
  {
    id: "builtin-summarize",
    command: "summarize",
    title: "Summarize this page",
    description: "Concise executive summary, key takeaways, and action items from the current tab.",
    prompt:
      "Summarize this webpage clearly: give a 2-sentence TL;DR, bulleted key takeaways, and any notable numbers, links, or caveats.",
    interactionMode: "agent",
    builtin: true,
  },
  {
    id: "builtin-extract",
    command: "extract-table",
    title: "Extract structured data",
    description: "Pull tables, prices, specs, or lists on this page into clean Markdown / JSON.",
    prompt:
      "Extract the main structured data, items, tables, or metrics from this page into a clean Markdown table (and compact JSON block if helpful).",
    interactionMode: "agent",
    builtin: true,
  },
  {
    id: "builtin-selection",
    command: "explain-selection",
    title: "Explain highlighted text",
    description: "Explain or fact-check the text currently selected on the active tab.",
    prompt:
      "Explain the selected text on this page in plain, clear language, including how it relates to the surrounding page context.",
    interactionMode: "agent",
    builtin: true,
  },
  {
    id: "builtin-compare",
    command: "compare-tabs",
    title: "Compare attached tabs",
    description: "Compare pricing, docs, or specs across the active tab and @-mentioned tabs.",
    prompt:
      "Compare the active tab and all attached @-mentioned tabs side-by-side in a clear comparison table with pros, cons, and a recommendation.",
    interactionMode: "agent",
    builtin: true,
  },
  {
    id: "builtin-organize",
    command: "organize-tabs",
    title: "Group & tidy open tabs",
    description: "Agent Mode: organize open browser tabs into clean color-coded Tab Groups.",
    prompt:
      "Inspect my open browser tabs using computer-use and organize related research/work tabs into clean, descriptive color-coded Tab Groups without closing any of my tabs.",
    interactionMode: "agent",
    builtin: true,
  },
  {
    id: "builtin-audit",
    command: "audit-page",
    title: "Inspect console & UX issues",
    description: "Agent Mode: inspect console errors, failed network requests, and accessibility on this tab.",
    prompt:
      "Claim this browser tab in-place using computer-use, inspect its accessibility snapshot, console messages, and failed network requests, and report any bugs or UX issues.",
    interactionMode: "agent",
    builtin: true,
  },
];

let nativePort = null;
let lastNativeError = null;
let reconnectAttempt = 0;
let reconnectTimer = null;
let browserIdentityPromise = null;

// Outbound Extension -> Native Host JSON-RPC requests (`agent.*`)
let nextExtRpcId = 1;
const pendingNativeRpcs = new Map(); // rpcId -> { resolve, reject, timer }

// Live Side Panel UI Ports & Per-Tab Contextual Side Panel State
const sidepanelPorts = new Set();
const sidepanelPortMeta = new Map(); // port -> { tabId: number | null, sessionId: string | null, sessionExplicit?: boolean }
const configuredSidePanelTabIds = new Set();
const selectionPopupInjectedTabIds = new Set();
const selectionPopupInFlightByTabId = new Map();
// Per-tab independent sidebar state: tabId -> { sessionId, draftText, interactionMode, includeActiveTab, modelId, thoughtLevel, permissionMode, updatedAt }
const tabPanelStateByTabId = new Map();
// Per-tab live highlighted webpage selection pushed by selection-popup.js or contextMenus
const liveSelectionByTabId = new Map(); // tabId -> { text, url, title, ts }
// Event-driven tab URL cache for zero-IPC host policy checks on hot CDP paths
const tabUrlCache = new Map(); // tabId -> url
// Per-session active-tab context fingerprint for unchanged-context deduplication
const lastSentContextHashBySession = new Map(); // sessionId -> fingerprint
// Dedicated per-tab inline Highlight-to-Ask thread continuity (isolated from Side Panel state)
const inlineSessionByTabId = new Map(); // tabId -> { sessionId, origin, updatedAt }
// Sharded chrome.storage.local persistence tracking
const persistedChromeSessionIds = new Set();
const dirtyChromeSessionIds = new Set();
let forceFlushAllChromeSessions = false;
const removedTabIdsDuringRestore = new Set();
const eagerSessionOnlyTabIds = new Set();

// Desktop MCP Bridge telemetry
let desktopBridgeInfo = {
  desktopMcpClients: 0,
  lastMethod: null,
  ts: 0,
};

// Chrome-originated Side Panel conversations (NEVER includes Desktop-originated chats!)
// sessionId -> { sessionId, title, createdAt, updatedAt, interactionMode, permissionMode, modelId, originUrl, originTitle, scheduledTaskName, messages }
const chromeSessions = new Map();
// requestId -> { sessionId, userText, interactionMode, permissionMode, modelId, originUrl, originTitle, scheduledTaskName, assistantMsg }
const activeTurnByRequest = new Map();
// permRequestId -> { event, requestId, permRequestId, sessionId, toolCall, options, ts }
const pendingPermissionRequests = new Map();
let lastFocusedWindowId = null;
let localStateLoaded = false;
let localStateLoadPromise = null;
let persistChromeSessionsTimer = null;
let chromeSessionsFlushQueue = Promise.resolve();

// Attached debuggers: tabId -> Promise | true
const attachedTabs = new Set();
const pendingAttachByTab = new Map();
const attachedChildTargets = new Set();

// OOPIF child target tracking: sessionId -> { tabId, targetId, targetInfo }
const childSessionMap = new Map();
// Target.sendMessageToTarget fallback waiters: msgId -> { resolve, reject, timer }
let nextTargetMsgId = 1;
const pendingTargetMessages = new Map();

// Session & tab ownership tracking:
// tabOwnership: Map<tabId, { sessionId, role: "scratch" | "claimed" | "deliverable" | "handoff", createdByAgent: boolean }>
const tabOwnership = new Map();
// Scratch tabs kept open after non-destructive "Take control" so "Close agent tabs" can clean them explicitly.
const releasedScratchTabIds = new Set();
// sessionMeta: Map<sessionId, { title: string, color: string, groupsByWindow: Map<windowId, groupId> }>
const sessionMeta = new Map();

// Expression cache for large repetitive Runtime.evaluate / callFunctionOn scripts (64-entry LRU, <=64 KiB)
const EXPRESSION_CACHE_MAX_ENTRIES = 64;
const EXPRESSION_CACHE_MAX_CHARS = 65_536;
const expressionCache = new Map();

// Codex in Chrome parity: per-host Site Access Governance ("allow" | "ask" | "block")
const sitePermissions = new Map();

// Codex in Chrome parity: persisted workspace, system instructions, & theme settings
let extensionSettings = {
  cwd: "",
  customInstructions: "",
  theme: "light", // "light" | "dark" | "system"
  defaultApprovalMode: "auto", // "auto" | "ask" | "full"
  inlineSelectionPopup: true,
  themeDefaultVersion: 2,
};

// Codex in Chrome parity: chronological Browser Activity Stream (ring buffer)
let nextActivityId = 1;
const browserActivityLog = [];
const lastCdpActivityByKey = new Map();

// Codex in Chrome parity: "Record a browser demonstration" -> reusable /shortcut skill (up to 120 actions)
let recordingState = {
  active: false,
  tabId: null,
  startedAt: 0,
  originUrl: "",
  originTitle: "",
  steps: [],
};

// Codex in Chrome parity: Interactive Webpage Element Picker state
let pickerState = {
  active: false,
  tabId: null,
  startedAt: 0,
};

const MULTI_PART_PUBLIC_SUFFIXES = new Set([
  "co.uk",
  "org.uk",
  "gov.uk",
  "ac.uk",
  "me.uk",
  "net.uk",
  "com.au",
  "net.au",
  "org.au",
  "edu.au",
  "gov.au",
  "co.jp",
  "or.jp",
  "ne.jp",
  "ac.jp",
  "go.jp",
  "co.nz",
  "org.nz",
  "govt.nz",
  "ac.nz",
  "com.br",
  "org.br",
  "gov.br",
  "edu.br",
  "co.in",
  "net.in",
  "org.in",
  "gov.in",
  "ac.in",
  "com.sg",
  "edu.sg",
  "gov.sg",
  "com.hk",
  "edu.hk",
  "gov.hk",
  "co.kr",
  "or.kr",
  "go.kr",
  "com.tw",
  "org.tw",
  "gov.tw",
  "co.za",
  "org.za",
  "gov.za",
  "com.mx",
  "org.mx",
  "gob.mx",
  "com.tr",
  "gov.tr",
  "edu.tr",
  "co.il",
  "org.il",
  "gov.il",
  "com.ar",
  "org.ar",
  "gob.ar",
]);

function getMinRegistrableLabels(parts) {
  if (parts.length >= 2) {
    const tail2 = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
    if (MULTI_PART_PUBLIC_SUFFIXES.has(tail2)) {
      return 3;
    }
  }
  return 2;
}

function stripLeadingWwwIfRegistrable(hostname) {
  if (!hostname.startsWith("www.")) return hostname;
  const rest = hostname.slice(4);
  if (!rest) return hostname;
  const restParts = rest.split(".").filter(Boolean);
  return restParts.length >= getMinRegistrableLabels(restParts) ? rest : hostname;
}

function normalizeSiteHost(rawHostOrUrl) {
  const raw = String(rawHostOrUrl || "").trim();
  if (!raw) return "";
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
      return stripLeadingWwwIfRegistrable(parsed.hostname.toLowerCase().replace(/\.+$/, ""));
    } catch {
      return "";
    }
  }
  const stripped = raw
    .toLowerCase()
    .replace(/\/.*$/, "")
    .replace(/^\.+/, "")
    .replace(/\.+$/, "");
  if (!stripped) return "";
  if (stripped.startsWith("[")) {
    const endBracket = stripped.indexOf("]");
    return endBracket > 0 ? stripped.slice(0, endBracket + 1) : stripped;
  }
  const hostOnly = stripped.includes(":") && stripped.indexOf(":") === stripped.lastIndexOf(":")
    ? stripped.replace(/:\d+$/, "")
    : stripped;
  return stripLeadingWwwIfRegistrable(hostOnly.replace(/\.+$/, ""));
}

function getHostCandidateChain(rawHost) {
  const host = normalizeSiteHost(rawHost);
  if (!host) return [];
  if (host.startsWith("[") || host.includes(":") || /^\d+(?:\.\d+){3}$/.test(host)) {
    return [host];
  }
  const parts = host.split(".").filter(Boolean);
  const minLabels = getMinRegistrableLabels(parts);
  if (parts.length < minLabels) return [host];
  const chain = [];
  for (let i = 0; i <= parts.length - minLabels; i += 1) {
    chain.push(parts.slice(i).join("."));
  }
  return chain;
}

function normalizeHostFromUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    return normalizeSiteHost(parsed.hostname);
  } catch {
    return "";
  }
}

function getSitePolicyForHost(rawHost) {
  const candidates = getHostCandidateChain(rawHost);
  for (const candidate of candidates) {
    const rule = sitePermissions.get(candidate);
    if (rule === "allow" || rule === "ask" || rule === "block") {
      return rule;
    }
  }
  return "allow";
}

function getInheritedParentPolicyForHost(rawHost) {
  const candidates = getHostCandidateChain(rawHost).slice(1);
  for (const ancestor of candidates) {
    const rule = sitePermissions.get(ancestor);
    if (rule === "allow" || rule === "ask" || rule === "block") {
      return rule;
    }
  }
  return "allow";
}

function isHostConfirmedForSession(rawHost, confirmedHostsSet) {
  if (!confirmedHostsSet || confirmedHostsSet.size === 0) return false;
  const candidates = getHostCandidateChain(rawHost);
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    if (confirmedHostsSet.has(candidate)) return true;
    if (i < candidates.length - 1 && sitePermissions.get(candidate) === "ask") {
      return false;
    }
  }
  return false;
}

function getSitePolicyForUrl(rawUrl) {
  return getSitePolicyForHost(normalizeHostFromUrl(rawUrl));
}

function assertHostNotBlocked(rawUrlOrHost, surfaceLabel = "Browser control") {
  const host = normalizeSiteHost(rawUrlOrHost);
  if (host && getSitePolicyForHost(host) === "block") {
    const err = new Error(
      `${surfaceLabel} is blocked on ${host} by Antigravity in Chrome site permissions.`,
    );
    err.code = -32021;
    throw err;
  }
}

function pruneOrphanAllowSiteRules() {
  let changed = true;
  while (changed) {
    changed = false;
    for (const [ruleHost, rulePolicy] of Array.from(sitePermissions.entries())) {
      if (rulePolicy === "allow" && getInheritedParentPolicyForHost(ruleHost) === "allow") {
        sitePermissions.delete(ruleHost);
        changed = true;
      }
    }
  }
}

function getSitePermissionsSnapshot() {
  const out = {};
  for (const [host, policy] of sitePermissions.entries()) {
    out[host] = policy;
  }
  return out;
}

function getOriginFromUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    return parsed.origin.toLowerCase();
  } catch {
    return "";
  }
}

function setCachedTabUrl(tabId, rawUrl) {
  const tid = Number(tabId);
  if (!Number.isInteger(tid) || tid <= 0) return;
  const clean = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!clean) return;
  if (tabUrlCache.has(tid)) {
    tabUrlCache.delete(tid);
  }
  tabUrlCache.set(tid, clean);
  while (tabUrlCache.size > MAX_TAB_URL_CACHE_ENTRIES) {
    const oldest = tabUrlCache.keys().next().value;
    if (oldest === undefined) break;
    tabUrlCache.delete(oldest);
  }
}

async function getTabUrlCached(tabId) {
  const tid = Number(tabId);
  if (!Number.isInteger(tid) || tid <= 0) return "";
  if (tabUrlCache.has(tid)) {
    return tabUrlCache.get(tid) || "";
  }
  try {
    const tabInfo = await chrome.tabs.get(tid);
    const url = tabInfo?.url || tabInfo?.pendingUrl || "";
    if (url) setCachedTabUrl(tid, url);
    return url;
  } catch {
    return "";
  }
}

function setInlineSessionForTab(tabId, sessionId, origin) {
  const tid = Number(tabId);
  const sid = typeof sessionId === "string" ? sessionId.trim() : "";
  if (!Number.isInteger(tid) || tid <= 0 || !sid) return;
  if (inlineSessionByTabId.has(tid)) {
    inlineSessionByTabId.delete(tid);
  }
  inlineSessionByTabId.set(tid, {
    sessionId: sid,
    origin: String(origin || ""),
    updatedAt: Date.now(),
  });
  while (inlineSessionByTabId.size > MAX_INLINE_SESSION_ENTRIES) {
    const oldest = inlineSessionByTabId.keys().next().value;
    if (oldest === undefined) break;
    inlineSessionByTabId.delete(oldest);
  }
}

function clearInlineSessionBySessionId(sessionId) {
  const sid = typeof sessionId === "string" ? sessionId.trim() : "";
  if (!sid) return;
  for (const [tid, entry] of Array.from(inlineSessionByTabId.entries())) {
    if (entry && entry.sessionId === sid) {
      inlineSessionByTabId.delete(tid);
    }
  }
}

function getReusableInlineSessionForTab(tabId, pageOrigin) {
  const tid = Number(tabId);
  if (!Number.isInteger(tid) || tid <= 0) return null;
  const entry = inlineSessionByTabId.get(tid);
  if (!entry || !entry.sessionId) return null;
  if (Date.now() - Number(entry.updatedAt || 0) > INLINE_SESSION_TTL_MS) {
    inlineSessionByTabId.delete(tid);
    return null;
  }
  const rec = chromeSessions.get(entry.sessionId);
  if (!rec || rec.isInlineOnly !== true) {
    inlineSessionByTabId.delete(tid);
    return null;
  }
  if (entry.origin && pageOrigin && entry.origin !== pageOrigin) {
    inlineSessionByTabId.delete(tid);
    return null;
  }
  return entry.sessionId;
}

function computeContextFingerprint(rawInput) {
  const str = String(rawInput || "");
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < str.length; i += 1) {
    const c = str.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (c + i) & 0xffff;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${str.length.toString(16)}:${(h1 >>> 0).toString(16)}:${(h2 >>> 0).toString(16)}`;
}

function setContextHashForSession(sessionId, hash) {
  const sid = typeof sessionId === "string" ? sessionId.trim() : "";
  if (!sid || !hash) return;
  if (lastSentContextHashBySession.has(sid)) {
    lastSentContextHashBySession.delete(sid);
  }
  lastSentContextHashBySession.set(sid, String(hash));
  while (lastSentContextHashBySession.size > MAX_CONTEXT_HASH_ENTRIES) {
    const oldest = lastSentContextHashBySession.keys().next().value;
    if (oldest === undefined) break;
    lastSentContextHashBySession.delete(oldest);
  }
}

function normalizeSessionBrief(rawBrief) {
  return String(rawBrief ?? "").trim().slice(0, MAX_SESSION_BRIEF_CHARS);
}

function buildSelectionConfigForUrl(rawUrl = "", tabId = null) {
  const cleanTabId = Number.isInteger(Number(tabId)) && Number(tabId) > 0 ? Number(tabId) : null;
  const pageOrigin = getOriginFromUrl(rawUrl);
  const inlineThreadSessionId = cleanTabId ? getReusableInlineSessionForTab(cleanTabId, pageOrigin) : null;
  return {
    ok: true,
    enabled: extensionSettings.inlineSelectionPopup !== false,
    policy: getSitePolicyForUrl(rawUrl),
    theme: extensionSettings.theme || "light",
    tabId: cleanTabId,
    inlineThreadSessionId,
  };
}

async function broadcastSelectionConfigToTabs() {
  try {
    if (!chrome.tabs?.query || !chrome.tabs?.sendMessage) return;
    const tabs = await chrome.tabs.query({}).catch(() => []);
    for (const t of Array.isArray(tabs) ? tabs : []) {
      if (!t?.id) continue;
      const url = t.url || t.pendingUrl || "";
      if (!isSafeInjectableUrl(url)) continue;
      const config = buildSelectionConfigForUrl(url, t.id);
      Promise.resolve(
        chrome.tabs.sendMessage(t.id, { type: "selection:configUpdated", config }),
      ).catch(() => {});
    }
  } catch {}
}

async function setSitePermissionForHost(rawHost, rawPolicy) {
  await ensureLocalStateLoaded();
  const host = normalizeSiteHost(rawHost);
  if (!host) throw new Error("Valid hostname is required for site access permission.");
  const requested = String(rawPolicy || "").trim().toLowerCase();
  if (requested === "reset") {
    sitePermissions.delete(host);
  } else {
    const policy = ["allow", "ask", "block"].includes(requested) ? requested : "allow";
    if (policy === "allow" && getInheritedParentPolicyForHost(host) === "allow") {
      sitePermissions.delete(host);
    } else {
      sitePermissions.set(host, policy);
    }
  }
  pruneOrphanAllowSiteRules();
  const effectivePolicy = getSitePolicyForHost(host);
  const snapshot = getSitePermissionsSnapshot();
  try {
    if (chrome.storage?.local?.set) {
      await chrome.storage.local.set({ agSitePermissions: snapshot });
    }
  } catch {}
  for (const [tid, sel] of Array.from(liveSelectionByTabId.entries())) {
    if (sel?.url && getSitePolicyForUrl(sel.url) === "block") {
      liveSelectionByTabId.delete(tid);
      broadcastToSidePanels(
        { type: "sidepanel:selectionChanged", tabId: tid, text: "", clearedByInline: true },
        { tabId: tid },
      );
    }
  }
  broadcastToSidePanels({
    type: "sidepanel:sitePermissionsUpdated",
    permissions: snapshot,
  });
  broadcastSelectionConfigToTabs().catch(() => {});
  return { ok: true, host, policy: effectivePolicy, permissions: snapshot };
}

async function saveExtensionSettings(patch = {}) {
  await ensureLocalStateLoaded();
  const next = { ...extensionSettings, themeDefaultVersion: 2 };
  if (typeof patch.cwd === "string") next.cwd = patch.cwd.trim();
  if (typeof patch.customInstructions === "string") next.customInstructions = patch.customInstructions.slice(0, 8000);
  if (["system", "dark", "light"].includes(patch.theme)) next.theme = patch.theme;
  if (["auto", "ask", "full"].includes(patch.defaultApprovalMode)) {
    next.defaultApprovalMode = patch.defaultApprovalMode;
  }
  if (typeof patch.inlineSelectionPopup === "boolean") {
    next.inlineSelectionPopup = patch.inlineSelectionPopup;
  }
  next.themeDefaultVersion = 2;
  extensionSettings = next;
  try {
    if (chrome.storage?.local?.set) {
      await chrome.storage.local.set({ agExtensionSettings: extensionSettings });
    }
  } catch {}
  broadcastToSidePanels({
    type: "sidepanel:settingsUpdated",
    settings: { ...extensionSettings },
  });
  broadcastSelectionConfigToTabs().catch(() => {});
  return { ok: true, settings: { ...extensionSettings } };
}

function recordBrowserActivity({ kind = "action", title, detail = "", tabId = null, source = "mcp" } = {}) {
  if (!title) return null;
  const entry = {
    id: `act-${nextActivityId++}`,
    ts: Date.now(),
    kind,
    title: String(title),
    detail: String(detail || ""),
    tabId: typeof tabId === "number" ? tabId : null,
    source,
  };
  browserActivityLog.push(entry);
  while (browserActivityLog.length > MAX_BROWSER_ACTIVITY) {
    browserActivityLog.shift();
  }
  broadcastToSidePanels({
    type: "sidepanel:browserActivity",
    entry,
    activityLog: browserActivityLog.slice(),
  });
  return entry;
}

function getRecordingSnapshot() {
  return {
    active: Boolean(recordingState.active),
    tabId: recordingState.tabId,
    startedAt: recordingState.startedAt,
    originUrl: recordingState.originUrl,
    originTitle: recordingState.originTitle,
    stepCount: recordingState.steps.length,
    maxActions: MAX_RECORDED_ACTIONS,
    steps: recordingState.steps.slice(-20),
  };
}

function getPickerSnapshot() {
  return {
    active: Boolean(pickerState.active),
    tabId: pickerState.tabId,
    startedAt: pickerState.startedAt,
  };
}

function normalizeGroupColor(color) {
  const c = String(color || "cyan").trim().toLowerCase();
  if (VALID_GROUP_COLORS.has(c)) return c;
  if (c === "gray") return "grey";
  if (c === "sky" || c === "teal" || c === "aqua") return "cyan";
  if (c === "violet" || c === "indigo") return "purple";
  if (c === "amber") return "orange";
  return "cyan";
}

function sanitizeForContextEnvelope(rawText) {
  if (rawText == null) return "";
  return String(rawText)
    .replace(/<\/browser_sidepanel_context>/gi, "<\\/browser_sidepanel_context>")
    .replace(/<browser_sidepanel_context>/gi, "<\\browser_sidepanel_context>")
    .replace(/<\/session_brief>/gi, "<\\/session_brief>")
    .replace(/<session_brief\b/gi, "<\\session_brief")
    .replace(/<\/attached_file>/gi, "<\\/attached_file>")
    .replace(/<attached_file\b/gi, "<\\attached_file");
}

function stripInjectedBrowserContext(rawText) {
  if (typeof rawText !== "string") return "";
  return rawText.replace(/^<browser_sidepanel_context>[\s\S]*?<\/browser_sidepanel_context>\s*/i, "").trim();
}

function isSafeInjectableUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false;
  }
  if (/chromewebstore\.google\.com|addons\.mozilla\.org/i.test(parsed.hostname)) {
    return false;
  }
  return true;
}

async function injectSelectionPopupIntoTab(tabId, url = "") {
  const tid = Number(tabId);
  if (!Number.isInteger(tid) || tid <= 0 || !chrome.scripting?.executeScript) return false;
  if (selectionPopupInjectedTabIds.has(tid)) return true;
  if (selectionPopupInFlightByTabId.has(tid)) {
    return selectionPopupInFlightByTabId.get(tid);
  }
  const job = (async () => {
    try {
      let targetUrl = typeof url === "string" ? url : "";
      if (!targetUrl) {
        if (!chrome.tabs?.get) return false;
        const tab = await chrome.tabs.get(tid).catch(() => null);
        if (!tab || tab.discarded) return false;
        targetUrl = tab.url || tab.pendingUrl || "";
      }
      if (!isSafeInjectableUrl(targetUrl)) return false;
      await chrome.scripting.executeScript({
        target: { tabId: tid },
        files: ["selection-popup.js"],
      });
      if (selectionPopupInFlightByTabId.get(tid) === job) {
        selectionPopupInjectedTabIds.add(tid);
      }
      return true;
    } catch {
      return false;
    } finally {
      if (selectionPopupInFlightByTabId.get(tid) === job) {
        selectionPopupInFlightByTabId.delete(tid);
      }
    }
  })();
  selectionPopupInFlightByTabId.set(tid, job);
  return job;
}

async function injectSelectionPopupIntoExistingTabs() {
  try {
    if (!chrome.tabs?.query || !chrome.scripting?.executeScript) return;
    const tabs = await chrome.tabs.query({}).catch(() => []);
    await Promise.allSettled(
      (Array.isArray(tabs) ? tabs : []).map((t) => {
        if (!t?.id || t.discarded) return Promise.resolve(false);
        const url = t.url || t.pendingUrl || "";
        if (!isSafeInjectableUrl(url)) return Promise.resolve(false);
        return injectSelectionPopupIntoTab(t.id, url);
      }),
    );
  } catch {}
}

async function configureSidePanelForTab(tabId) {
  const tid = Number(tabId);
  if (!Number.isInteger(tid) || tid <= 0 || !chrome.sidePanel?.setOptions) return;
  try {
    await chrome.sidePanel.setOptions({
      tabId: tid,
      path: `sidepanel.html?tabId=${tid}`,
      enabled: true,
    });
    if (!removedTabIdsDuringRestore.has(tid)) {
      configuredSidePanelTabIds.add(tid);
    }
  } catch {}
}

async function configureSidePanelBehavior() {
  try {
    if (chrome.sidePanel?.setPanelBehavior) {
      await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
    }
    // Disable global window-wide panel so every tab gets its own independent contextual sidebar
    if (chrome.sidePanel?.setOptions) {
      await chrome.sidePanel.setOptions({ enabled: false }).catch?.(() => {});
      if (chrome.tabs?.query) {
        const allTabs = await chrome.tabs.query({}).catch(() => []);
        await Promise.allSettled(
          (Array.isArray(allTabs) ? allTabs : []).map((t) => (t?.id ? configureSidePanelForTab(t.id) : Promise.resolve())),
        );
      }
    }
  } catch {}
}

function setupContextMenus() {
  try {
    if (!chrome.contextMenus?.create) return;
    chrome.contextMenus.removeAll?.(() => {
      try {
        chrome.contextMenus.create({
          id: "ag-ask-selection",
          title: "Ask Antigravity about selection",
          contexts: ["selection"],
        });
        chrome.contextMenus.create({
          id: "ag-open-sidepanel",
          title: "Open Antigravity in Chrome",
          contexts: ["page"],
        });
      } catch {}
    });
  } catch {}
}

function getEffectivePortSessionId(meta) {
  if (!meta) return null;
  if (meta.sessionExplicit) return meta.sessionId || null;
  if (meta.sessionId) return meta.sessionId;
  if (meta.tabId !== null) {
    return tabPanelStateByTabId.get(meta.tabId)?.sessionId || null;
  }
  return null;
}

function syncPortMetaSessionForTab(tabId, sessionId, { explicit = true } = {}) {
  const tid = Number(tabId);
  if (!Number.isInteger(tid) || tid <= 0) return;
  const cleanSid = typeof sessionId === "string" && sessionId.trim() ? sessionId.trim() : null;
  for (const port of sidepanelPorts) {
    const meta = sidepanelPortMeta.get(port);
    if (!meta || meta.tabId !== tid) continue;
    if (explicit) {
      meta.sessionId = cleanSid;
      meta.sessionExplicit = true;
    } else if (!meta.sessionExplicit && !meta.sessionId && cleanSid) {
      meta.sessionId = cleanSid;
    }
  }
}

function hasConnectedSidePanelForTab(tabId = null, sessionId = null) {
  const tid = Number.isInteger(Number(tabId)) && Number(tabId) > 0 ? Number(tabId) : null;
  const sid = typeof sessionId === "string" && sessionId.trim() ? sessionId.trim() : null;
  if (tid === null && !sid) return sidepanelPorts.size > 0;
  for (const port of sidepanelPorts) {
    const meta = sidepanelPortMeta.get(port);
    if (!meta) return true;
    if (meta.tabId === null) {
      if (!meta.sessionId || !sid || meta.sessionId === sid) return true;
      continue;
    }
    const portSid = getEffectivePortSessionId(meta);
    if (sid && portSid === sid) return true;
    if (tid !== null && meta.tabId === tid && (!sid || !meta.sessionExplicit || portSid === sid)) {
      return true;
    }
  }
  return false;
}

function broadcastToSidePanels(msg, opts = {}) {
  const rawTabId = opts?.tabId;
  const targetTabId = Number.isInteger(Number(rawTabId)) && Number(rawTabId) > 0 ? Number(rawTabId) : null;
  const rawSessionId = opts?.sessionId;
  const targetSessionId =
    typeof rawSessionId === "string" && rawSessionId.trim() ? rawSessionId.trim() : null;
  for (const port of Array.from(sidepanelPorts)) {
    if (targetTabId !== null || targetSessionId) {
      const meta = sidepanelPortMeta.get(port);
      if (meta) {
        const portSessionId = getEffectivePortSessionId(meta);
        if (meta.tabId === null) {
          // Legacy unscoped port: respect an explicitly bound sessionId, otherwise preserve global delivery.
          if (targetSessionId && meta.sessionId && meta.sessionId !== targetSessionId) {
            continue;
          }
        } else {
          const matchesSession = Boolean(targetSessionId && portSessionId === targetSessionId);
          const matchesTab =
            targetTabId !== null &&
            meta.tabId === targetTabId &&
            (!targetSessionId ||
              (!meta.sessionExplicit && !meta.sessionId) ||
              portSessionId === targetSessionId);
          if (!matchesSession && !matchesTab) {
            continue;
          }
        }
      }
    }
    try {
      port.postMessage(msg);
    } catch {
      sidepanelPorts.delete(port);
      sidepanelPortMeta.delete(port);
    }
  }
}

async function persistTabPanelStates() {
  try {
    if (!chrome.storage?.session) return;
    if (!sessionStateRestoredDone) {
      await restoreSessionState();
    }
    const entries = Array.from(tabPanelStateByTabId.entries()).slice(-100);
    await chrome.storage.session.set({ agTabPanelState: entries });
  } catch {}
}

function updateTabPanelState(tabId, patch = {}) {
  const tid = Number(tabId);
  if (!Number.isInteger(tid) || tid <= 0 || !patch || typeof patch !== "object") return null;
  const prev = tabPanelStateByTabId.get(tid) || {
    sessionId: null,
    draftText: "",
    interactionMode: "agent",
    includeActiveTab: true,
    modelId: null,
    thoughtLevel: null,
    permissionMode: null,
  };
  const next = {
    ...prev,
    ...(patch.sessionId !== undefined ? { sessionId: patch.sessionId ? String(patch.sessionId) : null } : {}),
    ...(patch.draftText !== undefined ? { draftText: String(patch.draftText || "").slice(0, 12_000) } : {}),
    interactionMode: "agent",
    ...(patch.includeActiveTab !== undefined ? { includeActiveTab: Boolean(patch.includeActiveTab) } : {}),
    ...(patch.modelId !== undefined ? { modelId: patch.modelId ? String(patch.modelId) : null } : {}),
    ...(patch.thoughtLevel !== undefined ? { thoughtLevel: patch.thoughtLevel ? String(patch.thoughtLevel) : null } : {}),
    ...(patch.permissionMode !== undefined
      ? { permissionMode: patch.permissionMode ? String(patch.permissionMode) : null }
      : {}),
    updatedAt: Date.now(),
  };
  tabPanelStateByTabId.set(tid, next);
  if (patch.sessionId !== undefined) {
    syncPortMetaSessionForTab(tid, next.sessionId, { explicit: true });
  }
  if (tabPanelStateByTabId.size > 100) {
    const oldest = tabPanelStateByTabId.keys().next().value;
    if (oldest !== undefined) tabPanelStateByTabId.delete(oldest);
  }
  persistTabPanelStates().catch(() => {});
  return next;
}

async function ensureLocalStateLoaded() {
  if (localStateLoaded) return;
  if (localStateLoadPromise) return localStateLoadPromise;
  localStateLoadPromise = (async () => {
    let migratedThemeDefault = false;
    let needsLegacySessionMigration = false;
    try {
      if (!chrome.storage?.local?.get) return;
      const data = await chrome.storage.local.get([
        CHROME_SESSION_INDEX_KEY,
        "agChromeSessions",
        "agSitePermissions",
        "agExtensionSettings",
      ]);
      const rawIndex = Array.isArray(data?.[CHROME_SESSION_INDEX_KEY]) ? data[CHROME_SESSION_INDEX_KEY] : [];
      const shardedIds = rawIndex
        .map((entry) => (typeof entry === "string" ? entry : entry?.sessionId))
        .filter((id) => typeof id === "string" && id.trim().length > 0);
      if (shardedIds.length > 0) {
        const shardKeys = shardedIds.map((id) => `${CHROME_SESSION_KEY_PREFIX}${id}`);
        const shardData = await chrome.storage.local.get(shardKeys);
        for (const id of shardedIds) {
          const item = shardData?.[`${CHROME_SESSION_KEY_PREFIX}${id}`];
          if (item && typeof item.sessionId === "string" && item.sessionId) {
            chromeSessions.set(item.sessionId, item);
            persistedChromeSessionIds.add(item.sessionId);
          }
        }
      }
      if (Array.isArray(data?.agChromeSessions)) {
        for (const item of data.agChromeSessions) {
          if (item && typeof item.sessionId === "string" && item.sessionId && !chromeSessions.has(item.sessionId)) {
            chromeSessions.set(item.sessionId, item);
          }
        }
        needsLegacySessionMigration = true;
      }
      if (data?.agSitePermissions && typeof data.agSitePermissions === "object") {
        for (const [rawHost, policy] of Object.entries(data.agSitePermissions)) {
          const normalizedHost = normalizeSiteHost(rawHost);
          if (normalizedHost && ["allow", "ask", "block"].includes(policy)) {
            sitePermissions.set(normalizedHost, policy);
          }
        }
        pruneOrphanAllowSiteRules();
      }
      if (data?.agExtensionSettings && typeof data.agExtensionSettings === "object") {
        const stored = data.agExtensionSettings;
        const needsThemeMigration = stored.themeDefaultVersion !== 2;
        extensionSettings = {
          ...extensionSettings,
          ...stored,
          ...(needsThemeMigration ? { theme: "light", themeDefaultVersion: 2 } : {}),
          inlineSelectionPopup: stored.inlineSelectionPopup !== false,
        };
        if (needsThemeMigration) {
          migratedThemeDefault = true;
          try {
            if (chrome.storage?.local?.set) {
              await chrome.storage.local.set({ agExtensionSettings: extensionSettings });
            }
          } catch {}
        }
      }
    } catch {} finally {
      localStateLoaded = true;
    }
    if (needsLegacySessionMigration) {
      try {
        await flushChromeSessionsNow({ forceAll: true });
        if (typeof chrome.storage?.local?.remove === "function") {
          await chrome.storage.local.remove("agChromeSessions");
        }
      } catch {}
    }
    if (migratedThemeDefault) {
      broadcastToSidePanels({
        type: "sidepanel:settingsUpdated",
        settings: { ...extensionSettings },
      });
      broadcastSelectionConfigToTabs().catch(() => {});
    }
  })();
  return localStateLoadPromise;
}

function markChromeSessionDirty(sessionId = null) {
  if (typeof sessionId === "string" && sessionId.trim()) {
    dirtyChromeSessionIds.add(sessionId.trim());
  } else {
    forceFlushAllChromeSessions = true;
  }
}

function schedulePersistChromeSessions(sessionId = null) {
  markChromeSessionDirty(sessionId);
  if (persistChromeSessionsTimer) return;
  persistChromeSessionsTimer = setTimeout(async () => {
    persistChromeSessionsTimer = null;
    await flushChromeSessionsNow();
  }, 250);
}

async function runSerializedChromeSessionsFlush() {
  try {
    if (!chrome.storage?.local?.set) return;
    const sorted = Array.from(chromeSessions.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const kept = sorted.slice(0, MAX_STORED_CHROME_SESSIONS);
    const evicted = sorted.slice(MAX_STORED_CHROME_SESSIONS);
    const keysToRemove = new Set();
    for (const item of evicted) {
      if (item?.sessionId) {
        chromeSessions.delete(item.sessionId);
        lastSentContextHashBySession.delete(item.sessionId);
        dirtyChromeSessionIds.delete(item.sessionId);
        clearInlineSessionBySessionId(item.sessionId);
        keysToRemove.add(`${CHROME_SESSION_KEY_PREFIX}${item.sessionId}`);
      }
    }
    const keptIds = kept.map((s) => s.sessionId).filter(Boolean);
    const keptIdsSet = new Set(keptIds);
    for (const prevId of Array.from(persistedChromeSessionIds)) {
      if (!keptIdsSet.has(prevId)) {
        keysToRemove.add(`${CHROME_SESSION_KEY_PREFIX}${prevId}`);
      }
    }
    const writeAll = Boolean(forceFlushAllChromeSessions);
    const dirtySnapshot = new Set(dirtyChromeSessionIds);
    dirtyChromeSessionIds.clear();
    if (writeAll) {
      forceFlushAllChromeSessions = false;
    }
    const toWrite = {
      [CHROME_SESSION_INDEX_KEY]: keptIds,
    };
    for (const item of kept) {
      const sid = item?.sessionId;
      if (!sid) continue;
      if (writeAll || dirtySnapshot.has(sid) || !persistedChromeSessionIds.has(sid)) {
        toWrite[`${CHROME_SESSION_KEY_PREFIX}${sid}`] = item;
      }
    }
    try {
      await chrome.storage.local.set(toWrite);
    } catch (writeErr) {
      for (const sid of dirtySnapshot) {
        if (chromeSessions.has(sid)) dirtyChromeSessionIds.add(sid);
      }
      if (writeAll) forceFlushAllChromeSessions = true;
      throw writeErr;
    }
    persistedChromeSessionIds.clear();
    for (const sid of keptIds) {
      persistedChromeSessionIds.add(sid);
    }
    if (keysToRemove.size > 0 && typeof chrome.storage?.local?.remove === "function") {
      await chrome.storage.local.remove(Array.from(keysToRemove));
    }
  } catch {}
}

function flushChromeSessionsNow({ forceAll = false } = {}) {
  if (persistChromeSessionsTimer) {
    clearTimeout(persistChromeSessionsTimer);
    persistChromeSessionsTimer = null;
  }
  if (forceAll) {
    forceFlushAllChromeSessions = true;
  }
  const run = chromeSessionsFlushQueue.then(
    () => runSerializedChromeSessionsFlush(),
    () => runSerializedChromeSessionsFlush(),
  );
  chromeSessionsFlushQueue = run.catch(() => {});
  return run;
}

function getChromeSessionsSummaryList() {
  return Array.from(chromeSessions.values())
    .filter((s) => s && !s.isInlineOnly)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .map((s) => ({
      sessionId: s.sessionId,
      title: s.title || "Browser Chat",
      createdAt: s.createdAt || 0,
      updatedAt: s.updatedAt || 0,
      interactionMode: s.interactionMode || "agent",
      permissionMode: s.permissionMode || "auto",
      modelId: s.modelId || "",
      originUrl: s.originUrl || "",
      originTitle: s.originTitle || "",
      scheduledTaskName: s.scheduledTaskName || null,
      sessionBrief: typeof s.sessionBrief === "string" ? s.sessionBrief : "",
      messageCount: Array.isArray(s.messages) ? s.messages.length : 0,
    }));
}

function getOrCreateSession(sessionId = "default", defaults = {}) {
  const sid = String(sessionId || "default");
  let meta = sessionMeta.get(sid);
  if (!meta) {
    meta = {
      sessionId: sid,
      title: defaults.title || "Antigravity",
      color: normalizeGroupColor(defaults.color || "cyan"),
      groupsByWindow: new Map(),
    };
    sessionMeta.set(sid, meta);
  } else {
    if (defaults.title) meta.title = String(defaults.title);
    if (defaults.color) meta.color = normalizeGroupColor(defaults.color);
  }
  return meta;
}

async function persistSessionState() {
  try {
    if (!chrome.storage?.session) return;
    const ownershipEntries = Array.from(tabOwnership.entries());
    const sessionsEntries = Array.from(sessionMeta.entries()).map(([sid, m]) => [
      sid,
      {
        title: m.title,
        color: m.color,
        groupsByWindow: Array.from(m.groupsByWindow.entries()),
      },
    ]);
    await chrome.storage.session.set({
      agOwnership: ownershipEntries,
      agSessions: sessionsEntries,
    });
  } catch {}
}

let sessionStateRestoredPromise = null;
let sessionStateRestoredDone = false;
async function restoreSessionState() {
  if (sessionStateRestoredPromise) return sessionStateRestoredPromise;
  sessionStateRestoredPromise = (async () => {
    try {
      if (!chrome.storage?.session) return;
      const data = await chrome.storage.session.get(["agOwnership", "agSessions", "agTabPanelState"]);
      if (Array.isArray(data?.agOwnership)) {
        for (const [tabId, info] of data.agOwnership) {
          if (
            typeof tabId === "number" &&
            !removedTabIdsDuringRestore.has(tabId) &&
            info &&
            typeof info === "object" &&
            !tabOwnership.has(tabId)
          ) {
            tabOwnership.set(tabId, info);
          }
        }
      }
      if (Array.isArray(data?.agSessions)) {
        for (const [sid, raw] of data.agSessions) {
          if (sid && raw && typeof raw === "object" && !sessionMeta.has(sid)) {
            sessionMeta.set(sid, {
              sessionId: sid,
              title: raw.title || "Antigravity",
              color: normalizeGroupColor(raw.color || "cyan"),
              groupsByWindow: new Map(Array.isArray(raw.groupsByWindow) ? raw.groupsByWindow : []),
            });
          }
        }
      }
      if (Array.isArray(data?.agTabPanelState)) {
        for (const [tid, st] of data.agTabPanelState) {
          if (
            typeof tid === "number" &&
            tid > 0 &&
            !removedTabIdsDuringRestore.has(tid) &&
            st &&
            typeof st === "object"
          ) {
            const existing = tabPanelStateByTabId.get(tid);
            if (!existing) {
              tabPanelStateByTabId.set(tid, {
                ...st,
                interactionMode: "agent",
              });
              syncPortMetaSessionForTab(tid, st.sessionId || null, { explicit: false });
            } else if (eagerSessionOnlyTabIds.has(tid)) {
              tabPanelStateByTabId.set(tid, {
                ...st,
                ...existing,
                sessionId: existing.sessionId,
                draftText: st.draftText || existing.draftText || "",
                includeActiveTab:
                  typeof st.includeActiveTab === "boolean" ? st.includeActiveTab : existing.includeActiveTab,
                interactionMode: "agent",
              });
              syncPortMetaSessionForTab(tid, existing.sessionId || null, { explicit: false });
              eagerSessionOnlyTabIds.delete(tid);
            }
          }
        }
      }
    } catch {} finally {
      sessionStateRestoredDone = true;
    }
  })();
  return sessionStateRestoredPromise;
}

async function detectBrowserIdentity() {
  if (browserIdentityPromise) return browserIdentityPromise;
  browserIdentityPromise = (async () => {
    const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
    try {
      if (typeof navigator !== "undefined" && navigator.brave && typeof navigator.brave.isBrave === "function") {
        const isBrave = await navigator.brave.isBrave();
        if (isBrave) {
          return { browserFamily: "brave", browserName: "Brave", userAgent: ua };
        }
      }
    } catch {}
    if (/Edg\//.test(ua)) {
      return { browserFamily: "edge", browserName: "Microsoft Edge", userAgent: ua };
    }
    if (/OPR\//.test(ua)) {
      return { browserFamily: "opera", browserName: "Opera", userAgent: ua };
    }
    if (/Vivaldi/i.test(ua)) {
      return { browserFamily: "vivaldi", browserName: "Vivaldi", userAgent: ua };
    }
    return { browserFamily: "chrome", browserName: "Google Chrome", userAgent: ua };
  })();
  return browserIdentityPromise;
}

async function ensureOffscreenKeepalive() {
  try {
    if (!chrome.offscreen?.createDocument) return;
    if (chrome.offscreen.hasDocument) {
      const exists = await chrome.offscreen.hasDocument();
      if (exists) return;
    }
    await chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: ["BLOBS"],
      justification: "Maintain persistent Native Messaging bridge connection for Antigravity Computer Control.",
    });
  } catch {}
}

function sendNativeMessage(payload) {
  if (!nativePort) return false;
  try {
    nativePort.postMessage(payload);
    return true;
  } catch (err) {
    lastNativeError = err?.message || String(err);
    nativePort = null;
    scheduleReconnect();
    return false;
  }
}

function emitNotification(method, params) {
  sendNativeMessage({
    jsonrpc: "2.0",
    method,
    params,
  });
}

async function callNativeAgentRpc(method, params = {}, timeoutMs = 0) {
  if (!nativePort) {
    await connectNativeBridge();
  }
  if (!nativePort) {
    throw new Error(
      lastNativeError ||
        "Native Messaging host is disconnected. Run ./install.sh in antigravity-codex-computer-control and click Reconnect.",
    );
  }
  const id = `ext-rpc-${nextExtRpcId++}`;
  return new Promise((resolve, reject) => {
    let timer = null;
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        pendingNativeRpcs.delete(id);
        reject(new Error(`Native host request '${method}' timed out after ${timeoutMs}ms`));
      }, timeoutMs);
    }
    pendingNativeRpcs.set(id, { resolve, reject, timer });
    const ok = sendNativeMessage({
      jsonrpc: "2.0",
      id,
      method,
      params,
    });
    if (!ok) {
      if (timer) clearTimeout(timer);
      pendingNativeRpcs.delete(id);
      reject(new Error("Failed to send message over Native Messaging port"));
    }
  });
}

function scheduleReconnect(immediate = false) {
  if (nativePort) return;
  if (reconnectTimer) {
    if (!immediate) return;
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  const delay = immediate ? 50 : Math.min(15_000, 400 * Math.pow(1.7, Math.min(reconnectAttempt, 8)));
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectNativeBridge();
  }, delay);
}

async function connectNativeBridge() {
  if (nativePort) return true;
  try {
    const port = chrome.runtime.connectNative(NATIVE_HOST_NAME);
    nativePort = port;
    lastNativeError = null;
    reconnectAttempt = 0;

    port.onMessage.addListener((msg) => {
      handleNativeIncoming(msg);
    });

    port.onDisconnect.addListener(() => {
      const errMsg = chrome.runtime.lastError?.message || "Native host disconnected";
      lastNativeError = errMsg;
      if (nativePort === port) {
        nativePort = null;
      }
      for (const [, pending] of pendingNativeRpcs.entries()) {
        if (pending.timer) clearTimeout(pending.timer);
        pending.reject(new Error(errMsg));
      }
      pendingNativeRpcs.clear();
      reconnectAttempt += 1;
      scheduleReconnect(false);
      buildPopupStatus().then((status) => broadcastToSidePanels({ type: "sidepanel:bridgeStatus", status }));
    });

    const ident = await detectBrowserIdentity();
    emitNotification("bridgeHello", {
      extensionId: chrome.runtime.id,
      version: chrome.runtime.getManifest?.()?.version || "3.0.0",
      ...ident,
      attachedTabIds: Array.from(attachedTabs),
    });
    buildPopupStatus().then((status) => broadcastToSidePanels({ type: "sidepanel:bridgeStatus", status }));
    return true;
  } catch (err) {
    lastNativeError = err?.message || String(err);
    nativePort = null;
    reconnectAttempt += 1;
    scheduleReconnect(false);
    return false;
  }
}

async function ensureDebuggerAttached(tabId) {
  const tid = Number(tabId);
  if (!Number.isInteger(tid) || tid <= 0) {
    throw new Error(`Invalid tabId for debugger attach: ${tabId}`);
  }
  const tabUrl = await getTabUrlCached(tid);
  assertHostNotBlocked(tabUrl);
  if (attachedTabs.has(tid)) return { attached: true, alreadyAttached: true };
  if (pendingAttachByTab.has(tid)) {
    return pendingAttachByTab.get(tid);
  }
  const p = (async () => {
    try {
      await chrome.debugger.attach({ tabId: tid }, "1.3");
      attachedTabs.add(tid);
      buildPopupStatus().then((status) => broadcastToSidePanels({ type: "sidepanel:bridgeStatus", status }));
      return { attached: true, alreadyAttached: false };
    } catch (err) {
      const msg = err?.message || String(err);
      if (/Another debugger is already attached|already attached/i.test(msg)) {
        return { attached: false, alreadyAttachedElsewhere: true, error: msg };
      }
      throw err;
    } finally {
      pendingAttachByTab.delete(tid);
    }
  })();
  pendingAttachByTab.set(tid, p);
  return p;
}

function wipeAgCuaCursorOverlayInPage() {
  try {
    const ctrl = window.__agCuaCursorCtrl;
    if (ctrl) {
      ctrl.destroyed = true;
      ctrl.visible = false;
      ctrl.sessionChromeActive = false;
      if (ctrl.idleTimer) clearTimeout(ctrl.idleTimer);
      if (ctrl.pressTimer) clearTimeout(ctrl.pressTimer);
      if (ctrl.rafId) {
        if (ctrl.rafIsTimeout) clearTimeout(ctrl.rafId);
        else if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(ctrl.rafId);
      }
      ctrl.idleTimer = null;
      ctrl.pressTimer = null;
      ctrl.rafId = null;
      if (ctrl.sessionChrome) ctrl.sessionChrome.style.display = "none";
      if (ctrl.layer) {
        ctrl.layer.classList?.remove?.("visible");
        ctrl.layer.style.opacity = "0";
      }
      try {
        ctrl.host?.remove?.();
      } catch {}
      try {
        delete window.__agCuaCursorCtrl;
      } catch {
        window.__agCuaCursorCtrl = undefined;
      }
    }
    const host = document.getElementById("__ag_cua_cursor_host__");
    if (host) {
      if (host.shadowRoot) {
        const sc = host.shadowRoot.querySelector?.(".ag-session-chrome");
        if (sc) sc.style.display = "none";
        const layer = host.shadowRoot.querySelector?.(".ag-layer");
        if (layer) {
          layer.classList?.remove?.("visible");
          layer.style.opacity = "0";
        }
        const legacyBtn = host.shadowRoot.querySelector?.(".ag-takeover-btn");
        if (legacyBtn) legacyBtn.remove?.();
      }
      host.remove();
    }
    return { ok: true, cleaned: true };
  } catch {
    return { ok: false };
  }
}

async function cleanupPageCursorOverlay(tabId, { useDebuggerFirst = false } = {}) {
  const tid = Number(tabId);
  if (!Number.isInteger(tid) || tid <= 0) return false;

  if (useDebuggerFirst && chrome.debugger?.sendCommand) {
    let timer = null;
    try {
      const evalPromise = chrome.debugger.sendCommand(
        { tabId: tid },
        "Runtime.evaluate",
        {
          expression: `(${wipeAgCuaCursorOverlayInPage.toString()})()`,
          returnByValue: true,
        },
      );
      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("overlay cleanup eval timeout")), 600);
      });
      const res = await Promise.race([evalPromise, timeoutPromise]);
      if (res && !res.exceptionDetails) {
        return true;
      }
    } catch {
      // Fall back to MAIN-world chrome.scripting.executeScript below
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  if (!chrome.scripting?.executeScript) return false;
  let tab;
  try {
    tab = await chrome.tabs.get(tid);
  } catch {
    return false;
  }
  const url = tab?.url || tab?.pendingUrl || "";
  if (!isSafeInjectableUrl(url)) return false;
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tid },
      world: "MAIN",
      func: wipeAgCuaCursorOverlayInPage,
    });
    return true;
  } catch {
    return false;
  }
}

async function detachDebuggerSafe(tabId) {
  const tid = Number(tabId);
  if (!Number.isInteger(tid) || tid <= 0) return { detached: false };
  attachedTabs.delete(tid);
  for (const [sid, info] of childSessionMap.entries()) {
    if (info.tabId === tid) {
      childSessionMap.delete(sid);
      if (info.targetId && attachedChildTargets.has(info.targetId)) {
        attachedChildTargets.delete(info.targetId);
        try {
          await chrome.debugger.detach({ targetId: info.targetId });
        } catch {}
      }
    }
  }
  await cleanupPageCursorOverlay(tid, { useDebuggerFirst: true });
  try {
    await chrome.debugger.detach({ tabId: tid });
    buildPopupStatus().then((status) => broadcastToSidePanels({ type: "sidepanel:bridgeStatus", status }));
    return { detached: true, tabId: tid };
  } catch {
    return { detached: false, tabId: tid };
  }
}

async function sendCdpCommand({ tabId, targetId, sessionId, method, params = {}, expressionCacheKey }) {
  if (!method || typeof method !== "string") {
    throw new Error("sendCdp requires a string CDP method");
  }
  let finalParams = params && typeof params === "object" ? { ...params } : {};
  if (expressionCacheKey) {
    const cachedExpr = expressionCache.get(expressionCacheKey);
    if (!cachedExpr) {
      const err = new Error(`Expression cache miss for key: ${expressionCacheKey}`);
      err.code = -32004;
      throw err;
    }
    expressionCache.delete(expressionCacheKey);
    expressionCache.set(expressionCacheKey, cachedExpr);
    if (method === "Runtime.evaluate") {
      finalParams.expression = cachedExpr;
    } else if (method === "Runtime.callFunctionOn") {
      finalParams.functionDeclaration = cachedExpr;
    }
  }

  if ((method === "Page.navigate" || method === "Target.createTarget") && finalParams.url) {
    assertHostNotBlocked(String(finalParams.url));
  }

  // Child OOPIF routing when sessionId or explicit child targetId is provided
  const childInfo = sessionId ? childSessionMap.get(sessionId) : null;
  const effectiveChildTargetId = targetId || childInfo?.targetId || null;

  if (effectiveChildTargetId) {
    if (childInfo?.targetInfo?.url) {
      assertHostNotBlocked(String(childInfo.targetInfo.url));
    }
    const checkParentTabId = Number(tabId ?? childInfo?.tabId);
    if (Number.isInteger(checkParentTabId) && checkParentTabId > 0) {
      const parentUrl = await getTabUrlCached(checkParentTabId);
      assertHostNotBlocked(parentUrl);
    }
    if (typeof chrome.debugger?.getTargets === "function") {
      try {
        const targets = await chrome.debugger.getTargets();
        const foundTarget = Array.isArray(targets)
          ? targets.find((t) => t?.id === effectiveChildTargetId)
          : null;
        if (foundTarget?.url) {
          assertHostNotBlocked(String(foundTarget.url));
        }
      } catch (err) {
        if (err?.code === -32021) throw err;
      }
    }
    try {
      if (!attachedChildTargets.has(effectiveChildTargetId)) {
        try {
          await chrome.debugger.attach({ targetId: effectiveChildTargetId }, "1.3");
          attachedChildTargets.add(effectiveChildTargetId);
        } catch (attachErr) {
          if (!/already attached/i.test(attachErr?.message || "")) {
            throw attachErr;
          }
          attachedChildTargets.add(effectiveChildTargetId);
        }
      }
      return await chrome.debugger.sendCommand({ targetId: effectiveChildTargetId }, method, finalParams);
    } catch (directErr) {
      // Fallback: tunnel via Target.sendMessageToTarget on parent tab if sessionId is known
      const parentTabId = tabId ?? childInfo?.tabId;
      if (sessionId && parentTabId) {
        await ensureDebuggerAttached(parentTabId);
        const msgId = nextTargetMsgId++;
        const rawPayload = JSON.stringify({ id: msgId, method, params: finalParams });
        return await new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            pendingTargetMessages.delete(msgId);
            reject(new Error(`Timed out waiting for OOPIF Target response to ${method}`));
          }, 15_000);
          pendingTargetMessages.set(msgId, { resolve, reject, timer });
          chrome.debugger
            .sendCommand({ tabId: Number(parentTabId) }, "Target.sendMessageToTarget", {
              sessionId,
              message: rawPayload,
            })
            .catch((e) => {
              clearTimeout(timer);
              pendingTargetMessages.delete(msgId);
              reject(e);
            });
        });
      }
      throw directErr;
    }
  }

  const tid = Number(tabId);
  if (!Number.isInteger(tid) || tid <= 0) {
    throw new Error("sendCdp requires tabId or targetId");
  }
  const tabUrl = await getTabUrlCached(tid);
  assertHostNotBlocked(tabUrl);
  const attachRes = await ensureDebuggerAttached(tid);
  if (attachRes && attachRes.attached === false) {
    throw new Error(attachRes.error || `Another debugger is already attached to tab ${tid}`);
  }
  const cdpResult = await chrome.debugger.sendCommand({ tabId: tid }, method, finalParams);
  if (method === "Page.navigate" && finalParams.url) {
    setCachedTabUrl(tid, String(finalParams.url));
  }
  recordThrottledCdpActivity(tid, method, finalParams);
  return cdpResult;
}

function recordThrottledCdpActivity(tabId, method, params = {}) {
  const now = Date.now();
  const key = `${tabId}:${method}`;
  const prev = lastCdpActivityByKey.get(key) || 0;
  if (method === "Page.navigate") {
    lastCdpActivityByKey.set(key, now);
    recordBrowserActivity({
      kind: "navigate",
      title: "Navigated tab",
      detail: String(params.url || ""),
      tabId,
      source: "mcp",
    });
  } else if (method === "Input.dispatchMouseEvent" && params.type === "mousePressed") {
    if (now - prev < 400) return;
    lastCdpActivityByKey.set(key, now);
    recordBrowserActivity({
      kind: "click",
      title: `Clicked at (${Math.round(params.x || 0)}, ${Math.round(params.y || 0)})`,
      detail: `Tab #${tabId}`,
      tabId,
      source: "mcp",
    });
  } else if (method === "Input.insertText" && params.text) {
    if (now - prev < 400) return;
    lastCdpActivityByKey.set(key, now);
    recordBrowserActivity({
      kind: "type",
      title: "Typed into page",
      detail: `${String(params.text).length} chars · Tab #${tabId}`,
      tabId,
      source: "mcp",
    });
  } else if (method === "Page.captureScreenshot") {
    if (now - prev < 1200) return;
    lastCdpActivityByKey.set(key, now);
    recordBrowserActivity({
      kind: "screenshot",
      title: "Captured page screenshot",
      detail: `Tab #${tabId}`,
      tabId,
      source: "mcp",
    });
  }
}

async function resolveLastFocusedWindowId() {
  if (typeof chrome.windows?.getLastFocused === "function") {
    try {
      const win = await chrome.windows.getLastFocused({ windowTypes: ["normal"] });
      if (typeof win?.id === "number" && win.id > 0) {
        lastFocusedWindowId = win.id;
        return win.id;
      }
    } catch {}
  }
  return lastFocusedWindowId;
}

async function buildAllTabsSnapshot() {
  const [tabs, groups, focusedWinId] = await Promise.all([
    chrome.tabs.query({}),
    chrome.tabGroups?.query ? chrome.tabGroups.query({}) : Promise.resolve([]),
    resolveLastFocusedWindowId(),
  ]);
  const groupMap = new Map();
  for (const g of groups) {
    groupMap.set(g.id, {
      id: g.id,
      title: g.title || "",
      color: g.color || "grey",
      collapsed: Boolean(g.collapsed),
      windowId: g.windowId,
    });
  }
  const NO_GROUP = chrome.tabGroups?.TAB_GROUP_ID_NONE ?? -1;
  return tabs.map((t) => {
    const gid = typeof t.groupId === "number" ? t.groupId : NO_GROUP;
    const tg = gid !== NO_GROUP ? groupMap.get(gid) || { id: gid, title: "", color: "grey", collapsed: false } : null;
    const own = tabOwnership.get(t.id) || null;
    const tabUrl = t.url || t.pendingUrl || "";
    if (t.id && tabUrl) setCachedTabUrl(t.id, tabUrl);
    return {
      tabId: t.id,
      windowId: t.windowId,
      focusedWindow: Boolean(focusedWinId && t.windowId === focusedWinId),
      index: t.index,
      active: Boolean(t.active),
      pinned: Boolean(t.pinned),
      audible: Boolean(t.audible),
      discarded: Boolean(t.discarded),
      status: t.status || "complete",
      groupId: gid,
      tabGroup: tg,
      title: t.title || "",
      url: tabUrl,
      favIconUrl: t.favIconUrl || "",
      lastAccessed: t.lastAccessed || 0,
      attached: attachedTabs.has(t.id),
      ownership: own ? { sessionId: own.sessionId, role: own.role, createdByAgent: own.createdByAgent } : null,
    };
  });
}

async function addTabToSessionGroup(tab, session, { groupTitle, groupColor } = {}) {
  if (!chrome.tabs?.group || !chrome.tabGroups?.update) return null;
  const NO_GROUP = chrome.tabGroups.TAB_GROUP_ID_NONE ?? -1;
  const title = groupTitle != null ? String(groupTitle) : session.title || "Antigravity";
  const color = normalizeGroupColor(groupColor || session.color || "cyan");
  session.title = title;
  session.color = color;

  let existingGroupId = session.groupsByWindow.get(tab.windowId);
  if (existingGroupId != null && existingGroupId !== NO_GROUP) {
    try {
      await chrome.tabGroups.get(existingGroupId);
    } catch {
      existingGroupId = null;
      session.groupsByWindow.delete(tab.windowId);
    }
  }

  let groupId;
  if (existingGroupId != null) {
    groupId = await chrome.tabs.group({ groupId: existingGroupId, tabIds: [tab.id] });
  } else {
    groupId = await chrome.tabs.group({
      createProperties: { windowId: tab.windowId },
      tabIds: [tab.id],
    });
    session.groupsByWindow.set(tab.windowId, groupId);
  }
  const updatedGroup = await chrome.tabGroups.update(groupId, { title, color });
  return {
    id: updatedGroup.id,
    title: updatedGroup.title || title,
    color: updatedGroup.color || color,
    collapsed: Boolean(updatedGroup.collapsed),
  };
}

/**
 * Extract clean readable page context via `chrome.scripting.executeScript` (ZERO debugger banner!).
 */
async function extractReadableTabContext(tabId, { maxChars = 14000, ignoreSitePolicy = false } = {}) {
  const tid = Number(tabId);
  if (!Number.isInteger(tid) || tid <= 0) return null;
  let tab;
  try {
    tab = await chrome.tabs.get(tid);
  } catch {
    return null;
  }
  const rawUrl = tab.url || tab.pendingUrl || "";
  if (rawUrl) setCachedTabUrl(tab.id, rawUrl);
  const host = normalizeHostFromUrl(rawUrl);
  const sitePolicy = getSitePolicyForHost(host);
  const baseMeta = {
    tabId: tab.id,
    windowId: tab.windowId,
    title: tab.title || "",
    url: rawUrl,
    host,
    sitePolicy,
    blockedBySitePolicy: false,
    readable: false,
    selection: "",
    metaDescription: "",
    headings: [],
    linksCount: 0,
    buttonsCount: 0,
    inputsCount: 0,
    text: "",
    truncated: false,
  };
  if (!ignoreSitePolicy && sitePolicy === "block") {
    return { ...baseMeta, blockedBySitePolicy: true };
  }
  if (!isSafeInjectableUrl(rawUrl) || !chrome.scripting?.executeScript) {
    return baseMeta;
  }
  try {
    const rawResults = await chrome.scripting.executeScript({
      target: { tabId: tid, allFrames: true },
      args: [maxChars],
      func: async (limit) => {
        const SKIP_TAGS = new Set([
          "SCRIPT",
          "STYLE",
          "NOSCRIPT",
          "TEMPLATE",
          "SVG",
          "HEAD",
          "META",
          "LINK",
          "IFRAME",
        ]);
        const BLOCK_TAGS = new Set([
          "ADDRESS",
          "ARTICLE",
          "ASIDE",
          "BLOCKQUOTE",
          "BR",
          "DD",
          "DETAILS",
          "DIALOG",
          "DIV",
          "DL",
          "DT",
          "FIELDSET",
          "FIGCAPTION",
          "FIGURE",
          "FOOTER",
          "FORM",
          "H1",
          "H2",
          "H3",
          "H4",
          "H5",
          "H6",
          "HEADER",
          "HR",
          "LI",
          "MAIN",
          "NAV",
          "OL",
          "P",
          "PRE",
          "SECTION",
          "SUMMARY",
          "TABLE",
          "TBODY",
          "TD",
          "TH",
          "THEAD",
          "TR",
          "UL",
        ]);
        const NOISY_ROLES = new Set(["status", "alert", "tooltip", "menubar", "toolbar"]);
        const HEADING_TAGS = new Set(["H1", "H2", "H3"]);

        const normalizeText = (raw) =>
          String(raw || "")
            .replace(/\r/g, "")
            .replace(/[ \t]+\n/g, "\n")
            .replace(/\n[ \t]+/g, "\n")
            .replace(/[ \t]{2,}/g, " ")
            .replace(/\n{3,}/g, "\n\n")
            .trim();

        const isOwnOverlay = (el) => {
          const id = el?.id || "";
          return (
            id === "__ag-selection-popup-host" ||
            id === "__ag_cua_cursor_host__" ||
            id === "__ag-element-picker-root" ||
            id.startsWith("__ag-demo-recorder-")
          );
        };

        const isNoisyElement = (el) => {
          if (!el || el.nodeType !== 1) return false;
          if (isOwnOverlay(el)) return true;
          const role = String(el.getAttribute?.("role") || "").trim().toLowerCase();
          if (role && NOISY_ROLES.has(role)) return true;
          if (el.hasAttribute?.("aria-live")) {
            const live = String(el.getAttribute("aria-live") || "").trim().toLowerCase();
            if (live !== "off") return true;
          }
          return false;
        };

        const isHiddenElement = (el) => {
          if (!el || el.nodeType !== 1) return false;
          if (el.hidden === true) return true;
          if (String(el.getAttribute?.("aria-hidden") || "").trim().toLowerCase() === "true") return true;
          try {
            if (typeof getComputedStyle === "function") {
              const st = getComputedStyle(el);
              if (st && (st.display === "none" || st.visibility === "hidden")) return true;
            }
          } catch {}
          return false;
        };

        const collectFromRoot = (root, charBudget) => {
          if (!root) {
            return { text: "", headings: [], linksCount: 0, buttonsCount: 0, inputsCount: 0 };
          }
          const chunks = [];
          let charCount = 0;
          let nodeCount = 0;
          const MAX_NODES = 25_000;
          const headings = [];
          const seenHeadings = new Set();
          let linksCount = 0;
          let buttonsCount = 0;
          let inputsCount = 0;
          const visited = typeof WeakSet === "function" ? new WeakSet() : null;

          const pushText = (str) => {
            if (!str || charCount >= charBudget) return;
            chunks.push(str);
            charCount += str.length;
          };

          const walk = (node, inPre = false) => {
            if (!node || nodeCount >= MAX_NODES) return;
            if (visited && (node.nodeType === 1 || node.nodeType === 3)) {
              if (visited.has(node)) return;
              visited.add(node);
            }
            nodeCount += 1;
            if (node.nodeType === 3) {
              const raw = String(node.nodeValue || "");
              if (!raw) return;
              const formatted = inPre ? raw : raw.replace(/\s+/g, " ");
              if (formatted.trim() || (inPre && formatted.includes("\n"))) {
                pushText(formatted);
              }
              return;
            }
            if (node.nodeType !== 1 && node.nodeType !== 11) return;
            if (node.nodeType === 1) {
              const tag = String(node.tagName || "").toUpperCase();
              if (SKIP_TAGS.has(tag)) return;
              if (isNoisyElement(node) || isHiddenElement(node)) return;
              if (tag === "A" && node.hasAttribute?.("href")) linksCount += 1;
              const role = String(node.getAttribute?.("role") || "").trim().toLowerCase();
              if (tag === "BUTTON" || role === "button") buttonsCount += 1;
              if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") inputsCount += 1;
              if (HEADING_TAGS.has(tag) && headings.length < 20) {
                const hText = String(node.innerText || node.textContent || "")
                  .replace(/\s+/g, " ")
                  .trim()
                  .slice(0, 160);
                if (hText && !seenHeadings.has(hText)) {
                  seenHeadings.add(hText);
                  headings.push(hText);
                }
              }
              const isBlock = BLOCK_TAGS.has(tag);
              if (tag === "BR") {
                pushText("\n");
                return;
              }
              if (isBlock && chunks.length > 0 && !chunks[chunks.length - 1].endsWith("\n")) {
                pushText("\n");
              }
              const nextInPre = inPre || tag === "PRE";
              if (tag === "SLOT" && typeof node.assignedNodes === "function") {
                const assigned = node.assignedNodes({ flatten: true }) || [];
                const slotNodes = assigned.length > 0 ? assigned : node.childNodes || [];
                for (let i = 0; i < slotNodes.length; i += 1) {
                  walk(slotNodes[i], nextInPre);
                  if (charCount >= charBudget || nodeCount >= MAX_NODES) break;
                }
              } else if (node.shadowRoot) {
                walk(node.shadowRoot, nextInPre);
              } else {
                const children = node.childNodes;
                if (children && children.length > 0) {
                  for (let i = 0; i < children.length; i += 1) {
                    walk(children[i], nextInPre);
                    if (charCount >= charBudget || nodeCount >= MAX_NODES) break;
                  }
                }
              }
              if (isBlock && chunks.length > 0 && !chunks[chunks.length - 1].endsWith("\n")) {
                pushText("\n");
              }
              return;
            }
            // DocumentFragment / ShadowRoot (nodeType === 11)
            const fragChildren = node.childNodes;
            if (fragChildren && fragChildren.length > 0) {
              for (let i = 0; i < fragChildren.length; i += 1) {
                walk(fragChildren[i], inPre);
                if (charCount >= charBudget || nodeCount >= MAX_NODES) break;
              }
            }
          };

          walk(root, false);
          let text = normalizeText(chunks.join(""));
          if (!text && typeof root.innerText === "string") {
            text = normalizeText(root.innerText);
          }
          return { text, headings, linksCount, buttonsCount, inputsCount };
        };

        const collectAriaFallbackText = (root, charBudget) => {
          if (!root) return "";
          const snippets = [];
          const seen = new Set();
          let totalChars = 0;
          let nodeCount = 0;
          const MAX_NODES = 15_000;
          const visited = typeof WeakSet === "function" ? new WeakSet() : null;

          const addSnippet = (raw) => {
            const clean = normalizeText(raw);
            if (!clean || clean.length < 2 || seen.has(clean)) return;
            seen.add(clean);
            snippets.push(clean);
            totalChars += clean.length + 1;
          };

          const walkAria = (node) => {
            if (!node || nodeCount >= MAX_NODES || totalChars >= charBudget) return;
            if (visited && node.nodeType === 1) {
              if (visited.has(node)) return;
              visited.add(node);
            }
            nodeCount += 1;
            if (node.nodeType === 1) {
              const tag = String(node.tagName || "").toUpperCase();
              if (SKIP_TAGS.has(tag)) return;
              if (isNoisyElement(node) || isHiddenElement(node)) return;
              const role = String(node.getAttribute?.("role") || "").trim().toLowerCase();
              const ariaLabel = String(node.getAttribute?.("aria-label") || "").trim();
              const ariaDesc = String(node.getAttribute?.("aria-description") || "").trim();
              const isEditable =
                String(node.getAttribute?.("contenteditable") || "").trim().toLowerCase() === "true" ||
                node.isContentEditable === true;

              if (role === "document" || role === "textbox" || isEditable) {
                const candidate =
                  (typeof node.value === "string" && node.value.trim()) ||
                  (typeof node.innerText === "string" && node.innerText.trim()) ||
                  (typeof node.textContent === "string" && node.textContent.trim()) ||
                  ariaLabel;
                if (candidate) addSnippet(candidate);
              } else if (
                ariaLabel &&
                (tag === "CANVAS" || role === "region" || role === "application" || role === "img")
              ) {
                addSnippet(ariaLabel);
              }
              if (ariaDesc) addSnippet(ariaDesc);

              if (tag === "SLOT" && typeof node.assignedNodes === "function") {
                const assigned = node.assignedNodes({ flatten: true }) || [];
                const slotNodes = assigned.length > 0 ? assigned : node.childNodes || [];
                for (let i = 0; i < slotNodes.length; i += 1) {
                  walkAria(slotNodes[i]);
                  if (totalChars >= charBudget || nodeCount >= MAX_NODES) break;
                }
                return;
              }
              if (node.shadowRoot) {
                walkAria(node.shadowRoot);
                return;
              }
            }
            const children = node.childNodes;
            if (children && children.length > 0) {
              for (let i = 0; i < children.length; i += 1) {
                walkAria(children[i]);
                if (totalChars >= charBudget || nodeCount >= MAX_NODES) break;
              }
            }
          };

          walkAria(root);
          return normalizeText(snippets.join("\n"));
        };

        const extractPdfJsText = async (charBudget) => {
          try {
            const pdfApp = window.PDFViewerApplication;
            const pdfDoc = pdfApp?.pdfDocument;
            if (!pdfDoc || typeof pdfDoc.getPage !== "function") return "";
            const numPages = Math.max(1, Number(pdfDoc.numPages || 1));
            const curPage = Math.max(1, Math.min(numPages, Number(pdfApp.page || 1)));
            const candidatePages = [curPage];
            if (curPage - 1 >= 1) candidatePages.push(curPage - 1);
            if (curPage + 1 <= numPages) candidatePages.push(curPage + 1);
            const extractedByPage = new Map();
            let usedChars = 0;
            for (const pageNum of candidatePages) {
              if (usedChars >= charBudget && extractedByPage.size > 0) break;
              const page = await pdfDoc.getPage(pageNum);
              const content = await page?.getTextContent?.();
              const items = Array.isArray(content?.items) ? content.items : [];
              const parts = [];
              for (const item of items) {
                if (item && typeof item.str === "string") {
                  parts.push(item.str);
                  parts.push(item.hasEOL ? "\n" : " ");
                }
              }
              const pageText = normalizeText(parts.join(""));
              if (pageText) {
                const header = `[PDF Page ${pageNum}/${numPages}]\n`;
                const remaining = Math.max(200, charBudget - usedChars);
                const clipped = pageText.length > remaining ? pageText.slice(0, remaining) : pageText;
                extractedByPage.set(pageNum, `${header}${clipped}`);
                usedChars += header.length + clipped.length + 2;
              }
            }
            if (extractedByPage.size === 0) return "";
            return Array.from(extractedByPage.entries())
              .sort((a, b) => a[0] - b[0])
              .map(([, block]) => block)
              .join("\n\n");
          } catch {
            return "";
          }
        };

        const selection = (window.getSelection?.()?.toString() || "").trim().slice(0, 4000);
        const metaEl =
          document.querySelector?.('meta[name="description"]') ||
          document.querySelector?.('meta[property="og:description"]');
        const metaDescription = (metaEl?.getAttribute?.("content") || "").trim().slice(0, 600);

        const walkBudget = Math.max(limit + 1500, 4000);
        const mainRoot = document.querySelector?.("main, article, [role='main']") || null;
        let collected = mainRoot
          ? collectFromRoot(mainRoot, walkBudget)
          : collectFromRoot(document.body, walkBudget);
        if (mainRoot && document.body && document.body !== mainRoot && collected.text.length < 80) {
          const bodyCollected = collectFromRoot(document.body, walkBudget);
          if (bodyCollected.text.length > collected.text.length) {
            collected = bodyCollected;
          }
        }

        const pdfText = await extractPdfJsText(walkBudget);
        let finalText = collected.text;
        if (pdfText) {
          finalText = pdfText;
        } else if (finalText.length < 80 && document.body) {
          const ariaFallback = collectAriaFallbackText(document.body, walkBudget);
          if (ariaFallback.length > finalText.length) {
            finalText = ariaFallback;
          }
        }

        const hasPdfDomMarker = Boolean(
          document.querySelector?.(".pdfViewer, #viewerContainer, [data-page-number]"),
        );
        const hasCanvasOnlyShell =
          !pdfText &&
          finalText.length < 400 &&
          (document.querySelectorAll?.("canvas")?.length || 0) > 0;

        return {
          title: document.title || "",
          url: location.href,
          selection,
          metaDescription,
          headings: collected.headings.slice(0, 20),
          linksCount: collected.linksCount,
          buttonsCount: collected.buttonsCount,
          inputsCount: collected.inputsCount,
          text: finalText.slice(0, limit),
          truncated: finalText.length > limit,
          needsMainWorldPdfProbe: !pdfText && (hasPdfDomMarker || hasCanvasOnlyShell),
        };
      },
    });

    const validEntries = (Array.isArray(rawResults) ? rawResults : []).filter(
      (r) => r && r.result && typeof r.result === "object",
    );
    if (validEntries.length === 0) return baseMeta;

    // Optional MAIN-world PDF.js probe ONLY for non-blocked frames that look like a PDF/canvas viewer in ISOLATED world
    const probeEntries = validEntries.filter((r) => {
      if (r.result.needsMainWorldPdfProbe !== true) return false;
      const frameUrl = String(r.result.url || "");
      if (!ignoreSitePolicy && frameUrl && getSitePolicyForUrl(frameUrl) === "block") {
        return false;
      }
      return true;
    });
    if (probeEntries.length > 0) {
      try {
        const probeFrameIds = probeEntries
          .map((r) => r.frameId)
          .filter((fid) => typeof fid === "number" && Number.isInteger(fid) && fid >= 0);
        const hasBlockedFrame =
          !ignoreSitePolicy &&
          validEntries.some((r) => {
            const frameUrl = String(r.result.url || "");
            return Boolean(frameUrl && getSitePolicyForUrl(frameUrl) === "block");
          });
        const mainTarget =
          probeFrameIds.length > 0
            ? { tabId: tid, frameIds: probeFrameIds }
            : hasBlockedFrame
              ? { tabId: tid }
              : { tabId: tid, allFrames: true };
        const pdfResults = await chrome.scripting.executeScript({
          target: mainTarget,
          world: "MAIN",
          args: [maxChars],
          func: async (limit) => {
            try {
              const pdfApp = window.PDFViewerApplication;
              const pdfDoc = pdfApp?.pdfDocument;
              if (!pdfDoc || typeof pdfDoc.getPage !== "function") {
                return { __agPdfJsProbe: true, pdfText: "" };
              }
              const normalizeText = (raw) =>
                String(raw || "")
                  .replace(/\r/g, "")
                  .replace(/[ \t]+\n/g, "\n")
                  .replace(/\n[ \t]+/g, "\n")
                  .replace(/[ \t]{2,}/g, " ")
                  .replace(/\n{3,}/g, "\n\n")
                  .trim();
              const numPages = Math.max(1, Number(pdfDoc.numPages || 1));
              const curPage = Math.max(1, Math.min(numPages, Number(pdfApp.page || 1)));
              const candidatePages = [curPage];
              if (curPage - 1 >= 1) candidatePages.push(curPage - 1);
              if (curPage + 1 <= numPages) candidatePages.push(curPage + 1);
              const extractedByPage = new Map();
              let usedChars = 0;
              for (const pageNum of candidatePages) {
                if (usedChars >= limit && extractedByPage.size > 0) break;
                const page = await pdfDoc.getPage(pageNum);
                const content = await page?.getTextContent?.();
                const items = Array.isArray(content?.items) ? content.items : [];
                const parts = [];
                for (const item of items) {
                  if (item && typeof item.str === "string") {
                    parts.push(item.str);
                    parts.push(item.hasEOL ? "\n" : " ");
                  }
                }
                const pageText = normalizeText(parts.join(""));
                if (pageText) {
                  const header = `[PDF Page ${pageNum}/${numPages}]\n`;
                  const remaining = Math.max(200, limit - usedChars);
                  const clipped = pageText.length > remaining ? pageText.slice(0, remaining) : pageText;
                  extractedByPage.set(pageNum, `${header}${clipped}`);
                  usedChars += header.length + clipped.length + 2;
                }
              }
              const pdfText = Array.from(extractedByPage.entries())
                .sort((a, b) => a[0] - b[0])
                .map(([, block]) => block)
                .join("\n\n");
              return { __agPdfJsProbe: true, pdfText };
            } catch {
              return { __agPdfJsProbe: true, pdfText: "" };
            }
          },
        });
        for (const pRes of Array.isArray(pdfResults) ? pdfResults : []) {
          if (pRes?.result?.__agPdfJsProbe !== true || !pRes.result.pdfText) continue;
          const targetEntry =
            typeof pRes.frameId === "number"
              ? validEntries.find((e) => e.frameId === pRes.frameId)
              : validEntries[0];
          if (targetEntry && targetEntry.result) {
            const pdfText = String(pRes.result.pdfText);
            targetEntry.result.text = pdfText.slice(0, maxChars);
            targetEntry.result.truncated = pdfText.length > maxChars;
          }
        }
      } catch {}
    }

    const topEntry =
      validEntries.find((r) => r.frameId === 0 || r.frameId === undefined) || validEntries[0];
    const top = topEntry.result;
    const topUrl = top.url || rawUrl;
    const topHost = normalizeHostFromUrl(topUrl) || host;
    const topText = String(top.text || "").trim();

    let mergedSelection = String(top.selection || "").trim();
    const mergedHeadings = [];
    const seenHeadings = new Set();
    const appendHeadings = (list) => {
      for (const h of Array.isArray(list) ? list : []) {
        const cleanH = String(h || "").trim();
        if (cleanH && !seenHeadings.has(cleanH) && mergedHeadings.length < 20) {
          seenHeadings.add(cleanH);
          mergedHeadings.push(cleanH);
        }
      }
    };
    appendHeadings(top.headings);

    let linksCount = Number(top.linksCount || 0);
    let buttonsCount = Number(top.buttonsCount || 0);
    let inputsCount = Number(top.inputsCount || 0);
    let anyTruncated = Boolean(top.truncated);

    const seenNormSnippets = [];
    const normTop = topText.replace(/\s+/g, " ").toLowerCase();
    if (normTop.length >= 20) seenNormSnippets.push(normTop);

    const childBlocks = [];
    for (const entry of validEntries) {
      if (entry === topEntry) continue;
      const child = entry.result;
      const childUrl = String(child.url || "");
      if (!ignoreSitePolicy && childUrl && getSitePolicyForUrl(childUrl) === "block") {
        continue;
      }
      if (!mergedSelection && child.selection) {
        mergedSelection = String(child.selection).trim().slice(0, 4000);
      }
      appendHeadings(child.headings);
      linksCount += Number(child.linksCount || 0);
      buttonsCount += Number(child.buttonsCount || 0);
      inputsCount += Number(child.inputsCount || 0);
      if (child.truncated) anyTruncated = true;

      const childText = String(child.text || "").trim();
      if (childText.length < 20) continue;
      const normChild = childText.replace(/\s+/g, " ").toLowerCase();
      if (seenNormSnippets.some((existing) => existing === normChild || existing.includes(normChild))) {
        continue;
      }
      seenNormSnippets.push(normChild);
      const childHost = normalizeHostFromUrl(childUrl);
      const prefix =
        childHost && childHost !== topHost
          ? `[Frame: ${childHost}]\n`
          : topText
            ? `[Frame]\n`
            : "";
      childBlocks.push(`${prefix}${childText}`);
    }

    let combinedText = topText;
    if (childBlocks.length > 0) {
      const joinedChildren = childBlocks.join("\n\n");
      const fullCandidate = topText ? `${topText}\n\n${joinedChildren}` : joinedChildren;
      if (fullCandidate.length <= maxChars) {
        combinedText = fullCandidate;
      } else {
        anyTruncated = true;
        const topBudget = topText
          ? Math.min(
              topText.length,
              Math.max(Math.floor(maxChars * 0.65), maxChars - joinedChildren.length - 2),
            )
          : 0;
        const parts = [];
        let used = 0;
        if (topBudget > 0) {
          const topSlice = topText.slice(0, topBudget);
          parts.push(topSlice);
          used += topSlice.length;
        }
        for (const block of childBlocks) {
          const sepLen = parts.length > 0 ? 2 : 0;
          const remaining = maxChars - used - sepLen;
          if (remaining < 24) break;
          const piece = block.length > remaining ? block.slice(0, remaining) : block;
          parts.push(piece);
          used += sepLen + piece.length;
        }
        combinedText = parts.join("\n\n");
      }
    } else if (combinedText.length > maxChars) {
      combinedText = combinedText.slice(0, maxChars);
      anyTruncated = true;
    }

    return {
      ...baseMeta,
      title: top.title || baseMeta.title,
      url: topUrl,
      host: topHost,
      sitePolicy: getSitePolicyForHost(topHost),
      readable: true,
      selection: mergedSelection,
      metaDescription: top.metaDescription || "",
      headings: mergedHeadings,
      linksCount,
      buttonsCount,
      inputsCount,
      text: combinedText,
      truncated: anyTruncated,
    };
  } catch {}
  return baseMeta;
}

async function captureVisibleTabPng(windowId = null) {
  if (!chrome.tabs?.captureVisibleTab) {
    throw new Error("Tab screenshot capture is unavailable in this context.");
  }
  const dataUrl =
    typeof windowId === "number" && windowId >= 0
      ? await chrome.tabs.captureVisibleTab(windowId, { format: "png" })
      : await chrome.tabs.captureVisibleTab({ format: "png" });
  const prefix = "data:image/png;base64,";
  const base64 = dataUrl.startsWith(prefix) ? dataUrl.slice(prefix.length) : dataUrl.split(",")[1] || "";
  return {
    dataUrl,
    base64,
    mimeType: "image/png",
  };
}

function formatTabContextSection(label, ctx, _browserFamily) {
  if (!ctx) return "";
  const mcpTabId = `ext-tab-${ctx.tabId}`;
  const lines = [
    `### ${sanitizeForContextEnvelope(label)}`,
    `- Title: ${sanitizeForContextEnvelope(ctx.title || "(Untitled)")}`,
    `- URL: ${sanitizeForContextEnvelope(ctx.url || "(empty)")}`,
    `- Browser Tab ID (pass as \`tab_id\` to computer-use MCP): \`${mcpTabId}\` (numeric tabId: ${ctx.tabId}, windowId: ${ctx.windowId})`,
  ];
  if (ctx.metaDescription) {
    lines.push(`- Meta Description: ${sanitizeForContextEnvelope(ctx.metaDescription)}`);
  }
  if (ctx.selection) {
    lines.push(`- Highlighted Selection on Page:\n"""\n${sanitizeForContextEnvelope(ctx.selection)}\n"""`);
  }
  if (Array.isArray(ctx.headings) && ctx.headings.length > 0) {
    lines.push(`- Key Headings: ${sanitizeForContextEnvelope(ctx.headings.slice(0, 12).join(" | "))}`);
  }
  if (ctx.readable && ctx.text) {
    lines.push(
      `- Visible Page Content${ctx.truncated ? " (excerpt)" : ""}:\n\`\`\`text\n${sanitizeForContextEnvelope(ctx.text)}\n\`\`\``,
    );
  }
  return lines.join("\n");
}

function formatUnchangedActiveTabSection(ctx) {
  if (!ctx) return "";
  const mcpTabId = `ext-tab-${ctx.tabId}`;
  return [
    `[Unchanged Active Tab: ${sanitizeForContextEnvelope(ctx.title || "(Untitled)")} (${sanitizeForContextEnvelope(ctx.url || "(empty)")}), ${mcpTabId}]`,
    `- Browser Tab ID (pass as \`tab_id\` to computer-use MCP): \`${mcpTabId}\` (numeric tabId: ${ctx.tabId}, windowId: ${ctx.windowId})`,
    `- Active tab content and selection are unchanged from the previous turn in this conversation.`,
  ].join("\n");
}

function formatPickedElementSection(el, idx = 1) {
  if (!el || typeof el !== "object") return "";
  const selector = sanitizeForContextEnvelope(el.selector || el.tagName || "element");
  const pageUrl = el.url || el.pageUrl || "";
  const pageTitle = el.title || el.pageTitle || "";
  const lines = [
    `### Picked Webpage Element #${idx}: \`${selector}\``,
    `- Tag: \`<${sanitizeForContextEnvelope(el.tagName || "div")}>\`` +
      (el.role ? ` · Role: \`${sanitizeForContextEnvelope(el.role)}\`` : "") +
      (el.label ? ` · Label: "${sanitizeForContextEnvelope(el.label)}"` : ""),
  ];
  if (pageTitle || pageUrl) {
    lines.push(
      `- Page: ${pageTitle ? `"${sanitizeForContextEnvelope(pageTitle)}" ` : ""}${pageUrl ? `(${sanitizeForContextEnvelope(pageUrl)})` : ""}`.trim(),
    );
  }
  if (pageUrl) {
    lines.push(`- Page URL: ${sanitizeForContextEnvelope(pageUrl)}`);
  }
  if (el.rect && typeof el.rect === "object") {
    lines.push(
      `- Bounding Box: x=${Number(el.rect.x || 0)}, y=${Number(el.rect.y || 0)}, width=${Number(el.rect.width || 0)}px, height=${Number(el.rect.height || 0)}px`,
    );
  }
  if (el.styles && typeof el.styles === "object") {
    const stylePairs = Object.entries(el.styles)
      .filter(([, v]) => v)
      .map(([k, v]) => `${k}: ${v}`)
      .join("; ");
    if (stylePairs) {
      lines.push(`- Computed Styles: \`${sanitizeForContextEnvelope(stylePairs)}\``);
    }
  }
  if (el.text) {
    lines.push(`- Element Text:\n"""\n${sanitizeForContextEnvelope(String(el.text).slice(0, 400))}\n"""`);
  }
  if (el.htmlSnippet) {
    lines.push(
      `- DOM OuterHTML Snippet:\n\`\`\`html\n${sanitizeForContextEnvelope(String(el.htmlSnippet).slice(0, 800))}\n\`\`\``,
    );
  }
  return lines.join("\n");
}

function pickDenyPermissionOptionId(options) {
  const opts = Array.isArray(options) ? options : [];
  const denyOpt = opts.find((o) => /reject|deny|decline|cancel/i.test(o?.kind || o?.optionId || o?.name || ""));
  return denyOpt?.optionId || "deny";
}

function describeToolCallForActivity(toolCall) {
  if (!toolCall || typeof toolCall !== "object") return "tool action";
  const rawName = String(toolCall.name || toolCall.title || "tool action").trim();
  if (rawName === "call_mcp_tool") {
    const rawArgs = toolCall.args || toolCall.rawInput || toolCall.input || toolCall.arguments || {};
    const inner = rawArgs?.ToolName || rawArgs?.toolName || rawArgs?.tool_name;
    if (inner) return `${inner} (${rawName})`;
  }
  return rawName;
}

function handleAgentStreamEvent(params = {}) {
  const { event, requestId, sessionId, update } = params;
  const turn = requestId ? activeTurnByRequest.get(requestId) : null;
  const turnTabId = turn?.tabId || null;
  const isInlineTurn = Boolean(turn?.isInlineAsk);
  let effectiveSid = sessionId || turn?.sessionId || null;
  let broadcastTabId = turnTabId;

  if (event === "permission_request") {
    const permId = params.permRequestId ? String(params.permRequestId) : "";
    if (isInlineTurn || !hasConnectedSidePanelForTab(turnTabId, effectiveSid)) {
      const denyOptionId = pickDenyPermissionOptionId(params.options);
      const toolDesc = describeToolCallForActivity(params.toolCall);
      if (turn) {
        turn.backgroundPermissionDenied = toolDesc;
      }
      if (!isInlineTurn) {
        recordBrowserActivity({
          kind: "permission",
          title: `Auto-denied ${toolDesc} in background`,
          detail: "Open Side Panel to approve privileged tools",
          tabId: turnTabId,
          source: "sidepanel",
        });
      }
      if (permId) {
        callNativeAgentRpc(
          "agent.respondPermission",
          {
            permRequestId: permId,
            optionId: denyOptionId,
          },
          8_000,
        ).catch(() => {});
      }
      return;
    }
    if (permId) {
      pendingPermissionRequests.set(permId, {
        event: "permission_request",
        requestId: requestId || null,
        permRequestId: permId,
        sessionId: effectiveSid,
        tabId: turnTabId,
        toolCall: params.toolCall || null,
        options: Array.isArray(params.options) ? params.options : [],
        ts: Date.now(),
      });
    }
  } else if (event === "permission_resolved") {
    const permId = params.permRequestId ? String(params.permRequestId) : "";
    const existingPerm = permId ? pendingPermissionRequests.get(permId) || null : null;
    if (permId) {
      pendingPermissionRequests.delete(permId);
    }
    if (isInlineTurn) return;
    if (!broadcastTabId && existingPerm?.tabId) broadcastTabId = existingPerm.tabId;
    if (!effectiveSid && existingPerm?.sessionId) effectiveSid = existingPerm.sessionId;
  } else if (event === "session_created" && sessionId) {
    if (turn) {
      turn.sessionId = sessionId;
      if (turn.tabId && !isInlineTurn) {
        updateTabPanelState(turn.tabId, { sessionId });
      }
      const now = Date.now();
      const record = {
        sessionId,
        title: turn.initialTitle || "New Browser Chat",
        createdAt: now,
        updatedAt: now,
        interactionMode: turn.interactionMode || "agent",
        permissionMode: turn.permissionMode || "auto",
        modelId: turn.modelId || "",
        cwd: turn.cwd || "",
        originUrl: turn.originUrl || "",
        originTitle: turn.originTitle || "",
        scheduledTaskName: turn.scheduledTaskName || null,
        sessionBrief: typeof turn.sessionBrief === "string" ? turn.sessionBrief : "",
        isInlineOnly: Boolean(isInlineTurn),
        messages: [
          {
            role: "user",
            text: turn.userText,
            attachments: turn.attachments || [],
            ts: now,
          },
          turn.assistantMsg,
        ],
      };
      chromeSessions.set(sessionId, record);
      schedulePersistChromeSessions(sessionId);
    }
    if (isInlineTurn) return;
  } else if (event === "session_update" && sessionId && update) {
    const rec = chromeSessions.get(sessionId);
    if (rec) {
      rec.updatedAt = Date.now();
      if (update.sessionUpdate === "session_info_update" && update.title) {
        rec.title = update.title;
        schedulePersistChromeSessions(sessionId);
      }
      const targetMsg = turn?.assistantMsg || rec.messages?.[rec.messages.length - 1];
      if (targetMsg && targetMsg.role === "assistant") {
        if (update.sessionUpdate === "agent_message_chunk" && update.content?.text) {
          targetMsg.text = (targetMsg.text || "") + update.content.text;
        } else if (update.sessionUpdate === "agent_thought_chunk" && update.content?.text) {
          targetMsg.thoughts = (targetMsg.thoughts || "") + update.content.text;
        } else if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") {
          if (!Array.isArray(targetMsg.toolCalls)) targetMsg.toolCalls = [];
          const existing = targetMsg.toolCalls.find((tc) => tc.toolCallId === update.toolCallId);
          if (existing) {
            if (update.status) existing.status = update.status;
            if (update.title) existing.title = update.title;
          } else {
            const toolTitle = update.title || update.name || "Tool";
            targetMsg.toolCalls.push({
              toolCallId: update.toolCallId,
              name: update.name || "tool",
              title: toolTitle,
              status: update.status || "in_progress",
              kind: update.kind || "other",
            });
            if (!isInlineTurn) {
              recordBrowserActivity({
                kind: "tool",
                title: toolTitle,
                detail: update.name || "agent tool",
                tabId: turnTabId,
                source: "sidepanel",
              });
            }
          }
        }
        schedulePersistChromeSessions(sessionId);
      }
    }
    if (isInlineTurn) {
      if (update.sessionUpdate === "agent_thought_chunk" && update.content?.text && !turn.inlineHasThoughtOrDelta) {
        turn.inlineHasThoughtOrDelta = true;
        try {
          turn.inlinePort?.postMessage({ type: "thinking", requestId });
        } catch {}
      } else if (update.sessionUpdate === "agent_message_chunk" && update.content?.text) {
        turn.inlineFullText = (turn.inlineFullText || "") + update.content.text;
        turn.inlineHasThoughtOrDelta = true;
        try {
          turn.inlinePort?.postMessage({
            type: "delta",
            requestId,
            text: update.content.text,
          });
        } catch {}
      }
      return;
    }
  }

  if (isInlineTurn) return;

  broadcastToSidePanels(
    {
      type: "sidepanel:agentEvent",
      payload: {
        ...params,
        ...(broadcastTabId ? { tabId: broadcastTabId } : {}),
        ...(effectiveSid ? { sessionId: effectiveSid } : {}),
      },
    },
    { tabId: broadcastTabId, sessionId: effectiveSid },
  );
}

async function checkTabSiteAccessOrPrompt(tabId, confirmedHostsSet) {
  if (!tabId) return null;
  let tab;
  try {
    tab = await chrome.tabs.get(Number(tabId));
  } catch {
    return null;
  }
  const rawUrl = tab.url || tab.pendingUrl || "";
  const host = normalizeHostFromUrl(rawUrl);
  if (!host) return null;
  const policy = getSitePolicyForHost(host);
  if (policy === "block") {
    const err = new Error(
      `Site access is blocked for ${host}. Change Site Access to Allow or Ask every time to let Antigravity read or act on this site.`,
    );
    err.code = -32021;
    throw err;
  }
  if (policy === "ask" && !isHostConfirmedForSession(host, confirmedHostsSet)) {
    return {
      ok: false,
      code: -32020,
      requiresSiteConfirmation: true,
      host,
      url: rawUrl,
      title: tab.title || host,
      error: `Antigravity needs your permission to access ${host}.`,
    };
  }
  return null;
}

const SIDE_PANEL_LIQUID_UI_PROMPT = `Interactive Liquid UI (Side Panel):
The Side Panel natively renders ONE fenced \`\`\`liquid-ui JSON block as an interactive borderless card. When an interactive visual helps the user explore, compare, or step through an answer, emit ONE \`\`\`liquid-ui block alongside concise Markdown prose (2–4 sentences that also read clearly in Desktop Antigravity.app without duplicating the widget).

Choose by task structure:
- Formula, quantitative model, or "how does X affect Y" tradeoff -> \`simulator\` (linked variable chips + sliders + live formula + presets/plot)
- Multi-step walkthrough, tutorial, or procedural troubleshooting -> \`guided_steps\` (1 active step at a time with optional code, collapsible Hint, Check my progress verify button, and Back/Next navigation)
- Architecture, lifecycle, causal flow, or decision tree -> \`diagram\` (interactive clickable node/edge graph)
- Comparing 2+ options or approaches -> \`compare\`
- Numeric trends, series, or distributions -> \`chart\`
- Practice questions or active recall -> \`quiz\` or \`flashcards\`
- Actionable tracking list / KPI snapshot / multi-view bundle -> \`checklist\`, \`metrics\`, or \`tabs\`

Skip \`\`\`liquid-ui for brief 1–2 sentence factual lookups, simple confirmations, or browser-action status updates. Output strictly valid JSON (zero HTML/JS, no comments, no trailing commas):
- guided_steps: {"type":"guided_steps","title":"...","subtitle":"...","steps":[{"title":"...","body":"...","code":"...","codeLang":"...","hint":"...","verifyPrompt":"..."}]}
- simulator: {"type":"simulator","title":"...","formulaDisplay":"y = m * x + b","inputs":[{"id":"m","label":"Slope","description":"Rate of change","min":-5,"max":5,"step":0.5,"value":1,"unit":""}],"outputs":[{"label":"...","formula":"m*x+b","decimals":2}],"presets":[{"label":"Flat","values":{"m":0}}],"plot":{"kind":"line","xVar":"x","xMin":0,"xMax":10,"formula":"m*x+b"}} (ops: + - * / ^ % sqrt abs min max round floor ceil pow log ln log2 exp sin cos tan clamp pi e; optional plot.series:[{name,formula}])
- diagram: {"type":"diagram","title":"...","direction":"tb|lr","nodes":[{"id":"a","label":"...","sublabel":"...","detail":"...","group":0}],"edges":[{"from":"a","to":"b","label":"..."}]}
- chart: {"type":"chart","variant":"bar|line|area|donut","title":"...","labels":[...],"series":[{"name":"...","values":[...]}],"unit":""}
- quiz: {"type":"quiz","title":"...","questions":[{"prompt":"...","options":[...],"correctIndex":0,"explanation":"...","hint":"..."}]}
- flashcards: {"type":"flashcards","title":"...","cards":[{"front":"...","back":"...","hint":"..."}]}
- compare: {"type":"compare","title":"...","items":[{"name":"...","summary":"..."}],"rows":[{"feature":"...","values":[...]}]}
- checklist: {"type":"checklist","title":"...","items":[{"label":"...","detail":"...","checked":false}]}
- metrics: {"type":"metrics","title":"...","items":[{"label":"...","value":"...","delta":"...","trend":"up|down|neutral"}]}
- tabs: {"type":"tabs","title":"...","tabs":[{"label":"...","summary":"...","widget":{...}}]}
Minimal example:
\`\`\`liquid-ui
{"type":"guided_steps","title":"Quick Setup","steps":[
  {"title":"Check status","body":"Verify the current state before making changes.","hint":"Look for an active indicator.","verifyPrompt":"I completed step 1 — check my progress."},
  {"title":"Apply update","body":"Run the action and confirm the result."}
]}
\`\`\``;

/**
 * Assemble the ACP `systemPromptAppend` string for Side Panel or inline turns.
 * Inline floating selection popups render compact plain markdown and omit Liquid UI schema guidance.
 */
function buildSidePanelSystemPromptAppend({ customInstructions = null, isInlineAsk = false } = {}) {
  const userInstructions = String(customInstructions ?? extensionSettings.customInstructions ?? "").trim();
  const parts = [];
  if (!isInlineAsk) {
    parts.push(SIDE_PANEL_LIQUID_UI_PROMPT);
  }
  if (userInstructions) {
    parts.push(userInstructions);
  }
  return parts.join("\n\n") || null;
}

async function runSidePanelPrompt({
  requestId = `req-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  sessionId = null,
  tabId = null,
  userText = "",
  interactionMode = "agent",
  permissionMode = "auto",
  autoApprovePermissions = false,
  modelId = null,
  thoughtLevel = null,
  includeActiveTab = true,
  activeTabId = null,
  includeSelection = true,
  selectionOverride = null,
  mentionedTabIds = [],
  pickedElements = [],
  screenshotBase64 = null,
  attachedFiles = [],
  cwd = null,
  customInstructions = null,
  sessionBrief = null,
  siteAccessConfirmedHosts = [],
  scheduledTaskName = null,
  isInlineAsk = false,
  inlinePort = null,
  inlinePageUrl = "",
  inlinePageTitle = "",
} = {}) {
  await Promise.all([restoreSessionState(), ensureLocalStateLoaded()]);
  const effectiveInteractionMode = interactionMode === "chat" ? "chat" : "agent";
  const ident = await detectBrowserIdentity();
  const browserFamily = ident.browserFamily || "chrome";

  // Verify existing Chrome session if resuming
  if (sessionId && !chromeSessions.has(sessionId)) {
    const err = new Error(
      "Conversations created in the Antigravity Desktop App cannot be opened in Antigravity in Chrome. Start a new chat here to view it in both Chrome and the Desktop App.",
    );
    err.code = -32010;
    throw err;
  }

  let effectiveSessionBrief = "";
  if (!isInlineAsk) {
    if (typeof sessionBrief === "string") {
      effectiveSessionBrief = normalizeSessionBrief(sessionBrief);
    } else if (sessionId && chromeSessions.has(sessionId)) {
      effectiveSessionBrief = normalizeSessionBrief(chromeSessions.get(sessionId)?.sessionBrief || "");
    }
  }

  const assertNoConcurrentSessionTurn = () => {
    if (isInlineAsk || !sessionId) return;
    for (const activeTurn of activeTurnByRequest.values()) {
      if (activeTurn && !activeTurn.isInlineAsk && activeTurn.sessionId === sessionId) {
        const busyErr = new Error(
          "This thread is already running in another tab. Wait for it to finish or stop it first.",
        );
        busyErr.code = -32022;
        throw busyErr;
      }
    }
  };
  assertNoConcurrentSessionTurn();

  const confirmedHostsSet = new Set(
    (Array.isArray(siteAccessConfirmedHosts) ? siteAccessConfirmedHosts : [])
      .map((h) => normalizeSiteHost(h))
      .filter(Boolean),
  );

  let resolvedActiveTabId =
    activeTabId || (Number.isInteger(Number(tabId)) && Number(tabId) > 0 ? Number(tabId) : null);
  if (!isInlineAsk && (includeActiveTab || effectiveInteractionMode === "agent") && !resolvedActiveTabId) {
    try {
      const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (active?.id) resolvedActiveTabId = active.id;
    } catch {}
  }

  if (!isInlineAsk && (includeActiveTab || effectiveInteractionMode === "agent") && resolvedActiveTabId) {
    const gate = await checkTabSiteAccessOrPrompt(resolvedActiveTabId, confirmedHostsSet);
    if (gate) return gate;
  }

  const uniqueMentions = isInlineAsk
    ? []
    : Array.from(new Set((mentionedTabIds || []).map(Number).filter((n) => n > 0 && n !== resolvedActiveTabId)));
  for (const mTabId of uniqueMentions.slice(0, 6)) {
    const gate = await checkTabSiteAccessOrPrompt(mTabId, confirmedHostsSet);
    if (gate) return gate;
  }

  const contextSections = [];
  const attachments = [];
  let originUrl = isInlineAsk ? String(inlinePageUrl || "").slice(0, 2000) : "";
  let originTitle = isInlineAsk ? String(inlinePageTitle || "").slice(0, 300) : "";
  let activeContextHash = null;
  let consumedLiveSelection = false;

  if (isInlineAsk && (originTitle || originUrl)) {
    contextSections.push(
      `### Source Webpage\n- Title: ${sanitizeForContextEnvelope(originTitle || "(Untitled)")}\n- URL: ${sanitizeForContextEnvelope(originUrl || "(empty)")}`,
    );
  }

  const attachmentsSignature = computeContextFingerprint(
    JSON.stringify({
      mentions: uniqueMentions.slice(0, 6),
      picks: (Array.isArray(pickedElements) ? pickedElements : []).slice(0, 8).map((el) => ({
        s: el?.selector || el?.tagName || "",
        u: el?.url || el?.pageUrl || "",
        t: String(el?.text || "").slice(0, 120),
      })),
      shot: screenshotBase64
        ? `${String(screenshotBase64).length}:${String(screenshotBase64).slice(0, 64)}`
        : "",
      files: (Array.isArray(attachedFiles) ? attachedFiles : []).slice(0, 8).map((f) => ({
        n: f?.name || "",
        m: f?.mimeType || "",
        s: Number(f?.size || f?.textContent?.length || f?.base64?.length || 0),
      })),
    }),
  );

  if (!isInlineAsk && includeActiveTab && resolvedActiveTabId) {
    const activeCtx = await extractReadableTabContext(resolvedActiveTabId, { maxChars: 14_000 });
    if (activeCtx) {
      originUrl = activeCtx.url || "";
      originTitle = activeCtx.title || "";
      if (includeSelection === false) {
        activeCtx.selection = "";
      } else if (typeof selectionOverride === "string" && selectionOverride.trim()) {
        activeCtx.selection = selectionOverride.trim().slice(0, 4000);
        consumedLiveSelection = true;
      } else if (activeCtx.selection) {
        consumedLiveSelection = true;
      }
      attachments.push({
        kind: "active-tab",
        tabId: activeCtx.tabId,
        title: activeCtx.title || activeCtx.url || `Tab #${activeCtx.tabId}`,
        url: activeCtx.url || "",
      });
      if (activeCtx.selection) {
        attachments.push({
          kind: "selection",
          label: "Selection",
          preview: activeCtx.selection.slice(0, 140),
        });
      }
      if (activeCtx.readable) {
        activeContextHash = computeContextFingerprint(
          JSON.stringify({
            tabId: activeCtx.tabId,
            url: activeCtx.url || "",
            title: activeCtx.title || "",
            text: String(activeCtx.text || "").replace(/\s+/g, " ").trim(),
            selection: String(activeCtx.selection || "").trim(),
            attachmentsSignature,
          }),
        );
      }
      const prevContextHash = sessionId ? lastSentContextHashBySession.get(sessionId) : null;
      if (sessionId && activeContextHash && prevContextHash === activeContextHash) {
        contextSections.push(formatUnchangedActiveTabSection(activeCtx));
      } else {
        contextSections.push(formatTabContextSection("Active Webpage Tab", activeCtx, browserFamily));
      }
    }
  } else if (includeSelection !== false && typeof selectionOverride === "string" && selectionOverride.trim()) {
    const trimmedSel = selectionOverride.trim().slice(0, 4000);
    consumedLiveSelection = true;
    attachments.push({
      kind: "selection",
      label: "Selection",
      preview: trimmedSel.slice(0, 140),
    });
    contextSections.push(`### Highlighted Webpage Selection\n"""\n${sanitizeForContextEnvelope(trimmedSel)}\n"""`);
  }

  for (const mTabId of uniqueMentions.slice(0, 6)) {
    const mCtx = await extractReadableTabContext(mTabId, { maxChars: 8_000 });
    if (mCtx) {
      attachments.push({
        kind: "mentioned-tab",
        tabId: mCtx.tabId,
        title: mCtx.title || mCtx.url || `Tab #${mCtx.tabId}`,
        url: mCtx.url || "",
      });
      contextSections.push(formatTabContextSection(`@-Mentioned Tab (#${mCtx.tabId})`, mCtx, browserFamily));
    }
  }

  if (Array.isArray(pickedElements) && pickedElements.length > 0) {
    let pickIdx = 1;
    for (const el of pickedElements.slice(0, 8)) {
      if (!el || typeof el !== "object") continue;
      const selector = String(el.selector || el.tagName || "element").slice(0, 140);
      attachments.push({
        kind: "element",
        selector,
        label: String(el.label || selector).slice(0, 96),
        tagName: String(el.tagName || "div").toLowerCase(),
      });
      const section = formatPickedElementSection(el, pickIdx++);
      if (section) contextSections.push(section);
    }
  }

  if (screenshotBase64) {
    attachments.push({ kind: "screenshot", label: "Tab Screenshot" });
  }

  const promptBlocks = [];
  if (screenshotBase64) {
    promptBlocks.push({
      type: "image",
      data: screenshotBase64,
      mimeType: "image/png",
    });
  }

  if (Array.isArray(attachedFiles)) {
    for (const fileItem of attachedFiles.slice(0, 8)) {
      if (!fileItem || typeof fileItem !== "object") continue;
      const fileName = String(fileItem.name || "attachment").slice(0, 180);
      const mimeType = String(fileItem.mimeType || "application/octet-stream");
      const isImage = fileItem.kind === "image" || mimeType.startsWith("image/");
      if (isImage && typeof fileItem.base64 === "string" && fileItem.base64.length > 0) {
        promptBlocks.push({
          type: "image",
          data: fileItem.base64,
          mimeType: mimeType.startsWith("image/") ? mimeType : "image/png",
        });
        attachments.push({
          kind: "image",
          label: fileName,
          mimeType,
        });
      } else if (typeof fileItem.textContent === "string" && fileItem.textContent.length > 0) {
        const clipped = sanitizeForContextEnvelope(fileItem.textContent.slice(0, 32_000));
        const truncatedSuffix = fileItem.textContent.length > 32_000 ? "\n...[truncated]..." : "";
        const safeName = sanitizeForContextEnvelope(fileName);
        contextSections.push(
          `### Attached Local File: ${safeName} (${sanitizeForContextEnvelope(mimeType)})\n<attached_file name="${safeName.replace(/"/g, "'")}">\n${clipped}${truncatedSuffix}\n</attached_file>`,
        );
        attachments.push({
          kind: "file",
          label: fileName,
          mimeType,
          size: Number(fileItem.size || fileItem.textContent.length),
        });
      }
    }
  }

  const liquidUiReminder = !isInlineAsk
    ? `\n[Liquid UI: Use one valid \`\`\`liquid-ui JSON block (guided_steps, simulator, diagram, chart, quiz, flashcards, compare, checklist, metrics, or tabs) alongside brief Markdown prose whenever interactive visuals beat plain text.]`
    : "";
  const modeBanner =
    (effectiveInteractionMode === "agent"
      ? `[Interaction Mode: Agent / Browser Control — Call call_mcp_tool(ServerName: "computer-use", ToolName: "browser_tab_state" | "browser_tab_action" | "browser_open_tab" | "browser_manage", Arguments: { tab_id: "ext-tab-...", ... }) directly to inspect and act on the live ${ident.browserName} browser without reading JSON schema files first.]`
      : `[Interaction Mode: Chat / Read-Only — Answer directly using the live page/tab context below without mutating browser tabs unless asked to switch to Agent Mode.]`) +
    liquidUiReminder;

  const pinnedBriefBlock =
    !isInlineAsk && effectiveSessionBrief
      ? `<session_brief>\nPinned instructions/facts for this thread — honor across all turns:\n${sanitizeForContextEnvelope(effectiveSessionBrief)}\n</session_brief>\n\n`
      : "";

  const contextEnvelope = `<browser_sidepanel_context>\n${pinnedBriefBlock}${modeBanner}${
    contextSections.length > 0 ? `\n\n${contextSections.join("\n\n")}` : ""
  }\n</browser_sidepanel_context>\n\n`;

  const cleanText = String(userText || "").trim();
  const fullPromptText = `${contextEnvelope}${cleanText}`;

  promptBlocks.push({
    type: "text",
    text: fullPromptText,
  });

  const assistantMsg = {
    role: "assistant",
    text: "",
    thoughts: "",
    toolCalls: [],
    ts: Date.now(),
  };

  const initialTitle =
    scheduledTaskName
      ? `🕒 ${scheduledTaskName}`
      : cleanText.replace(/\s+/g, " ").slice(0, 64) || originTitle || "Browser Chat";

  const effectiveCwd = String(cwd ?? extensionSettings.cwd ?? "").trim() || null;
  const effectiveInstructions = buildSidePanelSystemPromptAppend({
    customInstructions,
    isInlineAsk: Boolean(isInlineAsk),
  });

  assertNoConcurrentSessionTurn();

  const now = Date.now();
  if (sessionId && chromeSessions.has(sessionId)) {
    const rec = chromeSessions.get(sessionId);
    rec.updatedAt = now;
    rec.interactionMode = effectiveInteractionMode;
    rec.permissionMode = permissionMode;
    if (modelId) rec.modelId = modelId;
    if (effectiveCwd) rec.cwd = effectiveCwd;
    if (!isInlineAsk && typeof sessionBrief === "string") {
      rec.sessionBrief = effectiveSessionBrief;
    }
    if (!Array.isArray(rec.messages)) rec.messages = [];
    rec.messages.push(
      {
        role: "user",
        text: cleanText,
        attachments,
        ts: now,
      },
      assistantMsg,
    );
    schedulePersistChromeSessions(sessionId);
  }

  const ownerTabId = isInlineAsk
    ? null
    : Number.isInteger(Number(tabId)) && Number(tabId) > 0
      ? Number(tabId)
      : Number.isInteger(Number(resolvedActiveTabId)) && Number(resolvedActiveTabId) > 0
        ? Number(resolvedActiveTabId)
        : null;

  if (!isInlineAsk && consumedLiveSelection) {
    const selTabId = ownerTabId || resolvedActiveTabId;
    if (selTabId) {
      liveSelectionByTabId.delete(selTabId);
    }
  }

  if (ownerTabId) {
    updateTabPanelState(ownerTabId, {
      ...(sessionId ? { sessionId } : {}),
      draftText: "",
      interactionMode: effectiveInteractionMode,
      includeActiveTab,
    });
  }

  activeTurnByRequest.set(requestId, {
    requestId,
    sessionId,
    tabId: ownerTabId,
    isInlineAsk: Boolean(isInlineAsk),
    inlinePort: inlinePort || null,
    inlineFullText: "",
    inlineHasThoughtOrDelta: false,
    userText: cleanText,
    attachments,
    initialTitle,
    interactionMode: effectiveInteractionMode,
    permissionMode,
    modelId: modelId || "",
    cwd: effectiveCwd || "",
    originUrl,
    originTitle,
    scheduledTaskName,
    sessionBrief: effectiveSessionBrief,
    assistantMsg,
  });

  if (!isInlineAsk && sessionId) {
    broadcastToSidePanels(
      {
        type: "sidepanel:turnStarted",
        requestId,
        tabId: ownerTabId,
        sessionId,
        userText: cleanText,
        attachments,
        title: chromeSessions.get(sessionId)?.title || initialTitle,
      },
      { tabId: ownerTabId, sessionId },
    );
  }

  if (!isInlineAsk && effectiveInteractionMode === "agent") {
    recordBrowserActivity({
      kind: "agent",
      title: "Started Agent turn",
      detail: cleanText.slice(0, 96) || originTitle || "Browser task",
      tabId: resolvedActiveTabId || null,
      source: "sidepanel",
    });
  }

  const normPerm = String(permissionMode || extensionSettings.defaultApprovalMode || "auto").toLowerCase();
  const effectiveModeId = normPerm === "ask" || normPerm === "default" ? "default" : "auto";
  const effectiveAutoApprove = isInlineAsk
    ? false
    : normPerm === "full"
      ? true
      : normPerm === "ask" || normPerm === "default"
        ? false
        : Boolean(autoApprovePermissions);

  let turnError = null;
  let finalResult = null;
  try {
    if (!isInlineAsk && sessionId && chromeSessions.get(sessionId)?.needsSidePanelPromptReload) {
      try {
        await callNativeAgentRpc(
          "agent.loadSession",
          {
            sessionId,
            cwd: effectiveCwd,
            systemPromptAppend: effectiveInstructions,
          },
          18_000,
        );
        const promotedRec = chromeSessions.get(sessionId);
        if (promotedRec) {
          delete promotedRec.needsSidePanelPromptReload;
          markChromeSessionDirty(sessionId);
        }
      } catch {}
    }
    const res = await callNativeAgentRpc("agent.prompt", {
      requestId,
      sessionId,
      promptBlocks,
      modeId: effectiveModeId,
      permissionMode: normPerm,
      modelId: modelId || null,
      thoughtLevel: thoughtLevel || null,
      autoApprovePermissions: effectiveAutoApprove,
      cwd: effectiveCwd,
      systemPromptAppend: effectiveInstructions,
    });
    const finalSessionId = res?.sessionId || sessionId;
    if (!isInlineAsk && finalSessionId && activeContextHash) {
      setContextHashForSession(finalSessionId, activeContextHash);
    }
    if (finalSessionId && chromeSessions.has(finalSessionId)) {
      const rec = chromeSessions.get(finalSessionId);
      if (res?.title) rec.title = res.title;
      rec.updatedAt = Date.now();
      markChromeSessionDirty(finalSessionId);
      await flushChromeSessionsNow();
    }
    const finalIsInlineOnly = Boolean(isInlineAsk && finalSessionId && chromeSessions.get(finalSessionId)?.isInlineOnly);
    if (!finalIsInlineOnly) {
      broadcastToSidePanels({
        type: "sidepanel:sessionsUpdated",
        sessions: getChromeSessionsSummaryList(),
      });
    }
    const activeTurnSnap = activeTurnByRequest.get(requestId);
    finalResult = {
      ok: true,
      requestId,
      sessionId: finalSessionId,
      title: res?.title || chromeSessions.get(finalSessionId)?.title || initialTitle,
      stopReason: res?.stopReason || "end_turn",
      usage: res?.usage || null,
      backgroundPermissionDenied: activeTurnSnap?.backgroundPermissionDenied || null,
      ...(isInlineAsk ? { inlineFullText: activeTurnSnap?.inlineFullText || activeTurnSnap?.assistantMsg?.text || "" } : {}),
    };
    return finalResult;
  } catch (err) {
    turnError = err?.message || String(err);
    throw err;
  } finally {
    const activeTurn = activeTurnByRequest.get(requestId);
    const endedSid = finalResult?.sessionId || activeTurn?.sessionId || sessionId || null;
    const endedTabId = activeTurn?.tabId || ownerTabId || null;
    if (!isInlineAsk && endedTabId && endedSid && chromeSessions.has(endedSid)) {
      updateTabPanelState(endedTabId, { sessionId: endedSid });
    }
    for (const [permId, perm] of Array.from(pendingPermissionRequests.entries())) {
      if (perm.requestId === requestId || (endedSid && perm.sessionId === endedSid)) {
        pendingPermissionRequests.delete(permId);
      }
    }
    activeTurnByRequest.delete(requestId);
    if (!isInlineAsk && (!endedSid || chromeSessions.has(endedSid))) {
      broadcastToSidePanels(
        {
          type: "sidepanel:turnEnded",
          ok: !turnError,
          requestId,
          tabId: endedTabId,
          sessionId: endedSid,
          title: finalResult?.title || null,
          stopReason: finalResult?.stopReason || (turnError ? "error" : "end_turn"),
          error: turnError,
        },
        { tabId: endedTabId, sessionId: endedSid },
      );
    }
  }
}

// Codex in Chrome parity: "Record a browser demonstration" -> reusable /shortcut skill
async function injectRecorderIntoTab(tabId) {
  const tid = Number(tabId);
  if (!Number.isInteger(tid) || tid <= 0 || !chrome.scripting?.executeScript) return false;
  let tab;
  try {
    tab = await chrome.tabs.get(tid);
  } catch {
    return false;
  }
  const url = tab.url || tab.pendingUrl || "";
  if (!isSafeInjectableUrl(url) || getSitePolicyForUrl(url) === "block") return false;
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tid },
      func: () => {
        if (typeof window.__agDemoRecorderCleanup === "function") {
          window.__agDemoRecorderCleanup();
        }
        document.getElementById("__ag-demo-recorder-shimmer")?.remove();
        if (typeof document.querySelectorAll === "function") {
          for (const oldNode of document.querySelectorAll('[id^="__ag-demo-recorder-"]')) {
            oldNode.remove();
          }
        }
        const describeEl = (el) => {
          if (!el || !el.tagName) return { selector: "page", label: "page" };
          const tag = el.tagName.toLowerCase();
          const aria = (el.getAttribute?.("aria-label") || "").trim();
          const placeholder = (el.getAttribute?.("placeholder") || "").trim();
          const name = (el.getAttribute?.("name") || "").trim();
          const id = (el.id || "").trim();
          const role = (el.getAttribute?.("role") || "").trim();
          const text = ((el.innerText || el.value || "").replace(/\s+/g, " ").trim() || "").slice(0, 60);
          const label = aria || text || placeholder || name || (id ? `#${id}` : tag);
          let selector = tag;
          if (id) selector = `${tag}#${id}`;
          else if (aria) selector = `${tag}[aria-label="${aria.replace(/"/g, "'").slice(0, 48)}"]`;
          else if (name) selector = `${tag}[name="${name.replace(/"/g, "'").slice(0, 48)}"]`;
          else if (role) selector = `${tag}[role="${role}"]`;
          return { selector, label: label.slice(0, 72) };
        };
        const isSensitiveInput = (el) => {
          if (!el) return false;
          const type = String(el.type || "").toLowerCase();
          const ac = String(el.autocomplete || "").toLowerCase();
          const nm = String(el.name || el.id || "").toLowerCase();
          if (type === "password") return true;
          if (/password|passwd|secret|token|cvv|cvc|cc-number|cc-csc/.test(`${ac} ${nm}`)) return true;
          return false;
        };

        const shimmerHost = document.createElement("div");
        shimmerHost.id = "__ag-demo-recorder-shimmer";
        shimmerHost.setAttribute("data-ag-cua-ignore", "true");
        shimmerHost.setAttribute("aria-hidden", "true");
        shimmerHost.style.cssText =
          "position:fixed;inset:0;width:100vw;height:100vh;z-index:2147483647;pointer-events:none !important;user-select:none !important;overflow:hidden;margin:0;padding:0;border:0;background:transparent;";
        const shadow = shimmerHost.attachShadow({ mode: "open" });

        const styleEl = document.createElement("style");
        styleEl.textContent = `
          :host { pointer-events: none !important; user-select: none !important; }
          * { pointer-events: none !important; user-select: none !important; box-sizing: border-box; }
          @keyframes agRecorderEdgeShimmer {
            0% { transform: translate(-50%, -50%) rotate(0deg); }
            100% { transform: translate(-50%, -50%) rotate(360deg); }
          }
          .ag-recorder-aura {
            position: fixed;
            inset: 0;
            box-shadow: inset 0 0 18px rgba(249, 115, 22, 0.16);
          }
          .ag-recorder-edge {
            position: fixed;
            inset: 0;
            padding: 2.5px;
            overflow: hidden;
            -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
            -webkit-mask-composite: xor;
            mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
            mask-composite: exclude;
          }
          .ag-recorder-sweep {
            position: absolute;
            top: 50%;
            left: 50%;
            width: 200vmax;
            height: 200vmax;
            background: conic-gradient(
              from 0deg,
              rgba(244, 63, 94, 0.80) 0deg,
              rgba(251, 146, 60, 0.92) 75deg,
              rgba(253, 224, 71, 0.88) 140deg,
              rgba(249, 115, 22, 0.86) 220deg,
              rgba(251, 113, 133, 0.74) 300deg,
              rgba(244, 63, 94, 0.80) 360deg
            );
            transform: translate(-50%, -50%) rotate(0deg);
            animation: agRecorderEdgeShimmer 4.8s linear infinite;
            will-change: transform;
          }
          @media (prefers-reduced-motion: reduce) {
            .ag-recorder-sweep {
              animation: none !important;
              background: linear-gradient(135deg, rgba(244, 63, 94, 0.72), rgba(251, 146, 60, 0.78), rgba(245, 158, 11, 0.72));
            }
          }
        `;

        const auraEl = document.createElement("div");
        auraEl.className = "ag-recorder-aura";
        const edgeEl = document.createElement("div");
        edgeEl.className = "ag-recorder-edge";
        const sweepEl = document.createElement("div");
        sweepEl.className = "ag-recorder-sweep";
        edgeEl.appendChild(sweepEl);
        shadow.appendChild(styleEl);
        shadow.appendChild(auraEl);
        shadow.appendChild(edgeEl);
        document.documentElement.appendChild(shimmerHost);

        const resolveEventTarget = (ev) => {
          const raw = (typeof ev.composedPath === "function" && ev.composedPath()[0]) || ev.target;
          return raw && raw.nodeType === 1 ? raw : ev.target;
        };
        const onClick = (ev) => {
          const baseTarget = resolveEventTarget(ev);
          if (baseTarget === shimmerHost) return;
          const target =
            baseTarget?.closest?.("button, a, input, select, textarea, [role='button'], [role='tab'], [role='menuitem'], label") ||
            baseTarget;
          const info = describeEl(target);
          try {
            chrome.runtime.sendMessage({
              type: "recorder:step",
              step: {
                kind: "click",
                selector: info.selector,
                label: info.label,
                url: location.href,
                title: document.title,
              },
            });
          } catch {}
        };
        const onChange = (ev) => {
          const target = resolveEventTarget(ev);
          if (!target || !/^(INPUT|TEXTAREA|SELECT)$/i.test(target.tagName || "")) return;
          const info = describeEl(target);
          const redacted = isSensitiveInput(target);
          const rawVal = target.type === "checkbox" || target.type === "radio" ? String(Boolean(target.checked)) : String(target.value || "");
          try {
            chrome.runtime.sendMessage({
              type: "recorder:step",
              step: {
                kind: "input",
                inputType: String(target.type || "text").toLowerCase(),
                selector: info.selector,
                label: info.label,
                value: redacted ? "[REDACTED]" : rawVal.slice(0, 160),
                redacted,
                url: location.href,
                title: document.title,
              },
            });
          } catch {}
        };
        const onKeyDown = (ev) => {
          if (ev.key !== "Enter") return;
          const info = describeEl(ev.target);
          try {
            chrome.runtime.sendMessage({
              type: "recorder:step",
              step: {
                kind: "keypress",
                key: "Enter",
                selector: info.selector,
                label: info.label,
                url: location.href,
                title: document.title,
              },
            });
          } catch {}
        };

        document.addEventListener("click", onClick, true);
        document.addEventListener("change", onChange, true);
        document.addEventListener("keydown", onKeyDown, true);
        window.__agDemoRecorderCleanup = () => {
          document.removeEventListener("click", onClick, true);
          document.removeEventListener("change", onChange, true);
          document.removeEventListener("keydown", onKeyDown, true);
          shimmerHost.remove();
          document.getElementById("__ag-demo-recorder-shimmer")?.remove();
          if (typeof document.querySelectorAll === "function") {
            for (const oldNode of document.querySelectorAll('[id^="__ag-demo-recorder-"]')) {
              oldNode.remove();
            }
          }
          delete window.__agDemoRecorderCleanup;
        };
      },
    });
    return true;
  } catch {
    return false;
  }
}

async function removeRecorderFromTab(tabId) {
  const tid = Number(tabId);
  if (!Number.isInteger(tid) || tid <= 0 || !chrome.scripting?.executeScript) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tid },
      func: () => {
        if (typeof window.__agDemoRecorderCleanup === "function") {
          window.__agDemoRecorderCleanup();
        }
        document.getElementById("__ag-demo-recorder-shimmer")?.remove();
        if (typeof document.querySelectorAll === "function") {
          for (const oldNode of document.querySelectorAll('[id^="__ag-demo-recorder-"]')) {
            oldNode.remove();
          }
        }
      },
    });
  } catch {}
}

// Codex in Chrome parity: Interactive Webpage Element Picker (Trusted-Types-safe, zero debugger banner)
async function injectElementPickerIntoTab(tabId) {
  const tid = Number(tabId);
  if (!Number.isInteger(tid) || tid <= 0 || !chrome.scripting?.executeScript) return false;
  let tab;
  try {
    tab = await chrome.tabs.get(tid);
  } catch {
    return false;
  }
  const url = tab.url || tab.pendingUrl || "";
  if (!isSafeInjectableUrl(url) || getSitePolicyForUrl(url) === "block") return false;

  try {
    await chrome.scripting.executeScript({
      target: { tabId: tid },
      func: () => {
        if (typeof window.__agElementPickerCleanup === "function") {
          window.__agElementPickerCleanup();
        }
        document.getElementById("__ag-element-picker-root")?.remove();

        const cssIdent = (s) => String(s || "").replace(/[^a-zA-Z0-9_-]/g, "");
        const buildSelector = (el) => {
          if (!el || !el.tagName) return "body";
          const parts = [];
          let cur = el;
          let depth = 0;
          while (cur && cur.nodeType === 1 && depth < 3) {
            const tag = cur.tagName.toLowerCase();
            if (tag === "html" || tag === "body") break;
            if (cur.id) {
              const safeId = cssIdent(cur.id);
              parts.unshift(safeId ? `${tag}#${safeId}` : tag);
              break;
            }
            const testId = cur.getAttribute?.("data-testid") || cur.getAttribute?.("data-test");
            if (testId) {
              parts.unshift(`${tag}[data-testid="${String(testId).replace(/"/g, "'").slice(0, 48)}"]`);
              break;
            }
            const aria = (cur.getAttribute?.("aria-label") || "").trim();
            if (aria && depth === 0) {
              parts.unshift(`${tag}[aria-label="${aria.replace(/"/g, "'").slice(0, 40)}"]`);
              break;
            }
            const cls = Array.from(cur.classList || [])
              .map(cssIdent)
              .filter((c) => c && c.length < 36)
              .slice(0, 2);
            parts.unshift(cls.length > 0 ? `${tag}.${cls.join(".")}` : tag);
            cur = cur.parentElement;
            depth++;
          }
          return parts.join(" > ") || el.tagName.toLowerCase();
        };

        const isSensitive = (el) => {
          if (!el) return false;
          const type = String(el.type || "").toLowerCase();
          const ac = String(el.autocomplete || "").toLowerCase();
          const nm = String(el.name || el.id || "").toLowerCase();
          if (type === "password") return true;
          return /password|passwd|secret|token|cvv|cvc|cc-number|cc-csc/.test(`${ac} ${nm}`);
        };

        const root = document.createElement("div");
        root.id = "__ag-element-picker-root";
        root.setAttribute("data-ag-cua-ignore", "true");
        root.setAttribute("aria-hidden", "true");
        root.style.cssText =
          "position:fixed;inset:0;width:100vw;height:100vh;z-index:2147483646;pointer-events:none !important;user-select:none !important;overflow:hidden;margin:0;padding:0;border:0;background:transparent;";
        const shadow = root.attachShadow({ mode: "open" });

        const styleEl = document.createElement("style");
        styleEl.textContent = `
          :host { pointer-events: none !important; user-select: none !important; }
          * { pointer-events: none !important; user-select: none !important; box-sizing: border-box; }
          @keyframes agPickerEdgeShimmer {
            0% { transform: translate(-50%, -50%) rotate(0deg); }
            100% { transform: translate(-50%, -50%) rotate(360deg); }
          }
          .ag-picker-aura {
            position: fixed;
            inset: 0;
            box-shadow: inset 0 0 18px rgba(66, 133, 244, 0.15);
          }
          .ag-picker-edge {
            position: fixed;
            inset: 0;
            padding: 2.5px;
            overflow: hidden;
            -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
            -webkit-mask-composite: xor;
            mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
            mask-composite: exclude;
          }
          .ag-picker-sweep {
            position: absolute;
            top: 50%;
            left: 50%;
            width: 200vmax;
            height: 200vmax;
            background: conic-gradient(
              from 0deg,
              rgba(66, 133, 244, 0.86) 0deg,
              rgba(129, 140, 248, 0.92) 90deg,
              rgba(165, 180, 252, 0.90) 155deg,
              rgba(96, 165, 250, 0.88) 235deg,
              rgba(79, 70, 229, 0.80) 310deg,
              rgba(66, 133, 244, 0.86) 360deg
            );
            transform: translate(-50%, -50%) rotate(0deg);
            animation: agPickerEdgeShimmer 4.8s linear infinite;
            will-change: transform;
          }
          .ag-picker-box {
            position: fixed;
            display: none;
            border: 2px solid #4285F4;
            background: rgba(66, 133, 244, 0.12);
            box-shadow: 0 0 0 1px rgba(129, 140, 248, 0.28), 0 0 12px rgba(66, 133, 244, 0.22);
            border-radius: 6px;
            transition: left 45ms ease-out, top 45ms ease-out, width 45ms ease-out, height 45ms ease-out;
            pointer-events: none !important;
          }
          @media (prefers-reduced-motion: reduce) {
            .ag-picker-sweep {
              animation: none !important;
              background: linear-gradient(135deg, rgba(66, 133, 244, 0.75), rgba(129, 140, 248, 0.80), rgba(79, 70, 229, 0.74));
            }
          }
        `;

        const auraEl = document.createElement("div");
        auraEl.className = "ag-picker-aura";
        const edgeEl = document.createElement("div");
        edgeEl.className = "ag-picker-edge";
        const sweepEl = document.createElement("div");
        sweepEl.className = "ag-picker-sweep";
        edgeEl.appendChild(sweepEl);

        const box = document.createElement("div");
        box.className = "ag-picker-box";
        box.style.cssText =
          "position:fixed;display:none;border:2px solid #4285F4;background:rgba(66,133,244,0.12);border-radius:6px;box-sizing:border-box;transition:left 45ms ease-out,top 45ms ease-out,width 45ms ease-out,height 45ms ease-out;pointer-events:none !important;";

        shadow.appendChild(styleEl);
        shadow.appendChild(auraEl);
        shadow.appendChild(edgeEl);
        shadow.appendChild(box);
        document.documentElement.appendChild(root);

        const prevCursor = document.documentElement.style.cursor;
        document.documentElement.style.cursor = "crosshair";

        let hoveredEl = null;

        const onMouseMove = (ev) => {
          const rawTarget = (typeof ev.composedPath === "function" && ev.composedPath()[0]) || ev.target;
          const target = rawTarget && rawTarget.nodeType === 1 ? rawTarget : ev.target;
          if (
            !target ||
            target.nodeType !== 1 ||
            target === root ||
            root.contains?.(target) ||
            target.getRootNode?.() === shadow
          ) {
            return;
          }
          hoveredEl = target;
          const r = target.getBoundingClientRect();
          box.style.display = "block";
          box.style.left = `${Math.round(r.left)}px`;
          box.style.top = `${Math.round(r.top)}px`;
          box.style.width = `${Math.max(2, Math.round(r.width))}px`;
          box.style.height = `${Math.max(2, Math.round(r.height))}px`;
        };

        const cleanup = () => {
          document.removeEventListener("mousemove", onMouseMove, true);
          document.removeEventListener("click", onClick, true);
          document.removeEventListener("mousedown", swallowPointer, true);
          document.removeEventListener("mouseup", swallowPointer, true);
          document.removeEventListener("keydown", onKeyDown, true);
          document.documentElement.style.cursor = prevCursor;
          root.remove();
          document.getElementById("__ag-element-picker-root")?.remove();
          delete window.__agElementPickerCleanup;
        };

        const swallowPointer = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
        };

        const onClick = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          ev.stopImmediatePropagation?.();
          const rawTarget = (typeof ev.composedPath === "function" && ev.composedPath()[0]) || ev.target;
          const el = hoveredEl || (rawTarget && rawTarget.nodeType === 1 ? rawTarget : ev.target);
          if (!el || el.nodeType !== 1) {
            cleanup();
            return;
          }
          const r = el.getBoundingClientRect();
          const selector = buildSelector(el);
          const aria = (el.getAttribute?.("aria-label") || "").trim();
          const placeholder = (el.getAttribute?.("placeholder") || "").trim();
          const alt = (el.getAttribute?.("alt") || "").trim();
          const sensitive = isSensitive(el);
          const rawText = sensitive
            ? "[REDACTED]"
            : ((el.innerText || el.value || "").replace(/\s+/g, " ").trim() || "").slice(0, 320);
          const label = (aria || alt || placeholder || rawText || selector).slice(0, 96);
          let htmlSnippet = "";
          try {
            const clone = el.cloneNode(true);
            if (clone.querySelectorAll) {
              for (const inp of clone.querySelectorAll("input[type='password'], input[name*='secret'], input[name*='token']")) {
                inp.setAttribute("value", "[REDACTED]");
              }
            }
            if (sensitive && clone.setAttribute) {
              clone.setAttribute("value", "[REDACTED]");
            }
            htmlSnippet = String(clone.outerHTML || "").replace(/\s+/g, " ").trim().slice(0, 700);
          } catch {}

          let styles = {};
          try {
            const cs = window.getComputedStyle(el);
            styles = {
              display: cs.display || "",
              position: cs.position || "",
              color: cs.color || "",
              backgroundColor: cs.backgroundColor || "",
              fontSize: cs.fontSize || "",
              borderRadius: cs.borderRadius || "",
            };
          } catch {}

          const payload = {
            tagName: el.tagName.toLowerCase(),
            selector,
            label,
            role: (el.getAttribute?.("role") || "").trim(),
            id: el.id || "",
            classes: Array.from(el.classList || []).slice(0, 8),
            rect: {
              x: Math.round(r.left),
              y: Math.round(r.top),
              width: Math.round(r.width),
              height: Math.round(r.height),
            },
            text: rawText,
            htmlSnippet,
            styles,
            url: location.href,
            title: document.title,
          };

          cleanup();
          try {
            chrome.runtime.sendMessage({
              type: "picker:elementSelected",
              element: payload,
            });
          } catch {}
        };

        const onKeyDown = (ev) => {
          if (ev.key === "Escape") {
            ev.preventDefault();
            ev.stopPropagation();
            cleanup();
            try {
              chrome.runtime.sendMessage({ type: "picker:canceled" });
            } catch {}
          }
        };

        document.addEventListener("mousemove", onMouseMove, true);
        document.addEventListener("mousedown", swallowPointer, true);
        document.addEventListener("mouseup", swallowPointer, true);
        document.addEventListener("click", onClick, true);
        document.addEventListener("keydown", onKeyDown, true);
        window.__agElementPickerCleanup = cleanup;
      },
    });
    return true;
  } catch {
    return false;
  }
}

async function removeElementPickerFromTab(tabId) {
  const tid = Number(tabId);
  if (!Number.isInteger(tid) || tid <= 0 || !chrome.scripting?.executeScript) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tid },
      func: () => {
        if (typeof window.__agElementPickerCleanup === "function") {
          window.__agElementPickerCleanup();
        } else {
          document.getElementById("__ag-element-picker-root")?.remove();
        }
      },
    });
  } catch {}
}

async function startElementPicker({ tabId = null } = {}) {
  await ensureLocalStateLoaded();
  let resolvedTabId = tabId ? Number(tabId) : null;
  if (!resolvedTabId) {
    try {
      const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (active?.id) resolvedTabId = active.id;
    } catch {}
  }
  if (!resolvedTabId) {
    throw new Error("Open an http/https webpage tab to pick an element.");
  }
  const tab = await chrome.tabs.get(resolvedTabId);
  const url = tab.url || tab.pendingUrl || "";
  const host = normalizeHostFromUrl(url);
  if (host && getSitePolicyForHost(host) === "block") {
    const err = new Error(`Site access is blocked for ${host}. Allow site access before picking elements.`);
    err.code = -32021;
    throw err;
  }
  if (!isSafeInjectableUrl(url)) {
    throw new Error("Element picker is only available on standard http/https webpages.");
  }
  const prevPickerTabId = pickerState.active ? pickerState.tabId : null;
  if (prevPickerTabId) {
    await removeElementPickerFromTab(prevPickerTabId).catch(() => {});
  }
  const injected = await injectElementPickerIntoTab(resolvedTabId);
  if (!injected) {
    throw new Error("Could not activate the element picker on this tab.");
  }
  if (prevPickerTabId && Number(prevPickerTabId) !== resolvedTabId) {
    broadcastToSidePanels(
      {
        type: "sidepanel:pickerState",
        picker: { active: false, tabId: null, startedAt: 0 },
        tabId: prevPickerTabId,
      },
      { tabId: prevPickerTabId },
    );
  }
  pickerState = {
    active: true,
    tabId: resolvedTabId,
    startedAt: Date.now(),
  };
  const snapshot = getPickerSnapshot();
  broadcastToSidePanels(
    {
      type: "sidepanel:pickerState",
      picker: snapshot,
      tabId: resolvedTabId,
    },
    { tabId: resolvedTabId },
  );
  return { ok: true, picker: snapshot };
}

async function cancelElementPicker() {
  const prevTabId = pickerState.tabId;
  if (pickerState.active && prevTabId) {
    await removeElementPickerFromTab(prevTabId).catch(() => {});
  }
  pickerState = {
    active: false,
    tabId: null,
    startedAt: 0,
  };
  const snapshot = getPickerSnapshot();
  broadcastToSidePanels(
    {
      type: "sidepanel:pickerState",
      picker: snapshot,
      tabId: prevTabId,
    },
    { tabId: prevTabId },
  );
  return { ok: true, picker: snapshot };
}

async function startDemonstrationRecording({ tabId = null } = {}) {
  await ensureLocalStateLoaded();
  let resolvedTabId = tabId ? Number(tabId) : null;
  if (!resolvedTabId) {
    try {
      const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (active?.id) resolvedTabId = active.id;
    } catch {}
  }
  if (!resolvedTabId) {
    throw new Error("Open an http/https browser tab to record a workflow demonstration.");
  }
  const tab = await chrome.tabs.get(resolvedTabId);
  const url = tab.url || tab.pendingUrl || "";
  const host = normalizeHostFromUrl(url);
  if (host && getSitePolicyForHost(host) === "block") {
    const err = new Error(`Site access is blocked for ${host}. Allow site access before recording.`);
    err.code = -32021;
    throw err;
  }
  if (recordingState.active && recordingState.tabId) {
    await removeRecorderFromTab(recordingState.tabId).catch(() => {});
  }
  recordingState = {
    active: true,
    tabId: resolvedTabId,
    startedAt: Date.now(),
    originUrl: url,
    originTitle: tab.title || host || "Webpage",
    steps: [
      {
        index: 1,
        kind: "navigate",
        label: `Open ${tab.title || host || url}`,
        url,
        ts: Date.now(),
      },
    ],
  };
  await injectRecorderIntoTab(resolvedTabId);
  recordBrowserActivity({
    kind: "record",
    title: "Started workflow recording",
    detail: tab.title || url,
    tabId: resolvedTabId,
    source: "sidepanel",
  });
  const snapshot = getRecordingSnapshot();
  broadcastToSidePanels({ type: "sidepanel:recordingUpdated", recording: snapshot });
  return { ok: true, recording: snapshot };
}

function appendRecordedStep(rawStep = {}, senderTabId = null) {
  if (!recordingState.active) {
    return { ok: false, active: false, recording: getRecordingSnapshot() };
  }
  if (senderTabId && recordingState.tabId && Number(senderTabId) !== Number(recordingState.tabId)) {
    return { ok: false, ignored: true, recording: getRecordingSnapshot() };
  }
  if (rawStep.url && getSitePolicyForUrl(String(rawStep.url)) === "block") {
    return { ok: false, blocked: true, recording: getRecordingSnapshot() };
  }
  if (recordingState.steps.length >= MAX_RECORDED_ACTIONS) {
    const cappedSnapshot = { ...getRecordingSnapshot(), capped: true };
    broadcastToSidePanels({ type: "sidepanel:recordingUpdated", recording: cappedSnapshot });
    return { ok: false, capped: true, recording: cappedSnapshot };
  }
  const isSensitive =
    Boolean(rawStep.redacted) ||
    String(rawStep.inputType || "").toLowerCase() === "password" ||
    /password|secret|cvv|cc-number/i.test(String(rawStep.selector || ""));
  const kind = String(rawStep.kind || "click");
  const label = String(rawStep.label || rawStep.selector || kind).trim().slice(0, 100);
  const selector = String(rawStep.selector || "").trim().slice(0, 120);
  const value =
    rawStep.value !== undefined
      ? isSensitive
        ? "[REDACTED]"
        : String(rawStep.value).slice(0, 160)
      : undefined;

  const step = {
    index: recordingState.steps.length + 1,
    kind,
    label,
    selector,
    ...(value !== undefined ? { value } : {}),
    ...(rawStep.key ? { key: String(rawStep.key) } : {}),
    redacted: isSensitive,
    url: String(rawStep.url || recordingState.originUrl || ""),
    ts: Date.now(),
  };
  recordingState.steps.push(step);
  const snapshot = getRecordingSnapshot();
  broadcastToSidePanels({ type: "sidepanel:recordingUpdated", recording: snapshot });
  return { ok: true, step, recording: snapshot };
}

function buildShortcutDraftFromRecording(steps = [], originTitle = "", originUrl = "") {
  const host = normalizeHostFromUrl(originUrl) || "site";
  const slugHost = host.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 20) || "workflow";
  const stepLines = steps.map((s, idx) => {
    if (s.kind === "navigate") {
      return `${idx + 1}. Navigate to ${s.url || originUrl}`;
    }
    if (s.kind === "input") {
      const valText = s.redacted ? "<ask user or use existing session credentials — password redacted>" : JSON.stringify(s.value ?? "");
      return `${idx + 1}. Fill "${s.label}" (${s.selector || "input"}) with ${valText}`;
    }
    if (s.kind === "keypress") {
      return `${idx + 1}. Press ${s.key || "Enter"} on "${s.label}" (${s.selector || "focused field"})`;
    }
    return `${idx + 1}. Click "${s.label}" (${s.selector || "element"})`;
  });
  const prompt = [
    `Reproduce this recorded browser workflow on ${originTitle || host} (${originUrl || "active tab"}) using computer-use browser tools:`,
    ...stepLines,
    `Verify each step visually or via accessibility snapshot before proceeding, and pause for human handoff if a login/2FA or CAPTCHA wall appears.`,
  ].join("\n");
  return {
    command: `${slugHost}-flow`,
    title: `${originTitle ? originTitle.slice(0, 38) : host} workflow`,
    description: `Recorded ${steps.length}-step browser workflow on ${host}`,
    interactionMode: "agent",
    prompt,
  };
}

async function stopDemonstrationRecording({ cancel = false } = {}) {
  const prevTabId = recordingState.tabId;
  const steps = recordingState.steps.slice();
  const originTitle = recordingState.originTitle;
  const originUrl = recordingState.originUrl;
  recordingState.active = false;
  if (prevTabId) {
    await removeRecorderFromTab(prevTabId).catch(() => {});
  }
  const snapshot = getRecordingSnapshot();
  broadcastToSidePanels({ type: "sidepanel:recordingUpdated", recording: snapshot });
  if (cancel) {
    recordBrowserActivity({
      kind: "record",
      title: "Canceled workflow recording",
      detail: `${steps.length} steps discarded`,
      tabId: prevTabId,
      source: "sidepanel",
    });
    return { ok: true, canceled: true, recording: snapshot };
  }
  const shortcutDraft = buildShortcutDraftFromRecording(steps, originTitle, originUrl);
  recordBrowserActivity({
    kind: "record",
    title: "Completed workflow recording",
    detail: `${steps.length} steps captured`,
    tabId: prevTabId,
    source: "sidepanel",
  });
  return {
    ok: true,
    canceled: false,
    stepCount: steps.length,
    steps,
    shortcutDraft,
    recording: snapshot,
  };
}

// Scheduled Browser Tasks Management (`chrome.alarms` + `chrome.storage.local`)
async function getStoredShortcuts() {
  let custom = [];
  try {
    if (chrome.storage?.local?.get) {
      const data = await chrome.storage.local.get(["agCustomShortcuts"]);
      if (Array.isArray(data?.agCustomShortcuts)) custom = data.agCustomShortcuts;
    }
  } catch {}
  return {
    builtin: BUILTIN_SHORTCUTS,
    custom,
  };
}

async function saveCustomShortcut({ id, command, title, description, prompt, interactionMode = "agent" } = {}) {
  const cleanCmd = String(command || "")
    .trim()
    .replace(/^\/+/, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "-");
  if (!cleanCmd || !prompt) {
    throw new Error("Shortcut requires a command name and prompt text.");
  }
  const { custom } = await getStoredShortcuts();
  const nextId = id || `sc-${Date.now()}`;
  const item = {
    id: nextId,
    command: cleanCmd,
    title: String(title || `/${cleanCmd}`).trim(),
    description: String(description || prompt).trim().slice(0, 140),
    prompt: String(prompt).trim(),
    interactionMode: interactionMode === "chat" ? "chat" : "agent",
    builtin: false,
  };
  const idx = custom.findIndex((c) => c.id === nextId || c.command === cleanCmd);
  if (idx !== -1) custom[idx] = item;
  else custom.unshift(item);
  if (chrome.storage?.local?.set) {
    await chrome.storage.local.set({ agCustomShortcuts: custom });
  }
  return { ok: true, shortcut: item, custom };
}

async function deleteCustomShortcut({ id } = {}) {
  const { custom } = await getStoredShortcuts();
  const filtered = custom.filter((c) => c.id !== id);
  if (chrome.storage?.local?.set) {
    await chrome.storage.local.set({ agCustomShortcuts: filtered });
  }
  return { ok: true, custom: filtered };
}

async function getScheduledTasks() {
  try {
    if (chrome.storage?.local?.get) {
      const data = await chrome.storage.local.get(["agScheduledTasks"]);
      if (Array.isArray(data?.agScheduledTasks)) return data.agScheduledTasks;
    }
  } catch {}
  return [];
}

async function syncScheduleAlarms() {
  const tasks = await getScheduledTasks();
  if (chrome.alarms?.getAll && chrome.alarms?.clear) {
    try {
      const existing = await chrome.alarms.getAll();
      for (const a of existing) {
        if (a.name?.startsWith(SCHEDULE_ALARM_PREFIX)) {
          const tid = a.name.slice(SCHEDULE_ALARM_PREFIX.length);
          const match = tasks.find((t) => t.id === tid && t.enabled);
          if (!match) {
            await chrome.alarms.clear(a.name);
          }
        }
      }
    } catch {}
  }
  for (const t of tasks) {
    const alarmName = `${SCHEDULE_ALARM_PREFIX}${t.id}`;
    if (t.enabled) {
      const mins = Math.max(1, Number(t.intervalMinutes) || 60);
      chrome.alarms.create(alarmName, {
        delayInMinutes: mins,
        periodInMinutes: mins,
      });
    } else if (chrome.alarms?.clear) {
      try {
        await chrome.alarms.clear(alarmName);
      } catch {}
    }
  }
}

async function saveScheduledTask({
  id,
  name,
  prompt,
  targetUrl = "",
  intervalMinutes = 60,
  interactionMode = "agent",
  enabled = true,
} = {}) {
  if (!name || !prompt) {
    throw new Error("Scheduled task requires a name and prompt.");
  }
  const tasks = await getScheduledTasks();
  const taskId = id || `sched-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const existing = tasks.find((t) => t.id === taskId);
  const record = {
    id: taskId,
    name: String(name).trim(),
    prompt: String(prompt).trim(),
    targetUrl: String(targetUrl || "").trim(),
    intervalMinutes: Math.max(1, Number(intervalMinutes) || 60),
    interactionMode: interactionMode === "chat" ? "chat" : "agent",
    enabled: Boolean(enabled),
    lastRunAt: existing?.lastRunAt || null,
    lastSessionId: existing?.lastSessionId || null,
    lastStatus: existing?.lastStatus || null,
  };
  const idx = tasks.findIndex((t) => t.id === taskId);
  if (idx !== -1) tasks[idx] = record;
  else tasks.unshift(record);
  if (chrome.storage?.local?.set) {
    await chrome.storage.local.set({ agScheduledTasks: tasks });
  }
  await syncScheduleAlarms();
  return { ok: true, task: record, tasks };
}

async function deleteScheduledTask({ id } = {}) {
  const tasks = await getScheduledTasks();
  const filtered = tasks.filter((t) => t.id !== id);
  if (chrome.storage?.local?.set) {
    await chrome.storage.local.set({ agScheduledTasks: filtered });
  }
  if (chrome.alarms?.clear) {
    try {
      await chrome.alarms.clear(`${SCHEDULE_ALARM_PREFIX}${id}`);
    } catch {}
  }
  return { ok: true, tasks: filtered };
}

async function executeScheduledTask(taskId) {
  const tasks = await getScheduledTasks();
  const task = tasks.find((t) => t.id === taskId);
  if (!task) throw new Error(`Scheduled task '${taskId}' not found`);

  let targetTabId = null;
  let createdScratchTabId = null;
  if (task.targetUrl && isSafeInjectableUrl(task.targetUrl)) {
    const allTabs = await chrome.tabs.query({});
    const existingTab = allTabs.find((t) => (t.url || "").startsWith(task.targetUrl));
    if (existingTab) {
      targetTabId = existingTab.id;
    } else {
      const created = await rpcHandlers.createTab({
        sessionId: `sched-${task.id}`,
        url: task.targetUrl,
        active: false,
        groupTitle: `🕒 ${task.name.slice(0, 18)}`,
        groupColor: "purple",
      });
      targetTabId = created.tabId;
      createdScratchTabId = created.tabId;
    }
  }

  task.lastRunAt = Date.now();
  task.lastStatus = "running";
  if (chrome.storage?.local?.set) {
    await chrome.storage.local.set({ agScheduledTasks: tasks });
  }
  broadcastToSidePanels({ type: "sidepanel:schedulesUpdated", tasks });

  try {
    const res = await runSidePanelPrompt({
      userText: task.prompt,
      interactionMode: task.interactionMode || "agent",
      permissionMode: task.permissionMode || "auto",
      autoApprovePermissions: false,
      includeActiveTab: Boolean(targetTabId),
      activeTabId: targetTabId,
      scheduledTaskName: task.name,
    });
    if (res?.ok === false) {
      const gateErr = new Error(res.error || "Scheduled task blocked by site access permissions.");
      gateErr.code = res.code;
      throw gateErr;
    }
    task.lastSessionId = res.sessionId || null;
    task.lastStatus = res.backgroundPermissionDenied
      ? `completed (auto-denied ${res.backgroundPermissionDenied} with Side Panel closed)`
      : "completed";
    if (createdScratchTabId && task.interactionMode === "chat") {
      await rpcHandlers.closeTab({ tabId: createdScratchTabId }).catch(() => {});
    }
    if (chrome.storage?.local?.set) {
      await chrome.storage.local.set({ agScheduledTasks: tasks });
    }
    broadcastToSidePanels({ type: "sidepanel:schedulesUpdated", tasks });
    return { ok: true, sessionId: res.sessionId, task };
  } catch (err) {
    task.lastStatus = `error: ${err?.message || String(err)}`;
    if (chrome.storage?.local?.set) {
      await chrome.storage.local.set({ agScheduledTasks: tasks });
    }
    broadcastToSidePanels({ type: "sidepanel:schedulesUpdated", tasks });
    throw err;
  }
}

const rpcHandlers = {
  async ping() {
    const ident = await detectBrowserIdentity();
    return { pong: true, ts: Date.now(), ...ident };
  },

  async getInfo() {
    const ident = await detectBrowserIdentity();
    return {
      extensionId: chrome.runtime.id,
      version: chrome.runtime.getManifest?.()?.version || "3.0.0",
      ...ident,
      attachedTabIds: Array.from(attachedTabs),
      capabilities: [
        "sidePanel",
        "acpChat",
        "scheduledTasks",
        "sitePermissions",
        "activityStream",
        "demonstrationRecorder",
        "cdp",
        "tabGroups",
        "claimTab",
        "finalizeSession",
        "downloads",
        "cookies",
        "history",
        "bookmarks",
        "oopif",
        "expressionCache",
      ],
    };
  },

  async listAllTabs() {
    const tabs = await buildAllTabsSnapshot();
    return { tabs };
  },

  async getTab({ tabId } = {}) {
    const tid = Number(tabId);
    const t = await chrome.tabs.get(tid);
    return {
      tabId: t.id,
      windowId: t.windowId,
      active: Boolean(t.active),
      groupId: t.groupId,
      title: t.title || "",
      url: t.url || t.pendingUrl || "",
      status: t.status || "complete",
      attached: attachedTabs.has(t.id),
    };
  },

  async updateTab({ tabId, url, active, pinned, muted } = {}) {
    const tid = Number(tabId);
    const patch = {};
    if (url !== undefined) {
      const destHost = normalizeHostFromUrl(String(url));
      if (destHost && getSitePolicyForHost(destHost) === "block") {
        const err = new Error(
          `Browser control is blocked on ${destHost} by Antigravity in Chrome site permissions.`,
        );
        err.code = -32021;
        throw err;
      }
      patch.url = String(url);
    }
    if (typeof active === "boolean") patch.active = active;
    if (typeof pinned === "boolean") patch.pinned = pinned;
    if (typeof muted === "boolean") patch.muted = muted;
    const t = await chrome.tabs.update(tid, patch);
    if (url !== undefined) {
      recordBrowserActivity({
        kind: "navigate",
        title: "Navigated tab",
        detail: String(url),
        tabId: t.id,
        source: "mcp",
      });
    }
    return {
      ok: true,
      tabId: t.id,
      windowId: t.windowId,
      title: t.title || "",
      url: t.url || t.pendingUrl || "",
    };
  },

  async closeTab({ tabId } = {}) {
    const tid = Number(tabId);
    await detachDebuggerSafe(tid);
    tabOwnership.delete(tid);
    await chrome.tabs.remove(tid);
    await persistSessionState();
    recordBrowserActivity({
      kind: "close",
      title: `Closed scratch tab #${tid}`,
      detail: "",
      tabId: tid,
      source: "mcp",
    });
    return { ok: true, tabId: tid };
  },

  async claimTab({ sessionId = "default", tabId } = {}) {
    const tid = Number(tabId);
    const tab = await chrome.tabs.get(tid);
    const tabHost = normalizeHostFromUrl(tab.url || tab.pendingUrl || "");
    if (tabHost && getSitePolicyForHost(tabHost) === "block") {
      const err = new Error(
        `Browser control is blocked on ${tabHost} by Antigravity in Chrome site permissions.`,
      );
      err.code = -32021;
      throw err;
    }
    getOrCreateSession(sessionId);
    const existing = tabOwnership.get(tid);
    // Claim in-place: NEVER move a user's personal tab into the agent Tab Group and NEVER close on finalizeSession!
    tabOwnership.set(tid, {
      sessionId: String(sessionId || "default"),
      role: "claimed",
      createdByAgent: existing?.createdByAgent ?? false,
    });
    await persistSessionState();
    recordBrowserActivity({
      kind: "claim",
      title: "Claimed existing tab",
      detail: tab.title || tab.url || `Tab #${tab.id}`,
      tabId: tab.id,
      source: "mcp",
    });
    return {
      ok: true,
      tabId: tab.id,
      windowId: tab.windowId,
      groupId: tab.groupId,
      role: "claimed",
      title: tab.title || "",
      url: tab.url || "",
    };
  },

  async createTab({
    sessionId = "default",
    url = "about:blank",
    windowId,
    active = false,
    groupTitle,
    groupColor,
    ungroup = false,
  } = {}) {
    const destHost = normalizeHostFromUrl(String(url || ""));
    if (destHost && getSitePolicyForHost(destHost) === "block") {
      const err = new Error(
        `Browser control is blocked on ${destHost} by Antigravity in Chrome site permissions.`,
      );
      err.code = -32021;
      throw err;
    }
    const session = getOrCreateSession(sessionId, {
      title: groupTitle,
      color: groupColor,
    });
    const createProps = {
      url: url || "about:blank",
      active: Boolean(active),
    };
    if (typeof windowId === "number" && windowId >= 0) {
      createProps.windowId = windowId;
    }
    const created = await chrome.tabs.create(createProps);
    tabOwnership.set(created.id, {
      sessionId: session.sessionId,
      role: "scratch",
      createdByAgent: true,
    });

    let tabGroup = null;
    if (!ungroup) {
      try {
        tabGroup = await addTabToSessionGroup(created, session, { groupTitle, groupColor });
      } catch {}
    }
    await persistSessionState();
    recordBrowserActivity({
      kind: "tab",
      title: "Opened agent tab",
      detail: createProps.url,
      tabId: created.id,
      source: "mcp",
    });
    buildPopupStatus().then((status) => broadcastToSidePanels({ type: "sidepanel:bridgeStatus", status }));
    return {
      ok: true,
      tabId: created.id,
      windowId: created.windowId,
      active: Boolean(created.active),
      groupId: tabGroup ? tabGroup.id : created.groupId,
      tabGroup,
      title: created.title || "",
      url: created.url || created.pendingUrl || url,
      role: "scratch",
    };
  },

  async nameSession({ sessionId = "default", name, title, color, collapsed } = {}) {
    const desiredTitle = name != null ? String(name) : title != null ? String(title) : undefined;
    const desiredColor = color != null ? normalizeGroupColor(color) : undefined;
    const session = getOrCreateSession(sessionId, {
      title: desiredTitle,
      color: desiredColor,
    });
    const updatedGroups = [];
    for (const [winId, gid] of Array.from(session.groupsByWindow.entries())) {
      try {
        const patch = {};
        if (desiredTitle !== undefined) patch.title = desiredTitle;
        if (desiredColor !== undefined) patch.color = desiredColor;
        if (typeof collapsed === "boolean") patch.collapsed = collapsed;
        const g = await chrome.tabGroups.update(gid, patch);
        updatedGroups.push({
          id: g.id,
          windowId: g.windowId,
          title: g.title || "",
          color: g.color || "cyan",
          collapsed: Boolean(g.collapsed),
        });
      } catch {
        session.groupsByWindow.delete(winId);
      }
    }
    await persistSessionState();
    return {
      ok: true,
      sessionId: session.sessionId,
      title: session.title,
      color: session.color,
      groups: updatedGroups,
    };
  },

  async groupTabs({ tabIds = [], title, color, groupId, windowId, collapsed } = {}) {
    const ids = (Array.isArray(tabIds) ? tabIds : [tabIds]).map(Number).filter((n) => Number.isInteger(n) && n > 0);
    if (ids.length === 0) {
      throw new Error("groupTabs requires at least one numeric tabId");
    }
    const groupOpts = { tabIds: ids };
    if (typeof groupId === "number" && groupId >= 0) {
      groupOpts.groupId = groupId;
    } else if (typeof windowId === "number" && windowId >= 0) {
      groupOpts.createProperties = { windowId };
    }
    const gid = await chrome.tabs.group(groupOpts);
    const patch = {};
    if (title !== undefined) patch.title = String(title);
    if (color !== undefined) patch.color = normalizeGroupColor(color);
    if (typeof collapsed === "boolean") patch.collapsed = collapsed;
    const g = Object.keys(patch).length > 0 ? await chrome.tabGroups.update(gid, patch) : await chrome.tabGroups.get(gid);
    recordBrowserActivity({
      kind: "group",
      title: `Grouped ${ids.length} tab${ids.length === 1 ? "" : "s"}`,
      detail: g.title || "",
      tabId: ids[0] || null,
      source: "mcp",
    });
    return {
      ok: true,
      groupId: gid,
      title: g.title || "",
      color: g.color || "grey",
      collapsed: Boolean(g.collapsed),
      tabGroup: {
        id: g.id,
        windowId: g.windowId,
        title: g.title || "",
        color: g.color || "grey",
        collapsed: Boolean(g.collapsed),
      },
      tabIds: ids,
    };
  },

  async ungroupTabs({ tabIds = [] } = {}) {
    const ids = (Array.isArray(tabIds) ? tabIds : [tabIds]).map(Number).filter((n) => Number.isInteger(n) && n > 0);
    if (ids.length > 0) {
      await chrome.tabs.ungroup(ids);
    }
    return { ok: true, tabIds: ids };
  },

  async listTabGroups({ windowId } = {}) {
    const query = typeof windowId === "number" && windowId >= 0 ? { windowId } : {};
    const [groups, tabs] = await Promise.all([
      chrome.tabGroups.query(query),
      chrome.tabs.query(query),
    ]);
    const tabsByGroup = new Map();
    for (const t of tabs) {
      if (typeof t.groupId === "number" && t.groupId >= 0) {
        if (!tabsByGroup.has(t.groupId)) tabsByGroup.set(t.groupId, []);
        tabsByGroup.get(t.groupId).push(t.id);
      }
    }
    return {
      groups: groups.map((g) => ({
        id: g.id,
        windowId: g.windowId,
        title: g.title || "",
        color: g.color || "grey",
        collapsed: Boolean(g.collapsed),
        tabIds: tabsByGroup.get(g.id) || [],
      })),
    };
  },

  async updateTabGroup({ groupId, title, color, collapsed } = {}) {
    const gid = Number(groupId);
    if (!Number.isInteger(gid) || gid < 0) {
      throw new Error("updateTabGroup requires a valid groupId");
    }
    const patch = {};
    if (title !== undefined) patch.title = String(title);
    if (color !== undefined) patch.color = normalizeGroupColor(color);
    if (typeof collapsed === "boolean") patch.collapsed = collapsed;
    const g = await chrome.tabGroups.update(gid, patch);
    return {
      ok: true,
      groupId: g.id,
      title: g.title || "",
      color: g.color || "grey",
      collapsed: Boolean(g.collapsed),
      tabGroup: {
        id: g.id,
        windowId: g.windowId,
        title: g.title || "",
        color: g.color || "grey",
        collapsed: Boolean(g.collapsed),
      },
    };
  },

  async markTab({ sessionId = "default", tabId, status = "deliverable", activate } = {}) {
    const tid = Number(tabId);
    const normStatus = String(status || "deliverable").trim().toLowerCase();
    if (!["deliverable", "handoff", "scratch", "claimed"].includes(normStatus)) {
      throw new Error(`Invalid markTab status "${status}". Expected deliverable | handoff | scratch | claimed.`);
    }
    const existing = tabOwnership.get(tid);
    tabOwnership.set(tid, {
      sessionId: existing?.sessionId || String(sessionId || "default"),
      role: normStatus,
      createdByAgent: existing?.createdByAgent ?? false,
    });
    if (activate === true || (normStatus === "handoff" && activate !== false)) {
      try {
        const t = await chrome.tabs.update(tid, { active: true });
        if (t?.windowId != null) {
          await chrome.windows.update(t.windowId, { focused: true }).catch(() => {});
        }
      } catch {}
    }
    if (normStatus === "handoff") {
      await detachDebuggerSafe(tid);
    }
    await persistSessionState();
    recordBrowserActivity({
      kind: normStatus === "handoff" ? "handoff" : "mark",
      title:
        normStatus === "handoff"
          ? "Handed tab back for human input"
          : `Marked tab #${tid} as ${normStatus}`,
      detail: `Tab #${tid}`,
      tabId: tid,
      source: "mcp",
    });
    return { ok: true, tabId: tid, status: normStatus };
  },

  async finalizeSession({ sessionId, closeScratchTabs = true, detachAll = false } = {}) {
    const matchAll = !sessionId || sessionId === "*" || detachAll;
    const shouldCloseScratch = closeScratchTabs !== false;
    const closedTabIds = [];
    const keptTabIds = [];
    const detachedTabIds = [];

    for (const [tid, own] of Array.from(tabOwnership.entries())) {
      if (!matchAll && own.sessionId !== sessionId) continue;
      if (attachedTabs.has(tid)) {
        await detachDebuggerSafe(tid);
        detachedTabIds.push(tid);
      } else if (!shouldCloseScratch || !(own.createdByAgent && own.role === "scratch")) {
        await cleanupPageCursorOverlay(tid, { useDebuggerFirst: false });
      }
      if (shouldCloseScratch && own.createdByAgent && own.role === "scratch") {
        try {
          await chrome.tabs.remove(tid);
          closedTabIds.push(tid);
        } catch {}
        tabOwnership.delete(tid);
        releasedScratchTabIds.delete(tid);
      } else {
        keptTabIds.push(tid);
        if (!shouldCloseScratch && own.createdByAgent && own.role === "scratch") {
          releasedScratchTabIds.add(tid);
        }
        if (matchAll) {
          tabOwnership.delete(tid);
        }
      }
    }

    if (shouldCloseScratch && matchAll && releasedScratchTabIds.size > 0) {
      for (const tid of Array.from(releasedScratchTabIds)) {
        if (attachedTabs.has(tid)) {
          await detachDebuggerSafe(tid);
          if (!detachedTabIds.includes(tid)) detachedTabIds.push(tid);
        }
        try {
          await chrome.tabs.remove(tid);
          if (!closedTabIds.includes(tid)) closedTabIds.push(tid);
        } catch {}
        releasedScratchTabIds.delete(tid);
      }
    }

    if (matchAll || detachAll || tabOwnership.size === 0) {
      for (const tid of Array.from(attachedTabs)) {
        await detachDebuggerSafe(tid);
        if (!detachedTabIds.includes(tid)) detachedTabIds.push(tid);
      }
    }

    if (matchAll) {
      sessionMeta.clear();
    } else if (sessionId) {
      sessionMeta.delete(sessionId);
    }
    await persistSessionState();
    if (closedTabIds.length > 0 || detachedTabIds.length > 0) {
      recordBrowserActivity({
        kind: "finalize",
        title: shouldCloseScratch ? "Closed agent tabs & released control" : "Released browser control",
        detail: `Detached ${detachedTabIds.length} · Closed ${closedTabIds.length} scratch`,
        source: "mcp",
      });
    }
    buildPopupStatus().then((status) => broadcastToSidePanels({ type: "sidepanel:bridgeStatus", status }));
    return {
      ok: true,
      closedTabIds,
      keptTabIds,
      detachedTabIds,
    };
  },

  async attachDebugger({ tabId } = {}) {
    return await ensureDebuggerAttached(tabId);
  },

  async detachDebugger({ tabId, all = false } = {}) {
    if (all) {
      const ids = Array.from(attachedTabs);
      for (const tid of ids) {
        await detachDebuggerSafe(tid);
      }
      return { ok: true, detachedTabIds: ids };
    }
    return await detachDebuggerSafe(tabId);
  },

  async registerCachedExpression({ key, expression } = {}) {
    if (!key || typeof expression !== "string") {
      throw new Error("registerCachedExpression requires key and string expression");
    }
    if (expression.length > EXPRESSION_CACHE_MAX_CHARS) {
      return { ok: true, key: String(key), length: expression.length, cached: false, skipped: true };
    }
    const cacheKey = String(key);
    if (expressionCache.has(cacheKey)) {
      expressionCache.delete(cacheKey);
    }
    expressionCache.set(cacheKey, expression);
    while (expressionCache.size > EXPRESSION_CACHE_MAX_ENTRIES) {
      const oldestKey = expressionCache.keys().next().value;
      if (oldestKey === undefined) break;
      expressionCache.delete(oldestKey);
    }
    return { ok: true, key: cacheKey, length: expression.length, cached: true };
  },

  async sendCdp(params = {}) {
    return await sendCdpCommand(params);
  },

  async captureVisibleTab({ tabId, windowId, format = "jpeg", quality = 80 } = {}) {
    if (!chrome.tabs?.captureVisibleTab) {
      throw new Error("Tab screenshot capture is unavailable in this context.");
    }
    let resolvedTab = null;
    let resolvedWindowId = typeof windowId === "number" && windowId >= 0 ? windowId : null;
    if (tabId !== undefined && tabId !== null) {
      const tid = Number(tabId);
      if (!Number.isInteger(tid) || tid <= 0) {
        throw new Error(`Invalid tabId for captureVisibleTab: ${tabId}`);
      }
      resolvedTab = await chrome.tabs.get(tid);
      const tabUrl = resolvedTab?.url || resolvedTab?.pendingUrl || "";
      if (tabUrl) setCachedTabUrl(tid, tabUrl);
      assertHostNotBlocked(tabUrl, "Screenshot capture");
      if (resolvedTab.active === false) {
        throw new Error(`captureVisibleTab requires tab ${tid} to be active in its window.`);
      }
      if (typeof resolvedTab.windowId === "number" && resolvedTab.windowId >= 0) {
        resolvedWindowId = resolvedTab.windowId;
      }
    } else if (chrome.tabs?.query) {
      const query =
        resolvedWindowId !== null
          ? { active: true, windowId: resolvedWindowId }
          : { active: true, lastFocusedWindow: true };
      const activeTabs = await chrome.tabs.query(query).catch(() => []);
      resolvedTab = Array.isArray(activeTabs) ? activeTabs[0] || null : null;
      if (resolvedTab) {
        const tabUrl = resolvedTab.url || resolvedTab.pendingUrl || "";
        if (resolvedTab.id && tabUrl) setCachedTabUrl(resolvedTab.id, tabUrl);
        assertHostNotBlocked(tabUrl, "Screenshot capture");
        if (resolvedWindowId === null && typeof resolvedTab.windowId === "number" && resolvedTab.windowId >= 0) {
          resolvedWindowId = resolvedTab.windowId;
        }
      }
    }
    const normFormat = String(format || "jpeg").trim().toLowerCase() === "png" ? "png" : "jpeg";
    const normQuality = Math.max(
      10,
      Math.min(100, Number.isFinite(Number(quality)) ? Math.round(Number(quality)) : 80),
    );
    const captureOpts =
      normFormat === "jpeg" ? { format: "jpeg", quality: normQuality } : { format: "png" };
    const dataUrl =
      resolvedWindowId !== null
        ? await chrome.tabs.captureVisibleTab(resolvedWindowId, captureOpts)
        : await chrome.tabs.captureVisibleTab(captureOpts);
    const dataUrlStr = String(dataUrl || "");
    const match = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(dataUrlStr);
    const mimeType = match
      ? match[1].toLowerCase()
      : normFormat === "png"
        ? "image/png"
        : "image/jpeg";
    const data = match ? match[2] : dataUrlStr.split(",")[1] || "";
    return {
      ok: true,
      tabId: resolvedTab?.id ?? null,
      windowId: resolvedWindowId,
      format: normFormat,
      mimeType,
      data,
      base64: data,
      dataUrl: dataUrlStr,
    };
  },

  async "downloads.list"({ limit = 30, state, query } = {}) {
    const q = { limit: Math.max(1, Math.min(200, Number(limit) || 30)), orderBy: ["-startTime"] };
    if (state) q.state = String(state);
    if (Array.isArray(query)) q.query = query.map(String);
    else if (typeof query === "string" && query.trim()) q.query = [query.trim()];
    const rawItems = await chrome.downloads.search(q);
    const items = Array.isArray(rawItems)
      ? rawItems.filter((d) => getSitePolicyForUrl(d?.finalUrl || d?.url || "") !== "block")
      : [];
    return {
      downloads: items.map((d) => ({
        id: d.id,
        url: d.finalUrl || d.url || "",
        originalUrl: d.url || "",
        filename: d.filename || "",
        mime: d.mime || "",
        state: d.state || "",
        bytesReceived: d.bytesReceived ?? 0,
        totalBytes: d.totalBytes ?? -1,
        startTime: d.startTime || "",
        endTime: d.endTime || "",
        error: d.error || null,
        exists: d.exists ?? true,
      })),
    };
  },

  async "downloads.download"({ url, filename, conflictAction = "uniquify", saveAs = false } = {}) {
    if (!url) throw new Error("downloads.download requires url");
    assertHostNotBlocked(String(url), "Download");
    const opts = { url: String(url), conflictAction, saveAs: Boolean(saveAs) };
    if (filename) opts.filename = String(filename);
    const downloadId = await chrome.downloads.download(opts);
    return { ok: true, downloadId };
  },

  async "cookies.getAll"({ url, domain, name, path, secure, session } = {}) {
    const details = {};
    if (url) {
      assertHostNotBlocked(String(url), "Cookie access");
      details.url = String(url);
    }
    if (domain) {
      assertHostNotBlocked(String(domain), "Cookie access");
      details.domain = String(domain);
    }
    if (name) details.name = String(name);
    if (path) details.path = String(path);
    if (typeof secure === "boolean") details.secure = secure;
    if (typeof session === "boolean") details.session = session;
    const rawCookies = await chrome.cookies.getAll(details);
    const cookies = Array.isArray(rawCookies)
      ? rawCookies.filter((c) => getSitePolicyForHost(c?.domain || "") !== "block")
      : [];
    return { cookies };
  },

  async "cookies.set"(cookie = {}) {
    if (!cookie || !cookie.url || !cookie.name) {
      throw new Error("cookies.set requires url and name");
    }
    assertHostNotBlocked(String(cookie.url), "Cookie access");
    if (cookie.domain) assertHostNotBlocked(String(cookie.domain), "Cookie access");
    const setCookie = await chrome.cookies.set(cookie);
    return { ok: Boolean(setCookie), cookie: setCookie };
  },

  async "cookies.remove"({ url, name } = {}) {
    if (!url || !name) throw new Error("cookies.remove requires url and name");
    assertHostNotBlocked(String(url), "Cookie access");
    const removed = await chrome.cookies.remove({ url: String(url), name: String(name) });
    return { ok: Boolean(removed), removed };
  },

  async "history.search"({ text = "", maxResults = 25, startTime, endTime } = {}) {
    const q = {
      text: String(text ?? ""),
      maxResults: Math.max(1, Math.min(200, Number(maxResults) || 25)),
    };
    if (typeof startTime === "number") q.startTime = startTime;
    if (typeof endTime === "number") q.endTime = endTime;
    const rawItems = await chrome.history.search(q);
    const items = Array.isArray(rawItems)
      ? rawItems.filter((h) => getSitePolicyForUrl(h?.url || "") !== "block")
      : [];
    return { items };
  },

  async "bookmarks.search"({ query = "" } = {}) {
    const rawItems = await chrome.bookmarks.search(String(query ?? ""));
    const items = Array.isArray(rawItems)
      ? rawItems.filter((b) => !b?.url || getSitePolicyForUrl(b.url) !== "block")
      : [];
    return { items };
  },

  async "bookmarks.getRecent"({ numberOfItems = 25 } = {}) {
    const rawItems = await chrome.bookmarks.getRecent(Math.max(1, Math.min(200, Number(numberOfItems) || 25)));
    const items = Array.isArray(rawItems)
      ? rawItems.filter((b) => !b?.url || getSitePolicyForUrl(b.url) !== "block")
      : [];
    return { items };
  },

  async "bookmarks.create"({ parentId, title, url } = {}) {
    if (url) assertHostNotBlocked(String(url), "Bookmark creation");
    const created = await chrome.bookmarks.create({
      ...(parentId ? { parentId: String(parentId) } : {}),
      ...(title ? { title: String(title) } : {}),
      ...(url ? { url: String(url) } : {}),
    });
    return { ok: true, bookmark: created };
  },
};

async function handleNativeIncoming(msg) {
  if (!msg || typeof msg !== "object") return;

  // 1. Response to an outbound `callNativeAgentRpc` request
  if (msg.id !== undefined && msg.id !== null && !msg.method) {
    const key = String(msg.id);
    const pending = pendingNativeRpcs.get(key);
    if (pending) {
      pendingNativeRpcs.delete(key);
      if (pending.timer) clearTimeout(pending.timer);
      if (msg.error) {
        const err = new Error(msg.error.message || JSON.stringify(msg.error));
        err.code = msg.error.code;
        pending.reject(err);
      } else {
        pending.resolve(msg.result);
      }
    }
    return;
  }

  const { id, method, params } = msg;
  if (!method) return;

  // 2. Native Host -> Side Panel Streaming Events & Telemetry
  if (method === "agentEvent") {
    handleAgentStreamEvent(params || {});
    return;
  }
  if (method === "desktopBridgeStatus") {
    desktopBridgeInfo = {
      desktopMcpClients: Number(params?.desktopMcpClients || 0),
      lastMethod: params?.lastMethod || null,
      ts: Number(params?.ts || Date.now()),
    };
    buildPopupStatus().then((status) => broadcastToSidePanels({ type: "sidepanel:bridgeStatus", status }));
    return;
  }

  // 3. Incoming MCP Server -> Extension JSON-RPC request
  const handler = rpcHandlers[method];
  if (!handler) {
    if (id !== undefined) {
      sendNativeMessage({
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Unknown extension RPC method: ${method}` },
      });
    }
    return;
  }
  try {
    await ensureLocalStateLoaded();
    const result = await handler(params || {});
    if (id !== undefined) {
      sendNativeMessage({
        jsonrpc: "2.0",
        id,
        result,
      });
    }
  } catch (err) {
    if (id !== undefined) {
      sendNativeMessage({
        jsonrpc: "2.0",
        id,
        error: {
          code: typeof err?.code === "number" ? err.code : -32000,
          message: err?.message || String(err),
        },
      });
    }
  }
}

// Chrome Debugger Events & User Cancel ("canceled_by_user") Propagation
function isTakeOverConsoleEvent(params) {
  if (!params || !Array.isArray(params.args)) return false;
  for (const arg of params.args) {
    if (!arg || typeof arg !== "object") continue;
    if (typeof arg.value === "string" && arg.value.includes("__AG_CUA_TAKEOVER__")) {
      return true;
    }
    if (typeof arg.description === "string" && arg.description.includes("__AG_CUA_TAKEOVER__")) {
      return true;
    }
  }
  return false;
}

chrome.debugger.onEvent.addListener((source, method, params) => {
  const tabId = source.tabId ?? null;
  const targetId = source.targetId ?? null;
  if (method === "Runtime.consoleAPICalled" && tabId != null && isTakeOverConsoleEvent(params)) {
    const own = tabOwnership.get(tabId);
    if (own) {
      own.role = "handoff";
      persistSessionState();
    }
    recordBrowserActivity({
      kind: "takeover",
      title: "User took over tab",
      detail: `Tab #${tabId}`,
      tabId,
      source: "browser",
    });
    detachDebuggerSafe(tabId)
      .then(() => {
        emitNotification("cdpDetached", {
          tabId,
          targetId: null,
          reason: "canceled_by_user",
        });
        broadcastToSidePanels({ type: "sidepanel:tabsChanged", tabId });
      })
      .catch(() => {});
    return;
  }
  if (method === "Target.attachedToTarget" && params?.sessionId && params?.targetInfo?.targetId) {
    childSessionMap.set(params.sessionId, {
      tabId,
      targetId: params.targetInfo.targetId,
      targetInfo: params.targetInfo,
    });
  } else if (method === "Target.detachedFromTarget" && params?.sessionId) {
    const info = childSessionMap.get(params.sessionId);
    childSessionMap.delete(params.sessionId);
    if (info?.targetId) attachedChildTargets.delete(info.targetId);
  } else if (method === "Target.receivedMessageFromTarget" && params?.message) {
    try {
      const parsed = JSON.parse(params.message);
      if (parsed && parsed.id != null && pendingTargetMessages.has(parsed.id)) {
        const waiter = pendingTargetMessages.get(parsed.id);
        pendingTargetMessages.delete(parsed.id);
        clearTimeout(waiter.timer);
        if (parsed.error) waiter.reject(new Error(parsed.error.message || JSON.stringify(parsed.error)));
        else waiter.resolve(parsed.result || {});
        return;
      }
      if (parsed && parsed.method) {
        emitNotification("cdpEvent", {
          tabId,
          targetId: childSessionMap.get(params.sessionId)?.targetId || targetId,
          sessionId: params.sessionId || null,
          method: parsed.method,
          params: parsed.params || {},
        });
        return;
      }
    } catch {}
  }

  emitNotification("cdpEvent", {
    tabId,
    targetId,
    sessionId: params?.sessionId || null,
    method,
    params: params || {},
  });
});

chrome.debugger.onDetach.addListener((source, reason) => {
  if (source.tabId != null) {
    attachedTabs.delete(source.tabId);
    cleanupPageCursorOverlay(source.tabId, { useDebuggerFirst: false }).catch(() => {});
    if (reason === "canceled_by_user") {
      const own = tabOwnership.get(source.tabId);
      if (own) {
        own.role = "handoff";
        persistSessionState();
      }
    }
  }
  if (source.targetId != null) {
    attachedChildTargets.delete(source.targetId);
  }
  emitNotification("cdpDetached", {
    tabId: source.tabId ?? null,
    targetId: source.targetId ?? null,
    reason: reason || "unknown",
  });
  buildPopupStatus().then((status) => broadcastToSidePanels({ type: "sidepanel:bridgeStatus", status }));
});

// Download Lifecycle Notifications
chrome.downloads.onCreated.addListener((item) => {
  emitNotification("downloadEvent", {
    event: "created",
    item: {
      id: item.id,
      url: item.finalUrl || item.url || "",
      originalUrl: item.url || "",
      filename: item.filename || "",
      mime: item.mime || "",
      state: item.state || "in_progress",
      bytesReceived: item.bytesReceived ?? 0,
      totalBytes: item.totalBytes ?? -1,
      startTime: item.startTime || "",
    },
  });
});

chrome.downloads.onChanged.addListener((delta) => {
  emitNotification("downloadEvent", {
    event: "changed",
    delta,
  });
});

// Tab Lifecycle Notifications & Per-Tab Contextual Side Panel Registration
if (chrome.tabs?.onCreated?.addListener) {
  chrome.tabs.onCreated.addListener((tab) => {
    if (tab?.id) {
      removedTabIdsDuringRestore.delete(tab.id);
      eagerSessionOnlyTabIds.delete(tab.id);
      setCachedTabUrl(tab.id, tab.url || tab.pendingUrl || "");
      configureSidePanelForTab(tab.id).catch(() => {});
    }
  });
}

if (chrome.tabs?.onReplaced?.addListener) {
  chrome.tabs.onReplaced.addListener((addedTabId, removedTabId) => {
    let migratedPanelState = false;
    let migratedOwnership = false;
    let hadSelection = false;
    if (removedTabId) {
      removedTabIdsDuringRestore.add(removedTabId);
      eagerSessionOnlyTabIds.delete(removedTabId);
      attachedTabs.delete(removedTabId);
      releasedScratchTabIds.delete(removedTabId);
      configuredSidePanelTabIds.delete(removedTabId);
      selectionPopupInjectedTabIds.delete(removedTabId);
      selectionPopupInFlightByTabId.delete(removedTabId);
      tabUrlCache.delete(removedTabId);
      hadSelection = liveSelectionByTabId.delete(removedTabId);
      const prevPanelState = tabPanelStateByTabId.get(removedTabId);
      if (tabPanelStateByTabId.delete(removedTabId)) {
        if (addedTabId && prevPanelState && !tabPanelStateByTabId.has(addedTabId)) {
          tabPanelStateByTabId.set(addedTabId, { ...prevPanelState, updatedAt: Date.now() });
        }
        migratedPanelState = true;
      }
      const prevOwnership = tabOwnership.get(removedTabId);
      if (tabOwnership.delete(removedTabId)) {
        if (addedTabId && prevOwnership && !tabOwnership.has(addedTabId)) {
          tabOwnership.set(addedTabId, prevOwnership);
        }
        migratedOwnership = true;
      }
      const prevInline = inlineSessionByTabId.get(removedTabId);
      if (inlineSessionByTabId.delete(removedTabId)) {
        if (addedTabId && prevInline && !inlineSessionByTabId.has(addedTabId)) {
          inlineSessionByTabId.set(addedTabId, { ...prevInline, updatedAt: Date.now() });
        }
      }
    }
    if (addedTabId) {
      removedTabIdsDuringRestore.delete(addedTabId);
      eagerSessionOnlyTabIds.delete(addedTabId);
      selectionPopupInjectedTabIds.delete(addedTabId);
      selectionPopupInFlightByTabId.delete(addedTabId);
      tabUrlCache.delete(addedTabId);
      if (liveSelectionByTabId.delete(addedTabId)) {
        hadSelection = true;
      }
      configureSidePanelForTab(addedTabId).catch(() => {});
      if (chrome.tabs?.get) {
        chrome.tabs
          .get(addedTabId)
          .then((t) => {
            if (t?.id) setCachedTabUrl(t.id, t.url || t.pendingUrl || "");
          })
          .catch(() => {});
      }
    }
    if (migratedPanelState) {
      persistTabPanelStates().catch(() => {});
    }
    if (migratedOwnership) {
      persistSessionState().catch(() => {});
    }
    if (hadSelection) {
      const targetTid = addedTabId || removedTabId;
      broadcastToSidePanels(
        {
          type: "sidepanel:selectionChanged",
          tabId: targetTid,
          text: "",
          clearedByInline: true,
        },
        { tabId: targetTid },
      );
    }
    if (removedTabId && addedTabId) {
      emitNotification("tabReplaced", {
        oldTabId: removedTabId,
        newTabId: addedTabId,
        removedTabId,
        addedTabId,
      });
    }
    broadcastToSidePanels({ type: "sidepanel:tabsChanged", tabId: addedTabId || removedTabId });
  });
}

chrome.tabs.onRemoved.addListener((tabId, removeInfo) => {
  removedTabIdsDuringRestore.add(tabId);
  eagerSessionOnlyTabIds.delete(tabId);
  attachedTabs.delete(tabId);
  releasedScratchTabIds.delete(tabId);
  configuredSidePanelTabIds.delete(tabId);
  selectionPopupInjectedTabIds.delete(tabId);
  selectionPopupInFlightByTabId.delete(tabId);
  liveSelectionByTabId.delete(tabId);
  tabUrlCache.delete(tabId);
  inlineSessionByTabId.delete(tabId);
  for (const key of Array.from(lastCdpActivityByKey.keys())) {
    if (key.startsWith(`${tabId}:`)) {
      lastCdpActivityByKey.delete(key);
    }
  }
  if (tabPanelStateByTabId.delete(tabId)) {
    persistTabPanelStates().catch(() => {});
  } else if (sessionStateRestoredPromise) {
    restoreSessionState()
      .then(() => {
        if (tabPanelStateByTabId.delete(tabId)) {
          persistTabPanelStates().catch(() => {});
        }
      })
      .catch(() => {});
  }
  if (tabOwnership.delete(tabId)) {
    persistSessionState();
  }
  if (recordingState.active && Number(tabId) === Number(recordingState.tabId)) {
    recordingState.active = false;
    broadcastToSidePanels({
      type: "sidepanel:recordingUpdated",
      recording: getRecordingSnapshot(),
    });
  }
  if (pickerState.active && Number(tabId) === Number(pickerState.tabId)) {
    pickerState = { active: false, tabId: null, startedAt: 0 };
    broadcastToSidePanels(
      {
        type: "sidepanel:pickerState",
        picker: getPickerSnapshot(),
        tabId,
      },
      { tabId },
    );
  }
  emitNotification("tabRemoved", {
    tabId,
    windowId: removeInfo.windowId,
    isWindowClosing: Boolean(removeInfo.isWindowClosing),
  });
  broadcastToSidePanels({ type: "sidepanel:tabsChanged" });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const nextCachedUrl = changeInfo.url || tab?.url || tab?.pendingUrl || "";
  if (nextCachedUrl) {
    setCachedTabUrl(tabId, nextCachedUrl);
  }
  if (changeInfo.url) {
    const inlineEntry = inlineSessionByTabId.get(tabId);
    const nextOrigin = getOriginFromUrl(changeInfo.url);
    if (inlineEntry && inlineEntry.origin && nextOrigin && inlineEntry.origin !== nextOrigin) {
      inlineSessionByTabId.delete(tabId);
    }
  }
  if (!configuredSidePanelTabIds.has(tabId)) {
    configureSidePanelForTab(tabId).catch(() => {});
  }
  if (changeInfo.status === "loading") {
    selectionPopupInjectedTabIds.delete(tabId);
    selectionPopupInFlightByTabId.delete(tabId);
  }
  if (changeInfo.url || changeInfo.status === "loading") {
    if (liveSelectionByTabId.delete(tabId)) {
      broadcastToSidePanels(
        {
          type: "sidepanel:selectionChanged",
          tabId,
          text: "",
          clearedByInline: true,
        },
        { tabId },
      );
    }
  }
  if (changeInfo.status || changeInfo.url || changeInfo.title || changeInfo.groupId !== undefined) {
    emitNotification("tabUpdated", {
      tabId,
      changeInfo,
      tab: {
        tabId: tab.id,
        windowId: tab.windowId,
        groupId: tab.groupId,
        active: Boolean(tab.active),
        title: tab.title || "",
        url: tab.url || "",
        status: tab.status || "",
      },
    });
    broadcastToSidePanels({ type: "sidepanel:tabsChanged", tabId });
  }
  const updatedUrl = changeInfo.url || tab?.url || "";
  if (updatedUrl && attachedTabs.has(tabId) && getSitePolicyForUrl(updatedUrl) === "block") {
    detachDebuggerSafe(tabId).catch(() => {});
  }
  if (recordingState.active && Number(tabId) === Number(recordingState.tabId)) {
    if (updatedUrl && getSitePolicyForUrl(updatedUrl) === "block") {
      removeRecorderFromTab(tabId).catch(() => {});
    } else {
      if (changeInfo.url && isSafeInjectableUrl(changeInfo.url)) {
        appendRecordedStep(
          {
            kind: "navigate",
            label: `Navigate to ${changeInfo.url}`,
            url: changeInfo.url,
          },
          tabId,
        );
      }
      if (changeInfo.status === "complete") {
        injectRecorderIntoTab(tabId).catch(() => {});
      }
    }
  }
  if (pickerState.active && Number(tabId) === Number(pickerState.tabId)) {
    const nextUrl = changeInfo.url || tab?.url || "";
    if (nextUrl && (!isSafeInjectableUrl(nextUrl) || getSitePolicyForUrl(nextUrl) === "block")) {
      pickerState = { active: false, tabId: null, startedAt: 0 };
      broadcastToSidePanels(
        {
          type: "sidepanel:pickerState",
          picker: getPickerSnapshot(),
          tabId,
        },
        { tabId },
      );
    } else if (changeInfo.status === "complete") {
      injectElementPickerIntoTab(tabId)
        .then((ok) => {
          if (!ok && pickerState.active && Number(pickerState.tabId) === Number(tabId)) {
            pickerState = { active: false, tabId: null, startedAt: 0 };
            broadcastToSidePanels(
              {
                type: "sidepanel:pickerState",
                picker: getPickerSnapshot(),
                tabId,
              },
              { tabId },
            );
          }
        })
        .catch(() => {});
    }
  }
});

if (chrome.tabs?.onActivated?.addListener) {
  chrome.tabs.onActivated.addListener((activeInfo) => {
    if (typeof activeInfo?.windowId === "number" && activeInfo.windowId > 0) {
      lastFocusedWindowId = activeInfo.windowId;
    }
    if (activeInfo?.tabId) {
      configureSidePanelForTab(activeInfo.tabId).catch(() => {});
      if (!selectionPopupInjectedTabIds.has(activeInfo.tabId)) {
        injectSelectionPopupIntoTab(activeInfo.tabId).catch(() => {});
      }
    }
    broadcastToSidePanels({ type: "sidepanel:tabsChanged", tabId: activeInfo.tabId, windowId: activeInfo?.windowId || null });
  });
}

if (chrome.windows?.onFocusChanged?.addListener) {
  chrome.windows.onFocusChanged.addListener((windowId) => {
    if (typeof windowId === "number" && windowId > 0) {
      lastFocusedWindowId = windowId;
      broadcastToSidePanels({ type: "sidepanel:tabsChanged", windowId });
    }
  });
}

if (chrome.contextMenus?.onClicked?.addListener) {
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    try {
      if (chrome.sidePanel?.open) {
        if (tab?.id) {
          chrome.sidePanel.setOptions?.({
            tabId: tab.id,
            path: `sidepanel.html?tabId=${tab.id}`,
            enabled: true,
          })?.catch?.(() => {});
          configuredSidePanelTabIds.add(tab.id);
          chrome.sidePanel.open({ tabId: tab.id }).catch?.(() => {
            if (tab?.windowId) chrome.sidePanel.open({ windowId: tab.windowId }).catch?.(() => {});
          });
        } else if (tab?.windowId) {
          chrome.sidePanel.open({ windowId: tab.windowId }).catch?.(() => {});
        }
      }
      if (info?.menuItemId === "ag-ask-selection" && info.selectionText) {
        const quoted = String(info.selectionText || "").trim().slice(0, 4000);
        const targetTabId = tab?.id || null;
        const rawUrl = tab?.url || info.pageUrl || "";
        (async () => {
          await ensureLocalStateLoaded();
          if (!quoted || getSitePolicyForUrl(rawUrl) === "block") return;
          if (targetTabId) {
            liveSelectionByTabId.set(targetTabId, {
              text: quoted,
              url: rawUrl,
              title: tab?.title || "",
              ts: Date.now(),
            });
          }
          setTimeout(() => {
            broadcastToSidePanels(
              {
                type: "sidepanel:quoteSelection",
                selectionText: quoted,
                tabId: targetTabId,
              },
              { tabId: targetTabId },
            );
          }, 160);
        })().catch(() => {});
      }
    } catch {}
  });
}

// Offscreen Keepalive, Inline Selection Ask & Per-Tab Side Panel Live Ports
chrome.runtime.onConnect.addListener((port) => {
  if (port.name === "ag-offscreen-keepalive") {
    port.onMessage.addListener(() => {
      if (!nativePort) {
        connectNativeBridge();
      }
    });
    return;
  }
  if (port.name === "ag-inline-ask") {
    const portTabId =
      Number.isInteger(Number(port.sender?.tab?.id)) && Number(port.sender.tab.id) > 0
        ? Number(port.sender.tab.id)
        : null;
    const activePortRequests = new Set();
    let portDisconnected = false;

    const safePost = (payload) => {
      if (portDisconnected) return;
      try {
        port.postMessage(payload);
      } catch {
        portDisconnected = true;
      }
    };

    port.onDisconnect.addListener(() => {
      portDisconnected = true;
      for (const reqId of Array.from(activePortRequests)) {
        const turn = activeTurnByRequest.get(reqId);
        if (turn && turn.isInlineAsk) {
          turn.inlinePort = null;
          callNativeAgentRpc(
            "agent.cancel",
            { sessionId: turn.sessionId || null, requestId: reqId },
            4_000,
          ).catch(() => {});
        }
      }
      activePortRequests.clear();
    });

    port.onMessage.addListener((msg) => {
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "cancel") {
        const reqId = msg.requestId ? String(msg.requestId) : "";
        if (reqId && activePortRequests.has(reqId)) {
          const turn = activeTurnByRequest.get(reqId);
          callNativeAgentRpc(
            "agent.cancel",
            { sessionId: turn?.sessionId || null, requestId: reqId },
            8_000,
          ).catch(() => {});
        }
        return;
      }
      if (msg.type === "ask") {
        const reqId = String(
          msg.requestId || `inline-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        );
        const question = String(msg.question || "").trim();
        const selectionText = String(msg.selectionText || "").trim().slice(0, 2400);
        const msgPageUrl = String(msg.pageUrl || "").trim().slice(0, 2000);
        const msgPageTitle = String(msg.pageTitle || "").trim().slice(0, 300);
        if (!question) {
          safePost({ type: "error", requestId: reqId, error: "Please enter a question." });
          return;
        }
        activePortRequests.add(reqId);
        safePost({ type: "thinking", requestId: reqId });
        (async () => {
          try {
            await ensureLocalStateLoaded();
            if (portDisconnected) return;
            let trustedUrl = port.sender?.tab?.url || port.sender?.url || "";
            let trustedTitle = port.sender?.tab?.title || "";
            if (!trustedUrl && portTabId) {
              try {
                const t = await chrome.tabs.get(portTabId);
                trustedUrl = t?.url || t?.pendingUrl || "";
                if (!trustedTitle) trustedTitle = t?.title || "";
              } catch {}
            }
            if (portDisconnected) return;
            const policyUrl = trustedUrl || msgPageUrl;
            const host = normalizeHostFromUrl(policyUrl);
            if (host && getSitePolicyForHost(host) === "block") {
              safePost({
                type: "error",
                requestId: reqId,
                error: `Site access is blocked for ${host} by Antigravity in Chrome site permissions.`,
              });
              return;
            }
            const pageOrigin = getOriginFromUrl(policyUrl);
            const forceNewInline = Boolean(msg.forceNewInlineThread || msg.resetInlineThread);
            const explicitInlineSid = forceNewInline
              ? ""
              : String(msg.inlineThreadSessionId || msg.sessionId || "").trim();
            let reuseSessionId = null;
            if (!forceNewInline && explicitInlineSid && chromeSessions.has(explicitInlineSid)) {
              const explicitRec = chromeSessions.get(explicitInlineSid);
              const explicitOrigin = getOriginFromUrl(explicitRec?.originUrl || "");
              if (
                explicitRec?.isInlineOnly === true &&
                (!explicitOrigin || !pageOrigin || explicitOrigin === pageOrigin)
              ) {
                reuseSessionId = explicitInlineSid;
              }
            }
            if (!forceNewInline && !reuseSessionId && portTabId) {
              reuseSessionId = getReusableInlineSessionForTab(portTabId, pageOrigin);
            }
            if (forceNewInline && portTabId) {
              inlineSessionByTabId.delete(portTabId);
            }
            if (reuseSessionId) {
              for (const t of activeTurnByRequest.values()) {
                if (t && t.sessionId === reuseSessionId) {
                  reuseSessionId = null;
                  break;
                }
              }
            }
            const res = await runSidePanelPrompt({
              requestId: reqId,
              sessionId: reuseSessionId,
              tabId: portTabId,
              userText: question,
              interactionMode: "chat",
              permissionMode: "auto",
              autoApprovePermissions: false,
              includeActiveTab: false,
              includeSelection: Boolean(selectionText),
              selectionOverride: selectionText || null,
              isInlineAsk: true,
              inlinePort: { postMessage: safePost },
              inlinePageUrl: policyUrl,
              inlinePageTitle: msgPageTitle || trustedTitle,
            });
            const resolvedInlineSid = res?.sessionId || null;
            if (
              resolvedInlineSid &&
              portTabId &&
              chromeSessions.get(resolvedInlineSid)?.isInlineOnly === true
            ) {
              setInlineSessionForTab(portTabId, resolvedInlineSid, pageOrigin);
            }
            safePost({
              type: "done",
              requestId: reqId,
              sessionId: resolvedInlineSid,
              inlineThreadSessionId: resolvedInlineSid,
              fullText: res?.inlineFullText || "",
              stopReason: res?.stopReason || "end_turn",
            });
          } catch (err) {
            safePost({
              type: "error",
              requestId: reqId,
              error: err?.message || String(err) || "Inline ask failed.",
            });
          } finally {
            activePortRequests.delete(reqId);
          }
        })();
      }
    });
    return;
  }
  const spMatch = /^ag-sidepanel(?::(\d+))?$/.exec(String(port.name || ""));
  if (spMatch) {
    const boundTabId = spMatch[1] ? Number(spMatch[1]) : null;
    const cleanTabId = Number.isInteger(boundTabId) && boundTabId > 0 ? boundTabId : null;
    const initialSessionId =
      cleanTabId && tabPanelStateByTabId.get(cleanTabId)?.sessionId
        ? String(tabPanelStateByTabId.get(cleanTabId).sessionId)
        : null;
    const meta = {
      tabId: cleanTabId,
      sessionId: initialSessionId,
      sessionExplicit: false,
    };
    sidepanelPorts.add(port);
    sidepanelPortMeta.set(port, meta);
    if (port.onMessage?.addListener) {
      port.onMessage.addListener((msg) => {
        if (!msg || typeof msg !== "object") return;
        if (msg.type === "sidepanel:bindSession") {
          const cleanSid =
            typeof msg.sessionId === "string" && msg.sessionId.trim() ? msg.sessionId.trim() : null;
          meta.sessionId = cleanSid;
          meta.sessionExplicit = true;
          if (meta.tabId && sessionStateRestoredDone && tabPanelStateByTabId.has(meta.tabId)) {
            const existing = tabPanelStateByTabId.get(meta.tabId);
            if (existing && existing.sessionId !== cleanSid) {
              tabPanelStateByTabId.set(meta.tabId, {
                ...existing,
                sessionId: cleanSid,
                updatedAt: Date.now(),
              });
              persistTabPanelStates().catch(() => {});
            }
          }
        }
      });
    }
    port.onDisconnect.addListener(() => {
      sidepanelPorts.delete(port);
      sidepanelPortMeta.delete(port);
    });
  }
});

async function countLiveAgentScratchTabs() {
  const scratchCandidates = new Set(releasedScratchTabIds);
  for (const [tid, own] of tabOwnership.entries()) {
    if (own && own.createdByAgent && own.role === "scratch") {
      scratchCandidates.add(tid);
    }
  }
  if (scratchCandidates.size === 0) return 0;
  try {
    const liveTabs = await chrome.tabs.query({});
    const liveIds = new Set(liveTabs.map((t) => t.id));
    let count = 0;
    for (const tid of Array.from(scratchCandidates)) {
      if (liveIds.has(tid)) {
        count += 1;
      } else {
        releasedScratchTabIds.delete(tid);
      }
    }
    return count;
  } catch {
    return scratchCandidates.size;
  }
}

async function cancelActiveAgentTurns() {
  if (activeTurnByRequest.size === 0 || !nativePort) return;
  const cancellations = [];
  for (const [reqId, turn] of Array.from(activeTurnByRequest.entries())) {
    cancellations.push(
      callNativeAgentRpc(
        "agent.cancel",
        {
          sessionId: turn?.sessionId || null,
          requestId: reqId,
        },
        4_000,
      ).catch(() => {}),
    );
  }
  await Promise.allSettled(cancellations);
}

// Bridge & Side Panel Status Snapshot
async function buildPopupStatus() {
  await ensureLocalStateLoaded();
  const [ident, scratchTabCount] = await Promise.all([detectBrowserIdentity(), countLiveAgentScratchTabs()]);
  const activeGroupIds = new Set();
  for (const m of sessionMeta.values()) {
    for (const gid of m.groupsByWindow.values()) {
      activeGroupIds.add(gid);
    }
  }
  const sessionGroups = [];
  for (const gid of activeGroupIds) {
    try {
      const g = await chrome.tabGroups.get(gid);
      sessionGroups.push({
        id: g.id,
        title: g.title || "Antigravity",
        color: g.color || "cyan",
      });
    } catch {}
  }
  return {
    nativeConnected: Boolean(nativePort),
    lastNativeError,
    ...ident,
    attachedTabCount: attachedTabs.size,
    attachedTabIds: Array.from(attachedTabs),
    scratchTabCount,
    sessionGroups,
    desktopBridgeInfo,
    sitePermissions: getSitePermissionsSnapshot(),
    recording: getRecordingSnapshot(),
    picker: getPickerSnapshot(),
    activityCount: browserActivityLog.length,
    lastFocusedWindowId,
  };
}

function buildActiveTurnSnapshot(t) {
  if (!t) return null;
  const toolCalls = Array.isArray(t.assistantMsg?.toolCalls)
    ? t.assistantMsg.toolCalls.map((tc) => ({ ...tc }))
    : [];
  const attachments = Array.isArray(t.attachments) ? t.attachments.map((a) => ({ ...a })) : [];
  const thoughts = t.assistantMsg?.thoughts || "";
  const text = t.assistantMsg?.text || "";
  return {
    requestId: t.requestId,
    tabId: t.tabId || null,
    sessionId: t.sessionId || null,
    userText: t.userText || "",
    attachments,
    interactionMode: t.interactionMode || "agent",
    permissionMode: t.permissionMode || "auto",
    modelId: t.modelId || "",
    title:
      t.sessionId && chromeSessions.has(t.sessionId)
        ? chromeSessions.get(t.sessionId).title
        : t.initialTitle,
    thoughts,
    toolCalls,
    text,
    assistantMsg: {
      role: "assistant",
      text,
      thoughts,
      toolCalls,
    },
  };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return false;
  const senderTabId =
    Number.isInteger(Number(sender?.tab?.id)) && Number(sender.tab.id) > 0
      ? Number(sender.tab.id)
      : Number.isInteger(Number(msg.tabId)) && Number(msg.tabId) > 0
        ? Number(msg.tabId)
        : null;

  // Highlight Selection Inline Ask & Auto Sidebar Tag RPCs
  if (msg.type === "selection:getConfig") {
    (async () => {
      try {
        await ensureLocalStateLoaded();
        let pageUrl = sender?.tab?.url || sender?.url || "";
        if (!pageUrl && senderTabId) {
          try {
            const t = await chrome.tabs.get(senderTabId);
            pageUrl = t?.url || t?.pendingUrl || "";
          } catch {}
        }
        sendResponse(buildSelectionConfigForUrl(pageUrl || msg.url || "", senderTabId));
      } catch {
        sendResponse(buildSelectionConfigForUrl(msg.url || "", senderTabId));
      }
    })();
    return true;
  }

  if (msg.type === "selection:changed") {
    (async () => {
      try {
        await ensureLocalStateLoaded();
        let pageUrl = sender?.tab?.url || sender?.url || "";
        let pageTitle = sender?.tab?.title || String(msg.title || "").slice(0, 300);
        if (!pageUrl && senderTabId) {
          try {
            const t = await chrome.tabs.get(senderTabId);
            pageUrl = t?.url || t?.pendingUrl || "";
            if (!pageTitle) pageTitle = t?.title || "";
          } catch {}
        }
        const effectiveUrl = pageUrl || String(msg.url || "").slice(0, 2000);
        if (getSitePolicyForUrl(effectiveUrl) === "block") {
          if (senderTabId && liveSelectionByTabId.delete(senderTabId)) {
            broadcastToSidePanels(
              { type: "sidepanel:selectionChanged", tabId: senderTabId, text: "", clearedByInline: true },
              { tabId: senderTabId },
            );
          }
          sendResponse({ ok: false, blocked: true });
          return;
        }
        const cleanText = String(msg.text || "").trim().slice(0, 2400);
        if (senderTabId) {
          if (cleanText) {
            liveSelectionByTabId.set(senderTabId, {
              text: cleanText,
              url: effectiveUrl,
              title: pageTitle,
              ts: Date.now(),
            });
            broadcastToSidePanels(
              {
                type: "sidepanel:selectionChanged",
                tabId: senderTabId,
                text: cleanText,
                url: effectiveUrl,
                title: pageTitle,
              },
              { tabId: senderTabId },
            );
          } else {
            liveSelectionByTabId.delete(senderTabId);
            broadcastToSidePanels(
              {
                type: "sidepanel:selectionChanged",
                tabId: senderTabId,
                text: "",
                clearedByInline: true,
              },
              { tabId: senderTabId },
            );
          }
        }
        sendResponse({ ok: true, tabId: senderTabId, text: cleanText });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (msg.type === "selection:inlineUsed") {
    if (senderTabId) {
      liveSelectionByTabId.delete(senderTabId);
      broadcastToSidePanels(
        {
          type: "sidepanel:selectionChanged",
          tabId: senderTabId,
          text: "",
          clearedByInline: true,
        },
        { tabId: senderTabId },
      );
    }
    sendResponse({ ok: true, tabId: senderTabId });
    return true;
  }

  if (msg.type === "selection:openInSidebar") {
    const targetTabId = senderTabId;
    const sid = msg.sessionId ? String(msg.sessionId).trim() : null;
    if (!targetTabId) {
      sendResponse({ ok: false, tabId: null, sessionId: sid, error: "Could not determine browser tab for Side Panel." });
      return true;
    }
    if (sid) {
      if (!tabPanelStateByTabId.has(targetTabId)) {
        eagerSessionOnlyTabIds.add(targetTabId);
      }
      updateTabPanelState(targetTabId, { sessionId: sid });
    }
    let openPromise = null;
    let syncOpenError = null;
    try {
      if (chrome.sidePanel?.setOptions) {
        Promise.resolve(
          chrome.sidePanel.setOptions({
            tabId: targetTabId,
            path: `sidepanel.html?tabId=${targetTabId}`,
            enabled: true,
          }),
        ).catch(() => {});
        configuredSidePanelTabIds.add(targetTabId);
      }
      if (chrome.sidePanel?.open) {
        openPromise = Promise.resolve(chrome.sidePanel.open({ tabId: targetTabId }));
      }
    } catch (err) {
      syncOpenError = err?.message || String(err);
    }
    (async () => {
      try {
        await Promise.all([restoreSessionState(), ensureLocalStateLoaded()]);
        eagerSessionOnlyTabIds.delete(targetTabId);
        if (sid) {
          const inlineRec = chromeSessions.get(sid);
          if (inlineRec) {
            const wasInlineOnly = Boolean(inlineRec.isInlineOnly);
            inlineRec.isInlineOnly = false;
            inlineRec.interactionMode = "agent";
            inlineRec.updatedAt = Date.now();
            if (wasInlineOnly) {
              inlineRec.needsSidePanelPromptReload = true;
            }
            clearInlineSessionBySessionId(sid);
            markChromeSessionDirty(sid);
            await flushChromeSessionsNow();
            if (wasInlineOnly) {
              broadcastToSidePanels({
                type: "sidepanel:sessionsUpdated",
                sessions: getChromeSessionsSummaryList(),
              });
            }
          } else {
            clearInlineSessionBySessionId(sid);
          }
          updateTabPanelState(targetTabId, { sessionId: sid, interactionMode: "agent" });
        }
        if (syncOpenError) {
          sendResponse({ ok: false, tabId: targetTabId, sessionId: sid, error: syncOpenError });
          return;
        }
        if (openPromise) {
          try {
            await openPromise;
          } catch (err) {
            sendResponse({
              ok: false,
              tabId: targetTabId,
              sessionId: sid,
              error: err?.message || String(err) || "Could not open Side Panel.",
            });
            return;
          }
        }
        if (sid) {
          broadcastToSidePanels(
            {
              type: "sidepanel:loadSessionFromInline",
              tabId: targetTabId,
              sessionId: sid,
            },
            { tabId: targetTabId },
          );
        }
        sendResponse({ ok: true, tabId: targetTabId, sessionId: sid });
      } catch (err) {
        sendResponse({ ok: false, tabId: targetTabId, sessionId: sid, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  // Legacy Popup & Bridge Status RPCs
  if (msg.type === "popup:getStatus" || msg.type === "sidepanel:getBridgeStatus") {
    buildPopupStatus().then(sendResponse);
    return true;
  }
  if (msg.type === "popup:reconnect" || msg.type === "sidepanel:reconnect") {
    (async () => {
      if (nativePort) {
        try {
          nativePort.disconnect();
        } catch {}
        nativePort = null;
      }
      reconnectAttempt = 0;
      await connectNativeBridge();
      sendResponse(await buildPopupStatus());
    })();
    return true;
  }
  if (msg.type === "popup:finishAll" || msg.type === "sidepanel:finishAll") {
    (async () => {
      await cancelActiveAgentTurns();
      await rpcHandlers.finalizeSession({
        sessionId: "*",
        closeScratchTabs: Boolean(msg.closeScratchTabs),
        detachAll: true,
      });
      broadcastToSidePanels({ type: "sidepanel:tabsChanged" });
      sendResponse(await buildPopupStatus());
    })();
    return true;
  }
  if (msg.type === "sidepanel:closeAgentTabs") {
    (async () => {
      await rpcHandlers.finalizeSession({
        sessionId: "*",
        closeScratchTabs: true,
        detachAll: false,
      });
      broadcastToSidePanels({ type: "sidepanel:tabsChanged" });
      sendResponse(await buildPopupStatus());
    })();
    return true;
  }

  // Side Panel Bootstrap & Per-Tab State / Agent RPCs
  if (msg.type === "sidepanel:setTabState") {
    (async () => {
      await restoreSessionState();
      const reqTabId = Number.isInteger(Number(msg.tabId)) && Number(msg.tabId) > 0 ? Number(msg.tabId) : null;
      const saved = reqTabId ? updateTabPanelState(reqTabId, msg.state || msg.payload || {}) : null;
      sendResponse({ ok: true, tabState: saved });
    })();
    return true;
  }

  if (msg.type === "sidepanel:init") {
    (async () => {
      await Promise.all([restoreSessionState(), ensureLocalStateLoaded()]);
      const reqTabId = Number.isInteger(Number(msg.tabId)) && Number(msg.tabId) > 0 ? Number(msg.tabId) : null;
      const [bridgeStatus, tabs, shortcuts, schedules, agentStatus] = await Promise.all([
        buildPopupStatus(),
        buildAllTabsSnapshot().catch(() => []),
        getStoredShortcuts(),
        getScheduledTasks(),
        callNativeAgentRpc("agent.getStatus", { warm: true }, 15_000).catch((err) => ({
          ok: false,
          error: err?.message || String(err),
        })),
      ]);
      const rawTabState = reqTabId ? tabPanelStateByTabId.get(reqTabId) || null : null;
      const tabState = rawTabState
        ? { ...rawTabState, interactionMode: rawTabState.interactionMode || "agent" }
        : null;
      if (reqTabId && tabState?.sessionId) {
        syncPortMetaSessionForTab(reqTabId, tabState.sessionId, { explicit: false });
      }
      const boundSession =
        tabState?.sessionId && chromeSessions.has(tabState.sessionId)
          ? chromeSessions.get(tabState.sessionId)
          : null;
      const allActiveTurns = Array.from(activeTurnByRequest.values())
        .filter((t) => !t.isInlineAsk)
        .map((t) => buildActiveTurnSnapshot(t));
      const activeTurns = reqTabId
        ? allActiveTurns.filter(
            (t) =>
              (tabState?.sessionId && t.sessionId && t.sessionId === tabState.sessionId) ||
              (t.tabId === reqTabId && (!t.sessionId || t.sessionId === tabState?.sessionId)),
          )
        : allActiveTurns;
      const activeReqIds = new Set(activeTurns.map((t) => t.requestId));
      const allPendingPerms = Array.from(pendingPermissionRequests.values());
      const pendingPermissions = reqTabId
        ? allPendingPerms.filter(
            (p) =>
              (p.requestId && activeReqIds.has(p.requestId)) ||
              (tabState?.sessionId && p.sessionId && p.sessionId === tabState.sessionId) ||
              (p.tabId === reqTabId && (!p.sessionId || p.sessionId === tabState?.sessionId)),
          )
        : allPendingPerms;
      const pickerSnap = getPickerSnapshot();
      const scopedPicker =
        reqTabId && pickerSnap.active && Number(pickerSnap.tabId) !== reqTabId
          ? { active: false, tabId: null }
          : pickerSnap;
      const reqTabInfo = reqTabId ? tabs.find((t) => Number(t.tabId) === reqTabId) : null;
      const reqTabBlocked = reqTabInfo?.url ? getSitePolicyForUrl(reqTabInfo.url) === "block" : false;
      const rawSelEntry = reqTabId ? liveSelectionByTabId.get(reqTabId) : null;
      if (reqTabBlocked && reqTabId) liveSelectionByTabId.delete(reqTabId);
      const initialSelection = !reqTabBlocked && rawSelEntry?.text ? rawSelEntry.text : "";
      sendResponse({
        ok: true,
        boundTabId: reqTabId,
        defaultInteractionMode: "agent",
        tabState,
        boundSession,
        initialSelection,
        bridgeStatus,
        tabs,
        lastFocusedWindowId: bridgeStatus.lastFocusedWindowId ?? lastFocusedWindowId,
        sessions: getChromeSessionsSummaryList(),
        shortcuts,
        schedules,
        agentStatus,
        sitePermissions: getSitePermissionsSnapshot(),
        settings: { ...extensionSettings },
        activityLog: browserActivityLog.slice(),
        recording: getRecordingSnapshot(),
        picker: scopedPicker,
        activeTurns,
        pendingPermissions,
      });
    })();
    return true;
  }

  if (msg.type === "sidepanel:previewPageContext") {
    (async () => {
      await ensureLocalStateLoaded();
      let tid = msg.tabId ? Number(msg.tabId) : null;
      if (!tid) {
        try {
          const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
          if (active?.id) tid = active.id;
        } catch {}
      }
      if (!tid) {
        sendResponse({ ok: false, error: "No active browser tab found." });
        return;
      }
      const context = await extractReadableTabContext(tid, {
        maxChars: Math.max(500, Math.min(12_000, Number(msg.maxChars) || 4000)),
      });
      if (!context) {
        sendResponse({ ok: false, error: "Unable to inspect this tab." });
        return;
      }
      sendResponse({ ok: true, context });
    })().catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (msg.type === "sidepanel:getSitePermissions") {
    ensureLocalStateLoaded()
      .then(() => sendResponse({ ok: true, permissions: getSitePermissionsSnapshot() }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (msg.type === "sidepanel:setSitePermission") {
    setSitePermissionForHost(msg.host, msg.policy)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (msg.type === "sidepanel:getSettings") {
    ensureLocalStateLoaded()
      .then(() => sendResponse({ ok: true, settings: { ...extensionSettings } }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (msg.type === "sidepanel:saveSettings") {
    saveExtensionSettings(msg.settings || msg.payload || {})
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (msg.type === "sidepanel:clearActivity") {
    browserActivityLog.length = 0;
    broadcastToSidePanels({ type: "sidepanel:browserActivityCleared", activityLog: [] });
    sendResponse({ ok: true, activityLog: [] });
    return true;
  }

  if (msg.type === "sidepanel:startRecording") {
    startDemonstrationRecording(msg.payload || {})
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err), code: err?.code }));
    return true;
  }

  if (msg.type === "sidepanel:stopRecording") {
    stopDemonstrationRecording(msg.payload || {})
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (msg.type === "sidepanel:getRecordingState") {
    sendResponse({ ok: true, recording: getRecordingSnapshot() });
    return true;
  }

  if (msg.type === "recorder:step") {
    const res = appendRecordedStep(msg.step || {}, sender?.tab?.id || null);
    sendResponse(res);
    return true;
  }

  if (msg.type === "sidepanel:startElementPicker") {
    startElementPicker(msg.payload || {})
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err), code: err?.code }));
    return true;
  }

  if (msg.type === "sidepanel:cancelElementPicker") {
    cancelElementPicker()
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (msg.type === "picker:elementSelected") {
    const pickerSenderTabId = sender?.tab?.id ?? null;
    if (!pickerState.active || (pickerSenderTabId != null && Number(pickerSenderTabId) !== Number(pickerState.tabId))) {
      sendResponse({ ok: false, ignored: true });
      return true;
    }
    const targetTabId = pickerSenderTabId ?? pickerState.tabId ?? null;
    pickerState = { active: false, tabId: null, startedAt: 0 };
    const picker = getPickerSnapshot();
    const rawEl = msg.element && typeof msg.element === "object" ? msg.element : null;
    const normUrl = rawEl ? String(rawEl.url || rawEl.pageUrl || "").trim() : "";
    const normTitle = rawEl ? String(rawEl.title || rawEl.pageTitle || "").trim() : "";
    const element = rawEl
      ? {
          ...rawEl,
          tabId: targetTabId,
          url: normUrl,
          pageUrl: normUrl,
          title: normTitle,
          pageTitle: normTitle,
        }
      : null;
    if (element) {
      const selLabel = element.selector || element.tagName || "element";
      recordBrowserActivity({
        kind: "element",
        title: `Picked element ${selLabel}`,
        detail: element.title || element.url || selLabel,
        tabId: targetTabId,
        source: "sidepanel",
      });
      broadcastToSidePanels(
        {
          type: "sidepanel:elementPicked",
          element,
          picker,
          tabId: targetTabId,
        },
        { tabId: targetTabId },
      );
    } else {
      broadcastToSidePanels(
        {
          type: "sidepanel:pickerState",
          picker,
          tabId: targetTabId,
        },
        { tabId: targetTabId },
      );
    }
    sendResponse({ ok: true, picker });
    return true;
  }

  if (msg.type === "picker:canceled") {
    const pickerSenderTabId = sender?.tab?.id ?? null;
    if (!pickerState.active || (pickerSenderTabId != null && Number(pickerSenderTabId) !== Number(pickerState.tabId))) {
      sendResponse({ ok: false, ignored: true });
      return true;
    }
    const targetTabId = pickerSenderTabId ?? pickerState.tabId ?? null;
    pickerState = { active: false, tabId: null, startedAt: 0 };
    const picker = getPickerSnapshot();
    broadcastToSidePanels(
      {
        type: "sidepanel:pickerState",
        picker,
        tabId: targetTabId,
      },
      { tabId: targetTabId },
    );
    sendResponse({ ok: true, picker });
    return true;
  }

  if (msg.type === "sidepanel:listTabs") {
    buildAllTabsSnapshot()
      .then((tabs) => sendResponse({ ok: true, tabs }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (msg.type === "sidepanel:captureScreenshot") {
    captureVisibleTabPng(msg.windowId)
      .then((shot) => sendResponse({ ok: true, ...shot }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (msg.type === "sidepanel:sendPrompt") {
    runSidePanelPrompt(msg.payload || {})
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err), code: err?.code }));
    return true;
  }

  if (msg.type === "sidepanel:cancelPrompt") {
    let cancelSid = msg.sessionId || null;
    let cancelReqId = msg.requestId || null;
    if (!cancelReqId && cancelSid) {
      for (const [reqId, t] of activeTurnByRequest.entries()) {
        if (t && !t.isInlineAsk && t.sessionId === cancelSid) {
          cancelReqId = reqId;
          break;
        }
      }
    } else if (cancelReqId && !cancelSid) {
      cancelSid = activeTurnByRequest.get(cancelReqId)?.sessionId || null;
    }
    callNativeAgentRpc(
      "agent.cancel",
      {
        sessionId: cancelSid,
        requestId: cancelReqId,
      },
      8_000,
    )
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (msg.type === "sidepanel:respondPermission") {
    const permId = msg.permRequestId ? String(msg.permRequestId) : "";
    const perm = permId ? pendingPermissionRequests.get(permId) || null : null;
    if (permId) {
      pendingPermissionRequests.delete(permId);
      broadcastToSidePanels(
        {
          type: "sidepanel:agentEvent",
          payload: {
            event: "permission_resolved",
            permRequestId: msg.permRequestId,
            requestId: perm?.requestId || null,
            sessionId: perm?.sessionId || null,
            tabId: perm?.tabId || null,
          },
        },
        { tabId: perm?.tabId || null, sessionId: perm?.sessionId || null },
      );
    }
    callNativeAgentRpc(
      "agent.respondPermission",
      {
        permRequestId: msg.permRequestId,
        optionId: msg.optionId,
      },
      8_000,
    )
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (msg.type === "sidepanel:setSessionBrief") {
    (async () => {
      await ensureLocalStateLoaded();
      const sid = String(msg.sessionId || "").trim();
      if (!sid || !chromeSessions.has(sid)) {
        sendResponse({
          ok: false,
          code: -32011,
          sessionId: sid || null,
          error: "Conversation not found.",
        });
        return;
      }
      const rec = chromeSessions.get(sid);
      const brief = normalizeSessionBrief(msg.brief ?? msg.sessionBrief ?? "");
      rec.sessionBrief = brief;
      markChromeSessionDirty(sid);
      await flushChromeSessionsNow();
      broadcastToSidePanels(
        {
          type: "sidepanel:sessionBriefUpdated",
          sessionId: sid,
          brief,
          sessionBrief: brief,
        },
        { sessionId: sid },
      );
      broadcastToSidePanels({
        type: "sidepanel:sessionsUpdated",
        sessions: getChromeSessionsSummaryList(),
      });
      sendResponse({
        ok: true,
        sessionId: sid,
        brief,
        sessionBrief: brief,
      });
    })().catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (msg.type === "sidepanel:loadSession") {
    (async () => {
      await Promise.all([restoreSessionState(), ensureLocalStateLoaded()]);
      const sid = String(msg.sessionId || "").trim();
      const reqTabId = Number.isInteger(Number(msg.tabId)) && Number(msg.tabId) > 0 ? Number(msg.tabId) : null;
      if (!sid || !chromeSessions.has(sid)) {
        sendResponse({
          ok: false,
          code: -32010,
          sessionId: sid || null,
          error:
            "Conversations created in the Antigravity Desktop App cannot be opened in Antigravity in Chrome. Start a chat here to view it in both Chrome and the Desktop App.",
        });
        return;
      }
      const localRec = chromeSessions.get(sid);
      if (!localRec || typeof localRec !== "object") {
        sendResponse({
          ok: false,
          code: -32011,
          sessionId: sid,
          retryable: false,
          error: "This conversation record is unavailable locally.",
        });
        return;
      }
      if (localRec.isInlineOnly) {
        localRec.isInlineOnly = false;
        localRec.interactionMode = "agent";
        clearInlineSessionBySessionId(sid);
        schedulePersistChromeSessions(sid);
        broadcastToSidePanels({
          type: "sidepanel:sessionsUpdated",
          sessions: getChromeSessionsSummaryList(),
        });
      }
      if (reqTabId) {
        updateTabPanelState(reqTabId, { sessionId: sid });
      }
      const findActiveSessionState = () => {
        for (const t of activeTurnByRequest.values()) {
          if (t && !t.isInlineAsk && t.sessionId === sid) {
            return {
              activeTurn: buildActiveTurnSnapshot(t),
              pendingPermissions: Array.from(pendingPermissionRequests.values()).filter(
                (p) => p && (p.requestId === t.requestId || p.sessionId === sid),
              ),
            };
          }
        }
        return null;
      };
      const inFlight = findActiveSessionState();
      if (inFlight) {
        sendResponse({
          ok: true,
          session: { ...localRec, messages: [...(localRec.messages || [])] },
          activeTurn: inFlight.activeTurn,
          pendingPermissions: inFlight.pendingPermissions,
        });
        return;
      }
      let liveLoadError = null;
      let liveLoadCode = null;
      try {
        const effectiveCwd = localRec.cwd || extensionSettings.cwd || null;
        const live = await callNativeAgentRpc(
          "agent.loadSession",
          {
            sessionId: sid,
            cwd: effectiveCwd,
            systemPromptAppend: buildSidePanelSystemPromptAppend({
              customInstructions: extensionSettings.customInstructions,
              isInlineAsk: false,
            }),
          },
          18_000,
        );
        const startedDuringLoad = findActiveSessionState();
        const latestRec = chromeSessions.get(sid);
        if (!latestRec || typeof latestRec !== "object") {
          sendResponse({
            ok: false,
            code: -32011,
            deleted: true,
            retryable: false,
            sessionId: sid,
            error: "This conversation was deleted while loading.",
          });
          return;
        }
        if (startedDuringLoad) {
          sendResponse({
            ok: true,
            session: { ...latestRec, messages: [...(latestRec.messages || [])] },
            activeTurn: startedDuringLoad.activeTurn,
            pendingPermissions: startedDuringLoad.pendingPermissions,
          });
          return;
        }
        if (latestRec.needsSidePanelPromptReload) {
          delete latestRec.needsSidePanelPromptReload;
          schedulePersistChromeSessions(sid);
        }
        if (live?.ok && Array.isArray(live.messages) && live.messages.length > 0) {
          const localUserMsgs = (latestRec.messages || []).filter((m) => m && m.role === "user");
          let userTurnIdx = 0;
          const cleanedMessages = live.messages.map((m) => {
            if (m.role === "user") {
              const matchedAttachments = localUserMsgs[userTurnIdx]?.attachments || [];
              userTurnIdx++;
              return {
                ...m,
                text: stripInjectedBrowserContext(m.text),
                attachments: matchedAttachments,
              };
            }
            return {
              ...m,
              attachments: [],
            };
          });
          latestRec.messages = cleanedMessages;
          if (live.title) latestRec.title = live.title;
          schedulePersistChromeSessions(sid);
        }
      } catch (err) {
        liveLoadError = err?.message || String(err);
        liveLoadCode = typeof err?.code === "number" ? err.code : -32000;
      }
      const finalRec = chromeSessions.get(sid);
      if (!finalRec || typeof finalRec !== "object") {
        sendResponse({
          ok: false,
          code: -32011,
          deleted: true,
          retryable: false,
          sessionId: sid,
          error: "This conversation is no longer available locally.",
        });
        return;
      }
      const localMessages = Array.isArray(finalRec.messages) ? [...finalRec.messages] : [];
      if (liveLoadError && localMessages.length === 0) {
        sendResponse({
          ok: false,
          code: liveLoadCode ?? -32000,
          retryable: true,
          sessionId: sid,
          error: liveLoadError,
        });
        return;
      }
      sendResponse({
        ok: true,
        session: { ...finalRec, messages: localMessages },
        activeTurn: null,
        pendingPermissions: [],
        ...(liveLoadError ? { degraded: true, syncError: liveLoadError, code: liveLoadCode } : {}),
      });
    })().catch((err) =>
      sendResponse({
        ok: false,
        code: typeof err?.code === "number" ? err.code : -32000,
        retryable: true,
        error: err?.message || String(err),
      }),
    );
    return true;
  }

  if (msg.type === "sidepanel:deleteSession") {
    (async () => {
      await Promise.all([restoreSessionState(), ensureLocalStateLoaded()]);
      const sid = String(msg.sessionId || "").trim();
      chromeSessions.delete(sid);
      lastSentContextHashBySession.delete(sid);
      dirtyChromeSessionIds.delete(sid);
      clearInlineSessionBySessionId(sid);
      let clearedTabState = false;
      for (const [tid, st] of tabPanelStateByTabId.entries()) {
        if (st && st.sessionId === sid) {
          tabPanelStateByTabId.set(tid, { ...st, sessionId: null, updatedAt: Date.now() });
          clearedTabState = true;
        }
      }
      if (sid) {
        const canceledReqIds = new Set();
        for (const [reqId, t] of Array.from(activeTurnByRequest.entries())) {
          if (t && !t.isInlineAsk && t.sessionId === sid) {
            canceledReqIds.add(reqId);
            if (nativePort) {
              callNativeAgentRpc("agent.cancel", { sessionId: sid, requestId: reqId }, 5_000).catch(() => {});
            }
          }
        }
        for (const [permId, perm] of Array.from(pendingPermissionRequests.entries())) {
          if (perm && (perm.sessionId === sid || (perm.requestId && canceledReqIds.has(perm.requestId)))) {
            pendingPermissionRequests.delete(permId);
          }
        }
        for (const port of sidepanelPorts) {
          const meta = sidepanelPortMeta.get(port);
          if (meta && (meta.sessionId === sid || getEffectivePortSessionId(meta) === sid)) {
            meta.sessionId = null;
            meta.sessionExplicit = true;
          }
        }
      }
      if (clearedTabState) persistTabPanelStates().catch(() => {});
      await flushChromeSessionsNow();
      if (sid && nativePort) {
        callNativeAgentRpc("agent.deleteSession", { sessionId: sid }, 5_000).catch(() => {});
      }
      const sessions = getChromeSessionsSummaryList();
      broadcastToSidePanels({
        type: "sidepanel:sessionsUpdated",
        sessions,
      });
      if (sid) {
        broadcastToSidePanels({
          type: "sidepanel:sessionDeleted",
          sessionId: sid,
        });
      }
      sendResponse({ ok: true, sessions });
    })();
    return true;
  }

  if (msg.type === "sidepanel:openLocalFile") {
    const fileUrl = String(msg.fileUrl || "").trim();
    if (!/^file:\/\//i.test(fileUrl)) {
      sendResponse({ ok: false, error: "Invalid file:// URL" });
      return false;
    }
    callNativeAgentRpc("agent.openLocalFile", { fileUrl }, 8_000)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (msg.type === "sidepanel:openInDesktopApp") {
    const sid = msg.sessionId ? String(msg.sessionId).trim() : null;
    const rec = sid && chromeSessions.has(sid) ? chromeSessions.get(sid) : null;
    callNativeAgentRpc(
      "agent.openInDesktopApp",
      {
        sessionId: sid,
        title: rec?.title || null,
        cwd: rec?.cwd || extensionSettings.cwd || null,
      },
      8_000,
    )
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (msg.type === "sidepanel:setConfig") {
    const cfgPayload = msg.payload || {};
    if (cfgPayload.sessionId && cfgPayload.permissionMode && chromeSessions.has(cfgPayload.sessionId)) {
      chromeSessions.get(cfgPayload.sessionId).permissionMode = cfgPayload.permissionMode;
      schedulePersistChromeSessions(cfgPayload.sessionId);
    }
    callNativeAgentRpc("agent.setConfig", cfgPayload, 8_000)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (msg.type === "sidepanel:groupTabsNow") {
    rpcHandlers
      .groupTabs(msg.payload || {})
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  // Shortcuts & Scheduled Tasks RPCs
  if (msg.type === "sidepanel:saveShortcut") {
    saveCustomShortcut(msg.payload || {})
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }
  if (msg.type === "sidepanel:deleteShortcut") {
    deleteCustomShortcut(msg.payload || {})
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }
  if (msg.type === "sidepanel:saveSchedule") {
    saveScheduledTask(msg.payload || {})
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }
  if (msg.type === "sidepanel:deleteSchedule") {
    deleteScheduledTask(msg.payload || {})
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }
  if (msg.type === "sidepanel:runScheduleNow") {
    executeScheduledTask(msg.id)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  return false;
});

// Watchdog & Scheduled Task Alarms
chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (!alarm?.name) return;
  if (alarm.name === KEEPALIVE_ALARM) {
    ensureOffscreenKeepalive();
    if (!nativePort) {
      connectNativeBridge();
    }
    return;
  }
  if (alarm.name.startsWith(SCHEDULE_ALARM_PREFIX)) {
    const taskId = alarm.name.slice(SCHEDULE_ALARM_PREFIX.length);
    executeScheduledTask(taskId).catch(() => {});
  }
});

chrome.runtime.onInstalled.addListener(() => {
  configureSidePanelBehavior();
  setupContextMenus();
  ensureOffscreenKeepalive();
  connectNativeBridge();
  syncScheduleAlarms().catch(() => {});
  injectSelectionPopupIntoExistingTabs().catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  configureSidePanelBehavior();
  setupContextMenus();
  ensureOffscreenKeepalive();
  connectNativeBridge();
  syncScheduleAlarms().catch(() => {});
  injectSelectionPopupIntoExistingTabs().catch(() => {});
});

// Immediate boot initialization
(async () => {
  await configureSidePanelBehavior();
  setupContextMenus();
  await restoreSessionState();
  await ensureLocalStateLoaded();
  injectSelectionPopupIntoExistingTabs().catch(() => {});
  await resolveLastFocusedWindowId().catch(() => {});
  await ensureOffscreenKeepalive();
  await connectNativeBridge();
  await syncScheduleAlarms().catch(() => {});
})();
