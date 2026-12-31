// One model, one colour. The throughput chart on /code used to colour a series by its position in the sorted list of
// the series visible at that moment, so a model that appeared or went idle (a new minute, another time range, a quiet
// source) shifted every later model onto a neighbour's colour, and the same model differed between sources. Now a
// model takes the next free palette slot the first time it is seen and keeps it: across refreshes, windows and
// sources, and (stored in this browser) across reloads. Slots are chart-1..8 in order. With more than 8 models the
// least-shared slot is reused, so colours repeat only once there is no unused one left; the legend and tooltip always
// carry the model name.

export type SlotMap = Record<string, number>;

/** The slot a NEW model takes: the lowest of the least-used slots among models already assigned. */
export function nextSlot(assigned: SlotMap, slots: number): number {
	const use = new Array<number>(slots).fill(0);
	for (const s of Object.values(assigned)) if (s >= 0 && s < slots) use[s]++;
	let best = 0;
	for (let i = 1; i < slots; i++) if (use[i] < use[best]) best = i;
	return best;
}

/** Slots for `models` (any order), adding the unseen ones in name order so a first load is deterministic. Returns the
 *  same object when nothing is new. */
export function assignSlots(assigned: SlotMap, models: string[], slots: number): SlotMap {
	const fresh = Array.from(new Set(models)).filter((m) => !(m in assigned)).sort();
	if (!fresh.length) return assigned;
	const out = { ...assigned };
	for (const m of fresh) out[m] = nextSlot(out, slots);
	return out;
}

const STORE_KEY = "code.modelColors";
let memo: SlotMap | null = null;
function load(): SlotMap {
	if (memo) return memo;
	try {
		const raw = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
		memo = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as SlotMap) : {};
	} catch { memo = {}; }
	return memo;
}

/** The page-wide registry: call with every model a chart is about to draw, then read colours by name. */
export function modelSlots(models: string[], slots: number): SlotMap {
	const cur = load();
	const next = assignSlots(cur, models, slots);
	if (next !== cur) {
		memo = next;
		try { localStorage.setItem(STORE_KEY, JSON.stringify(next)); } catch { /* not remembered */ }
	}
	return next;
}
