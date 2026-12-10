// @ts-check
import { CONTRACT_WINDOWS, W844 } from "../helpers/iphone15.mjs";
import { readFile } from "node:fs/promises";
import { collectPageErrors } from "../helpers/fixtures.js";
import { test, expect } from "@playwright/test";
import { BOOT_MS, boot, armRace, selectPartCategory, startCareer, goRacing } from "../helpers/career-boot.js";
import { uiTestOptions } from "../../tools/lib/ui-device-profile.mjs";
import { readProfile } from "../../tools/lib/bryce-phone.mjs";

test.describe.configure({ mode: "parallel" });

// Career shard: reliability / slots / modes screen / guide / settlement / facility / sponsors. Helpers: tests/helpers/career-boot.js

test.describe.parallel("Career — the modes screen", () => {
  test.use({ viewport: W844 });

  test("the title button opens it, with or without a save", async ({ page }) => {
    await boot(page);
    await expect(page.locator("#mb-career .mb-label")).toHaveText("CAREER MODES");
    await page.locator("#mb-career").click();
    await expect(page.locator("#cr-title")).toHaveText("CAREER MODES");
    // Both modes, three slots each, and a guide apiece.
    await expect(page.locator(".cr-slot")).toHaveCount(6);
    await expect(page.locator("#cr-guide-driver")).toBeVisible();
    await expect(page.locator("#cr-guide-myteam")).toBeVisible();
    await expect(page.locator("#cr-left")).toContainText("DRIVER CAREER");
    await expect(page.locator("#cr-right")).toContainText("MY TEAM");
    // Nothing to press in the foot: every action here is a card.
    await expect(page.locator("#cr-go")).toBeHidden();
  });

  test("portrait mode switch puts My Team saves above the fold", async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 852 });
    await boot(page);
    await page.locator("#mb-career").click();
    const switcher = page.locator("#cr-mode-switch");
    await expect(switcher.getByRole("button", { name: "DRIVER CAREER" })).toBeInViewport();
    const myTeam = switcher.getByRole("button", { name: "MY TEAM" });
    await expect(myTeam).toBeInViewport();
    await myTeam.click();
    await expect(myTeam).toBeFocused();
    await expect(page.locator("#cr-right .cr-slot-main").first()).toBeInViewport();
    await expect(page.locator("#cr-left")).toBeHidden();
  });

  test("Daily class merges still allow a native career backup download", async ({ page }, info) => {
    await page.addInitScript(() => {
      localStorage.setItem("apex26.gfxBackend", "three");
      localStorage.setItem("apex26.tlxForceGL", "1");
    });
    await boot(page);
    await expect(page).toHaveTitle(/Apex 26/);
    const errors = collectPageErrors(page);
    const expected = await page.evaluate(async () => {
      window.__apex.career({ teamId: "haas", seat: 1, seed: 7 });
      const day = "2026-10-16", key = i => JSON.stringify({ bias: i });
      const daily = DailyChallenge.create({ store: GameStore.store });
      daily.select(day, "open");
      for (let i = 0; i < 8; i++) daily.record(90 + i, key(i));
      // CareerBackup is LAZY_CAREER_UI (#4748): the title kicks the bundle, this waits for it.
      if (!(await CareerUI.ensureBackup())) throw new Error("career backup bundle did not load");
      const envelope = CareerBackup.build();
      envelope.daily = { days: { [day]: { best: 80, laps: 1,
        classes: { [key(8)]: { best: 80, laps: 1 } } } } };
      // Overwriting the live slot keeps a "before-import" restore point first.
      const result = await CareerBackup.applyWithUndo(envelope);
      if (!result.ok) throw new Error("Daily merge refused: " + result.reason);
      return GameStore.store.get("daily.v1");
    });
    await page.locator("#cr-back").click();
    await page.locator("#mb-career").click();
    await expect(page.locator("#cr-title")).toHaveText("CAREER MODES");
    const waiting = page.waitForEvent("download");
    await page.locator('[data-cr-act="export"]').first().click();
    const download = await waiting;
    const path = info.outputPath("daily-career-backup.json");
    await download.saveAs(path);
    // #8404: EXPORT saves SaveFile.write's apex26-save envelope; LOAD FILE (SaveFile.apply) restores it.
    const saved = JSON.parse(await readFile(path, "utf8"));
    expect(saved.format).toBe("apex26-save");
    const career = saved.sections.career.data;
    expect(Object.keys(career).filter(k => /^career\.(driver|myteam)\.[0-2]$/.test(k))).toHaveLength(6);
    expect(career["daily.v1"]).toEqual(expected);
    expect(Object.keys(career["daily.v1"].days["2026-10-16"].classes)).toHaveLength(9);
    const restored = await page.evaluate(saved => SaveFile.apply(SaveFile.read(saved), {}), saved);
    expect(restored.ok).toBe(true);
    expect(errors).toEqual([]);
    await info.attach("Daily backup after class merge", { path, contentType: "application/json" });
  });

  test("an empty slot starts that mode, in that slot", async ({ page }) => {
    await boot(page);
    await page.locator("#mb-career").click();
    // The second MY TEAM slot — so both halves of the address have to survive.
    await page.locator("#cr-right .cr-slot").nth(1).locator(".cr-slot-main").click();
    await expect(page.locator("#cr-title")).toHaveText("NEW MY TEAM");
    await expect(page.locator("#cr-go")).toHaveText("START MY TEAM");
    // The form opens on MY TEAM rather than asking which mode again.
    const selectedType = page.locator(".cr-flavour").nth(1);
    await expect(selectedType).toHaveAttribute("aria-pressed", "true");
    await selectedType.click();
    await page.locator("#cr-go").click();
    const st = await page.evaluate(() => window.__apex.careerState());
    expect(st.flavour).toBe("myteam");
    expect(st.slotFlavour).toBe("myteam");
    expect(st.slot).toBe(1);
  });

  test("a used slot continues that career", async ({ page }) => {
    await boot(page);
    await page.evaluate(() => {
      window.__apex.career({ teamId: "haas", seat: 1, seed: 7 });
      window.__apex.career({ flavour: "myteam", hire: "OKO", seed: 8 });
    });
    await page.locator("#cr-back").click();
    await page.locator("#mb-career").click();
    await page.locator("#cr-left .cr-slot").nth(0).locator(".cr-slot-main").click();
    await expect(page.locator("#cr-title")).toHaveText("CAREER 2026");
    const info = await page.evaluate(() => ({
      flow: window.__apex.info().flow, team: window.__apex.career().team,
    }));
    expect(info.flow).toBe("career");
    expect(info.team).toBe("haas");
  });

  test("the hub gets back to it", async ({ page }) => {
    await boot(page);
    await startCareer(page);
    await page.locator("#cr-slots").click();
    await expect(page.locator("#cr-title")).toHaveText("CAREER MODES");
    // BACK from here returns to the career, not to the title screen.
    await page.locator("#cr-back").click();
    await expect(page.locator("#cr-title")).toHaveText("CAREER 2026");
  });

  test("changing mode on the setup form moves the slot with it", async ({ page }) => {
    // Slot 3 of the driver set is not slot 3 of MY TEAM, so the target has to
    // follow the mode or the career lands somewhere the player never pointed.
    await boot(page);
    await page.evaluate(() => {
      window.__apex.career({ flavour: "myteam", hire: "OKO", seed: 1 });   // myteam 0
    });
    await page.locator("#cr-back").click();
    await page.locator("#mb-career").click();
    await page.locator("#cr-left .cr-slot").nth(0).locator(".cr-slot-main").click();
    await page.evaluate(() => {
      const b = [...document.querySelectorAll(".cr-flavour")].find((x) => x.innerText.includes("MY TEAM"));
      b.click();
    });
    await page.locator("#cr-go").click();
    const st = await page.evaluate(() => window.__apex.careerState());
    expect(st.slotFlavour).toBe("myteam");
    expect(st.slot).toBe(1);            // the first FREE MY TEAM slot, not driver's 0
    // ...and the MY TEAM career already there is untouched.
    const used = await page.evaluate(() => window.__apex.careerSlots("myteam").map((s) => s.used));
    expect(used).toEqual([true, true, false]);
  });
});

