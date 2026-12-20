// First landing (operator 12-20: "make the wizard the default first landing").
//
// A person who opens Studio for the first time, with nothing in it yet, is sent to
// the start page (/onboarding/domain: the Learn Lumid card) instead of an empty chat.
//
// "First time" has no server field (the user record carries no creation date), so it
// is read from what the person has: no installed app AND no saved chat. Either one
// means they have used Lumid, and they are never redirected. The decision is made
// once per person per browser: a flag in localStorage records it either way, so a
// person who skips the start page is not sent back. A failed read decides nothing:
// unknown is not empty.

export const FIRST_LANDING_PATH = "/onboarding/domain";
const KEY = "lumid.firstLanding.v1.";

export type Landing = "wizard" | "stay";

/** What to do on the Studio home. null = not decided (a read failed or is pending). */
export function decideLanding(apps: number | null, chats: number | null): Landing | null {
	if (apps === null || chats === null) {
		// One non-empty answer is enough to stay; an unknown count never sends anyone away.
		if ((apps ?? 0) > 0 || (chats ?? 0) > 0) return "stay";
		return null;
	}
	return apps === 0 && chats === 0 ? "wizard" : "stay";
}

/** The browser-local flag, keyed by user. Storage may be missing or throw (private window). */
export function landingDecided(userId: string | number | undefined, store: Pick<Storage, "getItem"> | undefined = safeStorage()): boolean {
	if (userId === undefined || userId === "") return true; // no user: never redirect
	try { return !!store?.getItem(KEY + userId); } catch { return true; }
}

export function markLandingDecided(userId: string | number | undefined, store: Pick<Storage, "setItem"> | undefined = safeStorage()): void {
	if (userId === undefined || userId === "") return;
	try { store?.setItem(KEY + userId, String(Date.now())); } catch { /* best effort */ }
}

function safeStorage(): Storage | undefined {
	try { return typeof window === "undefined" ? undefined : window.localStorage; } catch { return undefined; }
}
