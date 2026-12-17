import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { crc32 } from "node:zlib";
import sharp from "sharp";
import { buildSurveyGallery, galleryEntries, publishHint } from "../../tools/shot/shot-gallery.cjs";
import { captureIdentity } from "../../tools/lib/survey-scenarios.mjs";
import { pngBytesProblem } from "../../tools/lib/track-shot-survey.mjs";
import {
  canonicalSurveyOutput,
  normalizeSurveyRequest,
  runSurvey,
} from "../../tools/shot/lib/survey-runner.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { ROOT } from "../helpers/root.mjs";

// Scratch dirs live under the ignored artifacts/ tree, never the system tmp (AGENTS.md).
const TMP_BASE = (() => {
  const d = path.join(ROOT, "artifacts", "tmp");
  fs.mkdirSync(d, { recursive: true });
  return d;
})();

// The fake host both REAL entry points load: the CLI through APEX_SURVEY_HOST_MODULE (tools/shot/shot-survey.mjs),
// the MCP handler through ctx.surveyHost (tools/mcp/apex-extras.mjs). Written under artifacts/tmp, one file per run.
const FAKE_HOST_SRC = `
import fs from "node:fs";
import path from "node:path";
export default function fakeHost({ outRoot }) {
  const failNames = (process.env.APEX_FAKE_FAIL || "").split(",").filter(Boolean);
  let lost = false;
  return {
    async sessionFor(track, dir) {
      return {
        boot: { ready: true, diagnostics: { renderer: "test" } },
        record: { ready: true, reusedSession: false },
        async send(cmd) {
          if (lost) throw new Error("an operation was sent after the game document was lost");
          if (cmd.sheet) return { ok: true, png: path.join(dir, cmd.sheet + ".png") };
          if (cmd.track) return { ok: true };
          if (cmd.shot === process.env.APEX_FAKE_DOCUMENT_LOSS) {
            lost = true;
            return { ok: false, error: "Game document lost: first-frame timeout", code: "game_document_lost" };
          }
          if (failNames.includes(cmd.shot)) return { ok: false, error: "injected failure" };
          const png = path.join(dir, cmd.shot + ".png");
          fs.writeFileSync(png, "png");
          return { ok: true, png, spread: 20, kb: 120, timings: { ms: 1 }, frame: 2, track: "monza" };
        },
        async close() {},
      };
    },
    async close() {
      if (process.env.APEX_FAKE_CLEANUP_FAIL === "1") throw new Error("browser still running");
    },
    log() {},
  };
}
`;

const SPEC = { preset: "custom", fracs: [0.101, 0.104], cam: "orbit", label: "repro", panel: false, index: true };

/** Run the REAL CLI (tools/shot/shot-survey.mjs) with the fake host injected; returns {status, outRoot}. */
function runCli(root, name, { fail = [], fracs = SPEC.fracs, loseDocumentAt = "", cleanupFails = false } = {}) {
  const outRoot = path.join(root, name);
  const hostFile = path.join(root, `${name}-host.mjs`);
  fs.writeFileSync(hostFile, FAKE_HOST_SRC);
  const r = spawnSync(process.execPath, ["tools/shot/shot-survey.mjs", "--tracks", "monza", "--preset", "custom", "--backend", "webgl2",
    "--fracs", fracs.join(","), "--plan-json", JSON.stringify({ cam: SPEC.cam }), "--label", SPEC.label, "--no-panel", "--out", outRoot], {
    cwd: ROOT, encoding: "utf8", timeout: 60000,
    env: { ...cleanEnv(), APEX_SURVEY_HOST_MODULE: hostFile, APEX_FAKE_FAIL: fail.join(","),
      APEX_FAKE_DOCUMENT_LOSS: loseDocumentAt, APEX_FAKE_CLEANUP_FAIL: cleanupFails ? "1" : "" },
  });
  return { status: r.status, outRoot, stderr: r.stderr };
}

