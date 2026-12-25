/* friend-stewards-card.test.mjs — #14894: STEWARDS — BY DRIVER after a friend race (two humans, host fields). */
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { read } from "../helpers/root.mjs";

const src = (p) => read(p).replace(/^const\b/gm, "var");
const tr = (_k, _o, d) => d;
const trN = (n) => String(n);

function boot() {
  const dom = makeDom();
  const sb = {
    Math, JSON, Object, Array, String, document: dom.document, console,
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  seedLog(ctx);
  for (const f of ["js/race/stewards-report.js", "js/ui/results-coach.js"]) {
    vm.runInContext(src(f), ctx, { filename: absSrc(f) });
  }
  const ResultsCoach = vm.runInContext("ResultsCoach", ctx);
  return { dom, ctx, ResultsCoach, table: dom.document.createElement("div") };
}

const find = (el, id) => {
  if (el.id === id) return el;
  for (const c of el.children || []) { const hit = find(c, id); if (hit) return hit; }
  return null;
};

test("a friend race with two humans draws STEWARDS — BY DRIVER from the host summary fields", () => {
  const { ResultsCoach, table } = boot();
  const host = {
    driverId: "h", code: "H1", name: "Host", human: true, local: true,
    cuts: 1, penalty: 5, penaltyWhy: "track limits",
  };
  const guest = {
    driverId: "g", code: "G1", name: "Guest", human: true, local: false,
    cuts: 0, penalty: 0, dsq: null,
  };
  const sourceOf = (c) => {
    if (c.driverId !== "g") return c;
    return Object.assign({}, c, {
      cuts: 2,
      penalty: 10,
      penaltyWhy: "track limits",
      dsq: "one dry compound",
    });
  };
  const G = { coach: null };
  ResultsCoach.appendCoachCards(G, table, false, tr, trN, {
    friend: true,
    order: [host, guest],
    sourceOf,
    dnfOf: () => null,
  });
  const card = find(table, "res-stewards-friend");
  assert.ok(card, "friend stewards card is present");
  assert.equal(card.querySelector("strong").textContent, "STEWARDS — BY DRIVER");
  const rows = [...card.querySelectorAll(".res-stewards-row")].map((el) => el.textContent);
  assert.equal(rows.length, 2);
  assert.equal(rows[0], "H1 Host — Track limits ×1 · +5s — track limits");
  assert.equal(rows[1], "G1 Guest — Track limits ×2 · +10s — track limits · DSQ — one dry compound");
});