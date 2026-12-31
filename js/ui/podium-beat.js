/* Apex 26 — PodiumBeat: ceremony podium overlay (#4070 / plan slice 4).
 * Mounts the ResultsStory podium (top-three only) into #ceremony-podium while
 * #results stays hidden. CONTINUE (or RacePodium's timer) hands off; career /
 * season sheet buttons are untouched. Pure DOM over Dom + ResultsStory. */
const PodiumBeat = (function () {
  "use strict";

  const HOST_ID = "ceremony-podium";
  const BODY_ID = "ceremony-podium-body";
  const CONTINUE_ID = "ceremony-continue";

  let mounted = null;
  let continueHandler = null;

  function eligible(order, options) {
    if (typeof ResultsStory === "undefined" || !order || order.length < 3) return false;
    const data = ResultsStory.summary(order, options || {});
    return !!(data.podium && data.podium.length === 3);
  }

  /** Prefer querySelector: mini-dom's getElementById auto-creates empty shells. */
  function find(id) {
    return typeof document !== "undefined" ? document.querySelector("#" + id) : null;
  }

  function ensureHost() {
    if (typeof document === "undefined") return null;
    let host = find(HOST_ID);
    if (host && find(BODY_ID) && find(CONTINUE_ID) && host.contains(find(BODY_ID))) return host;
    if (!host) {
      host = Dom.el("div");
      host.id = HOST_ID;
      host.setAttribute("role", "dialog");
      host.setAttribute("data-esc-close", CONTINUE_ID);
      host.setAttribute("aria-label", "Podium");
      (document.body || document.documentElement).appendChild(host);
    }
    host.hidden = true;
    host.setAttribute("data-ceremony-phase", "");
    let body = find(BODY_ID);
    if (!body || (body.parentNode !== host)) {
      body = Dom.el("div");
      body.id = BODY_ID;
      host.appendChild(body);
    }
    let cont = find(CONTINUE_ID);
    if (!cont || !host.contains(cont)) {
      let foot = host.querySelector(".sheet-foot");
      if (!foot) {
        foot = Dom.el("div", "sheet-foot");
        host.appendChild(foot);
      }
      cont = Dom.el("button", "bigbtn");
      cont.id = CONTINUE_ID;
      cont.type = "button";
      cont.textContent = "CONTINUE";
      cont.hidden = true;
      foot.appendChild(cont);
    }
    if (typeof TopModal !== "undefined") TopModal.wireLayer(host);
    return host;
  }

  function onContinueClick(ev) {
    if (ev) ev.preventDefault();
    const fn = continueHandler;
    continueHandler = null;
    if (fn) fn();
  }

  // A small broadcast portrait over the live race camera. Each joint rotates
  // in SVG viewBox coordinates. The glove and cup share the same forearm.
  function portrait(host, action, moves) {
    if (!host || !document.createElementNS) return;
    const svg = tag => document.createElementNS("http://www.w3.org/2000/svg", tag);
    const art = svg("svg"), ink = "#101727", suit = "var(--career-team, var(--red))";
    art.setAttribute("viewBox", "0 -4 128 95");
    art.setAttribute("data-driver-pose", action);
    art.setAttribute("aria-hidden", "true");
    art.style.cssText = "float:right;pointer-events:none;width:auto;max-width:min(70%,100% - 3ch);height:min(11svh,4.5rem)";
    host.appendChild(art);
    // Follow the existing P3 → P2 → P1 reveal. The unanimated paths
    // already describe each final pose, including the lifted trophy.
    const delay = action === "cup" ? 780 : action === "wave" ? 490 : 200;
    function joint(parent, pivot, angles, lag = 0) {
      const g = svg("g");
      parent.appendChild(g);
      if (moves && g.animate) {
        g.style.transformOrigin = pivot;
        const frames = angles.map(deg => ({ transform: "rotate(" + deg + "deg)" }));
        moves.push(g.animate(frames, { duration: 1650, delay: delay + lag, easing: "ease-in-out", fill: "backwards" }));
      }
      return g;
    }
    function path(parent, fill, d) {
      const shape = svg("path");
      shape.setAttribute("fill", fill);
      shape.setAttribute("d", d);
      parent.appendChild(shape);
    }
    const gold = "#ffd575", white = "#e9f2ff";
    const lean = [3, 4, -2, 1, 0];
    const body = joint(art, "46px 87px", lean);
    path(body, ink, "M13 87L18 64Q19 57 34 56H58Q73 57 74 64L79 87Z");
    path(body, suit, "M16 87L21 65Q23 58 35 58L46 65L57 58Q69 58 71 65L76 87Z");
    path(body, white, "M20 68L35 62L39 65L19 72ZM53 65L57 62L72 68L73 72ZM45 66H47V87H45ZM54 73H64V76H54Z");
    path(body, ink, "M26 71L33 87H26ZM66 71V87H59Z");
    const head = joint(body, "46px 59px", action === "salute" ? [0, 10, 7, 0] : [8, 1, -7, 0], 120);
    path(head, ink, "M27 42Q27 21 46 21Q65 21 65 42L61 56L53 62H39L31 56Z");
    path(head, suit, "M29 40Q29 23 46 23Q63 23 63 40L59 55L52 60H40L33 55Z");
    path(head, white, "M31 34Q36 22 51 26L47 29Q38 28 31 34ZM38 54H54L52 56H40Z");
    path(head, ink, "M28 37Q46 33 64 37L60 49Q46 54 32 49Z");
    path(head, "#799fba", "M32 39Q46 36 60 39L59 41L44 40L37 47H34Z");
    if (action === "cup" || action === "wave") {
      const cup = action === "cup";
      const lift = cup ? [24, 21, -5, 2, 0] : [20, -8, 15, -5, 0];
      const arm = joint(body, "65px 65px", lift);
      path(arm, ink, "M59 62L72 46L72 26L88 27L87 52L72 73Z");
      path(arm, suit, "M61 63L75 47L75 29L85 29L84 51L70 70Z");
      path(arm, white, "M75 35H85V39H75Z");
      if (cup) {
        // Counter-rotate the trophy in the grip to keep its rim upright.
        const prize = joint(arm, "80px 26px", lift.map((angle, i) => -angle - lean[i]));
        path(prize, gold, "M69 3H91L89 13L82 20V31H89V34H71V31H78V20L71 13ZM69 5H63Q63 15 74 16L72 13Q66 12 66 8H70ZM91 5H97Q97 15 86 16L88 13Q94 12 94 8H90Z");
        path(prize, white, "M72 5H77L79 16L74 12Z");
      }
      path(arm, ink, cup ? "M72 22L85 20L88 29L74 31Z" : "M72 30L66 20L69 18L74 22L74 10L78 9L80 17L83 8L86 9L85 21L89 16L92 18L86 30Z");
      path(arm, white, "M76 24L84 23V26L77 27Z");
    } else if (action === "salute") {
      const arm = joint(body, "72px 80px", [-30, -15, 3, 0], 80);
      path(arm, suit, "M72 87L48 79L51 68L76 76Z");
      path(arm, ink, "M48 80L38 71L40 66L55 68L54 80Z");
      path(arm, white, "M53 69L56 70L54 80L51 79Z");
    }
  }

  /** Mount the podium overlay. opts.onContinue fires once (CONTINUE or caller). */
  function mount(G, order, options, opts) {
    const o = opts || {};
    if (!eligible(order, options)) return null;
    dismount();
    const host = ensureHost();
    if (!host) return null;
    const body = find(BODY_ID) || host;
    const story = ResultsStory.render(G, order, options || {});
    if (!story) return null;
    // The ceremony meta carries no points table (game.js passes { sprint, duel, watch }), so the
    // story head would read "P1 · 0 points" for every scorer (#5064). Without a table, show the
    // position alone; the results sheet a moment later carries the real points.
    if (!(options && Array.isArray(options.points))) {
      const head = story.querySelector('[data-results-part="head"]');
      for (const line of head ? Array.from(head.children) : []) {
        line.textContent = String(line.textContent).replace(/^(P\d+) · \d+ points?$/, "$1");
      }
    }
    // Ceremony beat shows the podium tiles; keep the story head as caption.
    while (body.firstChild) body.removeChild(body.firstChild);
    body.appendChild(story);
    const tiles = story.querySelector('[data-results-part="podium"]');
    const still = document.documentElement?.dataset?.motion === "reduce" ||
      (typeof TitleFx !== "undefined" && TitleFx.mode?.() === "reduce") ||
      globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    const moves = still ? null : [];
    if (tiles) ["cup", "wave", "salute"].forEach((action, i) =>
      portrait(tiles.children[i]?.firstChild, action, moves));
    host.hidden = false;
    host.setAttribute("data-ceremony-phase", "podium");
    const cont = find(CONTINUE_ID);
    if (cont) {
      cont.hidden = false;
      continueHandler = typeof o.onContinue === "function" ? o.onContinue : null;
      cont.addEventListener("click", onContinueClick);
      cont.focus({ preventScroll: true });
    }
    mounted = { host, order, moves };
    return mounted;
  }

  function dismount() {
    if (mounted?.moves) for (const move of mounted.moves) move.cancel();
    const cont = find(CONTINUE_ID);
    if (cont) {
      cont.removeEventListener("click", onContinueClick);
      cont.hidden = true;
    }
    continueHandler = null;
    const host = find(HOST_ID);
    if (host) {
      host.hidden = true;
      host.setAttribute("data-ceremony-phase", "");
      const body = find(BODY_ID);
      if (body) while (body.firstChild) body.removeChild(body.firstChild);
    }
    mounted = null;
  }

  function visible() {
    return !!(mounted && mounted.host && !mounted.host.hidden);
  }

  function phaseAttr() {
    const host = find(HOST_ID);
    return host ? (host.getAttribute("data-ceremony-phase") || "") : "";
  }

  return { HOST_ID, BODY_ID, CONTINUE_ID, eligible, ensureHost, mount, dismount, visible, phaseAttr };
})();
Object.freeze(PodiumBeat);
