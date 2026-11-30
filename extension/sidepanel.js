// Antigravity in Chrome — Warm Editorial Alabaster Light & Obsidian Dark Side Panel

const THEME_STORAGE_KEY = "agSidePanelThemeV2";

function normalizeThemeChoice(choice) {
  return choice === "system" || choice === "dark" || choice === "light" ? choice : "light";
}

function readCachedThemeChoice() {
  try {
    return normalizeThemeChoice(globalThis.localStorage?.getItem?.(THEME_STORAGE_KEY));
  } catch {
    return "light";
  }
}

let activeThemePreference = readCachedThemeChoice();

function applyTheme(themeChoice = activeThemePreference) {
  const pref = normalizeThemeChoice(themeChoice);
  activeThemePreference = pref;
  let resolved = pref;
  if (pref === "system") {
    resolved = globalThis.matchMedia?.("(prefers-color-scheme: light)")?.matches ? "light" : "dark";
  }
  globalThis.document?.documentElement?.setAttribute?.("data-theme", resolved);
  try {
    globalThis.localStorage?.setItem?.(THEME_STORAGE_KEY, pref);
  } catch {}
  const segEl = globalThis.document?.getElementById?.("theme-segmented");
  if (segEl) {
    for (const btn of segEl.querySelectorAll(".seg-btn")) {
      btn.classList.toggle("active", btn.dataset.themeChoice === pref);
    }
  }
}

// Synchronously apply cached theme before bootstrap() so opening never flashes Dark -> Light -> Dark
applyTheme(activeThemePreference);

globalThis.matchMedia?.("(prefers-color-scheme: light)")?.addEventListener?.("change", () => {
  if (activeThemePreference === "system") applyTheme("system");
});

