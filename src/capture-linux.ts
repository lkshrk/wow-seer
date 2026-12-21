import { Raw } from "./frame.js";
import type { Capturer } from "./capture.js";
import { readFileSync, readlinkSync, realpathSync, readdirSync } from "node:fs";
import { endianness } from "node:os";
import path from "node:path";
import { wowDir } from "./game.js";

export function x11Pixels(data: Buffer, width: number, height: number, stride: number, depth: number): Raw {
  if (depth !== 24 || width <= 0 || height <= 0 || stride < width * 4 || data.length < stride * height) {
    throw new Error("unsupported X11 pixel format");
  }
  const rgb = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const src = y * stride + x * 4, dst = (y * width + x) * 3;
      rgb[dst] = data[src + 2];
      rgb[dst + 1] = data[src + 1];
      rgb[dst + 2] = data[src];
    }
  }
  return new Raw(rgb, width, height, 3);
}

export function isWowProcess(args: string[], gameDir: string): boolean {
  const expected = gameDir.replace(/\\/g, "/").toLowerCase().split("/").filter(Boolean).slice(-1)[0];
  return args.some((arg) => {
    const normalized = arg.replace(/\\/g, "/").toLowerCase();
    return normalized.endsWith(`/${expected}/wow.exe`);
  });
}

export function resolveWineExecutable(executable: string, env: Record<string, string | undefined>): string | null {
  const match = /^([a-z]):[\\/](.*)$/i.exec(executable);
  if (!match) return null;
  const prefix = env.WINEPREFIX || (env.STEAM_COMPAT_DATA_PATH ? path.join(env.STEAM_COMPAT_DATA_PATH, "pfx") : env.HOME ? path.join(env.HOME, ".wine") : undefined);
  if (!prefix || !path.isAbsolute(prefix)) return null;
  const drive = match[1].toLowerCase();
  return path.join(prefix, drive === "c" ? "drive_c" : `dosdevices/${drive}:`, match[2].replace(/\\/g, "/"));
}

export function sameWinePath(executable: string, gameDir: string): boolean {
  try {
    const dir = path.dirname(executable);
    const parts = path.resolve(dir).split(path.sep).filter(Boolean);
    let current = path.parse(dir).root;
    for (const part of parts) {
      const entries = readdirSync(current);
      const exact = entries.find((entry) => entry === part);
      const candidates = entries.filter((entry) => entry.toLowerCase() === part.toLowerCase());
      const name = exact ?? (candidates.length === 1 ? candidates[0] : undefined);
      if (!name) return false;
      current = path.join(current, name);
    }
    return path.basename(executable).toLowerCase() === "wow.exe" && realpathSync(current) === realpathSync(gameDir);
  } catch { return false; }
}

