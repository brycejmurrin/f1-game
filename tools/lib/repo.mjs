// repo.mjs — the repository's own names, one home (#9290 m1, #7151 Part A, #6456 row 3).
// @doc The deploy branch name, one constant: `import { DEPLOY_BRANCH } from "../lib/repo.mjs"`.
//
// WHY. The deploy branch name was a literal on 20 lines across tools/ (each file its own DEPLOY_BRANCH, DEPLOY,
// SHIP, BRANCH or DOC_BRANCH constant). A tool imports it from here, and re-exports it under its old name when a
// caller or test reads that name. tests/unit/deploy-branch-literal.test.mjs refuses a new copy in tools/ and lists
// the files that keep the literal on purpose (PROTECTED gate modules, shell scripts).

/** The branch Pages deploys from; every PR targets it. */
export const DEPLOY_BRANCH = "claude/f1-game-project-26h3ng";
