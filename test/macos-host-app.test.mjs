import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AXDiffTracker } from "../src/diff.mjs";
import { MacBridge } from "../src/mac-bridge.mjs";
import {
  detectMacOSHostApp,
  extractAppBundleFromCommand,
  formatHelperTimeoutError,
  formatPermissionGuidance,
  OPEN_SETTINGS_COMMANDS,
  parsePsLine,
} from "../src/macos-host-app.mjs";

function makeMockPsRunner(table) {
  return (cmd, args) => {
    if (cmd !== "ps") throw new Error(`Unexpected command: ${cmd}`);
    const pid = Number(args[args.length - 1]);
    const entry = table[pid];
    if (!entry) return { status: 1, stdout: "", stderr: "" };
    return { status: 0, stdout: `${entry.ppid} ${entry.command}\n`, stderr: "" };
  };
}

test("parsePsLine and extractAppBundleFromCommand handle nested .app, spaces, and wrapper arguments", () => {
  assert.deepEqual(
    parsePsLine("  2073 /Applications/Antigravity.app/Contents/Resources/bin/language_server --standalone\n"),
    {
      ppid: 2073,
      command: "/Applications/Antigravity.app/Contents/Resources/bin/language_server --standalone",
    },
  );
  assert.equal(parsePsLine(""), null);

  // Nested `.app` inside Frameworks: must extract OUTERMOST `Foo`, not `Foo Helper`
  const nested = extractAppBundleFromCommand(
    "/Applications/Foo.app/Contents/Frameworks/Foo Helper.app/Contents/MacOS/Foo Helper --type=renderer",
  );
  assert.deepEqual(nested, {
    name: "Foo",
    bundlePath: "/Applications/Foo.app",
    isHelper: false,
  });

  // App names containing spaces
  const spaced = extractAppBundleFromCommand(
    "/Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper (Plugin).app/Contents/MacOS/Code Helper (Plugin)",
  );
  assert.deepEqual(spaced, {
    name: "Visual Studio Code",
    bundlePath: "/Applications/Visual Studio Code.app",
    isHelper: false,
  });

  const spacedDirect = extractAppBundleFromCommand(
    "/Applications/Visual Studio Code.app/Contents/MacOS/Electron --ms-enable-electron-run-as-node",
  );
  assert.deepEqual(spacedDirect, {
    name: "Visual Studio Code",
    bundlePath: "/Applications/Visual Studio Code.app",
    isHelper: false,
  });

  // Must NOT match `.app` paths passed only as arguments to node/shells
  assert.equal(
    extractAppBundleFromCommand("/opt/homebrew/bin/node /Applications/Antigravity.app/Contents/Resources/server.mjs"),
    null,
  );
  assert.equal(
    extractAppBundleFromCommand("/bin/zsh -c '/Applications/Antigravity.app/Contents/MacOS/Antigravity'"),
    null,
  );
  assert.equal(extractAppBundleFromCommand("zsh -l"), null);
  assert.equal(extractAppBundleFromCommand("-bash"), null);
});

