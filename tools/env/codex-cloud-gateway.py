#!/usr/bin/env python3
# @doc Launch, resume and inspect sibling Codex Cloud threads through the pinned Apex Lightsail gateway.
# @skill dispatcher
"""Run Codex Cloud commands with the gateway's existing ChatGPT sign-in."""

import argparse
import asyncio
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import runpy
import shlex
import subprocess
import sys
import tempfile
import time
import urllib.request


UUID = r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}"
ENV_ID = re.compile(UUID + r"~asenvcfg_[A-Za-z0-9_-]+")
BIN = "~/.local/codex-cloud/node_modules/.bin/codex"
HERE = Path(__file__).resolve().parent
KEY = "APEX_SSH_PRIVATE_KEY"
BOOTSTRAP = (
    "import json,sys; payload=json.load(sys.stdin); "
    "module={'__file__':'codex-cloud-gateway.py'}; exec(payload['source'],module); sys.exit(module['remote'](payload))"
)


class GatewayError(Exception):
    """Fixed messages only. Raw SSH, Codex and WebSocket errors can contain credentials."""


def direct_url(identity):
    return f"https://chatgpt.com/local/{identity}"


def env_id(value):
    if value.startswith("ccarenv_"):
        raise argparse.ArgumentTypeError("a ccarenv_ runtime ID cannot select a saved Cloud environment")
    if not ENV_ID.fullmatch(value):
        raise argparse.ArgumentTypeError("expected a saved Cloud environment ID: <accountUUID>~asenvcfg_...")
    return value


def thread_id(value):
    if not re.fullmatch(UUID, value):
        raise argparse.ArgumentTypeError("expected a Cloud thread UUID")
    return value


def arguments(argv):
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="operation", required=True)
    for operation in ("exec", "resume"):
        cmd = sub.add_parser(operation)
        if operation == "exec":
            cmd.add_argument("--env", type=env_id)
        else:
            cmd.add_argument("thread_id", type=thread_id)
        prompt = cmd.add_mutually_exclusive_group()
        prompt.add_argument("--prompt")
        prompt.add_argument("--prompt-file", type=Path)
        cmd.add_argument("--json", action="store_true")
        cmd.add_argument("--detach", action="store_true")
        cmd.add_argument("--dry-run", action="store_true")
    listing = sub.add_parser("list")
    listing.add_argument("--env", type=env_id)
    listing.add_argument("--limit", type=int, default=100)
    listing.add_argument("--json", action="store_true")
    status = sub.add_parser("status")
    status.add_argument("thread_id", type=thread_id)
    status.add_argument("--json", action="store_true")
    args = parser.parse_args(argv)
    if args.operation == "exec" and args.env is None:
        value = os.environ.get("APEX_CODEX_CLOUD_ENV_ID")
        if not value:
            parser.error("exec requires --env or APEX_CODEX_CLOUD_ENV_ID")
        try:
            args.env = env_id(value)
        except argparse.ArgumentTypeError as error:
            parser.error(str(error))
    if args.operation == "list" and args.limit < 1:
        parser.error("--limit must be positive")
    return args


def codex_args(payload):
    options = ["exec", "--cloud", "--skip-git-repo-check"]
    if payload["operation"] == "exec":
        return [*options, "--env", payload["env"], "--json"]
    return [*options, "--json", "resume", payload["thread_id"]]


def ssh_options(proxy, known_hosts):
    return ["ssh", "-F", "/dev/null", "-T", "-o", f"ProxyCommand={proxy}", "-o", "BatchMode=yes",
            "-o", "ConnectTimeout=12", "-o", "HostKeyAlgorithms=ssh-ed25519",
            "-o", "GlobalKnownHostsFile=/dev/null", "-o", f"UserKnownHostsFile={known_hosts}",
            "-o", "CheckHostIP=no", "-o", "UpdateHostKeys=no", "-o", "IdentityAgent=none"]


def key_offer(options, address):
    return [*options, "-o", "StrictHostKeyChecking=accept-new", "-o", "IdentityFile=none",
            "-o", "PubkeyAuthentication=no", "-o", "PreferredAuthentications=none", address, "false"]


def key_check(known_hosts):
    return ["ssh-keygen", "-l", "-E", "sha256", "-f", known_hosts]


