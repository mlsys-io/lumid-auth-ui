// Spotlight — "Show me": dim the page and ring one control, with a one-line note beside it.
//
// The control is found by its `data-guide="<target>"` anchor. Rules (plan 1b):
//   - no anchor on screen means NO overlay, never a ring round nothing: the caller is told (onMissing);
//   - it follows the control while the page scrolls or resizes;
//   - a control that re-renders under the ring (Run → "Running…") is looked for again by its anchor for
//     REANCHOR_MS; only when it is truly gone is the caller told (onMissing), never a silent close;
//   - Esc, a click anywhere, or the ✕ closes it. The dim never takes the click: pressing the ringed control
//     both closes the spotlight and does what the control does.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { anchorQueries, placeNote, pollFor, REANCHOR_MS, type AnchorScope, type Box, type GuideTarget } from "@/lib/guide";

const onScreen = (sel: string) => Array.from(document.querySelectorAll<HTMLElement>(sel))
	.find((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }) ?? null;

/** The first anchor for `target` that is actually on screen (a hidden tab's copy has no size), in the order
 *  lib/guide anchorQueries gives: the step's own workflow and stage first, never another workflow's control. */
export function findAnchor(target: GuideTarget, scope: AnchorScope = {}): HTMLElement | null {
	for (const q of anchorQueries(target, scope)) { const el = onScreen(q); if (el) return el; }
	return null;
}

/** Wait up to `ms` for an anchor (a page we just navigated to is still mounting). */
export function waitForAnchor(target: GuideTarget, ms = 2500, scope: AnchorScope = {}): Promise<HTMLElement | null> {
	return new Promise((resolve) => { pollFor(() => findAnchor(target, scope), ms, resolve); });
}

const PAD = 6;

export default function Spotlight({ target, scope, note, onClose, onMissing }: {
	target: GuideTarget;
	scope?: AnchorScope;
	note: string;
	onClose: () => void;
	onMissing: () => void;
}) {
	const [el, setEl] = useState<HTMLElement | null>(null);
	const [rect, setRect] = useState<DOMRect | null>(null);

	useEffect(() => {
		let alive = true;
		// A page we just navigated to (a workflow's panel, a run, an experiment whose answer is read after its list) mounts
		// its controls a moment later.
		void waitForAnchor(target, 8000, scope).then((found) => {
			if (!alive) return;
			if (!found) { onMissing(); return; }
			found.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
			setEl(found);
		});
		return () => { alive = false; };
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [target, scope?.workflow, scope?.stage, scope?.experiment, scope?.app]);

	useLayoutEffect(() => {
		if (!el) return;
		let raf = 0;
		let cancelSeek: (() => void) | null = null;
		const measure = () => {
			cancelAnimationFrame(raf);
			raf = requestAnimationFrame(() => {
				if (cancelSeek) return;
				if (!el.isConnected) {
					// The control re-rendered (Run → "Running…"): hide the ring and look for its anchor again.
					setRect(null);
					cancelSeek = pollFor(() => findAnchor(target, scope), REANCHOR_MS, (found) => {
						if (found) setEl(found); else onMissing();
					});
					return;
				}
				const r = el.getBoundingClientRect();
				setRect((was) => (was && was.left === r.left && was.top === r.top && was.width === r.width && was.height === r.height ? was : r));
			});
		};
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		window.addEventListener("scroll", measure, true);
		window.addEventListener("resize", measure);
		// Keep measuring while it is shown: a smooth scroll moves it, and so does the map's camera — a label on the 3D
		// map (graph.add_workflow) moves by transform, which no observer reports (2026-12-20: the ring stayed where the
		// label was before the map flew to the workflow). Cheap: one rect read, and a render only when it moved. It
		// also notices the control leaving the page, which a ResizeObserver doesn't.
		const track = window.setInterval(measure, 120);
		return () => {
			cancelAnimationFrame(raf); ro.disconnect(); window.clearInterval(track);
			cancelSeek?.();
			window.removeEventListener("scroll", measure, true); window.removeEventListener("resize", measure);
		};
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [el]);

	useEffect(() => {
		// Esc closes only the topmost layer, and the ring is drawn over everything: the note goes, and nothing
		// under it (the step editor, a panel, the graph) hears the same key (2026-12-21, fresh-user pass: one Esc
		// closed the note AND the step editor). Pop-ups that listen in capture before this one defer to an open
		// note themselves (ResearchMap EditorPopup).
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Escape") return;
			e.preventDefault();
			e.stopImmediatePropagation();
			onClose();
		};
		const onDown = (e: PointerEvent) => { if (!(e.target as HTMLElement | null)?.closest?.("[data-guide-note]")) onClose(); };
		window.addEventListener("keydown", onKey, true);
		window.addEventListener("pointerdown", onDown, true);
		return () => { window.removeEventListener("keydown", onKey, true); window.removeEventListener("pointerdown", onDown, true); };
	}, [onClose]);

	// The note's own height, measured once drawn (a long first sentence wraps to three lines).
	const noteRef = useRef<HTMLDivElement | null>(null);
	const [noteH, setNoteH] = useState(56);
	useLayoutEffect(() => {
		const h = noteRef.current?.offsetHeight;
		if (h && Math.abs(h - noteH) > 1) setNoteH(h);
	});
	// Where the note goes (lib/guide placeNote): never on the ring, and off the page's other controls when it can be.
	const notePos = useMemo(() => {
		if (!el || !rect) return null;
		const vw = window.innerWidth, vh = window.innerHeight;
		const box = { left: rect.left - PAD, top: rect.top - PAD, width: rect.width + PAD * 2, height: rect.height + PAD * 2 };
		const noteW = Math.min(300, vw - 24);
		const avoid: Box[] = [];
		for (const c of document.querySelectorAll<HTMLElement>("button, a[href], input, textarea, select, [role='button']")) {
			if (c === el || el.contains(c) || c.contains(el) || c.closest("[data-guide-spotlight]")) continue;
			const r = c.getBoundingClientRect();
			if (r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw) avoid.push({ left: r.left, top: r.top, width: r.width, height: r.height });
		}
		return { box, noteW, ...placeNote(box, { width: noteW, height: noteH }, { width: vw, height: vh }, avoid) };
	}, [el, rect, noteH]);

	if (!el || !rect || !notePos) return null;
	const { box, noteW } = notePos;

	return createPortal(
		<div className="guide-surface pointer-events-none fixed inset-0 z-[95]" data-guide-spotlight={target} aria-live="polite">
			{/* The ring: its huge box-shadow is the dim. pointer-events none, so the control stays clickable. */}
			<div aria-hidden className="guide-spot pointer-events-none fixed rounded-lg transition-[left,top,width,height] duration-200 ease-out"
				style={{ left: box.left, top: box.top, width: box.width, height: box.height }} />
			<div role="note" data-guide-note ref={noteRef}
				className="pointer-events-auto fixed flex items-start gap-2 rounded-lg border border-[color:var(--g-line)] bg-[color:var(--g-card)] px-3 py-2 text-meta text-[color:var(--g-ink)] shadow-e3 animate-lumen-rise"
				style={{ left: notePos.left, top: notePos.top, width: noteW }}>
				<span className="min-w-0 flex-1 leading-snug">{note}</span>
				<button type="button" onClick={onClose} aria-label="Close"
					className="-mr-1 inline-flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-md text-[color:var(--g-ink-3)] hover:bg-[color:var(--g-chip)] hover:text-[color:var(--g-ink)]">
					<X className="h-3.5 w-3.5" aria-hidden />
				</button>
			</div>
		</div>,
		document.body,
	);
}