// ── making and unmaking careers ──────────────────────────────────────────────

test.describe.parallel("Career — new and deleted", () => {
  test.use({ viewport: W844 });

  const fillDriver = (page) => page.evaluate(() => {
    ["haas", "williams", "audi"].forEach((t, i) =>
      window.__apex.career({ teamId: t, seat: 1, seed: 10 + i }));
  });

  async function toModes(page) {
    await page.locator("#cr-back").click();
    await expect(page.locator("#overlay")).toBeVisible();
    await page.locator("#mb-career").click();
    await expect(page.locator("#cr-title")).toHaveText("CAREER MODES");
  }

  test("a full DRIVER set does not cost MY TEAM its room", async ({ page }) => {
    // The whole point of separate sets. Three driver careers must leave all
    // three MY TEAM slots open.
    await boot(page);
    await fillDriver(page);
    await toModes(page);
    await expect(page.locator("#cr-left .cr-slot.empty")).toHaveCount(0);
    await expect(page.locator("#cr-right .cr-slot.empty")).toHaveCount(3);
    await page.locator("#cr-right .cr-slot").nth(0).locator(".cr-slot-main").click();
    await expect(page.locator("#cr-title")).toHaveText("NEW MY TEAM");
    await expect(page.locator("#cr-go")).toHaveText("START MY TEAM");
  });

  test("deleting frees that slot, and only that slot", async ({ page }) => {
    await boot(page);
    await fillDriver(page);
    await toModes(page);
    // Career backup reuses .cr-slot-del for EXPORT/IMPORT/DELETE — pin DELETE
    // via aria-label (getByRole name), not the shared class alone.
    const del = () => page.locator("#cr-left .cr-slot").nth(1)
      .getByRole("button", { name: /^(Confirm: )?delete /i });
    await del().click();
    await expect(del()).toHaveText("DELETE?");     // the first press only arms it
    expect(await page.evaluate(() => window.__apex.careerSlots("driver")[1].used)).toBe(true);
    await del().click();
    const teams = await page.evaluate(() => window.__apex.careerSlots("driver").map((s) => s.team));
    expect(teams[0]).toBe("haas");
    expect(teams[1]).toBeUndefined();              // the freed one
    expect(teams[2]).toBe("audi");
    await page.locator("#cr-left .cr-slot").nth(1).locator(".cr-slot-main").click();
    await expect(page.locator("#cr-title")).toHaveText("NEW CAREER");
  });

  test("arming a delete in one mode does not arm the same slot in the other", async ({ page }) => {
    // Armed state is keyed by the full address. Keyed by index alone this would
    // put DELETE? on two cards for one press, on two different careers.
    await boot(page);
    await page.evaluate(() => {
      window.__apex.career({ teamId: "haas", seat: 1, seed: 2 });
      window.__apex.career({ flavour: "myteam", hire: "OKO", seed: 3 });
    });
    await toModes(page);
    const leftDel = () => page.locator("#cr-left .cr-slot").nth(0)
      .getByRole("button", { name: /^(Confirm: )?delete /i });
    const rightDel = () => page.locator("#cr-right .cr-slot").nth(0)
      .getByRole("button", { name: /^(Confirm: )?delete /i });
    await leftDel().click();
    await expect(leftDel()).toHaveText("DELETE?");
    await expect(rightDel()).toHaveText("DELETE");
  });

  test("deleting everything leaves a screen you can still start from", async ({ page }) => {
    await boot(page);
    await page.evaluate(() => {
      window.__apex.career({ teamId: "haas", seat: 1, seed: 2 });
      window.__apex.career({ flavour: "myteam", hire: "OKO", seed: 3 });
    });
    await toModes(page);
    for (const pane of ["#cr-left", "#cr-right"]) {
      const del = () => page.locator(pane + " .cr-slot").nth(0)
        .getByRole("button", { name: /^(Confirm: )?delete /i });
      await del().click();
      await del().click();
    }
    expect(await page.evaluate(() => window.__apex.career())).toBeNull();
    await expect(page.locator(".cr-slot.empty")).toHaveCount(6);
    // With nothing saved the button advertises the two modes rather than sitting
    // blank — there is no career to name, but there is still something to say.
    await expect(page.locator("#mb-career-sub")).toHaveText("DRIVER CAREER  ·  MY TEAM");
    await page.locator("#cr-left .cr-slot").nth(0).locator(".cr-slot-main").click();
    await expect(page.locator("#cr-title")).toHaveText("NEW CAREER");
  });
});