const hasExtensionRuntime = Boolean(globalThis.chrome?.runtime?.id);
const BOUND_TAB_ID = (() => {
  try {
    const raw = new URLSearchParams(globalThis.location?.search || "").get("tabId");
    const n = Number(raw);
    return Number.isInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
})();

async function sendRuntimeMessage(msg) {
  if (!hasExtensionRuntime || !chrome.runtime?.sendMessage) {
    return { ok: false, error: "Extension runtime unavailable" };
  }
  return await chrome.runtime.sendMessage(msg);
}

let tabStatePersistTimer = null;
function syncTabPanelState(patch = {}, immediate = false) {
  if (!BOUND_TAB_ID || !hasExtensionRuntime) return;
  state.interactionMode = "agent";
  const sendNow = () => {
    sendRuntimeMessage({
      type: "sidepanel:setTabState",
      tabId: BOUND_TAB_ID,
      state: {
        sessionId: state.currentSessionId || null,
        includeActiveTab: Boolean(state.includeActiveTab),
        draftText: promptInput ? promptInput.value || "" : "",
        ...patch,
        interactionMode: "agent",
      },
    }).catch(() => {});
  };
  if (tabStatePersistTimer) {
    clearTimeout(tabStatePersistTimer);
    tabStatePersistTimer = null;
  }
  if (immediate) {
    sendNow();
  } else {
    tabStatePersistTimer = setTimeout(() => {
      tabStatePersistTimer = null;
      sendNow();
    }, 220);
  }
}

const state = {
  currentSessionId: null,
  sessionTitle: "New thread",
  sessionBrief: "",
  interactionMode: "agent", // Always Task mode
  permissionMode: "auto", // Official ACP mode: "auto" | "default" | "accept-edits" | "plan"
  modelId: "gemini-4-carbon-medium",
  thoughtLevel: "medium", // "low" | "medium" | "high" | "xhigh"
  userSelectedModel: false,
  models: [
    { modelId: "gemini-4-neon-high", name: "Gemini 4 Neon (High)" },
    { modelId: "gemini-4-neon-xhigh", name: "Gemini 4 Neon (XHigh)" },
    { modelId: "gemini-4-neon-medium", name: "Gemini 4 Neon (Medium)" },
    { modelId: "gemini-4-neon-low", name: "Gemini 4 Neon (Low)" },
    { modelId: "gemini-4-carbon-medium", name: "Gemini 4 Carbon (Medium)" },
    { modelId: "gemini-4-carbon-high", name: "Gemini 4 Carbon (High)" },
    { modelId: "gemini-4-carbon-low", name: "Gemini 4 Carbon (Low)" },
    { modelId: "gemini-4-argon-medium", name: "Gemini 4 Argon (Medium)" },
    { modelId: "gemini-4-argon-high", name: "Gemini 4 Argon (High)" },
    { modelId: "gemini-4-argon-low", name: "Gemini 4 Argon (Low)" },
    { modelId: "gemini-4-hydrogen-high", name: "Gemini 4 Hydrogen (High)" },
    { modelId: "gemini-4-hydrogen-xhigh", name: "Gemini 4 Hydrogen (XHigh)" },
    { modelId: "gemini-4-hydrogen-medium", name: "Gemini 4 Hydrogen (Medium)" },
    { modelId: "gemini-4-hydrogen-low", name: "Gemini 4 Hydrogen (Low)" },
    { modelId: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" },
    { modelId: "gemini-pro-orchestrator", name: "Orchestrator (Carbon)" },
    { modelId: "gemini-pro-orchestrator-argon", name: "Orchestrator (Argon)" },
    { modelId: "gemini-3.8-flash-high", name: "Gemini 3.8 Flash (High)" },
    { modelId: "gemini-3.8-flash-medium", name: "Gemini 3.8 Flash (Medium)" },
    { modelId: "gemini-3.8-flash-low", name: "Gemini 3.8 Flash (Low)" },
    { modelId: "claude-sonnet-4-6", name: "Claude Sonnet 4.6 (Thinking)" },
    { modelId: "claude-opus-4-6-thinking", name: "Claude Opus 4.6 (Thinking)" },
    { modelId: "gpt-oss-120b-medium", name: "GPT-OSS 120B (Medium)" },
  ],
  running: false,
  activeRequestId: null,
  managedRequestId: null,
  includeActiveTab: true,
  activeTab: null,
  allTabs: [],
  mentionedTabIds: new Set(),
  pickedElements: [], // [{ id, tagName, selector, label, role, rect, text, htmlSnippet, styles, url, title }]
  screenshot: null, // { dataUrl, base64 }
  attachedFiles: [], // [{ id, name, mimeType, kind: "image"|"file", dataUrl?, base64?, textContent?, size }]
  liveSelection: "",
  dismissedSelectionText: "",
  annotationCount: 0,
  sitePermissions: {},
  confirmedHostsForSession: new Set(),
  settings: {
    cwd: "",
    customInstructions: "",
    theme: readCachedThemeChoice(),
    defaultApprovalMode: "auto",
    inlineSelectionPopup: true,
  },
  activityLog: [],
  recording: {
    active: false,
    stepCount: 0,
    maxActions: 120,
    steps: [],
  },
  picker: {
    active: false,
    tabId: null,
  },
  kbActiveIndex: 0,
  sessions: [],
  historyFilter: "",
  shortcuts: { builtin: [], custom: [] },
  agySkills: [],
  schedules: [],
  dueTasks: [],
  bridgeStatus: null,
  agentStatus: null,
  schedInterval: 60,
  schedMode: "agent",
  customScMode: "agent",
  drawerScMode: "agent",
};

const SVG = {
  sparkle: `<svg viewBox="0 0 32 32" width="21" height="21" aria-hidden="true"><use href="#gemini-spark-4c"/></svg>`,
  chevronDown: `<svg viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><path d="M5.5 7.75L10 12.25l4.5-4.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  check: `<svg class="model-option-check" viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><path d="M4.5 10.5l3.7 3.7 7.3-7.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  spinner: `<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M10 3a7 7 0 1 1-4.95 2.05" stroke-linecap="round"/></svg>`,
  checkSmall: `<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.85" aria-hidden="true"><path d="M4.5 10.5l3.6 3.6 7.4-7.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  alertSmall: `<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M10 6.5v4M10 13.5h.01" stroke-linecap="round"/></svg>`,
  closeXs: `<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.85" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" stroke-linecap="round"/></svg>`,
  globeXs: `<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.65" aria-hidden="true"><circle cx="10" cy="10" r="7.2"/><path d="M3 10h14M10 2.8c2 2 3.1 4.5 3.1 7.2S12 15.2 10 17.2c-2-2-3.1-4.5-3.1-7.2S8 4.8 10 2.8Z"/></svg>`,
  imageXs: `<svg viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><rect x="2.8" y="4" width="14.4" height="12" rx="2.2"/><circle cx="7.4" cy="8.4" r="1.3"/><path d="M17.2 13l-3.6-3.6L7.8 15.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  fileXs: `<svg viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M6 3.5h5.5L15.5 7.5v9a1.5 1.5 0 0 1-1.5 1.5H6a1.5 1.5 0 0 1-1.5-1.5v-11A1.5 1.5 0 0 1 6 3.5Z"/><path d="M11.2 3.5v4.2h4.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  quoteXs: `<svg viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M5 7.5h4v4H6.5L5 14M11 7.5h4v4h-2.5L11 14" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  targetXs: `<svg viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="10" cy="10" r="5.5"/><path d="M10 2.5v2.2M10 15.3v2.2M2.5 10h2.2M15.3 10h2.2" stroke-linecap="round"/></svg>`,
  copySm: `<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="6.8" y="6.8" width="9.4" height="9.4" rx="2"/><path d="M4.2 12.8V5.2a1.8 1.8 0 0 1 1.8-1.8h7.6" stroke-linecap="round"/></svg>`,
  retrySm: `<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M15.8 7.5A6 6 0 1 0 16 12.2M16 4v3.8h-3.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  openExtSm: `<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M11.5 4.5h4v4M15.5 4.5L8.5 11.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 5.5H5.8A1.8 1.8 0 0 0 4 7.3v6.9A1.8 1.8 0 0 0 5.8 16h6.9a1.8 1.8 0 0 0 1.8-1.8V11" stroke-linecap="round"/></svg>`,
  slashSm: `<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M5.5 3.8h9a1 1 0 0 1 1 1v12l-5.5-3.3L4.5 16.8v-12a1 1 0 0 1 1-1Z" stroke-linejoin="round"/></svg>`,
  threadSm: `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z"/></svg>`,
};

const MODEL_FAMILY_ICONS = {
  orchestrator: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4l8 4-8 4-8-4Z"/><path d="M4 12l8 4 8-4"/><path d="M4 16l8 4 8-4"/></svg>`,
  flash: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M13 3L5.5 13.5H12L11 21L18.5 10.5H12Z"/></svg>`,
  neon: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2Z"/></svg>`,
  hydrogen: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="2"/><ellipse cx="12" cy="12" rx="9" ry="3.8" transform="rotate(42 12 12)"/><ellipse cx="12" cy="12" rx="9" ry="3.8" transform="rotate(-42 12 12)"/></svg>`,
  carbon: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 3 19.5 7.5 19.5 16.5 12 21 4.5 16.5 4.5 7.5"/><circle cx="12" cy="12" r="1.5"/></svg>`,
  argon: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.2"/><circle cx="12" cy="12" r="3.4"/></svg>`,
  claude: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v16M5.1 8l13.8 8M18.9 8L5.1 16"/></svg>`,
  gpt: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.2"/><path d="M12 3.8v4.2M19.1 7.9l-3.6 2.1M19.1 16.1l-3.6-2.1M12 20.2V16M4.9 16.1l3.6-2.1M4.9 7.9l3.6 2.1"/></svg>`,
};

function getModelFamilyIconSvg(familyId = "", name = "") {
  const key = `${familyId} ${name}`.toLowerCase();
  if (key.includes("orchestrator")) return MODEL_FAMILY_ICONS.orchestrator;
  if (key.includes("flash")) return MODEL_FAMILY_ICONS.flash;
  if (key.includes("hydrogen")) return MODEL_FAMILY_ICONS.hydrogen;
  if (key.includes("carbon")) return MODEL_FAMILY_ICONS.carbon;
  if (key.includes("argon")) return MODEL_FAMILY_ICONS.argon;
  if (key.includes("neon")) return MODEL_FAMILY_ICONS.neon;
  if (key.includes("claude")) return MODEL_FAMILY_ICONS.claude;
  if (key.includes("gpt") || key.includes("openai")) return MODEL_FAMILY_ICONS.gpt;
  return MODEL_FAMILY_ICONS.neon;
}

// DOM References
const appShellEl = document.getElementById("app-shell");
const dropzoneOverlay = document.getElementById("dropzone-overlay");

const historyBtn = document.getElementById("history-btn");
const modelMenuBtn = document.getElementById("model-menu-btn");
const modelCurrentLabelEl = document.getElementById("model-current-label");
const modelEffortTagEl = document.getElementById("model-effort-tag");
const workspaceMiniTagEl = document.getElementById("workspace-mini-tag");
const headerTitleEl = document.getElementById("header-title");

const bridgeStatusPill = document.getElementById("bridge-status-pill");
const bridgePillText = document.getElementById("bridge-pill-text");
const headerOpenAppBtn = document.getElementById("header-open-app-btn");
const settingsBtn = document.getElementById("settings-btn");
const settingsWorkspaceDotEl = document.getElementById("settings-workspace-dot");
const newChatBtn = document.getElementById("new-chat-btn");

const modelPopover = document.getElementById("model-popover");
const modelOptionsListEl = document.getElementById("model-options-list") || document.getElementById("model-list");
const thoughtLevelSectionEl = document.getElementById("thought-level-section");
const thoughtLevelSegmentedEl = document.getElementById("thought-level-segmented");
const permissionSegmentedEl = document.getElementById("permission-segmented");
const popoverWorkspaceRowEl = document.getElementById("popover-workspace-row");
const bridgeReconnectRow = document.getElementById("bridge-reconnect-row") || document.getElementById("popover-bridge-row");
const bridgeLabelEl = document.getElementById("bridge-label");
const bridgeStatusBtn = document.getElementById("bridge-status-btn");

const settingsPopover = document.getElementById("settings-popover");
const closeSettingsBtn = document.getElementById("close-settings-btn");
const settingsSavedStatusEl = document.getElementById("settings-saved-status");
const settingsCurrentHostEl = document.getElementById("settings-current-host");
const sitePolicySegmentedEl = document.getElementById("site-policy-segmented");
const configuredSitesListEl = document.getElementById("configured-sites-list");
const settingsApprovalSegmentedEl = document.getElementById("settings-approval-segmented");
const settingsApprovalHintEl = document.getElementById("settings-approval-hint");
const settingsSchedulesListEl = document.getElementById("settings-schedules-list");
const settingsInlinePopupToggle = document.getElementById("settings-inline-popup-toggle");
const settingsCwdInput = document.getElementById("settings-cwd-input");
const settingsInstructionsInput = document.getElementById("settings-instructions-input");
const settingsSessionBriefInput = document.getElementById("settings-session-brief");
const settingsSessionBriefMetaEl = document.getElementById("settings-session-brief-meta");
const settingsSessionBriefHintEl = document.getElementById("settings-session-brief-hint");
const settingsSessionBriefClearBtn = document.getElementById("settings-session-brief-clear");
const themeSegmentedEl = document.getElementById("theme-segmented");
const settingsBridgeStateEl = document.getElementById("settings-bridge-state");
const settingsReconnectBtn = document.getElementById("settings-reconnect-btn");
const settingsOpenAppBtn = document.getElementById("settings-open-app-btn");
const saveSettingsBtn = document.getElementById("save-settings-btn");

const elementPickerBar = document.getElementById("element-picker-bar");
const cancelElementPickerBtn = document.getElementById("cancel-element-picker-btn");

const dueReminderBanner = document.getElementById("due-reminder-banner");
const dueReminderTitleEl = document.getElementById("due-reminder-title");
const dueReminderSubEl = document.getElementById("due-reminder-sub");
const dueRunNowBtn = document.getElementById("due-run-now-btn");
const dueSnoozeBtn = document.getElementById("due-snooze-btn");
const dueDismissBtn = document.getElementById("due-dismiss-btn");

const setupBanner = document.getElementById("setup-banner");
const setupBannerTitle = document.getElementById("setup-banner-title");
const setupBannerDesc = document.getElementById("setup-banner-desc");
const bannerReconnectBtn = document.getElementById("banner-reconnect-btn");

const historyDrawer = document.getElementById("history-drawer");
const drawerNewChatBtn = document.getElementById("drawer-new-chat-btn");
const closeHistoryBtn = document.getElementById("close-history-btn");
const openDesktopBtn = document.getElementById("open-desktop-btn");
const historySearchInput = document.getElementById("history-search-input");
const historyListEl = document.getElementById("history-list");

const chatViewport = document.getElementById("chat-viewport");
const welcomeStateEl = document.getElementById("welcome-state") || document.getElementById("welcome-view");
const greetingHeadlineEl = document.getElementById("greeting-headline");
const messagesListEl = document.getElementById("messages-list");

const fileInput = document.getElementById("file-input");
const pagePreviewPopover = document.getElementById("page-preview-popover");
const closePagePreviewBtn = document.getElementById("close-page-preview-btn");
const previewPageFaviconEl = document.getElementById("preview-page-favicon");
const previewPageGlobeEl = document.getElementById("preview-page-globe");
const previewPageTitle = document.getElementById("preview-page-title");
const previewPageUrl = document.getElementById("preview-page-url");
const previewStatsRow = document.getElementById("preview-stats-row");
const previewSitePolicyGroup = document.getElementById("preview-site-policy-group");
const previewSelectionBox = document.getElementById("preview-selection-box");
const previewSelectionText = document.getElementById("preview-selection-text");
const previewExcerptText = document.getElementById("preview-excerpt-text");

previewPageFaviconEl?.addEventListener("error", () => {
  previewPageFaviconEl.classList.add("hidden");
  previewPageGlobeEl?.classList.remove("hidden");
});

const addMenuBtn = document.getElementById("add-menu-btn");
const pickElementBtn = document.getElementById("pick-element-btn");
const addMenuPopover = document.getElementById("add-menu-popover");
const menuAttachFileBtn = document.getElementById("menu-attach-file-btn");
const screenshotBtn = document.getElementById("screenshot-btn");
const menuPickElementBtn = document.getElementById("menu-pick-element-btn");
const menuShareTabsBtn = document.getElementById("menu-share-tabs-btn");

const slashPopover = document.getElementById("slash-popover");
const slashListEl = document.getElementById("slash-list");

const tabsPopover = document.getElementById("tabs-popover");
const tabsPickerListEl = document.getElementById("tabs-picker-list");
const groupMentionedBtn = document.getElementById("group-mentioned-btn");

const composerNoticeEl = document.getElementById("composer-notice");
const composerDock = document.getElementById("composer-dock");
const composerCard = document.getElementById("composer-card");
const thinkingWave = document.getElementById("thinking-wave");
const activeTabChipEl = document.getElementById("active-tab-chip");
const inspectActiveTabBtn = document.getElementById("inspect-active-tab-btn");
const activeTabFaviconEl = document.getElementById("active-tab-favicon");
const activeTabGlobeEl = document.getElementById("active-tab-globe");
const activeTabTitleEl = document.getElementById("active-tab-title");
const activeTabPolicyDotEl = document.getElementById("active-tab-policy-dot");
const activeTabPolicyTagEl = document.getElementById("active-tab-policy-tag");
const unshareActiveTabBtn = document.getElementById("unshare-active-tab-btn") || document.getElementById("detach-tab-btn");
const reshareActiveTabBtn = document.getElementById("reshare-active-tab-btn") || document.getElementById("reshare-page-btn");

const selectionChipEl = document.getElementById("selection-chip");
const selectionChipTextEl = document.getElementById("selection-chip-text");
const dismissSelectionBtn = document.getElementById("dismiss-selection-btn");
const clearAnnotationsBtn = document.getElementById("clear-annotations-btn");
const clearAnnotationsLabelEl = document.getElementById("clear-annotations-label");
const attachmentChipsEl = document.getElementById("attachment-chips");

const promptInput = document.getElementById("prompt-input");
const approvalCycleBtn = document.getElementById("approval-cycle-btn");
const approvalInlineLabel = document.getElementById("approval-inline-label");
const sendBtn = document.getElementById("send-btn");
const sendIcon = document.getElementById("send-icon");
const stopIcon = document.getElementById("stop-icon");

let liveAssistantRefs = null;
const recentlyManagedRequestIds = new Set();
let dragDepth = 0;
let speechRecognition = null;
let isListeningVoice = false;
let hasLiveContentSelection = false;

activeTabFaviconEl?.addEventListener("error", () => {
  activeTabFaviconEl.classList.add("hidden");
  activeTabGlobeEl?.classList.remove("hidden");
});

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

function parseHost(url) {
  if (!url) return "";
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    return normalizeSiteHost(u.hostname);
  } catch {
    return "";
  }
}

function getPolicyForHost(host) {
  const perms = state.sitePermissions || {};
  for (const candidate of getHostCandidateChain(host)) {
    const rule = perms[candidate];
    if (rule === "allow" || rule === "ask" || rule === "block") {
      return rule;
    }
  }
  return "allow";
}

function getInheritedParentPolicy(host) {
  const perms = state.sitePermissions || {};
  for (const ancestor of getHostCandidateChain(host).slice(1)) {
    const rule = perms[ancestor];
    if (rule === "allow" || rule === "ask" || rule === "block") {
      return rule;
    }
  }
  return "allow";
}

function updateGreetingByTime() {
  if (!greetingHeadlineEl) return;
  const hr = new Date().getHours();
  if (hr >= 5 && hr < 12) {
    greetingHeadlineEl.textContent = "Good morning";
  } else if (hr >= 12 && hr < 18) {
    greetingHeadlineEl.textContent = "Good afternoon";
  } else {
    greetingHeadlineEl.textContent = "Good evening";
  }
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const LATEX_SYMBOL_MAP = {
  rightarrow: "→",
  to: "→",
  longrightarrow: "⟶",
  leftarrow: "←",
  gets: "←",
  longleftarrow: "⟵",
  leftrightarrow: "↔",
  Rightarrow: "⇒",
  implies: "⇒",
  Leftarrow: "⇐",
  Leftrightarrow: "⇔",
  iff: "⇔",
  uparrow: "↑",
  downarrow: "↓",
  mapsto: "↦",
  times: "×",
  cdot: "·",
  div: "÷",
  pm: "±",
  mp: "∓",
  le: "≤",
  leq: "≤",
  ge: "≥",
  geq: "≥",
  ne: "≠",
  neq: "≠",
  approx: "≈",
  equiv: "≡",
  sim: "∼",
  simeq: "≃",
  cong: "≅",
  propto: "∝",
  infty: "∞",
  partial: "∂",
  nabla: "∇",
  sum: "∑",
  prod: "∏",
  int: "∫",
  in: "∈",
  notin: "∉",
  ni: "∋",
  subset: "⊂",
  subseteq: "⊆",
  supset: "⊃",
  supseteq: "⊇",
  cup: "∪",
  cap: "∩",
  forall: "∀",
  exists: "∃",
  nexists: "∄",
  emptyset: "∅",
  varnothing: "∅",
  dots: "…",
  ldots: "…",
  cdots: "⋯",
  vdots: "⋮",
  ddots: "⋱",
  circ: "∘",
  degree: "°",
  angle: "∠",
  perp: "⊥",
  parallel: "∥",
  therefore: "∴",
  because: "∵",
  land: "∧",
  wedge: "∧",
  lor: "∨",
  vee: "∨",
  lnot: "¬",
  neg: "¬",
  alpha: "α",
  beta: "β",
  gamma: "γ",
  delta: "δ",
  epsilon: "ϵ",
  varepsilon: "ε",
  zeta: "ζ",
  eta: "η",
  theta: "θ",
  vartheta: "ϑ",
  iota: "ι",
  kappa: "κ",
  lambda: "λ",
  mu: "μ",
  nu: "ν",
  xi: "ξ",
  pi: "π",
  rho: "ρ",
  sigma: "σ",
  tau: "τ",
  upsilon: "υ",
  phi: "ϕ",
  varphi: "φ",
  chi: "χ",
  psi: "ψ",
  omega: "ω",
  Gamma: "Γ",
  Delta: "Δ",
  Theta: "Θ",
  Lambda: "Λ",
  Xi: "Ξ",
  Pi: "Π",
  Sigma: "Σ",
  Phi: "Φ",
  Psi: "Ψ",
  Omega: "Ω",
};

function readBalancedBraces(str, openIdx) {
  if (str[openIdx] !== "{") return null;
  let depth = 0;
  for (let i = openIdx; i < str.length; i++) {
    if (str[i] === "\\" && i + 1 < str.length) {
      i++;
      continue;
    }
    if (str[i] === "{") depth++;
    else if (str[i] === "}") {
      depth--;
      if (depth === 0) {
        return { content: str.slice(openIdx + 1, i), endIdx: i + 1 };
      }
    }
  }
  return null;
}

function renderLatexMathToHtml(escapedLatex, displayMode = false) {
  let s = String(escapedLatex ?? "").trim();
  if (!s) return "";

  const renderNested = (expr) => renderLatexInner(expr);

  function renderLatexInner(input) {
    let out = "";
    let i = 0;
    while (i < input.length) {
      const ch = input[i];
      if (ch === "\\") {
        // Escaped punctuation/spacing commands
        const next = input[i + 1];
        if (!next) {
          i++;
          continue;
        }
        if (next === "\\" ) {
          out += "<br />";
          i += 2;
          continue;
        }
        if (next === "," || next === ";" || next === ":" || next === " ") {
          out += "\u2009";
          i += 2;
          continue;
        }
        if (next === "!") {
          i += 2;
          continue;
        }
        if ("{}$%_#&".includes(next)) {
          out += next;
          i += 2;
          continue;
        }
        const cmdMatch = /^\\([a-zA-Z]+)/.exec(input.slice(i));
        if (cmdMatch) {
          const cmd = cmdMatch[1];
          let cursor = i + cmdMatch[0].length;
          if (cmd === "left" || cmd === "right" || cmd === "big" || cmd === "Big" || cmd === "bigg" || cmd === "Bigg") {
            while (cursor < input.length && input[cursor] === " ") cursor++;
            if (input[cursor] === ".") cursor++;
            i = cursor;
            continue;
          }
          if (cmd === "quad") {
            out += "\u2003";
            i = cursor;
            continue;
          }
          if (cmd === "qquad") {
            out += "\u2003\u2003";
            i = cursor;
            continue;
          }
          if (cmd === "frac" || cmd === "dfrac" || cmd === "tfrac") {
            while (cursor < input.length && input[cursor] === " ") cursor++;
            const num = readBalancedBraces(input, cursor);
            if (num) {
              let dCur = num.endIdx;
              while (dCur < input.length && input[dCur] === " ") dCur++;
              const den = readBalancedBraces(input, dCur);
              if (den) {
                out += `<span class="math-frac"><span class="math-num">${renderNested(num.content)}</span><span class="math-den">${renderNested(den.content)}</span></span>`;
                i = den.endIdx;
                continue;
              }
            }
          }
          if (cmd === "sqrt") {
            while (cursor < input.length && input[cursor] === " ") cursor++;
            const arg = readBalancedBraces(input, cursor);
            if (arg) {
              out += `<span class="math-sqrt-wrap">√<span class="math-sqrt">${renderNested(arg.content)}</span></span>`;
              i = arg.endIdx;
              continue;
            }
            out += "√";
            i = cursor;
            continue;
          }
          if (cmd === "text" || cmd === "mathrm" || cmd === "operatorname" || cmd === "mathsf") {
            while (cursor < input.length && input[cursor] === " ") cursor++;
            const arg = readBalancedBraces(input, cursor);
            if (arg) {
              out += `<span class="math-rm">${arg.content}</span>`;
              i = arg.endIdx;
              continue;
            }
          }
          if (cmd === "mathbf" || cmd === "textbf" || cmd === "boldsymbol") {
            while (cursor < input.length && input[cursor] === " ") cursor++;
            const arg = readBalancedBraces(input, cursor);
            if (arg) {
              out += `<strong>${renderNested(arg.content)}</strong>`;
              i = arg.endIdx;
              continue;
            }
          }
          if (cmd === "mathit" || cmd === "textit") {
            while (cursor < input.length && input[cursor] === " ") cursor++;
            const arg = readBalancedBraces(input, cursor);
            if (arg) {
              out += `<em>${renderNested(arg.content)}</em>`;
              i = arg.endIdx;
              continue;
            }
          }
          if (Object.prototype.hasOwnProperty.call(LATEX_SYMBOL_MAP, cmd)) {
            out += LATEX_SYMBOL_MAP[cmd];
            i = cursor;
            continue;
          }
          out += cmd;
          i = cursor;
          continue;
        }
        out += next;
        i += 2;
        continue;
      }

      if (ch === "^" || ch === "_") {
        const tag = ch === "^" ? "sup" : "sub";
        let cursor = i + 1;
        while (cursor < input.length && input[cursor] === " ") cursor++;
        if (input[cursor] === "{") {
          const grp = readBalancedBraces(input, cursor);
          if (grp) {
            out += `<${tag}>${renderNested(grp.content)}</${tag}>`;
            i = grp.endIdx;
            continue;
          }
        } else if (cursor < input.length) {
          if (input[cursor] === "\\") {
            const sym = /^\\([a-zA-Z]+)/.exec(input.slice(cursor));
            if (sym) {
              out += `<${tag}>${renderNested(sym[0])}</${tag}>`;
              i = cursor + sym[0].length;
              continue;
            }
          }
          out += `<${tag}>${input[cursor]}</${tag}>`;
          i = cursor + 1;
          continue;
        }
      }

      if (ch === "{") {
        const grp = readBalancedBraces(input, i);
        if (grp) {
          out += renderNested(grp.content);
          i = grp.endIdx;
          continue;
        }
      }

      out += ch;
      i++;
    }
    return out;
  }

  const rendered = renderLatexInner(s);
  return displayMode
    ? `<div class="md-math-block">${rendered}</div>`
    : `<span class="md-math">${rendered}</span>`;
}

function isLikelyInlineLatex(inner) {
  const trimmed = inner.trim();
  if (!trimmed || trimmed !== inner) return false;
  if (/^\d[\d,.\s]*(?:[kmbKMB]|bn|usd|sgd|eur|gbp)?$/.test(trimmed)) return false;
  if (/\\[a-zA-Z]+/.test(trimmed)) return true;
  if (/[\^_=+<>]/.test(trimmed)) return true;
  if (/^[a-zA-Z](?:_[a-zA-Z0-9]+|\([a-zA-Z0-9,\s]+\))?$/.test(trimmed)) return true;
  if (/^[a-zA-Z0-9()\s]+\s*[-+*/]\s*[a-zA-Z0-9()\s]+$/.test(trimmed)) return true;
  return false;
}

function decodeFileUrlForDisplay(rawUrl) {
  const withoutFrag = String(rawUrl || "").split("#")[0].split("?")[0];
  const stripped = withoutFrag.replace(/^file:\/\//i, "");
  try {
    return decodeURIComponent(stripped);
  } catch {
    return stripped;
  }
}

function replaceMarkdownLinks(escapedLine, pushToken) {
  let out = "";
  let i = 0;
  while (i < escapedLine.length) {
    if (escapedLine[i] === "[") {
      const closeBracket = escapedLine.indexOf("]", i + 1);
      if (closeBracket > i + 1 && escapedLine[closeBracket + 1] === "(") {
        let j = closeBracket + 2;
        let depth = 1;
        while (j < escapedLine.length && depth > 0) {
          const c = escapedLine[j];
          if (c === " " || c === "\t" || c === "\n" || c === "\r") break;
          if (c === "(") depth++;
          else if (c === ")") depth--;
          if (depth > 0) j++;
        }
        if (depth === 0 && j > closeBracket + 2) {
          const labelRaw = escapedLine.slice(i + 1, closeBracket);
          const urlEscaped = escapedLine.slice(closeBracket + 2, j);
          const urlNormalized = urlEscaped.replace(/&amp;/g, "&");
          const hasUnsafeChars = /[\s"'<>`]/.test(urlNormalized);
          if (!hasUnsafeChars && /^https?:\/\//i.test(urlNormalized)) {
            const safeHref = escapeHtml(urlNormalized);
            const labelHtml = labelRaw
              .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
              .replace(/(^|[\s(])\*([^*]+)\*(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>");
            out += pushToken(`<a href="${safeHref}" target="_blank" rel="noopener noreferrer">${labelHtml}</a>`);
            i = j + 1;
            continue;
          }
          if (!hasUnsafeChars && /^file:\/\//i.test(urlNormalized)) {
            const safeHref = escapeHtml(urlNormalized);
            const displayPath = escapeHtml(decodeFileUrlForDisplay(urlNormalized));
            const labelHtml = labelRaw
              .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
              .replace(/(^|[\s(])\*([^*]+)\*(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>");
            out += pushToken(
              `<button type="button" class="md-file-link" data-file-url="${safeHref}" title="Reveal in Finder: ${displayPath}">${labelHtml}</button>`,
            );
            i = j + 1;
            continue;
          }
        }
      }
    }
    out += escapedLine[i];
    i++;
  }
  return out;
}

function formatInlineMarkdown(escapedLine) {
  const inlineCodeSpans = [];
  const tokens = [];
  const pushToken = (html) => {
    const idx = tokens.length;
    tokens.push(html);
    return `@@AG_INLINE_TOK_${idx}@@`;
  };

  let out = escapedLine.replace(/`([^`]+)`/g, (_m, codeInner) => {
    const idx = inlineCodeSpans.length;
    inlineCodeSpans.push(`<code>${codeInner}</code>`);
    return `@@AG_INLINECODE_${idx}@@`;
  });

  // Restore safe <kbd>...</kbd> keycap chips
  out = out.replace(/&lt;kbd&gt;([^&<>\n]{1,32}|(?:[^<>\n]|&amp;|&quot;|&#39;){1,32})&lt;\/kbd&gt;/gi, (_m, inner) => {
    if (/&lt;|&gt;/i.test(inner)) return _m;
    return pushToken(`<kbd>${inner}</kbd>`);
  });

  // Protect escaped literal \$ before parsing LaTeX math
  out = out.replace(/\\\$/g, () => pushToken("$"));

  // Explicit display $$...$$ and \[...\] inline math
  out = out.replace(/\$\$([^\n$]+?)\$\$/g, (_m, expr) => pushToken(renderLatexMathToHtml(expr, false)));
  out = out.replace(/\\\(([^\n]+?)\\\)/g, (_m, expr) => pushToken(renderLatexMathToHtml(expr, false)));
  out = out.replace(/\\\[([^\n]+?)\\\]/g, (_m, expr) => pushToken(renderLatexMathToHtml(expr, false)));

  // Inline $...$ math (currency-safe)
  out = out.replace(/\$([^\n$]+?)\$/g, (match, expr) => {
    if (!isLikelyInlineLatex(expr)) return match;
    return pushToken(renderLatexMathToHtml(expr, false));
  });

  // Balanced-parenthesis Markdown links supporting http(s):// and file://
  out = replaceMarkdownLinks(out, pushToken);

  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/(^|[\s(])\*([^*]+)\*(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>");
  out = out.replace(/~~([^~]+)~~/g, "<del>$1</del>");

  // Restore protected tokens (multi-pass for nested math/kbd inside link labels), then inline code spans
  for (let pass = 0; pass < 3 && out.includes("@@AG_INLINE_TOK_"); pass++) {
    out = out.replace(/@@AG_INLINE_TOK_(\d+)@@/g, (_m, idxStr) => tokens[Number(idxStr)] || "");
  }
  out = out.replace(/@@AG_INLINECODE_(\d+)@@/g, (_m, idxStr) => inlineCodeSpans[Number(idxStr)] || "");
  return out;
}

function renderMarkdownSafe(rawMarkdown) {
  const src = String(rawMarkdown ?? "").replace(/\r\n/g, "\n");
  if (!src.trim()) return "";

  const codeBlocks = [];
  let withPlaceholders = src.replace(/```([a-zA-Z0-9_+-]*)[ \t]*\n([\s\S]*?)```/g, (_m, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push({ lang: lang || "code", code: code.replace(/\n$/, "") });
    return `\n@@AG_CODEBLOCK_${idx}@@\n`;
  });

  // Handle streaming unclosed fenced code block at the tail of the message
  withPlaceholders = withPlaceholders.replace(/```([a-zA-Z0-9_+-]*)[ \t]*\n([\s\S]*)$/g, (_m, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push({ lang: lang || "code", code: code.replace(/\n$/, "") });
    return `\n@@AG_CODEBLOCK_${idx}@@\n`;
  });

  // Extract standalone display math blocks ($$...$$ or \[...\])
  const mathBlocks = [];
  withPlaceholders = withPlaceholders.replace(/(?:^|\n)[ \t]*(?:\$\$([\s\S]*?)\$\$|\\\[([\s\S]*?)\\\])[ \t]*(?=\n|$)/g, (_m, exprA, exprB) => {
    const expr = (exprA ?? exprB ?? "").trim();
    if (!expr) return _m;
    const idx = mathBlocks.length;
    mathBlocks.push(expr);
    return `\n@@AG_MATHBLOCK_${idx}@@\n`;
  });

  const lines = withPlaceholders.split("\n");
  const htmlParts = [];
  let inUl = false;
  let inOl = false;
  let tableRows = [];

  const flushLists = () => {
    if (inUl) {
      htmlParts.push("</ul>");
      inUl = false;
    }
    if (inOl) {
      htmlParts.push("</ol>");
      inOl = false;
    }
  };

  const flushTable = () => {
    if (tableRows.length === 0) return;
    if (tableRows.length >= 2 && /^\|?[\s:-]+\|/.test(tableRows[1])) {
      const parseRow = (r) =>
        r
          .trim()
          .replace(/^\||\|$/g, "")
          .split("|")
          .map((c) => formatInlineMarkdown(escapeHtml(c.trim())));
      const headers = parseRow(tableRows[0]);
      const bodyRows = tableRows.slice(2).map(parseRow);
      htmlParts.push(
        `<div class="table-scroll-wrap"><table><thead><tr>${headers
          .map((h) => `<th>${h}</th>`)
          .join("")}</tr></thead><tbody>${bodyRows
          .map((cols) => `<tr>${cols.map((c) => `<td>${c}</td>`).join("")}</tr>`)
          .join("")}</tbody></table></div>`,
      );
    } else {
      for (const r of tableRows) {
        htmlParts.push(`<p>${formatInlineMarkdown(escapeHtml(r))}</p>`);
      }
    }
    tableRows = [];
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    const codeMatch = /^@@AG_CODEBLOCK_(\d+)@@$/.exec(trimmed);
    if (codeMatch) {
      flushLists();
      flushTable();
      const block = codeBlocks[Number(codeMatch[1])];
      if (block) {
        const escapedCode = escapeHtml(block.code);
        htmlParts.push(
          `<div class="code-block-wrap"><div class="code-block-bar"><span>${escapeHtml(
            block.lang,
          )}</span><button type="button" class="copy-code-btn" data-code="${encodeURIComponent(
            block.code,
          )}">Copy</button></div><pre><code>${escapedCode}</code></pre></div>`,
        );
      }
      continue;
    }

    const mathMatch = /^@@AG_MATHBLOCK_(\d+)@@$/.exec(trimmed);
    if (mathMatch) {
      flushLists();
      flushTable();
      const expr = mathBlocks[Number(mathMatch[1])];
      if (expr) {
        htmlParts.push(renderLatexMathToHtml(escapeHtml(expr), true));
      }
      continue;
    }

    if (trimmed.startsWith("|") && trimmed.endsWith("|") && trimmed.length > 2) {
      flushLists();
      tableRows.push(trimmed);
      continue;
    } else {
      flushTable();
    }

    if (!trimmed) {
      flushLists();
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      flushLists();
      htmlParts.push("<hr />");
      continue;
    }

    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      flushLists();
      const level = headingMatch[1].length;
      htmlParts.push(`<h${level}>${formatInlineMarkdown(escapeHtml(headingMatch[2]))}</h${level}>`);
      continue;
    }

    const quoteMatch = /^>\s?(.*)$/.exec(trimmed);
    if (quoteMatch) {
      flushLists();
      htmlParts.push(`<blockquote>${formatInlineMarkdown(escapeHtml(quoteMatch[1]))}</blockquote>`);
      continue;
    }

    const ulMatch = /^[-*•]\s+(.+)$/.exec(trimmed);
    if (ulMatch) {
      if (inOl) {
        htmlParts.push("</ol>");
        inOl = false;
      }
      if (!inUl) {
        htmlParts.push("<ul>");
        inUl = true;
      }
      htmlParts.push(`<li>${formatInlineMarkdown(escapeHtml(ulMatch[1]))}</li>`);
      continue;
    }

    const olMatch = /^\d+\.\s+(.+)$/.exec(trimmed);
    if (olMatch) {
      if (inUl) {
        htmlParts.push("</ul>");
        inUl = false;
      }
      if (!inOl) {
        htmlParts.push("<ol>");
        inOl = true;
      }
      htmlParts.push(`<li>${formatInlineMarkdown(escapeHtml(olMatch[1]))}</li>`);
      continue;
    }

    flushLists();
    htmlParts.push(`<p>${formatInlineMarkdown(escapeHtml(trimmed))}</p>`);
  }

  flushLists();
  flushTable();
  return htmlParts.join("");
}

function isNearBottom() {
  return chatViewport.scrollHeight - chatViewport.scrollTop - chatViewport.clientHeight < 96;
}

function scrollToBottom(force = false) {
  if (force || isNearBottom()) {
    chatViewport.scrollTop = chatViewport.scrollHeight;
  }
}

function splitLiquidUiMarkdownSegments(rawMarkdown) {
  const src = String(rawMarkdown ?? "").replace(/\r\n/g, "\n");
  const lines = src.split("\n");
  const segments = [];
  let mdLines = [];
  let inFence = false;
  let fenceLang = "";
  let fenceBodyLines = [];
  let liquidIdx = 0;

  const flushMd = () => {
    if (mdLines.length === 0) return;
    const text = mdLines.join("\n");
    if (text.trim()) segments.push({ type: "markdown", text });
    mdLines = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!inFence) {
      const openMatch = /^```([a-zA-Z0-9_+-]*)[ \t]*$/.exec(trimmed);
      if (openMatch) {
        const lang = (openMatch[1] || "").toLowerCase();
        inFence = true;
        fenceLang = lang;
        if (lang === "liquid-ui") {
          flushMd();
          fenceBodyLines = [];
        } else {
          mdLines.push(line);
        }
        continue;
      }
      mdLines.push(line);
    } else {
      if (/^```[ \t]*$/.test(trimmed)) {
        if (fenceLang === "liquid-ui") {
          segments.push({
            type: "liquid-complete",
            index: liquidIdx++,
            rawJson: fenceBodyLines.join("\n").trim(),
          });
          fenceBodyLines = [];
        } else {
          mdLines.push(line);
        }
        inFence = false;
        fenceLang = "";
        continue;
      }
      if (fenceLang === "liquid-ui") {
        fenceBodyLines.push(line);
      } else {
        mdLines.push(line);
      }
    }
  }

  if (inFence && fenceLang === "liquid-ui") {
    const partial = fenceBodyLines.join("\n");
    const titleMatch = /"title"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/.exec(partial);
    let titleHint = "";
    if (titleMatch) {
      try {
        titleHint = JSON.parse(`"${titleMatch[1]}"`);
      } catch {
        titleHint = titleMatch[1];
      }
    }
    segments.push({
      type: "liquid-streaming",
      index: liquidIdx++,
      titleHint,
      rawPartial: partial,
    });
  } else {
    flushMd();
  }

  return segments;
}

function getLiquidUiBridge() {
  return (typeof window !== "undefined" ? window.AntigravityLiquidUI : globalThis.AntigravityLiquidUI) || null;
}

function handleLiquidUiFollowUp(promptText) {
  const text = String(promptText || "").trim();
  if (!text) return;
  if (typeof sendPromptNow === "function" && !state.running) {
    sendPromptNow(text);
    return;
  }
  if (promptInput) {
    promptInput.value = text;
    if (typeof syncComposerTextareaLayout === "function") syncComposerTextareaLayout();
    if (typeof syncSendButtonState === "function") syncSendButtonState();
    promptInput.focus();
  }
}

function getActiveAnnotatableTabId() {
  const boundTid = typeof BOUND_TAB_ID !== "undefined" ? BOUND_TAB_ID : null;
  return boundTid || state.activeTab?.tabId || state.activeTab?.id || null;
}

function syncAnnotationsUI(count = state.annotationCount) {
  const n = Math.max(0, Math.trunc(Number(count) || 0));
  state.annotationCount = n;
  const btn =
    typeof clearAnnotationsBtn !== "undefined"
      ? clearAnnotationsBtn
      : globalThis.document?.getElementById?.("clear-annotations-btn");
  if (!btn) return;
  btn.classList.toggle("hidden", n <= 0);
  const lbl =
    typeof clearAnnotationsLabelEl !== "undefined"
      ? clearAnnotationsLabelEl
      : globalThis.document?.getElementById?.("clear-annotations-label");
  if (lbl) {
    lbl.textContent = "Clear highlights";
  }
  btn.title =
    n === 1 ? "Clear 1 on-page highlight (Esc)" : `Clear ${n} on-page highlights (Esc)`;
}

async function handleLiquidUiAnnotatePage(annSpec) {
  if (!annSpec || typeof annSpec !== "object") {
    return { ok: false, error: "Invalid annotation specification" };
  }
  const activeTid = getActiveAnnotatableTabId();
  if (!activeTid) {
    if (typeof showComposerNotice === "function") {
      showComposerNotice("No active webpage tab available to highlight.");
    }
    return { ok: false, error: "No active webpage tab" };
  }
  try {
    const res = await sendRuntimeMessage({
      type: "sidepanel:annotateTab",
      tabId: activeTid,
      spec: annSpec,
    });
    if (res?.ok) {
      if (typeof res.count === "number") {
        syncAnnotationsUI(res.count);
      }
      return res;
    }
    if (typeof showComposerNotice === "function") {
      if (res?.blockedBySitePolicy) {
        showComposerNotice(res.error || "Site access is blocked for this site.");
      } else if (res?.error) {
        showComposerNotice(res.error);
      }
    }
    return res || { ok: false };
  } catch (err) {
    const msg = err?.message || "Could not highlight element on this page.";
    if (typeof showComposerNotice === "function") showComposerNotice(msg);
    return { ok: false, error: msg };
  }
}

function renderMarkdownIntoElement(targetEl, rawMarkdown, refs = null) {
  if (!targetEl) return;
  const src = String(rawMarkdown ?? "");
  const liquidUI = getLiquidUiBridge();
  if (!liquidUI || typeof document?.createElement !== "function") {
    targetEl.innerHTML = renderMarkdownSafe(src);
    return;
  }

  const segments = splitLiquidUiMarkdownSegments(src);
  const hasLiquidSegment = segments.some((s) => s.type !== "markdown");
  if (!hasLiquidSegment) {
    targetEl.innerHTML = renderMarkdownSafe(src);
    if (typeof liquidUI.enhanceMarkdownElement === "function") {
      liquidUI.enhanceMarkdownElement(targetEl, { onFollowUp: handleLiquidUiFollowUp });
    }
    return;
  }

  const liquidCache = refs?.liquidCache instanceof Map ? refs.liquidCache : new Map();
  const mdSegmentCache = refs?.mdSegmentCache instanceof Map ? refs.mdSegmentCache : new Map();
  const streamingCache = refs?.streamingPlaceholderCache instanceof Map ? refs.streamingPlaceholderCache : new Map();
  const isStreaming = Boolean(refs?.streaming ?? refs?.container?.dataset?.streaming);
  const onCopy = (txt) => navigator.clipboard?.writeText?.(String(txt ?? ""));
  const nextNodes = [];

  segments.forEach((seg, segPos) => {
    if (seg.type === "markdown") {
      const cachedMd = mdSegmentCache.get(segPos);
      if (cachedMd) {
        if (cachedMd.text !== seg.text) {
          cachedMd.text = seg.text;
          cachedMd.el.innerHTML = renderMarkdownSafe(seg.text);
          if (typeof liquidUI.enhanceMarkdownElement === "function") {
            liquidUI.enhanceMarkdownElement(cachedMd.el, { onFollowUp: handleLiquidUiFollowUp });
          }
        }
        nextNodes.push(cachedMd.el);
        return;
      }
      const wrap = document.createElement("div");
      wrap.className = "lui-md-segment";
      wrap.innerHTML = renderMarkdownSafe(seg.text);
      if (typeof liquidUI.enhanceMarkdownElement === "function") {
        liquidUI.enhanceMarkdownElement(wrap, { onFollowUp: handleLiquidUiFollowUp });
      }
      mdSegmentCache.set(segPos, { text: seg.text, el: wrap });
      nextNodes.push(wrap);
    } else if (seg.type === "liquid-complete") {
      const cacheKey = `${seg.index}:${seg.rawJson}`;
      let mountEl = liquidCache.get(cacheKey);
      const shouldRetryRepair =
        Boolean(mountEl) &&
        !isStreaming &&
        mountEl.dataset?.luiFallback === "1" &&
        mountEl.dataset?.luiRepairedCheck !== "1";
      if ((!mountEl || shouldRetryRepair) && typeof liquidUI.renderWidget === "function") {
        const widgetEl = liquidUI.renderWidget(seg.rawJson, {
          onFollowUp: handleLiquidUiFollowUp,
          onCopy,
          onAnnotatePage: handleLiquidUiAnnotatePage,
          allowRepair: !isStreaming,
        });
        if (widgetEl) {
          mountEl = document.createElement("div");
          mountEl.className = "liquid-ui-mount";
          mountEl.dataset.liquidIdx = String(seg.index);
          mountEl.dataset.luiFallback = widgetEl.dataset?.luiType === "fallback" ? "1" : "0";
          mountEl.dataset.luiRepairedCheck = !isStreaming ? "1" : "0";
          mountEl.appendChild(widgetEl);
          liquidCache.set(cacheKey, mountEl);
        }
      }
      if (mountEl) {
        nextNodes.push(mountEl);
      }
    } else if (seg.type === "liquid-streaming") {
      if (!isStreaming && typeof liquidUI.renderWidget === "function") {
        const partialKey = `partial:${seg.index}:${seg.rawPartial || ""}`;
        let mountEl = liquidCache.get(partialKey);
        if (!mountEl) {
          const widgetEl = liquidUI.renderWidget(seg.rawPartial || "", {
            onFollowUp: handleLiquidUiFollowUp,
            onCopy,
            onAnnotatePage: handleLiquidUiAnnotatePage,
            allowRepair: true,
          });
          if (widgetEl) {
            mountEl = document.createElement("div");
            mountEl.className = "liquid-ui-mount";
            mountEl.dataset.liquidIdx = String(seg.index);
            mountEl.appendChild(widgetEl);
            liquidCache.set(partialKey, mountEl);
          }
        }
        if (mountEl) {
          nextNodes.push(mountEl);
        }
      } else if (typeof liquidUI.createStreamingPlaceholder === "function") {
        const streamKey = `stream:${seg.index}`;
        let entry = streamingCache.get(streamKey);
        const hint = seg.titleHint || "";
        if (!entry) {
          const placeholderEl = liquidUI.createStreamingPlaceholder(hint);
          const mountEl = document.createElement("div");
          mountEl.className = "liquid-ui-mount";
          mountEl.dataset.liquidIdx = String(seg.index);
          mountEl.appendChild(placeholderEl);
          entry = { el: mountEl, hint };
          streamingCache.set(streamKey, entry);
        } else if (hint && entry.hint !== hint) {
          const titleEl = entry.el.querySelector?.(".lui-streaming-label, .lui-streaming-title");
          if (titleEl) {
            titleEl.textContent = hint;
            entry.hint = hint;
          } else {
            const placeholderEl = liquidUI.createStreamingPlaceholder(hint);
            const mountEl = document.createElement("div");
            mountEl.className = "liquid-ui-mount";
            mountEl.dataset.liquidIdx = String(seg.index);
            mountEl.appendChild(placeholderEl);
            entry = { el: mountEl, hint };
            streamingCache.set(streamKey, entry);
          }
        }
        nextNodes.push(entry.el);
      }
    }
  });

  if (typeof targetEl.insertBefore === "function") {
    const currentChildren = Array.from(targetEl.children || []);
    const isIdenticalOrder =
      currentChildren.length === nextNodes.length &&
      nextNodes.every((node, i) => currentChildren[i] === node);
    if (!isIdenticalOrder) {
      const keepSet = new Set(nextNodes);
      for (const child of currentChildren) {
        if (!keepSet.has(child)) {
          child.remove?.();
        }
      }
      for (let i = 0; i < nextNodes.length; i++) {
        const desired = nextNodes[i];
        const currentAtI = targetEl.children?.[i] || null;
        if (currentAtI !== desired) {
          targetEl.insertBefore(desired, currentAtI);
        }
      }
    }
  } else if (typeof targetEl.replaceChildren === "function") {
    targetEl.replaceChildren(...nextNodes);
  } else {
    targetEl.innerHTML = "";
    for (const node of nextNodes) targetEl.appendChild(node);
  }
}

function positionPopoverToTrigger(popoverEl, triggerEl, { align = "right" } = {}) {
  if (!popoverEl || popoverEl.classList?.contains?.("hidden")) return;
  if (typeof popoverEl.getBoundingClientRect !== "function" || typeof triggerEl?.getBoundingClientRect !== "function") {
    return;
  }
  const dockEl = composerDock || composerCard?.parentElement || popoverEl.offsetParent;
  if (!dockEl || typeof dockEl.getBoundingClientRect !== "function") return;

  const dockRect = dockEl.getBoundingClientRect();
  const trigRect = triggerEl.getBoundingClientRect();
  const cardRect = typeof composerCard?.getBoundingClientRect === "function" ? composerCard.getBoundingClientRect() : trigRect;
  const vw = globalThis.innerWidth || document.documentElement?.clientWidth || 400;
  const vh = globalThis.innerHeight || document.documentElement?.clientHeight || 820;
  const edgePad = 10;
  const gap = 8;

  popoverEl.style.maxHeight = "";

  if (align === "stretch") {
    const targetW = Math.min(cardRect.width || trigRect.width || 320, vw - edgePad * 2);
    const leftVp = Math.max(edgePad, Math.min(cardRect.left, vw - targetW - edgePad));
    popoverEl.style.left = `${Math.round(leftVp - dockRect.left)}px`;
    popoverEl.style.right = "auto";
    popoverEl.style.width = `${Math.round(targetW)}px`;
  } else {
    const fallbackW = popoverEl === addMenuPopover ? 216 : 296;
    const popW = Math.min(popoverEl.offsetWidth || popoverEl.getBoundingClientRect().width || fallbackW, vw - edgePad * 2);
    const idealLeft = align === "right" ? trigRect.right - popW : trigRect.left;
    const leftVp = Math.max(edgePad, Math.min(idealLeft, vw - popW - edgePad));
    popoverEl.style.left = `${Math.round(leftVp - dockRect.left)}px`;
    popoverEl.style.right = "auto";
  }

  const anchorTop = Math.min(trigRect.top, cardRect.top);
  const anchorBottom = Math.max(trigRect.bottom, cardRect.bottom);
  const naturalH = Math.min(450, popoverEl.scrollHeight || popoverEl.offsetHeight || 280);
  const spaceAbove = Math.max(0, anchorTop - edgePad - gap);
  const spaceBelow = Math.max(0, vh - anchorBottom - edgePad - gap);
  const isEmpty = Boolean(appShellEl?.classList?.contains?.("is-empty"));
  const placeAbove = isEmpty
    ? spaceBelow < Math.min(naturalH, 180) && spaceAbove > spaceBelow
    : spaceAbove >= Math.min(naturalH, 180) || spaceAbove >= spaceBelow;

  if (placeAbove) {
    popoverEl.style.bottom = `${Math.round(dockRect.bottom - anchorTop + gap)}px`;
    popoverEl.style.top = "auto";
    popoverEl.dataset.placement = "top";
    popoverEl.style.transformOrigin = align === "right" ? "bottom right" : align === "left" ? "bottom left" : "bottom center";
  } else {
    popoverEl.style.top = `${Math.round(anchorBottom - dockRect.top + gap)}px`;
    popoverEl.style.bottom = "auto";
    popoverEl.dataset.placement = "bottom";
    popoverEl.style.transformOrigin = align === "right" ? "top right" : align === "left" ? "top left" : "top center";
  }

  const availH = placeAbove ? spaceAbove : spaceBelow;
  popoverEl.style.maxHeight = `${Math.floor(Math.max(120, Math.min(450, availH)))}px`;
}

function repositionOpenPopover() {
  if (modelPopover && !modelPopover.classList.contains("hidden")) {
    positionPopoverToTrigger(modelPopover, modelMenuBtn, { align: "right" });
  }
  if (addMenuPopover && !addMenuPopover.classList.contains("hidden")) {
    positionPopoverToTrigger(addMenuPopover, addMenuBtn, { align: "left" });
  }
  if (tabsPopover && !tabsPopover.classList.contains("hidden")) {
    positionPopoverToTrigger(tabsPopover, composerCard, { align: "stretch" });
  }
  if (slashPopover && !slashPopover.classList.contains("hidden")) {
    positionPopoverToTrigger(slashPopover, composerCard, { align: "stretch" });
  }
}

function closeAllPopovers() {
  modelPopover?.classList.add("hidden");
  modelMenuBtn?.setAttribute("aria-expanded", "false");
  addMenuPopover?.classList.add("hidden");
  addMenuBtn?.classList.remove("active");
  slashPopover?.classList.add("hidden");
  tabsPopover?.classList.add("hidden");
}

function closeAllSheets() {
  historyDrawer?.classList.add("hidden");
  settingsPopover?.classList.add("hidden");
  pagePreviewPopover?.classList.add("hidden");
}

function updateEmptyState() {
  const isEmpty = !messagesListEl || messagesListEl.children.length === 0;
  appShellEl?.classList.toggle("is-empty", isEmpty);
  welcomeStateEl?.classList.toggle("hidden", !isEmpty);
  if (typeof repositionOpenPopover === "function") repositionOpenPopover();
}

function syncComposerTextareaLayout() {
  if (!promptInput) return;
  const val = promptInput.value || "";
  if (!val) {
    promptInput.style.height = "auto";
    composerCard?.classList.remove("is-multiline");
    if (typeof repositionOpenPopover === "function") repositionOpenPopover();
    return;
  }
  const hasNewline = val.includes("\n");
  const wasMultiline = Boolean(composerCard?.classList.contains("is-multiline"));
  promptInput.style.height = "auto";
  let scrollH = promptInput.scrollHeight || 0;

  if (hasNewline || scrollH > 36) {
    composerCard?.classList.add("is-multiline");
    if (!wasMultiline) {
      promptInput.style.height = "auto";
      scrollH = promptInput.scrollHeight || 0;
    }
  } else if (wasMultiline) {
    composerCard?.classList.remove("is-multiline");
    promptInput.style.height = "auto";
    const singleRowH = promptInput.scrollHeight || 0;
    if (singleRowH > 36) {
      composerCard?.classList.add("is-multiline");
      promptInput.style.height = "auto";
      scrollH = promptInput.scrollHeight || 0;
    } else {
      scrollH = singleRowH;
    }
  }

  if (scrollH > 0) {
    promptInput.style.height = `${Math.min(148, scrollH)}px`;
  }
  if (typeof repositionOpenPopover === "function") repositionOpenPopover();
}

function syncSendButtonState() {
  const hasContent =
    promptInput.value.trim().length > 0 ||
    state.attachedFiles.length > 0 ||
    state.pickedElements.length > 0 ||
    Boolean(state.screenshot);
  composerCard?.classList.toggle("has-draft", hasContent);
  composerCard?.classList.toggle("is-streaming", state.running);
  if (state.running) {
    sendBtn.disabled = false;
    sendBtn.classList.add("running");
    sendIcon.classList.add("hidden");
    stopIcon.classList.remove("hidden");
    sendBtn.title = "Stop response";
    sendBtn.setAttribute("aria-label", "Stop response");
    thinkingWave?.classList.remove("hidden");
  } else {
    sendBtn.disabled = !hasContent;
    sendBtn.classList.remove("running");
    sendIcon.classList.remove("hidden");
    stopIcon.classList.add("hidden");
    sendBtn.title = "Send";
    sendBtn.setAttribute("aria-label", "Send");
    thinkingWave?.classList.add("hidden");
  }
}

function setInteractionMode(_mode = "agent") {
  state.interactionMode = "agent";
  if (promptInput) {
    promptInput.placeholder = "Ask Antigravity";
  }
}

function updateModeUI() {
  setInteractionMode("agent");
}

function normalizeAcpModeId(rawMode) {
  const raw = String(rawMode || "").trim().toLowerCase();
  if (raw === "ask" || raw === "default") return "default";
  if (raw === "accept-edits" || raw === "accept_edits" || raw === "acceptedits") return "accept-edits";
  if (raw === "plan") return "plan";
  if (raw === "auto" || raw === "full") return "auto";
  return "auto";
}

const APPROVAL_HINTS = {
  auto: "Maps to ACP auto mode — Antigravity approves safe actions and prompts before privileged tools.",
  default: "Maps to ACP default mode — prompts for your approval before running tools or edits.",
  "accept-edits": "Maps to ACP accept-edits mode — auto-approves workspace edits and prompts for other tools.",
  plan: "Maps to ACP plan mode — plans step-by-step before making changes.",
};

const APPROVAL_LABELS = {
  auto: "Auto",
  default: "Ask",
  "accept-edits": "Accept Edits",
  plan: "Plan",
};

function updateApprovalUI() {
  const perm = normalizeAcpModeId(state.permissionMode);
  state.permissionMode = perm;
  if (approvalCycleBtn) {
    approvalCycleBtn.dataset.perm = perm;
  }
  if (approvalInlineLabel) {
    approvalInlineLabel.textContent = APPROVAL_LABELS[perm] || "Auto";
  }
  if (permissionSegmentedEl) {
    for (const seg of permissionSegmentedEl.querySelectorAll(".seg-btn")) {
      seg.classList.toggle("active", normalizeAcpModeId(seg.dataset.perm) === perm);
    }
  }
  if (settingsApprovalSegmentedEl) {
    for (const seg of settingsApprovalSegmentedEl.querySelectorAll(".seg-btn")) {
      seg.classList.toggle("active", normalizeAcpModeId(seg.dataset.perm) === perm);
    }
  }
  if (settingsApprovalHintEl) {
    settingsApprovalHintEl.textContent = APPROVAL_HINTS[perm] || APPROVAL_HINTS.auto;
  }
}

function updateWorkspaceBadgeUI() {
  const cwd = String(state.settings.cwd || "").trim();
  if (cwd) {
    const base = cwd.split("/").filter(Boolean).pop() || cwd;
    if (workspaceMiniTagEl) {
      workspaceMiniTagEl.textContent = base;
      workspaceMiniTagEl.title = `Workspace: ${cwd}`;
      workspaceMiniTagEl.classList.remove("hidden");
    }
    popoverWorkspaceRowEl?.classList.remove("hidden");
    if (popoverWorkspaceRowEl) popoverWorkspaceRowEl.title = `Workspace: ${cwd} (click to edit)`;
    if (settingsBtn) settingsBtn.title = `Settings (${base})`;
  } else {
    workspaceMiniTagEl?.classList.add("hidden");
    popoverWorkspaceRowEl?.classList.add("hidden");
    if (settingsBtn) settingsBtn.title = "Settings";
  }
}

function updateRunningUI(running) {
  state.running = Boolean(running);
  appShellEl.classList.toggle("is-streaming", state.running);
  syncSendButtonState();
}

function parseModelVariantInfo(modelObj) {
  const id = String(modelObj?.modelId || "").trim();
  const rawName = String(modelObj?.name || id).trim();
  const normalizeEffort = (raw) => {
    const k = String(raw || "").trim().toLowerCase();
    if (k === "extra high" || k === "extra-high" || k === "extrahigh" || k === "xhigh") return "xhigh";
    if (k === "med" || k === "medium") return "medium";
    if (k === "high" || k === "low" || k === "thinking") return k;
    return "";
  };
  const suffixMatch = /^(.*)-(xhigh|high|medium|low|thinking)$/i.exec(id);
  const familyId = suffixMatch ? suffixMatch[1] : id;
  let variantKey = suffixMatch ? normalizeEffort(suffixMatch[2]) : "";
  const effortParenRe = /\s*\((extra[\s-]?high|xhigh|high|medium|med|low|thinking)\)\s*$/i;
  if (!variantKey) {
    const parenMatch = effortParenRe.exec(rawName);
    if (parenMatch) variantKey = normalizeEffort(parenMatch[1]);
  }
  const familyName = rawName.replace(effortParenRe, "").trim() || familyId;
  return { id, rawName, familyId, familyName, variantKey };
}

function buildGroupedModelFamilies(modelsList) {
  const map = new Map();
  for (const m of Array.isArray(modelsList) ? modelsList : []) {
    if (!m?.modelId) continue;
    const info = parseModelVariantInfo(m);
    let fam = map.get(info.familyId);
    if (!fam) {
      fam = {
        familyId: info.familyId,
        name: info.familyName,
        defaultModelId: info.id,
        variants: {},
        modelIds: new Set(),
      };
      map.set(info.familyId, fam);
    }
    fam.modelIds.add(info.id);
    if (info.variantKey) {
      fam.variants[info.variantKey] = info.id;
    } else {
      fam.variants.base = info.id;
    }
    if (info.variantKey === "medium") {
      fam.defaultModelId = info.id;
    } else if (info.variantKey === "high" && !fam.variants.medium) {
      fam.defaultModelId = info.id;
    }
  }
  return Array.from(map.values());
}

function getFamilySupportedEfforts(fam) {
  if (!fam || !fam.variants) return [];
  const tiers = ["low", "medium", "high", "xhigh"].filter((t) => Boolean(fam.variants[t]));
  if (tiers.length >= 2) return tiers;
  if (fam.variants.base && fam.variants.thinking) {
    return ["low", "high"];
  }
  return [];
}

function resolveFamilyModelIdForEffort(fam, effort) {
  if (!fam) return state.modelId;
  const eff = ["low", "medium", "high", "xhigh"].includes(effort) ? effort : "medium";
  if (fam.variants[eff]) return fam.variants[eff];
  if (eff === "xhigh" && fam.variants.high) return fam.variants.high;
  if (eff === "low" && fam.variants.base) return fam.variants.base;
  if ((eff === "medium" || eff === "high" || eff === "xhigh") && fam.variants.thinking) {
    return fam.variants.thinking;
  }
  return (
    fam.variants.medium ||
    fam.variants.high ||
    fam.variants.xhigh ||
    fam.variants.thinking ||
    fam.variants.base ||
    fam.variants.low ||
    fam.defaultModelId
  );
}

function inferEffortFromModelId(modelId, fallback = "medium") {
  const m = /-(xhigh|high|medium|low|thinking)$/i.exec(String(modelId || ""));
  if (!m) return fallback;
  const v = m[1].toLowerCase();
  if (v === "thinking") return fallback === "low" ? "high" : fallback;
  return v;
}

function formatEffortShortLabel(effort) {
  switch (String(effort || "").toLowerCase()) {
    case "low":
      return "Low";
    case "medium":
      return "Med";
    case "high":
      return "High";
    case "xhigh":
      return "XHigh";
    default:
      return "";
  }
}

function formatModelDisplayName(rawName) {
  const cleaned = String(rawName || "Gemini 4 Carbon")
    .replace(/\s*\((extra[\s-]?high|xhigh|high|medium|med|low|thinking)\)\s*$/i, "")
    .replace(/^(?:Google|Anthropic|OpenAI)\s+/i, "")
    .trim();
  return cleaned || "Gemini 4 Carbon";
}

function formatCompactModelTriggerName(rawName, familyId = "") {
  const full = formatModelDisplayName(rawName);
  const fid = String(familyId || "").trim().toLowerCase();

  const orchMatch = /^(?:Gemini\s+Pro\s+)?Orchestrator\s*\(([^)]+)\)$/i.exec(full);
  if (orchMatch) {
    return `Orchestrator · ${orchMatch[1].trim()}`;
  }
  if (/^Gemini\s+Pro\s+Orchestrator$/i.test(full)) {
    return "Orchestrator";
  }
  if (/^gemini-pro-orchestrator-(.+)$/i.test(fid)) {
    const suffix = fid.replace(/^gemini-pro-orchestrator-/i, "");
    return `Orchestrator · ${suffix.charAt(0).toUpperCase()}${suffix.slice(1)}`;
  }

  const verMatch = /^Gemini\s+(\d+(?:\.\d+)?)\s+(Flash|Pro|Ultra|Nano)(?:\s+(.*))?$/i.exec(full);
  if (verMatch) {
    return `${verMatch[1]} ${verMatch[2]}${verMatch[3] ? ` ${verMatch[3]}` : ""}`.trim();
  }

  const geminiNamedMatch = /^Gemini\s+\d+(?:\.\d+)?\s+([A-Za-z][A-Za-z0-9.\s-]*)$/i.exec(full);
  if (geminiNamedMatch) {
    return geminiNamedMatch[1].trim();
  }

  if (/^Claude\s+/i.test(full)) {
    return full.replace(/^Claude\s+/i, "").trim();
  }

  return full;
}

function renderModelMenu() {
  const families = buildGroupedModelFamilies(state.models);
  const activeFamily =
    families.find((f) => f.modelIds.has(state.modelId)) ||
    families[0] || {
      familyId: "gemini-4-carbon",
      name: "Gemini 4 Carbon",
      defaultModelId: state.modelId,
      variants: { medium: state.modelId },
      modelIds: new Set([state.modelId]),
    };

  const supportedEfforts = getFamilySupportedEfforts(activeFamily);
  const explicitModelEffort = inferEffortFromModelId(state.modelId, "");
  if (supportedEfforts.length > 0) {
    const inferred = inferEffortFromModelId(state.modelId, state.thoughtLevel || "medium");
    state.thoughtLevel = supportedEfforts.includes(inferred)
      ? inferred
      : supportedEfforts.includes(state.thoughtLevel)
        ? state.thoughtLevel
        : supportedEfforts[Math.min(1, supportedEfforts.length - 1)];
  } else if (["low", "medium", "high", "xhigh"].includes(explicitModelEffort)) {
    state.thoughtLevel = explicitModelEffort;
  }

  if (modelCurrentLabelEl) {
    modelCurrentLabelEl.textContent = formatCompactModelTriggerName(activeFamily.name, activeFamily.familyId);
  }
  if (modelEffortTagEl) {
    const effortLabel =
      supportedEfforts.length > 0
        ? formatEffortShortLabel(state.thoughtLevel)
        : formatEffortShortLabel(explicitModelEffort);
    modelEffortTagEl.textContent = effortLabel;
    modelEffortTagEl.classList.toggle("hidden", !effortLabel);
  }
  if (headerTitleEl) {
    headerTitleEl.textContent = state.sessionTitle || "New thread";
  }

  if (modelOptionsListEl) {
    modelOptionsListEl.innerHTML = "";
    for (const fam of families) {
      const btn = document.createElement("button");
      btn.type = "button";
      const selected = fam.familyId === activeFamily.familyId;
      btn.className = `model-option-btn${selected ? " selected" : ""}`;
      btn.setAttribute("role", "menuitemradio");
      btn.setAttribute("aria-checked", selected ? "true" : "false");
      btn.innerHTML = `<span class="model-opt-icon" aria-hidden="true">${getModelFamilyIconSvg(fam.familyId, fam.name)}</span><span class="model-opt-name">${escapeHtml(formatModelDisplayName(fam.name))}</span>${SVG.check}`;
      btn.addEventListener("click", () => {
        state.userSelectedModel = true;
        const nextModelId = resolveFamilyModelIdForEffort(fam, state.thoughtLevel);
        state.modelId = nextModelId;
        const nextSupported = getFamilySupportedEfforts(fam);
        if (nextSupported.length > 0) {
          const nextEff = inferEffortFromModelId(nextModelId, state.thoughtLevel || "medium");
          if (nextSupported.includes(nextEff)) {
            state.thoughtLevel = nextEff;
          }
        }
        renderModelMenu();
        closeAllPopovers();
        sendRuntimeMessage({
          type: "sidepanel:setConfig",
          payload: {
            sessionId: state.currentSessionId || null,
            modelId: state.modelId,
            thoughtLevel: state.thoughtLevel,
          },
        });
      });
      modelOptionsListEl.appendChild(btn);
    }
  }

  if (thoughtLevelSectionEl) {
    thoughtLevelSectionEl.classList.toggle("hidden", supportedEfforts.length === 0);
  }
  if (thoughtLevelSegmentedEl) {
    thoughtLevelSegmentedEl.innerHTML = "";
    for (const tier of supportedEfforts) {
      const btn = document.createElement("button");
      btn.type = "button";
      const isActive = tier === state.thoughtLevel;
      btn.className = `seg-btn${isActive ? " active" : ""}`;
      btn.dataset.thoughtLevel = tier;
      btn.dataset.thought = tier;
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", isActive ? "true" : "false");
      btn.textContent = formatEffortShortLabel(tier);
      thoughtLevelSegmentedEl.appendChild(btn);
    }
  }

  updateApprovalUI();
  if (modelPopover && !modelPopover.classList.contains("hidden")) {
    positionPopoverToTrigger(modelPopover, modelMenuBtn, { align: "right" });
  }
}

function syncSessionBriefUI(forceValue = false) {
  if (typeof settingsSessionBriefInput === "undefined" || !settingsSessionBriefInput) return;
  const brief = typeof state.sessionBrief === "string" ? state.sessionBrief : "";
  const isFocused = typeof document !== "undefined" && document.activeElement === settingsSessionBriefInput;
  if (forceValue || !isFocused) {
    settingsSessionBriefInput.value = brief;
  }
  const hasThread = Boolean(state.currentSessionId);
  settingsSessionBriefInput.placeholder = hasThread
    ? "Goals, pacing, or facts pinned for this thread…"
    : "Optional goal or note pinned when this thread starts…";
  const currentLen = (settingsSessionBriefInput.value || "").length;
  if (typeof settingsSessionBriefMetaEl !== "undefined" && settingsSessionBriefMetaEl) {
    settingsSessionBriefMetaEl.textContent =
      currentLen > 0 ? `${currentLen}/1000` : hasThread ? "" : "New thread";
  }
  if (typeof settingsSessionBriefClearBtn !== "undefined" && settingsSessionBriefClearBtn) {
    settingsSessionBriefClearBtn.classList.toggle("hidden", currentLen === 0);
  }
  if (typeof settingsSessionBriefHintEl !== "undefined" && settingsSessionBriefHintEl) {
    settingsSessionBriefHintEl.textContent = hasThread
      ? "Pinned at the top of every turn in this thread so context survives long chats."
      : "Pre-draft a note here — it attaches automatically on your first message in this thread.";
  }
}

function renderSettingsPopover() {
  const host = parseHost(state.activeTab?.url || "");
  settingsCurrentHostEl.textContent = host || "All sites";
  const currentPolicy = getPolicyForHost(host);
  for (const btn of sitePolicySegmentedEl.querySelectorAll(".seg-btn")) {
    btn.classList.toggle("active", btn.dataset.sitePolicy === currentPolicy);
    btn.disabled = !host;
  }

  const customRules = Object.entries(state.sitePermissions || {}).filter(
    ([ruleHost, p]) => p && (p !== "allow" || getInheritedParentPolicy(ruleHost) !== "allow"),
  );
  if (customRules.length === 0) {
    configuredSitesListEl.classList.add("hidden");
    configuredSitesListEl.innerHTML = "";
  } else {
    configuredSitesListEl.classList.remove("hidden");
    configuredSitesListEl.innerHTML = "";
    for (const [ruleHost, rulePolicy] of customRules) {
      const chip = document.createElement("div");
      chip.className = "site-rule-chip";
      const label = rulePolicy.charAt(0).toUpperCase() + rulePolicy.slice(1);
      chip.innerHTML = `<span class="site-rule-host">${escapeHtml(ruleHost)}</span><span class="site-rule-right"><span class="site-rule-policy policy-${escapeHtml(rulePolicy)}">${escapeHtml(label)}</span><button type="button" class="chip-dismiss-btn" title="Remove site rule" aria-label="Remove site rule">${SVG.closeXs}</button></span>`;
      chip.querySelector("button").addEventListener("click", async () => {
        const res = await sendRuntimeMessage({
          type: "sidepanel:setSitePermission",
          host: ruleHost,
          policy: "reset",
        });
        if (res?.permissions) {
          state.sitePermissions = res.permissions;
          renderSettingsPopover();
          syncSharedPageChipUI();
        }
      });
      configuredSitesListEl.appendChild(chip);
    }
  }

  settingsCwdInput.value = state.settings.cwd || "";
  settingsInstructionsInput.value = state.settings.customInstructions || "";
  syncSessionBriefUI(true);
  renderSettingsSchedulesList();
  if (settingsInlinePopupToggle) {
    const enabled = state.settings.inlineSelectionPopup !== false;
    settingsInlinePopupToggle.checked = enabled;
    settingsInlinePopupToggle.setAttribute("aria-checked", enabled ? "true" : "false");
  }
  applyTheme(state.settings.theme);
}

function renderSettingsSchedulesList() {
  if (!settingsSchedulesListEl) return;
  const tasks = Array.isArray(state.schedules) ? state.schedules : [];
  settingsSchedulesListEl.replaceChildren();
  if (tasks.length === 0) {
    settingsSchedulesListEl.classList.add("hidden");
    return;
  }
  settingsSchedulesListEl.classList.remove("hidden");
  for (const task of tasks) {
    const row = document.createElement("div");
    row.className = "settings-schedule-row";
    row.dataset.taskId = String(task.id || "");

    const meta = document.createElement("div");
    meta.className = "settings-schedule-meta";

    const nameEl = document.createElement("span");
    nameEl.className = "settings-schedule-name";
    nameEl.textContent = task.name || "Reminder";

    const subEl = document.createElement("span");
    subEl.className = "settings-schedule-sub";
    const statusText = task.due
      ? "Due now"
      : task.lastStatus
        ? String(task.lastStatus)
        : `Every ${Math.max(1, Number(task.intervalMinutes) || 60)}m`;
    subEl.textContent = `${statusText}${task.prompt ? ` · ${task.prompt.slice(0, 60)}` : ""}`;

    meta.append(nameEl, subEl);

    const actions = document.createElement("div");
    actions.className = "settings-schedule-actions";

    const runBtn = document.createElement("button");
    runBtn.type = "button";
    runBtn.className = "tonal-btn compact";
    runBtn.textContent = "Run";
    runBtn.addEventListener("click", async () => {
      runBtn.disabled = true;
      try {
        await runDueScheduledTask(task.id);
      } finally {
        runBtn.disabled = false;
      }
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "tonal-btn compact";
    delBtn.textContent = "Remove";
    delBtn.addEventListener("click", async () => {
      const res = await sendRuntimeMessage({
        type: "sidepanel:deleteSchedule",
        payload: { id: task.id },
      }).catch(() => null);
      if (res?.tasks) {
        state.schedules = res.tasks;
        state.dueTasks = Array.isArray(res.dueTasks)
          ? res.dueTasks
          : state.schedules.filter((t) => t && t.due === true);
        renderDueReminderBanner();
        renderSettingsSchedulesList();
      }
    });

    actions.append(runBtn, delBtn);
    row.append(meta, actions);
    settingsSchedulesListEl.appendChild(row);
  }
}

let activeDueTaskId = null;

function renderDueReminderBanner() {
  if (!dueReminderBanner) return;
  const due = Array.isArray(state.dueTasks) ? state.dueTasks.filter((t) => t && t.id) : [];
  if (due.length === 0) {
    activeDueTaskId = null;
    dueReminderBanner.classList.add("hidden");
    dueReminderBanner.dataset.taskId = "";
    return;
  }
  const topTask = due[0];
  activeDueTaskId = topTask.id;
  dueReminderBanner.dataset.taskId = String(topTask.id);
  const extraSuffix = due.length > 1 ? ` (+${due.length - 1} more)` : "";
  if (dueReminderTitleEl) {
    dueReminderTitleEl.textContent = `Due now · ${topTask.name || "Scheduled reminder"}${extraSuffix}`;
  }
  if (dueReminderSubEl) {
    dueReminderSubEl.textContent = String(topTask.prompt || "").slice(0, 120);
  }
  dueReminderBanner.classList.remove("hidden");
}

async function runDueScheduledTask(taskId) {
  if (!taskId) return null;
  if (dueRunNowBtn) dueRunNowBtn.disabled = true;
  try {
    const activeTid = BOUND_TAB_ID || state.activeTab?.tabId || state.activeTab?.id || null;
    const res = await sendRuntimeMessage({
      type: "sidepanel:runScheduleNow",
      id: taskId,
      tabId: activeTid,
    });
    state.dueTasks = (state.dueTasks || []).filter((t) => t && t.id !== taskId);
    renderDueReminderBanner();
    if (res?.ok && res.sessionId) {
      closeAllSheets();
      await loadChromeSessionIntoView(res.sessionId).catch(() => {});
    } else if (res?.error && typeof showComposerNotice === "function") {
      showComposerNotice(res.error);
    }
    return res;
  } catch (err) {
    if (typeof showComposerNotice === "function") {
      showComposerNotice(err?.message || "Failed to run reminder.");
    }
    return null;
  } finally {
    if (dueRunNowBtn) dueRunNowBtn.disabled = false;
  }
}

function renderRecordingUI(rec = state.recording) {
  state.recording = rec || { active: false, stepCount: 0, maxActions: 120, steps: [] };
}

function renderPickerUI(picker = state.picker) {
  state.picker = picker || { active: false, tabId: null };
  const isActive =
    Boolean(state.picker.active) &&
    (!BOUND_TAB_ID || !state.picker.tabId || Number(state.picker.tabId) === BOUND_TAB_ID);
  elementPickerBar?.classList.toggle("hidden", !isActive);
  pickElementBtn?.classList.toggle("active", isActive);
}

function renderActivityStreamUI() {
  // Activity panel removed from sidebar chrome
}

function renderBridgeStatus(status) {
  if (!status) return;
  state.bridgeStatus = status;
  if (status.sitePermissions) state.sitePermissions = status.sitePermissions;
  if (status.picker) renderPickerUI(status.picker);

  const online = Boolean(status.nativeConnected);
  bridgeStatusPill?.classList.toggle("offline", !online);
  if (bridgePillText) bridgePillText.textContent = online ? "Live" : "Offline";
  bridgeReconnectRow?.classList.toggle("hidden", online);
  if (bridgeLabelEl) bridgeLabelEl.textContent = online ? "Connected" : "Native bridge offline";
  if (settingsBridgeStateEl) {
    settingsBridgeStateEl.textContent = online ? "Connected" : "Offline";
    settingsBridgeStateEl.classList.toggle("offline", !online);
  }
  settingsReconnectBtn?.classList.toggle("hidden", online);

  updateGreetingByTime();

  const attachedCount = Number(status.attachedTabCount || 0);
  const groups = Array.isArray(status.sessionGroups) ? status.sessionGroups : [];
  const isControlling = attachedCount > 0 || groups.length > 0;
  appShellEl?.classList.toggle("is-controlling", isControlling);

  if (!online && status.lastNativeError) {
    setupBanner?.classList.remove("hidden");
    bannerReconnectBtn?.classList.remove("hidden");
    if (setupBannerTitle) setupBannerTitle.textContent = "Native bridge disconnected";
    const extId = globalThis.chrome?.runtime?.id || "";
    const isOriginMismatch = /forbidden|not found|specified native messaging host/i.test(
      status.lastNativeError,
    );
    if (setupBannerDesc) {
      setupBannerDesc.textContent =
        isOriginMismatch && extId
          ? `${status.lastNativeError} (Extension ID: ${extId}). Re-run ./install.sh, then click Reconnect.`
          : `${status.lastNativeError} — run ./install.sh if not set up yet, then click Reconnect.`;
    }
  } else if (state.agentStatus && state.agentStatus.ok && !state.agentStatus.agyFound) {
    setupBanner?.classList.remove("hidden");
    bannerReconnectBtn?.classList.add("hidden");
    if (setupBannerTitle) setupBannerTitle.textContent = "Enable Antigravity CLI ('agy')";
    if (setupBannerDesc) {
      setupBannerDesc.textContent =
        "Install 'agy' from Antigravity Settings → CLI to chat directly inside this Side Panel.";
    }
  } else {
    setupBanner?.classList.add("hidden");
  }

  syncSharedPageChipUI();
  if (typeof repositionOpenPopover === "function") repositionOpenPopover();
}

function populateAgentCatalog(agentStatus) {
  if (!agentStatus || !agentStatus.ok) return;
  state.agentStatus = agentStatus;
  if (Array.isArray(agentStatus.availableCommands)) {
    state.agySkills = agentStatus.availableCommands;
  }
  if (Array.isArray(agentStatus.models) && agentStatus.models.length > 0) {
    state.models = agentStatus.models;
    if (!state.userSelectedModel && agentStatus.currentModelId && state.models.some((m) => m.modelId === agentStatus.currentModelId)) {
      state.modelId = agentStatus.currentModelId;
    } else if (!state.models.some((m) => m.modelId === state.modelId)) {
      state.modelId = agentStatus.currentModelId || state.models[0].modelId;
    }
  }
  if (
    !state.userSelectedModel &&
    agentStatus.currentThoughtLevel &&
    ["low", "medium", "high", "xhigh"].includes(String(agentStatus.currentThoughtLevel).toLowerCase())
  ) {
    state.thoughtLevel = String(agentStatus.currentThoughtLevel).toLowerCase();
    const families = buildGroupedModelFamilies(state.models);
    const activeFamily = families.find((f) => f.modelIds.has(state.modelId)) || families[0];
    if (activeFamily) {
      state.modelId = resolveFamilyModelIdForEffort(activeFamily, state.thoughtLevel);
    }
  }
  renderModelMenu();
  renderBridgeStatus(state.bridgeStatus);
}

function syncSelectionChipUI() {
  const sel = String(state.liveSelection || "").trim();
  if (!sel || sel === state.dismissedSelectionText) {
    selectionChipEl.classList.add("hidden");
    return;
  }
  selectionChipEl.classList.remove("hidden");
  selectionChipTextEl.textContent = sel.replace(/\s+/g, " ").slice(0, 56);
  selectionChipEl.title = sel.slice(0, 320);
}

function syncSharedPageChipUI() {
  const active = state.activeTab;
  if (!active) {
    activeTabChipEl.classList.add("hidden");
    reshareActiveTabBtn.classList.add("hidden");
    return;
  }

  const host = parseHost(active.url || "");
  const policy = getPolicyForHost(host);

  const syncFavicon = () => {
    if (active.favIconUrl && /^https?:|^data:/i.test(active.favIconUrl)) {
      activeTabFaviconEl.src = active.favIconUrl;
      activeTabFaviconEl.classList.remove("hidden");
      activeTabGlobeEl.classList.add("hidden");
    } else {
      activeTabFaviconEl.classList.add("hidden");
      activeTabGlobeEl.classList.remove("hidden");
    }
  };

  if (policy === "block" && host) {
    activeTabChipEl.classList.remove("hidden", "is-ask");
    activeTabChipEl.classList.add("is-blocked");
    activeTabChipEl.title = `Site access blocked for ${host} — click to inspect or change access`;
    reshareActiveTabBtn.classList.add("hidden");
    unshareActiveTabBtn.classList.add("hidden");
    activeTabTitleEl.textContent = active.title || host;
    activeTabPolicyDotEl?.classList.remove("hidden");
    if (activeTabPolicyTagEl) {
      activeTabPolicyTagEl.textContent = "Blocked";
      activeTabPolicyTagEl.className = "shared-page-policy-tag policy-block";
    }
    syncFavicon();
    return;
  }

  activeTabChipEl.classList.remove("is-blocked");
  unshareActiveTabBtn.classList.remove("hidden");

  if (state.includeActiveTab && policy !== "block") {
    activeTabChipEl.classList.remove("hidden");
    activeTabChipEl.classList.toggle("is-ask", Boolean(host && policy === "ask"));
    activeTabChipEl.title = host
      ? `Sharing ${host} (${policy === "ask" ? "Ask every time" : "Allowed"}) — click to preview bounded context & site access`
      : "Click to preview bounded page context";
    reshareActiveTabBtn.classList.add("hidden");
    activeTabTitleEl.textContent = active.title || host || "Current page";

    if (host && policy === "ask") {
      activeTabPolicyDotEl?.classList.remove("hidden");
      if (activeTabPolicyTagEl) {
        activeTabPolicyTagEl.textContent = "Ask";
        activeTabPolicyTagEl.className = "shared-page-policy-tag policy-ask";
      }
    } else {
      activeTabPolicyTagEl?.classList.add("hidden");
      activeTabPolicyDotEl?.classList.add("hidden");
    }
    syncFavicon();
  } else {
    activeTabChipEl.classList.add("hidden");
    activeTabChipEl.classList.remove("is-ask");
    reshareActiveTabBtn.classList.toggle("hidden", policy === "block");
  }
}

async function refreshLiveSelectionFromActiveTab() {
  const activeTid = state.activeTab?.tabId ?? state.activeTab?.id ?? null;
  if (!activeTid || !state.includeActiveTab) {
    if (!hasLiveContentSelection) {
      state.liveSelection = "";
      syncSelectionChipUI();
    }
    return;
  }
  const host = parseHost(state.activeTab.url || "");
  if (!host || getPolicyForHost(host) === "block") {
    state.liveSelection = "";
    hasLiveContentSelection = false;
    syncSelectionChipUI();
    return;
  }
  try {
    const res = await sendRuntimeMessage({
      type: "sidepanel:previewPageContext",
      tabId: activeTid,
      maxChars: 1200,
    });
    if (res?.ok && res.context) {
      const nextSel = String(res.context.selection || "").trim();
      if (nextSel) {
        if (nextSel !== state.liveSelection) {
          state.liveSelection = nextSel;
          syncSelectionChipUI();
        }
      } else if (!hasLiveContentSelection && state.liveSelection) {
        state.dismissedSelectionText = "";
        state.liveSelection = "";
        syncSelectionChipUI();
      }
    }
  } catch {}
}

function syncPreviewPageFavicon(favIconUrl) {
  if (!previewPageFaviconEl || !previewPageGlobeEl) return;
  if (favIconUrl && /^https?:|^data:/i.test(favIconUrl)) {
    previewPageFaviconEl.src = favIconUrl;
    previewPageFaviconEl.classList.remove("hidden");
    previewPageGlobeEl.classList.add("hidden");
  } else {
    previewPageFaviconEl.classList.add("hidden");
    previewPageGlobeEl.classList.remove("hidden");
  }
}

async function openBoundedPagePreview() {
  closeAllPopovers();
  closeAllSheets();
  pagePreviewPopover.classList.remove("hidden");
  syncPreviewPageFavicon(state.activeTab?.favIconUrl || "");
  previewPageTitle.textContent = state.activeTab?.title || "Inspecting page…";
  previewPageUrl.textContent = state.activeTab?.url || "";
  previewStatsRow.innerHTML = "";
  previewSelectionBox.classList.add("hidden");
  previewExcerptText.textContent = "Reading visible page context…";

  const host = parseHost(state.activeTab?.url || "");
  const policy = getPolicyForHost(host);
  for (const btn of previewSitePolicyGroup.querySelectorAll(".seg-btn")) {
    btn.classList.toggle("active", btn.dataset.sitePolicy === policy);
    btn.disabled = !host;
  }

  const res = await sendRuntimeMessage({
    type: "sidepanel:previewPageContext",
    tabId: state.activeTab?.tabId ?? state.activeTab?.id ?? null,
    maxChars: 4500,
  });

  if (!res?.ok || !res.context) {
    previewExcerptText.textContent = res?.error || "Page preview unavailable on internal browser pages.";
    return;
  }
  const ctx = res.context;
  syncPreviewPageFavicon(ctx.favIconUrl || state.activeTab?.favIconUrl || "");
  previewPageTitle.textContent = ctx.title || state.activeTab?.title || "(Untitled)";
  previewPageUrl.textContent = ctx.url || "";
  previewStatsRow.textContent = `${Number(ctx.linksCount || 0)} links · ${Number(ctx.buttonsCount || 0)} buttons · ${Number(ctx.inputsCount || 0)} inputs`;

  if (ctx.blockedBySitePolicy) {
    previewExcerptText.textContent = `Site access is blocked for ${ctx.host}. Switch to Allow or Ask above to share page context.`;
    return;
  }

  if (ctx.selection) {
    previewSelectionBox.classList.remove("hidden");
    previewSelectionText.textContent = ctx.selection;
  } else {
    previewSelectionBox.classList.add("hidden");
  }

  previewExcerptText.textContent =
    ctx.text || "(No readable body text extracted — restricted or empty page)";
}

function updateActiveTabBar(tabs, preferredWindowId = null) {
  state.allTabs = Array.isArray(tabs) ? tabs : [];
  const winId = preferredWindowId || state.bridgeStatus?.lastFocusedWindowId || null;
  const isNormalActive = (t) => t.active && !/^(chrome-extension):\/\//i.test(t.url || "");
  const boundTab = BOUND_TAB_ID
    ? state.allTabs.find((t) => Number(t.tabId ?? t.id) === BOUND_TAB_ID) || null
    : null;
  const active =
    boundTab ||
    state.allTabs.find(
      (t) => isNormalActive(t) && (t.focusedWindow || (winId && t.windowId === winId)),
    ) ||
    state.allTabs.find((t) => isNormalActive(t)) ||
    state.allTabs.find(
      (t) => t.active && (t.focusedWindow || (winId && t.windowId === winId)),
    ) ||
    state.allTabs.find((t) => t.active) ||
    null;
  const prevTab = state.activeTab;
  const prevTid = prevTab?.tabId ?? prevTab?.id ?? null;
  const nextTid = active?.tabId ?? active?.id ?? null;
  const changedTab = nextTid !== prevTid || active?.url !== prevTab?.url;
  state.activeTab = active;
  syncSharedPageChipUI();

  const validIds = new Set(state.allTabs.map((t) => t.tabId ?? t.id));
  for (const id of Array.from(state.mentionedTabIds)) {
    if (!validIds.has(id)) state.mentionedTabIds.delete(id);
  }
  renderAttachmentChips();
  if (changedTab) {
    state.dismissedSelectionText = "";
    if (prevTab) {
      hasLiveContentSelection = false;
      syncAnnotationsUI(0);
    }
    refreshLiveSelectionFromActiveTab();
  }
}

function renderAttachmentChips() {
  attachmentChipsEl.innerHTML = "";

  for (const elItem of state.pickedElements) {
    const chip = document.createElement("div");
    chip.className = "removable-chip picked-element-chip";
    chip.title = elItem.label ? `${elItem.selector} — ${elItem.label}` : elItem.selector;

    const ic = document.createElement("span");
    ic.innerHTML = SVG.targetXs;
    if (ic.firstElementChild) chip.appendChild(ic.firstElementChild);

    const lbl = document.createElement("span");
    lbl.textContent = (elItem.selector || elItem.tagName || "element").slice(0, 30);
    chip.appendChild(lbl);

    const rm = document.createElement("button");
    rm.type = "button";
    rm.className = "chip-dismiss-btn";
    rm.innerHTML = SVG.closeXs;
    rm.addEventListener("click", () => {
      state.pickedElements = state.pickedElements.filter((x) => x.id !== elItem.id);
      renderAttachmentChips();
      syncSendButtonState();
    });
    chip.appendChild(rm);
    attachmentChipsEl.appendChild(chip);
  }

  for (const tid of state.mentionedTabIds) {
    const tab = state.allTabs.find((t) => (t.tabId ?? t.id) === tid);
    if (!tab) continue;
    const chip = document.createElement("div");
    chip.className = "removable-chip";

    if (tab.favIconUrl && /^https?:|^data:/i.test(tab.favIconUrl)) {
      const fav = document.createElement("img");
      fav.className = "tab-favicon";
      fav.src = tab.favIconUrl;
      fav.alt = "";
      fav.addEventListener("error", () => fav.remove());
      chip.appendChild(fav);
    }

    const lbl = document.createElement("span");
    lbl.textContent = `@${(tab.title || tab.url || `Tab ${tid}`).slice(0, 26)}`;
    chip.appendChild(lbl);

    const rm = document.createElement("button");
    rm.type = "button";
    rm.className = "chip-dismiss-btn";
    rm.innerHTML = SVG.closeXs;
    rm.addEventListener("click", () => {
      state.mentionedTabIds.delete(tid);
      renderAttachmentChips();
    });
    chip.appendChild(rm);
    attachmentChipsEl.appendChild(chip);
  }

  if (state.screenshot) {
    const chip = document.createElement("div");
    chip.className = "removable-chip";
    if (state.screenshot.dataUrl) {
      const thumb = document.createElement("img");
      thumb.className = "shot-thumb";
      thumb.src = state.screenshot.dataUrl;
      thumb.alt = "";
      chip.appendChild(thumb);
    }
    const lbl = document.createElement("span");
    lbl.textContent = "Tab screenshot";
    chip.appendChild(lbl);

    const rm = document.createElement("button");
    rm.type = "button";
    rm.className = "chip-dismiss-btn";
    rm.innerHTML = SVG.closeXs;
    rm.addEventListener("click", () => {
      state.screenshot = null;
      renderAttachmentChips();
      syncSendButtonState();
    });
    chip.appendChild(rm);
    attachmentChipsEl.appendChild(chip);
  }

  for (const fileItem of state.attachedFiles) {
    const chip = document.createElement("div");
    chip.className = "removable-chip";
    if (fileItem.kind === "image" && fileItem.dataUrl) {
      const thumb = document.createElement("img");
      thumb.className = "shot-thumb";
      thumb.src = fileItem.dataUrl;
      thumb.alt = "";
      chip.appendChild(thumb);
    } else {
      const ic = document.createElement("span");
      ic.innerHTML = SVG.fileXs;
      chip.appendChild(ic.firstElementChild);
    }
    const lbl = document.createElement("span");
    lbl.textContent = fileItem.name;
    chip.appendChild(lbl);

    const rm = document.createElement("button");
    rm.type = "button";
    rm.className = "chip-dismiss-btn";
    rm.innerHTML = SVG.closeXs;
    rm.addEventListener("click", () => {
      state.attachedFiles = state.attachedFiles.filter((f) => f.id !== fileItem.id);
      renderAttachmentChips();
      syncSendButtonState();
    });
    chip.appendChild(rm);
    attachmentChipsEl.appendChild(chip);
  }
}

let composerNoticeTimer = null;

function showComposerNotice(message) {
  if (!composerNoticeEl) return;
  if (composerNoticeTimer) clearTimeout(composerNoticeTimer);
  composerNoticeEl.textContent = String(message || "");
  composerNoticeEl.classList.remove("hidden");
  composerNoticeTimer = setTimeout(() => {
    composerNoticeEl.classList.add("hidden");
  }, 4600);
}

const KNOWN_BINARY_EXT_RE =
  /\.(pdf|zip|gz|tgz|tar|rar|7z|dmg|pkg|iso|exe|dll|so|dylib|bin|wasm|sqlite|sqlite3|db|doc|docx|xls|xlsx|ppt|pptx|odt|epub|mp3|wav|ogg|flac|m4a|mp4|mov|avi|mkv|webm|woff|woff2|ttf|otf|ico)$/i;
const KNOWN_BINARY_MIME_RE =
  /^(application\/(pdf|zip|gzip|x-gzip|x-tar|x-rar|x-7z|wasm|vnd\.openxmlformats|msword|vnd\.ms-)|audio\/|video\/|font\/)/i;

async function isLikelyBinaryFile(file) {
  const name = String(file?.name || "");
  const mime = String(file?.type || "").toLowerCase();
  if (KNOWN_BINARY_EXT_RE.test(name) || KNOWN_BINARY_MIME_RE.test(mime)) {
    return true;
  }
  try {
    const probeSlice = file.slice(0, 4096);
    if (typeof probeSlice.arrayBuffer === "function") {
      const bytes = new Uint8Array(await probeSlice.arrayBuffer());
      for (let i = 0; i < bytes.length; i++) {
        if (bytes[i] === 0) return true;
      }
    }
  } catch {}
  return false;
}

async function handleFilesAdded(fileList) {
  const incoming = Array.from(fileList || []);
  for (const file of incoming) {
    if (state.attachedFiles.length >= 8) {
      showComposerNotice("Maximum of 8 attachments reached.");
      break;
    }
    const id = `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    if (file.type.startsWith("image/")) {
      const dataUrl = await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => resolve("");
        reader.readAsDataURL(file);
      });
      const base64 = dataUrl.includes(",") ? dataUrl.split(",")[1] : "";
      if (base64) {
        state.attachedFiles.push({
          id,
          name: file.name || "pasted-image.png",
          mimeType: file.type || "image/png",
          kind: "image",
          dataUrl,
          base64,
          size: file.size,
        });
      }
    } else if (file.size > 2 * 1024 * 1024) {
      showComposerNotice(`"${file.name || "File"}" exceeds the 2 MB text attachment limit.`);
    } else if (await isLikelyBinaryFile(file)) {
      showComposerNotice(`"${file.name || "Binary file"}" cannot be read as text. Attach images or code/text files.`);
    } else {
      try {
        const textContent = await file.text();
        if (textContent.includes("\u0000")) {
          showComposerNotice(`"${file.name || "Binary file"}" contains binary data and was skipped.`);
          continue;
        }
        state.attachedFiles.push({
          id,
          name: file.name || "attachment.txt",
          mimeType: file.type || "text/plain",
          kind: "file",
          textContent: textContent.slice(0, 32_000),
          size: file.size,
        });
      } catch {}
    }
  }
  renderAttachmentChips();
  syncSendButtonState();
}

function appendUserMessageDOM(text, attachments = [], opts = {}) {
  welcomeStateEl?.classList.add("hidden");
  const turnWrap = document.createElement("div");
  turnWrap.className = "user-turn-wrap";
  if (opts?.requestId) {
    turnWrap.dataset.requestId = String(opts.requestId);
  }

  if (Array.isArray(attachments) && attachments.length > 0) {
    const attRow = document.createElement("div");
    attRow.className = "msg-attachments";
    for (const att of attachments) {
      const b = document.createElement("span");
      b.className = att.kind === "element" ? "att-badge att-element" : "att-badge";
      if (att.kind === "screenshot" || att.kind === "image") {
        b.innerHTML = `${SVG.imageXs}<span>${escapeHtml(att.label || "Image")}</span>`;
      } else if (att.kind === "file") {
        b.innerHTML = `${SVG.fileXs}<span>${escapeHtml(att.label || "File")}</span>`;
      } else if (att.kind === "selection") {
        b.innerHTML = `${SVG.quoteXs}<span>${escapeHtml(att.preview || "Selection")}</span>`;
      } else if (att.kind === "element") {
        b.innerHTML = `${SVG.targetXs}<span>${escapeHtml(att.selector || att.label || "Element")}</span>`;
      } else {
        b.innerHTML = `${SVG.globeXs}<span>${escapeHtml(att.title || "Shared page")}</span>`;
      }
      attRow.appendChild(b);
    }
    turnWrap.appendChild(attRow);
  }

  const bubble = document.createElement("div");
  bubble.className = "msg-user";
  if (opts?.requestId) {
    bubble.dataset.requestId = String(opts.requestId);
  }
  const txtEl = document.createElement("div");
  txtEl.className = "msg-user-text";
  txtEl.textContent = text;
  bubble.appendChild(txtEl);

  turnWrap.appendChild(bubble);
  messagesListEl.appendChild(turnWrap);
  updateEmptyState();
  scrollToBottom(true);
  return turnWrap;
}

function createAssistantTurnDOM({
  thoughts = "",
  toolCalls = [],
  text = "",
  userPromptForShortcut = "",
  streaming = false,
} = {}) {
  welcomeStateEl?.classList.add("hidden");
  const container = document.createElement("div");
  container.className = "msg-assistant";

  const metaRow = document.createElement("div");
  metaRow.className = "assistant-meta-row";

  const sparkleEl = document.createElement("span");
  sparkleEl.className = `assistant-sparkle${streaming ? " streaming" : ""}`;
  sparkleEl.innerHTML = SVG.sparkle;

  const thoughtToggleBtn = document.createElement("button");
  thoughtToggleBtn.type = "button";
  const isThoughtStreaming = Boolean(streaming && !text);
  thoughtToggleBtn.className = `thought-toggle-btn${thoughts ? "" : " hidden"}${isThoughtStreaming ? " is-streaming" : ""}`;
  if (isThoughtStreaming) {
    thoughtToggleBtn.classList.add("is-streaming");
  }
  const startOpen = Boolean(streaming && thoughts && !text);
  thoughtToggleBtn.setAttribute("aria-expanded", startOpen ? "true" : "false");

  const thoughtLabel = document.createElement("span");
  thoughtLabel.className = "thought-label";
  thoughtLabel.textContent = streaming && !text ? "Thinking…" : "Show thinking";
  thoughtToggleBtn.innerHTML = "";
  thoughtToggleBtn.append(thoughtLabel);
  thoughtToggleBtn.insertAdjacentHTML("beforeend", SVG.chevronDown);

  const thoughtBody = document.createElement("div");
  thoughtBody.className = `thought-body${startOpen ? "" : " hidden"}`;
  thoughtBody.textContent = thoughts || "";

  thoughtToggleBtn.addEventListener("click", () => {
    const expanded = thoughtToggleBtn.getAttribute("aria-expanded") === "true";
    const next = !expanded;
    thoughtToggleBtn.setAttribute("aria-expanded", next ? "true" : "false");
    thoughtBody.classList.toggle("hidden", !next);
    if (!container.dataset.streaming) {
      thoughtLabel.textContent = next ? "Hide thinking" : "Show thinking";
    }
  });

  metaRow.append(sparkleEl, thoughtToggleBtn);

  const toolsStack = document.createElement("div");
  toolsStack.className = "tool-calls-stack";
  const toolNodesById = new Map();
  const toolDataById = new Map();

  const formatToolDetailsText = (tc) => {
    const sections = [];
    const parsedArgs = parseToolArguments(tc);
    if (parsedArgs !== null && parsedArgs !== undefined) {
      sections.push(`Input:\n${JSON.stringify(parsedArgs, null, 2)}`);
    }
    if (tc?.rawOutput !== undefined && tc?.rawOutput !== null && tc.rawOutput !== "") {
      const out =
        typeof tc.rawOutput === "string" ? tc.rawOutput : JSON.stringify(tc.rawOutput, null, 2);
      sections.push(`Output:\n${out}`);
    } else if (Array.isArray(tc?.content) && tc.content.length > 0) {
      const txt = tc.content
        .map((c) => c?.content?.text || c?.text || (typeof c === "string" ? c : JSON.stringify(c)))
        .filter(Boolean)
        .join("\n");
      if (txt) sections.push(`Output:\n${txt}`);
    }
    if (Array.isArray(tc?.locations) && tc.locations.length > 0) {
      sections.push(
        `Locations:\n${tc.locations.map((loc) => loc?.path || JSON.stringify(loc)).join("\n")}`,
      );
    }
    const combined = sections.join("\n\n");
    return combined.length > 4000 ? `${combined.slice(0, 4000)}\n…` : combined;
  };

  const upsertToolCard = (tc) => {
    if (!tc) return;
    const id = tc.toolCallId || `tc-${Math.random()}`;
    const merged = { ...(toolDataById.get(id) || {}), ...tc };
    toolDataById.set(id, merged);
    let card = toolNodesById.get(id);
    if (!card) {
      card = document.createElement("div");
      card.className = "tool-card";
      card.dataset.toolCallId = String(id);
      card.innerHTML = `<div class="tool-card-header"><span class="tool-indicator">${SVG.spinner}</span><span class="tool-card-title"></span><span class="tool-card-chevron hidden">${SVG.chevronDown}</span></div><pre class="tool-card-details hidden"></pre>`;
      const header = card.querySelector(".tool-card-header");
      const detailsEl = card.querySelector(".tool-card-details");
      header.addEventListener("click", () => {
        if (!detailsEl.textContent) return;
        const expanded = card.classList.toggle("expanded");
        detailsEl.classList.toggle("hidden", !expanded);
      });
      toolNodesById.set(id, card);
      toolsStack.appendChild(card);
    }
    const isDone = merged.status === "completed";
    const isFailed = merged.status === "failed";
    card.classList.toggle("completed", isDone);
    card.classList.toggle("failed", isFailed);
    card.querySelector(".tool-indicator").innerHTML = isDone
      ? SVG.checkSmall
      : isFailed
        ? SVG.alertSmall
        : SVG.spinner;
    card.querySelector(".tool-card-title").textContent =
      merged.title || merged.name || "Browser action";
    const detailsText = formatToolDetailsText(merged);
    const detailsEl = card.querySelector(".tool-card-details");
    const chevronEl = card.querySelector(".tool-card-chevron");
    detailsEl.textContent = detailsText;
    const hasDetails = Boolean(detailsText);
    card.classList.toggle("has-details", hasDetails);
    chevronEl.classList.toggle("hidden", !hasDetails);
  };

  if (Array.isArray(toolCalls)) {
    for (const tc of toolCalls) upsertToolCard(tc);
  }

  const permissionsStack = document.createElement("div");
  permissionsStack.className = "tool-calls-stack";

  const mdBody = document.createElement("div");
  mdBody.className = "md-body";
  const liquidCache = new Map();
  const mdSegmentCache = new Map();
  const streamingPlaceholderCache = new Map();
  if (streaming) {
    container.dataset.streaming = "1";
  }
  if (text) {
    if (typeof renderMarkdownIntoElement === "function") {
      renderMarkdownIntoElement(mdBody, text, {
        container,
        liquidCache,
        mdSegmentCache,
        streamingPlaceholderCache,
        streaming: Boolean(streaming),
      });
    } else {
      mdBody.innerHTML = renderMarkdownSafe(text);
    }
  } else if (streaming && !thoughts && (!Array.isArray(toolCalls) || toolCalls.length === 0)) {
    mdBody.innerHTML = `<span class="streaming-placeholder">Thinking…</span>`;
  }

  const footer = document.createElement("div");
  footer.className = `turn-footer${streaming ? " hidden" : ""}`;

  const copyTurnBtn = document.createElement("button");
  copyTurnBtn.type = "button";
  copyTurnBtn.className = "turn-action-btn";
  copyTurnBtn.title = "Copy response";
  copyTurnBtn.setAttribute("aria-label", "Copy response");
  copyTurnBtn.innerHTML = SVG.copySm;

  const retryTurnBtn = document.createElement("button");
  retryTurnBtn.type = "button";
  retryTurnBtn.className = "turn-action-btn";
  retryTurnBtn.title = "Retry";
  retryTurnBtn.setAttribute("aria-label", "Retry");
  retryTurnBtn.innerHTML = SVG.retrySm;
  retryTurnBtn.addEventListener("click", () => {
    if (!state.running && userPromptForShortcut) {
      sendPromptNow(userPromptForShortcut);
    }
  });

  const openAppBtn = document.createElement("button");
  openAppBtn.type = "button";
  openAppBtn.className = "turn-action-btn";
  openAppBtn.title = "Open in Antigravity app";
  openAppBtn.setAttribute("aria-label", "Open in Antigravity app");
  openAppBtn.innerHTML = SVG.openExtSm;
  openAppBtn.addEventListener("click", () => openInDesktopApp());

  footer.append(copyTurnBtn, retryTurnBtn, openAppBtn);
  container.append(metaRow, thoughtBody, toolsStack, permissionsStack, mdBody, footer);
  messagesListEl.appendChild(container);
  if (typeof updateEmptyState === "function") {
    updateEmptyState();
  } else {
    appShellEl?.classList.remove("is-empty");
  }
  scrollToBottom(true);

  const refs = {
    container,
    sparkleEl,
    thoughtToggleBtn,
    thoughtLabel,
    thoughtBody,
    toolsStack,
    permissionsStack,
    upsertToolCard,
    mdBody,
    footer,
    liquidCache,
    mdSegmentCache,
    streamingPlaceholderCache,
    streaming: Boolean(streaming),
    rawText: text || "",
    rawThoughts: thoughts || "",
  };

  let copyResetTimer = null;
  copyTurnBtn.addEventListener("click", () => {
    const content = refs.rawText || mdBody.innerText || "";
    if (!content) return;
    navigator.clipboard?.writeText(content).then(() => {
      if (copyResetTimer) clearTimeout(copyResetTimer);
      copyTurnBtn.innerHTML = SVG.checkSmall || SVG.copySm;
      copyTurnBtn.title = "Copied";
      copyTurnBtn.setAttribute("aria-label", "Copied");
      copyTurnBtn.classList.add("copied");
      copyResetTimer = setTimeout(() => {
        copyTurnBtn.innerHTML = SVG.copySm;
        copyTurnBtn.title = "Copy response";
        copyTurnBtn.setAttribute("aria-label", "Copy response");
        copyTurnBtn.classList.remove("copied");
      }, 1400);
    });
  });

  return refs;
}

function finalizeAssistantTurnDOM(refs) {
  if (!refs) return;
  delete refs.container.dataset.streaming;
  refs.streaming = false;
  if (refs.rawText && typeof renderMarkdownIntoElement === "function") {
    renderMarkdownIntoElement(refs.mdBody, refs.rawText, refs);
  }
  refs.sparkleEl.classList.remove("streaming");
  refs.thoughtToggleBtn.classList.remove("is-streaming");
  if (refs.rawThoughts) {
    const isExpanded = refs.thoughtToggleBtn.getAttribute("aria-expanded") === "true";
    refs.thoughtLabel.textContent = isExpanded ? "Hide thinking" : "Show thinking";
  }
  refs.footer.classList.remove("hidden");
}

function parseToolArguments(toolCall) {
  if (!toolCall || typeof toolCall !== "object") return null;
  const raw =
    toolCall.args ??
    toolCall.rawInput ??
    toolCall.input ??
    toolCall.arguments ??
    null;
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      return JSON.parse(trimmed);
    } catch {
      return { raw: trimmed };
    }
  }
  return typeof raw === "object" ? raw : { value: raw };
}

async function applyPermissionModeChange(nextMode) {
  const normMode = normalizeAcpModeId(nextMode);
  state.permissionMode = normMode;
  updateApprovalUI();
  await sendRuntimeMessage({
    type: "sidepanel:saveSettings",
    settings: { defaultApprovalMode: state.permissionMode },
  }).catch(() => {});
  await sendRuntimeMessage({
    type: "sidepanel:setConfig",
    payload: {
      sessionId: state.currentSessionId || null,
      modeId: state.permissionMode,
      permissionMode: state.permissionMode,
    },
  }).catch(() => {});
}

function renderPermissionRequestCard(refs, payload) {
  if (!refs) return;
  const { permRequestId, toolCall, options } = payload;
  if (permRequestId && refs.permissionsStack) {
    const existing = Array.from(refs.permissionsStack.querySelectorAll(".permission-card")).find(
      (el) => el.dataset.permRequestId === String(permRequestId),
    );
    if (existing) return;
  }
  const card = document.createElement("div");
  card.className = "permission-card";
  if (permRequestId) {
    card.dataset.permRequestId = String(permRequestId);
  }
  const parsedArgs = parseToolArguments(toolCall);
  const toolKind = String(toolCall?.name || toolCall?.kind || "").toLowerCase();
  const mcpInnerTool =
    toolKind === "call_mcp_tool" ||
    parsedArgs?.ToolName ||
    parsedArgs?.toolName ||
    parsedArgs?.tool_name
      ? parsedArgs?.ToolName || parsedArgs?.toolName || parsedArgs?.tool_name || null
      : null;
  const mcpInnerArgs = parsedArgs?.Arguments ?? parsedArgs?.arguments ?? null;
  const rawName = mcpInnerTool || toolCall?.name || toolCall?.title || "action";
  const readableTitle = String(toolCall?.title || "").trim();
  const displayName =
    readableTitle && readableTitle !== rawName && !/[{}[\]]/.test(readableTitle) && readableTitle.length <= 64
      ? readableTitle
      : String(rawName).replace(/_/g, " ");
  const toolTitle = readableTitle || displayName || "Action";
  const detailText =
    parsedArgs?.CommandLine ||
    parsedArgs?.command ||
    (mcpInnerArgs
      ? typeof mcpInnerArgs === "string"
        ? mcpInnerArgs
        : JSON.stringify(mcpInnerArgs, null, 2)
      : "") ||
    (parsedArgs ? JSON.stringify(parsedArgs, null, 2) : "") ||
    toolTitle;

  const headerEl = document.createElement("div");
  headerEl.className = "perm-header";
  headerEl.textContent = `Approve ${displayName}?`;

  const detailEl = document.createElement("div");
  detailEl.className = "perm-detail";
  detailEl.textContent = detailText;

  const actionsRow = document.createElement("div");
  actionsRow.className = "perm-actions";

  card.append(headerEl, detailEl, actionsRow);

  const opts =
    Array.isArray(options) && options.length > 0
      ? options
      : [
          { optionId: "deny", name: "Deny", kind: "reject_once" },
          { optionId: "allow", name: "Allow", kind: "allow_once" },
          { optionId: "allow_always", name: "Allow Always", kind: "allow_always" },
        ];

  const allowOpt =
    opts.find((o) => /allow_once/i.test(o.kind || o.optionId || "")) ||
    opts.find((o) => /allow/i.test(o.kind || o.optionId || "") && !/always/i.test(o.kind || o.name || "")) ||
    opts.find((o) => /allow/i.test(o.kind || o.optionId || "")) ||
    opts[0];

  const hasAlwaysOption = opts.some((o) => /always/i.test(o.kind || o.optionId || o.name || ""));
  for (const opt of opts) {
    const btn = document.createElement("button");
    btn.type = "button";
    const isPrimary = opt === allowOpt && /allow/i.test(opt.kind || opt.optionId || "");
    btn.className = isPrimary ? "primary-pill-btn compact" : "tonal-btn compact";
    btn.textContent = opt.name || opt.optionId;
    btn.addEventListener("click", async () => {
      card.remove();
      await sendRuntimeMessage({
        type: "sidepanel:respondPermission",
        permRequestId,
        optionId: opt.optionId,
      });
    });
    actionsRow.appendChild(btn);
    if (isPrimary && !hasAlwaysOption) {
      const sessionBtn = document.createElement("button");
      sessionBtn.type = "button";
      sessionBtn.className = "tonal-btn compact";
      sessionBtn.textContent = "Allow for session";
      sessionBtn.addEventListener("click", async () => {
        card.remove();
        await sendRuntimeMessage({
          type: "sidepanel:respondPermission",
          permRequestId,
          optionId: opt.optionId,
          rememberForSession: true,
        });
      });
      actionsRow.appendChild(sessionBtn);
    }
  }

  refs.permissionsStack.appendChild(card);
  scrollToBottom(true);
}

function renderSiteAccessConfirmationCard(refs, gateInfo, retryCallback) {
  const host = gateInfo.host || "this site";
  refs.sparkleEl.classList.remove("streaming");
  refs.mdBody.innerHTML = "";

  const card = document.createElement("div");
  card.className = "permission-card";
  card.innerHTML = `
    <div class="perm-header">Allow Antigravity to access ${escapeHtml(host)}?</div>
    <div class="perm-detail">${escapeHtml(gateInfo.url || host)}</div>
    <div class="perm-actions">
      <button type="button" class="tonal-btn compact" data-site-act="block">Block site</button>
      <button type="button" class="tonal-btn compact" data-site-act="once">Allow once</button>
      <button type="button" class="primary-pill-btn compact" data-site-act="always">Always allow</button>
    </div>
  `;

  card.querySelector('[data-site-act="once"]').addEventListener("click", () => {
    state.confirmedHostsForSession.add(host);
    refs.container.remove();
    retryCallback();
  });

  card.querySelector('[data-site-act="always"]').addEventListener("click", async () => {
    const res = await sendRuntimeMessage({
      type: "sidepanel:setSitePermission",
      host,
      policy: "allow",
    });
    if (res?.permissions) state.sitePermissions = res.permissions;
    state.confirmedHostsForSession.add(host);
    syncSharedPageChipUI();
    refs.container.remove();
    retryCallback();
  });

  card.querySelector('[data-site-act="block"]').addEventListener("click", async () => {
    const res = await sendRuntimeMessage({
      type: "sidepanel:setSitePermission",
      host,
      policy: "block",
    });
    if (res?.permissions) state.sitePermissions = res.permissions;
    syncSharedPageChipUI();
    card.innerHTML = `<div class="perm-header">Access blocked for ${escapeHtml(host)}</div>`;
  });

  refs.permissionsStack.appendChild(card);
  scrollToBottom(true);
}

function handleIncomingAgentEvent(payload = {}) {
  const { event, requestId, sessionId, previousSessionId, update, tabId } = payload;
  const matchesTab = !(
    typeof BOUND_TAB_ID === "number" &&
    BOUND_TAB_ID &&
    tabId &&
    Number(tabId) !== BOUND_TAB_ID
  );
  const matchesMigratedSession = Boolean(
    previousSessionId && state.currentSessionId && state.currentSessionId === previousSessionId,
  );
  const matchesSession = Boolean(
    matchesMigratedSession ||
      (state.currentSessionId && sessionId && sessionId === state.currentSessionId),
  );
  if (!matchesTab && !matchesSession) {
    return;
  }
  if (
    event !== "session_created" &&
    sessionId &&
    state.currentSessionId &&
    sessionId !== state.currentSessionId
  ) {
    return;
  }

  if (event === "permission_resolved") {
    if (payload.permRequestId) {
      const targetId = String(payload.permRequestId);
      const container =
        typeof document?.querySelectorAll === "function" ? document : messagesListEl;
      const cards = container?.querySelectorAll?.(".permission-card") || [];
      for (const c of cards) {
        if (c.dataset?.permRequestId === targetId) {
          c.remove();
        }
      }
    }
    return;
  }

  if (event === "session_created" && sessionId) {
    if ((matchesTab && requestId === state.activeRequestId) || matchesMigratedSession) {
      state.currentSessionId = sessionId;
      if (typeof syncTabPanelState === "function") {
        syncTabPanelState({ sessionId }, true);
      }
      if (typeof notifyPortBoundSession === "function") {
        notifyPortBoundSession(sessionId);
      }
      if (typeof syncSessionBriefUI === "function") {
        syncSessionBriefUI();
      }
    }
    return;
  }

  if (event === "session_update" && update?.sessionUpdate === "session_info_update" && update.title) {
    if (matchesSession || (matchesTab && (!requestId || requestId === state.activeRequestId))) {
      state.sessionTitle = update.title;
      if (headerTitleEl) headerTitleEl.textContent = update.title;
    }
    return;
  }

  if (requestId && requestId !== state.activeRequestId) {
    return;
  }

  if (event === "permission_request") {
    renderPermissionRequestCard(liveAssistantRefs, payload);
    return;
  }

  if (event === "session_update" && update) {
    if (!liveAssistantRefs) return;
    const stickBottom = isNearBottom();

    if (update.sessionUpdate === "agent_thought_chunk" && update.content?.text) {
      liveAssistantRefs.rawThoughts += update.content.text;
      liveAssistantRefs.thoughtToggleBtn.classList.remove("hidden");
      liveAssistantRefs.thoughtToggleBtn.classList.add("is-streaming");
      if (!liveAssistantRefs.rawText) {
        liveAssistantRefs.mdBody.innerHTML = "";
        liveAssistantRefs.thoughtLabel.textContent = "Thinking…";
        liveAssistantRefs.thoughtToggleBtn.setAttribute("aria-expanded", "true");
        liveAssistantRefs.thoughtBody.classList.remove("hidden");
      }
      liveAssistantRefs.thoughtBody.textContent = liveAssistantRefs.rawThoughts;
    } else if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") {
      if (!liveAssistantRefs.rawText) {
        liveAssistantRefs.mdBody.innerHTML = "";
      }
      liveAssistantRefs.upsertToolCard(update);
    } else if (update.sessionUpdate === "agent_message_chunk" && update.content?.text) {
      liveAssistantRefs.rawText += update.content.text;
      liveAssistantRefs.thoughtToggleBtn.classList.remove("is-streaming");
      liveAssistantRefs.thoughtToggleBtn.setAttribute("aria-expanded", "false");
      liveAssistantRefs.thoughtBody.classList.add("hidden");
      liveAssistantRefs.thoughtLabel.textContent = "Show thinking";
      if (typeof renderMarkdownIntoElement === "function") {
        renderMarkdownIntoElement(liveAssistantRefs.mdBody, liveAssistantRefs.rawText, liveAssistantRefs);
      } else {
        liveAssistantRefs.mdBody.innerHTML = renderMarkdownSafe(liveAssistantRefs.rawText);
      }
    }

    if (stickBottom) scrollToBottom(true);
  }
}

async function stopRunningPrompt() {
  if (!state.running) return;
  await sendRuntimeMessage({
    type: "sidepanel:cancelPrompt",
    sessionId: state.currentSessionId || null,
    requestId: state.activeRequestId || null,
  });
}

async function sendPromptNow(overridePromptText = null, retryContext = null) {
  if (state.running) {
    return;
  }

  let rawInput =
    retryContext?.rawInput ??
    (overridePromptText !== null ? String(overridePromptText) : promptInput.value.trim());

  if (!rawInput && (state.attachedFiles.length > 0 || state.pickedElements.length > 0 || state.screenshot)) {
    rawInput =
      state.pickedElements.length > 0
        ? "Inspect the selected webpage element(s) and help me with them."
        : "Analyze the attached context and help me with it.";
  }
  if (!rawInput) return;

  if (!retryContext && rawInput.startsWith("/")) {
    const rawBody = rawInput.slice(1);
    const spaceIdx = rawBody.search(/\s/);
    const tokenRaw = spaceIdx === -1 ? rawBody : rawBody.slice(0, spaceIdx);
    const token = tokenRaw.toLowerCase();
    const rest = spaceIdx === -1 ? "" : rawBody.slice(spaceIdx).trim();
    const allShortcuts = [...(state.shortcuts.custom || []), ...(state.shortcuts.builtin || [])];
    const matched = allShortcuts.find((s) => String(s.command || "").toLowerCase() === token);
    if (matched) {
      setInteractionMode("agent");
      rawInput = rest ? `${matched.prompt}\n\nAdditional context: ${rest}` : matched.prompt;
    } else {
      const matchedSkill = (state.agySkills || []).find(
        (sk) => String(sk.name || "").toLowerCase() === token,
      );
      if (matchedSkill) {
        rawInput = rest ? `/${matchedSkill.name} ${rest}` : `/${matchedSkill.name}`;
      }
    }
  }

  promptInput.value = "";
  syncComposerTextareaLayout();
  closeAllPopovers();

  const includeSelection =
    retryContext?.includeSelection ??
    Boolean(state.liveSelection && state.liveSelection !== state.dismissedSelectionText);
  const selectionOverride = retryContext?.selectionOverride ?? (includeSelection ? state.liveSelection : null);
  const consumedSelection = includeSelection && selectionOverride ? String(selectionOverride) : null;
  const sessionBriefPayload =
    typeof state.sessionBrief === "string" ? state.sessionBrief.trim().slice(0, 1000) : "";
  const screenshotSnapshot = retryContext ? retryContext.screenshotSnapshot || null : state.screenshot;
  const screenshotBase64 = retryContext ? retryContext.screenshotBase64 : state.screenshot?.base64 || null;
  const filesPayload = retryContext ? retryContext.filesPayload : state.attachedFiles.slice();
  const pickedPayload = retryContext ? retryContext.pickedPayload || [] : state.pickedElements.slice();

  const requestId = `ui-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  let optimisticUserNode = null;
  if (!retryContext) {
    const attachmentsPreview = [];
    const activeHost = parseHost(state.activeTab?.url || "");
    const activeTid = state.activeTab?.tabId ?? state.activeTab?.id ?? null;
    if (state.includeActiveTab && state.activeTab && getPolicyForHost(activeHost) !== "block") {
      attachmentsPreview.push({
        kind: "active-tab",
        tabId: activeTid,
        title: state.activeTab.title || state.activeTab.url,
      });
    }
    if (includeSelection && selectionOverride) {
      attachmentsPreview.push({
        kind: "selection",
        preview: selectionOverride.slice(0, 60),
      });
    }
    for (const tid of state.mentionedTabIds) {
      const t = state.allTabs.find((x) => (x.tabId ?? x.id) === tid);
      if (t) attachmentsPreview.push({ kind: "mentioned-tab", tabId: tid, title: t.title || t.url });
    }
    for (const pEl of pickedPayload) {
      attachmentsPreview.push({
        kind: "element",
        selector: pEl.selector || pEl.tagName || "element",
        label: pEl.label || pEl.selector || "Element",
      });
    }
    if (screenshotBase64) {
      attachmentsPreview.push({ kind: "screenshot", label: "Tab screenshot" });
    }
    for (const f of filesPayload) {
      attachmentsPreview.push({ kind: f.kind, label: f.name });
    }

    state.screenshot = null;
    state.attachedFiles = [];
    state.pickedElements = [];
    if (consumedSelection) {
      state.dismissedSelectionText = consumedSelection;
      state.liveSelection = "";
      hasLiveContentSelection = false;
      syncSelectionChipUI();
    }
    renderAttachmentChips();
    syncSendButtonState();

    optimisticUserNode = appendUserMessageDOM(rawInput, attachmentsPreview, { requestId }) || null;
    const userNodes = messagesListEl.querySelectorAll(".msg-user");
    const lastUserNode = userNodes[userNodes.length - 1];
    if (lastUserNode && !lastUserNode.dataset.requestId) {
      lastUserNode.dataset.requestId = requestId;
    }
    if (!optimisticUserNode && lastUserNode) {
      optimisticUserNode = lastUserNode;
    }
  }

  const currentTurnRefs = createAssistantTurnDOM({
    userPromptForShortcut: rawInput,
    streaming: true,
  });
  liveAssistantRefs = currentTurnRefs;

  currentTurnRefs.container.dataset.requestId = requestId;
  state.activeRequestId = requestId;
  state.managedRequestId = requestId;
  updateRunningUI(true);

  setInteractionMode("agent");
  let conflictSessionId = null;
  let conflictNotice = "";
  try {
    const activeTid = BOUND_TAB_ID || state.activeTab?.tabId || state.activeTab?.id || null;
    const res = await sendRuntimeMessage({
      type: "sidepanel:sendPrompt",
      payload: {
        requestId,
        tabId: activeTid,
        sessionId: state.currentSessionId,
        userText: rawInput,
        interactionMode: "agent",
        modeId: normalizeAcpModeId(state.permissionMode),
        permissionMode: normalizeAcpModeId(state.permissionMode),
        modelId: state.modelId || null,
        thoughtLevel: state.thoughtLevel || "medium",
        includeActiveTab: Boolean(state.includeActiveTab),
        activeTabId: activeTid,
        includeSelection,
        selectionOverride,
        mentionedTabIds: Array.from(state.mentionedTabIds),
        pickedElements: pickedPayload,
        screenshotBase64,
        attachedFiles: filesPayload,
        cwd: state.settings.cwd || null,
        customInstructions: state.settings.customInstructions || null,
        sessionBrief: sessionBriefPayload || null,
        siteAccessConfirmedHosts: Array.from(state.confirmedHostsForSession),
      },
    });
    if (state.managedRequestId !== requestId) return;

    if (res?.requiresSiteConfirmation) {
      renderSiteAccessConfirmationCard(currentTurnRefs, res, () => {
        sendPromptNow(null, {
          rawInput,
          includeSelection,
          selectionOverride,
          screenshotSnapshot,
          screenshotBase64,
          filesPayload,
          pickedPayload,
        });
      });
      return;
    }

    if (!res?.ok) {
      if (res?.code === -32022) {
        if (promptInput) {
          promptInput.value = rawInput;
          syncComposerTextareaLayout();
        }
        if (screenshotSnapshot && !state.screenshot) state.screenshot = screenshotSnapshot;
        if (filesPayload.length > 0 && state.attachedFiles.length === 0) state.attachedFiles = filesPayload;
        if (pickedPayload.length > 0 && state.pickedElements.length === 0) state.pickedElements = pickedPayload;
        if (consumedSelection && !state.liveSelection) {
          state.dismissedSelectionText = "";
          state.liveSelection = consumedSelection;
          syncSelectionChipUI();
        }
        renderAttachmentChips();
        syncSendButtonState();
        optimisticUserNode?.remove?.();
        currentTurnRefs?.container?.remove?.();
        updateEmptyState();
        conflictSessionId = state.currentSessionId || null;
        conflictNotice = res?.error || "This thread is already running in another tab.";
      } else {
        if (res?.code === -32021) {
          // Restore attachments if blocked by site access policy before sending
          if (screenshotSnapshot && !state.screenshot) state.screenshot = screenshotSnapshot;
          if (filesPayload.length > 0 && state.attachedFiles.length === 0) state.attachedFiles = filesPayload;
          if (pickedPayload.length > 0 && state.pickedElements.length === 0) state.pickedElements = pickedPayload;
          renderAttachmentChips();
          syncSendButtonState();
        }
        const errDiv = document.createElement("div");
        errDiv.className = "error-bubble";
        errDiv.textContent = res?.error || "Request failed.";
        currentTurnRefs.mdBody.innerHTML = "";
        currentTurnRefs.mdBody.appendChild(errDiv);
        finalizeAssistantTurnDOM(currentTurnRefs);
      }
    } else {
      state.currentSessionId = res.sessionId || state.currentSessionId;
      if (consumedSelection && (!state.liveSelection || state.liveSelection === consumedSelection)) {
        state.dismissedSelectionText = consumedSelection;
        state.liveSelection = "";
        hasLiveContentSelection = false;
        syncSelectionChipUI();
      }
      if (typeof res.sessionBrief === "string") {
        state.sessionBrief = res.sessionBrief;
      }
      if (typeof syncSessionBriefUI === "function") {
        syncSessionBriefUI();
      }
      syncTabPanelState({ sessionId: state.currentSessionId, draftText: "" }, true);
      if (typeof notifyPortBoundSession === "function") {
        notifyPortBoundSession(state.currentSessionId);
      }
      if (res.title) {
        state.sessionTitle = res.title;
        if (headerTitleEl) headerTitleEl.textContent = res.title;
      }
      if (!currentTurnRefs.rawText) {
        currentTurnRefs.mdBody.innerHTML =
          res.stopReason === "cancelled" ? `<p><em>Stopped.</em></p>` : `<p><em>Completed.</em></p>`;
      }
      finalizeAssistantTurnDOM(currentTurnRefs);
    }
  } catch (err) {
    if (state.managedRequestId !== requestId) return;
    currentTurnRefs.mdBody.innerHTML = `<div class="error-bubble">${escapeHtml(
      err?.message || String(err),
    )}</div>`;
    finalizeAssistantTurnDOM(currentTurnRefs);
  } finally {
    if (typeof recentlyManagedRequestIds !== "undefined") {
      recentlyManagedRequestIds.add(requestId);
      if (recentlyManagedRequestIds.size > 20) {
        const oldest = recentlyManagedRequestIds.values().next().value;
        if (oldest !== undefined) recentlyManagedRequestIds.delete(oldest);
      }
    }
    if (state.managedRequestId === requestId || state.activeRequestId === requestId) {
      updateRunningUI(false);
      state.activeRequestId = null;
      state.managedRequestId = null;
      liveAssistantRefs = null;
      scrollToBottom(false);
    }
  }
  if (conflictSessionId) {
    if (conflictNotice && typeof showComposerNotice === "function") {
      showComposerNotice(conflictNotice);
    }
    await loadChromeSessionIntoView(conflictSessionId, { silent: true });
  }
}

let loadSessionSeq = 0;

function startNewChat() {
  if (typeof detachPassiveStreamIfNeeded === "function") {
    detachPassiveStreamIfNeeded();
  }
  if (state.running) return;
  loadSessionSeq += 1;
  state.currentSessionId = null;
  state.sessionTitle = "New thread";
  state.sessionBrief = "";
  if (typeof syncSessionBriefUI === "function") {
    syncSessionBriefUI(true);
  }
  setInteractionMode("agent");
  if (headerTitleEl) headerTitleEl.textContent = "New thread";
  messagesListEl.innerHTML = "";
  updateGreetingByTime();
  updateEmptyState();
  syncComposerTextareaLayout();
  syncSendButtonState();
  syncTabPanelState({ sessionId: null, interactionMode: "agent", draftText: promptInput?.value || "" }, true);
  if (typeof notifyPortBoundSession === "function") {
    notifyPortBoundSession(null);
  }
  closeAllSheets();
  closeAllPopovers();
  promptInput.focus();
}

function renderSessionRecordIntoView(sess) {
  if (!sess) return;
  if (typeof loadSessionSeq === "number") loadSessionSeq += 1;
  state.currentSessionId = sess.sessionId;
  state.sessionBrief = typeof sess.sessionBrief === "string" ? sess.sessionBrief : "";
  if (typeof syncSessionBriefUI === "function") {
    syncSessionBriefUI(true);
  }
  if (typeof notifyPortBoundSession === "function") {
    notifyPortBoundSession(state.currentSessionId);
  }
  state.sessionTitle = sess.title || "Thread";
  if (headerTitleEl) headerTitleEl.textContent = state.sessionTitle;
  setInteractionMode("agent");
  if (sess.permissionMode) {
    state.permissionMode = normalizeAcpModeId(sess.permissionMode);
    updateApprovalUI();
  }

  messagesListEl.innerHTML = "";
  const msgs = Array.isArray(sess.messages) ? sess.messages : [];
  if (msgs.length === 0) {
    updateEmptyState();
    return;
  }
  let prevUserText = "";
  for (const m of msgs) {
    if (m.role === "user") {
      prevUserText = m.text || "";
      appendUserMessageDOM(prevUserText, m.attachments || []);
    } else {
      createAssistantTurnDOM({
        thoughts: m.thoughts || "",
        toolCalls: m.toolCalls || [],
        text: m.text || "",
        userPromptForShortcut: prevUserText,
        streaming: false,
      });
    }
  }
  updateEmptyState();
  scrollToBottom(true);
}

function renderLoadSessionErrorCard(sessionId, res = {}) {
  if (!messagesListEl) return;
  messagesListEl.innerHTML = "";

  const errWrap = document.createElement("div");
  errWrap.className = "error-bubble error-bubble-actionable";
  errWrap.setAttribute("role", "alert");

  const msgEl = document.createElement("div");
  msgEl.className = "error-bubble-msg";
  msgEl.textContent = String(res?.error || "Unable to load thread.");
  errWrap.appendChild(msgEl);

  const actionsEl = document.createElement("div");
  actionsEl.className = "error-bubble-actions";

  const canRetry = Boolean(sessionId) && res?.code !== -32010 && res?.retryable !== false;
  if (canRetry) {
    const retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "tonal-btn compact error-retry-btn";
    retryBtn.dataset.action = "retry-load-session";
    retryBtn.textContent = "Retry";
    retryBtn.addEventListener("click", () => {
      retryBtn.disabled = true;
      retryBtn.textContent = "Retrying…";
      loadChromeSessionIntoView(sessionId).catch(() => {});
    });
    actionsEl.appendChild(retryBtn);
  }

  const newThreadBtn = document.createElement("button");
  newThreadBtn.type = "button";
  newThreadBtn.className = "tonal-btn compact";
  newThreadBtn.dataset.action = "new-thread";
  newThreadBtn.textContent = "New thread";
  newThreadBtn.addEventListener("click", () => {
    startNewChat();
  });
  actionsEl.appendChild(newThreadBtn);

  errWrap.appendChild(actionsEl);
  messagesListEl.appendChild(errWrap);
  updateEmptyState();
}

async function loadChromeSessionIntoView(sessionId, { silent = false } = {}) {
  if (!state.managedRequestId && typeof detachPassiveStreamIfNeeded === "function") {
    detachPassiveStreamIfNeeded();
  }
  if (state.running && state.managedRequestId && !silent) return;
  const seq = typeof loadSessionSeq === "number" ? ++loadSessionSeq : 0;
  if (!silent) {
    closeAllSheets();
    closeAllPopovers();
  }

  let res;
  try {
    res = await sendRuntimeMessage({
      type: "sidepanel:loadSession",
      sessionId,
      tabId: BOUND_TAB_ID || null,
    });
  } catch (err) {
    res = {
      ok: false,
      retryable: true,
      error: err?.message || "Timed out while loading thread.",
    };
  }
  if (typeof loadSessionSeq === "number" && seq !== loadSessionSeq) return;
  if (!res?.ok || !res.session) {
    if (!silent) {
      renderLoadSessionErrorCard(sessionId, res);
    }
    return;
  }

  const sess = res.session;
  const msgs = Array.isArray(sess.messages) ? sess.messages : [];
  if (res.activeTurn && res.activeTurn.requestId) {
    const hasTrailingAssistant =
      msgs.length > 0 && msgs[msgs.length - 1]?.role === "assistant";
    const priorMsgs = hasTrailingAssistant ? msgs.slice(0, -1) : msgs;
    const userAlreadyRendered =
      priorMsgs.length > 0 && priorMsgs[priorMsgs.length - 1]?.role === "user";
    renderSessionRecordIntoView({ ...sess, messages: priorMsgs });
    attachToActiveTurn(res.activeTurn, res.pendingPermissions || [], {
      includeUserBubble: !userAlreadyRendered,
    });
  } else {
    renderSessionRecordIntoView(sess);
  }
  syncTabPanelState({ sessionId: sess.sessionId }, true);
  if (!silent && sess.permissionMode) {
    const normMode = normalizeAcpModeId(state.permissionMode);
    sendRuntimeMessage({
      type: "sidepanel:setConfig",
      payload: {
        sessionId: sess.sessionId,
        modeId: normMode,
        permissionMode: normMode,
      },
    }).catch(() => {});
  }
}

function getThreadDateBucket(updatedAt, now = new Date()) {
  if (!updatedAt) return "Earlier";
  const ts = typeof updatedAt === "number" ? updatedAt : Date.parse(updatedAt);
  if (!Number.isFinite(ts)) return "Earlier";
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const yesterdayStart = todayStart - 86_400_000;
  if (ts >= todayStart) return "Today";
  if (ts >= yesterdayStart) return "Yesterday";
  return "Earlier";
}

function formatThreadTimestamp(updatedAt, bucket) {
  if (!updatedAt) return "";
  const d = new Date(updatedAt);
  if (Number.isNaN(d.getTime())) return "";
  if (bucket === "Today" || bucket === "Yesterday") {
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

function renderHistoryDrawer() {
  historyListEl.innerHTML = "";
  const needle = String(state.historyFilter || "").trim().toLowerCase();
  const filtered = (state.sessions || [])
    .filter(
      (s) =>
        !needle ||
        (s.title || "").toLowerCase().includes(needle) ||
        (s.originTitle || "").toLowerCase().includes(needle) ||
        (s.originUrl || "").toLowerCase().includes(needle),
    )
    .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));

  if (filtered.length === 0) {
    historyListEl.innerHTML = `
      <div class="threads-empty-state">
        <div class="threads-empty-glyph" aria-hidden="true">${SVG.sparkle}</div>
        <h3 class="threads-empty-title">${needle ? "No matching threads" : "No threads yet"}</h3>
        <p class="threads-empty-sub">${
          needle
            ? "Try a different keyword or start a fresh conversation."
            : "Start a conversation to save and sync threads with Antigravity."
        }</p>
      </div>
    `;
    return;
  }

  const now = new Date();
  const buckets = { Today: [], Yesterday: [], Earlier: [] };
  for (const s of filtered) {
    buckets[getThreadDateBucket(s.updatedAt, now)].push(s);
  }

  for (const groupName of ["Today", "Yesterday", "Earlier"]) {
    const items = buckets[groupName];
    if (!items || items.length === 0) continue;

    const groupWrap = document.createElement("div");
    groupWrap.className = "thread-group";

    const labelEl = document.createElement("div");
    labelEl.className = "thread-group-label";
    labelEl.textContent = groupName;
    groupWrap.appendChild(labelEl);

    for (const s of items) {
      const card = document.createElement("div");
      const isCurrent = Boolean(state.currentSessionId && s.sessionId === state.currentSessionId);
      card.className = `tonal-list-card${isCurrent ? " is-current" : ""}`;
      const when = formatThreadTimestamp(s.updatedAt, groupName);
      card.innerHTML = `
        <div class="tonal-card-top">
          <div class="tonal-card-title-row">
            <span class="tonal-card-icon" aria-hidden="true">${SVG.threadSm}</span>
            <div class="tonal-card-title">${escapeHtml(s.title || "Thread")}</div>
          </div>
          <div class="tonal-card-actions">
            <button type="button" class="text-link-btn open-app-btn" title="Open in Antigravity.app">Open ↗</button>
            <button type="button" class="chip-dismiss-btn del-sess-btn" title="Delete thread" aria-label="Delete">${SVG.closeXs}</button>
          </div>
        </div>
        <div class="tonal-card-meta">
          <span>${s.messageCount || 0} ${(s.messageCount || 0) === 1 ? "msg" : "msgs"}</span>
          <span>${escapeHtml(when)}</span>
        </div>
      `;
      card.addEventListener("click", (e) => {
        if (e.target.closest(".tonal-card-actions")) return;
        loadChromeSessionIntoView(s.sessionId);
      });
      card.querySelector(".open-app-btn").addEventListener("click", (e) => {
        e.stopPropagation();
        openInDesktopApp(s.sessionId);
      });
      card.querySelector(".del-sess-btn").addEventListener("click", async (e) => {
        e.stopPropagation();
        const resp = await sendRuntimeMessage({
          type: "sidepanel:deleteSession",
          sessionId: s.sessionId,
        });
        if (resp?.sessions) {
          state.sessions = resp.sessions;
          if (state.currentSessionId === s.sessionId) startNewChat();
          renderHistoryDrawer();
        }
      });
      groupWrap.appendChild(card);
    }

    historyListEl.appendChild(groupWrap);
  }
}

function syncPopoverKeyboardHighlight(listContainer) {
  if (!listContainer) return;
  const rows = Array.from(listContainer.querySelectorAll(".popover-item"));
  if (rows.length === 0) return;
  if (state.kbActiveIndex < 0) {
    for (const r of rows) r.classList.remove("kb-active");
    return;
  }
  const clamped = ((state.kbActiveIndex % rows.length) + rows.length) % rows.length;
  state.kbActiveIndex = clamped;
  rows.forEach((r, idx) => {
    r.classList.toggle("kb-active", idx === clamped);
    if (idx === clamped) {
      r.scrollIntoView?.({ block: "nearest" });
    }
  });
}

function renderSlashPopover(filterText = "") {
  const needle = filterText.replace(/^\/+/, "").trim().toLowerCase();
  slashListEl.innerHTML = "";
  state.kbActiveIndex = 0;

  const combined = [
    ...(state.shortcuts.custom || []).map((s) => ({ ...s, builtin: false, kindLabel: "Saved" })),
    ...(state.shortcuts.builtin || []).map((s) => ({
      ...s,
      builtin: true,
      kindLabel: s.interactionMode === "agent" ? "Task" : "Page",
    })),
    ...(state.agySkills || []).map((sk) => ({
      command: sk.name,
      title: sk.name,
      description: sk.description || "",
      builtin: true,
      isSkill: true,
      kindLabel: "Skill",
    })),
  ]
    .filter(
      (item) =>
        !needle ||
        String(item.command || "").toLowerCase().includes(needle) ||
        (item.title || "").toLowerCase().includes(needle) ||
        (item.description || "").toLowerCase().includes(needle),
    )
    .slice(0, 25);

  if (combined.length === 0) {
    slashListEl.innerHTML = `<div class="popover-item-sub" style="padding:8px 10px;">No matching shortcuts.</div>`;
    return;
  }

  for (const item of combined) {
    const row = document.createElement("div");
    row.className = "popover-item";
    row.innerHTML = `
      <div class="popover-item-main">
        <div class="popover-item-title"><span class="slash-cmd-code">/${escapeHtml(item.command)}</span><span class="popover-item-kind">${escapeHtml(
      item.kindLabel,
    )}</span></div>
        <div class="popover-item-sub">${escapeHtml(item.description || item.title || "")}</div>
      </div>
      ${!item.builtin && !item.isSkill ? `<button type="button" class="chip-dismiss-btn del-sc-btn" title="Delete">${SVG.closeXs}</button>` : ""}
    `;
    row.addEventListener("click", (e) => {
      if (e.target.closest(".del-sc-btn")) return;
      closeAllPopovers();
      if (item.isSkill) {
        promptInput.value = `/${item.command} `;
        if (typeof syncComposerTextareaLayout === "function") syncComposerTextareaLayout();
        syncSendButtonState();
        promptInput.focus();
      } else {
        setInteractionMode("agent");
        sendPromptNow(item.prompt);
      }
    });
    const delBtn = row.querySelector(".del-sc-btn");
    if (delBtn) {
      delBtn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const res = await sendRuntimeMessage({
          type: "sidepanel:deleteShortcut",
          payload: { id: item.id },
        });
        if (res?.custom) {
          state.shortcuts.custom = res.custom;
          renderSlashPopover(filterText);
        }
      });
    }
    slashListEl.appendChild(row);
  }
  syncPopoverKeyboardHighlight(slashListEl);
}

function renderTabsPicker(filterText = "") {
  const needle = filterText.trim().toLowerCase();
  tabsPickerListEl.innerHTML = "";
  state.kbActiveIndex = -1;
  const openBrowserTabs = state.allTabs.filter((t) => !/^chrome-extension:\/\//i.test(t.url || ""));
  const showChromeAllOption =
    openBrowserTabs.length > 0 &&
    (!needle ||
      "chrome".includes(needle) ||
      "browser".includes(needle) ||
      "all".includes(needle) ||
      "tabs".includes(needle));
  const matchesActiveAlias =
    Boolean(needle) &&
    ("page".includes(needle) || "current".includes(needle) || "active".includes(needle) || "tab".includes(needle));

  const activeTid = state.activeTab?.tabId ?? state.activeTab?.id ?? null;
  const candidates = openBrowserTabs.filter(
    (t) =>
      !needle ||
      (t.title || "").toLowerCase().includes(needle) ||
      (t.url || "").toLowerCase().includes(needle) ||
      (matchesActiveAlias && ((t.tabId ?? t.id) === activeTid || "tab".includes(needle))),
  );

  if (!showChromeAllOption && candidates.length === 0) {
    tabsPickerListEl.innerHTML = `<div class="popover-item-sub" style="padding:8px 10px;">No open tabs found.</div>`;
    return;
  }

  if (showChromeAllOption) {
    const targetBatch = openBrowserTabs.slice(0, 6);
    const allSelected = targetBatch.every((t) => state.mentionedTabIds.has(t.tabId ?? t.id));
    const chromeRow = document.createElement("div");
    chromeRow.className = `popover-item${allSelected ? " selected" : ""}`;
    const bName = state.bridgeStatus?.browserName || "Chrome";
    const allTabsLabel =
      bName === "Chrome" ? "@Chrome · All open tabs" : `@${bName} · All open tabs`;
    chromeRow.innerHTML = `
      <span class="popover-item-icon">${allSelected ? SVG.checkSmall : SVG.globeXs}</span>
      <div class="popover-item-main">
        <div class="popover-item-title">${escapeHtml(allTabsLabel)}</div>
        <div class="popover-item-sub">Reference ${targetBatch.length} open ${escapeHtml(bName)} tab${
          targetBatch.length === 1 ? "" : "s"
        }</div>
      </div>
    `;
    chromeRow.addEventListener("click", () => {
      if (allSelected) {
        for (const t of targetBatch) state.mentionedTabIds.delete(t.tabId ?? t.id);
      } else {
        for (const t of targetBatch) {
          const tid = t.tabId ?? t.id;
          if (tid !== undefined && tid !== null) state.mentionedTabIds.add(tid);
        }
      }
      promptInput.value = promptInput.value.replace(/(^|\s)@[^\s]*$/, "$1");
      syncComposerTextareaLayout();
      syncSendButtonState();
      renderAttachmentChips();
      closeAllPopovers();
      promptInput.focus();
    });
    tabsPickerListEl.appendChild(chromeRow);
  }

  for (const t of candidates) {
    const tid = t.tabId ?? t.id;
    const isActive = activeTid !== null && activeTid === tid;
    const isSelected = state.mentionedTabIds.has(tid);
    const row = document.createElement("div");
    row.className = `popover-item${isSelected ? " selected" : ""}`;

    const iconSlot = document.createElement("span");
    iconSlot.className = "popover-item-icon";
    if (isSelected) {
      iconSlot.innerHTML = SVG.checkSmall;
    } else if (t.favIconUrl && /^https?:|^data:/i.test(t.favIconUrl)) {
      const img = document.createElement("img");
      img.className = "tab-favicon";
      img.src = t.favIconUrl;
      img.alt = "";
      img.addEventListener("error", () => {
        iconSlot.innerHTML = SVG.globeXs;
      });
      iconSlot.appendChild(img);
    } else {
      iconSlot.innerHTML = SVG.globeXs;
    }

    const mainDiv = document.createElement("div");
    mainDiv.className = "popover-item-main";
    const tabHost = parseHost(t.url || "") || (t.url || "");
    mainDiv.innerHTML = `
      <div class="popover-item-title"><span class="popover-item-title-text">${escapeHtml(t.title || tabHost || `Tab ${tid}`)}</span>${isActive ? '<span class="tab-active-dot" title="Active tab" aria-label="Active tab"></span>' : ""}</div>
      <div class="popover-item-sub">${escapeHtml(tabHost)}</div>
    `;

    row.append(iconSlot, mainDiv);
    row.addEventListener("click", () => {
      if (state.mentionedTabIds.has(tid)) {
        state.mentionedTabIds.delete(tid);
      } else if (tid !== undefined && tid !== null) {
        state.mentionedTabIds.add(tid);
      }
      promptInput.value = promptInput.value.replace(/(^|\s)@[^\s]*$/, "$1");
      syncComposerTextareaLayout();
      syncSendButtonState();
      renderAttachmentChips();
      renderTabsPicker(filterText);
    });
    tabsPickerListEl.appendChild(row);
  }
  syncPopoverKeyboardHighlight(tabsPickerListEl);
  if (tabsPopover && !tabsPopover.classList.contains("hidden")) {
    positionPopoverToTrigger(tabsPopover, composerCard, { align: "stretch" });
  }
}

async function toggleElementPickerFromUI() {
  closeAllPopovers();
  historyDrawer.classList.add("hidden");
  if (state.picker.active) {
    const res = await sendRuntimeMessage({ type: "sidepanel:cancelElementPicker" });
    renderPickerUI(res?.picker || { active: false, tabId: null });
    return;
  }
  const res = await sendRuntimeMessage({
    type: "sidepanel:startElementPicker",
    payload: { tabId: state.activeTab?.tabId ?? state.activeTab?.id ?? null },
  });
  if (res?.ok && res.picker) {
    renderPickerUI(res.picker);
  } else if (res?.error) {
    welcomeStateEl?.classList.add("hidden");
    const errDiv = document.createElement("div");
    errDiv.className = "error-bubble";
    errDiv.textContent = res.error;
    messagesListEl.appendChild(errDiv);
    updateEmptyState();
    scrollToBottom(true);
  }
}

async function startWorkflowRecordingFromUI() {
  closeAllPopovers();
  historyDrawer.classList.add("hidden");
  const res = await sendRuntimeMessage({
    type: "sidepanel:startRecording",
    payload: { tabId: state.activeTab?.tabId ?? state.activeTab?.id ?? null },
  });
  if (res?.ok && res.recording) {
    renderRecordingUI(res.recording);
  } else if (res?.error) {
    welcomeStateEl?.classList.add("hidden");
    const errDiv = document.createElement("div");
    errDiv.className = "error-bubble";
    errDiv.textContent = res.error;
    messagesListEl.appendChild(errDiv);
    updateEmptyState();
  }
}

async function openInDesktopApp(sessionId = state.currentSessionId) {
  const res = await sendRuntimeMessage({
    type: "sidepanel:openInDesktopApp",
    sessionId,
  });
  if (res?.ok && res?.cliProjectHint) {
    showComposerNotice(res.cliProjectHint);
  } else if (res && !res.ok && res.error) {
    showComposerNotice(res.error);
  }
}

async function refreshTabsList() {
  const res = await sendRuntimeMessage({ type: "sidepanel:listTabs" });
  if (res?.ok && Array.isArray(res.tabs)) {
    updateActiveTabBar(res.tabs);
  }
}

async function reconnectNativeBridge() {
  const status = await sendRuntimeMessage({ type: "sidepanel:reconnect" });
  renderBridgeStatus(status);
}

function openDrawerTab() {
  closeAllPopovers();
  closeAllSheets();
  historyDrawer.classList.remove("hidden");
  renderHistoryDrawer();
}

let settingsSavedTimer = null;
function flashSettingsSaved(label = "Saved") {
  if (!settingsSavedStatusEl) return;
  settingsSavedStatusEl.textContent = label;
  settingsSavedStatusEl.classList.add("visible");
  if (settingsSavedTimer) clearTimeout(settingsSavedTimer);
  settingsSavedTimer = setTimeout(() => {
    settingsSavedStatusEl.classList.remove("visible");
  }, 1500);
}

async function saveSessionBriefIfChanged() {
  if (!settingsSessionBriefInput) return;
  const nextBrief = settingsSessionBriefInput.value.trim().slice(0, 1000);
  const prevBrief = (state.sessionBrief || "").trim();
  if (nextBrief === prevBrief) return;
  state.sessionBrief = nextBrief;
  if (!state.currentSessionId) {
    syncSessionBriefUI(true);
    flashSettingsSaved(nextBrief ? "Ready for thread" : "Cleared");
    return;
  }
  const res = await sendRuntimeMessage({
    type: "sidepanel:setSessionBrief",
    sessionId: state.currentSessionId,
    brief: nextBrief,
  }).catch(() => null);
  if (res?.ok) {
    const confirmed =
      typeof res.sessionBrief === "string"
        ? res.sessionBrief
        : typeof res.brief === "string"
          ? res.brief
          : nextBrief;
    state.sessionBrief = confirmed;
    syncSessionBriefUI(true);
    flashSettingsSaved();
  }
}

async function autoSaveTextSettings() {
  await saveSessionBriefIfChanged();
  const cwd = settingsCwdInput ? settingsCwdInput.value.trim() : state.settings.cwd || "";
  const customInstructions = settingsInstructionsInput
    ? settingsInstructionsInput.value
    : state.settings.customInstructions || "";
  if (cwd === (state.settings.cwd || "") && customInstructions === (state.settings.customInstructions || "")) {
    return;
  }
  const res = await sendRuntimeMessage({
    type: "sidepanel:saveSettings",
    settings: {
      cwd,
      customInstructions,
      theme: state.settings.theme,
    },
  });
  if (res?.settings) {
    state.settings = { ...state.settings, ...res.settings };
    updateWorkspaceBadgeUI();
    flashSettingsSaved();
  }
}

// Global & Popover Dismiss Listeners
document.addEventListener("click", (e) => {
  if (
    !e.target.closest(".glass-popover") &&
    !e.target.closest("#model-menu-btn") &&
    !e.target.closest("#add-menu-btn")
  ) {
    closeAllPopovers();
  }
});

// Top Header Events
modelMenuBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  const willOpen = modelPopover.classList.contains("hidden");
  closeAllPopovers();
  if (willOpen) {
    renderModelMenu();
    modelPopover.classList.remove("hidden");
    modelMenuBtn.setAttribute("aria-expanded", "true");
    positionPopoverToTrigger(modelPopover, modelMenuBtn, { align: "right" });
    modelOptionsListEl?.querySelector(".model-option-btn.selected")?.scrollIntoView?.({ block: "nearest" });
  }
});

globalThis.addEventListener?.("resize", () => {
  repositionOpenPopover();
});

settingsBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  const willOpen = settingsPopover.classList.contains("hidden");
  closeAllPopovers();
  closeAllSheets();
  if (willOpen) {
    renderSettingsPopover();
    updateApprovalUI();
    settingsPopover.classList.remove("hidden");
  }
});

closeSettingsBtn?.addEventListener("click", () => {
  autoSaveTextSettings().catch(() => {});
  settingsPopover.classList.add("hidden");
});

sitePolicySegmentedEl.addEventListener("click", async (e) => {
  const btn = e.target.closest(".seg-btn");
  if (!btn || !btn.dataset.sitePolicy) return;
  const host = parseHost(state.activeTab?.url || "");
  if (!host) return;
  const res = await sendRuntimeMessage({
    type: "sidepanel:setSitePermission",
    host,
    policy: btn.dataset.sitePolicy,
  });
  if (res?.permissions) {
    state.sitePermissions = res.permissions;
    renderSettingsPopover();
    syncSharedPageChipUI();
    refreshLiveSelectionFromActiveTab();
    flashSettingsSaved();
  }
});

previewSitePolicyGroup.addEventListener("click", async (e) => {
  const btn = e.target.closest(".seg-btn");
  if (!btn || !btn.dataset.sitePolicy) return;
  const host = parseHost(state.activeTab?.url || "");
  if (!host) return;
  const res = await sendRuntimeMessage({
    type: "sidepanel:setSitePermission",
    host,
    policy: btn.dataset.sitePolicy,
  });
  if (res?.permissions) {
    state.sitePermissions = res.permissions;
    syncSharedPageChipUI();
    refreshLiveSelectionFromActiveTab();
    openBoundedPagePreview();
  }
});

themeSegmentedEl.addEventListener("click", (e) => {
  const btn = e.target.closest(".seg-btn");
  if (!btn || !btn.dataset.themeChoice) return;
  state.settings.theme = btn.dataset.themeChoice;
  applyTheme(state.settings.theme);
  sendRuntimeMessage({
    type: "sidepanel:saveSettings",
    settings: { theme: state.settings.theme },
  });
  flashSettingsSaved();
});

settingsApprovalSegmentedEl?.addEventListener("click", (e) => {
  const btn = e.target.closest(".seg-btn");
  if (!btn || !btn.dataset.perm) return;
  applyPermissionModeChange(btn.dataset.perm);
  flashSettingsSaved();
});

settingsInlinePopupToggle?.addEventListener("change", async () => {
  const enabled = Boolean(settingsInlinePopupToggle.checked);
  settingsInlinePopupToggle.setAttribute("aria-checked", enabled ? "true" : "false");
  state.settings.inlineSelectionPopup = enabled;
  const res = await sendRuntimeMessage({
    type: "sidepanel:saveSettings",
    settings: { inlineSelectionPopup: enabled },
  }).catch(() => null);
  if (res?.settings) {
    state.settings = { ...state.settings, ...res.settings };
  }
  flashSettingsSaved();
});

settingsCwdInput?.addEventListener("blur", () => {
  autoSaveTextSettings().catch(() => {});
});
settingsCwdInput?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    settingsCwdInput.blur();
  }
});
settingsInstructionsInput?.addEventListener("blur", () => {
  autoSaveTextSettings().catch(() => {});
});
settingsSessionBriefInput?.addEventListener("input", () => {
  const val = settingsSessionBriefInput.value || "";
  if (!state.currentSessionId) {
    state.sessionBrief = val.trim().slice(0, 1000);
  }
  if (settingsSessionBriefMetaEl) {
    settingsSessionBriefMetaEl.textContent =
      val.length > 0 ? `${val.length}/1000` : state.currentSessionId ? "" : "New thread";
  }
  if (settingsSessionBriefClearBtn) {
    settingsSessionBriefClearBtn.classList.toggle("hidden", val.length === 0);
  }
});
settingsSessionBriefInput?.addEventListener("blur", () => {
  saveSessionBriefIfChanged().catch(() => {});
});
settingsSessionBriefClearBtn?.addEventListener("click", () => {
  if (settingsSessionBriefInput) settingsSessionBriefInput.value = "";
  saveSessionBriefIfChanged().catch(() => {});
});

