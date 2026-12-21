# Linux Support Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Support WoW: Forever under Wine/Proton on Linux with direct X11/XWayland capture and screenshot fallback.

**Architecture:** Add an independently written Linux-only X11 capture backend implementing the existing `Capturer` interface. Keep the existing capture and screenshot flow for other platforms and fallback; improve Linux installation discovery only where tests establish a need.

**Tech Stack:** TypeScript, Node.js 20+, X11/XWayland, XCB, optional native FFI, Node test runner.

**Spec:** `docs/superpowers/specs/2026-12-08-linux-support-design.md`

## Global Constraints

- Retain the MIT license; do not copy or adapt GPL-licensed TwinMap code.
- Preserve Windows and macOS behavior and `WOW_DIR` overrides.
- Native Wayland game capture and HDR are not promised.
- Do not require direct capture for screenshot fallback.
- Do not commit unless the user asks.

## Review Focus

- Missing DISPLAY or XCB/FFI: fallback remains available and an actionable reason is reported.
- Window disappears or changes while reading: capture fails safely and later discovery retries.
- Pixel formats and row stride differ: reject unsupported formats rather than decode incorrect data.
- Multiple unrelated windows or game installations: do not capture an unrelated window or silently choose the wrong installation.
- Game window is minimized or off-screen: do not report a successful Seer frame; fallback remains available.

## File Structure

- Create `src/capture-linux.ts`: X11 connection, window discovery, safe cropped pixel capture.
- Modify `src/capture.ts`: select Linux backend and retain existing non-Linux behavior.
- Modify `src/game.ts` if Linux discovery tests identify gaps.
- Create `test/capture-linux.test.ts` and extend `test/game.test.ts`: behavior and failure coverage.
- Modify `package.json`, `package-lock.json`: optional native binding if required.
- Modify `.github/workflows/ci.yml`: Linux virtual-display integration coverage.
- Modify `README.md`: installation, support boundaries and troubleshooting.

### Task 1: Linux capture and fallback

**Files:** `src/capture-linux.ts`, `src/capture.ts`, `test/capture-linux.test.ts`, `package.json`, `package-lock.json`, `.github/workflows/ci.yml`

**Interfaces:** Consumes `Capturer` and `Raw`; produces `loadLinuxCapturer(): Promise<Capturer | string>` and preserves `loadCapturer(): Promise<Capturer | string>`.

- [ ] Write failing tests for unavailable DISPLAY/dependency, exact game window selection, no matching window, window disappearance and retry, minimized windows, invalid geometry, supported pixel channel conversion and stride, and unsupported pixel formats. Exercise existing screenshot fallback when capture misses.
- [ ] Run `npm test` and verify the new tests fail for the intended missing functionality.
- [ ] Independently implement XCB capture using an optional Node FFI dependency, validating X11 responses and pixel layout before constructing `Raw`. Discover only the Forever game window and crop at most 1200 by 160 pixels from its top left. Ensure failures return a useful reason or `null` and retry discovery.
- [ ] Route Linux through the new backend without changing other platforms; preserve `WOW_SEER_CAPTURE=0` and the existing server fallback protocol.
- [ ] Add an Xvfb-backed Linux integration test exercising discovery, pixel capture, and window disappearance. Make the test report an explicit skip if its system prerequisites are absent; install those prerequisites in Linux CI.
- [ ] Run `npm test` and the Linux virtual-display integration test; verify they pass. Check that the packaged npm artifact contains the new compiled code and that optional dependency installation failure leaves fallback usable.

### Task 2: Linux discovery and documentation

**Files:** `src/game.ts`, `test/game.test.ts`, `README.md`

**Interfaces:** Preserve `wowDir(): string` and `gameRunning(): boolean`.

- [ ] Write failing tests for Wine/Proton process detection, custom `WOW_DIR`, missing and ambiguous installation paths, and common launcher layouts where current discovery is insufficient. Verify process matching does not mistake unrelated processes for WoW.
- [ ] Run `npm test` and confirm any added regression tests fail for the intended reason.
- [ ] Implement only discovery changes justified by those tests; report ambiguity rather than silently selecting the wrong installation, and keep `WOW_DIR` authoritative.
- [ ] Document supported X11/XWayland conditions, package/system dependencies, PNG fallback, `WOW_DIR`, and native Wayland/HDR limitations.
- [ ] Run `npm test`, `npm run build`, and the Linux integration test; inspect `npm pack --dry-run` output. Report any real-game verification that cannot be performed without screen access or an available WoW session.
