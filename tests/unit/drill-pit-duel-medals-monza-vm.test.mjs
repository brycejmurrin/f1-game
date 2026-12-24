/* drill-pit-duel-medals-monza-vm.test.mjs — the LEARN pit duel's medals at Monza, low degradation, played in the real game VM (#14721).
 * The cases: medalTests in tests/helpers/undercut-drill-vm.mjs. One scenario per file, so each fits the merge train's cap.
 *
 * Run: node --test tests/unit/drill-pit-duel-medals-monza-vm.test.mjs */
import { medalTests } from "../helpers/undercut-drill-vm.mjs";

medalTests("pit-duel-low");
