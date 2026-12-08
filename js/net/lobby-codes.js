/* Apex 26 — lobby invite/answer paste, copy, share, scan, and QR helpers.
   Peeled from NetLobby so room/transport state stays there and code-shaped UI
   routes live here. Handshake encode/decode (NetHandshake) and room-code
   alphabet (NetRendezvous) are unchanged — bit-compatible on the wire. */
"use strict";

const LobbyCodes = (function () {

  // THE CODE OUT OF WHATEVER WAS PASTED. A link (the QR / SHARE form) gives up
  // its fragment. Anything else arrives from a messaging app, so it may carry
  // the sender's words around it ("here you go: APEX1.s.… thanks") or a hard
  // wrap from a plain-text mail client (newlines INSIDE the body). peekCode
  // strips whitespace, which cures the wrap but glues the prose onto the
  // body — "corrupt", for a code that was fine. So: the token that starts with
  // the magic, plus any following tokens that are plainly wrapped fragments
  // (long, code-charset only; a short one only as the very last token after a
  // long one). English words are short; a base64url fragment is not.
  const CODE_CHARS = /^[A-Za-z0-9_-]+$/;
  const FRAGMENT_MIN = 20;
  // A LINK gets the same treatment as a bare code: its code is lifted out of
  // the token that carries it (inviteFromUrl drops the "." or ")" a sentence
  // puts after it) and the wrap re-join below runs on what follows, so a link
  // a plain-text mail client folded does not stop at the fold and read "corrupt".
  const LEAD_JUNK = /^[^A-Za-z0-9_.-]+/, TAIL_JUNK = /[^A-Za-z0-9_-]+$/;   // a code ends in base64url, as inviteFromUrl
  const INVISIBLE = /[\u200B-\u200D\u2060\uFEFF\u00AD]/g;   // \s matches none of these
  // MAGIC.mode with no body — a wrap broke after the mode's trailing separator
  // (APEX1.s.\n<body>). TAIL_JUNK / inviteFromUrl treat that "." as sentence
  // punctuation and strip it, which used to set ended and drop the body, or
  // re-join as APEX1.sBODY (missing the separator). Put the separator back.
  function restoreModeSep(c) {
    const magicName = NetHandshake.MAGIC || "APEX1";
    const p = String(c || "").split(".");
    if (p.length === 2 && p[0] === magicName && /^[szp]$/.test(p[1])) return c + ".";
    return c;
  }
  function codeFrom(text, keepShortTail = false) {
    const raw = String(text || "").replace(INVISIBLE, "").trim();
    if (!raw) return "";
    const tokens = raw.split(/\s+/);
    const magic = (NetHandshake.MAGIC || "APEX1") + ".";
    let at = -1, code = "", opened = false, ended = false;
    for (let i = 0; i < tokens.length && at < 0; i++) {
      const lifted = NetHandshake.inviteFromUrl(tokens[i]);
      if (lifted) { at = i; code = restoreModeSep(lifted); continue; }
      // A BARE code gets the link's punctuation rule too: "(APEX1.s.…)." or
      // "\"APEX1.s.…\"," — a bracket or quote before it, a sentence's end after.
      const lead = tokens[i].replace(LEAD_JUNK, "");
      if (!lead.startsWith(magic)) continue;
      at = i; opened = lead !== tokens[i];
      const stripped = lead.replace(TAIL_JUNK, "");
      ended = stripped !== lead;
      if (ended && restoreModeSep(stripped) !== stripped) {
        code = restoreModeSep(stripped);
        ended = false;                             // separator, not a sentence end
      } else {
        code = stripped;
      }
    }
    if (at < 0) return raw;                       // peekCode says "not an invite code"
    let long = false;
    // longAhead[i]: a long code-charset fragment comes at or after token i
    // before any non-code token. One right-to-left pass, so a pasted wall of
    // short words stays linear (#9204 N1: the per-crumb forward re-scan was
    // O(n²), 28 s of main-thread freeze at 120 KB).
    let longAhead = null;
    const aheadFrom = (k) => {
      if (!longAhead) {
        longAhead = new Uint8Array(tokens.length + 1);
        for (let j = tokens.length - 1; j > at; j--) {
          const n = tokens[j].replace(TAIL_JUNK, "");
          longAhead[j] = !n || !CODE_CHARS.test(n) ? 0 : (n.length >= FRAGMENT_MIN ? 1 : longAhead[j + 1]);
        }
      }
      return longAhead[k] === 1;
    };
    for (let i = at + 1; i < tokens.length && !ended; i++) {
      // Punctuation after a fragment ends the code there; a short tail only
      // keeps its punctuation-stripped form when a bracket opened the code.
      const t = tokens[i].replace(TAIL_JUNK, "");
      ended = t !== tokens[i];
      if (!t || !CODE_CHARS.test(t)) break;
      if (t.length >= FRAGMENT_MIN) { code += t; long = true; continue; }
      // A short CODE_CHARS crumb is usually English ("thanks"). Keep it when a
      // later long code-charset fragment follows — phone soft-wrap of a URL or
      // paste often yields a short middle line between two longer ones.
      if (!ended && aheadFrom(i + 1)) { code += t; continue; }
      // Final short tail after a long fragment: keep base64url-ish crumbs and
      // bracketed closers, not a lone English word ("thanks" / "now") that
      // follows a body rejoined from an APEX1.s.\n fold.
      if (keepShortTail || (long && i === tokens.length - 1 && (!ended || opened)
          && (opened || /[0-9_-]/.test(t) || t.length >= 10))) {
        code += t;
      }
      break;
    }
    // Nothing joined after a restored separator: hand MAGIC.mode back without
    // the trailing dot so peekCode says bad_code, not an empty-body corrupt.
    if (/^[A-Za-z0-9]+\.[szp]\.$/.test(code)) code = code.slice(0, -1);
    return code;
  }

  // A short final fragment can be all letters, just like surrounding prose.
  // Keep the conservative parse if it decodes; otherwise accept the additional
  // fragment only when the real decoder validates it. At most two candidates.
  function resolveCode(text) {
    const code = codeFrom(text), tail = codeFrom(text, true);
    if (tail === code) return code; // ordinary input keeps synchronous negotiation locks
    return NetHandshake.decodeCode(code).then(async (parsed) => {
      if (parsed.ok) return code;
      return (await NetHandshake.decodeCode(tail)).ok ? tail : code;
    });
  }

  // The QR carries the invite LINK, not the code: a link scanned by the
  // guest's ordinary camera app opens the game with joining already filled.
  // Draw `payload` into `canvas`, revealing `wrap` only if it encoded.
  function paintQr(wrap, canvas, payload) {
    if (!wrap || !canvas) return false;
    const ok = !!(payload && NetQr.draw(canvas, payload, { px: 320 }));
    wrap.hidden = !ok;
    return ok;
  }

  const canShare = () => typeof navigator !== "undefined" && !!navigator.share;

  /**
   * @param {object} api
   * @param {() => object} api.els
   * @param {(id: string) => Element|null} api.$
   * @param {(msg: string, isError?: boolean) => void} api.say
   * @param {(code?: string) => any} api.makeAnswer
   * @param {(code?: string) => any} api.acceptAnswer
   * @param {() => {ok:false,error:string}} api.cancelledResult
   * @param {() => number} [api.getOperation]
   * @param {(box: Element|null, el: Element|null) => boolean} [api.has]
   * @param {(host: Element|null) => void} [api.focusInto]
   * @param {(e: object) => Element|undefined} [api.shownStep]
   */
  function create(api) {
    const { els, $, say, makeAnswer, acceptAnswer, cancelledResult, has, focusInto, shownStep } = api;

    let deliveryGeneration = 0, pasteGeneration = 0;
    function deliver(kind, text) {
      const delivery = ++deliveryGeneration, paste = pasteGeneration;
      const operation = api.getOperation ? api.getOperation() : null;
      const apply = (code) => {
        if (delivery !== deliveryGeneration || paste !== pasteGeneration
            || (api.getOperation && operation !== api.getOperation())) return cancelledResult();
        if (!code) return false;
        const e = els();
        const box = kind === "invite" ? e.inviteIn : e.answerIn;
        if (box) box.value = code;
        return kind === "invite" ? makeAnswer(code) : acceptAnswer(code);
      };
      const code = resolveCode(text);
      if (typeof code === "string") return apply(code);
      return code.then(apply).catch((e) => {
        // decodeCode itself never rejects, but apply (makeAnswer/acceptAnswer)
        // can throw; an uncaught then() is an unhandledrejection on paste/scan.
        Log.warn("net", "lobby code deliver failed:", e && e.message);
        return cancelledResult();
      });
    }

    let scanner = null;
    let scannerGeneration = 0;

    function stopScan() {
      scannerGeneration++;
      const active = scanner;
      scanner = null;
      if (active) active.stop();
      const e = els();
      // DOM-optional: the node harness's mini DOM has no Element.contains.
      const hadFocus = has
        ? has(e.scan, document.activeElement)
        : !!(e.scan && e.scan.contains && e.scan.contains(document.activeElement));
      if (e.scan) e.scan.hidden = true;
      if (hadFocus && focusInto && shownStep) focusInto(shownStep(e));
    }

    // Clear invite/QR/answer widgets per attempt (retry used to show a dead peer).
    function resetSteps() {
      deliveryGeneration++;
      const e = els();
      for (const f of ["invite", "inviteIn", "answer", "answerIn"]) if (e[f]) e[f].value = "";
      if (e.answerHint) e.answerHint.hidden = true;
      if (e.answerActions) e.answerActions.hidden = true;
      if (e.answerRaw) e.answerRaw.hidden = true;
      if (e.answerWait) e.answerWait.hidden = false;
      if ($("vs-qr-wrap")) $("vs-qr-wrap").hidden = true;
      if (e.answerQrWrap) e.answerQrWrap.hidden = true;
      stopScan();
    }

    async function scan(kind) {
      const e = els();
      if (!e.scan || !e.scanVideo) return NetBytes.ERR(NetBytes.CODE.NO_UI);
      if (!NetScan.supported()) {
        say("This browser cannot use the camera — paste the code instead.", true);
        return NetBytes.ERR(NetBytes.CODE.UNSUPPORTED);
      }
      stopScan();
      const gen = scannerGeneration;
      e.scan.hidden = false;
      if (focusInto) focusInto(e.scan);
      say("Point the camera at their code…");
      const attempt = NetScan.create();
      scanner = attempt;
      let delivered = false;
      const res = await attempt.start(e.scanVideo, (text) => {
        // A decoder/camera from an older scan may finish after a second scan has
        // started. It may stop itself, but it must not stop the new scanner,
        // hide its panel, or deliver into the wrong input.
        if (scanner !== attempt || scannerGeneration !== gen) { attempt.stop(); return; }
        delivered = true;
        stopScan();
        say("Got it.");
        deliver(kind, text);
      });
      if (delivered) return res;
      if (scanner !== attempt || scannerGeneration !== gen) {
        attempt.stop();
        return cancelledResult();
      }
      if (!res.ok) { stopScan(); say(res.message || "Could not start the camera.", true); }
      return res;
    }

    async function pasteInto(kind) {
      const paste = ++pasteGeneration;
      const operation = api.getOperation ? api.getOperation() : null;
      const current = () => paste === pasteGeneration && (!api.getOperation || operation === api.getOperation());
      let text = "";
      try { text = await ApexClipboard.read(); }
      catch (err) {
        if (!current()) return cancelledResult();
        say("Could not read the clipboard — paste into the box instead.", true);
        return NetBytes.ERR(NetBytes.CODE.DENIED);
      }
      if (!current()) return cancelledResult();
      if (!codeFrom(text)) { say("There is no code on the clipboard.", true); return NetBytes.ERR(NetBytes.CODE.EMPTY); }
      return deliver(kind, text);
    }

    async function copy(text) {
      if (!text) { say("There is nothing to copy yet.", true); return false; }
      const ok = await ApexClipboard.write(text);
      if (ok) { say("Copied."); return true; }
      say("Could not copy — select the code and copy it manually.", true);
      return false;
    }

    // The invite goes out as a LINK, not a code: opening it drops the guest
    // straight into joining with the box already filled (see NetLobby.wire()).
    // The ANSWER is shared as bare text — there is no "open this to answer" flow.
    // navigator.share is progressive: OS sheet where it exists, clipboard else.
    async function handOff(data, fallbackText) {
      if (!fallbackText) { say("There is nothing to share yet.", true); return false; }
      if (canShare()) {
        try { await navigator.share(data); say("Shared."); return true; }
        catch (e) {
          if (e && e.name === "AbortError") return false;
          // THE TAP IS SPENT. share() consumed the user activation, and after
          // its await a clipboard write needs one again — Safari refuses both
          // writeText and execCommand("copy") there, so this used to end in
          // "Could not copy". Try once (Chromium's activation outlives a quick
          // rejection); if it fails, ask for the one tap that will work.
          if (await ApexClipboard.write(fallbackText)) { say("Sharing failed — copied instead."); return true; }
          say("Sharing failed — tap COPY to copy the code.", true);
          return false;
        }
      }
      return copy(fallbackText);
    }

    function drawQr(code) {
      return paintQr($("vs-qr-wrap"), $("vs-qr"),
        code ? NetHandshake.inviteUrl(code) : null);
    }
    function drawAnswerQr(code) {
      const e = els();
      return paintQr(e.answerQrWrap, e.answerQr, code || null);
    }

    function shareInvite() {
      const e = els();
      const code = e.invite ? e.invite.value : "";
      const url = code ? NetHandshake.inviteUrl(code) : null;
      if (!url) return handOff({ title: "Apex 26", text: code }, code);
      return handOff({ title: "Apex 26", text: "Race me on Apex 26", url }, url);
    }

    function shareAnswer() {
      const code = (els().answer || {}).value || "";
      return handOff({ title: "Apex 26 answer", text: code }, code);
    }

    return {
      codeFrom, resolveCode, deliver, scan, stopScan, pasteInto, copy, handOff, resetSteps,
      paintQr, drawQr, drawAnswerQr, shareInvite, shareAnswer, canShare,
    };
  }

  return { codeFrom, resolveCode, paintQr, canShare, create };
})();
Object.freeze(LobbyCodes);
