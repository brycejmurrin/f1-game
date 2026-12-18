/* gfx-boot-seam.mjs — load js/render/gfx.js in a Node VM with injectable TLX/WGX fakes. */
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "./abs-src.mjs";

const GFX_SRC = fs.readFileSync(new URL("../../js/render/gfx.js", import.meta.url), "utf8");

/** Install real Gfx on ctx (TLX/WGX are read at Gfx.create time). */
export function installRealGfx(ctx, { seedLog } = {}) {
  if (seedLog) seedLog(ctx);
  if (!ctx.Log) ctx.Log = { info() {}, warn() {} };
  vm.runInContext(GFX_SRC, ctx, { filename: absSrc("js/render/gfx.js") });
  return vm.runInContext("Gfx", ctx);
}

export function deferBackendFakes(ctx, files, { tlxCreate, wgxCreate, calls } = {}) {
  if (files.includes("tlx.js")) {
    ctx.TLX = { create: tlxCreate || (async () => null) };
    if (calls) calls.push("TLX.create");
  }
  if (files.includes("wgx.js")) {
    ctx.WGX = { create: wgxCreate || (async () => null) };
    if (calls) calls.push("WGX.create");
  }
}

export { GFX_SRC };