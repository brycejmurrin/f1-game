/* docs-integrity.test.mjs — stop the documentation drifting from the code.
 *
 * Every fact in this file was WRONG when it was written, which is why it exists:
 * CLAUDE.md advertised 46 Playwright specs against 81 on disk, five docs froze
 * the scenery api at "84 members" against 96 in the contract, and the module
 * layout still pointed at css/style.css and a js/glx/ tree that had been split
 * up two reorganisations earlier. None of that is catchable by reading a diff —
 * a doc goes stale when something ELSE changes.
 *
 * Scope is deliberately narrow: only claims that can be checked mechanically
 * against the repo. Prose is not policed.
 *
 * Run: node --test tests/unit/docs-integrity.test.mjs   (npm run test:tooling)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import cp from "node:child_process";
import { BUILT_PATHS, ON_DEMAND_PATHS } from "../../tools/lib/generated-paths.mjs";
import { gameSource } from "../helpers/game-source.mjs";
import { expandScripts } from "../../tools/gen/gen-test-groups.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const ls = (dir, re) => fs.readdirSync(path.join(ROOT, dir)).filter((f) => re.test(f));

/* DERIVED FIGURES ARE ADVISORY OFF A PULL REQUEST (2026-09-30). The exact
 * spec and unit counts the docs may still carry are derived from the tree, and every
 * PR that adds a test regenerates them — correctly, against ITS base. Two such
 * PRs merge cleanly (identical textual edits) and leave the union one file
 * short: 14 of 15 deploy-branch reds on 2026-09-29 were exactly that, a red no
 * push can clear except a regeneration commit, while every session read it as
 * "the tip is broken". The same class the ratchet step already answers with
 * `--advisory` on push. So: on a pull request these pins FAIL (the PR must
 * regenerate); on the merged tip (a deploy-branch push, or the train) they
 * WARN, and the next PR that touches the tree regenerates. ci.yml's guards
 * step sets the env off pull requests only; the pin below holds it to that. */
const FIGURES_ADVISORY = process.env.APEX_DOCS_FIGURES_ADVISORY === "1";
const figureEqual = (actual, expected, msg) => {
  if (FIGURES_ADVISORY && actual !== expected) {
    console.warn(`::warning::${msg} — advisory off a pull request; the next PR regenerates it (npm run gen:docs)`);
    return;
  }
  assert.equal(actual, expected, msg);
};

// A doc link resolves only if its target is IN GIT — not merely on this disk.
// docs/README.md pointed at ../spike/backends/docs/wgx-gallery/ for a day: the
// re-attach moved the gallery back under docs/research/ and left the SOURCE
// directory behind, empty, and git does not track empty directories. So
// existsSync answered yes on every machine that had run the move and no in a
// fresh clone — the gate was green locally and red in Pages #1984, which is
// the worst shape a guard can take. Resolving against `git ls-files` makes the
// two answers one. Outside a checkout (a tarball, a vendored copy) there is no
// index to consult and disk is the only answer available.
const TRACKED = (() => {
  let out;
  try { out = cp.execSync("git ls-files -z", { cwd: ROOT, maxBuffer: 1 << 28 }); } catch { return null; }
  const files = new Set(out.toString("utf8").split("\0").filter(Boolean));
  const dirs = new Set();
  for (const f of files) for (let d = path.dirname(f); d && d !== "."; d = path.dirname(d)) dirs.add(d);
  return { files, dirs };
})();
// The .js/.mjs/.cjs files under `roots` that GIT tracks — the same answer in a
// fresh clone as on a box with untracked scratch files, ignored output or a
// half-finished move on disk. Outside a checkout, disk is the only answer.
const codeFiles = (roots) => {
  const isCode = (f) => /\.(js|mjs|cjs)$/.test(f);
  if (TRACKED) return [...TRACKED.files].filter((f) => isCode(f) && roots.some((r) => f.startsWith(r + "/")) && fs.existsSync(path.join(ROOT, f)));
  const files = [];
  for (const r of roots) (function walk(dir) {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== "node_modules") walk(rel); }
      else if (isCode(e.name)) files.push(rel);
    }
  })(r);
  return files;
};
const linkResolves = (dir, href) => {
  const abs = path.resolve(dir, href);
  if (!fs.existsSync(abs)) return false;
  if (!TRACKED) return true;
  const rel = path.relative(ROOT, abs);
  if (!rel || rel.startsWith("..")) return true;      // outside the repo — the index says nothing
  return TRACKED.files.has(rel) || TRACKED.dirs.has(rel);
};

// ---------------------------------------------------------------------------
// Docs that describe the CURRENT code. Everything else under docs/ is a dated
// record and is exempt: docs/archive/, docs/research/, and docs/superpowers/
// were accurate when written. Exempting historical records is the POINT of
// keeping them — a provenance doc or implementation plan naming a file that
// will move or has not yet been created must not churn build logs.
//
// `superpowers` is kept in the pattern although docs/superpowers/ was emptied
// on 2026-09-16 (its 2026-09 plans and specs verified shipped, then moved under
// docs/archive/superpowers/ beside the 2026-08 batch). The workflow recreates
// that directory when it next runs, and a fresh plan names files that do not
// exist yet by definition — so dropping the exemption would turn the next
// planning session red. archive/ is skipped wholesale, so the archived copies
// are covered either way.
// A directory whose name carries an ISO date is one research or review batch: a
// dated record, exempt like archive/.
const SKIP_DOC_DIR = /^(archive|research|tracks|superpowers)$|\d{4}-\d{2}-\d{2}$/;
const LIVE_DOCS = [];
(function walk(dir) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) {
      // ANCHORED (audit 2026-11-09): the bare /archive|research|…/ also skipped
      // the dated batch directories under docs/notes/ and docs/plans/
      // by substring. Those are dated records and stay exempt — but by the
      // DATED rule (SKIP_DOC_DIR), stated, not by accident.
      if (SKIP_DOC_DIR.test(e.name)) continue;
      walk(rel);
    } else if (e.name.endsWith(".md")) LIVE_DOCS.push(rel);
  }
})("docs");
LIVE_DOCS.push("CLAUDE.md", "AGENTS.md", "README.md");
const SKILL_DOCS = [];
(function walkSkills(dir) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) walkSkills(rel);
    else if (e.name.endsWith(".md")) SKILL_DOCS.push(rel);
  }
})(".claude/skills");

// Illustrative placeholders in fenced examples — these name no real file on
// purpose ("npm test -- tests/foo.spec.js"). Keep this list SHORT; a real path
// that stops resolving must fail, not get waved through.
const PLACEHOLDERS = new Set([
  "tests/foo.spec.js", "tests/a.spec.js", "tests/b.spec.js",
  "js/circuits/<id>.js", "docs/tracks/<id>.md",
]);

// The lookbehind (rather than a bare \b) stops a path segment INSIDE a URL from
// matching — "github.com/…/blob/main/docs/tool-reference.md" is not a claim
// about this repo.
//
// `docs` is in this list because it was NOT, and that is how thirteen references
// to the WebGPU notes, ten research files and the scenery upgrade plan
// survived those files moving into docs/archive/ — in source comments, in CSS
// and in other docs, none of them checked by anything.
//
// Extensions are ordered LONGEST-FIRST and anchored: regex alternation is
// ordered, so a bare `js|json` matches "clip-baseline.json" as ".js" and then
// reports a file that was never referenced. The trailing guard stops a prefix
// match mid-extension.
const PATH_RE = /(?<![A-Za-z0-9_./-])((?:js|tools|tests|css|assets|spike|vendor|docs)\/[A-Za-z0-9_.<>/-]+\.(?:json|mjs|cjs|css|js|md|sh))(?![A-Za-z0-9])/g;

// tools/manifest.cjs's MOVED map (tools/gen/move-tree.mjs) keys itself on the
// OLD path of every file the Phase 2b window relocates — that key is
// SUPPOSED to be gone from disk; it is the whole reason deploy.mjs can name
// the new path when a conflicted file was moved. Scan everything BUT that
// object literal.
function stripMovedBlock(text) {
  const at = text.indexOf("const MOVED = {");
  if (at < 0) return text;
  const end = text.indexOf("};", at);
  return end < 0 ? text : text.slice(0, at) + text.slice(end + 2);
}

function brokenPathsIn(file, re = PATH_RE) {
  const bad = [];
  let text = read(file);
  if (file === "tools/manifest.cjs") text = stripMovedBlock(text);
  for (const m of new Set(text.match(re) || [])) {
    if (PLACEHOLDERS.has(m) || m.includes("<") || m.includes("*")) continue;
    // An ON_DEMAND_PATHS file is real but gitignored; its reader builds it, so a fresh checkout lacks it until then.
    if (ON_DEMAND_PATHS.includes(m)) continue;
    if (!fs.existsSync(path.join(ROOT, m))) bad.push(m);
  }
  return bad;
}

// THE WIDE FORM FOR DOCS (audit 2026-11-09). PATH_RE knew eight prefixes and seven
// extensions, so 46 dead backticked paths under .claude/, .github/, desktop/,
// mobile/ and types/ — hooks that were deleted, workflows that retired, agents
// that were renamed — passed the check that exists to catch exactly them. Prose
// names config and workflow files as often as code, so the doc scan takes every
// tracked top-level tree and every extension the repo ships. Source comments keep
// the narrow PATH_RE: widening that is its own sweep.
const DOC_PATH_RE = /(?<![A-Za-z0-9_./-])((?:js|tools|tests|css|assets|spike|vendor|docs|desktop|mobile|types|\.claude|\.github|\.cursor|\.codex|\.agents)\/[A-Za-z0-9_.<>/-]+\.(?:json|mjs|cjs|css|js|md|mdc|sh|py|ts|yml|yaml|toml|html|txt|patch))(?![A-Za-z0-9])/g;

