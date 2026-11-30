// #7089 option-B probe: times the three phases of hud-layout.spec.js race() (first boot, reload boot with the
// combo's keys, race entry) for each steer x gears combo at 852x393, touch, SwiftShader. A probe, not a test.
// Serve the tree first (python3 -m http.server -b 127.0.0.1 3456), then: node <this file> [reps]
import { chromium } from "playwright";
const BASE = "http://127.0.0.1:3456/";
const REPS = Number(process.argv[2] || 2);
const PIN = () => { try {
  if (!localStorage.getItem("apex26.hudLayout")) localStorage.setItem("apex26.hudLayout", '{"v":4}');
  if (!localStorage.getItem("apex26.hudElements")) localStorage.setItem("apex26.hudElements", "{}");
  localStorage.setItem("apex26.textSize", '"normal"'); localStorage.setItem("apex26.uiContrast", '"off"');
  localStorage.setItem("apex26.homeScene", '"garage"'); localStorage.setItem("apex26.camMode", "3"); } catch (_) {} };
const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-webgpu",
  "--disable-background-timer-throttling", "--disable-renderer-backgrounding"] });
const rows = [];
const boot = (page) => page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: 90000 });
for (let rep = 0; rep < REPS; rep++) for (const steer of ["tilt", "buttons", "touch"]) for (const manual of [false, true]) {
  const ctx = await browser.newContext({ viewport: { width: 852, height: 393 }, hasTouch: true, baseURL: BASE });
  const page = await ctx.newPage();
  await page.addInitScript(PIN);
  const t = [performance.now()];
  await page.goto("/"); await boot(page); t.push(performance.now());
  await page.evaluate(([s, m]) => { localStorage.setItem("apex26.steerMode", JSON.stringify(s));
    localStorage.setItem("apex26.manual", JSON.stringify(m)); localStorage.setItem("apex26.radioChat", '"off"');
    localStorage.setItem("apex26.commentary", '"off"'); }, [steer, manual]);
  await page.reload(); await boot(page); t.push(performance.now());
  await page.evaluate(() => window.__apex.race("monza"));
  await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: 90000 });
  await page.evaluate(() => { window.__apex.go(); window.__apex.jump(0.1, 60, 0); }); t.push(performance.now());
  const r = { rep, combo: `${steer}/${manual ? "manual" : "auto"}`, boot1: (t[1] - t[0]) / 1e3, boot2: (t[2] - t[1]) / 1e3,
    entry: (t[3] - t[2]) / 1e3 };
  rows.push(r); console.log(JSON.stringify(r));
  await ctx.close();
}
await browser.close();
console.log("ROWS " + JSON.stringify(rows));
