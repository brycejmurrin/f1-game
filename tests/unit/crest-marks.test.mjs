// Team marks: shape, size, colour and contrast — all without a browser.
//
// This suite exists because nothing asserted ANYTHING about the team emblems
// and the shipped ones were unreadable. assets/logos/haas.png was a traced blob
// with the H's counter-shapes filled in; audi.png was four filled circles where
// the rings should be; four more marks were near-white and one near-black, so
// each read on exactly one kind of background. Every one of those is a
// measurable property, and none of them was measured.
//
// The measurements come from tools/car/crest-sweep.mjs, which replays the real
// crest code against a recording 2D context. See that file for how.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { loadCrests, replay, cssOf } from "../../tools/car/crest-sweep.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

import { ROOT } from "../helpers/root.mjs";
const { LiveryTex: LT, Teams, Liveries, RecCtx } = loadCrests();

// No crest paints a colour outside its palette. (This once allowed three national-flag
// colours for EVERY crest; measured against the shipped roster none paints one, so the
// allowance only hid a stray red/white/green fill. A crest that needs a fixed colour
// has to name its team here.)
const HARDCODED_OK = new Map();   // team id -> Set of css colours that team's crest may hardcode

const SIZES = [
  ["cover", LT.REGIONS.crest, false],
  ["badge", LT.REGIONS.finBadge, true],
];

// The paints a mark can land on, as buildAtlas hands them over. The cover gets
// BOTH c1 and c2: drawTailGraphic washes that region with an alpha gradient of
// stripe||c2, so the background runs between them across the panel — the same
// pair INKED_FOR declares in parts-livery-contrast.spec.js.
function fieldsFor(liv, bare) {
  // THE SURFACE THE MARK ACTUALLY LANDS ON. The crown case used to score
  // against [c1, c2] — the pair from when the crown carried a c2 tail wash.
  // That wash is gone (every SPINE TOP stands on bare paint), so c2 was a
  // PHANTOM field: Aston's lime wings "failed" 1.00 on a lime the crown never
  // touches, Williams' white W "failed" on a white c2 while reading 18:1 on
  // its black cover. Score the ENGINE COVER (cover || c1), which is what
  // buildAtlas hands markPalette for the crown and the flank. The badge case
  // is the fin plate, as before.
  return bare ? [(liv && liv.fin) || (liv && liv.c2)] : [(liv && (liv.cover || liv.c1))];
}
function paletteFor(id, liv, bare) {
  const field = fieldsFor(liv, bare);
  return { P: LT.markPalette(id, liv, field, bare), field };
}
// The replay is the cost (every team x 2 sizes), and seven tests walk it: run it once.
let CASES = null;
function cases() {
  if (CASES) return CASES;
  CASES = [];
  for (const team of Teams.LIST) {
    const liv = Liveries.forTeam(team)[0];      // the team's own livery
    for (const [name, R, bare] of SIZES) {
      const { P } = paletteFor(team.id, liv, bare);
      CASES.push({ team, liv, name, R, bare, P, m: replay(LT, team.id, R, P, bare) });
    }
  }
  return CASES;
}
function every(fn) { for (const c of cases()) fn(c); }

test("every team on the roster has a vector crest", () => {
  // Not `>= 11`, which passes vacuously when a team is renamed. "custom" is the
  // one id that legitimately has none: it draws crestGeneric plus whatever
  // emblem the player uploaded.
  const missing = Teams.LIST.map((t) => t.id).filter((id) => id !== "custom" && !LT.CRESTS[id]);
  // length, not deepEqual: Teams comes out of a vm context, so its arrays carry
  // that realm's Array.prototype and deepStrictEqual fails on two EMPTY arrays.
  // The mirror of that trap bites harder — a cross-realm notDeepEqual passes
  // vacuously — so every comparison in this file is on a scalar or a string.
  assert.equal(missing.length, 0, "teams with no CRESTS entry: " + missing.join(", "));
});

test("every crest takes the same five arguments", () => {
  // Catches a half-migrated function still declared (ctx, R, ink, accent):
  // it would run, silently paint with `undefined`, and pass every other test.
  for (const [id, fn] of Object.entries(LT.CRESTS))
    assert.equal(fn.length, 5, id + " has arity " + fn.length + ", expected (ctx, R, P, bare, teamId)");
});

test("no crest paints outside its fit box", () => {
  // REGIONS.crest ends at x 470 and titleA starts at 500: 30 px of gutter and
  // no more. Williams used to reach x 1.055 of the box.
  every(({ team, name, m }) => {
    const b = m.bbox, w = `${team.id} ${name}`;
    assert.ok(b.x0 >= -0.02 && b.x1 <= 1.02, `${w} bleeds in x: ${b.x0.toFixed(3)}..${b.x1.toFixed(3)}`);
    assert.ok(b.y0 >= -0.02 && b.y1 <= 1.02, `${w} bleeds in y: ${b.y0.toFixed(3)}..${b.y1.toFixed(3)}`);
  });
});

test("every crest fills its box", () => {
  // The rule is about the DOMINANT axis only, and deliberately so. Half these
  // marks are wide by nature — Audi's four rings are a 3.6:1 lockup, Red Bull's
  // two facing bulls 2.6:1, Aston's spread wings 4:1 — and an earlier version of
  // this test demanded 0.55 in the minor axis too, which is a demand that the
  // real proportions be wrong. What actually needs guarding is that a mark uses
  // the space it has in the direction it runs, and that it is not a hairline;
  // the coverage floor below covers the second part.
  every(({ team, name, m }) => {
    const w = `${team.id} ${name}`, major = Math.max(m.bbox.w, m.bbox.h), minor = Math.min(m.bbox.w, m.bbox.h);
    assert.ok(major >= 0.88, `${w} spans only ${major.toFixed(3)} in its dominant axis`);
    assert.ok(minor >= 0.20, `${w} is a hairline: ${minor.toFixed(3)} in its minor axis`);
  });
});

test("no limb is thinner than the smallest size the atlas ships at", () => {
  // STROKE_MIN is 1.9 px at the 34 px fit box the mobile-AI fin badge gets.
  every(({ team, name, m }) => {
    if (m.minStroke == null) return;
    assert.ok(m.minStroke >= LT.STROKE_MIN - 1e-6,
      `${team.id} ${name} strokes at ${m.minStroke.toFixed(4)} of the box, floor ${LT.STROKE_MIN}`);
  });
});

test("lettering is floored, and absent from the fin badge", () => {
  // Racing Bulls drew "RB" at 0.2 of the box unconditionally: 7 px on the
  // desktop badge, 2.7 px on the mobile-AI cover. Text inside a mark is also a
  // portability hazard — headless SwiftShader and a phone metric fonts
  // differently — so the badge carries none at all.
  every(({ team, name, bare, m }) => {
    if (bare) assert.equal(m.fonts.length, 0, `${team.id} badge draws text: ${m.fonts.map((f) => f.text)}`);
    for (const f of m.fonts)
      assert.ok(f.rel >= LT.TEXT_MIN - 1e-6,
        `${team.id} ${name} sets "${f.text}" at ${f.rel.toFixed(3)}, floor ${LT.TEXT_MIN}`);
  });
});

test("a crest paints only palette colours", () => {
  // THE assertion that keeps this from rotting. Half these marks used to be
  // drawn in a baked BRAND constant reached through module-level state, so a
  // livery could recolour some of a crest and silently skip the rest.
  every(({ team, name, P, m }) => {
    const ok = new Set([cssOf(P.mark), cssOf(P.alt), cssOf(P.plate), cssOf(P.part),
                        cssOf(P.halo), ...(HARDCODED_OK.get(team.id) || [])]);
    for (const c of m.colours)
      assert.ok(ok.has(c), `${team.id} ${name} paints ${c}, which is not in its palette`);
  });
});

