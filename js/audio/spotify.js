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
 * AUTH (PKCE, the token store, the token endpoint) lives in
 * js/audio/spotify-auth.js (SpotifyAuth); this file keeps the session.
 *
 * FAILURE POSTURE. Offline, blocked script, expired or revoked token, free
 * account, unsupported browser — each ends as a readable line in #as-sp-status
 * with the built-in MP3 music still playing. Nothing here may throw into boot.
 */
window.SpotifyMusic = (function () {
  const { startRequestDeadline, readBody, readJson, bindResponse,
    S_VERIFY, S_STATE, S_ARRANGE, ss, ssSet, ssDel,
    readToken, writeToken, clearToken,
    randomB64, challengeFor, cryptoOk, authorizeUrl, postToken } = SpotifyAuth;
  const K_ID = "apex26.spotify.clientId";
  let arrangeAfterLogin = false;
  let openedFromPause = false, restorePause = null;
  const K_CTX = "apex26.spotify.context";       // chosen playlist uri, or "liked"
  const K_MODE = "apex26.spotify.mode";         // "remote" (Connect) | "browser" (SDK)
  const K_DEV = "apex26.spotify.device";        // remote mode: which device to play on
  const SDK_URL = "https://sdk.scdn.co/spotify-player.js";
  const API = "https://api.spotify.com/v1";

  let state = "off";          // off | configured | connecting | connected | error
  let message = "";
  let deviceId = null;
  let track = null;           // "Track — Artist"
  let paused = true;
  let userPaused = false; // Race resume must respect the Spotify pause button.
  // A play WE sent has landed on the remote device since the last release.
  // Until it has, the music there is the user's own: a refused play must not
  // pause it on the way back to the built-in soundtrack (#10166 F-M1).
  let playedForUs = false;
  // Set only around releaseToBuiltIn's synchronous swap: soundtrack.setMusicBackend
  // calls the outgoing backend's stop() inline, which reads it.
  let releasing = false;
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
  let scrub = null;
  // Tab-local convenience only. Never persist another account's listening history.
  let recent = [];
  let art = null, progressMs = 0, durationMs = 0;
  let progressAt = 0, clockTimer = null;
  let shuffleOn = false, repeatMode = "off";
  let disallows = {};
  function repeatBlocked(next) {
    if (next === repeatMode) return false;
    return !!((next === "context" || repeatMode === "context") && disallows.toggling_repeat_context ||
      (next === "track" || repeatMode === "track") && disallows.toggling_repeat_track);
  }
  let devVol = null, devSupportsVol = null, devName = "";
  let results = [];            // playable song and playlist hits
  let searchFilter = "all";
  let selectedPlaylist = null;
  let currentSongUri = "";
  let selection = null; // last explicit Play request, independent of search results and polling
  let searchHoldUntil = 0;
  const searchFilters = new Map();
  let renderedResults = null; // preserve focus across now-playing polls
  let searchMessage = "";
  let searched = false;        // a non-empty search has answered: only then is an empty box "no match"
  let title = "", artist = "";
  const subs = [];
  // A refresh token may rotate on use. Every caller that discovers the same
  // expired access token must share one request, or a slower invalid_grant for
  // the old token can erase the fresh token written by the winning request.
  let refreshInFlight = null;
  let refreshTokenInFlight = null;
  let bootPlayerInFlight = null;
  // Teardown invalidates callbacks from the former connection, including
  // requests that already passed through fetch before sign-out.
  let sessionGen = 0;
  let sourceRevision = 0; // a later source choice wins over pending discovery or play
  let searchT = null;
  let searchRevision = 0;
  let libraryPage = null, searchPage = null;
  let trackPage = null;
  let queueRevision = 0;
  const queueAdds = new Set();
  const PAGE_SIZE = 20;
  const commandTimers = new Set();

  /* ---------------- storage (GameStore's raw lane) ----------------
     Deliberately the RAW lane, not store.get/set: the JSON cache would hold a
     stale ID after a manual localStorage edit, and raw() reads the disk on
     every call. Keys keep the apex26. prefix and stay bare strings on disk.
     Safari private mode throws on read AND write; the lane swallows both and
     records the write failure in store.broken. Only ever called from
     DOMContentLoaded and handlers, so GameStore is loaded by then. The token
     and the sessionStorage one-shot keys are SpotifyAuth's. */
  function ls(k) { return GameStore.store.raw(k); }
  function lsSet(k, v) { GameStore.store.rawSet(k, v); }
  function lsDel(k) { GameStore.store.rawDel(k); }

  function clientId() { return (ls(K_ID) || "").trim(); }
  // TWO WAYS TO PLAY, and remote is the default because it works everywhere.
  //   "browser" — this tab becomes a Spotify device via the Web Playback SDK.
  //               Needs EME/DRM, needs a user gesture to unmute its own <audio>,
  //               and on iOS may need a tap after transfer.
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
  function setDevice(id) { if (id !== deviceId2()) disallows = {}; if (id) lsSet(K_DEV, id); else lsDel(K_DEV); render(); return id || ""; }
  function contextUri() { return ls(K_CTX) || ""; }
  function setContext(v) { if (v) lsSet(K_CTX, v); else lsDel(K_CTX); render(); return v || ""; }
  let lists = [];                                // [{name, uri}] for the picker
  let waitingForRemote = false;
  let discoveryInFlight = null;
  let movingTo = "";
  let pendingPlay = null;
  let pendingPause = null, transportSettleUntil = 0, resumeQueue = false;
  let devices = [];                              // remote mode: the account's devices

  function status() { return { state, message, deviceId, track, paused, deviceName: devName, restrictions: { ...disallows } }; }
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
    if (!t.refresh_token) {
      clearToken();
      if (connected()) {
        teardown();
        setStatus("configured", "Spotify session expired. Press CONNECT to sign in again.");
      }
      return Promise.resolve(null);
    }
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

  function beginAuth() {
    const cid = clientId(), gen = sessionGen;
    if (!cid) { setStatus("off", copyOff()); return Promise.resolve(); }
    if (!cryptoOk()) {
      setStatus("error", "This page is not a secure context, so the sign-in " +
        "cannot be signed. Serve it over https, or from http://127.0.0.1:<port>/ .");
      return Promise.resolve();
    }
    const verifier = randomB64(64), st = randomB64(16);
    ssSet(S_VERIFY, verifier);
    ssSet(S_STATE, st);
    if (ss(S_STATE) !== st || ss(S_VERIFY) !== verifier) {
      ssDel(S_VERIFY); ssDel(S_STATE); ssDel(S_ARRANGE);
      setStatus("error", "Spotify sign-in needs session storage. Allow site storage and press CONNECT again.");
      return Promise.resolve();
    }
    const intent = { arrange: false };
    document.dispatchEvent(new CustomEvent("apex:spotify-authorizing", { detail: intent }));
    if (intent.arrange) ssSet(S_ARRANGE, st);
    else ssDel(S_ARRANGE);
    setStatus("connecting", "Redirecting to Spotify to sign in…");
    return challengeFor(verifier).then((challenge) => {
      if (gen !== sessionGen || cid !== clientId() || ss(S_STATE) !== st) return;
      location.assign(authorizeUrl(cid, redirectUri(), challenge, st));
    }).catch((e) => {
      if (gen !== sessionGen || cid !== clientId() || ss(S_STATE) !== st) return;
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
        settled = true; cleanup(); dropScript(); rej(new Error("blocked"));
      };
      // A failed load removes its dead <script>: each bootPlayer retry appends
      // a fresh one, so a kept tag would pile up one per attempt (#10646 R2).
      const dropScript = function () { try { if (s.parentNode) s.parentNode.removeChild(s); } catch (e) { /* already detached */ } };
      timer = setTimeout(() => {
        if (settled) return;
        settled = true; cleanup(); dropScript(); rej(new Error("timeout"));
      }, 20000);
      document.head.appendChild(s);
    }).catch((err) => {
      sdkPromise = null;
      throw err;
    });
    return sdkPromise;
  }

  /** @type {(() => void) | null} */
  let finishReadyWait = null;
  let browserBlocked = false;
  const tapToPlay = "Your browser blocked autoplay. Tap PLAY here to start Spotify.";

  function bootPlayer() {
    const scope = readToken()?.scope;
    if (scope && !scope.split(" ").includes("streaming")) {
      setStatus("error", "Browser playback needs the Web Playback SDK permission. Choose REMOTE or disconnect and sign in again.");
      return Promise.resolve();
    }
    if (bootPlayerInFlight) return bootPlayerInFlight;
    if (player) {
      if (ready && connected()) installBackend();
      return Promise.resolve();
    }
    const gen = sessionGen;
    const revision = sourceRevision;
    explained = false;
    setStatus("connecting", "Loading the Spotify player…");
    // `boot` is this call's own handle: its finally clears the slot only while
    // the slot still holds it, so a superseded boot (teardown, then a new
    // boot) can never wipe its replacement's handle (#12600 S1).
    let boot;
    boot = bootPlayerInFlight = loadSdk().then(() => {
      if (gen !== sessionGen || mode() !== "browser") return;
      const gaVol = typeof GameAudioSignal !== "undefined" && GameAudioSignal.audio ? GameAudioSignal.audio() : null;
      if (gaVol && gaVol.volumes) {
        try { vol = gaVol.volumes().music; } catch (e) { /* keep the default volume if GameAudio is not ready yet */ }
      }
      player = new window.Spotify.Player({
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
      player.addListener("ready", ({ device_id } = {}) => {
        if (gen !== sessionGen || !device_id || ready) return;
        finishReadyWait?.();
        deviceId = device_id;
        ready = true;
        explained = false;
        if (revision !== sourceRevision) {
          setStatus("connected", "Spotify is ready. Select Spotify to play here.");
          return;
        }
        setStatus("connecting", "Connecting playback to this browser…");
        transfer(device_id).catch(() => null).then(response => {
          if (gen !== sessionGen) return;
          if (revision !== sourceRevision) {
            setStatus("connected", "Spotify is ready. Select Spotify to play here.");
            return;
          }
          if (!response?.ok) {
            teardown();
            setStatus("error", "Spotify could not transfer playback to this browser. Press CONNECT to retry or choose REMOTE.");
            return;
          }
          setStatus("connected", browserBlocked ? tapToPlay : "Connected. Apex 26 is now a Spotify device.");
          if (gen === sessionGen && revision === sourceRevision) installBackend();
        });
        loadPlaylists();
      });
      player.addListener("not_ready", () => {
        if (gen !== sessionGen) return;
        teardown();
        setStatus("error", "This browser went offline as a Spotify device. Press CONNECT to retry or choose REMOTE.");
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
          "media support). Try REMOTE to control the Spotify app.");
      });
      player.addListener("autoplay_failed", () => {
        if (gen === sessionGen && ready) {
          paused = true;
          browserBlocked = true;
          setStatus(state, tapToPlay);
        }
      });
      player.addListener("playback_error", () => {
        if (gen === sessionGen) setStatus("connected", "Spotify could not play that track. Try SKIP TRACK.");
      });
      player.addListener("player_state_changed", (s) => {
        if (gen !== sessionGen) return;
        const t = s && s.track_window && s.track_window.current_track;
        disallows = { ...s?.disallows };
        updateTrack(t, s?.position, s?.duration, !s || s.paused);
        if (t && !paused) {
          browserBlocked = false;
          if (message === tapToPlay) message = "Playing.";
        }
        devName = "this browser";
        emit();
      });
      // connect() can hang or resolve true without ever publishing a device.
      // Keep the deadline until ready, even after the connect promise settles.
      const readyWait = new Promise(resolve => {
        const timer = setTimeout(() => {
          if (gen !== sessionGen || ready) return;
          teardown();
          setStatus("error", "Spotify did not make this browser ready. Press CONNECT to retry or choose REMOTE.");
        }, 20000);
        finishReadyWait = () => {
          clearTimeout(timer);
          finishReadyWait = null;
          resolve(true);
        };
      });
      return Promise.race([player.connect(), readyWait]);
    }).then((ok) => {
      if (gen !== sessionGen || ready) return;
      if (ok === false) {
        teardown();
        setStatus("error", "The Spotify player refused to connect. Press CONNECT to retry.");
      }
    }).catch((e) => {
      if (gen !== sessionGen) return;
      sdkPromise = null;                 // allow a retry after a transient failure
      teardown();
      setStatus("error", e && e.message === "blocked"
        ? "Could not load the Spotify player script — offline, or blocked by an extension."
        : "The Spotify player did not start (timed out). Check your connection and retry.");
    }).finally(() => { if (bootPlayerInFlight === boot) bootPlayerInFlight = null; });
    return boot;
  }

  function teardown() {
    sessionGen++;
    pendingPause = null; transportSettleUntil = 0; resumeQueue = false;
    userPaused = false;
    browserBlocked = false;
    finishReadyWait?.();
    paused = true;
    bootPlayerInFlight = null;
    playedForUs = false;
    stopPolling();
    pollBusy = false;
    pollHoldUntil = 0; // a 429 hold belongs to the old session (#10646 R3)
    if (volTimer !== null) { clearTimeout(volTimer); volTimer = null; }
    volPend.clear();
    volumeRefused.clear();
    disallows = {};
    if (searchT !== null) { clearTimeout(searchT); searchT = null; }
    for (const timer of commandTimers) clearTimeout(timer);
    commandTimers.clear();
    ready = false;
    deviceId = null;
    track = null;
    title = "";
    artist = "";
    art = null;
    progressMs = 0;
    durationMs = 0;
    devVol = null;
    devName = "";
    devSupportsVol = null;
    devices = [];
    waitingForRemote = false; discoveryInFlight = null; movingTo = ""; pendingPlay = null;
    results = [];
    searched = false;
    lists = [];
    recent = [];
    const recentBox = el("sp-recent");
    if (recentBox) recentBox.textContent = "";
    const filter = el("sp-filter");
    if (filter) filter.value = "";
    libraryPage = searchPage = null;
    currentSongUri = "";
    scrub = null;
    selection = null;
    clearQueue();
    searchFilter = "all"; selectedPlaylist = null; searchHoldUntil = 0;
    closeTracks();
    selectPlayerTab("library");
    pageScroll.clear();
    const search = el("sp-search");
    if (search) search.value = "";
    if (player) { try { Promise.resolve(player.disconnect()).catch(() => {}); } catch (e) { /* already disconnected, or never fully connected */ } }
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
  // A command can be superseded while a rotated token is being fetched.
  // Check before sending it, including the one retry after a 401.
  function playbackPut(path, data) {
    return apiWith(path, { method: "PUT", body: data }, null, null, sourceRevision);
  }
  function apiWith(path, opts, refused, requestController, revision) {
    const gen = sessionGen;
    return validToken(refused).then((t) => {
      if (!t || gen !== sessionGen || (revision !== undefined && revision !== sourceRevision)) return null;
      const o = Object.assign({}, opts || {});
      o.headers = Object.assign(
        { Authorization: "Bearer " + t, "Content-Type": "application/json" },
        o.headers || {});
      // A hung /me/player request otherwise wedges the
      // poll's in-flight guard until the tab dies. Offline stays a quiet null.
      const { ac, timer } = startRequestDeadline(o, requestController);
      // Logged once per failing streak: the player poll repeats this every few seconds offline.
      return fetch(API + path, o).then((r) => { apiFailing = false; if (r && ac) bindResponse(r, ac); return r; }, (e) => {
        if (!apiFailing) { apiFailing = true; Log.warn("audio", "Spotify API " + path.split("?")[0] + " failed:", e && (e.name + ": " + e.message)); }
        return null;
      }).then((r) => {
        if (timer) clearTimeout(timer);
        if (r && r.status === 401 && !refused && gen === sessionGen) return apiWith(path, opts, t, requestController, revision);
        return r;
      });
    });
  }

  // Make this browser the active device. play:false so merely connecting never
  // blasts audio at someone who only opened the settings panel.
  function transfer(id) {
    return playbackPut("/me/player", JSON.stringify({ device_ids: [id], play: false }));
  }

  function playlistHit(p) {
    if (typeof p?.name !== "string" || !p.name || typeof p.uri !== "string" ||
        !/^spotify:playlist:[a-zA-Z0-9]+$/.test(p.uri)) return null;
    return { kind: "playlist", name: p.name, uri: p.uri, by: p.owner?.display_name || "" };
  }

  function appendUnique(previous, hits) {
    const seen = new Set(previous.map(hit => hit.uri));
    const merged = previous.slice();
    for (const hit of hits) {
      if (!hit || seen.has(hit.uri)) continue;
      seen.add(hit.uri);
      merged.push(hit);
    }
    return merged;
  }

  // Spotify supplies absolute next URLs. Only use them as a continuation
  // signal and construct the next request locally with the original query.
  function hasMore(page, offset) {
    return Array.isArray(page?.items) && (page.next !== undefined ? !!page.next :
      Number.isInteger(page.total) && page.total > offset);
  }

  function renderMore(id, page, label) {
    const button = el(id + "-more");
    if (!button) return;
    button.hidden = !page?.more;
    button.disabled = !!page?.pending;
    txt(id + "-more", page?.pending ? "LOADING…" : page?.error ? "RETRY" : label);
    txt(id + "-status", page === searchPage && !results.length ? "" : page?.error || "");
  }

  async function fetchPage(page, path) {
    page.pending = true;
    page.error = "";
    render();
    const held = Math.max(searchHoldUntil, pollHoldUntil);
    const limited = Date.now() < held;
    const response = limited ? null : await api(path + (page.offset ? "&offset=" + page.offset : ""));
    if (page !== libraryPage && page !== searchPage) return null;
    if (limited || response?.status === 429) {
      if (!limited) searchHoldUntil = extendHold(searchHoldUntil, response);
      const seconds = Math.max(1, Math.ceil(((limited ? held : searchHoldUntil) - Date.now()) / 1000));
      page.error = "Spotify is busy. Try again in " + seconds + " seconds.";
    }
    return response;
  }

  async function loadPlaylists(page) {
    if (!page) libraryPage = page = { offset: 0 };
    if (page.pending) return [];
    const response = await fetchPage(page, "/me/playlists?limit=50");
    const data = response?.ok ? await readJson(response) : null;
    if (page !== libraryPage) return [];
    page.pending = false;
    if (Array.isArray(data?.items)) {
      lists = appendUnique(page.offset ? lists : [], data.items.map(playlistHit));
      page.offset += 50;
      page.more = hasMore(data, page.offset);
    } else if (response?.status === 403) {
      page.more = false;
      page.error = "Your Spotify session predates the playlist permission. Press DISCONNECT then CONNECT to grant it.";
      setStatus(state, page.error);
    } else {
      page.more = true;
      page.error ||= "Couldn’t load playlists. Try again.";
    }
    render();
    return lists;
  }

  // PUT /me/player/play, aimed at THIS device, with whatever the player chose.
  // Reports the refusals that otherwise look like "connected but silent".
  function playChosen(songRequest) {
    const gen = sessionGen, revision = sourceRevision;
    const q = mode() === "remote" ? remoteQuery()
      : (deviceId ? "?device_id=" + encodeURIComponent(deviceId) : "");
    // A song is a one-off request. Preserve the chosen playlist for next time.
    if (songRequest) return sendPlay(q, JSON.stringify(songRequest));
    const ctx = contextUri();
    let body;
    if (ctx === "liked") {
      if (reportHold()) return Promise.resolve();
      return api("/me/tracks?limit=50").then(async (r) => {
        const j = r?.ok ? await readJson(r) : null;
        if (gen !== sessionGen || revision !== sourceRevision) return;
        if (r?.status === 429) {
          const wait = retryAfterMs(r);
          pollHoldUntil = extendHold(pollHoldUntil, r);
          releaseToBuiltIn("Spotify is busy. Try again in " + Math.ceil(wait / 1000) + " seconds.");
          return;
        }
        if (r?.status === 403) { releaseToBuiltIn("Reconnect Spotify to grant access to Liked Songs."); return; }
        // Only a good reply can say the library is empty.
        if (!Array.isArray(j?.items)) {
          if (r?.ok) Log.warn("audio", "Spotify liked-songs response unreadable");
          releaseToBuiltIn("Couldn’t load Liked Songs. Try again.");
          return;
        }
        const uris = j.items.map((i) => i?.track?.uri).filter(Boolean);
        if (!uris.length) { releaseToBuiltIn("No liked songs found to play."); return; }
        return sendPlay(q, JSON.stringify({ uris: uris }));
      });
    }
    body = ctx ? JSON.stringify({ context_uri: ctx }) : "{}";
    return sendPlay(q, body);
  }

  function releaseToBuiltIn(msg) {
    releasing = !playedForUs;
    playedForUs = false;
    try { removeBackend(); } finally { releasing = false; }
    setStatus("connected", msg + (waitingForRemote ? "" :
      " The game's own music is playing instead — fix that and press PLAY to retry."));
  }

  function reportHold() {
    const seconds = Math.ceil((pollHoldUntil - Date.now()) / 1000);
    if (seconds <= 0) return false;
    setStatus("connected", "Spotify is busy. Try again in " + seconds + " seconds.");
    return true;
  }

  function sendPlay(q, body) {
    if (mode() !== "remote") { sourceRevision++; return requestPlay(q, body); }
    if (movingTo || (body === "{}" && disallows.resuming) || reportHold()) return Promise.resolve();
    if (waitingForRemote && devices.length && !selectedDevice()) {
      setStatus("connected", "Choose a device in OPEN PLAYER to play there.");
      return Promise.resolve();
    }
    waitingForRemote = false;
    transportSettleUntil = 0;
    if (pendingPlay && pendingPlay.revision === sourceRevision &&
        pendingPlay.q === q && pendingPlay.body === body) return pendingPlay.promise;
    // A user tap and the soundtrack's start() can arrive in the same frame.
    const revision = ++sourceRevision;
    // A fast second tap must not reach Connect before the in-flight Pause.
    // Recheck intent after waiting, including source switches and sign-out.
    const gen = sessionGen;
    const begin = () => {
      if (gen !== sessionGen || revision !== sourceRevision || movingTo || reportHold()) return;
      return requestPlay(q, body);
    };
    const promise = (pendingPause ? pendingPause.then(begin) : requestPlay(q, body)).finally(() => {
      if (pendingPlay?.promise === promise) pendingPlay = null;
    });
    pendingPlay = { revision, q, body, promise };
    return promise;
  }

  function playbackStarted() {
    if (browserBlocked) return;
    if (resumeQueue) transportSettleUntil = Date.now() + 2200;
    // A new context can start even while the previous item blocked Resume.
    disallows = {};
    resumeQueue = false;
    paused = false;
    lastPlayError = null;
    premiumSeen = "yes";
    playedForUs = true;
    installBackend();
    setStatus("connected", "Playing.");
    if (mode() === "remote") afterCommand();
    return true;
  }

  function requestPlay(q, body, retried = false) {
    const gen = sessionGen, revision = sourceRevision;
    return playbackPut("/me/player/play" + q, body).then((r) => {
      if (gen !== sessionGen || revision !== sourceRevision) return;
      if (!r) { releaseToBuiltIn("Could not reach Spotify."); return; }
      if (r.status === 429) {
        const wait = retryAfterMs(r);
        pollHoldUntil = extendHold(pollHoldUntil, r);
        releaseToBuiltIn("Spotify is busy. Try again in " + Math.ceil(wait / 1000) + " seconds.");
        return;
      }
      if (r.ok || r.status === 204) return playbackStarted();
      return readBody(r, "text").then((txt) => {
        if (gen !== sessionGen || revision !== sourceRevision) return;
        let reason = "";
        try { const j = JSON.parse(txt); reason = (j.error && (j.error.reason || j.error.message)) || ""; }
        catch (e) { reason = (txt || "").slice(0, 120); }
        lastPlayError = { status: r.status, reason: reason };
        if (r.status === 403 && /PREMIUM_REQUIRED/i.test(reason)) premiumSeen = "no";
        // A missing playlist is also a 404. Only a device failure should
        // transfer playback, and never to a different speaker on a late retry.
        const missingDevice = /NO_ACTIVE_DEVICE|DEVICE_NOT_FOUND|no active device|device not found/i.test(reason);
        if (r.status === 404 && !retried && mode() === "remote" &&
            (missingDevice || (!reason && body === "{}"))) {
          const requested = deviceId2();
          setStatus("connected", "Waking your Spotify device…");
          return loadDevices().then(ds => {
            if (gen !== sessionGen || revision !== sourceRevision) return;
            const id = requested || deviceId2();
            if (!ds?.some(device => device.id === id)) {
              waitingForRemote = true;
              releaseToBuiltIn(!ds ? message : ds.length ? "Choose a device in OPEN PLAYER." :
                "Open Spotify and return here to reconnect.");
              return;
            }
            const resume = body === "{}";
            return playbackPut("/me/player", JSON.stringify({ device_ids: [id], play: resume }))
              .then(t => {
                if (gen !== sessionGen || revision !== sourceRevision) return;
                if (t?.status === 429) pollHoldUntil = extendHold(pollHoldUntil, t);
                if (!t?.ok) { releaseToBuiltIn("Spotify could not wake that device."); return; }
                if (resume) return playbackStarted();
                return requestPlay("?device_id=" + encodeURIComponent(id), body, true);
              });
          });
        }
        const hint = r.status === 404
            ? " Choose a playlist in OPEN PLAYER or switch to IN BROWSER."
          : r.status === 403 ? (/PREMIUM_REQUIRED/i.test(reason) ? " Full Premium is required to play here."
            : " Check playback permissions or try another track or device.")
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

  function selectedDevice() {
    const id = deviceId2();
    return devices.find(d => d.id === id);
  }

  function loadDevices(initial = false) {
    if (reportHold()) return Promise.resolve(null);
    if (discoveryInFlight) return discoveryInFlight;
    const gen = sessionGen;
    const pending = api("/me/player/devices").then(r => {
      if (gen !== sessionGen) return null;
      if (r?.status === 429) pollHoldUntil = extendHold(pollHoldUntil, r);
      return r?.ok ? readJson(r) : null;
    }).then(j => {
      if (gen !== sessionGen) return [];
      if (!Array.isArray(j?.devices)) {
        if (!reportHold()) setStatus("connected", "Could not refresh Spotify devices. Check your connection and try REFRESH DEVICES.");
        return null;
      }
      devices = j.devices.filter(d => d && d.id && !d.is_restricted);
      // An offline phone may reappear. Never persist a random idle speaker
      // just because it was first in a refresh response.
      const target = selectedDevice() || ((initial || !deviceId2()) && devices.find(d => d.is_active));
      if (!target || target.id !== deviceId2()) disallows = {};
      if (!target) {
        setStatus("connected", devices.length
          ? "Choose a device in OPEN PLAYER to play there."
          : "No Spotify device available. Open Spotify and return here to retry.");
      } else {
        lsSet(K_DEV, target.id);
        if (waitingForRemote || /No Spotify device|Looking for your Spotify devices|Waking your Spotify device|Choose a device|Could not refresh/.test(message)) {
          setStatus("connected", (target.name || "Spotify") + " is ready.");
        }
        // A concurrent playlist-permission warning can replace the discovery
        // message. Preserve that warning without leaving the transport stuck.
        if (initial && state === "connecting") setStatus("connected", message);
        if (waitingForRemote && !document.hidden) {
          waitingForRemote = false;
          installBackend();
        }
      }
      render();
      return devices;
    }).finally(() => { if (discoveryInFlight === pending) discoveryInFlight = null; });
    discoveryInFlight = pending;
    return pending;
  }

  function movePlayback(id) {
    const target = devices.find(d => d.id === id);
    if (!target || movingTo || !connected() || mode() !== "remote" || reportHold()) { render(); return; }
    const gen = sessionGen, revision = ++sourceRevision;
    waitingForRemote = false;
    clearQueue();
    movingTo = id;
    setStatus("connected", "Switching to " + target.name + "…");
    return playbackPut("/me/player", JSON.stringify({ device_ids: [id], play: true })).then(r => {
      if (gen !== sessionGen) return;
      movingTo = "";
      if (revision !== sourceRevision) { render(); return; }
      if (r?.status === 429) { pollHoldUntil = extendHold(pollHoldUntil, r); reportHold(); return; }
      if (!r?.ok) {
        setStatus("connected", "Could not switch to " + target.name + ". Refresh devices and try again.");
        return;
      }
      for (const d of devices) d.is_active = d.id === id;
      lsSet(K_DEV, id);
      disallows = {};
      devName = target.name;
      userPaused = false;
      devVol = target.volume_percent ?? null;
      devSupportsVol = target.supports_volume ?? null;
      playedForUs = true;
      paused = false;
      installBackend();
      setStatus("connected", "Playback transferred to " + target.name + ".");
      afterCommand(gen);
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
  function extendHold(currentUntil, response) {
    return Math.max(currentUntil, Date.now() + retryAfterMs(response));
  }
  function updateTrack(item, progress, duration, isPaused, privateSession = false) {
    if (selection?.state === "confirmed" && item?.uri &&
        (selection.uri === item.uri || selection.uri === currentSongUri ||
         (selection.uri.startsWith("spotify:track:") && Date.now() - selection.sentAt > 10000))) selection = null;
    if (item?.uri !== currentSongUri) scrub = null;
    currentSongUri = item?.uri || "";
    if (!privateSession && !isPaused && currentSongUri && recent[0]?.uri !== currentSongUri) {
      const hit = songHit(item);
      if (hit) {
        recent = [hit, ...recent.filter(row => row.uri !== hit.uri)].slice(0, 6);
        const box = el("sp-recent");
        if (box) {
          box.textContent = "";
          for (const row of recent) box.appendChild(resultButton(row));
        }
      }
    }
    title = item?.name || "";
    artist = Array.isArray(item?.artists) ? item.artists.map(a => a?.name).filter(Boolean).join(", ") : "";
    track = title ? title + " — " + artist : null;
    const images = item?.album?.images || [];
    art = Array.isArray(images) ? images.at(-1)?.url || null : null;
    progressMs = progress || 0;
    progressAt = Date.now();
    durationMs = duration || item?.duration_ms || 0;
    paused = !!isPaused;
    if (!paused) userPaused = false;
  }

  const otherDevice = "Spotify is active on another device. Press PLAY to use the selected device.";
  const noPlayback = "No playback reported. Press PLAY or choose a playlist.";
  function clearRemoteTrack(hint) {
    updateTrack(null, 0, 0, true);
    devName = ""; devVol = null; devSupportsVol = null;
    shuffleOn = false; repeatMode = "off"; disallows = {};
    // Keep an actionable error visible while the device settles.
    if (message === "Playing." || message === "Paused." || message.endsWith(" sent to Spotify.") ||
        message.startsWith("Playback transferred to ") ||
        message === otherDevice || message === noPlayback) message = hint;
    emit();
  }

  function pollNowPlaying(initial = false) {
    if (mode() !== "remote" || (!initial && state !== "connected")) return Promise.resolve();
    // One flight at a time, none while hidden — a slow /me/player otherwise
    // stacks against the 10 s interval into a request pile-up.
    if (pollBusy || document.hidden || pendingPause || pendingPlay) return Promise.resolve();
    if (Date.now() < pollHoldUntil) return Promise.resolve();
    pollBusy = true;
    const gen = sessionGen, revision = sourceRevision;
    const done = () => { if (gen === sessionGen) pollBusy = false; };
    const bodyController = typeof AbortController !== "undefined" ? new AbortController() : null;
    return api("/me/player", null, bodyController).then((r) => {
      if (gen !== sessionGen || revision !== sourceRevision || movingTo) return;
      if (!r) return;
      if (r.status === 204) {   // nothing playing: clear what renderPlayer paints, not just `track`
        clearRemoteTrack(noPlayback); return;
      }
      if (r.status === 429) { pollHoldUntil = extendHold(pollHoldUntil, r); return; }
      if (!r.ok) return;
      // fetch() can finish at the headers while the body never completes. The
      // API fetch timer has already been cleared, so bound this read as well.
      return readJson(r, bodyController).then((j) => {
        if (j === null || gen !== sessionGen || revision !== sourceRevision || movingTo) return;
        if (j.device?.is_restricted || (j.device?.id && deviceId2() && j.device.id !== deviceId2())) {
          clearRemoteTrack(otherDevice); return;
        }
        // A 204 Pause acknowledges the command before Connect necessarily
        // reflects it. Don't turn the user's next Play into another Pause.
        if (!!j.is_playing === paused && Date.now() < transportSettleUntil) return;
        transportSettleUntil = 0;
        // Spotify sends only unavailable actions. Replace the snapshot, since
        // permissions change between items and devices, including after ads.
        disallows = { ...(j.actions?.disallows || j.actions) };
        updateTrack(j.item, j.progress_ms, 0, !j.is_playing, !!j.device?.is_private_session);
        if (message === otherDevice || message === noPlayback || message === "Playing." || message === "Paused." ||
            message.endsWith(" sent to Spotify.") || message.startsWith("Playback transferred to ")) {
          message = !track ? noPlayback : paused ? "Paused." : "Playing.";
        }
        shuffleOn = !!(j && j.shuffle_state);
        repeatMode = (j && j.repeat_state) || "off";
        if (j && j.device) {
          devName = j.device.name || "";
          devVol = typeof j.device.volume_percent === "number"
            ? Math.max(0, Math.min(100, j.device.volume_percent)) : null;
          devSupportsVol = j.device.supports_volume ?? null;
          if (j.device.id && !j.device.is_restricted && !deviceId2()) lsSet(K_DEV, j.device.id);
        }
        emit();
      }, () => {});
    }).then(done, done);
  }

  function refreshRemote() {
    if (document.hidden || !connected() || mode() !== "remote" || Date.now() < pollHoldUntil) return;
    // While waiting for the phone, spend the existing poll on discovery.
    return waitingForRemote ? loadDevices() : pollNowPlaying();
  }

  function startPolling() {
    stopPolling();
    const first = pollNowPlaying(true);
    pollTimer = setInterval(refreshRemote, 10000);
    return first;
  }
  function stopPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }

  function connectRemote(restore = false) {
    const gen = sessionGen, revision = sourceRevision;
    setStatus("connecting", "Looking for your Spotify devices…");
    return validToken().then((t) => {
      if (gen !== sessionGen) return;
      if (!t) {
        setStatus("configured", readToken()
          ? "Could not renew the Spotify session. Check your connection and try again."
          : "No Spotify session. Press CONNECT to sign in.");
        return;
      }
      // setMusicBackend can synchronously start playback. Resolve stale IDs first.
      const playback = startPolling();
      const discovery = loadDevices(true).then(async ds => {
        // Do not restart a saved playlist over an already-playing session.
        if (selectedDevice()?.is_active && contextUri()) await playback;
        if (gen !== sessionGen || revision !== sourceRevision) return ds;
        if (!ds) { waitingForRemote = true; return []; }
        const target = selectedDevice();
        if (target || (!restore && !ds.length)) installBackend();
        if (!target && (restore || ds.length)) waitingForRemote = true;
        return ds;
      });
      return Promise.all([discovery, loadPlaylists()]);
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
  // Spotify accepts player commands asynchronously. A refusal must not look
  // like a successful button press, or trigger a retry of a non-idempotent skip.
  let commandSequence = 0;
  function remoteCommand(action, label, method, value, onFailure) {
    const gen = sessionGen, revision = sourceRevision, device = deviceId2();
    const seq = ++commandSequence;
    const params = new URLSearchParams();
    if (value !== undefined) params.set(action === "seek" ? "position_ms" : "state", String(value));
    if (device) params.set("device_id", device);
    const query = params.toString();
    const delayed = () => {
      const seconds = Math.ceil((pollHoldUntil - Date.now()) / 1000);
      setStatus("connected", label + " unavailable. Try again in " + seconds + " seconds.");
    };
    if (Date.now() < pollHoldUntil) { onFailure?.(); delayed(); return; }
    const path = "/me/player/" + action + (query ? "?" + query : "");
    const response = action === "pause" ? apiWith(path, { method }, null, null, revision) : api(path, { method });
    return response.then(r => {
      if (gen !== sessionGen || revision !== sourceRevision || device !== deviceId2() || !connected()) return;
      if (r?.status === 429) pollHoldUntil = extendHold(pollHoldUntil, r);
      // A newer next/seek must not swallow this refusal's rollback (#13103 m1);
      // a newer pause or play bumps sourceRevision and bails above instead.
      if (seq !== commandSequence) { if (!r?.ok && onFailure) { onFailure(); emit(); } return; }
      if (r?.ok) {
        if (action === "pause") {
          transportSettleUntil = Date.now() + 2200;
          // Resume may have been unavailable solely because we were playing.
          delete disallows.resuming;
        }
        setStatus("connected", label + " sent to Spotify.");
        afterCommand(gen);
        return;
      }
      onFailure?.();
      if (r?.status === 429) { delayed(); return; }
      const hint = !r ? "Check your connection."
        : r.status === 404 ? "Refresh devices and choose where to play."
        : r.status === 403 ? "Spotify restricted this control. Check the device and account."
        : r.status === 401 ? "Disconnect and sign in again."
        : "Spotify returned " + r.status + ". Try again.";
      setStatus("connected", label + " failed. " + hint);
    });
  }

  function prev() {
    if (!BACKEND.active() || disallows.skipping_prev) return;
    if (mode() === "remote") {
      return remoteCommand("previous", "Previous track", "POST");
    }
    browserCommand("previousTrack", "Previous track");
  }

  // The SDK can throw before returning a promise or reject it later. Only the
  // current device and command may roll back UI state or report an error.
  let browserCommandId = 0;
  function browserCommand(method, label, restorePaused, position) {
    const sdk = player, seq = ++browserCommandId, song = track;
    const id = typeof deviceId === "string" && deviceId;
    const revision = id && sourceRevision;
    const failed = () => {
      if (!id || id !== deviceId || sdk !== player || seq !== browserCommandId ||
          revision !== sourceRevision || song !== track || !BACKEND.active()) return;
      if (restorePaused !== undefined) { paused = restorePaused; userPaused = false; }
      setStatus("connected", label + " failed in this browser. Try again or switch to REMOTE.");
    };
    try {
      const pending = method === "seek" ? sdk.seek(position) : sdk[method]();
      if (pending && pending.catch) pending.catch(failed);
    } catch (e) { failed(); }
  }
  function pauseByUser() {
    if (disallows.pausing) return;
    userPaused = true;
    resumeQueue = mode() === "remote";
    BACKEND.stop();
  }
  function toggle() {
    if (!BACKEND.active() || (paused && disallows.resuming)) return;
    if (paused) { userPaused = false; BACKEND.start(); }
    else pauseByUser();
  }
  function setShuffle(on) {
    if (!BACKEND.active() || mode() !== "remote") return;
    if (disallows.toggling_shuffle) { render(); return; }
    return remoteCommand("shuffle", "Shuffle", "PUT", on);
  }
  function setRepeat(next) {
    if (!BACKEND.active() || mode() !== "remote") return;
    if (next !== "off" && next !== "context" && next !== "track") return;
    if (repeatBlocked(next)) { render(); return; }
    return remoteCommand("repeat", "Repeat", "PUT", next);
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
  // Some devices advertise volume but reject the actual command.
  const volumeRefused = new Set();
  let installingBackend = false;
  function remoteVolumeAvailable() {
    return !movingTo && !volumeRefused.has(deviceId2()) &&
      devSupportsVol !== false && selectedDevice()?.supports_volume !== false;
  }
  function putDeviceVolume(pct) {
    if (!Number.isFinite(pct) || !remoteVolumeAvailable()) return;
    volPend.set(deviceId2(), Math.max(0, Math.min(100, Math.round(pct))));
    if (volTimer !== null) return;
    const gen = sessionGen;
    // Gestures on different speakers retain their own values, even if the
    // player switches away and back before this batch is sent.
    volTimer = setTimeout(function send() {
      volTimer = null;
      if (gen !== sessionGen) { volPend.clear(); return; }
      // A 429 hold delays the newest value, never drops it: devVol already shows it (#13103 m2).
      const hold = pollHoldUntil - Date.now();
      if (hold > 0) { volTimer = setTimeout(send, hold); return; }
      const pending = Array.from(volPend); volPend.clear();
      for (const [targetDevice, v] of pending) {
        // The capability can change during a drag. Never retarget an
        // untargeted gesture to a speaker that connected during the debounce.
        if (!targetDevice && deviceId2()) continue;
        if (targetDevice === deviceId2() && !remoteVolumeAvailable()) continue;
        if (devices.find(d => d.id === targetDevice)?.supports_volume === false) continue;
        api("/me/player/volume?volume_percent=" + v +
            (targetDevice ? "&device_id=" + encodeURIComponent(targetDevice) : ""), { method: "PUT" }).then(r => {
          if (gen !== sessionGen || r?.ok) return;
          if (r?.status === 429) pollHoldUntil = extendHold(pollHoldUntil, r);
          if (r?.status !== 403) return;
          volumeRefused.add(targetDevice);
          if (targetDevice === deviceId2()) {
            devVol = null;
            render();
          }
        });
      }
    }, VOL_PUT_MS);
  }
  function setDeviceVolume(pct) {
    if (!BACKEND.active() || mode() !== "remote" || !Number.isFinite(pct) || !remoteVolumeAvailable()) return;
    const v = Math.max(0, Math.min(100, Math.round(pct)));
    devVol = v;
    putDeviceVolume(v);
  }
  function songHit(t) {
    if (typeof t?.name !== "string" || !t.name || typeof t.uri !== "string" ||
        !/^spotify:track:[a-zA-Z0-9]+$/.test(t.uri) || t.is_local ||
        t.is_playable === false || t.restrictions?.reason) return null;
    const by = Array.isArray(t.artists) ? t.artists.map(a => a?.name).filter(Boolean).join(", ") : "";
    const image = Array.isArray(t.album?.images) ? t.album.images.at(-1)?.url : "";
    return { kind: "song", name: t.name, uri: t.uri, by,
      image: typeof image === "string" && image.startsWith("https://i.scdn.co/") ? image : "" };
  }

  function closeTracks() {
    trackPage = null;
    const panel = el("sp-track-panel");
    if (panel) panel.hidden = true;
    txt("sp-tracks", "");
  }

  // Browsing never changes the saved context or starts playback. A new page
  // object also invalidates any late response from the previous list.
  async function browsePlaylist(uri, name, offset = 0) {
    const liked = uri === "liked";
    const id = /^spotify:playlist:([a-zA-Z0-9]+)$/.exec(uri)?.[1];
    const panel = el("sp-track-panel"), box = el("sp-tracks");
    if (!panel || !box || !connected() || (!liked && !id)) return;
    const previous = trackPage?.uri === uri ? trackPage : null;
    const page = { uri, name, offset, opener: previous?.opener || document.activeElement,
      scroll: previous?.scroll ?? el("sp-pane")?.scrollTop ?? 0 };
    trackPage = page;
    panel.hidden = false;
    txt("sp-tracks-name", liked ? "Liked Songs" : name || "Selected playlist");
    txt("sp-tracks-status", "Loading songs…");
    box.textContent = "";
    box.scrollTop = 0;
    dis("sp-tracks-prev", true);
    dis("sp-tracks-next", true);
    el("sp-tracks-name")?.focus?.({ preventScroll: true });
    panel.scrollIntoView?.({ block: "start" });
    const path = liked ? "/me/tracks" : "/playlists/" + id + "/items";
    const hold = Math.max(searchHoldUntil, pollHoldUntil);
    const limited = hold > Date.now();
    const response = limited ? null : await api(path + "?limit=" + PAGE_SIZE + "&offset=" + offset);
    const data = response?.ok ? await readJson(response) : null;
    if (page !== trackPage) return;
    dis("sp-tracks-prev", !offset);
    if (limited || response?.status === 429) {
      if (!limited) searchHoldUntil = extendHold(searchHoldUntil, response);
      const seconds = Math.max(1, Math.ceil(((limited ? hold : searchHoldUntil) - Date.now()) / 1000));
      txt("sp-tracks-status", "Spotify is busy. Try again in " + seconds + " seconds.");
    } else if (response?.status === 403 || response?.status === 404) {
      txt("sp-tracks-status", liked ? "Reconnect Spotify to grant access to Liked Songs."
        : "Spotify won’t show this playlist’s songs. You can still try playing the playlist.");
    } else if (!Array.isArray(data?.items)) {
      txt("sp-tracks-status", "Couldn’t load songs. Check your connection and try again.");
    } else {
      const songs = [];
      for (const [index, entry] of data.items.entries()) {
        const hit = !entry?.is_local && songHit(entry?.item ?? entry?.track);
        // Spotify counts unavailable items too. Preserve the exact occurrence
        // of a repeated song, even when previous rows have been filtered out.
        if (hit) songs.push({ ...hit, position: offset + index });
      }
      const pageUris = songs.map(song => song.uri);
      for (const [index, hit] of songs.entries()) {
        // Liked Songs has no documented playlist context. Play the remaining
        // playable songs on this page without querying the library again.
        hit.playback = liked ? { uris: pageUris.slice(index) }
          : { context_uri: uri, offset: { position: hit.position } };
        box.appendChild(songResultRow(hit));
      }
      // Count Spotify positions, including unavailable songs and episodes.
      dis("sp-tracks-next", !data.next && !(offset + PAGE_SIZE < data.total));
      txt("sp-tracks-status", "Page " + (offset / PAGE_SIZE + 1) + " · " +
        (box.childElementCount ? box.childElementCount + (box.childElementCount === 1 ? " song" : " songs") : "No playable songs on this page."));
    }
  }

  async function searchPlaylists(q, revision) {
    if (revision == null) ++searchRevision;
    const term = (q || "").trim().slice(0, 250);
    results = []; searched = !!term; searchMessage = "Searching…";
    searchPage = term ? { term, offset: 0 } : null;
    if (!searchPage) { render(); return []; }
    return loadSearchPage(searchPage);
  }

  async function loadSearchPage(page) {
    if (!page || page.pending) return [];
    const url = "/search?type=track,playlist&limit=10&" + new URLSearchParams({ q: page.term });
    const response = await fetchPage(page, url);
    const data = response?.ok ? await readJson(response) : null;
    if (page !== searchPage) return [];
    page.pending = false;
    const tracks = data?.tracks?.items, playlists = data?.playlists?.items;
    if (Array.isArray(tracks) || Array.isArray(playlists)) {
      const songs = Array.isArray(tracks) ? tracks.map(songHit) : [];
      const mixes = Array.isArray(playlists) ? playlists.map(playlistHit) : [];
      results = appendUnique(results, songs.concat(mixes));
      // Keep only a flag on each row. Construct a bounded sequence on tap.
      const tracksOnly = results.filter(hit => hit.kind === "song");
      tracksOnly.forEach((hit, i) => { hit.sequence = i + 1 < tracksOnly.length; });
      page.offset += 10;
      page.more = page.offset <= 1000 && (hasMore(data.tracks, page.offset) || hasMore(data.playlists, page.offset));
      searchMessage = Array.isArray(tracks) ? "No playable songs or playlists found." : "No playlists matched that search.";
    } else {
      page.more = true;
      page.error ||= "Search unavailable. Check your connection and try again.";
      searchMessage = page.error;
      results = results.slice();
    }
    searched = true;
    render();
    if (document.activeElement?.id === "sp-search") document.activeElement.scrollIntoView?.({ block: "start" });
    return results;
  }
  function playFromHere(hit) {
    const index = results.indexOf(hit);
    if (index < 0) return;
    const uris = results.slice(index).filter(row => row.kind === "song").slice(0, 50).map(row => row.uri);
    return playSelection(hit.uri, hit.name, { uris });
  }

  function playSelection(uri, name, playback) {
    if (!uri || !BACKEND.active() || movingTo) return;
    if (selection?.uri === uri && selection.state === "pending" &&
        JSON.stringify(selection.playback) === JSON.stringify(playback)) return;
    const song = uri.startsWith("spotify:track:");
    const request = { uri, playback, state: "pending" };
    selection = request;
    if (!song) {
      if (name) selectedPlaylist = { uri, name };
      setContext(uri);
    }
    paintSelection();
    // A 204 confirms Spotify accepted the request. An older track can still
    // be on screen until the next playback event, so don't claim audibility.
    return playChosen(song ? playback || { uris: [uri] } : undefined).then(accepted => {
      if (selection !== request) return;
      request.state = accepted ? "confirmed" : "error";
      request.sentAt = Date.now();
      paintSelection();
    });
  }

  function selectionState(uri) {
    return uri && selection?.uri === uri ? selection.state : "";
  }

  function paintResult(row) {
    const requested = selectionState(row.dataset.playUri);
    const current = currentSongUri && currentSongUri === row.dataset.playUri;
    const state = current && requested !== "pending" && requested !== "error" ? (paused ? "paused" : "playing") : requested;
    if (row.dataset.playState === state) return;
    row.dataset.playState = state;
    row.setAttribute("aria-busy", String(state === "pending"));
    row.setAttribute("aria-current", String(["confirmed", "playing", "paused"].includes(state)));
    row.children[2].textContent = state === "pending" ? "Sending…"
      : state === "playing" ? "Playing" : state === "paused" ? "Paused"
      : state === "confirmed" ? "✓ Sent" : state === "error" ? "Retry" : "▶";
  }

  function paintSelection() {
    const picker = el("sp-playlist2");
    if (picker) {
      const state = selectionState(picker.value);
      picker.dataset.playState = state;
      picker.setAttribute("aria-busy", String(state === "pending"));
    }
    for (const id of ["sp-results", "sp-tracks", "sp-recent"]) {
      for (const child of el(id)?.children || []) {
        const row = child.dataset?.resultPart === "pair" ? child.children[0] : child;
        if (row?.dataset?.playUri) paintResult(row);
      }
    }
  }

  // Queue reads are explicit snapshots of the account's active player.
  // Spotify only accepts device_id on the POST, never on the GET.
  function clearQueue() {
    queueRevision++;
    queueAdds.clear();
    const box = el("sp-queue-items");
    if (box) box.textContent = "";
    txt("sp-queue-status", "");
  }

  function queueError(r) {
    if (r?.status === 429) pollHoldUntil = extendHold(pollHoldUntil, r);
    const wait = Math.ceil((pollHoldUntil - Date.now()) / 1000);
    if (wait > 0) return "Spotify is busy. Try again in " + wait + " seconds.";
    if (r?.status === 401 || r?.status === 403) return "Spotify denied queue access. Check your account and permissions.";
    if (r?.status === 404) return "Start playback on your Spotify device first.";
    return "Could not reach the Spotify queue. Check your connection.";
  }

  async function refreshQueue() {
    const box = el("sp-queue-items");
    if (!box || mode() !== "remote" || !BACKEND.active() || movingTo) return;
    const revision = ++queueRevision, device = deviceId2();
    box.textContent = "";
    txt("sp-queue-status", "Loading queue…");
    const r = Date.now() < pollHoldUntil ? null : await api("/me/player/queue");
    const data = r?.ok && r.status !== 204 ? await readJson(r) : null;
    if (revision !== queueRevision || device !== deviceId2() || !connected()) return;
    if (r?.status !== 204 && !Array.isArray(data?.queue)) {
      txt("sp-queue-status", queueError(r));
      return;
    }
    for (const item of data?.queue || []) {
      if (typeof item?.name !== "string" || !item.name) continue;
      const by = Array.isArray(item.artists) ? item.artists.map(a => a?.name).filter(Boolean).join(", ") : item.show?.name;
      const row = document.createElement("li");
      row.className = "music-row";
      row.textContent = item.name + (by ? " · " + by : "");
      box.appendChild(row);
    }
    txt("sp-queue-status", box.childElementCount ? "Up next on your active Spotify player" : "Your Spotify queue is empty.");
  }

  async function addToQueue(hit, button) {
    if (mode() !== "remote" || !BACKEND.active() || movingTo || queueAdds.has(hit.uri)) return;
    const gen = sessionGen, revision = sourceRevision, device = deviceId2();
    if (!device || !selectedDevice()) {
      setStatus("connected", "Choose a Spotify device before adding songs.");
      return;
    }
    if (reportHold()) return;
    const query = new URLSearchParams({ uri: hit.uri, device_id: device });
    queueAdds.add(hit.uri);
    button.disabled = true;
    try {
      const r = await apiWith("/me/player/queue?" + query, { method: "POST" }, null, null, revision);
      if (gen !== sessionGen || revision !== sourceRevision || device !== deviceId2() || !connected()) return;
      if (!r?.ok) { setStatus("connected", queueError(r)); return; }
      queueRevision++;
      const box = el("sp-queue-items");
      if (box) box.textContent = "";
      txt("sp-queue-status", "Refresh to see the updated queue.");
      setStatus("connected", "Added “" + hit.name + "” to the Spotify queue.");
    } finally {
      if (gen === sessionGen) queueAdds.delete(hit.uri);
      button.disabled = false;
    }
  }

  function songResultRow(hit) {
    const play = resultButton(hit);
    if (mode() !== "remote" && !hit.sequence) return play;
    const pair = document.createElement("div");
    pair.dataset.resultPart = "pair";
    pair.dataset.song = "true";
    pair.appendChild(play);
    function action(style, label, name, fn) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.resultPart = style;
      button.textContent = label;
      button.setAttribute("aria-label", name);
      button.onclick = () => fn(button);
      pair.appendChild(button);
    }
    if (hit.sequence) action("from", "FROM HERE", "Play from " + hit.name, () => {
      activate();
      return playFromHere(hit);
    });
    if (mode() === "remote") action("queue", "+ QUEUE", "Add " + hit.name + " to queue",
      button => addToQueue(hit, button));
    return pair;
  }

  function resultButton(hit) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "music-row music-play";
    row.dataset.playUri = hit.uri;
    const kind = hit.kind === "song" ? "Song" : "Playlist";
    const by = hit.by ? " · " + hit.by : "";
    row.setAttribute("aria-label", "Play " + kind.toLowerCase() + " " + hit.name + by);
    for (const [part, text] of [["title", hit.name], ["by", kind + by], ["state", "▶"]]) {
      const span = document.createElement("span");
      span.dataset.resultPart = part;
      span.textContent = text;
      row.appendChild(span);
    }
    if (hit.image) {
      const img = document.createElement("img");
      img.alt = "";
      img.loading = "lazy";
      img.referrerPolicy = "no-referrer";
      img.onerror = () => img.remove();
      img.src = hit.image;
      row.children[0].prepend?.(img);
    }
    row.onclick = () => { activate(); return playSelection(hit.uri, hit.name, hit.playback); };
    paintResult(row);
    return row;
  }

  /* ---------------- GameAudio backend ----------------
     GameAudio delegates ALL music here while this is installed. Stopping and
     resuming the built-in MP3 playlist is GameAudio's job, not ours. */
  function activate() {
    userPaused = false;
    browserBlocked = false;
    if (player && typeof player.activateElement === "function") {
      try { const p = player.activateElement(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* activateElement is optional; an unsupported browser must not break the click */ }
    }
  }

  const BACKEND = {
    prev,
    start() {
      if (!BACKEND.active()) return;
      if (userPaused || !paused) return;
      if (mode() === "remote") {
        if (track || resumeQueue) { sendPlay(remoteQuery(), "{}"); return; }
        playChosen();
        return;
      }
      if (browserBlocked) return;
      if (track) { browserCommand("resume", "Resume"); return; }
      // Otherwise there is nothing to resume, so play what the player picked.
      playChosen();
    },
    stop() {
      // Race transitions can restart synchronously. A newer pause or play
      // (sourceRevision) cancels this rollback; a newer next or seek does not.
      const wasPaused = paused, owned = playedForUs;
      paused = true;
      emit();
      if (mode() === "remote") {
        sourceRevision++;
        if (BACKEND.active() && !releasing) {
          playedForUs = false;               // what we started is being paused
          const command = remoteCommand("pause", "Pause", "PUT", undefined, () => {
            paused = wasPaused; userPaused = false; resumeQueue = false;
            playedForUs = owned;
          });
          if (command) {
            pendingPause = command;
            command.finally(() => { if (pendingPause === command) pendingPause = null; });
          }
        }
        return;
      }
      sourceRevision++;
      if (player) browserCommand("pause", "Pause", wasPaused);
    },
    skip() {
      if (!BACKEND.active()) return null;
      if (disallows.skipping_next) return track;
      if (mode() === "remote") {
        remoteCommand("next", "Next track", "POST");
        return track;
      }
      browserCommand("nextTrack", "Next track");
      return track;
    },
    setVolume(v01, fromMixer = true) {
      vol = Math.max(0, Math.min(1, typeof v01 === "number" ? v01 : 0.5));
      if (mode() === "remote") {
        if (fromMixer && BACKEND.active() && !installingBackend) putDeviceVolume(vol * 100);   // coalesced — see putDeviceVolume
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
    if (!ga) return;
    const remoteBackend = mode() === "remote" && ga.musicBackend && !!ga.musicBackend();
    if (typeof AudioSessionPolicy !== "undefined" && AudioSessionPolicy.syncTo) {
      AudioSessionPolicy.syncTo(ga, remoteBackend);
    } else if (ga.setSessionType) {
      try { ga.setSessionType(remoteBackend ? "ambient" : "playback"); } catch (e) { /* broken GameAudio */ }
    }
  }
  function installBackend() {
    waitingForRemote = false;
    // Soundtrack immediately seeds its own saved mixer level. Connecting
    // should leave the remote speaker at the listener's current volume.
    installingBackend = true;
    try { setBackend(BACKEND); } finally { installingBackend = false; }
    syncSession();
    if (sourceActive() && GameStore.store.get("musicSource", "all") !== "spotify") {
      GameStore.store.set("musicSource", "spotify");
    }
    emit();
  }
  function useAsMusic(on) {
    sourceRevision++;
    resumeQueue = false; transportSettleUntil = 0;
    waitingForRemote = false;
    if (on) {
      userPaused = false;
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
      // The same deadline api() applies: a hung /me otherwise left
      // the panel on its last status ("…checking why…" on the auth-error path)
      // and never settled this promise.
      // A 401 forces one refresh and one retry, as apiWith does: a token
      // revoked before its local expires_at otherwise read "Press CONNECT"
      // (#12600 S2).
      const me = (tok, refused) => {
        const o = { headers: { Authorization: "Bearer " + tok } };
        const { ac, timer } = startRequestDeadline(o);
        const done = () => { if (timer) clearTimeout(timer); };
        return fetch(API + "/me", o).then((r) => {
          done();
          if (r && r.status === 401 && !refused && gen === sessionGen) {
            return validToken(tok).then((t2) => (t2 && gen === sessionGen ? me(t2, tok) : readJson(r, ac).then((j) => ({ code: r.status, j: j || {} }))));
          }
          return readJson(r, ac).then((j) => ({ code: r.status, j: j || {} }));
        }, (e) => { done(); throw e; });
      };
      return me(t)
        .then(({ code, j }) => {
          if (gen !== sessionGen) return { ok: false, reason: "stale", debug: d };
          if (!j || !Object.keys(j).length) {
            setStatus(connected() ? "connected" : "error", "Could not read Spotify's account response — offline, or blocked.");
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
            setStatus(connected() ? "connected" : "error", "Spotify's API answered " + code + ". Try again in a moment.");
            out.reason = "api-" + code;
          } else if (plan === "no") {
            setStatus("error", "Signed in as " + (out.account || "?") + ", but this account is " +
              (j.product ? "\"" + j.product + "\"" : "not Premium (Spotify refused playback: Premium required)") +
              " — the web player needs full Premium. Free, Mini and Lite cannot play here.");
            out.reason = "not-premium";
          } else if (mode() === "browser" && !out.debug.streamingGranted) {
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
          if (gen !== sessionGen) return { ok: false, reason: "stale", debug: d };
          Log.warn("audio", "Spotify account check failed:", e && (e.name + ": " + e.message));
          setStatus(connected() ? "connected" : "error", "Could not reach Spotify's API — offline, or blocked.");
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
    if (v === clientId() && (connected() || state === "connecting")) return v;
    if (v !== clientId()) endSession();
    lsSet(K_ID, v);
    setStatus("configured", "Client ID saved. Press CONNECT to sign in to Spotify.");
    return v;
  }

  function connect() {
    if (!available()) { setStatus("off", copyOff()); return Promise.resolve(); }
    if (state === "connected") return Promise.resolve();
    const gen = sessionGen;
    const connectTransport = mode() === "remote" ? connectRemote : bootPlayer;
    return validToken().then((t) => gen !== sessionGen ? undefined : t ? connectTransport()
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
      const { ac, timer } = startRequestDeadline();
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
  function txt(id, s) { const e = el(id); if (e && e.textContent !== s) e.textContent = s; }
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
    const o = [[lists.length ? "Choose a playlist" : connected() ? "Choose Liked Songs or use Search" : "Connect to load playlists", ""], ["♥ Liked Songs", "liked"]];
    const filter = el("sp-filter")?.value?.trim().toLocaleLowerCase();
    const current = contextUri();
    for (const p of lists) {
      if (filter && p.uri !== current && !p.name.toLocaleLowerCase().includes(filter)) continue;
      o.push([p.name, p.uri]);
    }
    if (current && !o.some(option => option[1] === current)) {
      o.push([selectedPlaylist?.uri === current ? selectedPlaylist.name : "Selected playlist", current]);
    }
    return o;
  }
  function deviceOpts() {
    if (!devices.length) return [["No available devices", ""]];
    const opts = devices.map(d => [d.name + (d.type ? " (" + d.type + ")" : "") +
      (d.is_active ? " • active" : ""), d.id]);
    if (!selectedDevice()) opts.unshift(["Choose where to play", ""]);
    return opts;
  }

  function transportLabel() {
    if (!devName || !track) return "";
    return paused ? "Paused on " + devName : "Playing on " + devName;
  }

  // Animate only while the sheet is visible. Polls and SDK events remain
  // authoritative, including when the listener seeks on another device.
  function paintClock(tick) {
    if (tick && el("spotifypanel")?.hidden) { stopClock(); return; }
    const ms = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 0;
    const delta = paused || !tick ? 0 : Math.max(0, Date.now() - progressAt);
    const at = scrub?.position ?? Math.min(ms, Math.max(0, progressMs + delta));
    const format = value => {
      const seconds = Math.floor(value / 1000);
      return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
    };
    txt("sp-elapsed", ms ? format(at) : "");
    txt("sp-remaining", ms ? "−" + format(ms - at) : "");
    const seek = el("sp-seek");
    if (seek) {
      seek.disabled = !ms || !currentSongUri || !BACKEND.active() || !!movingTo ||
        !!disallows.seeking || (mode() === "browser" && !player?.seek);
      seek.max = String(Math.max(0, ms - 1));
      if (!scrub) seek.value = String(Math.round(at));
      seek.setAttribute("aria-valuetext", format(at) + " of " + format(ms));
    }
    const fill = el("sp-bar-fill");
    if (fill) fill.style.width = (ms ? at / ms * 100 : 0) + "%";
  }
  function stopClock() {
    if (clockTimer !== null) clearInterval(clockTimer);
    clockTimer = null;
  }

  // Hidden: skip the rebuild every poll and emit would pay; openPanel renders on show (#13103 m3).
  function renderPlayer() {
    if (el("spotifypanel")?.hidden !== false) return;
    const live = BACKEND.active() && !movingTo;
    const remote = mode() === "remote";
    dis("sp-queue-refresh", !live || !remote);
    if (!remote) txt("sp-queue-status", "Queue controls are available in REMOTE mode.");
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
    paintClock(clockTimer !== null);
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
      SettingRow.disable(el("sp-shuffle"), !live || !remote || !!disallows.toggling_shuffle);
      const repeat = el("sp-repeat"), modes = ["off", "context", "track"];
      for (const value of modes) SettingRow.optionDisabled?.(repeat, value, repeatBlocked(value));
      SettingRow.disable(repeat, !live || !remote || modes.every(v => v === repeatMode || repeatBlocked(v)));
    }
    const volEl = el("sp-vol");
    const target = remote && live ? selectedDevice() : null;
    const level = devVol ?? target?.volume_percent ?? null;
    if (volEl && document.activeElement !== volEl) {
      volEl.value = level === null ? "" : String(level);
    }
    txt("sp-vol-v", level === null ? "—" : String(level));
    const adjustable = live && remote && !!(target || devName) && remoteVolumeAvailable();
    const volumeRow = el("sp-vol-row");
    if (volumeRow) volumeRow.hidden = !adjustable;
    if (volEl) volEl.disabled = !adjustable;
    txt("sp-vol-note", !live ? ""
      : !remote ? "On iPhone and iPad, use the device volume buttons. Elsewhere, use the Music & Sound slider."
      : !target && !devName ? "Choose a device to control its volume."
      : volumeRefused.has(deviceId2()) ? "Spotify refused the volume change (403). Use the device controls."
      : !adjustable ? "Spotify reports remote volume is off for " + (devName || target?.name || "this device") + ". Use the device controls."
      : devSupportsVol !== true && target?.supports_volume !== true ? "Spotify hasn’t reported volume support. Moving the slider will try it."
      : "Sets the volume on " + (devName || target?.name || "the device") + " itself.");
    dis("sp-prev", !live || disallows.skipping_prev);
    dis("sp-toggle", !live || (paused ? disallows.resuming : disallows.pausing));
    dis("sp-fwd", !live || disallows.skipping_next);
    const filter = el("sp-filter"), history = el("sp-recent-fold");
    if (filter) filter.hidden = lists.length < 6;
    if (history) history.hidden = !recent.length;
    renderMore("sp-playlists", libraryPage, "MORE PLAYLISTS");
    renderMore("sp-search", searchPage, "MORE RESULTS");
    fillSelect("sp-playlist2", playlistOpts(), contextUri(), !live);
    dis("sp-play-list", !live || !contextUri());
    dis("sp-browse", !connected() || !contextUri());
    dis("sp-liked", !connected());
    // The device row only means anything in REMOTE mode (IN BROWSER plays in
    // this tab), so it is disabled, never hidden, elsewhere.
    fillSelect("sp-device2", remote ? deviceOpts() : [["This browser", ""]], remote ? movingTo || selectedDevice()?.id || "" : "", !live || !remote || !!movingTo);
    dis("sp-refresh2", !live || !remote);
    const redundant = live && track && devName && (message === devName + " is ready." || message === "Playing." && !paused);
    txt("sp-status2", redundant ? "" : message || (live ? "" : "Not connected — open MUSIC & SOUND to set Spotify up."));

    const box = el("sp-results");
    if (box && renderedResults !== results) {
      renderedResults = results;
      box.textContent = "";
      for (const [key, button] of searchFilters) {
        button.classList.toggle("active", key === searchFilter);
        button.setAttribute("aria-pressed", String(key === searchFilter));
        button.parentNode.hidden = !results.length;
      }
      for (const r of results) {
        if (searchFilter !== "all" && searchFilter !== r.kind) continue;
        if (r.kind !== "playlist") { box.appendChild(songResultRow(r)); continue; }
        const row = resultButton(r);
        const pair = document.createElement("div");
        pair.dataset.resultPart = "pair";
        const browse = document.createElement("button");
        browse.type = "button";
        browse.dataset.resultPart = "browse";
        browse.textContent = "BROWSE";
        browse.setAttribute("aria-label", "Browse " + r.name);
        browse.onclick = () => browsePlaylist(r.uri, r.name);
        pair.appendChild(row);
        pair.appendChild(browse);
        box.appendChild(pair);
      }
      txt("sp-search-count", box.childElementCount ? box.childElementCount + " results" : "");
      if (searched && !box.childElementCount) {
        const none = document.createElement("div");
        none.className = "dh-empty";
        none.textContent = results.length ? "No " + searchFilter + "s found. Try ALL." : searchMessage;
        box.appendChild(none);
        txt("sp-search-count", none.textContent);
      }
    }
    paintSelection();
  }

  function pauseMenuNowText() {
    if (state !== "connected") return "—";
    if (!track) return "Choose a playlist in OPEN PLAYER or tap PLAY to resume.";
    return paused ? "Paused — " + track : track;
  }

  function render() {
    renderPlayer();
    // The settings door must enable while the player is hidden (renderPlayer skips then).
    dis("as-sp-open", !(available() && connected()));
    const wrap = el("as-sp-wrap");
    if (!wrap) return;
    // Leave manual disclosure changes alone during playback and device polls.
    const setup = el("as-sp-setup");
    if (setup && wrap.dataset.spState !== state && state !== "connecting") {
      if (connected() && setup.contains?.(document.activeElement)) el("as-sp-open")?.focus?.();
      setup.open = !connected();
    }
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
    for (const [button, selected] of [[b1, remote], [b2, !remote]]) {
      if (!button) continue;
      button.classList.toggle("active", selected);
      button.setAttribute("aria-pressed", String(selected));
    }
    const live = state === "connected" && !movingTo && (remote ? !!readToken() : ready);
    dis("as-sp-play", !live || disallows.resuming);
    dis("as-sp-pause", !live || disallows.pausing);
    dis("as-sp-next", !live || disallows.skipping_next);
    dis("as-sp-check", !available() || !readToken());
    dis("as-sp-connect", !available() || state === "connecting" || state === "connected");
    dis("as-sp-disconnect", !available() || (state !== "connected" && !readToken()));
  }

  function on(id, ev, fn) { const e = el(id); if (e) e.addEventListener(ev, fn); }

  // Keep each list mounted so the query, filter, and inner list scroll survive a tab change.
  const playerTabs = ["library", "search", "queue"];
  const pageScroll = new Map();
  let playerTab = "library";
  function selectPlayerTab(next) {
    const pane = el("sp-pane");
    if (!pane) return;
    if (next !== playerTab || trackPage) {
      pageScroll.set(playerTab, trackPage?.scroll ?? pane.scrollTop);
      if (trackPage) closeTracks();
      playerTab = next;
      for (const key of playerTabs) {
        const tab = el("sp-tab-" + key), panel = el("sp-page-" + key);
        tab.setAttribute("aria-selected", String(key === next));
        tab.tabIndex = key === next ? 0 : -1;
        panel.hidden = key !== next;
      }
      pane.scrollTop = pageScroll.get(next) || 0;
    }
    if (next === "queue" && mode() === "remote") refreshQueue();
  }

  // Build the Spotify deck with the lazy audio bundle. Only constant markup
  // belongs here. Spotify names and other API data use textContent below.
  function bind() {
    el("sp-pane")?.insertAdjacentHTML?.("afterbegin", `
      <div id="sp-deck">
        <div class="sp-now">
          <img id="sp-art" class="sp-art" alt="" hidden>
          <div class="sp-now-txt">
            <div id="sp-title" class="sp-title">&mdash;</div>
            <div id="sp-artist" class="sp-artist"></div>
            <div id="sp-on" class="sp-on"></div>
          </div>
        </div>
        <div id="sp-timeline">
          <span id="sp-elapsed"></span>
          <div id="sp-scrub"><div class="sp-bar" aria-hidden="true"><div id="sp-bar-fill" class="sp-bar-fill"></div></div>
            <input type="range" id="sp-seek" aria-label="Seek in song" min="0" max="1" step="1" disabled></div>
          <span id="sp-remaining"></span>
        </div>
        <div id="sp-dock">
          <div class="opt-row" role="group" aria-label="Playback">
            <button id="sp-prev" class="opt-btn" type="button" aria-label="Previous track">&#9198;</button>
            <button id="sp-toggle" class="opt-btn" type="button" aria-label="Play or pause">&#9654;</button>
            <button id="sp-fwd" class="opt-btn" type="button" aria-label="Next track">&#9197;</button>
          </div>
          <div id="sp-tabs" role="tablist" aria-label="Spotify">
            <button id="sp-tab-library" class="opt-btn" type="button" role="tab" aria-selected="true" aria-controls="sp-page-library">Library</button>
            <button id="sp-tab-search" class="opt-btn" type="button" role="tab" aria-selected="false" aria-controls="sp-page-search" tabindex="-1">Search</button>
            <button id="sp-tab-queue" class="opt-btn" type="button" role="tab" aria-selected="false" aria-controls="sp-page-queue" tabindex="-1">Queue</button>
          </div>
        </div>
      </div>
      <p id="sp-status2" class="as-note" role="status"></p>
      <section id="sp-page-library" role="tabpanel" aria-labelledby="sp-tab-library">
        <input id="sp-filter" type="search" aria-label="Filter loaded playlists" placeholder="Filter loaded playlists" autocomplete="off" hidden>
        <label class="tune-row"><span class="tune-label">YOUR PLAYLISTS</span>
          <select id="sp-playlist2" aria-label="Spotify playlist"></select></label>
        <span id="sp-playlists-status" class="as-note" role="status"></span>
        <button id="sp-playlists-more" class="opt-btn" type="button" aria-controls="sp-playlist2" hidden>MORE PLAYLISTS</button>
        <div class="opt-row">
          <button id="sp-browse" class="opt-btn" type="button" aria-controls="sp-track-panel" disabled>BROWSE</button>
          <button id="sp-play-list" class="opt-btn" type="button" aria-label="Play selected playlist" disabled>PLAY</button>
          <button id="sp-liked" class="opt-btn" type="button" aria-controls="sp-track-panel" disabled>LIKED SONGS</button>
        </div>
        <details id="sp-recent-fold" hidden>
          <summary class="adv-more-btn">RECENT SONGS THIS SESSION</summary>
          <div id="sp-recent" class="music-list"></div>
        </details>
      </section>
      <section id="sp-page-search" role="tabpanel" aria-labelledby="sp-tab-search" hidden>
        <input id="sp-search" aria-controls="sp-results" maxlength="250" type="search" placeholder="Search songs, artists or playlists&hellip;" aria-label="Search Spotify songs and playlists"
               autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false">
        <span id="sp-search-count" role="status"></span>
        <div id="sp-results" class="music-list"></div>
        <span id="sp-search-status" class="as-note" role="status"></span>
        <button id="sp-search-more" class="opt-btn" type="button" aria-controls="sp-results" hidden>MORE RESULTS</button>
      </section>
      <section id="sp-page-queue" role="tabpanel" aria-labelledby="sp-tab-queue" hidden>
        <button id="sp-queue-refresh" class="adv-more-btn" type="button" aria-controls="sp-queue-items">&#8635; REFRESH QUEUE</button>
        <p id="sp-queue-status" class="as-note" role="status"></p>
        <ol id="sp-queue-items" class="music-list" aria-label="Up next on Spotify"></ol>
      </section>
      <section id="sp-track-panel" aria-labelledby="sp-tracks-name" hidden>
        <h3 id="sp-tracks-name" class="adv-sec" tabindex="-1"></h3>
        <p id="sp-tracks-status" class="as-note" role="status"></p>
        <div class="opt-row">
          <button id="sp-tracks-prev" type="button" class="opt-btn" aria-label="Previous page of songs">PREV</button>
          <button id="sp-tracks-next" type="button" class="opt-btn" aria-label="Next page of songs">NEXT</button>
          <button id="sp-tracks-close" type="button" class="opt-btn" aria-label="Close song list">CLOSE</button>
        </div>
        <div id="sp-tracks" class="music-list"></div>
      </section>`);
    const input = el("sp-search");
    // Manual activation prevents an arrow past Queue from requesting data.
    playerTabs.forEach((key, index) => {
      on("sp-tab-" + key, "click", () => selectPlayerTab(key));
      on("sp-tab-" + key, "keydown", (event) => {
        const count = playerTabs.length;
        const target = { ArrowLeft: (index + count - 1) % count, ArrowRight: (index + 1) % count,
          Home: 0, End: count - 1 }[event.key];
        if (!Number.isInteger(target)) return;
        event.preventDefault();
        event.stopPropagation();
        el("sp-tab-" + playerTabs[target])?.focus?.();
      });
    });
    if (input?.after) {
      const filters = document.createElement("div");
      filters.className = "opt-row"; filters.hidden = true;
      filters.setAttribute("role", "group");
      filters.setAttribute("aria-label", "Filter Spotify results");
      for (const [key, label] of [["all", "ALL"], ["song", "SONGS"], ["playlist", "PLAYLISTS"]]) {
        const button = document.createElement("button");
        button.type = "button"; button.className = "opt-btn"; button.textContent = label;
        button.onclick = () => { searchFilter = key; renderedResults = null; renderPlayer(); };
        searchFilters.set(key, button);
        filters.appendChild(button);
      }
      input.after(filters);
    }
    const idEl = el("as-sp-id");
    on("as-sp-save", "click", () => setClientId(idEl ? idEl.value : ""));
    on("as-sp-id", "keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); setClientId(idEl.value); }
    });
    on("as-sp-connect", "click", () => { connect(); });
    on("as-sp-check", "click", () => { check(); });
    for (const transport of ["remote", "browser"]) {
      on("as-sp-mode-" + transport, "click", () => {
        if (mode() === transport) return;
        setMode(transport);
        if (available() && readToken()) connect();
      });
    }

    on("sp-seek", "input", e => {
      if (e.target.disabled) return;
      scrub = { position: Number(e.target.value), uri: currentSongUri, device: deviceId2() };
      paintClock(true);
    });
    const cancelSeek = () => { scrub = null; paintClock(true); };
    on("sp-seek", "pointercancel", cancelSeek);
    on("sp-seek", "blur", cancelSeek);
    on("sp-seek", "change", e => {
      const drag = scrub;
      cancelSeek();
      if (!drag || drag.uri !== currentSongUri || e.target.disabled || drag.device !== deviceId2()) return;
      if (mode() === "remote") return remoteCommand("seek", "Seek", "PUT", drag.position);
      browserCommand("seek", "Seek", undefined, drag.position);
    });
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
    on("sp-playlist2", "change", (e) => {
      closeTracks();
      setContext(e.target.value);
    });
    on("sp-play-list", "click", () => {
      const uri = contextUri();
      if (!uri) return;
      activate();
      return playSelection(uri, playlistOpts().find(option => option[1] === uri)?.[0]);
    });
    on("sp-queue-refresh", "click", refreshQueue);
    on("sp-device2", "change", (e) => movePlayback(e.target.value));
    on("sp-refresh2", "click", () => Promise.all([loadDevices(), pollNowPlaying()]));
    on("sp-browse", "click", () => {
      const uri = contextUri();
      browsePlaylist(uri, playlistOpts().find(option => option[1] === uri)?.[0]);
    });
    on("sp-liked", "click", () => browsePlaylist("liked", "Liked Songs"));
    on("sp-tracks-prev", "click", () => {
      if (trackPage?.offset) browsePlaylist(trackPage.uri, trackPage.name, trackPage.offset - PAGE_SIZE);
    });
    on("sp-tracks-next", "click", () => {
      if (trackPage) browsePlaylist(trackPage.uri, trackPage.name, trackPage.offset + PAGE_SIZE);
    });
    on("sp-tracks-close", "click", () => {
      const { opener, scroll } = trackPage || {};
      closeTracks();
      const pane = el("sp-pane");
      if (pane && scroll != null) pane.scrollTop = scroll;
      opener?.focus?.({ preventScroll: true });
    });
    on("sp-close", "click", () => {
      const p = el("spotifypanel"); if (!p || p.hidden) return;
      p.hidden = true;
      scrub = null;
      stopClock();
      if (openedFromPause) {
        openedFromPause = false;
        const focus = restorePause;
        restorePause = null;
        // Wait until the top-layer dialog has closed before returning focus.
        const restore = () => { if (p.hidden) focus?.(); };
        if (typeof requestAnimationFrame === "function") requestAnimationFrame(restore);
        else restore();
        return;
      }
      const settings = el("pmsettings"); if (settings) settings.hidden = false;
      if (typeof SettingsNav !== "undefined" && SettingsNav.show) SettingsNav.show("audio", false);
      el("as-sp-open")?.focus?.();
    });
    on("sp-filter", "input", renderPlayer);
    on("sp-playlists-more", "click", () => libraryPage?.more && loadPlaylists(libraryPage));
    on("sp-search-more", "click", () => searchPage?.more && loadSearchPage(searchPage));
    on("sp-search", "input", (e) => {
      closeTracks();
      const q = e.target.value;
      const revision = ++searchRevision;
      searchPage = null;
      renderMore("sp-search", null, "MORE RESULTS");
      if (searchT !== null) { clearTimeout(searchT); searchT = null; }
      if (!q.trim()) { results = []; searched = false; render(); return; }
      if (e.target === document.activeElement) {
        results = []; searched = true; searchMessage = "Searching…"; render();
      }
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
      if (!paused && !sourceActive()) installBackend();
      else if (!paused && mode() === "remote") sendPlay(remoteQuery(), "{}");
      else BACKEND.start();
    });
    on("as-sp-pause", "click", pauseByUser);
    on("as-sp-next", "click", () => BACKEND.skip());
    on("as-sp-disconnect", "click", () => { disconnect(); });
  }

  function restoreSource() {
    const store = GameStore.store;
    if (state !== "configured" || !available() || store.get("musicSource", "all") !== "spotify" ||
        !store.get("sound", false) || !store.get("music", false) || !readToken()) return;
    if (mode() === "remote") connectRemote(true);
    else bootPlayer();
  }

  let initialized = false;
  function init() {
    if (initialized) return;
    initialized = true;
    // Safari can restore a frozen page long after a Connect device ID expired.
    let lastReturn = 0;
    const onReturn = () => {
      if (document.hidden || !connected() || mode() !== "remote" || Date.now() < pollHoldUntil ||
          Date.now() - lastReturn < 1500 || movingTo) return;
      lastReturn = Date.now();
      if (!waitingForRemote) loadDevices();
      refreshRemote();
    };
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener?.("pageshow", e => { if (e.persisted) onReturn(); });
    window.addEventListener?.("online", onReturn);
    if (typeof SettingsNav !== "undefined") SettingsNav.onLeave?.(page => {
      if (page === "audio") arrangeAfterLogin = false;
    });
    Log.info("audio", "SpotifyMusic.init");
    // Only restore a previously selected source. Never launch OAuth on boot.
    state = available() ? "configured" : "off";
    message = available() ? "Press CONNECT to sign in to Spotify." : copyOff();
    bind();
    render();
    try {
      const params = new URLSearchParams(location.search);
      const returning = ss(S_VERIFY) && (params.has("code") || params.has("error"));
      if (returning) handleRedirect();
      else restoreSource();
    } catch (e) { /* silent — MP3 music continues */ }
  }

  // Lazy scripts can arrive after DOMContentLoaded but before window.load.
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }

  // activate / setShuffle / backend / contextUri / setContext stay module-local:
  // wire handlers and the music BACKEND call them by name; no outside
  // SpotifyMusic.* site exists for those. The top level lists only what
  // js/audio/panel.js reads; `_test` is the unit/spec surface (#10395).
  function remoteMusicActive() {
    return mode() === "remote" && sourceActive();
  }
  return {
    status, onChange, connected, sourceActive, useAsMusic, restoreSource, syncAudioSession: syncSession, remoteMusicActive,
    togglePlayback() { activate(); toggle(); },
    openPanel(fromPause = false, opener = null, returnFocus = null) {
      restorePause = fromPause ? returnFocus || (() => opener?.focus?.()) : null;
      openedFromPause = fromPause;
      if (!fromPause && arrangeAfterLogin && state === "connected") {
        arrangeAfterLogin = false;
        document.dispatchEvent(new CustomEvent("apex:spotify-arrange-return"));
      }
      const settings = el("pmsettings");
      if (settings) settings.hidden = true;
      const p = el("spotifypanel");
      if (p) p.hidden = false;
      if (p && clockTimer === null) clockTimer = setInterval(() => paintClock(true), 1000);
      Log.info("audio", "SpotifyMusic.openPanel");
      render();
      if (BACKEND.active() && mode() === "remote") {
        pollNowPlaying(); loadDevices();
        if (playerTab === "queue") refreshQueue();
      }
    },
    _test: {
      available, configured, setClientId, connect, disconnect, check,
      devices() {
        return api("/me/player/devices")
          .then((r) => (r && r.ok ? readJson(r).then((j) => { if (j === null) Log.warn("audio", "Spotify devices response unreadable"); return j; }) : { httpStatus: r && r.status }));
      },
      lastPlayError() { return lastPlayError; },
      play() { return playChosen(); },
      mode, setMode, setDevice, deviceList() { return devices.slice(); },
      setDeviceVolume,       searchPlaylists, browsePlaylist, redirectUri, handleRedirect,
      holdSeconds() {
        const now = Date.now();
        return Math.max(0, Math.ceil((pollHoldUntil - now) / 1000), Math.ceil((searchHoldUntil - now) / 1000));
      },
    },
  };
})();
