// @doc The real PhysicsConsts (js/physics/consts.js) for a bare test VM: FIXED_DT / SLIP_VX_FLOOR have ONE home (#7894), so a VM hands this in instead of a copied literal.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "./root.mjs";
import { absSrc } from "./abs-src.mjs";

const REL = "js/physics/consts.js";

/** A fresh PhysicsConsts built in its own realm. Its numbers are plain data;
 *  its tyrePeakX() reads TyreModel from THAT realm (none: π/2), so a VM that
 *  needs the real tyre peak loads consts.js and tyre-model.js itself. */
export function physicsConsts() {
  const ctx = vm.createContext({ Math, Object, Number });
  ctx.window = ctx;
  vm.runInContext(fs.readFileSync(path.join(ROOT, REL), "utf8"), ctx, { filename: absSrc(REL) });
  return ctx.PhysicsConsts;
}

/** One shared instance for VMs that only read its numbers. */
export const PhysicsConsts = physicsConsts();
