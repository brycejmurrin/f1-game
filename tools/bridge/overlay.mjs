#!/usr/bin/env node
/**
 * @doc Phone-bridge overlay: a `dom` reply's element boxes drawn over a `snap` JPEG as one SVG, from files or the issue.
 * @skill phone-bridge
 *
 *   node tools/bridge/overlay.mjs --dom <file.json> [--snap <file.json>] [--out <file.svg>]
 *   node tools/bridge/overlay.mjs --issue <n> [--repo o/r] [--out <file.svg>]
 *
 * A file holds an `apex-result` reply (`{re, cmd, ok, value}`), its `value`, or a `batch` reply whose steps include a
 * `dom` and a `snap`. --issue reads the thread's newest OWNER `dom` and `snap` replies (`fetchThread`: newest pages
 * first, proxy-aware; the token only in the Authorization header). The SVG's viewBox is the page viewport in CSS px;
 * the snap is stretched over it (the canvas fills the viewport). Box colours: controls cyan, headings / roles amber, other ids green; a disabled
 * control is dashed. Prints the SVG path. Issue #6582 unit 5 / #7921 m5; the page side is `dom` in
 * js/agent/apex-bridge.js. Exit: 0 written, 1 no dom reply / GitHub error, 2 bad args (an --out outside artifacts/ or scratch/, an
 * unreadable --dom/--snap file), 3 no token.
 */
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../lib/git-run.mjs";
import { githubToken, NO_TOKEN_HINT } from "../ci/github-token.mjs";
import { exitIfHelp } from "../lib/cli-args.mjs";
import { isMain } from "../lib/is-main.mjs";
import { proxyFetch } from "../lib/proxy-fetch.mjs";
import { parseResult } from "./watch.mjs";

const USAGE = `usage: node tools/bridge/overlay.mjs (--dom <file.json> [--snap <file.json>] | --issue <n> [--repo o/r]) [--out <file.svg>]
  Draws a phone-bridge \`dom\` reply's boxes over a \`snap\` JPEG as one SVG and prints its path.
  --dom <file>   an apex-result reply, its value, or a batch reply holding a dom step
  --snap <file>  the same for a snap (optional: boxes on a dark ground without it)
  --issue <n>    read the newest OWNER dom and snap replies from that bridge issue instead
  --repo o/r     repository (default brycejmurrin/f1-game)
  --out <file>   SVG path under artifacts/ or scratch/ (default artifacts/bridge/overlay-<time>.svg)
  exit: 0 written, 1 no dom reply or GitHub error, 2 bad args, 3 no token`;

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const num = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v) * 100) / 100 : 0);

/** The `dom` / `snap` value inside a reply, its value, or a batch reply's steps; null when absent. */
export function pick(obj, cmd) {
  if (!obj || typeof obj !== "object") return null;
  const isDom = (v) => v && Array.isArray(v.nodes) && Array.isArray(v.viewport);
  const isSnap = (v) => v && typeof v.jpeg === "string" && v.jpeg.startsWith("data:image/jpeg;base64,");
  const want = cmd === "dom" ? isDom : isSnap;
  if (want(obj)) return obj;
  if (want(obj.value)) return obj.value;
  const steps = (obj.value && obj.value.steps) || obj.steps;
  if (Array.isArray(steps)) for (let i = steps.length - 1; i >= 0; i--) { const s = steps[i]; if (s && s.cmd === cmd && want(s.value)) return s.value; }
  return null;
}

/** One drawn box per dom node: position, colour by kind, dashed when disabled, label cut to 32. Pure. */
export function boxes(dom) {
  return (dom && Array.isArray(dom.nodes) ? dom.nodes : []).map((n) => ({
    x: num(n.x), y: num(n.y), w: num(n.w), h: num(n.h),
    colour: n.control ? "#00e5ff" : n.role || /^h[1-3]$/.test(n.tag || "") ? "#ffb000" : "#7cff6b",
    dashed: !!n.disabled, label: String(n.id || n.text || n.tag || "").slice(0, 32) }));
}

/** The SVG for one dom value and an optional snap value. Pure. */
export function overlaySvg(dom, snap) {
  if (!dom || !Array.isArray(dom.nodes)) throw new Error("no dom value");
  const [W, H] = [num(dom.viewport && dom.viewport[0]) || 852, num(dom.viewport && dom.viewport[1]) || 393];
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="monospace" font-size="9">`,
    `<title>${esc("dom " + (dom.screen || "?") + " · " + dom.nodes.length + " nodes")}</title>`];
  out.push(snap && snap.jpeg ? `<image href="${esc(snap.jpeg)}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="none"/>` : `<rect width="${W}" height="${H}" fill="#111"/>`);
  for (const b of boxes(dom)) {
    out.push(`<g><rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="none" stroke="${b.colour}" stroke-width="1"${b.dashed ? ' stroke-dasharray="3 2"' : ""}/>` +
      `<text x="${b.x + 2}" y="${b.y + 9}" fill="${b.colour}" stroke="#000" stroke-width="2" paint-order="stroke">${esc(b.label)}</text></g>`);
  }
  out.push("</svg>");
  return out.join("\n");
}

