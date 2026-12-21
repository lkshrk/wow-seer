import { test } from "node:test";
import { strict as assert } from "node:assert";
import { loadLinuxCapturer, x11Pixels, isWowProcess, resolveWineExecutable, sameWinePath } from "../src/capture-linux.js";
import { loadCapturer } from "../src/capture.js";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { startCapture, State } from "../src/server.js";

test("Linux capture reports a missing display", async () => {
  const display = process.env.DISPLAY;
  delete process.env.DISPLAY;
  try {
    assert.match(await loadLinuxCapturer() as string, /DISPLAY/);
  } finally {
    if (display !== undefined) process.env.DISPLAY = display;
  }
});

test("X11 BGRX pixels become RGB with padded rows", () => {
  const raw = x11Pixels(Buffer.from([3, 2, 1, 0, 0, 0, 0, 0, 6, 5, 4, 0, 0, 0, 0, 0]), 1, 2, 8, 24);
  assert.deepEqual(raw.px(0, 0), [1, 2, 3]);
  assert.deepEqual(raw.px(0, 1), [4, 5, 6]);
});

test("only the configured Forever game executable matches", () => {
  assert.equal(isWowProcess(["C:\\Games\\World of Warcraft\\_forever_\\Wow.exe"], "/games/World of Warcraft/_forever_"), true);
  assert.equal(isWowProcess(["C:\\Games\\other\\Wow.exe"], "/games/World of Warcraft/_forever_"), false);
  assert.equal(isWowProcess(["other.exe"], "/games/World of Warcraft/_forever_"), false);
});

test("resolves Wine drive paths independently of the process working directory", () => {
  assert.equal(resolveWineExecutable("C:\\Games\\_forever_\\Wow.exe", { WINEPREFIX: "/prefix" }), "/prefix/drive_c/Games/_forever_/Wow.exe");
  assert.equal(resolveWineExecutable("C:\\Games\\_forever_\\Wow.exe", { STEAM_COMPAT_DATA_PATH: "/steam/123" }), "/steam/123/pfx/drive_c/Games/_forever_/Wow.exe");
  assert.equal(resolveWineExecutable("D:\\Games\\_forever_\\Wow.exe", { WINEPREFIX: "/prefix" }), "/prefix/dosdevices/d:/Games/_forever_/Wow.exe");
  assert.equal(resolveWineExecutable("C:\\Games\\_forever_\\Wow.exe", {}), null);
});

