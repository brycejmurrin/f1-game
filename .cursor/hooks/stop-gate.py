#!/usr/bin/env python3
"""Cursor stop gate and the session test ledger.

Stop (stdin is the stop payload; stdout is {} or {"followup_message": "..."}).
A follow-up is returned only when this stop follows a ready flip or a claim of
ready/land (assistant text, transcript, or a gh/PR-update command) and one of
these is missing:

  (a) the open PR's changed_files is greater than 0
  (b) every OWNED tests/unit file has a pass in the session ledger
  (c) no test file has 3 or more fail rows in that ledger
  (d) ready-tier ci.yml for the head is not still in_progress, once per head
      (a draft PR's fast run is not the ready tier)

loop_limit on the hook is 3. Status aborted/error does not follow up.
The busy ready-tier run (d) follows up once per head: the head sha is written
to .cursor/state/ci-nag, and a later stop on that head whose only miss is that
run returns {}. Any other miss still follows up every time.
A merged or closed PR for the branch (the same pulls read, state=all) makes
stop_main return {} and delete .cursor/state/ready-claim.

Ledger: .cursor/state/test-ledger.jsonl (gitignored). shell-guard.sh appends one
row per test file after a node --test or tooling-fast.mjs command, and edit-guard.sh
one `edit` row per allowed edit. Three consecutive fails of the same file (no pass
or allowed edit of that file between them) deny
later Edit and Shell calls that name that file or a production path it imports
or quotes. agent_message starts with
"stop BLOCKED; paste the failing assertion into not-run".

FORBIDDEN production rule: when every test whose latest row is fail matches a
FORBIDDEN glob, edits and shell commands that name a production path are denied
the same way. The globs are read from .cursor/state/brief.txt and, if that file
has no FORBIDDEN section, from the open PR body (one gh read per HEAD, cached).
OWNED is read from the same places. Markers are a line OWNED: or FORBIDDEN:,
then paths or globs (bullets or commas). OWNED tests: is a separate list of
test files, not a second copy of OWNED. A sentence that only starts with OWNED
(the nag "OWNED unit tests:") is not a marker. If neither source has the
marker, the 3-fail block still runs and the FORBIDDEN production rule does not.

Tests set APEX_STATE_DIR and APEX_STOP_FIXTURE. APEX_STOP_OFFLINE=1 skips gh.
"""
import json
import os
import re
import shlex
import subprocess
import sys

ANSI = re.compile(r"\x1b\[[0-9;]*m")
REL_IMPORT = re.compile(r"""(?:from|import|require\()\s*(?:\(\s*)?['"](\.[^'"]+)['"]""")
QUOTED_PROD = re.compile(r"""['"]((?:\.cursor/|\.claude/hooks/|js/|tools/)[^'"]+\.(?:mjs|js|cjs|py|sh))['"]""")
HEADER_FORBIDDEN = re.compile(r"^(?:#{1,6}\s*)?FORBIDDEN\b\s*:?\s*(.*)$", re.I)
HEADER_OWNED = re.compile(r"^(?:#{1,6}\s*)?OWNED\b(.*)$", re.I)
OWNED_TESTS_REST = re.compile(r"\s+tests\s*(?::\s*(.*)|\s*)$", re.I)
ATX = re.compile(r"^#{1,6}\s")
FAIL_SUM = re.compile(r"(?m)^[ℹ#]\s*fail\s+(\d+)")
MARK_LINE = re.compile(r"^\s*([✔✓✖✘×])\s+(\S+)")
TF_LINE = re.compile(r"^(?:\[tooling-fast\]\s+)?(PASS|FAIL)\s+\d+/\d+\s+(\S+)")
TF_QUIET_PASS = re.compile(r"(?m)^=\s+tooling-fast\s+passed\s+\(\d+\s+files?,\s*0\s+failed\)")
TAP_LINE = re.compile(r"^(not ok|ok)\s+\d+\s+-\s+(\S+)")
FILE_EXT = re.compile(r"\.(?:mjs|cjs|js)$")
NODE_BIN = re.compile(r"(?:^|[\s;&|`(/])node(?:\s|$)")
NEGATION = re.compile(r"\b(not|never|don't|do not|keep(?:ing)? (?:it |the pr )?draft|stay draft)\b", re.I)
CLAIM_SKIP = re.compile(
    r"--help\b|hook probe|false positive|not a (?:ready|claim)|checklist failing|will not (?:follow up|flip)",
    re.I,
)
CLAIM_PATTERNS = (
    re.compile(r"ready_for_review"),
    re.compile(r"\bgh\s+pr\s+ready\b"),
    re.compile(r'"draft"\s*:\s*false'),
    re.compile(r"\bdraft\s*[:=]\s*false\b"),
    re.compile(r"\bready for review\b", re.I),
    re.compile(r"\b(?:add|adding|added) the `?land`? label\b", re.I),
    re.compile(r"\bflipped? (?:the pr |it )?ready\b", re.I),
    re.compile(r"\bthis pr is ready\b", re.I),
    re.compile(r"\bmarked (?:the pr |it )?ready\b", re.I),
)
CI_BUSY = {"in_progress", "queued", "pending", "waiting", "requested"}
BLOCK = "stop BLOCKED; paste the failing assertion into not-run"
ROUTE = "steward references/vendors.md §Hook refusals"


