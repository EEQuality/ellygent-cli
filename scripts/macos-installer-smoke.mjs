#!/usr/bin/env node
// Non-publishing smoke run of the reviewed Unix wrapper and real managed generations.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { RELEASE } from "./install-runtime.mjs";

const previous = Object.freeze({
  commit: "aec6aa5db01dc38004390787e6f323cd9b231392",
  lockSha256: "5c5e6b64fc4b5b7f530543ccd03e0472e34a76e70ceed310e7e3879958a9dc28",
  version: "0.1.5"
});
const previousBootstrap = Object.freeze({
  head: "390f4a3a589e221f367a543307a6d8bd428d4401",
  hashes: {
    "install.sh": "39140e3cefd93e33987d3f9babe855bf7e2ee2e902ab1083baf8f8cfb1eefb15",
    "install-runtime.mjs": "e13465b9408b7a07028bf1145b54d2fba8e989dcb44dfbbc9c380ac244dd2aea"
  }
});
const pinnedNode = "20.20.2";
const read = file => JSON.parse(readFileSync(file, "utf8"));
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const hash = file => sha(readFileSync(file));
const repo = fileURLToPath(new URL("../", import.meta.url));
const wrapper = join(repo, "scripts/install.sh");
const runtime = join(repo, "scripts/install-runtime.mjs");

function selected(env) {
  const { MACOS_CANDIDATE_SHA: commit, MACOS_CANDIDATE_LOCK_SHA256: lockSha256, MACOS_CANDIDATE_VERSION: version } = env;
  assert.match(commit ?? "", /^(?!0{40}$)[a-f0-9]{40}$/, "Supply the reviewed full candidate source commit");
  assert.match(lockSha256 ?? "", /^(?!0{64}$)[a-f0-9]{64}$/, "Supply the independently reviewed candidate lockfile SHA256");
  assert.match(version ?? "", /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/, "Supply the reviewed candidate package version");
  assert.notEqual(commit, previous.commit, "Candidate must differ from the installed previous release source");
  return { commit, lockSha256, version };
}

function nativeArch() {
  assert.equal(process.platform, "darwin", "This smoke check requires native macOS, not Linux or emulation");
  assert.equal(process.versions.node, pinnedNode, `Use exact Node ${pinnedNode}`);
  assert.ok(["arm64", "x64"].includes(process.arch), "Unsupported Node architecture");
  const architecture = execFileSync("/usr/bin/uname", ["-m"], { encoding: "utf8" }).trim();
  assert.equal(architecture, process.arch === "arm64" ? "arm64" : "x86_64");
  const translated = spawnSync("/usr/sbin/sysctl", ["-in", "sysctl.proc_translated"], { encoding: "utf8" });
  assert.notEqual(translated.stdout?.trim(), "1", "Rosetta-translated execution is not native");
  if (process.env.MACOS_EXPECT_ARCH) assert.equal(process.arch, process.env.MACOS_EXPECT_ARCH);
  return { platform: process.platform, arch: process.arch, architecture,
    version: execFileSync("/usr/bin/sw_vers", ["-productVersion"], { encoding: "utf8" }).trim(),
    build: execFileSync("/usr/bin/sw_vers", ["-buildVersion"], { encoding: "utf8" }).trim() };
}

function checkoutIdentity() {
  const paths = ["scripts/install.sh", "scripts/install-runtime.mjs"];
  const run = args => execFileSync("/usr/bin/git", args, { cwd: repo, encoding: "utf8" }).trim();
  const head = run(["rev-parse", "HEAD"]);
  if (process.env.MACOS_SMOKE_EXPECT_CHECKOUT) assert.equal(head, process.env.MACOS_SMOKE_EXPECT_CHECKOUT);
  assert.equal(run(["status", "--porcelain", "--", ...paths]), "", "Wrapper/runtime must match the reviewed checkout");
  const hashes = Object.fromEntries(paths.map(path => [path, hash(join(repo, path))]));
  for (const path of paths) {
    const fromGit = execFileSync("/usr/bin/git", ["show", `HEAD:${path}`], { cwd: repo });
    assert.equal(sha(fromGit), hashes[path], "Wrapper/runtime bytes do not match reviewed Git");
  }
  return { head, hashes };
}

