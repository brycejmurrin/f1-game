/** @doc Resolve a Cursor / Grok Build API key for an account alias from the environment; never prints a value. */

// Grok Build (formerly Cursor) keys. CURSOR_API_KEY is the legacy name; CURSOR_API_TOKEN_<ALIAS> is the name the
// cloud environments bind per account (A, B, ...). Both name the same kind of key.
export const CURSOR_KEY_ENV = /^CURSOR_API_(?:KEY|TOKEN)(?:_([A-Z0-9]{1,24}))?$/;

/** Account aliases the environment binds: `CURSOR_API_KEY_WORK` and `CURSOR_API_TOKEN_A` give `work` and `a`. */
export function cursorKeyAliases(env) {
  const aliases = new Map();
  for (const name of Object.keys(env).sort()) {
    const alias = CURSOR_KEY_ENV.exec(name)?.[1]?.toLowerCase();
    if (alias && /^[a-z][a-z0-9-]{0,31}$/.test(alias) && env[name]?.trim() && !aliases.has(alias)) aliases.set(alias, name);
  }
  return aliases;
}

/** The key for `account` (or the default key when omitted) as `{ name, key }`, or `{ name: null }` when unbound. */
export function cursorKey(env, account) {
  const suffix = account ? `_${String(account).toUpperCase().replace(/-/g, "_")}` : "";
  for (const name of [`CURSOR_API_KEY${suffix}`, `CURSOR_API_TOKEN${suffix}`]) {
    const key = env[name]?.trim();
    if (key) return { name, key };
  }
  return { name: null, key: null };
}