test("no crest uses alpha or a knockout", () => {
  // Behind the atlas is drawTailGraphic's gradient on the car and the lightbox
  // field in the garage. An alpha fill's effective colour is therefore
  // unprovable, and destination-out punches to a colour no palette controls.
  every(({ team, name, m }) => {
    for (const c of m.colours)
      assert.ok(!/rgba|hsla/.test(String(c)), `${team.id} ${name} paints with alpha: ${c}`);
    assert.equal(m.composite, null, `${team.id} ${name} sets globalCompositeOperation=${m.composite}`);
  });
});

test("no crest is a blob, and none is a smear", () => {
  // The haas.png failure, measured. Coverage is of the fit box; the upper bound
  // skips the backing plate, because a shield is not ink and counting it puts a
  // healthy mark at 0.65 where a genuinely filled-in one sits at 0.9.
  every(({ team, name, P, m }) => {
    const total = m.coverageAt(430), markOnly = m.coverageAt(430, cssOf(P.plate));
    const small = m.coverageAt(40);
    const w = `${team.id} ${name}`;
    // 0.10, not the 0.12 this started at. That number was picked when every
    // mark was a chunky hand-drawn shape; Red Bull's fin badge is two bulls
    // facing each other across an empty middle and inks 0.118, which is the
    // real mark, not a smear. The floor is here to catch a hairline.
    assert.ok(total >= 0.10, `${w} inks only ${total.toFixed(3)} of its box`);
    assert.ok(markOnly <= 0.62, `${w} inks ${markOnly.toFixed(3)} of its box — counters are closed`);
    assert.ok(Math.abs(small - total) / Math.max(total, 1e-6) <= 0.35,
      `${w} coverage moves ${total.toFixed(3)} -> ${small.toFixed(3)} between 430 px and 40 px`);
  });
});

test("a mark's COLOUR is never substituted; its LEGIBILITY is always asserted", () => {
  // Two promises that used to be one value. COLOUR: a player's TEAM LOGO and a
  // team's brand mark are authored, and paint as markBase with no substitute
  // and no outline nobody asked for. LEGIBILITY: still measured on every mark
  // — through the mark, an authored OUTLINE (logo3), a plate, or (for derived
  // marks only) the auto-halo. A PLAYER may paint white on white; the sheet
  // advises and never overrides. TEAM DATA may not: a shipped car's mark must
  // read on the car that ships it, and the fix is in teams.js (author logo3,
  // as the real W17's dark-rimmed star does), never in a hidden re-pick.
  const bad = [];
  let scored = 0, freeN = 0, derivedN = 0;
  for (const team of Teams.LIST) {
    for (const liv of Liveries.forTeam(team)) {
      const base = LT.markBase(team.id, liv);
      const cases = [
        ["cover", fieldsFor(liv, false), false],
        ["badge", fieldsFor(liv, true), true],
        ["garage-dark", [liv.c1.map((v) => v * 0.30)], false],
        ["garage-lit", [LT.inkOn([base])], false],
      ];
      for (const [where, fields, bare] of cases) {
        const P = LT.markPalette(team.id, liv, fields, bare);
        const under = P.under;
        scored++;
        if (P.freeMark || P.brandPair) {
          freeN++;
          if (!P.mark.every((v, i) => Math.abs(v - base[i]) < 1e-6))
            bad.push(`${team.id}/${liv.id}/${where} free mark ${P.mark.join()} != base ${base.join()}`);
          if (liv.logo && P.halo)
            bad.push(`${team.id}/${liv.id}/${where} auto-haloed authored logo`);
          // Team data (a brand mark on the team's own default) must still read —
          // on the surfaces the SHIPPED car has: a fin badge on a car with no
          // fin (seven of the eleven 2026 cars) is texels nothing samples; a player who
          // turns the fin on gets the sheet's advisory for their own picks.
          const shippedFin = (liv.finShape || "standard") !== "none";
          if (!liv.logo && !P.brandPair && (where !== "badge" || shippedFin)) for (const f of under) {
            const best = Math.max(LT.contrast(P.mark, f),
              P.outline ? LT.contrast(P.outline, f) : 0, P.halo ? LT.contrast(P.halo, f) : 0);
            if (best < LT.MARK_FLOOR)
              bad.push(`${team.id}/${liv.id}/${where} brand mark ${best.toFixed(2)} on ${f.join()} `
                + `— author logo3 in teams.js`);
          }
        } else if (!P.brandPair) {
          derivedN++;
          for (const f of under) {
            const best = Math.max(LT.contrast(P.mark, f), P.halo ? LT.contrast(P.halo, f) : 0);
            if (best < LT.MARK_FLOOR)
              bad.push(`${team.id}/${liv.id}/${where} mark+halo ${best.toFixed(2)} on ${f.join()}`);
          }
        }
        if (LT.contrast(P.alt, under[0]) < 2.0 ||
            LT.contrast(P.alt, P.mark) < 2.0)
          bad.push(`${team.id}/${liv.id}/${where} alt ${LT.contrast(P.alt, under[0]).toFixed(2)}` +
                   `/${LT.contrast(P.alt, P.mark).toFixed(2)}`);
        if (P.plate && !(LT.crestKeepsPlate(team.id) && P.brandPair) &&
            LT.contrast(P.plate, fields[0]) < 1.6)
          bad.push(`${team.id}/${liv.id}/${where} plate ${LT.contrast(P.plate, fields[0]).toFixed(2)}`);
      }
    }
  }
  assert.ok(scored > 400, "expected the full team x livery grid, scored " + scored);
  assert.ok(freeN > 0 && derivedN > 0, `expected both free and derived rows (free=${freeN} derived=${derivedN})`);
  assert.equal(bad.length, 0, `${bad.length} of ${scored} failed: ` + bad.slice(0, 8).join(" | "));
});

test("a team's own livery keeps its brand mark; any other livery recolours it", () => {
  // The whole point of the liv.id === "default" branch. Liveries.forTeam puts
  // the synthesized own-colours livery first.
  for (const team of Teams.LIST) {
    const all = Liveries.forTeam(team);
    const own = all[0], other = all.find((l) => l.id !== "default");
    if (!other) continue;
    assert.equal(own.id, "default", team.id + " own livery is not id 'default'");
    // join(), not notDeepEqual — see the realm note above: comparing two
    // vm-realm arrays for INEQUALITY would pass no matter what they hold.
    const a = LT.markBase(team.id, own).join(), b = LT.markBase(team.id, other).join();
    assert.notEqual(a, b,
      `${team.id} draws the same mark colour on "${own.id}" and "${other.id}"`);
  }
});

