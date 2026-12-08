/* Ambient globals for files that opt in with `// @ts-check` (see
   docs/notes/CHECKJS-ROLLOUT-2026-10-18.md). Declare ONLY a global whose source
   file is outside tsconfig.checkjs.json's `include`; a file inside it is inferred from
   its own JS, and declaring it here too is a duplicate-declaration error. */

/** js/core/log.js — the project logger (never bare console.*).
 * Emit methods match the live export; optional `debug?` was wrong (always present)
 * and omitted `trace`, which caused false TS2304 under // @ts-check. */
declare const Log: {
  info(tag: string, ...args: unknown[]): void;
  warn(tag: string, ...args: unknown[]): void;
  error(tag: string, ...args: unknown[]): void;
  debug(tag: string, ...args: unknown[]): void;
  trace(tag: string, ...args: unknown[]): void;
};

/** js/data/teams.js — the team table; AiPace.pre reads TIER_V (the tier pace ladder) for base()'s trim (#7882). */
declare const Teams: { TIER_V: number[]; LIST: any[] };

/** js/physics/consts.js — inside `include`, but it assigns `window.PhysicsConsts = {…}`, which binds no global
 * name for the checker; WallEndFace reads FIXED_DT from it (one home, #8027). Only the fields an opted-in file reads. */
declare const PhysicsConsts: { FIXED_DT: number; [k: string]: any };

/** js/core/mat4.js — the math helpers; AiBand binds clamp/lerp at eval (the trail push/yield, #9279). */
declare const M4: { clamp(v: number, lo: number, hi: number): number; lerp(a: number, b: number, t: number): number; [k: string]: any };

/** js/race/sporting-regs.js — AiBand.trailStep ends a trail behind a pitting car (#9279). */
declare const SportingRegs: { inPit(c: any): boolean; [k: string]: any };