/** Run the REAL MCP handler (createExtras → apex_shot_survey) with the same fake host injected via ctx.surveyHost. */
async function runMcp(root, name, { fail = [], fracs = SPEC.fracs, loseDocumentAt = "", cleanupFails = false } = {}) {
  const outRoot = path.join(root, name);
  const hostFile = path.join(root, `${name}-host.mjs`);
  fs.writeFileSync(hostFile, FAKE_HOST_SRC);
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const toolResult = (value, { isError = false } = {}) => ({
    content: [{ type: "text", text: JSON.stringify(value) }], ...(isError || value.ok === false ? { isError: true } : {}),
  });
  const refuse = (error, message, fix) => toolResult({ ok: false, error, message, fix }, { isError: true });
  const before = new Set(process.listeners("exit"));
  const prevFail = process.env.APEX_FAKE_FAIL;
  const prevLoss = process.env.APEX_FAKE_DOCUMENT_LOSS;
  const prevCleanup = process.env.APEX_FAKE_CLEANUP_FAIL;
  process.env.APEX_FAKE_FAIL = fail.join(",");
  process.env.APEX_FAKE_DOCUMENT_LOSS = loseDocumentAt;
  process.env.APEX_FAKE_CLEANUP_FAIL = cleanupFails ? "1" : "";
  try {
    const fake = (await import(`${hostFile}?${name}`)).default;
    const extras = createExtras({ ROOT, toolResult, refuse, acquireLock: () => null, releaseLock() {}, occupancyRefuse: () => null,
      assertSafeOut: (p) => p, knownCircuits: () => ["monza"], runSpawn: null, log() {}, mockMode: () => false,
      surveyHost: ({ outRoot: o }) => fake({ outRoot: o }) });
    const args = { track: "monza", ...SPEC, fracs, backend: "webgl2", out: outRoot, async: false, image: false };
    const dry = await extras.handlers.apex_shot_survey({ ...args, dryRun: true });
    const res = await extras.handlers.apex_shot_survey(args);
    return { body: JSON.parse(res.content[0].text), dry: JSON.parse(dry.content[0].text), outRoot };
  } finally {
    if (prevFail === undefined) delete process.env.APEX_FAKE_FAIL; else process.env.APEX_FAKE_FAIL = prevFail;
    if (prevLoss === undefined) delete process.env.APEX_FAKE_DOCUMENT_LOSS; else process.env.APEX_FAKE_DOCUMENT_LOSS = prevLoss;
    if (prevCleanup === undefined) delete process.env.APEX_FAKE_CLEANUP_FAIL; else process.env.APEX_FAKE_CLEANUP_FAIL = prevCleanup;
    for (const l of process.listeners("exit")) if (!before.has(l)) process.removeListener("exit", l);
  }
}

