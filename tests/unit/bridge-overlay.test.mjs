/* tools/bridge/overlay.mjs (#6582 unit 5, #7921 m5): the session-side SVG overlay of a phone-bridge `dom` reply on a
   `snap`. Pins that it finds the values in a reply, its value or a batch, draws one box per node in the viewport's
   CSS px, escapes labels, reads only OWNER replies from a thread, and refuses bad flags. No network, temp files only. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { pick, boxes, overlaySvg, newestReply, parseArgs, main, safeOut, OUT_ROOTS } from "../../tools/bridge/overlay.mjs";

const DOM = { screen: "pause", root: "pausemenu", viewport: [852, 393], count: 3, nodes: [
  { tag: "button", x: 10, y: 20, w: 100, h: 18, id: "pm-audio", control: true, text: "MUSIC & SOUND" },
  { tag: "div", x: 10, y: 40, w: 50, h: 18, id: "pm-tab-hud", role: "tab" },
  { tag: "button", x: 10, y: 60, w: 50, h: 18, control: true, disabled: true, text: "<GO>" }] };
const SNAP = { w: 320, h: 148, q: 0.6, jpeg: "data:image/jpeg;base64,AAAA" };
const fence = (o) => "```apex-result\n" + JSON.stringify(o) + "\n```";

test("pick finds a dom / snap value in a reply, its value or a batch's steps", () => {
  assert.equal(pick({ re: 1, cmd: "dom", ok: true, value: DOM }, "dom"), DOM);
  assert.equal(pick(DOM, "dom"), DOM);
  const batch = { re: 2, cmd: "batch", ok: true, value: { steps: [{ cmd: "dom", value: DOM }, { cmd: "snap", value: SNAP }] } };
  assert.equal(pick(batch, "dom"), DOM);
  assert.equal(pick(batch, "snap"), SNAP);
  assert.equal(pick({ value: { jpeg: "http://x" } }, "snap"), null, "only an inline JPEG data URL");
  assert.equal(pick(null, "dom"), null);
});

test("boxes: one per node, coloured by kind, dashed when disabled; overlaySvg escapes and frames them", () => {
  assert.deepEqual(boxes(DOM), [
    { x: 10, y: 20, w: 100, h: 18, colour: "#00e5ff", dashed: false, label: "pm-audio" },
    { x: 10, y: 40, w: 50, h: 18, colour: "#ffb000", dashed: false, label: "pm-tab-hud" },
    { x: 10, y: 60, w: 50, h: 18, colour: "#00e5ff", dashed: true, label: "<GO>" }]);
  const svg = overlaySvg(DOM, SNAP);
  const head = svg.split("\n").slice(0, 3);
  assert.deepEqual(head, ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 852 393" width="852" height="393" font-family="monospace" font-size="9">',
    "<title>dom pause · 3 nodes</title>", '<image href="data:image/jpeg;base64,AAAA" x="0" y="0" width="852" height="393" preserveAspectRatio="none"/>']);
  assert.equal(svg.split("\n").length, 3 + 3 + 1, "one line per box, then </svg>");
  assert.equal(svg.split("\n")[5].indexOf("<GO>"), -1, "labels are escaped");
  assert.equal(overlaySvg(DOM, null).split("\n")[2], '<rect width="852" height="393" fill="#111"/>', "no snap: a dark ground");
  assert.throws(() => overlaySvg({}, null), /no dom value/);
});

test("newestReply reads only OWNER replies, newest first", () => {
  const older = { ...DOM, screen: "title" };
  const thread = [
    { id: 1, author_association: "OWNER", body: fence({ re: 9, cmd: "dom", ok: true, value: older }) },
    { id: 2, author_association: "OWNER", body: fence({ re: 10, cmd: "dom", ok: true, value: DOM }) },
    { id: 3, author_association: "NONE", body: fence({ re: 11, cmd: "dom", ok: true, value: { ...DOM, screen: "fake" } }) },
  ];
  assert.equal(newestReply(thread, "dom").screen, "pause");
  assert.equal(newestReply(thread, "snap"), null);
});

test("parseArgs: --dom or --issue, never both; bad flags refused", () => {
  assert.equal(parseArgs(["--dom", "a.json", "--snap", "b.json"]).snap, "b.json");
  assert.equal(parseArgs(["--issue", "5168"]).issue, "5168");
  for (const argv of [[], ["--dom", "a", "--issue", "1"], ["--issue", "x"], ["--issue", "1", "--snap", "b"], ["--nope", "1"], ["--dom"]])
    assert.throws(() => parseArgs(argv), JSON.stringify(argv));
});

test("main writes the SVG from files and prints its path", async () => {
  const dir = mkTmpDir("overlay-");
  try {
    const d = path.join(dir, "dom.json"), s = path.join(dir, "snap.json"), out = path.join(dir, "o.svg");
    fs.writeFileSync(d, JSON.stringify({ re: 1, cmd: "dom", ok: true, value: DOM }));
    fs.writeFileSync(s, JSON.stringify(SNAP));
    const log = console.log; let said = "";
    console.log = (x) => { said += x; };
    try { assert.equal(await main(["--dom", d, "--snap", s, "--out", out]), 0); } finally { console.log = log; }
    assert.equal(said, out);
    assert.equal(fs.readFileSync(out, "utf8"), overlaySvg(DOM, SNAP));
    const err = console.error; console.error = () => {};
    try { assert.equal(await main(["--dom", s, "--out", out]), 1, "a snap is not a dom reply"); } finally { console.error = err; }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("main refuses an --out outside artifacts/ or scratch/ and an unparseable --dom file: exit 2, nothing written (#10976)", async () => {
  const dir = mkTmpDir("overlay-");
  const err = console.error, said = [];
  console.error = (x) => { said.push(String(x)); };
  const count = (head) => said.filter((l) => l.startsWith(head)).length;
  try {
    const d = path.join(dir, "dom.json"), bad = path.join(dir, "bad.json");
    fs.writeFileSync(d, JSON.stringify(DOM));
    fs.writeFileSync(bad, "{not json");
    const outside = path.join("/var/tmp", `apex-overlay-${process.pid}.svg`); // a system temp path, outside the roots
    for (const o of [outside, "/etc/apex-overlay.svg", path.join(dir, "..", "..", "..", "escape.svg")]) {
      assert.equal(await main(["--dom", d, "--out", o]), 2, o);
      assert.equal(fs.existsSync(o), false, `${o} not written`);
    }
    assert.equal(count("--out must be under "), 3, "one refusal per bad --out");
    const out = path.join(dir, "o.svg");
    assert.equal(await main(["--dom", bad, "--out", out]), 2, "unparseable --dom");
    assert.equal(await main(["--dom", d, "--snap", bad, "--out", out]), 2, "unparseable --snap");
    assert.equal(fs.existsSync(out), false, "nothing written");
    assert.deepEqual([count("cannot read the --dom file: "), count("cannot read the --snap file: ")], [1, 1]);
    assert.equal(safeOut(path.join(OUT_ROOTS[1], "x.svg")), path.join(OUT_ROOTS[1], "x.svg"), "scratch/ is allowed");
    assert.equal(safeOut(OUT_ROOTS[0] + "-evil/x.svg"), null, "a sibling with the root as prefix is not inside it");
  } finally { console.error = err; fs.rmSync(dir, { recursive: true, force: true }); }
});

test("--issue without fetchImpl goes through the proxy-aware fetch, never the bare one (#11491 m1)", async () => {
  // HTTPS_PROXY set and NODE_USE_ENV_PROXY unset: proxyFetch must take its curl path. A fake `curl` first on PATH
  // answers the comments GET and logs its URL; a stubbed global fetch records any bypass. No network.
  const dir = mkTmpDir("overlay-"), urls = path.join(dir, "urls.log"), body = path.join(dir, "body.json");
  const reply = (o) => ({ author_association: "OWNER", body: "```apex-result\n" + JSON.stringify(o) + "\n```" });
  fs.writeFileSync(body, JSON.stringify([reply({ re: 1, cmd: "dom", ok: true, value: DOM })]));
  fs.writeFileSync(path.join(dir, "curl"), `#!/bin/sh\ncat >/dev/null\nfor a; do u="$a"; done\necho "$u" >> '${urls}'\ncat '${body}'\nprintf '\\n__APEX_HTTP_CODE__200' >&2\n`, { mode: 0o755 });
  const keep = { PATH: process.env.PATH, HTTPS_PROXY: process.env.HTTPS_PROXY, https_proxy: process.env.https_proxy,
    NODE_USE_ENV_PROXY: process.env.NODE_USE_ENV_PROXY, GH_TOKEN: process.env.GH_TOKEN };
  const bare = globalThis.fetch, log = console.log, err = console.error, said = [];
  let bypassed = 0;
  Object.assign(process.env, { PATH: dir + path.delimiter + process.env.PATH, HTTPS_PROXY: "http://127.0.0.1:9", GH_TOKEN: "T" });
  delete process.env.NODE_USE_ENV_PROXY; delete process.env.https_proxy;
  globalThis.fetch = async () => { bypassed++; throw new Error("bare fetch"); };
  console.log = console.error = (x) => { said.push(String(x)); };
  try {
    const out = path.join(dir, "issue.svg");
    assert.equal(await main(["--issue", "5168", "--out", out]), 0, said.join("\n"));
    assert.equal(bypassed, 0, "the bare fetch was never called");
    assert.deepEqual(fs.readFileSync(urls, "utf8").trim().split("\n"),
      ["https://api.github.com/repos/brycejmurrin/f1-game/issues/5168/comments?per_page=100&page=1"]);
    assert.equal(fs.readFileSync(out, "utf8"), overlaySvg(DOM, null));
  } finally {
    globalThis.fetch = bare; console.log = log; console.error = err;
    for (const [k, v] of Object.entries(keep)) if (v == null) delete process.env[k]; else process.env[k] = v;
  }
});