test("the roster no longer reaches for a logo PNG", () => {
  // The rework is undone by one person dropping a file back into assets/logos,
  // because the LOGOS[teamId] branch in buildAtlas still wins when one is there.
  // Cheap, exact, and the only thing that stops it.
  const src = fs.readFileSync(path.join(ROOT, "js/car/liverytex.js"), "utf8");
  // Quote-anchored: the comments in that file explain WHY the path is gone, and
  // a bare substring check would forbid saying so.
  assert.ok(!/["'`]assets\/logos\//.test(src), "liverytex.js still builds an assets/logos URL");
  for (const t of Teams.LIST) {
    if (t.id === "custom") continue;
    const f = path.join(ROOT, "assets/logos", t.id + ".png");
    assert.ok(!fs.existsSync(f), `${t.id}.png is back on disk and would override the vector crest`);
  }
});

test("an authored TEAM LOGO colour is painted exactly as selected", () => {
  // The editor's TEAM LOGO row writes liv.logo. markPalette used to overrule it
  // whenever it fell under MARK_FLOOR against the paint (or force a halo, or
  // substitute when no halo cleared). The colour picked is the colour painted —
  // no contrast floor, no auto-halo.
  const PICKS = [
    [0.97, 0.97, 0.98], [0.06, 0.06, 0.08], [1.00, 0.55, 0.00], [0.10, 0.80, 0.90],
    [0.55, 0.90, 0.20], [0.90, 0.20, 0.70], [0.90, 0.72, 0.20], [0.10, 0.16, 0.45],
  ];
  const bad = [];
  let scored = 0;
  for (const team of Teams.LIST) {
    for (const liv of Liveries.forTeam(team)) {
      for (const logo of PICKS) {
        for (const [where, bare] of [["cover", false], ["badge", true]]) {
          const L = { ...liv, logo };
          const P = LT.markPalette(team.id, L, fieldsFor(L, bare), bare);
          scored++;
          if (!P.mark.every((v, i) => Math.abs(v - logo[i]) < 1e-6))
            bad.push(`${team.id}/${liv.id}/${where} painted ${P.mark.join()} not ${logo.join()}`);
          if (P.halo)
            bad.push(`${team.id}/${liv.id}/${where} auto-haloed authored logo`);
        }
      }
    }
  }
  assert.ok(scored > 8000, "expected the full grid, scored " + scored);
  assert.equal(bad.length, 0, `${bad.length} authored colours overruled: ` + bad.slice(0, 6).join(" | "));
});

test("the LOGO DETAIL colour reaches the canvas on every mark, on both surfaces", () => {
  // One editor row, three destinations: a mark's second colour is a backing
  // plate (redbull, ferrari), a second painted layer (cadillac, haas, the
  // monogram box), or — for the seven single-colour silhouettes, Audi's four
  // rings among them — an outline that only exists once the player asks for
  // one. markPalette picks the slot; this asserts the colour actually lands in
  // PIXELS rather than merely in the palette object, which is a different
  // claim: haas resolved a perfectly good `alt` for the fin badge while
  // crestHaas was dropping the ring that would have painted it.
  const D = [1, 0.55, 0];          // nothing else in any palette resolves to it
  const want = cssOf(D);
  const paints = (teamId, liv, bare) => {
    const R = bare ? LT.REGIONS.finBadge : LT.REGIONS.crest;
    const fields = bare ? [(liv.fin || liv.c2)] : [liv.c1, liv.c2];
    const ctx = new RecCtx();
    LT.drawCrest(ctx, teamId, R, { palette: LT.markPalette(teamId, liv, fields, bare), bare });
    return ctx.ops.some((o) => o.style === want || o.shadow === want);
  };
  const dead = [];
  let rows = 0;
  for (const team of Teams.LIST) {
    // Only the marks that HAVE a LOGO DETAIL row (markSlots is the sheet's own
    // source of truth). A single-loop silhouette offers none: its only second
    // slot is the OUTLINE, which has its own row — and team data may author
    // that row (logo3), which would rightly outrank a legacy logo2 here.
    if (!LT.markSlots(team.id).some((slot) => slot.key === "logo2")) continue;
    rows++;
    for (const liv of Liveries.forTeam(team)) {
      for (const bare of [false, true]) {
        const where = `${team.id}/${liv.id}/${bare ? "badge" : "cover"}`;
        // The control: without the colour set, nothing may already be this
        // orange, or "it paints" would prove nothing at all.
        if (paints(team.id, liv, bare)) { dead.push(where + " painted D with logo2 UNSET"); continue; }
        if (!paints(team.id, { ...liv, logo2: D }, bare)) dead.push(where + " swallowed LOGO DETAIL");
      }
    }
  }
  assert.ok(rows >= 5, `expected the plated / layered marks to carry a LOGO DETAIL row, got ${rows}`);
  assert.deepEqual(dead, [], "a mark takes the second colour and paints nothing with it");
});

test("LOGO DETAIL is opt-in — an unset one leaves every shipped mark untouched", () => {
  // The outline slot adds a pass no mark had before. If it could fire without
  // the player asking, every crest in the game would change on this commit.
  for (const team of Teams.LIST) {
    for (const shipped of Liveries.forTeam(team)) {
      // Unset LOGO DETAIL, and no OUTLINE either — team data may author logo3.
      const liv = { ...shipped, logo2: undefined, logo3: undefined };
      for (const bare of [false, true]) {
        const fields = fieldsFor(liv, bare);
        const P = LT.markPalette(team.id, liv, fields, bare);
        assert.equal(P.outline, null, `${team.id}/${liv.id} outlines with no LOGO DETAIL set`);
      }
    }
  }
});

test("an UPLOADED emblem takes LOGO DETAIL as a rim, tinted or not", () => {
  // The custom team can upload its own mark, and that is the ONE logo path
  // that never reaches markPalette — arbitrary art has no second element to
  // recolour, so its second colour can only be an outline. This grid is not
  // reachable from Teams.LIST (the custom team is not in it), which is exactly
  // how the gap survived the census above: the palette guard cannot see a path
  // that has no palette.
  const OUT = [1, 0.55, 0], HALO = [0.97, 0.97, 0.98], TINT = [0.1, 0.8, 0.9];
  const img = { naturalWidth: 64, naturalHeight: 64, _avg: [0.5, 0.5, 0.5] };
  const shadows = (tint, halo, outline) => {
    const ctx = new RecCtx();
    LT.drawLogoImage(ctx, img, LT.REGIONS.crest, tint, halo, outline);
    return ctx.imageOps.map((o) => o.shadow);
  };
  for (const tint of [null, TINT]) {
    const label = tint ? "tinted" : "untinted";
    // The rim must be painted, and the final unshadowed draw must still land
    // on top of it — an outline that covers the mark is not an outline.
    const rim = shadows(tint, null, OUT);
    assert.ok(rim.includes(cssOf(OUT)), `${label}: LOGO DETAIL never painted`);
    assert.equal(rim[rim.length - 1], null, `${label}: the emblem itself is under its own rim`);
    // The halo used to be dropped on the tinted branch, which returned before
    // any halo pass existed — so a tinted emblem got no legibility rescue at
    // all, and the argument was accepted and ignored.
    const both = shadows(tint, HALO, OUT);
    assert.ok(both.includes(cssOf(HALO)), `${label}: the halo was accepted and ignored`);
    assert.ok(both.indexOf(cssOf(HALO)) < both.indexOf(cssOf(OUT)),
      `${label}: the rim must sit INSIDE the halo, as it does on a vector crest`);
    // Opt-in, here too.
    assert.deepEqual(shadows(tint, null, null), [null], `${label}: painted a rim nobody asked for`);
  }
});

test("an authored SAME-INK island is painted as selected and is opt-in", () => {
  // `part` is a shape the trace found to share no pixel with the rest of its
  // layer — Racing Bulls' bull beside its RB letters. LOGO DETAIL is a free
  // pick: the colour lands exactly, no auto-halo.
  const { LiveryTex: LT, Teams, Liveries } = loadCrests();
  const PICKS = [[1, 0.55, 0], [0.1, 0.1, 0.12], [0.95, 0.95, 0.96],
                 [0.8, 0.1, 0.12], [0.15, 0.5, 0.9], [0.5, 0.5, 0.5]];
  const bad = [], unset = [];
  let scored = 0;
  for (const team of Teams.LIST) {
    for (const liv of Liveries.forTeam(team)) {
      for (const field of [[0.1, 0.1, 0.12], [0.9, 0.9, 0.92], [0.8, 0.1, 0.1]]) {
        for (const bare of [false, true]) {
          if (LT.markPalette(team.id, liv, field, bare).part !== null)
            unset.push(`${team.id}/${liv.id}`);
          for (const pick of PICKS) {
            const P = LT.markPalette(team.id, { ...liv, logo2: pick }, field, bare);
            if (!P.part) continue;
            scored++;
            if (!P.part.every((v, i) => Math.abs(v - pick[i]) < 1e-6))
              bad.push(`${team.id}/${liv.id} part ${P.part.join()} != ${pick.join()}`);
            if (P.halo)
              bad.push(`${team.id}/${liv.id} auto-haloed authored LOGO DETAIL`);
          }
        }
      }
    }
  }
  assert.deepEqual(unset, [], "an unset LOGO DETAIL left a same-ink island painted");
  assert.ok(scored > 0,
    "no mark has a `part` island, so this test scored nothing — if the crest " +
    "data lost its per-island roles, that is the bug, not this assertion");
  assert.deepEqual(bad, [], "an authored same-ink island was overruled");
});

test("every mark row the editor offers paints a shape, and no row is a duplicate", () => {
  // The editor asks LiveryTex.markSlots what to name each picker and which
  // livery key it writes. A row whose colour never reaches the canvas is a dead
  // picker; a row whose LABEL names a shape the mark does not have is worse,
  // and is what this file was opened for — "SUN DISC" painted the traced union
  // of the sun and both bulls, so the picker moved an outline and the sun was
  // never there at all.
  const D = [1, 0.55, 0];             // nothing else in any palette resolves to it
  const want = cssOf(D);
  const paints = (teamId, liv, bare) => {
    const R = bare ? LT.REGIONS.finBadge : LT.REGIONS.crest;
    const fields = bare ? [(liv.fin || liv.c2)] : [liv.c1, liv.c2];
    const ctx = new RecCtx();
    LT.drawCrest(ctx, teamId, R, { palette: LT.markPalette(teamId, liv, fields, bare), bare });
    return ctx.ops.some((o) => o.style === want || o.shadow === want);
  };
  const dead = [];
  for (const team of Teams.LIST.concat([{ id: "custom" }])) {
    const rows = LT.markSlots(team.id);
    const keys = rows.map((r) => r.key);
    assert.equal(keys[0], "logo", `${team.id} does not lead with the dominant shape`);
    assert.equal(keys[keys.length - 1], "logo3", `${team.id} does not end with the outline`);
    assert.equal(new Set(keys).size, keys.length, `${team.id} offers the same key twice`);
    assert.equal(new Set(rows.map((r) => r.label)).size, keys.length,
      `${team.id} offers two rows under one label: ${rows.map((r) => r.label).join(", ")}`);
    for (const r of rows) assert.ok(/^[A-Z0-9 &]+$/.test(r.label), `${team.id} label "${r.label}"`);
    // Teams.LIST has no "custom" entry and Liveries.forTeam needs a real team,
    // so the uploaded-emblem team is checked for its ROWS only — the pixels of
    // that path are the drawLogoImage test below.
    if (!Teams.LIST.includes(team)) continue;
    for (const liv of Liveries.forTeam(team)) {
      for (const bare of [false, true]) {
        for (const r of rows) {
          // `logo` is the DOMINANT shape. An unreadable DERIVED colour is still
          // floored; an authored TEAM LOGO pick is kept as selected (see the
          // authored-colour test). Reachability for logo2/logo3 is below.
          if (r.key === "logo") continue;
          const where = `${team.id}/${liv.id}/${bare ? "badge" : "cover"} ${r.label}`;
          if (paints(team.id, liv, bare)) { dead.push(where + " painted D unset"); continue; }
          if (!paints(team.id, { ...liv, [r.key]: D }, bare)) dead.push(where + " painted nothing");
        }
      }
    }
  }
  assert.deepEqual(dead.slice(0, 8), [], `${dead.length} dead editor rows`);
});

test("Red Bull's SUN DISC is a disc, on the car and on the fin badge", () => {
  // The report this file's last round produced: "the sun disk isn't actually
  // the sun, it seems to change the outline". It was true. Layer 0 of the trace
  // is the whole gold-cluster MASK — the union of the sun and both bulls — so
  // the SUN DISC colour painted a rim and no sun. The disc is authored geometry
  // now (LiveryTex.CREST_DISC), and this asserts it is round: every point of
  // the op equidistant from its own centroid. A silhouette fails that by a mile.
  const D = [1, 0.55, 0], want = cssOf(D);
  const liv = Liveries.forTeam(Teams.LIST.find((t) => t.id === "redbull"))[0];
  for (const bare of [false, true]) {
    const R = bare ? LT.REGIONS.finBadge : LT.REGIONS.crest;
    const fields = bare ? [(liv.fin || liv.c2)] : [liv.c1, liv.c2];
    const ctx = new RecCtx();
    LT.drawCrest(ctx, "redbull", R, { palette: LT.markPalette("redbull", { ...liv, logo2: D }, fields, bare), bare });
    const w = bare ? "badge" : "cover";
    // drawCrest replays the whole mark under a shadow for the halo and outline
    // passes, so one disc per pass is expected — every one of them has to be a
    // circle, or something else in the crest is wearing the sun's colour.
    const disc = ctx.ops.filter((o) => o.style === want);
    assert.ok(disc.length >= 1, `${w}: nothing painted in the SUN DISC colour`);
    for (const op of disc) {
      const pts = op.pts.flat();
      // Bounding-box centre, not the centroid of the sampled points: the arc is
      // flattened to 33 points with the first repeated as the last, and that one
      // duplicate drags a centroid far enough off centre to fake a 6% wobble.
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
      const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      const rs = pts.map((p) => Math.hypot(p[0] - cx, p[1] - cy));
      const rMax = Math.max(...rs), rMin = Math.min(...rs);
      assert.ok((rMax - rMin) / rMax < 0.02,
        `${w}: the sun is not round — r ${rMin.toFixed(1)}..${rMax.toFixed(1)}`);
    }
    // And it is BEHIND the bulls: first op, so the bulls overpaint it.
    assert.equal(ctx.ops[0].style, want, `${w}: the sun is not the backmost layer`);
  }
});

test("the OUTLINE row is opt-in on every mark", () => {
  // Same bargain every authored slot makes, and the reason the outline could be
  // offered on ALL eleven marks rather than only the ones with no second shape:
  // unset, it changes nothing.
  for (const team of Teams.LIST) {
    for (const shipped of Liveries.forTeam(team)) {
      // "Unset" is a FIXTURE now, not an assumption about the shipped car: team
      // data may author logo3 (the W17's dark-rimmed star), which is the row
      // doing exactly the job this test says it is free to do.
      const liv = { ...shipped, logo3: undefined };
      for (const bare of [false, true]) {
        const fields = fieldsFor(liv, bare);
        assert.equal(LT.markPalette(team.id, liv, fields, bare).outline, null,
          `${team.id}/${liv.id} outlines with no OUTLINE colour set`);
      }
    }
  }
});

test("the garage lightbox shows the brand lockup, not a re-fitted one", () => {
  // The garage wall crest is a BACKLIT SIGN: it picks its own field, so unlike
  // the car it is free to show the emblem as designed. It was not doing that.
  // paintDress asked markBase what lands on the wall — the HORSE — and a
  // near-black horse chose a white lightbox, which then rejected Ferrari's own
  // yellow shield (1.07, under the 1.6 plate floor) and painted it red. The
  // wall showed a white horse on a red shield beside a car showing the real
  // black-on-yellow.
  //
  // This replays paintDress's field choice against LiveryTex.markOnField (the
  // function it now calls) and asserts the outcome: on its OWN livery, a mark
  // with a brand backing shows THAT backing, and a mark with a second colour
  // shows a real one rather than a grey-ramp fallback.
  const scale = (c, k) => c.map((v) => v * k);
  const bad = [];
  for (const team of Teams.LIST) {
    const liv = Liveries.forTeam(team)[0];          // the team's own livery
    const on = LT.markOnField(team.id, liv);
    const tinted = scale(liv.c1, 0.30);
    const worst = (f) => Math.min(...on.map((c) => LT.contrast(c, f)));
    const field = worst(tinted) < 2.2 ? LT.inkOn(on) : tinted;
    const P = LT.markPalette(team.id, liv, field, false);
    const B = LT.markPalette(team.id, liv, [liv.c1, liv.c2], false);   // the car
    // A brand backing survives to the wall. This is the Ferrari case, and it
    // also holds Red Bull's sun, which must not regress to a livery-derived
    // disc just because the wall picks a different field than the car.
    if (B.plate && (!P.plate || P.plate.join() !== B.plate.join()))
      bad.push(`${team.id} wall plate ${P.plate ? P.plate.join() : "none"} vs car ${B.plate.join()}`);
    // (The grey-inner-detail check keyed on LiveryTex.ALT_INSIDE, an always-empty
    // table, so it never ran; the table was deleted in #10147 m3.)
  }
  assert.deepEqual(bad, [], "the garage wall drifted from the brand lockup");
});

test("a plated lockup is the same mark on the cover, the fin, and the wall", () => {
  // The garage editor's HORSE / SHIELD rows look like they paint one logo.
  // They did not: the engine cover and the wall drew Ferrari's yellow shield,
  // and the shark-fin badge dropped the plate (bare mode remapped SHIELD to
  // an outline). Top-down vs the tail then showed two different crests.
  // Identity lockups stay assembled on every surface; the horse/bulls colour
  // and the shield/disc colour are the same triple.
  const plated = Teams.LIST.filter((t) => LT.crestKeepsPlate(t.id));
  assert.ok(plated.some((t) => t.id === "ferrari"), "Ferrari is no longer a plated lockup");
  assert.ok(plated.some((t) => t.id === "redbull"), "Red Bull is no longer a plated lockup");
  const bad = [];
  for (const team of plated) {
    const liv = Liveries.forTeam(team)[0];
    const cover = LT.markPalette(team.id, liv, [liv.c1, liv.c2], false);
    const badge = LT.markPalette(team.id, liv, [(liv.fin || liv.c2)], true);
    const wallField = (() => {
      const on = LT.markOnField(team.id, liv);
      const tinted = liv.c1.map((v) => v * 0.30);
      const worst = Math.min(...on.map((c) => LT.contrast(c, tinted)));
      return worst < 2.2 ? LT.inkOn(on) : tinted;
    })();
    const wall = LT.markPalette(team.id, liv, wallField, false);
    if (!cover.plate) bad.push(`${team.id} cover has no plate`);
    if (!badge.plate) bad.push(`${team.id} badge dropped the plate`);
    if (cover.plate && badge.plate && cover.plate.join() !== badge.plate.join())
      bad.push(`${team.id} badge plate ${badge.plate.join()} vs cover ${cover.plate.join()}`);
    if (cover.plate && wall.plate && cover.plate.join() !== wall.plate.join())
      bad.push(`${team.id} wall plate ${wall.plate.join()} vs cover ${cover.plate.join()}`);
    if (cover.mark.join() !== badge.mark.join())
      bad.push(`${team.id} badge mark ${badge.mark.join()} vs cover ${cover.mark.join()}`);
    const pick = [1, 0.55, 0];
    const authored = { ...liv, logo: pick, logo2: pick };
    const aCover = LT.markPalette(team.id, authored, [liv.c1, liv.c2], false);
    const aBadge = LT.markPalette(team.id, authored, [(liv.fin || liv.c2)], true);
    if (aCover.plate.join() !== aBadge.plate.join())
      bad.push(`${team.id} authored SHIELD split: badge ${aBadge.plate.join()} vs cover ${aCover.plate.join()}`);
    const paintsPlate = (bare, P) => {
      const R = bare ? LT.REGIONS.finBadge : LT.REGIONS.crest;
      const ctx = new RecCtx();
      LT.drawCrest(ctx, team.id, R, { palette: P, bare });
      const want = cssOf(P.plate);
      return ctx.ops.some((o) => o.style === want);
    };
    if (cover.plate && !paintsPlate(false, cover))
      bad.push(`${team.id} cover does not paint its plate`);
    if (badge.plate && !paintsPlate(true, badge))
      bad.push(`${team.id} badge does not paint its plate`);
  }
  assert.deepEqual(bad, [], "plated lockup drifted across surfaces");
});

test("the number board carries the same lockup as the cover", () => {
  // REGIONS.num maps to the nose AND both rear endplates. Those used to be
  // driver-number only; the lockup now sits in the top of the board so the
  // same mark is on every surface the car shows a team identity.
  assert.equal(typeof LT._t.numCrestBox, "function", "numCrestBox is not exported");
  const bad = [];
  for (const team of Teams.LIST) {
    const liv = Liveries.forTeam(team)[0];
    const lockup = LT.markPalette(team.id, liv, [liv.c1, liv.c2], false);
    const cover = replay(LT, team.id, LT.REGIONS.crest, lockup, false);
    const board = replay(LT, team.id, LT._t.numCrestBox(), lockup, true);
    const cols = (m) => [...m.colours].filter(Boolean).sort().join("|");
    if (cols(cover) !== cols(board))
      bad.push(`${team.id} number-board [${cols(board)}] vs cover [${cols(cover)}]`);
    const second = LT.markSlots(team.id).find((r) => r.key === "logo2");
    if (!second) continue;
    const pick = [1, 0.55, 0];
    const authored = { ...liv, logo2: pick };
    const P = LT.markPalette(team.id, authored, [liv.c1, liv.c2], false);
    const ctxCover = new RecCtx();
    const ctxNum = new RecCtx();
    LT.drawCrest(ctxCover, team.id, LT.REGIONS.crest, { palette: P, bare: false });
    LT.drawCrest(ctxNum, team.id, LT._t.numCrestBox(), { palette: P, bare: true });
    const want = cssOf(pick);
    const hits = (ctx) => ctx.ops.some((o) => o.style === want || o.shadow === want);
    if (hits(ctxCover) && !hits(ctxNum))
      bad.push(`${team.id} ${second.label} paints on the cover and not the number board`);
  }
  assert.deepEqual(bad, [], "number board lockup drifted from the spine");
});

test("every team's lockup paints the same colours on the cover and the fin", () => {
  // buildAtlas resolves ONE palette and hands it to both surfaces. The badge
  // used to drop Haas's ring, Audi's weave, and Ferrari's shield, so the tail
  // was a different logo than the spine / garage wall. Same palette, same
  // construction (minus fillText, which no roster mark uses).
  const bad = [];
  for (const team of Teams.LIST) {
    const liv = Liveries.forTeam(team)[0];
    const lockup = LT.markPalette(team.id, liv, [liv.c1, liv.c2], false);
    const cover = replay(LT, team.id, LT.REGIONS.crest, lockup, false);
    const badge = replay(LT, team.id, LT.REGIONS.finBadge, lockup, true);
    const cols = (m) => [...m.colours].filter(Boolean).sort().join("|");
    if (cols(cover) !== cols(badge))
      bad.push(`${team.id} colours cover [${cols(cover)}] vs badge [${cols(badge)}]`);
    if (badge.fonts.length)
      bad.push(`${team.id} badge draws text: ${badge.fonts.map((f) => f.text)}`);
    const second = LT.markSlots(team.id).find((r) => r.key === "logo2");
    if (!second) continue;
    const pick = [1, 0.55, 0];
    const authored = { ...liv, logo2: pick };
    const P = LT.markPalette(team.id, authored, [liv.c1, liv.c2], false);
    const ctxCover = new RecCtx();
    const ctxBadge = new RecCtx();
    LT.drawCrest(ctxCover, team.id, LT.REGIONS.crest, { palette: P, bare: false });
    LT.drawCrest(ctxBadge, team.id, LT.REGIONS.finBadge, { palette: P, bare: true });
    const want = cssOf(pick);
    const hits = (ctx) => ctx.ops.some((o) => o.style === want || o.shadow === want);
    if (hits(ctxCover) && !hits(ctxBadge))
      bad.push(`${team.id} ${second.label} paints on the cover and not the fin`);
  }
  assert.deepEqual(bad, [], "a team's fin is a different logo than its spine");
});

test("an uploaded emblem offers no picker it cannot paint", () => {
  // The custom team can upload arbitrary art, and buildAtlas then takes the
  // drawLogoImage branch — where the monogram is never drawn and the function
  // signature has no parameter for its box: (ctx, img, R, tint, halo, outline).
  // markSlots still offered MONOGRAM BOX, so MY TEAM and the garage editor both
  // showed a colour picker that could not reach a pixel. That is the same
  // defect this file was opened for, one screen over.
  const img = { naturalWidth: 64, naturalHeight: 64, _avg: [0.5, 0.5, 0.5] };
  // join(), not deepEqual: markSlots builds its array inside the vm realm, so a
  // deepStrictEqual against a host array fails on prototype identity alone —
  // the same cross-realm trap the header of this file warns about.
  const rowsFor = () => LT.markSlots("custom").map((r) => r.key).join(",");

  // Without an emblem the monogram IS the mark, so its box is a real shape.
  assert.ok(!LT.LOGOS.custom, "LOGOS.custom is dirty before this test runs");
  assert.equal(rowsFor(), "logo,logo2,logo3");

  try {
    LT.LOGOS.custom = img;
    // Every row the emblem path offers has to land in drawLogoImage's pixels.
    // tint is `logo`, outline is `logo3`; there is no third argument, which is
    // exactly why logo2 must not be offered.
    assert.equal(rowsFor(), "logo,logo3",
      "an uploaded emblem still offers a row drawLogoImage cannot paint");
    const TINT = [0.1, 0.8, 0.9], OUT = [1, 0.55, 0];
    const ctx = new RecCtx();
    LT.drawLogoImage(ctx, img, LT.REGIONS.crest, TINT, null, OUT);
    // The rim is painted as a shadow pass; the emblem itself lands on top.
    const shadows = ctx.imageOps.map((o) => o.shadow);
    assert.ok(shadows.includes(cssOf(OUT)), "OUTLINE never reached the canvas");
    assert.equal(shadows[shadows.length - 1], null, "the emblem is under its own rim");
  } finally {
    delete LT.LOGOS.custom;            // module-level state: never leak it
  }
  assert.equal(rowsFor(), "logo,logo2,logo3", "the monogram row did not come back");
});

// ── LEGENDS wear their marque, not their slot id ───────────────────────────
// The player's Legends row is team id "legends" and a duel rival is
// "legend_<id>": neither is a CRESTS key, so the car, the garage wall and the
// livery cards all drew a monogram of the id — LGD and LEG — while only the
// TEAM picker tile read the legend's marque. Every per-mark table is now read
// through LiveryTex's crestKey; the paint stays the legend's own.
test("a legend's car wears its marque crest; a wordmark marque is lettered with the team's name", async () => {
  const vm = await import("node:vm");
  const { RecCtx: Rec } = loadCrests();
  const sb = {
    console, Math, Object, Array, String, Number, JSON, Map, Set, isNaN, parseInt, parseFloat,
    document: { querySelector: () => null, createElement: () => ({ getContext: () => new Rec(), width: 0, height: 0 }) },
  };
  sb.globalThis = sb;
  vm.createContext(sb);
  for (const f of ["js/core/log.js", "js/core/mat4.js", "js/data/teams.js", "js/data/legends.js", "js/car/liveries.js",
                   "js/car/crest-paths.js", "js/car/livery-graphics.js", "js/car/crest-draw.js", "js/car/liverytex.js"])
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), sb, { filename: absSrc(f) });
  const L = vm.runInContext("LiveryTex", sb), Lg = vm.runInContext("Legends", sb), T = vm.runInContext("Teams", sb);
  const R = L.REGIONS.crest;
  const draw = (id, P) => { const c = new Rec(); L.drawCrest(c, id, R, { palette: P, bare: false }); return c.ops; };
  const shape = (ops) => JSON.stringify(ops.filter((o) => o.kind !== "text").map((o) => o.kind));
  const texts = (ops) => ops.filter((o) => o.kind === "text").map((o) => o.text);

  // A duel rival: Senna's McLaren, Schumacher's Ferrari — the same geometry
  // the team's own crest draws, given the same palette.
  for (const [lid, marque] of [["senna", "mclaren"], ["schumacher", "ferrari"], ["fangio", "mercedes"]]) {
    const P = L.markPalette(marque, null, [[0.2, 0.2, 0.22]], false);
    assert.equal(shape(draw("legend_" + lid, P)), shape(draw(marque, P)), `${lid} draws the ${marque} crest`);
    assert.ok(!texts(draw("legend_" + lid, P)).some((t) => /LEG|LGD/.test(t)), `${lid}: no slot monogram`);
  }
  // The player's row follows the legend seated in it.
  const row = Lg.team("vettel");
  T.LIST.push(row);
  const P = L.markPalette("redbull", null, [[0.2, 0.2, 0.22]], false);
  assert.equal(shape(draw("legends", P)), shape(draw("redbull", P)), "Vettel's Legends car wears the Red Bull crest");
  T.LIST.pop();
  // A wordmark marque has no trace: the monogram names the TEAM, not the slot.
  const PG = L.markPalette("legend_clark", null, [[0.2, 0.2, 0.22]], false);
  // (drawWordmark sets one glyph at a time, so the word is the joined run.)
  for (const [lid, word] of [["clark", "LOTUS"], ["moss", "VANWALL"], ["stewart", "TYRRELL"]]) {
    const run = texts(draw("legend_" + lid, PG)).join("");
    assert.ok(run.includes(word) && !/LEG|LGD/.test(run), `${lid}: "${run}"`);
  }
});

