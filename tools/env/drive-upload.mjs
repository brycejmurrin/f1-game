#!/usr/bin/env node
/**
 * drive-upload.mjs — make a Google Drive folder and upload files into it (resumable, 64 MiB chunks).
 * @doc Make a Google Drive folder or upload files into one (resumable 64 MiB chunks) with the drive-login token.
 * @skill check-changes
 *
 *   node tools/env/drive-upload.mjs --mkdir <name> [--parent <folder-id>]   # prints id + folder URL
 *   node tools/env/drive-upload.mjs --folder <id> <file>... [--tar]         # --tar packs a directory first
 *
 * Sign in first: `node tools/env/drive-login.mjs` (two steps; the token comes from gcloud with the proxy
 * placeholder CLOUDSDK_AUTH_ACCESS_TOKEN dropped). The token is re-read per chunk, so a long upload outlives one
 * token, and it is never printed or logged. A directory is refused unless --tar is given; the tarball is built
 * under artifacts/tmp/drive-upload/ and removed after a successful upload. Node's fetch reads HTTPS_PROXY only
 * with NODE_USE_ENV_PROXY=1 (Node 22.21+), so the tool re-executes itself with it when a proxy is set.
 *
 * Drive API: a folder is `POST /drive/v3/files` with {name, mimeType: "application/vnd.google-apps.folder"}
 * (+ `parents` from --parent). A file opens a resumable session (`POST /upload/drive/v3/files?uploadType=resumable`,
 * metadata name + parents, `X-Upload-Content-Length`), then PUTs 64 MiB chunks with `Content-Range: bytes a-b/size`.
 * HTTP 308 means continue from Drive's `Range` header; 200/201 ends with the file resource. A 5xx, 429 or network
 * error retries up to 4 times after asking Drive how much it holds (an empty PUT whose Content-Range has `*` for the
 * range); a probe that fails the same way spends one of those retries. The session `Location` must be https on
 * googleapis.com (`checkSessionUrl`), or the upload stops before the token is sent there.
 * Tests: tests/unit/drive-upload.test.mjs (no network).
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { exitIfHelp } from "../lib/cli-args.mjs";
import { isMain } from "../lib/is-main.mjs";
import { accessToken } from "./drive-login.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SELF = fileURLToPath(import.meta.url);
export const TAR_DIR = path.join(ROOT, "artifacts/tmp/drive-upload");
export const CHUNK = 64 * 1024 * 1024; // a multiple of 256 KiB, as Drive requires for every non-final chunk
const API = "https://www.googleapis.com";
const FOLDER_MIME = "application/vnd.google-apps.folder";

export const USAGE = `usage: node tools/env/drive-upload.mjs --mkdir <name> [--parent <folder-id>]
       node tools/env/drive-upload.mjs --folder <folder-id> <file>... [--tar]
  --mkdir   create a Drive folder; prints its id and https://drive.google.com/drive/folders/<id>
  --folder  upload each file into that folder (resumable, ${CHUNK / 1048576} MiB chunks)
  --tar     pack a directory argument into <name>.tar.gz first (otherwise a directory is refused)
  Sign in first: node tools/env/drive-login.mjs. The token is never printed.`;

const ID = /^[A-Za-z0-9_-]{10,}$/;

/** Parse argv into { mode: "mkdir"|"upload", name, parent, folder, files, tar }. Throws on bad input. */
export function parseUploadArgs(argv) {
  const out = { mode: null, name: null, parent: null, folder: null, files: [], tar: false };
  const value = (i, flag) => {
    const v = argv[i];
    if (v === undefined || v.startsWith("--")) throw new Error(`${flag} needs a value`);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i];
    let inline;
    const eq = a.startsWith("--") ? a.indexOf("=") : -1;
    if (eq > 0) { inline = a.slice(eq + 1); a = a.slice(0, eq); }
    const take = () => (inline !== undefined ? inline : value(++i, a));
    if (a === "--mkdir") out.name = take();
    else if (a === "--parent") out.parent = take();
    else if (a === "--folder") out.folder = take();
    else if (a === "--tar") out.tar = true;
    else if (a === "--") { out.files.push(...argv.slice(i + 1)); break; }
    else if (a.startsWith("-")) throw new Error(`unknown flag: ${argv[i]}\n${USAGE}`);
    else out.files.push(a);
  }
  if (out.name !== null && out.folder !== null) throw new Error("use --mkdir or --folder, not both");
  if (out.name !== null) {
    if (out.files.length || out.tar) throw new Error("--mkdir takes a folder name only");
    if (!out.name.trim()) throw new Error("--mkdir needs a non-empty name");
    if (out.parent !== null && !ID.test(out.parent)) throw new Error(`--parent is not a Drive id: ${out.parent}`);
    out.mode = "mkdir";
    return out;
  }
  if (out.folder !== null) {
    if (out.parent !== null) throw new Error("--parent goes with --mkdir");
    if (!ID.test(out.folder)) throw new Error(`--folder is not a Drive id: ${out.folder}`);
    if (!out.files.length) throw new Error("--folder needs at least one file");
    out.mode = "upload";
    return out;
  }
  throw new Error(USAGE);
}

