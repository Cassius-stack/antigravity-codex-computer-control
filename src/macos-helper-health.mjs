import { spawnSync } from "node:child_process";
import fs from "node:fs";

const FIX_COMMAND = "node scripts/setup-antigravity.mjs --check --fix";

function defaultRun(cmd, args, opts = {}) {
  return spawnSync(cmd, args, {
    encoding: "utf8",
    timeout: 5000,
    ...opts,
  });
}

/**
 * Map Node.js `process.arch` to macOS Mach-O slice architecture names.
 * @param {string} [arch]
 * @returns {string}
 */
export function nodeArchToMachO(arch = process.arch) {
  if (arch === "arm64") return "arm64";
  if (arch === "x64") return "x86_64";
  return String(arch || "unknown");
}

/**
 * Detect whether the current Node.js process is running under Rosetta 2 on Apple Silicon
 * using `sysctl -in sysctl.proc_translated` (zero model-name hardcoding).
 *
 * @param {{ run?: Function, platform?: string, arch?: string }} [opts]
 */
export function detectRosettaTranslation({
  run = defaultRun,
  platform = process.platform,
  arch = process.arch,
} = {}) {
  const machOArch = nodeArchToMachO(arch);
  if (platform !== "darwin") {
    return {
      platform,
      arch,
      machOArch,
      translated: false,
      expectedMachOArch: machOArch,
      warning: null,
    };
  }

  let translated = false;
  try {
    const res = run("sysctl", ["-in", "sysctl.proc_translated"], { timeout: 3000 });
    if (res && res.status === 0 && String(res.stdout ?? "").trim() === "1") {
      translated = true;
    }
  } catch {
    translated = false;
  }

  const expectedMachOArch = translated ? "arm64" : machOArch;
  const warning = translated
    ? `Node.js (${arch}) is running under Rosetta 2 translation on Apple Silicon. Switch to native arm64 Node.js (for example, /opt/homebrew/bin/node) for best performance and native helper compatibility.`
    : null;

  return {
    platform,
    arch,
    machOArch,
    translated,
    expectedMachOArch,
    warning,
  };
}

/**
 * Read-only health inspection of the native macOS helper binary:
 * - Existence and execute bit
 * - Mach-O architecture slices (`lipo -archs`) against `process.arch` / Apple Silicon
 * - Targeted `com.apple.quarantine` extended attribute check
 * - Code signature check (`codesign --verify --deep --strict`)
 *
 * Never mutates files on disk.
 *
 * @param {string} helperPath
 * @param {{ run?: Function, fsMod?: typeof fs, platform?: string, arch?: string, rosetta?: ReturnType<typeof detectRosettaTranslation> }} [opts]
 */
