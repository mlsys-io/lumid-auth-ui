// /code: the Vast.ai credit card (identity GET /api/v1/admin/vast-balance, 2026-11-29). Vast is prepaid: instances
// stop when the credit is gone, so the card says what is left, what is burning, and how long that lasts.
// Tested by vast-credit.test.ts.

export interface VastBalance {
	available: boolean;
	credit_usd: number;
	burn_usd_per_hour: number;
	running: number;
	runway_hours: number | null;
	total_spend_usd: number;
	error?: string;
}

export type VastTone = "ok" | "attention" | "failing";

function duration(h: number): string {
	if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
	if (h < 48) return `${Math.round(h)} h`;
	return `${Math.round(h / 24)} days`;
}

/** The line under the balance, and how worried to be. */
export function vastCreditLine(b: VastBalance): { text: string; tone: VastTone } {
	if (!b.available) return { text: b.error ? `not available — ${b.error}` : "not configured", tone: "attention" };
	if (b.credit_usd <= 0) return { text: "out of credit — Vast stops every instance", tone: "failing" };
	if (b.running === 0 || b.burn_usd_per_hour <= 0) {
		return { text: "nothing running", tone: b.credit_usd < 10 ? "attention" : "ok" };
	}
	const n = `${b.running} instance${b.running === 1 ? "" : "s"}`;
	const rate = `$${b.burn_usd_per_hour.toFixed(2)}/h on ${n}`;
	const left = b.runway_hours != null ? ` — lasts ~${duration(b.runway_hours)}` : "";
	const tone: VastTone = b.runway_hours != null && b.runway_hours < 6 ? "failing"
		: (b.runway_hours != null && b.runway_hours < 48) || b.credit_usd < 10 ? "attention" : "ok";
	return { text: `${rate}${left}`, tone };
}