export const folderUrl = (id) => `https://drive.google.com/drive/folders/${id}`;

/** The Content-Range header for bytes [start, start+len) of a `size`-byte upload. */
export function contentRange(start, len, size) {
  if (size === 0) return "bytes */0";
  if (len <= 0 || start < 0 || start + len > size) throw new RangeError(`bad chunk ${start}+${len} of ${size}`);
  return `bytes ${start}-${start + len - 1}/${size}`;
}

/** Chunks [{ start, len }] covering a `size`-byte file; an empty file is one empty chunk. */
export function chunkPlan(size, chunk = CHUNK) {
  if (!(chunk > 0) || chunk % (256 * 1024)) throw new RangeError("chunk must be a positive multiple of 256 KiB");
  if (size === 0) return [{ start: 0, len: 0 }];
  const out = [];
  for (let start = 0; start < size; start += chunk) out.push({ start, len: Math.min(chunk, size - start) });
  return out;
}

/** Next byte to send after a 308: one past the end of Drive's `Range: bytes=0-N` header (0 when absent). */
export function nextOffset(rangeHeader) {
  const m = /^bytes=0-(\d+)$/.exec(String(rangeHeader || "").trim());
  return m ? Number(m[1]) + 1 : 0;
}

/** Re-exec with NODE_USE_ENV_PROXY=1 when a proxy is configured and fetch would ignore it. Returns an exit code or null. */
function proxyReexec(argv) {
  const proxied = process.env.HTTPS_PROXY || process.env.https_proxy;
  if (!proxied || process.env.NODE_USE_ENV_PROXY) return null;
  const r = spawnSync(process.execPath, [...process.execArgv, "--disable-warning=UNDICI-EHPA", SELF, ...argv], {
    stdio: "inherit", env: { ...process.env, NODE_USE_ENV_PROXY: "1" },
  });
  return r.status ?? 1;
}

async function errorText(res) {
  try { return (await res.text()).slice(0, 300).replace(/\s+/g, " "); } catch { return ""; }
}

