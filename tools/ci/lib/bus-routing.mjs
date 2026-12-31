// @doc Validate orchestrator bus destinations and match exact successor addresses.
import { ownerKey } from "./write-guard.mjs";

export const BUS_HARNESSES = ["claude", "codex", "grok", "antigravity"];
const harness = BUS_HARNESSES.join("|");
/** Single-space-separated harness name suffix; length capped in isBusActor / isBusDestination. */
const qualifiedName = `[\\w.-]+(?: [\\w.-]+){0,10}`;
const qualifiedAddress = `(?:${harness}):${qualifiedName}`;
export const BUS_QUALIFIED_NAME_MAX = 200;
export const BUS_SUCCESSOR_PATTERN = `^${qualifiedAddress}$`;
export const BUS_DESTINATION = new RegExp(`^(?:all|${harness}|${qualifiedAddress})$`);

const busActorRe = new RegExp(`^(${harness})(?::(${qualifiedName}))?$`);
const qualifiedDestRe = new RegExp(`^(${harness}):(${qualifiedName})$`);

export function isBusActor(actor) {
  const m = busActorRe.exec(actor);
  if (!m) return false;
  const suffix = m[2];
  if (actor.includes(":") && suffix === undefined) return false;
  return suffix === undefined || (suffix.length > 0 && suffix.length <= BUS_QUALIFIED_NAME_MAX);
}

export function isBusDestination(to) {
  if (to === "all" || BUS_HARNESSES.includes(to)) return true;
  const m = qualifiedDestRe.exec(to);
  return m !== null && m[2].length <= BUS_QUALIFIED_NAME_MAX;
}

export function busActorKey(actor) {
  return actor.startsWith("claude:") ? `claude:${ownerKey(actor.slice(7))}` : actor;
}

export function matchesBusDestination(to, recipient, successor) {
  return to === "all" || (!recipient && !successor) || to === recipient ||
    (successor !== undefined && busActorKey(to) === busActorKey(successor));
}