/* Apex 26 — the Daily Challenge chip in the Time Trial circuit picker. */
const SelectDaily = Object.freeze((function () {
  "use strict";

  // A staged Weekly Cup or Evening Run names itself; the Daily keeps its two labels (#14000).
  const KINDS = { weekly: ["WEEKLY CUP", "Weekly Cup", "This week's cup ("], evening: ["EVENING RUN", "Evening Run", "Tonight's run ("] };
  const kindOf = (p) => p && (p.weekly ? KINDS.weekly : p.evening ? KINDS.evening : null);

  // What the challenge brings: weather, its own hour ("default" keeps the circuit's), its lap count. The chip and the
  // circuit card (js/ui/select-screen.js) print these words (#16366).
  function conditions(p) {
    const bits = [typeof LoadingCard !== "undefined" ? LoadingCard.wxWord(p.weather) : p.weather.toUpperCase()];
    if (p.tod && p.tod !== "default") bits.push(p.tod.toUpperCase());
    if (p.laps) bits.push(p.laps + " LAPS");
    return bits;
  }

  // The same words beside the circuit's name on the card. css/select.css shows them only where the chip hides its own
  // (a phone held sideways, #16366). `cap`: the picker's caption row; `p`: the challenge staged on its circuit, or null.
  function paintCard(cap, p) {
    let line = cap?.querySelector("#sel-preview-challenge");
    if (!line) {
      if (!p || !cap) return;
      line = document.createElement("span");
      line.id = "sel-preview-challenge";
      cap.appendChild(line);
    }
    line.textContent = p ? conditions(p).join(" · ") : "";
    line.hidden = !p;
  }

  // Caption, detail span, label and title all from one plan, so a cleared chip never keeps a variant's words.
  function paint(b, p, selected, done, fmtTime) {
    const kind = kindOf(p);
    b.classList.toggle("active", selected);
    const extraBits = conditions(p);
    if (!kind && done && done.best != null) extraBits.push("ALL SETUPS ★ " + fmtTime(done.best));
    // The circuit goes in the span a phone hides (css/select.css): with it the chip pushed the filters off the row (#15753).
    b.textContent = kind?.[0] || (selected ? "DAILY STANDARD" : "TODAY'S CHALLENGE");
    const extra = document.createElement("span");
    extra.textContent = " · " + [p.trackName.toUpperCase(), ...extraBits].join(" · ");
    b.appendChild(extra);
    b.setAttribute("aria-label", (kind ? kind[1] : "Today's challenge, Daily Standard")
      + ", fixed McLaren · " + p.trackName + " · " + extraBits.join(" · "));
    Dom.paintPressed(b, selected);
    b.title = (kind ? kind[2] + (p.week || p.day) : "Today's challenge (" + p.day) + ", local date): fixed McLaren works build and physics; input assists are recorded separately";
  }

  let fmt = (t) => String(t);
  function mount(bar, daily, fmtTime, activate, ready) {
    fmt = fmtTime;
    const current = daily.current();
    const b = document.createElement("button");
    b.type = "button";
    b.className = "sel-chip";
    b.id = "sel-daily";
    paint(b, current || daily.plan(), !!current && current.class === "standard", daily.today(), fmtTime);
    b.onclick = (e) => {
      e.stopPropagation();
      const cur = daily.current();
      activate(cur?.weekly ? "weekly" : cur?.evening ? "evening" : undefined);   // keep a staged variant
    };
    bar.insertBefore(b, bar.firstChild);
    ready?.();   // the card may have been painted before this file was in
    // A microtask later the picker has added the search field, so the Steward chip can end the row (#15753).
    Promise.resolve().then(() => {
      try { if (b.parentNode === bar) mountSteward(bar, daily); } catch (_) { /* the Steward chip is optional: the Daily chip stands alone */ }
    });
  }

  // BEAT THE STEWARD (#13581): the day's LEARN scenario, the last chip on the row, after the search. StewardDaily is
  // LAZY_UI_PRESETS: loaded on the first picker visit, then the chip lands.
  let stewardLoad = null;
  const steward = () => (typeof StewardDaily === "undefined" ? null : StewardDaily);
  function mountSteward(bar, daily) {
    if (!daily.game) return;
    if (!steward()) {
      stewardLoad ??= ScriptLoader.create().load(["js/race/steward-daily.js"], [], { strict: true, ready: () => !!steward() })
        .catch(() => false).finally(() => { stewardLoad = null; });
      stewardLoad.then(ok => { if (ok && bar.isConnected) mountSteward(bar, daily); });
      return;
    }
    bar.querySelector("#sel-steward")?.remove();
    const s = StewardDaily.create(daily.game());
    const b = document.createElement("button");
    b.type = "button";
    b.className = "sel-chip";
    b.id = "sel-steward";
    const paintStewardChip = (btn) => {
      const p = s.plan(), t = s.today(), left = s.left(), stars = StewardDaily.starLine(t.best);
      const name = "BEAT THE STEWARD · " + p.label + " · " + stars + " · ";
      btn.textContent = name + (left > 0 ? left + "/" + StewardDaily.MAX_ATTEMPTS + " LEFT" : "DONE");
      const spoken = "Beat the Steward, today's scenario #" + p.n + " · " + p.label + " · best " + t.best
        + " of 3 stars · " + left + " of " + StewardDaily.MAX_ATTEMPTS + " attempts left";
      btn.setAttribute("aria-label", spoken);
      btn.title = p.goal + " — scored in stars against the drill's fixed targets, " + StewardDaily.MAX_ATTEMPTS + " attempts a day (" + p.day + ", local date)";
      btn.dataset.stewardDay = p.day;
      return { name, spoken };
    };
    let chip = paintStewardChip(b);
    b.onclick = async (e) => {
      e.stopPropagation();
      if (b.dataset.stewardDay !== s.plan().day) { chip = paintStewardChip(b); return; }   // midnight while the picker stays open (#14883)
      if (s.left() <= 0) return shareResult(b, s.shareText(), chip.name, chip.spoken);   // done (read now, not at mount): the chip shares the result line
      b.disabled = true;
      try { await s.launch(); } finally { b.disabled = false; }
    };
    bar.appendChild(b);
  }

  // The spoiler-free result line: the share sheet where there is one, else the clipboard. The chip's last word says how
  // it went; a refused copy keeps DONE and shows the line in GhostChallengeCard's selectable text (#14422), whose
  // bundle (LAZY_RESULTS_SHEET) a picker visit may not have loaded: until it has, there is no line to clear.
  async function shareResult(b, text, name, spoken) {
    const say = (word) => b.setAttribute("aria-label", spoken + (word ? " · " + word.toLowerCase() : ""));
    const paint = (ok, word) => {
      try { GhostChallengeCard.copyResult(b, ok, text, name + "DONE", name + word); say(ok && word); }
      catch (_) { const w = ok ? word : "UNAVAILABLE"; b.textContent = name + w; say(w); }   // its file is not in
    };
    if (navigator.share) {
      try { await navigator.share({ text }); return paint(true, "SHARED"); }
      catch (e) { if (e && e.name === "AbortError") return; }   // the player closed the sheet: say nothing
    }
    if (await ApexClipboard.write(text).catch(() => false)) return paint(true, "COPIED");
    await GameResults.ensureLoaded().catch(() => false);
    paint(false);
  }

  function clearSelection(bar, daily) {
    const chip = bar?.querySelector("#sel-daily");
    if (chip) paint(chip, daily.plan(), false, daily.today(), fmt);
  }

  return { mount, clearSelection, conditions, paintCard };
})());