/* ── CREST STYLE (LD logos slice): original emblems replace the team mark at every station ── */
test("crestStyle: each original emblem draws distinct, bounded, legible art; team/unset/unknown keep the team mark", () => {
  assert.deepEqual(Array.from(LT.CREST_STYLE_IDS), ["team", "shield", "roundel", "wings", "arrow", "star", "bolt", "laurel", "chevrons", "diamond", "gear", "crown", "flag", "flame"]);
  const R = { x: 0, y: 0, w: 200, h: 200 };
  const ops = (liv) => { const ctx = new RecCtx(); LT.drawCrest(ctx, "ferrari", R, { liv, bare: false }); return JSON.stringify(ctx.ops); };
  const team = ops({});
  for (const v of ["team", "bogus", "constructor", "", null]) assert.equal(ops({ crestStyle: v }), team, String(v));
  const seen = new Set([team]);
  for (const id of LT.CREST_STYLE_IDS.slice(1)) {
    const a = ops({ crestStyle: id });
    assert.equal(a, ops({ crestStyle: id }), id + " is deterministic");
    assert.ok(!seen.has(a), id + " differs from the team mark and every other emblem");
    seen.add(a);
    const ctx = new RecCtx(); LT.drawCrest(ctx, "ferrari", R, { liv: { crestStyle: id }, bare: false });
    for (const op of ctx.ops) if (op.kind === "stroke") assert.ok(op.lw >= LT.STROKE_MIN, id + " stroke floor");
    assert.ok(ctx.ops.length > 0 && ctx.ops.length < 400, id + " bounded");
  }
});

