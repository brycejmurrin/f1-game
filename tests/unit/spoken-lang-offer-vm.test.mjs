// #5946 1A: SPOKEN LANGUAGE offers only AUTO and ENGLISH until radio.* translations
// ship — any other pick made a foreign system voice read English lines. A stored
// non-English pick migrates to AUTO at boot (js/audio/panel.js); ENGLISH and AUTO
// are kept. A settings import skips a non-offered value for this key only (settings-export.js oneOf).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

for (const [stored, want] of [["de", "auto"], ["ja", "auto"], ["en", "en"], ["auto", "auto"]]) {
  test(`a stored spokenLang "${stored}" boots as "${want}"`, async () => {
    const g = await createGame({ track: "monza", storage: { spokenLang: stored } });
    try {
      assert.equal(g.G.store.get("spokenLang"), want);
      assert.equal(g.ctx.localStorage.getItem("apex26.spokenLang"), JSON.stringify(want), "the migration is saved");
    } finally { g.close(); }
  });
}

// #12436 M3: the row is built while a translation is active. Its data-i18n-default must stay the English
// source, so dom-apply's later switches translate from English and switching back to en restores English.
test("SPOKEN LANGUAGE keeps an English data-i18n-default across two locale switches", async () => {
  let box = null;
  const g = await createGame({ track: "monza", onSandbox(sb) {
    // The VM stub DOM has no tree: give #as-rpreset a parent so the row is built, and switch
    // the locale to de at the build check itself (boot resets it to en before that).
    const doc = sb.document, orig = doc.getElementById;
    box = doc.createElement("div");
    doc.getElementById = (id) => {
      if (id === "as-slang") {
        const row = box.children.find((c) => c.id === id);
        if (!row) sb.I18n._installCatalog("de", { "settings.spokenLang": "GESPROCHENE SPRACHE" });
        return row || null;
      }
      const el = orig(id);
      if (id === "as-rpreset" && !el.parentNode) box.appendChild(el);
      return el;
    };
  } });
  try {
    const row = box.children.find((c) => c.id === "as-slang");
    assert.ok(row, "the SPOKEN LANGUAGE row is built");
    const label = row.children.find((c) => c.id === "as-slang-label");
    assert.equal(label.textContent, "GESPROCHENE SPRACHE", "built while de is active");
    const { I18n, I18nDom, document } = g.ctx;
    document.querySelectorAll = () => [label];
    for (const [lang, table, want] of [
      ["de", { "settings.spokenLang": "GESPROCHENE SPRACHE" }, "GESPROCHENE SPRACHE"],
      ["fr", { "settings.spokenLang": "LANGUE PARLÉE" }, "LANGUE PARLÉE"],
      ["en", {}, "SPOKEN LANGUAGE"],
    ]) {
      I18n._installCatalog(lang, table);
      I18nDom.apply();
      assert.equal(label.textContent, want, lang);
      assert.equal(label.getAttribute("data-i18n-default"), "SPOKEN LANGUAGE", `default after ${lang}`);
    }
  } finally { g.close(); }
});