export function inspectHelperBinary(
  helperPath,
  {
    run = defaultRun,
    fsMod = fs,
    platform = process.platform,
    arch = process.arch,
    rosetta,
  } = {},
) {
  const rosettaInfo = rosetta ?? detectRosettaTranslation({ run, platform, arch });
  const expectedArch = rosettaInfo.expectedMachOArch;
  const issues = [];

  if (platform !== "darwin") {
    return {
      helperPath,
      exists: fsMod.existsSync(helperPath),
      executable: false,
      archs: [],
      expectedArch,
      hasExpectedArch: false,
      hasArm64: false,
      quarantined: false,
      signatureValid: false,
      signatureDetail: "Not running on macOS",
      rosetta: rosettaInfo,
      issues,
      needsRepair: false,
      ok: false,
      fixCommand: FIX_COMMAND,
    };
  }

  const exists = fsMod.existsSync(helperPath);
  if (!exists) {
    issues.push({
      code: "MISSING_BINARY",
      severity: "error",
      message: `Native helper binary not found at ${helperPath}.`,
      fix: "npm run build:native",
    });
    return {
      helperPath,
      exists: false,
      executable: false,
      archs: [],
      expectedArch,
      hasExpectedArch: false,
      hasArm64: false,
      quarantined: false,
      signatureValid: false,
      signatureDetail: "",
      rosetta: rosettaInfo,
      issues,
      needsRepair: false,
      ok: false,
      fixCommand: FIX_COMMAND,
    };
  }

  let executable = false;
  try {
    const stat = fsMod.statSync(helperPath);
    const hasExecBit = (stat.mode & 0o111) !== 0;
    if (hasExecBit && typeof fsMod.accessSync === "function") {
      fsMod.accessSync(helperPath, fsMod.constants?.X_OK ?? 1);
      executable = true;
    } else {
      executable = hasExecBit;
    }
  } catch {
    executable = false;
  }

  if (!executable) {
    issues.push({
      code: "NOT_EXECUTABLE",
      severity: "error",
      message: `Native helper is missing execute permissions (0755): ${helperPath}.`,
      fix: `chmod 0755 "${helperPath}"`,
    });
  }

  let archs = [];
  let lipoDetail = "";
  try {
    const lipoRes = run("lipo", ["-archs", helperPath], { timeout: 3000 });
    if (lipoRes && lipoRes.status === 0) {
      archs = String(lipoRes.stdout ?? "")
        .trim()
        .split(/\s+/)
        .filter(Boolean);
    } else {
      lipoDetail = String(lipoRes?.stderr || lipoRes?.stdout || lipoRes?.error?.message || "").trim();
    }
  } catch (err) {
    lipoDetail = err?.message || String(err);
  }

  const hasArm64 = archs.includes("arm64");
  const hasExpectedArch = archs.includes(expectedArch);
  if (!hasExpectedArch) {
    const foundDesc = archs.length > 0 ? archs.join(", ") : lipoDetail || "none detected";
    issues.push({
      code: "MISSING_ARCH_SLICE",
      severity: "error",
      message: `Native helper does not include required '${expectedArch}' slice (found: ${foundDesc}).`,
      fix: "npm run build:native",
    });
  }

  let quarantined = false;
  try {
    const xattrRes = run("xattr", ["-p", "com.apple.quarantine", helperPath], { timeout: 3000 });
    quarantined = Boolean(xattrRes && xattrRes.status === 0);
  } catch {
    quarantined = false;
  }

  if (quarantined) {
    issues.push({
      code: "QUARANTINED",
      severity: "error",
      message: `Native helper has macOS Gatekeeper quarantine attribute (com.apple.quarantine): ${helperPath}.`,
      fix: `xattr -dr com.apple.quarantine "${helperPath}"`,
    });
  }

  let signatureValid = false;
  let signatureDetail = "";
  try {
    const csRes = run("codesign", ["--verify", "--deep", "--strict", helperPath], { timeout: 5000 });
    signatureValid = Boolean(csRes && csRes.status === 0);
    signatureDetail = String(csRes?.stderr || csRes?.stdout || csRes?.error?.message || "").trim();
  } catch (err) {
    signatureValid = false;
    signatureDetail = err?.message || String(err);
  }

  if (!signatureValid) {
    issues.push({
      code: "INVALID_SIGNATURE",
      severity: "error",
      message: `Native helper failed codesign verification${signatureDetail ? ` (${signatureDetail})` : ""}.`,
      fix: `codesign --force --sign - "${helperPath}"`,
    });
  }

  const needsRepair = !executable || quarantined || !signatureValid;
  const ok = exists && executable && hasExpectedArch && !quarantined && signatureValid;

  return {
    helperPath,
    exists,
    executable,
    archs,
    expectedArch,
    hasExpectedArch,
    hasArm64,
    quarantined,
    signatureValid,
    signatureDetail,
    rosetta: rosettaInfo,
    issues,
    needsRepair,
    ok,
    fixCommand: FIX_COMMAND,
  };
}

/**
 * Perform targeted, per-binary self-healing for the native macOS helper:
 * 1. Ensure 0o755 execute mode only if not executable.
 * 2. Strip `com.apple.quarantine` on this helper only when present (never alters global Gatekeeper).
 * 3. Re-sign locally with an ad-hoc signature only when `codesign --verify --deep --strict` fails
 *    (avoids dirtying the git-tracked prebuilt binary when its signature is already valid).
 *
 * @param {string} helperPath
 * @param {{ run?: Function, fsMod?: typeof fs, platform?: string, arch?: string, rosetta?: ReturnType<typeof detectRosettaTranslation> }} [opts]
 */