def authenticated(options, address, identity):
    command = shlex.join(["bash", "-lc", shlex.join(["exec", "python3", "-c", BOOTSTRAP])])
    # exec is a shell builtin and shlex.join keeps the Python program a single argument.
    return [*options, "-o", "StrictHostKeyChecking=yes", "-o", "PreferredAuthentications=publickey",
            "-o", "IdentitiesOnly=yes", "-i", identity, address, command]


def dry_run(payload):
    options = ssh_options("python3 tools/env/apex-lightsail-preflight.py --connect %h %p", "<temporary known_hosts>")
    address = "$APEX_SSH_USER@$APEX_GATEWAY_HOST"
    print("Transport: pinned Tailscale SSH over proxy:8088, IPv4 100.64.0.0/10")
    print(shlex.join(key_offer(options, address)))
    print(shlex.join(key_check("<temporary known_hosts>")))
    print("Require one ED25519 fingerprint matching APEX_GATEWAY_ED25519_SHA256 before authentication.")
    print(shlex.join(authenticated(options, address, "<temporary 0600 identity>")))
    print("Remote argv:", shlex.join([BIN if not os.environ.get("APEX_GATEWAY_CODEX_BIN")
                                      else "<APEX_GATEWAY_CODEX_BIN>", *codex_args(payload), "<prompt>"]))
    print("Prompt travels in the SSH stdin payload." + (" Return after thread start." if payload["detach"] else ""))


def load_history(source):
    module = {}
    exec(compile(source, "codex-cloud-history.py", "exec"), module)
    return module


def clean_reply(history, value):
    redactor = history["Redactor"]()
    redactor.collect(value)
    return redactor.redact(value)


def run_turn(payload, history, receipt=None):
    cli = str(Path(payload["bin"]).expanduser())
    identity = payload.get("thread_id")
    expected = identity
    started = False
    reply = None
    with subprocess.Popen([cli, *codex_args(payload), payload["prompt"]], stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True) as process:
        for line in process.stdout:
            try:
                event = json.loads(line)
            except ValueError:
                continue
            if not isinstance(event, dict):
                continue
            kind = event.get("type")
            if kind == "thread.started" and re.fullmatch(UUID, str(event.get("thread_id", ""))):
                identity = event["thread_id"]
                if expected and identity != expected:
                    raise GatewayError("resume returned a different thread ID")
            if kind == "turn.started" and identity:
                started = True
                if receipt:
                    write_receipt(receipt, turn_result(identity, "started"))
                    receipt = None
            item = event.get("item")
            if kind == "item.completed" and isinstance(item, dict) and item.get("type") == "agent_message":
                if isinstance(item.get("text"), str):
                    reply = item["text"]
        code = process.wait()
    result = turn_result(identity, "completed" if code == 0 and started else "failed")
    result["exit_code"] = code if code >= 0 else 128 - code
    if receipt:
        write_receipt(receipt, result)
    elif reply is not None:
        result["reply"] = clean_reply(history, reply)
    return result


def turn_result(identity, status):
    return {"thread_id": identity, "url": direct_url(identity) if identity else None, "status": status}


def write_receipt(path, result):
    # Detached receipts live only until the SSH client reads them or its startup deadline expires.
    if not path.parent.is_dir():
        return
    pending = path.with_suffix(".new")
    try:
        pending.write_text(json.dumps(result), encoding="utf-8")
        pending.replace(path)
    except FileNotFoundError:
        return


def detached(payload):
    with tempfile.TemporaryDirectory(prefix="apex-codex-turn-") as temporary:
        receipt = Path(temporary) / "receipt.json"
        child_payload = {**payload, "receipt": str(receipt)}
        child = subprocess.Popen([sys.executable, "-c", BOOTSTRAP], stdin=subprocess.PIPE,
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                 start_new_session=True, text=True)
        with child.stdin as stream:
            stream.write(json.dumps(child_payload))
        deadline = time.monotonic() + 45
        while time.monotonic() < deadline:
            if receipt.exists():
                return json.loads(receipt.read_text(encoding="utf-8"))
            if child.poll() is not None:
                if receipt.exists():
                    return json.loads(receipt.read_text(encoding="utf-8"))
                break
            time.sleep(0.1)
        raise GatewayError("no thread acknowledgment from the gateway; check list before retrying")


