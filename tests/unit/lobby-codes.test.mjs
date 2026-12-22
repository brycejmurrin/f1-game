/* lobby-codes.test.mjs — LobbyCodes.codeFrom / paintQr / canShare in a VM. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { seedClipboard } from "../helpers/seed-clipboard.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const SRC = fs.readFileSync(path.join(ROOT, "js/net/lobby-codes.js"), "utf8");

function boot(opts = {}) {
  const draws = [];
  const sb = {
    console, Object, Array, String, Promise,
    navigator: opts.share ? { share: async () => {} } : {},
    NetHandshake: {
      decodeCode: opts.decodeCode,
      inviteFromUrl: (raw) => {
        const m = String(raw).match(/[#&]vs=([^&\s]+)/);   // as js/net/handshake.js: a link ends at whitespace...
        return m ? m[1].replace(/[^A-Za-z0-9_-]+$/, "") : null;   // ...and a code never ends in punctuation
      },
      inviteUrl: (code) => "https://x.test/#vs=" + code,
    },
    NetQr: {
      draw: (canvas, payload) => { draws.push(payload); return opts.qrOk !== false; },
    },
    NetScan: { supported: () => false, create: () => ({ start: async () => ({ ok: false }), stop() {} }) },
    ApexClipboard: null,
  };
  const ctx = vm.createContext(sb);
  seedClipboard(ctx);
  if (opts.realHandshake) {
    Object.assign(ctx, { TextEncoder, TextDecoder, Uint8Array, Blob, Response, atob, btoa,
      CompressionStream: opts.compressed ? CompressionStream : undefined, DecompressionStream });
    for (const file of ["bytes", "handshake"]) {
      vm.runInContext(fs.readFileSync(path.join(ROOT, "js/net/" + file + ".js"), "utf8")
        .replace(/^const\b/gm, "var"), ctx);
    }
  }
  vm.runInContext(SRC.replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/net/lobby-codes.js") });
  return { LobbyCodes: vm.runInContext("LobbyCodes", ctx), handshake: ctx.NetHandshake, draws };
}

test("delivering a real invite preserves nonempty short final wrap fragments", async () => {
  for (const compressed of [false, true]) {
    const { LobbyCodes, handshake } = boot({ realHandshake: true, compressed });
    const payload = { k: "offer", b: 1, s: "v=0\r\na=ice-ufrag:abcd\r\n", note: "wrapped invite regression" };
    const code = await handshake.encodeCode(payload);
    assert.ok(code.startsWith(compressed ? "APEX1.z." : "APEX1.p."));
    const box = { value: "" };
    const codes = LobbyCodes.create({ els: () => ({ inviteIn: box }),
      makeAnswer: async (value) => handshake.decodeCode(value), acceptAnswer() {} });
    for (const tail of [1, 2, 9, 19]) {
      const wrapped = code.slice(0, -tail) + "\n" + code.slice(-tail);
      assert.equal(code.slice(-tail).length, tail);
      const decoded = await codes.deliver("invite", wrapped);
      assert.equal(decoded.ok, true, `${code.slice(0, 7)} with a ${tail}-character tail decodes`);
      assert.equal(JSON.stringify(decoded.payload), JSON.stringify(payload));
    }
    for (const text of [code + " thanks", code + "\nthanks", "APEX1." + code.split(".")[1] + ".\n"
      + code.split(".")[2] + " now", code + "\nSent from my phone"]) {
      assert.equal(await LobbyCodes.resolveCode(text), code, "valid complete codes keep prose outside");
    }
    const tail = code.slice(0, -2) + "\r\n" + code.slice(-2);
    for (const text of [tail, "https://x.test/#vs=" + tail, "(" + tail + ").", tail + " thanks"]) {
      assert.equal(await LobbyCodes.resolveCode(text), code, "short tails survive links, punctuation and prose");
    }
  }
});

test("an ambiguous delivery cannot write or negotiate after reset or a new operation", async () => {
  for (const exit of ["reset", "operation", "new-delivery"]) {
    let release, operation = 0, calls = 0;
    const pending = new Promise((resolve) => { release = resolve; });
    const { LobbyCodes } = boot({ decodeCode: async () => { await pending; return { ok: true }; } });
    const box = { value: "" };
    const codes = LobbyCodes.create({ els: () => ({ inviteIn: box }), $: () => null,
      getOperation: () => operation, cancelledResult: () => ({ ok: false, error: "cancelled" }),
      makeAnswer: () => { calls++; return { ok: true }; }, acceptAnswer() {} });
    const reading = codes.deliver("invite", "APEX1.p." + "Q".repeat(60) + "\nfQ");
    if (exit === "reset") codes.resetSteps();
    if (exit === "operation") operation++;
    if (exit === "new-delivery") await codes.deliver("invite", "APEX1.p.new");
    const value = box.value, count = calls;
    release();
    assert.equal((await reading).error, "cancelled", exit);
    assert.equal(box.value, value, exit + " retains the current input");
    assert.equal(calls, count, exit + " cannot negotiate");
  }
});

test("codeFrom trims and unwraps invite URLs", () => {
  const { LobbyCodes } = boot();
  assert.equal(LobbyCodes.codeFrom(""), "");
  assert.equal(LobbyCodes.codeFrom("  APEX1.z.abc  "), "APEX1.z.abc");
  assert.equal(LobbyCodes.codeFrom("https://x.test/play#vs=INVITE"), "INVITE");
});

test("codeFrom lifts a code out of a message and re-joins one a mail client hard-wrapped", () => {
  // 2026-09-27: peekCode strips whitespace, so a code copied with the sender's
  // words around it became body+prose — "corrupt" for a code that was fine —
  // and the MAKE ANSWER / ACCEPT buttons read the raw box, so a link that got
  // there without a paste event (keyboard clipboard chip) was "not a code".
  const { LobbyCodes } = boot();
  const body = "Q".repeat(100) + "_-" + "z".repeat(42) + "xy_7";
  const code = "APEX1.s." + body;
  assert.equal(LobbyCodes.codeFrom("here you go: " + code + " thanks!"), code, "prose on both sides");
  assert.equal(LobbyCodes.codeFrom(code + "\nSent from my iPhone"), code, "a signature after the code");
  assert.equal(LobbyCodes.codeFrom(code + " thanks"), code, "one short word after an unwrapped code is not a fragment");
  // A 76-column hard wrap: long fragments, then a short tail as the LAST token.
  const wrapped = code.slice(0, 76) + "\n" + code.slice(76, 152) + "\n" + code.slice(152);
  assert.ok(code.slice(152).length < 20, "the fixture's tail is short on purpose");
  assert.ok(code.slice(152).length > 0, "the fixture's tail must not be empty");
  assert.equal(LobbyCodes.codeFrom(wrapped), code, "re-joined");
  assert.equal(LobbyCodes.codeFrom("code:\n" + wrapped), code, "wrapped, with a word before it");
  // Text with no code at all is handed on as-is for peekCode's verdict.
  assert.equal(LobbyCodes.codeFrom("not a code at all"), "not a code at all");
  assert.equal(LobbyCodes.codeFrom("nocode"), "nocode");
  // A link inside a message still wins as a link.
  assert.equal(LobbyCodes.codeFrom("join me https://x.test/play#vs=" + code + " now"), code);
});

test("codeFrom: a 20-character run after the code is a wrapped fragment, a 19-character one only as the last tail", () => {
  const { LobbyCodes } = boot();
  const code = "APEX1.s." + "Q".repeat(60);
  const t19 = "z".repeat(19), t20 = "z".repeat(20), long = "k".repeat(40);
  // Letters only, so length alone decides.
  assert.equal(LobbyCodes.codeFrom(code + "\n" + t20), code + t20, "20 joins by itself");
  assert.equal(LobbyCodes.codeFrom(code + "\n" + t19), code, "19 does not: no long fragment came before it");
  assert.equal(LobbyCodes.codeFrom(code + "\n" + t20 + "\nthanks"), code + t20, "20 joins with prose after it");
  assert.equal(LobbyCodes.codeFrom(code + "\n" + long + "\n" + t19), code + long + t19, "19 joins as the last tail of a wrapped code");
  assert.equal(LobbyCodes.codeFrom(code + "\n" + long + "\n" + t19 + "\nthanks"), code + long, "but not with prose after it");
});

test("paintQr hides the wrap when encoding fails", () => {
  const { LobbyCodes } = boot({ qrOk: false });
  const wrap = { hidden: true };
  const canvas = {};
  assert.equal(LobbyCodes.paintQr(wrap, canvas, "payload"), false);
  assert.equal(wrap.hidden, true);
  const ok = boot({ qrOk: true });
  const wrap2 = { hidden: true };
  assert.equal(ok.LobbyCodes.paintQr(wrap2, {}, "https://x.test/#vs=a"), true);
  assert.equal(wrap2.hidden, false);
  assert.deepEqual(ok.draws, ["https://x.test/#vs=a"]);
});

test("canShare reflects navigator.share", () => {
  assert.equal(boot().LobbyCodes.canShare(), false);
  assert.equal(boot({ share: true }).LobbyCodes.canShare(), true);
});

test("lobby-codes is on the lazy net roster ahead of lobby", () => {
  const man = fs.readFileSync(path.join(ROOT, "tools/manifest.cjs"), "utf8");
  const iCodes = man.indexOf('"js/net/lobby-codes.js"');
  const iLobby = man.indexOf('"js/net/lobby.js"');
  assert.ok(iCodes > 0 && iLobby > iCodes, "lobby-codes.js must load before lobby.js");
});

test("codeFrom lifts a code out of a LINK inside a sentence, wrapped or followed by punctuation", () => {
  const { LobbyCodes } = boot();
  const body = "s." + "Q".repeat(60);
  const code = "APEX1." + body;
  // A sentence ends after the link: "…#vs=CODE." read as four dot-separated
  // parts and was refused as not an Apex code; "(…#vs=CODE)" as corrupt.
  assert.equal(LobbyCodes.codeFrom("Race me: https://x.test/#vs=" + code + "."), code);
  assert.equal(LobbyCodes.codeFrom("(https://x.test/#vs=" + code + ")"), code);
  // A plain-text mail client folds the link: the fragment after the fold is
  // re-joined exactly as a bare code's is (2026-09-27), instead of stopping
  // at the fold and handing on a truncated code.
  const head = code.slice(0, 40), tail = code.slice(40);
  assert.equal(LobbyCodes.codeFrom("https://x.test/#vs=" + head + "\n" + tail + "\nSent from my phone"), code);
  // Zero-width characters a chat client slips into a long string are not
  // whitespace to \s, and one of them made a good code "corrupt".
  assert.equal(LobbyCodes.codeFrom(code.slice(0, 20) + "\u200B" + code.slice(20) + "\u00AD"), code);
  assert.equal(LobbyCodes.codeFrom("https://x.test/#vs=" + code.slice(0, 20) + "\u2060" + code.slice(20)), code);
});

test("codeFrom lifts a BARE code out of brackets, quotes and a sentence's end", () => {
  // The link path trimmed trailing punctuation (inviteFromUrl); a bare code in
  // "(APEX1.\u2026)." or "\"APEX1.\u2026\"," started with a bracket, so it was never
  // found and the whole paste read as "not an invite code".
  const { LobbyCodes } = boot();
  const code = "APEX1.s." + "Q".repeat(100) + "_-" + "z".repeat(42) + "xy_7";
  assert.equal(LobbyCodes.codeFrom("(" + code + ")."), code);
  assert.equal(LobbyCodes.codeFrom("Here: \"" + code + "\", thanks"), code);
  assert.equal(LobbyCodes.codeFrom("[" + code + "]"), code);
  assert.equal(LobbyCodes.codeFrom(code + "."), code);
  // Punctuation ends the code: a long word after it is not a fragment.
  assert.equal(LobbyCodes.codeFrom(code + ". " + "w".repeat(30)), code);
  // A bracketed, hard-wrapped code keeps its short tail without the bracket.
  const wrapped = code.slice(0, 76) + "\n" + code.slice(76, 152) + "\n" + code.slice(152);
  assert.equal(LobbyCodes.codeFrom("(" + wrapped + ")."), code);
  // \u2026an unbracketed one does not glue on a punctuated last word.
  assert.equal(LobbyCodes.codeFrom(code.slice(0, 76) + "\n" + code.slice(76, 152) + "\nok!"), code.slice(0, 152));
});

test("codeFrom re-joins a fold after the mode separator and a short mid soft-wrap", () => {
  // Phone / mail soft-wrap often breaks right after "APEX1.s." — TAIL_JUNK /
  // inviteFromUrl treated that "." as sentence punctuation and dropped the body
  // (or rejoined as APEX1.sBODY). A short middle line (<20) also stopped early.
  const { LobbyCodes } = boot();
  const body = "Q".repeat(60) + "_-" + "z".repeat(58);
  const code = "APEX1.s." + body;
  assert.equal(LobbyCodes.codeFrom("APEX1.s.\n" + body), code);
  assert.equal(LobbyCodes.codeFrom("here: APEX1.s.\n" + body + "\nthanks"), code);
  assert.equal(LobbyCodes.codeFrom("https://x.test/#vs=APEX1.s.\n" + body), code);
  assert.equal(
    LobbyCodes.codeFrom("Race me https://brycejmurrin.github.io/f1-game/#vs=APEX1.s.\n" + body + " now"),
    code);
  const folded = code.slice(0, 76) + "\n" + code.slice(76, 88) + "\n" + code.slice(88);
  assert.ok(code.slice(76, 88).length < 20, "fixture mid crumb is short on purpose");
  assert.equal(LobbyCodes.codeFrom(folded), code);
  const urlFold = "https://x.test/#vs=" + code.slice(0, 12) + "\n"
    + code.slice(12, 27) + "\n" + code.slice(27);
  assert.equal(LobbyCodes.codeFrom(urlFold), code);
  // Still refuse to glue English after a complete code (mode-sep fold + prose).
  assert.equal(LobbyCodes.codeFrom(code + " thanks"), code);
  assert.equal(LobbyCodes.codeFrom(code + "\nSent from my iPhone"), code);
});

// #9204 N1: each short crumb re-scanned forward for a long fragment, so a pasted
// wall of short code-charset words was O(n²) on the main thread (28 s at 120 KB).
test("codeFrom stays linear on 20k short tokens before a long fragment (#9204 N1)", () => {
  const { LobbyCodes } = boot();
  const code = "APEX1.s." + "Q".repeat(40);
  const tail = "z".repeat(30);
  const crumbs = Array.from({ length: 20000 }, (_, i) => "ab" + (i % 10));
  const text = code + " " + crumbs.join(" ") + " " + tail;
  const out = LobbyCodes.codeFrom(text);
  const outTail = LobbyCodes.codeFrom(text, true);
  // #10206 m2: the property is the growth RATE, not a wall-clock budget (an
  // absolute `ms < 50` went red at 56.9 ms on a busy runner). Quadrupling the
  // crumbs costs ~4x on a linear scan and ~16x on the old per-crumb re-scan;
  // the best of several runs at each size cancels most runner load.
  const wall = (n) => code + " " + crumbs.slice(0, n).join(" ") + " " + tail;
  const best = (s, reps) => {
    let min = Infinity;
    for (let r = 0; r < reps; r++) {
      const t0 = performance.now();
      LobbyCodes.codeFrom(s); LobbyCodes.codeFrom(s, true);
      min = Math.min(min, performance.now() - t0);
    }
    return min;
  };
  const small = wall(2500), big = wall(10000);
  best(big, 2);                                                 // warm the JIT
  const ratio = best(big, 5) / Math.max(best(small, 9), 0.01);
  assert.ok(ratio < 9, `4x the crumbs cost ${ratio.toFixed(1)}x the time (linear ~4x, quadratic ~16x)`);
  assert.equal(out, code + crumbs.join("") + tail, "crumbs before a long fragment still join, as before");
  assert.equal(outTail, out);
  // And with no long fragment ahead, the first short crumb still ends the code.
  assert.equal(LobbyCodes.codeFrom(code + " " + crumbs.join(" ")), code);
  // The look-ahead keeps the old forward scan's stops: punctuation on a crumb
  // ends the code; a non-code token between a crumb and a long fragment hides it.
  assert.equal(LobbyCodes.codeFrom(code + " ab " + tail), code + "ab" + tail);
  assert.equal(LobbyCodes.codeFrom(code + " ab. " + tail), code);
  assert.equal(LobbyCodes.codeFrom(code + " ab cd. " + tail), code + "ab", "a crumb ending in punctuation stops the join");
  assert.equal(LobbyCodes.codeFrom(code + " ab ?? " + tail), code);
  assert.equal(LobbyCodes.codeFrom("(" + code + " ab " + tail + ")"), code + "ab" + tail);
});

// L8-e: a share sheet that fails (not cancelled) has SPENT the tap; Safari then
// refuses a clipboard write. Try the copy once, and if it fails say which tap
// will work instead of "Could not copy".
function bootShare({ shareError, clipboardOk }) {
  const said = [];
  const sb = {
    console, Object, Array, String, Promise,
    navigator: { share: async () => { const e = new Error("x"); e.name = shareError; throw e; } },
    NetHandshake: { inviteFromUrl: () => null, inviteUrl: (c) => "https://x.test/#vs=" + c },
    NetQr: { draw: () => true },
    NetScan: { supported: () => false, create: () => ({ start: async () => ({ ok: false }), stop() {} }) },
  };
  const ctx = vm.createContext(sb);
  vm.runInContext(SRC.replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/net/lobby-codes.js") });
  ctx.ApexClipboard = { write: async () => clipboardOk };
  const codes = vm.runInContext("LobbyCodes", ctx).create({
    els: () => ({}), $: () => null, say: (m, err) => said.push([m, !!err]),
    makeAnswer() {}, acceptAnswer() {}, cancelledResult: () => ({ ok: false }),
    has: () => false, focusInto() {}, shownStep: () => null,
  });
  return { codes, said };
}

test("a failed share copies if it still can, else asks for the COPY tap", async () => {
  const lost = bootShare({ shareError: "NotAllowedError", clipboardOk: false });
  assert.equal(await lost.codes.handOff({ url: "u" }, "CODE"), false);
  assert.deepEqual(lost.said.at(-1), ["Sharing failed — tap COPY to copy the code.", true]);
  const kept = bootShare({ shareError: "DataError", clipboardOk: true });
  assert.equal(await kept.codes.handOff({ url: "u" }, "CODE"), true);
  assert.match(kept.said.at(-1)[0], /copied instead/);
  const cancelled = bootShare({ shareError: "AbortError", clipboardOk: true });
  assert.equal(await cancelled.codes.handOff({ url: "u" }, "CODE"), false);
  assert.equal(cancelled.said.length, 0, "a cancelled sheet is the player's choice: nothing said, nothing copied");
});