export function repairHelperBinary(
  helperPath,
  {
    run = defaultRun,
    fsMod = fs,
    platform = process.platform,
    arch = process.arch,
    rosetta,
  } = {},
) {
  const before = inspectHelperBinary(helperPath, { run, fsMod, platform, arch, rosetta });
  if (platform !== "darwin" || !before.exists || !before.needsRepair) {
    return {
      before,
      after: before,
      actions: [],
      errors: [],
      repaired: false,
    };
  }

  const actions = [];
  const errors = [];

  if (!before.executable) {
    try {
      fsMod.chmodSync(helperPath, 0o755);
      actions.push("set executable permissions (0755)");
    } catch (err) {
      errors.push(`chmod 0755 failed: ${err?.message || String(err)}`);
    }
  }

  if (before.quarantined) {
    try {
      const res = run("xattr", ["-dr", "com.apple.quarantine", helperPath], { timeout: 3000 });
      if (res && res.status === 0) {
        actions.push("cleared com.apple.quarantine");
      } else {
        const detail = String(res?.stderr || res?.error?.message || `exit ${res?.status}`).trim();
        errors.push(`xattr -dr com.apple.quarantine failed: ${detail}`);
      }
    } catch (err) {
      errors.push(`xattr -dr com.apple.quarantine failed: ${err?.message || String(err)}`);
    }
  }

  if (!before.signatureValid) {
    try {
      const res = run("codesign", ["--force", "--sign", "-", helperPath], { timeout: 5000 });
      if (res && res.status === 0) {
        actions.push("applied local ad-hoc code signature");
      } else {
        const detail = String(res?.stderr || res?.error?.message || `exit ${res?.status}`).trim();
        errors.push(`codesign --force --sign - failed: ${detail}`);
      }
    } catch (err) {
      errors.push(`codesign --force --sign - failed: ${err?.message || String(err)}`);
    }
  }

  const after =
    actions.length > 0
      ? inspectHelperBinary(helperPath, { run, fsMod, platform, arch, rosetta: before.rosetta })
      : before;

  return {
    before,
    after,
    actions,
    errors,
    repaired: actions.length > 0,
  };
}

/**
 * Translate low-level macOS helper spawn/exit errors (`EACCES`, `SIGKILL`/`killed: 9`,
 * `ENOEXEC`/`EBADARCH`/`-86`) into actionable troubleshooting errors.
 *
 * @param {Error | number | null | undefined} errOrCode
 * @param {{ helperPath?: string, signal?: string | null, exitCode?: number | null, stderr?: string, arch?: string }} [opts]
 * @returns {Error}
 */
export function formatHelperError(
  errOrCode,
  {
    helperPath = "bin/mac-cua-helper",
    signal = null,
    exitCode = null,
    stderr = "",
    arch = process.arch,
  } = {},
) {
  const isErr = errOrCode instanceof Error;
  const code = isErr ? errOrCode.code : undefined;
  const errno = isErr ? errOrCode.errno : undefined;
  const resolvedExitCode = exitCode ?? (typeof errOrCode === "number" ? errOrCode : null);
  const resolvedSignal = signal ?? (isErr ? errOrCode.signal ?? null : null);
  const rawMessage = [isErr ? errOrCode.message : "", String(stderr || "").trim()]
    .filter(Boolean)
    .join(" | ");
  const expectedArch = nodeArchToMachO(arch);

  const isEacces =
    code === "EACCES" ||
    errno === -13 ||
    /\bEACCES\b|permission denied/i.test(rawMessage);

  const isSigkill =
    resolvedSignal === "SIGKILL" ||
    resolvedExitCode === 137 ||
    resolvedExitCode === 9 ||
    /\bSIGKILL\b|killed:\s*9|code signature invalid/i.test(rawMessage);

  const isBadArch =
    code === "ENOEXEC" ||
    code === "EBADARCH" ||
    errno === -86 ||
    errno === 86 ||
    /\bENOEXEC\b|\bEBADARCH\b|bad cpu type|unknown system error -86|(?:^|[\s(:=])-86(?=$|[\s),;])/i.test(
      rawMessage,
    );

  let message;
  if (isEacces) {
    message =
      `MacCUAHelper could not be executed (EACCES) at '${helperPath}'. ` +
      `Execute permissions may be missing or macOS Gatekeeper quarantine may be blocking the binary. ` +
      `Fix: run '${FIX_COMMAND}' (or manually: chmod 0755 "${helperPath}" && xattr -dr com.apple.quarantine "${helperPath}").`;
  } else if (isSigkill) {
    message =
      `MacCUAHelper was killed by macOS (SIGKILL / killed: 9) at '${helperPath}'. ` +
      `On Apple Silicon, macOS terminates binaries with a missing, damaged, or quarantined code signature (AMFI). ` +
      `Fix: run '${FIX_COMMAND}' (or manually: xattr -dr com.apple.quarantine "${helperPath}" && codesign --force --sign - "${helperPath}").`;
  } else if (isBadArch) {
    message =
      `MacCUAHelper failed to launch (ENOEXEC / -86: unsupported CPU architecture for ${expectedArch}) at '${helperPath}'. ` +
      `The binary may be missing the '${expectedArch}' Mach-O slice or require Rosetta 2. ` +
      `Fix: inspect slices with 'lipo -archs "${helperPath}"' and rebuild natively via 'npm run build:native'.`;
  } else if (isErr) {
    message = rawMessage || "MacCUAHelper process error";
  } else {
    const details = [];
    if (resolvedExitCode != null) details.push(`code=${resolvedExitCode}`);
    if (resolvedSignal) details.push(`signal=${resolvedSignal}`);
    const suffix = String(stderr || "").trim();
    message = `MacCUAHelper exited unexpectedly (${details.join(", ") || "code=null"})${suffix ? `: ${suffix}` : ""}`;
  }

  const out = new Error(message, isErr ? { cause: errOrCode } : undefined);
  if (code) out.code = code;
  if (errno != null) out.errno = errno;
  if (resolvedSignal) out.signal = resolvedSignal;
  if (resolvedExitCode != null) out.exitCode = resolvedExitCode;
  return out;
}

