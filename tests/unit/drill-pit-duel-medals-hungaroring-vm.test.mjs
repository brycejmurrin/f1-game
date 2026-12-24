/* drill-pit-duel-medals-hungaroring-vm.test.mjs — the LEARN pit duel's medals at Hungaroring, soft versus medium, played in the real game VM (#14721).
 * The cases: medalTests in tests/helpers/undercut-drill-vm.mjs. One scenario per file, so each fits the merge train's cap.
 *
 * Run: node --test tests/unit/drill-pit-duel-medals-hungaroring-vm.test.mjs */
import { medalTests } from "../helpers/undercut-drill-vm.mjs";

medalTests("pit-duel");