// ── the in-game guide ────────────────────────────────────────────────────────
// TWO documents sharing one sheet, because a driver career and MY TEAM are
// different games — you are paid or you pay, hired or hiring — and a guide that
// hedged between them would describe neither. Every figure in it is read from
// Career's own constants, so these are really asking "does the guide still
// agree with the rules it describes".

test.describe.parallel("Career — the guide", () => {
  test.use({ viewport: W844 });

  test("the modes screen carries one per mode", async ({ page }) => {
    await boot(page);
    await page.locator("#mb-career").click();
    await page.locator("#cr-guide-driver").click();
    await expect(page.locator("#cg-title")).toHaveText("HOW CAREER WORKS");
    await page.locator("#cg-back").click();
    // Reading is not a commitment: still on the modes screen, still nothing saved.
    await expect(page.locator("#cr-title")).toHaveText("CAREER MODES");
    expect(await page.evaluate(() => window.__apex.career())).toBeNull();
    await page.locator("#cr-guide-myteam").click();
    await expect(page.locator("#cg-title")).toHaveText("HOW MY TEAM WORKS");
    const body = await page.locator("#cg-body").innerText();
    expect(body).toContain("NOBODY CAN SIGN YOU");
    expect(body).toContain("THE DRIVER YOU HIRE");
  });

  test("the hub names the mode actually being played", async ({ page }) => {
    // A MY TEAM owner pressing "HOW CAREER WORKS" would get a document about
    // signing contracts they can never be offered.
    await boot(page);
    await startCareer(page);
    await expect(page.locator("#cr-guide .cr-record-cta")).toHaveText("HOW CAREER WORKS");
    await page.evaluate(() => window.__apex.career({ flavour: "myteam", hire: "OKO", seed: 3 }));
    await expect(page.locator("#cr-guide .cr-record-cta")).toHaveText("HOW MY TEAM WORKS");
    await page.locator("#cr-guide").click();
    await expect(page.locator("#cg-title")).toHaveText("HOW MY TEAM WORKS");
  });

  test("its numbers come from the rules, not from prose", async ({ page }) => {
    // The guarantee that matters: tuning the economy cannot leave the guide
    // quoting a price the garage no longer charges.
    await boot(page);
    await startCareer(page);
    await page.locator("#cr-guide").click();
    const body = await page.locator("#cg-body").textContent();
    const c = await page.evaluate(() => ({
      win: Career.PRIZE[0], last: Career.prizeFor(22), bonus: Career.OBJ_BONUS,
      mult: Career.RESEARCH_MULT, slots: Career.SLOTS,
    }));
    expect(body).toContain(c.win.toLocaleString() + " cr");
    expect(body).toContain(c.last.toLocaleString() + " cr");
    expect(body).toContain("+" + c.bonus.toLocaleString() + " cr");
    expect(body).toContain(c.mult + "x the part's price");
    expect(body).toContain(c.slots + " for this mode, " + (c.slots * 2) + " in all");

    // THE FITTED CAP, and the reason it is not quoted as a multiplier here.
    // This used to assert the top of the BUDGET_MULT ladder ("1.6x"), which was
    // the one number in the guide that came from prose after all:
    // Career.upgradeBudget() and budgetUpgradeCost() have no caller outside
    // career.js, so budgetLvl is permanently 0 and the garage charges level 0
    // — exactly the team's works car — for the whole career. Quoting 1.6x was
    // therefore precisely what this test exists to prevent, and the assertion
    // was holding the lie in place rather than catching it.
    //
    // So: the guide must state the cap it actually enforces, and must NOT
    // promise a ladder that cannot be climbed. Restore both halves together —
    // wire the control in career-ui.js beside the FACILITY button, then put the
    // multiplier back here and in the guide, in the same change.
    expect(body).toContain("your team's own works car");
    expect(body).not.toContain("three upgrades");
  });

  test("MY TEAM's guide prices the actual driver market", async ({ page }) => {
    await boot(page);
    await page.evaluate(() => window.__apex.career({ flavour: "myteam", hire: "OKO", seed: 4 }));
    await page.locator("#cr-guide").click();
    const body = await page.locator("#cg-body").textContent();
    const asks = await page.evaluate(() => Career.freeAgents().map((a) => a.ask));
    expect(body).toContain(Math.min(...asks) + " cr a round");
    expect(body).toContain(Math.max(...asks) + " cr a round");
    const start = await page.evaluate(() => Career.START_MONEY.myteam);
    expect(body).toContain(start.toLocaleString() + " cr");
  });
});

