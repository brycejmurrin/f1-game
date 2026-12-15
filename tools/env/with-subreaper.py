#!/usr/bin/env python3
# @doc Reap orphaned descendants during a foreground test command in a Linux container without a working init.
"""Usage: python3 tools/env/with-subreaper.py COMMAND [ARG ...]"""
import ctypes
import os
import signal
import sys


def run(argv):
    if not argv or argv[0] in ("--help", "-h"):
        print(__doc__)
        return 0 if argv else 2
    if sys.platform != "linux":
        sys.exit("with-subreaper requires Linux")
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.prctl(36, 1, 0, 0, 0):  # PR_SET_CHILD_SUBREAPER
        sys.exit("PR_SET_CHILD_SUBREAPER: " + os.strerror(ctypes.get_errno()))

    # Block before fork so a fast exit cannot race the first wait. Only the
    # wrapper consumes these signals. The command inherits the original mask.
    watched = {signal.SIGCHLD, signal.SIGTERM, signal.SIGINT, signal.SIGHUP}
    previous = signal.pthread_sigmask(signal.SIG_BLOCK, watched)
    # Explicit SIG_IGN would discard the exit status and leave sigwait asleep.
    disposition = signal.signal(signal.SIGCHLD, signal.SIG_DFL)
    child = os.fork()
    if child == 0:
        signal.signal(signal.SIGCHLD, disposition)
        signal.pthread_sigmask(signal.SIG_SETMASK, previous)
        signal.signal(signal.SIGPIPE, signal.SIG_DFL)
        try:
            os.execvp(argv[0], argv)
        except OSError as error:
            print(error, file=sys.stderr)
            os._exit(127 if isinstance(error, FileNotFoundError) else 126)

    while True:
        pid, status = os.waitpid(-1, os.WNOHANG)
        if pid == child:
            if os.WIFSIGNALED(status):
                sig = os.WTERMSIG(status)
                if sig != signal.SIGKILL:
                    signal.signal(sig, signal.SIG_DFL)
                    signal.pthread_sigmask(signal.SIG_UNBLOCK, {sig})
                os.kill(os.getpid(), sig)
            return os.WEXITSTATUS(status)
        if not pid:
            sig = signal.sigwait(watched)
            if sig != signal.SIGCHLD:
                os.kill(child, sig)


if __name__ == "__main__":
    sys.exit(run(sys.argv[1:]))
