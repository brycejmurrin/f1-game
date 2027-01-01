/* podium-beat.test.mjs — PodiumBeat overlay + RacePodium handoff (#4070 slice 4).
 * Mounts ResultsStory podium, CONTINUE / timer → buildResults + show #results.
 * Run: node --test tests/unit/podium-beat.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const src = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

function boot() {
  const dom = makeDom();
  const results = dom.document.createElement("dialog");
  results.id = "results";
  results.hidden = true;
  dom.document.body.appendChild(results);
  const ctx = vm.createContext({
    document: dom.document, Teams: { ink: (t) => t && t.color },
    Log: { info() {}, debug() {}, warn() {}, enabled() { return false; } },
  });
  for (const rel of [
    "js/ui/dom.js",
    "js/ui/results-story.js",
    "js/ui/podium-beat.js",
    "js/race/podium-beat.js",
  ]) {
    vm.runInContext(src(rel), ctx, { filename: absSrc(rel) });
  }
  return {
    PodiumBeat: vm.runInContext("PodiumBeat", ctx),
    RacePodium: vm.runInContext("RacePodium", ctx),
    ResultsStory: vm.runInContext("ResultsStory", ctx),
    dom,
    results,
    document: dom.document,
  };
}

function threeCars(playerPos = 2) {
  return [1, 2, 3].map((n) => ({
    driverId: "d" + n,
    code: "C" + n,
    name: "Driver " + n,
    team: { name: "Team " + n, color: [0.8, 0.1, 0.1] },
    isPlayer: n === playerPos,
    finPos: n,
    classified: true,
  }));
}

test("eligible only when ResultsStory reports three podium finishers", () => {
  const { PodiumBeat, RacePodium } = boot();
  assert.equal(PodiumBeat.eligible(threeCars()), true);
  assert.equal(RacePodium.eligible(threeCars()), true);
  assert.equal(PodiumBeat.eligible(threeCars().slice(0, 2)), false);
  const retired = threeCars();
  retired[2].retired = true;
  retired[2].classified = false;
  assert.equal(PodiumBeat.eligible(retired, { dnfOf: (c) => c.retired ? "DNF" : null }), false);
});

test("mount paints data-ceremony-phase=podium and CONTINUE hands off", () => {
  const { PodiumBeat, document } = boot();
  const order = threeCars();
  let continued = 0;
  const G = { cssCol: () => "#f00" };
  const m = PodiumBeat.mount(G, order, { points: [25, 18, 15] }, { onContinue: () => { continued++; } });
  assert.ok(m);
  assert.equal(PodiumBeat.visible(), true);
  assert.equal(PodiumBeat.phaseAttr(), "podium");
  const host = document.querySelector("#" + PodiumBeat.HOST_ID);
  assert.equal(host.getAttribute("data-ceremony-phase"), "podium");
  assert.equal(host.hidden, false);
  const podium = host.querySelector('[data-results-part="podium"]');
  assert.ok(podium);
  assert.equal(podium.children.length, 3);
  const btn = document.querySelector("#" + PodiumBeat.CONTINUE_ID);
  assert.equal(btn.hidden, false);
  assert.equal(document.activeElement, btn);
  assert.equal(host.getAttribute("data-esc-close"), btn.id);
  assert.equal(host.getAttribute("role"), "dialog");
  assert.equal(host.getAttribute("aria-label"), "Podium");
  btn.click();
  assert.equal(continued, 1);
  PodiumBeat.dismount();
  assert.equal(PodiumBeat.visible(), false);
  assert.equal(host.hidden, true);
  assert.equal(PodiumBeat.phaseAttr(), "");
});

test("RacePodium: start aims orbit, CONTINUE/timer shows #results via buildResults", () => {
  const { RacePodium, PodiumBeat, results } = boot();
  const order = threeCars(1);
  const builds = [];
  let orbit = 0;
  const dones = [];
  const cam = {
    startOrbit() { orbit++; return true; },
    subject() { return order[0]; },
  };
  const api = RacePodium.create({ cssCol: () => "#f00" }, {
    resultsCam: cam,
    buildResults(o, opts) { builds.push({ o, opts }); },
    els: { results },
  });
  assert.equal(api.start(order, { points: [25, 18, 15] }, (r) => dones.push(r)), true);
  assert.equal(orbit, 1);
  assert.equal(api.status().phase, "podium");
  assert.equal(PodiumBeat.visible(), true);
  assert.equal(results.hidden, true, "sheet stays hidden during podium");
  assert.equal(api.host()?.id, PodiumBeat.HOST_ID, "the announcer's caption stands in the overlay (#16576)");
  assert.equal(api.host().children[0].id, PodiumBeat.BODY_ID, "clear of its first block, the podium card");

  assert.equal(api.finish("continue"), true);
  assert.equal(api.host(), null, "no host once the beat is over");
  assert.equal(builds.length, 1);
  assert.equal(builds[0].o, order);
  assert.equal(results.hidden, false);
  assert.equal(PodiumBeat.visible(), false);
  assert.equal(dones[0].phase, "results");
  assert.equal(dones[0].reason, "continue");

  results.hidden = true;
  builds.length = 0;
  dones.length = 0;
  assert.equal(api.start(order, {}, (r) => dones.push(r)), true);
  api.tick(api.PODIUM_S);
  assert.equal(results.hidden, false);
  assert.equal(dones[0].reason, "timer");
  assert.equal(builds.length, 1);
});

test("no-podium classification skips overlay and still shows results", () => {
  const { RacePodium, PodiumBeat, results } = boot();
  const order = threeCars().slice(0, 1);
  const builds = [];
  const dones = [];
  const api = RacePodium.create({}, {
    buildResults(o) { builds.push(o); },
    els: { results },
  });
  assert.equal(api.start(order, {}, (r) => dones.push(r)), false);
  assert.equal(PodiumBeat.visible(), false);
  assert.equal(results.hidden, false);
  assert.equal(builds.length, 1);
  assert.equal(dones[0].reason, "skip-no-podium");
});

test("CONTINUE button click finishes the live beat", () => {
  const { RacePodium, PodiumBeat, results, document } = boot();
  const order = threeCars();
  const dones = [];
  const api = RacePodium.create({ cssCol: () => "#0f0" }, {
    buildResults() {},
    els: { results },
    resultsCam: { startOrbit() { return true; } },
  });
  api.start(order, { points: [25, 18, 15] }, (r) => dones.push(r));
  document.querySelector("#" + PodiumBeat.CONTINUE_ID).click();
  assert.equal(dones.length, 1);
  assert.equal(dones[0].phase, "results");
  assert.equal(dones[0].reason, "continue");
  assert.equal(results.hidden, false);
});

// #5064: the real ceremony path (game.js endRace → RaceCeremony meta { sprint, duel, watch })
// carries no points table, so the head read "Race winner · P1 · 0 points" for every scorer.
test("the ceremony meta shape (no points table) never reads a scorer's 0 points", () => {
  const { PodiumBeat, document } = boot();
  const G = { cssCol: () => "#f00" };
  PodiumBeat.mount(G, threeCars(1), { sprint: false, duel: false, watch: false }, {});
  const headText = () => Array.from(document.querySelector('[data-results-part="head"]').children, (n) => n.textContent).join(" | ");
  const head = { textContent: headText() };
  assert.ok(head, "story head present");
  assert.doesNotMatch(head.textContent, /0 points/, "no fake 0 points on the podium beat");
  assert.match(head.textContent, /P1/, "the position still reads");
  PodiumBeat.dismount();
  PodiumBeat.mount(G, threeCars(1), { points: [25, 18, 15] }, {});
  assert.match(headText(), /P1 · 25 points/, "a real table still prints");
  PodiumBeat.dismount();
});

// Clean-room audit fix 56: a one-point finish read "P10 · 1 points".
test("a one-point finish reads 1 point, singular, classified or retired", () => {
  const { ResultsStory } = boot();
  const field = (over) => Array.from({ length: 4 }, (_, i) => ({ driverId: "d" + i, code: "D" + i, classified: true, ...(i === 3 ? over : {}) }));
  const head = (order) => {
    const story = ResultsStory.render({}, order, { points: [4, 3, 2, 1] });
    return Array.from(story.querySelector('[data-results-part="head"]').children, (n) => n.textContent).join(" | ");
  };
  assert.equal(head(field({ isPlayer: true })), "Across the line | P4 · 1 point");
  assert.equal(head(field({ isPlayer: true, retired: true, dnf: "DNF" })), "A tough finish | DNF · 1 point");
});

test("podium portraits follow the classification countdown and keep the trophy upright", () => {
  for (const reduced of [false, true]) {
    const { document, PodiumBeat, RacePodium } = boot();
    if (reduced) document.documentElement.dataset.motion = "reduce";
    const moves = [];
    document.createElementNS = (ns, tag) => {
      assert.equal(ns, "http://www.w3.org/2000/svg");
      const el = document.createElement(tag);
      el.animate = (frames, timing) => {
        const move = { el, frames, timing, cancelled: 0, cancel() { this.cancelled++; } };
        moves.push(move);
        return move;
      };
      return el;
    };
    const api = RacePodium.create({ cssCol: () => "#f00" });
    assert.ok(api.start(threeCars(), {}));
    const tiles = document.querySelector('[data-results-part="podium"]');
    const portraits = Array.from(tiles.children, tile => tile.firstChild.querySelector("svg"));
    assert.deepEqual(portraits.map(p => p.getAttribute("data-driver-pose")), ["cup", "wave", "salute"]);
    assert.ok(portraits.every(p => p.getAttribute("aria-hidden") === "true"));
    // Every hand is pale with a dark edge, so it reads on the dark tile and on the suit.
    for (const p of portraits) {
      const hands = p.querySelectorAll("path").filter(q => q.getAttribute("stroke"));
      assert.equal(hands.length, 1);
      assert.equal(hands[0].getAttribute("fill"), "#e9f2ff");
      assert.equal(hands[0].getAttribute("stroke"), "#101727");
    }
    // The salute ends with the fingertips on the helmet's brow (the visor runs y 33-54).
    const hand = portraits[2].querySelectorAll("path").find(q => q.getAttribute("stroke"));
    const points = hand.getAttribute("d").match(/\d+ \d+/g).map(q => q.split(" ").map(Number));
    const tip = points.reduce((m, q) => (q[0] < m[0] ? q : m));
    assert.ok(tip[0] < 65 && tip[1] < 37, "fingertips at " + tip);
    if (reduced) assert.equal(moves.length, 0);
    else {
      const [body, wave, salute] = portraits.map(art => moves.find(m => m.el.parentNode === art));
      assert.ok(salute.timing.delay < wave.timing.delay && wave.timing.delay < body.timing.delay);
      const grip = moves.find(m => m.el.parentNode.parentNode === body.el);
      const arm = moves.find(m => m.el === grip.el.parentNode);
      assert.deepEqual(grip.timing, arm.timing);
      assert.deepEqual(grip.timing, body.timing);
      const angle = f => Number(/rotate\((-?\d+)deg\)/.exec(f.transform)[1]);
      assert.ok(angle(arm.frames[0]) > 20);
      arm.frames.forEach((frame, i) => assert.equal(angle(frame) + angle(body.frames[i]) + angle(grip.frames[i]), 0));
    }
    api.finish("continue");
    assert.equal(document.querySelector('[data-driver-pose="cup"]'), null);
    assert.ok(moves.every(m => m.cancelled === 1));
  }
});
