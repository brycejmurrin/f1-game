// The slice of `Career` that js/career/career-backup.js reads at call time (SLOTS, FLAVOURS, slotKey,
// flavourIn, slotIn). A harness that boots CareerBackup without career.js injects this as `Career`;
// tests/unit/career-backup.test.mjs pins it against the real Career so the two cannot drift.
export const careerSlots = Object.freeze({
  SLOTS: 3,
  FLAVOURS: ["driver", "myteam"],
  flavourIn: (f) => (f === "myteam" ? "myteam" : "driver"),
  slotKey: (f, i) => `career.${f === "myteam" ? "myteam" : "driver"}.${i | 0}`,
  slotIn: (i) => Math.min(2, Math.max(0, i | 0)),
});
