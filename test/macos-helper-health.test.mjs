import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  detectRosettaTranslation,
  formatHelperError,
  formatHelperHealthLines,
  inspectHelperBinary,
  nodeArchToMachO,
  repairHelperBinary,
} from "../src/macos-helper-health.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");
const HELPER_BIN = path.join(PROJECT_ROOT, "bin", "mac-cua-helper");

test("nodeArchToMachO maps Node architecture strings to Mach-O slice names", () => {
  assert.equal(nodeArchToMachO("arm64"), "arm64");
  assert.equal(nodeArchToMachO("x64"), "x86_64");
  assert.equal(nodeArchToMachO("ppc64"), "ppc64");
});

test("detectRosettaTranslation detects native arm64, Rosetta 2 translation, and non-darwin platforms", () => {
  const nativeArm = detectRosettaTranslation({
    platform: "darwin",
    arch: "arm64",
    run: (cmd, args) => {
      assert.equal(cmd, "sysctl");
      assert.deepEqual(args, ["-in", "sysctl.proc_translated"]);
      return { status: 0, stdout: "0\n", stderr: "" };
    },
  });
  assert.equal(nativeArm.translated, false);
  assert.equal(nativeArm.expectedMachOArch, "arm64");
  assert.equal(nativeArm.warning, null);

  const rosetta = detectRosettaTranslation({
    platform: "darwin",
    arch: "x64",
    run: () => ({ status: 0, stdout: "1\n", stderr: "" }),
  });
  assert.equal(rosetta.translated, true);
  assert.equal(rosetta.machOArch, "x86_64");
  assert.equal(rosetta.expectedMachOArch, "arm64");
  assert.match(rosetta.warning, /Rosetta 2/);
  assert.match(rosetta.warning, /arm64/);

  let called = false;
  const linux = detectRosettaTranslation({
    platform: "linux",
    arch: "x64",
    run: () => {
      called = true;
      return { status: 0, stdout: "1\n" };
    },
  });
  assert.equal(called, false);
  assert.equal(linux.translated, false);
  assert.equal(linux.warning, null);
});

test("inspectHelperBinary is strictly read-only and detects arch slice, exec bit, quarantine, and codesign issues", () => {
  const calls = [];
  const fakeFs = {
    constants: { X_OK: 1 },
    existsSync: () => true,
    statSync: () => ({ mode: 0o100644 }),
    accessSync: () => {
      throw new Error("EACCES");
    },
    chmodSync: () => {
      throw new Error("inspectHelperBinary must never call chmodSync");
    },
  };

  const report = inspectHelperBinary("/tmp/fake-helper", {
    platform: "darwin",
    arch: "arm64",
    fsMod: fakeFs,
    run: (cmd, args) => {
      calls.push([cmd, ...args]);
      if (cmd === "sysctl") return { status: 0, stdout: "0\n", stderr: "" };
      if (cmd === "lipo") return { status: 0, stdout: "x86_64\n", stderr: "" };
      if (cmd === "xattr") return { status: 0, stdout: "0081;00000000;Safari;\n", stderr: "" };
      if (cmd === "codesign") return { status: 1, stdout: "", stderr: "code object is not signed at all" };
      throw new Error(`Unexpected command: ${cmd}`);
    },
  });

  assert.equal(report.exists, true);
  assert.equal(report.executable, false);
  assert.deepEqual(report.archs, ["x86_64"]);
  assert.equal(report.hasExpectedArch, false);
  assert.equal(report.hasArm64, false);
  assert.equal(report.quarantined, true);
  assert.equal(report.signatureValid, false);
  assert.equal(report.needsRepair, true);
  assert.equal(report.ok, false);

  const codes = report.issues.map((i) => i.code);
  assert.deepEqual(codes, ["NOT_EXECUTABLE", "MISSING_ARCH_SLICE", "QUARANTINED", "INVALID_SIGNATURE"]);

  // Ensure no mutating commands were invoked
  assert.equal(calls.some((c) => c[0] === "spctl"), false);
  assert.equal(calls.some((c) => c[0] === "xattr" && c[1] === "-dr"), false);
  assert.equal(calls.some((c) => c[0] === "codesign" && c[1] === "--force"), false);

  const lines = formatHelperHealthLines(report, { readOnly: true });
  const text = lines.join("\n");
  assert.match(text, /missing arm64/);
  assert.match(text, /com\.apple\.quarantine present/);
  assert.match(text, /--check --fix/);
});