def ensure_websockets(directory):
    try:
        websocket = importlib.util.find_spec("websockets.asyncio")
        if websocket is not None:
            return
    except ModuleNotFoundError:
        pass
    # The gateway has Python but may lack pip. Use the repo-pinned pure Python wheel for this read.
    with urllib.request.urlopen("https://pypi.org/pypi/websockets/16.0/json", timeout=15) as response:
        release = json.load(response)
    wheel = next(row for row in release["urls"] if row["filename"] == "websockets-16.0-py3-none-any.whl")
    if not wheel["url"].startswith("https://files.pythonhosted.org/"):
        raise GatewayError("unexpected WebSocket package host")
    with urllib.request.urlopen(wheel["url"], timeout=15) as response:
        data = response.read(4 * 1024 * 1024)
    if hashlib.sha256(data).hexdigest() != wheel["digests"]["sha256"]:
        raise GatewayError("WebSocket package checksum mismatch")
    archive = Path(directory) / wheel["filename"]
    archive.write_bytes(data)
    # find_spec may already have cached an older parent package.
    sys.modules.pop("websockets", None)
    sys.path.insert(0, str(archive))


def environment_ids(row):
    candidates = [row.get("environmentConfigId"), row.get("environment_config_id"), row.get("environment_id")]
    environments = row.get("environments")
    if isinstance(environments, list):
        for environment in environments:
            if isinstance(environment, str):
                candidates.append(environment)
            elif isinstance(environment, dict):
                candidates.extend(environment.get(key) for key in (
                    "id", "configId", "environmentConfigId", "environment_config_id", "environmentId"))
    return list(dict.fromkeys(value for value in candidates
                              if isinstance(value, str) and ENV_ID.fullmatch(value)))


def normalize_task(row, environment=None):
    identity = thread_id(row.get("id", ""))
    status = row.get("status")
    if isinstance(status, dict):
        status = status.get("type")
    return {"id": identity, "status": status if isinstance(status, str) else "unknown",
            "environment_id": environment or next(iter(environment_ids(row)), None),
            "title": row.get("name") or row.get("title"), "url": direct_url(identity),
            "updated_at": row.get("updatedAt", row.get("updated_at"))}


async def read_tasks(payload, history):
    client = history["HostedClient"]([str(Path(payload["bin"]).expanduser()), "app-server", "--stdio"])
    redactor = history["Redactor"]()
    try:
        if payload["operation"] == "status":
            identity = payload["thread_id"]
            result = await client.call("thread/read", {"threadId": identity, "includeTurns": False})
            row = result.get("thread", {})
            if row.get("id") != identity:
                raise GatewayError("thread read returned a different thread ID")
            redactor.collect(result)
            rows = [normalize_task(row)]
        else:
            rows = []
            progress = {}
            identity = payload.get("env")
            while len(rows) < payload["limit"] and not progress.get("done"):
                params = {"archived": False, "limit": min(100, payload["limit"] - len(rows)),
                          "sortKey": "updated_at", "sortDirection": "desc"}
                if progress.get("nextCursor"):
                    params["cursor"] = progress["nextCursor"]
                page = await client.call("thread/list", params)
                history["next_page"](page, progress)
                redactor.collect(page)
                rows.extend(normalize_task(row, identity) for row in page["data"]
                            if not identity or identity in environment_ids(row))
        result = {"tasks": rows}
        redactor.values.update(client.secret_values)
        redactor.collect(result)
        return redactor.redact(result)
    finally:
        await client.close()


def remote(payload):
    try:
        receipt = payload.get("receipt")
        if payload.get("detach") and not receipt:
            result = detached(payload)
        else:
            history = load_history(payload["history"])
            if payload["operation"] in ("list", "status"):
                with tempfile.TemporaryDirectory(prefix="apex-codex-websocket-") as directory:
                    ensure_websockets(directory)
                    result = asyncio.run(read_tasks(payload, history))
            else:
                result = run_turn(payload, history, Path(receipt) if receipt else None)
        print(json.dumps(result), flush=True)
        return 0
    except GatewayError as error:
        print(json.dumps({"error": str(error)}), flush=True)
    except Exception:
        print(json.dumps({"error": "gateway Codex operation failed"}), flush=True)
    return 1