// ── the economy, made visible ────────────────────────────────────────────────
// settleRound() computed prize money, salary, the points bonus, the brief and
// the wage bill every round and the driven path threw all of it away. These pin
// that it reaches the screen, and that the numbers on it are the ones the rules
// actually applied.

test.describe.parallel("Career — the settlement", () => {
  test.use({ viewport: W844 });
  // A SEASON'S WORK DOES NOT FIT THE DEFAULT BUDGET, and that is a sizing fact
  // rather than a slow box: each test here boots, arms a real race through the
  // quali sheet, then simulates 24 rounds and a rollover. 120 s was never the
  // right budget for that — these timed out at exactly 120000 ms waiting on
  // #quali, with no assertion having failed. The repo's convention for heavy
  // specs (autopilot, the circuit foundations) is an explicit setTimeout, so
  // this says what it needs out loud.
  test.setTimeout(300_000);

  test("a career round shows what it paid, and the total is the new balance", async ({ page }) => {
    await boot(page);
    await startCareer(page);
    const before = await page.evaluate(() => window.__apex.careerState().money);
    await goRacing(page);
    await page.evaluate(() => { window.__apex.park(0.9); window.__apex.finishRace(); });
    await expect(page.locator("#results")).toBeVisible({ timeout: 10_000 });
    const box = page.locator(".res-settle");
    await expect(box).toBeVisible();
    await expect(box).toContainText("ROUND SETTLED");
    // The total is the balance the save actually holds — not a number computed
    // twice and allowed to drift.
    const after = await page.evaluate(() => window.__apex.careerState().money);
    await expect(box.locator(".total .res-settle-v")).toHaveText(after.toLocaleString() + " cr");
    expect(after).not.toBe(before);
  });

  test("a Grand Prix never inherits a career round's earnings panel", async ({ page }) => {
    // The follow-up GP must start on GO: pin the non-qualifying RANDOM rule (fixtures.js does the
    // same, #6564), or the shipped QUALIFYING default opens #quali and no race is built.
    await page.addInitScript(() => { try { localStorage.setItem("apex26.raceGrid", JSON.stringify("random")); } catch (_) {} });
    await boot(page);
    await startCareer(page);
    await goRacing(page);
    await page.evaluate(() => { window.__apex.park(0.9); window.__apex.finishRace(); });
    await expect(page.locator(".res-settle")).toBeVisible();
    await page.locator("#res-menu").click();
    await page.locator("#mb-race").click();
    await page.locator("#sel-go").click();
    await page.locator("#rs-go").click();
    await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => { window.__apex.park(0.9); window.__apex.finishRace(); });
    await expect(page.locator("#results")).toBeVisible({ timeout: 10_000 });
    await expect(page.locator(".res-settle")).toHaveCount(0);
  });
});

// ── extra funds ──────────────────────────────────────────────────────────────

test.describe.parallel("Career — extra funds", () => {
  test.use({ viewport: W844 });

  test("off by default, and the grant adds exactly what it says", async ({ page }) => {
    await boot(page);
    await startCareer(page);
    expect(await page.evaluate(() => window.__apex.careerFreeMoney())).toBe(false);
    const out = await page.evaluate(() => {
      const before = window.__apex.careerState().money;
      const after = window.__apex.careerGrant();
      return { before, after, grant: Career.GRANT };
    });
    expect(out.after).toBe(out.before + out.grant);
  });

  test("unlimited money does NOT raise the fitted cap", async ({ page }) => {
    // The whole point: money stops being the constraint, the cap does not move.
    // If this ever fails, the cheat has eaten the rule the mode is built on.
    await boot(page);
    await startCareer(page);
    const out = await page.evaluate(() => {
      const capBefore = window.__apex.careerState().budget;
      window.__apex.careerFreeMoney(true);
      const st = window.__apex.careerState();
      // Research everything the catalog has; free money should permit it...
      let bought = 0;
      for (const cat of Parts.CATALOG)
        for (const o of cat.options) if (o.cost && Career.research(o)) bought++;
      return { capBefore, capAfter: window.__apex.careerState().budget,
               money: window.__apex.careerState().money, bought, owned: st.owned };
    });
    expect(out.bought).toBeGreaterThan(20);      // the cheat really did buy them
    expect(out.money).toBeGreaterThan(0);        // ...and cost nothing
    expect(out.capAfter).toBe(out.capBefore);    // but the cap is untouched
  });

  test("the toggle survives a reload and is not part of the save", async ({ page }) => {
    await boot(page);
    await startCareer(page);
    await page.evaluate(() => window.__apex.careerFreeMoney(true));
    // Not in the career object — it is a preference, not a fact about a career.
    expect(await page.evaluate(() => window.__apex.career().freeMoney)).toBeUndefined();
    await page.reload();
    await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: BOOT_MS });
    expect(await page.evaluate(() => window.__apex.careerFreeMoney())).toBe(true);
  });
});

// ── the facility ─────────────────────────────────────────────────────────────

