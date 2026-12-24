/* career-ui-taps.test.mjs — the career hub's one-way taps, clicked (#14746): RETIRE's
 * second-tap guard, STAY LOYAL / OPEN TALKS, and picking one of the round's briefs.
 *
 * Run: node --test tests/unit/career-ui-taps.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { loadCareerUi, hubCareer, hubState, empty, texts, rowValue } from "../helpers/career-ui-vm.mjs";

function openHub(opts = {}) {
  const h = loadCareerUi({ career: hubCareer(), state: hubState(), ...opts });
  const left = h.dom.byId("cr-left");
  // Empty the panes first: mini-dom keeps old children, so what is there afterwards is the new build.
  const rebuild = (fn) => { empty(h.dom, "cr-left", "cr-right"); fn(); };
  rebuild(() => h.ui.openHub());
  return {
    left,
    reopen: () => rebuild(() => h.ui.openHub()),
    tap: (btn) => rebuild(() => btn.click()),
    calls: (name) => h.Career.calls.filter((c) => c[0] === name),
  };
}

test("RETIRE: the first tap only arms, the second retires exactly once", () => {
  const hub = openHub();
  const retire = () => hub.left.querySelector("#cr-retire");
  const cta = () => retire().querySelector(".cr-record-cta").textContent;
  assert.equal(cta(), "RETIRE");

  hub.tap(retire());
  assert.deepEqual(hub.calls("retire"), [], "one tap must not end a career");
  assert.equal(cta(), "RETIRE? TAP AGAIN — THE SLOT BECOMES READ-ONLY");
  assert.ok(retire().classList.contains("armed"));

  hub.tap(retire());
  assert.equal(hub.calls("retire").length, 1);
  assert.equal(retire(), null, "an ended career has no RETIRE button");
  assert.ok(hub.left.querySelector("#cr-ended"));
});

test("RETIRE: reopening the hub disarms it", () => {
  const hub = openHub();
  const retire = () => hub.left.querySelector("#cr-retire");
  hub.tap(retire());
  hub.reopen();
  assert.equal(retire().querySelector(".cr-record-cta").textContent, "RETIRE");
  assert.ok(!retire().classList.contains("armed"));

  hub.tap(retire());
  assert.deepEqual(hub.calls("retire"), [], "the first tap after a reopen arms again");
});

const PADDOCK = { interested: [{ teamId: "haas", teamName: "Haas" }, { teamId: "sauber", teamName: "Audi" }] };
const talkButtons = (hub) => hub.left.querySelector("#cr-paddock").querySelectorAll(".cr-obj-pick");

test("OPEN TALKS: the second team's button opens talks with the second team", () => {
  const hub = openHub({ paddock: PADDOCK });
  assert.deepEqual(talkButtons(hub).map((b) => b.textContent),
    ["STAY LOYAL", "OPEN TALKS · HAAS", "OPEN TALKS · AUDI"]);

  hub.tap(talkButtons(hub)[2]);
  assert.deepEqual(hub.calls("chooseTalks"), [["chooseTalks", "open", "sauber"]]);
  assert.equal(rowValue(hub.left, "Your call"), "Talks open with Audi");
  assert.equal(talkButtons(hub).length, 0, "the choice is made once");
});

test("STAY LOYAL reaches chooseTalks and replaces the buttons", () => {
  const hub = openHub({ paddock: PADDOCK });
  hub.tap(talkButtons(hub)[0]);
  assert.deepEqual(hub.calls("chooseTalks"), [["chooseTalks", "loyal", null]]);
  assert.equal(rowValue(hub.left, "Your call"), "Staying loyal this winter");
  assert.equal(talkButtons(hub).length, 0);
});

test("a brief: clicking the third pick chooses index 2 and marks it pressed", () => {
  const hub = openHub();
  const picks = () => hub.left.querySelectorAll(".cr-obj-pick");
  const pressed = () => picks().map((b) => b.getAttribute("aria-pressed"));
  assert.deepEqual(texts(hub.left, ".cr-obj-pick"),
    ["Beat your team-mate", "Score championship points", "Clean race"]);
  assert.deepEqual(pressed(), ["true", "false", "false"]);

  hub.tap(picks()[2]);
  assert.deepEqual(hub.calls("chooseObjective"), [["chooseObjective", 2]]);
  assert.deepEqual(pressed(), ["false", "false", "true"]);
  assert.deepEqual(picks().map((b) => b.classList.contains("on")), [false, false, true]);
});
