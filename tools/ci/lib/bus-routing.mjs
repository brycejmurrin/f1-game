// @doc Validate orchestrator bus destinations and match exact successor addresses.
import { ownerKey } from "./write-guard.mjs";

export const BUS_HARNESSES = ["claude", "codex", "grok"];
const harness = BUS_HARNESSES.join("|");
const qualifiedAddress = `(?:${harness}):[\\w.-]{1,200}`;
export const BUS_SUCCESSOR_PATTERN = `^${qualifiedAddress}$`;
export const BUS_DESTINATION = new RegExp(`^(?:all|${harness}|${qualifiedAddress})$`);

export function busActorKey(actor) {
  return actor.startsWith("claude:") ? `claude:${ownerKey(actor.slice(7))}` : actor;
}

export function matchesBusDestination(to, recipient, successor) {
  return to === "all" || (!recipient && !successor) || to === recipient ||
    (successor !== undefined && busActorKey(to) === busActorKey(successor));
}