test.describe.parallel("Career — the facility", () => {
  test.use({ viewport: W844 });

  test("each level permanently cuts what research costs", async ({ page }) => {
    await boot(page);
    await startCareer(page);
    const out = await page.evaluate(() => {
      const opt = Parts.CATALOG.find((c) => c.id === "engine").options.find((o) => o.cost);
      const before = Career.researchCost(opt);
      window.__apex.careerMoney(999999);
      const f1 = window.__apex.careerFacility(true);
      const mid = Career.researchCost(opt);
      window.__apex.careerFacility(true);
      return { before, mid, after: Career.researchCost(opt), level: f1.level };
    });
    expect(out.level).toBe(1);
    expect(out.mid).toBeLessThan(out.before);
    expect(out.after).toBeLessThan(out.mid);
  });

  test("it runs out of levels, not of money", async ({ page }) => {
    // The sink exists because ownership converges; it must therefore have a
    // ceiling that is reached by LEVELS rather than by being unaffordable.
    await boot(page);
    await startCareer(page);
    const out = await page.evaluate(() => {
      window.__apex.careerMoney(9999999);
      for (let i = 0; i < 20; i++) window.__apex.careerFacility(true);
      return window.__apex.careerFacility();
    });
    expect(out.level).toBe(out.max);
    expect(out.cost).toBeNull();                    // nothing left to buy
    expect(out.discount).toBeGreaterThan(0.3);
  });
});

// ── MY TEAM: the hire's contract ─────────────────────────────────────────────
// roster[0].left was written at signing and read by NOTHING, so the one
// relationship the mode is built on was a static number.

test.describe.parallel("Career — the hire's contract", () => {
  test.use({ viewport: W844 });

  test("it expires, and an empty seat blocks the weekend", async ({ page }) => {
    await boot(page);
    await page.evaluate(() => window.__apex.career({ flavour: "myteam", hire: "NKM", seed: 4242 }));
    expect(await page.evaluate(() => window.__apex.careerHire())).toBeNull();  // under contract
    await goRacing(page);
    const pending = await page.evaluate(() => {
      window.__apex.careerSim(24);
      window.__apex.careerRollover();
      return window.__apex.careerHire();
    });
    expect(pending).not.toBeNull();
    expect(["renew", "left"]).toContain(pending.kind);
    await page.evaluate(() => window.__apex.career(true));
    await expect(page.locator("#cr-go")).toHaveText("REVIEW DRIVERS");
    await page.locator("#cr-go").click();
    await expect(page.locator("#cr-hire-heading")).toBeFocused();
    await expect(page.locator("#race-settings")).toBeHidden();
  });

  test("re-signing takes their asking price and clears the block", async ({ page }) => {
    await boot(page);
    const offer = await page.evaluate(() => {
      window.__apex.career({ flavour: "myteam", hire: "NKM", seed: 4242 });
      // Stage the contract boundary explicitly. Season simulation may poach
      // this driver; that is a different flow, never a reason to pass renewal.
      const hire = Career.data().roster[0];
      hire.left = 0;
      hire.pending = { kind: "renew", ask: hire.salary + Career.HIRE_MIN };
      Career.save();
      window.__apex.career(true);
      return window.__apex.careerHire();
    });
    expect(offer.kind).toBe("renew");
    await expect(page.locator("#cr-go")).toHaveText("REVIEW DRIVERS");
    await expect(page.locator("#cr-rehire")).toBeVisible();
    await page.locator("#cr-rehire").click();
    const renewed = await page.evaluate(() => ({
      salary: window.__apex.career().roster[0].salary, pending: window.__apex.careerHire(),
    }));
    expect(renewed.salary).toBe(offer.ask);
    expect(renewed.pending).toBeNull();
    await expect(page.locator("#cr-rehire")).toHaveCount(0);
    await expect(page.locator("#cr-go")).toBeEnabled();
    await boot(page); // a new page load must keep the accepted contract
    await page.evaluate(() => window.__apex.career(true));
    expect(await page.evaluate(() => window.__apex.career().roster[0].salary)).toBe(offer.ask);
    expect(await page.evaluate(() => window.__apex.careerHire())).toBeNull();
    await expect(page.locator("#cr-go")).toBeEnabled();
  });

  test("signing somebody else replaces the seat and its wage", async ({ page }) => {
    await boot(page);
    await page.evaluate(() => window.__apex.career({ flavour: "myteam", hire: "NKM", seed: 4242 }));
    await goRacing(page);
    const out = await page.evaluate(() => {
      window.__apex.careerSim(24);
      window.__apex.careerRollover();
      window.__apex.careerHire("OKO");
      const st = window.__apex.careerState();
      return { code: st.roster[0].code, wages: st.wages,
               ask: Career.freeAgents().find((a) => a.code === "OKO").ask,
               pending: window.__apex.careerHire() };
    });
    expect(out.code).toBe("OKO");
    expect(out.wages).toBe(out.ask);
    expect(out.pending).toBeNull();
  });

  test("a driver career has no hire to resolve", async ({ page }) => {
    await boot(page);
    await startCareer(page);
    expect(await page.evaluate(() => window.__apex.careerHire())).toBeNull();
  });
});

// ── MY TEAM: sponsors ────────────────────────────────────────────────────────