test("#1983: a fixture with colliding names keeps distinct gallery entries", () => {
  const shots = [
    { name: "repro-10-orbit", frac: 0.101, cam: "orbit" },
    { name: "repro-10-orbit", frac: 0.104, cam: "orbit" },
  ];
  const entries = galleryEntries(shots);
  assert.equal(entries.length, 2);
  assert.notEqual(entries[0].cellId, entries[1].cellId);
  assert.notEqual(entries[0].image, entries[1].image);
  const dir = fs.mkdtempSync(path.join(TMP_BASE, "apex-gallery-collide-"));
  try {
    const built = buildSurveyGallery(dir, { track: "monza", label: "repro", shots, quiet: true });
    assert.equal(built.entries.length, 2);
    const html = fs.readFileSync(built.file, "utf8");
    assert.equal((html.match(/class="capture /g) || []).length, 2);
    assert.match(html, new RegExp(entries[0].image.replace(".", "\\.")));
    assert.match(html, new RegExp(entries[1].image.replace(".", "\\.")));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("#12848: a built gallery names the publish step, never just the local path", () => {
  const dir = path.join(process.cwd(), "artifacts", "Survey Monza_2");
  assert.equal(publishHint(dir),
    "next: hand over a URL, not this path: node tools/shot/publish-evidence.mjs --dir \"artifacts/Survey Monza_2\" --label survey-monza-2");
  assert.equal(publishHint("artifacts/--").split(" --label ")[1], "gallery");
});

test("#1982: the real CLI and the real MCP handler produce the same survey manifest", async () => {
  const cli = normalizeSurveyRequest({ tracks: "monza", ...SPEC });
  assert.equal(cli.plans.get("monza").shots.length, 2);
  assert.notEqual(cli.plans.get("monza").shots[0].name, cli.plans.get("monza").shots[1].name);

  const root = fs.mkdtempSync(path.join(TMP_BASE, "apex-survey-par-"));
  try {
    const c = runCli(root, "cli");
    assert.equal(c.status, 0, c.stderr);
    const m = await runMcp(root, "mcp");
    assert.equal(m.body.ok, true, JSON.stringify(m.body));
    assert.equal(m.dry.options.backend, "webgl2");
    for (const transport of [c, m]) {
      const session = JSON.parse(fs.readFileSync(path.join(transport.outRoot, "session.json"), "utf8"));
      assert.equal(session.backend, "webgl2");
    }
    const a = canonicalSurveyOutput(c.outRoot);
    const b = canonicalSurveyOutput(m.outRoot);
    assert.deepEqual(a, b);
    assert.equal(a.state, "done");
    assert.equal(a.shots.length, 2);
    assert.equal(new Set(a.srcs).size, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a lost game document preserves earlier shots and records remaining cells as unattempted", async (t) => {
  const fracs = [0.1, 0.2, 0.315];
  const { plans } = normalizeSurveyRequest({ track: "monza", ...SPEC, fracs });
  const [first, lost, remaining] = plans.get("monza").shots;
  const root = fs.mkdtempSync(path.join(TMP_BASE, "apex-survey-document-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const options = { fracs, loseDocumentAt: lost.name };
  const cli = runCli(root, "cli", options);
  const mcp = await runMcp(root, "mcp", options);
  assert.equal(cli.status, 1, cli.stderr);
  assert.equal(mcp.body.ok, false);
  assert.equal(mcp.body.unattempted, 1);
  for (const { outRoot } of [cli, mcp]) {
    const findings = JSON.parse(fs.readFileSync(path.join(outRoot, "findings.json"), "utf8"));
    assert.equal(findings.failed, 1);
    assert.deepEqual(findings.failures.map(({ name, error }) => [name, error]), [[lost.name, "Game document lost: first-frame timeout"]]);
    assert.deepEqual(findings.shots.map(({ name }) => name), [first.name]);
    assert.deepEqual(findings.unattempted.map(({ name }) => name), [remaining.name]);
  }
  const afterFailedCleanup = runCli(root, "cleanup-failed", { ...options, cleanupFails: true });
  const terminal = JSON.parse(fs.readFileSync(path.join(afterFailedCleanup.outRoot, "progress.json"), "utf8"));
  assert.equal(afterFailedCleanup.status, 1, afterFailedCleanup.stderr);
  assert.equal(terminal.state, "failed");
  assert.equal(terminal.cleanupError, "browser still running");
  const retained = JSON.parse(fs.readFileSync(path.join(afterFailedCleanup.outRoot, "findings.json"), "utf8"));
  assert.equal(retained.failures[0].error, "Game document lost: first-frame timeout");
  const failedMcp = await runMcp(root, "mcp-cleanup-failed", { ...options, cleanupFails: true });
  const mcpTerminal = JSON.parse(fs.readFileSync(path.join(failedMcp.outRoot, "progress.json"), "utf8"));
  assert.deepEqual([failedMcp.body.ok, failedMcp.body.cleanupError, mcpTerminal.state, mcpTerminal.cleanupError],
    [false, "browser still running", "failed", "browser still running"]);
});

test("#1982: a failed shot is a failed manifest for both real transports", async () => {
  const spec = normalizeSurveyRequest({ track: "monza", ...SPEC, fracs: [0.1, 0.5] });
  const failName = spec.plans.get("monza").shots[1].name;
  const root = fs.mkdtempSync(path.join(TMP_BASE, "apex-survey-fail-"));
  try {
    const c = runCli(root, "cli", { fail: [failName], fracs: [0.1, 0.5] });
    assert.equal(c.status, 1, "the CLI exits non-zero when a shot failed");
    const m = await runMcp(root, "mcp", { fail: [failName], fracs: [0.1, 0.5] });
    assert.equal(m.body.ok, false);
    const a = canonicalSurveyOutput(c.outRoot);
    const b = canonicalSurveyOutput(m.outRoot);
    assert.deepEqual(a, b);
    assert.equal(a.state, "failed");
    assert.equal(a.ok, false);
    assert.equal(a.failed, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("resume preserves quality only for the image bound to its capture receipt", async (t) => {
  const outRoot = fs.mkdtempSync(path.join(TMP_BASE, "apex-survey-quality-"));
  t.after(() => fs.rmSync(outRoot, { recursive: true, force: true }));
  const track = "monza";
  const spec = { ...normalizeSurveyRequest({ track, ...SPEC }), outRoot,
    source: { revision: "fixture" }, gpu: "swiftshader" };
  const [dim, healthy] = spec.plans.get(track).shots;
  const image = (background) => sharp({ create: { width: 16, height: 16, channels: 3, background } }).png().toBuffer();
  const original = await image("#111111");
  const replacement = await image("#55aa00");
  const requests = [];
  const host = { async sessionFor() {
    return { async send({ shot }) {
      requests.push(shot);
      const png = path.join(outRoot, `${shot}.png`);
      fs.writeFileSync(png, original);
      return { ok: true, png, spread: shot === dim.name ? 1 : 20, kb: shot === dim.name ? 50 : 120, timings: { ms: 3 } };
    } };
  } };
  const readFindings = () => JSON.parse(fs.readFileSync(path.join(outRoot, "findings.json"), "utf8"));
  const readQuality = ({ spread, kb, timings, flags }) => ({ spread, kb, timings, flags });
  assert.equal((await runSurvey(spec, host)).hardFail, false);
  const fresh = readFindings();
  assert.equal(fresh.flagged, 1);
  assert.deepEqual(fresh.shots[0].flags, ["low_spread", "near_blank", "tiny_png"]);
  assert.deepEqual(fresh.shots[1].flags, []);
  const dimPath = fresh.shots[0].png;
  const digest = createHash("sha256").update(original).digest("hex");
  assert.equal(JSON.parse(fs.readFileSync(dimPath + ".capture.json", "utf8")).imageSha256, digest);

  const noSession = { sessionFor() { assert.fail("matching images should resume without starting a session"); } };
  assert.equal((await runSurvey({ ...spec, resume: true }, noSession)).hardFail, false);
  const resumed = readFindings();
  assert.equal(resumed.flagged, fresh.flagged);
  assert.deepEqual(resumed.shots.map(readQuality), fresh.shots.map(readQuality));
  assert.ok(resumed.shots.every(({ resumed }) => resumed));
  assert.deepEqual(fs.readFileSync(dimPath), original);

  fs.writeFileSync(dimPath, replacement);
  requests.length = 0;
  assert.equal((await runSurvey({ ...spec, resume: true }, host)).hardFail, false);
  assert.deepEqual(requests, [dim.name]);
  assert.deepEqual(readFindings().shots.map(({ name, resumed }) => [name, Boolean(resumed)]), [[dim.name, false], [healthy.name, true]]);
  assert.deepEqual(fs.readFileSync(dimPath), original);
});

test("preview resume repairs corrupt JPEGs and builds a panel with every captured cell", async (t) => {
  const outRoot = fs.mkdtempSync(path.join(TMP_BASE, "apex-survey-resume-"));
  t.after(() => fs.rmSync(outRoot, { recursive: true, force: true }));
  const track = "portimao";
  const { tracks, plans } = normalizeSurveyRequest({ track, ...SPEC, fracs: [0.2, 0.315] });
  const [first, second] = plans.get(track).shots;
  const spec = {
    tracks, plans, outRoot, resume: true, wantPanel: true, wantIndex: true,
    profile: "preview", backend: "webgl2", seed: 2391, source: { revision: "fixture" }, gpu: "swiftshader",
  };
  const jpeg = await sharp({ create: { width: 640, height: 360, channels: 3, background: "#275172" } }).jpeg().toBuffer();
  for (const [shot, bytes] of [[first, jpeg.subarray(0, -2)], [second, jpeg]]) {
    const file = path.join(outRoot, shot.name + ".jpg");
    const { source, profile, seed, gpu, backend } = spec;
    fs.writeFileSync(file, bytes);
    fs.writeFileSync(file + ".capture.json", JSON.stringify({ identity: captureIdentity({ source, track, shot, profile, seed, gpu, backend }) }));
  }
  const requested = [];
  const host = {
    async sessionFor() {
      return { async send({ shot }) {
        assert.equal(shot, first.name);
        requested.push(shot);
        const png = path.join(outRoot, shot + ".jpg");
        fs.writeFileSync(png, jpeg);
        return { ok: true, png, spread: 25, kb: 29 };
      } };
    },
  };
  const { hardFail, trackResults: [record] } = await runSurvey(spec, host);
  assert.equal(hardFail, false);
  assert.deepEqual(requested, [first.name]);
  assert.deepEqual(record.shots.map((s) => [s.name, Boolean(s.resumed)]), [[first.name, false], [second.name, true]]);
  assert.deepEqual(record.shots.map((s) => s.flags), [[], ["quality_unverified"]], "legacy receipts do not imply clean quality");
  assert.equal((await sharp(record.panel).metadata()).width, 750);
  assert.deepEqual(fs.readFileSync(path.join(outRoot, first.name + ".jpg")), jpeg);

  fs.rmSync(record.panel);
  const fullResume = await runSurvey(spec, { sessionFor() { assert.fail("completed cells should not boot another session"); } });
  assert.equal((await sharp(fullResume.trackResults[0].panel).metadata()).width, 750);
});

test("PNG resume decodes image data and a colliding panel cannot overwrite a capture", async (t) => {
  function chunk(type, data) {
    const body = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(640, 0);
  header.writeUInt32BE(360, 4);
  header[8] = 8;
  header[9] = 2;
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = chunk("IHDR", header);
  const iend = chunk("IEND", Buffer.alloc(0));
  assert.match(pngBytesProblem(Buffer.concat([signature, ihdr, iend])), /IDAT/);
  const broken = Buffer.concat([signature, ihdr, chunk("IDAT", Buffer.from([1, 2, 3])), iend]);
  assert.equal(pngBytesProblem(broken), null, "CRC-correct chunks do not prove that image data decodes");

  const outRoot = fs.mkdtempSync(path.join(TMP_BASE, "apex-survey-png-resume-"));
  t.after(() => fs.rmSync(outRoot, { recursive: true, force: true }));
  const track = "portimao";
  const shots = [{ name: "panel", frac: 0.2 }, { name: "valid", frac: 0.315 }];
  const planned = normalizeSurveyRequest({ track, preset: "custom", shots, sheetName: "panel", resume: true });
  const valid = await sharp({ create: { width: 640, height: 360, channels: 3, background: "orange" } }).png().toBuffer();
  const { profile, seed } = planned;
  const source = { revision: "fixture" }, gpu = "swiftshader";
  for (const [shot, bytes] of planned.plans.get(track).shots.map((shot, i) => [shot, i ? valid : broken])) {
    const file = path.join(outRoot, shot.name + ".png");
    fs.writeFileSync(file, bytes);
    fs.writeFileSync(file + ".capture.json", JSON.stringify({ identity: captureIdentity({ source, track, shot, profile, seed, gpu }) }));
  }
  const requested = [], warnings = [];
  const { trackResults: [record] } = await runSurvey({ ...planned, source, gpu, outRoot }, {
    async sessionFor() {
      return { async send({ shot }) {
        requested.push(shot);
        const png = path.join(outRoot, shot + ".png");
        fs.writeFileSync(png, valid);
        return { ok: true, png };
      } };
    },
    log(line) { warnings.push(line); },
  });
  assert.deepEqual(requested, ["panel"]);
  assert.equal(record.captured, 2);
  assert.equal(record.shots[1].resumed, true);
  assert.equal(record.panel, null);
  assert.deepEqual(fs.readFileSync(path.join(outRoot, "panel.png")), valid);
  assert.match(warnings.join(""), /panel failed: .*overwrite.*capture/i);
});

test("cleanup failure keeps the document-loss reason and reports unattempted cells", async (t) => {
  const outRoot = fs.mkdtempSync(path.join(TMP_BASE, "apex-survey-cleanup-"));
  t.after(() => fs.rmSync(outRoot, { recursive: true, force: true }));
  const { tracks, plans } = normalizeSurveyRequest({ tracks: ["portimao", "bahrain"], ...SPEC, fracs: [0.2, 0.315] });
  const spec = { tracks, plans, outRoot, wantIndex: true };
  let boots = 0;
  const originalError = "Game document lost: first-frame timeout";
  const host = {
    async sessionFor() {
      boots++;
      return { async send() { return { ok: false, error: originalError, code: "game_document_lost" }; } };
    },
    async close() { throw new Error("browser still running"); },
  };
  const run = await runSurvey(spec, host);
  assert.equal(boots, 1);
  assert.equal(run.hardFail, true);
  assert.equal(run.cleanupError, "browser still running");
  assert.equal(run.trackResults[0].failures[0].error, originalError);
  assert.equal(run.trackResults[1].unattempted.length, 2);
  assert.match(fs.readFileSync(run.compareIndex, "utf8"), /0 captured · 0 failed · 2 unattempted/);
});
