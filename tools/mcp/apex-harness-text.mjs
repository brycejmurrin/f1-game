// @doc Redact and bound inline and scanned transcript text for harness readers.
import { stripVTControlCharacters } from "node:util";
import { redact } from "../lib/cursor-transcript.mjs";

export const TRANSCRIPT_TEXT_LIMIT = 1800;
export const TRANSCRIPT_SCAN_LIMIT = 16_384;

export function limitTranscriptText(value, max, alreadyClipped = false) {
  const clipped = value.length > max;
  return { text: clipped ? `${value.slice(0, max - 1)}…` : value,
    ...(clipped || alreadyClipped ? { textTruncated: true } : {}) };
}

export function cleanHarnessText(value) {
  if (typeof value !== "string") return "";
  return redact(stripVTControlCharacters(value))
    .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, "<redacted:private-key>")
    .replace(/\b[A-Za-z0-9_-]{32,}#[A-Za-z0-9_-]{16,}\b/g, "<redacted:oauth-code>");
}

export function safeText(value, max = TRANSCRIPT_TEXT_LIMIT) {
  return limitTranscriptText(cleanHarnessText(value), max).text;
}

export function scanText(value) {
  return limitTranscriptText(cleanHarnessText(value), TRANSCRIPT_SCAN_LIMIT);
}