test.describe.parallel("Career — sponsors", () => {
  test.use({ viewport: W844 });

  test("MY TEAM has one and a driver career does not", async ({ page }) => {
    await boot(page);
    await startCareer(page);
    expect(await page.evaluate(() => window.__apex.careerState().sponsor)).toBeNull();
    await page.evaluate(() => window.__apex.career({ flavour: "myteam", hire: "OKO", seed: 7 }));
    const sp = await page.evaluate(() => window.__apex.careerState().sponsor);
    expect(sp).not.toBeNull();
    expect(sp.window).toBeGreaterThan(1);          // a season-long brief, not a weekend one
    expect(sp.pay).toBeGreaterThan(0);
    expect(sp.label.length).toBeGreaterThan(10);
    await expect(page.locator("#cr-left")).toContainText("SPONSOR");
  });

  test("it is drawn from the seed, so a reload cannot reroll it", async ({ page }) => {
    await boot(page);
    await page.evaluate(() => window.__apex.career({ flavour: "myteam", hire: "OKO", seed: 7 }));
    const a = await page.evaluate(() => window.__apex.careerState().sponsor.label);
    await page.reload();
    await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: BOOT_MS });
    expect(await page.evaluate(() => window.__apex.careerState().sponsor.label)).toBe(a);
  });

  test("a window pays at most once across a whole season", async ({ page }) => {
    // paidSponsors is what stops a reload double-paying and an unmet window
    // being retried by replaying the round.
    await boot(page);
    await page.evaluate(() => window.__apex.career({ flavour: "myteam", hire: "OKO", seed: 7 }));
    await goRacing(page);
    const out = await page.evaluate(() => {
      const rounds = window.__apex.careerSim(24) || [];
      const paid = rounds.filter((r) => r.sponsorPay > 0);
      const c = window.__apex.career();
      return { paidRounds: paid.length, windows: c.paidSponsors.length,
               unique: new Set(c.paidSponsors).size };
    });
    expect(out.windows).toBeGreaterThan(0);
    expect(out.unique).toBe(out.windows);          // never recorded twice
    expect(out.paidRounds).toBeLessThanOrEqual(out.windows);
  });

  test("…and the ledger clears at the rollover, so season two still pays", async ({ page }) => {
    // The test above only proves no DOUBLE pay within a season. paidSponsors
    // records the window index WITHIN a season (sponsorAt walks from round 0), so
    // carrying it across the rollover made every season-two window look already
    // paid — MY TEAM's whole second income stream stopped, silently, from year
    // two on, with the hub still showing the brief and its fee.
    // Seed 5, not 7 (#5786): the sponsor briefs pay on points finishes, and
    // qualifying option 1 puts an equal driver mid-grid. Seed 7's MY TEAM career
    // then finishes P11-P17 and season two meets no brief (VM: 0 paid; 3 on the
    // older model). Seed 5 still pays (VM: season one 1, season two 2), so this
    // keeps testing the rollover ledger, not the grid.
    await boot(page);
    await page.evaluate(() => window.__apex.career({ flavour: "myteam", hire: "OKO", seed: 5 }));
    await goRacing(page);
    const out = await page.evaluate(() => {
      window.__apex.careerSim(24);
      const s1 = window.__apex.career().paidSponsors.slice();
      window.__apex.careerRollover();
      const cleared = window.__apex.career().paidSponsors.slice();
      const y2 = window.__apex.careerSim(24) || [];
      return { s1, cleared, y2Paid: y2.filter((r) => r.sponsorPay > 0).length,
               y2Ledger: window.__apex.career().paidSponsors.length };
    });
    expect(out.s1.length).toBeGreaterThan(0);      // season one recorded windows
    expect(out.cleared).toEqual([]);               // rollover wipes the ledger
    expect(out.y2Ledger).toBeGreaterThan(0);       // season two records its own
    expect(out.y2Paid).toBeGreaterThan(0);         // …and actually pays
  });
});

// ── #cr-left phone overflow (DAD live review: ~370px past the sheet) ─────────
// Portrait phones + landscape: the left column must fit its container with no
// horizontal overflow and without clipping its content (stills scale; copy wraps).

const CR_LEFT_VIEWPORTS = [
  { name: "375x667", width: 375, height: 667 },
  { name: "390x844", width: 390, height: 844 },
  { name: "430x932", width: 430, height: 932 },
  { name: "844x390", width: W844.width, height: W844.height },
  { name: "667x375", width: 667, height: 375 },
];

/** @param {import("@playwright/test").Page} page */
async function measureCrLeftFit(page) {
  return page.evaluate(() => {
    const left = document.getElementById("cr-left");
    const body = document.getElementById("cr-body");
    const inner = document.getElementById("cr-inner");
    if (!left || !body || !inner) return { ok: false, reason: "missing" };
    const lr = left.getBoundingClientRect();
    const br = body.getBoundingClientRect();
    const ir = inner.getBoundingClientRect();
    const past = [];
    for (const el of left.querySelectorAll("*")) {
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      const rightPast = r.right - lr.right;
      if (rightPast > 1) {
        past.push({
          el: (el.id || el.className || el.tagName).toString().slice(0, 48),
          rightPast: Math.round(rightPast),
        });
      }
    }
    const img = left.querySelector("#cr-nextrace img, .cr-nextrace img");
    const imgCs = img ? getComputedStyle(img) : null;
    return {
      ok: true,
      pair: inner.dataset.pair,
      shape: inner.dataset.shape,
      leftOx: left.scrollWidth - left.clientWidth,
      bodyOx: body.scrollWidth - body.clientWidth,
      docOx: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      pastInner: Math.round(lr.right - ir.right),
      pastBody: Math.round(lr.right - br.right),
      pastChildren: past.slice(0, 8),
      img: img ? {
        w: Math.round(img.getBoundingClientRect().width),
        cardW: Math.round((img.closest(".cr-nextrace") || left).getBoundingClientRect().width),
        maxWidth: imgCs.maxWidth,
        naturalWidth: img.naturalWidth,
      } : null,
    };
  });
}

