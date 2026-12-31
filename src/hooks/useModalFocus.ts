// useModalFocus — keyboard behaviour for a hand-rolled modal panel: focus moves
// in when it opens, Tab stays inside, Escape closes, and focus returns to the
// control that opened it. New dialogs should use ui/form-dialog (Radix does all
// this); the hook is for existing panels whose layout isn't Radix-shaped.
//
// Put the ref on the panel, with role="dialog", aria-modal and tabIndex={-1}.

import { useEffect, useRef } from 'react';

const FOCUSABLE =
	'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function useModalFocus<T extends HTMLElement = HTMLDivElement>(open: boolean, close: () => void) {
	const ref = useRef<T>(null);
	// Callers pass inline closures; the latest one is read at key time so a
	// re-render never re-runs the effect and steals focus from a field.
	const closeRef = useRef(close);
	useEffect(() => { closeRef.current = close; });

	useEffect(() => {
		if (!open) return;
		const opener = document.activeElement as HTMLElement | null;
		ref.current?.focus({ preventScroll: true });

		const onKey = (e: KeyboardEvent) => {
			const panel = ref.current;
			if (!panel || e.defaultPrevented) return;
			if (e.key === 'Escape') {
				e.preventDefault();
				closeRef.current();
				return;
			}
			if (e.key !== 'Tab') return;
			const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
			if (!items.length) { e.preventDefault(); return; }
			const first = items[0];
			const last = items[items.length - 1];
			const at = document.activeElement;
			const outside = !panel.contains(at) || at === panel;
			if (e.shiftKey && (outside || at === first)) { e.preventDefault(); last.focus(); }
			else if (!e.shiftKey && (outside || at === last)) { e.preventDefault(); first.focus(); }
		};
		document.addEventListener('keydown', onKey);
		return () => {
			document.removeEventListener('keydown', onKey);
			if (opener?.isConnected) opener.focus({ preventScroll: true });
		};
	}, [open]);

	return ref;
}
