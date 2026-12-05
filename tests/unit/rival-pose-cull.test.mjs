// Rival body pose is draw-only (#7885 m7): poseBody (basisMat plus pitch/roll)
// for a non-anchor sits after the side-frustum continue. The haze anchor is
// posed and marked before that continue so an off-screen car still refreshes
// the plume (#4751). Skid marks, the attitude spring and the FieldLod-off
// caster stay on the earlier path. Source order — the continue is the skip.
// Run: node --test tests/unit/rival-pose-cull.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { read } from "../helpers/root.mjs";
import { GAME_REL } from "../helpers/game-source.mjs";

test("a side-frustum continue skips the rival body pose", () => {
  const src = read(GAME_REL);
  const start = src.indexOf("for (const c of cars)");
  const end = src.indexOf("CarMesh.flushTailGlows");
  const loop = src.slice(start, end);
  const at = (s) => loop.indexOf(s);
  const cull = at("if (_out) continue;");
  const latePose = at("if (c !== hazeAnchor) poseBody(");
  const earlyPose = at("if (c === hazeAnchor) poseBody(");
  const mark = at("if (c === hazeAnchor) haze.mark(c, tmpMat);");
  const ground = at("basisMat(_groundR, _groundU, _groundF, tmpP, _groundMat);");
  const spring = at("bodyAttitude.update(");
  const marks = at("carFx.marks(");
  const caster = at("if (!FieldLod.on) shadowPass.pushCaster");
  const posedCaster = at("if (FieldLod.on) shadowPass.pushCaster");
  assert.ok(cull > 0 && latePose > cull, "a culled rival never reaches the body pose");
  assert.ok(earlyPose > 0 && earlyPose < cull && mark > earlyPose && mark < cull, "the haze anchor is posed and marked before the cull");
  assert.ok(ground > 0 && ground < cull && spring < cull && marks < cull && caster < cull && posedCaster > cull && posedCaster < latePose,
    "ground basis, spring, marks and the FieldLod-off caster stay before the continue; the FieldLod caster stays before the late pose");
  const fnAt = src.indexOf("function poseBody(");
  const fn = src.slice(fnAt, src.indexOf("const MAT_IDENT", fnAt));
  assert.ok(fn.includes("basisMat(tmpR, tmpU, tmpF, tmpP, tmpMat);") && fn.includes("Math.cos(_baPitch)"),
    "poseBody is the pitch/roll basis build a culled non-anchor skips");
});
