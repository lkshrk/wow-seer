# Linux Support Design

## Intent

Make Seer usable on the current Linux desktop and broadly on Linux with WoW: Forever running under Wine or Proton, in a form suitable for an upstream contribution.

## Approach

Independently implement direct X11/XWayland capture, keeping the in-game PNG screenshot channel as fallback. A screenshot-only solution is more portable but lacks direct capture responsiveness; a native Wayland portal backend adds compositor and permission complexity outside this scope. TwinMap demonstrates the general X11 approach but is GPL-3.0; do not copy or adapt its implementation. Keep Seer's MIT license.

## Design

Discover the WoW window and capture its top-left pixel strip through X11/XWayland. Missing native dependencies, unavailable displays, unreadable windows and capture errors must not prevent screenshot fallback. Preserve Windows and macOS behavior. Review Linux game directory and process detection for Wine/Proton and retain `WOW_DIR` for custom locations. Add Linux-focused automated tests and CI coverage, and document dependencies, supported configurations and fallback. Test on the current setup where feasible without taking over the screen. Native Wayland game capture and HDR are not promised.
