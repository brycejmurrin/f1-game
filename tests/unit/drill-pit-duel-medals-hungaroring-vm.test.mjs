/* drill-pit-duel-medals-hungaroring-vm.test.mjs — the LEARN pit duel's medals at Hungaroring, soft versus medium, played in the real game VM (#14721).
 * The cases: medalCases in tests/helpers/undercut-drill-vm.mjs. One scenario per file, so each fits the merge train's cap.
 *
 * Run: node --test tests/unit/drill-pit-duel-medals-hungaroring-vm.test.mjs */
import { test } from "node:test";
import { medalCases } from "../helpers/undercut-drill-vm.mjs";

const { gold, otherTeam } = medalCases("pit-duel");
test("pit-duel: the best offered call wins gold, a worse one does not", gold);
test("pit-duel: the winning call wins gold for another team and difficulty", otherTeam);
