// @ts-check
// CAREER mode: the save, the mode axes, the hub, and the isolation guarantees
// that keep Grand Prix and Time Trial untouched by a career existing.
// Split across career.spec.js / career-season.spec.js / career-hub.spec.js so
// select-specs can pack ~8-min legs (UI Survey owns further career work).
//
// DELIBERATELY ON THE VIRGIN-PAGE FIXTURE. Shared helpers: tests/helpers/career-boot.js
import { test, expect } from "@playwright/test";
import { LANDSCAPE, RACE_BUILD_MS, boot, armRace, selectPartCategory, startCareer, goRacing } from "../helpers/career-boot.js";

// Parallel so Playwright can schedule tests across workers. Default-mode
// describes are ONE shard group (Pages 37420997285: career 1/5 ran ~101 tests
// in ~22 min; shards 2–5 finished in ~40 s).
test.describe.configure({ mode: "parallel" });

test.describe.parallel("Career — mode", () => {
  test.use({ viewport: LANDSCAPE });

  test("flow/session replace the old booleans without changing their meaning", async ({ page }) => {
    await boot(page);
    const menu = await page.evaluate(() => window.__apex.info());
    expect(menu.flow).toBe("gp");
    expect(menu.session).toBe("race");
    expect(menu.seasonMode).toBe(false);
    expect(menu.timeTrial).toBe(false);
  });

  test("a career is a championship: seasonMode stays true inside one", async ({ page }) => {
    await boot(page);
    await startCareer(page);
    const info = await page.evaluate(() => window.__apex.info());
    expect(info.flow).toBe("career");
    expect(info.seasonMode).toBe(true);   // the derived view — career runs a calendar
    expect(info.timeTrial).toBe(false);
    expect(info.career).toBe(true);
  });

  test("leaving a career for a Grand Prix clears the flow", async ({ page }) => {
    await boot(page);
    await startCareer(page);
    await page.locator("#cr-back").click();
    await page.locator("#mb-race").click();
    const info = await page.evaluate(() => window.__apex.info());
    expect(info.flow).toBe("gp");
    expect(info.seasonMode).toBe(false);
  });
});

// ── the save ─────────────────────────────────────────────────────────────────

test.describe.parallel("Career — save", () => {
  test.use({ viewport: LANDSCAPE });

  test("starting a career writes a versioned save", async ({ page }) => {
    await boot(page);
    await startCareer(page);
    // Driver slot 0 — the two modes keep separate sets of three keys each.
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("apex26.career.driver.0")));
    expect(saved.v).toBe(5);   // CAREER_V (v5: #13577 media after #13586 talks v4)
    expect(saved.talks).toBeNull();
    expect(saved.mediaRound).toBeNull();
    expect(saved.flavour).toBe("driver");
    expect(saved.team).toBe("haas");
    expect(saved.year).toBe(2026);
    expect(saved.season.round).toBe(0);
    expect(saved.money).toBeGreaterThan(0);
    expect(saved.deal.left).toBe(1);            // the first contract is always one season
    expect(saved.owned.length).toBeGreaterThan(0);   // seeded with the team's factory car
  });

  test("the save survives a reload and the button offers to continue", async ({ page }) => {
    await boot(page);
    await startCareer(page);
    const before = await page.evaluate(() => window.__apex.careerState());
    await page.reload();
    await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: RACE_BUILD_MS });
    const after = await page.evaluate(() => window.__apex.careerState());
    expect(after.team).toBe(before.team);
    expect(after.money).toBe(before.money);
    // One door, always the same words — see the modes-screen block below.
    await expect(page.locator("#mb-career .mb-label")).toHaveText("CAREER MODES");
    await expect(page.locator("#mb-career-sub")).toContainText("HAAS");
  });

  test("a save with no version field migrates instead of being discarded", async ({ page }) => {
    // ALSO the single-save era's storage layout: this writes the old
    // `apex26.career` key, which now has to land in the DRIVER set's slot 0.
    await page.addInitScript(() => {
      localStorage.setItem("apex26.career", JSON.stringify({
        flavour: "driver", team: "williams", seat: 0, money: 500,
        // legacy: display-code point keys, and no `v`, `owned` or `driver`
        season: { round: 3, pts: { SAI: 12 }, teamPts: { williams: 12 } },
      }));
    });
    await boot(page);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("apex26.career.driver.0")));
    expect(saved.v).toBe(5);   // CAREER_V (v5: #13577 media after #13586 talks v4)
    expect(saved.talks).toBeNull();
    expect(saved.mediaRound).toBeNull();
    expect(saved.season.pts["williams:0"]).toBe(12);   // remapped onto the stable id
    expect(saved.season.pts.SAI).toBeUndefined();
    expect(Array.isArray(saved.owned)).toBe(true);
    expect(saved.driver.code).toBe("YOU");
    expect(saved.season.round).toBe(3);                // progress preserved
    // The legacy key is CLEARED, and stays cleared. migrateCareer() used to end
    // in store.set("career", …), so reading slot 0 wrote the save straight back
    // under the old name — a stale duplicate an older build would happily load.
    const legacy = await page.evaluate(() => JSON.parse(localStorage.getItem("apex26.career")));
    expect(legacy).toBeNull();
    await page.reload();
    await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: RACE_BUILD_MS });
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("apex26.career")))).toBeNull();
    expect(await page.evaluate(() => window.__apex.career().team)).toBe("williams");
  });

  test("migrating a career does NOT touch the standalone season save", async ({ page }) => {
    // The two championships have the same shape; the career one must never be
    // written back over apex26.season.
    await page.addInitScript(() => {
      localStorage.setItem("apex26.season", JSON.stringify({
        round: 7, pts: { "mclaren:0": 99 }, teamPts: { mclaren: 99 }, driverCodes: {},
      }));
      localStorage.setItem("apex26.career", JSON.stringify({
        flavour: "driver", team: "haas", seat: 1, money: 500,
        season: { round: 2, pts: { "haas:1": 4 }, teamPts: { haas: 4 } },
      }));
    });
    await boot(page);
    const season = await page.evaluate(() => JSON.parse(localStorage.getItem("apex26.season")));
    expect(season.round).toBe(7);
    expect(season.pts["mclaren:0"]).toBe(99);
  });

  // M1-18 (#3040): the restore-point history against a REAL IndexedDB, not the
  // transactional fake in tests/unit/save-durability.test.mjs. A readwrite
  // transaction aborted after its put succeeded must roll the put back (the
  // engine's rollback), keep the prior point, and report the capture as not
  // durable. No wall-clock waits: every step awaits the transaction's own events.
  test("an aborted history write rolls back and keeps the prior restore point", async ({ page }) => {
    await boot(page);
    const r = await page.evaluate(async () => {
      const DB = "apex26-restore-points";
      // Arm a one-shot abort on the next readwrite "slots" transaction: the put
      // succeeds inside it, then the transaction is aborted before it commits.
      let armed = false, injected = 0;
      const orig = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (names, mode, ...rest) {
        const tx = orig.call(this, names, mode, ...rest);
        if (armed && this.name === DB && mode === "readwrite") {
          armed = false;
          const objectStore = tx.objectStore.bind(tx);
          tx.objectStore = (n) => {
            const os = objectStore(n), put = os.put.bind(os);
            os.put = (v, ...a) => {
              const req = put(v, ...a);
              req.addEventListener("success", () => { injected++; tx.abort(); });
              return req;
            };
            return os;
          };
        }
        return tx;
      };
      const readRaw = () => new Promise((resolve, reject) => {
        const o = indexedDB.open(DB);
        o.onerror = () => reject(o.error);
        o.onsuccess = () => {
          const db = o.result, q = db.transaction("slots", "readonly").objectStore("slots").get("driver.2");
          q.onsuccess = () => { db.close(); resolve(q.result ? q.result.items.map((x) => JSON.parse(x.json).season.round) : []); };
          q.onerror = () => { db.close(); reject(q.error); };
        };
      });
      const save = (round) => ({ v: 1, flavour: "driver", year: 2026, team: "haas", money: 100 + round,
        season: { round, pts: {}, teamPts: {}, results: [] } });
      try {
        const P = CareerRestorePoints.create({ store: GameStore.store });
        const first = await P.capture("driver", 2, save(1), { reason: "round" });
        armed = true;
        const aborted = await P.capture("driver", 2, save(2), { reason: "round" });
        const afterAbort = await readRaw();
        const listed = (await P.list("driver", 2)).items.map((x) => x.summary.round);
        // Positive control: the same write with no injected abort lands.
        const control = await P.capture("driver", 2, save(3), { reason: "round" });
        const afterControl = await readRaw();
        return { first, aborted, injected, afterAbort, listed, control, afterControl };
      } finally {
        IDBDatabase.prototype.transaction = orig;
      }
    });
    expect(r.first.durable, "the first point commits").toBe(true);
    expect(r.injected, "the abort fired after a successful put").toBe(1);
    expect(r.aborted.durable, "an aborted write is reported as not durable").toBe(false);
    expect(r.afterAbort, "the engine rolled the put back: only the prior point is on disk").toEqual([1]);
    expect(r.listed, "the history API sees the same").toEqual([1]);
    expect(r.control.durable, "positive control: an unaborted write commits").toBe(true);
    expect(r.afterControl, "and lands on disk ahead of the prior point").toEqual([3, 1]);
  });
});