def root():
    return os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def state_dir():
    return os.environ.get("APEX_STATE_DIR") or os.path.join(root(), ".cursor", "state")


def ledger_path():
    return os.environ.get("APEX_LEDGER_PATH") or os.path.join(state_dir(), "test-ledger.jsonl")


def brief_path():
    return os.path.join(state_dir(), "brief.txt")


def claim_path():
    return os.path.join(state_dir(), "ready-claim")


def ci_nag_path():
    return os.path.join(state_dir(), "ci-nag")


def cache_path():
    return os.path.join(state_dir(), "pr-body.txt")


def canonical_rel(p):
    if not isinstance(p, str):
        return ""
    p = p.replace("\\", "/").strip().strip("'\"")
    if p.startswith("./"):
        p = p[2:]
    base = root().replace("\\", "/")
    if p.startswith(base + "/"):
        p = p[len(base) + 1:]
    return p


def git_out(*args):
    try:
        r = subprocess.run(["git", "-C", root(), *args], capture_output=True, text=True, timeout=5)
    except (subprocess.TimeoutExpired, OSError):
        return ""
    return r.stdout.strip() if r.returncode == 0 else ""


def fixture():
    path = os.environ.get("APEX_STOP_FIXTURE")
    if not path:
        return None
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
    return data if isinstance(data, dict) else {}


def offline():
    return os.environ.get("APEX_STOP_OFFLINE") == "1" or fixture() is not None


def gh_api(path, jq):
    fx = fixture()
    if isinstance(fx, dict):
        mocks = fx.get("gh")
        if isinstance(mocks, dict):
            for suffix, payload in mocks.items():
                if suffix in path:
                    return payload
    if offline():
        return None
    try:
        r = subprocess.run(["gh", "api", path, "--jq", jq], capture_output=True, text=True, timeout=12)
    except (subprocess.TimeoutExpired, OSError):
        return None
    if r.returncode != 0 or not r.stdout.strip():
        return None
    try:
        return json.loads(r.stdout)
    except json.JSONDecodeError:
        return None


def cache_body(sha, body):
    if not sha:
        return
    os.makedirs(state_dir(), exist_ok=True)
    tmp = cache_path() + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        fh.write(sha + "\n" + (body or ""))
    os.replace(tmp, cache_path())


def cached_body():
    path = cache_path()
    if not os.path.isfile(path):
        return None
    try:
        text = open(path, encoding="utf-8").read()
    except OSError:
        return None
    sha, _, body = text.partition("\n")
    head = git_out("rev-parse", "HEAD")
    if head and sha != head:
        return None
    return body


def enrich_pull_list_row(data):
    """List pulls omits changed_files; fetch the PR resource when needed."""
    if not isinstance(data, dict):
        return data
    num = data.get("number")
    if num is None:
        return data
    if isinstance(data.get("changed_files"), int):
        return data
    detail = gh_api(
        "repos/brycejmurrin/f1-game/pulls/%s" % num,
        "{changed_files,draft,body}",
    )
    if not isinstance(detail, dict):
        return data
    if isinstance(detail.get("changed_files"), int):
        data["changed_files"] = detail["changed_files"]
    if data.get("draft") is None and "draft" in detail:
        data["draft"] = detail["draft"]
    if not data.get("body") and detail.get("body"):
        data["body"] = detail["body"]
    return data