test("Wine executable matching accepts case-insensitive path components", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "seer-case-"));
  try {
    const game = path.join(dir, "Program Files", "World of Warcraft", "_forever_");
    mkdirSync(game, { recursive: true });
    assert.equal(sameWinePath(path.join(dir, "program files", "world of warcraft", "_FOREVER_", "wow.exe"), game), true);
    assert.equal(sameWinePath(path.join(dir, "program files", "other", "_forever_", "wow.exe"), game), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("Linux capture selection reports missing DISPLAY", { skip: process.platform !== "linux" }, async () => {
  const display = process.env.DISPLAY;
  delete process.env.DISPLAY;
  try {
    assert.match(await loadCapturer() as string, /DISPLAY/);
  } finally {
    if (display !== undefined) process.env.DISPLAY = display;
  }
});

test("invalid X11 display reports connection failure", { skip: process.platform !== "linux" }, async () => {
  const display = process.env.DISPLAY;
  process.env.DISPLAY = ":59999";
  try {
    assert.match(await loadLinuxCapturer() as string, /connect/i);
  } finally {
    if (display === undefined) delete process.env.DISPLAY;
    else process.env.DISPLAY = display;
  }
});

test("captures a Forever window and notices it closing", { skip: process.platform !== "linux" || !process.env.SEER_X11_TEST }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "seer-x11-"));
  const game = path.join(dir, "_forever_");
  mkdirSync(path.join(game, "Interface"), { recursive: true });
  const executable = path.join(game, "Wow.exe");
  const build = spawnSync("cc", [path.resolve("../../test/x11-window.c"), "-o", executable, "-lxcb"], { encoding: "utf8" });
  assert.equal(build.status, 0, build.stderr);
  const child = spawn(executable, ["reparent"], { cwd: game, stdio: ["ignore", "pipe", "pipe"] });
  const old = process.env.WOW_DIR;
  process.env.WOW_DIR = game;
  try {
    await once(child.stdout, "data");
    const cap = await loadLinuxCapturer();
    assert.notEqual(typeof cap, "string", String(cap));
    if (typeof cap === "string") return;
    const frame = await cap.grab();
    assert.ok(frame);
    assert.deepEqual(frame.px(0, 0), [255, 0, 0]);
    child.kill();
    await once(child, "exit");
    assert.equal(await cap.grab(), null);
  } finally {
    child.kill();
    if (old === undefined) delete process.env.WOW_DIR;
    else process.env.WOW_DIR = old;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("captures a Wine-style Windows executable path from another working directory", { skip: process.platform !== "linux" || !process.env.SEER_X11_TEST }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "seer-wine-"));
  const game = path.join(dir, "drive_c", "Program Files", "World of Warcraft", "_forever_");
  mkdirSync(path.join(game, "Interface"), { recursive: true });
  const executable = path.join(game, "Wow.exe");
  const build = spawnSync("cc", [path.resolve("../../test/x11-window.c"), "-o", executable, "-lxcb"], { encoding: "utf8" });
  assert.equal(build.status, 0, build.stderr);
  const child = spawn(executable, [], { argv0: "C:\\program files\\world of warcraft\\_forever_\\wow.exe", cwd: dir, env: { ...process.env, WINEPREFIX: dir }, stdio: ["ignore", "pipe", "pipe"] });
  const old = process.env.WOW_DIR;
  process.env.WOW_DIR = game;
  try {
    await once(child.stdout, "data");
    const cap = await loadLinuxCapturer();
    assert.notEqual(typeof cap, "string", String(cap));
    if (typeof cap === "string") return;
    assert.deepEqual((await cap.grab())?.px(0, 0), [255, 0, 0]);
    cap.close?.();
  } finally {
    child.kill();
    if (old === undefined) delete process.env.WOW_DIR; else process.env.WOW_DIR = old;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("replaces an unmapped game window", { skip: process.platform !== "linux" || !process.env.SEER_X11_TEST }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "seer-replace-"));
  const game = path.join(dir, "_forever_");
  mkdirSync(path.join(game, "Interface"), { recursive: true });
  const executable = path.join(game, "Wow.exe");
  const build = spawnSync("cc", [path.resolve("../../test/x11-window.c"), "-o", executable, "-lxcb"], { encoding: "utf8" });
  assert.equal(build.status, 0, build.stderr);
  const first = spawn(executable, ["unmap"], { cwd: game, stdio: ["pipe", "pipe", "pipe"] });
  let second: ReturnType<typeof spawn> | undefined;
  const old = process.env.WOW_DIR;
  process.env.WOW_DIR = game;
  try {
    await once(first.stdout, "data");
    const cap = await loadLinuxCapturer();
    assert.notEqual(typeof cap, "string", String(cap));
    if (typeof cap === "string") return;
    assert.ok(await cap.grab());
    const unmapped = once(first.stdout, "data");
    first.stdin.write("\n");
    await unmapped;
    second = spawn(executable, [], { cwd: game, stdio: ["ignore", "pipe", "pipe"] });
    await once(second.stdout!, "data");
    assert.equal(await cap.grab(), null);
    const replacement = await cap.grab();
    assert.ok(replacement);
    cap.close?.();
  } finally {
    first.kill();
    second?.kill();
    if (old === undefined) delete process.env.WOW_DIR; else process.env.WOW_DIR = old;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("screenshot misses switch capture off", async () => {
  const state = new State();
  const stop = startCapture(state, async () => ({ grab: async () => null }));
  try {
    await new Promise((resolve) => setImmediate(resolve));
    for (let i = 0; i < 3; i++) state.emit("received", { capture: true, fallback: true }, "screenshot");
    assert.match(state.meta.capture ?? "", /fell back to screenshots/);
    assert.ok(state.pending.some((request) => request.kind === "capture" && request.on === false));
  } finally { stop(); }
});

test("capture shutdown closes its backend", async () => {
  let closed = false;
  const stop = startCapture(new State(), async () => ({ grab: async () => null, close: () => { closed = true; } }));
  await new Promise((resolve) => setImmediate(resolve));
  stop();
  assert.equal(closed, true);
});

test("unsupported X11 pixel depth is rejected", () => {
  assert.throws(() => x11Pixels(Buffer.alloc(4), 1, 1, 4, 30), /unsupported/i);
});