/**
 * Format concise CLI diagnostic lines for `setup-antigravity.mjs`.
 *
 * @param {ReturnType<typeof inspectHelperBinary>} report
 * @param {{ actions?: string[], errors?: string[], readOnly?: boolean, dryRun?: boolean }} [opts]
 * @returns {string[]}
 */
export function formatHelperHealthLines(
  report,
  { actions = [], errors = [], readOnly = true, dryRun = false } = {},
) {
  const lines = [];
  const archLabel = report.rosetta?.translated
    ? `${report.rosetta.arch} via Rosetta 2 on Apple Silicon`
    : `${report.rosetta?.arch ?? process.arch}, native`;

  lines.push(`🩺 Native Helper Health (${archLabel}):`);

  if (report.rosetta?.translated && report.rosetta.warning) {
    lines.push(`   • Rosetta 2:        ⚠️  ${report.rosetta.warning}`);
  }

  if (!report.exists) {
    lines.push(`   • Binary:           ❌ Missing (${report.helperPath}) — run: npm run build:native`);
    return lines;
  }

  const slicesLabel = report.archs.length > 0 ? report.archs.join(", ") : "unknown";
  lines.push(
    `   • Mach-O slices:    ${report.hasExpectedArch ? `✅ ${slicesLabel} (includes ${report.expectedArch})` : `❌ ${slicesLabel} (missing ${report.expectedArch} — run: npm run build:native)`}`,
  );
  lines.push(
    `   • Permissions:      ${report.executable ? "✅ Executable (0755)" : "⚠️  Not executable"}`,
  );
  lines.push(
    `   • Quarantine:       ${report.quarantined ? "⚠️  com.apple.quarantine present" : "✅ Clean"}`,
  );
  lines.push(
    `   • Code signature:   ${report.signatureValid ? "✅ Verified (codesign --verify --deep --strict)" : `⚠️  Verification failed${report.signatureDetail ? ` (${report.signatureDetail})` : ""}`}`,
  );

  if (actions.length > 0) {
    lines.push(`   • Auto-repaired:    🔧 ${actions.join(", ")}`);
  }
  for (const errMsg of errors) {
    lines.push(`   • Repair error:     ❌ ${errMsg}`);
  }

  if (report.needsRepair) {
    if (dryRun) {
      lines.push(`   • [Dry Run] Would repair helper permissions/quarantine/signature (${report.fixCommand})`);
    } else if (readOnly) {
      lines.push(`   • One-line fix:     ${report.fixCommand}`);
    }
  }

  return lines;
}