def fetch_pr_body():
    if offline() or cached_body() is not None:
        return
    sha = git_out("rev-parse", "HEAD")
    branch = git_out("rev-parse", "--abbrev-ref", "HEAD")
    if not branch or branch == "HEAD":
        if sha:
            cache_body(sha, "")
        return
    data = gh_api(
        "repos/brycejmurrin/f1-game/pulls?head=brycejmurrin:%s&state=open" % branch,
        ".[0] | {changed_files,draft,body,sha:.head.sha,number}",
    )
    if not isinstance(data, dict):
        if sha:
            cache_body(sha, "")
        return
    data = enrich_pull_list_row(data)
    cache_body(data.get("sha") or sha, data.get("body") or "")


def brief_text(fetch=False):
    chunks = []
    path = brief_path()
    if os.path.isfile(path):
        try:
            chunks.append(open(path, encoding="utf-8").read())
        except OSError:
            pass
    fx = fixture()
    if fx is not None and fx.get("pr_body"):
        chunks.append(fx["pr_body"])
    else:
        if fetch:
            fetch_pr_body()
        cached = cached_body()
        if cached:
            chunks.append(cached)
    if not chunks:
        return None
    return "\n".join(chunks)


def split_paths(text):
    out = []
    text = re.sub(r"^[-*]\s*", "", text.strip()).strip("`")
    for bit in re.split(r"[,\s]+", text):
        bit = bit.strip("`").strip()
        if not bit or bit.startswith("<") or bit.startswith("("):
            continue
        if "/" in bit or "*" in bit or bit.endswith((".mjs", ".js", ".cjs", ".py", ".sh", ".json", ".yml", ".yaml")):
            out.append(bit)
    return out


def heading(stripped):
    """OWNED: and FORBIDDEN: stay section headings. OWNED tests: is its own list.
    'OWNED unit tests: …' is the nag sentence, not a heading."""
    forbidden = HEADER_FORBIDDEN.match(stripped)
    if forbidden:
        return "FORBIDDEN", forbidden.group(1) or ""
    owned = HEADER_OWNED.match(stripped)
    if not owned:
        return None
    rest = owned.group(1) or ""
    tests = OWNED_TESTS_REST.match(rest)
    if tests:
        return "OWNED TESTS", tests.group(1) or ""
    if re.match(r"\s*:", rest) or re.match(r"\s*$", rest):
        colon = re.match(r"\s*:\s*(.*)$", rest)
        return "OWNED", (colon.group(1) if colon else "") or ""
    return None


def section(text, name):
    want = name.upper()
    mode = None
    out = []
    for line in (text or "").splitlines():
        stripped = line.strip()
        found = heading(stripped)
        if found:
            mode, tail = found
            if mode == want and tail.strip():
                out.extend(split_paths(tail))
            continue
        if mode != want or not stripped or stripped.startswith("```"):
            if stripped.startswith("```"):
                mode = None
            continue
        if ATX.match(stripped):
            mode = None
            continue
        out.extend(split_paths(stripped))
    seen = set()
    uniq = []
    for path in out:
        if path in seen:
            continue
        seen.add(path)
        uniq.append(path)
    return uniq


def glob_match(pat, path):
    path = canonical_rel(path)
    pat = pat.replace("\\", "/").lstrip("./")
    if pat.endswith("/**"):
        base = pat[:-3].rstrip("/")
        return path == base or path.startswith(base + "/")
    if pat.endswith("*") and pat.count("*") == 1 and not pat.endswith("/**"):
        prefix = pat[:-1]
        if not prefix:
            return False
        if "/" in pat:
            return path.startswith(prefix)
        return os.path.basename(path).startswith(prefix)
    if "/" not in pat and "*" not in pat:
        return path == pat or path.endswith("/" + pat)
    return path == pat


def is_production(path):
    rel = canonical_rel(path)
    base = os.path.basename(rel)
    if base.endswith((".test.mjs", ".test.js", ".test.cjs", ".spec.js")):
        return False
    if rel.startswith("tests/"):
        return False
    return bool(rel)