saveSettingsBtn?.addEventListener("click", async () => {
  await autoSaveTextSettings();
  settingsPopover.classList.add("hidden");
});

if (thoughtLevelSegmentedEl) {
  thoughtLevelSegmentedEl.addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    const nextThought = btn?.dataset.thoughtLevel || btn?.dataset.thought;
    if (!nextThought) return;
    e.stopPropagation();
    state.userSelectedModel = true;
    state.thoughtLevel = nextThought;
    const families = buildGroupedModelFamilies(state.models);
    const activeFamily = families.find((f) => f.modelIds.has(state.modelId)) || families[0];
    if (activeFamily) {
      state.modelId = resolveFamilyModelIdForEffort(activeFamily, nextThought);
    }
    renderModelMenu();
    sendRuntimeMessage({
      type: "sidepanel:setConfig",
      payload: {
        sessionId: state.currentSessionId || null,
        modelId: state.modelId,
        thoughtLevel: state.thoughtLevel,
      },
    });
  });
}

permissionSegmentedEl?.addEventListener("click", (e) => {
  const btn = e.target.closest(".seg-btn");
  if (!btn || !btn.dataset.perm) return;
  applyPermissionModeChange(btn.dataset.perm);
});

bridgeStatusPill?.addEventListener("click", () => {
  if (!state.bridgeStatus?.nativeConnected) {
    reconnectNativeBridge();
  }
});