// A DATED RECORD is exempt: a doc whose own name or directory carries an ISO date
// (docs/notes/HOOKS-SECURITY-2026-10-26.md, docs/plans/research-2026-09-16/…) was
// true on that date and names files that have since moved, by design — the same
// reason docs/archive/ is skipped. Undated docs describe the current tree.
// A doc that opens with a history banner (`> **Historical record` within its
// first 12 lines) has declared the same thing in prose: docs/notes/ carries such
// banners on the checklists and notes whose plan has shipped.
const HISTORY_BANNER = /^> \*\*(Historical|Superseded|Archived)\b/m;
const isDatedRecord = (doc) => /\d{4}-\d{2}(-\d{2})?/.test(doc)
  || HISTORY_BANNER.test(read(doc).split("\n").slice(0, 12).join("\n"));

// Paths a live doc may name although they are not in the tree, each with why.
// Gitignored output (local settings, built notices) is answered by git itself
// below; this list is for the rest. Keep it short.
const DOC_ABSENT_OK = new Map([
  // Named as RETIRED: the doc's point is that the file is gone.
  ["tools/ci/claude-transcript.py", /AGENT-SURFACE\.md/],
  [".github/workflows/docs-guards.yml", /TESTING\.md/],
  ["tests/unit/" + "decisions-fold.test.mjs", /CEILING-HISTORY\.md$/],   // joined, so the source-comment scan below does not read it as a real path
  // An instruction to CREATE the file locally for a dev run.
  ["desktop/dev-app-update.yml", /DESKTOP-TEST-PLAN\.md/],
]);
const gitIgnored = (paths) => {
  if (!paths.length) return new Set();
  try {
    const out = cp.execSync("git check-ignore --no-index --stdin", { cwd: ROOT, input: paths.join("\n") });
    return new Set(out.toString("utf8").split("\n").filter(Boolean));
  } catch (e) { return new Set(String(e.stdout || "").split("\n").filter(Boolean)); }   // exit 1 = none ignored
};

test("live docs reference only files that exist", () => {
  const candidates = [];
  for (const doc of LIVE_DOCS) {
    if (isDatedRecord(doc)) continue;
    for (const p of brokenPathsIn(doc, DOC_PATH_RE)) {
      if (DOC_ABSENT_OK.get(p)?.test(doc)) continue;
      candidates.push([doc, p]);
    }
  }
  const ignored = gitIgnored([...new Set(candidates.map(([, p]) => p))]);
  const broken = candidates.filter(([, p]) => !ignored.has(p)).map(([d, p]) => `${d} -> ${p}`);
  assert.deepEqual(broken, [],
    "a doc points at a path that no longer exists — update the doc, or add a placeholder if it is illustrative");
});

test("the dated-record exemption and DOC_PATH_RE still see what they claim to", () => {
  const dated = ["docs", "notes", "review-2099-01-01"].join("/");
  assert.ok(isDatedRecord(`${dated}/hooks-models-cleanup.md`));
  assert.ok(!isDatedRecord("docs/notes/AGENT-MEMORY.md"));
  for (const p of [".claude/hooks/x.py", ".github/workflows/ci.yml", "desktop/main.cjs", "types/game-ctx.d.ts", "mobile/a.html"])
    assert.deepEqual(`see \`${p}\``.match(DOC_PATH_RE), [p], p);
  // Anchored: a name that merely CONTAINS a skipped word is walked.
  for (const d of ["trackside", "research-notes", "archived-ideas"]) assert.ok(!SKIP_DOC_DIR.test(d), d);
  for (const d of ["archive", "research", "research-2099-01-01", "ops-research-2099-01-01"]) assert.ok(SKIP_DOC_DIR.test(d), d);
});

// Source files that are ALLOWED to name a path that does not resolve, with the
// reason. Keep this list short and justified — everything else is drift.
const SOURCE_EXEMPT = new Map([
  // Retired with the dispatch Action (#6536, 2026-11-25). provenance.mjs is a PROTECTED config path (merge-gate
  // PROTECTED_CONFIG_PATH: Bryce's own config-ok), so its header comment is updated in the protected follow-up.
  ["tools/ci/dispatch.json", /ci\/lib\/provenance\.mjs|docs-integrity/],
  // A RETIRED generator output (tools/lib/generated-paths.mjs RETIRED_PATHS, 2026-11-10): deleted from git on
  // purpose. The conflict cure and its tests must name the old path to take its deletion on an old branch.
  ["docs/TESTING-COVERAGE.md", /generated-paths\.mjs|ci\/deploy\.mjs|gen-coverage-table\.mjs|deploy-tool\.test\.mjs|agent-indexes\.test\.mjs|docs-integrity/],
  // Synthetic fixture HTML fed to the service worker under test — a string it
  // must rewrite, not a file it must find.
  ["css/style.css", /service-worker\.test\.mjs|docs-integrity\.test\.mjs/],
  // The scratch tree tools/gen/move-tree.mjs is tested on. The names are
  // deliberately fictional (js/zzfix/…) so a real move's sweep can never
  // rewrite the fixture — see the header of move-tree.test.mjs.
  // Fictional diff paths the landing-gate tests classify (generated-file and
  // ratchet rows): strings they must classify, never files they must find.
  ["js/a.js", /merge-gate\.test\.mjs|ratchets\.test\.mjs|docs-integrity/],   // also measureKey's temp repo (#13688)
  ["js/b.js", /merge-gate\.test\.mjs|docs-integrity/],
  ["docs/a.md", /merge-gate\.test\.mjs|docs-integrity/],
  ["js/zzfix/", /move-tree\.test\.mjs|docs-integrity/],
  ["tests/unit/zzfix.test.mjs", /move-tree\.test\.mjs|docs-integrity/],
  ["tests/helpers/seed-zzfix.mjs", /move-tree\.test\.mjs|docs-integrity/],
  ["docs/archive/OLD.md", /move-tree\.test\.mjs|docs-integrity/],
  ["tools/nested/README.md", /move-tree\.test\.mjs|docs-integrity/],
  ["tests/unit/joins.test.mjs", /move-tree\.test\.mjs|docs-integrity/],
  // Scratch-root fixtures of the CI planners (audit4 D1, 2026-10-26): select-specs' jsCoverageGaps writes a fake
  // js/ tree plus one unit test and one spec into a temp root; twinned-specs names a spec that must have no VM
  // twin. Strings the planner classifies, never files it must find.
  ["js/tested/b.js", /select-specs\.test\.mjs|docs-integrity/],
  ["tests/unit/b.test.mjs", /select-specs\.test\.mjs|docs-integrity/],
  ["docs/x.md", /select-specs\.test\.mjs|ready-gate\.test\.mjs|docs-integrity/],
  ["tests/specs/own.spec.js", /select-specs\.test\.mjs|docs-integrity/],
  ["tests/specs/not-a-twin.spec.js", /twinned-specs\.test\.mjs|docs-integrity/],
  // Fake package.json scripts inside the coverage-audit's own fixtures.
  ["tests/alpha.spec.js", /test-coverage-audit\.test\.mjs|docs-integrity/],
  ["tests/worker.test.mjs", /test-coverage-audit\.test\.mjs|docs-integrity/],
  // A path that MUST NOT EXIST. ci-coverage.mjs's glob resolver has to return
  // nothing for a spec that is not on disk, and the only way to test that is to
  // name one — so this entry is not a stale reference being tolerated, it is
  // the assertion. If someone ever creates the file, the test stops proving
  // anything and should fail; keeping the name absurd is what prevents that.
  ["tests/specs/there-is-no-such.spec.js", /ci-coverage\.test\.mjs|select-budget\.test\.mjs|docs-integrity/],
  // A path that MUST NOT EXIST. perf-try.test.mjs asserts the PerfTry module
  // was deleted after the ON paths baked in. Naming the old path is the
  // assertion; if someone recreates the file, this exemption should go too.
  ["js/game/perf-try.js", /perf-try\.test\.mjs|docs-integrity/],
  // Files measureKey's test (#13688) writes into its own temp git repo, never this tree's.
  ["js/built.js", /ratchets\.test\.mjs|docs-integrity/],
  ["tools/check/m.mjs", /ratchets\.test\.mjs|docs-integrity/],
  ["tests/data/ratchets.d/x.json", /ratchets\.test\.mjs|docs-integrity/],
]);

// The row that covers a missing path: the exact path first, then any key ending in "/" as a DIRECTORY prefix.
// The prefix form exists for a whole tree that is not on disk (move-tree's fictional js/zzfix/), where listing
// every filename would break on the next case added and teach nobody anything.
const exemptKey = (p) => SOURCE_EXEMPT.has(p) ? p
  : [...SOURCE_EXEMPT.keys()].find((k) => k.endsWith("/") && p.startsWith(k));