def execute(payload, key_binding):
    transport = runpy.run_path(str(HERE / "apex-lightsail-preflight.py"))
    host = os.environ.get("APEX_GATEWAY_HOST", "")
    user = os.environ.get("APEX_SSH_USER", "")
    pin = os.environ.get("APEX_GATEWAY_ED25519_SHA256", "")
    if not (transport["is_tailnet"](host) and re.fullmatch(r"[a-z_][a-z0-9_-]*", user)
            and re.fullmatch(r"SHA256:[A-Za-z0-9+/]{43}", pin)):
        raise GatewayError("configure the gateway Tailscale IP, SSH user and ED25519 fingerprint")
    address = f"{user}@{host}"
    proxy = shlex.join([sys.executable, str(HERE / "apex-lightsail-preflight.py"), "--connect", "%h", "%p"])
    with tempfile.TemporaryDirectory(prefix="apex-codex-ssh-") as temporary:
        directory = Path(temporary)
        identity, _ = transport["prepare_identity"](key_binding, directory)
        if identity is None:
            raise GatewayError("configure a valid APEX_SSH_PRIVATE_KEY binding")
        known_hosts = directory / "known_hosts"
        options = ssh_options(proxy, str(known_hosts))
        subprocess.run(key_offer(options, address), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=16)
        if not known_hosts.is_file():
            raise GatewayError("gateway host key unavailable over managed Tailscale")
        check = subprocess.run(key_check(str(known_hosts)), capture_output=True, text=True, timeout=5)
        fields = check.stdout.split()
        if (check.returncode or len(check.stdout.splitlines()) != 1 or len(fields) < 4
                or fields[1] != pin or fields[-1] != "(ED25519)"):
            raise GatewayError("gateway ED25519 host key fingerprint mismatch")
        payload.update(source=Path(__file__).read_text(encoding="utf-8"),
                       history=(HERE / "codex-cloud-history.py").read_text(encoding="utf-8"))
        result = subprocess.run(authenticated(options, address, str(identity)), input=json.dumps(payload),
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
    try:
        response = json.loads(result.stdout)
    except ValueError:
        raise GatewayError("gateway SSH returned no structured receipt") from None
    if not isinstance(response, dict):
        raise GatewayError("gateway SSH returned an invalid receipt")
    if result.returncode or "error" in response:
        # Only fixed errors from remote() are eligible for display.
        reason = response.get("error")
        if reason == "no thread acknowledgment from the gateway; check list before retrying":
            raise GatewayError(reason)
        raise GatewayError("gateway Codex operation failed")
    return response


def main(argv=None):
    key_binding = os.environ.pop(KEY, "")
    args = arguments(argv)
    payload = {"operation": args.operation, "bin": os.environ.get("APEX_GATEWAY_CODEX_BIN") or BIN}
    for name in ("env", "thread_id", "limit", "detach"):
        if hasattr(args, name):
            payload[name] = getattr(args, name)
    if getattr(args, "dry_run", False):
        dry_run(payload)
        return 0
    try:
        if args.operation in ("exec", "resume"):
            try:
                prompt = args.prompt_file.read_text(encoding="utf-8") if args.prompt_file else args.prompt
                if prompt is None and not sys.stdin.isatty():
                    prompt = sys.stdin.read()
            except (OSError, UnicodeError):
                raise GatewayError("could not read the prompt") from None
            if not prompt or not prompt.strip() or "\x00" in prompt:
                raise GatewayError("provide a non-empty prompt via --prompt, --prompt-file or stdin")
            payload["prompt"] = prompt
        result = execute(payload, key_binding)
        if args.operation in ("list", "status") or args.json:
            print(json.dumps(result))
        else:
            print(f"thread_id: {result['thread_id'] or '-'}")
            if result["url"]:
                print(result["url"])
            print(f"status: {result['status']}")
            if result.get("reply"):
                print(result["reply"])
        if result.get("status") == "failed":
            print("codex-cloud-gateway: Codex did not complete the turn", file=sys.stderr)
            return result.get("exit_code") or 1
        return 0
    except GatewayError as error:
        print(f"codex-cloud-gateway: {error}", file=sys.stderr)
        return 1
    except (OSError, subprocess.TimeoutExpired, UnicodeError):
        print("codex-cloud-gateway: gateway transport failed", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
