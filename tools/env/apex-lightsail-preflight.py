#!/usr/bin/env python3
# @doc Check pinned SSH access through managed Tailscale and the two Apex worker revisions from a Cloud executor.
# @skill mcp-probe
"""Check both Apex Lightsail services from a managed Codex Cloud executor."""

import argparse
import ipaddress
import json
import os
from pathlib import Path
import re
import shlex
import socket
import subprocess
import sys
import tempfile
import textwrap
import threading


TAILNET = ipaddress.IPv4Network("100.64.0.0/10")
WORKERS = {"gateway": "f1-mcp-119.service", "capture": "f1-capture-pilot.service"}
KEY_BINDING = "APEX_SSH_PRIVATE_KEY"
REMOTE_PROBE = r'''
set -eu
systemctl --user is-active --quiet "$1" || exit 20
pid=$(systemctl --user show "$1" -p MainPID --value)
test "$pid" -gt 0 || exit 20
checkout=$(readlink -e "/proc/$pid/cwd")
printf '%s\n' "$(hostname)"
tailscale ip -4
printf '%s\n' "$checkout"
git -C "$checkout" rev-parse HEAD
diff=$(git --no-optional-locks -C "$checkout" status --porcelain)
test -z "$diff" && printf 'clean\n' || printf 'dirty\n'
test ! -e "$checkout/scratch/apex-browser.lock" && printf 'clear\n' || printf 'held\n'
processes=$(ps -u "$(id -u)" -o comm=)
printf '%s\n' "$processes" | awk '$1 ~ /^(chrome|chromium|chromium-browse|chrome-headless|headless_shell|chrome_crashpad)$/ {n++} END {print n+0}'
test "$(systemctl --user show "$1" -p MainPID --value)" = "$pid" || exit 21
'''


def is_tailnet(address):
    try:
        return ipaddress.IPv4Address(address) in TAILNET
    except ValueError:
        return False


def connect(host, port):
    if not is_tailnet(host) or port != "22":
        return 1
    try:
        with socket.create_connection(("proxy", 8088), timeout=10) as remote:
            endpoint = f"{host}:{port}"
            remote.sendall(f"CONNECT {endpoint} HTTP/1.1\r\nHost: {endpoint}\r\n\r\n".encode())
            response = bytearray()
            while not response.endswith(b"\r\n\r\n"):
                byte = remote.recv(1)
                if not byte or len(response) >= 8192:
                    raise OSError("incomplete response")
                response.extend(byte)
            status = re.match(rb"HTTP/1\.[01] ([0-9]{3})\b", response)
            if not status or status[1] != b"200":
                raise OSError("CONNECT refused")
            remote.settimeout(None)

            def upload():
                try:
                    while data := os.read(0, 65536):
                        remote.sendall(data)
                    remote.shutdown(socket.SHUT_WR)
                except OSError:
                    return

            threading.Thread(target=upload, daemon=True).start()
            while data := remote.recv(65536):
                sys.stdout.buffer.write(data)
                sys.stdout.buffer.flush()
    except OSError:
        print("Managed SSH transport unavailable", file=sys.stderr)
        return 1
    return 0


def prepare_identity(binding, directory):
    if not binding:
        return None, "agent" if os.environ.get("SSH_AUTH_SOCK") else "missing_identity"
    begin = "-----BEGIN OPENSSH PRIVATE KEY-----"
    end = "-----END OPENSSH PRIVATE KEY-----"
    binding = binding.strip()
    if not binding.startswith(begin) or not binding.endswith(end):
        return None, "invalid_vault_identity"
    payload = "".join(binding[len(begin):-len(end)].split())
    path = directory / "identity"
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "w") as key:
        key.write("\n".join([begin, *textwrap.wrap(payload, 70), end, ""]))
    check = subprocess.run(["ssh-keygen", "-y", "-P", "", "-f", path], stdout=subprocess.DEVNULL,
                           stderr=subprocess.DEVNULL, timeout=5, check=False)
    return (path, "vault") if check.returncode == 0 else (None, "invalid_vault_identity")


