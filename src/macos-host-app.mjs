import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const DEFAULT_MAX_DEPTH = 32;

export const SETTINGS_URLS = Object.freeze({
  screenCapture: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
  accessibility: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
});

export const OPEN_SETTINGS_COMMANDS = Object.freeze({
  screenCapture: `open "${SETTINGS_URLS.screenCapture}"`,
  accessibility: `open "${SETTINGS_URLS.accessibility}"`,
});

const SHELL_OR_RUNTIME_NAMES = new Set([
  "sh",
  "bash",
  "zsh",
  "fish",
  "dash",
  "tcsh",
  "csh",
  "ksh",
  "node",
  "npm",
  "npx",
  "pnpm",
  "yarn",
  "bun",
  "deno",
  "env",
  "sudo",
  "login",
  "tmux",
  "screen",
  "sshd",
  "launchd",
  "python",
  "python3",
  "ruby",
  "perl",
  "osascript",
]);

function defaultRun(cmd, args, opts = {}) {
  return spawnSync(cmd, args, {
    encoding: "utf8",
    timeout: 1500,
    ...opts,
  });
}

/**
 * Parse a single `ps -o ppid=,command= -p <pid>` output line.
 * @param {string} stdout
 * @returns {{ ppid: number, command: string } | null}
 */
export function parsePsLine(stdout) {
  const firstLine = String(stdout ?? "").split(/\r?\n/)[0]?.trim() ?? "";
  if (!firstLine) return null;
  const match = firstLine.match(/^(\d+)\s+(.+)$/);
  if (!match) return null;
  const ppid = Number.parseInt(match[1], 10);
  if (!Number.isFinite(ppid)) return null;
  return { ppid, command: match[2].trim() };
}

/**
 * Extract the outermost macOS `.app` bundle from a process command line,
 * skipping shell/runtime wrappers and avoiding false positives when a `.app`
 * path only appears in command arguments.
 *
 * Examples:
 * - `/Applications/Antigravity.app/Contents/Resources/bin/language_server` -> `Antigravity`
 * - `/Applications/Foo.app/Contents/Frameworks/Foo Helper.app/Contents/MacOS/Foo Helper` -> `Foo`
 * - `/Applications/Visual Studio Code.app/Contents/MacOS/Electron` -> `Visual Studio Code`
 * - `/opt/homebrew/bin/node /Applications/Foo.app/Contents/Resources/app.js` -> `null`
 *
 * @param {string} command
 * @returns {{ name: string, bundlePath: string, isHelper: boolean } | null}
 */
export function extractAppBundleFromCommand(command) {
  const cmd = String(command ?? "").trim();
  if (!cmd || !cmd.startsWith("/")) return null;

  const firstToken = cmd.split(/\s+/, 1)[0];
  const firstBase = path.basename(firstToken).replace(/^-/, "").toLowerCase();
  if (SHELL_OR_RUNTIME_NAMES.has(firstBase)) {
    return null;
  }

  // Non-greedy match finds the OUTERMOST `.app/Contents/` prefix, handling both
  // spaces in app names (`Visual Studio Code.app`) and nested Helper bundles
  // (`Foo.app/Contents/Frameworks/Foo Helper.app/Contents/...`).
  const match = cmd.match(/^(\/[^\0\r\n]*?\.app)\/Contents\//);
  if (!match) return null;

  const bundlePath = match[1];
  // Reject shell/interpreter arguments (e.g. `/custom/wrapper /Applications/Foo.app/...` or quoted args)
  if (bundlePath.includes(" /") || bundlePath.includes("'") || bundlePath.includes('"')) {
    return null;
  }

  const name = path.basename(bundlePath, ".app").trim();
  if (!name) return null;

  const isHelper = /Helper(?:\s*\([^)]*\))?$/i.test(name);
  return { name, bundlePath, isHelper };
}

/**
 * Best-effort read of `CFBundleIdentifier` from `<App>.app/Contents/Info.plist`.
 * Supports both XML and binary plists via macOS built-in `plutil`.
 *
 * @param {string | null} bundlePath
 * @param {{ run?: Function, fsMod?: typeof fs }} [opts]
 * @returns {string | null}
 */