test("crestStyle is a livery field (garage file round-trip, forTeam copy)", () => {
  assert.ok(Liveries.FIELDS.includes("crestStyle"));
  for (const k of ["crestTone", "crestFrame"]) assert.ok(Liveries.FIELDS.includes(k), k);
});

/* ── CREST TONE / CREST FRAME (B·D8 round 5): dress an emblem from the resolved palette only ── */
test("crestTone/crestFrame: defaults are op-identical, every combo is distinct, the team mark ignores them", () => {
  assert.deepEqual(Array.from(LT.CREST_TONE_IDS), ["team", "swap", "mono"]);
  assert.deepEqual(Array.from(LT.CREST_FRAME_IDS), ["none", "disc", "shield", "badge", "ring"]);
  const R = { x: 0, y: 0, w: 200, h: 200 };
  const P = LT.markPalette("ferrari", { id: "x", crestStyle: "gear" }, [[0.9, 0.1, 0.1]], false);
  const run = (liv, team = "ferrari") => { const ctx = new RecCtx(); LT.drawCrest(ctx, team, R, { liv, palette: P, bare: false }); return ctx; };
  const ops = (liv, team) => JSON.stringify(run(liv, team).ops);
  // defaults (and junk) leave the shipped emblem untouched
  for (const [t, f] of [[undefined, undefined], ["team", "none"], ["bogus", "constructor"]])
    assert.equal(ops({ crestStyle: "gear", crestTone: t, crestFrame: f }), ops({ crestStyle: "gear" }), `${t}/${f}`);
  // the team's own mark ignores both rows
  assert.equal(ops({ crestTone: "swap", crestFrame: "disc" }), ops({}));
  const seen = new Set();
  for (const tone of LT.CREST_TONE_IDS) for (const frame of LT.CREST_FRAME_IDS) {
    const ctx = run({ crestStyle: "gear", crestTone: tone, crestFrame: frame });
    const k = JSON.stringify(ctx.ops);
    assert.ok(!seen.has(k), `${tone}/${frame} duplicates another combo`);
    seen.add(k);
    for (const op of ctx.ops) if (op.kind === "stroke") assert.ok(op.lw >= LT.STROKE_MIN, `${tone}/${frame} stroke floor`);
    assert.ok(ctx.ops.length < 600, `${tone}/${frame} bounded`);
  }
  assert.equal(seen.size, 15);
});

