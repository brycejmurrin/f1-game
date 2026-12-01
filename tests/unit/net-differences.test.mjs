/* net-differences.test.mjs — #7929 items 9, 10: two pairs of near-duplicates in js/net/ and js/core/ that are
 * deliberately NOT merged (#7395 D3: leave both, test the differences). A change to one half must show up here. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const boot = (f, name, extra = {}) => {
  const ctx = vm.createContext({ console, Object, Array, String, Number, Promise, JSON, Math, Date, Map, Set, Error, URL,
    Uint8Array, TextEncoder, TextDecoder, setTimeout, clearTimeout, Log: { info() {}, warn() {}, error() {}, debug() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, ...extra });
  vm.runInContext(read(f).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  return ctx[name];
};

test("join and host windows are equal across NetNostr and NetRendezvous", () => {
  const nostr = boot("js/net/nostr.js", "NetNostr");
  const rdv = boot("js/net/rendezvous.js", "NetRendezvous");
  assert.equal(nostr.JOIN_TIMEOUT_MS, rdv.POLL_TIMEOUT_MS, "guest join window");
  assert.equal(nostr.HOST_TIMEOUT_MS, rdv.HOST_POLL_TIMEOUT_MS, "host advertise window");
  assert.ok(nostr.HOST_TIMEOUT_MS > nostr.JOIN_TIMEOUT_MS, "a host waits longer than a guest");
});

test("lobby wake lock and RaceWakeLock differ on purpose (recorded)", async () => {
  // RECORDED DIFFERENCES (deliberately not merged, #7395 D3). js/core/wake-lock.js RaceWakeLock: releases a grant that
  // lands while document.hidden, re-arms once after a UA release of a visible page, retries one coalesced hold.
  // js/net/lobby.js holdWake: a generation counter guards a late grant after close/reopen; no hidden check, no
  // re-arm, no coalesced retry (the lobby page is short-lived and re-holds on visibilitychange). Only RaceWakeLock
  // is reachable from a test, so its hidden-grant behaviour is pinned below.
  // Behaviour: RaceWakeLock drops a late grant when hidden, and keeps none.
  let grant, released = 0;
  const nav = { wakeLock: { request: () => new Promise((r) => { grant = r; }) } };
  const owner = boot("js/core/wake-lock.js", "RaceWakeLock", { navigator: nav, document: { hidden: true } }).create();
  owner.hold();
  grant({ addEventListener() {}, release() { released++; return Promise.resolve(); } });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(released, 1, "a grant arriving while hidden is released at once");
});
