// The code a terminal shows for /lumid:login, and the computer name it sent. Pure (terminal-sign-in.test.ts).

const LETTERS = /^[BCDFGHJKLMNPQRSTVWXZ]{8}$/;

/** "bcdf ghjk", "BCDFGHJK" and "BCDF-GHJK" are the same code; null for anything that is not one. */
export function cleanSignInCode(v: string | null | undefined): string | null {
	const s = (v ?? "").toUpperCase().replace(/[\s-]/g, "");
	return LETTERS.test(s) ? `${s.slice(0, 4)}-${s.slice(4)}` : null;
}

/** The name comes from the terminal, so anybody can write it: one line, no invisible characters, short. */
export function plainMachine(v: unknown): string {
	const s = typeof v === "string" ? v.replace(/\p{C}/gu, "").trim().slice(0, 60) : "";
	return s || "a computer without a name";
}
