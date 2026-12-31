// Prepaid credit on lum.id/code, Users / Keys tab: what each person has left for sandboxes and GPU machines
// (identity GET /api/v1/admin/user-credits, from the broker's ledger). Tested by user-credit.test.ts.

export interface UserCredit {
	account_id: string;
	email: string;
	status: string;
	/** What a new sandbox or machine can spend. */
	available_usd: number;
	/** Set aside for what is running now. */
	held_usd: number;
}

export const MAX_ADD_USD = 1000;
export const QUICK_ADD_USD = [10, 25, 50, 100] as const;

export type CreditTone = "ok" | "low" | "out";

/** A sandbox sets aside about 15 minutes of use when it starts, so a few cents is as good as nothing. */
export function creditTone(usd: number): CreditTone {
	return usd < 0.1 ? "out" : usd < 5 ? "low" : "ok";
}

export function fmtUsd(usd: number): string {
	const v = Math.abs(usd) < 0.005 ? 0 : usd;
	return `${v < 0 ? "-" : ""}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function creditByEmail(rows: UserCredit[] | null): Map<string, UserCredit> {
	return new Map((rows ?? []).map((r) => [r.email.toLowerCase(), r]));
}

/** Least credit first, so whoever is about to be stopped is on top; `q` filters by email. */
export function creditRows(rows: UserCredit[], q: string): UserCredit[] {
	const s = q.trim().toLowerCase();
	return rows.filter((r) => !s || r.email.toLowerCase().includes(s))
		.sort((a, b) => a.available_usd - b.available_usd || a.email.localeCompare(b.email));
}

/** The typed amount in dollars, or why it cannot be added. */
export function parseAmount(text: string): { usd: number } | { error: string } {
	const s = text.trim().replace(/^\$/, "").replace(/,(?=\d{3}(\D|$))/g, "");
	if (!s) return { error: "Enter an amount." };
	if (!/^\d+(\.\d{1,2})?$/.test(s)) return { error: "Enter dollars and cents, like 25 or 12.50." };
	const usd = Number(s);
	if (usd < 0.01) return { error: "Enter an amount above $0." };
	if (usd > MAX_ADD_USD) return { error: `At most ${fmtUsd(MAX_ADD_USD)} at a time.` };
	return { usd };
}