def load_rows():
    path = ledger_path()
    if not os.path.isfile(path):
        return []
    rows = []
    try:
        lines = open(path, encoding="utf-8", errors="replace")
    except OSError:
        return []
    for line in lines:
        line = line.strip()
        if not line:
            continue
        try:
            row = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(row, dict) and row.get("file") and row.get("result") in ("pass", "fail", "edit"):
            rows.append(row)
    return rows


def append_rows(items):
    if not items:
        return
    path = ledger_path()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "a", encoding="utf-8") as fh:
        for item in items:
            fh.write(json.dumps(item, separators=(",", ":")) + "\n")


def resolve_test_path(test_file):
    if os.path.isabs(test_file) and os.path.isfile(test_file):
        return test_file
    cand = os.path.join(root(), canonical_rel(test_file))
    return cand if os.path.isfile(cand) else ""


def production_targets(test_file):
    src = resolve_test_path(test_file)
    if not src:
        return []
    try:
        text = open(src, encoding="utf-8", errors="replace").read()
    except OSError:
        return []
    out = []
    base = os.path.dirname(src)
    for spec in REL_IMPORT.findall(text):
        cand = os.path.normpath(os.path.join(base, spec))
        found = ""
        for ext in ("", ".js", ".mjs", ".cjs", ".json"):
            trial = cand if ext == "" else cand + ext
            if os.path.isfile(trial):
                found = trial
                break
        if not found:
            continue
        rel = canonical_rel(found)
        if rel and not rel.startswith("..") and is_production(rel):
            out.append(rel)
    for spec in QUOTED_PROD.findall(text):
        rel = canonical_rel(spec)
        if rel and is_production(rel):
            out.append(rel)
    return sorted(set(out))


def command_test_files(command):
    try:
        parts = shlex.split(command, posix=True)
    except ValueError:
        return []
    files = []
    i = 0
    while i < len(parts):
        if os.path.basename(parts[i]) in ("node", "nodejs"):
            argv = []
            i += 1
            while i < len(parts) and parts[i] not in ("&&", "||", ";", "|"):
                argv.append(parts[i])
                i += 1
            if "--test" in argv or any(os.path.basename(a) == "tooling-fast.mjs" for a in argv):
                for arg in argv:
                    if arg.startswith("-") or os.path.basename(arg) == "tooling-fast.mjs":
                        continue
                    if FILE_EXT.search(arg) or arg.startswith("tests/") or "/tests/" in arg:
                        files.append(canonical_rel(arg))
        else:
            i += 1
    return files


def is_node_test(command):
    cmd = command or ""
    return ("--test" in cmd or "tooling-fast.mjs" in cmd) and NODE_BIN.search(cmd) is not None


def _marked_path(token, failed):
    token = token.rstrip(")")
    found = FILE_EXT.search(token)
    if not found:
        return None
    return canonical_rel(token[:found.end()]), ("fail" if failed else "pass")


def parse_results(command, output):
    text = ANSI.sub("", output or "")
    files = command_test_files(command)
    marks = {}
    for line in text.splitlines():
        runner = TF_LINE.match(line.strip())
        if runner:
            marked = _marked_path(runner.group(2), runner.group(1) == "FAIL")
            if marked:
                marks[marked[0]] = marked[1]
            continue
        match = MARK_LINE.match(line)
        if match:
            marked = _marked_path(match.group(2), match.group(1) in "✖✘×")
            if marked:
                marks[marked[0]] = marked[1]
            continue
        tap = TAP_LINE.match(line.strip())
        if tap:
            marked = _marked_path(tap.group(2), tap.group(1) == "not ok")
            if marked:
                marks[marked[0]] = marked[1]
    if marks:
        return marks
    if "tooling-fast.mjs" in (command or "") and TF_QUIET_PASS.search(text):
        brief = brief_text(fetch=False)
        owned_units = [
            p
            for p in dedupe_paths(section(brief, "OWNED") + section(brief, "OWNED TESTS"))
            if p.startswith("tests/unit/") and FILE_EXT.search(p)
        ]
        targets = files or owned_units
        if targets:
            return {path: "pass" for path in targets}
    summary = FAIL_SUM.search(text)
    if not summary or not files:
        return {}
    failed = int(summary.group(1))
    if failed == 0:
        return {path: "pass" for path in files}
    if len(files) == 1:
        return {files[0]: "fail"}
    # Several files and no per-file marks: a failing test's stack names its own file.
    # Record a fail for each file the output names; the others get no row (unknown).
    return {path: "fail" for path in files if path in text}


