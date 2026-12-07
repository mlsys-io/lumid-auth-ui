// What a refused workflow delete says, read for the next question (no imports:
// lib/delete-workflow uses it, the tests run it without a browser).

/** The experiments named by identity's refusal "Experiment 'a' runs on this
 *  workflow…" / "Experiments 'a', 'b' run on…"; null for any other error. */
export function experimentsBlocking(e: unknown): string[] | null {
	const msg = e instanceof Error ? e.message : String(e ?? "");
	const m = /Experiments? ((?:'[^']+'(?:, )?)+) runs? on this workflow/.exec(msg);
	if (!m) return null;
	const ids = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
	return ids.length ? ids : null;
}