test("detectMacOSHostApp traces through node/zsh/standalone Helper to real GUI .app host", () => {
  // 1. Nested Helper inside Antigravity / Foo
  const nestedRes = detectMacOSHostApp({
    platform: "darwin",
    startPid: 500,
    run: makeMockPsRunner({
      500: { ppid: 400, command: "/opt/homebrew/bin/node /repo/src/server.mjs" },
      400: { ppid: 300, command: "/bin/zsh -c node /repo/src/server.mjs" },
      300: {
        ppid: 200,
        command: "/Applications/Foo.app/Contents/Frameworks/Foo Helper.app/Contents/MacOS/Foo Helper",
      },
      200: { ppid: 1, command: "/Applications/Foo.app/Contents/MacOS/Foo" },
    }),
    readBundleId: (bp) => (bp === "/Applications/Foo.app" ? "com.example.foo" : null),
  });
  assert.equal(nestedRes.detected, true);
  assert.equal(nestedRes.name, "Foo");
  assert.equal(nestedRes.bundlePath, "/Applications/Foo.app");
  assert.equal(nestedRes.bundleId, "com.example.foo");
  assert.equal(nestedRes.stoppedReason, "found");

  // 2. Standalone Helper.app outside parent bundle -> skips Helper and walks up to parent app
  const standaloneHelperRes = detectMacOSHostApp({
    platform: "darwin",
    startPid: 600,
    run: makeMockPsRunner({
      600: { ppid: 500, command: "/Library/Application Support/MyApp/MyApp Helper.app/Contents/MacOS/MyApp Helper" },
      500: { ppid: 1, command: "/Applications/Visual Studio Code.app/Contents/MacOS/Electron" },
    }),
    readBundleId: (bp) => (bp === "/Applications/Visual Studio Code.app" ? "com.microsoft.VSCode" : null),
  });
  assert.equal(standaloneHelperRes.detected, true);
  assert.equal(standaloneHelperRes.name, "Visual Studio Code");
  assert.equal(standaloneHelperRes.bundleId, "com.microsoft.VSCode");
  assert.equal(standaloneHelperRes.stoppedReason, "found");
});

test("detectMacOSHostApp handles pure CLI/SSH/launchd fallback, cycles, and maxDepth limit", () => {
  // 1. Pure SSH / CLI -> launchd (no `.app` anywhere)
  const sshRes = detectMacOSHostApp({
    platform: "darwin",
    startPid: 900,
    run: makeMockPsRunner({
      900: { ppid: 800, command: "/opt/homebrew/bin/node scripts/setup-antigravity.mjs" },
      800: { ppid: 700, command: "-zsh" },
      700: { ppid: 1, command: "sshd: user@ttys001" },
    }),
  });
  assert.equal(sshRes.detected, false);
  assert.equal(sshRes.name, null);
  assert.equal(sshRes.bundlePath, null);
  assert.match(sshRes.displayName, /host application/i);
  assert.equal(sshRes.stoppedReason, "reached-init");

  // 2. Cycle protection (prevents infinite loop if process table is cyclic)
  const cycleRes = detectMacOSHostApp({
    platform: "darwin",
    startPid: 100,
    run: makeMockPsRunner({
      100: { ppid: 200, command: "/bin/sh" },
      200: { ppid: 100, command: "/bin/sh" },
    }),
  });
  assert.equal(cycleRes.detected, false);
  assert.equal(cycleRes.stoppedReason, "cycle");
  assert.equal(cycleRes.chain.length, 2);

  // 3. Max-depth protection
  const deepTable = {};
  for (let pid = 1000; pid > 950; pid--) {
    deepTable[pid] = { ppid: pid - 1, command: "/bin/zsh" };
  }
  const deepRes = detectMacOSHostApp({
    platform: "darwin",
    startPid: 1000,
    maxDepth: 8,
    run: makeMockPsRunner(deepTable),
  });
  assert.equal(deepRes.detected, false);
  assert.equal(deepRes.stoppedReason, "max-depth");
  assert.equal(deepRes.chain.length, 8);
});