bridgeStatusBtn?.addEventListener("click", reconnectNativeBridge);
bannerReconnectBtn?.addEventListener("click", reconnectNativeBridge);
settingsReconnectBtn?.addEventListener("click", reconnectNativeBridge);

headerOpenAppBtn?.addEventListener("click", () => openInDesktopApp());
openDesktopBtn?.addEventListener("click", () => openInDesktopApp());
settingsOpenAppBtn?.addEventListener("click", () => openInDesktopApp());
newChatBtn?.addEventListener("click", startNewChat);
drawerNewChatBtn?.addEventListener("click", startNewChat);

cancelElementPickerBtn?.addEventListener("click", async () => {
  const res = await sendRuntimeMessage({ type: "sidepanel:cancelElementPicker" });
  renderPickerUI(res?.picker || { active: false, tabId: null });
});

dueRunNowBtn?.addEventListener("click", () => {
  if (activeDueTaskId) {
    runDueScheduledTask(activeDueTaskId).catch(() => {});
  }
});

dueSnoozeBtn?.addEventListener("click", async () => {
  if (!activeDueTaskId) return;
  const targetId = activeDueTaskId;
  const res = await sendRuntimeMessage({
    type: "sidepanel:snoozeSchedule",
    id: targetId,
    minutes: 15,
  }).catch(() => null);
  if (res?.dueTasks) {
    state.dueTasks = res.dueTasks;
    if (res.tasks) state.schedules = res.tasks;
  } else {
    state.dueTasks = (state.dueTasks || []).filter((t) => t && t.id !== targetId);
  }
  renderDueReminderBanner();
  if (!settingsPopover?.classList.contains("hidden")) renderSettingsSchedulesList();
});