function writePreviousBootstrap(directory) {
  mkdirSync(directory, { mode: 0o700 });
  for (const [name, expectedHash] of Object.entries(previousBootstrap.hashes)) {
    const bytes = execFileSync("/usr/bin/git", ["show", `${previousBootstrap.head}:scripts/${name}`], { cwd: repo });
    assert.equal(sha(bytes), expectedHash, "Previous reviewed wrapper/runtime bytes do not match");
    writeFileSync(join(directory, name), bytes, { mode: 0o600, flag: "wx" });
  }
}

function matches(a, b) { return a.commit === b.commit && a.lockSha256 === b.lockSha256 && a.version === b.version; }
function selection(identity, useWrapperDefault) {
  return useWrapperDefault ? {} : {
    VERSION: "main", ELLYGENT_DEV_CHECKOUT: "1", ELLYGENT_EXPECTED_COMMIT: identity.commit,
    ELLYGENT_EXPECTED_LOCK_SHA256: identity.lockSha256, ELLYGENT_EXPECTED_VERSION: identity.version
  };
}

function smoke() {
  const host = nativeArch();
  const candidate = selected(process.env);
  const bootstrap = checkoutIdentity();
  const usingReleasePins = matches(candidate, RELEASE);
  if (process.env.MACOS_REQUIRE_RELEASE_PINS === "1") {
    assert.ok(usingReleasePins, "For release evidence, the reviewed wrapper/runtime must pin the exact candidate");
  }

  const scratch = realpathSync(mkdtempSync(join(tmpdir(), "ellygent-macos-smoke-")));
  try {
    // Exercise native rename and path quoting without touching the operator's home.
    const installRoot = join(scratch, "managed CLI's root");
    const home = join(scratch, "home");
    const temp = join(scratch, "tmp");
    const xdg = join(scratch, "config");
    for (const folder of [home, temp, xdg]) mkdirSync(folder, { mode: 0o700 });
    mkdirSync(join(xdg, "ellygent"), { mode: 0o700 });
    const config = join(xdg, "ellygent", "config.json");
    const oldWrapperDirectory = join(scratch, "previous installer");
    writePreviousBootstrap(oldWrapperDirectory);
    const configContents = '{"defaultProject":"smoke-only-placeholder"}\n';
    writeFileSync(config, configContents, { mode: 0o600 });
    const env = {
      HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: xdg, TMPDIR: temp, LC_ALL: "C",
      PATH: [dirname(process.execPath), "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(":"),
      ELLYGENT_INSTALL_ROOT: installRoot, ELLYGENT_INSTALLER_RUNTIME: runtime
    };
    const statePath = join(installRoot, "current.json");
    const invoke = (args, extra = {}) => spawnSync("/bin/sh", [wrapper, ...args], {
      cwd: scratch, env: { ...env, ...extra }, encoding: "utf8", timeout: 240_000, maxBuffer: 2 * 1024 * 1024
    });
    const verify = (result, expected, identity) => {
      assert.ifError(result.error);
      assert.equal(result.status, expected, result.stderr);
      if (expected !== 0) assert.match(result.stderr, /installation refused or failed/);
      else assert.ok(result.stdout.includes(`Verified CLI ${identity.version} at source ${identity.commit}
`),
        "The expected installer receipt was not printed");
    };
    const aliases = (version, prefix = installRoot) => {
      for (const command of ["ellygent", "ellygent-cli"]) {
        const executable = join(prefix, "bin", command);
        const versionOutput = execFileSync(executable, ["--version"], { cwd: scratch, env, encoding: "utf8", timeout: 12_000 });
        assert.equal(versionOutput.trim(), version);
        const help = execFileSync(executable, ["--help"], { cwd: scratch, env, encoding: "utf8", timeout: 12_000 });
        assert.match(help, /Usage: ellygent/);
        const configOutput = execFileSync(executable, ["config", "get", "default-project", "--json"],
          { cwd: scratch, env, encoding: "utf8", timeout: 12_000 });
        assert.equal(JSON.parse(configOutput).value, "smoke-only-placeholder");
      }
    };
    const savedGeneration = (path, identity, development) => {
      const receipt = read(join(path, "install-receipt.json"));
      assert.equal(receipt.schema, 1);
      assert.ok(matches(receipt, identity), "Managed receipt identity must match input commit/version/lock");
      assert.equal(receipt.development, development);
      assert.equal(hash(join(path, "package-lock.json")), identity.lockSha256);
      assert.equal(hash(join(path, "dist/index.js")), receipt.hashes["dist/index.js"]);
      return receipt.hashes["dist/index.js"];
    };

    // The v0.1.5 POSIX wrapper did not execute the runtime when BSD mktemp
    // supplied a symlinked /var path. Seed only the historical generation
    // through the same hash-verified runtime at a canonical path.
    const oldRuntime = join(oldWrapperDirectory, "install-runtime.mjs");
    verify(spawnSync(process.execPath, [oldRuntime], {
      cwd: scratch, env, encoding: "utf8", timeout: 240_000, maxBuffer: 2 * 1024 * 1024
    }), 0, previous);
    const base = read(statePath);
    assert.equal(base.previous, null);
    const baseExecutable = savedGeneration(base.current, previous, false);
    aliases(previous.version);

    const original = readFileSync(statePath);
    const corruptedPin = (candidate.lockSha256[0] === "0" ? "1" : "0") + candidate.lockSha256.slice(1);
    verify(invoke([], selection({ ...candidate, lockSha256: corruptedPin }, false)), 1);
    assert.deepEqual(readFileSync(statePath), original);
    assert.equal(hash(join(base.current, "dist/index.js")), baseExecutable);
    aliases(previous.version);

    verify(invoke([], selection(candidate, usingReleasePins)), 0, candidate);
    const upgraded = read(statePath);
    assert.equal(upgraded.previous, base.current);
    assert.notEqual(upgraded.current, base.current);
    const upgradedExecutable = savedGeneration(upgraded.current, candidate, !usingReleasePins);
    aliases(candidate.version);

    const previousBinary = join(upgraded.previous, "dist/index.js");
    const originalBytes = readFileSync(previousBinary);
    const upgradedState = readFileSync(statePath);
    writeFileSync(previousBinary, Buffer.concat([originalBytes, Buffer.from("\n// smoke test bad previous bytes\n")]));
    try {
      verify(invoke(["rollback"]), 1);
      assert.deepEqual(readFileSync(statePath), upgradedState);
      assert.equal(hash(join(upgraded.current, "dist/index.js")), upgradedExecutable);
      aliases(candidate.version);
    } finally { writeFileSync(previousBinary, originalBytes); }

    verify(invoke(["rollback"]), 0, previous);
    const restored = read(statePath);
    assert.equal(restored.current, base.current);
    assert.equal(restored.previous, upgraded.current);
    assert.equal(savedGeneration(restored.current, previous, false), baseExecutable);
    aliases(previous.version);
    const cleanRoot = join(scratch, "fresh managed CLI");
    verify(invoke([], { ...selection(candidate, usingReleasePins), ELLYGENT_INSTALL_ROOT: cleanRoot }), 0, candidate);
    const clean = read(join(cleanRoot, "current.json"));
    assert.equal(clean.previous, null);
    assert.equal(savedGeneration(clean.current, candidate, !usingReleasePins), upgradedExecutable);
    aliases(candidate.version, cleanRoot);
    assert.equal(readFileSync(config, "utf8"), configContents, "Installer changed the isolated CLI config");

    console.log(JSON.stringify({
      schema: 1, result: "passed", host, node: process.versions.node, bootstrap,
      previous, previousBootstrap, previousSeedMode: "verified-runtime-direct-canonical-path", candidate, candidateInstallMode: usingReleasePins ? "wrapper-release-pins" : "explicit-candidate-pins",
      checks: ["clean-candidate-install", "installed-both-aliases", "bad-lock-preserved-active", "exact-upgrade", "tampered-rollback-preserved-active", "verified-rollback", "isolated-config-unchanged"],
      executableSha256: { previous: baseExecutable, candidate: upgradedExecutable }
    }, null, 2));
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}

try { smoke(); }
catch (error) {
  console.error(`macOS installer smoke check did not pass: ${error.message}`);
  process.exitCode = 1;
}
