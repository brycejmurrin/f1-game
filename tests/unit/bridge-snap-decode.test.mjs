/* tools/bridge/snap-decode.mjs: a phone-bridge `snap` reply's JPEG written to disk. Pins the decode (JPEG magic
   checked), the OWNER-only newest / by-re pick from a thread, the flags and --out roots, and a file round trip.
   No network (a stubbed fetch for --issue), temp files only. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { ROOT } from "../helpers/root.mjs";
import { decodeJpeg, findSnap, parseArgs, main } from "../../tools/bridge/snap-decode.mjs";

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
const SNAP = { w: 320, h: 148, q: 0.6, jpeg: "data:image/jpeg;base64," + JPEG.toString("base64") };
const fence = (o) => "```apex-result\n" + JSON.stringify(o) + "\n```";

test("decodeJpeg returns the bytes and refuses a non-JPEG", () => {
  assert.deepEqual(decodeJpeg(SNAP), JPEG);
  assert.throws(() => decodeJpeg({ jpeg: "data:image/png;base64,AAAA" }), /not a snap/);
  assert.throws(() => decodeJpeg({ jpeg: "data:image/jpeg;base64,AAAAAA==" }), /FF D8/);
  assert.throws(() => decodeJpeg(null), /not a snap/);
});

test("findSnap: newest OWNER snap, or the one answering re; batch steps count", () => {
  const thread = [
    { author_association: "OWNER", body: fence({ re: 1, cmd: "snap", ok: true, value: { ...SNAP, w: 1 } }) },
    { author_association: "OWNER", body: fence({ re: 2, cmd: "batch", ok: true, value: { steps: [{ cmd: "snap", value: { ...SNAP, w: 2 } }] } }) },
    { author_association: "CONTRIBUTOR", body: fence({ re: 3, cmd: "snap", ok: true, value: { ...SNAP, w: 3 } }) },
  ];
  assert.equal(findSnap(thread).snap.w, 2);
  assert.equal(findSnap(thread).re, 2);
  assert.equal(findSnap(thread, 1).snap.w, 1);
  assert.equal(findSnap(thread, 3), null, "a non-OWNER reply never counts");
  assert.equal(findSnap([]), null);
});

test("parseArgs: one source, --re only with --issue, numbers checked", () => {
  assert.equal(parseArgs(["--file", "a.json"]).file, "a.json");
  assert.equal(parseArgs(["--issue", "7", "--re", "9"]).re, "9");
  assert.throws(() => parseArgs([]), /--file/);
  assert.throws(() => parseArgs(["--file", "a", "--issue", "1"]), /--file/);
  assert.throws(() => parseArgs(["--file", "a", "--re", "1"]), /--re goes with --issue/);
  assert.throws(() => parseArgs(["--issue", "x"]), /number/);
  assert.throws(() => parseArgs(["--nope", "1"]), /unknown/);
});

test("main writes the JPEG from a reply file, and from a stubbed issue thread", async () => {
  const dir = mkTmpDir("snap-decode-");
  const file = path.join(dir, "reply.json");
  fs.writeFileSync(file, JSON.stringify({ re: 4, cmd: "snap", ok: true, value: SNAP }));
  const out = path.join(dir, "a.jpg"), logs = [];
  assert.equal(await main(["--file", file, "--out", out], { log: (s) => logs.push(s), error: () => {} }), 0);
  assert.deepEqual(fs.readFileSync(out), JPEG);
  assert.equal(logs[0], `${out} 320x148 q=0.6 9 B`);

  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, auth: init.headers.Authorization });
    return { ok: true, json: async () => [{ author_association: "OWNER", body: fence({ re: 5, cmd: "snap", ok: true, value: SNAP }) }] }; };
  const out2 = path.join(dir, "b.jpg");
  assert.equal(await main(["--issue", "12", "--out", out2], { fetchImpl, token: "T", log: () => {}, error: () => {} }), 0);
  assert.deepEqual(fs.readFileSync(out2), JPEG);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].auth, "Bearer T");
  assert.ok(calls[0].url.includes("/issues/12/comments"));
});

test("main refuses an --out outside artifacts/ or scratch/, and reports a missing snap", async () => {
  const dir = mkTmpDir("snap-decode-");
  const file = path.join(dir, "reply.json");
  fs.writeFileSync(file, JSON.stringify({ re: 4, cmd: "ping", ok: true, value: {} }));
  assert.equal(await main(["--file", file, "--out", "/etc/x.jpg"], { log: () => {}, error: () => {} }), 2);
  assert.equal(await main(["--file", file, "--out", path.join(dir, "c.jpg")], { log: () => {}, error: () => {} }), 1);
});

const filler = (n) => Array.from({ length: n }, (_, i) => ({ author_association: "NONE", body: "chatter " + i }));
/** A stub GitHub: `pages` full comment pages (the last holding `last`), the issue's comment count, a log of GETs. */
function stubThread(pages, last, gets) {
  return async (url) => {
    gets.push(url.replace("https://api.github.com/repos/brycejmurrin/f1-game", ""));
    const m = /\/comments\?per_page=100&page=(\d+)$/.exec(url);
    if (!m) return { ok: true, json: async () => ({ number: 12, comments: pages * 100 }) };
    const n = Number(m[1]);
    const body = n > pages ? [] : n === pages ? [...filler(99), last] : filler(100);
    return { ok: true, json: async () => body };
  };
}