dueDismissBtn?.addEventListener("click", async () => {
  if (!activeDueTaskId) return;
  const targetId = activeDueTaskId;
  const res = await sendRuntimeMessage({
    type: "sidepanel:dismissSchedule",
    id: targetId,
  }).catch(() => null);
  if (res?.dueTasks) {
    state.dueTasks = res.dueTasks;
    if (res.tasks) state.schedules = res.tasks;
  } else {
    state.dueTasks = (state.dueTasks || []).filter((t) => t && t.id !== targetId);
  }
  renderDueReminderBanner();
  if (!settingsPopover?.classList.contains("hidden")) renderSettingsSchedulesList();
});

// Threads Drawer Events
historyBtn.addEventListener("click", () => {
  if (!historyDrawer.classList.contains("hidden")) {
    historyDrawer.classList.add("hidden");
  } else {
    openDrawerTab();
  }
});

closeHistoryBtn?.addEventListener("click", () => historyDrawer.classList.add("hidden"));

historySearchInput?.addEventListener("input", () => {
  state.historyFilter = historySearchInput.value;
  renderHistoryDrawer();
});

// Active Page Preview & Starter Prompts
inspectActiveTabBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  if (!pagePreviewPopover.classList.contains("hidden")) {
    pagePreviewPopover.classList.add("hidden");
  } else {
    openBoundedPagePreview();
  }
});