test("formatPermissionGuidance and formatHelperTimeoutError include host app, deep links, tccutil, and cache reset note", () => {
  const hostApp = {
    detected: true,
    name: "Antigravity",
    displayName: "Antigravity",
    bundlePath: "/Applications/Antigravity.app",
    bundleId: "com.google.antigravity",
  };

  const guidance = formatPermissionGuidance({
    hostApp,
    axTrusted: false,
    screenCaptureAccess: false,
  });
  assert.equal(guidance.hostName, "Antigravity");
  assert.equal(guidance.settingsCommands.accessibility, OPEN_SETTINGS_COMMANDS.accessibility);
  assert.equal(guidance.settingsCommands.screenCapture, OPEN_SETTINGS_COMMANDS.screenCapture);
  assert.equal(guidance.tccResetCommand, "tccutil reset ScreenCapture com.google.antigravity");
  assert.match(guidance.summary, /Antigravity/);
  assert.match(guidance.summary, /Privacy_Accessibility/);
  assert.match(guidance.summary, /Privacy_ScreenCapture/);
  assert.match(guidance.summary, /tccutil reset ScreenCapture com\.google\.antigravity/);

  const timeoutErr = formatHelperTimeoutError({
    method: "get_window_state",
    timeoutMs: 20000,
    hostApp,
  });
  assert.equal(timeoutErr.code, "ETIMEDOUT");
  assert.equal(timeoutErr.helperRestarted, true);
  assert.match(timeoutErr.message, /timed out after 20000ms/);
  assert.match(timeoutErr.message, /SIGKILL/);
  assert.match(timeoutErr.message, /get_window_state/);
  assert.match(timeoutErr.message, /Antigravity/);
  assert.match(timeoutErr.message, /Privacy_ScreenCapture/);
  assert.match(timeoutErr.message, /Privacy_Accessibility/);
  assert.match(timeoutErr.message, /tccutil reset ScreenCapture com\.google\.antigravity/);

  // Fallback `<BundleID>` when no bundleId was detected
  const fallbackErr = formatHelperTimeoutError({
    method: "get_window_state",
    timeoutMs: 5000,
    hostApp: { detected: false, name: null, displayName: "your host application (or Terminal)", bundleId: null },
  });
  assert.match(fallbackErr.message, /tccutil reset ScreenCapture <BundleID>/);
});