async function mkdir(name, parent) {
  const body = { name, mimeType: FOLDER_MIME };
  if (parent) body.parents = [parent];
  const res = await fetch(`${API}/drive/v3/files?fields=id,name&supportsAllDrives=true`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken()}`, "Content-Type": "application/json; charset=UTF-8" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`mkdir failed: HTTP ${res.status} ${await errorText(res)}`);
  return (await res.json()).id;
}

/**
 * The resumable-session URL from Drive's `Location` header, or an Error when it is not https on googleapis.com
 * (www.googleapis.com or a *.googleapis.com host, default port, no userinfo). Every chunk PUT carries the Bearer
 * token to this URL, so anything else is refused before a byte is sent.
 */
export function checkSessionUrl(location) {
  let u;
  try { u = new URL(String(location || "")); } catch { return new Error("session URL is not a URL"); }
  const host = u.hostname.toLowerCase();
  const google = host === "www.googleapis.com" || host.endsWith(".googleapis.com");
  if (u.protocol !== "https:" || !google || u.port || u.username || u.password) {
    return new Error(`session URL is not https on googleapis.com (host ${host || "none"}); refusing to send the token`);
  }
  return null;
}

/** A failed request worth retrying: a network error (status 0), a 5xx or a 429. */
const isTransient = (status) => status === 0 || status >= 500 || status === 429;

/** Ask Drive how much of an interrupted upload it holds. Returns { done, offset, result }; an Error carries .status. */
async function uploadStatus(session, size, { fetchFn, token }) {
  let res;
  try {
    res = await fetchFn(session, {
      method: "PUT", redirect: "manual",
      headers: { Authorization: `Bearer ${token()}`, "Content-Range": `bytes */${size}` },
    });
  } catch (e) {
    throw Object.assign(new Error(`upload status: ${e.message}`), { status: 0 });
  }
  if (res.status === 308) return { done: false, offset: nextOffset(res.headers.get("range")) };
  if (res.ok) return { done: true, result: await res.json() };
  throw Object.assign(new Error(`upload status: HTTP ${res.status} ${await errorText(res)}`), { status: res.status });
}

const MAX_RETRIES = 4;

/**
 * Upload one file into `folder` through a resumable session. Returns Drive's file resource.
 * `fetchFn`, `token` and `sleep` are injectable for the offline unit test. After a transient failure the next
 * step is a status probe (after a backoff); a probe that fails transiently consumes a retry like a failed PUT.
 */
export async function uploadFile(folder, file, { fetchFn = fetch, token = accessToken,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const size = fs.statSync(file).size;
  const start = await fetchFn(`${API}/upload/drive/v3/files?uploadType=resumable&fields=id,name,size&supportsAllDrives=true`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token()}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Length": String(size),
    },
    body: JSON.stringify({ name: path.basename(file), parents: [folder] }),
  });
  if (!start.ok) throw new Error(`start ${file}: HTTP ${start.status} ${await errorText(start)}`);
  const session = start.headers.get("location");
  if (!session) throw new Error(`start ${file}: no session URL`);
  const bad = checkSessionUrl(session);
  if (bad) throw new Error(`start ${file}: ${bad.message}`);
  const fd = fs.openSync(file, "r");
  try {
    let offset = 0;
    let retries = 0;
    let probe = false;
    for (;;) {
      if (probe) {
        await sleep(1000 * 2 ** retries);
        let st;
        try {
          st = await uploadStatus(session, size, { fetchFn, token });
        } catch (e) {
          if (!isTransient(e.status) || ++retries > MAX_RETRIES) throw new Error(`upload ${file}: ${e.message}`);
          continue; // probe again after a longer backoff
        }
        probe = false;
        if (st.done) return st.result;
        offset = st.offset;
      }
      const len = Math.min(CHUNK, size - offset);
      const buf = Buffer.alloc(len);
      if (len) fs.readSync(fd, buf, 0, len, offset);
      let res;
      try {
        res = await fetchFn(session, {
          method: "PUT", redirect: "manual",
          headers: { Authorization: `Bearer ${token()}`, "Content-Range": contentRange(offset, len, size) },
          body: buf,
        });
      } catch (e) {
        res = { status: 0, err: e };
      }
      if (res.status === 200 || res.status === 201) return await res.json();
      if (res.status === 308) {
        const next = nextOffset(res.headers.get("range"));
        if (next > offset) retries = 0;
        else if (++retries > MAX_RETRIES) throw new Error(`upload ${file}: Drive kept no bytes past ${offset}`);
        offset = next;
        process.stderr.write(`  ${file}: ${offset}/${size}\n`);
        continue;
      }
      if (!isTransient(res.status) || ++retries > MAX_RETRIES) {
        const why = res.err ? res.err.message : `HTTP ${res.status} ${await errorText(res)}`;
        throw new Error(`upload ${file}: ${why}`);
      }
      probe = true;
    }
  } finally {
    fs.closeSync(fd);
  }
}

/** Resolve each argument to a regular file, tarring directories when allowed. Throws before any network call. */
export function resolveInputs(files, { tar = false, statFn = fs.statSync } = {}) {
  return files.map((f) => {
    let st;
    try { st = statFn(f); } catch { throw new Error(`not found: ${f}`); }
    if (st.isDirectory()) {
      if (!tar) throw new Error(`${f} is a directory: pass --tar to upload it as <name>.tar.gz`);
      return { src: f, dir: true };
    }
    if (!st.isFile()) throw new Error(`not a regular file: ${f}`);
    return { src: f, dir: false };
  });
}

function tarDir(dir) {
  fs.mkdirSync(TAR_DIR, { recursive: true });
  const abs = path.resolve(dir);
  const base = path.basename(abs);
  const out = path.join(TAR_DIR, `${base}.tar.gz`);
  const r = spawnSync("tar", ["-czf", out, "-C", path.dirname(abs), base], { stdio: ["ignore", "ignore", "inherit"] });
  if (r.status !== 0) throw new Error(`tar failed for ${dir}`);
  return out;
}

export async function main(argv = process.argv.slice(2)) {
  exitIfHelp(argv, USAGE);
  let args;
  let inputs = [];
  try {
    args = parseUploadArgs(argv);
    if (args.mode === "upload") inputs = resolveInputs(args.files, { tar: args.tar });
  } catch (e) { console.error(e.message); return 2; }
  const re = proxyReexec(argv);
  if (re !== null) return re;
  try {
    accessToken(); // fail fast, before any tarball or request
    if (args.mode === "mkdir") {
      const id = await mkdir(args.name, args.parent);
      console.log(`${id}\n${folderUrl(id)}`);
      return 0;
    }
    for (const inp of inputs) {
      const file = inp.dir ? tarDir(inp.src) : inp.src;
      const res = await uploadFile(args.folder, file);
      console.log(`OK ${inp.src} -> ${res.id} ${res.size ?? ""}`.trimEnd());
      if (inp.dir) fs.rmSync(file, { force: true });
    }
    console.log(folderUrl(args.folder));
    return 0;
  } catch (e) {
    console.error(e.message);
    return 1;
  }
}

if (isMain(import.meta.url)) main().then((c) => process.exit(c));