/** The newest OWNER reply on a thread that holds `cmd`'s value. Pure. */
export function newestReply(comments, cmd) {
  const list = (Array.isArray(comments) ? comments : []).filter((c) => c && c.author_association === "OWNER");
  for (let i = list.length - 1; i >= 0; i--) { const v = pick(parseResult(list[i].body), cmd); if (v) return v; }
  return null;
}

export function parseArgs(argv) {
  const o = { dom: null, snap: null, issue: null, repo: "brycejmurrin/f1-game", out: null };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i], v = argv[i + 1];
    if (!["--dom", "--snap", "--issue", "--repo", "--out"].includes(k) || v == null) throw new Error("unknown or empty flag: " + k);
    o[k.slice(2)] = v; i++;
  }
  if (o.issue != null && !/^\d+$/.test(o.issue)) throw new Error("--issue takes a number");
  if (!o.dom === (o.issue == null)) throw new Error("give --dom <file> or --issue <n>");
  if (o.snap && o.issue != null) throw new Error("--snap goes with --dom");
  return o;
}

/** Regenerable-output roots `--out` may write under (AGENTS.md: artifacts/ or scratch/, never anywhere else; #10976). */
export const OUT_ROOTS = ["artifacts", "scratch"].map((d) => path.join(ROOT, d));

/** `out` resolved, or null when it leaves OUT_ROOTS. Pure. */
export function safeOut(out, roots = OUT_ROOTS) {
  const abs = path.resolve(out);
  return roots.some((r) => abs.startsWith(r + path.sep)) ? abs : null;
}

const PER_PAGE = 100;

/** One GitHub GET as JSON through `fetchImpl`; throws `GitHub <status>` on a non-2xx. */
async function getJson(url, token, fetchImpl) {
  const r = await fetchImpl(url, { headers: { Accept: "application/vnd.github+json", Authorization: "Bearer " + token, "X-GitHub-Api-Version": "2022-11-28" } });
  if (!r.ok) throw new Error("GitHub " + r.status);
  return r.json();
}

/**
 * A bridge thread's comments, oldest first, read NEWEST pages first (#11491): page 1, and when it is full the issue's
 * comment count names the last page, read backwards up to `maxPages` pages. `done(comments)` true stops early (the
 * reply sought is already in the newer pages). `fetchImpl` defaults to the proxy-aware fetch (tools/lib/proxy-fetch.mjs:
 * a bare fetch skips HTTPS_PROXY). A non-array page throws a named error. Shared by overlay.mjs and snap-decode.mjs.
 */
export async function fetchThread(o, token, { fetchImpl = proxyFetch, maxPages = 20, done = null } = {}) {
  const base = `https://api.github.com/repos/${o.repo}/issues/${o.issue}`;
  const page = async (n) => {
    const got = await getJson(`${base}/comments?per_page=${PER_PAGE}&page=${n}`, token, fetchImpl);
    if (!Array.isArray(got)) throw new Error(`GitHub: comments page ${n} of #${o.issue} is not an array (${got === null ? "null" : typeof got})`);
    return got;
  };
  const first = await page(1);
  if (first.length < PER_PAGE) return first;
  const issue = await getJson(base, token, fetchImpl);
  const count = Number(issue && issue.comments);
  if (!Number.isInteger(count) || count < 0) throw new Error(`GitHub: issue #${o.issue} has no comment count`);
  const last = Math.max(1, Math.ceil(count / PER_PAGE));
  let all = [];
  for (let n = last; n >= 1 && n > last - maxPages; n--) {
    all = (n === 1 ? first : await page(n)).concat(all);
    if (done && done(all)) break;
  }
  return all;
}

export async function main(argv, { fetchImpl = proxyFetch, now = Date.now() } = {}) {
  let o;
  try { o = parseArgs(argv); } catch (e) { console.error(e.message + "\n" + USAGE); return 2; }
  if (o.out && !safeOut(o.out)) { console.error(`--out must be under ${OUT_ROOTS.join(" or ")}: ${o.out}`); return 2; }
  let dom, snap = null;
  if (o.issue != null) {
    const token = githubToken();
    if (!token) { console.error(NO_TOKEN_HINT); return 3; }
    let comments;
    const done = (c) => newestReply(c, "dom") && newestReply(c, "snap");
    try { comments = await fetchThread(o, token, { fetchImpl, done }); } catch (e) { console.error(e.message); return 1; }
    dom = newestReply(comments, "dom"); snap = newestReply(comments, "snap");
  } else {
    let flag = "--dom";
    const read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
    try {
      dom = pick(read(o.dom), "dom");
      flag = "--snap";
      if (o.snap) snap = pick(read(o.snap), "snap");
    } catch (e) { console.error(`cannot read the ${flag} file: ${e.message}`); return 2; }
  }
  if (!dom) { console.error("no dom reply found"); return 1; }
  const out = safeOut(o.out || path.join(ROOT, "artifacts", "bridge", "overlay-" + new Date(now).toISOString().replace(/[:.]/g, "-") + ".svg"));
  if (!out) { console.error(`the output path left ${OUT_ROOTS.join(" or ")}`); return 2; }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, overlaySvg(dom, snap));
  console.log(out + (snap ? "" : " (no snap: boxes only)"));
  return 0;
}

if (isMain(import.meta.url)) {
  exitIfHelp(process.argv.slice(2), USAGE);
  process.exitCode = await main(process.argv.slice(2));
}
