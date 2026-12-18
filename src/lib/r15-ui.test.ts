// Round 15 (stream S1) checks, one aggregate so the runner wires one entry.
// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { run as runBridge, caseCount as bridgeCount } from "./run-bridge.test";
import { run as runFormChecks, caseCount as formChecksCount } from "./form-checks.test";
import { run as runSelection, caseCount as selectionCount } from "./selection-url.test";
import { run as runPicks, caseCount as picksCount } from "./compare-picks.test";
import { run as runRankings, caseCount as rankingsCount } from "./rankings.test";
import { run as runMapView, caseCount as mapViewCount } from "./map-view.test";
import { run as runRetry, caseCount as retryCount } from "./retry-read.test";

const suites: Array<{ run: () => number; n: number }> = [
	{ run: runBridge, n: bridgeCount },
	{ run: runRankings, n: rankingsCount },
	{ run: runSelection, n: selectionCount },
	{ run: runPicks, n: picksCount },
	{ run: runMapView, n: mapViewCount },
	{ run: runFormChecks, n: formChecksCount },
	{ run: runRetry, n: retryCount },
];
export function run(): number { return suites.reduce((f, s) => f + s.run(), 0); }
export const caseCount = suites.reduce((n, s) => n + s.n, 0);
