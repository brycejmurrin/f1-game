"use strict";
/*
 * SpotifyMusic — OPTIONAL, PERSONAL-USE Spotify Premium soundtrack for Apex 26.
 *
 * WHAT IT IS. Given the owner's own Spotify app Client ID, the game hands its
 * music channel to the Spotify Web Playback SDK: the browser becomes a Spotify
 * Connect device named "Apex 26" and the existing music controls drive it via
 * GameAudio.setMusicBackend(), so every startMusic/stopMusic/skipTrack/
 * setMusicVolume call site in game.js keeps working untouched.
 *
 * WHY THE CLIENT ID IS NOT COMMITTED. Spotify's Developer Policy does not
 * permit shipping Spotify audio as a game soundtrack, and an app in
 * Development Mode only serves a handful of hand-allowlisted Premium accounts.
 * A baked-in ID would therefore ship a feature that is neither licensed for
 * the public nor functional for anyone off the allowlist — a broken button on
 * every visitor's screen. So the ID lives in localStorage
 * ("apex26.spotify.clientId"). With none stored this module does nothing at
 * all: no fetch, no SDK script, no state, no change to the game's audio.
 *
 * WHAT THE OWNER NEEDS. Full Spotify PREMIUM (the mobile-only plans, Premium
 * Mini / Lite, cannot host a web player), their own app in the Spotify
 * developer dashboard with this page's exact URL registered as a Redirect URI,
 * and their account on that app's user allowlist.
 *
 * AUTH is Authorization Code with PKCE, browser-only — a static site has
 * nowhere to hide a client secret, which is exactly the case PKCE exists for.
 * Tokens go to localStorage; the one-shot verifier/state go to sessionStorage
 * because they must not outlive the tab.
 *
 * FAILURE POSTURE. Offline, blocked script, expired or revoked token, free
 * account, unsupported browser — each ends as a readable line in #as-sp-status
 * with the built-in MP3 music still playing. Nothing here may throw into boot.
 */