test("repairHelperBinary performs zero mutations when binary is healthy, and targeted fixes when degraded", () => {
  // 1. Healthy binary -> zero mutations (never touches git-tracked binary unnecessarily)
  const healthyMutCalls = [];
  const healthyFs = {
    constants: { X_OK: 1 },
    existsSync: () => true,
    statSync: () => ({ mode: 0o100755 }),
    accessSync: () => {},
    chmodSync: () => {
      healthyMutCalls.push("chmod");
    },
  };
  const healthyRes = repairHelperBinary("/tmp/healthy-helper", {
    platform: "darwin",
    arch: "arm64",
    fsMod: healthyFs,
    run: (cmd, args) => {
      if (cmd === "sysctl") return { status: 0, stdout: "0\n", stderr: "" };
      if (cmd === "lipo") return { status: 0, stdout: "x86_64 arm64\n", stderr: "" };
      if (cmd === "xattr" && args[0] === "-p") return { status: 1, stdout: "", stderr: "No such xattr" };
      if (cmd === "codesign" && args[0] === "--verify") return { status: 0, stdout: "", stderr: "" };
      healthyMutCalls.push([cmd, ...args].join(" "));
      return { status: 0, stdout: "", stderr: "" };
    },
  });
  assert.equal(healthyRes.repaired, false);
  assert.deepEqual(healthyRes.actions, []);
  assert.deepEqual(healthyMutCalls, []);
  assert.equal(healthyRes.after.ok, true);

  // 2. Degraded binary -> runs chmod 0755, targeted xattr -dr, and ad-hoc codesign only
  let mode = 0o100644;
  let quarantined = true;
  let signed = false;
  const repairCalls = [];
  const degradedFs = {
    constants: { X_OK: 1 },
    existsSync: () => true,
    statSync: () => ({ mode }),
    accessSync: () => {
      if ((mode & 0o111) === 0) throw new Error("EACCES");
    },
    chmodSync: (_p, nextMode) => {
      repairCalls.push(`chmod:${nextMode.toString(8)}`);
      mode = 0o100000 | nextMode;
    },
  };
  const degradedRes = repairHelperBinary("/tmp/degraded-helper", {
    platform: "darwin",
    arch: "arm64",
    fsMod: degradedFs,
    run: (cmd, args) => {
      if (cmd === "sysctl") return { status: 0, stdout: "0\n", stderr: "" };
      if (cmd === "lipo") return { status: 0, stdout: "x86_64 arm64\n", stderr: "" };
      if (cmd === "xattr" && args[0] === "-p") {
        return quarantined ? { status: 0, stdout: "0081;\n", stderr: "" } : { status: 1, stdout: "", stderr: "" };
      }
      if (cmd === "xattr" && args[0] === "-dr") {
        repairCalls.push(`xattr:${args.join(" ")}`);
        quarantined = false;
        return { status: 0, stdout: "", stderr: "" };
      }
      if (cmd === "codesign" && args[0] === "--verify") {
        return signed ? { status: 0, stdout: "", stderr: "" } : { status: 1, stdout: "", stderr: "invalid signature" };
      }
      if (cmd === "codesign" && args[0] === "--force") {
        repairCalls.push(`codesign:${args.join(" ")}`);
        signed = true;
        return { status: 0, stdout: "", stderr: "" };
      }
      throw new Error(`Unexpected command: ${cmd} ${args.join(" ")}`);
    },
  });
  assert.equal(degradedRes.repaired, true);
  assert.deepEqual(degradedRes.errors, []);
  assert.equal(degradedRes.after.ok, true);
  assert.deepEqual(repairCalls, [
    "chmod:755",
    "xattr:-dr com.apple.quarantine /tmp/degraded-helper",
    "codesign:--force --sign - /tmp/degraded-helper",
  ]);
});

