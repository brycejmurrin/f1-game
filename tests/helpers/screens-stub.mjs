// A VM stand-in for Screens.go (js/ui/layers.js, #7924 m8a), the one screen
// `hidden` writer, for harnesses that do not boot layers.js. `lookup(id)`
// returns the harness's node (or null). Same order as the real go(): the
// `hide` ids first (after, with `hideAfter`), then the screen itself; a
// boolean second argument is that screen's flag. No focus, no onOpen: the
// DEFS rows these modules reach carry neither as a function
// (screens-go-pin.test.mjs pins the real one).
export function screensStub(lookup) {
  const set = (id, hidden) => { const n = lookup(id); if (n) n.hidden = hidden; };
  return {
    go(id, opts) {
      if (typeof opts === "boolean") opts = { hidden: opts };
      else if (!opts) opts = {};
      const hide = () => { for (const h of opts.hide || []) set(h, true); };
      const self = () => set(id, opts.hidden != null ? !!opts.hidden : false);
      if (opts.hideAfter) { self(); hide(); } else { hide(); self(); }
      return lookup(id) || null;
    },
  };
}
