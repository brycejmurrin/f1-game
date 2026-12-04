// @doc Run a repo node CLI the way unit tests do: `nodeRun(file, args, env, opts)` → spawnSync result (#7925 m10).
// Promoted from validation-cli.mjs `cli` (which re-exports it): cwd ROOT, utf8, 10 s timeout, 4 MiB buffer,
// process.env plus `env`; `opts` overrides any spawnSync option (timeout, cwd, input, …).
import { spawnSync } from "node:child_process";
import { ROOT } from "./root.mjs";
import { cleanEnv } from "./clean-env.mjs";

export const nodeRun = (file, args = [], env = {}, opts = {}) => spawnSync(process.execPath, [file, ...args], {
  cwd: ROOT, encoding: "utf8", timeout: 10000, maxBuffer: 4 * 1024 * 1024, env: { ...cleanEnv(), ...env }, ...opts,
});
