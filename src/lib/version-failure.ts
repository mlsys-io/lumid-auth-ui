// A run that failed ON an experiment version is that version's result, not
// the workflow's health (operator, 2026-11-29: "report it per version").
//
// Round 11: one composite version of Quant Research's long_history ran past the
// 6 GiB memory ceiling, and the whole Screen workflow turned "failing" — the
// headline, the sidebar's ⚠, Activity's Needs fixing — while every other
// version ran through it fine.
//
// The rule, one place for every surface: the latest decisive run failed, it
// ran a version, and the run before it succeeded. Two failures in a row say
// the workflow itself is broken, whatever versions they ran.

/** Run-spark chars (oldest → newest): o ok · r recovered · x failed · _ skipped · . running. */
function previousDecisive(spark: string | undefined): string | undefined {
	const s = (spark || "").replace(/[_.]/g, "");
	return s.length >= 2 ? s[s.length - 2] : undefined;
}

/** For a workflow row: its last run failed on a version, and the run before succeeded. */
export function rowVersionFailure(row: { last_run_ok?: boolean | null; last_run_version?: string; run_spark?: string; prev_run_ok?: boolean } | undefined): string | null {
	if (!row || row.last_run_ok !== false || !row.last_run_version) return null;
	// The spark when there is one; a cloud install has none, only prev_run_ok.
	const prev = previousDecisive(row.run_spark);
	const prevOk = prev ? prev === "o" || prev === "r" : row.prev_run_ok === true;
	return prevOk ? row.last_run_version : null;
}

/** For a run feed, newest first: the latest decisive run failed on a version and the one before succeeded. */
export function feedVersionFailure<T extends { state: string; version?: string }>(decisive: T[]): T | null {
	const [latest, prev] = decisive;
	if (!latest || latest.state !== "failed" || !latest.version) return null;
	return prev?.state === "succeeded" ? latest : null;
}