export function readBundleIdFromApp(bundlePath, { run = defaultRun, fsMod = fs } = {}) {
  if (!bundlePath) return null;
  const plistPath = path.join(bundlePath, "Contents", "Info.plist");
  try {
    if (!fsMod.existsSync(plistPath)) return null;
    const res = run("plutil", ["-extract", "CFBundleIdentifier", "raw", "-o", "-", plistPath], {
      timeout: 1500,
    });
    if (res && res.status === 0) {
      const id = String(res.stdout ?? "").trim();
      return id || null;
    }
  } catch {}
  return null;
}

/**
 * Walk up the parent process tree (`ps -o ppid=,command= -p <pid>`) from `process.ppid`
 * to identify the true responsible macOS GUI `.app` host (e.g. `Antigravity`, `Terminal`,
 * `iTerm2`, `Visual Studio Code`), skipping `node`/shells/standalone `*Helper` processes
 * with cycle and max-depth protection.
 *
 * @param {{ startPid?: number, maxDepth?: number, run?: Function, fsMod?: typeof fs, platform?: string, readBundleId?: Function }} [opts]
 */
export function detectMacOSHostApp({
  startPid = process.ppid,
  maxDepth = DEFAULT_MAX_DEPTH,
  run = defaultRun,
  fsMod = fs,
  platform = process.platform,
  readBundleId,
} = {}) {
  const fallbackDisplayName = "your host application (or Terminal)";
  if (platform !== "darwin") {
    return {
      detected: false,
      name: null,
      displayName: fallbackDisplayName,
      bundlePath: null,
      bundleId: null,
      pid: null,
      chain: [],
      stoppedReason: "non-darwin",
    };
  }

  const limit = Math.max(1, Number.isFinite(maxDepth) ? Math.floor(maxDepth) : DEFAULT_MAX_DEPTH);
  const visited = new Set();
  const chain = [];
  let currentPid = startPid;
  let depth = 0;
  let helperFallback = null;
  let stoppedReason = "no-app-bundle";
  const resolveBundleId = (bundlePath) =>
    typeof readBundleId === "function"
      ? readBundleId(bundlePath)
      : readBundleIdFromApp(bundlePath, { run, fsMod });

  while (Number.isInteger(currentPid) && currentPid > 1) {
    if (visited.has(currentPid)) {
      stoppedReason = "cycle";
      break;
    }
    if (depth >= limit) {
      stoppedReason = "max-depth";
      break;
    }
    visited.add(currentPid);
    depth++;

    let res;
    try {
      res = run("ps", ["-o", "ppid=,command=", "-p", String(currentPid)], { timeout: 1500 });
    } catch {
      stoppedReason = "ps-failed";
      break;
    }
    if (!res || res.status !== 0) {
      stoppedReason = "ps-failed";
      break;
    }

    const parsed = parsePsLine(res.stdout);
    if (!parsed) {
      stoppedReason = "ps-empty";
      break;
    }

    chain.push({ pid: currentPid, ppid: parsed.ppid, command: parsed.command });

    const extracted = extractAppBundleFromCommand(parsed.command);
    if (extracted) {
      if (!extracted.isHelper) {
        const bundleId = resolveBundleId(extracted.bundlePath);
        return {
          detected: true,
          name: extracted.name,
          displayName: extracted.name,
          bundlePath: extracted.bundlePath,
          bundleId,
          pid: currentPid,
          chain,
          stoppedReason: "found",
        };
      }
      if (!helperFallback) {
        helperFallback = { ...extracted, pid: currentPid };
      }
    }

    if (!Number.isInteger(parsed.ppid) || parsed.ppid <= 1) {
      stoppedReason = "reached-init";
      break;
    }
    if (parsed.ppid === currentPid) {
      stoppedReason = "cycle";
      break;
    }
    currentPid = parsed.ppid;
  }

  if (helperFallback) {
    const bundleId = resolveBundleId(helperFallback.bundlePath);
    return {
      detected: true,
      name: helperFallback.name,
      displayName: helperFallback.name,
      bundlePath: helperFallback.bundlePath,
      bundleId,
      pid: helperFallback.pid,
      chain,
      stoppedReason: "helper-fallback",
    };
  }

  return {
    detected: false,
    name: null,
    displayName: fallbackDisplayName,
    bundlePath: null,
    bundleId: null,
    pid: null,
    chain,
    stoppedReason,
  };
}

