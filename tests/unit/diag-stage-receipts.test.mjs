// Stage receipts for js-debugger smoke/session helpers and gfx census arms (#8035 / #7946).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import {
  DIAG_STAGE_RECEIPT_SCHEMA,
  DiagStageReceipt,
  diagChromiumIdentity,
} from "../../tools/mcp/js-debugger-session.mjs";

function tmpReceipt(name) {
  return path.join(mkTmpDir("diag-stage-"), `${name}.json`);
}

test("DiagStageReceipt records source, stages, exit status and last completed stage", () => {
  const outPath = tmpReceipt("ok");
  const receipt = new DiagStageReceipt({
    arm: "unit",
    outPath,
    chromium: { source: "test-fixture", executable: null, version: null },
    adapter: { vendor: "test", verdict: "software" },
  });
  receipt.complete("launch");
  receipt.complete("attach");
  receipt.setChromiumVersion("unit-136");
  const body = receipt.finish(0);
  assert.equal(body.schemaVersion, DIAG_STAGE_RECEIPT_SCHEMA);
  assert.equal(body.arm, "unit");
  assert.equal(body.exitStatus, 0);
  assert.equal(body.lastCompletedStage, "attach");
  assert.equal(body.chromium.version, "unit-136");
  assert.equal(body.chromium.source, "test-fixture");
  const fromDisk = JSON.parse(fs.readFileSync(outPath, "utf8"));
  assert.deepEqual(fromDisk.stages.map((r) => r.stage), ["launch", "attach"]);
});

test("injected failure path keeps the last completed stage and non-zero exit", () => {
  const outPath = tmpReceipt("fail");
  const receipt = new DiagStageReceipt({ arm: "unit", outPath });
  receipt.complete("mcp-init");
  receipt.recordFailure("cdp-attach", "endpoint timeout");
  const body = receipt.finish(124);
  assert.equal(body.lastCompletedStage, "mcp-init");
  assert.equal(body.exitStatus, 124);
  assert.equal(body.stages.at(-1).ok, false);
  assert.ok(body.stages.at(-1).error.includes("endpoint timeout"));
});

test("deadline path records deadline flag without a browser", () => {
  const outPath = tmpReceipt("deadline");
  const receipt = new DiagStageReceipt({ arm: "gfx-probe", outPath });
  receipt.complete("boot");
  receipt.recordDeadline("soft-present", "whole attempt");
  const body = receipt.finish(1);
  assert.equal(body.lastCompletedStage, "boot");
  assert.equal(body.stages.at(-1).deadline, true);
  assert.ok(body.stages.at(-1).error.includes("presentation wall deadline exceeded"));
});

test("diagChromiumIdentity carries caller-supplied Chromium source metadata", () => {
  const id = diagChromiumIdentity("136.0.0", { source: "browsers.json:1243", executable: "/opt/pw/chromium" });
  assert.equal(id.source, "browsers.json:1243");
  assert.equal(id.executable, "/opt/pw/chromium");
  assert.equal(id.version, "136.0.0");
});