test("a `file.js:NNN` citation in a comment points inside that file", () => {
  // Line numbers in comments are the one cross-reference nothing maintains. The
  // renderer backends carried 77 line citations into glx.js, written when it was
  // a monolith; the post chain and shaders were later split out into
  // js/render/glx/ and js/render/shaders/, and 16 of those citations ended up
  // pointing PAST THE END of the file they name.
  //
  // The reason to gate it rather than just fix it: the surviving set was MIXED.
  // Some citations were still right, so a reader could not tell which to trust,
  // and a wrong one sends them to unrelated code with every appearance of
  // authority. Out-of-range is the half that is mechanically checkable; prefer
  // naming a function or a symbol over a line number either way, because a
  // citation that stays inside the file can still point at the wrong thing.
  const files = codeFiles(["js", "tools", "tests"]);

  const lineCount = new Map();
  const lines = (rel) => {
    if (!lineCount.has(rel)) {
      let n = 0;
      try { n = read(rel).split("\n").length; } catch (_) { n = -1; }
      lineCount.set(rel, n);
    }
    return lineCount.get(rel);
  };

  // Citations come in two shapes and BOTH have to be checked: a full path
  // followed by a colon and a line number, and a BARE FILENAME followed by the
  // same. The bare shape is the one that hid — a WebGPU comment cited a
  // four-digit line in glx.js against a file half that long, and a path-only
  // matcher sails straight past it. Bare names resolve by basename, and only
  // when that basename is UNIQUE in the repo (several files are named post.js,
  // and guessing between them yields false failures, which is worse than a miss).
  //
  // This test flagged its own comment when that comment quoted real stale
  // citations verbatim — correct behaviour, and the reason the examples above
  // are described rather than written out.
  const byBase = new Map();
  for (const f of files) {
    const b = path.basename(f);
    byBase.set(b, byBase.has(b) ? null : f);   // null marks "ambiguous"
  }

  const bad = [];
  for (const file of files) {
    const src = read(file);
    src.split("\n").forEach((line, i) => {
      for (const m of line.matchAll(/(?<![A-Za-z0-9_./-])((?:(?:js|tools|tests)\/[A-Za-z0-9_./-]+|[A-Za-z0-9_-]+)\.(?:js|mjs|cjs)):(\d+)(?:-(\d+))?/g)) {
        const cited = m[1];
        const target = cited.includes("/") ? cited : byBase.get(cited);
        if (!target) continue;                  // unknown or ambiguous basename
        const hi = Number(m[3] || m[2]);
        const n = lines(target);
        if (n > 0 && (Number(m[2]) > n || hi > n)) {
          bad.push(`${file}:${i + 1} cites ${m[0]} but ${target} has ${n} lines`);
        }
      }
    });
  }
  assert.deepEqual(bad, [],
    "a comment cites a line number past the end of the file it names — the code moved; cite a function or symbol instead");
});

test("source comments reference only files that exist", () => {
  // A file MOVE is invisible to every reviewer of the diff that caused it: the
  // comment in the file that points at the old location does not appear in it.
  // The js/ -> js/<domain>/ reorganisation left 29 such pointers behind across
  // js/, tools/ and tests/ — each one sending a reader (or an agent) to a path
  // that has not existed for months. This is the only thing that catches them.
  const files = codeFiles(["js", "tools", "tests"]);

  const broken = [];
  for (const file of files) {
    for (const p of brokenPathsIn(file)) {
      const key = exemptKey(p);
      if (key && SOURCE_EXEMPT.get(key).test(file)) continue;
      broken.push(`${file} -> ${p}`);
    }
  }
  assert.deepEqual(broken, [],
    "a source comment points at a path that no longer exists — update it, or add a justified SOURCE_EXEMPT entry");
});

test("SOURCE_EXEMPT has no stale entries", () => {
  // A row earns its place only while a file its pattern allows still names the missing path. This file is left
  // out of the scan: it names every key itself, in the map, so counting it would keep every row alive.
  const used = new Set();
  for (const file of codeFiles(["js", "tools", "tests"])) {
    if (file === "tests/unit/docs-integrity.test.mjs") continue;
    for (const p of brokenPathsIn(file)) {
      const key = exemptKey(p);
      if (key && SOURCE_EXEMPT.get(key).test(file)) used.add(key);
    }
  }
  assert.deepEqual([...SOURCE_EXEMPT.keys()].filter((k) => !used.has(k)), [],
    "these rows excuse nothing (the path exists now, or no allowed file names it) — drop them from SOURCE_EXEMPT");
});

test("tests/manual/README.md indexes every suite in that directory, and only real ones", () => {
  // tests/manual/ is EXCLUDED from default discovery (testIgnore in
  // playwright.config.js), so its contents are precisely the files nothing else
  // checks — no group names them, no coverage audit claims them. That README's
  // table is their only index, which makes it the one place drift is invisible.
  //
  // It drifted the day this was written: act-probe.spec.js landed and the table
  // did not notice. Found by opening the file, not by anything going red — the
  // same species as every other rule in this repo that lives only in prose.
  const dir = path.join(ROOT, "tests/manual");
  const readme = read("tests/manual/README.md");
  const specs = [];
  (function walk(sub) {
    for (const e of fs.readdirSync(path.join(dir, sub), { withFileTypes: true })) {
      if (e.isDirectory()) walk(path.join(sub, e.name));
      else if (e.name.endsWith(".spec.js")) specs.push(path.join(sub, e.name).split(path.sep).join("/"));
    }
  })("");

  const missing = specs.filter((s) => !readme.includes(s) && !readme.includes(path.posix.basename(s)));
  assert.deepEqual(missing, [],
    "a suite in tests/manual/ is absent from its README table — nothing else indexes these files");

  // The other direction: a row naming a file that has gone. An index that lists
  // what is not there is as misleading as one that omits what is.
  const listed = [...readme.matchAll(/`([A-Za-z0-9_/-]+\.spec\.js)`/g)].map((m) => m[1]);
  const ghosts = listed.filter((n) => !specs.some((s) => s === n || s.endsWith(`/${n}`) || path.posix.basename(s) === n));
  assert.deepEqual(ghosts, [], "the manual README lists a suite that no longer exists");
});

test("skills reference only files that exist", () => {
  const broken = [];
  for (const doc of SKILL_DOCS)
    for (const p of brokenPathsIn(doc)) broken.push(`${doc} -> ${p}`);
  assert.deepEqual(broken, [],
    "a skill points at a path that no longer exists — skills are run by agents, so a dead path is a dead end");
});

test("the scenery api member count in the docs matches the frozen contract", () => {
  const src = read("tests/unit/scenery-api-contract.test.mjs");
  const body = src.match(/const CONTRACT = \[([\s\S]*?)\];/);
  assert.ok(body, "could not find the CONTRACT array");
  const actual = body[1].split(",").map((s) => s.trim()).filter((s) => s && s.startsWith('"')).length;

  const wrong = [];
  let claims = 0;
  for (const doc of [...LIVE_DOCS, ...SKILL_DOCS]) {
    for (const m of read(doc).matchAll(/(\d+)[- ]member[s]? (?:`?scenery\(api\)`?|`api`|API)/gi)) {
      claims++;
      if (Number(m[1]) !== actual) wrong.push(`${doc}: says ${m[1]}, contract has ${actual}`);
    }
  }
  assert.ok(claims >= 1, "no doc states the scenery(api) member count — the scan checked nothing (reworded?)");
  assert.deepEqual(wrong, [], "the frozen scenery(api) contract grew or shrank and the docs did not follow");
});

test("the test-suite counts in the agent docs and README.md match the files on disk", () => {
  // README was checked for circuits and part categories but NOT for suite
  // counts, so it sat at "101 specs / 37 unit suites" against 102/38 while
  // CLAUDE.md — the only file this test read — was correct. A guard that covers
  // one of two copies leaves the other free to drift, which is exactly what
  // happened.
  const specs = ls("tests/specs", /\.spec\.js$/).length;
  const units = ls("tests/unit", /\.test\.mjs$/).length;

  let sawSpecCount = false;
  for (const doc of ["CLAUDE.md", "AGENTS.md", "README.md", ...SKILL_DOCS]) {
    const text = read(doc);
    // Floors here too ("120+ Playwright specs"), for the reason the unit
    // suites below spell out; an exact count anywhere is still pinned exactly.
    const specClaims = [...text.matchAll(/(\d+)(\+?)\s+Playwright specs?/gi)]
      .map((m) => ({ n: Number(m[1]), floor: m[2] === "+" }));
    if (specClaims.length) sawSpecCount = true;
    for (const { n, floor } of specClaims) {
      if (!floor) { figureEqual(n, specs, `${doc} claims ${n} Playwright specs; tests/ holds ${specs}`); continue; }
      // A floor only fails when the files fall BELOW it (a deletion the prose did not follow). A floor that is
      // "too far behind" was a growth-triggered red on every open PR's merge ref at once (2026-10-24 trains
      // 40063395914 / 40065038253; system audit §6), so adding tests never fails this any more.
      assert.ok(n <= specs, `${doc} claims ${n}+ Playwright specs; tests/ holds only ${specs}`);
    }

    // A FLOOR ("200+ unit suites") is what the prose should use: an exact count is one integer every agent
    // adding a test bumps, in two files, and it conflicted on every merge (README.md +64/-64 in seven days).
    // An exact figure anywhere is still pinned exactly; a floor fails only when it exceeds the truth.
    const unitClaims = [...text.matchAll(/(\d+)(\+?)\s+`?node --test`? unit suites/gi)]
      .map((m) => ({ n: Number(m[1]), floor: m[2] === "+" }));
    for (const { n, floor } of unitClaims) {
      if (!floor) { figureEqual(n, units, `${doc} claims ${n} unit suites; tests/ holds ${units}`); continue; }
      assert.ok(n <= units, `${doc} claims ${n}+ unit suites; tests/ holds only ${units}`);
    }
  }
  assert.ok(sawSpecCount, "neither CLAUDE.md nor README.md states a Playwright spec count any more");
});