def record(raw):
    try:
        payload = json.loads(raw or "{}")
    except json.JSONDecodeError:
        return 0
    if not isinstance(payload, dict):
        return 0
    command = payload.get("command") or ""
    if not is_node_test(command):
        return 0
    rows = []
    for path, result in parse_results(command, payload.get("output") or "").items():
        rows.append({"file": path, "result": result, "targets": production_targets(path)})
    append_rows(rows)
    if rows:
        clear_parent_block_if_free()
    return 0


def touches(command, paths):
    cmd = (command or "").replace("\\", "/")
    base = root().replace("\\", "/")
    for path in paths:
        if not path:
            continue
        if path in cmd or (base + "/" + path) in cmd:
            return True
    return False


def path_hit(path, blob):
    rel = canonical_rel(path)
    for item in blob:
        if rel == item or rel.endswith("/" + item) or item.endswith("/" + rel):
            return True
    return False


def fail_streak_counts(rows):
    """Consecutive fail rows per file; a pass or an allowed-edit row of that file resets it."""
    streaks = {}
    for row in rows:
        path = canonical_rel(row["file"])
        result = row.get("result")
        if result in ("pass", "edit"):
            streaks[path] = 0
        elif result == "fail":
            streaks[path] = streaks.get(path, 0) + 1
    return streaks


PARENT_BLOCK = "cursor-parent-guard-block"


def set_parent_block(on):
    """shell-guard.sh subagentStart refuses a writing child while this file exists."""
    path = os.path.join(state_dir(), PARENT_BLOCK)
    try:
        if on:
            os.makedirs(state_dir(), exist_ok=True)
            with open(path, "w", encoding="utf-8") as fh:
                fh.write("blocked\n")
        elif os.path.exists(path):
            os.remove(path)
    except OSError:
        pass


def clear_parent_block_if_free():
    if all(count < 3 for count in fail_streak_counts(load_rows()).values()):
        set_parent_block(False)


def note_edit(path):
    rel = canonical_rel(path)
    if rel:
        append_rows([{"file": rel, "result": "edit"}])
        clear_parent_block_if_free()
    return 0


def block_reason(paths, command):
    rows = load_rows()
    if not rows:
        return ""
    latest = {}
    stored = {}
    for row in rows:
        path = canonical_rel(row["file"])
        if row.get("result") in ("pass", "fail"):
            latest[path] = row["result"]
        for target in row.get("targets") or []:
            stored.setdefault(path, set()).add(canonical_rel(target))
    counts = fail_streak_counts(rows)
    touched = [canonical_rel(p) for p in paths if p]
    for path, count in counts.items():
        if count < 3:
            continue
        blob = set(stored.get(path, ()))
        blob.update(production_targets(path))
        blob.add(path)
        if any(path_hit(item, blob) for item in touched) or touches(command, blob):
            return "%s (%s failed %d times; route: %s)" % (BLOCK, path, count, ROUTE)
    failing = [path for path, result in latest.items() if result == "fail"]
    if not failing:
        return ""
    text = brief_text(fetch=True)
    if text is None or not re.search(r"(?im)^(?:#{1,6}\s*)?FORBIDDEN\b", text):
        return ""
    patterns = section(text, "FORBIDDEN")
    if not patterns or not all(any(glob_match(pat, path) for pat in patterns) for path in failing):
        return ""
    produced = [path for path in touched if is_production(path)]
    for token in re.findall(r"[\w./-]+\.(?:mjs|js|cjs|py|sh|json|yml|md)", command or ""):
        rel = canonical_rel(token)
        if is_production(rel):
            produced.append(rel)
    if not produced:
        return ""
    return "%s (failing test %s is on the brief FORBIDDEN list; route: %s)" % (BLOCK, failing[0], ROUTE)


