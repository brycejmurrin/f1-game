/* session-select-reject.test.mjs — #9045 C2: a pick whose onPick throws left
 * `selectionPending` rejected, so every later ensureSession() rejected until the
 * page reloaded. The pick must settle the pending selection either way. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const SRC = fs.readFileSync(new URL("../../js/data/session-select.js", import.meta.url), "utf8");

function el(tag, cls, text) {
  const listeners = {};
  return {
    tagName: String(tag).toUpperCase(), className: cls || "", textContent: text || "", children: [], hidden: false, value: "",
    classList: { toggle() {}, add() {}, remove() {} },
    appendChild(c) { this.children.push(c); return c; },
    setAttribute() {}, removeAttribute() {},
    addEventListener(t, f) { (listeners[t] ||= []).push(f); },
    dispatch(t) { for (const f of listeners[t] || []) f({ target: this }); },
  };
}

test("#9045 C2: a throwing onPick still settles the pick, so the next ensureSession() resolves", async () => {
  const warns = [];
  const F1API = {
    meetings: () => Promise.resolve([{ meetingKey: 40, name: "Picked GP", dateStart: "2026-09-01" }]),
    sessionsForMeeting: (mk) => Promise.resolve([{ sessionKey: mk * 10, meetingKey: mk, name: "Race", type: "Race", dateStart: "2026-09-01T12:00:00Z" }]),
    latestSession: () => Promise.resolve(null),
  };
  const ctx = vm.createContext({
    Dom: { el }, DataTabUtils: { clear: (n) => { n.children.length = 0; }, openf1Years: () => [2026] }, F1API,
    I18n: { t: (_k, _v, d) => d }, Log: { info() {}, warn: (...a) => warns.push(a) }, Date,
  });
  vm.runInContext(SRC + ";globalThis.DataSessionSelect = DataSessionSelect;", ctx, { filename: absSrc("js/data/session-select.js") });
  const picker = ctx.DataSessionSelect.create({ state: {}, gen: {}, isOpen: () => false, activeTab: () => "results", cancelRealRace() {} });
  const box = picker.buildPicker(() => { throw new Error("paint blew up"); });
  const gpSel = box.children[1].children[0].children[1];
  gpSel.value = "40";
  gpSel.dispatch("change");
  const meta = await picker.ensureSession();
  assert.equal(meta && meta.sessionKey, 400, "the picked session survives the throw");
  assert.equal(warns.length, 1, "the throw is logged, not swallowed");
});