// ── tracePath parses each path once (car atlas perf P6, #4546) ─────────────
// tracePath re-parsed a crest's SVG path string char by char on every trace — up to
// 7 traces a site (3 halo, 3 outline, 1 fill), ~9 sites an atlas. It now parses once
// per `d` and replays. Pinned: the recorded canvas call sequence equals the old
// parser's (kept below as the oracle) for every shipped path and the three trap
// strings, and a second trace of the same `d` calls no parseFloat.
// The pre-#4546 tracePath, verbatim but for Log.warn → warn(). The oracle.
function oldTracePath(ctx, f, d, warn) {
  let i = 0, cmd = "";
  const num = () => {
    while (i < d.length && (d[i] === " " || d[i] === ",")) i++;
    const st = i;
    while (i < d.length && "-+.0123456789eE".indexOf(d[i]) >= 0) i++;
    return parseFloat(d.slice(st, i));
  };
  ctx.beginPath();
  let guard = d.length * 4 + 16;
  while (i < d.length) {
    if (guard-- <= 0) { warn("tracePath: no progress in '" + d.slice(0, 40) + "' at " + i); break; }
    const c = d[i];
    if (c === " " || c === ",") { i++; continue; }
    if (c >= "A" && c <= "Z") { cmd = c; i++; }
    else if (!(c >= "0" && c <= "9") && "-+.".indexOf(c) < 0) { i++; continue; }
    if (cmd === "Z") { ctx.closePath(); cmd = ""; continue; }
    const before = i;
    const x = num(), y = num();
    if (i === before) { i++; continue; }
    if (!isFinite(x) || !isFinite(y)) continue;
    if (cmd === "M") { ctx.moveTo(f.X(x), f.Y(y)); cmd = "L"; }
    else ctx.lineTo(f.X(x), f.Y(y));
  }
}