def payload_command(raw):
    try:
        payload = json.loads(raw or "{}")
    except json.JSONDecodeError:
        return ""
    if not isinstance(payload, dict):
        return ""
    tool_input = payload.get("tool_input")
    if isinstance(tool_input, dict) and tool_input.get("command"):
        return tool_input["command"]
    if isinstance(tool_input, str):
        try:
            parsed = json.loads(tool_input)
        except json.JSONDecodeError:
            parsed = None
        if isinstance(parsed, dict) and parsed.get("command"):
            return parsed["command"]
    return payload.get("command") or ""


def write_claim(reason):
    os.makedirs(state_dir(), exist_ok=True)
    path = claim_path()
    if os.path.exists(path):
        return
    with open(path, "w", encoding="utf-8") as fh:
        fh.write((reason or "claim")[:400])


def command_is_help_probe(command):
    if not command:
        return False
    try:
        parts = shlex.split(command, posix=True)
    except ValueError:
        return False
    for part in parts:
        if part in ("--help", "-h") or part.startswith("--help="):
            return True
    return False


def claims_ready(text):
    kept = []
    for sentence in re.split(r"[.\n]", text or ""):
        if NEGATION.search(sentence):
            continue
        if CLAIM_SKIP.search(sentence):
            continue
        kept.append(sentence)
    body = "\n".join(kept)
    return any(pat.search(body) for pat in CLAIM_PATTERNS)


def note_command(raw):
    command = payload_command(raw)
    if command_is_help_probe(command):
        return 0
    if re.search(r"\bgh\s+pr\s+ready\b", command):
        write_claim(command[:240])
        return 0
    if re.search(r"\bgh\s+api\b", command) and (
        "ready_for_review" in command or re.search(r"draft[\s\"':=]+false", command)
    ):
        write_claim(command[:240])
    return 0


def note_tool(raw):
    try:
        payload = json.loads(raw or "{}")
    except json.JSONDecodeError:
        return 0
    if not isinstance(payload, dict):
        return 0
    name = str(payload.get("tool_name") or "")
    blob = json.dumps(payload.get("tool_input") if payload.get("tool_input") is not None else {})
    short = name[4:] if name.startswith("MCP:") else name
    if short in ("ManagePullRequest", "update_pull_request") and (
        re.search(r'"draft"\s*:\s*false', blob) or "ready_for_review" in blob
    ):
        write_claim(short + " " + blob[:180])
    return 0


def note_claim_text(raw):
    text = raw
    try:
        payload = json.loads(raw or "{}")
    except json.JSONDecodeError:
        payload = None
    if isinstance(payload, dict):
        text = payload.get("text") or ""
    if claims_ready(text or ""):
        write_claim((text or "")[:240])
    return 0


def transcript_claims(text):
    assistant = []
    saw_json = False
    for line in text.splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            payload = json.loads(line)
        except json.JSONDecodeError:
            continue
        if not isinstance(payload, dict):
            continue
        saw_json = True
        role = str(payload.get("role") or payload.get("type") or "").lower()
        if role not in ("assistant", "ai", "model"):
            continue
        content = payload.get("text") or payload.get("content") or payload.get("message") or ""
        if isinstance(content, list):
            bits = []
            for item in content:
                bits.append(item.get("text", "") if isinstance(item, dict) else str(item))
            content = " ".join(bits)
        assistant.append(str(content))
    if saw_json:
        return claims_ready("\n".join(assistant))
    return claims_ready(text)


def read_ci_nag():
    path = ci_nag_path()
    if not os.path.isfile(path):
        return ""
    try:
        return open(path, encoding="utf-8").read().strip()
    except OSError:
        return ""


def write_ci_nag(sha):
    if not sha:
        return
    os.makedirs(state_dir(), exist_ok=True)
    tmp = ci_nag_path() + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        fh.write(sha + "\n")
    os.replace(tmp, ci_nag_path())


def clear_claim():
    try:
        os.remove(claim_path())
    except OSError:
        return


def head_sha(snapshot):
    sha = snapshot.get("sha") if isinstance(snapshot, dict) else ""
    if isinstance(sha, str) and sha.strip():
        return sha.strip()
    return git_out("rev-parse", "HEAD")


def pr_closed(snapshot):
    if not isinstance(snapshot, dict):
        return False
    if snapshot.get("state") == "closed":
        return True
    return bool(snapshot.get("merged_at"))


