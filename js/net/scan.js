/* NetScan — reading a QR code with the device camera, in the page. WHY THIS EXISTS AT ALL. The invite already travels as a link and as a QR, so the guest never ty… */
"use strict";

const NetScan = (function () {
  const VENDOR = "vendor/jsqr-1.4.0/jsQR.js";
  const DECODE_EVERY_MS = 120;      // ~8 Hz: fast enough to feel instant, cheap
  const MAX_EDGE = 640;             // decode at 640px; more pixels buys nothing
  // A detector that advertises qr_code but rejects every detect() (a missing
  // or broken platform barcode service) would otherwise scan forever with no
  // decode and no message. After this many CONSECUTIVE rejections (~1.2 s of
  // ticks) the scan drops it and carries on with jsQR (#12493).
  const DETECT_FAILS_BEFORE_FALLBACK = 10;
  // A detect() that never settles would hold the in-flight gate forever (no
  // rejection, so no fallback): past this it counts as one failure (#12889).
  const DETECT_TIMEOUT_MS = 2000;

  let loading = null;               // the in-flight script load, shared by callers

  // THE PLATFORM DECODER FIRST. BarcodeDetector is still absent on desktop
  // Linux Chrome and iOS Safari (measured, which is why jsQR ships at all),
  // but where it exists — Android Chrome, macOS Safari 16+ — it is hardware-
  // assisted, needs no 40 KB script inject, and reads a phone screen at an
  // angle jsQR gives up on. Feature-detected per call, never cached: a
  // rejected getSupportedFormats() (permissions policy, a stubbed window)
  // simply means jsQR. Resolves to a detector or null; never throws.
  async function platformDetector() {
    try {
      if (typeof window === "undefined" || !("BarcodeDetector" in window)) return null;
      const BD = window.BarcodeDetector;
      if (typeof BD.getSupportedFormats !== "function") return null;
      const formats = await BD.getSupportedFormats();
      if (!Array.isArray(formats) || !formats.includes("qr_code")) return null;
      const det = new BD({ formats: ["qr_code"] });
      return typeof det.detect === "function" ? det : null;
    } catch (e) { return null; }
  }

  function supported() {
    return typeof navigator !== "undefined"
      && !!navigator.mediaDevices
      && typeof navigator.mediaDevices.getUserMedia === "function";
  }

  // Inject the decoder once. A second start() while the first load is still in
  // flight must not fetch it twice, hence the shared promise.
  function loadDecoder() {
    if (typeof jsQR !== "undefined") return Promise.resolve(true);
    if (loading) return loading;
    loading = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = VENDOR;
      s.async = true;
      // Same marker js/game.js's injector sets: this is a RUNTIME inject, not a
      // shell tag, so index.html's broken-install repair must not sweep every
      // cache and reload the page over it. The rejection path below already
      // reports "could not load the QR reader" — a reload made that dead code.
      // GUARDED: a stubbed script element (the lifecycle suite's fake DOM) has
      // no dataset, and a marker must never be the thing that stops onload from
      // being wired — that would break the load path it exists to protect.
      if (s.dataset) s.dataset.apexLazy = "1";
      const fail = (message) => {
        s.remove?.();   // repeated offline scans must not accumulate failed scripts in head
        loading = null;
        reject(new Error(message));
      };
      s.onload = () => {
        if (typeof jsQR !== "undefined") { resolve(true); return; }
        // A syntactically valid response can still fail to register the global
        // (a corrupt cache entry, an HTML error page, or a policy-stripped
        // script). Do not memoise that rejection forever: a later attempt may
        // arrive after the cache/network has recovered.
        fail("decoder loaded but did not register");
      };
      s.onerror = () => fail("could not load the QR reader");
      document.head.appendChild(s);
    });
    return loading;
  }

  function create() {
    let stream = null;
    let timer = null;
    let video = null;
    let canvas = null;
    let ctx = null;
    let onCode = null;
    let stopped = true;
    let generation = 0;
    let detector = null;              // BarcodeDetector when the platform has one
    let detecting = false;            // one detect() in flight at a time
    let detectFails = 0;              // consecutive detect() rejections this scan
    let fallbackTried = false;        // at most one jsQR swap per scan
    let detectTimer = null;           // the in-flight detect()'s timeout

    // Build the jsQR canvas once; false when the page cannot give a 2D context.
    function ensureCanvas() {
      if (!canvas) {
        canvas = document.createElement("canvas");
        ctx = canvas.getContext("2d", { willReadFrequently: true });
      }
      return !!ctx;
    }

    // The platform detector kept rejecting: swap to jsQR mid-scan. tick() skips
    // decoding while the script loads (detector null, jsQR still undefined).
    // A load or canvas failure restores the detector (the scan keeps its camera
    // and the old behaviour) and is not retried this scan: an offline page must
    // not re-inject the script and re-log every ~1.2 s.
    function fallBackToJsQR(gen) {
      const failed = detector;
      detector = null;
      fallbackTried = true;
      const restore = () => {
        if (stopped || gen !== generation) return;
        detector = failed;
        Log.warn("net", "scan detector fallback failed");
      };
      loadDecoder().then(() => {
        if (stopped || gen !== generation) return;
        if (!ensureCanvas()) { restore(); return; }
        Log.warn("net", "scan detector fallback");
      }, restore);
    }

    function stopTracks(s) {
      if (!s) return;
      try { s.getTracks().forEach((t) => t.stop()); } catch (e) { /* a stopped stream has no remaining camera ownership */ }
    }

    function stop() {
      const wasLive = !stopped && !!stream;
      generation++;
      stopped = true;
      detecting = false;   // an in-flight BarcodeDetector.detect() must not leave the gate stuck
      if (detectTimer != null) { clearTimeout(detectTimer); detectTimer = null; }
      clearInterval(timer);
      timer = null;
      if (stream) {
        stopTracks(stream);
        stream = null;
      }
      if (video) { try { video.srcObject = null; } catch (e) { /* element already detached */ } video = null; }
      onCode = null;
      detector = null;
      if (wasLive) Log.info("net", "scan stop");
    }

    // A decode that lands after stop() — the platform detect() is async and a
    // camera can be cut mid-frame — must deliver nothing and touch nothing.
    function found(gen, text) {
      if (stopped || gen !== generation || !onCode || !text) return;
      const fn = onCode;
      stop();
      fn(text);
    }

    function tick() {
      if (stopped || !video || !onCode) return;
      const w = video.videoWidth, h = video.videoHeight;
      if (!w || !h) return;                     // first frames arrive with no size
      if (detector) {
        if (detecting) return;                  // never stack detect() calls
        detecting = true;
        const gen = generation, activeDetector = detector, activeVideo = video;
        // Race the call against a timer: a hung detect() loses and its late
        // result is dropped by the race itself, never delivered.
        let hungTimer = null;
        const hung = new Promise((_, reject) => {
          hungTimer = detectTimer = setTimeout(() => reject(new Error("detect timeout")), DETECT_TIMEOUT_MS);
        });
        const settle = () => {
          clearTimeout(hungTimer);
          if (detectTimer === hungTimer) detectTimer = null;
        };
        Promise.race([Promise.resolve().then(() => {
          if (stopped || gen !== generation) return null;
          return activeDetector.detect(activeVideo);
        }), hung]).then((codes) => {
          settle();
          // A stopped scan may settle after its replacement has started a new
          // detect(). Only that replacement may release its in-flight guard.
          if (stopped || gen !== generation) return;
          detecting = false;
          detectFails = 0;
          const hit = Array.isArray(codes) && codes.find((c) => c && c.rawValue);
          if (hit) found(gen, hit.rawValue);
        }, () => {
          // One throw (or timeout) is not a scan failure; a run of them is a dead detector.
          settle();
          if (gen !== generation) return;
          detecting = false;
          if (stopped || detector !== activeDetector) return;
          if (++detectFails >= DETECT_FAILS_BEFORE_FALLBACK && !fallbackTried) fallBackToJsQR(gen);
        });
        return;
      }
      if (!ctx || typeof jsQR === "undefined") return;   // mid-fallback: decoder still loading
      const scale = Math.min(1, MAX_EDGE / Math.max(w, h));
      const cw = Math.max(1, Math.round(w * scale));
      const ch = Math.max(1, Math.round(h * scale));
      if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
      ctx.drawImage(video, 0, 0, cw, ch);
      let img;
      try { img = ctx.getImageData(0, 0, cw, ch); } catch (e) { return; }   // tainted canvas
      let out = null;
      try { out = jsQR(img.data, cw, ch, { inversionAttempts: "dontInvert" }); }
      catch (e) { return; }                     // a decoder throw is not a scan failure
      if (!out || !out.data) return;
      found(generation, out.data);
    }

    // videoEl must already be in the DOM and playsinline — see the header.
    // Returns {ok:true} or {ok:false, error, message}: a refused camera is an
    // ordinary outcome (the player said no) and the caller falls back to paste.
    async function start(videoEl, cb) {
      stop();
      const attempt = generation;
      const cancelled = () => NetBytes.ERR(NetBytes.CODE.CANCELLED, "Camera scan cancelled.");
      if (!supported()) {
        Log.info("net", "scan unsupported");
        return NetBytes.ERR(NetBytes.CODE.UNSUPPORTED,
                 "This browser cannot use the camera, so paste the code instead.");
      }
      const platform = await platformDetector();
      if (attempt !== generation) return cancelled();
      if (!platform) {
        try { await loadDecoder(); }
        catch (e) {
          if (attempt !== generation) return cancelled();
          Log.warn("net", "scan fail no_decoder");
          return NetBytes.ERR(NetBytes.CODE.NO_DECODER,
                   "Could not load the QR reader — paste the code instead.");
        }
        if (attempt !== generation) return cancelled();
      }
      let nextStream = null;
      try {
        nextStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" },
                   width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
      } catch (e) {
        if (attempt !== generation) return cancelled();
        const denied = e && (e.name === "NotAllowedError" || e.name === "SecurityError");
        if (denied) Log.info("net", "scan denied");
        else Log.warn("net", "scan fail no_camera");
        return NetBytes.ERR(denied ? NetBytes.CODE.DENIED : NetBytes.CODE.NO_CAMERA,
          denied
            ? "Camera access was refused. Allow it, or paste the code instead."
            : "No camera available — paste the code instead.");
      }
      if (attempt !== generation) {
        stopTracks(nextStream);
        return cancelled();
      }
      stream = nextStream;
      stopped = false;
      video = videoEl;
      onCode = cb;
      detector = platform;
      detecting = false;
      detectFails = 0;
      fallbackTried = false;
      if (!platform && !ensureCanvas()) {
        stop();
        Log.warn("net", "scan fail no_canvas");
        return NetBytes.ERR(NetBytes.CODE.NO_CANVAS, "Could not start the QR reader — paste the code instead.");
      }
      video.srcObject = stream;
      video.setAttribute("playsinline", "");    // or iOS takes over the whole screen
      video.muted = true;
      try { await video.play(); } catch (e) { /* autoplay policy; frames still arrive */ }
      if (attempt !== generation) {
        return cancelled();
      }
      timer = setInterval(tick, DECODE_EVERY_MS);
      Log.info("net", "scan start" + (platform ? " (BarcodeDetector)" : " (jsQR)"));
      return { ok: true };
    }

    return { start, stop, active: () => !stopped, decoder: () => (stopped ? null : (detector ? "barcode" : "jsqr")) };
  }

  // VENDOR stays module-local (loadDecoder only).
  return { create, supported, platformDetector };
})();
Object.freeze(NetScan);