popoverWorkspaceRowEl?.addEventListener("click", (e) => {
  e.stopPropagation();
  closeAllPopovers();
  closeAllSheets();
  renderSettingsPopover();
  settingsPopover.classList.remove("hidden");
  settingsCwdInput?.focus();
});

closePagePreviewBtn?.addEventListener("click", () => pagePreviewPopover.classList.add("hidden"));

chatViewport?.addEventListener("scroll", () => {
  appShellEl?.classList.toggle("is-scrolled", chatViewport.scrollTop > 8);
});

messagesListEl.addEventListener("click", async (e) => {
  const copyBtn = e.target.closest(".copy-code-btn");
  if (copyBtn) {
    const decoded = decodeURIComponent(copyBtn.dataset.code || "");
    navigator.clipboard?.writeText(decoded).then(() => {
      copyBtn.textContent = "Copied";
      setTimeout(() => {
        copyBtn.textContent = "Copy";
      }, 1400);
    });
    return;
  }

  const fileLinkBtn = e.target.closest(".md-file-link");
  if (fileLinkBtn) {
    const fileUrl = fileLinkBtn.dataset.fileUrl || "";
    if (!fileUrl) return;
    const localPath = decodeFileUrlForDisplay(fileUrl);
    try {
      const res = await sendRuntimeMessage({ type: "sidepanel:openLocalFile", fileUrl });
      if (res?.ok) return;
    } catch {}
    // Fallback when native bridge is unavailable or file cannot be revealed: copy local path cleanly
    navigator.clipboard?.writeText(localPath).then(() => {
      const prevTitle = fileLinkBtn.title;
      fileLinkBtn.classList.add("is-copied");
      fileLinkBtn.title = `Copied path: ${localPath}`;
      setTimeout(() => {
        fileLinkBtn.classList.remove("is-copied");
        fileLinkBtn.title = prevTitle;
      }, 1600);
    });
  }
});