// ── isolation: a career must not change free play ────────────────────────────

test.describe.parallel("Career — isolation", () => {
  test.use({ viewport: LANDSCAPE });

  test("the career garage is a separate build from the free-play one", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("apex26.parts.haas", JSON.stringify({ engine: "stock", aero: "low" }));
    });
    await boot(page);
    await startCareer(page, { teamId: "haas", seat: 1, seed: 1 });
    // Fit a part THROUGH THE CAREER GARAGE, so the career save path really runs.
    // (Assigning c.fitted.aero on the in-memory object and then reading
    // localStorage proved nothing: no save path ran, either build.)
    await page.evaluate(() => window.__apex.careerMoney(99999));
    await page.evaluate(() => document.getElementById("cr-garage").click());
    await expect(page.locator("#carsetup")).toBeVisible();
    await selectPartCategory(page);
    const row = await page.evaluate(() => {
      const r = document.querySelector("#cs-options .cs-opt.locked");
      return r ? { id: r.dataset.csOpt, cat: r.dataset.csCat } : null;
    });
    expect(row, "the career garage offers a part to research and fit").not.toBeNull();
    const click = (r) => page.evaluate((x) => document.querySelector(`.cs-opt[data-cs-opt="${x.id}"]`).click(), r);
    await click(row);                                   // research it
    if (await page.evaluate((r) => window.__apex.career().fitted[r.cat] !== r.id, row)) await click(row);   // then fit it
    const after = await page.evaluate((r) => ({
      fitted: window.__apex.career().fitted[r.cat],
      saved: (JSON.parse(localStorage.getItem("apex26.career.driver.0") || "null") || {}).fitted,
      free: JSON.parse(localStorage.getItem("apex26.parts.haas")),
    }), row);
    expect(after.fitted, "the career build took the part").toBe(row.id);
    expect(after.saved && after.saved[row.cat], "the career SAVE took the part").toBe(row.id);
    expect(after.free).toEqual({ engine: "stock", aero: "low" });   // untouched by the career build
  });

  test("career team development does not reach a Grand Prix", async ({ page }) => {
    // Same double-grid-build cost as its sibling below, and the same budget
    // problem one step earlier: MEASURED 98.5 s alone on an idle box, which
    // clears the 120 s default with almost nothing to spare — and it duly
    // failed at 102.8 s inside a `modes` run with the box at loadavg 4-5,
    // on `locator.click: Timeout 60000ms`, never reaching an assertion.
    // A guard that only holds while the machine is quiet is not a guard.
    // test.slow() triples the budget rather than hiding the cost.
    test.slow();
    // The save is loaded at boot and stays loaded, so this is the guard that its
    // RULES stay switched off outside career. tierV is the one number career
    // development moves, so read it per car directly rather than inferring it
    // from lap positions (which also move when the career changes your team).
    const tierVs = async () => {
      await armRace(page, () => { window.__apex.seed(99); window.__apex.race("monza"); });
      return page.evaluate(() => {
        const out = {};
        for (let i = 0; i < 24; i++) {
          const c = window.__apex.carAt(i);
          if (!c) break;
          out[c.team + ":" + c.seat] = c.tierV;
        }
        return out;
      });
    };
    await boot(page);
    const before = await tierVs();
    // Give the career development big enough that any leak is unmissable.
    await page.evaluate(() => {
      window.__apex.career({ teamId: "haas", seat: 1, seed: 7 });
      const c = window.__apex.career();
      c.tdev.mercedes = 8; c.tdev.haas = -8;
    });
    await page.locator("#cr-back").click();
    const after = await tierVs();
    expect(after).toEqual(before);
  });

  test("…but it DOES reach the career itself", async ({ page }) => {
    // MEASURED 2026-09-16, alone on an otherwise idle box: 132.1 s at the
    // then-deploy tip and 145.8 s one commit later — i.e. it exceeds the file's
    // 120 s default even with nothing else running, and it fails as
    // "Test timeout of 120000ms exceeded" with no assertion ever reached,
    // which reads as a career-development regression and is not one.
    // The cost is inherent: mercTierV() goes racing through the hub, so this
    // test pays for TWO full boots and TWO full 11-team grid builds either side
    // of a page reload — the apex-logs show it still building cars at 61.8 s.
    // The reload is what gives the second measurement a clean career, so
    // removing it would gut the isolation this test exists to prove.
    // test.slow() triples the budget rather than hiding the cost.
    test.slow();
    // The other half of the same guarantee: inside a career the development is
    // real, or the whole progression arc is cosmetic.
    //
    // MEASURED AGAINST ITSELF, not against a literal. This read
    // `expect(merc).toBeGreaterThan(1)` with the note "TIER_V[0] is 1.0" — and
    // TIER_V[0] is 0.9695. It is a PACE TUNING TABLE and it was retuned, so the
    // premise went stale and the spec failed on a car whose development was
    // working perfectly: the observed 0.98889 is exactly 0.9695 × (1 + 8 ×
    // TDEV_TO_PACE), i.e. the development applied, in full. Same failure shape
    // as the hardcoded track fraction in sliders.spec.js — an absolute number
    // standing in for a relationship.
    const mercTierV = async () => {
      await goRacing(page);
      return page.evaluate(() => {
        for (let i = 0; i < 24; i++) {
          const c = window.__apex.carAt(i);
          if (c && c.team === "mercedes") return c.tierV;
        }
        return null;
      });
    };
    await boot(page);
    // Go racing through the hub — __apex.race() is explicitly a Grand Prix and
    // would switch the flow back to gp.
    await page.evaluate(() => window.__apex.career({ teamId: "haas", seat: 1, seed: 7 }));
    const plain = await mercTierV();
    expect(plain, "no mercedes car on the grid").not.toBeNull();

    await page.goto("/");
    await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: RACE_BUILD_MS });
    await page.evaluate(() => {
      window.__apex.career({ teamId: "haas", seat: 1, seed: 7 });
      window.__apex.career().tdev.mercedes = 8;
    });
    const developed = await mercTierV();
    expect(developed).not.toBeNull();
    expect(developed).toBeGreaterThan(plain);   // +8 dev makes the car faster, whatever the table says
  });

  // The three guards below all cover the same class of mistake: gating on "a
  // career SAVE exists" instead of "career rules apply now". The save is loaded
  // at boot so the title can offer CONTINUE, so `Career.data()`/`Career.active()`
  // are truthy in every mode for anyone who has ever started one.

  test("a Grand Prix garage writes to free play, not into the career save", async ({ page }) => {
    // getTeamParts/saveTeamParts used to branch on Career.data(). Fitting a part
    // in a GP garage for the career's own team therefore wrote career.fitted —
    // and setup-ui correctly treats a GP garage as free play (FREE BUILD, the
    // flat 780 cr cap, no R&D lock), so the career car could be maxed out for
    // nothing. Driven through the REAL garage, because the funnel is the thing
    // under test: writing localStorage directly would pass either way.
    await boot(page);
    await startCareer(page, { teamId: "haas", seat: 1, seed: 11 });
    // Leaving the hub drops back to flow "gp" and hands the stored free-play seat
    // back (#14960). Store the career's own team there: a free-play garage on
    // that team is the exact situation the bug needed.
    await page.evaluate(() => {
      GameStore.store.set("team", Teams.LIST.findIndex((t) => t.id === "haas"));
      GameStore.store.set("driver", 1);
    });
    await page.locator("#cr-back").click();
    const fittedBefore = await page.evaluate(() => JSON.stringify(window.__apex.career().fitted));
    await page.evaluate(() => document.getElementById("mb-garage").click());
    await expect(page.locator("#carsetup")).toBeVisible();
    await expect(page.locator("#cs-team")).toContainText(/haas/i);   // the guard bites only on the career's team
    await selectPartCategory(page);
    const picked = await page.evaluate(() => {
      // Any row that is not the one already fitted, so the click is a real change.
      const rows = [...document.querySelectorAll("#cs-options .cs-opt")];
      const row = rows.reverse().find((r) => !r.classList.contains("active"));
      if (!row) return null;
      row.click();
      return row.dataset.csOpt;
    });
    expect(picked).not.toBeNull();
    const after = await page.evaluate(() => ({
      fitted: JSON.stringify(window.__apex.career().fitted),
      free: JSON.parse(localStorage.getItem("apex26.parts.haas") || "null"),
      flow: window.__apex.info().flow,
    }));
    expect(after.flow).toBe("gp");
    expect(after.fitted).toBe(fittedBefore);                    // the save is untouched
    expect(after.free).not.toBeNull();                          // free play took the write
    expect(Object.values(after.free)).toContain(picked);
  });

  test("a Grand Prix grid does not depend on which career is on the device", async ({ page }) => {
    // Quali seeded its field off Career.rnd() (career.seed) at Career.round(),
    // neither of which is inCareer()-gated — so the same sim seed gave a
    // different grid depending on a save the Grand Prix has nothing to do with.
    const gridFor = async (careerOpts) => {
      await armRace(page, (o) => {
        if (o) window.__apex.career(o); else window.__apex.careerReset();
        window.__apex.seed(1234);
        window.__apex.race("monza");
      }, careerOpts);
      return page.evaluate(() => {
        const q = window.__apex.qualiSim();
        return (q && q.rows ? q.rows : q || []).map((r) => r.code).join(",");
      });
    };

    await boot(page);
    const noCareer = await gridFor(null);
    const careerA = await gridFor({ teamId: "haas", seat: 1, seed: 4242 });
    const careerB = await gridFor({ teamId: "williams", seat: 0, seed: 99 });
    expect(noCareer.length).toBeGreaterThan(0);
    expect(careerA).toBe(noCareer);
    expect(careerB).toBe(noCareer);
  });
});