test("--issue reads newest pages first: a snap on page 21 of 21 full pages is found in three GETs (#11491 m2)", async () => {
  const dir = mkTmpDir("snap-decode-"), gets = [], logs = [];
  const snapReply = { author_association: "OWNER", body: fence({ re: 77, cmd: "snap", ok: true, value: SNAP }) };
  const out = path.join(dir, "p21.jpg");
  assert.equal(await main(["--issue", "12", "--out", out], { fetchImpl: stubThread(21, snapReply, gets), token: "T", log: (s) => logs.push(s), error: (s) => logs.push(s) }), 0, logs.join("\n"));
  assert.deepEqual(fs.readFileSync(out), JPEG);
  assert.deepEqual(gets, ["/issues/12/comments?per_page=100&page=1", "/issues/12", "/issues/12/comments?per_page=100&page=21"],
    "page 1, the comment count, then the last page; older pages are never read once the snap is found");
});

test("--issue names a non-array comments body instead of a TypeError (#11491 m2)", async () => {
  const errs = [];
  for (const body of [{ message: "weird" }, null, "text"]) {
    const fetchImpl = async () => ({ ok: true, json: async () => body });
    assert.equal(await main(["--issue", "12", "--out", "scratch/x.jpg"], { fetchImpl, token: "T", log: () => {}, error: (s) => errs.push(s) }), 1);
  }
  assert.deepEqual(errs, ["object", "null", "string"].map((t) => `GitHub: comments page 1 of #12 is not an array (${t})`));
});

test("the default --file output stays under scratch/ for a hostile re (#11491 m3)", async () => {
  const dir = mkTmpDir("snap-decode-");
  const file = path.join(dir, "reply.json"), logs = [];
  fs.writeFileSync(file, JSON.stringify({ re: "../../../evil", cmd: "snap", ok: true, value: SNAP }));
  const want = path.join(ROOT, "scratch", "phone-snap-evil.jpg");
  try {
    assert.equal(await main(["--file", file], { log: (s) => logs.push(s), error: (s) => logs.push(s) }), 0, logs.join("\n"));
    assert.equal(logs[0], `${want} 320x148 q=0.6 9 B`);
    assert.deepEqual(fs.readFileSync(want), JPEG);
    assert.equal(fs.existsSync(path.join(ROOT, "evil.jpg")), false, "the pre-fix join landed scratch/phone-snap-../../../evil.jpg at the repo root");
  } finally { fs.rmSync(want, { force: true }); }
});