export async function loadLinuxCapturer(): Promise<Capturer | string> {
  if (!process.env.DISPLAY) return "DISPLAY is not set; X11 or XWayland is required";
  if (endianness() !== "LE") return "X11 capture requires a little-endian host";
  try {
    const { default: koffi } = await import("koffi");
    const x = koffi.load("libxcb.so.1"), libc = koffi.load("libc.so.6");
    const fn = (s: string) => x.func(s);
    const connect = fn("void *xcb_connect(const char *, _Out_ int *)");
    const disconnect = fn("void xcb_disconnect(void *)");
    const hasError = fn("int xcb_connection_has_error(void *)");
    const setup = fn("void *xcb_get_setup(void *)");
    const intern = fn("uint32_t xcb_intern_atom(void *, uint8_t, uint16_t, const char *)");
    const internReply = fn("void *xcb_intern_atom_reply(void *, uint32_t, void *)");
    const property = fn("uint32_t xcb_get_property(void *, uint8_t, uint32_t, uint32_t, uint32_t, uint32_t, uint32_t)");
    const propertyReply = fn("void *xcb_get_property_reply(void *, uint32_t, void *)");
    const tree = fn("uint32_t xcb_query_tree(void *, uint32_t)");
    const treeReply = fn("void *xcb_query_tree_reply(void *, uint32_t, void *)");
    const geometry = fn("uint32_t xcb_get_geometry(void *, uint32_t)");
    const geometryReply = fn("void *xcb_get_geometry_reply(void *, uint32_t, void *)");
    const attributes = fn("uint32_t xcb_get_window_attributes(void *, uint32_t)");
    const attributesReply = fn("void *xcb_get_window_attributes_reply(void *, uint32_t, void *)");
    const image = fn("uint32_t xcb_get_image(void *, uint8_t, uint32_t, int16_t, int16_t, uint16_t, uint16_t, uint32_t)");
    const imageReply = fn("void *xcb_get_image_reply(void *, uint32_t, void *)");
    const free = libc.func("void free(void *)");
    const screen = [0];
    const connection = connect(null, screen);
    if (!connection || hasError(connection)) {
      if (connection) disconnect(connection);
      return "could not connect to X11 display";
    }
    const read = (p: any, length: number, offset = 0): Buffer => Buffer.from(new Uint8Array(koffi.view(koffi.address(p) + BigInt(offset), length)));
    const reply = (f: any, cookie: number): Buffer | null => {
      const p = f(connection, cookie, null);
      if (!p) return null;
      try {
        const header = read(p, 32);
        const extra = header.readUInt32LE(4) * 4;
        if (extra > 16 * 1024 * 1024) return null;
        return extra ? Buffer.concat([header, read(p, extra, 32)]) : header;
      } finally { free(p); }
    };
    const setupPtr = setup(connection);
    const header = read(setupPtr, 40);
    if (header[30] !== 0 || screen[0] >= header[28]) {
      disconnect(connection);
      return "unsupported X11 display format";
    }
    const bytes = read(setupPtr, 8 + header.readUInt16LE(6) * 4);
    let offset = 40 + Math.ceil(header.readUInt16LE(24) / 4) * 4;
    let hasFormat = false;
    for (let i = 0; i < header[29]; i++, offset += 8) {
      if (bytes[offset] === 24 && bytes[offset + 1] === 32 && bytes[offset + 2] === 32) hasFormat = true;
    }
    let root = 0, rootVisual = 0;
    let validVisual = false;
    for (let i = 0; i < header[28]; i++) {
      if (i === screen[0]) { root = bytes.readUInt32LE(offset); rootVisual = bytes.readUInt32LE(offset + 32); }
      const count = bytes[offset + 39];
      offset += 40;
      for (let j = 0; j < count; j++) {
        const depth = bytes[offset], visuals = bytes.readUInt16LE(offset + 2);
        offset += 8;
        for (let k = 0; k < visuals; k++, offset += 24) {
          if (i === screen[0] && depth === 24 && bytes.readUInt32LE(offset) === rootVisual && bytes[offset + 4] === 4 && bytes.readUInt32LE(offset + 8) === 0xff0000 && bytes.readUInt32LE(offset + 12) === 0xff00 && bytes.readUInt32LE(offset + 16) === 0xff) validVisual = true;
        }
      }
    }
    if (!hasFormat || !validVisual) {
      disconnect(connection);
      return "unsupported X11 pixel format";
    }
    const atom = (name: string): number => reply(internReply, intern(connection, 0, Buffer.byteLength(name), name))?.readUInt32LE(8) ?? 0;
    const pidAtom = atom("_NET_WM_PID"), clientsAtom = atom("_NET_CLIENT_LIST");
    const prop = (id: number, name: number): Buffer | null => name ? reply(propertyReply, property(connection, 0, id, name, 0, 0, 4096)) : null;
    const windows = (): number[] => {
      const clients = prop(root, clientsAtom);
      if (clients?.[1] === 32) return Array.from({ length: Math.min(clients.readUInt32LE(16), (clients.length - 32) / 4) }, (_, i) => clients.readUInt32LE(32 + i * 4));
      const queue = [root], result: number[] = [];
      while (queue.length && result.length < 4096) {
        const parent = queue.shift()!;
        const children = reply(treeReply, tree(connection, parent));
        if (!children) continue;
        const count = Math.min(children.readUInt16LE(16), (children.length - 32) / 4, 4096 - result.length);
        for (let i = 0; i < count; i++) {
          const id = children.readUInt32LE(32 + i * 4);
          result.push(id);
          queue.push(id);
        }
      }
      return result;
    };
    const matches = (id: number): boolean => {
      const pid = prop(id, pidAtom);
      if (!pid || pid[1] !== 32 || pid.readUInt32LE(16) !== 1 || pid.length < 36) return false;
      const n = pid.readUInt32LE(32);
      try {
        const args = readFileSync(`/proc/${n}/cmdline`).toString().split("\0").filter(Boolean);
        const cwd = readlinkSync(`/proc/${n}/cwd`);
        const target = realpathSync(wowDir());
        const executable = args.find((arg) => /(?:^|[\\/])wow\.exe$/i.test(arg));
        if (!executable) return false;
        const path = executable.replace(/\\/g, "/");
        if (/^[a-z]:\//i.test(path)) {
          const entries = readFileSync(`/proc/${n}/environ`).toString().split("\0");
          const env: Record<string, string> = {};
          for (const entry of entries) {
            const eq = entry.indexOf("=");
            const key = entry.slice(0, eq);
            if (eq > 0 && ["WINEPREFIX", "STEAM_COMPAT_DATA_PATH", "HOME"].includes(key)) env[key] = entry.slice(eq + 1);
          }
          const resolved = resolveWineExecutable(executable, env);
          return resolved !== null && sameWinePath(resolved, target);
        }
        return realpathSync(path.startsWith("/") ? path : `${cwd}/${path}`) === realpathSync(`${target}/Wow.exe`);
      } catch (e) {
        if (process.env.WOW_SEER_DEBUG) process.stderr.write(`wow-seer: X11 process match error: ${String(e)}\n`);
        return false;
      }
    };
    let found = 0, searched = 0;
    let closed = false;
    return {
      close() {
        if (!closed) disconnect(connection);
        closed = true;
      },
      async grab() {
        if (closed) return null;
        try {
          if (hasError(connection)) return null;
          if (!found && Date.now() - searched >= 5000) {
            searched = Date.now();
            found = windows().find((id) => {
              if (!matches(id)) return false;
              const attrs = reply(attributesReply, attributes(connection, id));
              return !!attrs && attrs[26] === 2 && attrs.readUInt32LE(8) === rootVisual;
            }) ?? 0;
          }
          if (!found) return null;
          const a = reply(attributesReply, attributes(connection, found));
          const g = reply(geometryReply, geometry(connection, found));
          if (!a || !g) { found = 0; searched = 0; return null; }
          if (a[26] !== 2 || a.readUInt32LE(8) !== rootVisual || g[1] !== 24) { found = 0; searched = 0; return null; }
          const width = Math.min(1200, g.readUInt16LE(16)), height = Math.min(160, g.readUInt16LE(18));
          if (!width || !height) return null;
          const pixels = reply(imageReply, image(connection, 2, found, 0, 0, width, height, 0xffffffff));
          if (!pixels || pixels[1] !== 24) { found = 0; searched = 0; return null; }
          return x11Pixels(pixels.subarray(32), width, height, width * 4, 24);
        } catch (e) {
          if (process.env.WOW_SEER_DEBUG) process.stderr.write(`wow-seer: X11 capture error: ${String(e)}\n`);
          found = 0; searched = 0; return null;
        }
      },
    };
  } catch (e) {
    return `X11 capture unavailable: ${(e as Error).message}`;
  }
}