// ── the hub ──────────────────────────────────────────────────────────────────

test.describe.parallel("Career — hub", () => {
  test.use({ viewport: LANDSCAPE });

  test("with no save the screen offers a new career; starting one opens the hub", async ({ page }) => {
    await boot(page);
    await page.locator("#mb-career").click();
    await expect(page.locator("#career")).toBeVisible();
    // CAREER MODES first now; an empty driver slot is what opens the form.
    await page.locator("#cr-left .cr-slot").nth(0).locator(".cr-slot-main").click();
    await expect(page.locator("#cr-title")).toHaveText("NEW CAREER");
    await expect(page.locator("#cr-go")).toHaveText("START CAREER");
    // Only teams that would actually sign a rookie are offered.
    const tiles = page.locator(".cr-teamtile");
    expect(await tiles.count()).toBeGreaterThan(2);
    await page.locator("#cr-go").click();
    await expect(page.locator("#cr-title")).toHaveText("CAREER 2026");
    await expect(page.locator("#cr-go")).toHaveText("GO RACING");
  });

  for (const viewport of [LANDSCAPE, { width: 390, height: 844 }]) test(`NEW CAREER validation reveals its field and error at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await boot(page);
    await page.locator("#mb-career").click();
    await page.locator("#cr-left .cr-slot").nth(0).locator(".cr-slot-main").click();
    const fields = page.locator("#cr-right .cr-input");
    const assertError = async (/** @type {import("@playwright/test").Locator} */ input, /** @type {string} */ id) => {
      await expect(input).toBeFocused();
      await expect(input).toHaveAttribute("aria-describedby", id);
      const note = page.locator("#" + id);
      await expect(note).toHaveAttribute("role", "alert");
      expect(await note.evaluate((n) => !n.closest("label") && n.previousElementSibling && n.previousElementSibling.tagName === "LABEL")).toBe(true);
      expect(await input.evaluate((field) => {
        const note = document.getElementById(field.getAttribute("aria-describedby") || "");
        if (!note) return false;
        const a = field.getBoundingClientRect(), b = note.getBoundingClientRect();
        let top = 0, bottom = innerHeight, left = 0, right = innerWidth;
        for (let p = field.parentElement; p; p = p.parentElement) {
          const s = getComputedStyle(p), r = p.getBoundingClientRect();
          if (/auto|scroll|hidden|clip/.test(s.overflowY)) { top = Math.max(top, r.top + (parseFloat(s.getPropertyValue("--sfade-t")) || 0) * (r.height / (p.offsetHeight || r.height))); bottom = Math.min(bottom, r.bottom - (parseFloat(s.getPropertyValue("--sfade-b")) || 0) * (r.height / (p.offsetHeight || r.height))); }
          if (/auto|scroll|hidden|clip/.test(s.overflowX)) { left = Math.max(left, r.left); right = Math.min(right, r.right); }
        }
        const foot = document.getElementById("cr-foot").getBoundingClientRect();
        bottom = Math.min(bottom, foot.top);
        return Math.min(a.top, b.top) >= top - 1 && Math.max(a.bottom, b.bottom) <= bottom + 1 && Math.min(a.left, b.left) >= left - 1 && Math.max(a.right, b.right) <= right + 1;
      }), "invalid field and its description must both clear the viewport, clip edges, scroll fade and footer").toBe(true);
    };
    await fields.nth(0).fill("");
    await fields.nth(1).fill("");
    await page.locator("#cr-go").click();
    await assertError(fields.nth(0), "cr-error-name");
    await expect(fields.nth(1)).toHaveValue("");
    await fields.nth(0).fill("Number Test");
    await page.locator("#cr-go").click();
    await assertError(fields.nth(1), "cr-error-code");
    await expect(fields.nth(0)).toHaveValue("Number Test");
    await fields.nth(1).fill("NUM");
    const number = page.locator('#cr-right input[type="number"]');
    for (const value of ["1e2", "1.5", "100", "0", ""]) {
      await number.fill(value);
      await page.locator("#cr-go").click();
      await expect(page.locator("#cr-title")).toHaveText("NEW CAREER");
      await expect(number).toHaveAttribute("aria-invalid", "true");
      await assertError(number, "cr-error-num");
      await expect(fields.nth(0)).toHaveValue("Number Test");
      await expect(fields.nth(1)).toHaveValue("NUM");
      await expect(page.locator("#cr-right")).toContainText("Number must be 1–99");
      expect(await page.evaluate(() => localStorage.getItem("apex26.career.driver.0"))).toBeNull();
    }
    // Scientific notation is accepted only as its complete, in-range integer.
    await number.fill("4e1");
    await page.locator("#cr-go").click();
    await expect(page.locator("#cr-title")).toHaveText("CAREER 2026");
    const savedNumber = () => page.evaluate(() => JSON.parse(localStorage.getItem("apex26.career.driver.0")).driver.num);
    expect(await savedNumber()).toBe(40);
    await page.reload();
    expect(await savedNumber()).toBe(40);
  });

  test("the hub reports balance, reputation and the round", async ({ page }) => {
    await boot(page);
    await startCareer(page);
    await expect(page.locator("#career")).toBeVisible();
    const meters = await page.locator(".cr-meter-lbl").allTextContents();
    expect(meters).toEqual(["BALANCE", "REPUTATION", "ROUND"]);
    // The career's own calendar length (2026 REAL: 23; the 24-ROUND list: 24).
    const rounds = await page.evaluate(() => window.__apex.careerState().rounds);
    await expect(page.locator("#cr-meters")).toContainText("1 / " + rounds);
  });

  test("the hub replaces #select — GO RACING goes straight to race settings", async ({ page }) => {
    await boot(page);
    await startCareer(page);
    await page.locator("#cr-go").click();
    await expect(page.locator("#race-settings")).toBeVisible();
    await expect(page.locator("#select")).toBeHidden();
    // …and cancelling comes back to the hub, not to #select.
    await page.locator("#rs-cancel").click();
    await expect(page.locator("#career")).toBeVisible();
    await expect(page.locator("#select")).toBeHidden();
  });

  test("the garage returns to the hub rather than the select screen", async ({ page }) => {
    await boot(page);
    await startCareer(page);
    await page.locator("#cr-garage").click();
    await expect(page.locator("#carsetup")).toBeVisible();
    await page.locator("#cs-done").click();
    await expect(page.locator("#career")).toBeVisible();
    await expect(page.locator("#select")).toBeHidden();
  });

  test("#15754: both paid upgrade cards show their name on a phone, either way up", async ({ page }) => {
    const PHONE = [{ width: 852, height: 393 }, { width: 393, height: 852 }];
    await page.setViewportSize(PHONE[0]);
    await boot(page);
    await startCareer(page);
    for (const vp of PHONE) {
      await page.setViewportSize(vp);
      await expect(page.locator("#cr-facility").getByText("Upgrade the factory")).toBeVisible();
      await expect(page.locator("#cr-budget").getByText("Raise the fitted cap")).toBeVisible();
      if (vp.height === 393) await expect(page.locator("#cr-history .cr-record-line")).toBeHidden();   // the plain cards stay short
    }
    await page.setViewportSize(PHONE[0]);
    await page.evaluate(() => {
      window.__apex.career({ flavour: "myteam", hire: "NKM", seed: 4242 });
      const hire = Career.data().roster[0];
      hire.left = 0;
      hire.pending = { kind: "renew", ask: hire.salary + Career.HIRE_MIN };
      Career.save();
      window.__apex.career(true);
    });
    await expect(page.locator("#cr-rehire").getByText(/^Keep /)).toBeVisible();
  });
});

// ── a race weekend ───────────────────────────────────────────────────────────

test.describe.parallel("Career — a round", () => {
  test.use({ viewport: LANDSCAPE });

  test("finishing a round pays out, advances the calendar and returns to the hub", async ({ page }) => {
    await boot(page);
    await startCareer(page);
    const money0 = await page.evaluate(() => window.__apex.careerState().money);

    await goRacing(page);
    await page.evaluate(() => window.__apex.park(0.9));
    await page.evaluate(() => window.__apex.finishRace());
    await expect(page.locator("#results")).toBeVisible({ timeout: 5000 });

    const st = await page.evaluate(() => window.__apex.careerState());
    expect(st.round).toBe(1);                 // the calendar moved on
    expect(st.money).toBeGreaterThan(money0); // prize + salary landed

    // NEXT takes you back to the hub, not straight into the next race.
    await page.locator("#res-next").click();
    await expect(page.locator("#career")).toBeVisible();
    await expect(page.locator("#cr-meters")).toContainText("2 / " + st.rounds);   // the save's calendar length
    // F1 (RUNTIME-HUNT-MODES-2026-11-25): on CI's software raster quitToMenu defers its tail, whose
    // setFlow("gp") landed after the hub opened: GO RACING then ran a one-off GP (START RACE, no money).
    // Wait for that deferred tail to finish (quitRenderHold drops at its endQuit), then the hub must still race the scored round.
    await page.waitForFunction(() => typeof MenuTeardown === "undefined" || !MenuTeardown.quitRenderHold(), null, { polling: 50, timeout: 5000 });
    expect(await page.evaluate(() => window.__apex.info().flow)).toBe("career");
    await page.locator("#cr-go").click();
    await expect(page.locator("#rs-go")).toContainText("START QUALIFYING");
  });

  test("the player takes the contracted seat on the grid", async ({ page }) => {
    await boot(page);
    await startCareer(page, { teamId: "haas", seat: 1, code: "ZZZ", name: "Test Driver", seed: 3 });
    await goRacing(page);
    const grid = await page.evaluate(() => window.__apex.fieldState().map((c) => c.code));
    expect(grid).toContain("ZZZ");
    expect(grid).not.toContain("BEA");   // the driver you replaced
    expect(grid).toContain("OCO");       // your team-mate stays
  });
});

// ── driver ratings ───────────────────────────────────────────────────────────
// Ratings apply in EVERY mode, so most of these run in a plain Grand Prix.

test.describe.parallel("Driver ratings", () => {
  test.use({ viewport: LANDSCAPE });

  const skills = async (page) => {
    await armRace(page, () => { window.__apex.seed(5); window.__apex.race("monza"); });
    return page.evaluate(() => {
      const out = [];
      for (let i = 0; i < 24; i++) {
        const c = window.__apex.carAt(i);
        if (!c) break;
        out.push(c.code + ":" + c.skill);
      }
      return out;
    });
  };

  test("the same seed produces the same grid — the RNG stream is unchanged", async ({ page }) => {
    // driverSkill() must draw simRnd() unconditionally. If the draw ever moves
    // inside a branch, the stream position after makeCars() shifts and every
    // seeded spec in the suite starts lying. This is that guard.
    await boot(page);
    const a = await skills(page);
    const b = await skills(page);
    expect(b).toEqual(a);
    expect(a.length).toBeGreaterThan(20);
  });

  test("ratings differentiate the field, fastest to slowest", async ({ page }) => {
    await boot(page);
    await armRace(page, () => { window.__apex.seed(5); window.__apex.race("monza"); });
    const grid = await page.evaluate(() => {
      const g = [];
      for (let i = 0; i < 24; i++) { const c = window.__apex.carAt(i); if (!c) break; g.push(c); }
      return g.map((c) => ({ code: c.code, skill: c.skill }));
    });
    const by = (c) => grid.find((x) => x.code === c);
    expect(by("VER").skill).toBeGreaterThan(by("LIN").skill);
    expect(by("VER").skill).toBeGreaterThan(by("STR").skill);
    // …but the spread stays narrow enough that the CAR still dominates: the whole
    // field sits inside the band the old random roll used.
    const all = grid.map((c) => c.skill);
    expect(Math.min(...all)).toBeGreaterThanOrEqual(0.9);
    expect(Math.max(...all)).toBeLessThanOrEqual(1.0);
  });

  test("consistency is a variance axis, not a speed one", async ({ page }) => {
    await boot(page);
    const r = await page.evaluate(() => ({
      ver: window.__apex.ratings("VER"), lin: window.__apex.ratings("LIN"),
    }));
    expect(r.ver.consistency).toBeGreaterThan(r.lin.consistency);
    expect(r.ver.pace).toBeGreaterThan(r.lin.pace);
    expect(r.ver.overall).toBeGreaterThan(r.lin.overall);
  });

  test("an unknown driver code still resolves to a full rating", async ({ page }) => {
    await boot(page);
    const r = await page.evaluate(() => window.__apex.ratings("ZZZ"));
    for (const k of ["pace", "craft", "awareness", "consistency", "experience"]) {
      expect(Number.isFinite(r[k])).toBe(true);
      expect(r[k]).toBeGreaterThan(0);
      expect(r[k]).toBeLessThanOrEqual(100);
    }
  });

  test("career development moves a rating inside the career, not outside it", async ({ page }) => {
    await boot(page);
    const gpBefore = await page.evaluate(() => window.__apex.ratings("OCO").pace);
    await page.evaluate(() => {
      window.__apex.career({ teamId: "haas", seat: 1, seed: 11 });
      window.__apex.career().dev["haas:0"] = { pace: 9 };   // OCO is haas seat 0
    });
    // Inside the career the delta is live…
    await goRacing(page);
    const inCareer = await page.evaluate(() => {
      for (let i = 0; i < 24; i++) {
        const c = window.__apex.carAt(i);
        if (c && c.code === "OCO") return c.ratings.pace;
      }
      return null;
    });
    expect(inCareer).toBe(gpBefore + 9);

    // …and gone again in a Grand Prix, which never inherits career development.
    await armRace(page, () => window.__apex.race("monza"));
    const gpAfter = await page.evaluate(() => {
      for (let i = 0; i < 24; i++) {
        const c = window.__apex.carAt(i);
        if (c && c.code === "OCO") return c.ratings.pace;
      }
      return null;
    });
    expect(gpAfter).toBe(gpBefore);
  });
});

// ── the garage as an R&D tree (phase 4) ──────────────────────────────────────

test.describe.parallel("Career — the garage", () => {
  test.use({ viewport: LANDSCAPE });

  // The garage is opened from the hub, and its rows are rebuilt on every mutation.
  // Open the garage AND land on a PART category. The garage opens on whatever
  // `garageTab` says and its default is "team" — and TEAM, LIVERY and TUNE are
  // pseudo-categories that build their own panes and return before any
  // `.cs-opt` row is made (js/garage/setup-sheet.js PSEUDO_CATS). So a spec
  // that opens the garage and looks for a locked PART row finds an empty pane
  // and reads null, which is what these three did — not a timing problem and
  // not a renamed class, just the wrong tab.
  //
  // Picks the first catalog category that actually HAS a researchable option,
  // rather than naming one: a category whose rows are all cost-0 would have no
  // locked row either, and hardcoding "engine" would rot the same way the
  // hardcoded track fraction did in sliders.spec.js.
  async function openGarage(page) {
    await page.evaluate(() => document.getElementById("cr-garage").click());
    await expect(page.locator("#carsetup")).toBeVisible();
    await selectPartCategory(page);
  }
  // The first unowned row in the open category, or null. Rows are <button>s, and
  // the canvas renders behind the sheet, so click through evaluate() — Playwright's
  // actionability check can spin on a live-rendering page (see menu-survey.spec.js).
  const firstLocked = () => {
    const r = document.querySelector("#cs-options .cs-opt.locked");
    return r ? { id: r.dataset.csOpt, cat: r.dataset.csCat, cost: r.querySelector(".cs-opt-cost").innerText } : null;
  };

  test("FREE BUILD is hidden in career and offered outside it", async ({ page }) => {
    // In-page clicks: the game canvas renders continuously behind these sheets and
    // Playwright's actionability check can spin on it (see menu-survey.spec.js).
    const tap = (id) => page.evaluate((i) => document.getElementById(i).click(), id);
    await boot(page);
    await tap("mb-race");
    await tap("sel-car");
    await expect(page.locator("#carsetup")).toBeVisible();
    await expect(page.locator("#cs-unlimited")).toBeVisible();
    await tap("cs-done");
    await tap("rs-cancel");   // DONE lands on RACE SETTINGS now; back out to the menu

    await startCareer(page);
    await tap("cr-garage");
    await expect(page.locator("#carsetup")).toBeVisible();
    // An unlimited-budget cheat would hand away the economy the mode is built on.
    await expect(page.locator("#cs-unlimited")).toBeHidden();
  });

  test("the header reports the balance and the fitted cap, not the flat budget", async ({ page }) => {
    await boot(page);
    await startCareer(page);
    await openGarage(page);
    const txt = await page.locator("#cs-budget").innerText();
    expect(txt).toContain("BALANCE");
    expect(txt).toContain("FITTED");
    expect(txt).not.toContain("BUDGET:");
  });

  test("an unresearched part lists as locked, quoting a research price", async ({ page }) => {
    await boot(page);
    await startCareer(page);
    await openGarage(page);
    const row = await page.evaluate(firstLocked);
    expect(row).not.toBeNull();
    // A locked row quotes what BUYING costs, not what fitting would charge.
    expect(row.cost).toMatch(/RESEARCH/);
  });

  test("with no money a locked row refuses, and the car is unchanged", async ({ page }) => {
    await boot(page);
    await startCareer(page);
    await page.evaluate(() => window.__apex.careerMoney(0));
    await openGarage(page);
    const row = await page.evaluate(firstLocked);
    expect(row).not.toBeNull();
    const before = await page.evaluate((r) => JSON.stringify(window.__apex.career().fitted[r.cat]), row);
    await page.evaluate((r) => document.querySelector(`.cs-opt[data-cs-opt="${r.id}"]`).click(), row);
    const after = await page.evaluate((r) => JSON.stringify(window.__apex.career().fitted[r.cat]), row);
    expect(after).toBe(before);
    const owned = await page.evaluate((r) => window.__apex.career().owned.includes(r.id), row);
    expect(owned).toBe(false);
  });

  test("researching deducts exactly cost x RESEARCH_MULT and unlocks the part", async ({ page }) => {
    await boot(page);
    await startCareer(page);
    await page.evaluate(() => window.__apex.careerMoney(99999));
    await openGarage(page);
    const row = await page.evaluate(firstLocked);
    expect(row).not.toBeNull();
    const before = await page.evaluate(() => window.__apex.careerState().money);
    const price = await page.evaluate((r) => {
      const cat = Parts.CATALOG.find((c) => c.id === r.cat);
      return Career.researchCost(cat.options.find((o) => o.id === r.id));
    }, row);
    await page.evaluate((r) => document.querySelector(`.cs-opt[data-cs-opt="${r.id}"]`).click(), row);
    const after = await page.evaluate(() => window.__apex.careerState().money);
    expect(before - after).toBe(price);
    const owned = await page.evaluate((r) => window.__apex.career().owned.includes(r.id), row);
    expect(owned).toBe(true);
  });

  test("nothing the career garage does touches the free-play build", async ({ page }) => {
    // The isolation guarantee: getTeamParts/saveTeamParts branch on the career, so
    // your career car and your Grand Prix car for the same team never meet.
    await page.addInitScript(() => {
      localStorage.setItem("apex26.parts.haas", JSON.stringify({ engine: "stock", aero: "low" }));
    });
    await boot(page);
    await startCareer(page, { teamId: "haas", seat: 1, seed: 3 });
    await page.evaluate(() => window.__apex.careerMoney(99999));
    await openGarage(page);
    const row = await page.evaluate(firstLocked);
    if (row) await page.evaluate((r) => document.querySelector(`.cs-opt[data-cs-opt="${r.id}"]`).click(), row);
    const free = await page.evaluate(() => JSON.parse(localStorage.getItem("apex26.parts.haas")));
    expect(free).toEqual({ engine: "stock", aero: "low" });
  });
});

// ── MY TEAM (phase 6) ────────────────────────────────────────────────────────
// You own the eleventh team and drive one of its two cars. The other seat is a
// hire you pay for every round.

test.describe.parallel("Career — MY TEAM", () => {
  test.use({ viewport: LANDSCAPE });

  const startMyTeam = (page, opts) =>
    page.evaluate((o) => window.__apex.career(o),
      Object.assign({ flavour: "myteam", name: "Team Boss", code: "BOS", num: 8, seed: 55 }, opts || {}));

  test("the My Team garage swatch paints the active slot livery", async ({ page }) => {
    await boot(page);
    await page.evaluate(() => {
      GameStore.store.set("livery.custom.custom", [{ id: "gp-green", name: "GP green", c1: [0,1,0], c2: [0,0,0] }]);
      GameStore.store.set("livery.custom", "gp-green");
    });
    await startMyTeam(page);
    expect(await page.evaluate(() =>
      Career.setIdentityValue("livery.custom.custom", [{ id: "career-red", name: "Career red", c1: [1,0,0], c2: [0,0,0] }]) &&
      Career.setIdentityValue("livery.custom", "career-red"))).toBe(true);
    // Record the garage's FIRST build too: the card must be career-red the moment it opens,
    // whatever the pane parking below does.
    await page.evaluate(() => {
      const original = LiveryTex.paintSwatch, calls = window.__firstSwatch = [];
      LiveryTex.paintSwatch = function (ctx, crest, liv, ...rest) {
        calls.push({ canvas: ctx.canvas, id: liv.id, c1: liv.c1 });
        return original.call(this, ctx, crest, liv, ...rest);
      };
      window.__firstSwatchRestore = () => { LiveryTex.paintSwatch = original; };
    });
    await page.locator("#cr-garage").click();
    await expect(page.locator("#carsetup")).toBeVisible();
    // openSetup shows the sheet before its deferred DOM build completes.
    await expect(page.locator("#cs-tab-team")).toBeAttached({ timeout: RACE_BUILD_MS });
    const first = await page.evaluate(() => {
      window.__firstSwatchRestore();
      const canvas = document.querySelector("#cs-team-card canvas");
      const call = window.__firstSwatch.find((entry) => entry.canvas === canvas);
      return { id: call?.id, c1: call?.c1 };
    });
    expect(first).toEqual({ id: "career-red", c1: [1,0,0] });
    const painted = await page.evaluate(() => {
      // TEAM is the default tab; leave it so the next click comes back to it.
      document.querySelector('#cs-tabs [data-cs-cat]:not([data-cs-cat="team"])').click();
      // #6508 parks a tab's pane and moves it back unchanged while csPaneKey holds, so the
      // click below repainted only when document.fonts.status happened to flip in between
      // (a timing-dependent red since f588ad1a). A resize bumps the key's view generation:
      // the TEAM pane rebuilds every time and its paint is observed.
      dispatchEvent(new Event("resize"));
      const original = LiveryTex.paintSwatch, calls = [];
      LiveryTex.paintSwatch = function (ctx, crest, liv, ...rest) {
        calls.push({ canvas: ctx.canvas, id: liv.id, c1: liv.c1 });
        return original.call(this, ctx, crest, liv, ...rest);
      };
      try {
        document.getElementById("cs-tab-team").click();
        const card = document.getElementById("cs-team-card");
        const call = calls.find((entry) => entry.canvas === card.querySelector("canvas"));
        return { id: call?.id, c1: call?.c1, locked: card.disabled, gp: GameStore.store.get("livery.custom") };
      } finally { LiveryTex.paintSwatch = original; }
    });
    expect(painted).toEqual({ id: "career-red", c1: [1,0,0], locked: true, gp: "gp-green" });
  });

  test("the setup screen offers a driver market", async ({ page }) => {
    await boot(page);
    await page.evaluate(() => document.getElementById("mb-career").click());
    await expect(page.locator("#career")).toBeVisible();
    await page.locator("#cr-left .cr-slot").nth(0).locator(".cr-slot-main").click();
    await expect(page.locator("#cr-title")).toHaveText("NEW CAREER");
    // Switch to MY TEAM and the left column becomes the driver market.
    await page.evaluate(() => {
      const b = [...document.querySelectorAll(".cr-flavour")].find((x) => x.innerText.includes("MY TEAM"));
      b.click();
    });
    const tiles = page.locator(".cr-teamtile");
    expect(await tiles.count()).toBeGreaterThan(3);
    await expect(page.locator("#cr-left")).toContainText("cr / round");
  });

  test("the fitted cap is a real number, not zero", async ({ page }) => {
    // The custom team has no factory preset, so its resolved build is the all
    // cost-0 DEFAULTS. Deriving the cap from that gave MY TEAM a 0 cr cap and
    // nothing in the garage could ever be fitted.
    await boot(page);
    await startMyTeam(page);
    const budget = await page.evaluate(() => window.__apex.careerState().budget);
    expect(budget).toBeGreaterThan(0);
    expect(budget).toBe(await page.evaluate(() => Career.MYTEAM_WORKS));
  });

  test("the team enters TWO cars — you and your hire", async ({ page }) => {
    await boot(page);
    await startMyTeam(page, { hire: "NKM" });
    await goRacing(page);
    const grid = await page.evaluate(() => window.__apex.fieldState().map((c) => c.code));
    expect(grid).toContain("BOS");     // you
    expect(grid).toContain("NKM");     // the driver you hired
    // 11 real teams x 2, plus your two.
    expect(grid.length).toBe(24);
  });

  test("the hire is paid every round, out of the balance", async ({ page }) => {
    await boot(page);
    await startMyTeam(page, { hire: "FER2" });     // the expensive one
    const wages = await page.evaluate(() => window.__apex.careerState().wages);
    expect(wages).toBeGreaterThan(0);
    await goRacing(page);
    const before = await page.evaluate(() => window.__apex.careerState().money);
    const r = await page.evaluate(() => window.__apex.careerSim(1));
    expect(r[0].wages).toBe(wages);
    const after = await page.evaluate(() => window.__apex.careerState().money);
    // Both cars' prize money in (an owner draws no salary or points bonus, so
    // those are 0 here), wages out — the wage bill is genuinely deducted.
    expect(r[0].salary).toBe(0);
    expect(after).toBe(before + r[0].prize + r[0].matePrize + r[0].salary + r[0].bonus
                       + (r[0].obj && r[0].obj.done ? await page.evaluate(() => Career.OBJ_BONUS) : 0)
                       - wages);
  });

  test("a cheaper hire leaves more to develop the car with", async ({ page }) => {
    // Compared through the wage bill rather than by running two whole careers:
    // settleRound deducting it is already covered above, so the balance after N
    // rounds follows arithmetically, and staging two weekends to re-derive that
    // pushed this case past the 120 s timeout for no extra confidence.
    await boot(page);
    const wagesFor = async (hire) => {
      await page.evaluate(() => window.__apex.careerReset());
      await startMyTeam(page, { hire });
      return page.evaluate(() => window.__apex.careerState().wages);
    };
    const cheap = await wagesFor("OKO");    // the cheapest free agent
    const dear = await wagesFor("FER2");    // the dearest
    expect(cheap).toBeGreaterThan(0);
    expect(dear).toBeGreaterThan(cheap);
  });

  test("a driver career has no roster and no wage bill", async ({ page }) => {
    await boot(page);
    await startCareer(page);
    const st = await page.evaluate(() => window.__apex.careerState());
    expect(st.roster).toBeNull();
    expect(st.wages).toBe(0);
  });

  test("free play still fields ONE custom car", async ({ page }) => {
    // gridDrivers() must return team.drivers untouched outside a MY TEAM career,
    // or picking MY TEAM in a Grand Prix would silently add a second entry.
    await page.addInitScript(() => localStorage.setItem("apex26.team", "11"));
    await boot(page);
    await armRace(page, () => { window.__apex.seed(2); window.__apex.race("monza"); });
    const grid = await page.evaluate(() => window.__apex.fieldState());
    const mine = grid.filter((c) => c.team === "custom");
    expect(mine.length).toBe(1);
  });

  test("MY TEAM is never offered a seat — you own the constructor", async ({ page }) => {
    // acceptOffer() moves career.team but leaves `flavour` at "myteam", so an
    // offer taken here put the player and their hired driver into a real team's
    // two seats and dropped the custom team off the grid: the career being played
    // stopped existing. The fix is that the offer is never made, and this is the
    // guard on it.
    await boot(page);
    await page.evaluate(() => window.__apex.careerReset());
    await startMyTeam(page, {});
    await goRacing(page);
    const after = await page.evaluate(() => {
      window.__apex.careerSim(24);
      window.__apex.careerRollover();
      const c = window.__apex.career();
      return { offers: c.offers.length, team: c.team, flavour: c.flavour,
               roster: c.roster ? c.roster.length : 0, year: c.year,
               left: c.deal ? c.deal.left : null };
    });
    expect(after.offers).toBe(0);
    // Still your team, still your driver, and the year did move on.
    expect(after.team).toBe("custom");
    expect(after.flavour).toBe("myteam");
    expect(after.roster).toBe(1);
    expect(after.year).toBe(2027);
    // An owner's deal has no clock: it cannot run down to a contract that expired.
    expect(after.left).toBe(1);
  });
});

// ── objectives, contracts and the rollover ───────────────────────────────────
// The long game. Most of these fast-forward through __apex.careerSim(), which
// settles rounds through the SAME championship award and Career.settleRound() a
// driven weekend uses — a full season is 24 real races otherwise. It reads the
// qualifying model, so a track and a grid have to be staged first: hence
// goRacing() before every sim.