/**
 * Build the `tccutil reset ScreenCapture` command using the detected bundle ID
 * (or `<BundleID>` placeholder if unavailable).
 * @param {string | null | undefined} bundleId
 * @returns {string}
 */
export function formatTccResetCommand(bundleId) {
  return `tccutil reset ScreenCapture ${bundleId || "<BundleID>"}`;
}

/**
 * Build actionable, host-app-aware macOS TCC permission guidance with direct
 * System Settings links and stale-cache reset instructions.
 *
 * @param {{ hostApp?: ReturnType<typeof detectMacOSHostApp>, axTrusted?: boolean, screenCaptureAccess?: boolean }} [opts]
 */
export function formatPermissionGuidance({
  hostApp = null,
  axTrusted = true,
  screenCaptureAccess = true,
} = {}) {
  const hostName = hostApp?.displayName || hostApp?.name || "your host application (or Terminal)";
  const bundleId = hostApp?.bundleId || null;
  const missingAccessibility = !axTrusted;
  const missingScreenCapture = !screenCaptureAccess;
  const tccResetCommand = formatTccResetCommand(bundleId);

  const parts = [];
  if (missingAccessibility) {
    parts.push(
      `Grant Accessibility to '${hostName}' (${OPEN_SETTINGS_COMMANDS.accessibility}).`,
    );
  }
  if (missingScreenCapture) {
    parts.push(
      `Grant Screen Recording to '${hostName}' (${OPEN_SETTINGS_COMMANDS.screenCapture}).`,
    );
    parts.push(
      `If '${hostName}' is already enabled but captures remain blank/black (stale TCC cache after an app update), run '${tccResetCommand}', re-enable '${hostName}', and quit/reopen it.`,
    );
  }

  return {
    hostName,
    bundleId,
    missingAccessibility,
    missingScreenCapture,
    settingsUrls: SETTINGS_URLS,
    settingsCommands: OPEN_SETTINGS_COMMANDS,
    tccResetCommand,
    summary: parts.join(" "),
  };
}

/**
 * Build an Error for a timed-out helper request after SIGKILLing the hung child,
 * naming the detected GUI host app, noting helper state cache reset, and attaching
 * System Settings deep links + TCC cache reset instructions.
 *
 * @param {{ method: string, timeoutMs: number, hostApp?: ReturnType<typeof detectMacOSHostApp> }} opts
 * @returns {Error}
 */
export function formatHelperTimeoutError({ method, timeoutMs, hostApp = null }) {
  const hostName = hostApp?.displayName || hostApp?.name || "your host application (or Terminal)";
  const tccReset = formatTccResetCommand(hostApp?.bundleId);
  const message =
    `MacCUAHelper '${method}' timed out after ${timeoutMs}ms. ` +
    `Terminated the unresponsive helper process (SIGKILL); it will restart automatically on the next call ` +
    `(helper state cache and cached window element indices were reset — call get_window_state again before reusing indices). ` +
    `On recent macOS versions, a background Screen Recording re-authorization prompt or missing TCC permission for '${hostName}' can stall helper calls. ` +
    `Verify permissions for '${hostName}': ` +
    `Screen Recording: ${OPEN_SETTINGS_COMMANDS.screenCapture} | ` +
    `Accessibility: ${OPEN_SETTINGS_COMMANDS.accessibility}. ` +
    `If already enabled but still stalled/blank after an update, run '${tccReset}', re-enable '${hostName}', and restart it.`;

  const err = new Error(message);
  err.code = "ETIMEDOUT";
  err.helperRestarted = true;
  err.hostApp = hostName;
  return err;
}