def _no_pr(sha):
    return {
        "changed_files": None,
        "draft": None,
        "sha": sha,
        "ci_runs": None,
        "pr_body": None,
        "number": None,
    }


def pr_snapshot():
    fx = fixture()
    # Tests pass a finished snapshot. live_snapshot stubs the pulls read instead.
    if isinstance(fx, dict) and fx.get("live_snapshot"):
        return pr_snapshot_live(fx.get("branch") or "", fx.get("sha") or "")
    if fx is not None:
        return fx
    return pr_snapshot_live(
        git_out("rev-parse", "--abbrev-ref", "HEAD"),
        git_out("rev-parse", "HEAD"),
    )


def pr_snapshot_live(branch, sha):
    if not branch or branch == "HEAD":
        return _no_pr(sha)
    data = gh_api(
        "repos/brycejmurrin/f1-game/pulls?head=brycejmurrin:%s&state=all" % branch,
        ".[0] | {changed_files,draft,body,sha:.head.sha,number,state,merged_at}",
    )
    if not isinstance(data, dict):
        if sha:
            cache_body(sha, "")
        return _no_pr(sha)
    # One read: a merged or closed PR is decided from this row. Skip enrich and ci runs.
    if data.get("state") == "closed" or data.get("merged_at"):
        head = data.get("sha") or sha
        cache_body(head, data.get("body") or "")
        return {
            "changed_files": data.get("changed_files"),
            "draft": data.get("draft"),
            "sha": head,
            "ci_runs": None,
            "pr_body": data.get("body") or "",
            "number": data.get("number"),
            "state": data.get("state") or "closed",
            "merged_at": data.get("merged_at"),
        }
    data = enrich_pull_list_row(data)
    head = data.get("sha") or sha
    cache_body(head, data.get("body") or "")
    runs = gh_api(
        "repos/brycejmurrin/f1-game/actions/workflows/ci.yml/runs?head_sha=%s&per_page=8" % head,
        "[.workflow_runs[] | {status,conclusion,event}]",
    )
    return {
        "changed_files": data.get("changed_files"),
        "draft": data.get("draft"),
        "sha": head,
        "ci_runs": runs if isinstance(runs, list) else None,
        "pr_body": data.get("body") or "",
        "number": data.get("number"),
        "state": data.get("state") or "open",
        "merged_at": data.get("merged_at"),
    }


def worktree_has_open_pr(snapshot):
    if fixture() is not None:
        return True
    return snapshot.get("number") is not None


def same_file(left, right):
    left, right = canonical_rel(left), canonical_rel(right)
    return left == right or left.endswith("/" + right) or right.endswith("/" + left)


def dedupe_paths(paths):
    seen = set()
    out = []
    for path in paths:
        key = canonical_rel(path)
        if not key or key in seen:
            continue
        seen.add(key)
        out.append(key)
    return out


def owned_misses(text, rows):
    if text is None or not re.search(r"(?im)^(?:#{1,6}\s*)?OWNED(?:\s+tests)?\s*(?::|\s*$)", text):
        return ["OWNED unit tests: the OWNED list could not be read from .cursor/state/brief.txt or the PR body"]
    tests = []
    directory = False
    for path in dedupe_paths(section(text, "OWNED") + section(text, "OWNED TESTS")):
        if path.endswith((".test.mjs", ".test.js", ".test.cjs")) and "tests/unit/" in path:
            tests.append(path)
        elif path.rstrip("/") == "tests/unit" or (path.startswith("tests/unit/") and path.endswith("/")):
            directory = True
    passed = {canonical_rel(row["file"]) for row in rows if row.get("result") == "pass"}
    missing = [path for path in tests if not any(same_file(path, got) for got in passed)]
    if directory and not any("tests/unit/" in path for path in passed):
        missing.append("tests/unit/")
    if not tests and not directory:
        return ["OWNED unit tests: no tests/unit file is listed under OWNED"]
    if missing:
        return ["OWNED unit tests: no pass in this session for " + ", ".join(missing)]
    return []


def ci_miss(snapshot):
    draft = snapshot.get("draft")
    if draft is True:
        return []
    if draft is None:
        return ["ready-tier ci.yml: could not read whether the PR is still a draft"]
    runs = snapshot.get("ci_runs")
    if runs is None:
        return ["ready-tier ci.yml: the ci.yml runs read failed (unreadable). Stop GitHub reads and reply in one line."]
    # Active (queued/in_progress) ci.yml runs are normal while the worker waits via subscribe_github_ci; do not nag.
    return []


