/* tools/bridge/snap-decode.mjs: a phone-bridge `snap` reply's JPEG written to disk. Pins the decode (JPEG magic
   checked), the OWNER-only newest / by-re pick from a thread, the flags and --out roots, and a file round trip.
   No network (a stubbed fetch for --issue), temp files only. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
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
