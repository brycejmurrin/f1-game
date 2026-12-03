// focusable-selector-pin — what each focus-landing selector matches (#7899, umbrella #8025).
// Four sites once spelled "what keyboard / pad focus may land on" four ways: MenuNav, Modal's
// fallback, the pad's lesson-frame walk and ScreenArranger's restore. This table pins what each
// one lands on TODAY, after its own post-filter (disabled and boxless controls dropped), so the
// merge onto Dom.FOCUSABLE cannot change a landing spot silently. Each site's selector is read
// from its source: a string literal where the site still owns one, else Dom.FOCUSABLE — so the
// same table passes on the base (four strings) and the head (one).
// ScreenArranger's restore once disagreed (no a[href] / textarea, kept [tabindex="-1"]);
// `decision: 7899 A` (#7148 c7322954800) put it on Dom.FOCUSABLE, so all four rows now agree.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

// A string expression made of quoted literals joined by `+`, starting at `from`.
function literalAt(text, from) {
  const m = /^\s*((?:"[^"]*"|'[^']*')(?:\s*\+\s*(?:"[^"]*"|'[^']*'))*)/.exec(text.slice(from));
  if (!m) return null;
  return m[1].match(/"[^"]*"|'[^']*'/g).map((q) => q.slice(1, -1)).join("");
}
const DOM_SEL = (() => {
  const t = src("js/ui/dom.js"), i = t.indexOf("const FOCUSABLE =");
  return i < 0 ? null : literalAt(t, i + "const FOCUSABLE =".length);
})();
function siteSelector(rel, decl) {
  const t = src(rel), i = t.indexOf(decl);
  const lit = i < 0 ? null : literalAt(t, i + decl.length);
  if (lit) return lit;
  assert.ok(DOM_SEL, `${rel}: no own selector, so Dom.FOCUSABLE must exist`);
  return DOM_SEL;
}

// Just enough selector grammar for these four strings: comma lists of
// tag? ( [attr] | [attr=v] | :not([attr]) | :not([attr=v]) )*.
function compile(sel) {
  return sel.split(",").map((part) => {
    part = part.trim();
    const tag = /^[a-z]+/.exec(part)?.[0] || null;
    const preds = [];
    const re = /(:not\()?\[([a-z-]+)(?:=(?:'([^']*)'|"([^"]*)"|([^\]]*)))?\]\)?/g;
    let m, rest = part.slice(tag ? tag.length : 0), seen = 0;
    while ((m = re.exec(rest))) {
      seen += m[0].length;
      const neg = !!m[1], name = m[2], val = m[3] ?? m[4] ?? m[5];
      preds.push((el) => {
        const has = Object.prototype.hasOwnProperty.call(el.attrs, name);
        const hit = val === undefined ? has : has && String(el.attrs[name]) === val;
        return neg ? !hit : hit;
      });
    }
    assert.equal(seen, rest.length, `unparsed selector part: ${part}`);
    return (el) => (!tag || el.tag === tag) && preds.every((p) => p(el));
  });
}
const matches = (sel, el) => compile(sel).some((f) => f(el));

// The candidates. `box` false = no client rects (a hidden input never has one).
const ELS = {
  "button": { tag: "button", attrs: {} },
  "button[disabled]": { tag: "button", attrs: { disabled: "" } },
  "a[href]": { tag: "a", attrs: { href: "#" } },
  "a (no href)": { tag: "a", attrs: {} },
  "input": { tag: "input", attrs: {} },
  "input[disabled]": { tag: "input", attrs: { disabled: "" } },
  "input[type=hidden]": { tag: "input", attrs: { type: "hidden" }, box: false },
  "select": { tag: "select", attrs: {} },
  "select[disabled]": { tag: "select", attrs: { disabled: "" } },
  "textarea": { tag: "textarea", attrs: {} },
  "textarea[disabled]": { tag: "textarea", attrs: { disabled: "" } },
  "summary": { tag: "summary", attrs: {} },
  "div[tabindex=0]": { tag: "div", attrs: { tabindex: "0" } },
  "div[tabindex=-1]": { tag: "div", attrs: { tabindex: "-1" } },
  "span": { tag: "span", attrs: {} },
};
// Every site then drops disabled and boxless controls (MenuNav/Modal: usable(); pad frame:
// frameControls(); arranger: restoreFocus's focusable()).
const lands = (sel, el) => matches(sel, el) && !("disabled" in el.attrs) && el.box !== false;

const SITES = {
  "menu-nav": siteSelector("js/ui/menu-nav.js", "const FOCUSABLE ="),
  "modal": siteSelector("js/ui/modal.js", "const FOCUSABLE_FALLBACK ="),
  "pad-frame": siteSelector("js/input/pad-menu.js", "const FRAME_FOCUSABLE ="),
};
const ARRANGER = (() => {
  const t = src("js/ui/screen-arranger.js"), fn = t.slice(t.indexOf("function restoreFocus("));
  const body = fn.slice(0, fn.indexOf("\n  }\n"));
  const m = /querySelectorAll\(("[^"]*"|'[^']*')\)/.exec(body);
  return m ? m[1].slice(1, -1) : DOM_SEL;
})();

const AGREED = ["button", "a[href]", "input", "select", "textarea", "summary", "div[tabindex=0]"];
const landed = (sel) => Object.keys(ELS).filter((k) => lands(sel, ELS[k]));

test("menu-nav, modal and the pad's lesson frame land focus on the same controls", () => {
  for (const [site, sel] of Object.entries(SITES)) assert.deepEqual(landed(sel), AGREED, site);
});

test("screen-arranger's restore lands where the other three do (decision: 7899 A)", () => {
  assert.equal(ARRANGER, DOM_SEL, "screen-arranger.js restoreFocus reads Dom.FOCUSABLE, no string of its own");
  assert.deepEqual(landed(ARRANGER), AGREED);
});

test("menu-nav's FOCUSABLE matches the raw table (summary in, tabindex=-1 out)", () => {
  const raw = Object.keys(ELS).filter((k) => matches(SITES["menu-nav"], ELS[k]));
  assert.deepEqual(raw, ["button", "a[href]", "input", "input[type=hidden]", "select", "textarea", "summary", "div[tabindex=0]"]);
});