window.SpotifyMusic = (function () {
  const K_ID = "apex26.spotify.clientId";
  const K_TOKEN = "apex26.spotify.token";
  const S_VERIFY = "apex26.spotify.verifier";   // sessionStorage: one auth round-trip
  const S_STATE = "apex26.spotify.state";
  const S_ARRANGE = "apex26.spotify.arrangeState";
  let arrangeAfterLogin = false;
  const K_CTX = "apex26.spotify.context";       // chosen playlist uri, or "liked"
  const K_MODE = "apex26.spotify.mode";         // "remote" (Connect) | "browser" (SDK)
  const K_DEV = "apex26.spotify.device";        // remote mode: which device to play on
  // Every Spotify fetch (token exchange AND Web API) is abandoned after this.
  // A hung request otherwise wedges whatever awaits it — the poll's in-flight
  // guard, or a CONNECT press — until the tab dies. Same value as
  // F1API's FETCH_TIMEOUT_MS (js/data/api.js), which is not reachable from here.
  const FETCH_TIMEOUT_MS = 15000;
  const responseControllers = new WeakMap();

  // Fetch resolves when headers arrive; a server can then leave the response
  // body pending forever. Every body consumer needs the same bound as the
  // request itself, and the explicit race also settles deterministic test
  // doubles whose reader does not reject when AbortController fires.
  function readBody(r, method, ac) {
    ac = ac || (r && responseControllers.get(r)) || null;
    let timer = null;
    const body = Promise.resolve().then(() => r[method]()).catch(() => null);
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => {
        if (ac) { try { ac.abort(); } catch (e) { /* abort may already be settled */ } }
        resolve(null);
      }, FETCH_TIMEOUT_MS);
    });
    return Promise.race([body, timeout]).then((value) => {
      if (timer) clearTimeout(timer);
      return value;
    });
  }
  function readJson(r, ac) { return readBody(r, "json", ac); }

  // playlist-read-private / user-library-read are what let the panel OFFER
  // something to play. Without a chosen context, "play" on a freshly
  // transferred device resumes nothing: a browser that has never played has no
  // context to resume, so the device connects and stays silent.
  const SCOPES = "streaming user-read-playback-state " +
    "user-modify-playback-state user-read-currently-playing " +
    "playlist-read-private user-library-read";
  const AUTH_URL = "https://accounts.spotify.com/authorize";
  const TOKEN_URL = "https://accounts.spotify.com/api/token";
  const SDK_URL = "https://sdk.scdn.co/spotify-player.js";
  const API = "https://api.spotify.com/v1";

  let state = "off";          // off | configured | connecting | connected | error
  let message = "";
  let deviceId = null;
  let track = null;           // "Track — Artist"
  let paused = true;
  let player = null;          // Spotify.Player
  let ready = false;
  let sdkPromise = null;
  let vol = 0.5;
  let explained = false;
  let lastPlayError = null;    // {status, reason} from the last refused play
  // PREMIUM, AS PLAYBACK HAS SHOWN IT: "yes" | "no" | null (not known). Since
  // the February 2026 Development Mode changes GET /me no longer returns
  // `product` (developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide,
  // "Removed fields"), so the plan is learned from what playback does: a play
  // that starts is Premium, a 403 PREMIUM_REQUIRED or the SDK's account_error is not.
  let premiumSeen = null;
  let art = null, progressMs = 0, durationMs = 0;
  let shuffleOn = false, repeatMode = "off";
  let devVol = null, devSupportsVol = true, devName = "";
  let results = [];            // playlist search hits
  let title = "", artist = "";
  const subs = [];
  // A refresh token may rotate on use. Every caller that discovers the same
  // expired access token must share one request, or a slower invalid_grant for
  // the old token can erase the fresh token written by the winning request.
  let refreshInFlight = null;
  let refreshTokenInFlight = null;
  // Teardown invalidates callbacks from the former connection, including
  // requests that already passed through fetch before sign-out.
  let sessionGen = 0;
  let searchT = null;
  let searchRevision = 0;
  const commandTimers = new Set();

  /* ---------------- storage (GameStore's raw lane) ----------------
     Deliberately the RAW lane, not store.get/set: the JSON cache would hold a
     stale ID after a manual localStorage edit, and raw() reads the disk on
     every call. Keys keep the apex26. prefix and stay bare strings on disk.
     Safari private mode throws on read AND write; the lane swallows both and
     records the write failure in store.broken. Only ever called from
     DOMContentLoaded and handlers, so GameStore is loaded by then. */
  function ls(k) { return GameStore.store.raw(k); }
  function lsSet(k, v) { GameStore.store.rawSet(k, v); }
  function lsDel(k) { GameStore.store.rawDel(k); }
  function ss(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }
  function ssSet(k, v) { try { sessionStorage.setItem(k, v); } catch (e) { /* Safari private mode throws on write */ } }
  function ssDel(k) { try { sessionStorage.removeItem(k); } catch (e) { /* Safari private mode throws on write */ } }

  function clientId() { return (ls(K_ID) || "").trim(); }
  // TWO WAYS TO PLAY, and remote is the default because it works everywhere.
  //   "browser" — this tab becomes a Spotify device via the Web Playback SDK.
  //               Needs EME/DRM, needs a user gesture to unmute its own <audio>,
  //               and cannot work at all on iOS Safari (no FairPlay in the SDK).
  //   "remote"  — plain Web API: the game drives Spotify running on a phone or
  //               desktop the account already has. No DRM, no SDK, no gesture
  //               rules, works on every browser. The music comes out of that
  //               device instead of the game tab, which is the whole trade.
  function mode() { return ls(K_MODE) === "browser" ? "browser" : "remote"; }
  function setMode(m) {
    const v = m === "browser" ? "browser" : "remote";
    if (v === mode()) return v;
    // Tear down BEFORE the stored mode flips: teardown() drops the music backend, whose
    // stop() pauses through whichever transport mode() names. Flipped first, it asked the
    // NEW transport and the old one (a remote device) kept playing.
    teardown();
    lsSet(K_MODE, v);
    setStatus(readToken() ? "configured" : (available() ? "configured" : "off"),
      v === "browser"
        ? "Switched to playing in this browser. Press CONNECT."
        : "Switched to controlling Spotify on another device. Press CONNECT.");
    return v;
  }
  function deviceId2() { return ls(K_DEV) || ""; }
  function setDevice(id) { if (id) lsSet(K_DEV, id); else lsDel(K_DEV); render(); return id || ""; }
  function contextUri() { return ls(K_CTX) || ""; }
  function setContext(v) { if (v) lsSet(K_CTX, v); else lsDel(K_CTX); render(); return v || ""; }
  let lists = [];                                // [{name, uri}] for the picker
  let devices = [];                              // remote mode: the account's devices

  function readToken() {
    try { const t = JSON.parse(ls(K_TOKEN) || "null"); return t && t.access_token ? t : null; }
    catch (e) { return null; }
  }
  function writeToken(t) { lsSet(K_TOKEN, JSON.stringify(t)); }
  function clearToken() { lsDel(K_TOKEN); }

  function status() { return { state, message, deviceId, track }; }
  function connected() { return state === "connected"; }
  function setStatus(s, msg) { state = s; message = msg || ""; emit(); }
  // A TRANSIENT token failure on an already connected session must not demote it: the
  // music backend stays installed (it silences the game's own soundtrack) and active()
  // reads state, so "configured" left the game muted until CONNECT. The long-lived
  // refresh token survives, so the next call retries; only the message changes.
  function keepOrConfigure(msg) { setStatus(state === "connected" ? "connected" : "configured", msg); }
  function emit() {
    for (const fn of subs) { try { fn(status()); } catch (e) { /* one subscriber's bug must not break the others */ } }
    render();
  }
  function onChange(fn) {
    if (typeof fn === "function") subs.push(fn);
    return function off() { const i = subs.indexOf(fn); if (i >= 0) subs.splice(i, 1); };
  }

  function b64url(bytes) {
    const a = new Uint8Array(bytes);
    let s = "";
    for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function randomB64(n) { const a = new Uint8Array(n); crypto.getRandomValues(a); return b64url(a); }
  function challengeFor(v) {
    return crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)).then(b64url);
  }
  function cryptoOk() {
    return typeof crypto !== "undefined" && !!crypto.getRandomValues &&
      !!crypto.subtle && typeof crypto.subtle.digest === "function";
  }

  // THE #1 SETUP FAILURE is a redirect URI that does not match the dashboard
  // byte for byte, so the panel prints exactly this string for copy/paste.
  // Query and hash are stripped: the game boots from this same URL and Spotify
  // compares the registered value literally.
  // Spotify no longer accepts "localhost" — local dev must use the explicit
  // loopback address, e.g. http://127.0.0.1:3456/ (serve from 127.0.0.1, not
  // localhost, and this string comes out right).
  function redirectUri() { return location.origin + location.pathname; }
  function onLocalhost() { return location.hostname === "localhost"; }
  // Electron desktop shell (app://apex/): Spotify's redirect URI is built from
  // location.origin + pathname and cannot be registered in the Spotify
  // dashboard for a custom scheme. Degrade — built-in MP3 music still works.
  function isNativeDesktop() {
    try {
      if (typeof Native !== "undefined" && Native.isNative && Native.isNative()) return true;
      if (typeof window !== "undefined" && window.__APEX_NATIVE__ && window.__APEX_NATIVE__.desktop) return true;
      if (typeof window !== "undefined" && window.Capacitor && typeof window.Capacitor.isNativePlatform === "function" && window.Capacitor.isNativePlatform()) return true;
      return false;
    } catch (e) { return false; }
  }

  // `stale`: an access token the Web API just refused (401). It is refreshed even
  // though its local expires_at says it is good — unless the stored token has
  // already moved on (a concurrent caller refreshed it), which is then returned.
  function validToken(stale) {
    const t = readToken();
    if (!t) return Promise.resolve(null);
    const refused = !!stale && t.access_token === stale;
    if (!refused && t.expires_at && Date.now() < t.expires_at - 60000) return Promise.resolve(t.access_token);
    if (!t.refresh_token) { clearToken(); return Promise.resolve(null); }
    if (refreshInFlight && refreshTokenInFlight === t.refresh_token) return refreshInFlight;
    const token = t.refresh_token;
    let shared;
    shared = refresh(token).finally(() => {
      if (refreshInFlight === shared) {
        refreshInFlight = null;
        refreshTokenInFlight = null;
      }
    });
    refreshTokenInFlight = token;
    refreshInFlight = shared;
    return shared;
  }

  function refresh(refreshToken) {
    const cid = clientId();
    if (!cid) return Promise.resolve(null);
    return postToken(new URLSearchParams({
      grant_type: "refresh_token", refresh_token: refreshToken, client_id: cid,
    })).then((j) => {
      if (!j) return null;
      const refreshError = j.error || (typeof j.access_token === "string" && j.access_token
        ? null : "bad_response");
      if (refreshError) {
        // invalid_grant = app revoked, or the refresh token was rotated away.
        // Only erase the token that actually failed. An older request resolving
        // after a successful rotation must never delete its replacement.
        const current = readToken();
        if (refreshError === "invalid_grant" && current && current.refresh_token === refreshToken) {
          clearToken();
          teardown();
          explained = true;
          setStatus("configured",
            "Spotify session expired or the app was revoked. Press CONNECT to sign in again.");
        } else if (current && current.refresh_token === refreshToken) {
          keepOrConfigure("Could not refresh the Spotify session (" + refreshError + "). Try again in a moment.");
        }
        return null;
      }
      // The app id or token may have changed while fetch was in flight. Do not
      // resurrect credentials from an obsolete session over the new owner.
      const current = readToken();
      if (!current || current.refresh_token !== refreshToken) return null;
      writeToken({
        access_token: j.access_token,
        refresh_token: j.refresh_token || refreshToken,
        expires_at: Date.now() + (j.expires_in || 3600) * 1000,
        scope: j.scope || (readToken() || {}).scope || "",
      });
      return j.access_token;
    });
  }

  function postToken(body) {
    const ac = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ac ? setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS) : null;
    const opts = {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body,
    };
    if (ac) opts.signal = ac.signal;
    return fetch(TOKEN_URL, opts)
      .then((r) => readJson(r, ac).then((j) => {
        if (j !== null) return j;
        Log.debug("audio", "Spotify token response unreadable (HTTP " + r.status + ")");
        return { error: "bad_response" };
      }))
      .catch((e) => {
        // Debug: a refresh is retried per API call while offline. Never log the body — it holds the token.
        Log.debug("audio", "Spotify token request failed:", e && (e.name + ": " + e.message));
        return { error: e && e.name === "AbortError" ? "timeout" : "network" };
      })
      .then((j) => { if (timer) clearTimeout(timer); return j; });
  }

  function beginAuth() {
    const cid = clientId();
    if (!cid) { setStatus("off", copyOff()); return Promise.resolve(); }
    if (!cryptoOk()) {
      setStatus("error", "This page is not a secure context, so the sign-in " +
        "cannot be signed. Serve it over https, or from http://127.0.0.1:<port>/ .");
      return Promise.resolve();
    }
    const verifier = randomB64(64), st = randomB64(16);
    ssSet(S_VERIFY, verifier);
    ssSet(S_STATE, st);
    const intent = { arrange: false };
    document.dispatchEvent(new CustomEvent("apex:spotify-authorizing", { detail: intent }));
    if (intent.arrange) ssSet(S_ARRANGE, st);
    else ssDel(S_ARRANGE);
    setStatus("connecting", "Redirecting to Spotify to sign in…");
    return challengeFor(verifier).then((challenge) => {
      location.assign(AUTH_URL + "?" + new URLSearchParams({
        client_id: cid, response_type: "code", redirect_uri: redirectUri(),
        code_challenge_method: "S256", code_challenge: challenge,
        state: st, scope: SCOPES,
      }).toString());
    }).catch((e) => {
      Log.warn("audio", "Spotify sign-in failed: " + ((e && e.message) || e));
      setStatus("error", "Could not start the Spotify sign-in on this browser.");
    });
  }

  // Strip only OUR params, so any other query the game was launched with
  // survives. Leaving ?code= behind is a real bug here: the game boots from
  // this URL and a refresh would re-submit an already-used code.
  function cleanUrl() {
    try {
      const u = new URL(location.href);
      ["code", "state", "error"].forEach((k) => u.searchParams.delete(k));
      const q = u.searchParams.toString();
      history.replaceState(history.state, "", u.pathname + (q ? "?" + q : "") + u.hash);
    } catch (e) { /* no history API — harmless */ }
  }

  // COMING BACK FROM SPOTIFY LANDS ON THE TITLE SCREEN. The PKCE flow is a full
  // page navigation, so the game has restarted by the time we get here: the
  // player pressed CONNECT inside MUSIC & SOUND, went to accounts.spotify.com,
  // and returned to a fresh boot with the panel closed and no sign that
  // anything happened. Re-open the panel they left from so the sign-in ends
  // where it started, showing whether it worked.
  //
  // Deferred a tick: the synchronous error branches below run during
  // DOMContentLoaded, and game.js's own boot may still be settling the screens.
  function reopenPanel() {
    setTimeout(function () {
      try {
        const settings = document.getElementById("pmsettings");
        if (!settings) return;
        settings.hidden = false;
        if (typeof SettingsNav !== "undefined" && SettingsNav.show) SettingsNav.show("audio", false);
        const wrap = document.getElementById("as-sp-wrap");
        if (wrap) wrap.open = true;
        if (wrap && wrap.scrollIntoView) wrap.scrollIntoView({ block: "center" });
      } catch (e) { /* the sign-in still succeeded — this is only the landing */ }
    }, 0);
  }

  function handleRedirect() {
    let params;
    try { params = new URLSearchParams(location.search); } catch (e) { return Promise.resolve(); }
    const code = params.get("code"), st = params.get("state"), err = params.get("error");
    const verifier = ss(S_VERIFY), wantState = ss(S_STATE);
    if (!verifier) return Promise.resolve();          // not our redirect
    if (!code && !err) return Promise.resolve();
    arrangeAfterLogin = !!code && !err && st === wantState && ss(S_ARRANGE) === st && !!st;
    ssDel(S_ARRANGE);
    ssDel(S_VERIFY);
    ssDel(S_STATE);
    cleanUrl();
    reopenPanel();          // every branch below ends in the panel, success or not
    if (err) {
      setStatus("error", err === "access_denied"
        ? "Sign-in cancelled."
        : "Spotify refused the sign-in (" + err + "). Check the Client ID, the " +
          "redirect URI, and that your account is on the app's allowlist.");
      return Promise.resolve();
    }
    if (!st || st !== wantState) {
      setStatus("error", "Sign-in state mismatch — ignored for safety. Press CONNECT to retry.");
      return Promise.resolve();
    }
    const cid = clientId();
    if (!cid) return Promise.resolve();
    const gen = sessionGen;
    setStatus("connecting", "Completing Spotify sign-in…");
    return postToken(new URLSearchParams({
      grant_type: "authorization_code", code: code, redirect_uri: redirectUri(),
      client_id: cid, code_verifier: verifier,
    })).then((j) => {
      if (gen !== sessionGen || cid !== clientId()) return;
      if (!j || j.error || !j.access_token) {
        arrangeAfterLogin = false;
        setStatus("error", "Token exchange failed" + (j && j.error ? " (" + j.error + ")" : "") +
          ". The redirect URI here must match the dashboard exactly.");
        return;
      }
      writeToken({
        access_token: j.access_token,
        refresh_token: j.refresh_token || null,
        expires_at: Date.now() + (j.expires_in || 3600) * 1000,
        scope: j.scope || "",
      });
      // `streaming` is the Web Playback SDK's scope, and REMOTE mode never loads
      // the SDK (it drives a device you already have open through the Web API,
      // connectRemote() below). Failing the sign-in on it regardless left a
      // remote user holding a perfectly good token with the transport dead.
      if (mode() === "browser" && j.scope && j.scope.indexOf("streaming") < 0) {
        setStatus("error", "Signed in, but Spotify did not grant playback " +
          "permission. In your app's settings tick \"Web Playback SDK\", then " +
          "remove the app at spotify.com/account/apps and press CONNECT again.");
        return;
      }
      return mode() === "remote" ? connectRemote() : bootPlayer();
    });
  }

  function loadSdk() {
    if (window.Spotify && window.Spotify.Player) return Promise.resolve();
    if (sdkPromise) return sdkPromise;
    sdkPromise = new Promise((res, rej) => {
      const prev = window.onSpotifyWebPlaybackSDKReady;
      let timer = null;
      let settled = false;
      let handler = null;
      const cleanup = function () {
        if (timer !== null) clearTimeout(timer);
        s.onerror = null;
        // A timed-out/failed load must give the global hook back. Leaving our
        // dead callback installed makes a later SDK load call an already
        // settled promise and can clobber a handler installed by another
        // owner between retries.
        if (window.onSpotifyWebPlaybackSDKReady === handler) {
          window.onSpotifyWebPlaybackSDKReady = prev;
        }
      };
      handler = window.onSpotifyWebPlaybackSDKReady = function () {
        if (settled) return;
        settled = true;
        if (typeof prev === "function") { try { prev(); } catch (e) { /* a foreign SDK-ready handler must not block ours */ } }
        cleanup();
        res();
      };
      const s = document.createElement("script");
      s.src = SDK_URL;
      s.async = true;
      s.onerror = () => {
        if (settled) return;
        settled = true; cleanup(); rej(new Error("blocked"));
      };
      timer = setTimeout(() => {
        if (settled) return;
        settled = true; cleanup(); rej(new Error("timeout"));
      }, 20000);
      document.head.appendChild(s);
    }).catch((err) => {
      sdkPromise = null;
      throw err;
    });
    return sdkPromise;
  }

  function bootPlayer() {
    if (player) { installBackend(); return Promise.resolve(); }
    const gen = sessionGen;
    explained = false;
    setStatus("connecting", "Loading the Spotify player…");
    return loadSdk().then(() => {
      if (gen !== sessionGen || mode() !== "browser") return;
      const gaVol = typeof GameAudioSignal !== "undefined" && GameAudioSignal.audio ? GameAudioSignal.audio() : null;
      if (gaVol && gaVol.volumes) {
        try { vol = gaVol.volumes().music; } catch (e) { /* keep the default volume if GameAudio is not ready yet */ }
      }
      player = new Spotify.Player({
        name: "Apex 26",
        // Called by the SDK whenever it needs a token — including after ours
        // expires, which is why it must go through validToken() and not a
        // captured string.
        // Never calling cb() leaves the SDK waiting and it eventually reports a
        // generic auth failure, so a dead token has to be said out loud here —
        // but only if nothing has already explained WHY. The SDK asks for a
        // token again right after an error listener has run and cleared things
        // up, and this generic line was overwriting the specific cause.
        getOAuthToken: (cb) => {
          validToken().then((t) => {
            if (gen !== sessionGen) return;
            if (t) { cb(t); return; }
            teardown();
            if (!explained) {
              setStatus("configured", "The Spotify session could not be renewed. Press CONNECT to sign in again.");
            }
          });
        },
        volume: vol,
      });
      player.addListener("ready", ({ device_id }) => {
        if (gen !== sessionGen) return;
        deviceId = device_id;
        ready = true;
        explained = false;
        setStatus("connected", "Connected. Apex 26 is now a Spotify device.");
        transfer(device_id).then(() => { if (gen === sessionGen) installBackend(); },
          () => { if (gen === sessionGen) installBackend(); });
        loadPlaylists();
      });
      player.addListener("not_ready", () => {
        if (gen !== sessionGen) return;
        ready = false;
        setStatus("connecting", "Playback moved to another Spotify device.");
      });
      player.addListener("authentication_error", () => {
        if (gen !== sessionGen) return;
        explained = true;
        teardown();
        setStatus("configured", "Spotify rejected the session — checking why…");
        check({ after: "authentication_error" });
      });
      player.addListener("account_error", () => {
        if (gen !== sessionGen) return;
        explained = true;
        premiumSeen = "no";
        teardown();
        setStatus("error", "This Spotify account cannot play here — full Premium is " +
          "required. Free accounts and the mobile-only plans (Premium Mini / Lite) " +
          "are not supported by Spotify's web player.");
      });
      player.addListener("initialization_error", () => {
        if (gen !== sessionGen) return;
        explained = true;
        teardown();
        setStatus("error", "This browser can't run the Spotify player (no encrypted-" +
          "media support). iOS Safari is the usual case — try desktop Chrome, Edge or Firefox.");
      });
      player.addListener("playback_error", () => {
        if (gen === sessionGen) setStatus("connected", "Spotify could not play that track. Try SKIP TRACK.");
      });
      player.addListener("player_state_changed", (s) => {
        if (gen !== sessionGen) return;
        if (!s) { track = null; paused = true; emit(); return; }
        const t = s.track_window && s.track_window.current_track;
        track = t ? (t.name + " — " + (t.artists || []).map((a) => a.name).join(", ")) : null;
        paused = !!s.paused;
        emit();
      });
      return player.connect();
    }).then((ok) => {
      if (gen !== sessionGen) return;
      if (ok === false) setStatus("error", "The Spotify player refused to connect.");
    }).catch((e) => {
      if (gen !== sessionGen) return;
      sdkPromise = null;                 // allow a retry after a transient failure
      teardown();
      setStatus("error", e && e.message === "blocked"
        ? "Could not load the Spotify player script — offline, or blocked by an extension."
        : "The Spotify player did not start (timed out). Check your connection and retry.");
    });
  }

  function teardown() {
    sessionGen++;
    stopPolling();
    pollBusy = false;
    if (volTimer !== null) { clearTimeout(volTimer); volTimer = null; }
    volPend.clear();
    if (searchT !== null) { clearTimeout(searchT); searchT = null; }
    for (const timer of commandTimers) clearTimeout(timer);
    commandTimers.clear();
    ready = false;
    deviceId = null;
    track = null;
    if (player) { try { player.disconnect(); } catch (e) { /* already disconnected, or never fully connected */ } }
    player = null;
    removeBackend();
  }

  let apiFailing = false;
  // A 401 FROM THE WEB API MEANS THE TOKEN, NOT THE CLOCK. Refresh used to run
  // only on local expiry, so a token revoked or invalidated early stayed dead
  // until its expires_at while the 10 s poll repeated the 401. Now one 401 buys
  // one forced refresh and one retry; a second 401 is the caller's to see.
  // (401 = "authorization has been refused for those credentials":
  // https://developer.spotify.com/documentation/web-api/concepts/api-calls)
  function api(path, opts, requestController) { return apiWith(path, opts, null, requestController); }
  function apiWith(path, opts, refused, requestController) {
    const gen = sessionGen;
    return validToken(refused).then((t) => {
      if (!t || gen !== sessionGen) return null;
      const o = Object.assign({}, opts || {});
      o.headers = Object.assign(
        { Authorization: "Bearer " + t, "Content-Type": "application/json" },
        o.headers || {});
      // FETCH_TIMEOUT_MS cap — a hung /me/player request otherwise wedges the
      // poll's in-flight guard until the tab dies. Offline stays a quiet null.
      const ac = requestController || (typeof AbortController !== "undefined" ? new AbortController() : null);
      if (ac) o.signal = ac.signal;
      const timer = ac ? setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS) : null;
      // Logged once per failing streak: the player poll repeats this every few seconds offline.
      return fetch(API + path, o).then((r) => { apiFailing = false; if (r && ac) responseControllers.set(r, ac); return r; }, (e) => {
        if (!apiFailing) { apiFailing = true; Log.warn("audio", "Spotify API " + path.split("?")[0] + " failed:", e && (e.name + ": " + e.message)); }
        return null;
      }).then((r) => {
        if (timer) clearTimeout(timer);
        if (r && r.status === 401 && !refused && gen === sessionGen) return apiWith(path, opts, t, requestController);
        return r;
      });
    });
  }

  // Make this browser the active device. play:false so merely connecting never
  // blasts audio at someone who only opened the settings panel.
  function transfer(id) {
    return api("/me/player",
      { method: "PUT", body: JSON.stringify({ device_ids: [id], play: false }) });
  }

  function loadPlaylists() {
    const gen = sessionGen;
    return api("/me/playlists?limit=50").then((r) => {
      if (gen !== sessionGen) return [];
      if (!r) return [];
      if (r.status === 403) {
        setStatus(state, "Your Spotify session predates the playlist permission. " +
          "Press DISCONNECT then CONNECT to grant it.");
        return [];
      }
      if (!r.ok) return [];
      return readJson(r).then((j) => (j && j.items || []).map((p) => ({ name: p.name, uri: p.uri })), () => []);
    }).then((ls_) => {
      if (gen !== sessionGen) return [];
      lists = ls_ || []; render(); return lists;
    });
  }

  // PUT /me/player/play, aimed at THIS device, with whatever the player chose.
  // Reports the refusals that otherwise look like "connected but silent".
  function playChosen() {
    const gen = sessionGen;
    const q = mode() === "remote" ? remoteQuery()
      : (deviceId ? "?device_id=" + encodeURIComponent(deviceId) : "");
    const ctx = contextUri();
    let body;
    if (ctx === "liked") {
      return api("/me/tracks?limit=50")
        .then((r) => (r && r.ok ? readJson(r).then((j) => { if (j === null) Log.warn("audio", "Spotify liked-songs response unreadable"); return j; }) : null)).then((j) => {
        if (gen !== sessionGen) return;
        const uris = j && j.items ? j.items.map((i) => i.track && i.track.uri).filter(Boolean) : [];
        if (!uris.length) { releaseToBuiltIn("No liked songs found to play."); return; }
        return sendPlay(q, JSON.stringify({ uris: uris }));
      });
    }
    body = ctx ? JSON.stringify({ context_uri: ctx }) : "{}";
    return sendPlay(q, body);
  }

  function releaseToBuiltIn(msg) {
    removeBackend();
    setStatus("connected", msg + " The game's own music is playing instead — fix that and press PLAY to retry.");
  }

  function sendPlay(q, body, retried) {
    const gen = sessionGen;
    return api("/me/player/play" + q, { method: "PUT", body: body }).then((r) => {
      if (gen !== sessionGen) return;
      if (!r) return;
      if (r.ok || r.status === 204) {
        setStatus("connected", "Playing.");
        lastPlayError = null;
        premiumSeen = "yes";              // only Premium can start playback
        installBackend();                 // it works — Spotify may own the music
        return;
      }
      return readBody(r, "text").then((txt) => {
        if (gen !== sessionGen) return;
        let reason = "";
        try { const j = JSON.parse(txt); reason = (j.error && (j.error.reason || j.error.message)) || ""; }
        catch (e) { reason = (txt || "").slice(0, 120); }
        lastPlayError = { status: r.status, reason: reason };
        if (r.status === 403 && /PREMIUM_REQUIRED/i.test(reason)) premiumSeen = "no";
        if (r.status === 404 && !retried && mode() === "remote") {
          setStatus("connected", "Waking your Spotify device…");
          return loadDevices().then((ds) => {
            if (gen !== sessionGen) return;
            const d = deviceId2();
            if (!d || !ds.length) {
              releaseToBuiltIn("No Spotify device is available. Open Spotify on your phone or " +
                "computer and play anything for a second.");
              return;
            }
            return api("/me/player", { method: "PUT", body: JSON.stringify({ device_ids: [d], play: true }) })
              .then(() => { if (gen === sessionGen) return sendPlay(remoteQuery(), body, true); });
          });
        }
        const hint = r.status === 404
            ? " Open Spotify on a device and play something for a second, then press REFRESH DEVICES."
          : r.status === 403 ? " Full Premium is required to play here."
          : r.status === 401 ? " Press CONNECT to sign in again."
          : "";
        releaseToBuiltIn("Spotify refused playback (" + r.status + (reason ? ": " + reason : "") + ")." + hint);
      });
    });
  }

  /* ---------------- remote control (Web API / Spotify Connect) ----------------
     Everything here is plain REST against a device the account already has, so
     it needs no SDK, no DRM and no gesture. The cost is that we cannot be told
     when the track changes — there is no event — so the now-playing line is
     polled. 10 s is a deliberate floor: this runs for the whole session and a
     Development Mode app shares one modest quota across everything it does. */
  let pollTimer = null;

  function devicesList() {
    return api("/me/player/devices").then((r) => {
      if (!r) return [];
      if (!r.ok) return [];
      return readJson(r).then((j) => j && j.devices || [], () => []);
    });
  }

  function loadDevices() {
    const gen = sessionGen;
    return devicesList().then((ds) => {
      if (gen !== sessionGen) return [];
      devices = ds;
      const known = deviceId2();
      if (known && !ds.some((d) => d.id === known)) lsDel(K_DEV);
      // Adopt whatever is already active, so the common case needs no choosing.
      if (!deviceId2()) {
        const act = ds.filter((d) => d.is_active)[0] || ds[0];
        if (act) lsSet(K_DEV, act.id);
      }
      if (!ds.length) {
        setStatus("connected", "No Spotify device found. Open Spotify on your phone or " +
          "computer (play anything for a second), then press REFRESH.");
      } else if (/No Spotify device found|Looking for your Spotify devices|Waking your Spotify device/.test(message)) {
        const cur = ds.filter((d) => d.id === deviceId2())[0] || ds[0];
        setStatus("connected", cur
          ? (cur.name + " is ready. Pick a playlist and press PLAY.")
          : "Connected. Pick a device and a playlist, then press PLAY.");
      }
      render();
      return ds;
    });
  }

  let pollBusy = false;
  // RATE LIMITED: a 429 carries Retry-After in seconds, and the client is to
  // wait that long before calling again
  // (https://developer.spotify.com/documentation/web-api/concepts/rate-limits).
  // The poll ignored it and asked again every 10 s under a quota this file
  // itself calls modest. Missing or unreadable: 30 s. Clamped to 1 s..10 min.
  let pollHoldUntil = 0;
  function retryAfterMs(r) {
    const h = r && r.headers && typeof r.headers.get === "function" ? r.headers.get("Retry-After") : null;
    let ms = NaN;
    if (h != null && /^\s*\d+(\.\d+)?\s*$/.test(h)) ms = parseFloat(h) * 1000;
    else if (h) { const at = Date.parse(h); if (Number.isFinite(at)) ms = at - Date.now(); }
    if (!Number.isFinite(ms)) ms = 30000;
    return Math.max(1000, Math.min(600000, ms));
  }
  function pollNowPlaying() {
    if (mode() !== "remote" || state !== "connected") return Promise.resolve();
    // One flight at a time, none while hidden — a slow /me/player otherwise
    // stacks against the 10 s interval into a request pile-up.
    if (pollBusy || document.hidden) return Promise.resolve();
    if (Date.now() < pollHoldUntil) return Promise.resolve();
    pollBusy = true;
    const gen = sessionGen;
    const done = () => { if (gen === sessionGen) pollBusy = false; };
    const bodyController = typeof AbortController !== "undefined" ? new AbortController() : null;
    return api("/me/player", null, bodyController).then((r) => {
      if (gen !== sessionGen) return;
      if (!r) return;
      if (r.status === 204) { track = null; paused = true; emit(); return; }   // nothing playing
      if (r.status === 429) { pollHoldUntil = Date.now() + retryAfterMs(r); return; }
      if (!r.ok) return;
      // fetch() can finish at the headers while the body never completes. The
      // API fetch timer has already been cleared, so bound this read as well.
      return readJson(r, bodyController).then((j) => {
        if (j === null || gen !== sessionGen) return;
        const it = j && j.item;
        track = it ? (it.name + " — " + (it.artists || []).map((a) => a.name).join(", ")) : null;
        title = it ? it.name : "";
        artist = it ? (it.artists || []).map((a) => a.name).join(", ") : "";
        const imgs = (it && it.album && it.album.images) || [];
        art = imgs.length ? (imgs[imgs.length - 1] || imgs[0]).url : null;
        progressMs = (j && j.progress_ms) || 0;
        durationMs = (it && it.duration_ms) || 0;
        shuffleOn = !!(j && j.shuffle_state);
        repeatMode = (j && j.repeat_state) || "off";
        paused = !(j && j.is_playing);
        if (j && j.device) {
          devName = j.device.name || "";
          devVol = typeof j.device.volume_percent === "number"
            ? Math.max(0, Math.min(100, j.device.volume_percent)) : null;
          devSupportsVol = j.device.supports_volume !== false;
          if (j.device.id && !deviceId2()) lsSet(K_DEV, j.device.id);
        }
        emit();
      }, () => {});
    }).then(done, done);
  }

  function startPolling() {
    stopPolling();
    pollNowPlaying();
    pollTimer = setInterval(pollNowPlaying, 10000);
  }
  function stopPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }

  function connectRemote() {
    const gen = sessionGen;
    setStatus("connecting", "Looking for your Spotify devices…");
    return validToken().then((t) => {
      if (gen !== sessionGen) return;
      if (!t) {
        setStatus("configured", readToken()
          ? "Could not renew the Spotify session. Check your connection and try again."
          : "No Spotify session. Press CONNECT to sign in.");
        return;
      }
      state = "connected";
      setStatus("connected", "Connected. Pick a device and a playlist, then press PLAY.");
      installBackend();
      startPolling();
      return Promise.all([loadDevices(), loadPlaylists()]);
    });
  }

  function remoteQuery() {
    const d = deviceId2();
    return d ? "?device_id=" + encodeURIComponent(d) : "";
  }

  /* ---------------- player controls (remote) ----------------
     Each one fires and then re-polls shortly after: Spotify applies these
     asynchronously on the target device, so reading back immediately returns
     the previous state and the panel would show the opposite of what happened. */
  function afterCommand(gen = sessionGen) {
    if (gen !== sessionGen) return;
    const timer = setTimeout(() => {
      commandTimers.delete(timer);
      if (gen === sessionGen) pollNowPlaying();
    }, 600);
    commandTimers.add(timer);
  }
  function pollAfterCommand(gen) { if (gen === sessionGen) pollNowPlaying(); }

  function prev() {
    if (!BACKEND.active()) return;
    if (mode() === "remote") {
      const gen = sessionGen;
      api("/me/player/previous" + remoteQuery(), { method: "POST" }).then(() => afterCommand(gen));
      return;
    }
    if (player) { try { const p = player.previousTrack(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* a broken SDK call must not take the transport down */ } }
  }
  function toggle() {
    if (!BACKEND.active()) return;
    if (paused) BACKEND.start(); else BACKEND.stop();
    afterCommand();
  }
  function setShuffle(on) {
    if (!BACKEND.active() || mode() !== "remote") return;
    const gen = sessionGen;
    api("/me/player/shuffle?state=" + (on ? "true" : "false") +
        (deviceId2() ? "&device_id=" + encodeURIComponent(deviceId2()) : ""), { method: "PUT" }).then(() => afterCommand(gen));
  }
  function setRepeat(next) {
    if (!BACKEND.active() || mode() !== "remote") return;
    if (next !== "off" && next !== "context" && next !== "track") return;
    const gen = sessionGen;
    api("/me/player/repeat?state=" + next +
        (deviceId2() ? "&device_id=" + encodeURIComponent(deviceId2()) : ""), { method: "PUT" }).then(() => afterCommand(gen));
  }
  // Volume is DRAGGED, not clicked: both sliders fire per `oninput`, so one
  // sweep across the track would send one PUT /me/player/volume per pixel —
  // dozens of requests into a rate-limited endpoint that answers out of order,
  // which can leave the device on a level the slider only passed through.
  // Coalesce on the trailing edge: the last value inside the window is the one
  // the user let go on, and it is the only one worth a request.
  const VOL_PUT_MS = 250;
  let volTimer = null;
  const volPend = new Map();   // captured device -> its latest gesture's value
  function putDeviceVolume(pct) {
    volPend.set(deviceId2(), Math.max(0, Math.min(100, Math.round(pct))));
    if (volTimer !== null) return;
    const gen = sessionGen;
    // Gestures on different speakers retain their own values, even if the
    // player switches away and back before this batch is sent.
    volTimer = setTimeout(() => {
      volTimer = null;
      const pending = Array.from(volPend); volPend.clear();
      if (gen !== sessionGen) return;
      for (const [targetDevice, v] of pending) {
        api("/me/player/volume?volume_percent=" + v +
            (targetDevice ? "&device_id=" + encodeURIComponent(targetDevice) : ""), { method: "PUT" });
      }
    }, VOL_PUT_MS);
  }
  function setDeviceVolume(pct) {
    if (!BACKEND.active() || mode() !== "remote") return;
    const v = Math.max(0, Math.min(100, Math.round(pct)));
    devVol = v;
    putDeviceVolume(v);
  }
  function searchPlaylists(q, revision) {
    const gen = sessionGen;
    const queryRevision = revision == null ? ++searchRevision : revision;
    const term = (q || "").trim();
    if (!term) { results = []; render(); return Promise.resolve([]); }
    return api("/search?type=playlist&limit=10&q=" + encodeURIComponent(term)).then((r) => {
      if (!r || !r.ok) return [];
      return readJson(r).then((j) => {
        if (!j) return [];
        // Spotify has been known to return null entries in this array.
        const items = ((j.playlists && j.playlists.items) || []).filter(Boolean);
        return items.map((p) => ({ name: p.name, uri: p.uri,
          by: (p.owner && p.owner.display_name) || "" }));
      }, () => []);
    }).then((rs) => {
      if (gen !== sessionGen || queryRevision !== searchRevision) return [];
      results = rs || []; render(); return results;
    });
  }
  function playUri(uri) {
    if (!uri) return;
    setContext(uri);
    playChosen();
  }

  /* ---------------- GameAudio backend ----------------
     GameAudio delegates ALL music here while this is installed. Stopping and
     resuming the built-in MP3 playlist is GameAudio's job, not ours. */
  function activate() {
    if (player && typeof player.activateElement === "function") {
      try { const p = player.activateElement(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* activateElement is optional; an unsupported browser must not break the click */ }
    }
  }

  const BACKEND = {
    prev,
    start() {
      if (!BACKEND.active()) return;
      if (!paused) return;                     // already playing: no-op
      if (mode() === "remote") {
        if (track) {
          const gen = sessionGen;
          api("/me/player/play" + remoteQuery(), { method: "PUT", body: "{}" })
            .then(() => pollAfterCommand(gen));
          return;
        }
        playChosen();
        return;
      }
      // Something is already loaded on this device — just un-pause it.
      // resume()/pause() are Promise-returning SDK calls, so the catch sees
      // only a synchronous throw; a rejected one reaches index.html's
      // unhandledrejection overlay. Same reasoning as GameAudio's ctx.close().
      if (track) { try { const p = player.resume(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* a broken SDK call must not take the transport down */ } return; }
      // Otherwise there is nothing to resume, so play what the player picked.
      playChosen();
    },
    stop() {
      // A race end calls stop() and then start() before the player-state
      // listener or the remote poll writes `paused`. Those two stay the only
      // places that clear it, and only once playback is confirmed. A pause
      // that never lands keeps reading paused until that next event.
      paused = true;
      emit();
      if (mode() === "remote") {
        if (BACKEND.active()) {
          const gen = sessionGen;
          api("/me/player/pause" + remoteQuery(), { method: "PUT" })
            .then(() => pollAfterCommand(gen));
        }
        return;
      }
      if (player) { try { const p = player.pause(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* a broken SDK call must not take the transport down */ } }
    },
    skip() {
      if (!BACKEND.active()) return null;
      if (mode() === "remote") {
        const gen = sessionGen;
        api("/me/player/next" + remoteQuery(), { method: "POST" })
          .then(() => afterCommand(gen));   // Spotify needs a beat to settle
        return track;
      }
      try { const p = player.nextTrack(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* a broken SDK call must not take the transport down */ }
      return track;
    },
    setVolume(v01) {
      vol = Math.max(0, Math.min(1, typeof v01 === "number" ? v01 : 0.5));
      if (mode() === "remote") {
        if (BACKEND.active()) putDeviceVolume(vol * 100);   // coalesced — see putDeviceVolume
        return vol;
      }
      if (player) { try { const p = player.setVolume(vol); if (p && p.catch) p.catch(() => {}); } catch (e) { /* a broken SDK call must not take the transport down */ } }
      return vol;
    },
    name() { return track; },
    active() {
      return mode() === "remote"
        ? (state === "connected" && !!readToken())
        : (state === "connected" && ready && !!player);
    },
  };

  // Guarded on the global AND the method: this file must survive being loaded
  // next to an older js/audio/engine.js that has no backend hook at all.
  function setBackend(b) {
    const ga = typeof GameAudioSignal !== "undefined" && GameAudioSignal.audio ? GameAudioSignal.audio() : null;
    if (!ga || !ga.setMusicBackend) return;
    try { ga.setMusicBackend(b); } catch (e) { /* a broken GameAudio must not take Spotify down */ }
  }
  // While ANOTHER app owns the music, the game's own audio has to mix rather
  // than interrupt — on iOS the default "playback" session is exclusive, so the
  // first engine sound or UI tick paused Spotify the moment you switched to the
  // game. Only remote mode needs this: in browser mode the SDK's audio is ours.
  function syncSession() {
    const ga = typeof GameAudioSignal !== "undefined" && GameAudioSignal.audio ? GameAudioSignal.audio() : null;
    if (!ga || !ga.setSessionType) return;
    try { ga.setSessionType(mode() === "remote" && ga.musicBackend() ? "ambient" : "playback"); }
    catch (e) { /* a broken GameAudio must not take Spotify down */ }
  }
  function installBackend() { setBackend(BACKEND); syncSession(); }
  function useAsMusic(on) {
    if (on) {
      if (!BACKEND.active()) return false;
      installBackend();
      return true;
    }
    removeBackend();
    return false;
  }
  function sourceActive() {
    const ga = typeof GameAudioSignal !== "undefined" && GameAudioSignal.audio ? GameAudioSignal.audio() : null;
    return ga && ga.musicBackend ? ga.musicBackend() === BACKEND : false;
  }
  function removeBackend() { setBackend(null); syncSession(); }

  function available() { return !isNativeDesktop() && !!clientId(); }
  function configured() {
    if (isNativeDesktop()) return null;
    const c = clientId();
    return c ? { clientId: c } : null;
  }

  /* ---------------- diagnostics ----------------
     "Spotify rejected the session" is the SDK refusing a token that auth already
     issued, and from inside the game the two causes look identical: an account
     that is not Premium, and an app not enabled for the Web Playback SDK. Both
     are answerable — the Web API says which — so ask it rather than guess.
     debug() is the console snapshot; check() is the one the panel button runs. */
  function debug() {
    const t = readToken() || {};
    const cid = clientId();
    return {
      state, message,
      // masked: a console snapshot gets pasted into bug reports
      clientId: cid ? cid.slice(0, 6) + "…" + cid.slice(-4) : null,
      redirectUri: redirectUri(),
      onLocalhost: onLocalhost(),
      secureContext: cryptoOk(),
      hasToken: !!t.access_token,
      hasRefresh: !!t.refresh_token,
      expiresInSec: t.expires_at ? Math.round((t.expires_at - Date.now()) / 1000) : null,
      grantedScopes: t.scope || null,
      streamingGranted: !!(t.scope && t.scope.indexOf("streaming") >= 0),
      sdkLoaded: !!(window.Spotify && window.Spotify.Player),
      playerReady: ready,
      deviceId, track,
    };
  }

  // `opts.after`: the SDK event that asked for this check. After an
  // authentication_error a clean account must NOT read "Account OK" — that
  // overwrote the one message saying the player refused the session.
  function check(opts) {
    const after = opts && opts.after;
    const gen = sessionGen;
    const d = debug();
    if (!available()) { setStatus("off", copyOff()); return Promise.resolve({ ok: false, reason: "no-client-id" }); }
    return validToken().then((t) => {
      if (gen !== sessionGen) return { ok: false, reason: "stale", debug: d };
      if (!t) {
        const retained = !!readToken();
        const msg = retained
          ? "Could not renew the Spotify session. Check your connection and try again."
          : "No Spotify session on this device. Press CONNECT to sign in.";
        if (retained) keepOrConfigure(msg); else setStatus("configured", msg);
        return { ok: false, reason: retained ? "refresh-failed" : "no-token", debug: d };
      }
      // The same FETCH_TIMEOUT_MS cap api() applies: a hung /me otherwise left
      // the panel on its last status ("…checking why…" on the auth-error path)
      // and never settled this promise.
      const ac = typeof AbortController !== "undefined" ? new AbortController() : null;
      const o = { headers: { Authorization: "Bearer " + t } };
      if (ac) o.signal = ac.signal;
      const timer = ac ? setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS) : null;
      const done = () => { if (timer) clearTimeout(timer); };
      return fetch(API + "/me", o)
        .then((r) => { done(); return readJson(r, ac).then((j) => ({ code: r.status, j: j || {} })); })
        .then(({ code, j }) => {
          if (gen !== sessionGen) return { ok: false, reason: "stale", debug: d };
          if (!j || !Object.keys(j).length) {
            setStatus("error", "Could not read Spotify's account response — offline, or blocked.");
            return { ok: false, httpStatus: code, reason: "network", debug: debug() };
          }
          // A MISSING `product` IS UNKNOWN, NOT "free": Development Mode apps no
          // longer receive it (see premiumSeen). Fall back to what playback showed.
          const plan = j.product != null ? (j.product === "premium" ? "yes" : "no") : premiumSeen;
          const out = { ok: false, httpStatus: code, product: j.product || null, premium: plan,
            account: j.display_name || j.id || null, debug: debug() };
          if (code === 401) {
            setStatus("configured", "Spotify rejected the token itself (401). Press CONNECT to sign in again.");
            out.reason = "token-rejected";
          } else if (code === 403) {
            setStatus("error", "Spotify returned 403 — your account is probably not on this app's " +
              "user allowlist. Add it in the dashboard under User Management.");
            out.reason = "not-allowlisted";
          } else if (code !== 200) {
            setStatus("error", "Spotify's API answered " + code + ". Try again in a moment.");
            out.reason = "api-" + code;
          } else if (plan === "no") {
            setStatus("error", "Signed in as " + (out.account || "?") + ", but this account is " +
              (j.product ? "\"" + j.product + "\"" : "not Premium (Spotify refused playback: Premium required)") +
              " — the web player needs full Premium. Free, Mini and Lite cannot play here.");
            out.reason = "not-premium";
          } else if (!out.debug.streamingGranted) {
            setStatus("error", (plan === "yes" ? "Premium account confirmed" : "Signed in") +
              ", but this token has no playback " +
              "permission. Tick \"Web Playback SDK\" in your app's settings, remove the app at " +
              "spotify.com/account/apps, then press CONNECT again.");
            out.reason = "no-streaming-scope";
          } else if (after === "authentication_error") {
            setStatus("error", "Spotify's player rejected the session, though the account and its " +
              "playback permission check out. Usually the app is not enabled for the Web Playback SDK, " +
              "or its owner has no active Premium (Spotify requires it for apps in Development Mode). " +
              "Fix that in the dashboard, then press CONNECT.");
            out.reason = "auth-error";
          } else {
            out.ok = true;
            out.reason = "ok";
            setStatus(state === "connected" ? "connected" : "configured",
              "Account OK: " + (plan === "yes" ? "Premium, playback permission granted"
                : "playback permission granted (Spotify no longer tells apps the plan; Premium is confirmed when a track starts)") +
              (state === "connected" ? " — connected." : ". Press CONNECT."));
          }
          return out;
        })
        .catch((e) => {
          done();
          if (gen !== sessionGen) return { ok: false, reason: "stale", debug: d };
          Log.warn("audio", "Spotify account check failed:", e && (e.name + ": " + e.message));
          setStatus("error", "Could not reach Spotify's API — offline, or blocked.");
          return { ok: false, reason: "network", debug: d };
        });
    });
  }

  function setClientId(s) {
    const v = (s || "").trim();
    // Clearing the ID must also drop the session: a token minted by an app we
    // no longer know the ID of can never be refreshed.
    if (!v) { lsDel(K_ID); disconnect(); return null; }
    // CHANGING the ID must drop it too. A token belongs to the app that minted
    // it — hand app A's token to app B's player and Spotify rejects the session,
    // and the refresh that would normally recover fails as invalid_client. The
    // stored token outlives its app by an hour, so without this a corrected
    // Client ID (a typo, or the secret pasted by mistake) stays broken until
    // DISCONNECT is pressed, with nothing on screen saying why.
    if (v !== clientId()) endSession();
    lsSet(K_ID, v);
    setStatus("configured", "Client ID saved. Press CONNECT to sign in to Spotify.");
    return v;
  }

  function connect() {
    if (!available()) { setStatus("off", copyOff()); return Promise.resolve(); }
    if (state === "connected") return Promise.resolve();
    const gen = sessionGen;
    if (mode() === "remote") {
      return validToken().then((t) => gen !== sessionGen ? undefined : t ? connectRemote()
        : (readToken() ? setStatus("configured",
          "Could not renew the Spotify session. Check your connection and try again.") : beginAuth()));
    }
    return validToken().then((t) => gen !== sessionGen ? undefined : t ? bootPlayer()
      : (readToken() ? setStatus("configured",
        "Could not renew the Spotify session. Check your connection and try again.") : beginAuth()));
  }

  // Sign-out must clear credentials synchronously. Send the outgoing pause
  // first with a snapshot, without api()'s deferred token lookup/401 refresh:
  // its completion must never act on a replacement session.
  function endSession() {
    arrangeAfterLogin = false;
    const t = readToken();
    if (mode() === "remote" && sourceActive() && BACKEND.active() && t) {
      const ac = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = ac ? setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS) : null;
      const done = () => { if (timer !== null) clearTimeout(timer); };
      try {
        const opts = { method: "PUT", headers: { Authorization: "Bearer " + t.access_token } };
        if (ac) opts.signal = ac.signal;
        Promise.resolve(fetch(API + "/me/player/pause" + remoteQuery(), opts)).then(done, done);
      } catch (e) { done(); /* sign-out still releases the local session */ }
    }
    clearToken();
    teardown();
  }

  function disconnect() {
    endSession();
    premiumSeen = null;               // the next sign-in may be another account
    setStatus(available() ? "configured" : "off",
      available() ? "Signed out of Spotify on this device." : copyOff());
  }

  function copyOff() {
    if (isNativeDesktop()) {
      return "off — Spotify login needs a browser redirect URI; use the web build.";
    }
    return "off — paste a Client ID above to enable it.";
  }

  function el(id) { return document.getElementById(id); }
  function txt(id, s) { const e = el(id); if (e) e.textContent = s; }
  function dis(id, b) { const e = el(id); if (e) e.disabled = !!b; }

  function fillSelect(id, opts, value, disabled) {
    const sel = el(id);
    if (!sel) return;
    const want = JSON.stringify(opts);
    if (sel.dataset.built !== want) {
      sel.dataset.built = want;
      sel.textContent = "";
      for (const o of opts) {
        const e = document.createElement("option");
        e.value = o[1]; e.textContent = o[0]; sel.appendChild(e);
      }
    }
    if (sel.value !== value) sel.value = value;
    sel.disabled = !!disabled;
  }
  function playlistOpts() {
    const o = [[lists.length ? "— pick a playlist —" : "— connect to load playlists —", ""], ["♥ Liked Songs", "liked"]];
    for (const p of lists) o.push([p.name, p.uri]);
    return o;
  }
  function deviceOpts() {
    if (!devices.length) return [["— no devices found —", ""]];
    return devices.map((d) => [d.name + (d.type ? " (" + d.type + ")" : "") +
      (d.is_active ? " • active" : "") + (d.is_restricted ? " • restricted" : ""), d.id]);
  }

  function fmt(ms) {
    if (!ms || ms < 0) return "0:00";
    const t = Math.floor(ms / 1000);
    return Math.floor(t / 60) + ":" + String(t % 60).padStart(2, "0");
  }

  function transportLabel() {
    if (!devName) return "";
    return paused ? "Paused on " + devName : "Playing on " + devName;
  }

  function renderPlayer() {
    if (!el("spotifypanel")) return;
    const live = BACKEND.active();
    const img = el("sp-art");
    if (img) {
      const current = img.dataset.apexArt || "";
      if (current !== (art || "")) {
        const next = art || "";
        img.dataset.apexArt = next;
        img.dataset.apexArtFailed = "";
        img.onerror = next ? () => {
          // Album art URLs are short-lived CDN links. Remove the failed source
          // so the element's neutral background remains visible instead of
          // showing a broken-image glyph. The token prevents a late failure
          // from changing newer artwork.
          if (img.dataset.apexArt === next) {
            img.dataset.apexArtFailed = next;
            img.removeAttribute("src");
            img.hidden = false;
          }
        } : null;
        if (next) {
          img.setAttribute("src", next);
          img.hidden = false;
        } else {
          img.removeAttribute("src");
          img.hidden = true;
        }
      } else {
        // A failed current image is intentionally represented by the visible
        // neutral swatch, while no artwork at all keeps the decorative element
        // out of the layout.
        img.hidden = !art;
      }
    }
    txt("sp-title", title || (live ? "Nothing playing" : "Not connected"));
    txt("sp-artist", artist || "");
    txt("sp-on", transportLabel());
    const fill = el("sp-bar-fill");
    if (fill) fill.style.width = (durationMs ? Math.max(0, Math.min(100, (progressMs / durationMs) * 100)) : 0) + "%";
    const tog = el("sp-toggle");
    if (tog) {
      tog.textContent = paused ? "▶" : "❚❚";
      tog.setAttribute("aria-label", paused ? "Play" : "Pause");
    }
    // SHUFFLE / REPEAT are setting rows (js/ui/setting-row.js). They were a
    // ringed SHUFFLE toggle beside a `REPEAT: OFF` word button.
    if (typeof SettingRow !== "undefined") {
      SettingRow.paint(el("sp-shuffle"), shuffleOn ? "on" : "off");
      SettingRow.paint(el("sp-repeat"), repeatMode);
      SettingRow.disable(el("sp-shuffle"), !live);
      SettingRow.disable(el("sp-repeat"), !live);
    }
    const vol = el("sp-vol");
    if (vol && devVol !== null && document.activeElement !== vol) vol.value = String(devVol);
    txt("sp-vol-v", devVol === null ? "—" : String(devVol));
    if (vol) vol.disabled = !live || !devSupportsVol;
    txt("sp-vol-note", !live ? ""
      : devSupportsVol ? "Sets the volume on " + (devName || "the device") + " itself."
      : "This device does not accept remote volume — use its own volume buttons. " +
        "(Spotify reports supports_volume: false, usually a phone.)");
    ["sp-prev", "sp-toggle", "sp-fwd"].forEach((i) => dis(i, !live));
    fillSelect("sp-playlist2", playlistOpts(), contextUri(), !live);
    // The device row only means anything in REMOTE mode (IN BROWSER plays in
    // this tab), so it is disabled, never hidden, elsewhere.
    const remote = mode() === "remote";
    fillSelect("sp-device2", deviceOpts(), deviceId2(), !live || !remote);
    dis("sp-refresh2", !live || !remote);
    txt("sp-status2", message || (live ? "" : "Not connected — open MUSIC & SOUND to set Spotify up."));

    const box = el("sp-results");
    if (box) {
      box.textContent = "";
      for (const r of results) {
        const row = document.createElement("div");
        row.className = "music-row";
        const n = document.createElement("span");
        n.className = "music-name";
        n.textContent = r.name + (r.by ? "  ·  " + r.by : "");
        const b = document.createElement("button");
        b.type = "button"; b.className = "music-play"; b.textContent = "▶";
        b.setAttribute("aria-label", "Play " + r.name);
        b.onclick = () => playUri(r.uri);
        row.append(n, b);
        box.appendChild(row);
      }
      // A SEARCH THAT MATCHED NOTHING IS NOT A BROKEN PANEL. An empty results
      // box under a filled-in search field reads as "still loading" or "it
      // broke". .dh-empty is the house empty state (css/data.css), so this
      // costs no new class.
      if (!box.childElementCount) {
        const none = document.createElement("div");
        none.className = "dh-empty";
        none.textContent = "No tracks matched that search.";
        box.appendChild(none);
      }
    }
    // The pause-menu entry is only useful once there is something to control.
    const pm = el("as-sp-open");
    if (pm) pm.disabled = !available() || state !== "connected";
  }

  function pauseMenuNowText() {
    if (state !== "connected") return "—";
    if (!track) return "Nothing playing yet.";
    return paused ? "Paused — " + track : track;
  }

  function render() {
    renderPlayer();
    const wrap = el("as-sp-wrap");
    if (!wrap) return;
    // The state goes on a DATA ATTRIBUTE, not a class, so CSS can style the
    // setup-vs-connected halves without this touching the author's classList.
    // Controls themselves are only ever DISABLED, never hidden — hiding them
    // reflows the settings grid and the next tap lands on the wrong button.
    wrap.dataset.spState = state;

    const idEl = el("as-sp-id");
    // Never clobber what the user is typing.
    if (idEl && document.activeElement !== idEl && idEl.value !== clientId()) {
      idEl.value = clientId();
    }
    txt("as-sp-uri", redirectUri());
    let msg = message || (available() ? "Ready to connect." : copyOff());
    if (onLocalhost()) {
      msg += " NOTE: Spotify rejects \"localhost\" as a redirect URI — serve the " +
        "game from http://127.0.0.1:<port>/ instead and re-copy the URI above.";
    }
    txt("as-sp-status", msg);
    txt("as-sp-now", pauseMenuNowText());

    // MODE. The playlist and device pickers live in the player sheet only.
    const remote = mode() === "remote";
    const b1 = el("as-sp-mode-remote"), b2 = el("as-sp-mode-browser");
    if (b1) b1.classList.toggle("active", remote);
    if (b2) b2.classList.toggle("active", !remote);
    const live = state === "connected" && (remote ? !!readToken() : ready);
    dis("as-sp-play", !live);
    dis("as-sp-pause", !live);
    dis("as-sp-next", !live);
    dis("as-sp-check", !available() || !readToken());
    dis("as-sp-connect", !available() || state === "connecting" || state === "connected");
    dis("as-sp-disconnect", !available() || (state !== "connected" && !readToken()));
  }

  function on(id, ev, fn) { const e = el(id); if (e) e.addEventListener(ev, fn); }

  function bind() {
    const idEl = el("as-sp-id");
    on("as-sp-save", "click", () => setClientId(idEl ? idEl.value : ""));
    on("as-sp-id", "keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); setClientId(idEl.value); }
    });
    on("as-sp-connect", "click", () => { connect(); });
    on("as-sp-check", "click", () => { check(); });
    on("as-sp-mode-remote", "click", () => setMode("remote"));
    on("as-sp-mode-browser", "click", () => setMode("browser"));

    on("sp-prev", "click", prev);
    on("sp-toggle", "click", () => { activate(); toggle(); });
    on("sp-fwd", "click", () => BACKEND.skip());
    if (typeof SettingRow !== "undefined") {
      SettingRow.wire("sp-shuffle", { values: [["off", "OFF"], ["on", "ON"]],
        read: () => (shuffleOn ? "on" : "off"), write: (v) => setShuffle(v === "on") });
      SettingRow.wire("sp-repeat", { values: [["off", "OFF"], ["context", "ALL"], ["track", "ONE"]],
        read: () => repeatMode, write: setRepeat });
    }
    on("sp-vol", "input", (e) => { txt("sp-vol-v", e.target.value); });
    on("sp-vol", "change", (e) => setDeviceVolume(+e.target.value || 0));
    on("sp-playlist2", "change", (e) => { activate(); setContext(e.target.value); if (e.target.value) playChosen(); });
    on("sp-device2", "change", (e) => setDevice(e.target.value));
    on("sp-refresh2", "click", () => loadDevices());
    on("sp-close", "click", () => {
      const p = el("spotifypanel"); if (p) p.hidden = true;
      const settings = el("pmsettings"); if (settings) settings.hidden = false;
      if (typeof SettingsNav !== "undefined" && SettingsNav.show) SettingsNav.show("audio", false);
    });
    on("sp-search", "input", (e) => {
      const q = e.target.value;
      const revision = ++searchRevision;
      if (searchT !== null) { clearTimeout(searchT); searchT = null; }
      if (!q.trim()) { results = []; render(); return; }
      // Debounced: one request per pause in typing, not per keystroke.
      const gen = sessionGen;
      searchT = setTimeout(() => {
        searchT = null;
        if (gen === sessionGen && revision === searchRevision) searchPlaylists(q, revision);
      }, 350);
    });
    on("as-sp-play", "click", () => {
      activate();                       // must happen inside the click itself
      if (!BACKEND.active()) return;
      if (track) BACKEND.start(); else playChosen();
    });
    on("as-sp-pause", "click", () => BACKEND.stop());
    on("as-sp-next", "click", () => BACKEND.skip());
    on("as-sp-disconnect", "click", () => { disconnect(); });
  }

  let initialized = false;
  function init() {
    if (initialized) return;
    initialized = true;
    if (typeof SettingsNav !== "undefined") SettingsNav.onLeave?.(page => {
      if (page === "audio") arrangeAfterLogin = false;
    });
    Log.info("audio", "SpotifyMusic.init");
    // Adopt the stored config FIRST, so the redirect handler and the first
    // render agree about whether the feature exists at all. Note we never
    // auto-connect here even with a live token: booting the SDK is exactly the
    // "runs for someone who did not ask for it" case this feature must avoid.
    state = available() ? "configured" : "off";
    message = available() ? "Press CONNECT to sign in to Spotify." : copyOff();
    bind();
    render();
    try { handleRedirect(); } catch (e) { /* silent — MP3 music continues */ }
  }

  // Lazy scripts can arrive after DOMContentLoaded but before window.load.
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }

  // activate / setShuffle / backend / contextUri / setContext stay module-local:
  // wire handlers and the music BACKEND call them by name; no outside
  // SpotifyMusic.* site exists for those.
  return {
    available, configured, setClientId,
    connect, disconnect, status, onChange, debug, check,
    devices() {
      return api("/me/player/devices")
        .then((r) => (r && r.ok ? readJson(r).then((j) => { if (j === null) Log.warn("audio", "Spotify devices response unreadable"); return j; }) : { httpStatus: r && r.status }));
    },
    lastPlayError() { return lastPlayError; },
    play() { return playChosen(); },
    mode, setMode, setDevice, deviceList() { return devices.slice(); },
    openPanel() {
      if (arrangeAfterLogin && state === "connected") {
        arrangeAfterLogin = false;
        document.dispatchEvent(new CustomEvent("apex:spotify-arrange-return"));
      }
      const settings = el("pmsettings");
      if (settings) settings.hidden = true;
      const p = el("spotifypanel");
      if (p) p.hidden = false;
      Log.info("audio", "SpotifyMusic.openPanel");
      render();
      if (BACKEND.active()) { pollNowPlaying(); loadDevices(); }
    },
    setDeviceVolume, searchPlaylists,
    useAsMusic, connected, sourceActive, inUse: sourceActive,
    redirectUri, handleRedirect,
  };
})();
