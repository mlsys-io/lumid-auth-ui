// useEditHistory — Undo / Redo for a whole form, by snapshot (2026-12-08,
// operator on the workflow DAG editor: "add a node in workflow, should have
// revert and redo").
//
// Every change to `live` (compared as JSON) is one step once it has settled for
// `settleMs` — a burst of typing is one step, not one per key. Nothing is
// recorded until the person first touches the form (`arm`), so loading a saved
// workflow into it is not an edit; a chat draft arms it before it lands, so it
// is one Undo. A restore is not itself recorded, nor is what the form's own
// effects change right after it (data steps re-synced, ids derived).

import { useCallback, useEffect, useRef, useState } from "react";

export interface EditHistory {
	canUndo: boolean;
	canRedo: boolean;
	undo: () => void;
	redo: () => void;
	/** From now on, changes are edits. */
	arm: () => void;
}

export function useEditHistory<T>(live: T, restore: (t: T) => void, { enabled = true, settleMs = 500, limit = 50 }: { enabled?: boolean; settleMs?: number; limit?: number } = {}): EditHistory {
	const key = JSON.stringify(live);
	const base = useRef<{ key: string; snap: T }>({ key, snap: live });
	const liveRef = useRef<{ key: string; snap: T }>({ key, snap: live });
	liveRef.current = { key, snap: live };
	// The stacks live in refs (an updater with side effects runs twice in StrictMode); `tick` re-renders.
	const past = useRef<T[]>([]);
	const future = useRef<T[]>([]);
	const [, setTick] = useState(0);
	const bump = () => setTick((n) => n + 1);
	const armed = useRef(false);
	const quietUntil = useRef(0);

	useEffect(() => {
		if (!enabled || !armed.current || Date.now() < quietUntil.current) { base.current = { key, snap: live }; return; }
		if (key === base.current.key) return;
		const t = setTimeout(() => {
			past.current = [...past.current.slice(-(limit - 1)), base.current.snap];
			future.current = [];
			base.current = { ...liveRef.current };
			bump();
		}, settleMs);
		return () => clearTimeout(t);
	}, [key, enabled]); // eslint-disable-line react-hooks/exhaustive-deps

	const put = useCallback((t: T) => {
		quietUntil.current = Date.now() + 400;
		base.current = { key: JSON.stringify(t), snap: t };
		restore(t);
		bump();
	}, [restore]);

	const pending = key !== base.current.key && armed.current;
	const undo = useCallback(() => {
		const now = liveRef.current;
		if (now.key !== base.current.key && armed.current) {
			// Typed but not yet settled: back to where that burst began.
			future.current = [...future.current, now.snap];
			put(base.current.snap);
			return;
		}
		const prev = past.current[past.current.length - 1];
		if (prev === undefined) return;
		past.current = past.current.slice(0, -1);
		future.current = [...future.current, now.snap];
		put(prev);
	}, [put]);
	const redo = useCallback(() => {
		const next = future.current[future.current.length - 1];
		if (next === undefined) return;
		future.current = future.current.slice(0, -1);
		past.current = [...past.current, liveRef.current.snap];
		put(next);
	}, [put]);
	const arm = useCallback(() => { armed.current = true; }, []);
	return { canUndo: past.current.length > 0 || pending, canRedo: future.current.length > 0, undo, redo, arm };
}

/** ⌘Z / Ctrl+Z undo, ⇧⌘Z / Ctrl+Y redo — outside text fields, which keep their own. */
export function historyKeys(h: EditHistory) {
	return (e: React.KeyboardEvent) => {
		if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
		const el = e.target as HTMLElement;
		if (el.closest("input, textarea, select, [contenteditable='true'], .cm-editor")) return;
		const k = e.key.toLowerCase();
		if (k === "z" && !e.shiftKey) { e.preventDefault(); h.undo(); }
		else if ((k === "z" && e.shiftKey) || k === "y") { e.preventDefault(); h.redo(); }
	};
}
