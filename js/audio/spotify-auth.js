"use strict";
/*
 * SpotifyAuth — the sign-in half of SpotifyMusic (js/audio/spotify.js), carved
 * out whole (#9274 m1): the stored token, the PKCE pieces, the token endpoint
 * and the request deadlines every Spotify fetch shares. No session state lives
 * here: who is connected, the refresh coordination and every status line stay
 * in spotify.js, which destructures these names at eval (LAZY_AUDIO_EDGES).
 *
 * AUTH is Authorization Code with PKCE, browser-only — a static site has
 * nowhere to hide a client secret, which is exactly the case PKCE exists for.
 * Tokens go to localStorage; the one-shot verifier/state go to sessionStorage
 * because they must not outlive the tab.
 */
window.SpotifyAuth = (function () {
  const K_TOKEN = "apex26.spotify.token";
  const S_VERIFY = "apex26.spotify.verifier";   // sessionStorage: one auth round-trip
  const S_STATE = "apex26.spotify.state";
  const S_ARRANGE = "apex26.spotify.arrangeState";
  // Every Spotify fetch (token exchange AND Web API) is abandoned after this.
  // A hung request otherwise wedges whatever awaits it — the poll's in-flight
  // guard, or a CONNECT press — until the tab dies. Same value as
  // F1API's FETCH_TIMEOUT_MS (js/data/api.js), which is not reachable from here.
  const FETCH_TIMEOUT_MS = 15000;
  const responseControllers = new WeakMap();

  // The caller keeps ownership of when the request timer stops and when to read the body.
  function startRequestDeadline(options, controller) {
    const ac = controller || (typeof AbortController !== "undefined" ? new AbortController() : null);
    if (options && ac) options.signal = ac.signal;
    const timer = ac ? setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS) : null;
    return { ac, timer };
  }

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
  // A Web API response remembers the controller of its request, so a later
  // body read can abort the same connection.
  function bindResponse(r, ac) { responseControllers.set(r, ac); }

  // playlist-read-private / user-library-read are what let the panel OFFER
  // something to play. Without a chosen context, "play" on a freshly
  // transferred device resumes nothing: a browser that has never played has no
  // context to resume, so the device connects and stays silent.
  const SCOPES = "streaming user-read-playback-state " +
    "user-modify-playback-state user-read-currently-playing " +
    "playlist-read-private user-library-read";
  const AUTH_URL = "https://accounts.spotify.com/authorize";
  const TOKEN_URL = "https://accounts.spotify.com/api/token";

  /* Storage: GameStore's raw lane for the token (spotify.js's header on why the
     raw lane), sessionStorage for the one-shot sign-in keys. Safari private mode
     throws on sessionStorage writes; each helper swallows it. */
  function ss(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }
  function ssSet(k, v) { try { sessionStorage.setItem(k, v); } catch (e) { /* Safari private mode throws on write */ } }
  function ssDel(k) { try { sessionStorage.removeItem(k); } catch (e) { /* Safari private mode throws on write */ } }

  function readToken() {
    try { const t = JSON.parse(GameStore.store.raw(K_TOKEN) || "null"); return t && t.access_token ? t : null; }
    catch (e) { return null; }
  }
  function writeToken(t) { GameStore.store.rawSet(K_TOKEN, JSON.stringify(t)); }
  function clearToken() { GameStore.store.rawDel(K_TOKEN); }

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
  function authorizeUrl(cid, redirectUri, challenge, st) {
    return AUTH_URL + "?" + new URLSearchParams({
      client_id: cid, response_type: "code", redirect_uri: redirectUri,
      code_challenge_method: "S256", code_challenge: challenge,
      state: st, scope: SCOPES,
    }).toString();
  }

  function postToken(body) {
    const { ac, timer } = startRequestDeadline();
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

  return {
    startRequestDeadline, readBody, readJson, bindResponse,
    S_VERIFY, S_STATE, S_ARRANGE, ss, ssSet, ssDel,
    readToken, writeToken, clearToken,
    randomB64, challengeFor, cryptoOk, authorizeUrl, postToken,
  };
})();