// Composer Attachments, Drag & Drop, & Paste
unshareActiveTabBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  state.includeActiveTab = false;
  state.liveSelection = "";
  hasLiveContentSelection = false;
  syncSharedPageChipUI();
  syncSelectionChipUI();
  syncTabPanelState({ includeActiveTab: false }, true);
});

reshareActiveTabBtn.addEventListener("click", () => {
  state.includeActiveTab = true;
  syncSharedPageChipUI();
  refreshLiveSelectionFromActiveTab();
  syncTabPanelState({ includeActiveTab: true }, true);
});

dismissSelectionBtn.addEventListener("click", () => {
  state.dismissedSelectionText = state.liveSelection;
  hasLiveContentSelection = false;
  syncSelectionChipUI();
});

clearAnnotationsBtn?.addEventListener("click", async () => {
  const activeTid = getActiveAnnotatableTabId();
  if (!activeTid) {
    syncAnnotationsUI(0);
    return;
  }
  const res = await sendRuntimeMessage({
    type: "sidepanel:clearAnnotations",
    tabId: activeTid,
  }).catch(() => ({ ok: false }));
  syncAnnotationsUI(typeof res?.count === "number" ? res.count : 0);
});

addMenuBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  const willOpen = addMenuPopover.classList.contains("hidden");
  closeAllPopovers();
  if (willOpen) {
    addMenuPopover.classList.remove("hidden");
    addMenuBtn.classList.add("active");
    positionPopoverToTrigger(addMenuPopover, addMenuBtn, { align: "left" });
  }
});

menuAttachFileBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  closeAllPopovers();
  fileInput.click();
});

fileInput.addEventListener("change", async () => {
  if (fileInput.files?.length) {
    await handleFilesAdded(fileInput.files);
    fileInput.value = "";
  }
});

appShellEl.addEventListener("dragenter", (e) => {
  if (!e.dataTransfer?.types?.includes("Files")) return;
  e.preventDefault();
  dragDepth += 1;
  dropzoneOverlay.classList.remove("hidden");
});

appShellEl.addEventListener("dragover", (e) => {
  if (!e.dataTransfer?.types?.includes("Files")) return;
  e.preventDefault();
});

appShellEl.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) {
    dropzoneOverlay.classList.add("hidden");
  }
});

appShellEl.addEventListener("drop", async (e) => {
  e.preventDefault();
  dragDepth = 0;
  dropzoneOverlay.classList.add("hidden");
  if (e.dataTransfer?.files?.length) {
    await handleFilesAdded(e.dataTransfer.files);
  }
});

promptInput.addEventListener("paste", async (e) => {
  const items = Array.from(e.clipboardData?.items || []);
  const imageFiles = items
    .filter((it) => it.kind === "file" && it.type.startsWith("image/"))
    .map((it) => it.getAsFile())
    .filter(Boolean);
  if (imageFiles.length > 0) {
    e.preventDefault();
    await handleFilesAdded(imageFiles);
  }
});

menuShareTabsBtn.addEventListener("click", async (e) => {
  e.stopPropagation();
  closeAllPopovers();
  await refreshTabsList();
  renderTabsPicker("");
  tabsPopover.classList.remove("hidden");
  positionPopoverToTrigger(tabsPopover, composerCard, { align: "stretch" });
});

if (pickElementBtn) {
  pickElementBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleElementPickerFromUI();
  });
}

menuPickElementBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  toggleElementPickerFromUI();
});

screenshotBtn.addEventListener("click", async (e) => {
  e.stopPropagation();
  closeAllPopovers();
  screenshotBtn.disabled = true;
  try {
    const res = await sendRuntimeMessage({
      type: "sidepanel:captureScreenshot",
      windowId: state.activeTab?.windowId ?? null,
    });
    if (res?.ok && res.base64) {
      state.screenshot = { dataUrl: res.dataUrl, base64: res.base64 };
      renderAttachmentChips();
      syncSendButtonState();
    }
  } finally {
    screenshotBtn.disabled = false;
  }
});

groupMentionedBtn?.addEventListener("click", async () => {
  const ids = Array.from(state.mentionedTabIds);
  const activeTid = state.activeTab?.tabId ?? state.activeTab?.id ?? null;
  if (activeTid && !ids.includes(activeTid)) {
    ids.unshift(activeTid);
  }
  if (ids.length === 0) return;
  await sendRuntimeMessage({
    type: "sidepanel:groupTabsNow",
    payload: {
      tabIds: ids,
      title: state.sessionTitle === "New thread" ? "Antigravity" : state.sessionTitle.slice(0, 22),
      color: "blue",
    },
  });
  closeAllPopovers();
});