function recorder() {
  const calls = [];
  return { calls, beginPath: () => calls.push(["B"]), closePath: () => calls.push(["Z"]),
    moveTo: (x, y) => calls.push(["M", x, y]), lineTo: (x, y) => calls.push(["L", x, y]) };
}
// A non-trivial fit so a replay that skipped f.X/f.Y, or swapped them, shows.
const F = { X: (u) => 13.25 + u * 401.5, Y: (v) => -7.5 + v * 233.75, S: (q) => q * 300 };

const readSrc = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
function loadCrestsModule() {
  const counter = { parseFloat: 0 };
  const sandbox = {
    console, Map, Set, Math, Object, Array, String, Number, JSON, isFinite, isNaN,
    parseFloat: (s) => { counter.parseFloat++; return parseFloat(s); },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const f of ["js/core/log.js", "js/car/crest-paths.js", "js/car/crest-draw.js"])
    vm.runInContext(readSrc(f), sandbox, { filename: absSrc(f) });
  const stub = () => {};
  const { tracePath } = vm.runInContext("LiveryCrests", sandbox).create({ css: String, fit: stub, drawWordmark: stub,
    teamShort: String, crestSpecFor: stub, crestKey: String, legendOf: stub, CREST_DISC: {}, CREST_MARGIN: 0.05,
    STROKE_MIN: 0, TEXT_MIN: 0 });
  return { tracePath, counter, CrestPaths: vm.runInContext("CrestPaths", sandbox) };
}

const TRAPS = ["M0 0L1 1Z\n", "M0 0L1 1z", "M0 0L1 1Zm2 2l3 3z"];

test("tracePath draws exactly what the old parser drew, first trace and replay", () => {
  const { tracePath, CrestPaths } = loadCrestsModule();
  const all = [];
  for (const spec of Object.values(CrestPaths)) all.push(...spec.d);
  assert.ok(all.length >= 8, "crest-paths.js carries the traced marks");
  for (const d of [...all, ...TRAPS]) {
    const want = recorder();
    oldTracePath(want, F, d, () => {});
    for (let pass = 0; pass < 2; pass++) {
      const got = recorder();
      tracePath(got, F, d);
      assert.deepEqual(got.calls, want.calls, `pass ${pass} of ${JSON.stringify(d.slice(0, 30))}`);
    }
  }
});