test("docs/TESTING.md quotes no hard spec ratio or twin count — the tools print them (#2168)", () => {
  // Four such figures drifted at once (120 of 127 fixture adopters, 36 of 127
  // VM-portable, "fourteen" twins listing thirteen, "11 browser specs" beside
  // "12 specs, 129 tests"), because nothing read TESTING.md for them. The
  // measuring tools — fixture-consumer-audit.mjs, vm-portable.mjs,
  // twinned-specs.mjs — print the live figure; the doc names the tool.
  const text = read("docs/TESTING.md");
  const hits = [];
  for (const re of [/\b\d+ of \d+ specs\b/gi,
    /\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|twenty)\s+(?:of those browser specs|browser specs whose|`?\*-vm\.test\.mjs`? TWINS)/gi,
    /\b\d+ specs, \d+ tests\b/gi])
    for (const m of text.matchAll(re)) hits.push(`"${m[0]}" at line ${text.slice(0, m.index).split("\n").length}`);
  assert.deepEqual(hits, [], "name the measuring tool (fixture-consumer-audit / vm-portable / twinned-specs) instead of a count");
});

test("the gate ladder is a ladder, and no doc commits its sizes", async () => {
  // The rung sizes ("N of M unit files", "the other N", the ladder table) were
  // committed into five docs until 2026-09-30. Every PR that added a test file
  // changed the same digits on the same lines, so any two such PRs conflicted
  // (~100 % of both-parent merges on those docs, docs/notes/MERGE-HYGIENE-
  // 2026-09-29.md). They are measured now — `node tools/gen/gen-ladder-figures.mjs`
  // — and this checks the SHAPE the docs describe, computed the way
  // prepush-gate-coverage.test.mjs measures the gate (without importing the
  // generator, so a generator bug cannot agree with itself here).
  const { TOOLING_FAST_FILES } = await import("../../tools/ci/tooling-fast.mjs");
  const { gateNodeSuites } = await import("../../tools/ci/deploy.mjs");
  const groups = JSON.parse(read("tests/groups.json"));
  const fast = TOOLING_FAST_FILES.filter((e) => !e.startsWith("//"));
  const gate = new Set(fast.map((f) => path.basename(f)));
  for (const script of [...gateNodeSuites(), "test:sweeps-parts"]) {
    for (const f of (groups.groups[script] || { files: [] }).files) if (f.startsWith("tests/unit/")) gate.add(path.basename(f));
  }
  const guards = groups.groups["test:guards"].files.length;
  const disk = ls("tests/unit", /\.test\.(mjs|cjs)$/).length;
  assert.ok(guards < fast.length, `test:guards (${guards}) must be a strict subset of tooling-fast (${fast.length})`);
  assert.ok(fast.length < gate.size, `tooling-fast (${fast.length}) must be a strict subset of the gate (${gate.size})`);
  // #10706 H8-9: the prose names the same shape the code and this test enforce.
  const ver = read("docs/VERIFICATION.md").replace(/\s+/g, " ");
  for (const s of ["each is a strict subset of the next (guards < tooling-fast < gate ≤ disk)", "(guards < tooling-fast < gate ≤ disk)"])
    assert.ok(ver.includes(s), `docs/VERIFICATION.md must keep the ladder wording: ${s}`);
  assert.ok(gate.size <= disk, `the gate names ${gate.size} unit files; tests/unit holds ${disk}`);
  const { figures } = await import("../../tools/gen/gen-ladder-figures.mjs");
  const f = figures();
  assert.deepEqual([f.fast, f.gate, f.disk], [fast.length, gate.size, disk], "the report tool measures the same ladder");
  const SIZES = [/\d+ of \d+ unit\s+files/, /The other \d+ have taken deploys red/, /<!-- GENERATED: ladder -->/,
    /\| `npm run test:tooling-fast` \| \d+ of \d+/];
  for (const doc of ["AGENTS.md", "docs/VERIFICATION.md", "docs/TESTING.md", ".claude/agents/verify-agent.md", "README.md"]) {
    const text = read(doc);
    for (const re of SIZES) assert.doesNotMatch(text, re, `${doc} commits a ladder size (${re}) — every PR adding a test file would conflict on it; point at gen-ladder-figures.mjs instead`);
  }
});

test("ci.yml makes the derived figures advisory off pull requests, and only there", () => {
  // The env this file reads must be set by the guards step for every event
  // but pull_request — the merged tip cannot regenerate itself — and must not
  // leak onto pull requests, where the PR is the one that regenerates.
  const ci = read(".github/workflows/ci.yml");
  // Four shards, plus the two draft-pair copies tooling A and C run on a draft (#6557 P9): every one sets the env.
  const shards = [...ci.matchAll(/name: Tooling-fast shard [1234]\/4(?: \(draft pair\))?[\s\S]*?run: node tools\/ci\/tooling-fast\.mjs \$\{GUARDS_CHANGED:\+--changed\} --jobs=4 --shard=[1234]\/4/g)];
  assert.equal(shards.length, 6, "all four tooling-fast shards (and the two draft-pair copies) must exist so Structural guards can split");
  for (const m of shards) {
    assert.match(m[0], /APEX_DOCS_FIGURES_ADVISORY: \$\{\{ github\.event_name != 'pull_request' && '1' \|\| '' \}\}/,
      "each tooling-fast shard must set APEX_DOCS_FIGURES_ADVISORY=1 off pull requests only");
  }
  assert.doesNotMatch(read("package.json"), /APEX_DOCS_FIGURES_ADVISORY/, "no npm script may bake the advisory in: locally the pins fail");
  assert.doesNotMatch(read("tools/ci/tooling-fast.mjs"), /APEX_DOCS_FIGURES_ADVISORY/, "tooling-fast must not set it either");
});

test("README's retired-classics count matches the circuits flagged classic", () => {
  // "plus 16 retired classics" sat in README.md while js/circuits/ carried 28
  // `classic: true` defs (and the same README's layout section said 28).
  const classics = ls("js/circuits", /\.js$/)
    .filter((f) => /\bclassic:\s*true\b/.test(read(path.join("js/circuits", f)))).length;
  assert.ok(classics > 0, "no circuit is flagged classic — the regex or the flag moved");
  const claims = [...read("README.md").matchAll(/(\d+)\s*\n?retired classics?/g)].map((m) => Number(m[1]));
  assert.ok(claims.length >= 1, "README.md no longer states a retired-classics count");
  for (const n of claims) assert.equal(n, classics, `README.md claims ${n} retired classics; ${classics} circuits carry classic: true`);
  for (const m of read("README.md").matchAll(/(\d+) retired\)/g))
    assert.equal(Number(m[1]), classics, `README.md's layout line claims ${m[1]} retired; ${classics} carry classic: true`);
});