test("MacBridge timeout SIGKILLs hung helper, cleanly rejects queued requests without secondary exit errors, and auto-restarts", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ag-bridge-timeout-"));
  const mockHelper = path.join(tmpDir, "mock-helper.mjs");
  const spawnedChildren = [];
  let spawnCount = 0;

  // Mock helper: answers "ping" immediately; intentionally stalls forever on "stall_once"
  fs.writeFileSync(
    mockHelper,
    `import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let stalled = false;
rl.on("line", (line) => {
  if (stalled) return;
  const req = JSON.parse(line);
  if (req.method === "stall_forever") {
    stalled = true;
    return; // Simulate macOS Screen Recording re-auth modal blocking serial helper loop
  }
  process.stdout.write(JSON.stringify({ id: req.id, ok: true, result: { pid: process.pid, method: req.method } }) + "\\n");
});
`,
    "utf8",
  );

  const bridge = new MacBridge({
    diffTracker: new AXDiffTracker(),
    hostAppDetector: () => ({
      detected: true,
      name: "Antigravity",
      displayName: "Antigravity",
      bundlePath: "/Applications/Antigravity.app",
      bundleId: "com.google.antigravity",
    }),
    spawnHelper: () => {
      spawnCount++;
      const child = spawn(process.execPath, [mockHelper], { stdio: ["pipe", "pipe", "pipe"] });
      spawnedChildren.push(child);
      return { child, release: () => {} };
    },
  });

  try {
    // Warm up child #1
    const first = await bridge.request("ping", {}, 3000);
    assert.equal(spawnCount, 1);
    const firstPid = first.pid;
    const firstChild = spawnedChildren[0];

    let exitSignal = null;
    const firstChildExited = new Promise((resolve) => {
      firstChild.once("exit", (_code, signal) => {
        exitSignal = signal;
        resolve();
      });
    });

    // Fire a stalling request + a second queued request on the same hung child
    const stalledReq = bridge.request("stall_forever", {}, 150);
    const queuedReq = bridge.request("ping", {}, 5000);

    const [stalledRes, queuedRes] = await Promise.allSettled([stalledReq, queuedReq]);
    assert.equal(stalledRes.status, "rejected");
    assert.equal(queuedRes.status, "rejected");
    assert.equal(stalledRes.reason.code, "ETIMEDOUT");
    assert.equal(queuedRes.reason.code, "ETIMEDOUT");
    assert.match(stalledRes.reason.message, /SIGKILL/);
    assert.match(stalledRes.reason.message, /Antigravity/);
    assert.match(stalledRes.reason.message, /get_window_state/);
    assert.match(stalledRes.reason.message, /Privacy_ScreenCapture/);

    // Immediately issue a new request BEFORE waiting for child #1 exit -> must auto-restart child #2 cleanly
    const recovered = await bridge.request("ping", {}, 3000);
    assert.equal(spawnCount, 2);
    assert.notEqual(recovered.pid, firstPid);

    // Wait for killed child #1 to finish exiting and verify it received SIGKILL and did not disrupt child #2
    await firstChildExited;
    assert.equal(exitSignal, "SIGKILL");

    const stillHealthy = await bridge.request("ping", {}, 3000);
    assert.equal(stillHealthy.pid, recovered.pid);
    assert.equal(spawnCount, 2);
  } finally {
    bridge.close();
    for (const c of spawnedChildren) {
      try {
        if (!c.killed) c.kill("SIGKILL");
      } catch {}
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("MacBridge catches async EPIPE on child.stdin during SIGKILL without crashing the process", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ag-bridge-epipe-"));
  const mockHelper = path.join(tmpDir, "mock-epipe-helper.mjs");
  const spawnedChildren = [];

  fs.writeFileSync(
    mockHelper,
    `import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let stalled = false;
rl.on("line", (line) => {
  if (stalled) return;
  const req = JSON.parse(line);
  if (req.method === "stall_forever") {
    stalled = true;
    return;
  }
  if (req.method === "delay_ok") {
    setTimeout(() => {
      process.stdout.write(JSON.stringify({ id: req.id, ok: true, result: { pid: process.pid, delayed: true } }) + "\\n");
    }, 60);
    return;
  }
  process.stdout.write(JSON.stringify({ id: req.id, ok: true, result: { pid: process.pid } }) + "\\n");
});
`,
    "utf8",
  );

  let uncaughtErr = null;
  const onUncaught = (err) => {
    uncaughtErr = err;
  };
  process.on("uncaughtException", onUncaught);

  const bridge = new MacBridge({
    diffTracker: new AXDiffTracker(),
    hostAppDetector: () => ({
      detected: true,
      name: "Antigravity",
      displayName: "Antigravity",
      bundlePath: "/Applications/Antigravity.app",
      bundleId: "com.google.antigravity",
    }),
    spawnHelper: () => {
      const child = spawn(process.execPath, [mockHelper], { stdio: ["pipe", "pipe", "pipe"] });
      spawnedChildren.push(child);
      return { child, release: () => {} };
    },
  });

  try {
    await bridge.request("ping", {}, 3000);
    const oldChild = spawnedChildren[0];
    const oldExited = new Promise((resolve) => oldChild.once("exit", resolve));

    await assert.rejects(() => bridge.request("stall_forever", {}, 120), /ETIMEDOUT|SIGKILL/);

    // Launch an in-flight request on the freshly restarted child BEFORE emitting late EPIPE on oldChild
    const inFlightOnNewChild = bridge.request("delay_ok", {}, 3000);
    assert.equal(spawnedChildren.length, 2);

    // Simulate both an async EPIPE event emitted on the killed child's stdin and a late write
    const epipe = Object.assign(new Error("write EPIPE"), { code: "EPIPE", errno: -32 });
    oldChild.stdin.emit("error", epipe);
    await oldExited;
    try {
      oldChild.stdin.write("late-write\n", () => {});
    } catch {}

    // The in-flight request on the new child must complete cleanly without being polluted by oldChild's EPIPE
    const inFlightRes = await inFlightOnNewChild;
    assert.equal(inFlightRes.delayed, true);
    assert.notEqual(inFlightRes.pid, oldChild.pid);
    await new Promise((r) => setTimeout(r, 30));

    assert.equal(uncaughtErr, null, `Expected zero uncaughtException on stdin EPIPE, got: ${uncaughtErr}`);

    // Verify subsequent requests continue working cleanly
    const recovered = await bridge.request("ping", {}, 3000);
    assert.equal(recovered.pid, inFlightRes.pid);
  } finally {
    process.removeListener("uncaughtException", onUncaught);
    bridge.close();
    for (const c of spawnedChildren) {
      try {
        if (!c.killed) c.kill("SIGKILL");
      } catch {}
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("MacBridge handles unexpected non-timeout stdin EPIPE and writableEnded pre-check without hanging", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ag-bridge-unexpected-epipe-"));
  const mockHelper = path.join(tmpDir, "mock-unexpected-epipe.mjs");
  const spawnedChildren = [];
  let endStdinOnNextSpawn = false;

  fs.writeFileSync(
    mockHelper,
    `import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  const req = JSON.parse(line);
  if (req.method === "hold") {
    return;
  }
  process.stdout.write(JSON.stringify({ id: req.id, ok: true, result: { pid: process.pid } }) + "\\n");
});
`,
    "utf8",
  );

  let uncaughtErr = null;
  const onUncaught = (err) => {
    uncaughtErr = err;
  };
  process.on("uncaughtException", onUncaught);

  const bridge = new MacBridge({
    diffTracker: new AXDiffTracker(),
    hostAppDetector: () => ({
      detected: true,
      name: "Antigravity",
      displayName: "Antigravity",
      bundlePath: "/Applications/Antigravity.app",
      bundleId: "com.google.antigravity",
    }),
    spawnHelper: () => {
      const child = spawn(process.execPath, [mockHelper], { stdio: ["pipe", "pipe", "pipe"] });
      if (endStdinOnNextSpawn) {
        endStdinOnNextSpawn = false;
        child.stdin.end();
      }
      spawnedChildren.push(child);
      return { child, release: () => {} };
    },
  });

  try {
    // 1. Unexpected EPIPE on a live (non-terminatedProcs) helper while a request is pending
    const first = await bridge.request("ping", {}, 3000);
    const liveChild = spawnedChildren[0];
    const pendingReq = bridge.request("hold", {}, 5000);
    const unexpectedEpipe = Object.assign(new Error("write EPIPE"), { code: "EPIPE", errno: -32 });
    setTimeout(() => liveChild.stdin.emit("error", unexpectedEpipe), 15);

    await assert.rejects(
      () => pendingReq,
      (err) => err?.code === "EPIPE",
    );
    assert.equal(bridge.pending.size, 0);
    assert.equal(bridge.proc, null);

    // Next call automatically spawns a fresh helper PID
    const second = await bridge.request("ping", {}, 3000);
    assert.notEqual(second.pid, first.pid);

    // 2. If live helper's stdin is ended (writableEnded=true), ensureProcess() does not reuse it
    const secondChild = spawnedChildren[1];
    secondChild.stdin.end();
    assert.equal(secondChild.stdin.writableEnded, true);
    const third = await bridge.request("ping", {}, 3000);
    assert.notEqual(third.pid, second.pid);

    // 3. Direct writableEnded pre-check in request(): fails immediately (does not hang until 5000ms timeout)
    bridge.proc = null;
    endStdinOnNextSpawn = true;
    const t0 = Date.now();
    await assert.rejects(
      () => bridge.request("ping", {}, 5000),
      (err) => err?.code === "EPIPE",
    );
    assert.ok(Date.now() - t0 < 1000, "writableEnded pre-check must fail immediately instead of hanging to timeout");
    assert.equal(bridge.pending.size, 0);
    assert.equal(bridge.proc, null);

    // After pre-check rejection, next request spawns a healthy helper and succeeds
    const fourth = await bridge.request("ping", {}, 3000);
    assert.ok(fourth.pid > 0);
    assert.equal(uncaughtErr, null, `Expected zero uncaughtException, got: ${uncaughtErr}`);
  } finally {
    process.removeListener("uncaughtException", onUncaught);
    bridge.close();
    for (const c of spawnedChildren) {
      try {
        if (!c.killed) c.kill("SIGKILL");
      } catch {}
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("live macOS check: detectMacOSHostApp inspects real process tree without throwing", { skip: process.platform !== "darwin" }, () => {
  const host = detectMacOSHostApp();
  assert.equal(typeof host.detected, "boolean");
  assert.ok(host.displayName.length > 0);
  if (host.detected) {
    assert.ok(host.name.length > 0);
    assert.ok(host.bundlePath.endsWith(".app"));
  }
});