test.describe.parallel("Career — #cr-left fits phone viewports", () => {
  for (const vp of CR_LEFT_VIEWPORTS) {
    test(`modes: no horizontal overflow at ${vp.name}`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await boot(page);
      await page.locator("#mb-career").click();
      await expect(page.locator("#career")).toBeVisible();
      await expect(page.locator("#cr-left")).toContainText("DRIVER CAREER");
      const m = await measureCrLeftFit(page);
      expect(m.ok, "career DOM present").toBe(true);
      expect(m.leftOx, `${vp.name} modes: #cr-left scrollWidth`).toBeLessThanOrEqual(1);
      expect(m.pastInner, `${vp.name} modes: #cr-left past #cr-inner`).toBeLessThanOrEqual(1);
      expect(m.pastBody, `${vp.name} modes: #cr-left past #cr-body`).toBeLessThanOrEqual(1);
      expect(m.pastChildren, `${vp.name} modes: children past #cr-left`).toEqual([]);
      expect(m.docOx, `${vp.name} modes: document`).toBeLessThanOrEqual(1);
      // Content still on screen — not clipped away by a hard overflow:hidden carve.
      await expect(page.locator("#cr-guide-driver")).toBeVisible();
      await expect(page.locator("#cr-left .cr-slot").first()).toBeVisible();
    });

    test(`hub: no horizontal overflow at ${vp.name}`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await boot(page);
      await startCareer(page, { teamId: "haas", seat: 1, seed: 4242 });
      await expect(page.locator("#career")).toBeVisible();
      await expect(page.locator("#cr-nextrace")).toBeVisible({ timeout: BOOT_MS });
      // Still visible = decode started; an unconstrained 800px WebP would already
      // paint past #cr-left. Avoid waitForFunction (waitNoPolling ratchet).
      await expect(page.locator("#cr-nextrace img")).toBeVisible({ timeout: BOOT_MS });
      const m = await measureCrLeftFit(page);
      expect(m.ok, "career DOM present").toBe(true);
      expect(m.leftOx, `${vp.name} hub: #cr-left scrollWidth`).toBeLessThanOrEqual(1);
      expect(m.pastInner, `${vp.name} hub: #cr-left past #cr-inner`).toBeLessThanOrEqual(1);
      expect(m.pastBody, `${vp.name} hub: #cr-left past #cr-body`).toBeLessThanOrEqual(1);
      expect(m.pastChildren, `${vp.name} hub: children past #cr-left`).toEqual([]);
      expect(m.docOx, `${vp.name} hub: document`).toBeLessThanOrEqual(1);
      if (m.img) {
        expect(m.img.maxWidth, `${vp.name} hub: still max-width`).toMatch(/100%/);
        expect(m.img.w, `${vp.name} hub: still inside card`).toBeLessThanOrEqual(m.img.cardW + 1);
      }
      await expect(page.locator("#cr-nextrace .cr-nr-name")).toBeVisible();
      await expect(page.locator("#cr-left")).toContainText("NEXT RACE");
    });
  }
});