test("README's season round list names exactly the non-classic circuits", () => {
  // README.md sold a "24-round 2026 calendar" that named Zandvoort and Imola —
  // both `classic: true`, so neither is in Tracks.SEASON (LIST minus classics) —
  // and left out Istanbul and Portimão, which are. The list is one sentence,
  // "The 24-ROUND preset's rounds: A, B, …, Z." — compared as a set, accents folded, to
  // each non-classic circuit's `name:`.
  const fold = (n) => n.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toUpperCase();
  const season = ls("js/circuits", /\.js$/)
    .map((f) => read(path.join("js/circuits", f)))
    .filter((src) => !/\bclassic:\s*true\b/.test(src))
    .map((src) => fold((src.match(/\bname:\s*"([^"]+)"/) || [])[1] || ""))
    .sort();
  assert.ok(season.length > 0 && !season.includes(""), "could not read every non-classic circuit's name");
  const m = read("README.md").match(/The 24-ROUND preset's rounds:\s*([^.]+)\./);
  assert.ok(m, "README.md no longer has a \"The 24-ROUND preset's rounds: …\" sentence");
  const listed = m[1].split(",").map(fold).sort();
  assert.deepEqual(listed, season, "README.md's season round list differs from the circuits without classic: true");
});

// A BARE `name.js` in a live doc names a file by basename alone, so the path
// check above never sees it — which is how `debrisworld.js`, `light-presets.js`
// and `light-store.js` outlived the files they named by weeks. Each backticked
// bare basename must name a tracked file or an existing canonical build product. Exempt: lines that say
// they are history (historical / old / split from / was / former), and
// docs/plans/, whose proposals name files that do not exist yet by definition
// (the superpowers exemption above, for the same reason).
const BARE_JS_ALLOW = new Map([
  // An npm package (steamworks.js), not a file of ours.
  ["steamworks.js", /DESKTOP-TEST-PLAN\.md$/],
]);
test("live docs name only real files in backticked bare `name.js` tokens", { skip: !TRACKED && "outside a git checkout: no index to consult" }, () => {
  const built = BUILT_PATHS.filter((f) => fs.existsSync(path.join(ROOT, f)));
  const bases = new Set([...TRACKED.files, ...built].map((f) => path.basename(f)));
  const HISTORY = /historical|\bold\b|split from|\bwas\b|former/i;
  const bad = [];
  let seen = 0;
  for (const doc of LIVE_DOCS) {
    if (doc.startsWith(path.join("docs", "plans") + path.sep)) continue;
    read(doc).split("\n").forEach((line, i) => {
      if (HISTORY.test(line)) return;
      for (const [, name] of line.matchAll(/`([A-Za-z0-9_.-]+\.js)`/g)) {
        seen++;
        if (bases.has(name)) continue;
        const allow = BARE_JS_ALLOW.get(name);
        if (allow && allow.test(doc)) continue;
        bad.push(`${doc}:${i + 1} ${name}`);
      }
    });
  }
  assert.ok(seen >= 1, "no live doc names a backticked bare .js file — the scan checked nothing");
  assert.deepEqual(bad, [], "a live doc names a .js file no tracked file or existing build product is called — write its real path, or mark the line historical");
});

// A BARE test-file name (`foo.test.mjs`, `foo.spec.js`) is how TESTING.md's coverage
// tables name a suite, and the path guard above only matches prefixed paths
// (`tests/unit/…`), so a row for a suite that was reverted (material-variants.test.mjs,
// 7d64f2bdf → e8378538b) sat in the table, unchecked. Same rule as the `name.js` test.
// CEILING-HISTORY.md is an append-only ledger: it names suites that were later merged away.
const BARE_TEST_ALLOW = /CEILING-HISTORY\.md$/;
test("live docs name only real test files in backticked bare `name.test.mjs` / `name.spec.js` tokens", { skip: !TRACKED && "outside a git checkout: no index to consult" }, () => {
  const bases = new Set([...TRACKED.files].map((f) => path.basename(f)));
  const HISTORY = /historical|\bold\b|split from|\bwas\b|former/i;
  const bad = [];
  let seen = 0;
  for (const doc of LIVE_DOCS) {
    if (doc.startsWith(path.join("docs", "plans") + path.sep) || BARE_TEST_ALLOW.test(doc)) continue;
    read(doc).split("\n").forEach((line, i) => {
      // A table row that OPENS with the name is a claim that the suite exists — no
      // "was" in its prose excuses it (the material-variants row had one).
      const rowLead = /^\|\s*`/.test(line);
      if (!rowLead && HISTORY.test(line)) return;
      for (const [, name] of line.matchAll(/`([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\.(?:test\.(?:mjs|cjs|js)|spec\.(?:js|mjs)))`/g)) {
        seen++;
        if (!bases.has(name)) bad.push(`${doc}:${i + 1} ${name}`);
      }
    });
  }
  assert.ok(seen >= 1, "no live doc names a backticked bare test file — the scan checked nothing");
  assert.deepEqual(bad, [], "a live doc names a test file no tracked file is called — write its real name, or mark the line historical");
});

// The three counts below all drifted in the same way and for the same reason:
// something ELSE changed (a circuit was added, four part categories were added,
// a knob's default was flipped) and the prose that quoted it did not move.
test("the circuit count in the docs matches js/circuits/", () => {
  const circuits = ls("js/circuits", /\.js$/).length;
  for (const doc of ["CLAUDE.md", "AGENTS.md", "README.md"]) {
    const text = read(doc);
    for (const m of text.matchAll(/(\d+)\s+circuit data files/gi)) {
      assert.equal(Number(m[1]), circuits, `${doc} claims ${m[1]} circuit data files; js/circuits/ holds ${circuits}`);
    }
    for (const m of text.matchAll(/verify-track\.cjs --all[^\n]*?all (\d+) circuits/gi)) {
      assert.equal(Number(m[1]), circuits, `${doc} claims verify-track covers ${m[1]} circuits; js/circuits/ holds ${circuits}`);
    }
  }
  // No floor: today's docs quote no circuit count, so none is required (a vacuous `>= 0` would lie).
});

test("the parts-category count in the docs matches Parts.CATALOG", () => {
  // CLAUDE.md said "8 categories" in two places and "12 category objects" in a
  // third, against a catalog of 12 — it contradicted itself as well as the code.
  const src = read("js/car/parts.js");
  const catalog = src.slice(src.indexOf("const CATALOG"), src.indexOf("const DEFAULTS"));
  const categories = (catalog.match(/^\s{6}id: "\w+", label: "/gm) || []).length;
  assert.ok(categories > 0, "could not count Parts.CATALOG categories");
  for (const doc of ["CLAUDE.md", "AGENTS.md", "README.md"]) {
    const text = read(doc);
    for (const m of text.matchAll(/(\d+)\s+(?:part |upgrade )?categor(?:y|ies)/gi))
      assert.equal(Number(m[1]), categories,
        `${doc} claims ${m[1]} part categories; Parts.CATALOG has ${categories}`);
  }
});

test("live docs and skills cite AGENTS.md as the rule owner, not CLAUDE.md", () => {
  // CLAUDE.md is a stub. Archive/research/superpowers may still say "CLAUDE.md
  // says" — those are dated records. Live docs that treat the stub as the
  // working reference send agents to an empty file.
  const owner = /CLAUDE\.md(?:'s|\s+says|\s+forbids|\s+mandates|\s+recommended|\s+documents|\s+measures|\s+asks|\s+carries the rules)|per CLAUDE\.md|contradicted CLAUDE\.md|\[`CLAUDE\.md`\]|held by a table in `CLAUDE\.md`|see \*\*Logging\*\* in `CLAUDE\.md`|summarised in CLAUDE\.md|from CLAUDE\.md\. Not a description/i;
  const allow = /moved from CLAUDE\.md|CLAUDE\.md is a stub|imports AGENTS\.md|do not edit rules into `?CLAUDE\.md`|@AGENTS\.md|byte-for-byte|advertised \d+ Playwright|CLAUDE\.md must import/;
  const extra = [".cursor/rules/apex-shared.mdc", "tools/README.md"];
  const jsFiles = [];
  (function walkJs(dir) {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = path.join(dir, e.name);
      if (e.isDirectory()) walkJs(rel);
      else if (e.name.endsWith(".js")) jsFiles.push(rel);
    }
  })("js");
  const bad = [];
  for (const doc of [...LIVE_DOCS, ...SKILL_DOCS, ...extra, ...jsFiles]) {
    if (doc === "CLAUDE.md") continue;
    const isJs = doc.startsWith("js" + path.sep) || doc.startsWith("js/");
    read(doc).split("\n").forEach((line, i) => {
      if (allow.test(line)) return;
      if (isJs ? /CLAUDE\.md/.test(line) : owner.test(line))
        bad.push(`${doc}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(bad, [], "cite AGENTS.md for current rules; leave archive/research alone");
});

test("CLAUDE.md is a stub that imports AGENTS.md, not a second copy", () => {
  // CLAUDE.md and AGENTS.md spent months as byte-for-byte duplicates, both
  // loaded into every session (~490 lines of context for 244 of information)
  // — and they still drifted: one lost a clause the other kept, despite this
  // suite existing to stop exactly that. One canonical file ends the class:
  // AGENTS.md holds the content, CLAUDE.md is a Claude Code @import stub.
  // The line ceiling is what keeps rules from creeping back into the stub.
  const stub = read("CLAUDE.md");
  assert.ok(/^@AGENTS\.md$/m.test(stub),
    "CLAUDE.md must import AGENTS.md with a line reading exactly `@AGENTS.md`");
  const lines = stub.trim().split("\n").length;
  assert.ok(lines <= 15,
    `CLAUDE.md is ${lines} lines — it is a stub; rules belong in AGENTS.md`);
});

test("AGENTS.md's matTexMix default matches TUNE_DEFS", () => {
  // "Ships OFF … def: 0" survived the knob being flipped to 1.0, which inverted
  // the meaning of the whole asset-pack section.
  const lighting = read("js/lighting/knobs.js");
  const def = lighting.match(/\{\s*id:\s*"matTexMix"[^}]*?\bdef:\s*([\d.]+)/);
  assert.ok(def, "matTexMix is no longer a TUNE_DEFS entry with a def");
  const on = Number(def[1]) > 0;
  const agents = read("AGENTS.md");
  // The slice ends at the next H2 (the `window.__apex` section it used to end at left AGENTS.md on 2026-11-03).
  const start = agents.indexOf("Baked asset pack");
  const section = agents.slice(start, agents.indexOf("\n## ", start));
  assert.ok(section, "the baked-asset-pack section moved");
  assert.equal(/\*\*Ships ON\.\*\*/.test(section), on,
    `matTexMix def is ${def[1]}, so the asset-pack section must say "Ships ON" iff that is > 0`);
  assert.ok(!/`matTexMix`[^\n]*`def: 0`/.test(section) || !on,
    "AGENTS.md still claims matTexMix has def: 0");
  // WGX implements createTextureArray / setMaterialMaps — the old "WGX does not"
  // trap sent agents hunting a missing port that already shipped.
  assert.doesNotMatch(section, /WGX does not/);
  assert.match(section, /GLX,\s*TLX,\s*and\s*WGX\s*implement it/);

  // …and the same claim, outside the slice. The check above reads only the text
  // BETWEEN "Baked asset pack" and "`window.__apex` dev API", so the __apex hook
  // table — which sits after that boundary — kept saying "(ships at 0)" for as
  // long as the section above it said "Ships ON". Both were in the doc at
  // once. Scan the WHOLE file for a shipped-default claim about this knob.
  // THE NEEDLE MUST STILL MATCH. This scanned for "ships at <n>" and the doc
  // now says "`matTexMix` def 1.0", so it found ZERO sites and asserted
  // nothing — measured 2026-09-22, and it had been dead for as long as the
  // wording has been current. A guard that silently stops matching is worse
  // than no guard: it reports a claim is policed when nothing reads it.
  // tools/check/twin-fidelity.mjs already applies this rule to its mutants
  // ("a needle that no longer matches makes its mutant a silent no-op"); a
  // doc scan earns the same floor.
  let seen = 0;
  for (const m of read("AGENTS.md").matchAll(/matTex\w*[^\n]*?(?:ships at|def)\s+`?([\d.]+)/gi)) {
    seen++;
    assert.equal(Number(m[1]), Number(def[1]),
      `AGENTS.md says matTex ships at ${m[1]}; TUNE_DEFS has def: ${def[1]}`);
  }
  assert.ok(seen >= 1,
    "no shipped-default claim about matTex found in AGENTS.md — the wording moved and this guard is dead; re-point the regex rather than leaving it matching nothing");
});

test("AGENTS.md's layout names the module-roster truth it defers to", () => {
  // History: js/ui/sheet-shape.js and js/ui/modal.js shipped while absent
  // from the then-exhaustive layout, so an agent reading it concluded they did
  // not exist — and this guard required every js/game basename in the file.
  // The 2026-08-13 slimming inverted the contract: the layout is a directory
  // map that DEFERS enumeration to tools/manifest.cjs, so the honest assertion
  // is that the deferral is stated (the reader is told where the roster
  // lives), and that any module the doc still singles out by name actually
  // exists in the manifest (no ghosts — the reverse failure mode).
  const manifest = read("tools/manifest.cjs");
  const agents = read("AGENTS.md");
  assert.ok(manifest.length > 0, "tools/manifest.cjs unreadable");
  assert.ok(/tools\/manifest\.cjs/.test(agents),
    "AGENTS.md no longer points readers at tools/manifest.cjs for the module roster");
  // The no-ghosts half, implemented (round 6 — this header claimed it for a
  // year while the body was one line): any js/ module the layout section still
  // singles out by name must exist in the manifest.
  const layout = agents.split(/^## Layout$/m)[1].split(/^## /m)[0];
  const named = [...new Set([...layout.matchAll(/\bjs\/[\w./-]+\.js\b/g)].map((m) => m[0]))];
  assert.ok(named.length >= 3, `layout names ${named.length} js modules — extraction broke`);
  const ghosts = named.filter((n) => !manifest.includes(n));
  assert.deepEqual(ghosts, [],
    "AGENTS.md's layout names a module absent from tools/manifest.cjs (a ghost)");
});

test("AGENTS.md names the deploy branch", () => {
  // Three different answers were in the repo at once: the agent doc named a
  // branch nobody was on, pages.yml deploys from a third, and nothing said so.
  const agents = read("AGENTS.md");
  const pages = read(".github/workflows/pages.yml");
  const deploy = pages.match(/^\s+DEPLOY_BRANCH:\s*(\S+)\s*$/m);
  assert.ok(deploy, "pages.yml no longer pins a deploy branch (env DEPLOY_BRANCH)");
  const deployBranch = deploy[1].trim();
  assert.ok(agents.includes(deployBranch),
    `AGENTS.md must name the deploy branch (${deployBranch}) so nobody assumes their branch ships`);
});

test("every npm test:* group names specs that exist", () => {
  const pkg = JSON.parse(read("package.json"));
  const missing = [];
  // Admits SUBDIRECTORIES. Before the tests/ split (AUDIT-SYNTHESIS §R2) this
  // read `tests/[A-Za-z0-9_*-]+\.` — which stops matching the moment specs live
  // under tests/specs/, leaving `missing` empty and this test green while
  // checking nothing at all. `seen` below is what stops that being repeatable:
  // this repo's groups name well over a hundred files, so a pattern that finds
  // none of them is broken by definition.
  let seen = 0;
  // Wrapper lines (#5427) read as their tests/groups.json rosters: the paths live there now.
  for (const [name, cmd] of Object.entries(expandScripts(pkg.scripts))) {
    if (!name.startsWith("test:")) continue;
    for (const m of cmd.matchAll(/tests\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_*-]+\.(?:spec\.js|test\.(?:mjs|cjs))/g)) {
      const ref = m[0];
      seen++;
      if (ref.includes("*")) {                       // glob: at least one match must exist
        const re = new RegExp("^" + path.basename(ref).replace(/\*/g, ".*") + "$");
        if (!ls(path.dirname(ref), re).length) missing.push(`${name}: glob ${ref} matches nothing`);
      } else if (!fs.existsSync(path.join(ROOT, ref))) {
        missing.push(`${name}: ${ref}`);
      }
    }
  }
  assert.ok(seen > 100,
    `the spec-path pattern matched only ${seen} references across the test:* groups — ` +
    "it has gone stale against the paths in package.json, so this test is checking nothing");
  assert.deepEqual(missing, [], "an npm test group points at a spec that no longer exists");
});

test("every renderer backend directory is described in AGENTS.md", () => {
  // The TLX (three.js) backend shipped an entire js/render/three/ tree while
  // the agent doc still listed only GLX and WGX. A whole backend going
  // undocumented is the failure mode worth catching; individual files are
  // covered by grouped notation ("tlx-chunked/-post/-shadow.js") and are not
  // checked here.
  const agents = read("AGENTS.md");
  const missing = fs.readdirSync(path.join(ROOT, "js/render"), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .filter((d) => !agents.includes(`${d}/`));
  assert.deepEqual(missing, [], "a renderer backend/dir under js/render/ is missing from the AGENTS.md layout");
});

// The skills index table rows (`| **name** | … |`), one per skill dir on disk. Matching the row, not a substring:
// a substring check passed with the check, ship and fleet rows deleted ("check-changes", "`ship` survives",
// "a fleet retro" elsewhere in the file still matched; skill audit 2026-12-14).
function skillIndexRows(text) {
  return [...text.matchAll(/^\| \*\*([a-z0-9-]+)\*\* \|/gm)].map((m) => m[1]);
}

test("skillIndexRows reads only table rows, not prose mentions", () => {
  const text = "`ship` survives as a skill\n| Skill | One line |\n|---|---|\n| **check** | status |\n| **fleet** | roles |\n";
  assert.deepEqual(skillIndexRows(text), ["check", "fleet"]);
});

test("the skills index has exactly one row per skill on disk", () => {
  const rows = skillIndexRows(read(".claude/skills/README.md"));
  const onDisk = fs.readdirSync(path.join(ROOT, ".claude/skills"), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
  assert.deepEqual(onDisk.filter((s) => !rows.includes(s)), [], "a skill exists on disk but has no row in .claude/skills/README.md");
  assert.deepEqual(rows.filter((s) => !onDisk.includes(s)), [], "a .claude/skills/README.md row names a skill dir that is gone");
  assert.deepEqual(rows.filter((s, i) => rows.indexOf(s) !== i), [], "a skill has two rows in .claude/skills/README.md");
});

test("docs/README.md indexes every directory under docs/", () => {
  // THE GAP THIS CLOSES. Two tests below already check index coverage, but
  // only per FILE and only for two trees ("every live engineering doc",
  // "every research doc"). A whole DIRECTORY outside those two could go
  // unlisted and nothing noticed. Measured 2026-09-16: 33 files in three
  // directories had zero mentions in docs/README.md (superpowers/ 15,
  // archive/moves/ 10, archive/tools/ 8). An unindexed directory is not a
  // broken link either, so the reference guards passed too, while a reader
  // following the index could not find those files at all.
  //
  // Nested one level under archive/ as well, because that is where the index
  // keeps its own table and where two of the three strays were.
  const index = read("docs/README.md");
  const dirs = [];
  for (const top of fs.readdirSync(path.join(ROOT, "docs"), { withFileTypes: true })) {
    if (!top.isDirectory()) continue;
    dirs.push(`${top.name}/`);
    if (top.name !== "archive") continue;
    for (const sub of fs.readdirSync(path.join(ROOT, "docs/archive"), { withFileTypes: true }))
      if (sub.isDirectory()) dirs.push(`archive/${sub.name}/`);
  }
  // A directory counts as indexed when a LINK in the index (docs/README.md, or the
  // NOTES-INDEX.md it hands the notes/plans/archive tables to) resolves to the
  // directory or to a file inside it. This was a substring test on the README
  // text until 2026-11-09, so "plans/" was satisfied by "archive/plans/" and any
  // prose mention counted as an index row (audit W27).
  void index;
  const targets = [];
  for (const src of ["docs/README.md", "docs/NOTES-INDEX.md"]) {
    if (!fs.existsSync(path.join(ROOT, src))) continue;
    for (const m of read(src).matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)) {
      if (/^[a-z]+:/i.test(m[1])) continue;
      const rel = path.relative(path.join(ROOT, "docs"), path.resolve(ROOT, path.dirname(src), m[1])).split(path.sep).join("/");
      targets.push(rel.replace(/\/$/, ""));
    }
  }
  const missing = dirs.filter((d) => !targets.some((t) => t === d.slice(0, -1) || t.startsWith(d)));
  assert.deepEqual(missing, [], "a directory under docs/ is unreachable from docs/README.md");
});

test("the agents index lists every custom subagent and gitignore tracks the dir", () => {
  // .claude/* is ignored with an allowlist — without !.claude/agents/, a new
  // subagent would never ship. Same shape as the skills index guard.
  const gitignore = read(".gitignore");
  assert.ok(
    gitignore.includes("!.claude/agents/"),
    ".gitignore must allowlist !.claude/agents/ so subagents are trackable",
  );
  const index = read(".claude/agents/README.md");
  const agentsDir = path.join(ROOT, ".claude/agents");
  assert.ok(fs.existsSync(agentsDir), ".claude/agents/ must exist");
  const missing = fs.readdirSync(agentsDir)
    .filter((f) => f.endsWith(".md") && f !== "README.md")
    .map((f) => f.replace(/\.md$/, ""))
    .filter((name) => !index.includes(name));
  assert.deepEqual(missing, [], "an agent .md exists but is not in .claude/agents/README.md");
});

test("every tool named in tools/README.md exists on disk", () => {
  // The other direction, which nothing checked. tools/README.md carried a row
  // for `.vt-warn.cjs` — a file that is not on disk and CANNOT be, because
  // .gitignore excludes tools/.* — so the index advertised a tool nobody could
  // run. Deleting a tool without deleting its row leaves exactly this residue,
  // and the disk->README test above is blind to it by construction.
  const index = read("tools/README.md");
  // FULLY RECURSIVE since Phase 4: tools/ nests two deep (lighting/campaign/,
  // moves/batches/), and a one-level walk silently stopped seeing those files —
  // which would have let a row for any of them read as a ghost.
  const onDisk = new Set();
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) { if (e.name !== "__pycache__") walk(path.join(dir, e.name)); }
      else onDisk.add(e.name);
    }
  })(path.join(ROOT, "tools"));
  const ghosts = [...index.matchAll(/^\|\s*\*\*([A-Za-z0-9_.-]+\.(?:mjs|cjs|js|sh|html|json))\*\*/gm)]
    .map((m) => m[1])
    .filter((f) => !onDisk.has(f));
  assert.deepEqual(ghosts, [], "tools/README.md documents a tool that does not exist on disk");
});

test("tools/README documents live test-infra knobs and stays two-column in the runner section", () => {
  // FLOOR_SLACK is load-bearing: an agent who only reads the index will not
  // know fixture-consumer-audit fails when FLOOR lags actual adoption by more
  // than 5. (SPLIT=N left with the ci/test-shards.sh fan-out on 2026-09-10.)
  const index = read("tools/README.md");
  assert.match(index, /FLOOR_SLACK/, "fixture-consumer upper-bound slack must be indexed");
  const specs = index.split("\n").find((l) => l.includes("**ci/select-specs.mjs**")) || "";
  const recall = index.split("\n").find((l) => l.includes("**ci/select-recall.mjs**")) || "";
  assert.ok(specs, "select-specs row missing");
  assert.ok(recall, "select-recall row missing");
  assert.doesNotMatch(specs, /\|\s*check-changes\s*\|/,
    "select-specs sits in the two-column runner table; do not leak the paired-skill column");
  assert.doesNotMatch(recall, /\|\s*check-changes\s*\|/,
    "select-recall sits in the two-column runner table; do not leak the paired-skill column");
});

test("the tools index lists every tool", () => {
  // Underscore-prefixed scripts are transient agent scratch by convention
  // (.gitignore: tools/_*.mjs) and are deliberately not indexed.
  //
  // WALKS THE WHOLE TREE since Phase 4 grouped tools/ into thirteen
  // subdirectories, two of them nested (lighting/campaign/, moves/batches/).
  // A one-level walk stopped at the second level and a moved tool could
  // silently exit the index guard.
  const index = read("tools/README.md");
  const missing = [];
  (function walk(dir, rel) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === "README.md" || e.name.startsWith("_") || e.name === "__pycache__") continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { walk(path.join(dir, e.name), r); continue; }
      // A file passes when the index names its full tools-relative path, its
      // basename, or its directory with a trailing slash (a family header
      // covers its members). The path form is what the generator emits now.
      if (!index.includes(r) && !index.includes(e.name) && !index.includes(`${rel}/`)) missing.push(r);
    }
  })(path.join(ROOT, "tools"), "");
  assert.deepEqual(missing, [], "a tool exists on disk but is not in tools/README.md");
});

test("docs/README indexes every live engineering doc", () => {
  const index = read("docs/README.md");
  const missing = ls("docs", /\.md$/)
    .filter((f) => f !== "README.md" && !index.includes(f));
  assert.deepEqual(missing, [], "a doc under docs/ is not linked from docs/README.md");
});

test("every markdown table in docs/README.md has a header separator before body rows", () => {
  const lines = read("docs/README.md").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!/^\|.+\|/.test(line) || !/\|\s*$/.test(line)) continue;
    const cells = line.split("|").slice(1, -1);
    if (!cells.length) continue;
    const isSeparator = cells.every((c) => /^[\s:|-]+$/.test(c));
    if (isSeparator) continue;
    const prev = i > 0 ? lines[i - 1] : "";
    if (/^\|.+\|/.test(prev)) continue;
    const next = lines[i + 1] ?? "";
    const nextCells = next.split("|").slice(1, -1);
    const nextIsSep = nextCells.length === cells.length
      && nextCells.every((c) => /^[\s:|-]+$/.test(c));
    assert.ok(nextIsSep, `docs/README.md table at line ${i + 1} must be followed by a |---| separator row`);
  }
});

test("docs/README indexes every research doc too", () => {
  // The walk above covers docs/ top level only, so four research docs sat
  // unindexed for weeks (round-6 finding) — a doc nobody can find is a doc
  // nobody reads before re-doing its work.
  const index = read("docs/README.md") + read("docs/NOTES-INDEX.md");
  const missing = ls("docs/research", /\.md$/)
    .filter((f) => !index.includes(`research/${f}`));
  assert.deepEqual(missing, [],
    "a doc under docs/research/ is not linked from docs/README.md");
});

test("every relative link in EVERY live doc resolves", () => {
  // The index links RELATIVELY ("[TESTING.md](TESTING.md)"), and the broken-path
  // guard above only matches paths that start with a known top-level directory
  // (js/, tools/, tests/, css/, …). So a docs-relative link pointed at nothing
  // and no test noticed — which is exactly what happened when six WebGPU notes,
  // ten research files and the scenery upgrade plan moved into docs/archive/ and
  // left thirteen dead rows behind in the table that indexes them.
  //
  // EVERY LIVE DOC, NOT JUST THE INDEX. This walked only docs/README.md, while
  // the four dated campaign records cite each other through TEN cross-record
  // links (AUDIT-SYNTHESIS is cited by TEST-AUDIT, CAMPAIGN and TOTAL-AUDIT;
  // CAMPAIGN by TEST-AUDIT and TOTAL-AUDIT; and so on). Archiving any one of
  // them would leave dead links in the others with nothing to say so — the
  // archive plan's whole first step is this widening, landed BEFORE any file
  // moves, because a guard that arrives after the commit it protects has
  // protected nothing (d6f09674's lesson, applied again). Links resolve
  // relative to the DOC'S OWN DIRECTORY, so research/-to-research/ hops and
  // README's rows both check under the same rule. docs/archive/ is excluded:
  // it describes trees that no longer exist, and that is its job.
  //
  // EVERY DIRECTORY UNDER docs/, not three named ones (2026-09-03). Phase 5
  // moved the dated ledgers into docs/notes/, and each arrived carrying links
  // written relative to docs/ — `research/WEBGPU-PARITY.md`, `../AGENTS.md`,
  // `ARCHITECTURE.md`. Nine were dead the moment the files landed and nothing
  // said so, because this list enumerated `research` and `tracks` by name.
  // Walking whatever is there covers the next directory on the day it appears.
  const dead = [];
  const docs = ["docs/README.md",
    ...ls("docs", /\.md$/).filter((f) => f !== "README.md").map((f) => `docs/${f}`),
  ];
  for (const e of fs.readdirSync(path.join(ROOT, "docs"), { withFileTypes: true })) {
    if (!e.isDirectory() || e.name === "archive") continue;   // archive: checked below
    (function walk(rel) {
      for (const d of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
        const sub = `${rel}/${d.name}`;
        if (d.isDirectory()) walk(sub);
        else if (d.name.endsWith(".md")) docs.push(sub);
      }
    })(`docs/${e.name}`);
  }
  // The Cursor steward card's three links climbed one directory short (`../../.claude/` is `.cursor/.claude/`) and
  // no walk covered `.cursor/` (#15574).
  docs.push(...fs.readdirSync(path.join(ROOT, ".cursor"), { recursive: true })
    .filter((f) => /\.mdc?$/.test(f)).map((f) => path.join(".cursor", f)));
  for (const doc of docs) {
    const dir = path.dirname(path.join(ROOT, doc));
    for (const m of read(doc).matchAll(/\]\(([^)#:\s]+)(?:#[^)]*)?\)/g)) {
      const href = m[1].trim();
      if (/^(https?:)?\/\//.test(href)) continue;        // external
      if (!linkResolves(dir, href)) dead.push(`${doc} -> ${href}`);
    }
  }
  assert.deepEqual(dead, [], "a live doc links to a path that does not exist");
});

test("every relative link inside docs/archive/ resolves", () => {
  // Archive docs cite each other and point at repo paths that existed when
  // written. Internal cross-links between archived records must still resolve
  // so the provenance chain is navigable; repo-path claims are exempt above.
  const dead = [];
  const archiveDocs = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = path.join(dir, e.name);
      if (e.isDirectory()) walk(rel);
      else if (e.name.endsWith(".md")) archiveDocs.push(rel);
    }
  })("docs/archive");
  for (const doc of archiveDocs) {
    const dir = path.dirname(path.join(ROOT, doc));
    for (const m of read(doc).matchAll(/\]\(([^)#:\s]+)(?:#[^)]*)?\)/g)) {
      const href = m[1].trim();
      if (/^(https?:)?\/\//.test(href)) continue;
      if (!linkResolves(dir, href)) dead.push(`${doc} -> ${href}`);
    }
  }
  assert.deepEqual(dead, [], "an archived doc links to a path that does not exist");
});

test("no live doc points a reader at docs/archive/", () => {
  // Archive is provenance. A live doc citing it is either a doc that should not
  // have been archived, or a reference that should have been rewritten — both
  // are worth catching. docs/README.md is the one legitimate referrer, because
  // indexing the archive is its job.
  //
  // docs/notes/ is EXEMPT (2026-09-03). Those are dated ledgers, and a ledger's
  // provenance chain is the point of it: PERF-FINDINGS §3 cites the archived
  // perf ledger it was distilled from, the defect register cites the sweeps
  // that closed its rows. That is a record pointing at its own history, not a
  // reference doc sending a reader to a layout that has moved — which is what
  // this test exists to catch. Their links still have to resolve; the walk
  // above covers notes/, and it did not before.
  const inNotes = (p) => p.split(path.sep).join("/").startsWith("docs/notes/");
  const offenders = [];
  for (const doc of LIVE_DOCS) {
    if (doc === "docs/README.md" || doc === "docs/NOTES-INDEX.md" || inNotes(doc)) continue;
    if (/docs\/archive\/|\.\.\/archive\//.test(read(doc))) offenders.push(doc);
  }
  assert.deepEqual(offenders, [],
    "a live doc references docs/archive/ — either it should not be archived, or the reference is stale");
});

test("the data hub does not hardcode a season year", () => {
  // js/data/api.js pinned /2026/ into four Jolpica URLs and js/data/hub.js
  // pinned [2026, 2025, 2024, 2023] as the session-picker years. Neither would
  // ever have thrown — the requests stay valid forever, they just describe a
  // season that is over, and YEARS[0] is the fallback for the selected year. So
  // from 2027 the whole hub would have quietly served the wrong season while
  // looking like it worked. Both now read the clock; this stops the literal
  // coming back.
  const bad = [];
  const api = read("js/data/api.js");
  for (const m of api.matchAll(/JOLPICA \+ "\/(\d{4})/g)) bad.push(`js/data/api.js: JOLPICA + "/${m[1]}`);
  const hub = read("js/data/hub.js");
  for (const m of hub.matchAll(/const YEARS\s*=\s*\[\s*(\d{4})/g)) bad.push(`js/data/hub.js: YEARS = [${m[1]}`);
  assert.deepEqual(bad, [],
    "a season year is hardcoded again — derive it from the clock, or the data hub silently ages out");
});

// A dated note is true when written; the risk is a newer note and the one it
// replaced both being found and read as current — similar-but-wrong passages
// are what degrades a model most (Chroma "Context Rot", 2025; docs/notes/
// SECOND-BRAIN-2026-10-14.md). So a replacement says so in a form a test can
// hold: a line `Supersedes: [title](OLD.md)` in the new note, a line
// `Superseded by: [title](NEW.md)` in the old one, and the old note's row in
// docs/README.md says "superseded". Prose mentions ("supersedes §2af") are not
// the convention and are not checked.
test("Supersedes: / Superseded by: pairs in docs/notes are two-way and indexed", () => {
  const dir = path.join(ROOT, "docs/notes");
  const index = read("docs/README.md") + read("docs/NOTES-INDEX.md");
  const links = (line) => [...line.matchAll(/\]\(([^)#]+\.md)\)/g)].map((m) => m[1]);
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".md"))) {
    const text = read(`docs/notes/${f}`);
    for (const line of text.split("\n").filter((l) => /^Supersedes:/.test(l))) {
      const olds = links(line);
      assert.ok(olds.length, `docs/notes/${f}: "Supersedes:" needs a markdown link to the note it replaces`);
      for (const old of olds) {
        const oldRel = path.posix.join("docs/notes", old);
        assert.ok(fs.existsSync(path.join(ROOT, oldRel)), `docs/notes/${f} supersedes ${old}, which does not exist`);
        const back = read(oldRel).split("\n").filter((l) => /^Superseded by:/.test(l)).flatMap(links);
        assert.ok(back.includes(f), `${oldRel} needs a line "Superseded by: [..](${f})" — the old note must point at its replacement`);
        // The built notes table (knowledge-gc.mjs --index) flags it from the Superseded by: line itself; a hand row must say it.
        const row = index.split("\n").find((l) => l.includes(`(notes/${path.posix.basename(old)})`));
        if (row) assert.match(row, /superseded/i, `docs/README.md's row for notes/${old} must say it is superseded (by ${f})`);
      }
    }
    for (const line of text.split("\n").filter((l) => /^Superseded by:/.test(l)))
      for (const nu of links(line))
        assert.ok(fs.existsSync(path.join(dir, nu)) && /^Supersedes:/m.test(read(`docs/notes/${nu}`)),
          `docs/notes/${f} says it is superseded by ${nu}, which must exist and carry the matching "Supersedes:" line`);
  }
});

test("MCP server counts in docs/AGENT-SURFACE.md and apex-shared.mdc match .mcp.json", () => {
  const names = Object.keys(JSON.parse(read(".mcp.json")).mcpServers);
  const words = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
  const word = words[names.length];
  assert.ok(word, `.mcp.json has ${names.length} servers; extend the word table`);
  for (const f of ["docs/AGENT-SURFACE.md", ".cursor/rules/apex-shared.mdc"]) {
    const text = read(f);
    const wrong = [...text.matchAll(/\b(?:the|these|all|same|a) (zero|one|two|three|four|five|six|seven|eight|nine|ten)(?= (?:catalog|\*\*stdio|`\.mcp|servers|MCPs)|\*\* )|\b(\w+) servers in `\.mcp\.json`/g)]
      .map((m) => m[1] || m[2]).filter((w) => w !== word);
    assert.deepEqual(wrong, [], `${f} counts MCP servers as ${wrong.join(", ")}; .mcp.json lists ${names.length} (${word})`);
    if (f.endsWith(".mdc")) for (const n of names) assert.ok(text.includes(`\`${n}\``), `${f} omits server ${n}`);
  }
});

test("docs/PHYSICS.md states the ERS deploy formula game.js runs (#10322)", () => {
  // The paragraph once said DEPLOY_A was not PACE-scaled (+86 % at pace 0.5) after
  // sha 734e4ee1 had scaled it: a tuner would compensate for a bias that was gone.
  const token = "DEPLOY_A * pace.k";
  assert.ok(gameSource().includes(token), `js/game.js (or a module carved from it) no longer contains "${token}": update docs/PHYSICS.md and this row`);
  assert.ok(read("docs/PHYSICS.md").includes(token), `docs/PHYSICS.md does not state "${token}" (the deploy formula in js/game.js)`);
});

test("dispatcher routines name land.yml's cron minutes and each status line's real emitter (#10705)", async () => {
  const cron = read(".github/workflows/land.yml").match(/^\s*- cron: "([\d,]+) \* \* \* \*"/m);
  assert.ok(cron, "land.yml carries no minute-list cron");
  const want = cron[1].split(",").map((m) => `:${m.padStart(2, "0")}`).join("/");
  const said = read(".claude/skills/dispatcher/references/routines.md").match(/cron kicks the train at (:\d\d\/:\d\d)/);
  assert.ok(said, "routines.md no longer states when land.yml's cron kicks the train");
  assert.equal(said[1], want, `routines.md says the cron kicks at ${said[1]}; land.yml's cron runs at ${want}`);

  // Each line's emitter, proven by running it (not by grepping its source).
  const board = await import("../../tools/ci/pr-board.mjs");
  const health = await import("../../tools/ci/child-health.mjs");
  const emitted = {
    RETRIGGER: ["pr-board", board.SUGGESTIONS],
    "AT-LAND": ["pr-board", board.ownerGoneLines([{ number: 1, owner: "x", why: "archived", atLand: true }])],
    "LAND-RED": ["child-health", health.landRedLines([{ pr: 1, owner: "x", red: "gate", act: "RECONCILE", next: "n" }])],
  };
  for (const [token, [script, out]] of Object.entries(emitted)) {
    assert.deepEqual(out.filter((l) => l.startsWith(token)).length, 1, `${script}.mjs no longer emits ${token}`);
  }
  const SCRIPTS = ["pr-board", "child-health", "land-stall"];
  const docs = { "dispatcher/references/routines.md": ["RETRIGGER", "LAND-RED", "AT-LAND"], "fleet/references/sentinel.md": ["AT-LAND"] };
  const wrong = [];
  for (const [doc, tokens] of Object.entries(docs)) {
    const lines = read(`.claude/skills/${doc}`).split("\n");
    for (const token of tokens) {
      const script = emitted[token][0];
      const named = lines.filter((l) => new RegExp("`(?:→ )?" + token + "\\b").test(l));
      if (!named.length) wrong.push(`${doc}: no ${token} line`);
      for (const l of named) {
        // Another script named on the line is fine only when a token it emits is on the line too.
        const stray = SCRIPTS.filter((x) => x !== script && l.includes(x)
          && !Object.entries(emitted).some(([t, [e]]) => e === x && l.includes(t)));
        if (!l.includes(script) || stray.length) wrong.push(`${doc}: ${token} is ${script}.mjs's: ${l.trim()}`);
      }
    }
  }
  assert.deepEqual(wrong, []);
});