CI_BUSY_MISS = "ready-tier ci.yml on the head is still "


def ci_busy_only(misses):
    return bool(misses) and all(isinstance(item, str) and item.startswith(CI_BUSY_MISS) for item in misses)


def collect_misses(snapshot=None):
    if snapshot is None:
        snapshot = pr_snapshot()
    rows = load_rows()
    misses = []
    changed = snapshot.get("changed_files")
    if not isinstance(changed, int) or changed <= 0:
        shown = "unreadable" if changed is None else changed
        misses.append("changed_files: PR changed_files is %s (need > 0)" % shown)
    text = brief_text(fetch=False)
    body = snapshot.get("pr_body") or ""
    # brief_text already appends the cached body (and a fixture's pr_body).
    if body and (not text or body not in text):
        text = body if not text else text + "\n" + body
    misses.extend(owned_misses(text, rows))
    for path, count in sorted(fail_streak_counts(rows).items()):
        if count >= 3:
            misses.append("repeated failure: %s failed %d times in a row in the session ledger" % (path, count))
    misses.extend(ci_miss(snapshot))
    return misses


def ready_claimed(payload):
    if os.path.isfile(claim_path()):
        return True
    transcript = payload.get("transcript_path")
    if not isinstance(transcript, str) or not os.path.isfile(transcript):
        return False
    try:
        blob = open(transcript, encoding="utf-8", errors="replace").read()[-200000:]
    except OSError:
        return False
    return transcript_claims(blob)


def stop_main(raw):
    try:
        payload = json.loads(raw) if (raw or "").strip() else {}
    except json.JSONDecodeError:
        print("{}")
        return 0
    if not isinstance(payload, dict):
        print("{}")
        return 0
    try:
        loop_count = int(payload.get("loop_count") or 0)
    except (TypeError, ValueError):
        loop_count = 0
    if loop_count >= 3:
        print("{}")
        return 0
    if (payload.get("status") or "completed") != "completed":
        print("{}")
        return 0
    if not ready_claimed(payload):
        print("{}")
        return 0
    snapshot = pr_snapshot()
    if pr_closed(snapshot):
        clear_claim()
        print("{}")
        return 0
    if not worktree_has_open_pr(snapshot):
        print("{}")
        return 0
    misses = collect_misses(snapshot)
    if not misses:
        print("{}")
        return 0
    # One nag per (head SHA, miss set): an unchanged miss set on an unchanged head
    # was already delivered; repeating it only burns a turn (retro #15496 follow-up).
    sha = head_sha(snapshot)
    key = "%s %s" % (sha, "|".join(sorted(misses))) if sha else ""
    if key and read_ci_nag() == key:
        print("{}")
        return 0
    if key:
        write_ci_nag(key)
    print(json.dumps({"followup_message": "stop gate: missing check: " + " | ".join(misses)}))
    return 0


def emit_block(message):
    if message:
        set_parent_block(True)
        print(message)
        return 2
    return 0


def enrich_row_main():
    raw = os.environ.get("APEX_STOP_ENRICH_ROW", "{}")
    try:
        row = json.loads(raw)
    except json.JSONDecodeError:
        print("{}")
        return 2
    print(json.dumps(enrich_pull_list_row(row)))
    return 0


def main(argv):
    raw = sys.stdin.read() if not sys.stdin.isatty() else ""
    if "--enrich-row" in argv:
        return enrich_row_main()
    if "--record" in argv:
        return record(raw)
    if "--block-command" in argv:
        return emit_block(block_reason([], payload_command(raw)))
    if "--block-path" in argv:
        index = argv.index("--block-path")
        path = argv[index + 1] if index + 1 < len(argv) else ""
        rc = emit_block(block_reason([path], ""))
        if rc == 0 and "--note-edit" in argv:
            note_edit(path)
        return rc
    if "--note-command" in argv:
        return note_command(raw)
    if "--note-tool" in argv:
        return note_tool(raw)
    if "--note-claim" in argv:
        return note_claim_text(raw)
    return stop_main(raw)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