test("formatHelperError translates EACCES, SIGKILL (killed: 9), and ENOEXEC / -86 into clear guidance", () => {
  const eaccesErr = Object.assign(new Error("spawn /bin/mac-cua-helper EACCES"), { code: "EACCES", errno: -13 });
  const mappedEacces = formatHelperError(eaccesErr, { helperPath: "/repo/bin/mac-cua-helper" });
  assert.match(mappedEacces.message, /EACCES/);
  assert.match(mappedEacces.message, /chmod 0755/);
  assert.match(mappedEacces.message, /com\.apple\.quarantine/);
  assert.match(mappedEacces.message, /--check --fix/);

  const mappedSigkill = formatHelperError(null, {
    helperPath: "/repo/bin/mac-cua-helper",
    signal: "SIGKILL",
  });
  assert.match(mappedSigkill.message, /SIGKILL \/ killed: 9/);
  assert.match(mappedSigkill.message, /codesign --force --sign -/);
  assert.match(mappedSigkill.message, /--check --fix/);

  const mappedKilled9 = formatHelperError(137, { helperPath: "/repo/bin/mac-cua-helper" });
  assert.match(mappedKilled9.message, /SIGKILL \/ killed: 9/);

  const enoexecErr = Object.assign(new Error("spawn Unknown system error -86"), { code: "ENOEXEC", errno: -86 });
  const mappedEnoexec = formatHelperError(enoexecErr, {
    helperPath: "/repo/bin/mac-cua-helper",
    arch: "arm64",
  });
  assert.match(mappedEnoexec.message, /ENOEXEC \/ -86/);
  assert.match(mappedEnoexec.message, /arm64/);
  assert.match(mappedEnoexec.message, /lipo -archs/);
  assert.match(mappedEnoexec.message, /npm run build:native/);

  const generic = formatHelperError(42, { stderr: "custom failure" });
  assert.match(generic.message, /code=42/);
  assert.match(generic.message, /custom failure/);
});

test("live macOS check: bundled helper passes read-only health check and temp copy self-heals quarantine + unsigned state", { skip: process.platform !== "darwin" }, () => {
  const live = inspectHelperBinary(HELPER_BIN);
  assert.equal(live.exists, true);
  assert.equal(live.executable, true);
  assert.equal(live.hasExpectedArch, true);
  assert.equal(live.hasArm64, true);
  assert.equal(live.quarantined, false);
  assert.equal(live.signatureValid, true);
  assert.equal(live.needsRepair, false);
  assert.equal(live.ok, true);

  // Verify real macOS xattr + codesign + chmod self-healing against a temporary copy (never touches git binary)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ag-helper-health-"));
  const tmpBin = path.join(tmpDir, "mac-cua-helper");
  try {
    fs.copyFileSync(HELPER_BIN, tmpBin);
    fs.chmodSync(tmpBin, 0o644);
    spawnSync("xattr", ["-w", "com.apple.quarantine", "0081;00000000;Safari;", tmpBin], { timeout: 3000 });
    spawnSync("codesign", ["--remove-signature", tmpBin], { timeout: 5000 });

    const before = inspectHelperBinary(tmpBin);
    assert.equal(before.executable, false);
    assert.equal(before.quarantined, true);
    assert.equal(before.signatureValid, false);
    assert.equal(before.needsRepair, true);

    const repaired = repairHelperBinary(tmpBin);
    assert.equal(repaired.repaired, true);
    assert.deepEqual(repaired.errors, []);
    assert.equal(repaired.after.executable, true);
    assert.equal(repaired.after.quarantined, false);
    assert.equal(repaired.after.signatureValid, true);
    assert.equal(repaired.after.ok, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