promptInput.addEventListener("focus", () => {
  refreshLiveSelectionFromActiveTab();
});

promptInput.addEventListener("input", () => {
  syncComposerTextareaLayout();
  syncSendButtonState();
  syncTabPanelState({ draftText: promptInput.value }, false);

  const val = promptInput.value;
  if (slashPopover && /^\/[^\s]*$/.test(val)) {
    addMenuPopover.classList.add("hidden");
    tabsPopover.classList.add("hidden");
    slashPopover.classList.remove("hidden");
    renderSlashPopover(val);
    positionPopoverToTrigger(slashPopover, composerCard, { align: "stretch" });
    return;
  }
  slashPopover?.classList.add("hidden");

  const atMatch = /(?:^|\s)@([^\s]*)$/.exec(val);
  if (atMatch) {
    const filter = atMatch[1] || "";
    const wasHidden = tabsPopover.classList.contains("hidden");
    addMenuPopover.classList.add("hidden");
    tabsPopover.classList.remove("hidden");
    renderTabsPicker(filter);
    positionPopoverToTrigger(tabsPopover, composerCard, { align: "stretch" });
    if (wasHidden) {
      refreshTabsList()
        .then(() => {
          if (!tabsPopover.classList.contains("hidden")) {
            const latestMatch = /(?:^|\s)@([^\s]*)$/.exec(promptInput.value);
            if (latestMatch) renderTabsPicker(latestMatch[1] || "");
          }
        })
        .catch(() => {});
    }
  } else {
    tabsPopover.classList.add("hidden");
  }
});

promptInput.addEventListener("keydown", (e) => {
  const slashOpen = Boolean(slashPopover && !slashPopover.classList.contains("hidden"));
  const tabsOpen = Boolean(tabsPopover && !tabsPopover.classList.contains("hidden"));
  if ((slashOpen || tabsOpen) && !e.isComposing) {
    const activeList = slashOpen ? slashListEl : tabsPickerListEl;
    const rows = activeList ? activeList.querySelectorAll(".popover-item") : [];
    if (rows.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        state.kbActiveIndex = state.kbActiveIndex < 0 ? 0 : state.kbActiveIndex + 1;
        syncPopoverKeyboardHighlight(activeList);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        state.kbActiveIndex = state.kbActiveIndex < 0 ? rows.length - 1 : state.kbActiveIndex - 1;
        syncPopoverKeyboardHighlight(activeList);
        return;
      }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
        const targetRow = rows[state.kbActiveIndex >= 0 ? state.kbActiveIndex : 0];
        if (targetRow) {
          e.preventDefault();
          targetRow.click();
          return;
        }
      }
    }
  }

  if (e.key === "Escape") {
    if (state.picker.active) {
      sendRuntimeMessage({ type: "sidepanel:cancelElementPicker" }).then((res) => {
        renderPickerUI(res?.picker || { active: false, tabId: null });
      });
    }
    if (settingsPopover && !settingsPopover.classList.contains("hidden")) {
      autoSaveTextSettings().catch(() => {});
    }
    closeAllPopovers();
    closeAllSheets();
    return;
  }
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    if (!state.running) {
      sendPromptNow();
    }
  }
});

sendBtn.addEventListener("click", () => {
  if (state.running) {
    stopRunningPrompt();
  } else {
    sendPromptNow();
  }
});

function applyTurnEnded(msg = {}) {
  if (!msg.requestId) return;
  if (
    (state.managedRequestId && msg.requestId === state.managedRequestId) ||
    (typeof recentlyManagedRequestIds !== "undefined" && recentlyManagedRequestIds.has(msg.requestId))
  ) {
    if (typeof recentlyManagedRequestIds !== "undefined") {
      recentlyManagedRequestIds.delete(msg.requestId);
    }
    return;
  }
  if (state.running && state.activeRequestId === msg.requestId) {
    const refs = liveAssistantRefs;
    if (refs) {
      if (msg.ok === false || msg.error) {
        const errDiv = document.createElement("div");
        errDiv.className = "error-bubble";
        errDiv.textContent = msg.error || "Request failed.";
        refs.mdBody.innerHTML = "";
        refs.mdBody.appendChild(errDiv);
      } else {
        if (msg.sessionId) state.currentSessionId = msg.sessionId;
        if (msg.title) {
          state.sessionTitle = msg.title;
          if (headerTitleEl) headerTitleEl.textContent = msg.title;
        }
        if (!refs.rawText) {
          refs.mdBody.innerHTML =
            msg.stopReason === "cancelled" ? `<p><em>Stopped.</em></p>` : `<p><em>Completed.</em></p>`;
        }
      }
      finalizeAssistantTurnDOM(refs);
    }
    if (typeof notifyPortBoundSession === "function" && msg.sessionId) {
      notifyPortBoundSession(state.currentSessionId);
    }
    updateRunningUI(false);
    state.activeRequestId = null;
    liveAssistantRefs = null;
    scrollToBottom(false);
    return;
  }
  if (
    !state.running &&
    state.currentSessionId &&
    msg.sessionId &&
    msg.sessionId === state.currentSessionId &&
    typeof loadChromeSessionIntoView === "function"
  ) {
    loadChromeSessionIntoView(state.currentSessionId, { silent: true }).catch(() => {});
  }
}

function detachPassiveStreamIfNeeded() {
  if (state.running && !state.managedRequestId) {
    state.activeRequestId = null;
    liveAssistantRefs = null;
    updateRunningUI(false);
  }
}

function attachToActiveTurn(turn, pendingPermissions = [], options = {}) {
  if (!turn || !turn.requestId) return null;
  const reqIdStr = String(turn.requestId);
  if (turn.sessionId) {
    state.currentSessionId = turn.sessionId;
  }
  if (turn.title) {
    state.sessionTitle = turn.title;
    if (headerTitleEl) headerTitleEl.textContent = turn.title;
  }
  if (typeof notifyPortBoundSession === "function") {
    notifyPortBoundSession(state.currentSessionId);
  }

  const allUserNodes = Array.from(messagesListEl.querySelectorAll(".msg-user"));
  const existingUserNode = allUserNodes.find((el) => el.dataset?.requestId === reqIdStr);
  const existingAssistantNode = Array.from(messagesListEl.querySelectorAll(".msg-assistant")).find(
    (el) => el.dataset?.requestId === reqIdStr,
  );

  if (!existingAssistantNode) {
    const lastChild = messagesListEl.children[messagesListEl.children.length - 1];
    const lastChildIsUser = Boolean(
      lastChild &&
        (lastChild.classList?.contains("user-turn-wrap") || lastChild.classList?.contains("msg-user")),
    );
    const shouldAppendUser =
      options.includeUserBubble !== undefined
        ? Boolean(options.includeUserBubble)
        : !lastChildIsUser;

    if (!existingUserNode) {
      if (shouldAppendUser && (turn.userText || (Array.isArray(turn.attachments) && turn.attachments.length > 0))) {
        appendUserMessageDOM(turn.userText || "", turn.attachments || [], { requestId: reqIdStr });
        const updatedUserNodes = Array.from(messagesListEl.querySelectorAll(".msg-user"));
        const appendedUser = updatedUserNodes[updatedUserNodes.length - 1];
        if (appendedUser && !appendedUser.dataset.requestId) {
          appendedUser.dataset.requestId = reqIdStr;
        }
        const appendedWrap = messagesListEl.children[messagesListEl.children.length - 1];
        if (appendedWrap && appendedWrap.classList?.contains("user-turn-wrap") && !appendedWrap.dataset.requestId) {
          appendedWrap.dataset.requestId = reqIdStr;
        }
      } else if (lastChildIsUser) {
        const lastUser = allUserNodes[allUserNodes.length - 1];
        if (lastUser && !lastUser.dataset.requestId) {
          lastUser.dataset.requestId = reqIdStr;
        }
        if (lastChild && lastChild.classList?.contains("user-turn-wrap") && !lastChild.dataset.requestId) {
          lastChild.dataset.requestId = reqIdStr;
        }
      }
    }

    const turnRefs = createAssistantTurnDOM({
      thoughts: turn.thoughts || turn.assistantMsg?.thoughts || "",
      toolCalls: turn.toolCalls || turn.assistantMsg?.toolCalls || [],
      text: turn.text || turn.assistantMsg?.text || "",
      userPromptForShortcut: turn.userText || "",
      streaming: true,
    });
    turnRefs.container.dataset.requestId = reqIdStr;
    liveAssistantRefs = turnRefs;
  }

  state.activeRequestId = turn.requestId;
  updateRunningUI(true);

  if (Array.isArray(pendingPermissions) && pendingPermissions.length > 0 && liveAssistantRefs) {
    for (const perm of pendingPermissions) {
      if (!perm?.requestId || perm.requestId === state.activeRequestId) {
        renderPermissionRequestCard(liveAssistantRefs, perm);
      }
    }
  }

  if (typeof scrollToBottom === "function") {
    scrollToBottom(true);
  }
  return liveAssistantRefs;
}

function restoreActiveTurnFromInit(init = {}) {
  const rawActiveTurns = Array.isArray(init.activeTurns) ? init.activeTurns : [];
  const activeTurns =
    typeof BOUND_TAB_ID === "number" && BOUND_TAB_ID
      ? rawActiveTurns.filter(
          (t) =>
            !t.tabId ||
            Number(t.tabId) === BOUND_TAB_ID ||
            (state.currentSessionId && t.sessionId === state.currentSessionId),
        )
      : rawActiveTurns;
  const pendingPermissions = Array.isArray(init.pendingPermissions) ? init.pendingPermissions : [];
  if (!state.running && activeTurns.length > 0) {
    let matchingTurn = null;
    if (state.currentSessionId) {
      matchingTurn = activeTurns.find((t) => t.sessionId === state.currentSessionId) || null;
    } else if (messagesListEl.children.length === 0) {
      const hasBoundTab = typeof BOUND_TAB_ID === "number" && Boolean(BOUND_TAB_ID);
      const isInitSnapshot =
        init && typeof init === "object" && ("tabState" in init || "boundSession" in init || "boundTabId" in init);
      if (hasBoundTab) {
        matchingTurn =
          activeTurns.find(
            (t) => !t.sessionId && (!t.tabId || Number(t.tabId) === BOUND_TAB_ID),
          ) || null;
      } else if (isInitSnapshot) {
        matchingTurn = activeTurns.find((t) => !t.sessionId && !t.tabId) || null;
      } else {
        matchingTurn = activeTurns.find((t) => !t.tabId) || null;
      }
    }
    if (matchingTurn && matchingTurn.requestId) {
      const lastChild = messagesListEl.children[messagesListEl.children.length - 1];
      const lastChildIsUser = Boolean(
        lastChild &&
          (lastChild.classList?.contains("user-turn-wrap") || lastChild.classList?.contains("msg-user")),
      );
      attachToActiveTurn(matchingTurn, pendingPermissions, {
        includeUserBubble: !lastChildIsUser,
      });
      return;
    }
  }

  if (pendingPermissions.length > 0 && liveAssistantRefs) {
    for (const perm of pendingPermissions) {
      if (!perm?.requestId || perm.requestId === state.activeRequestId) {
        renderPermissionRequestCard(liveAssistantRefs, perm);
      }
    }
  }
}

function syncFromInitSnapshot(init) {
  if (!init?.ok) return;
  state.sessions = init.sessions || [];
  state.shortcuts = init.shortcuts || { builtin: [], custom: [] };
  state.schedules = init.schedules || [];
  state.dueTasks = Array.isArray(init.dueTasks)
    ? init.dueTasks
    : state.schedules.filter((t) => t && t.due === true);
  state.sitePermissions = init.sitePermissions || {};
  if (init.settings) {
    state.settings = { ...state.settings, ...init.settings };
    state.permissionMode = normalizeAcpModeId(state.settings.defaultApprovalMode);
  }
  state.activityLog = init.activityLog || [];
  state.bridgeStatus = init.bridgeStatus || state.bridgeStatus;

  setInteractionMode("agent");
  if (init.tabState && typeof init.tabState === "object") {
    if (typeof init.tabState.includeActiveTab === "boolean") {
      state.includeActiveTab = init.tabState.includeActiveTab;
    }
    if (promptInput && !promptInput.value && typeof init.tabState.draftText === "string" && init.tabState.draftText) {
      promptInput.value = init.tabState.draftText;
      syncComposerTextareaLayout();
      syncSendButtonState();
    }
  }

  const activeReqForBound = init.boundSession
    ? (init.activeTurns || []).find(
        (t) => t.sessionId && t.sessionId === init.boundSession.sessionId,
      )
    : null;

  let needsPassiveResync = false;
  if (
    state.running &&
    !state.managedRequestId &&
    init.boundSession &&
    state.currentSessionId === init.boundSession.sessionId
  ) {
    detachPassiveStreamIfNeeded();
    needsPassiveResync = true;
  }

  if (
    !init.boundSession &&
    !state.managedRequestId &&
    state.currentSessionId &&
    !init.tabState?.sessionId &&
    !(init.sessions || []).some((s) => s.sessionId === state.currentSessionId)
  ) {
    detachPassiveStreamIfNeeded();
    if (!state.running) startNewChat();
  }

  if (init.boundSession && !state.running) {
    const renderedCount =
      messagesListEl.querySelectorAll(".msg-user").length +
      messagesListEl.querySelectorAll(".msg-assistant").length;
    const backendMsgs = Array.isArray(init.boundSession.messages)
      ? init.boundSession.messages
      : [];
    const shouldSyncEmpty = messagesListEl.children.length === 0;
    const shouldCatchUpReconnect =
      state.currentSessionId === init.boundSession.sessionId &&
      (needsPassiveResync || backendMsgs.length > renderedCount || Boolean(activeReqForBound));

    if (shouldSyncEmpty || shouldCatchUpReconnect) {
      if (!activeReqForBound) {
        renderSessionRecordIntoView(init.boundSession);
      } else {
        const hasTrailingAssistant =
          backendMsgs.length > 0 && backendMsgs[backendMsgs.length - 1]?.role === "assistant";
        const priorMsgs = hasTrailingAssistant ? backendMsgs.slice(0, -1) : backendMsgs;
        renderSessionRecordIntoView({ ...init.boundSession, messages: priorMsgs });
      }
    } else if (
      state.currentSessionId === init.boundSession.sessionId &&
      typeof init.boundSession.sessionBrief === "string"
    ) {
      state.sessionBrief = init.boundSession.sessionBrief;
      if (typeof syncSessionBriefUI === "function") {
        syncSessionBriefUI();
      }
    }
  }

  applyTheme(state.settings.theme);
  updateWorkspaceBadgeUI();
  updateApprovalUI();
  renderPickerUI(init.picker);
  if (typeof renderDueReminderBanner === "function") renderDueReminderBanner();
  updateActiveTabBar(init.tabs || [], init.bridgeStatus?.lastFocusedWindowId || null);
  syncAnnotationsUI(Number(init.annotationCount || 0));
  if (typeof init.initialSelection === "string" && init.initialSelection.trim()) {
    const activeHost = parseHost(state.activeTab?.url || "");
    if (!activeHost || getPolicyForHost(activeHost) !== "block") {
      state.dismissedSelectionText = "";
      state.liveSelection = init.initialSelection.trim();
      hasLiveContentSelection = true;
      syncSelectionChipUI();
    }
  }
  populateAgentCatalog(init.agentStatus);
  renderBridgeStatus(init.bridgeStatus);
  restoreActiveTurnFromInit(init);
  if (typeof notifyPortBoundSession === "function") {
    notifyPortBoundSession(state.currentSessionId);
  }
}

// Live Runtime Port & Initial Bootstrap
let livePort = null;
let reconnectPortTimer = null;
let reconnectBackoffMs = 1000;

function notifyPortBoundSession(sessionId = state.currentSessionId) {
  if (typeof livePort === "undefined" || !livePort || typeof livePort.postMessage !== "function") {
    return;
  }
  try {
    livePort.postMessage({
      type: "sidepanel:bindSession",
      sessionId: sessionId || null,
    });
  } catch {}
}

function handleLivePortMessage(msg) {
  if (!msg || typeof msg !== "object") return;
  reconnectBackoffMs = 1000;
  if (msg.type === "sidepanel:bridgeStatus") {
    renderBridgeStatus(msg.status);
  } else if (msg.type === "sidepanel:tabsChanged") {
    refreshTabsList();
  } else if (msg.type === "sidepanel:turnStarted") {
    if (!msg.requestId) return;
    if (msg.requestId === state.managedRequestId || msg.requestId === state.activeRequestId) return;
    if (state.managedRequestId) return;
    if (!state.currentSessionId || !msg.sessionId || msg.sessionId !== state.currentSessionId) return;
    detachPassiveStreamIfNeeded();
    attachToActiveTurn(
      {
        requestId: msg.requestId,
        sessionId: msg.sessionId,
        userText: msg.userText || "",
        attachments: Array.isArray(msg.attachments) ? msg.attachments : [],
        title: msg.title || null,
        thoughts: "",
        toolCalls: [],
        text: "",
      },
      [],
      { includeUserBubble: true },
    );
  } else if (msg.type === "sidepanel:agentEvent") {
    handleIncomingAgentEvent(msg.payload);
  } else if (msg.type === "sidepanel:turnEnded") {
    applyTurnEnded(msg);
  } else if (msg.type === "sidepanel:sessionDeleted") {
    if (msg.sessionId && state.currentSessionId === msg.sessionId) {
      state.activeRequestId = null;
      state.managedRequestId = null;
      liveAssistantRefs = null;
      updateRunningUI(false);
      startNewChat();
    }
    if (msg.sessionId && Array.isArray(state.sessions)) {
      state.sessions = state.sessions.filter((s) => s.sessionId !== msg.sessionId);
      if (historyDrawer && !historyDrawer.classList.contains("hidden")) {
        renderHistoryDrawer();
      }
    }
  } else if (msg.type === "sidepanel:sessionsUpdated") {
    state.sessions = msg.sessions || [];
    if (!historyDrawer.classList.contains("hidden")) renderHistoryDrawer();
  } else if (msg.type === "sidepanel:sessionBriefUpdated") {
    const targetSid = msg.sessionId ? String(msg.sessionId) : null;
    const nextBrief =
      typeof msg.brief === "string"
        ? msg.brief
        : typeof msg.sessionBrief === "string"
          ? msg.sessionBrief
          : "";
    if (targetSid && state.currentSessionId && targetSid === state.currentSessionId) {
      state.sessionBrief = nextBrief;
      if (typeof syncSessionBriefUI === "function") {
        syncSessionBriefUI();
      }
    }
  } else if (msg.type === "sidepanel:sitePermissionsUpdated") {
    state.sitePermissions = msg.permissions || {};
    syncSharedPageChipUI();
    refreshLiveSelectionFromActiveTab();
    if (!settingsPopover.classList.contains("hidden")) renderSettingsPopover();
  } else if (msg.type === "sidepanel:settingsUpdated") {
    state.settings = { ...state.settings, ...(msg.settings || {}) };
    if (msg.settings?.defaultApprovalMode) {
      state.permissionMode = normalizeAcpModeId(msg.settings.defaultApprovalMode);
      updateApprovalUI();
    }
    applyTheme(state.settings.theme);
    updateWorkspaceBadgeUI();
    if (settingsInlinePopupToggle) {
      const enabled = state.settings.inlineSelectionPopup !== false;
      settingsInlinePopupToggle.checked = enabled;
      settingsInlinePopupToggle.setAttribute("aria-checked", enabled ? "true" : "false");
    }
  } else if (msg.type === "sidepanel:dueTasksChanged") {
    if (Array.isArray(msg.tasks)) state.schedules = msg.tasks;
    state.dueTasks = Array.isArray(msg.dueTasks)
      ? msg.dueTasks
      : (state.schedules || []).filter((t) => t && t.due === true);
    if (typeof renderDueReminderBanner === "function") renderDueReminderBanner();
    if (!settingsPopover?.classList.contains("hidden") && typeof renderSettingsSchedulesList === "function") {
      renderSettingsSchedulesList();
    }
  } else if (msg.type === "sidepanel:schedulesUpdated") {
    if (Array.isArray(msg.tasks)) {
      state.schedules = msg.tasks;
      state.dueTasks = state.schedules.filter((t) => t && t.due === true);
    }
    if (typeof renderDueReminderBanner === "function") renderDueReminderBanner();
    if (!settingsPopover?.classList.contains("hidden") && typeof renderSettingsSchedulesList === "function") {
      renderSettingsSchedulesList();
    }
  } else if (msg.type === "sidepanel:pickerState") {
    if (BOUND_TAB_ID && msg.tabId && Number(msg.tabId) !== BOUND_TAB_ID) return;
    renderPickerUI(msg.picker);
  } else if (msg.type === "sidepanel:elementPicked") {
    if (BOUND_TAB_ID && msg.tabId && Number(msg.tabId) !== BOUND_TAB_ID) return;
    renderPickerUI(msg.picker || { active: false, tabId: null });
    if (msg.element && state.pickedElements.length < 8) {
      state.pickedElements.push({
        id: `pick-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        ...msg.element,
      });
      renderAttachmentChips();
      syncSendButtonState();
      promptInput.focus();
    }
  } else if (msg.type === "sidepanel:selectionChanged") {
    if (BOUND_TAB_ID && msg.tabId && Number(msg.tabId) !== BOUND_TAB_ID) return;
    const activeHost = parseHost(state.activeTab?.url || "");
    if (activeHost && getPolicyForHost(activeHost) === "block") {
      state.liveSelection = "";
      hasLiveContentSelection = false;
      syncSelectionChipUI();
      return;
    }
    if (msg.clearedByInline || typeof msg.text !== "string" || !msg.text.trim()) {
      state.liveSelection = "";
      state.dismissedSelectionText = "";
      hasLiveContentSelection = false;
      syncSelectionChipUI();
    } else {
      state.dismissedSelectionText = "";
      state.liveSelection = msg.text.trim();
      hasLiveContentSelection = true;
      syncSelectionChipUI();
    }
  } else if (msg.type === "sidepanel:annotationsChanged") {
    const currentTid = getActiveAnnotatableTabId();
    if (msg.tabId && currentTid && Number(msg.tabId) !== Number(currentTid)) return;
    syncAnnotationsUI(Number(msg.count || 0));
  } else if (msg.type === "sidepanel:loadSessionFromInline") {
    if (BOUND_TAB_ID && msg.tabId && Number(msg.tabId) !== BOUND_TAB_ID) return;
    if (msg.sessionId) {
      loadChromeSessionIntoView(msg.sessionId).catch(() => {});
    }
  } else if (msg.type === "sidepanel:quoteSelection" && msg.selectionText) {
    if (BOUND_TAB_ID && msg.tabId && Number(msg.tabId) !== BOUND_TAB_ID) return;
    const activeHost = parseHost(state.activeTab?.url || "");
    if (activeHost && getPolicyForHost(activeHost) === "block") return;
    state.dismissedSelectionText = "";
    state.liveSelection = String(msg.selectionText).trim();
    hasLiveContentSelection = true;
    syncSelectionChipUI();
    promptInput.focus();
  }
}

function connectLivePort() {
  if (!hasExtensionRuntime || !chrome.runtime?.connect || livePort) return;
  try {
    const portName = BOUND_TAB_ID ? `ag-sidepanel:${BOUND_TAB_ID}` : "ag-sidepanel";
    const port = chrome.runtime.connect({ name: portName });
    livePort = port;
    port.onMessage.addListener(handleLivePortMessage);
    if (state.currentSessionId) {
      notifyPortBoundSession(state.currentSessionId);
    }
    port.onDisconnect.addListener(() => {
      if (livePort === port) livePort = null;
      if (reconnectPortTimer) return;
      const delay = reconnectBackoffMs;
      reconnectBackoffMs = Math.min(8000, reconnectBackoffMs * 2);
      reconnectPortTimer = setTimeout(async () => {
        reconnectPortTimer = null;
        connectLivePort();
        try {
          const init = await sendRuntimeMessage({ type: "sidepanel:init", tabId: BOUND_TAB_ID });
          if (init?.ok) {
            reconnectBackoffMs = 1000;
            syncFromInitSnapshot(init);
          }
        } catch {}
      }, delay);
    });
  } catch {}
}

connectLivePort();

(async function bootstrap() {
  applyTheme(readCachedThemeChoice());
  updateGreetingByTime();
  updateEmptyState();
  updateModeUI();
  updateApprovalUI();
  renderModelMenu();
  syncComposerTextareaLayout();
  syncSendButtonState();
  if (!hasExtensionRuntime) return;
  try {
    const init = await sendRuntimeMessage({ type: "sidepanel:init", tabId: BOUND_TAB_ID });
    if (init?.ok) {
      reconnectBackoffMs = 1000;
      syncFromInitSnapshot(init);
    }
  } catch (err) {
    renderBridgeStatus({
      nativeConnected: false,
      browserName: "Browser",
      lastNativeError: err?.message || "Initializing extension…",
    });
  }
})();
