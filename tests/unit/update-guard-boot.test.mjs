// #14975 B4: the boot version guard (index.html) reloads a stale shell into the new
// build. The reload must carry the page's own query and hash: a `#vs=` friend invite
// or a `?log=` link opened on an old shell is exactly the visit that takes this path.
// The other guard harnesses load the page with an empty query and hash.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";

const INDEX = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
const GUARD = /<script>(\/\/ ── SHELL VERSION GUARD[\s\S]*?)<\/script>/.exec(INDEX)[1];
const OLD = 2100, NEW = 2101;

async function reloadOf(href) {
  const at = new URL(href), replaced = [];
  const ctx = vm.createContext({
    URL, URLSearchParams, Promise, Date, AbortController,
    document: { readyState: "complete", querySelector: (s) => (s.includes("apex-build") ? { content: String(OLD) } : null) },
    location: { href: at.href, search: at.search, pathname: at.pathname, hash: at.hash, replace: (u) => replaced.push(u) },
    history: { state: null, replaceState() {} },
    navigator: {},
    sessionStorage: makeStorage(),
    fetch: async () => ({ ok: true, json: async () => ({ build: NEW }) }),
    setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
  });
  ctx.window = ctx;
  vm.runInContext(GUARD, ctx, { filename: absSrc("index.html") });
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  assert.equal(replaced.length, 1, "a stale shell reloads once");
  return new URL(replaced[0], at);
}

test("B4: the stale-shell reload keeps a friend invite's hash and the page's query (#14975)", async () => {
  const to = await reloadOf("https://apex.test/f1-game/?log=debug&track=spa#vs=ABC-123");
  assert.equal(to.pathname, "/f1-game/");
  assert.equal(to.hash, "#vs=ABC-123", "the invite survives the reload");
  assert.deepEqual(Object.fromEntries(to.searchParams), { log: "debug", track: "spa", b: String(NEW) });
});

test("B4: a leftover ?b= is replaced by the new build, not repeated (#14975)", async () => {
  const to = await reloadOf(`https://apex.test/f1-game/?b=${OLD}&log=debug`);
  assert.deepEqual(to.searchParams.getAll("b"), [String(NEW)]);
  assert.equal(to.searchParams.get("log"), "debug");
});