test("a second trace of the same path parses nothing", () => {
  const { tracePath, counter, CrestPaths } = loadCrestsModule();
  const d = Object.values(CrestPaths)[0].d[0];
  tracePath(recorder(), F, d);
  assert.ok(counter.parseFloat > 0, "the first trace parses");
  const after = counter.parseFloat;
  for (let i = 0; i < 6; i++) tracePath(recorder(), F, d);
  assert.equal(counter.parseFloat - after, 0, "six more traces (a halo + outline + fill) call no parseFloat");
});

/* ── #9144: emoji-first team names paint whole code points, never a lone surrogate ── */
const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

// A canvas stand-in: every method is a no-op except the text calls it records.
function surrogateCtx() {
  const calls = [];
  const ctx = new Proxy({}, {
    get(t, k) {
      if (k in t) return t[k];
      if (k === "measureText") return (s) => ({ width: 10 * Array.from(s).length });
      if (k === "fillText" || k === "strokeText") return (s) => calls.push({ kind: k, s });
      return () => {};
    },
    set(t, k, v) { t[k] = v; return true; },
  });
  return { ctx, calls };
}

// Load the real crest-draw + liverytex; a wrapping LiveryCrests hands back the
// deps liverytex passes in, which carry the module-private drawWordmark.
function loadWordmark() {
  const sb = {
    console, Math, Object, Array, String, Number, JSON, Map, Set, isNaN, isFinite, parseInt, parseFloat,
    document: { querySelector: () => null, createElement: () => ({ getContext: () => surrogateCtx().ctx, width: 0, height: 0 }) },
  };
  sb.globalThis = sb;
  vm.createContext(sb);
  const run = (f, src) => vm.runInContext(src ?? fs.readFileSync(path.join(ROOT, f), "utf8"), sb, { filename: absSrc(f) });
  for (const f of ["js/core/log.js", "js/core/mat4.js", "js/data/teams.js", "js/car/liveries.js",
                   "js/car/crest-paths.js", "js/car/livery-design.js", "js/car/livery-graphics.js"]) run(f);
  const crest = fs.readFileSync(path.join(ROOT, "js/car/crest-draw.js"), "utf8").replace(/\bLiveryCrests\b/g, "RealCrests");
  assert.ok(crest.includes("const RealCrests ="), "crest-draw still declares LiveryCrests");
  run("js/car/crest-draw.js", crest +
    "\nconst LiveryCrests = { create(d) { globalThis.__deps = d; return RealCrests.create(d); } };\n");
  run("js/car/liverytex.js");
  return { drawWordmark: sb.__deps.drawWordmark, RealCrests: vm.runInContext("RealCrests", sb) };
}

test("drawWordmark sends whole code points to fillText (#9144)", () => {
  const { drawWordmark } = loadWordmark();
  const { ctx, calls } = surrogateCtx();
  drawWordmark(ctx, "😀AB", { x: 0, y: 0, w: 400, h: 120 }, [1, 1, 1], { halo: [0, 0, 0] });
  const fills = calls.filter((c) => c.kind === "fillText").map((c) => c.s);
  assert.deepEqual(fills, ["😀", "A", "B"]);
  for (const c of calls) assert.ok(!LONE.test(c.s), `lone surrogate reached ${c.kind}: ${JSON.stringify(c.s)}`);
});

test("emblemLetter takes the whole first code point of the team name (#9144)", () => {
  const { RealCrests } = loadWordmark();
  const seen = [];
  const f = { X: (u) => u, Y: (v) => v, S: (s) => s };
  const { EMBLEMS } = RealCrests.create({
    css: String, fit: () => f, drawWordmark: (_c, text) => seen.push(text), teamShort: String,
    crestSpecFor: () => null, crestKey: String, legendOf: () => ({ car: "😀 Racing" }),
    CREST_DISC: {}, CREST_MARGIN: 0.05, STROKE_MIN: 0, TEXT_MIN: 0,
  });
  EMBLEMS.shield(surrogateCtx().ctx, { x: 0, y: 0, w: 200, h: 200 }, { mark: [1, 0, 0], alt: [1, 1, 1] }, false, "custom");
  assert.deepEqual(seen, ["😀"]);
});

// #14202 m1: the nose / endplate race number is drawn on a patch filled with c1 alone
// (drawNumber's `bg`), so its ink has to read against c1 — not the best worst case over
// c1 AND c2. Dark c1 + white c2 used to pick a dark ink on the navy patch (1.07:1, no halo).
// Replays the real buildAtlas against crest-sweep's recording context.
{

function loadAtlas() {
  const made = [];
  const canvas = () => {
    const c = { width: 0, height: 0, _ctx: null };
    c.getContext = () => (c._ctx ||= new RecCtx());
    made.push(c);
    return c;
  };
  const sandbox = {
    console, Math, Object, Array, String, Number, JSON, Map, Set, isNaN, parseInt, parseFloat,
    document: { querySelector: () => null, createElement: canvas },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const f of ["js/core/log.js", "js/core/mat4.js", "js/data/teams.js", "js/car/liveries.js",
                   "js/car/crest-paths.js", "js/car/livery-design.js", "js/car/livery-graphics.js",
                   "js/car/crest-draw.js", "js/car/liverytex.js"])
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), sandbox, { filename: absSrc(f) });
  return { LT: vm.runInContext("LiveryTex", sandbox), made };
}

const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const parse = (s) => { const m = /rgba?\((\d+),(\d+),(\d+)/.exec(String(s)); return m && [m[1] / 255, m[2] / 255, m[3] / 255]; };

// Every fillText of the race number whose box lies inside the nose number region.
function numberFills(LT, made, colors, num) {
  made.length = 0;
  LT.buildAtlas("custom", colors, num, false, false);
  const cv = made.find((c) => c._ctx);
  assert.ok(cv, "buildAtlas painted a recorded canvas");
  // The atlas paints in SIZE space through setTransform(1/div): scale the region to canvas px.
  const k = cv.width / LT.SIZE, R = LT.REGIONS.num, pad = 2;
  // Opaque fills only: the translucent drop shadow under the digits is not the ink.
  return cv._ctx.ops.filter((o) => o.kind === "text" && o.text === String(num) && /^rgb\(/.test(o.style) &&
    o.pts[0].every(([x, y]) => x >= R.x * k - pad && x <= (R.x + R.w) * k + pad &&
                               y >= R.y * k - pad && y <= (R.y + R.h) * k + pad));
}

test("nose number ink reads against the c1 patch it sits on (navy c1, white c2, accent = c1)", () => {
  const { LT, made } = loadAtlas();
  const navy = [0.05, 0.08, 0.22], white = [0.97, 0.97, 0.98];
  const fills = numberFills(LT, made, { c1: navy, c2: white, accent: navy }, 27);
  assert.ok(fills.length >= 1, "the race number was drawn in REGIONS.num");
  for (const f of fills) {
    const ink = parse(f.style);
    assert.ok(ink, "fill style parses: " + f.style);
    const r = contrast(ink, navy);
    assert.ok(r >= 3, `number ink ${f.style} on navy c1 is ${r.toFixed(2)}:1, need >= 3`);
  }
});

test("a light c1 with a dark c2 still inks dark on the patch", () => {
  const { LT, made } = loadAtlas();
  const pale = [0.92, 0.92, 0.9], black = [0.04, 0.04, 0.05];
  const fills = numberFills(LT, made, { c1: pale, c2: black, accent: pale }, 4);
  assert.ok(fills.length >= 1, "the race number was drawn in REGIONS.num");
  for (const f of fills) assert.ok(contrast(parse(f.style), pale) >= 3, `ink ${f.style} on pale c1`);
});
}