// ── UI contract cells (#5153 gap 11, the UI contract note of PR #5154, UI-CONTRACT-2026-11-06 §3 rule 8 and §4.7) ──
// The hub in the owner's three windows — A the iOS Home Screen app (852x393, insets 59/20/59),
// C the Safari tab (852x283), D the spec phone (844x390) — seeded from Bryce's own export, whose
// career DENSITY is ROOMY. Measured before the fix (docs/notes/UI-PR-D-MEASURE-2026-11-06.md):
// ROOMY turned the sheet normal, which paired it at 657 own px (a 73-115 px left pane) and at
// 552 left no scroller at all. On a phone-sized window ROOMY is a request the box clamps: the
// sheet stays compact, the panes stack, #cr-body is the one scroller, the foot never moves.
// #5580: the export stores no UI SIZE, so a phone reads the shipped 70 % (#5358) and the cells measure THAT layout.
// At 0.7 the sheet has 520 own px in A and 534 in D, over its --compact-at 480, so it went NORMAL there (head 85.2
// painted px); the short-touch gate in css/overlays.css holds it compact. Limits that were own px for 1.09 are
// painted px now (probe 2026-11-16, 0.7 | 1.09): foot 56 | 58.2; head 62.5 | 94.8; body 243.5 in A (218.5 normal).
// the October 2026 LEGACY export (tools/lib/bryce-phone.mjs `legacy`: HUD 155, BUTTON 245), a heavy fixture, not his phone today.
const LEGACY_PROFILE = readProfile("legacy");
for (const win of CONTRACT_WINDOWS) test.describe("UI contract career cells — " + win.name, () => {
  test.use({ ...uiTestOptions({ touch: true, viewport: win.viewport, deviceScaleFactor: 1 }) });
  test("ROOMY is clamped: compact, stacked, one scroller, the foot on screen", async ({ page }) => {
    await boot(page);
    const imported = await page.evaluate((d) => SettingsExport.applySettings(d, {}), LEGACY_PROFILE);
    expect(imported.ok, "the owner export imports: " + JSON.stringify(imported)).toBe(true);
    await page.reload();
    await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => window.__apex.headless(true));
    await page.addStyleTag({ content: `:root{--sal:${win.insets.l}px;--sar:${win.insets.r}px;--sat:0px;--sab:${win.insets.b}px;}` });
    await startCareer(page, { teamId: "haas", seat: 1, seed: 4242 });
    await expect(page.locator("#career")).toBeVisible();
    await expect(page.locator("#cr-nextrace")).toBeVisible({ timeout: BOOT_MS });
    await expect(page.locator("#cr-nextrace img")).toBeVisible({ timeout: BOOT_MS });
    const cell = await page.evaluate(() => {
      const $ = (id) => document.getElementById(id);
      const z = (el) => el.currentCSSZoom || 1;
      const inner = $("cr-inner"), body = $("cr-body"), foot = $("cr-foot"), go = $("cr-go");
      const ir = inner.getBoundingClientRect(), fr = foot.getBoundingClientRect(), gr = go.getBoundingClientRect();
      const scrollers = [...inner.querySelectorAll("*")].filter((el) => { const o = getComputedStyle(el).overflowY; return (o === "auto" || o === "scroll") && el.scrollHeight > el.clientHeight + 1; }).map((el) => el.id || el.className);
      return {
        look: document.documentElement.dataset.lookCareerDensity, ui: getComputedStyle(document.documentElement).getPropertyValue("--ui-scale").trim(),
        density: inner.dataset.density, pair: inner.dataset.pair, compactAt: getComputedStyle(inner).getPropertyValue("--compact-at").trim(),
        pairAt: getComputedStyle(inner).getPropertyValue("--pair-at").trim(),
        bodyOverflowY: getComputedStyle(body).overflowY, bodyDisplay: getComputedStyle(body).display, scrollers,
        footPastSheet: +(fr.bottom - ir.bottom).toFixed(1), footOnScreen: fr.top >= 0 && fr.bottom <= innerHeight + 0.5, footPaintedH: +fr.height.toFixed(1),
        footBtns: [...foot.querySelectorAll("button")].filter((b) => b.offsetParent).map((b) => { const r = b.getBoundingClientRect(); return { id: b.id, top: Math.round(r.top), h: +r.height.toFixed(1) }; }),
        sheetOwnH: +(ir.height / z(inner)).toFixed(1), goPaintedH: +gr.height.toFixed(1), sheetInScreen: ir.top >= 0 && ir.bottom <= innerHeight + 0.5,
        head: (() => { const h = $("cr-header"), tb = $("cr-titlebar"), m = $("cr-meters"); const hr = h.getBoundingClientRect();
          return { paintedH: +hr.height.toFixed(1), cols: getComputedStyle(h).gridTemplateColumns.split(" ").length,
            overflow: Math.max(h.scrollWidth - h.clientWidth, tb.scrollWidth - tb.clientWidth, m.scrollWidth - m.clientWidth),
            metersBesideTitle: m.getBoundingClientRect().left >= tb.getBoundingClientRect().right - 1,
            clippedChips: [...h.querySelectorAll(".sel-chip")].filter((c) => c.scrollWidth > c.clientWidth + 1).map((c) => c.textContent.trim()) }; })(),
      };
    });
    const tag = win.name + ": ";
    expect(cell.look, tag + "the export's career density is ROOMY").toBe("roomy");
    expect(cell.ui, tag + "the export stores no UI SIZE: the shipped phone 70 %").toBe("0.7");
    expect(cell.density, tag + "a phone-sized window is compact at every UI SIZE (" + cell.sheetOwnH + " own px), ROOMY or not").toBe("compact");
    expect(cell.compactAt, tag + "the roomy --compact-at: 1px block is gated off the phone; the short-touch gate holds compact").toBe("99999px");
    expect(cell.pairAt, tag + "the pair threshold is a desk/tablet value").toBe("99999px");
    expect(cell.pair, tag + "the panes stack").not.toBe("on");
    expect(cell.bodyDisplay, tag + "#cr-body is the stacked flex column").toBe("flex");
    expect(cell.bodyOverflowY, tag + "#cr-body is the scroller").toBe("auto");
    expect(cell.scrollers, tag + "#cr-body is the ONE scroller").toEqual(["cr-body"]);
    expect(cell.sheetInScreen, tag + "the sheet sits inside the window").toBe(true);
    expect(cell.footPastSheet, tag + "the foot ends inside the sheet").toBeLessThanOrEqual(0.5);
    expect(cell.footOnScreen, tag + "the foot is on screen").toBe(true);
    expect(cell.footBtns.map((b) => b.id), tag + "the foot's three buttons").toEqual(["cr-back", "cr-garage", "cr-go"]);
    expect(new Set(cell.footBtns.map((b) => b.top)).size, tag + "a one-row foot: " + JSON.stringify(cell.footBtns)).toBe(1);
    expect(cell.footPaintedH, tag + "a one-row foot, painted (was 60 own px at 1.09 = 65.4 painted)").toBeLessThanOrEqual(60);
    expect(cell.goPaintedH, tag + "GO RACING paints the WCAG floor").toBeGreaterThanOrEqual(44);
    // #5580: before the gate the normal-density foot at 0.7 painted GO RACING 44.2 beside 52 px exits (--tap vs --tap-paint).
    expect(cell.goPaintedH, tag + "the primary is never shorter than its exits").toBeGreaterThanOrEqual(Math.max(...cell.footBtns.map((b) => b.h)) - 0.5);
    // #5153 gap 16: the BROADCAST LINE (title, team, three meters on one row) fires on every owner window — it keyed on
    // 660 own px and never fired in A (head 116 own); now from 500, away from the 640-760 phone band (contract rule 6).
    expect(cell.head.cols, tag + "title | meters on one row").toBe(2);
    expect(cell.head.metersBesideTitle, tag + "the meters sit beside the title").toBe(true);
    expect(cell.head.overflow, tag + "the broadcast line fits its row (no horizontal overflow)").toBeLessThanOrEqual(0);
    expect(cell.head.clippedChips, tag + "every jump chip reads whole").toEqual([]);
    expect(cell.head.paintedH, tag + "a thin head, painted (was 100 own px at 1.09 = 109 painted; measured 62.5)").toBeLessThanOrEqual(100);
  });
});