def probe_worker(worker, expected, directory, identity, identity_source):
    service = WORKERS[worker]
    prefix = f"APEX_{worker.upper()}"
    host = os.environ.get(f"{prefix}_HOST", "")
    pin = os.environ.get(f"{prefix}_ED25519_SHA256", "")
    user = os.environ.get("APEX_SSH_USER", "")
    receipt = {"worker": worker, "service": service, "expectedCheckout": expected, "identity": identity_source}
    if not (is_tailnet(host) and re.fullmatch(r"SHA256:[A-Za-z0-9+/]{43}", pin)
            and re.fullmatch(r"[a-z_][a-z0-9_-]*", user)):
        return {**receipt, "state": "invalid_bindings"}

    known_hosts = directory / f"{worker}.known_hosts"
    proxy = shlex.join([sys.executable, str(Path(__file__).resolve()), "--connect", "%h", "%p"])
    options = ["ssh", "-F", "/dev/null", "-T", "-o", f"ProxyCommand={proxy}", "-o", "BatchMode=yes",
               "-o", "ConnectTimeout=12", "-o", "HostKeyAlgorithms=ssh-ed25519", "-o", "GlobalKnownHostsFile=/dev/null",
               "-o", f"UserKnownHostsFile={known_hosts}", "-o", "CheckHostIP=no", "-o", "UpdateHostKeys=no"]
    address = f"{user}@{host}"
    # Fetch the presented key into an empty file with all credential methods disabled.
    offered = subprocess.run([*options, "-o", "StrictHostKeyChecking=accept-new", "-o", "IdentityAgent=none",
                              "-o", "IdentityFile=none", "-o", "PubkeyAuthentication=no",
                              "-o", "PreferredAuthentications=none", address, "false"],
                             capture_output=True, text=True, timeout=16, check=False)
    if not known_hosts.exists():
        state = "transport_unavailable" if "Managed SSH transport unavailable" in offered.stderr else "host_key_unavailable"
        return {**receipt, "state": state}
    pinned = subprocess.run(["ssh-keygen", "-l", "-E", "sha256", "-f", known_hosts],
                            capture_output=True, text=True, timeout=5, check=False)
    fields = pinned.stdout.split()
    if pinned.returncode or pinned.stdout.count("\n") != 1 or len(fields) < 4 or fields[1] != pin or fields[-1] != "(ED25519)":
        return {**receipt, "state": "host_key_mismatch"}
    receipt["hostKeyVerified"] = True
    if identity_source not in ("vault", "agent"):
        return {**receipt, "state": identity_source}

    auth = ["-o", "IdentityAgent=none", "-o", "IdentitiesOnly=yes", "-i", identity] if identity else ["-o", "IdentityFile=none"]
    command = shlex.join(["sh", "-c", REMOTE_PROBE, "apex-lightsail-preflight", service])
    live = subprocess.run([*options, "-o", "StrictHostKeyChecking=yes", "-o", "PreferredAuthentications=publickey",
                           *auth, address, command], capture_output=True, text=True, timeout=20, check=False)
    if live.returncode:
        state = {20: "service_inactive", 21: "service_changed"}.get(live.returncode, "probe_failed")
        if live.returncode == 255:
            if "Permission denied" in live.stderr:
                state = "authentication_denied"
            elif "Host key verification failed" in live.stderr:
                state = "host_key_mismatch"
            elif "Managed SSH transport unavailable" in live.stderr:
                state = "transport_unavailable"
        return {**receipt, "state": state}

    rows = live.stdout.splitlines()
    if len(rows) != 7:
        return {**receipt, "state": "invalid_worker_receipt"}
    hostname, tailnet_ip, checkout_dir, checkout, tree, lock, browsers = rows
    if not (re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9.-]*", hostname) and checkout_dir.startswith("/")
            and re.fullmatch(r"[a-f0-9]{40}", checkout) and tree in ("clean", "dirty")
            and lock in ("held", "clear") and re.fullmatch(r"[0-9]{1,7}", browsers)):
        return {**receipt, "state": "invalid_worker_receipt"}
    state = "ready"
    if tailnet_ip != host:
        state = "unexpected_worker_ip"
    elif checkout != expected:
        state = "checkout_mismatch"
    return {**receipt, "state": state, "hostname": hostname, "checkout": checkout, "checkoutDir": checkout_dir,
            "dirty": tree == "dirty", "checkoutBrowserLockPresent": lock == "held", "browserProcesses": int(browsers)}


def commit_id(value):
    if not re.fullmatch(r"[a-f0-9]{40}", value):
        raise argparse.ArgumentTypeError("provide a full lowercase commit SHA")
    return value


def main():
    binding = os.environ.pop(KEY_BINDING, "")
    if len(sys.argv) == 4 and sys.argv[1] == "--connect":
        return connect(*sys.argv[2:])
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--gateway-sha", required=True, type=commit_id)
    parser.add_argument("--capture-sha", required=True, type=commit_id)
    args = parser.parse_args()
    receipts = []
    with tempfile.TemporaryDirectory(prefix="apex-lightsail-") as temporary:
        directory = Path(temporary)
        try:
            identity, source = prepare_identity(binding, directory)
        except (OSError, subprocess.TimeoutExpired):
            identity, source = None, "identity_check_failed"
        del binding
        for worker, expected in (("gateway", args.gateway_sha), ("capture", args.capture_sha)):
            try:
                receipts.append(probe_worker(worker, expected, directory, identity, source))
            except (OSError, subprocess.TimeoutExpired, UnicodeError):
                receipts.append({"worker": worker, "state": "probe_unavailable"})
    ready = all(row["state"] == "ready" for row in receipts)
    print(json.dumps({"ok": ready, "workers": receipts}))
    return 0 if ready else 1


if __name__ == "__main__":
    sys.exit(main())
